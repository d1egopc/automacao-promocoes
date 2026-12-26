# Production Deployment

## Backend

O unico alvo oficial e a Hostinger VPS:

- backend: `/opt/optimus/backend`
- Compose: `/opt/optimus/infra/compose.yml`
- servico: `backend`
- dados: `/opt/optimus/data` montado em `/data`
- API: `https://go.optimuspromo.com.br`

Este contrato substitui, para topologia de dominios, a descricao legada de `docs/PRODUCTION.md` que chama `www` de endpoint publico canonico. A funcao comprovada e: `www` serve o frontend na Vercel; `go` serve a API/backend na Hostinger.

## Optimus Fast-Ship

O GO DEPLOY autoriza um SHA exato. A instalação dos controles e a publicação de cada atualização são autorizações distintas. Depois da instalação, a entrada padrao e o Optimus Deploy existente; ele aciona o dispatch oficial do GitHub. O dispatch e uma etapa desse fluxo, nao um publicador alternativo. O executor continua no GitHub Actions após o painel fechar.

### Backend

1. Confira o SHA do Git, a versão ativa do Audit e o diff. A branch principal pode avançar enquanto a versão ativa permanece na baseline. O workflow deve estar reconciliado byte a byte com o arquivo protegido no servidor.
2. Envie um GO DEPLOY para o SHA exato de `main`. O workflow `Deploy Backend VPS` primeiro verifica a autorização do SHA e a baseline do Submitter. Push sozinho não aciona publicação pelo workflow Fast-Ship.
3. O Guardião executa os testes essenciais e classifica o diff por domínio. Arquivos novos herdam os gates do domínio. Módulos sem cobertura específica entram na via crítica. O Submitter recompõe e verifica a matriz integral e as provas assinadas. Agendamento, fila e retenção usam PostgreSQL sintético. Os Golden e seus pins continuam valendo.
4. O builder protegido deriva a candidata da base imutável ativa e verifica configuração OCI, camadas e hashes. Na via crítica, o Submitter inicia base, candidata e base novamente sobre o mesmo PostgreSQL sintético e diretório temporário. Confere saúde, preservação da fixture e schema antes da troca. A via comum segue com as provas de overlay e os gates existentes. O broker vincula a recuperação ao par exato de imagens, à matriz, à operação e ao epoch antes do drain.
5. Maintenance mantém o lock oficial e executa troca, prontidão, abertura e observação. Seis amostras completas aprovadas são exigidas, com no máximo oito sondas e duas falhas de saúde consecutivas como gatilho. Os timeouts individuais são preservados. Divergência de autoridade, Compose, imagem ou armazenamento interrompe o fluxo.
6. O recover usa a imagem qualificada e verifica novamente a autoridade e o estado real. Uma retentativa transitória de Docker é permitida, sob o mesmo lock. A baseline CI é reconciliada pelo broker após resultado confirmado. Falha persistente fica pendente e o painel expõe o erro real.
7. O painel solicita apenas a recuperação oficial de uma operação atual. Em fase aberta, a recuperação exige nova prova de falha das sondas e vínculo qualificado. Recuperação de emergência segue assinatura e procedimento herdados.

O overlay cobre arquivos regulares adicionados ou modificados nas raízes de runtime do backend. Remoções de runtime, receitas de imagem, dependências e mudanças incompatíveis de dados ficam bloqueadas até existir prova de compatibilidade. A prova sintética cobre startup, schema e o estado exercitado pelos testes. A dívida permanece BASELINE_DEBT quando a falha da base e da candidata é idêntica, o teste está protegido e o gate permite comparação. A aceitação de Protobufjs/Proxy-addr da publicação de listas foi específica àquele release.

### Frontend

O Fast-Ship cobre o backend. Preserve o fluxo oficial existente do frontend no Vercel. A publicação coordenada está adiada.

### Caminho obrigatorio do painel em qualquer sessao

Painel: `C:\Users\Liva D1EGOPC\Documents\Codex\2026-12-10\nesta-etapa-realizar-exclusivamente-diagn-stico\outputs\optimus-fast-ship\panel`.
Servidor: `server.cjs`; procedimento existente: `outputs/optimus-fast-ship/INSTALACAO.md`, relativo a pasta da missao que contem `outputs`.
Atalho: `C:\Users\Liva D1EGOPC\Desktop\Optimus Deploy.lnk`.

Identifique os acessos antes de operar. Use navegador conectado quando disponivel para consultar o painel; nao confunda acesso a pagina com acesso ao filesystem/processo Windows. Consulte o Audit e os resultados oficiais para conferir a autoridade real. A ausencia de SSH em uma sandbox nao prova que o publicador ou o executor estejam indisponiveis.

