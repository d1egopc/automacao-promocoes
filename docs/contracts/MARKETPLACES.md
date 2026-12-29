# Marketplaces

## Continuidade e prova

Fluxo comum: captura Radar/Clonador ou manual -> evento e links -> job por workspace -> adapter/importador -> oferta -> Fila Universal -> distribuicao -> ACK factual. Captura, oferta e imagem registradas nao provam, isoladamente, envio ou origem da imagem. Fatos datados e limites estao em `EVIDENCE-REGISTER.md`; confirme a versao em execucao antes de equiparar esta tree a producao.

Responsabilidades nesta tree:

- Mercado Livre: `modules/engine/importer/adapters/mercadolivre.adapter.js`, `modules/manual-v2/adapters/mercadolivre.manual.adapter.js` e `optimus-capture/adapters/mercadolivre.js`; preservar identidade, imagem oficial e fallback homologado, titulo, preco, cupom e afiliacao da workspace.
- Amazon: `modules/engine/importer/adapters/amazon.adapter.js`, `modules/manual-v2/adapters/amazon.manual.adapter.js` e `optimus-capture/adapters/amazon.js`; preservar produto, imagem, preco atual/anterior e cupom Radar e afiliacao por workspace.
- Shopee: `modules/engine/importer/adapters/shopee.adapter.js`, incluindo `escolherLinkShopee` e `prepararLinksContextuaisShopee`, e `modules/manual-v2/shopee-shortlink.js`; manter identidade, preco, cupom, links produto/resgate e afiliacao por workspace.
- AliExpress: `modules/engine/importer/adapters/aliexpress.adapter.js` (`escolherLinkAliExpress`, `importarAliExpressEngine`, `validarProdutoCanonicoAliExpress`, `converterLinksAlternativosAliExpress` e `provaAssinadaDaConversaoAliExpress`), `marketplaces/aliexpress/importar.js` e conversor por workspace. Enriquecer pelo PC quando comprovado; preservar APP/moedas, preco e cupom Radar, identidade e prova individual.
- Magalu: `optimus-capture/local-worker/magalu-image.js`, `modules/local-worker/`, `modules/engine/importer/adapters/magalu.adapter.js` e renderer existente. Worker Task adquire bytes oficiais; backend valida identidade/variante e integridade, materializa e usa cache; renderer usa copia local sem novo download CDN nesse caminho. Preservar afiliacao por workspace, condicoes Radar, limites e referencias compartilhadas. Nao flexibilizar produto ou variante.
- KaBuM/AWIN: `modules/engine/importer/adapters/awin.adapter.js` (`extrairUrlKabumDeAwin`, `diagnosticarDestinoAwin`, `converterOcorrenciasAwinKabum` e `importarAwinEngine`) e `optimus-capture/adapters/kabum.js`. Confirmar produto, destino e publisher da workspace; preservar preco PIX e cupom.

Os testes por marketplace e compartilhados constam no mapa abaixo. Presenca em Git nao garante selecao pelo Guardiao, execucao no workflow ou instalacao no Maintenance: comprovar cada vinculo no perfil efetivo. A suite PostgreSQL Magalu possui condicao de branch no workflow desta tree; execucao na branch de validacao nao comprova protecao automatica em outras releases.

## Recuperação focal dos caminhos existentes — base G81

