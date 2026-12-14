# Reconciliação focal da publicação V2 com G78

Tarefa: preservar a V2 aprovada e as correções realmente presentes na imagem G78.
Área: dois arquivos runtime, identidade/classificação; risco 4 iniciado somente leitura.
Reversibilidade: branch isolada; imagem G78 e recuperação permanecem intactas.
Contratos: oferta, identidade, marketplaces, classificação, deploy e multiworkspace.
Persistência: nenhum schema, dado, sessão ou reprocessamento. Sem rede nova no runtime.
Superfícies permitidas: classificador, importer e validação hash-pinned do builder.
Áreas congeladas: Mensageiro, fila, créditos, Auto-Clean, configurações comerciais.
Decisão: publicação protegida já autorizada pelo proprietário; nenhum gate é dispensado.

A leitura root dos nove arquivos da G78 confirmou sete iguais à base Git e dois diferentes. Ambos correspondem byte a byte aos blobs preservados no commit oficial ea646879d6167a9a935d65bff018d1a9aec7699b:

- classificador-categorias.js: SHA256 1fd58da388e59329d9e6bdf9aae3426635ad9b68eb87aa97d95c7d7de781b00a, blob dc8fc78bf0fe41efb29917c1bcf7605168e198b6.
- importer.service.js: SHA256 e4d9d8fd6bfde76942c58902058cd260492fd3a09bc4f7b2af75e64c5cd827e3, blob 238b551a41e7409564b9b1ecc72a0c8656e51b62.

O commit é prova de conteúdo, não autorização para copiar sua árvore inteira. Somente os dois arquivos observados foram usados para composição. O importador produtivo contém correções de título/imagem ML, retry e callback Magalu ausentes na base Git da PR103. Substituí-lo pela candidata anterior perderia esses comportamentos. O bloqueio validate_runtime_hashes foi correto.

Aplicou-se merge de três vias: conteúdo produtivo comprovado + delta da PR103 em relação à base Git G78. O único conflito foi a expressão de título canônico no normalizador: preservada a concatenação canônica produtiva e adicionada somente a projeção limitada de atributos V2. O delta efetivo no importador produtivo permanece 22 inserções e cinco remoções. Funções externas à normalização/classificação devem permanecer textualmente idênticas ao runtime comprovado.

O builder só pode admitir esses dois hashes de base mediante escopo fechado: mesma imagem/source G78, nove runtime exatos e todos os hashes candidatos aprovados. Os sete demais caminhos conservam comparação Git normal. A integridade do container contra sua imagem imutável também é verificada para os dois caminhos reconciliados. Nenhuma aceitação por hash encontrado, wildcard ou geração genérica.

O Guardião identificou uma divergência documental adicional no teste de ordem de imagem ML: a base Git espera Work antes do backend; o importador produtivo resolve a imagem oficial antes do fallback Work. O teste original falhou identicamente na fonte G78 preservada e na candidata. As expectativas de ordem foram reconciliadas com as sequências exatas dos sete cenários reproduzidos, sem alterar o runtime ou dispensar identidade, afiliação, preço, cache de produto correto e retry. Um teste permanente executa o mesmo contrato completo contra ambas as implementações. O perfil de publicação deve fixar também os hashes antes/depois dessa revisão do teste; não se aceita uma exceção genérica de testes.
