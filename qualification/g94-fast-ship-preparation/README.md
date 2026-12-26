# Preparação Fast-Ship G94 — candidata d24847c9

Status: PREPARAÇÃO PARCIAL. Publicação, perfil de build e controles instalados ainda NÃO qualificados.
Nenhuma alteração no Guardião, assinador, Submitter, builder, broker ou runtime é feita por este pacote.

## Classificação
Tarefa: preparar qualificação fechada de publicação Auto-Clean G94.
Área: Fast-Ship / Maintenance.
Risco: crítico (dependências, recuperação e exclusão produtiva).
Reversibilidade: estes arquivos são auxiliares; nenhuma operação produtiva.
Contratos: PLATFORM-TOPOLOGY, PRODUCTION-DEPLOYMENT, AUTO-CLEAN e AGENTS.md.
Persistência/dados: nenhuma leitura de conteúdo produtivo ou escrita em /data.
Performance: git local e uma consulta docker inspect opcional.
Superfícies: backend oficial e controles protegidos existentes.
Capacidade mínima segura: Sol Alto para preparar revisão; escalar se o estado real divergir.
Modo inicial: READ-ONLY.
Rollback: exige imagem real preservada e vínculo oficial; não comprovado nesta sessão.
Permitidos: somente estes quatro arquivos de qualificação.
Congelados: Baileys, dependências, Mensageiro, adaptadores e Auto-Clean.
Decisão humana: GO DEPLOY por SHA exato; exclusão física requer autorização separada.

## Evidência verificada
- GitHub: CI 51853676977 success para d24847c94a191cd26095e518a894c672ab48a723.
- Árvore integral: b32a6b246fbd70c910fdf8fb8955558bddc4f81b.
- main consultada: a14152f991b38db8809f6e9b88142e2f075166b1.
- O manifesto fixa modos e blobs dos 39 arquivos do delta contra essa base.
- Guardião da candidata bloqueia Dockerfile/package.json/package-lock.json com full_image_build_not_supported_by_guardian_v1.
- O assinador rejeita esses caminhos quando tratados como runtime; liberar apenas o Guardião não cria uma via de build compatível.
- O workflow oficial exige main e source_sha igual ao SHA do dispatch. Esta PR não altera nem contorna essa condição.
- Os snapshots históricos dos controles no repositório Maintenance não provam identidade dos controles instalados hoje.
- O FAIL Mercado Livre continua BASELINE_DEBT segundo o relatório fornecido; não foi reexecutado neste pacote.
- Os IDs de imagem de laboratório são .Id de Docker, não manifest digests de registro. A recuperação de laboratório também foi construída com MENSAGEIRO_V3_RECOVERY_DISABLED=true; sua configuração não deve ser presumida adequada à recuperação produtiva.

## Uso somente de leitura
Este pacote deve ficar fora do checkout da candidata. O checkout usado deve estar limpo no SHA EXATO original; esta PR tem outra árvore e não é uma nova candidata de runtime.

```sh
node /caminho/externo/g94-fast-ship-preflight.test.cjs
node /caminho/externo/g94-fast-ship-preflight.cjs /checkout/limpo/d24847c9 NOME_REAL_DO_CONTAINER_BACKEND
```

O nome do container deve vir do inventário autorizado; não foi presumido.
A consulta Docker só coleta identidade, saúde, reinícios/OOM e nomes de flags incompatíveis. Nunca retorna valores de secrets/env.
O comando sempre termina com código 2: fonte válida e flags desativadas não provam qualificação produtiva.
O JSON do perfil contém o estado desejado das flags; não é aplicado pelo script. É obrigatório verificar o ambiente efetivo do container antes de abrir tráfego.
Nenhum uso deste script autoriza deploy, restart, edição de Compose/env, exclusão ou alteração de sessão.

## Menor correção ainda necessária
1. Obter, por canal já autorizado, baseline atual e hashes dos controles protegidos, existência da imagem de recuperação e vínculo oficial de rollback.
2. Reconciliar uma exceção fechada no mecanismo EXISTENTE para o delta fixado: receita e lock exatos, dependências resultantes, configuração OCI e runtime integral contra a imagem ativa cumulativa. O build isolado do source não comprova preservação do runtime acumulado em produção.
3. Fazer Guardião, assinador, Submitter e builder aceitarem a MESMA prova. Fixar antes/depois dos controles no instalador existente. Não retirar bloqueios genéricos, não executar npm/postinstall arbitrário nem trocar o mecanismo de assinatura.
4. Homologar esse caminho com imagens temporárias e recuperação oficial. Preservar todos os testes da candidata já aprovados; repetir somente o necessário para a mudança dos controles.
5. Apresentar o SHA e a operação concreta para GO DEPLOY. Após instalação autorizada, conferir sessões/grupos, Signal, captura, fila e ACKs naturais. HTTP 200 sozinho não comprova continuidade.
6. Após autorização de limpeza, medir arquivos removidos, bytes lógicos e alocados, além de disco livre e crescimento concorrente. Rollback da imagem não restaura arquivos excluídos.

## Limitação operacional desta sessão
Sem chave/agente SSH configurado, sem Docker e sem checkout oficial local. Clone via rede restrita foi negado. GitHub foi consultado pelo conector autenticado.
Não foram criados workflows self-hosted de diagnóstico, nem reutilizado deploy para leitura.
Não houve merge, instalação, deploy, restart ou exclusão. Nenhum byte recuperado foi medido.
O bloqueio só pode ser encerrado após acesso autorizado ao estado atual da VPS e qualificação dos controles.