- **Magalu/OneLink:** `magalu_identity_v1` comprova somente o vínculo da origem ao produto. Abrir/fechar a aba não comprova importação. O backend autentica worker/lease, valida capability, origem, ID, variante e frescor, e persiste resultado/cache antes do callback já existente `onIdentityResult`. Esse callback conserva o vínculo factual e não reabre jobs terminais.
- **Recebimento versus cache Magalu:** o resultado novo do worker conserva o limite de dez minutos. O serviço mantém o cache já validado por até seis horas. O adapter revalida a identidade nesse mesmo contrato apenas nos pontos que consomem o getter autenticado do cache, com `validatedAt`/`expiresAt` coerentes e expiração exclusiva. Cache inexistente, expirado, com prazo maior, origem/ID/variante divergentes continua recusado. Preço/cupom do Radar, imagem oficial e afiliação continuam verificações independentes. O cache não renova o frescor comercial nem autoriza reenvio.
- **AliExpress:** cada ocorrência PC/APP/Moedas conserva URL original, conversão e prova assinada do workspace. Configuração presente não comprova conversão. Link curto sem identidade expandida é enviado aos mecanismos existentes de resolução/importação, não classificado arbitrariamente como produto. A ausência completa de prova não permite reutilizar afiliação de terceiros nem fabricar identidade. Radar continua autoridade de preço/cupom. Falha de identidade e falha de conversão são condições distintas; nenhuma é resolvida por relaxar o gate final.
- **Redirect regional AliExpress:** somente uma PDP oficial `.com` com ID factual pode autorizar o próximo salto para o host exato `www.aliexpress.us`, por HTTPS, sem usuário/senha/porta e com a mesma rota `/item/<id>.html`. Não aceitar ingresso regional direto, subdomínios, host parecido, login, troca de produto ou salto seguinte fora desse vínculo. O resultado ainda depende da API existente confirmar a identidade e das conversões individuais da workspace. BRL/Brasil, fonte de preço/cupom e `source_values` da ocorrência original permanecem inalterados. Não tratar um redirect regional como prova de afiliação.
- **KaBuM/AWIN:** detecção AWIN não comprova destino KaBuM. `awin.adapter`/`link-role.service` precisam confirmar produto/destino antes do importador e conversor existentes. A presença de parâmetro `ued` sozinha não comprova uma PDP KaBuM. Deep link deve conservar destino e publisher do workspace. Preço PIX do produto principal não pode ser substituído por parcelamento, seller ou item relacionado. Pouca captura e rejeição de link são diagnósticos distintos.

O Golden existente `magalu-local-worker-identity.test.js` cobre a ligação do callback produtivo e o caso de identidade válida após espera superior a dez minutos, sem transformar resultado bruto antigo em cache. Conserva rejeições de origem/ID divergentes, cache expirado e prazo ampliado. Não modificar Taxonomia V2, destinos/exclusões, títulos gerais, histórico de erros ou agenda das listas para recuperar estes caminhos.

## Classificação Universal V3 — evidência existente, sem aquisição obrigatória

O contrato público `classificarCategoriaOferta` continua retornando uma string da taxonomia atual. `classificarCategoriaUniversal` reutiliza o mesmo classificador e acrescenta decisão sanitizada nos logs já existentes: categoria final, origem, fonte técnica fixa, motivo, confiança, divergência e baixa confiança. A confiança é qualitativa, não uma probabilidade calibrada. Não grava novos arquivos nem registra título, URL, credenciais ou afiliação nesses novos campos.

Corrigir categoria específica exige natureza factual inequívoca, como lubrificante de carretilhas/molinetes, brinquedo que imita ferramenta ou roupa de pesca com público explícito. Não classificar apenas por marca genérica, “linha”, “vara”, “óleo” ou “régua”. Roupa de pesca sem público/evidência suficiente permanece em Diversos; equipamento de camping não cria uma afinidade de pesca separada. Conteúdo adulto explícito não é classificado como infantil nem habilita uma categoria Adulto.