Confirme candidata, gates, controles instalados e recuperacao. Se a composicao exigir reconciliacao de Guardiao, assinador ou builder, use os mecanismos existentes, sem liberacoes genericas ou alteracao do painel sem evidencia causal. CI-only nao conclui essa etapa.

Antes de acionar GO DEPLOY, confira se ja existe execucao do mesmo SHA em andamento ou concluida; acompanhe-a em vez de repetir a publicacao. O botao deve apresentar o SHA realmente integrado e autorizado; uma branch isolada nao aparece automaticamente em main.

Preserve trabalho local antes de sincronizar pastas. Mudanca apenas documental em main nao comprova alteracao do runtime produtivo. Registre por separado a versao do codigo, a versao instalada, a autorizacao e a execucao.

### Leitura do painel

Abra `Optimus Deploy` pelo atalho local. O Audit informa a versão ativa do backend e o GitHub informa a disponível. O painel acompanha jobs e etapas durante a publicação e exibe eventos sanitizados quando o GitHub disponibiliza os logs. A aba do frontend é informativa. O painel só mostra tempo de indisponibilidade quando há amostra.

### Caminho `full_image` por perfil fechado do Guardiao

Use esta estrategia somente quando o perfil do Guardiao a exigir e o `workflow_dispatch` indicar `image_strategy=full_image`. O perfil atual de observabilidade de ingresso fixa base, ancestralidade e o conjunto/tipo/hash dos tres arquivos runtime autorizados. Como as imagens produtivas sao releases cumulativas derivadas, a imagem ativa imutavel e a baseline integral: o deploy compara o container ativo com essa imagem e constroi a candidata sobre ela, copiando do checkout limpo somente os tres arquivos fixados pelo perfil. Assim, codigo acumulado de publicacoes anteriores, `node_modules` e sistema operacional permanecem byte a byte; o build nao roda `npm ci`, `postinstall`, `apt` ou downloads.

Um manifesto sanitizado compara o container ativo com a imagem ativa imutavel e essa imagem com a candidata. O manifesto inclui arquivos runtime, hashes/modos, symlinks, arvore completa de dependencias, Node/npm e inventario Debian. A troca do Compose so ocorre se a primeira comparacao for identica e a segunda contiver exatamente o delta runtime permitido pelo perfil. Falha de leitura, mutacao do container, dependencia diferente ou delta adicional bloqueia antes da troca. Manifestos ficam apenas no scratch protegido do runner e nao incluem conteudo de arquivos.

O `backend-release.yml` continua selecionando somente a imagem do backend; env, mounts, PostgreSQL, `/data` e outros servicos preservam os mesmos gates e rollback descritos acima. Nao converta um perfil `full_image` em overlay nem amplie o conjunto aprovado por argumento manual.

O checkout `/opt/optimus/backend` e referencia historica e pode estar em HEAD destacado com modificacoes locais; `git pull` ou build dele sao proibidos nesse caminho. O overlay de imagem nao autoriza mudar `/data`, PostgreSQL, flags ou estado do Mensageiro.

Nunca:

- use `docker compose down`;
- remova volumes;
- recrie PostgreSQL sem plano e autorizacao;
- altere env/flags junto de deploy sem escopo explicito;
- limpe ou substitua `/data`;
- use Railway como baseline.

## Canais de consulta operacional

- Codigo e CI: consulte o repositorio oficial e os runs do GitHub Actions. O workflow de deploy acima e o mecanismo de publicacao, nao uma autorizacao para diagnosticos ou mudancas ad hoc.
- VPS Hostinger: use SSH somente quando a identidade do host e a autenticacao desta sessao estiverem comprovadas. Como alternativa, um workflow READ-ONLY explicitamente autorizado pode consultar o runner self-hosted `[self-hosted, Linux, X64]`. A existencia do runner nao prova acesso SSH local nem autoriza criar/executar workflow sem escopo aprovado.
- No host autorizado, localize o checkout `/opt/optimus/backend`, Compose `/opt/optimus/infra/compose.yml` e bind `/opt/optimus/data -> /data`. Para infraestrutura, consulte metadados de container, imagem, mounts, health, restart/OOM e logs sanitizados com janela e cobertura verificadas; configuracoes de modulo seguem seu contrato proprio. Nao imprima `docker compose config` completo, `.env`, auth ou dados privados.
- Banco: identifique o esquema antes de consultar. Use transacao READ ONLY, `statement_timeout`, filtros indexados e limites; nunca interprete ausencia de log sem confirmar cobertura.
- API publica: `https://go.optimuspromo.com.br`; frontend: painel Vercel do projeto `optimus-promo/optimuspromo` e dominio `https://www.optimuspromo.com.br`. Confirme deployment Production e source SHA no painel; nao infira Production pela branch local ou por um Preview READY.

