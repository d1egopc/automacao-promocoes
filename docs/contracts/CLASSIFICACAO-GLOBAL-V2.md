# Classificação Global V2

Tarefa autorizada pelo proprietário sobre G78, commit 52cbf97088484354f851a0152ae6abed2d6891ec.
Área de risco 3, classificação e destinos multiworkspace. Trabalho isolado, reversível por Git. Publicação depende da imagem exata e recuperação qualificada pelo Maintenance vigente.
Contratos envolvidos são taxonomia, segurança, classificação, destinos, templates e performance. Sem migração produtiva ou reprocessamento de fila.
Capacidade aplicada é revisão transversal local com testes integrados. Escalar se houver alteração de identidade, regra comercial ou persistência operacional.
Superfícies permitidas são classificadores existentes, utilitário de destinos, endpoint autenticado de taxonomia e frontend de Destinos, testes e CI.
Dados comerciais, afiliação, sessões, cupons, preços, TTL, ACK, fairness, Mensageiro G78 e controles do Maintenance permanecem protegidos pelos gates existentes.

As duas exportações descrevem a mesma amostra de 2.626 publicações. O replay verifica equivalência por multiconjunto de data, minuto, título, marketplace e categoria. Os 2.311 agrupamentos por marketplace e título normalizado não comprovam SKU único.
A exportação registra 346 Diversos e sete categorias ausentes. No replay por título G78 há 411 Diversos, formados por 344 Diversos históricos, 66 específicos históricos e uma ausência. Dois Diversos históricos passam a específicos. A entrada do replay contém somente título e marketplace, sem a categoria e os metadados do pipeline original. Logo a diferença não comprova regressão produtiva.

Candidata inicial tinha 325 Diversos. Sua reconstrução delimitou os 325 casos para triagem, preservada nos artefatos locais da missão. A candidata corrente tem 156. A triagem por título distingue ausência de identidade, finalidade insuficiente, modelos a confirmar, lacuna de taxonomia, segurança e classificação. Marcas isoladas, nomes comerciais ambíguos e armas não recebem categorias especulativas.

A referência de 68 títulos foi usada no desenvolvimento. G78 acerta 40 e a candidata 59, sem regressão dos 40. Esta amostra foi inspecionada durante a implementação e não constitui avaliação independente nem estimativa populacional. Ainda é necessária curadoria de avaliação separada, além dos gates comerciais e análise dos casos remanescentes antes da publicação.

O contrato existente recebe subcategoria e secundárias justificadas. O classificador shadow reaproveita as mesmas famílias contextuais. O roteamento legado recebe secundárias somente com adesão explícita. IDs de subcategorias incluem a categoria pai para impedir colisões. Seleção do pai inclui seus filhos, sem migração de configurações. A análise de destinos verifica uma decisão por destino, isolamento e marketplace.

A diretriz atual altera a lanterna tática militar para Pesca e Camping com Iluminação e Elétrica secundária. A expectativa histórica específica foi atualizada somente para esse caso e passou a exigir a secundária. Os demais controles permanecem.

A validação CI é exclusiva da branch isolada. G78 continua sendo a referência produtiva até aprovação técnica, qualificação e publicação protegida. Nenhuma meta de 99,9% foi comprovada.

A revisão dos 325 casos iniciais chegou a 156 abstenções no replay. A triagem distingue também suspeitas pendentes de revisão; saída de Diversos ainda não equivale à confirmação de acerto. No corpus título-only a redução relativa à G78 é 255/411 (62,04%).
Uma segunda amostra de 29 títulos, sem sobreposição com os 68 do desenvolvimento, foi rotulada após congelar as regras desta rodada e antes de avaliar suas predições. Baseline e candidata acertam 23/29. Não é revisão independente e não cobre toda a população.
O gate legado de Ketchup Tradicional declaradamente em Limpeza foi ajustado para exigir Alimentos e Mercearia pela identidade explícita, conforme diretriz V2. Os controles de categoria oficial ancorada permanecem. Duas expectativas históricas mudaram nesta missão (ketchup e lanterna tática), de forma documentada.

## Rodada de revisão dos 156 remanescentes e 255 mudanças

A triagem cobre individualmente as 156 publicações, agrupadas em 151 títulos exatos. Foram registrados 14 casos sem identidade, 13 de taxonomia ou política insuficiente, 70 de marca/modelo sem tipo explícito, 20 acessórios com finalidade insuficiente, 33 produtos especializados, quatro problemas de normalização e dois kits com identidade insuficiente. As hipóteses que dependem dos atributos originais continuam assinaladas como pendentes.