| Conector inspecionado | Dado efetivamente disponível no código | Uso e limite |
| --- | --- | --- |
| Mercado Livre | Importador HTML retorna `Mercado Livre`; identidade e fatos do produto existem, mas não entrega categoria oficial/ID/hierarquia à classificação | Aplicar identidade/título factual. Não presumir acesso à API de vendedores/categorias com credencial afiliada; nenhum lookup adicional |
| Shopee | Contrato importado retorna `Shopee`; GraphQL afiliado/conversor já existentes não fornecem hierarquia de categoria no DTO atual | Fallback existente; não solicitar scope de vendedor |
| Amazon | Importador HTML retorna `Amazon`; não há BrowseNode/ID/hierarquia no retorno atual | Fallback existente; token afiliado/tag não comprova acesso à Product Advertising API |
| AliExpress | A chamada afiliada já solicita `first_level_category_name` e `second_level_category_name`; ID de categoria só se presente na resposta | Preservar ambos os níveis e preferir o ramo específico conhecido. Mesmas chamadas productdetail/query e credenciais; fonte é distinguida e vínculo ao productId é obrigatório |
| Magalu | Parser já lê BreadcrumbList/meta e SKU, mas antes entregava apenas o penúltimo nome | Preservar até oito nomes. Promover a evidência oficial somente após HTTP 2xx, hostname oficial, SKU/canônica coerentes, título factual e ausência de bloqueio/divergência. Parse-only, HTML enviado, 403 e CAPTCHA não recebem proveniência oficial |
| KaBuM/AWIN | Importador HTML retorna `Gamer e Hardware`; AWIN usado para deeplink, sem feed de categoria/ID comprovado no caminho atual | Natureza factual pode corrigir casos inequívocos. Nenhum acesso AWIN feed é presumido |

O mapa externo aceita somente ramos conhecidos e tipos inequívocos da taxonomia interna, com limites de oito níveis/120 caracteres e identidade curta. ID opaco isolado e ramos amplos (“Sports & Entertainment”) não inventam categoria. Produto/tipo contraditório vence o rótulo externo; tipo e hierarquia oficiais incompatíveis sem título conclusivo ficam em baixa confiança. Os testes puros dos seis marketplaces/AWIN não comprovam disponibilidade real de API: somente AliExpress e o HTTP factual Magalu estão conectados a essa nova proveniência nesta candidata.

A origem oficial é marcada por objeto interno em memória, criado no conector após resposta/identidade válidas. JSON de cliente ou disco não restabelece essa marca; não basta declarar `fonte=oficial`. O cache técnico já existente do AliExpress preserva o produto validado, e o cache factual Magalu conserva somente a referência de prova já criada e os dados públicos permitidos. As regras de TTL, falha fechada para 403/CAPTCHA e limpeza de segredos desses caches permanecem. Categoria interna específica já persistida continua no contrato declarado, salvo correção factual restrita; não se declara “oficial” pela mera presença em cache.

As palavras das regras existentes são normalizadas/deduplicadas uma vez no boot, preservando o scorer em teste determinístico contra a base. Não há nova chamada externa, consulta PostgreSQL, fila, timer, escrita síncrona ou dependência da extensão no despacho. A extensão/Worker compartilhada continua com suas capabilities atuais de identidade/imagem; não há capability de categoria homologada, e nenhuma foi criada. PC desligado não bloqueia a classificação nem o RIO.

Radar/TeleRadar/Clonador continuam entrando nos adapters/normalização/serviço universal existentes; ofertas manuais e farejadores continuam usando o classificador compartilhado. A categoria é persistida em `engine_ofertas.categoria` e projetada no Template Universal pelo bloco já existente. Não modificar renderer, roteamento, destinos, ACK ou reprocessar ofertas persistidas.

Compatibilidade futura específica/abrangente é apenas projeto: uma relação como Climatização → Eletrodomésticos deverá ser opcional e decidida pelo destino, com teste de envio único. Nenhum pai/filho, expansão de seleção ou afinidade múltipla foi ativado nesta versão.

### Adendo focal V3 — natureza principal e compatibilidades propostas

Máquina/inversora de solda, alicate de reparo de relógios e lavadora de alta pressão são Ferramentas pela natureza explícita; marca não é requisito. Lavadora de roupas continua Eletrodomésticos. Peça, mangueira, manual ou brinquedo não herda a categoria da máquina apenas por citá-la. EDT/EDP precisa de volume ou identidade de perfumaria consistente; marca ou sigla isolada não constitui evidência. Os sete relatos iniciais e os cinco relatos posteriores têm fixtures separáveis de controles sintéticos de marcas alternativas e falsos positivos.

