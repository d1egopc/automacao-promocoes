# Evidence Register

Este arquivo registra uma fotografia temporal. Confirme novamente antes de agir. Nao transforme IDs, metricas ou flags daqui em invariantes eternos.

## Consolidacao local para backup manual - 2026-10-15

- Backend oficial local: `C:\Users\Liva D1EGOPC\Documents\BACKEND-OFICIAL-2026`, branch `main` sincronizada por fast-forward com `origin/main` em `798b86fdb39148213d81065092bc3af357a82150`. `git ls-remote origin main` confirmou essa referencia antes da sincronizacao. Esta verificacao de codigo **nao** substitui leitura do SHA/container ativo na VPS.
- Trabalho local anterior: branch `validation/aliexpress-sql-e2e`, commits `26197c53dae22ae33b11b79254e813c743026499` e `4c188eaa73b89a56fc8fab705e4701d05f3142ec`, mais commit WIP local `6d592932d3f9174498cfb89e4bb766d69d439b7` que preserva 13 arquivos. Nao foi promovido para `main` nem publicado.
- Frontend Production visto no painel Vercel do projeto `optimus-promo/optimuspromo`: deployment `BTRWD7KZt4ipvQfGnRwRckRVc3Yf`, estado `Ready`, source SHA `3460513b72dd57811d02996b304a2a64a678adcf` da branch `preview/mensageiro-session-migration`, dominio `www.optimuspromo.com.br`. Nao confundir com a `main` local do frontend.
- Extensao na main backend acima: `optimus-capture/manifest.json` version `0.2.0`, tree `d1b47b2cfa2e1c98b3fdf9dbe4f607281dc4c15d`. A tag/artefato historico abaixo possui tree diferente; a versao instalada no PC nao foi verificada nesta consolidacao.
- Nenhum push, deploy, restart ou alteracao de producao ocorreu nesta consolidacao. Imagem, trace e sessoes da VPS nao foram revalidados por esta operacao.

## Prova de 2026-10-04

### Backend

- Branch remota canonica: `main`.
- SHA ativo/remoto: `a8492586a86a392e143515a9113013f2f7272c24`.
- Tree: `0d195c5bec6718dfac7a7f442c01d023005105b7`.
- Rollback conhecido: `64a76700a70205e14cab24cceed44da9d636338b`.
- Workflow de reconciliacao: run `37218628651`; jobs CI e Deploy VPS `success`.
- Container backend: `91268b4758d6e25ca597f6dac7075605546e6e55f349bfaef257981348494aa8`.
- Imagem backend: `sha256:b30612f659169fc253fa287f3c42ab7a693c9fc0beec70de7f238ee412020894`.
- Backend running; restart `0`; OOM `false`.
- PostgreSQL container: `0e54a0aa1673f9865516ed05c277a3a5f4831687cad2b9a3c111833583083af8`; healthy; restart `0`; OOM `false`.
- Mount: `/opt/optimus/data -> /data`, bind RW.
- Compose SHA-256: `46011cd1593e18878cb3607b32d450d3d0feeb78f2e850ef7ef4e081a760fb82`.
- Backend `.env` SHA-256: `ca676311cb241319864e8f965d5eca16c96b0d22bda3091874cebe4139a884b5`.
- Infra `.env` SHA-256: `8d4632829e6e1f61132f20595e51fef488834a46613fb630b1fceb8ec4f7f5db`.
- HTTP local/API publica: 200 na prova.
- Snapshot unico pos-reconciliacao: backend CPU `104.29%`, RSS `3.067 GiB`; PostgreSQL CPU `36.14%`, RSS `326.3 MiB`. Nao use uma amostra unica como baseline de capacidade.

Flags nao sensiveis observadas:

```text
FILA_PERSISTENCE_WORKER=1
FILA_PERSISTENCIA_CANARY_CLIENTES=user_pss60lus,user_b2oogwwl,user_g3qkc18m
FILA_VIVA_MUTATION_WORKER_ROLLOUT=global
FILA_V2_OPERACIONAL_ROLLOUT=global
FILA_V2_OPERACIONAL_ATIVA=0
FILA_V2_OPERACIONAL_CANARY_CLIENTES=user_pss60lus,user_b2oogwwl,user_g3qkc18m
FILA_TERMINAL_INDEX_AUTHORITY=1
FILA_TERMINAL_INDEX_AUTHORITY_CANARY_CLIENTES=user_pss60lus,user_b2oogwwl
FILA_TERMINAL_INDEX_AUTHORITY_FENCE=1
FILA_TERMINAL_INDEX_SHADOW=1
FILA_V2_EXECUTOR_GENERATION_AUTHORITY=1
FILA_V2_EXECUTOR_GENERATION_CANARY_CLIENTES=user_pss60lus,user_b2oogwwl
SOLENOID_ENABLED=1
SOLENOID_SHADOW=0
```