A revisão das 255 reclassificações expôs duas categorias principais indevidas (árvore de Natal e sacos a vácuo) e duas subcategorias indevidas (chuveiro e cadeiras). As correções passam a ser verificadas por título no teste permanente, com destinos principal/subcategoria, adesão explícita, isolamento e unicidade. Esta é curadoria local por título, não revisão independente do produto.

Nova candidata tem 138 Diversos. A redução acumulada em relação aos 411 do replay é 66,42%. As 18 novas saídas se apoiam em tipos explícitos ou normalização, como rádio comunicador, martelo de prego, impressora 3D e vara com comprimento e libragem. Marcas e modelos sem identidade oficial permanecem pendentes. A revisão dos 255 permanece integral e agora também corrige subcategorias inadequadas que a métrica de Diversos não revelava.

Tipos estruturados e finalidade são consumidos no mesmo avaliador para títulos genéricos limitados. Conflitos de tipos no mesmo kit são retidos. O normalizador real é testado com atributos sintéticos declarados, inclusive atributos conflitantes e título específico contraditório. Não há payloads originais completos das 2.626 publicações nas exportações; portanto, comparação real título versus atributos completos da mesma amostra ainda não está comprovada.

A materialização de jogos familiares revelou que UNO voltava a ser retido ao carregar sua categoria Brinquedos, por conter o público Adultos no título. A exceção é delimitada a jogos de cartas/tabuleiro com evidência familiar; conteúdo sexual explícito continua bloqueado.

Os 265 testes anteriores foram preservados e a suíte agora tem 271 testes aprovados. Frontend tem cinco testes, incluindo persistência/recarga e representação do JSX real do seletor (expansão, pai, seleção parcial e opt-in), além dos três anteriores. As expectativas antigas alteradas de ketchup e lanterna continuam explicitamente documentadas.

Benchmark local alterna cinco rodadas após aquecimento, ambas versões no mesmo processo. No ensaio, CPU mediana 485→453 ms por lote de 2.337 títulos exatos e p95 0,3911→0,3918 ms por classificação. Memória final conjunta 56 MiB. As quantidades diferem dos 2.311 agrupamentos normalizados do golden porque o benchmark mantém títulos exatos. Resultados não estimam desempenho de produção. O CI repete a medição na plataforma Linux/Node24.

As PRs #103 e #5 permanecem em rascunho. Publicação suspensa conforme instrução do proprietário. Pendências incluem a validação com atributos originais, ampliação da avaliação cega de todas as categorias/marketplaces e decisões de taxonomia/política para identidades ainda não representadas.

Na revisão adicional, uma inferência de óleo de limpeza com fragrância para cosmético foi retirada por insuficiência do título. O total passa a 139 Diversos (66,18% de redução), com 17 novas saídas verificadas entre as 156 publicações. As identidades sem evidência permanecem em revisão.
A configuração atual sanitizada dos dez destinos DiegoPC foi obtida pelo Audit oficial, sem shell ou alteração produtiva. Projeção das 255 publicações verifica preservação dos destinos gerais e ausência de duplicação, limitada a categoria e marketplace. Horários, origem, limites e execução efetiva não são comprovados por essa projeção.
Os dois débitos preexistentes foram confirmados pelo relatório CI 49359811122, ambos com fingerprints idênticos aos da base e ao CI anterior, sem novas falhas. O frontend passou no CI 49359863405. A rodada final inclui mais um teste de projeção nos destinos atuais, totalizando 272 no backend e cinco no frontend.

A revisão global também cobriu as 25 publicações que mudaram entre categorias específicas. Corrigiu chuveiros eletrônicos desviados por cromado e panela de pressão elétrica confundida com utensílio passivo. A nova referência exige tratamento por eletrificação e conserva cada decisão revisada. Esta verificação é adicional ao conjunto de 255 saídas de Diversos. Total da suíte backend 273 testes.

## Amostra produtiva de 25 registros e alimentação dos atributos — 14/12/2026

Tarefa: validação integrada da Classificação Global V2 com os campos produtivos disponíveis.
Área: classificação e normalização do importador.
Risco: nível 3, transformação compartilhada no pipeline.
Reversibilidade: delta Git isolado; não há mutação de dados produtivos.
Contratos tocados: taxonomia, proveniência, isolamento, destinos e performance.
Persistência/dados: preservação de atributos técnicos no metadata já existente, sem SQL ou migração.
Performance: projeção de até 32 atributos, valores limitados; sem I/O ou consultas novas.
Superfícies: helper funcional, normalizador existente, testes, documentação e CI-only.
Capacidade mínima segura: revisão integrada de backend/frontend e invariantes comerciais.
Justificativa: a normalização descartava campos técnicos do DTO antes da classificação/materialização.
Condição para escalar: alteração de prova de identidade, elegibilidade, afiliação ou contrato comercial.
Modo inicial: leitura e reprodução isolada, seguidas de correção focal.
Rollback: nenhum deploy autorizado nesta rodada; G78 preservada.
Arquivos permitidos: classificadores, normalizador, testes/fixtures e workflow CI existente.
Áreas congeladas: Mensageiro G78, fila, TTL, fairness, ACK, preços, cupons, imagem, conversores e Maintenance.
Decisão humana necessária: publicação coordenada continua pendente, sem merge das PRs #103 e #5.

