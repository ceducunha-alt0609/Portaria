# Auditoria de sincronização por alterações — 16/11/2026

Ramificação experimental. NÃO publicada na versão principal.

- Backup integral da branch main em backup-portaria-2026-11-16-pre-otimizacao-sync.
- Marca pendente limpa apenas após confirmação de envio e somente se não houve edição durante a requisição.
- Erro 402 pausa consultas de sincronização por 1 hora, preservando os dados locais.
- Backup diário só envia novamente se o estado mudou desde o último backup diário concluído.
- Polling de 30 segundos já estava desativado no código original; nenhuma nova consulta periódica foi adicionada.

Limites: nenhuma migração para sincronização incremental ainda; snapshots inteiros continuam no fluxo. Testes de sincronização entre equipamentos pendentes por cota excedida.

## Descoberta histórica (16/11)
- Setembro: implementação multi-dispositivo já utilizava snapshots e consultas periódicas.
- Em 15/11 às 20:57 UTC, o commit `74f0a290fc9e` removeu `setInterval(...,30000)` e desativou o websocket do núcleo; ocorreu após registros de erro 402 no mesmo dia.
- Sync Guard lê até 12 snapshots completos por consulta, além do mais recente do Admin: com ~120 KB por snapshot recente, cada leitura pode transferir ~1,5 MB.
- A versão experimental muda o Sync Guard para consultar primeiro apenas IDs e buscar os dados completos só quando a lista de snapshots ou o ID do Admin mudar.
- A versão principal continua intacta; sem teste real de sincronização devido à cota.
- IMPORTANTE: o bloqueio de publicação em tela mobile no Sync Guard precisa de revisão específica, pois a operação de saída pelo celular deve continuar autorizada, sem permitir criar novas entradas.

## Revisão de 15/12/2026 — desaparecimento de moradora
- Erro real confirmado no Console: `QuotaExceededError` ao gravar `portaria_primavera_v1`; origem compartilhada com outros aplicativos.
- Após backup local e redução seletiva de dados, o cadastro do Bloco 2 / apto 01 apareceu, mas desapareceu logo depois, indicando provável sobrescrita pelo pull.
- Proteção no `save()` mantém a ficha aberta em falha de gravação local.
- Proteção no `guardedPull()` preserva os módulos administrativos locais enquanto houver marcação `pp_pending_local_sync_v1`.
- Removida a restauração duplicada de uma cópia capturada antes de requisições assíncronas e retirada a limpeza incondicional da pendência após envio.
- Testes simulados executados: (1) edição pendente sobrevive ao pull; (2) sem pendência, estado remoto é aplicado; (3) edição feita durante consulta remota sobrevive e permanece gravada. Os três passaram.
- Limitação: testes são simulações com mocks; ainda falta ensaio real entre PC administrativo, PC portaria e mobile. Não publicar em `main` até validar o fluxo completo e o comportamento do perfil mobile.

## Verificação adicional — 15/12/2026
- A rotina `persistNoRender()` também altera o estado local, mas antes não marcava `pp_pending_local_sync_v1`. Ajustada para marcar pendência, capturar erro de gravação local e evitar agendamento de sync se a gravação falhar.
- Teste sintático: 14 scripts embutidos no `index.html` e `sync-guard-v152.js` sem erros de sintaxe.
- `main` permanece idêntica à ramificação de backup `backup-portaria-2026-11-16-pre-otimizacao-sync`.
- Restrição importante: a versão experimental ainda **não está validada** em navegadores reais; a funcionalidade de registrar saída por mobile requer solução independente com autorização por operação. O bloqueio de publicação mobile do guard permanece, sem alterações.
- Não implantar a ramificação de testes em produção até validar fluxo de moradores, entrada/saída, convergência multi-dispositivo e permissões.
