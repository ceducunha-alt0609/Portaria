/* Portaria Primavera v152.5 — Sync Guard */
(()=>{
  if(window.__ppSyncGuardV152Loaded)return;
  window.__ppSyncGuardV152Loaded=true;
  const originalPush=cloudSyncPush;
  const PENDING_KEY='pp_pending_local_sync_v1';
  const COOLDOWN_MS=15*60*1000;
  let pauseUntil=Number(localStorage.getItem('pp_cloud_quota_pause_until')||0);
  let lastCloudSnapshotSignature='';
  let lastCloudAdminId='';
  const QUOTA_PAUSE_MS=60*60*1000;
  function isQuotaError(error){return String(error?.status||error?.code||'')==='402'||/\b402\b|payment required|quota exceeded/i.test(String(error?.message||''))}
  function paused(){return Date.now()<pauseUntil}
  function markQuotaPause(error){if(isQuotaError(error)){pauseUntil=Date.now()+QUOTA_PAUSE_MS;localStorage.setItem('pp_cloud_quota_pause_until',String(pauseUntil));setCloudStatus?.('☁️ Cota Supabase excedida: consultas pausadas por 1 hora. Dados locais preservados.')}}

  function accessClosed(a){return !!(a&&(a.saida||String(a.status||'').toLowerCase()==='saiu'))}
  function accessStamp(a){
    const vals=[a?.updatedAt,a?.exitAt,a?.editedAt,a?.saida,a?.createdAt,a?.entrada];
    for(const v of vals){const t=new Date(v||0).getTime();if(Number.isFinite(t)&&t>0)return t}
    return 0;
  }
  function mergeAccessRecord(local,remote){
    if(!local)return remote;if(!remote)return local;
    const lc=accessClosed(local),rc=accessClosed(remote);
    // Regra monotônica: para o mesmo ID, uma saída registrada nunca pode voltar a "NO LOCAL".
    if(lc!==rc){
      const closed=lc?local:remote,open=lc?remote:local;
      return {...open,...closed,saida:closed.saida||closed.exitAt||open.saida||null,status:closed.status||'saiu'};
    }
    return accessStamp(remote)>=accessStamp(local)?{...local,...remote}:{...remote,...local};
  }
  function reconcileAccessesFromSnapshots(rows){
    const deleted=new Set((state.deletedAccessIds||[]).map(d=>String(typeof d==='string'?d:(d&&d.id)||'')).filter(Boolean));
    const byId=new Map();
    for(const a of (state.accesses||[])){if(a?.id&&!deleted.has(String(a.id)))byId.set(String(a.id),a)}
    for(const snap of [...rows].reverse()){
      const payload=snap?.dados||{},remoteState=payload.state||payload;
      for(const a of (remoteState?.accesses||[])){
        if(!a?.id||deleted.has(String(a.id)))continue;
        const id=String(a.id);byId.set(id,mergeAccessRecord(byId.get(id),a));
      }
    }
    state.accesses=[...byId.values()].sort((a,b)=>new Date(b?.entrada||b?.createdAt||0)-new Date(a?.entrada||a?.createdAt||0));
  }

  async function guardedPull(silent=false){
    if(!cloudReady||!supabaseClient||paused()||window.ppCloudQuotaPaused?.())return false;
    if(syncInProgress){syncPendingPull=true;return false}
    try{
      syncInProgress=true;syncPendingPull=false;updateSyncButtonStatus?.('syncing');
      // Consulta leve: primeiro apenas IDs, sem baixar snapshots inteiros.
      const {data:heads,error:headError}=await supabaseClient.from('snapshots').select('id,criado_em').eq('dados->>reason','sync').order('criado_em',{ascending:false}).limit(12);
      if(headError)throw headError;
      const {data:adminHead,error:adminHeadError}=await supabaseClient.from('snapshots').select('id,criado_em').eq('dados->>reason','sync').eq('dados->syncMeta->>role','admin').order('criado_em',{ascending:false}).limit(1);
      if(adminHeadError)throw adminHeadError;
      const ids=(heads||[]).map(r=>String(r.id));
      const signature=ids.join('|');
      const adminId=String(adminHead?.[0]?.id||'');
      if(signature===lastCloudSnapshotSignature&&adminId===lastCloudAdminId)return true;
      const wanted=[...new Set([...ids,...(adminId?[adminId]:[])])];
      if(!wanted.length)return false;
      const {data,error}=await supabaseClient.from('snapshots').select('id,dados,criado_em').in('id',wanted);
      if(error)throw error;
      const rows=Array.isArray(data)?[...data]:[];
      rows.sort((a,b)=>new Date(b.criado_em||0)-new Date(a.criado_em||0));
      if(!rows.length)return false;
      // Guardar a edição local somente após o último await: um cadastro pode
      // ter sido salvo enquanto as requisições da nuvem estavam em andamento.
      const pendingAdminOnPull=String(currentOperator?.()?.perfil||'').toLowerCase()==='admin'
        &&localStorage.getItem(PENDING_KEY)==='1';
      const adminLocalOnPull=pendingAdminOnPull?{
        units:structuredClone(state.units||{}),
        admin:structuredClone(state.admin||{}),
        operational:structuredClone(state.operational||[]),
        users:structuredClone(state.users||[]),
        settings:structuredClone(state.settings||{}),
        passagens:structuredClone(state.passagens||[]),
        comunicados:structuredClone(state.comunicados||[]),
        meta:structuredClone(state.meta||{})
      }:null;
      const before=JSON.stringify({a:(state.accesses||[]).length,u:Object.keys(state.units||{}).length,l:(state.logs||[]).length,c:(state.comunicados||[]).length});
      let applied=false;
      const adminSnap=rows.find(r=>String(r?.dados?.syncMeta?.role||'').toLowerCase()==='admin')||null;
      if(adminSnap){
        const adminState=adminSnap.dados?.state||adminSnap.dados||{};
        state=mergeAdminAuthority(state,adminState);
        lastAdminSnapshotId=String(adminSnap.id||'');
        if(lastAdminSnapshotId)localStorage.setItem('pp_last_admin_snapshot_id',lastAdminSnapshotId);
        applied=true;
      }
      for(const snap of [...rows].reverse()){
        const payload=snap?.dados||{},remoteState=payload.state||payload,remoteMeta=payload.syncMeta||{};
        if(!remoteState||typeof remoteState!=='object')continue;
        state=mergeStatesForSync(state,remoteState,remoteMeta);applied=true;
      }
      if(!applied)return false;

      // Segunda passagem específica dos acessos: resolve versões concorrentes pelo ID.
      // Estado encerrado é monotônico: uma saída existente vence qualquer cópia aberta do mesmo acesso.
      reconcileAccessesFromSnapshots(rows);
      if(adminLocalOnPull){
        // Somente módulos administrativos locais pendentes têm precedência.
        // Os acessos conciliados da portaria permanecem preservados.
        Object.assign(state,adminLocalOnPull);
      }

      // Não eliminar automaticamente acessos antigos durante uma simples leitura da nuvem.
      // Retenção e exclusão são operações administrativas independentes da sincronização.

      normalizeImportedVehicles?.();normalizeAccesses?.();ensureSettings?.();ensureOperational?.();
      state.users=repairLocalUserPasswords(Array.isArray(state.users)&&state.users.length?state.users:defaultUsers());state.users.forEach(u=>{if(u.ativo===undefined)u.ativo=true});
      localStorage.setItem(KEY,JSON.stringify(state));
      lastSyncSnapshotId=String(rows[0]?.id||'');if(lastSyncSnapshotId)localStorage.setItem('pp_last_sync_snapshot_id',lastSyncSnapshotId);
      lastSyncAt=new Date().toISOString();localStorage.setItem('pp_last_sync_at',lastSyncAt);
      lastCloudSnapshotSignature=signature;lastCloudAdminId=adminId;
      applyTheme?.();applyPermissions?.();renderAll?.();
      const after=JSON.stringify({a:(state.accesses||[]).length,u:Object.keys(state.units||{}).length,l:(state.logs||[]).length,c:(state.comunicados||[]).length});
      if(before!==after&&!silent)showCloudToast?.('Dados conciliados com a nuvem.','ok',3500);
      setCloudStatus?.((syncRealtimeReady?'☁️ Sync em tempo real ativo. Conciliado às ':'☁️ Sync ativo. Conciliado às ')+new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}));
      return true;
    }catch(e){console.warn('Falha no Sync Guard v152.5',e);markQuotaPause(e);if(!silent&&!paused())setCloudStatus?.('☁️ Não foi possível conciliar a nuvem agora.');return false}
    finally{syncInProgress=false;refreshSyncCenterStatus?.()}
  }
  cloudSyncPullLatest=guardedPull;
  window.cloudSyncPullLatest=guardedPull;
  cloudSyncPush=async function(reason='alteracao'){
    // Os celulares são terminais de consulta: nunca publicam snapshots do histórico.
    // Um viewport móvel pode incluir janelas pequenas no desktop; falhar fechado é mais seguro.
    if((window.matchMedia?.('(max-width:760px)')?.matches) || document.body?.classList.contains('mobileExperience')){
      console.warn('Publicação desativada para o modo mobile de consulta.');
      return false;
    }
    // Falha de leitura nunca autoriza publicar um estado local possivelmente obsoleto.
    if(paused()||window.ppCloudQuotaPaused?.())return false;
    // Guardar alterações administrativas locais antes de consultar os snapshots remotos.
    // Uma leitura antiga jamais deve apagar um cadastro novo ainda não publicado.
    const operatorRole=String(currentOperator?.()?.perfil||'').toLowerCase();
    const locallyPending=localStorage.getItem(PENDING_KEY)==='1';
    const pendingAdmin=operatorRole==='admin'&&locallyPending ? {
      units:structuredClone(state.units||{}),
      admin:structuredClone(state.admin||{}),
      operational:structuredClone(state.operational||[]),
      users:structuredClone(state.users||[]),
      settings:structuredClone(state.settings||{}),
      passagens:structuredClone(state.passagens||[]),
      comunicados:structuredClone(state.comunicados||[]),
      meta:structuredClone(state.meta||{})
    }:null;
    const readOk=await guardedPull(true);
    if(pendingAdmin){
      // Restaurar alterações administrativas após o pull, preservando acessos
      // e registros operacionais conciliados da nuvem.
      Object.assign(state,pendingAdmin);
      try{localStorage.setItem(KEY,JSON.stringify(state));}
      catch(e){console.error('Sem espaço para preservar cadastro administrativo',e);return false;}
    }
    if(!readOk){console.warn('Envio suspenso: não foi possível validar a nuvem antes de publicar.');return false}
    const pushed=await originalPush(reason);
    if(pushed)localStorage.removeItem(PENDING_KEY);
    return pushed;
  };
  window.cloudSyncPush=cloudSyncPush;
  setTimeout(()=>guardedPull(true),1200);
  window.PortariaSyncGuardV152={version:'152.5',pull:guardedPull};
})();