Canary/allowlists observadas devem ser relidas no runtime; nao sao contrato permanente.

### Frontend

- `main`/Production SHA: `c6c79d2d7540df3efdfb702ce117ee00fd9a82a0`.
- Tree: `4cebe6b49092bc7bf8eff371f7551965952e910f`.
- Deployment Production GitHub/Vercel: `6843364696`, status `success`.
- Rollback conhecido: `993bae63707b8d080df2b53d9ac9d3bf18fe7a54`.
- `https://www.optimuspromo.com.br`: HTTP 200 na prova.

### Extensao

- Tag: `extension/v0.2.0`.
- Commit: `612a4d02414005d8849809b2b5d18a1d84b1a346`.
- Tree: `d724a8620a1f0ecb53601ae71d76eaa671a321b0`.
- ZIP: `optimus-capture-0.2.0.zip`.
- SHA-256: `e26b3434cd44ef7f7e51406496253fa9fa3965f2d3e219d7501f3634f50c892e`.
- Tamanho: `2055326` bytes; `32` arquivos; manifest na raiz.
- Release GitHub `403117665`, draft; asset uploaded; nao distribuida.
- Backend minimo registrado: `985d526ebac8db835b301e6c5ca80c43418be7ff`.
- Na prova, Chrome Default e Profile 9 apontavam uma extensao unpacked para `C:\Users\Liva D1EGOPC\Documents\BACKEND-OFICIAL-2026\optimus-capture`. Isso comprova o checkout local observado, nao uma distribuicao oficial aos usuarios.

## Incidente John Frank / VIVA removal fence - 2026-10-04

Workspace afetada: `user_g3qkc18m`.

### Sintoma e causa comprovada

- A workspace nao conseguia ativar a automacao porque um removal fence terminal legado permanecia sem cobertura completa no VIVA.
- A terminalizacao removia apenas a entrada com `item.id === entrada.id`.
- Aliases que representavam a mesma identidade canonica permaneciam no VIVA e impediam a conclusao segura de proof/checkpoint.
- O fail-closed atuou corretamente: a fila nao foi liberada enquanto a divergencia permaneceu.

### Correcao estrutural

- Patch: `92d2e33ef093bc8640ef49e47529055c5f16d8b3` (`fix(viva): remove terminal aliases before fence proof`).
- Contrato corrigido: antes da publicacao valida de proof/checkpoint, a terminalizacao remove todos os representantes que `entradasReferemMesmoItemFilaV2()` reconhece como o mesmo item.
- A correcao vale para novas terminalizacoes em todas as workspaces.
- O patch nao relaxa o fail-closed e nao transforma automaticamente estados legados anteriores ao patch.

### Recovery legado controlado

- O recovery da workspace foi executado de forma isolada e controlada.
- Foram removidos somente tres aliases comprovados; `unrelatedRemoved=[]`.
- Ressurreicao: zero.
- Duplicacao terminal: zero; o terminal afetado permaneceu exatamente uma vez no historico.
- Os fences antigos foram resolvidos pelo fluxo oficial depois da reconciliacao de authority, checkpoint e proof.
- O runtime global permaneceu em `mtime`; o uso de `generation` ficou restrito ao controlador one-shot e nao alterou env ou flags.
- Outras workspaces permaneceram isoladas e operacionais.

### Retomada operacional comprovada

- A automacao foi ativada posteriormente pelo fluxo normal `POST /automacao/toggle`, sem edicao manual de persistencia.
- Estado final observado: `automacaoAtiva=true`, sessao WhatsApp `open` e destino `OFERTAS SMART` ativo.
- Primeiro envio real apos o recovery:
  - oferta `84815` / `engine_84815_1791149902582`;
  - marketplace Mercado Livre;
  - destino `OFERTAS SMART`;
  - canal WhatsApp;
  - confirmacao real do provedor;
  - duracao do envio `617 ms`.