Calça com finalidade técnica de pesca declarada no produto (por exemplo, “para pesca” junto de material/atributos técnicos como Poly Ripstop) usa Pesca e Camping como categoria principal. Estampa ou tema de pesca, sem finalidade de uso, não basta. Roupa sem público comprovado não pode cair em Moda Feminina por causa da palavra genérica “calça”; quando a finalidade não define outra categoria, manter Diversos ou usar a categoria de vestuário somente com evidência de público. Não confundir finalidade de pesca com equipamento de pesca.

“Lava-roupas líquido” é Limpeza; lavadora/máquina de lavar roupa é Eletrodomésticos. Churrasqueira portátil não elétrica é Casa, Móveis e Decoração; churrasqueira explicitamente elétrica permanece Eletroportáteis. A especificação composta “Lite/Max Drag + peso em kg” pode identificar equipamento de pesca; “drag” ou um peso isolado não classifica.

**NÃO IMPLEMENTADO nesta candidata:** categorias compatíveis, finalidade como afinidade adicional e distribuição multicategoria. Lavadora de alta pressão pode futuramente ter afinidade de limpeza/eletrodomésticos; calça de pesca pode ter finalidade Pesca e Camping além da categoria de vestuário. Isso é proposta, não elegibilidade atual.

Contrato proposto para próxima etapa: manter uma categoria principal e representar afinidades separadamente, com fonte/confiança e política explícita do destino (opt-in). A lista de categorias selecionadas pelo cliente nunca é ampliada implicitamente; afinidade incerta não autoriza entrega especializada. A seleção deve unir destinos elegíveis e deduplicar por oferta/workspace/destino, preservando TTL, fairness, créditos, Histórico e ACK. Antes de implementação, exigir aprovação comercial e testes de principal/afinidade, opt-in/OFF, isolamento e exatamente um envio quando o destino aceita ambas. Nenhum adapter de distribuição, configuração de destino ou roteador é alterado por este adendo.

## Regra comum

### Diversos V4 — candidata de 29/10/2026, sem publicação

A missão V4 autoriza uma categoria principal Pesca e Camping para vestuário
explicitamente de pesca com função técnica comprovada (UV50/FPU/UPF, poliamida,
capuz/buff/touca/tube ou secagem rápida). Isso sucede, somente nesse recorte,
a decisão anterior de manter Diversos por ausência de gênero. Estampa/tema de
pesca, roupa infantil e roupa sem finalidade técnica permanecem nos gates
anteriores. Não cria afinidade, multicategoria ou autorização de destino.

Impressoras usam Periféricos; utensílios culinários e bagagens usam Casa, Móveis
e Decoração; higiene pessoal usa Perfumaria, Farmácia e Beleza. Não existem
categorias novas Informática/Impressoras, Cozinha/Churrasco ou Tática nesta
taxonomia. Faca/facão/tática/Rambo/Skinner/bainha isolados não comprovam camping.
Lanterna genérica é Iluminação e Elétrica; só finalidade outdoor explícita
seleciona Pesca e Camping. O grupo nunca é prova suficiente.

O helper funcional compartilhado marca decisões calculadas internamente para a
materialização focal já homologada. A Engine apenas passa descrição/atributos
já disponíveis à mesma classificação; não consulta API/Worker/IA. Nenhuma regra
de distribuição, categoria de destino, preço, cupom, afiliação ou fila é alterada.
Validação e limites detalhados em DIVERSOS-V4-20261029.md.

Cada marketplace tem identidade, links, prova de afiliacao e semantica de preco proprios. Nao copie fallback de um marketplace para outro. Mudancas devem cobrir adapter do engine, Manual V2, extensao, templates e consumidores afetados.

## Mercado Livre

