# Reconciliação do runtime Shopee G79

Tarefa: publicar a correção de identidade aprovada preservando a âncora URL produtiva.
Risco: alto, iniciado somente leitura; dados/schema/permissões e contratos comerciais não mudam.
Escopo: adapter Shopee, gate fechado de equivalência do builder, testes e perfil exato existente.
Reversibilidade: branch isolada, imagem G79 preservada e vínculo de recuperação obrigatório.

O hash root 2f1cf02abf5ac42c111db712ae951c78e7607d5e6e4188c8870e034784e4b7bf coincide byte a byte com o blob 80c77c2f6db0c9e67ea93b8cb4521a2ec85b03c6, preservado no commit oficial 1bf1ec9e7b8023a9e38432bdeca25518934d3ee9. Somente esse arquivo é referência de conteúdo; sua árvore inteira não é copiada.

Difere da base Git em uma linha: a preferência por candidato.link.url_original após recuperado.original. A candidata PR104 anterior perderia essa preservação da âncora. O merge de três vias manteve a linha produtiva e todo o delta aprovado de identidade, sem conflitos. AliExpress coincide com a base Git e mantém seu delta aprovado.

O builder continua comparando todos os hashes. A reconciliação só admite o hash Shopee observado quando base Git, imagem G79, dois paths e ambos hashes candidatos são exatos, e exige o mesmo hash da imagem imutável sem rede ou mounts. Outros conteúdos, bases, caminhos, dependências e contratos permanecem bloqueados. A qualificação precisa ser atualizada para a árvore exata, mantendo o artefato OCI assinado e recuperação G79 antes da ativação.