- Veredito: `JOHN RECUPERADO E AUTOMACAO OPERACIONAL`.

### Aprendizado permanente

- Estados legados criados antes do patch podem exigir recovery controlado se ainda contiverem aliases cobertos por removal fence.
- Nunca apagar fence, fabricar proof ou liberar authority sem cobertura comprovada.
- Uma workspace degradada nao pode contaminar nem bloquear outras workspaces.
- Este incidente e caso de referencia para uma futura frente `Workspace Health Guard / Self-Healing`.
- Objetivo futuro do Health Guard: detectar workspace degradada, reconhecer estados de recovery conhecidos, tentar somente recovery deterministico seguro, preservar fail-closed e escalar para humano quando a prova falhar.
- Esta secao registra evidencia do incidente; os contratos normativos de fila permanecem em [DESTINATIONS-QUEUE.md](DESTINATIONS-QUEUE.md) e de isolamento em [MULTITENANCY.md](MULTITENANCY.md).

## Protecoes administrativas

Na prova, `main` dos dois repositorios retornou `protected=false`. Ativar bloqueio de force-push, exclusao e checks obrigatorios exige decisao humana e permissao administrativa.

## Atualizacao

### Reconciliacao das pastas oficiais — 2026-10-23

- Backend oficial: `BACKEND-OFICIAL-2026`, branch local `reconcile/official-published-backend-20261023`, base informada `4601e0cc1d334a5bb49850a8064895eefc0efc84`; GitHub confirmou esse SHA na branch `validation/mensageiro-profile-image-save-node24-20261023`. HEAD anterior `2d8536c22a65208ebf7a768ac5330ef17484dcc7` e ancestral da base.
- Frontend oficial: `optimuspromo-frontend`, branch local `reconcile/official-published-frontend-20261023`, base informada `5815f9f7588175b5d0908533cf46dd7bcfed9851`; GitHub confirmou esse SHA na branch de validacao correspondente. HEAD anterior `3460513b72dd57811d02996b304a2a64a678adcf` e ancestral.
- Alteracoes locais anteriores preservadas em refs Git `refs/backup/codex-reconcile-20261023-backend` (`611cc29a917495e297c714558cccdfc462458dad`) e `refs/backup/codex-reconcile-20261023-frontend` (`06ce2064797c0d1ff9be79a3fc5a391563f60ae5`), alem de stashes identificadas. Nenhum push ou deploy foi feito.
- Os pequenos deltas de resposta leve, status de administrador e diagnostico delimitado foram aplicados depois das bases acima. Confirmacao independente de source SHA do deployment Vercel Production ainda pendente; branch Git nao prova Production.

Ao atualizar esta fotografia, registre data, fonte do dado e apenas informacao nao sensivel. Nunca cole token, cookie, senha, chave privada ou valor de secret/env.

## RIO fluxo vivo - auditoria READ-ONLY de 2026-11-03