- Identidade MLB aceita forma compacta e hifenizada e converge para a mesma identidade canonica.
- URL e `productId` divergentes falham fechados.
- Cupom exige contexto explicito de cupom; tokens tecnicos como `80MM`, `650W` ou `DDR5` nao sao cupons.
- Preserve permalink/canonical, titulo, imagem e fallbacks comprovados do Work Task/backend.
- Fontes: `modules/engine/importer/adapters/mercadolivre.adapter.js`, `modules/manual-v2/adapters/mercadolivre.manual.adapter.js`, `optimus-capture/adapters/mercadolivre.js`.

## Amazon

- Preserve preco, preco anterior e condicao explicitamente ligada ao preco.
- Condicao comprovada de Pix/NuPay usa `observacoes`; nao presuma para outras ofertas.
- Nao derive desconto total por matematica. Percentual so existe com evidencia explicita.
- Preserve tag/afiliacao e diferencie beneficio de pagina de codigo de cupom.
- Fontes: `modules/engine/importer/adapters/amazon.adapter.js`, `modules/manual-v2/adapters/amazon.manual.adapter.js`, `optimus-capture/adapters/amazon.js`.

## Shopee

- Link de produto e link de resgate tem papeis distintos.
- Beneficio sem codigo nao deve virar codigo inventado.
- Preserve `A partir de` quando capturado como parte da condicao de preco.
- Fontes: `modules/engine/importer/adapters/shopee.adapter.js`, `modules/manual-v2/adapters/shopee.manual.adapter.js`, `modules/manual-v2/shopee-shortlink.js`.

## AliExpress

- Preserve produto/PC, App, Moda, Moedas e Resgate como ocorrencias e papeis comerciais distintos; nao fabrique link ausente nem substitua um PC nao resolvido pelo productId de outro papel.
- Landing oficial de Moedas com productId factual pode enriquecer titulo, imagem e categoria pela API existente, mas nao comprova a identidade de outro link da mensagem. Sem detalhes oficiais suficientes, falhe fechado.
- O Radar continua autoridade de preco, cupom e beneficios capturados; moedas nao viram desconto presumido. Converta cada link comercial pela integracao da propria workspace, preservando a URL original da ocorrencia e sua prova de afiliacao.
- Prova assinada deve vincular workspace e produto.
- Achado legado sem URL/identidade verificavel permanece bloqueado; link afiliado salvo nao basta.
- Brasil/Internacional, impostos, taxas e observacoes so aparecem quando presentes nos dados.
- Fontes: `modules/engine/importer/adapters/aliexpress.adapter.js`, `modules/manual-v2/adapters/aliexpress.manual.adapter.js`, `optimus-capture/adapters/aliexpress.js`.

## Magalu

### Candidata — imagem adquirida pelo Worker, transporte e materialização

O Worker dedicado continua sendo a autoridade de aquisição da imagem Magalu. A tarefa existente `magalu_image_v1` confirma SKU/href, imagem HTTPS oficial e resposta HTTP local; o mesmo `tasks/:id/result` transporta até 4 MiB de JPEG/PNG/WebP, com tamanho, SHA-256, MIME e instante vinculados à prova. Base64 é somente codificação de transporte de imagem pública, nunca sanitização ou proteção de segredos. Não levar cookies, tokens, HTML ou credenciais no payload ou nos logs.

O backend autentica o Worker/capability e valida identidade, URL, integridade, conteúdo decodificável e frescor. O repository existente verifica lock/lease antes de materializar os bytes no armazenamento de imagens já existente e concluir a task/cache. Nenhum GET ao CDN participa deste caminho novo. O cache técnico conserva a URL oficial e a prova, sem Base64 em JSONB; o renderer reutiliza a cópia PNG local, com pixels preservados, antes do downloader legado. Não há novo Worker, endpoint, tabela, índice, afiliado ou autoridade comercial. O cache técnico é compartilhável; afiliação e distribuição continuam isoladas por workspace.