O proprietário forneceu uma leitura sanitizada de 25 registros, em seis IDs de marketplace. AWIN e KaBuM pertencem à mesma família comercial; não há amostra Magalu. Esta coleta contém somente os caminhos selecionados, não os payloads completos. Os 25 valores null em categoriaMarketplace não demonstram ausência de hierarquia em todos os caminhos.

Consultas oficiais posteriores de jobs/ofertas, limitadas por ID, encontraram 13 retenções V2, duas retenções por expiração e dez ofertas em fila. Uma leitura de oferta falhou; a retenção correspondente foi comprovada pelo job, sem inventar o resultado ausente. Os oito títulos persistidos vazios estão retidos. Fila não comprova publicação ou ACK e o estado posterior não reconstrói o horário original.

A sequência de código observada é adapter -> validação da prova de título/produto/ocorrência -> normalizarOfertaImportada -> gravarOfertaEngine -> Oferta Universal. Título do importador e ID isolado não substituem uma prova válida. Sem identidade suficiente, a normalização pode esvaziar o título e a categoria genérica antes de persistir a retenção. A Oferta Universal usa o título dessa oferta, portanto o vazio correspondente não demonstra corrupção de banco nem publicação sem identidade.

A categoria bruta Amazon/Shopee/Mercado Livre é um placeholder no retorno dos importadores HTML atuais. O contrato já documenta essa limitação. Não é hierarquia oficial. AliExpress já extrai categoria/hierarquia em respostas oficiais aceitas e a transporta no produto e no campo categoriaMarketplace. A evidência em memória é selada; JSON persistido não recupera esse selo automaticamente.

A reprodução na base G78 demonstrou perda de tipo/atributos fornecidos no nível superior do DTO mesmo com prova técnica válida. A candidata projeta somente campos técnicos limitados para metadata.produto antes da classificação, mantém marca/modelo como dados, normaliza atributos já disponíveis e conserva a evidência oficial validada no transporte e no metadata. Não cria prova ausente, não revalida JSON de cliente, não altera preço/cupom/imagem/link/âncora e não libera retenções.

A materialização inicial também descartava o resultado funcional quando a categoria anterior era genérica e não havia divergência com categoria específica. O caminho passa a reutilizar a mesma decisão de alta confiança para categoria genérica. As proteções de título, segurança e categoria ancorada permanecem.

Os dez casos pedidos pelo proprietário têm regressão permanente sanitizada. Chave para tubos e bits com encaixe/ponta são ferramentas por tipo; aparador de pelos é higiene pessoal; toalha de banho é utilidade doméstica. Marca ou modelo isolado não basta. Dolce Gabbana Light Blue sem tipo/hierarquia comprovada continua em Diversos. A candidata não infere perfume apenas por reconhecer o nome comercial. Os casos de pesca, Rexona, vestido, controle e teclados exercitam o diagnóstico do título do importador separadamente, sem promovê-lo a título autorizado.

G78 e V2 recebem os mesmos campos em três modos explicitamente separados. No modo persistido disponível, Diversos passa de 12 para 9, com quatro mudanças. Por título persistido, 13 para 9. No diagnóstico isolado do importador, 11 para 8. Os oito títulos ausentes e o nome comercial sem tipo explicam as nove abstenções do modo persistido V2. Não são métricas de precisão populacional nem prova de elegibilidade.

A revisão histórica continua com 139 Diversos entre 2.626 publicações, redução de 66,18% sobre 411. Os 255 casos retirados de Diversos e as 25 mudanças entre categorias específicas continuam passando. A validação visual em navegador usou o JSX e componentes reais do seletor em laboratório local isolado, com seleção total/limpeza, expansão, subcategoria sem pai, opt-in de secundárias, salvar e recarregar. A persistência visual foi local de laboratório; o contrato de configuração/API continua coberto pelos cinco testes frontend já aprovados. Não houve alteração de configuração produtiva.

Os campos técnicos originais já presentes em metadata.produto permanecem intactos, inclusive atributos não consumidos pela classificação. A projeção limitada complementa somente campos ausentes; não reduz o registro original nem reescreve contratos comerciais. Teste de regressão exige essa preservação.