- Fonte: PostgreSQL 17 em transacoes `READ ONLY` com timeout, metadados Docker e logs sanitizados via SSH oficial. Nenhuma fila, credito, sessao, configuracao ou limpeza foi alterada.
- Runtime observado: backend `bc1ead6f53d064d5928181e3e9c6ab54867f233a`, imagem `sha256:50d7638ab8845614bfbd41cf67df42d97e779f2d6fef836521b87268f4bbcb9d`, Engine `UNIVERSAL`; PostgreSQL saudavel.
- Janela recente encerrada aproximadamente em `2026-11-03T20:42Z`: 494 eventos persistidos para `user_pss60lus`, oriundos de nove grupos sanitizados (TeleRadar 375 em sete grupos; Clonador 119 em dois). Nao houve evento persistido atribuivel a Radar WhatsApp direto; isso nao prova ausencia antes da persistencia.
- Pesca: 193 adicoes a fila no workspace; snapshot do destino Pesca continha 62 alvos recentes, 60 ja `skipped/not_sent` por `commercially_expired_before_claim`, dois `pending`, zero `send_started` e zero ACK.
- Janela saudavel comparavel e agora documentada: `2026-10-17T18:00Z` a `2026-10-18T00:00Z`, com 52 ACKs no destino Pesca (27 Clonador/Mercado Livre, 20 Optimus/Mercado Livre, 3 Optimus/Shopee e 2 Optimus/Amazon Pet).
- Causa operacional comprovada: o Executor registrou repetidamente `universal_credit_policy_deferred` antes de `send_started` (416 ocorrencias desde o restart observado). O ledger tinha saldo autoritativo 15427, reservado 19 e 19 holds `held`; a renovacao operacional indireta tentou aplicar politica com holds ativos e a excecao impediu a leitura de disponibilidade/claim, embora o consumo permanecesse protegido.
- AliExpress: 68 eventos, 108 links persistidos, 14 ofertas enfileiradas, 54 alvos e zero ACK. Dez ofertas preservaram `link_pc` e `link_app`; 17 jobs falharam antes da oferta por `afiliacao_workspace_incompleta`. As 14 ofertas validas tambem encontraram o bloqueio comum do Executor.
- Magalu: um evento/OneLink persistido, um link sem resolucao final, job terminal `sem_link_produto_confirmado`, zero oferta/fila/ACK.
- Performance: evento->fila p50 165863 ms e p95 529423 ms; envio/ACK nao mensuravel por ausencia de `send_started`. Pool observado 2-3 conexoes, zero espera, maximo 10; PostgreSQL estava em 0,02% CPU. Backend apresentou 126,5% CPU no snapshot e event-loop medio 20-23 ms, com picos 157-551 ms.
- Backlog: legado pre-epoch separado (178221 `pendente`, 17 `processando`) e nunca autorizado para replay. No epoch atual havia 3919 `pronto_para_importar`, 29 `importando` e poucos pendentes novos; a fila Universal tinha 9 itens e 11 alvos `pending` no primeiro snapshot, alem de 35 alvos `ambiguous` globais preservados.
- Auto-Clean nao foi executado nesta auditoria. O estado GC registrava ciclo em `2026-11-03T20:40:55.054Z`; o inventario fisico permanecia limitado a 12000 candidatos, sem inferencia de espaco liberado.


## Recuperação focal marketplaces — preparação em 16/12/2026, sem publicação

- Produção comprovada pelo Audit: G81 open, source d83c8c97a972642d608b04cf9cab2e9ff348b9d7, imagem sha256:6136f56d5d268ecbf32ec53a17e432ea7176deab9ffe0216f513ff7689f026a8; backend reinícios 0/OOM false e PostgreSQL healthy. Nenhum deploy nesta preparação.
- Leitura root focal comunicada pelo proprietário confirmou oito fontes: quatro divergem da main. A procedência foi recuperada no Git local por correspondência SHA-256 exata; não houve cópia integral de backup nem substituição de hashes esperados. O snapshot Git eacb4a2b6a5394c57748afab03a5c5185f323f3c preserva esses oito conteúdos e é somente referência de comparação, não release produtiva.
- Magalu job 1638395: identidade concluída às 22:04:41.460 UTC; tentativa às 22:21:29.824 UTC reverteu indevidamente imagem → identidade. Nova identidade concluiu às 22:22:12.279 UTC após o terminal. O cache permaneceu válido por seis horas. O adapter produtivo aplicava novamente dez minutos, rejeitando o cache do getter. Patch focal separa o TTL de recebimento do TTL do cache sem modificar retries, frescor comercial ou SQL.
- AliExpress job 1639519: integração com appKey/secret/tracking presentes; quatro shortlinks PC/APP sem expansão persistida. A validação recebeu prova de afiliação incompleta em todos os campos. O defeito de alias appSecret reproduzido na árvore Git foi retirado do delta por não explicar esse caso real. Não se declara recuperação AliExpress nem causa histórica de rede/API sem evidência adicional.
- KaBuM/AWIN: três jobs DiegoPC em 24 horas, dois pendentes e um erro de seleção de produto (job 1615135, evento 326656). AWIN com parâmetro de destino não foi classificado como produto KaBuM. Não se força aprovação sem comprovar a PDP.
- Fonte produtiva do callback Magalu já inclui a correção; não publicar o callback antigo da main por engano. As limitações comerciais e de associação permanecem explícitas.


### Causas finais focais — mesmas evidências, sem nova auditoria geral