A cópia técnica usa `clientes/<owner autenticado do Worker>/renderizados`, com chave SHA-256 da URL oficial e leitura limitada aos proprietários dedicados já configurados. O TTL de leitura é 24 horas. A entrada limita-se a 4 MiB, o PNG materializado a 8 MiB e a decodificação a 40 milhões de pixels; o limite JSON existente não é ampliado.

A candidata permite manter a limpeza física desligada: antes de materializar, recusa exceder o envelope já existente de 2.048 arquivos/8 GiB no diretório e exige manter 8 GiB livres, além dos bytes novos. Conta os arquivos existentes e a escrita temporária, não apaga nem substitui imagens para abrir espaço. Atingir o limite interrompe somente a materialização Magalu; não autoriza exclusão, mudança de escopo ou alteração dos outros marketplaces. O diretório e a quarentena possuem envelopes separados; não apresentar 8 GiB como limite global combinado de todos os diretórios.

O Auto-Clean existente combina, somente para proprietários dedicados, o índice original com referências entre workspaces e uma leitura PostgreSQL transacional somente leitura: ofertas, jobs/reprocessamentos, fila Universal, cache válido e tarefas ativas Magalu. Retenção192h, observação15min, quarentena72h e liberações de remoção permanecem intactas. Inventário incompleto, consumidor sem fonte comprovável, timeout ou limite excedido bloqueia a coleta. Desconhecido não é órfão. Sem prova de cobertura completa e autorização específica, não ampliar o escopo nem habilitar unlink/global delete. O pacote antigo cujo preflight exigia essas liberações está superado; a publicação depende de nova qualificação do SHA final e de sua capacidade, sem relaxar o Maintenance.

Extensões antigas conservam o caminho anterior fail-closed até atualização coordenada: não inventar recibo para resultado legado, aceitar403, renovar cache vencido ou promover metadado parcial. Prova nova incompleta não recorre ao GET legado. A captura manual e os outros cinco marketplaces mantêm seus fluxos anteriores. O artefato da extensão deve ser atualizado separadamente e não integrar o overlay Docker; o Guardião apenas reconhece esse arquivo junto aos demais artefatos existentes da extensão.

A referência de setembro e o backup de dezembro transportam URL/prova, sem bytes; o renderer histórico baixa a URL. O backup de agosto antecede a introdução do Worker. O403 atual tanto na validação como no renderer torna insuficiente restaurar somente esses bytes históricos de código. Esta candidata precisa de CI, qualificação, atualização coordenada e oferta real com imagem/ACK antes de homologação comercial. A blindagem definitiva dos seis marketplaces será encerrada após essa comprovação, sem classificar teste sintético como envio real.

- Preserve URL original antes da conversao e a prova assinada do workspace.
- Nao use apenas o link Magazine Voce como prova completa de identidade/origem.
- Fontes: `modules/engine/importer/adapters/magalu.adapter.js`, `modules/manual-v2/adapters/magalu.manual.adapter.js`, `optimus-capture/adapters/magalu.js`.

### Espera por identidade e imagem — candidata focal de 27/10/2026

- A espera por `magalu_identity_v1` não deve consumir o orçamento de `magalu_image_v1`. Reutilizar o scheduler e a chave `localWorkerImageRetry` existentes, com fase/capability explícitas e uma única transição identidade → imagem. Cada fase conserva três esperas de 30/120/300 segundos; não aceitar regressão de fase, reiniciar orçamento legado/desconhecido ou reabrir job terminal. Frescor, TTL, CAS, deduplicação e destino permanecem sob as autoridades existentes.
- Evidência real: evento Telegram 197029/Worker 27879/job 1007554; três esperas `sem_link_produto_confirmado` antes da identidade validada e terminal `sem_imagem` depois. O compartilhamento indevido do orçamento é reproduzido na baseline exata 0cfac157 e corrigido em fixture. A Telemetria não expõe o estado histórico da tarefa de imagem, a URL canônica ou o productId deste evento; a reprodução não os inventa nem garante recuperação daquele job.
- A fixture `tests/fixtures/magalu-197029-retry.sanitized.json` distingue a cronologia observada dos dados comerciais/produto sintéticos. `tests/magalu-recovery-retry.test.cjs` valida limites, CAS, transição, preservação comercial, isolamento e reutilização dos caches/conversores oficiais. Identidade validada não é prova de afiliação. Imagem e afiliação continuam obrigatórias para a oferta seguir ao RIO. Nenhum reprocessamento retroativo é autorizado por esta candidata.

