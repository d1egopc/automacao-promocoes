# Qualificação após rollback — proposta separada, não instalada

Esta proposta resolve a escolha da baseline para qualificar uma reconciliação. Não altera `guardian-v1.cjs`, não libera `D` genericamente e não modifica o workflow de deploy, Submitter, builder, assinador, AutoRollback, Auto-Clean ou Solenoide. Não instalar junto da candidata de produto sem revisão separada dos controles.

## Procedimento oficial existente

`PRODUCTION-DEPLOYMENT.md` registra que o broker reconcilia a baseline CI após recuperação confirmada. A implementação de controles inspecionada possui `reconcileBaseline`: calcula a baseline pela autoridade/estado, valida o predecessor, grava atomicamente `ci-builds/current.json` e relê a gravação. O Submitter `--baseline` devolve o par SHA/imagem e rejeita divergência com a autoridade Maintenance. A ausência de validação não pode ser suprida por fixar uma G99 num argumento.

O workflow `deploy-backend-vps.yml` já usa esse reader na VPS e passa seu SHA ao Guardião. O CI de branches usa `merge-base(origin/main, HEAD)`. Depois de rollback, essa base histórica pode conter arquivos que nunca permaneceram publicados. O gate genérico trata as retiradas como exclusões; o erro está em aplicar a baseline histórica à comparação produtiva.

Não foi encontrado, nos contratos e controles inspecionados, um procedimento já conectado para qualificar uma PR externa por essa autoridade mantendo sua tree imutável. As reconciliações anteriores de controles usam planos/hash exatos e autorização separada; não são uma exceção genérica para apagar arquivos.

## Proposta

Auxiliar exclusivamente CI em `.github/scripts/guardian-reconciliation.cjs`; sem alteracao na allowlist do Guardiao. O CI existente executa explicitamente os 22 testes novos, alem dos seus gates existentes.

Novo workflow somente `workflow_dispatch`, a partir de `main`, com três SHAs explícitos: head da reconciliação, main histórica preservada e candidata aprovada. Uma etapa em runner descartável falha explicitamente fora da referência/evento confiáveis, evitando um resultado verde com todas as etapas ignoradas.

Dois jobs self-hosted executam somente a leitura já existente `optimus-release-submit --baseline`, antes e depois da qualificação. Não fazem checkout, instalação, build, assinatura ou acesso a arquivos da candidata. Divergência SHA/imagem ou erro do reader encerra a qualificação. Não há fallback para main, tag, cache, artefato enviado pela PR ou baseline digitada pelo operador.

O job que executa código usa runner GitHub hospedado. Controlador confiável e candidata ficam em checkouts separados, com credenciais não persistidas. O controlador e o Guardião são lidos da referência confiável do workflow, nunca substituídos pelos scripts da candidata.

O qualificador exige:

1. Checkout limpo e SHA exato; dois pais exatos: main histórica e candidata aprovada.
2. Baseline ativa ancestral dos dois pais e da head; ambos os pais preservados.
3. Tree completa da head igual à candidata explicitamente aprovada, incluindo arquivos e modos.
4. Guardião da candidata igual ao controlador confiável. Deploy, assinador, receita e dependências iguais à baseline publicada.
5. Cada arquivo removido em relação à main histórica ausente também na baseline ativa. Um arquivo publicado não pode ser removido sob a alegação de restauração.
6. Guardião original executado pelo seu CLI público, com `--base` vindo exclusivamente do reader confiável. Permanecem as rejeições de exclusões reais, caminhos desconhecidos, modos, receitas e falhas de testes. Nenhum status é convertido em PASS.
7. Mesma autoridade no fim da janela, por nova leitura protegida. Um relatório antigo não autoriza publicação posterior; o deploy continua relendo e validando sua própria autoridade.

O par JSON não é autêntico só por ter formato válido. A confiança vem do job estático que chama o reader instalado. A variável de ambiente usada na ponte só é confiável nessa cadeia. Provas locais por Audit são identificadas como locais e não substituem essa execução remota.

## Limites e integração pendente

O relatório é CI-only, explicitamente `activationAuthority=false`; não é envelope de release nem autorização de deploy. O workflow não possui segredos de assinatura, escrita de status/branch rules ou etapa de publicação.

A PR de produto não deve receber estes arquivos: sua tree aprovada permanece imutável. A proposta fica em branch separada de controles. A futura integração precisa definir a referência confiável do controlador e o vínculo do resultado com o SHA avaliado, pelo procedimento oficial de reconciliação dos controles; não basta fazer cherry-pick indiscriminado na PR de produto. Integrar o controlador na mesma main também altera sua tree e exige rever a composição efetivamente integrada antes de qualquer GO.

Um dispatch deste workflow não apaga nem transforma em sucesso o check histórico já falho da PR. Nesta preparação não foram alterados requisitos de branch, checks obrigatórios ou permissões para contornar esse check. A adoção como qualificação oficial exige aprovação separada; não se deve integrar ignorando uma verificação obrigatória falha.

Antes da integração autorizada: revisar os quatro arquivos desta proposta e seus hashes, qualificar em runner oficial com fixtures e reader permitido, confirmar que nenhum trecho de código candidato roda no self-hosted e preservar os controles de publicação. Depois, qualificar o SHA imutável pretendido e sua tree, sem reaproveitar um resultado local como CI remoto. Nenhum destes passos de instalação/publicação foi executado nesta preparação.