- Leitura root adicional do caso público AliExpress do mouse confirmou `redirect_destino_inseguro`, título genérico, nenhuma consulta API e nenhuma conversão. A cadeia observada na VPS foi `a.aliexpress.com` → `aliexpress.com` → `www.aliexpress.com` → `www.aliexpress.us`, HTTPS e produto presente. O mesmo shortlink resolveu para domínio `.com` no Windows: diferença geográfica de transporte, não credencial ausente. O patch permite somente o salto regional com o mesmo produto previamente observado, e o Golden existente cobre a cadeia e suas recusas de segurança.
- O destino embutido no AWIN do job 1615135 não era KaBuM e não tinha rota de produto KaBuM. A rejeição desse caso é legítima; não foi alterado o adapter nem convertido outro marketplace como KaBuM. A amostra de 24h teve somente três jobs AWIN DiegoPC; não representa captação de toda a plataforma. Ainda é necessário observar uma oferta KaBuM real elegível para homologação produtiva.
- CI intermediário 49935224439 concluiu SUCCESS, Guardião 53 resultados: 47 PASS, seis BASELINE_DEBT com fingerprints idênticos. A fixture E2E Clonador foi atualizada com a evidência factual de SKU/canônica já exigida; nenhuma assertion foi removida. Esse CI precede o ajuste regional e não é a qualificação final dele.

### AliExpress independente sobre G82 — 17/12/2026

Base G82: source a1a336a92791e5baed01e0f5132847e0137f6273, imagem bcaf55f6526158bb78a1b8f42b3a2a53558412c159ba8e6d45c7771ead91b590, preservada. Jobs1643018/1643032: falta da prova de afiliação; probe de leitura do PC1643018 interrompe antes da API, pois o salto .com para .us troca ID. Não atribuir o bloqueio a credenciais ausentes. O delta isolado mantém o produto .com para confirmação exata na API e solicita product_id; não confirma equivalência dos IDs regionais.

A separação preserva integralmente o importer AliExpress e seu Golden aprovados em 3b99eca82d6acf719b91c8eefdf60875a6688500/CI49959564424, mas retira do diff de publicação os arquivos Magalu/Worker. O ajuste de variantes continua preservado no commit3b99eca e referência hold/magalu-variant-g82-3b99eca. A qualificação do artefato isolado e seu vínculo G82 continuam obrigatórios antes de publicar; nenhum merge/deploy nesta etapa.

Magalu é pendência independente: falha de imagem403 nos jobs1642983/1642997; a tentativa posterior de comparação parou em CAPTCHA da busca antes de consultar qualquer imagem. Não existe prova de solução por cabeçalhos. A URL permanece no estado local da tarefa enquanto ativa e em resultados/cache de tarefas completadas; a falha backend não a preserva. Não reutilizar cache expirado para liberar ofertas.
# Magalu — candidata local sobre G83, 17/12/2026

- Base publicada: `1b64c10bf5ad87020e3842d6cd9ffe8865b39ff6`, imagem `sha256:10008214d7ca29714500bf3a57d6657967574f39654668d4fc0fe78854db423f`. Os cinco demais marketplaces foram confirmados operacionais pelo proprietário e ficam congelados.
- Caso natural: fralda SKU234587800/task62084, evento331844/job1644822 do OP Teste Radar. Worker confirmou SKU/href/imagem; backend recusou três resultados. Operador confirmou403 nos quatro GETs focais e no renderer oficial. Nenhuma nova requisição a essas superfícies foi feita após a confirmação.
- Referências históricas: introdução1d6d8ec6 e normalizaçãof9c90270 de setembro; `afh3e1g80j` consta como productId nos testes. Backup04/12 mantém URL/prova/cache e downloader Axios do renderer, sem transporte de bytes. Backup14/08 antecede o Worker. A oferta43980 é referência do proprietário, sem nova consulta ao banco. Não confundir sucesso histórico com presença de transporte binário no código.
- Protótipo local reutiliza Task/result, cache técnico e armazenamento/renderer existentes, adicionando transporte limitado dos bytes públicos. Sem schema novo, novos endpoints, Worker, credenciais ou alteração produtiva. Extensão instalada permanece intacta. Não homologar somente a validação inicial: exigir imagem renderizada e ACK natural após futura publicação coordenada autorizada.
- Evidências locais: workspace da missão, `outputs/marketplaces-g83-magalu/`; comparação histórica, testes do Worker/lease/cache/renderer, dívidas comparadas à G83 e diff. Homologação comercial Magalu continua pendente. Preparar blindagem definitiva dos seis somente após a prova real.