## KaBuM / AWIN

- Captura da extensao prioriza preco Pix estruturado em `number-flow-react[data]`, mantem fallback legado e separa parcelamento.
- Backend usa adapter/importador AWIN quando aplicavel; preserve tracking e identidade.
- Fontes: `modules/engine/importer/adapters/awin.adapter.js`, `modules/manual-v2/adapters/kabum-awin.manual.adapter.js`, `optimus-capture/adapters/kabum.js`.

## Gate minimo

Teste os seis marketplaces nos fluxos de captura/preview, Salvar, `+ Lista`, Enviar agora e pipeline automatico sempre que um contrato compartilhado mudar.

## Mapa de regressao executavel existente

Estes arquivos existem na main oficial; sua presenca nao significa que o CI de producao os execute ou que uma oferta real tenha sido comprovada:

- Mercado Livre: Engine/identidade/imagem/Work em `tests/mercadolivre-identidade-canonica.test.js`, `tests/mercadolivre-imagem-oficial-fallback.test.js` e `tests/mercadolivre-work-backend-order.test.js`; Manual V2 em `tests/manual-v2-import-mercadolivre.test.js`; extensao em `tests/optimus-capture-extension.test.js` e `tests/optimus-capture-local-worker-ml-image.test.js`.
- Amazon: Engine/afiliacao em `tests/amazon-shortlink-afiliacao.test.js`; Manual V2 em `tests/manual-v2-import-amazon.test.js`; titulo/imagem/captura da extensao em `tests/optimus-capture-extension.test.js`.
- Shopee: Engine, produto/resgate, titulo e afiliacao em `tests/shopee-resgate-ocorrencias.test.js`, `tests/shopee-rio-titulo-beneficio.test.js` e `tests/shopee-afiliacao-workspace.test.js`; Manual V2 em `tests/manual-v2-import-shopee.test.js`; extensao em `tests/optimus-capture-extension.test.js`.
- AliExpress: Engine, APP/PC/Moedas e prova por workspace em `tests/aliexpress-app-moedas-contrato.test.js`, `tests/aliexpress-moedas-productdetail-engine.test.js` e `tests/aliexpress-afiliacao-workspace.test.js`; Manual V2 em `tests/manual-v2-import-aliexpress.test.js`; extensao em `tests/optimus-capture-extension.test.js`.
- Magalu: Engine/identidade/imagem/afiliacao em `tests/magalu-v2-golden-path.test.js`, `tests/magalu-identity-engine-importer.test.js` e `tests/magalu-image-resolver.test.js`; Manual V2 em `tests/manual-v2-import-magalu.test.js`; extensao/Work em `tests/optimus-capture-magalu.test.js` e `tests/magalu-local-worker-identity.test.js`.
- KaBuM/AWIN: Engine/importador e preco em `tests/kabum-hotfix.test.js` e `tests/destinos-compatibilidade-kabum-awin.test.js`; Manual V2 em `tests/manual-v2-import-kabum.test.js`; extensao e Launcher em `tests/optimus-capture-extension.test.js` e `tests/optimus-capture-launcher.test.js`.