## Baseline obrigatoria

Antes de mudar producao, registre SHA/tree, status Git, container/image IDs, restart/OOM, Postgres health, mounts, hashes de Compose/env, flags relevantes, HTTP local/publico e CPU/RSS. Nao exponha valores secretos; registre apenas hashes e flags nao sensiveis.

## Deploy controlado

1. Prove que o candidato parte do SHA ativo ou preserva integralmente sua ancestry.
2. Prove diff, testes, status limpo e rollback.
3. Atualize somente a branch/SHA autorizada.
4. Acompanhe o workflow ate conclusao real.
5. Confirme o SHA efetivamente implantado e repita a baseline.
6. Preserve evidencias antes de rollback.

Rollback nao e `reset --hard` improvisado. Antes do deploy, comprove que a imagem anterior ainda existe pelo ID/digest exato, que uma tag protegida aponta para esse mesmo ID e que o Compose pode selecionar essa imagem sem recriar PostgreSQL ou tocar `/data`. Se esse caminho nao estiver disponivel, prove uma reconstrucao controlada de SHA anterior antes de chamar o rollback de operacional. Registre a imagem e o SHA efetivamente ativos depois de qualquer reversao.

### Exceção fechada: hotfix Baileys ServCel 6.7.22

- Somente o perfil hash-pinned `baileys_buffer_patch` do Guardião autoriza uma etapa adicional no build derivado da imagem ativa. Base obrigatória f50e8a29 e ancestralidade do hotfix83b9f556; três arquivos runtime exatos, sem modificações funcionais posteriores. Dockerfile, postinstall, package.json, lock e dockerignore devem continuar nos hashes integrais da base.
- O Dockerfile gerado pelo Guardião faz somente FROM da imagem ativa verificada, COPY dos três arquivos autorizados, um RUN node fixo do instalador revisado e USER node. Não executa npm/postinstall, rede, comandos de usuário ou leitura de secrets; não monta /data. A versão6.7.22 e os três hashes de dependência antes/depois são exigidos. Qualquer divergência interrompe antes da troca.
- O script/workflow oficial mantém a mesma allowlist, imagem-base, ancestralidade, hashes de runtime, Compose efetivo, env/mounts, PostgreSQL, readiness e rollback. Não é autorização para qualquer script sob scripts/, Dockerfile alterado, instalação genérica ou atualização Baileys. O Fast-Ship utiliza workflow_dispatch no SHA autorizado.
- CI usa base fictícia limpa construída do mesmo SHA, duas construções sem cache/rede do Dockerfile gerado e verifica os mesmos hashes de código nas imagens. Isso prova reprodutibilidade do conteúdo autorizado, não igualdade de metadados/IMAGE IDs entre builds. Não usa imagem, dados ou volumes da VPS. A publicação futura requer reconfirmar a base real e rollback.

## Frontend

- Runtime homologado `nodejs22.x` via Nitro em `vite.config.ts`.
- Preserve políticas e avisos do Vercel/TanStack.
- Confira build, versão efetivamente ativa e HTTP indicado na publicação. Um Preview READY ou push isolado não comprova implantação produtiva.
- Use o fluxo de staging e promoção Fast-Ship somente após homologação e instalação. A referência anterior continua registrada para recuperação.

## Extensao

Empacote a partir de uma tree Git comprovada, com `manifest.json` na raiz. Exclua `.git`, testes, logs, backups, credenciais e temporarios. Registre versao, commit/tree, SHA-256, tamanho e quantidade de arquivos. Publicacao/instalacao exige gate humano.

## Evidencia temporal

Mantenha IDs e hashes atuais em [EVIDENCE-REGISTER.md](EVIDENCE-REGISTER.md), nao neste contrato.

## Backup manual de codigo

Registre caminho, branch, HEAD, estado Git e referencias separadas de frontend e extensao. Um commit WIP local preserva trabalho, mas nao transforma a branch experimental em codigo aprovado para producao. Nao use copia espelhada nem substitua a pasta oficial por uma worktree antiga.

Nao envie sem protecao adequada `.env`, chaves, tokens, cookies, sessoes WhatsApp, dados pessoais, dumps de producao ou arquivos temporarios. `node_modules` e artefato reinstalavel, nao parte do backup de fonte. O backup do codigo nao substitui plano de backup de `/data` ou PostgreSQL.