## Evidência operacional e limite da blindagem — 18/12/2026

- Operador informou oferta Magalu de máquina Brastemp às 16:11 BRT, R$ 1.699 e cupom WHP150. Audit identificou job 1688815/oferta 382669, Eletrodomésticos, R$ 1.699 e imagem registrada; ACK factual WhatsApp 19:11:17 UTC e Discord 19:11:48 UTC. Horário, categoria e preço são consistentes, mas não comprovam a identidade exata da oferta. O Audit consultado não comprova aquisição pelo Worker, variante, renderização, afiliação ou comparação integral com captura.
- Job 1683254/oferta 381326 pertence a Perfumaria e teve ACK WhatsApp às 16:47 UTC; é distinto do candidato de eletrodoméstico. Não atribuir identidade específica ao job sem prova.
- Operador relatou recebimento funcional de AliExpress com APP/PC e KaBuM com imagem, link e PIX; estes relatos não demonstram que todas as ofertas ou todas as integrações por workspace funcionam.
- Verificação local: dez arquivos de testes focais, três aprovados e sete falhos; faltam dependências `sharp` e `axios` em parte dos testes e a falha KaBuM requer diagnóstico. Não declarar CI ou gate aprovado com base nessa execução. O workflow desta tree condiciona o teste PostgreSQL Magalu à branch `validation/guardian-v1-magalu-worker-bytes-g83`; não afirmar proteção automática nas demais branches sem prova.
- Pendências: confirmar imagem Worker -> bytes -> renderer e identidade/variante/afiliacao/valores para oferta real; verificar selecao e execução obrigatória dos Golden pelos perfis instalados; reexecutar suites em ambiente isolado com dependências corretas; integrar e aprovar qualquer ajuste no fluxo protegido antes de declarar blindagem completa.

- Comparacao focal KaBuM: `tests/kabum-hotfix.test.js` falha em `testarContratoIndex` ao exigir o texto `Retida por falta de destino compatível.`. Os blobs do teste (`1788c408e77bc6da03ce3243989220631ea962f8`) e de `index.js` (`114d40acc0f516e97ed410911013ae3e08a6c9b0`) sao identicos aos da main `06981486ad3da13479b532d194ba55e468b245e6`. Falha presente na base; causa funcional e eventuais divergencias de plataforma continuam nao comprovadas. Nao enfraquecer a assertion para fechar o gate.
- Reexecucao local com dependencias do lockfile instaladas em diretorio isolado (`npm ci --ignore-scripts`): 8 de 10 arquivos focais passaram. KaBuM manteve a assertion de texto acima; `magalu-v2-golden-path.test.js` falhou em `testarCaptchaPermiteProvaDeterministicaComImagemOficial`, linha 205. Ambiente local Windows/Node 20; nao equivale ao CI hospedado ou ao perfil instalado. Nao declarar regressao nem gate completo sem comparacao/qualificacao adicional.

## Qualificacao da selecao — 18/12/2026

- CI `50397708569` passou nos autotestes do Guardiao para `4f0e2ea5ef33dc1e85a9763ca1ac2f29ca8e6b68`; a prova exercita a selecao simulada, nao comprova execucao individual de todos os Golden nem instalacao no Maintenance.
- No CI `50207157874`, `imagens:magalu-v2-golden-path` foi `BASELINE_DEBT`: fingerprints da base e candidata iguais (`2aa6238c103a10177e0aed4e342796d5fafa97e833113c202e2e9fa9a93880f8`). Nao e PASS. KaBuM e Magalu seguem dividas ate reparo e prova.
- Comparacao local do Guardian do pacote `reconciliacao-submit` (SHA-256 `d189509698d85312137c22722b605b169920b3e713a099d567b25a44a956b8fd`) com a proposta: para mudanca isolada do adapter AWIN, a matriz passa de 10 a 48 testes. O Submitter desse pacote compara a matriz e os hashes com a release assinada; a compatibilidade com os controles atualmente instalados e limite do recibo ainda precisa ser comprovada. O pacote historico nao prova identidade dos controles atuais.
- A proposta seleciona os Golden em casos simulados, mas nao demonstra que todos passem ou que novos testes de bytes Worker/PostgreSQL sejam executados no caminho normal. Nao instalar nem integrar como protecao definitiva sem reconciliar os pins, verificar os limites e qualificar o fluxo existente.