Para alteracao compartilhada de links, classificacao, imagem, afiliacao ou template, acrescente `tests/engine-v2-marketplaces-fidelidade.test.js`, `tests/link-conversao-ocorrencia-marketplaces.test.js`, `tests/contrato-comercial-final-universal.test.js`, `tests/imagem-link-contrato-universal.test.js`, `tests/template-universal-visual-contract.test.js`, `tests/dynamic-link-resolvers.test.js` e `tests/redirect-resolver-shortlinks-seguros.test.js`. Compare qualquer falha com a baseline; nao enfraqueca assertions para fechar o gate.

## Execução efetiva dos Golden no CI

O Auto Deploy atual executa o Guardião antes da assinatura e publicação. A seleção `links:*` existente cobre alterações nos conversores AliExpress e no adapter Magalu; `imagens:*` já cobre o serviço do worker. As mesmas suítes dos seis marketplaces são executadas na etapa existente `Validate affected contracts` do workflow hospedado `guardian-v1-ci.yml`, sem segredo de assinatura, VPS ou deploy.

A base de comparação deve reproduzir o conteúdo efetivamente instalado: quando Git e runtime diferirem, comprovar cada fonte pelo hash e procedência, preservar os bytes produtivos e registrar a referência temporal em `EVIDENCE-REGISTER.md`. Snapshot de conteúdo não substitui SHA de release, assinatura ou autoridade produtiva. A comparação de testes não substitui a equivalência exigida pelo publicador.

O relatório não transforma dívida anterior em PASS. Assertion nova, mudança de fingerprint, erro de ambiente ou teste omitido bloqueiam. PostgreSQL isolado é obrigatório se houver mudança de seleção/claim/persistência SQL; o delta focal não altera SQL ou schema.

## Correção AliExpress independente sobre G82

Um salto da PDP oficial .com para .us com outro ID não comprova equivalência entre produtos. Não seguir esse destino nem usar seu ID. Conservar a PDP .com observada e exigir que productdetail/query confirmem exatamente o ID original; sem confirmação, não converter. Solicitar product_id explicitamente. PC/APP/moedas mantêm source_values e conversão individual da ocorrência original, com prova assinada do workspace.

O delta desta entrega não altera Magalu, a extensão Worker, os demais marketplaces, o classificador ou as exclusões. HTTP403/CAPTCHA Magalu permanece uma investigação independente, sem flexibilização de identidade, variante, host, conteúdo ou qualidade da imagem.


## Correcao focal de Diversos, titulos e natureza principal

Escopo autorizado pelo proprietario: novas identidades somente no fallback sem regra reconhecida; filtro compartilhado rejeita paginas de erro e slogans sem identidade, mantendo titulos tecnicos que apenas citam preco ou capacidade. Natureza factual de lousa infantil de desenho, televisor e limpeza automotiva vence respectivamente tablet, processador e shampoo incidentais. Mochila/bolsa escolar sem vinculo com notebook usa Papelaria e Livros / Material escolar e de escritorio; referencia explicita a notebook conserva seu caminho existente.

Smartwatch/smartband usam Eletronicos / Relogios e pulseiras inteligentes; relogio comum com publico feminino ou masculino inequivoco usa a categoria correspondente de Moda / Acessorios de moda. Sem genero claro, ou unissex, permanece Diversos. Livros e acessorios nao assumem a identidade do relogio apenas por menciona-lo.

Excecao expressa a regra conservadora de vestuario: calca pantalona sem publico explicito usa Moda Feminina / Calcas, shorts e bermudas; publico masculino ou infantil prevalece. Finalidade tecnica de pesca ja homologada permanece preservada. Nao ha nova categoria principal, novo ID de subcategoria, afinidade de entrega ou alteracao de destino.

Prova focal: tests/diversos-20261229-identidades.test.cjs, tests/diversos-20261229-titulos.test.cjs e tests/diversos-20261229-natureza-subcategorias.test.cjs. Preservar os testes existentes dos seis marketplaces; resultado local nao comprova publicacao nem envio real. Estado datado da candidata fica em EVIDENCE-REGISTER.md.