### Qualificação Linux da blindagem

- CI `50408569146`, commit `4324ce050239aad4193ad37435289cefeba33b8b`: os seis Golden focais falharam na G84 e passaram na candidata. Guardião `Validate affected contracts`: `PASS`. Matriz AWIN: 48 PASS. Matriz composta: 87 PASS e uma `BASELINE_DEBT` em `imagem-candidatos-universal.test.js`, reproduzida na G84. Zero FAIL ou BLOCKED nas duas matrizes.
- KaBuM: correção de codificação no texto de retenção, sem mudar a seleção de destino. Amazon: captura sintética passou a conter preço anterior e parcelamento que já eram verificados. AliExpress: fixtures com prova da integração por workspace, papel próprio de moedas, preservação de ocorrências e rejeição quando APP diverge do PC. Template: resgate fora de Shopee bloqueado e fixture Radar KaBuM com captura original. Magalu: fixtures positivas passaram a fornecer contrato de identidade e validade do cache, inclusive na retentativa. A origem da imagem da oferta real permanece pendente.
- Guardião usa identificadores mais curtos nos Golden `links:*` e rejeita colisões na matriz. O ensaio isolado reteve todas as entradas e hashes, com formato `native-guardian-v1`, limite de 16.384 bytes, referências de imagem do builder e chave efêmera. Os verificadores correspondem aos hashes do Submitter e de `deployment.cjs` reconciliados. Com seis dívidas sintéticas: 9.650 bytes para 48 testes e 16.274 para 88. Hash de teste divergente e fingerprints de dívida divergentes foram rejeitados.
- Integração protegida ainda exige reconciliar o novo Guardião e os hashes exatos antes/depois dos testes revisados com a G84. O Submitter atual bloqueia mudanças protegidas não aprovadas na primeira publicação. Usar o procedimento existente de reconciliação; não há necessidade de novo formato de recibo, troca de assinador ou mudança de rollback.


## Missao Auto-Clean e padrao Optimus Deploy — 25/12/2026 (America/Sao_Paulo)

Classificacao: tarefa de continuidade/publicacao/limpeza; area Fast-Ship e Auto-Clean; risco critico por exclusao e recuperacao; modo inicial READ-ONLY; capacidade Sol Alto; escalar diante de divergencia de dados/controles; reversibilidade documental por Git, exclusao fisica irreversivel; persistencia produtiva nao alterada nesta atualizacao; performance a limitar por lotes; superficies backend, Windows/painel, GitHub e VPS. Permitidos: contratos existentes e composicao autorizada. Congelados: contratos comerciais, sessoes e dados financeiros. Decisao humana: autorizacao de publicacao/limpeza ja fornecida para esta missao; nao pedir novamente por lote elegivel, respeitando seus limites.

- Proprietario informou a pasta exata do painel registrada em PRODUCTION-DEPLOYMENT.md. Nao foi comprovado acesso ao filesystem Windows nesta sessao.
- Autorizacao expressa: publicar pelo fluxo oficial quando gates/recuperacao comprovados; depois executar limpeza extraordinaria continua dos dados comerciais descartaveis e vencidos elegiveis. Aceita perda do historico comercial antigo; preservacoes e escopo constam em AUTO-CLEAN.md.
- Politica solicitada: historico comercial leve por workspace por sete dias; Achados/Vitrine mantem contratos e validade. Implementacao e prova produtiva ainda pendentes; nao declarar ativacao por esta edicao documental.
- Consulta GitHub: main = `a14152f991b38db8809f6e9b88142e2f075166b1`. Candidata = `d24847c94a191cd26095e518a894c672ab48a723`; CI `51853676977` concluido success. Isso nao prova imagem candidata disponivel ou instalada.
- PR #113 continua aberta, nao integrada; contem preparacao em `0c275d308d399a4733a2dcfaf35d984316b74d11`. Nao substitui o source SHA da candidata nem qualifica o build protegido.
- Ultima leitura do painel nesta conversa: G94, imagem `sha256:83f8c047a418ceb3c033cbe7545833409c0c8207e2439d8ec37cf5661ffb0d47`, HTTP 200, execucao `51035292633`. E evidencia anterior da conversa; nova verificacao de controles/recuperacao e obrigatoria antes da troca.
- Mercado Livre: teste `engine-v2-oferta-universal-ml.test.js` permanece BASELINE_DEBT / FAIL conforme comparacao relatada com G94; nao tratado como PASS.
- Bloqueios: candidata altera receita/dependencias fora dos perfis atuais; falta comprovar reconciliacao conjunta do Guardiao/assinador/builder e recuperacao real. A interface do painel nao foi demonstrada como causa.
- Esta alteracao registra contratos, caminhos e autorizacao; nao instala controles, nao modifica flags, nao publica runtime e nao apaga dados. Disco antes/depois, arquivos/bytes fisicos excluidos e retomada recorrente nao foram medidos.

## 2026-12-29 — Proposta separada: autoridade ativa para qualificar rollback da PR117

- Escopo autorizado: resolver deleted_file_not_supported sem recriar arquivos, sem reimplementar Diversos/Auto-Clean, sem integrar/publicar. PR117 preservada em 177cbaf2fe13270a6648d7333de0cf505d4bb505; tree aaff250834ac3a1ad53bd0adebb8848e78fe98cf igual a candidata 317b9830cc622476c90af8d208f1285317595249. Main continua e3f86023d28817502a5b9158672398abaca0f09e.
- Procedimento existente inspecionado: contrato Fast-Ship, broker reconcileBaseline apos recuperacao confirmada, Submitter --baseline com validacao de autoridade; deploy usa este reader. CI historico usa merge-base da main e nao possui esse vinculo na PR117. Copias locais de controles nao comprovam identidade byte a byte da instalacao atual; nao houve nova leitura root/instalacao.
- Audit read-only antes/depois confirma G99 2c409b9fe8dde3f3cb12eaa400db94604bc6e269, imagem sha256:6b5535b576fde15ee00c7a4c251bb8a9a10e1a497e0149a7b23ac937f3605c24, phase rolled_back. --baseline nao foi executado na VPS nesta missao; leitura direta via Audit nao amplia seu escopo.
- Branch proposta fix/guardian-rollback-qualification-20261229: qualificador CI separado + novo workflow manual de qualificacao + testes + documento. guardian-v1.cjs e workflow de deploy intactos. Nao foi criada excecao generica para D, fallback de baseline ou mudanca de controles instalados.
- Proposta exige reader protegido antes/depois, workflow confiavel em main, nenhum checkout/codigo candidato no self-hosted, Ubuntu descartavel para testes, tree aprovada exata e pais/ancestry verificados. Retirada historica so e restauracao quando ausente tambem na baseline publicada. Guardian original executado pelo CLI com baseline ativa; exclusoes reais continuam bloqueadas. Relatorio nao e autoridade de ativacao.
- Testes novos finais: 22 PASS, zero falhas/skips. YAML parse + cinco trechos bash -n PASS no host. Prova local sobre PR117 preservada usando par do Audit: Guardian real 68 PASS; quatro ausencias legitimamente restauradas, nenhum arquivo recriado. Leitura de autoridade antes/depois inalterada. Nao equivale a CI remoto.
- Regressao adicional existente: 37/43 PASS; seis positivos/perfis historicos falharam no checkout oficial sujo. Reexecucao dos seis em G99 original limpa: um PASS e cinco FAIL, relativos a perfis fechados de hotfix antigo (PASS esperado/BLOCKED, unapproved_image_build e gate sinal ausente). Nao sao aprovados e nao foram corrigidos fora de escopo; codigo/testes existentes identicos a G99. A suite generica guardian-v1 passou seus 18 casos nessa execucao.
- PR117 continua draft e check remoto anterior continua BLOCKED. Proposta nao muda branch rules/statuses nem transforma esse check em sucesso. Integracao de CI/controles e vinculo oficial do resultado ao source SHA exigem revisao/autorizacao separada, preservando a tree da candidata. Nenhum merge, push da proposta, dispatch, deploy ou restart.
- Evidencia local anterior desta PR preservada em preservation/evidence-pr117-20261229 (69567cc3). Pasta de entrega: C:\Users\Liva D1EGOPC\Documents\Codex\2026-12-28\par\outputs\guardian-rollback-reconciliation.
