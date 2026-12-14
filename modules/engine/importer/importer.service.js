const { avaliarSegurancaPublicacao } = require("../../inteligencia-universal/foundation-v1.service");
const { categoriaOficialAutoritativa, categoriaGenerica: categoriaGenericaEngine } = require("../../inteligencia-universal/categoria.service");
const { queryEngine } = require("../database");
const { sqlFiltroEpochReal, verificarCapturaIngressReal, epochIngressReal } = require("../universal-ingress-fence");
const { normalizarNumeroMoeda } = require("../../../utils/moeda");
const { extrairEvidenciasRadarLocal } = require("../../radar/extrator-local");
const {
  resolverPrioridadeFinalCupom
} = require("../../cupom/prioridade-cupom");
const { classificarTurboComercialCandidato } =
  require("../turbo-classification.candidate");
const {
  marcarJobStatus,
  registrarProcessamento,
  carregarEventoBruto,
  carregarLinksEvento,
  limitarJobs
} = require("../processor.service");
const {
  calcularCotasFrescorPreImporter,
  avaliarFrescorPreImporter,
  sqlFrescorComercialPreImporter,
  sqlRetryPreImporter
} = require("../frescor-pre-importer.service");
const { normalizarTexto, detectarMarketplaceHost, detectarMarketplaceLink } = require("../normalizers");
const { classificarCategoriaOferta, avaliarEvidenciaCategoria, preservarEvidenciaCategoriaMarketplace } = require("../../../marketplaces/inteligencia/classificador-categorias");
const { camposClassificacaoProduto } = require("../../../marketplaces/inteligencia/evidencia-funcional");
const { extrairIdsShopee } = require("../../../marketplaces/shopee/normalizacao");
const { extrairProductIdAliExpressManual } = require("../../../marketplaces/aliexpress/importar");
const { produtoIdPorUrl: produtoIdMagaluPorUrl } = require("../../marketplaces/magalu/magalu-parser");
const {
  sanitizarUrlOneLinkMagalu,
  sanitizarUrlFonteMagalu,
  sanitizarUrlProdutoMagalu,
  produtoIdUrlMagalu,
  chaveIdentidadeMagalu,
  validarResultadoMagaluIdentity
} = require("../../local-worker/magalu-identity.contract");
const { tituloOficialMagaluVinculadoProduto } = require("./adapters/magalu.adapter");
const {
  htmlDecode,
  extrairMeta,
  extrairJsonLd,
  corrigirImagemUrl
} = require("../../../marketplaces/mercadolivre/utils");
const {
  avaliarOfertaUniversal,
  detectarIdentidadeProdutoUniversal,
  buildRoutingBridge,
  metadataContractReasonClasses,
  validateRoutingBridge
} = require("../../inteligencia-universal");
const {
  observeMetadataBoundary,
  reasonClassesFromValidationErrors
} = require("../../inteligencia-universal/metadata-boundary-observation");
const {
  resolverImagemUniversal,
  imagemUrlEfemeraUniversal,
  imagemUrlValidaUniversal,
  temProvaImagemOficialMercadoLivre
} = require("../../imagens/resolver-imagem-universal");
const {
  resolverImagemCanonicaFinalEvento
} = require("../../imagens/cache-canonico-evento");
const socialMediaStorage = require("../../social/social-media-storage");
const {
  compararRadarMirrorComImportador,
  mergeRadarMirrorMetadata,
  resumirRadarMirrorLog
} = require("../../radar/radar-mirror");
const {
  resolverPrecedenciaComercialRadar,
  resumirPrecedenciaComercialLog,
  deveLogarDivergenciaComercial,
  emitirLogRadarPrecoSuspeito,
  tituloComercialUniversalValido,
  tituloCapturadoCompativel,
  validarFidelidadeComercialRadar
} = require("../../radar/comercial-precedencia");
const { validarCoerenciaPreco } = require("../../inteligencia-universal/preco-coerencia.service");
const {
  logEngineImporterErro,
  logEngineImporterOfertaCriada
} = require("../logger");
const {
  montarOfertaUniversalEngine,
  validarContratoOfertaUniversal,
  congelarOfertaUniversal,
  resumoOfertaUniversalLog
} = require("../oferta-universal.contract");
const { resolverOrigemFluxo } = require("../../../utils/origem-fluxo");
const { normalizarDadosComerciais } = require("../../ofc-v2/normalizador-comercial");
const {
  construirEspelhoComercialV24FailOpen,
  resumoEspelhoComercialLog
} = require("../../ofc-v2/espelho-comercial");
const fidelidadeObs = require("../../fidelidade/observabilidade-v1");
const coberturaRadar = require("../../radar/cobertura-v1");
const {
  registrarOfertaUniversalCriada
} = require("../ofc/commercial-events.service");
const { classificarLinkEngine, extrairUrlKabumDeAwin } = require("../link-role.service");
const { extrairSkuUrlOficialKabum } = require("../../../marketplaces/kabum/importador");
const { registrarAchado } = require("../../manual-v2/ofertas-v2-achados");
const {
  consultarMlWorkIdentityBestEffort,
  executarOperacaoLocalComTimeout,
  montarMlWorkEnrichmentShadow,
  clientesCanarioAncoraMl,
  ancoraMlAtiva,
  prepararMlWorkEnrichmentAtivo,
  aplicarImagemMlWorkCanonica,
  aplicarTituloMlWork,
  montarTelemetriaMlWorkAtivo
} = require("./ml-work-enrichment-shadow");
const { createHash } = require("node:crypto");
const { urlCatalogo, mesmaSelecaoCatalogo } = require("../../../optimus-capture/local-worker/mercadolivre-identity");
const { urlCatalogoTecnicoMercadoLivre } = require("../../../marketplaces/mercadolivre/utils");
const { validarResultadoMlIdentity, tituloFactualMercadoLivreValido, urlSelecaoMlbu, ML_IDENTITY_RESULT_TTL_MS } = require("../../local-worker/ml-identity.contract");
const { montarProvaTituloTecnico, vincularOcorrenciaProduto } = require("./adapters/prova-identidade-tecnica");
const {
  criarMedidorEngineMemoryStage,
  registrarPontoEngineMemoryStage,
  medirBytesJsonSeguro
} = require("../../telemetria/engine-memory-stage");

let engineOfertasMetadataDisponivel = null;

async function engineOfertasTemMetadata() {
  if (engineOfertasMetadataDisponivel !== null) return engineOfertasMetadataDisponivel;

  const resultado = await queryEngine(
    `SELECT EXISTS (
       SELECT 1
         FROM information_schema.columns
        WHERE table_name = 'engine_ofertas'
          AND column_name = 'metadata'
     ) AS existe`
  );

  engineOfertasMetadataDisponivel = Boolean(resultado.ok && resultado.resultado.rows[0]?.existe);
  return engineOfertasMetadataDisponivel;
}

function normalizarNumero(valor = null) {
  return normalizarNumeroMoeda(valor);
}

function categoriaMlOficialComprovada(produto, listingId) {
  const prova = produto?.provaCategoriaOficial;
  return prova?.fonte === "api_mercadolibre.items.category" && prova.produtoIdCanonico === listingId &&
    prova.urlApi === "https://api.mercadolibre.com/items/" + listingId &&
    categoriaOficialAutoritativa(prova.categoria) ? prova.categoria : "";
}

function resolverCategoriaEngine(resultado = {}, job = {}) {
  const categoria = normalizarTexto(resultado.categoria || resultado.categoriaProduto || "");
  const titulo = normalizarTexto(resultado.titulo || resultado.nome || "");
  if (tituloComercialUniversalValido(titulo, {
    marketplace: resultado.marketplace || job.marketplace || job.marketplace_detectado || ""
  })) {
    const evidencia = avaliarEvidenciaCategoria(resultado, titulo);
    if (evidencia?.origem === "marketplace_oficial") return evidencia.categoria;
    if (evidencia?.origem === "identidade_produto" &&
        (evidencia.divergencia === true || categoriaGenericaEngine(categoria)) &&
        !(resultado.metadata?.adapter === "awin_kabum" && !categoriaGenericaEngine(categoria) &&
          !resultado.metadata.provaTituloTecnico) &&
        (evidencia.confianca === "alta" || evidencia.motivo === "natureza_nautica_sem_taxonomia")) {
      return evidencia.categoria;
    }
  }
  if (!categoriaGenericaEngine(categoria)) return categoria;

  return classificarCategoriaOferta({
    titulo,
    nome: titulo,
    marketplace: resultado.marketplace || job.marketplace || job.marketplace_detectado || ""
  }, titulo);
}

function tituloGenericoMarketplaceEngine(titulo = "", marketplace = "") {
  const tituloLimpo = normalizarTexto(titulo);
  if (!tituloComercialUniversalValido(tituloLimpo, { marketplace })) return true;
  const chaveTitulo = tituloLimpo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
  const chaveMarketplace = normalizarTexto(marketplace)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();

  if (chaveMarketplace === "aliexpress") {
    return ["produtoaliexpress", "ofertaaliexpress", "aliexpress"].includes(chaveTitulo);
  }
  if (chaveMarketplace === "mercadolivre") {
    const palavras = tituloLimpo.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (/\b(?:entre|acesse|participe|venha|clique)\b.*\b(?:grupo|canal)\b/.test(palavras) ||
        /^(?:loja|vendedor)(?:\s+oficial)?(?:\s+mercado\s+livre)?$/.test(palavras)) return true;
    return [
      "produtomercadolivre",
      "mercadolivre",
      "windows",
      "justamoment",
      "attentionrequired",
      "accessdenied",
      "verificacao",
      "verifiquesevoceeumrobo"
    ].includes(chaveTitulo);
  }
  return false;
}

function tituloPareceSloganComercialEngine(titulo = "") {
  const texto = normalizarTitulo(titulo);
  if (!texto) return true;

  // Keep the factual-title gate aligned with the shared Radar contract.  A
  // slogan may contain a product word (for example, "perfume") without being
  // evidence of product identity.
  if (!tituloComercialUniversalValido(titulo, {})) return true;

  const contemProduto = /\b(?:air\s*fryer|airfryer|aspirador|furadeira|parafusadeira|ducha|chuveiro|lavadora|lava\s*e\s*seca|secadora|camisa|camiseta|baby\s*tee|blusa|polo|short|tenis|chinelo|smartphone|notebook|monitor|perfume|whey|creatina|pneu|colchao|cama\s*box)\b/.test(texto);
  if (contemProduto) return false;
  if (/^(?:corre|olha|confere|cupom|promocao|promo|oferta|desconto)\b/.test(texto)) return true;
  if (/\b(?:ta barato|esta barato|baratinho|imperdivel|luxo|so por|sai por)\b/.test(texto)) return true;

  const original = normalizarTexto(titulo);
  const letras = original.replace(/[^\p{L}]/gu, "");
  const maiusculas = letras && letras === letras.toUpperCase() && letras.length >= 12;
  if (maiusculas && !/\d/.test(original) && texto.split(/\s+/).length >= 4) return true;

  return false;
}

function tituloFactualConfiavelEngine(titulo = "", marketplace = "") {
  const tituloLimpo = normalizarTexto(titulo);
  if (!tituloLimpo) return false;
  if (tituloGenericoMarketplaceEngine(tituloLimpo, marketplace)) return false;
  if (tituloPareceSloganComercialEngine(tituloLimpo)) return false;
  return true;
}

function identidadeMlTemConflitoComTitulo(identidade = {}) {
  const sinais = new Set([
    "mlb_importador_diverge_revalidado",
    "medida_distintiva_diverge_titulo_radar",
    "titulo_importador_baixa_similaridade_radar",
    "modelo_distintivo_radar_ausente_importador",
    "termo_distintivo_radar_ausente_importador"
  ]);
  const analise = objetoSeguro(identidade.tituloIdentidade);
  return (Array.isArray(identidade.sinais) && identidade.sinais.some(sinal => sinais.has(sinal))) ||
    analise.medidaDistintivaDivergente === true ||
    (Array.isArray(analise.modelosAusentes) && analise.modelosAusentes.length > 0) ||
    (Array.isArray(analise.distintivosAusentes) && analise.distintivosAusentes.length > 0);
}

function limparTituloCapturadoMercadoLivre(titulo = "", textoOriginal = "") {
  const mensagem = String(textoOriginal || (/[\r\n]/.test(String(titulo)) ? titulo : ""));
  const tituloMensagem = mensagem ? extrairEvidenciasRadarLocal({
    textoOriginal: mensagem, marketplaceDetectado: "mercadolivre"
  }).titulo?.valor : "";
  if (tituloMensagem && normalizarTexto(tituloMensagem) !== normalizarTexto(titulo)) {
    const selecionado = limparTituloCapturadoMercadoLivre(tituloMensagem);
    if (selecionado) return selecionado;
  }
  // A payment line can win the generic extractor. Recover only one factual
  // description from the same message; never combine or invent product text.
  if (mensagem && (!tituloMensagem || !limparTituloCapturadoMercadoLivre(tituloMensagem))) {
    const factuais = [...new Set(mensagem.split(/\r?\n/).filter(linha => !/(?:https?:\/\/|www\.)/i.test(linha))
      .map(linha => limparTituloCapturadoMercadoLivre(linha)).filter(Boolean))];
    if (factuais.length === 1) return factuais[0];
  }
  const original = normalizarTexto(titulo);
  if (!original) return "";
  const semEmojis = original.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, " ").replace(/\s+/g, " ").trim();
  const chamadaGenerica = item => /^(?:cupons?\s+(?:costumam\s+)?esgotar\b|aproveita\s+e\s+convida\s+os\s+amigos\b|todo\s+mundo\s+vai\s+perguntar\b|corre\b|corra\b|aproveite\b|confere\b|olha\b|pre[cç](?:o|inho)\b)/i.test(item);
  const partes = semEmojis.split(/\s*(?:\||•|\u2022)\s*/u).filter(Boolean);
  const candidatas = partes.map(parte => parte
    .replace(/(?:^|\s+)(?:ou\s+)?(?:r\$\s*)?\d[\d.,]*\s+em\s+(?:at[eé]\s+)?\d{1,2}\s*x\s+de\s+(?:r\$\s*)?\d[\d.,]*(?:\s+sem\s+juros)?[.!]?$/i, "")
    .replace(/^(?:(?:oferta(?:\s+imperd[ií]vel)?|promo(?:[cç][aã]o)?(?:\s+imperd[ií]vel)?|imperd[ií]vel|corre|aproveite)\b[\s:!—–-]*)+/i, "")
    .replace(/^(?:grupo|canal|fonte)\s*[:：-]\s*[^|—–]+(?:[|—–]\s*|$)/i, "")
    .replace(/\s*(?:[-:!—–]\s*)?(?:corre|corra|aproveite|oferta\s+imperd[ií]vel|promo[cç][aã]o|imperd[ií]vel|cupom|desconto|frete\s+gr[aá]tis|s[oó]\s+hoje|link\s+na\s+bio|por\s+tempo\s+limitado)\b[\s\S]*$/i, "")
    .replace(/\s*(?:[-:—–]\s*)?(?:compartilhado|publicado|enviado)\s+por\s+[^|—–]+$/i, "")
    .replace(/\s*(?:[-:—–]\s*)?(?:via|fonte)\s+(?:grupo|canal|whatsapp|telegram|radar|clonador)\b[\s\S]*$/i, "")
    .replace(/\s*(?:[-:|]\s*)?(?:de|por)\s+r\$\s*\d[\d.,]*/i, "")
    .replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter(item => !chamadaGenerica(item))
    .filter(item => !/^(?:grupo|canal|fonte|compartilhado|publicado|enviado)\b/i.test(item))
    .filter(item => tituloFactualConfiavelEngine(item, "mercadolivre") &&
      tituloComercialUniversalValido(item, { marketplace: "mercadolivre" }));
  const unicas = [...new Set(candidatas)];
  if (unicas.length !== 1) return "";

  // The selected description is copied, never rewritten. Tokens from removed
  // coupon/source segments are not product specifications.
  return unicas[0];
}

function tituloFactualDoSlugMercadoLivreEngine(...urls) {
  for (const url of urls) {
    const valor = normalizarTexto(url);
    if (!valor) continue;
    try {
      const parsed = new URL(valor);
      const host = parsed.hostname.toLowerCase();
      if (!host.includes("mercadolivre.com")) continue;
      const segmentos = parsed.pathname.split("/").map(item => item.trim()).filter(Boolean);
      for (const segmento of segmentos) {
        if (/^p$/i.test(segmento) || /^MLB\d+$/i.test(segmento)) continue;
        const titulo = normalizarTexto(
          decodeURIComponent(segmento)
            .replace(/^MLB-?\d+-?/i, "")
            .replace(/-/g, " ")
        );
        if (titulo.split(/\s+/).length >= 3 && tituloFactualConfiavelEngine(titulo, "mercadolivre")) {
          return titulo;
        }
      }
    } catch (_) {
      continue;
    }
  }
  return "";
}

function resolverTituloFactualEngine(oferta = {}, metadataFinal = {}, job = {}) {
  const marketplace = normalizarTexto(oferta.marketplace || job.marketplace || job.marketplace_detectado || "");
  const metadata = objetoSeguro(metadataFinal);
  const produto = objetoSeguro(metadata.produto || oferta.metadata?.produto);
  const precedencia = objetoSeguro(metadata.precedenciaComercial);
  const candidatos = metadata.adapter ? [
    ["oferta.titulo", oferta.titulo || oferta.nome],
    ["oferta.tituloFactual", oferta.tituloFactual]
  ] : [
    ["metadata.produto.titulo", produto.titulo || produto.nome || produto.name || produto.title],
    ["metadata.produto.tituloOriginal", produto.tituloOriginal || produto.tituloFactual],
    ["oferta.titulo", oferta.titulo || oferta.nome],
    ["oferta.tituloFactual", oferta.tituloFactual],
    ["slug_link_produto", tituloFactualDoSlugMercadoLivreEngine(
      oferta.linkExpandido,
      oferta.linkOriginal,
      oferta.linkProdutoOriginal,
      precedencia.linkProdutoOriginal
    )]
  ];

  for (const [origem, valor] of candidatos) {
    const titulo = normalizarTexto(valor || "");
    if (tituloFactualConfiavelEngine(titulo, marketplace)) {
      return { titulo, origem };
    }
  }

  return { titulo: "", origem: "indisponivel" };
}

function reclassificarCategoriaFinalEngine(oferta = {}, metadataFinal = {}, job = {}) {
  const marketplace = normalizarTexto(oferta.marketplace || job.marketplace || job.marketplace_detectado || "");
  const marketplaceChave = marketplace
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();

  if (!["aliexpress", "mercadolivre"].includes(marketplaceChave)) {
    return { oferta, metadataFinal, reclassificada: false, motivo: "marketplace_nao_alvo" };
  }

  const categoriaAnterior = normalizarTexto(oferta.categoria || "");
  if (oferta.categoriaOficialAncorada || !categoriaGenericaEngine(categoriaAnterior)) {
    return { oferta, metadataFinal, reclassificada: false, motivo: "categoria_especifica_preservada" };
  }

  const provaTitulo = metadataFinal.provaTituloTecnicoValidada;
  const tituloFactual = provaTitulo?.validacao === "confirmada_pelo_importador" &&
    (marketplaceChave === "mercadolivre" || tituloCapturadoCompativel(oferta.titulo, provaTitulo.titulo?.valor))
    ? { titulo: provaTitulo.titulo.valor, origem: provaTitulo.titulo.fonte }
    : resolverTituloFactualEngine(oferta, metadataFinal, job);
  if (!tituloFactual.titulo) {
    const tituloBase = normalizarTexto(oferta.titulo || oferta.nome || "");
    const motivo = tituloGenericoMarketplaceEngine(tituloBase, marketplaceChave)
      ? "titulo_generico_indisponivel"
      : "titulo_factual_indisponivel";
    return { oferta, metadataFinal, reclassificada: false, motivo };
  }

  const categoriaFinal = classificarCategoriaOferta({
    titulo: tituloFactual.titulo,
    nome: tituloFactual.titulo,
    marketplace,
    categoria: ""
  }, tituloFactual.titulo);

  if (!categoriaFinal || categoriaGenericaEngine(categoriaFinal)) {
    return { oferta, metadataFinal, reclassificada: false, motivo: "classificador_sem_categoria_confiavel" };
  }

  const inteligencia = objetoSeguro(metadataFinal.inteligenciaUniversalV2);
  const comparativo = objetoSeguro(inteligencia.comparativo);

  return {
    oferta: { ...oferta, categoria: categoriaFinal, tituloFactual: tituloFactual.titulo },
    metadataFinal: {
      ...metadataFinal,
      autoridadeFactual: {
        ...objetoSeguro(metadataFinal.autoridadeFactual),
        titulo: tituloFactual.titulo,
        tituloOrigem: tituloFactual.origem,
        categoriaAnterior,
        categoriaFinal
      },
      inteligenciaUniversalV2: {
        ...inteligencia,
        categoria: categoriaFinal,
        comparativo: {
          ...comparativo,
          categoriaDepois: categoriaFinal
        }
      }
    },
    reclassificada: true,
    motivo: "titulo_factual",
    categoriaAnterior,
    categoriaFinal,
    tituloFactualOrigem: tituloFactual.origem
  };
}
function normalizarTitulo(titulo = "") {
  return normalizarTexto(titulo)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizarValorImagem(valor) {
  if (typeof valor === "string") return normalizarTexto(valor);
  if (Array.isArray(valor)) {
    for (const item of valor) {
      const imagem = normalizarValorImagem(item);
      if (imagem) return imagem;
    }
    return "";
  }
  if (!valor || typeof valor !== "object") return "";
  return normalizarTexto(
    valor.url ||
    valor.src ||
    valor.imagem ||
    valor.image ||
    valor.thumbnail ||
    valor.imagemUrl ||
    valor.imageUrl ||
    valor.urlImagem ||
    valor.picture ||
    valor.pictureUrl ||
    ""
  );
}

function resolverImagemImportada(resultado = {}, produtoMetadata = {}) {
  const candidatos = [
    ["resultado.imagem", resultado.imagem],
    ["resultado.image", resultado.image],
    ["resultado.thumbnail", resultado.thumbnail],
    ["resultado.imagemUrl", resultado.imagemUrl],
    ["resultado.foto", resultado.foto],
    ["resultado.midia", resultado.midia],
    ["metadata.produto.imagem", produtoMetadata.imagem],
    ["metadata.produto.image", produtoMetadata.image],
    ["metadata.produto.thumbnail", produtoMetadata.thumbnail],
    ["metadata.produto.imagemUrl", produtoMetadata.imagemUrl],
    ["metadata.produto.foto", produtoMetadata.foto],
    ["metadata.produto.midia", produtoMetadata.midia]
  ];

  for (const [campo, valor] of candidatos) {
    const imagem = normalizarValorImagem(valor);
    if (imagem) return { imagem, campo };
  }

  return { imagem: "", campo: "" };
}

function adicionarCandidatoImagem(candidatos = [], origem = "", valor = "", tipo = "fallback") {
  const imagem = normalizarValorImagem(valor);
  if (!imagem) return;
  candidatos.push({ imagem, origem, tipo });
}

function adicionarCamposImagem(candidatos = [], prefixo = "", fonte = {}, tipo = "fallback") {
  const objeto = objetoSeguro(fonte);
  const camposDiretos = [
    "imagem",
    "image",
    "thumbnail",
    "imagemUrl",
    "imageUrl",
    "urlImagem",
    "foto",
    "midia",
    "imagemRadar",
    "imagemOriginal",
    "imageOriginal",
    "picture",
    "pictureUrl"
  ];
  const camposAlternativos = [
    "imagens",
    "images",
    "imageUrls",
    "image_urls",
    "fotos",
    "thumbnails",
    "galeria",
    "pictures",
    "imagensAlternativas",
    "alternativeImages",
    "product_small_image_urls"
  ];

  for (const campo of camposDiretos) {
    adicionarCandidatoImagem(candidatos, `${prefixo}.${campo}`, objeto[campo], tipo);
  }

  for (const campo of camposAlternativos) {
    adicionarCandidatoImagem(candidatos, `${prefixo}.${campo}`, objeto[campo], "fallback_alternativo");
  }
}

function resolverImagemEngineFallback({ oferta = {}, ofertaEntrada = {}, evento = {}, job = {}, link = {} } = {}) {
  const candidatos = [];
  const metadataEntrada = objetoSeguro(ofertaEntrada.metadata);
  const produtoMetadata = objetoSeguro(metadataEntrada.produto);
  const eventoMetadata = objetoSeguro(evento.metadata);
  const jobMetadata = objetoSeguro(job.metadata);
  const linkMetadata = objetoSeguro(link.metadata);

  adicionarCandidatoImagem(candidatos, "engine_ofertas.imagem", oferta.imagem, "principal");

  adicionarCamposImagem(candidatos, "resultado", ofertaEntrada, "principal");
  adicionarCamposImagem(candidatos, "metadata.produto", produtoMetadata, "principal");

  adicionarCamposImagem(candidatos, "evento.metadata", eventoMetadata, "fallback_radar");
  adicionarCamposImagem(candidatos, "link.metadata", linkMetadata, "fallback_radar");

  adicionarCamposImagem(candidatos, "job.metadata", jobMetadata, "fallback_job");
  adicionarCandidatoImagem(candidatos, "job.metadata.imagemRadar", jobMetadata.imagemRadar, "fallback_job");
  adicionarCandidatoImagem(candidatos, "job.metadata.imagemEventoOriginal", jobMetadata.imagemEventoOriginal, "fallback_job");
  adicionarCamposImagem(candidatos, "job.metadata.metadataEvento", objetoSeguro(jobMetadata.metadataEvento), "fallback_job");
  adicionarCamposImagem(candidatos, "metadata.importacao", metadataEntrada, "fallback_importacao");

  const primeiro = candidatos.find(item => item.imagem);
  if (!primeiro) {
    return {
      imagem: "",
      origem: "",
      tipo: "ausente",
      fallbackUsado: false,
      motivo: "nenhuma_fonte_de_imagem"
    };
  }

  return {
    imagem: primeiro.imagem,
    origem: primeiro.origem,
    tipo: primeiro.tipo,
    fallbackUsado: primeiro.tipo !== "principal",
    motivo: ""
  };
}

function logResolucaoImagemEngine({ job = {}, oferta = {}, resolucao = {}, motivoSemImagem = "" } = {}) {
  const base = {
    jobId: job.id || null,
    clienteId: job.cliente_id || job.clienteId || "",
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
    titulo: oferta.titulo || "",
    origem: resolucao.origem || oferta.imagemOrigem || "nenhuma",
    fallbackUsado: resolucao.fallbackUsado === true,
    motivo: motivoSemImagem || resolucao.motivo || ""
  };

  if (oferta.imagem && resolucao.fallbackUsado === true) {
    console.log("[ENGINE-IMAGEM-FALLBACK-USADO]", JSON.stringify(base));
    return;
  }

  if (oferta.imagem) {
    console.log("[ENGINE-IMAGEM-ORIGEM]", JSON.stringify(base));
    return;
  }

  console.log("[ENGINE-IMAGEM-AUSENTE]", JSON.stringify(base));
}

function adicionarCandidatoImagemMlLog(candidatos = [], vistos = new Set(), origem = "", valor = "") {
  const imagem = normalizarValorImagem(valor);
  if (!imagem || vistos.has(imagem)) return;
  vistos.add(imagem);
  const qualidade = classificarQualidadeImagemOficialMercadoLivre(imagem, { origem });
  candidatos.push({
    origem,
    url: imagem,
    baixa: qualidade.baixa,
    motivo: qualidade.motivo || "",
    motivos: qualidade.motivos || []
  });
}

function adicionarListaCandidatosImagemMlLog(candidatos = [], vistos = new Set(), origem = "", valores = []) {
  for (const item of Array.isArray(valores) ? valores : [valores].filter(Boolean)) {
    if (typeof item === "string") {
      adicionarCandidatoImagemMlLog(candidatos, vistos, origem, item);
      continue;
    }
    const objeto = objetoSeguro(item);
    const origemItem = normalizarTexto(objeto.origem || objeto.imagemOrigem || origem);
    const imagem = normalizarValorImagem(objeto);
    adicionarCandidatoImagemMlLog(candidatos, vistos, origemItem, imagem);
  }
}

function logSelecaoImagemMercadoLivre({ job = {}, evento = {}, oferta = {}, ofertaEntrada = {}, imagemCanonicaFinal = {}, imagemCanonica = {}, imagemAnterior = {}, motivoSemImagem = "" } = {}) {
  const candidatos = [];
  const vistos = new Set();
  const metadataEvento = objetoSeguro(evento.metadata);
  const metadataOferta = objetoSeguro(oferta.metadata || ofertaEntrada.metadata);
  const produto = objetoSeguro(metadataOferta.produto);
  const radarMirror = objetoSeguro(metadataEvento.radarMirror || metadataOferta.radarMirror);
  const midiaRadar = objetoSeguro(radarMirror.midia);

  adicionarCandidatoImagemMlLog(candidatos, vistos, ofertaEntrada.imagemOrigem || "importador.imagem", ofertaEntrada.imagem);
  adicionarCandidatoImagemMlLog(candidatos, vistos, ofertaEntrada.imagemOrigem || "importador.imagemUrl", ofertaEntrada.imagemUrl);
  adicionarCandidatoImagemMlLog(candidatos, vistos, oferta.imagemOrigem || "engine.oferta.imagem", oferta.imagem);
  adicionarListaCandidatosImagemMlLog(candidatos, vistos, "produto.imagemCandidatos", produto.imagemCandidatos || ofertaEntrada.imagemCandidatos || oferta.imagemCandidatos);
  adicionarListaCandidatosImagemMlLog(candidatos, vistos, "produto.images", produto.images || ofertaEntrada.images || oferta.images);
  adicionarListaCandidatosImagemMlLog(candidatos, vistos, "produto.pictures", produto.pictures || ofertaEntrada.pictures || oferta.pictures);
  adicionarCandidatoImagemMlLog(candidatos, vistos, "produto.picture_url", produto.picture_url || ofertaEntrada.picture_url || oferta.picture_url);
  adicionarCandidatoImagemMlLog(candidatos, vistos, "produto.secure_thumbnail", produto.secure_thumbnail || ofertaEntrada.secure_thumbnail || oferta.secure_thumbnail);
  adicionarCandidatoImagemMlLog(candidatos, vistos, "produto.thumbnail", produto.thumbnail || ofertaEntrada.thumbnail || oferta.thumbnail);
  adicionarCandidatoImagemMlLog(candidatos, vistos, "imagem_canonica_ml", imagemCanonica.imagem);
  adicionarCandidatoImagemMlLog(candidatos, vistos, "historico_mesmo_mlb", imagemAnterior.imagem);
  adicionarCandidatoImagemMlLog(candidatos, vistos, midiaRadar.imagemOrigem ? `radar_mirror/${midiaRadar.imagemOrigem}` : "radar_mirror", midiaRadar.imagemMaterializada || midiaRadar.imagemDuravel || midiaRadar.imagemEnviavel || midiaRadar.imagemOriginal || radarMirror.imagemMaterializada || radarMirror.imagemOriginal);

  const imagemFinal = oferta.imagem || imagemCanonicaFinal.imagemCanonicaDuravel || imagemCanonicaFinal.imagem || "";
  const origemFinal = oferta.imagemOrigem || imagemCanonicaFinal.imagemOrigem || imagemCanonicaFinal.origem || "nenhuma";

  console.log("[ML-IMAGEM-SELECAO]", JSON.stringify({
    jobId: job.id || null,
    eventoId: job.evento_id || evento.id || null,
    clienteId: job.cliente_id || job.clienteId || "",
    produtoId: oferta.produtoIdDetectado || oferta.itemId || imagemCanonicaFinal.produtoId || "",
    titulo: oferta.titulo || ofertaEntrada.titulo || "",
    candidatosEncontrados: candidatos.length,
    candidatos: candidatos.slice(0, 12).map((candidato) => ({
      origem: candidato.origem,
      url: candidato.url,
      status: candidato.url === imagemFinal ? "selecionada" : (candidato.baixa ? "rejeitada" : "candidata"),
      motivo: candidato.url === imagemFinal ? (imagemCanonicaFinal.motivo || imagemCanonica.motivo || "selecionada") : candidato.motivo
    })),
    vencedor: {
      url: imagemFinal,
      origem: origemFinal,
      status: imagemFinal ? "selecionada" : "sem_imagem",
      motivo: imagemFinal ? (imagemCanonicaFinal.motivo || imagemCanonica.motivo || "imagem_resolvida") : motivoSemImagem
    },
    fallback: {
      radarFinal: /^radar_mirror\//i.test(origemFinal),
      radarDisponivel: candidatos.some((candidato) => /^radar_mirror\//i.test(candidato.origem)),
      historicoUsado: /^engine_ofertas\.imagem:/i.test(origemFinal),
      apiOficialUsada: /^api_mercadolibre\.items\./i.test(origemFinal)
    }
  }));
}

// The completed task is the durable signal. The existing scheduler and claim
// read it directly so completion and wait registration can occur in either order.
function sqlConclusaoIdentidadeMl(j) {
  const r = `${j}.metadata->'localWorkerImageRetry'`;
  const v = `(${r}->'vinculo')`;
  return `(${r}->>'aguardandoConclusao' = 'true'
    AND ${r}->>'conclusaoConsumida' IS NULL
    AND ${r}->>'capability' = 'ml_identity_v1'
    AND ${j}.oferta_id IS NULL
    AND ${v}->>'workspaceId' = ${j}.cliente_id
    AND ${v}->>'jobId' = ${j}.id::text
    AND ${v}->>'eventoId' = ${j}.evento_id::text
    AND clock_timestamp() < to_timestamp((${v}->>'deadline')::double precision / 1000)
    AND EXISTS (SELECT 1 FROM engine_operation_state s WHERE s.id=1 AND s.mode='UNIVERSAL'
      AND s.operation_epoch_started_at=(${v}->>'epoch')::timestamptz)
    AND EXISTS (SELECT 1 FROM engine_links l WHERE l.id=(${v}->>'ocorrenciaId')::bigint
      AND l.evento_id=${j}.evento_id AND l.url_original=${v}->>'urlOriginal')
    AND EXISTS (SELECT 1 FROM local_worker_tasks t WHERE t.id=(${v}->>'taskId')::bigint
      AND t.status='completed' AND t.marketplace='mercadolivre' AND t.capability='ml_identity_v1' AND t.type='identidade_oficial'
      AND t.product_id=${v}->>'listingId' AND t.source_url=${v}->>'urlTecnica'
      AND t.technical_slug=${v}->>'technicalSlug'
      AND t.completed_at>=t.created_at AND t.completed_at<t.expires_at
      AND t.completed_at<to_timestamp((${v}->>'deadline')::double precision / 1000)
       AND (
         (${v}->>'pageMlbu' IS NULL
           AND t.result_metadata #>> '{provaTecnica,catalogId}' = ${v}->>'catalogId'
           AND t.result_metadata #>> '{provaTecnica,listingId}' = ${v}->>'listingId')
         OR (${v}->>'catalogId' IS NULL
           AND t.result_metadata #>> '{provaTecnica,associacaoPagina,pageMlbu}' = ${v}->>'pageMlbu'
           AND t.result_metadata #>> '{provaTecnica,associacaoPagina,mlb}' = ${v}->>'listingId'
           AND t.result_metadata #>> '{provaTecnica,associacaoPagina,source}' = 'nordic_current_product')
       )
      AND (${v}->>'variationId'='' OR t.result_metadata->>'variationId'=${v}->>'variationId')
      AND t.result_metadata->>'capability'='ml_identity_v1'
      AND t.result_metadata #>> '{provaTecnica,source}'='local_first_party'
      AND t.result_metadata #>> '{provaTecnica,provenance}'='local_worker.ml_identity_v1'
      AND t.result_metadata->>'identidadeValidada'='true'
      AND NULLIF(t.result_metadata->>'tituloOficial','') IS NOT NULL
      AND (t.result_metadata->>'collectedAt')::timestamptz > clock_timestamp() - INTERVAL '${ML_IDENTITY_RESULT_TTL_MS} milliseconds'
      AND (t.result_metadata->>'collectedAt')::timestamptz >= GREATEST(t.created_at, (${v}->>'epoch')::timestamptz)
      AND (t.result_metadata->>'collectedAt')::timestamptz < to_timestamp((${v}->>'deadline')::double precision / 1000)))`;
}

function sqlConclusaoIdentidadeMagalu(j, e) {
  const r = `${j}.metadata->'localWorkerImageRetry'`;
  const t = `${r}->'identidadeTask'`;
  const frescor = sqlFrescorComercialPreImporter(j, e);
  return `(LOWER(COALESCE(NULLIF(TRIM(${j}.marketplace), ''), NULLIF(TRIM(${j}.marketplace_detectado), ''), '')) = 'magalu'
    AND ${j}.oferta_id IS NULL
    AND ${r}->>'resultadoAplicadoTaskId' IS NOT NULL
    AND ${t}->>'taskId' = ${r}->>'resultadoAplicadoTaskId'
    AND ${t}->>'workspaceId' = ${j}.cliente_id
    AND ${t}->>'eventoId' = ${j}.evento_id::text
    AND NULLIF(${t}->>'expiresAt', '')::timestamptz > clock_timestamp()
    AND ${frescor.vivo})`;
}

function validarCallbackIdentidadeMagaluParaAcordar({ task = {}, resultado = {}, agoraMs = Date.now() } = {}) {
  if (String(task.marketplace || "").toLowerCase() !== "magalu" ||
      task.capability !== "magalu_identity_v1" || task.type !== "identidade_oficial") {
    return { ok: false, motivo: "task_magalu_invalida" };
  }
  if (task.status !== "completed") return { ok: false, motivo: "task_nao_concluida" };
  if (resultado?.identidadeValidada !== true ||
      String(resultado.identityKey || "") !== String(task.productId || "") ||
      !String(resultado.observedProductId || "") ||
      !String(resultado.canonicalUrl || resultado.finalUrl || "")) {
    return { ok: false, motivo: "resultado_identidade_invalido" };
  }
  const completedAt = Date.parse(task.completedAt || "");
  const createdAt = Date.parse(task.createdAt || "");
  const expiresAt = Date.parse(task.expiresAt || "");
  if (!Number.isFinite(completedAt) || !Number.isFinite(createdAt) || !Number.isFinite(expiresAt) ||
      completedAt < createdAt || completedAt >= expiresAt || completedAt > Number(agoraMs || Date.now()) + 30_000) {
    return { ok: false, motivo: "task_resultado_fora_da_janela" };
  }
  return { ok: true, completedAt, expiresAt };
}

async function acordarJobMagaluPorIdentidade({ task = {}, resultado = {}, agoraMs = Date.now(), queryFn = queryEngine } = {}) {
  const validacao = validarCallbackIdentidadeMagaluParaAcordar({ task, resultado, agoraMs });
  if (!validacao.ok) return { ok: false, ignorado: true, motivo: validacao.motivo };
  const taskId = String(task.id || task.taskId || "").trim();
  const identityKey = String(task.productId || "").trim();
  if (!taskId || !identityKey || typeof queryFn !== "function") {
    return { ok: false, ignorado: true, motivo: "callback_magalu_sem_vinculo" };
  }
  const frescor = sqlFrescorComercialPreImporter("j", "e");
  const sql = `UPDATE engine_jobs_cliente j
      SET metadata = COALESCE(j.metadata, '{}'::jsonb) || jsonb_build_object(
        'localWorkerImageRetry',
        COALESCE(j.metadata->'localWorkerImageRetry', '{}'::jsonb) || jsonb_build_object(
          'proximaTentativaEm', clock_timestamp(),
          'proximaTentativaEmMs', (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint,
          'motivo', 'identidade_local_concluida',
          'resultadoAplicadoTaskId', $1::text
        )
      ),
      atualizado_em = NOW()
    FROM engine_eventos_brutos e
    WHERE j.id::text = (j.metadata #>> '{localWorkerImageRetry,identidadeTask,jobId}')
      AND j.evento_id = e.id
      AND LOWER(COALESCE(NULLIF(TRIM(j.marketplace), ''), NULLIF(TRIM(j.marketplace_detectado), ''), '')) = 'magalu'
      AND j.status = 'pronto_para_importar'
      AND j.oferta_id IS NULL
      AND (j.metadata #>> '{localWorkerImageRetry,identidadeTask,taskId}') = $1::text
      AND (j.metadata #>> '{localWorkerImageRetry,identidadeTask,identityKey}') = $2::text
      AND (j.metadata #>> '{localWorkerImageRetry,identidadeTask,workspaceId}') = j.cliente_id
      AND (j.metadata #>> '{localWorkerImageRetry,identidadeTask,eventoId}') = j.evento_id::text
      AND NULLIF(j.metadata #>> '{localWorkerImageRetry,identidadeTask,expiresAt}', '')::timestamptz > clock_timestamp()
      AND COALESCE(j.metadata #>> '{localWorkerImageRetry,resultadoAplicadoTaskId}', '') <> $1::text
      AND ${frescor.vivo}`;
  let resultadoQuery;
  try {
    resultadoQuery = await queryFn(sql, [taskId, identityKey]);
  } catch (erro) {
    return { ok: false, motivo: "acordar_job_magalu_query_falhou", erro: String(erro?.message || erro).slice(0, 180) };
  }
  if (!resultadoQuery?.ok) return { ok: false, motivo: resultadoQuery?.motivo || "acordar_job_magalu_query_falhou", erro: resultadoQuery?.erro || "" };
  const rowCount = Number(resultadoQuery.resultado?.rowCount || 0);
  return rowCount > 0
    ? { ok: true, acordado: true, resultado: resultadoQuery.resultado }
    : { ok: true, acordado: false, ignorado: true, motivo: "job_magalu_nao_elegivel_ou_ja_acordado", resultado: resultadoQuery.resultado };
}

async function buscarJobsProntos({ limite = 10, marketplace = "" } = {}) {
  const frescor = sqlFrescorComercialPreImporter("j", "e");
  const params = [];
  const retry = sqlRetryPreImporter("j");
  const canario = clientesCanarioAncoraMl();
  const parametroCanario = canario.length ? "$" + params.push(canario) : null;
  const filtros = [
    "j.status = 'pronto_para_importar'",
    parametroCanario
      ? `(${retry.vencido} OR (j.cliente_id = ANY(${parametroCanario}::text[]) AND ${sqlConclusaoIdentidadeMl("j")}) OR ${sqlConclusaoIdentidadeMagalu("j", "e")})`
      : `(${retry.vencido} OR ${sqlConclusaoIdentidadeMagalu("j", "e")})`,
    sqlFiltroEpochReal("e")
  ];
  const marketplaceExpr = "LOWER(COALESCE(NULLIF(TRIM(marketplace), ''), NULLIF(TRIM(marketplace_detectado), ''), ''))";
  const marketplaceExprJob = "LOWER(COALESCE(NULLIF(TRIM(j.marketplace), ''), NULLIF(TRIM(j.marketplace_detectado), ''), ''))";
  const marketplaceFiltro = String(marketplace || "").trim().toLowerCase();
  const cotas = calcularCotasFrescorPreImporter(limite);

  if (marketplaceFiltro) {
    params.push(marketplaceFiltro);
    filtros.push(`${marketplaceExprJob} = $${params.length}`);
  }

  params.push(cotas.aguaNova);
  const paramAguaNova = params.length;
  params.push(cotas.frescaEmRisco);
  const paramFrescaEmRisco = params.length;
  params.push(cotas.frescaCirculavel);
  const paramFrescaCirculavel = params.length;
  params.push(cotas.limpeza);
  const paramLimpeza = params.length;
  params.push(cotas.totalSelecao);
  const paramLimite = params.length;

  const resultado = await queryEngine(
    `WITH limpeza_ids AS MATERIALIZED (
       SELECT j.id
         FROM engine_jobs_cliente j
         LEFT JOIN engine_eventos_brutos e ON e.id = j.evento_id
        WHERE ${filtros.join(" AND ")} AND ${frescor.morto}
        ORDER BY j.criado_em ASC, j.id ASC
        LIMIT $${paramLimpeza}
     ),
     base_raw AS (
       SELECT j.id, j.uuid, j.evento_id, j.oferta_id, j.cliente_id, j.marketplace_detectado,
              j.marketplace, j.status, j.motivo_final, j.metadata, j.prioridade,
              j.criado_em, j.atualizado_em,
              e.capturado_em AS evento_capturado_em,
              e.criado_em AS evento_criado_em,
              e.origem AS evento_origem,
              e.origem_tipo AS evento_origem_tipo,
              e.metadata AS evento_metadata,
              COALESCE(NULLIF(TRIM(j.cliente_id), ''), 'workspace_desconhecido') AS workspace_chave_pre_importer,
              ${marketplaceExprJob} AS marketplace_chave_pre_importer,
              CASE
                WHEN LOWER(COALESCE(
                  NULLIF(j.metadata->>'origemFluxo', ''),
                  NULLIF(j.metadata->>'origem_fluxo', ''),
                  NULLIF(j.metadata #>> '{metadataEvento,origemFluxo}', ''),
                  NULLIF(j.metadata #>> '{metadataEvento,origem_fluxo}', ''),
                  NULLIF(e.metadata->>'origemFluxo', ''),
                  NULLIF(e.metadata->>'origem_fluxo', '')
                )) IN ('optimus', 'clonador_grupos')
                  THEN LOWER(COALESCE(
                    NULLIF(j.metadata->>'origemFluxo', ''),
                    NULLIF(j.metadata->>'origem_fluxo', ''),
                    NULLIF(j.metadata #>> '{metadataEvento,origemFluxo}', ''),
                    NULLIF(j.metadata #>> '{metadataEvento,origem_fluxo}', ''),
                    NULLIF(e.metadata->>'origemFluxo', ''),
                    NULLIF(e.metadata->>'origem_fluxo', '')
                  ))
                ELSE ''
              END AS origem_fluxo_explicita_pre_importer,
              COALESCE(e.capturado_em, j.criado_em) AS origem_comercial_pre_importer,
              ${frescor.bucket} AS bucket_frescor_pre_importer,
              ${frescor.lane} AS lane_vazao_pre_importer
         FROM engine_jobs_cliente j
         LEFT JOIN engine_eventos_brutos e ON e.id = j.evento_id
        WHERE ${filtros.join(" AND ")}
          AND (${frescor.vivo} OR j.id IN (SELECT id FROM limpeza_ids))
     ),
     base AS (
       SELECT b.*, f.ultimo_atendimento_em AS workspace_ultimo_atendimento_em,
              geral.ultimo_atendimento_em AS workspace_ultimo_atendimento_geral
         FROM base_raw b
         LEFT JOIN engine_fairness_origem_fluxo f
           ON f.cliente_id = b.workspace_chave_pre_importer
          AND f.etapa = 'importacao_final'
          AND f.lane = b.marketplace_chave_pre_importer || ':' || b.lane_vazao_pre_importer
         LEFT JOIN (
           SELECT cliente_id, MAX(ultimo_atendimento_em) AS ultimo_atendimento_em
             FROM engine_fairness_origem_fluxo
            WHERE etapa = 'importacao_final'
            GROUP BY cliente_id
         ) geral ON geral.cliente_id = b.workspace_chave_pre_importer
     ),
     agua_nova_ranked AS (
       SELECT *,
              ROW_NUMBER() OVER (
                PARTITION BY COALESCE(NULLIF(TRIM(cliente_id), ''), 'workspace_desconhecido')
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
              ) AS workspace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
              ) AS workspace_marketplace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer, origem_fluxo_explicita_pre_importer
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
              ) AS origem_head_rank_pre_importer
         FROM base
        WHERE lane_vazao_pre_importer = 'agua_nova'
     ),
     agua_nova AS (
       SELECT *, 0 AS bucket_selecao_pre_importer
         FROM agua_nova_ranked
        ORDER BY workspace_rank_pre_importer ASC, workspace_ultimo_atendimento_em ASC NULLS FIRST, COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
        LIMIT $${paramAguaNova}
     ),
     fresca_em_risco_ranked AS (
       SELECT *,
              ROW_NUMBER() OVER (
                PARTITION BY COALESCE(NULLIF(TRIM(cliente_id), ''), 'workspace_desconhecido')
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
              ) AS workspace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
              ) AS workspace_marketplace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer, origem_fluxo_explicita_pre_importer
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
              ) AS origem_head_rank_pre_importer
         FROM base
        WHERE lane_vazao_pre_importer = 'fresca_em_risco'
     ),
     fresca_em_risco AS (
       SELECT *, 1 AS bucket_selecao_pre_importer
         FROM fresca_em_risco_ranked
        ORDER BY workspace_rank_pre_importer ASC, workspace_ultimo_atendimento_em ASC NULLS FIRST, COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
        LIMIT $${paramFrescaEmRisco}
     ),
     fresca_circulavel_ranked AS (
       SELECT *,
              ROW_NUMBER() OVER (
                PARTITION BY COALESCE(NULLIF(TRIM(cliente_id), ''), 'workspace_desconhecido')
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
              ) AS workspace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
              ) AS workspace_marketplace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer, origem_fluxo_explicita_pre_importer
                ORDER BY COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
              ) AS origem_head_rank_pre_importer
         FROM base
        WHERE lane_vazao_pre_importer = 'fresca_circulavel'
     ),
     fresca_circulavel AS (
       SELECT *, 2 AS bucket_selecao_pre_importer
         FROM fresca_circulavel_ranked
        ORDER BY workspace_rank_pre_importer ASC, workspace_ultimo_atendimento_em ASC NULLS FIRST, COALESCE(prioridade, 0) DESC, origem_comercial_pre_importer DESC, atualizado_em DESC NULLS LAST, id ASC
        LIMIT $${paramFrescaCirculavel}
     ),
     limpeza_ranked AS (
       SELECT *,
              ROW_NUMBER() OVER (
                PARTITION BY COALESCE(NULLIF(TRIM(cliente_id), ''), 'workspace_desconhecido')
                ORDER BY origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
              ) AS workspace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer
                ORDER BY origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
              ) AS workspace_marketplace_rank_pre_importer,
              ROW_NUMBER() OVER (
                PARTITION BY workspace_chave_pre_importer, marketplace_chave_pre_importer, origem_fluxo_explicita_pre_importer
                ORDER BY origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
              ) AS origem_head_rank_pre_importer
         FROM base
        WHERE lane_vazao_pre_importer = 'expirada'
     ),
     limpeza AS (
       SELECT *, 3 AS bucket_selecao_pre_importer
         FROM limpeza_ranked
        ORDER BY workspace_rank_pre_importer ASC, workspace_ultimo_atendimento_em ASC NULLS FIRST, origem_comercial_pre_importer ASC, atualizado_em ASC NULLS FIRST, id ASC
        LIMIT $${paramLimpeza}
     ),
     cotas_brutas AS (
       SELECT * FROM agua_nova
       UNION ALL
       SELECT * FROM fresca_em_risco
       UNION ALL
       SELECT * FROM fresca_circulavel
       UNION ALL
       SELECT * FROM limpeza
     ),
     backfill AS (
       SELECT ranked.*, 4 AS bucket_selecao_pre_importer
         FROM (
           SELECT * FROM agua_nova_ranked
           UNION ALL
           SELECT * FROM fresca_em_risco_ranked
           UNION ALL
           SELECT * FROM fresca_circulavel_ranked
         ) ranked
        WHERE NOT EXISTS (SELECT 1 FROM cotas_brutas c WHERE c.id = ranked.id)
        ORDER BY CASE ranked.lane_vazao_pre_importer
                   WHEN 'agua_nova' THEN 0 WHEN 'fresca_em_risco' THEN 1 ELSE 2 END ASC,
                 ranked.workspace_rank_pre_importer ASC,
                 COALESCE(ranked.prioridade, 0) DESC,
                 CASE WHEN ranked.lane_vazao_pre_importer = 'fresca_em_risco' THEN ranked.origem_comercial_pre_importer END ASC NULLS LAST,
                 CASE WHEN ranked.lane_vazao_pre_importer <> 'fresca_em_risco' THEN ranked.origem_comercial_pre_importer END DESC NULLS LAST,
                 ranked.id ASC
        LIMIT GREATEST(0, $${paramLimite}::int - $${paramLimpeza}::int -
          (SELECT COUNT(*)::int FROM cotas_brutas WHERE lane_vazao_pre_importer <> 'expirada'))
     ),
     baseline_bruto AS (
       SELECT * FROM cotas_brutas WHERE $${paramLimite}::int > 4
       UNION ALL
       SELECT * FROM backfill WHERE $${paramLimite}::int > 4
       UNION ALL
       SELECT ranked.*, 0 AS bucket_selecao_pre_importer
         FROM (
           SELECT * FROM agua_nova_ranked
           UNION ALL
           SELECT * FROM fresca_em_risco_ranked
           UNION ALL
           SELECT * FROM fresca_circulavel_ranked
         ) ranked
        WHERE $${paramLimite}::int <= 4
     ),
     baseline AS (
       SELECT *,
              ROW_NUMBER() OVER (
                ORDER BY CASE WHEN $${paramLimite}::int <= 4 THEN workspace_ultimo_atendimento_em END ASC NULLS FIRST,
                         CASE WHEN $${paramLimite}::int <= 4 THEN workspace_ultimo_atendimento_geral END ASC NULLS FIRST,
                         bucket_selecao_pre_importer ASC,
                         workspace_rank_pre_importer ASC,
                         CASE WHEN $${paramLimite}::int <= 4 THEN origem_comercial_pre_importer END ASC NULLS LAST,
                         COALESCE(prioridade, 0) DESC,
                         CASE WHEN lane_vazao_pre_importer = 'fresca_em_risco' THEN origem_comercial_pre_importer END ASC NULLS LAST,
                         CASE WHEN lane_vazao_pre_importer <> 'fresca_em_risco' THEN origem_comercial_pre_importer END DESC NULLS LAST,
                         atualizado_em DESC NULLS LAST,
                         id ASC
              ) AS baseline_ordem_pre_importer
         FROM baseline_bruto
        ORDER BY CASE WHEN $${paramLimite}::int <= 4 THEN workspace_ultimo_atendimento_em END ASC NULLS FIRST,
                 CASE WHEN $${paramLimite}::int <= 4 THEN workspace_ultimo_atendimento_geral END ASC NULLS FIRST,
                 bucket_selecao_pre_importer ASC,
                 workspace_rank_pre_importer ASC,
                 CASE WHEN $${paramLimite}::int <= 4 THEN origem_comercial_pre_importer END ASC NULLS LAST,
                 COALESCE(prioridade, 0) DESC,
                 CASE WHEN lane_vazao_pre_importer = 'fresca_em_risco' THEN origem_comercial_pre_importer END ASC NULLS LAST,
                 CASE WHEN lane_vazao_pre_importer <> 'fresca_em_risco' THEN origem_comercial_pre_importer END DESC NULLS LAST,
                 atualizado_em DESC NULLS LAST,
                 id ASC
        LIMIT $${paramLimite}
     ),
     grupos_representados_baseline AS (
       SELECT workspace_chave_pre_importer, marketplace_chave_pre_importer, lane_vazao_pre_importer,
              COUNT(*)::int AS baseline_slots
         FROM baseline
        WHERE lane_vazao_pre_importer <> 'expirada'
        GROUP BY workspace_chave_pre_importer, marketplace_chave_pre_importer, lane_vazao_pre_importer
     ),
     heads_protegidas_brutas AS (
       SELECT ranked.*, 0 AS bucket_selecao_pre_importer, NULL::bigint AS baseline_ordem_pre_importer
         FROM agua_nova_ranked ranked
         JOIN grupos_representados_baseline grupos
           ON grupos.workspace_chave_pre_importer = ranked.workspace_chave_pre_importer
          AND grupos.marketplace_chave_pre_importer = ranked.marketplace_chave_pre_importer
          AND grupos.lane_vazao_pre_importer = ranked.lane_vazao_pre_importer
        WHERE ranked.origem_head_rank_pre_importer = 1
          AND ranked.origem_fluxo_explicita_pre_importer IN ('optimus', 'clonador_grupos')
       UNION ALL
       SELECT ranked.*, 1 AS bucket_selecao_pre_importer, NULL::bigint AS baseline_ordem_pre_importer
         FROM fresca_em_risco_ranked ranked
         JOIN grupos_representados_baseline grupos
           ON grupos.workspace_chave_pre_importer = ranked.workspace_chave_pre_importer
          AND grupos.marketplace_chave_pre_importer = ranked.marketplace_chave_pre_importer
          AND grupos.lane_vazao_pre_importer = ranked.lane_vazao_pre_importer
        WHERE ranked.origem_head_rank_pre_importer = 1
          AND ranked.origem_fluxo_explicita_pre_importer IN ('optimus', 'clonador_grupos')
       UNION ALL
       SELECT ranked.*, 2 AS bucket_selecao_pre_importer, NULL::bigint AS baseline_ordem_pre_importer
         FROM fresca_circulavel_ranked ranked
         JOIN grupos_representados_baseline grupos
           ON grupos.workspace_chave_pre_importer = ranked.workspace_chave_pre_importer
          AND grupos.marketplace_chave_pre_importer = ranked.marketplace_chave_pre_importer
          AND grupos.lane_vazao_pre_importer = ranked.lane_vazao_pre_importer
        WHERE ranked.origem_head_rank_pre_importer = 1
          AND ranked.origem_fluxo_explicita_pre_importer IN ('optimus', 'clonador_grupos')
     ),
     candidate_pool_bruto AS (
       SELECT *, 'baseline'::text AS candidate_pool_origem_pre_importer
         FROM baseline
       UNION ALL
       SELECT *, 'head_protegida'::text AS candidate_pool_origem_pre_importer
         FROM heads_protegidas_brutas
       UNION ALL
       SELECT ranked.*, 4 AS bucket_selecao_pre_importer, NULL::bigint AS baseline_ordem_pre_importer,
              'reposicao'::text AS candidate_pool_origem_pre_importer
         FROM (
           SELECT * FROM agua_nova_ranked
           UNION ALL SELECT * FROM fresca_em_risco_ranked
           UNION ALL SELECT * FROM fresca_circulavel_ranked
         ) ranked
         JOIN grupos_representados_baseline grupos
           ON grupos.workspace_chave_pre_importer = ranked.workspace_chave_pre_importer
          AND grupos.marketplace_chave_pre_importer = ranked.marketplace_chave_pre_importer
          AND grupos.lane_vazao_pre_importer = ranked.lane_vazao_pre_importer
        WHERE ranked.workspace_marketplace_rank_pre_importer <= GREATEST(2, grupos.baseline_slots * 2)
     ),
     candidate_pool_ranqueado AS (
       SELECT *,
              ROW_NUMBER() OVER (
                PARTITION BY id
                ORDER BY CASE WHEN candidate_pool_origem_pre_importer = 'baseline' THEN 0 ELSE 1 END,
                         baseline_ordem_pre_importer ASC NULLS LAST,
                         origem_head_rank_pre_importer ASC,
                         id ASC
              ) AS candidate_pool_dedup_rank_pre_importer
         FROM candidate_pool_bruto
     ),
     candidate_pool AS (
       SELECT *
         FROM candidate_pool_ranqueado
        WHERE candidate_pool_dedup_rank_pre_importer = 1
     ),
     saida_pre_importer AS (
       SELECT 'baseline'::text AS tipo_saida_pre_importer, baseline.*,
              NULL::text AS candidate_pool_origem_pre_importer,
              NULL::bigint AS candidate_pool_dedup_rank_pre_importer
         FROM baseline
       UNION ALL
       SELECT 'candidate_pool'::text AS tipo_saida_pre_importer, *
         FROM candidate_pool
     )
     SELECT *
       FROM saida_pre_importer
      ORDER BY CASE WHEN tipo_saida_pre_importer = 'baseline' THEN 0 ELSE 1 END,
               baseline_ordem_pre_importer ASC NULLS LAST,
               bucket_selecao_pre_importer ASC,
               workspace_rank_pre_importer ASC,
               id ASC`,
    params
  );

  const resumoMarketplace = await queryEngine(
    `SELECT ${marketplaceExpr} AS marketplace, COUNT(*)::int AS total
       FROM engine_jobs_cliente
      WHERE status = 'pronto_para_importar'
      GROUP BY ${marketplaceExpr}
      ORDER BY total DESC, marketplace ASC
      LIMIT 20`
  );

  const amostra = await queryEngine(
    `SELECT id, cliente_id, marketplace, marketplace_detectado, status, motivo_final,
            atualizado_em
       FROM engine_jobs_cliente
      WHERE status = 'pronto_para_importar'
      ORDER BY atualizado_em ASC NULLS FIRST, id ASC
      LIMIT 5`
  );

  const selecao = resultado.ok
    ? separarResultadoJobsProntos(resultado.resultado?.rows)
    : { jobs: [], candidatePool: [] };

  console.log("[ENGINE-IMPORTER-BUSCA-JOBS]", {
    statusBuscado: "pronto_para_importar",
    marketplaceFiltro,
    totalEncontrados: selecao.jobs.length,
    totalProntoPorMarketplace: resumoMarketplace.ok ? resumoMarketplace.resultado.rows : [],
    amostraJobs: amostra.ok ? amostra.resultado.rows : [],
    erro: resultado.ok ? "" : (resultado.erro || resultado.motivo || "")
  });

  if (!resultado.ok) return { ok: false, jobs: [], candidatePool: [], motivo: resultado.motivo, erro: resultado.erro };
  return { ok: true, ...selecao };
}

function removerCamposInternosCandidatePoolImporter(linha = {}) {
  const {
    tipo_saida_pre_importer,
    workspace_chave_pre_importer,
    marketplace_chave_pre_importer,
    workspace_marketplace_rank_pre_importer,
    origem_fluxo_explicita_pre_importer,
    origem_head_rank_pre_importer,
    baseline_ordem_pre_importer,
    candidate_pool_origem_pre_importer,
    candidate_pool_dedup_rank_pre_importer,
    ...job
  } = linha;
  return job;
}

function separarResultadoJobsProntos(linhas = []) {
  const resultado = Array.isArray(linhas) ? linhas : [];
  return {
    jobs: resultado
      .filter(linha => linha.tipo_saida_pre_importer === "baseline")
      .map(removerCamposInternosCandidatePoolImporter),
    candidatePool: resultado
      .filter(linha => linha.tipo_saida_pre_importer === "candidate_pool")
      .map(linha => {
        const job = removerCamposInternosCandidatePoolImporter(linha);
        const origemFluxo = String(linha.origem_fluxo_explicita_pre_importer || "").trim();
        return origemFluxo
          ? {
            ...job,
            origemFluxo,
            origemFluxoHead: Number(linha.origem_head_rank_pre_importer) === 1
          }
          : job;
      })
  };
}

async function tentarMarcarImportando(jobId, client = null) {
  const canario = clientesCanarioAncoraMl();
  const params = canario.length ? [jobId, canario] : [jobId];
  const conclusao = canario.length
    ? `(engine_jobs_cliente.cliente_id = ANY($2::text[]) AND ${sqlConclusaoIdentidadeMl("engine_jobs_cliente")})`
    : "FALSE";
  const sql = `UPDATE engine_jobs_cliente
        SET status = 'importando', atualizado_em = NOW(),
            metadata = CASE WHEN ${conclusao}
              THEN jsonb_set(metadata, '{localWorkerImageRetry,conclusaoConsumida}', 'true')
              ELSE metadata END
      WHERE id = $1 AND status = 'pronto_para_importar'
        AND (metadata #>> '{localWorkerImageRetry,vinculo,deadline}' IS NULL OR (
          (metadata #>> '{localWorkerImageRetry,vinculo,deadline}')::bigint > EXTRACT(EPOCH FROM clock_timestamp()) * 1000
          AND ((metadata #>> '{localWorkerImageRetry,proximaTentativaEmMs}')::bigint <= EXTRACT(EPOCH FROM clock_timestamp()) * 1000
            OR ${conclusao})
          AND EXISTS (SELECT 1 FROM engine_eventos_brutos e WHERE e.id = engine_jobs_cliente.evento_id
            AND ${sqlFiltroEpochReal("e")})
          AND (metadata #>> '{localWorkerImageRetry,vinculo,epoch}' IS NULL OR EXISTS (
            SELECT 1 FROM engine_operation_state s WHERE s.id=1 AND s.mode='UNIVERSAL'
              AND s.operation_epoch_started_at=(metadata #>> '{localWorkerImageRetry,vinculo,epoch}')::timestamptz))))
      RETURNING id, status`;
  if (client && typeof client.query === "function") {
    try {
      const resultado = await client.query(sql, params);
      return {
        ok: resultado.rowCount > 0,
        ignorado: resultado.rowCount === 0,
        resultado
      };
    } catch (erro) {
      return { ok: false, motivo: "query_falhou", erro: erro.message || String(erro) };
    }
  }

  const resultado = await queryEngine(sql, params);

  if (!resultado.ok) return { ok: false, motivo: resultado.motivo, erro: resultado.erro };
  return { ok: resultado.resultado.rowCount > 0, ignorado: resultado.resultado.rowCount === 0 };
}

async function registrarEtapaImportacao(jobId, etapa, status, motivo = "", detalhes = {}) {
  return registrarProcessamento(jobId, etapa, status, motivo, {
    ...detalhes,
    fase: "importacao"
  });
}

function extrairIdMercadoLivreDaUrl(url = "", ancoraAtiva = false) {
  if (ancoraAtiva) try {
    const selecao = urlCatalogo(url);
    if (selecao) return selecao.listingId;
  } catch (_) { return ""; }
  return String(url || "").match(/\bMLB-?(\d{6,})\b/i)?.[1]
    ? `MLB${String(url || "").match(/\bMLB-?(\d{6,})\b/i)[1]}`.toUpperCase()
    : "";
}

function extrairAsinDaUrlAncora(url = "") {
  try {
    const parsed = new URL(String(url || ""));
    if (!/^(?:(?:www|m)\.)?amazon\.[a-z.]+$/i.test(parsed.hostname)) return "";
    return parsed.pathname.match(/\/(?:dp|gp\/product)\/([a-z0-9]{10})(?:[/?#]|$)/i)?.[1]?.toUpperCase() || "";
  } catch {
    return "";
  }
}

function urlDaFonteTecnica(valor, ...marketplaces) {
  try {
    const url = new URL(valor);
    const host = url.hostname.toLowerCase();
    const marketplace = detectarMarketplaceHost(host);
    const shortlinkMagalu = marketplaces.includes("magalu") &&
      ["divulgador.magalu.com", "magalu.divulgador.shop"].includes(host);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      (marketplaces.includes(marketplace) || shortlinkMagalu) && (marketplace !== "aliexpress" ||
        host === "aliexpress.com" || host.endsWith(".aliexpress.com"));
  } catch (_) {
    return false;
  }
}

function validarProvaTituloTecnico(resultado = {}, produto = {}, job = {}, ancoraAtiva = false) {
  const metadata = resultado.metadata || {};
  const prova = metadata.provaTituloTecnico;
  const adapter = normalizarTexto(metadata.adapter || "").toLowerCase();
  if (!prova || prova.versao !== 1 || prova.marketplace !== adapter) return null;

  const jobId = String(job.id ?? "");
  const eventoId = String(job.evento_id ?? "");
  const workspaceId = String(job.cliente_id || job.clienteId || "");
  const anchorUrl = normalizarTexto(prova.ocorrenciaLink?.urlOriginal || "");
  const canonicalUrl = normalizarTexto(prova.produto?.urlCanonica || "");
  const productId = normalizarTexto(prova.produto?.produtoIdCanonico || "");
  const title = normalizarTexto(prova.titulo?.valor || "");
  const source = normalizarTexto(prova.titulo?.fonte || "");
  const occurrence = prova.ocorrenciaLink || {};
  const linkId = normalizarTexto(occurrence.id || "");
  const order = Number(occurrence.ordem) || 0;
  const adapterCanonicalUrl = normalizarTexto(resultado.linkExpandido || resultado.urlFinal || metadata.urlFinalImportador || "");
  const marketplaceAncora = detectarMarketplaceLink(anchorUrl);
  const papelProduto = new Set(["produto", "product", "link_produto", ...(adapter === "aliexpress" ? ["link_pc"] : [])]);
  const productTitle = normalizarTexto(produto.titulo || produto.nome || produto.title || "");
  const metadataOriginal = normalizarTexto(metadata.linkOriginalEngine || "");
  const resultOriginal = normalizarTexto(resultado.linkOriginal || "");
  const linksComerciais = Array.isArray(metadata.linksComerciais) ? metadata.linksComerciais :
    adapter === "aliexpress" && Array.isArray(metadata.linksClassificados) ? metadata.linksClassificados : [];
  const linkTransporteKabum = adapter === "awin_kabum" ? linksComerciais.find((link, index) => {
    const linkUrl = normalizarTexto(link?.urlOriginal || link?.url_original || link?.original || link?.url || "");
    if (linkUrl !== anchorUrl) return false;
    const actualId = normalizarTexto(link?.ocorrenciaId || link?.idOcorrencia || link?.ocorrencia_id ||
      link?.id || link?.link_id || "");
    const actualOrder = Number(link?.ordemCaptura || link?.ordem_captura || link?.ordem || index + 1) || 0;
    return (linkId ? actualId === linkId : order > 0 && actualOrder === order) && (!order || actualOrder === order);
  }) : null;
  const urlExpandidaKabum = normalizarTexto(linkTransporteKabum?.urlExpandida || linkTransporteKabum?.url_expandida || "");
  const transporteKabumValido = Boolean(linkTransporteKabum &&
    linkTransporteKabum.redirectOk === true &&
    normalizarTexto(linkTransporteKabum.motivoRedirect || linkTransporteKabum.motivo_redirect || "") === "resolvido" &&
    normalizarTexto(linkTransporteKabum.marketplace || "").toLowerCase() === "kabum" &&
    normalizarTexto(linkTransporteKabum.dominioFinal || linkTransporteKabum.dominio_final || "")
      .toLowerCase().replace(/^www\./, "") === "kabum.com.br" &&
    extrairSkuUrlOficialKabum(urlExpandidaKabum) === productId &&
    extrairSkuUrlOficialKabum(linkTransporteKabum.urlProduto || "") === productId);

  if (!jobId || !eventoId || !workspaceId ||
      String(prova.jobId || "") !== jobId || String(prova.eventoId || "") !== eventoId ||
      String(prova.workspaceId || "") !== workspaceId ||
      String(metadata.jobId || "") !== jobId || String(metadata.eventoId || "") !== eventoId ||
      String(metadata.clienteId || "") !== workspaceId ||
      (!linkId && order < 1) || !anchorUrl || !canonicalUrl || !productId || !title || !source ||
      !metadataOriginal || !resultOriginal ||
      (adapter === "awin_kabum"
        ? !["awin", "kabum"].includes(marketplaceAncora) && !transporteKabumValido
        : marketplaceAncora !== adapter) ||
      !adapterCanonicalUrl || title !== productTitle ||
      !tituloComercialUniversalValido(title, { marketplace: adapter })) {
    return null;
  }

  const occurrenceBound = linksComerciais.some((link, index) => {
    const linkUrl = normalizarTexto(link?.urlOriginal || link?.url_original || link?.original || link?.url || "");
    if (linkUrl !== anchorUrl) return false;
    const role = normalizarTexto(link?.papelLink || link?.papel || link?.tipo || "").toLowerCase();
    const oneLinkValidado = adapter === "magalu" && sanitizarUrlOneLinkMagalu(anchorUrl) &&
      metadata.campoLinkEscolhido === "local_worker_identity" &&
      metadata.identidadeLocalWorker?.capability === "magalu_identity_v1" &&
      metadata.identidadeLocalWorker?.sourceUrl === anchorUrl &&
      metadata.identidadeLocalWorker?.canonicalUrl === metadataOriginal &&
      metadata.identidadeLocalWorker?.observedProductId?.toLowerCase() === productId.toLowerCase();
    if (!papelProduto.has(role) && !oneLinkValidado) return false;
    // AliExpress keeps a separate ID for commercial conversion. The anchor
    // must match the persisted capture row, not that derived identifier.
    const actualId = normalizarTexto((adapter === "aliexpress" && link?.id) ||
      link?.ocorrenciaId || link?.idOcorrencia || link?.ocorrencia_id || link?.id || link?.link_id || "");
    const actualOrder = Number(link?.ordemCaptura || link?.ordem_captura || link?.ordem || index + 1) || 0;
    const sameOccurrence = linkId ? actualId === linkId : order > 0 && actualOrder === order;
    return sameOccurrence && (!order || actualOrder === order);
  });
  if (!occurrenceBound) return null;

  if (adapter === "mercadolivre") {
    const identidade = metadata.identidadeCanonicaMl || metadata.revalidacaoMeliLa || {};
    const produtoIdCanonico = `MLB${productId.match(/(?:^|\b)MLB-?(\d{6,})\b/i)?.[1] || ""}`.toUpperCase();
    const catalogoTecnico = produto.provaCatalogoTecnicoMl;
    const catalogoConfirmado = ancoraAtiva && source === "jsonld.name" &&
      catalogoTecnico?.catalogId === produtoIdCanonico && catalogoTecnico.titulo === title &&
      [catalogoTecnico.urlFinal, canonicalUrl, adapterCanonicalUrl].every(url =>
        urlCatalogoTecnicoMercadoLivre(url) === produtoIdCanonico);
    const extrairIdDaProva = url => (catalogoConfirmado && urlCatalogoTecnicoMercadoLivre(url)) ||
      extrairIdMercadoLivreDaUrl(url, ancoraAtiva);
    const canonicalMlb = extrairIdDaProva(canonicalUrl);
    const outputMlb = extrairIdDaProva(adapterCanonicalUrl);
    const anchorMlb = extrairIdDaProva(anchorUrl);
    const fontesOficiais = new Set(["jsonld.name", "og:title", "twitter:title", "html.title"]);
    const apiProof = produto.provaTituloOficial || {};
    const apiTitleUrls = {
      "api_mercadolibre.items.title": `https://api.mercadolibre.com/items/${produtoIdCanonico}`,
      "api_mercadolibre.products.title": `https://api.mercadolibre.com/products/${produtoIdCanonico}`
    };
    if (apiTitleUrls[source] && apiProof.fonte === source &&
        apiProof.produtoIdCanonico === produtoIdCanonico && apiProof.urlApi === apiTitleUrls[source]) {
      fontesOficiais.add(source);
    }
    if (identidade.status !== "consistente" || identidade.mlbForteConfirmado !== true ||
        identidade.mlbProduto !== identidade.mlbRevalidado || identidade.mlbRevalidado !== produtoIdCanonico ||
        normalizarTexto(identidade.urlOriginal || "") !== anchorUrl ||
        ([anchorMlb, extrairIdDaProva(metadataOriginal), extrairIdDaProva(resultOriginal)]
          .some(id => id && id !== produtoIdCanonico)) ||
        normalizarTexto(identidade.urlCanonicaRevalidada || "") !== canonicalUrl ||
        canonicalMlb !== produtoIdCanonico || outputMlb !== produtoIdCanonico ||
        fontesOficiais.has(source) !== true || produto.tituloFonteOficial !== source ||
        produto.fallbackTituloMercadoLivre === true) return null;
  } else if (adapter === "amazon") {
    const diagnostico = metadata.diagnosticoAmazon || {};
    const asinAnchor = extrairAsinDaUrlAncora(anchorUrl);
    const asinMetadataOriginal = extrairAsinDaUrlAncora(metadataOriginal);
    const asinCanonical = extrairAsinDaUrlAncora(canonicalUrl);
    const asinOutput = extrairAsinDaUrlAncora(adapterCanonicalUrl);
    const asinProduto = normalizarTexto(produto.asin || produto.productId || "").toUpperCase();
    const asinResultOriginal = extrairAsinDaUrlAncora(resultOriginal);
    if (detectarMarketplaceLink(metadataOriginal) !== "amazon" || detectarMarketplaceLink(resultOriginal) !== "amazon" ||
        diagnostico.tituloOrigem !== "amazon_importer" || diagnostico.importadorBloqueado === true ||
        diagnostico.tituloGenerico === true || (asinAnchor && asinAnchor !== productId.toUpperCase()) ||
        asinCanonical !== productId.toUpperCase() || asinOutput !== productId.toUpperCase() ||
        [asinMetadataOriginal, asinResultOriginal].some(asin => asin && asin !== productId.toUpperCase()) ||
        (asinProduto && asinProduto !== productId.toUpperCase())) return null;
  } else if (adapter === "shopee") {
    const identidade = produto.identidadeProdutoValidada || {};
    const idsAnchor = extrairIdsShopee(anchorUrl);
    const idsMetadataOriginal = extrairIdsShopee(metadataOriginal);
    const idsCanonical = extrairIdsShopee(canonicalUrl);
    const idsOutput = extrairIdsShopee(adapterCanonicalUrl);
    const idsResultOriginal = extrairIdsShopee(resultOriginal);
    const [shopId, itemId] = productId.split("/");
    if (identidade.fonte !== "api.productOfferV2" ||
        String(identidade.shopId || "") !== shopId || String(identidade.itemId || "") !== itemId ||
        String(produto.shopId || "") !== shopId || String(produto.itemId || "") !== itemId ||
        String(idsCanonical.shopId || "") !== shopId || String(idsCanonical.itemId || "") !== itemId ||
        String(idsOutput.shopId || "") !== shopId || String(idsOutput.itemId || "") !== itemId ||
        (idsAnchor.shopId && String(idsAnchor.shopId) !== shopId) ||
        (idsAnchor.itemId && String(idsAnchor.itemId) !== itemId) ||
        [idsMetadataOriginal, idsResultOriginal].some(ids =>
          (ids.shopId && String(ids.shopId) !== shopId) || (ids.itemId && String(ids.itemId) !== itemId)) ||
        normalizarTexto(identidade.urlCanonica || "") !== canonicalUrl) return null;
  } else if (adapter === "magalu") {
    const id = productId.toLowerCase();
    const work = produto.metadata?.magaluIdentityWork || null;
    let workTitleValidado = false;
    if (source === "jsonld.name" && work) {
      try {
        const workValidado = validarResultadoMagaluIdentity(work, {
          sourceUrl: work.sourceUrl,
          identityKey: work.identityKey
        });
        const workSource = sanitizarUrlFonteMagalu(workValidado.sourceUrl);
        const anchorOneLink = sanitizarUrlOneLinkMagalu(anchorUrl);
        const anchorProductId = produtoIdMagaluPorUrl(anchorUrl).toLowerCase();
        const anchorShortlinkProof = metadata.provaRedirectMagalu ||
          linksComerciais.find(link => normalizarTexto(link?.urlOriginal || link?.url_original || "") === anchorUrl)?.provaRedirectMagalu;
        const sourceBoundToAnchor = anchorOneLink
          ? sanitizarUrlOneLinkMagalu(workSource) === anchorOneLink
          : anchorProductId
            ? sanitizarUrlFonteMagalu(workSource) === sanitizarUrlFonteMagalu(anchorUrl)
            : Boolean(anchorShortlinkProof?.confirmed === true &&
              anchorShortlinkProof.source === "redirect_magalu_shortlink" &&
              normalizarTexto(anchorShortlinkProof.sourceUrl) === anchorUrl &&
              sanitizarUrlProdutoMagalu(anchorShortlinkProof.canonicalUrl) === workValidado.canonicalUrl &&
              normalizarTexto(anchorShortlinkProof.productId).toLowerCase() === id);
        workTitleValidado = Boolean(
          workValidado.tituloOficial === title && workValidado.observedProductId.toLowerCase() === id &&
          produtoIdUrlMagalu(workValidado.canonicalUrl).toLowerCase() === id &&
          workValidado.canonicalUrl === sanitizarUrlProdutoMagalu(canonicalUrl) && sourceBoundToAnchor
        );
      } catch (_) { workTitleValidado = false; }
    }
    if (![anchorUrl, metadataOriginal, resultOriginal, canonicalUrl, adapterCanonicalUrl].every(url => urlDaFonteTecnica(url, "magalu")) ||
        (tituloOficialMagaluVinculadoProduto(produto, id) !== title && !workTitleValidado) ||
        produto.metadata?.fontes?.titulo !== source || produto.urlCanonica !== canonicalUrl ||
        ![canonicalUrl, adapterCanonicalUrl].every(url => produtoIdMagaluPorUrl(url).toLowerCase() === id) ||
        [anchorUrl, metadataOriginal, resultOriginal].map(produtoIdMagaluPorUrl).some(value => value && value.toLowerCase() !== id)) return null;
  } else if (adapter === "aliexpress") {
    if (![anchorUrl, metadataOriginal, resultOriginal, canonicalUrl, adapterCanonicalUrl].every(url => urlDaFonteTecnica(url, "aliexpress")) ||
        source !== "aliexpress_api.produto" || produto.metadata?.tituloFonteOficial !== source ||
        String(produto.productId || produto.produtoId || "") !== productId ||
        metadata.produtoCanonico?.produtoId !== productId ||
        ![canonicalUrl, adapterCanonicalUrl].every(url => extrairProductIdAliExpressManual(url) === productId) ||
        [anchorUrl, metadataOriginal, resultOriginal].map(extrairProductIdAliExpressManual).some(id => id && id !== productId)) return null;
  } else if (adapter === "awin_kabum") {
    const skuAncora = extrairSkuUrlOficialKabum(extrairUrlKabumDeAwin(anchorUrl) || anchorUrl);
    const ancoraDiretaValida = urlDaFonteTecnica(anchorUrl, "awin", "kabum") && skuAncora === productId;
    if ((!ancoraDiretaValida && !transporteKabumValido) ||
        source !== "kabum_html.title" || produto.tituloFonteOficial !== source ||
        produto.produtoIdCanonico !== productId ||
        ![canonicalUrl, adapterCanonicalUrl, metadataOriginal].every(url => extrairSkuUrlOficialKabum(url) === productId) ||
        [anchorUrl, resultOriginal, urlExpandidaKabum].map(extrairSkuUrlOficialKabum).some(id => id && id !== productId)) return null;
  } else {
    return null;
  }

  return {
    ...prova,
    validacao: "confirmada_pelo_importador",
    marketplace: adapter,
    produto: { produtoIdCanonico: productId, urlCanonica: canonicalUrl },
    titulo: { valor: title, fonte: source }
  };
}

function normalizarMlbProvaMlWork(valor = "") {
  const match = normalizarTexto(valor).match(/^MLB-?(\d{6,})$/i);
  return match ? `MLB${match[1]}`.toUpperCase() : "";
}

function montarProvaTituloMlWorkAncorada({
  job = {}, evento = {}, link = {}, oferta = {}, ofertaEntrada = {}, metadata = {}, consulta = {}, titulo = ""
} = {}) {
  let metadataWorkBound = objetoSeguro(metadata);
  let identity = objetoSeguro(metadataWorkBound.identidadeCanonicaMl || metadataWorkBound.revalidacaoMeliLa);
  const work = objetoSeguro(consulta.resultado);
  const workProof = objetoSeguro(work.provaTecnica);
  const workspaceId = String(job.cliente_id || job.clienteId || "");
  const workExpectedMlb = normalizarMlbProvaMlWork(work.expectedMlb || workProof.expectedMlb);
  const workObservedMlb = normalizarMlbProvaMlWork(work.observedMlb || workProof.observedMlb);
  const expectedMlb = normalizarMlbProvaMlWork(identity.mlbRevalidado || identity.mlbProduto || workExpectedMlb);
  const anchorUrl = normalizarTexto(metadataWorkBound.linkOriginalEngine || identity.urlOriginal ||
    oferta.linkOriginal || ofertaEntrada.linkOriginal || link.url_original || link.urlOriginal || "");
  const canonicalUrl = normalizarTexto(identity.urlCanonicaRevalidada || work.canonicalUrl || workProof.canonicalUrl || "");
  const workerCanonicalUrl = normalizarTexto(work.canonicalUrl || workProof.canonicalUrl || "");
  const workerFinalUrl = normalizarTexto(work.finalUrl || workProof.finalUrl || "");
  const title = normalizarTexto(titulo);
  const source = normalizarTexto(work.origemTitulo || workProof.origemTitulo || "");
  const allowedSources = new Set(["jsonld.name", "og:title", "twitter:title", "html.title"]);
  const listingIdFromUrl = value => {
    const normalized = normalizarTexto(value);
    if (!normalized) return "";
    try {
      const selection = urlCatalogo(normalized) || urlSelecaoMlbu(normalized);
      if (selection?.listingId) return normalizarMlbProvaMlWork(selection.listingId);
    } catch (_) {}
    return normalizarMlbProvaMlWork(extrairIdMercadoLivreDaUrl(normalized));
  };

  const produtoMetadata = objetoSeguro(metadataWorkBound.produto);
  const variationFromInput = normalizarTexto(produtoMetadata.variationId || produtoMetadata.variantId ||
    identity.variationId || oferta.variationId || oferta.variantId || "");
  const variationFromWork = normalizarTexto(work.variationId || workProof.variationId || "");
  const sourceUrlMlWork = normalizarTexto(oferta.linkExpandido || ofertaEntrada.linkExpandido ||
    link.url_expandida || link.urlExpandida || metadataWorkBound.linkExpandidoEngine ||
    metadataWorkBound.urlFinalImportador || anchorUrl);
  let variationFromUrl = "";
  try { variationFromUrl = urlCatalogo(sourceUrlMlWork)?.variationId || urlSelecaoMlbu(sourceUrlMlWork)?.variationId || ""; }
  catch (_) {}
  const variationExpected = variationFromInput || normalizarTexto(variationFromUrl);
  const idsOfertaRaw = [oferta.produtoIdDetectado, oferta.produtoId, produtoMetadata.produtoId,
    produtoMetadata.produtoIdDetectado].filter(value => value !== undefined && value !== null && String(value).trim());
  const idsOferta = idsOfertaRaw.map(normalizarMlbProvaMlWork);
  const linkOriginalSelecionado = normalizarTexto(link.url_original || link.urlOriginal || anchorUrl);
  const linkEventoId = link.evento_id ?? link.eventoId;
  const workIdentityCorrelacionada = consulta.identidadeValidada === true &&
    work.capability === "ml_identity_v1" && work.contractVersion === 1 &&
    workProof.provenance === "local_worker.ml_identity_v1" && workProof.sameProductObject === true &&
    workExpectedMlb === expectedMlb && workObservedMlb === expectedMlb &&
    idsOfertaRaw.every((_, index) => idsOferta[index] === expectedMlb) &&
    listingIdFromUrl(workerCanonicalUrl) === expectedMlb &&
    listingIdFromUrl(workerFinalUrl) === expectedMlb &&
    listingIdFromUrl(sourceUrlMlWork) === expectedMlb &&
    (!variationExpected || variationExpected === variationFromWork) &&
    linkOriginalSelecionado === anchorUrl &&
    (!evento.id || String(evento.id) === String(job.evento_id)) &&
    (!linkEventoId || String(linkEventoId) === String(job.evento_id)) &&
    (!metadataWorkBound.jobId || String(metadataWorkBound.jobId) === String(job.id)) &&
    (!metadataWorkBound.eventoId || String(metadataWorkBound.eventoId) === String(job.evento_id)) &&
    (!metadataWorkBound.clienteId || String(metadataWorkBound.clienteId) === workspaceId) &&
    (!metadataWorkBound.linkOriginalEngine || normalizarTexto(metadataWorkBound.linkOriginalEngine) === anchorUrl);

  const identityCanonicalUrl = normalizarTexto(identity.urlCanonicaRevalidada || "");
  const identityId = normalizarMlbProvaMlWork(identity.mlbRevalidado || identity.mlbProduto);
  const identityConflictsWithWork = Boolean(
    (identityId && identityId !== expectedMlb) ||
    (identity.urlOriginal && normalizarTexto(identity.urlOriginal) !== anchorUrl) ||
    (identityCanonicalUrl && listingIdFromUrl(identityCanonicalUrl) !== expectedMlb)
  );
  if (workIdentityCorrelacionada && !identityConflictsWithWork) {
    const mirror = objetoSeguro(objetoSeguro(evento.metadata).radarMirror || metadataWorkBound.radarMirror);
    const linksRadar = objetoSeguro(mirror.links);
    const linksComerciaisRadar = objetoSeguro(objetoSeguro(mirror.comercial).links);
    const classificados = Array.isArray(metadataWorkBound.linksClassificados)
      ? metadataWorkBound.linksClassificados
      : Array.isArray(linksRadar.classificados) ? linksRadar.classificados
        : Array.isArray(linksComerciaisRadar.classificados) ? linksComerciaisRadar.classificados : [];
    const produtosClassificados = classificados.filter(item =>
      new Set(["produto", "product", "link_produto"]).has(
        normalizarTexto(item?.papelLink || item?.papel || item?.tipo || "").toLowerCase()));
    const produtoCapturado = produtosClassificados.filter(item => {
      const urlClassificada = normalizarTexto(
        item?.urlOriginal || item?.url_original || item?.original || item?.url || item?.link || item?.produto || "");
      return urlClassificada === anchorUrl ||
        (urlClassificada === sourceUrlMlWork && listingIdFromUrl(urlClassificada) === expectedMlb);
    });
    const linkId = normalizarTexto(link.ocorrenciaId || link.idOcorrencia || link.ocorrencia_id || link.id || link.link_id || "");
    const linkOrder = Number(link.ordemCaptura || link.ordem_captura || link.ordem || 1) || 1;
    if (produtosClassificados.length === 1 && produtoCapturado.length === 1 && linkId &&
        work.canonicalUrl === workerCanonicalUrl && work.finalUrl === workerFinalUrl) {
      const selected = {
        ...produtoCapturado[0], id: linkId, ocorrenciaId: linkId, ordem: linkOrder,
        ordemCaptura: linkOrder, urlOriginal: anchorUrl, papelLink: "produto"
      };
      const selectedVariation = variationExpected || variationFromWork;
      identity = {
        status: "consistente", mlbForteConfirmado: true, mlbProduto: expectedMlb,
        mlbRevalidado: expectedMlb, urlOriginal: anchorUrl,
        urlCanonicaRevalidada: workerCanonicalUrl, variationId: selectedVariation
      };
      metadataWorkBound = {
        ...metadataWorkBound, adapter: "mercadolivre", jobId: String(job.id),
        eventoId: String(job.evento_id), clienteId: workspaceId,
        linkOriginalEngine: anchorUrl, linkExpandidoEngine: sourceUrlMlWork,
        urlFinalImportador: sourceUrlMlWork, identidadeCanonicaMl: identity,
        linksComerciais: [selected], linksClassificados: [selected],
        produto: {
          ...produtoMetadata, produtoId: expectedMlb, produtoIdDetectado: expectedMlb,
          ...(selectedVariation ? { variationId: selectedVariation } : {})
        }
      };
    }
  }

  if (!workspaceId || String(job.id ?? "") !== String(metadataWorkBound.jobId || job.id || "") ||
      String(job.evento_id ?? "") !== String(metadataWorkBound.eventoId || job.evento_id || "") ||
      String(workspaceId) !== String(metadataWorkBound.clienteId || workspaceId) ||
      identity.status !== "consistente" || identity.mlbForteConfirmado !== true ||
      !expectedMlb || normalizarMlbProvaMlWork(identity.mlbProduto) !== expectedMlb ||
      normalizarMlbProvaMlWork(identity.mlbRevalidado) !== expectedMlb ||
      normalizarTexto(identity.urlOriginal || "") !== anchorUrl ||
      extrairIdMercadoLivreDaUrl(canonicalUrl) !== expectedMlb ||
      normalizarMlbProvaMlWork(work.expectedMlb || workProof.expectedMlb) !== expectedMlb ||
      normalizarMlbProvaMlWork(work.observedMlb || workProof.observedMlb) !== expectedMlb ||
      workProof.sameProductObject !== true ||
      extrairIdMercadoLivreDaUrl(workerCanonicalUrl) !== expectedMlb ||
      extrairIdMercadoLivreDaUrl(workerFinalUrl) !== expectedMlb ||
      !title || title !== normalizarTexto(work.tituloOficial || "") || !allowedSources.has(source)) return null;

  const linksComerciais = Array.isArray(metadataWorkBound.linksComerciais) ? metadataWorkBound.linksComerciais : [];
  const candidatos = linksComerciais.filter(item => {
    const url = normalizarTexto(item?.urlOriginal || item?.url_original || item?.original || item?.url || "");
    const role = normalizarTexto(item?.papelLink || item?.papel || item?.tipo || "").toLowerCase();
    return url === anchorUrl && new Set(["produto", "product", "link_produto"]).has(role);
  });
  const hint = objetoSeguro(metadataWorkBound.provaTituloTecnico?.ocorrenciaLink);
  const idHint = normalizarTexto(hint.id || link.ocorrenciaId || link.idOcorrencia || link.ocorrencia_id || "");
  const orderHint = Number(hint.ordem || link.ordemCaptura || link.ordem_captura || link.ordem || 0) || 0;
  let selected = null;
  if (candidatos.length === 1) {
    selected = candidatos[0];
  } else if (candidatos.length > 1 && idHint) {
    selected = candidatos.find(item => normalizarTexto(item?.ocorrenciaId || item?.idOcorrencia ||
      item?.ocorrencia_id || item?.id || item?.link_id || "") === idHint) || null;
  }
  if (!selected && candidatos.length > 1 && orderHint) {
    selected = candidatos.find((item, index) =>
      (Number(item?.ordemCaptura || item?.ordem_captura || item?.ordem || index + 1) || 0) === orderHint) || null;
  }
  if (!selected) return null;

  const proof = montarProvaTituloTecnico({
    marketplace: "mercadolivre",
    job,
    workspaceId,
    links: linksComerciais,
    linkEscolhido: { link: selected, campo: "urlOriginal" },
    urlOriginal: anchorUrl,
    urlCanonica: canonicalUrl,
    produtoId: expectedMlb,
    titulo: title,
    fonteTitulo: source
  });
  if (!proof) return null;

  const produto = {
    ...objetoSeguro(metadataWorkBound.produto),
    produtoId: expectedMlb,
    titulo: title,
    tituloFactual: title,
    tituloFonteOficial: source,
    fallbackTituloMercadoLivre: false
  };
  const resultado = {
    ...oferta,
    linkOriginal: normalizarTexto(oferta.linkOriginal || ofertaEntrada.linkOriginal || anchorUrl),
    linkExpandido: normalizarTexto(oferta.linkExpandido || ofertaEntrada.linkExpandido ||
      metadataWorkBound.linkExpandidoEngine || metadataWorkBound.urlFinalImportador || canonicalUrl),
    metadata: {
      ...metadataWorkBound,
      adapter: "mercadolivre",
      jobId: String(job.id),
      eventoId: String(job.evento_id),
      clienteId: workspaceId,
      linkOriginalEngine: normalizarTexto(metadataWorkBound.linkOriginalEngine || anchorUrl),
      urlFinalImportador: normalizarTexto(metadataWorkBound.urlFinalImportador || canonicalUrl),
      linksComerciais,
      identidadeCanonicaMl: identity,
      provaTituloTecnico: proof,
      produto
    }
  };
  const validada = validarProvaTituloTecnico(resultado, produto, job);
  return validada ? { prova: proof, validada, produto, anchorUrl, canonicalUrl, expectedMlb, source } : null;
}

function comprovarTituloTecnicoDoLink(resultado, produto, provaValidada, job = {}) {
  const metadata = resultado.metadata || {};
  const adapter = normalizarTexto(metadata.adapter || "").toLowerCase();
  if (provaValidada) return { confirmada: true };
  if (adapter === "shopee" && !metadata.provaTituloTecnico &&
      ["captura_radar", "html_fallback"].includes(produto.tituloOrigem)) {
    const identidade = produto.identidadeProdutoValidada || {};
    const ids = extrairIdsShopee(resultado.linkExpandido || "");
    const ancora = extrairIdsShopee(resultado.linkOriginal || "");
    const vinculada = identidade.fonte === "api.productOfferV2" && ids.shopId && ids.itemId &&
      String(identidade.shopId) === String(ids.shopId) && String(identidade.itemId) === String(ids.itemId) &&
      detectarMarketplaceLink(resultado.linkOriginal || "") === "shopee" &&
      (!ancora.itemId || (ancora.shopId === ids.shopId && ancora.itemId === ids.itemId)) &&
      resultado.linkOriginal === metadata.linkOriginalEngine &&
      job.id && job.evento_id && (job.cliente_id || job.clienteId) &&
      String(metadata.jobId) === String(job.id) && String(metadata.eventoId) === String(job.evento_id) &&
      String(metadata.clienteId) === String(job.cliente_id || job.clienteId);
    return { confirmada: false, fallbackRadar: Boolean(vinculada) };
  }
  if (adapter === "mercadolivre" || adapter === "amazon" || adapter === "shopee" || metadata.provaTituloTecnico) {
    return { confirmada: false, fallbackRadar: adapter === "amazon"
      ? metadata.diagnosticoAmazon?.tituloOrigem === "radar_mirror"
      : adapter === "mercadolivre" && Boolean(metadata.fallbackMercadoLivreRadar) };
  }
  // Preserve legacy inputs that do not carry the new adapter provenance. Do
  // not use these older URL checks to attest a title or override Radar.
  const link = normalizarTexto(resultado.linkExpandido || metadata.url_expandida || produto.urlFinal || produto.linkExpandido || "");
  const id = normalizarTexto(resultado.produtoIdDetectado || resultado.produtoId || metadata.produtoId || "");
  if (adapter === "aliexpress") {
    const idLink = extrairProductIdAliExpressManual(link);
    const idProduto = normalizarTexto(produto.productId || produto.produtoId || produto.product_id || "");
    return { confirmada: Boolean(idLink && idLink === id && id === idProduto &&
      id === normalizarTexto(metadata.produtoCanonico?.produtoId || "")) };
  }
  if (adapter === "magalu") {
    const idLink = produtoIdMagaluPorUrl(link);
    return {
      confirmada: Boolean(idLink && idLink.toLowerCase() === id.toLowerCase() &&
        tituloOficialMagaluVinculadoProduto(produto, id)),
      fallbackRadar: metadata.fallbackRadar?.tituloRadarUsado === true
    };
  }
  if (adapter === "awin_kabum") {
    const idLink = extrairSkuUrlOficialKabum(link);
    return { confirmada: Boolean(idLink && idLink === normalizarTexto(produto.produtoIdCanonico || produto.produtoId)) };
  }
  return { confirmada: false };
}

function normalizarOfertaImportada(resultado = {}, job = {}, provaAncorada = null, ancoraAtiva = false) {
  const produtoMetadata = resultado?.metadata?.produto && typeof resultado.metadata.produto === "object"
    ? resultado.metadata.produto
    : {};
  const imagemResolvida = resolverImagemImportada(resultado, produtoMetadata);
  const tituloImportado = normalizarTexto(resultado.titulo || resultado.nome || "");
  const marketplaceTitulo = normalizarTexto(resultado.marketplace || job.marketplace || job.marketplace_detectado);
  const tituloSeguro = tituloComercialUniversalValido(tituloImportado, { marketplace: marketplaceTitulo }) ? tituloImportado : "";
  const provaTituloValidada = provaAncorada || validarProvaTituloTecnico(resultado, produtoMetadata, job, ancoraAtiva);
  const capturaMlAncorada = validarCapturaFactualMercadoLivre(resultado, resultado.metadata, job);
  const tituloMetadata = normalizarTexto(produtoMetadata.titulo || produtoMetadata.nome || produtoMetadata.title || "");
  const identidadeTecnica = comprovarTituloTecnicoDoLink(resultado, produtoMetadata, provaTituloValidada, job);
  const tituloTecnicoCandidato = marketplaceTitulo.toLowerCase() === "mercadolivre" && provaTituloValidada
    ? normalizarTexto(provaTituloValidada.titulo?.valor || tituloMetadata)
    : tituloMetadata;
  const tituloTecnico = (provaAncorada || identidadeTecnica.confirmada) &&
    tituloComercialUniversalValido(tituloTecnicoCandidato, { marketplace: marketplaceTitulo })
    ? tituloTecnicoCandidato : "";
  // Um título proveniente do Radar só serve de descrição do produto se passar
  // pelo filtro factual. Ele nunca substitui um título oficial ancorado.
  const tituloRadarCandidato = marketplaceTitulo.toLowerCase() === "mercadolivre" &&
    resultado.metadata?.adapter === "mercadolivre" &&
    (resultado.metadata?.fallbackMercadoLivreRadar === true || resultado.metadata?.fallbackMercadoLivreClonador === true)
    ? limparTituloCapturadoMercadoLivre(tituloSeguro) : tituloSeguro;
  const tituloFallback = tituloRadarCandidato && tituloFactualConfiavelEngine(tituloRadarCandidato, marketplaceTitulo) &&
    (!resultado.metadata?.adapter || identidadeTecnica.fallbackRadar === true || capturaMlAncorada)
    ? tituloRadarCandidato : "";
  const categoriaOficialMl = ancoraAtiva && marketplaceTitulo.toLowerCase() === "mercadolivre" && provaTituloValidada
    ? categoriaMlOficialComprovada(produtoMetadata, provaTituloValidada.produto?.produtoIdCanonico) : "";
  const tituloParaCategoria = tituloTecnico || tituloFallback;
  // A shortened captured name may omit the product type. Reuse only the
  // canonical URL already bound by the existing capture/identity proof.
  // This supplies category vocabulary; it never changes title or identity.
  const tituloCanonicoCategoria = capturaMlAncorada && categoriaGenericaEngine(resultado.categoria || resultado.categoriaProduto)
    ? tituloFactualDoSlugMercadoLivreEngine(resultado.metadata?.tituloCapturadoAncorado?.urlTecnica)
    : "";
  const categoriaPadraoKabum = tituloTecnico && resultado.metadata?.adapter === "awin_kabum" &&
    produtoMetadata.categoriaOrigem === "padrao_importador_kabum";
  const categoriaForaDoCatalogo = provaTituloValidada &&
    !categoriaOficialAutoritativa(normalizarTexto(resultado.categoria || resultado.categoriaProduto || ""));
  const camposClassificacao = provaTituloValidada && tituloTecnico
    ? { ...camposClassificacaoProduto(resultado),
        ...camposClassificacaoProduto(produtoMetadata) } : null;
  const metadataClassificacao = camposClassificacao
    ? { ...(resultado.metadata || {}), produto: { ...camposClassificacao, ...produtoMetadata } }
    : resultado.metadata;
  const resultadoParaCategoria = tituloParaCategoria
    ? { ...resultado, metadata: metadataClassificacao, titulo: tituloCanonicoCategoria ? `${tituloParaCategoria} ${tituloCanonicoCategoria}` : tituloParaCategoria, nome: tituloParaCategoria,
        ...(categoriaPadraoKabum || categoriaForaDoCatalogo ? { categoria: "", categoriaProduto: "" } : {}) }
    : { ...resultado, titulo: "", nome: "",
        ...(resultado.metadata?.adapter ? { categoria: "", categoriaProduto: "" } : {}) };
  const evidenciaCategoria = provaTituloValidada && tituloTecnico
    ? avaliarEvidenciaCategoria(resultadoParaCategoria, tituloTecnico) : null;
  const categoriaOficialAncorada = categoriaOficialMl ||
    (evidenciaCategoria?.origem === "marketplace_oficial" ? evidenciaCategoria.categoria : "");
  const tituloFactualAnterior = !resultado.metadata?.adapter ? resolverTituloFactualEngine({
    ...resultado,
    titulo: tituloSeguro,
    nome: tituloSeguro,
    marketplace: marketplaceTitulo,
    linkOriginal: resultado.linkOriginal || "",
    linkExpandido: resultado.linkExpandido || resultado.urlFinal || ""
  }, resultado.metadata || {}, job) : { titulo: "" };
  const tituloCapturado = tituloSeguro && (marketplaceTitulo.toLowerCase() === "mercadolivre"
    ? (!provaTituloValidada && capturaMlAncorada && tituloFactualConfiavelEngine(tituloSeguro, marketplaceTitulo))
    : provaTituloValidada && tituloCapturadoCompativel(tituloSeguro, provaTituloValidada.titulo?.valor))
    ? tituloSeguro : "";
  const tituloFinal = tituloCapturado || tituloTecnico || tituloFallback;
  const tituloFactual = resultado.metadata?.adapter ? { titulo: tituloTecnico || tituloFinal } : tituloFactualAnterior;
  const origemFluxo = resolverOrigemFluxo(resultado, job);

  const normalizada = {
    ok: resultado.ok !== false,
    ...(origemFluxo ? { origemFluxo } : {}),
    marketplace: marketplaceTitulo,
    titulo: tituloFinal,
    tituloFactual: tituloFactual.titulo,
    tituloNormalizado: normalizarTitulo(tituloFinal),
    preco: normalizarNumero(resultado.preco || resultado.precoAtual || produtoMetadata.precoAtual || produtoMetadata.preco),
    precoOriginal: normalizarNumero(resultado.precoOriginal || resultado.precoAntigo || produtoMetadata.precoOriginal || produtoMetadata.precoAntigo),
    imagem: imagemResolvida.imagem,
    imagemOrigem: normalizarTexto(resultado.imagemOrigem || imagemResolvida.campo),
    statusHttp: normalizarNumero(resultado.statusHttp),
    shopId: normalizarTexto(resultado.shopId || produtoMetadata.shopId || ""),
    itemId: normalizarTexto(resultado.itemId || produtoMetadata.itemId || ""),
    produtoIdDetectado: normalizarTexto(resultado.produtoIdDetectado || resultado.produtoId || produtoMetadata.produtoId ||
      provaTituloValidada?.produto?.produtoIdCanonico || ""),
    linkOriginal: normalizarTexto(resultado.linkOriginal || ""),
    linkExpandido: normalizarTexto(resultado.linkExpandido || resultado.urlFinal || ""),
    linkAfiliado: normalizarTexto(resultado.linkAfiliado || resultado.linkFinal || resultado.link || ""),
    categoria: categoriaOficialAncorada || resolverCategoriaEngine(tituloParaCategoria
      ? resultadoParaCategoria
      : { ...resultadoParaCategoria, categoriaMarketplace: null, metadata: undefined }, job),
    ...(categoriaOficialAncorada ? { categoriaOficialAncorada } : {}),
    cupom: normalizarTexto(resultado.cupom || ""),
    cupomTipo: normalizarTexto(resultado.cupomTipo || resultado.tipoCupom || ""),
    score: normalizarNumero(resultado.score),
    metadata: {
      ...(metadataClassificacao || resultado),
      ...(provaTituloValidada ? { provaTituloTecnicoValidada: provaTituloValidada, provaTituloTecnicoRejeitada: false }
        : resultado.metadata?.provaTituloTecnico ? { provaTituloTecnicoValidada: null, provaTituloTecnicoRejeitada: true } : {})
    }
  };
  // A prova já validada vincula os atributos ao mesmo produto e ocorrência.
  // Sem prova, os metadados originais permanecem somente como diagnóstico.
  if (provaTituloValidada && tituloTecnico) {
    preservarEvidenciaCategoriaMarketplace(resultado, normalizada);
    if (normalizada.categoriaMarketplace) {
      normalizada.metadata.produto.categoriaMarketplace = normalizada.categoriaMarketplace;
    }
  }
  return normalizada;
}

async function buscarImagemAnteriorEngine(oferta = {}, job = {}) {
  if (oferta.imagem || normalizarMarketplaceMemoria(oferta.marketplace) !== "mercadolivre") {
    return { imagem: "", origem: "", motivo: oferta.imagem ? "imagem_importer_presente" : "marketplace_nao_ml" };
  }

  const identidade = detectarIdentidadeProdutoUniversal(oferta);
  const produtoId = normalizarTexto(identidade.produtoIdDetectado || "").toUpperCase();
  if (!/^MLB\d+$/.test(produtoId)) {
    return { imagem: "", origem: "", motivo: "mlb_nao_detectado" };
  }

  const ofertaAtualId = Number(job.oferta_id) || 0;
  const usarMetadata = await engineOfertasTemMetadata();
  const expressaoBusca = usarMetadata
    ? `UPPER(
          (CASE WHEN link_original IS NULL THEN '' ELSE link_original || ' ' END) ||
          (CASE WHEN link_expandido IS NULL THEN '' ELSE link_expandido || ' ' END) ||
          (CASE WHEN link_afiliado IS NULL THEN '' ELSE link_afiliado || ' ' END) ||
          COALESCE(metadata::text, '')
        )`
    : "UPPER(CONCAT_WS(' ', link_original, link_expandido, link_afiliado, ''))";
  const resultado = await queryEngine(
    `SELECT id, imagem
       FROM engine_ofertas
      WHERE id <> $2
        AND NULLIF(TRIM(COALESCE(imagem, '')), '') IS NOT NULL
        AND LOWER(REGEXP_REPLACE(COALESCE(marketplace, ''), '[[:space:]_-]+', '', 'g')) IN ('ml', 'mercadolivre')
        AND ${expressaoBusca} LIKE '%' || $1 || '%'
      ORDER BY atualizada_em DESC NULLS LAST, id DESC
      LIMIT 1`,
    [produtoId, ofertaAtualId]
  );

  if (!resultado.ok) {
    return { imagem: "", origem: "", motivo: "consulta_historico_falhou" };
  }

  const anterior = resultado.resultado.rows[0];
  const imagem = normalizarTexto(anterior?.imagem || "");
  return imagem
    ? { imagem, origem: `engine_ofertas.imagem:${anterior.id}`, motivo: "imagem_historica_mesmo_mlb" }
      : { imagem: "", origem: "", motivo: "historico_mesmo_mlb_sem_imagem" };
}

function extrairMlbImagem(url = "") {
  return normalizarTexto(url).match(/\bMLB-?(\d{6,})\b/i)?.[1] || "";
}

function normalizarMlbImagem(valor = "") {
  const id = normalizarTexto(valor).match(/\bMLB-?(\d{6,})\b/i)?.[1] ||
    normalizarTexto(valor).match(/\b(\d{6,})\b/)?.[1] ||
    "";
  return id ? `MLB${id}` : "";
}

function normalizarMlbImagemEstrutural(valor = "") {
  const id = normalizarTexto(valor).match(/\bMLB-?(\d{6,})\b/i)?.[1] || "";
  return id ? `MLB${id}` : "";
}

function normalizarImagemMercadoLivre(valor = "") {
  const bruto = normalizarValorImagem(valor);
  if (!bruto) return "";

  let imagem = htmlDecode(corrigirImagemUrl(bruto)).trim();
  if (imagem.startsWith("//")) imagem = `https:${imagem}`;

  try {
    const parsed = new URL(imagem);
    const host = parsed.hostname.toLowerCase();
    const dominioSeguro = host === "mlstatic.com" || host.endsWith(".mlstatic.com") || host.endsWith(".mercadolivre.com.br");
    return ["http:", "https:"].includes(parsed.protocol) && dominioSeguro ? parsed.toString() : "";
  } catch {
    return "";
  }
}

function imagemMlstaticHttpsLocal(valor = "") {
  try {
    const url = new URL(normalizarTexto(valor));
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    return url.protocol === "https:" && (host === "mlstatic.com" || host.endsWith(".mlstatic.com")) && url.pathname !== "/";
  } catch (_) { return false; }
}

const ML_WORKER_RESULT_TTL_MS = 10 * 60 * 1000;

function cacheImagemMercadoLivreLocalValido(cache = {}, produtoId = "") {
  const cacheSeguro = cache && typeof cache === "object" && !Array.isArray(cache) ? cache : {};
  const prova = cacheSeguro.proof && typeof cacheSeguro.proof === "object" ? cacheSeguro.proof : {};
  const checkedAtMs = Date.parse(prova.checkedAt || cacheSeguro.validatedAt || "");
  const agoraMs = Date.now();
  return normalizarTexto(cacheSeguro.marketplace).toLowerCase() === "mercadolivre"
    && normalizarTexto(cacheSeguro.productId).toUpperCase() === normalizarTexto(produtoId).toUpperCase()
    && imagemMlstaticHttpsLocal(cacheSeguro.imageUrl)
    && normalizarTexto(prova.provenance) === "local_worker.ml_image_v1"
    && normalizarTexto(prova.productIdObserved).toUpperCase() === normalizarTexto(produtoId).toUpperCase()
    && prova.sameProductObject === true
    && Number.isFinite(checkedAtMs)
    && checkedAtMs <= agoraMs + 30_000
    && agoraMs - checkedAtMs < ML_WORKER_RESULT_TTL_MS
    && (!cacheSeguro.expiresAt || Date.parse(cacheSeguro.expiresAt) > Date.now());
}

function decodificarPayloadMercadoLivre(valor = "") {
  return htmlDecode(String(valor || ""))
    .replace(/\\u002F/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/\\u003A/gi, ":")
    .replace(/\\u003F/gi, "?")
    .replace(/\\u0026/gi, "&")
    .replace(/\\u003D/gi, "=")
    .replace(/&amp;/gi, "&");
}

function extrairJsonObjetoBalanceado(texto = "", indiceAbertura = -1) {
  if (indiceAbertura < 0 || texto[indiceAbertura] !== "{") return null;
  let profundidade = 0;
  let emString = false;
  let escape = false;
  for (let i = indiceAbertura; i < texto.length; i += 1) {
    const char = texto[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (char === "\\") {
      escape = true;
      continue;
    }
    if (char === "\"") {
      emString = !emString;
      continue;
    }
    if (emString) continue;
    if (char === "{") profundidade += 1;
    if (char === "}") {
      profundidade -= 1;
      if (profundidade === 0) {
        const bruto = texto.slice(indiceAbertura, i + 1);
        try {
          return { objeto: JSON.parse(bruto), fim: i + 1 };
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extrairValorJsonStringImagemMl(bloco = "", campo = "") {
  return decodificarPayloadMercadoLivre(
    String(bloco || "").match(new RegExp(`"${campo}"\\s*:\\s*"([^"]*)"`, "i"))?.[1] || ""
  );
}

function extrairContextoPictureTemplateMl(texto = "", indiceCard = 0) {
  const antes = texto.slice(Math.max(0, indiceCard - 50000), indiceCard);
  const matches = [...antes.matchAll(/"picture_template"\s*:\s*"([^"]+)"/gi)];
  const template = decodificarPayloadMercadoLivre(matches.at(-1)?.[1] || "");
  const contextoInicio = antes.lastIndexOf("\"polycard_context\"");
  const blocoContexto = contextoInicio >= 0 ? antes.slice(contextoInicio) : antes;
  return {
    picture_template: template,
    picture_size_default: extrairValorJsonStringImagemMl(blocoContexto, "picture_size_default") || "V",
    picture_square_default: extrairValorJsonStringImagemMl(blocoContexto, "picture_square_default") || "Q"
  };
}

function normalizarTemplateImagemPolycardMl(template = "") {
  const valor = decodificarPayloadMercadoLivre(template).trim();
  if (!valor) return "";
  try {
    const exemplo = valor
      .replace(/\{square\}/g, "Q")
      .replace(/\{2x\}/g, "")
      .replace(/\{id\}/g, "000000-MLB000000000_000000")
      .replace(/\{size\}/g, "V")
      .replace(/\{sanitized_title\}/g, "");
    const parsed = new URL(exemplo);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || !(host === "mlstatic.com" || host.endsWith(".mlstatic.com"))) return "";
    if (!/\{id\}/.test(valor)) return "";
    return valor;
  } catch {
    return "";
  }
}

function normalizarPictureIdPolycardMl(pictureId = "") {
  const valor = normalizarTexto(pictureId);
  if (!valor || /[<>{}\\/\s]/.test(valor)) return "";
  return /^[A-Z0-9_-]+-[A-Z]{3}\d+_\d{6}$/i.test(valor) ? valor : "";
}

function montarUrlImagemPolycardMl({ template = "", pictureId = "", square = "", size = "", twox = "", ext = "" } = {}) {
  const templateSeguro = normalizarTemplateImagemPolycardMl(template);
  const idSeguro = normalizarPictureIdPolycardMl(pictureId);
  if (!templateSeguro || !idSeguro) return "";
  const squareSeguro = normalizarTexto(square || "Q").replace(/[^A-Z0-9]/gi, "") || "Q";
  const sizeSeguro = normalizarTexto(size || "V").replace(/[^A-Z0-9]/gi, "") || "V";
  const twoxSeguro = normalizarTexto(twox).toUpperCase() === "2X" || normalizarTexto(twox).toUpperCase() === "_2X" ? "_2X" : "";
  const montada = templateSeguro
    .replace(/\{square\}/g, squareSeguro)
    .replace(/\{2x\}/g, twoxSeguro)
    .replace(/\{id\}/g, idSeguro)
    .replace(/\{size\}/g, sizeSeguro)
    .replace(/\{sanitized_title\}/g, "");
  const extSeguro = normalizarTexto(ext).toLowerCase();
  const comExt = /^(?:webp|jpe?g|png)$/i.test(extSeguro)
    ? montada.replace(/\.(?:webp|jpe?g|png)(?=($|[?#]))/i, `.${extSeguro}`)
    : montada;
  const imagem = normalizarImagemMercadoLivre(comExt);
  if (!imagem || !imagem.includes(idSeguro)) return "";
  return imagem;
}

function montarVariantesImagemPolycardMl({ template = "", pictureId = "", square = "", size = "" } = {}) {
  const base = montarUrlImagemPolycardMl({ template, pictureId, square, size });
  if (!base) return [];
  const variantes = [];
  const vistos = new Set();
  const adicionar = (config = {}) => {
    const imagem = montarUrlImagemPolycardMl({
      template,
      pictureId,
      square: config.square || square || "Q",
      size: config.size || size || "V",
      twox: config.twox || "",
      ext: config.ext || ""
    });
    if (!imagem || vistos.has(imagem)) return;
    vistos.add(imagem);
    variantes.push({
      imagem,
      origem: "polycard.picture_template",
      variante: {
        square: config.square || square || "Q",
        size: config.size || size || "V",
        twox: config.twox || "",
        ext: config.ext || ""
      }
    });
  };

  [
    { square: "Q", twox: "_2X", size: "F", ext: "jpg" },
    { square: "Q", twox: "_2X", size: "V", ext: "webp" },
    { square: square || "Q", twox: "", size: size || "V", ext: "" }
  ].forEach(adicionar);

  return variantes;
}

function extrairPictureIdImagemMercadoLivreUrl(url = "") {
  const imagem = normalizarImagemMercadoLivre(url);
  if (!imagem) return "";
  try {
    const parsed = new URL(imagem);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || !(host === "mlstatic.com" || host.endsWith(".mlstatic.com"))) return "";
  } catch {
    return "";
  }
  return normalizarPictureIdPolycardMl(
    imagem.match(/D_[A-Z_]+(?:2X_)?(\d{6}-ML[A-Z]\d+_\d{6})(?:-[A-Z])?\.(?:webp|jpe?g|png)(?:$|[?#])/i)?.[1] || ""
  );
}

function montarVariantesImagemMercadoLivrePorPictureId({ pictureId = "", imagemOriginal = "", origem = "og:image" } = {}) {
  const idSeguro = normalizarPictureIdPolycardMl(pictureId);
  if (!idSeguro) return [];
  const variantes = [
    `https://http2.mlstatic.com/D_Q_NP_2X_${idSeguro}-F.jpg`,
    `https://http2.mlstatic.com/D_Q_NP_2X_${idSeguro}-V.webp`,
    `https://http2.mlstatic.com/D_Q_NP_${idSeguro}-V.webp`,
    normalizarImagemMercadoLivre(imagemOriginal)
  ];
  const vistos = new Set();
  return variantes
    .map((imagem, indice) => ({
      imagem,
      origem,
      variante: {
        origemPictureId: "og:image",
        ordem: indice + 1
      }
    }))
    .filter((item) => {
      if (!item.imagem || vistos.has(item.imagem)) return false;
      vistos.add(item.imagem);
      return item.imagem.includes(idSeguro);
    });
}

function candidatoImagemOgMercadoLivre(oferta = {}) {
  const origem = normalizarTexto(oferta.imagemOrigem || oferta.origemImagem || "");
  if (!/(^|\.|:)og:image$/i.test(origem) && !/og:image/i.test(origem)) {
    return { imagem: "", origem: "", motivo: "og_image_ausente" };
  }
  const imagemOriginal = normalizarImagemMercadoLivre(oferta.imagem || oferta.imagemUrl || oferta.image || oferta.imageUrl || "");
  const pictureId = extrairPictureIdImagemMercadoLivreUrl(imagemOriginal);
  if (!pictureId) return { imagem: "", origem: "", motivo: "og_image_picture_id_ausente" };
  const imagemCandidatos = montarVariantesImagemMercadoLivrePorPictureId({
    pictureId,
    imagemOriginal,
    origem: "og:image.picture_id"
  });
  return {
    imagem: imagemOriginal,
    origem: "og:image.picture_id",
    motivo: "og_image_picture_id_imagem_recuperada",
    pictureId,
    imagemCandidatos
  };
}

function candidatoImagemOgMercadoLivreHtml(html = "") {
  const candidatos = [
    ["og:image", extrairMeta(html, "og:image")],
    ["twitter:image", extrairMeta(html, "twitter:image")]
  ];

  for (const [origem, valor] of candidatos) {
    const imagemOriginal = normalizarImagemMercadoLivre(valor);
    const pictureId = extrairPictureIdImagemMercadoLivreUrl(imagemOriginal);
    if (!imagemOriginal || !pictureId) continue;
    return {
      imagem: imagemOriginal,
      origem: "og:image.picture_id",
      motivo: "og_image_picture_id_imagem_recuperada",
      pictureId,
      imagemCandidatos: montarVariantesImagemMercadoLivrePorPictureId({
        pictureId,
        imagemOriginal,
        origem: "og:image.picture_id"
      })
    };
  }

  return { imagem: "", origem: "", motivo: "og_image_picture_id_ausente" };
}

function extrairDimensoesBufferImagemMercadoLivre(buffer = Buffer.alloc(0), contentType = "") {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (bytes.length < 10) return null;
  if (/webp/i.test(contentType) || (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")) {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const tipo = bytes.toString("ascii", offset, offset + 4);
      const tamanho = bytes.readUInt32LE(offset + 4);
      const dados = offset + 8;
      if (tipo === "VP8X" && dados + 10 <= bytes.length) {
        return { largura: 1 + bytes.readUIntLE(dados + 4, 3), altura: 1 + bytes.readUIntLE(dados + 7, 3) };
      }
      if (tipo === "VP8 " && dados + 10 <= bytes.length) {
        const inicio = dados + 3;
        if (bytes[inicio] === 0x9d && bytes[inicio + 1] === 0x01 && bytes[inicio + 2] === 0x2a) {
          return { largura: bytes.readUInt16LE(inicio + 3) & 0x3fff, altura: bytes.readUInt16LE(inicio + 5) & 0x3fff };
        }
      }
      if (tipo === "VP8L" && dados + 5 <= bytes.length) {
        const b0 = bytes[dados + 1];
        const b1 = bytes[dados + 2];
        const b2 = bytes[dados + 3];
        const b3 = bytes[dados + 4];
        return {
          largura: 1 + (((b1 & 0x3f) << 8) | b0),
          altura: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
        };
      }
      offset += 8 + tamanho + (tamanho % 2);
    }
  }
  if (/jpe?g/i.test(contentType) || (bytes[0] === 0xff && bytes[1] === 0xd8)) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marcador = bytes[offset + 1];
      const tamanho = bytes.readUInt16BE(offset + 2);
      if (marcador >= 0xc0 && marcador <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marcador)) {
        return { largura: bytes.readUInt16BE(offset + 7), altura: bytes.readUInt16BE(offset + 5) };
      }
      offset += 2 + tamanho;
    }
  }
  if (/gif/i.test(contentType) || bytes.toString("ascii", 0, 3) === "GIF") {
    return { largura: bytes.readUInt16LE(6), altura: bytes.readUInt16LE(8) };
  }
  return null;
}

function tokensProdutoImagemMl(valor = "") {
  const stop = new Set([
    "para", "com", "por", "de", "da", "do", "das", "dos", "uma", "uns", "nas", "nos",
    "cupom", "promocao", "promo", "preco", "esgotando", "isso", "copo", "agua", "olha",
    "mercado", "livre", "original", "oferta", "imperdivel", "kit"
  ]);
  return normalizarTexto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(token => token.length >= 4 && !stop.has(token))
    .filter((token, index, todos) => todos.indexOf(token) === index);
}

function textoIdentidadeComercialImagemMl(oferta = {}) {
  const metadata = objetoSeguro(oferta.metadata);
  const radarMirror = objetoSeguro(metadata.radarMirror);
  return [
    oferta.titulo,
    oferta.nome,
    oferta.textoOriginal,
    oferta.textoComercialOriginal,
    metadata.textoOriginal,
    metadata.textoComercialOriginal,
    radarMirror.textoOriginal,
    radarMirror.textoComercial,
    radarMirror.mensagemOriginal
  ].filter(Boolean).join(" ");
}

function cardPolycardConflitaComOfertaMl(card = {}, oferta = {}) {
  const textoOferta = textoIdentidadeComercialImagemMl(oferta);
  const tituloCard = normalizarTexto(card.title || card.titulo || "");
  if (!textoOferta || !tituloCard) return false;
  const tokensOferta = tokensProdutoImagemMl(textoOferta);
  const tokensCard = tokensProdutoImagemMl(tituloCard);
  if (tokensOferta.length < 2 || tokensCard.length < 2) return false;
  return !tokensCard.some(token => tokensOferta.includes(token));
}

function extrairImagemPolycardMercadoLivreHtml(html = "", mlbEsperado = "", oferta = {}) {
  const mlb = normalizarMlbImagem(mlbEsperado);
  if (!mlb) return { imagem: "", origem: "", motivo: "mlb_polycard_ausente" };
  const texto = decodificarPayloadMercadoLivre(html);
  const regexMetadata = /"metadata"\s*:\s*\{/gi;
  let match;
  let ultimoMotivo = "polycard_sem_card_compativel";
  let encontrouCardEsperado = false;
  while ((match = regexMetadata.exec(texto)) !== null) {
    const inicioMetadata = texto.indexOf("{", match.index);
    const metadata = extrairJsonObjetoBalanceado(texto, inicioMetadata);
    if (!metadata?.objeto) continue;
    const idCard = normalizarMlbImagem(metadata.objeto.id || "");
    if (idCard !== mlb) {
      if (!encontrouCardEsperado) ultimoMotivo = "polycard_mlb_divergente";
      continue;
    }
    encontrouCardEsperado = true;

    const contexto = extrairContextoPictureTemplateMl(texto, match.index);
    const picturesIndex = texto.indexOf("\"pictures\"", metadata.fim);
    if (picturesIndex < 0) {
      ultimoMotivo = "polycard_sem_pictures";
      continue;
    }
    const inicioPictures = texto.indexOf("{", picturesIndex);
    const pictures = extrairJsonObjetoBalanceado(texto, inicioPictures);
    if (!pictures?.objeto) {
      ultimoMotivo = "polycard_pictures_malformado";
      continue;
    }

    const picture = Array.isArray(pictures.objeto.pictures) ? pictures.objeto.pictures[0] : null;
    const pictureId = normalizarPictureIdPolycardMl(picture?.id || "");
    if (!pictureId) {
      ultimoMotivo = "polycard_picture_id_ausente";
      continue;
    }

    const card = {
      metadata: metadata.objeto,
      title: String(texto.slice(metadata.fim, Math.min(texto.length, metadata.fim + 2200))
        .match(/"title"\s*:\s*\{\s*"text"\s*:\s*"([^"]+)"/i)?.[1] || "")
    };
    if (cardPolycardConflitaComOfertaMl(card, oferta)) {
      return {
        imagem: "",
        origem: "",
        motivo: "polycard_conflito_identidade",
        conflitoIdentidade: true,
        metadataId: idCard,
        pictureId,
        tituloPolycard: card.title
      };
    }

    const imagem = montarUrlImagemPolycardMl({
      template: contexto.picture_template,
      pictureId,
      square: pictures.objeto.square || contexto.picture_square_default,
      size: contexto.picture_size_default
    });
    const imagemCandidatos = montarVariantesImagemPolycardMl({
      template: contexto.picture_template,
      pictureId,
      square: pictures.objeto.square || contexto.picture_square_default,
      size: contexto.picture_size_default
    });
    if (!imagem) {
      ultimoMotivo = "polycard_template_invalido";
      continue;
    }

    return {
      imagem,
      origem: "polycard.picture_template",
      motivo: "polycard_picture_id_imagem_recuperada",
      metadataId: idCard,
      productId: metadata.objeto.product_id || "",
      userProductId: metadata.objeto.user_product_id || "",
      pictureId,
      imagemCandidatos,
      linkResolvido: metadata.objeto.url || "",
      tituloPolycard: card.title
    };
  }
  return { imagem: "", origem: "", motivo: ultimoMotivo };
}

async function validarImagemPolycardMercadoLivre(candidato = {}, opcoes = {}) {
  const variantes = Array.isArray(candidato.imagemCandidatos) ? candidato.imagemCandidatos : [];
  const candidatos = [
    ...variantes,
    { imagem: candidato.imagem, origem: candidato.origem, variante: candidato.variante }
  ];
  const vistos = new Set();
  const fetchImpl = opcoes.fetchImpl || fetch;
  let ultimaFalha = null;

  for (const item of candidatos) {
    const imagem = normalizarImagemMercadoLivre(item.imagem || "");
    if (!imagem || vistos.has(imagem)) continue;
    vistos.add(imagem);
    if (candidato.pictureId && !imagem.includes(candidato.pictureId)) {
      ultimaFalha = { ...candidato, imagem: "", motivo: "polycard_picture_id_divergente" };
      continue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(opcoes.timeoutMs || 2000));
    try {
      const response = await fetchImpl(imagem, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
          "Accept": "image/webp,image/jpeg,image/*,*/*"
        }
      });
      const contentType = String(response.headers?.get?.("content-type") || response.headers?.["content-type"] || "");
      const buffer = typeof response.arrayBuffer === "function"
        ? Buffer.from(await response.arrayBuffer().catch(() => new ArrayBuffer(0)))
        : Buffer.alloc(0);
      const dimensoes = extrairDimensoesBufferImagemMercadoLivre(buffer, contentType);
      const qualidade = classificarQualidadeImagemOficialMercadoLivre(imagem, {
        ...candidato,
        ...item,
        ...(dimensoes ? { width: dimensoes.largura, height: dimensoes.altura } : {})
      });
      if (response.status >= 200 && response.status < 400 && /^image\//i.test(contentType) && !qualidade.baixa) {
        return {
          ...candidato,
          imagem,
          origem: item.origem || candidato.origem,
          statusHttp: response.status,
          contentType,
          dimensoes,
          variante: item.variante,
          motivo: candidato.motivo || "polycard_picture_id_imagem_recuperada"
        };
      } else {
        ultimaFalha = {
          ...candidato,
          imagem: "",
          statusHttp: response.status,
          contentType,
          motivo: qualidade.baixa
            ? qualidade.motivo
            : (/^image\//i.test(contentType) ? `polycard_http_${response.status}` : "polycard_http_nao_imagem")
        };
      }
    } catch (erro) {
      ultimaFalha = {
        ...candidato,
        imagem: "",
        statusHttp: null,
        motivo: erro?.name === "AbortError" ? "timeout_polycard_picture" : `falha_polycard_picture:${erro.message}`
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return ultimaFalha || { ...candidato, imagem: "", motivo: candidato.motivo || "polycard_imagem_invalida" };
}

function extrairImagemHtmlMercadoLivre(html = "") {
  const jsonLd = extrairJsonLd(html);
  const candidatos = [
    ["jsonLd.image", Array.isArray(jsonLd?.image) ? jsonLd.image[0] : jsonLd?.image],
    ["og:image", extrairMeta(html, "og:image")],
    ["twitter:image", extrairMeta(html, "twitter:image")]
  ];

  const camposThumbnail = /"(thumbnail|thumbnailUrl|secure_url|picture_url)"\s*:\s*"([^"]+)"/gi;
  let match;
  while ((match = camposThumbnail.exec(String(html || ""))) !== null) {
    candidatos.push([`html.${match[1]}`, match[2]]);
  }

  for (const [origem, valor] of candidatos) {
    const imagem = normalizarImagemMercadoLivre(valor);
    if (imagem) return { imagem, origem };
  }

  return { imagem: "", origem: "nenhuma" };
}

function extrairDimensoesImagemOficialMercadoLivre(valor = {}) {
  const largura = Number(valor.width ?? valor.w ?? valor.largura ?? valor.max_width);
  const altura = Number(valor.height ?? valor.h ?? valor.altura ?? valor.max_height);
  if (Number.isFinite(largura) && Number.isFinite(altura) && largura > 0 && altura > 0) {
    return { largura, altura };
  }
  return null;
}

function classificarQualidadeImagemOficialMercadoLivre(url = "", metadados = {}) {
  const imagem = normalizarTexto(url);
  const contexto = [
    imagem,
    metadados.origem,
    metadados.alt,
    metadados.alt_text,
    metadados.title,
    metadados.titulo
  ].filter(Boolean).join(" ");
  const contextoVisual = [
    imagem,
    metadados.alt,
    metadados.alt_text,
    metadados.title,
    metadados.titulo
  ].filter(Boolean).join(" ");
  const dimensoes = extrairDimensoesImagemOficialMercadoLivre(metadados);
  const motivos = [];
  if (/-T\.(?:webp|jpe?g|png)(?:$|[?#])/i.test(imagem)) motivos.push("mercadolivre_thumbnail_t");
  if (/(?:^|[\/_.-])thumb(?:nail)?(?:[\/_.-]|$)|secure_thumbnail|thumbnail/i.test(contexto)) motivos.push("mercadolivre_url_thumbnail");
  if (/banner|template|watermark|marca[-_ ]?d[ae]?[-_ ]?agua|tatuagem|rodape|footer|promocional|placeholder|generic|generica/i.test(contextoVisual)) {
    motivos.push("mercadolivre_sinal_arte_promocional");
  }
  if (dimensoes && dimensoes.largura <= 220 && dimensoes.altura <= 220) motivos.push("mercadolivre_dimensao_ate_220");
  if (dimensoes && Math.max(dimensoes.largura / dimensoes.altura, dimensoes.altura / dimensoes.largura) > 2.4) {
    motivos.push("mercadolivre_dimensao_deformada");
  }
  return { baixa: motivos.length > 0, motivo: motivos[0] || "", motivos, dimensoes };
}

function pesoOrigemImagemOficialMercadoLivre(origem = "") {
  const valor = normalizarTexto(origem).toLowerCase();
  if (/pictures\[\d+\]\.secure_url$/.test(valor)) return 1000;
  if (/pictures\[\d+\]\.url$/.test(valor)) return 980;
  if (valor.endsWith(".picture_url")) return 760;
  if (valor.endsWith(".secure_thumbnail")) return 420;
  if (valor.includes("thumbnail")) return 360;
  return 500;
}

function pontuarImagemOficialMercadoLivre(candidato = {}) {
  const qualidade = classificarQualidadeImagemOficialMercadoLivre(candidato.imagem, candidato);
  const dimensoes = qualidade.dimensoes || {};
  const area = Number(dimensoes.largura || 0) * Number(dimensoes.altura || 0);
  const bonusDimensao = area >= 1_000_000 ? 80 : area >= 409_600 ? 55 : area >= 160_000 ? 30 : 0;
  const bonus2x = /_2X_/i.test(candidato.imagem || "") ? 20 : 0;
  return {
    score: pesoOrigemImagemOficialMercadoLivre(candidato.origem) + bonusDimensao + bonus2x - (qualidade.baixa ? 1000 : 0),
    qualidade
  };
}

function imagemMercadoLivreDeveBuscarCanonica(oferta = {}) {
  const imagem = normalizarValorImagem(oferta.imagem || oferta.imagemUrl || oferta.image || oferta.imageUrl || "");
  const origem = normalizarTexto(oferta.imagemOrigem || oferta.origemImagem || oferta.imagemStatus || "").toLowerCase();
  const contextoLinks = [
    oferta.linkOriginal,
    oferta.linkExpandido,
    oferta.linkAfiliado,
    oferta.link,
    oferta.urlFinal,
    oferta.permalink,
    oferta.linkResolvidoImagem
  ].join(" ").toLowerCase();

  if (!imagem) return { deveBuscar: true, motivo: "imagem_ausente" };

  const qualidade = classificarQualidadeImagemOficialMercadoLivre(imagem, oferta);
  if (qualidade.baixa) {
    return { deveBuscar: true, motivo: qualidade.motivo || "imagem_ml_baixa_qualidade" };
  }

  if (
    origem.includes("radar_mirror") ||
    origem.includes("clonador") ||
    origem === "mensagem" ||
    origem === "grupo" ||
    origem.includes("whatsapp") ||
    origem.includes("telegram") ||
    origem.includes("social_media_storage")
  ) {
    return { deveBuscar: true, motivo: "imagem_radar_fallback" };
  }

  if (
    /(meli\.la|mercadolivre\.com\.br|mercadolibre\.com)/i.test(contextoLinks) &&
    /(radar_whatsapp|radar_telegram|\/social\/midia\/publica\/engine\/|mmg\.whatsapp\.net|whatsapp|telegram|grupo|mensagem)/i.test(imagem)
  ) {
    return { deveBuscar: true, motivo: "imagem_radar_preservada_generica" };
  }

  if (
    /(meli\.la|mercadolivre\.com\.br|mercadolibre\.com)/i.test(contextoLinks) &&
    (origem === "imagem" || origem === "imagemurl" || origem === "engine_ofertas.imagem" || origem === "preservada") &&
    !/(^|\/\/)(?:[^/]+\.)?mlstatic\.com\//i.test(imagem)
  ) {
    return { deveBuscar: true, motivo: "imagem_ml_generica_precisa_revalidacao" };
  }

  if (origem === "og:image" || origem === "twitter:image") {
    return { deveBuscar: true, motivo: "imagem_social_meta_precisa_revalidacao" };
  }

  return { deveBuscar: false, motivo: "imagem_ml_atual_suficiente" };
}

function extrairImagemOficialMercadoLivreApi(dados = {}, recurso = "items") {
  const prefixo = recurso === "products" ? "api_mercadolibre.products" : "api_mercadolibre.items";
  const candidatos = [];
  const adicionar = (origem, valor, metadados = {}) => {
    const imagem = normalizarImagemMercadoLivre(valor);
    if (!imagem || candidatos.some(item => item.imagem === imagem)) return;
    const candidato = { imagem, origem, ...objetoSeguro(metadados) };
    const pontuacao = pontuarImagemOficialMercadoLivre(candidato);
    candidatos.push({
      imagem,
      origem,
      score: pontuacao.score,
      qualidade: pontuacao.qualidade
    });
  };

  const pictures = Array.isArray(dados.pictures) ? dados.pictures : [];
  pictures.forEach((picture, indice) => {
    if (!picture || typeof picture !== "object") return;
    adicionar(`${prefixo}.pictures[${indice}].secure_url`, picture.secure_url, picture);
    adicionar(`${prefixo}.pictures[${indice}].url`, picture.url, picture);
  });

  adicionar(`${prefixo}.secure_thumbnail`, dados.secure_thumbnail);
  adicionar(`${prefixo}.thumbnail`, dados.thumbnail);
  adicionar(`${prefixo}.thumbnailUrl`, dados.thumbnailUrl || dados.thumbnail_url);
  adicionar(`${prefixo}.picture_url`, dados.picture_url);

  candidatos.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.imagem.localeCompare(b.imagem);
  });

  const vencedor = candidatos[0];
  return vencedor
    ? { imagem: vencedor.imagem, origem: vencedor.origem, score: vencedor.score, qualidade: vencedor.qualidade, candidatos }
    : { imagem: "", origem: "nenhuma", candidatos };
}

async function buscarImagemOficialMercadoLivrePorMlb(mlb = "", opcoes = {}) {
  const id = normalizarTexto(mlb).replace(/[^0-9]/g, "");
  const recurso = opcoes.recurso === "products" ? "products" : "items";
  const fonteTitulo = recurso === "products" ? "api_mercadolibre.products.title" : "api_mercadolibre.items.title";
  if (!id) {
    return { imagem: "", origem: "", statusHttp: null, motivo: "mlb_api_ausente" };
  }

  const accessToken = resolverAccessTokenMercadoLivreImagem(opcoes);
  const urlApi = `https://api.mercadolibre.com/${recurso}/MLB${id}`;
  if (!accessToken) {
    return {
      imagem: "",
      origem: "",
      linkResolvido: urlApi,
      statusHttp: null,
      motivo: "api_oficial_mlb_token_ausente",
      apiConsultada: false,
      autenticacao: "ausente"
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(opcoes.timeoutMs || 6500));
  const fetchImpl = opcoes.fetchImpl || globalThis.fetch;

  try {
    const response = await fetchImpl(urlApi, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "OptimusPromo/1.0 (+https://go.optimuspromo.com.br)",
        "Accept": "application/json",
        "Authorization": `Bearer ${accessToken}`
      }
    });

    if (response.status >= 400) {
      return {
        imagem: "",
        origem: "",
        linkResolvido: urlApi,
        statusHttp: response.status,
        motivo: `api_oficial_mlb_http_${response.status}`,
        apiConsultada: true,
        autenticacao: "bearer"
      };
    }

    const dados = await response.json();
    const imagemApi = extrairImagemOficialMercadoLivreApi(dados, recurso);
    const mlbApi = normalizarTexto(dados?.id || "").replace(/[^0-9]/g, "");
    const categoria = normalizarTexto(dados?.category?.name || "");
    const categoriaComprovada = recurso === "items" && normalizarTexto(dados?.id).match(/^MLB-?(\d+)$/i)?.[1] === id && response.status === 200 && response.url === urlApi &&
      /^MLB\d+$/.test(normalizarTexto(dados?.category_id)) && dados.category_id === dados?.category?.id &&
      categoriaOficialAutoritativa(categoria);
    const tituloOficial = normalizarTexto(recurso === "products" ? (dados?.name || dados?.family_name || dados?.title || "") : (dados?.title || dados?.name || ""));
    return {
      mlb: mlbApi ? `MLB${mlbApi}` : "",
      tituloOficial,
      // Requested ID is not evidence: the official response must name the same item.
      ...(mlbApi === id && response.status === 200 &&
        (!response.url || response.url === urlApi) && tituloOficial
        ? { provaTituloOficial: { produtoIdCanonico: `MLB${mlbApi}`,
            fonte: fonteTitulo, urlApi } } : {}),
      ...(categoriaComprovada ? { provaCategoriaOficial: { categoria, produtoIdCanonico: "MLB" + id,
        fonte: "api_mercadolibre.items.category", urlApi } } : {}),
      imagem: imagemApi.imagem,
      origem: imagemApi.imagem ? imagemApi.origem : "",
      linkResolvido: urlApi,
      statusHttp: response.status,
      motivo: imagemApi.imagem ? "api_oficial_mlb_imagem_recuperada" : "api_oficial_mlb_sem_imagem",
      apiConsultada: true,
      autenticacao: "bearer"
    };
  } catch (erro) {
    return {
      imagem: "",
      origem: "",
      linkResolvido: urlApi,
      statusHttp: null,
      motivo: erro?.name === "AbortError" ? "timeout_api_oficial_mlb" : `falha_api_oficial_mlb:${erro.message}`,
      apiConsultada: true,
      autenticacao: "bearer"
    };
  } finally {
    clearTimeout(timer);
  }
}

function resolverAccessTokenMercadoLivreImagem(opcoes = {}) {
  const direto = normalizarTexto(
    opcoes.accessToken ||
    opcoes.access_token ||
    opcoes.bearerToken ||
    opcoes.tokenMercadoLivre ||
    ""
  );
  if (direto) return direto;

  const credenciais = objetoSeguro(opcoes.credenciais);
  const tokenCredenciais = normalizarTexto(
    credenciais.accessToken ||
    credenciais.access_token ||
    credenciais.bearerToken ||
    credenciais.oauthAccessToken ||
    credenciais.oauth_access_token ||
    credenciais.tokenMercadoLivre ||
    ""
  );
  if (tokenCredenciais) return tokenCredenciais;

  if (typeof opcoes.getIntegracaoCliente === "function") {
    const clienteId = normalizarTexto(opcoes.clienteId || opcoes.job?.cliente_id || opcoes.job?.clienteId || "");
    const integracao = opcoes.getIntegracaoCliente(clienteId || "admin", "mercadolivre");
    return resolverAccessTokenMercadoLivreImagem({
      credenciais: integracao?.credenciais || {},
      accessToken: integracao?.accessToken || integracao?.access_token || ""
    });
  }

  return "";
}

function extrairCanonicalImagemMercadoLivre(html = "") {
  return htmlDecode(
    String(html || "").match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1] ||
    String(html || "").match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)?.[1] ||
    extrairMeta(html, "og:url") ||
    ""
  ).trim();
}

function extrairUrlProdutoImagemMercadoLivre(html = "", mlbEsperado = "") {
  const candidatos = [
    extrairCanonicalImagemMercadoLivre(html),
    ...String(html || "").matchAll(/"permalink"\s*:\s*"([^"]*MLB[^"]*)"/gi),
    ...String(html || "").matchAll(/"canonicalUrl"\s*:\s*"([^"]*MLB[^"]*)"/gi),
    ...String(html || "").matchAll(/"url"\s*:\s*"([^"]*MLB[^"]*)"/gi),
    ...String(html || "").matchAll(/href=["']([^"']*(?:produto\.mercadolivre\.com\.br\/MLB|mercadolivre\.com\.br\/p\/MLB)[^"']*)["']/gi)
  ].map(item => Array.isArray(item) ? item[1] : item);

  for (const candidato of candidatos) {
    const url = htmlDecode(String(candidato || ""))
      .replace(/\\u002f/gi, "/")
      .replace(/\\\//g, "/")
      .replace(/&amp;/gi, "&")
      .trim();
    if (urlCanonicaImagemMercadoLivreSegura(url, mlbEsperado)) return url;
  }

  return "";
}

function urlCanonicaImagemMercadoLivreSegura(url = "", mlbEsperado = "") {
  try {
    const parsed = new URL(normalizarTexto(url));
    const path = parsed.pathname || "";
    return parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase().endsWith("mercadolivre.com.br") &&
      (/\/MLB-?\d+/i.test(path) || /\/p\/MLB/i.test(path) || /\/permalink\/MLB/i.test(path)) &&
      extrairMlbImagem(parsed.toString()) === mlbEsperado;
  } catch {
    return false;
  }
}

function urlGenericaMlbMercadoLivre(url = "") {
  try {
    const parsed = new URL(normalizarTexto(url));
    return parsed.hostname.toLowerCase() === "produto.mercadolivre.com.br" &&
      /^\/MLB-?\d+\/?$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function adicionarUrlImagemMercadoLivre(candidatos, url = "", mlb = "", origem = "") {
  const valor = normalizarTexto(url);
  if (!valor) return;
  try {
    const parsed = new URL(valor);
    const host = parsed.hostname.toLowerCase();
    const urlFinal = parsed.toString();
    const meliLa = host === "meli.la" || host.endsWith(".meli.la");
    const produtoMl = host.endsWith("mercadolivre.com.br") && extrairMlbImagem(urlFinal) === mlb;
    if (!meliLa && !produtoMl) return;
    if (candidatos.some(item => item.url === urlFinal)) return;
    candidatos.push({
      url: urlFinal,
      origem,
      meliLa,
      generica: produtoMl && urlGenericaMlbMercadoLivre(urlFinal)
    });
  } catch {}
}

function coletarValoresTecnicosImagemMercadoLivre(oferta = {}) {
  const metadata = objetoSeguro(oferta.metadata);
  const produto = objetoSeguro(metadata.produto);
  const resolucaoRadar = objetoSeguro(metadata.resolucaoRadar);
  const imagemAuditoria = objetoSeguro(metadata.imagemAuditoria);
  const adapter = objetoSeguro(metadata.adapter);

  return {
    preferenciais: [
      oferta.linkResolvidoImagem,
      metadata.linkResolvidoImagem,
      imagemAuditoria.linkResolvidoImagem,
      oferta.urlFinal,
      metadata.urlFinalImportador,
      produto.urlFinal,
      produto.permalink,
      produto.canonical,
      produto.canonicalUrl,
      produto.linkResolvidoImagem,
      adapter.urlFinal,
      adapter.permalink,
      resolucaoRadar.linkResolvido,
      resolucaoRadar.urlResolvida,
      resolucaoRadar.urlExpandida
    ],
    base: [
      oferta.linkExpandido,
      metadata.linkExpandidoEngine,
      resolucaoRadar.linkOriginalLimpo,
      oferta.linkOriginal,
      metadata.linkOriginalEngine,
      produto.linkOriginal,
      produto.linkAfiliado,
      metadata.linkAfiliado,
      oferta.linkAfiliado,
      oferta.linkFinal
    ]
  };
}

function montarCandidatosUrlImagemMercadoLivre(oferta = {}, mlb = "") {
  const candidatos = [];
  const valores = coletarValoresTecnicosImagemMercadoLivre(oferta);
  for (const url of valores.preferenciais) adicionarUrlImagemMercadoLivre(candidatos, url, mlb, "tecnica_preferencial");
  for (const url of valores.base) adicionarUrlImagemMercadoLivre(candidatos, url, mlb, "tecnica_base");
  if (mlb) adicionarUrlImagemMercadoLivre(candidatos, `https://produto.mercadolivre.com.br/MLB${mlb}`, mlb, "mlb_generico");

  return candidatos.sort((a, b) => {
    const peso = item => item.generica ? 10 : 0;
    return peso(a) - peso(b);
  });
}

async function buscarImagemCanonicaMercadoLivre(oferta = {}, opcoes = {}) {
  const valoresTecnicos = coletarValoresTecnicosImagemMercadoLivre(oferta);
  const textoIdentidadeDeclarada = [
    oferta.produtoIdDetectado,
    oferta.produtoId,
    oferta.itemId
  ].join(" ");
  const textoIdentidadeTecnica = [
    ...valoresTecnicos.preferenciais,
    ...valoresTecnicos.base
  ].join(" ");
  const mlbNormalizado = normalizarMlbImagem(textoIdentidadeDeclarada)
    || normalizarMlbImagemEstrutural(textoIdentidadeTecnica);
  const mlb = extrairMlbImagem(mlbNormalizado);
  const candidatosUrl = montarCandidatosUrlImagemMercadoLivre(oferta, mlb);
  const urlInicial = candidatosUrl[0]?.url || "";
  const imagemOg = candidatoImagemOgMercadoLivre(oferta);
  if (imagemOg.imagem) {
    const imagemOgValidada = await validarImagemPolycardMercadoLivre(imagemOg, {
      fetchImpl: opcoes.fetchImpl,
      timeoutMs: opcoes.timeoutMsImagemPolycard
    });
    if (imagemOgValidada.imagem) {
      return {
        imagem: imagemOgValidada.imagem,
        origem: imagemOgValidada.origem,
        linkResolvido: urlInicial || oferta.linkExpandido || oferta.linkOriginal || "",
        statusHttp: imagemOgValidada.statusHttp ?? null,
        contentType: imagemOgValidada.contentType || "",
        motivo: imagemOgValidada.motivo,
        pictureId: imagemOgValidada.pictureId || "",
        dimensoes: imagemOgValidada.dimensoes || null,
        variante: imagemOgValidada.variante || null
      };
    }
  }

  if (!urlInicial) {
    return { imagem: "", origem: "", linkResolvido: urlInicial || "", statusHttp: null, motivo: "url_canonica_mlb_ausente" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  const options = {
    redirect: "follow",
    signal: controller.signal,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml",
      "Accept-Language": "pt-BR,pt;q=0.9"
    }
  };
  const fetchImpl = opcoes.fetchImpl || globalThis.fetch;

  try {
    let linkResolvido = urlInicial;
    let statusHttp = null;
    let motivoHtml = "";
    const urlsHtmlVisitadas = new Set();
    const urlHtmlNormalizada = url => {
      try { return new URL(normalizarTexto(url)).toString(); } catch { return ""; }
    };
    const identidadeHtmlConfirmada = (urlFinal, htmlDocumento) => {
      if (!mlb) return true;
      const mlbFinal = extrairMlbImagem(urlFinal);
      if (mlbFinal && mlbFinal !== mlb) return false;
      if (urlCanonicaImagemMercadoLivreSegura(urlFinal, mlb)) return true;
      try {
        const host = new URL(urlFinal).hostname.toLowerCase();
        return host.endsWith("mercadolivre.com.br") &&
          urlCanonicaImagemMercadoLivreSegura(extrairCanonicalImagemMercadoLivre(htmlDocumento), mlb);
      } catch { return false; }
    };

    for (let indice = 0; indice < candidatosUrl.length; indice += 1) {
      const candidato = candidatosUrl[indice];
      const urlCandidato = urlHtmlNormalizada(candidato.url);
      if (urlsHtmlVisitadas.has(urlCandidato)) continue;
      urlsHtmlVisitadas.add(urlCandidato);
      let response = await fetchImpl(candidato.url, options);
      let html = await response.text();
      linkResolvido = response.url || candidato.url;
      urlsHtmlVisitadas.add(urlHtmlNormalizada(linkResolvido));
      statusHttp = response.status;
      let bloqueado = /captcha|account-verification|access denied|robot check|verifique[^<]{0,80}rob/i.test(html);
      if (mlb && extrairMlbImagem(linkResolvido) && extrairMlbImagem(linkResolvido) !== mlb) {
        motivoHtml = "html_mlb_divergente";
        continue;
      }
      if (opcoes.rejeitarPaginaBloqueada === true && (bloqueado || statusHttp >= 400)) {
        motivoHtml = bloqueado ? "html_bloqueado" : `http_${statusHttp}`;
        continue;
      }
      if (!mlb && statusHttp < 400 && !bloqueado) {
        const imagemOgHtml = candidatoImagemOgMercadoLivreHtml(html);
        if (imagemOgHtml.imagem) {
          const imagemOgValidada = await validarImagemPolycardMercadoLivre(imagemOgHtml, {
            fetchImpl,
            timeoutMs: opcoes.timeoutMsImagemPolycard
          });
          if (imagemOgValidada.imagem) {
            return {
              imagem: imagemOgValidada.imagem,
              origem: imagemOgValidada.origem,
              linkResolvido,
              statusHttp: imagemOgValidada.statusHttp ?? statusHttp,
              contentType: imagemOgValidada.contentType || "",
              motivo: imagemOgValidada.motivo,
              pictureId: imagemOgValidada.pictureId || "",
              dimensoes: imagemOgValidada.dimensoes || null,
              variante: imagemOgValidada.variante || null
            };
          }
          motivoHtml = imagemOgValidada.motivo || motivoHtml;
        }
      }

      const imagemPolycard = mlb
        ? extrairImagemPolycardMercadoLivreHtml(html, mlb, oferta)
        : { imagem: "", origem: "", motivo: "mlb_ausente_polycard_ignorado" };
      if (imagemPolycard.imagem) {
        const imagemPolycardValidada = await validarImagemPolycardMercadoLivre(imagemPolycard, {
          fetchImpl,
          timeoutMs: opcoes.timeoutMsImagemPolycard
        });
        if (imagemPolycardValidada.imagem) {
          return {
            imagem: imagemPolycardValidada.imagem,
            origem: imagemPolycardValidada.origem,
            linkResolvido: imagemPolycardValidada.linkResolvido || linkResolvido,
            statusHttp: imagemPolycardValidada.statusHttp ?? statusHttp,
            contentType: imagemPolycardValidada.contentType || "",
            motivo: imagemPolycardValidada.motivo,
            pictureId: imagemPolycardValidada.pictureId || "",
            dimensoes: imagemPolycardValidada.dimensoes || null,
            variante: imagemPolycardValidada.variante || null,
            productId: imagemPolycardValidada.productId || "",
            userProductId: imagemPolycardValidada.userProductId || ""
          };
        }
        motivoHtml = imagemPolycardValidada.motivo || motivoHtml;
      } else if (imagemPolycard.conflitoIdentidade) {
        motivoHtml = imagemPolycard.motivo || "polycard_conflito_identidade";
      }
      let podeUsarHtmlAtual = mlb ? identidadeHtmlConfirmada(linkResolvido, html) : !candidato.meliLa;
      let imagemExtraida = statusHttp < 400 && !bloqueado && podeUsarHtmlAtual ? extrairImagemHtmlMercadoLivre(html) : { imagem: "", origem: "nenhuma" };
      const canonical = extrairUrlProdutoImagemMercadoLivre(html, mlb);

      const urlCanonical = urlHtmlNormalizada(canonical);
      if (!imagemExtraida.imagem && urlCanonicaImagemMercadoLivreSegura(canonical, mlb) && !urlsHtmlVisitadas.has(urlCanonical)) {
        urlsHtmlVisitadas.add(urlCanonical);
        response = await fetchImpl(canonical, options);
        html = await response.text();
        linkResolvido = response.url || canonical;
        urlsHtmlVisitadas.add(urlHtmlNormalizada(linkResolvido));
        statusHttp = response.status;
        bloqueado = /captcha|account-verification|access denied|robot check|verifique[^<]{0,80}rob/i.test(html);
        podeUsarHtmlAtual = identidadeHtmlConfirmada(linkResolvido, html);
        imagemExtraida = statusHttp < 400 && !bloqueado && podeUsarHtmlAtual ? extrairImagemHtmlMercadoLivre(html) : { imagem: "", origem: "nenhuma" };
      }

      if (imagemExtraida.imagem) {
        return {
          imagem: imagemExtraida.imagem,
          origem: `canonical.${imagemExtraida.origem}`,
          linkResolvido,
          statusHttp,
          motivo: "imagem_canonica_recuperada"
        };
      }

      motivoHtml = statusHttp >= 400 ? `http_${statusHttp}` : (bloqueado ? "html_bloqueado" : "html_sem_imagem_valida");
    }

    const imagemApi = await buscarImagemOficialMercadoLivrePorMlb(mlb, opcoes);
    if (imagemApi.imagem) {
      return {
        imagem: imagemApi.imagem,
        origem: imagemApi.origem,
        linkResolvido: imagemApi.linkResolvido || linkResolvido,
        statusHttp: imagemApi.statusHttp ?? statusHttp,
        motivo: imagemApi.motivo
      };
    }

    return {
      imagem: "",
      origem: "",
      linkResolvido: imagemApi.linkResolvido || linkResolvido,
      statusHttp: imagemApi.statusHttp ?? statusHttp,
      motivo: imagemApi.motivo || motivoHtml
    };
  } catch (erro) {
    const imagemApi = await buscarImagemOficialMercadoLivrePorMlb(mlb, opcoes);
    if (imagemApi.imagem) {
      return {
        imagem: imagemApi.imagem,
        origem: imagemApi.origem,
        linkResolvido: imagemApi.linkResolvido || urlInicial,
        statusHttp: imagemApi.statusHttp ?? null,
        motivo: imagemApi.motivo
      };
    }

    return {
      imagem: "",
      origem: "",
      linkResolvido: imagemApi.linkResolvido || urlInicial,
      statusHttp: imagemApi.statusHttp ?? null,
      motivo: imagemApi.motivo || (erro?.name === "AbortError" ? "timeout_url_canonica" : `falha_url_canonica:${erro.message}`)
    };
  } finally {
    clearTimeout(timer);
  }
}

function objetoSeguro(valor = {}) {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
}

function resumirUrlGateMlWorker(valor = "") {
  const textoUrl = normalizarTexto(valor);
  if (!textoUrl) return { presente: false, host: "", path: "", possuiQuery: false };
  try {
    const parsed = new URL(textoUrl);
    return {
      presente: true,
      host: parsed.hostname.toLowerCase(),
      path: parsed.pathname || "/",
      possuiQuery: Boolean(parsed.search)
    };
  } catch (_) {
    return { presente: true, host: "", path: "", possuiQuery: false, invalida: true };
  }
}

function extrairMlbsGateMlWorker(...valores) {
  const encontrados = new Set();
  for (const valor of valores) {
    const textoValor = normalizarTexto(valor);
    if (!textoValor) continue;
    const matches = textoValor.match(/\bMLB-?(\d+)\b/gi) || [];
    for (const match of matches) encontrados.add(`MLB${match.replace(/[^0-9]/g, "")}`);
  }
  return Array.from(encontrados);
}

function resolverIdentidadeMlWorker({ identidade = {}, mlbsMetadata = [], sourceUrl = "" } = {}) {
  const normalizarMlb = valor => {
    const texto = normalizarTexto(valor).toUpperCase();
    return /^MLB\d+$/.test(texto) ? texto : "";
  };
  const listaUnica = valores => Array.from(new Set(
    (Array.isArray(valores) ? valores : [valores])
      .map(normalizarMlb)
      .filter(Boolean)
  ));

  const identidadeDireta = normalizarMlb(identidade.produtoIdDetectado);
  const identidadeDiretaBruta = normalizarTexto(identidade.produtoIdDetectado || "");
  const metadata = listaUnica(extrairMlbsGateMlWorker(...(Array.isArray(mlbsMetadata) ? mlbsMetadata : [mlbsMetadata])));
  const origem = listaUnica(extrairMlbsGateMlWorker(sourceUrl));

  if (metadata.length > 1 || origem.length > 1) {
    return { ok: false, motivo: "identidade_ambigua", produtoId: "", origem: "" };
  }

  const identidadeConhecida = identidadeDireta || "";
  const conflitos = [metadata[0], origem[0]]
    .filter(Boolean)
    .some(valor => identidadeConhecida && valor !== identidadeConhecida);
  if (conflitos || (metadata[0] && origem[0] && metadata[0] !== origem[0])) {
    return { ok: false, motivo: "identidade_divergente", produtoId: "", origem: "" };
  }

  if (identidadeDireta) {
    return { ok: true, motivo: "", produtoId: identidadeDireta, origem: "detector_direto" };
  }

  const tipoIdentidade = normalizarTexto(identidade.tipoIdentidade).toLowerCase();
  if (metadata.length === 1 && (!identidadeDiretaBruta || ["", "link_normalizado", "titulo_normalizado_forte", "sem_identidade"].includes(tipoIdentidade))) {
    return { ok: true, motivo: "", produtoId: metadata[0], origem: "metadata_tecnica" };
  }

  return {
    ok: false,
    motivo: metadata.length > 1 || origem.length > 1 ? "identidade_ambigua" : "mlb_nao_detectado",
    produtoId: "",
    origem: ""
  };
}

function montarDiagnosticoGateImagemMercadoLivreLocalWorker({
  engineOfertaId = null,
  jobId = null,
  eventoId = null,
  marketplace = "",
  sourceUrl = "",
  identidade = {},
  mlbsMetadata = [],
  imagem = "",
  imagemEnviavel = false,
  imagemStatus = "",
  localWorkerDisponivel = false,
  cacheLookupDisponivel = false,
  taskCreatorDisponivel = false,
  cacheLookupExecutado = false,
  cacheHit = false,
  decisao = "task_nao_criada",
  motivoTaskNaoCriada = "",
  taskId = null
} = {}) {
  return {
    engineOfertaId: engineOfertaId || null,
    jobId: jobId || null,
    eventoId: eventoId || null,
    marketplace: normalizarTexto(marketplace).toLowerCase(),
    sourceUrl: resumirUrlGateMlWorker(sourceUrl),
    identidade: {
      produtoIdDetectado: normalizarTexto(identidade.produtoIdDetectado || "").toUpperCase(),
      tipoIdentidade: normalizarTexto(identidade.tipoIdentidade || "")
    },
    mlbsMetadata: Array.isArray(mlbsMetadata) ? mlbsMetadata.slice(0, 20) : [],
    imagemAtual: resumirUrlGateMlWorker(imagem),
    imagemEnviavel: imagemEnviavel === true,
    imagemStatus: normalizarTexto(imagemStatus),
    localWorkerDisponivel: localWorkerDisponivel === true,
    cacheLookupDisponivel: cacheLookupDisponivel === true,
    taskCreatorDisponivel: taskCreatorDisponivel === true,
    cacheLookupExecutado: cacheLookupExecutado === true,
    cacheHit: cacheHit === true,
    decisao: decisao === "task_criada" ? "task_criada" : "task_nao_criada",
    motivoTaskNaoCriada: normalizarTexto(motivoTaskNaoCriada),
    taskId: taskId || null
  };
}

function registrarDiagnosticoGateImagemMercadoLivreLocalWorker(diagnostico = {}) {
  console.log("[ML-IMAGE-WORKER-GATE]", JSON.stringify(diagnostico));
}

function eventoOrigemClonadorGrupos(evento = {}, job = {}, metadata = {}) {
  const origem = normalizarTexto(evento.origem || evento.origem_tipo || metadata.origem || "").toLowerCase();
  const metadataEvento = objetoSeguro(job.metadata?.metadataEvento);
  return origem === "clonador_grupos" ||
    Boolean(objetoSeguro(metadata.clonadorGrupos).bufferId) ||
    Boolean(objetoSeguro(evento.metadata).clonadorGrupos) ||
    Boolean(objetoSeguro(metadataEvento.clonadorGrupos).bufferId);
}

function comercialCapturadoClonador(metadata = {}, evento = {}, job = {}) {
  if (!eventoOrigemClonadorGrupos(evento, job, metadata)) return null;
  const metadataEvento = objetoSeguro(job.metadata?.metadataEvento);
  const fontes = [
    metadata.comercialCapturado,
    objetoSeguro(evento.metadata).comercialCapturado,
    metadataEvento.comercialCapturado,
    objetoSeguro(metadata.metadataEvento).comercialCapturado
  ];
  const contrato = fontes.find(item => item && typeof item === "object" && !Array.isArray(item)) || null;
  if (!contrato || normalizarTexto(contrato.origem).toLowerCase() !== "clonador_grupos") return null;
  return contrato;
}

function aplicarComercialCapturadoClonador({ oferta = {}, ofertaEntrada = {}, evento = {}, job = {} } = {}) {
  const metadataAtual = {
    ...objetoSeguro(job.metadata?.metadataEvento),
    ...objetoSeguro(evento.metadata),
    ...objetoSeguro(ofertaEntrada.metadata),
    ...objetoSeguro(oferta.metadata)
  };
  const contrato = comercialCapturadoClonador(metadataAtual, evento, job);
  if (!contrato) return { oferta, ofertaEntrada, metadata: metadataAtual, aplicado: false, camposAplicados: [] };

  let proximaOferta = { ...oferta };
  let proximaEntrada = { ...ofertaEntrada };
  const camposAplicados = [];
  const precoAtual = normalizarNumero(contrato.precoAtual);
  const precoAnterior = normalizarNumero(contrato.precoAnterior);
  const cupom = normalizarTexto(contrato.cupom || contrato.codigoCupom || "");
  const beneficio = normalizarTexto(contrato.beneficioTexto || contrato.beneficioExtra || "");

  if (precoAtual !== null) {
    proximaOferta = {
      ...proximaOferta,
      preco: precoAtual,
      precoAtual,
      precoPor: precoAtual,
      precoPublicacao: precoAtual,
      precoOrigem: "clonador_grupos"
    };
    proximaEntrada = {
      ...proximaEntrada,
      preco: precoAtual,
      precoAtual,
      precoOrigem: "clonador_grupos"
    };
    camposAplicados.push("precoAtual");
  }

  if (precoAnterior !== null && (precoAtual === null || precoAnterior > precoAtual)) {
    proximaOferta = {
      ...proximaOferta,
      precoOriginal: precoAnterior,
      precoAnterior,
      precoAntigo: precoAnterior
    };
    proximaEntrada = {
      ...proximaEntrada,
      precoOriginal: precoAnterior,
      precoAnterior,
      precoAntigo: precoAnterior
    };
    camposAplicados.push("precoAnterior");
  }

  if (cupom) {
    proximaOferta = {
      ...proximaOferta,
      cupom,
      codigoCupom: cupom,
      codigo_cupom: cupom,
      cupomOrigem: "clonador_grupos",
      cupomConfirmado: true
    };
    proximaEntrada = {
      ...proximaEntrada,
      cupom,
      codigoCupom: cupom,
      codigo_cupom: cupom,
      cupomOrigem: "clonador_grupos",
      cupomConfirmado: true
    };
    camposAplicados.push("cupom");
  }

  if (beneficio) {
    proximaEntrada = {
      ...proximaEntrada,
      beneficioTexto: beneficio,
      beneficioExtra: beneficio,
      avisoCupom: beneficio
    };
    proximaOferta = {
      ...proximaOferta,
      beneficioTexto: beneficio,
      beneficioExtra: beneficio,
      avisoCupom: beneficio
    };
    camposAplicados.push("beneficio");
  }

  const metadataFinal = {
    ...metadataAtual,
    comercialCapturado: contrato,
    comercialCapturadoAplicado: {
      origem: "clonador_grupos",
      camposAplicados,
      aplicado: camposAplicados.length > 0
    }
  };

  proximaOferta.metadata = {
    ...objetoSeguro(proximaOferta.metadata),
    ...metadataFinal
  };
  proximaEntrada.metadata = {
    ...objetoSeguro(proximaEntrada.metadata),
    ...metadataFinal
  };

  return {
    oferta: proximaOferta,
    ofertaEntrada: proximaEntrada,
    metadata: metadataFinal,
    aplicado: camposAplicados.length > 0,
    camposAplicados
  };
}

function encontrarRadarMirrorMensagem(oferta = {}, contexto = {}) {
  const fontes = [
    oferta?.metadata?.radarMirror,
    oferta?.radarMirror,
    contexto?.ofertaEntrada?.metadata?.radarMirror,
    contexto?.evento?.metadata?.radarMirror,
    contexto?.job?.metadata?.radarMirror,
    contexto?.job?.metadata?.metadataEvento?.radarMirror
  ];

  for (const radarMirror of fontes) {
    if (!radarMirror || typeof radarMirror !== "object") continue;
    const midia = objetoSeguro(radarMirror.midia);
    const origemMidiaBruta = normalizarTexto(midia.imagemOrigem || radarMirror.imagemOrigem || "");
    const origemMidia = origemMidiaBruta.toLowerCase();
    const imagemOriginal = normalizarTexto(
      midia.imagemOriginal ||
      radarMirror.imagemOriginal ||
      midia.imagem ||
      radarMirror.imagem ||
      midia.imagemUrl ||
      radarMirror.imagemUrl ||
      (/^https?:\/\//i.test(origemMidiaBruta) ? origemMidiaBruta : "") ||
      ""
    );
    if ((origemMidia === "mensagem" || /^https?:\/\//i.test(origemMidiaBruta)) && imagemOriginal) {
      return { radarMirror, midia, imagemOriginal };
    }
  }

  return { radarMirror: null, midia: {}, imagemOriginal: "" };
}

function nomeLogicoImagemRadar(job = {}, oferta = {}) {
  const jobId = normalizarTexto(job.id || job.jobId || "");
  const titulo = normalizarTexto(oferta.titulo || oferta.nome || "oferta")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24) || "oferta";
  return `radar_${jobId || "sem_job"}_${titulo}`;
}

async function baixarBufferImagem(url = "", opcoes = {}) {
  const fetchImpl = opcoes.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return { ok: false, motivo: "fetch_indisponivel" };
  }

  const controller = new AbortController();
  const timeoutMs = Number(opcoes.timeoutMs || process.env.OPTIMUS_IMAGEM_MATERIALIZACAO_TIMEOUT_MS || 8000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resposta = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "OptimusImageMaterializer/1.0"
      }
    });
    const statusHttp = resposta.status || 0;
    if (!resposta.ok) return { ok: false, motivo: `http_${statusHttp}`, statusHttp };

    const tamanhoDeclarado = Number(resposta.headers?.get?.("content-length") || 0);
    const limiteBytes = 8 * 1024 * 1024;
    if (Number.isFinite(tamanhoDeclarado) && tamanhoDeclarado > limiteBytes) {
      return { ok: false, motivo: "imagem_tamanho_excedido", statusHttp, bytes: tamanhoDeclarado };
    }

    const arrayBuffer = await resposta.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (!buffer.length) return { ok: false, motivo: "imagem_vazia", statusHttp };
    if (buffer.length > limiteBytes) return { ok: false, motivo: "imagem_tamanho_excedido", statusHttp, bytes: buffer.length };

    const mimeReal = socialMediaStorage.detectarMime(buffer);
    if (!mimeReal || !mimeReal.startsWith("image/")) {
      return { ok: false, motivo: "mime_nao_imagem", statusHttp, bytes: buffer.length };
    }

    return { ok: true, buffer, mimeType: mimeReal, statusHttp, bytes: buffer.length };
  } catch (erro) {
    return { ok: false, motivo: erro?.name === "AbortError" ? "timeout_materializacao" : `falha_download:${erro.message}` };
  } finally {
    clearTimeout(timer);
  }
}

function aplicarRadarMirrorMaterializado(oferta = {}, radarMirror = {}, materializada = {}) {
  const metadata = objetoSeguro(oferta.metadata);
  const radarAtual = objetoSeguro(metadata.radarMirror || radarMirror);
  const midiaAtual = objetoSeguro(radarAtual.midia);
  const radarMirrorAtualizado = {
    ...radarAtual,
    midia: {
      ...midiaAtual,
      imagemOrigem: midiaAtual.imagemOrigem || "mensagem",
      imagemMaterializada: materializada.url,
      imagemDuravel: materializada.url,
      imagemEnviavel: materializada.url,
      imagemStatus: "imagem_enviavel",
      imagemMaterializadaEm: new Date().toISOString(),
      imagemMaterializacaoOrigem: "radar_mirror/mensagem"
    }
  };

  return {
    ...oferta,
    metadata: {
      ...metadata,
      radarMirror: radarMirrorAtualizado,
      imagemMaterializacao: {
        status: "materializada",
        origem: "radar_mirror/mensagem",
        urlOriginal: materializada.urlOriginal,
        urlDuravel: materializada.url,
        mimeType: materializada.mimeType,
        bytes: materializada.bytes,
        storage: "social_media_storage",
        materializadaEm: new Date().toISOString()
      }
    }
  };
}

function encontrarImagemCanonicaEvento(oferta = {}, contexto = {}) {
  const fontes = [
    objetoSeguro(oferta.metadata),
    objetoSeguro(contexto?.ofertaEntrada?.metadata),
    objetoSeguro(contexto?.evento?.metadata),
    objetoSeguro(contexto?.job?.metadata),
    objetoSeguro(contexto?.job?.metadata?.metadataEvento)
  ];

  let falhaMaterializacaoRadar = null;
  for (const fonte of fontes) {
    const cache = objetoSeguro(fonte.imagemCacheCanonico);
    const radarMirrorMaterializacao = objetoSeguro(cache.radarMirrorMaterializacao);
    const bloqueada = cache.bloquearRematerializacaoRadar === true
      || (radarMirrorMaterializacao.status === "falha" && radarMirrorMaterializacao.origem === "radar_mirror/mensagem");
    const imagem = normalizarTexto(
      fonte.imagemCanonicaDuravel ||
      cache.imagemCanonicaDuravel ||
      fonte.imagemUrl ||
      fonte.imagem
    );
    if (imagem) {
      const validacao = imagemUrlValidaUniversal(imagem);
      if (validacao.ok && !imagemUrlEfemeraUniversal(validacao.url) && fonte.imagemEnviavel !== false && cache.imagemEnviavel !== false) {
        return {
          imagem: validacao.url,
          origem: normalizarTexto(fonte.imagemOrigem || cache.origem || "imagem_canonica_evento"),
          status: normalizarTexto(fonte.imagemStatus || cache.status || "imagem_canonica_evento"),
          cache
        };
      }
    }
    if (bloqueada && !falhaMaterializacaoRadar) {
      falhaMaterializacaoRadar = {
        imagem: "",
        origem: "radar_mirror/mensagem",
        status: normalizarTexto(cache.status || "cache_canonico_evento_falha"),
        motivo: normalizarTexto(cache.motivo || radarMirrorMaterializacao.motivo || "materializacao_canonica_falhou"),
        falhaMaterializacaoRadar: true,
        cache: {
          ...cache,
          radarMirrorMaterializacao
        }
      };
    }
  }

  if (falhaMaterializacaoRadar) return falhaMaterializacaoRadar;
  return { imagem: "", origem: "", status: "", cache: {} };
}

function aplicarImagemCanonicaEventoOferta(oferta = {}, imagemCanonica = {}) {
  if (!imagemCanonica?.imagem) return oferta;
  const metadata = objetoSeguro(oferta.metadata);
  const deveAplicarComoPrincipal = !oferta.imagem || /^radar_mirror/.test(imagemCanonica.origem || "");

  return {
    ...oferta,
    ...(deveAplicarComoPrincipal ? {
      imagem: imagemCanonica.imagem,
      imagemUrl: imagemCanonica.imagem,
      imagemOrigem: imagemCanonica.origem || "imagem_canonica_evento",
      imagemStatus: imagemCanonica.status || "imagem_canonica_evento",
      imagemRecuperavel: true,
      imagemDuravel: true,
      imagemEnviavel: true
    } : {}),
    metadata: {
      ...metadata,
      imagemCanonicaDuravel: imagemCanonica.imagem,
      imagemOrigem: imagemCanonica.origem || "imagem_canonica_evento",
      imagemStatus: imagemCanonica.status || "imagem_canonica_evento",
      imagemRecuperavel: true,
      imagemDuravel: true,
      imagemEnviavel: true,
      imagemCacheCanonico: {
        ...objetoSeguro(imagemCanonica.cache),
        imagemCanonicaDuravel: imagemCanonica.imagem,
        origem: imagemCanonica.origem || "imagem_canonica_evento",
        status: imagemCanonica.status || "imagem_canonica_evento",
        imagemEnviavel: true
      }
    }
  };
}

function aplicarFalhaCanonicaEventoOferta(oferta = {}, imagemCanonica = {}) {
  const metadata = objetoSeguro(oferta.metadata);
  return {
    ...oferta,
    metadata: {
      ...metadata,
      imagemCacheCanonico: {
        ...objetoSeguro(imagemCanonica.cache),
        status: imagemCanonica.status || "cache_canonico_evento_falha",
        motivo: imagemCanonica.motivo || "materializacao_canonica_falhou",
        imagemEnviavel: false,
        bloquearRematerializacaoRadar: true
      }
    }
  };
}

function aplicarImagemCanonicaFinalOferta(oferta = {}, imagemCanonica = {}) {
  const metadata = objetoSeguro(oferta.metadata);
  const temImagem = Boolean(imagemCanonica?.imagemCanonicaDuravel || imagemCanonica?.imagem);
  const imagem = imagemCanonica.imagemCanonicaDuravel || imagemCanonica.imagem || "";
  const imagemCacheCanonico = {
    ...objetoSeguro(metadata.imagemCacheCanonico),
    chave: imagemCanonica.chave || metadata.imagemCacheCanonico?.chave || "",
    produtoId: imagemCanonica.produtoId || metadata.imagemCacheCanonico?.produtoId || "",
    status: imagemCanonica.imagemStatus || (temImagem ? "imagem_canonica_final" : "nao_resolvida"),
    motivo: imagemCanonica.motivo || (temImagem ? "" : "nenhuma_fonte_de_imagem"),
    origem: imagemCanonica.imagemOrigem || metadata.imagemCacheCanonico?.origem || "",
    imagemCanonicaDuravel: imagem,
    imagemEnviavel: temImagem,
    preliminar: false,
    enriquecimentoPendente: false,
    imagemCanonicaFinal: true,
    materializacoes: Number(imagemCanonica.materializacoes || metadata.imagemCacheCanonico?.materializacoes || 0),
    cacheHit: imagemCanonica.cacheHit === true,
    resolvidaEm: imagemCanonica.resolvidaEm || new Date().toISOString(),
    ...(imagemCanonica.radarMirrorMaterializacao ? {
      radarMirrorMaterializacao: imagemCanonica.radarMirrorMaterializacao
    } : {})
  };

  return {
    ...oferta,
    ...(temImagem ? {
      imagem,
      imagemUrl: imagem,
      imagemOrigem: imagemCanonica.imagemOrigem || oferta.imagemOrigem || "imagem_canonica_final",
      imagemStatus: imagemCanonica.imagemStatus || "imagem_canonica_final",
      imagemRecuperavel: true,
      imagemDuravel: true,
      imagemEnviavel: true
    } : {
      imagem: "",
      imagemUrl: "",
      imagemOrigem: imagemCanonica.imagemOrigem || "nenhuma",
      imagemStatus: imagemCanonica.imagemStatus || oferta.imagemStatus || "nao_resolvida",
      imagemRecuperavel: false,
      imagemDuravel: false,
      imagemEnviavel: false
    }),
    metadata: {
      ...metadata,
      imagemCanonicaFinal: true,
      imagemCanonicaDuravel: imagem,
      imagemOrigem: temImagem ? (imagemCanonica.imagemOrigem || oferta.imagemOrigem || "imagem_canonica_final") : (oferta.imagemOrigem || "nenhuma"),
      imagemStatus: temImagem ? (imagemCanonica.imagemStatus || "imagem_canonica_final") : "nao_resolvida",
      imagemRecuperavel: temImagem,
      imagemDuravel: temImagem,
      imagemEnviavel: temImagem,
      imagemCacheCanonico
    }
  };
}

function provaImagemMlBackendVinculadaAposTitulo(oferta = {}, metadata = {}, candidato = {}, contexto = {}) {
  const identity = objetoSeguro(metadata.identidadeCanonicaMl);
  const product = objetoSeguro(metadata.produto);
  const titleProof = objetoSeguro(metadata.provaTituloTecnicoValidada);
  const image = normalizarImagemMercadoLivre(oferta.imagem || oferta.imagemUrl || "");
  const listingId = normalizarTexto(candidato.listingId).toUpperCase();
  const variationId = normalizarTexto(candidato.variationId || "");
  const originalUrl = normalizarTexto(candidato.urlOriginal);
  const occurrenceId = String(candidato.ocorrenciaId || "");
  const origin = normalizarTexto(candidato.origem);
  const officialOrigin = /^(?:polycard\.|canonical\.)/.test(origin) ||
    ["og:image.picture_id", "twitter:image.picture_id"].includes(origin);
  const links = Array.isArray(metadata.linksClassificados) ? metadata.linksClassificados : [];
  const selectedLinks = links.filter(item =>
    String(item?.ocorrenciaId ?? item?.id ?? "") === occurrenceId &&
    normalizarTexto(item?.urlOriginal || item?.url_original) === originalUrl &&
    normalizarTexto(item?.papelLink || item?.papel) === "produto");
  const workspaceId = normalizarTexto(contexto.workspaceId || "");
  const productVariation = normalizarTexto(product.variationId || product.variantId || identity.variationId || "");
  return candidato.verificadaAposTitulo === true && candidato.provenance === "backend_public_mlb_page" &&
    officialOrigin && image && image === normalizarImagemMercadoLivre(candidato.imagem || "") &&
    listingId && listingId === normalizarTexto(identity.mlbProduto).toUpperCase() &&
    listingId === normalizarTexto(identity.mlbRevalidado).toUpperCase() &&
    listingId === normalizarTexto(titleProof.produto?.produtoIdCanonico).toUpperCase() &&
    identity.status === "consistente" && identity.mlbForteConfirmado === true &&
    normalizarTexto(metadata.adapter).toLowerCase() === "mercadolivre" &&
    originalUrl && originalUrl === normalizarTexto(identity.urlOriginal) &&
    originalUrl === normalizarTexto(oferta.linkOriginal || oferta.link_original) &&
    originalUrl === normalizarTexto(metadata.linkOriginalEngine) &&
    normalizarTexto(candidato.urlTecnica) === normalizarTexto(identity.urlCanonicaRevalidada) &&
    String(candidato.jobId || "") === String(contexto.jobId || "") &&
    String(metadata.jobId || "") === String(contexto.jobId || "") &&
    String(candidato.eventoId || "") === String(contexto.eventId || "") &&
    String(metadata.eventoId || "") === String(contexto.eventId || "") &&
    normalizarTexto(candidato.workspaceId) === workspaceId &&
    normalizarTexto(metadata.clienteId) === workspaceId &&
    String(titleProof.jobId || "") === String(contexto.jobId || "") &&
    String(titleProof.eventoId || "") === String(contexto.eventId || "") &&
    normalizarTexto(titleProof.workspaceId) === workspaceId &&
    titleProof.validacao === "confirmada_pelo_importador" &&
    titleProof.marketplace === "mercadolivre" &&
    tituloFactualConfiavelEngine(normalizarTexto(titleProof.titulo?.valor), "mercadolivre") &&
    String(titleProof.ocorrenciaLink?.id || "") === occurrenceId && selectedLinks.length === 1 &&
    (!variationId || productVariation === variationId && normalizarTexto(identity.variationId) === variationId) &&
    (!candidato.pictureId || image.includes(String(candidato.pictureId)));
}

function promoverImagemOficialMercadoLivreConfirmada(oferta = {}, metadata = {}, contexto = {}) {
  const dados = objetoSeguro(metadata);
  const ofertaComContextoVerificado = {
    ...oferta,
    job_id: oferta.job_id ?? oferta.jobId ?? contexto.jobId,
    evento_id: oferta.evento_id ?? oferta.eventId ?? contexto.eventId,
    cliente_id: oferta.cliente_id ?? oferta.clienteId ?? contexto.workspaceId,
    metadata: dados
  };
  const provaImagemBackend = provaImagemMlBackendVinculadaAposTitulo(
    ofertaComContextoVerificado, dados, contexto.imagemCandidataOficial || {}, contexto
  );
  if (!temProvaImagemOficialMercadoLivre({ ...oferta, metadata: dados }) && !provaImagemBackend) {
    return { oferta, metadata: dados, promovida: false };
  }

  const origem = normalizarTexto(dados.imagemOrigem || oferta.imagemOrigem || "og:image.picture_id");
  const ofcV24 = objetoSeguro(dados.ofcV24);
  const imagemComercial = objetoSeguro(ofcV24.imagemComercial);
  const metadataPromovida = {
    ...dados,
    imagemBaseOrigem: origem,
    imagemEnviavel: true,
    ofcV24: {
      ...ofcV24,
      imagemComercial: {
        ...imagemComercial,
        urlSelecionada: oferta.imagem || imagemComercial.urlSelecionada || null,
        origemSelecionada: origem,
        imagemOficial: true,
        imagemLimpa: true,
        possuiMarcaFonte: false,
        motivoSelecao: provaImagemBackend
          ? "imagem_oficial_backend_ml_vinculada_apos_titulo"
          : "imagem_oficial_ml_og_image_confirmada"
      }
    }
  };

  return {
    oferta: {
      ...oferta,
      imagemBaseOrigem: origem,
      imagemEnviavel: true
    },
    metadata: metadataPromovida,
    promovida: true
  };
}

async function materializarImagemRadarMirrorSeNecessario(ofertaEntrada = {}, contexto = {}) {
  const oferta = ofertaEntrada && typeof ofertaEntrada === "object" ? ofertaEntrada : {};
  const imagemCanonicaEvento = encontrarImagemCanonicaEvento(oferta, contexto);
  if (imagemCanonicaEvento.imagem) {
    return {
      oferta: aplicarImagemCanonicaEventoOferta(oferta, imagemCanonicaEvento),
      status: "cache_canonico_evento",
      motivo: "imagem_canonica_pre_fanout",
      urlDuravel: imagemCanonicaEvento.imagem
    };
  }
  if (imagemCanonicaEvento.falhaMaterializacaoRadar) {
    return {
      oferta: aplicarFalhaCanonicaEventoOferta(oferta, imagemCanonicaEvento),
      status: "cache_canonico_evento_falha",
      motivo: imagemCanonicaEvento.motivo || "materializacao_canonica_falhou",
      urlOriginal: imagemCanonicaEvento.cache?.radarMirrorMaterializacao?.urlOriginal || ""
    };
  }

  const { radarMirror, imagemOriginal } = encontrarRadarMirrorMensagem(oferta, contexto);
  if (!radarMirror || !imagemOriginal) return { oferta, status: "sem_imagem_radar", motivo: "radar_sem_imagem" };

  const validacao = imagemUrlValidaUniversal(imagemOriginal);
  if (!validacao.ok) return { oferta, status: "nao_materializada", motivo: validacao.motivo || "url_invalida" };
  if (!imagemUrlEfemeraUniversal(validacao.url)) {
    return { oferta, status: "nao_necessaria", motivo: "imagem_radar_nao_efemera", url: validacao.url };
  }

  const download = await baixarBufferImagem(validacao.url, contexto);
  if (!download.ok) {
    return {
      oferta: {
        ...oferta,
        metadata: {
          ...objetoSeguro(oferta.metadata),
          imagemMaterializacao: {
            status: "falha",
            origem: "radar_mirror/mensagem",
            urlOriginal: validacao.url,
            motivo: download.motivo || "materializacao_falhou",
            statusHttp: download.statusHttp ?? null,
            storage: "social_media_storage"
          }
        }
      },
      status: "falha",
      motivo: download.motivo || "materializacao_falhou",
      urlOriginal: validacao.url
    };
  }

  try {
    const storage = contexto.storage || socialMediaStorage;
    const salva = storage.salvar({
      clienteId: contexto.job?.cliente_id || contexto.job?.clienteId || oferta.clienteId || "admin",
      buffer: download.buffer,
      mimeType: download.mimeType,
      nomeLogico: nomeLogicoImagemRadar(contexto.job, oferta)
    });
    return {
      oferta: aplicarRadarMirrorMaterializado(oferta, radarMirror, {
        urlOriginal: validacao.url,
        url: salva.url,
        mimeType: salva.mimeType,
        bytes: salva.bytes
      }),
      status: "materializada",
      urlOriginal: validacao.url,
      urlDuravel: salva.url,
      mimeType: salva.mimeType,
      bytes: salva.bytes
    };
  } catch (erro) {
    return {
      oferta: {
        ...oferta,
        metadata: {
          ...objetoSeguro(oferta.metadata),
          imagemMaterializacao: {
            status: "falha",
            origem: "radar_mirror/mensagem",
            urlOriginal: validacao.url,
            motivo: erro.message || "storage_falhou",
            storage: "social_media_storage"
          }
        }
      },
      status: "falha",
      motivo: erro.message || "storage_falhou",
      urlOriginal: validacao.url
    };
  }
}

function normalizarDadosComerciaisV24Seguro({ oferta = {}, ofertaEntrada = {}, job = {}, evento = {} } = {}) {
  try {
    return {
      ok: true,
      contrato: normalizarDadosComerciais({
        marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
        precoAtual: oferta.preco ?? ofertaEntrada.precoAtual ?? ofertaEntrada.preco,
        precoAnterior: oferta.precoOriginal ?? ofertaEntrada.precoOriginal ?? ofertaEntrada.precoAntigo,
        descontoPercentual: ofertaEntrada.descontoPercentual || ofertaEntrada.percentual || "",
        valorCupom: ofertaEntrada.valorCupom || ofertaEntrada.cupomValor || "",
        precoComCupom: ofertaEntrada.precoComCupom || ofertaEntrada.precoCupom || "",
        parcelamento: ofertaEntrada.parcelamento || "",
        moeda: oferta.moeda || ofertaEntrada.moeda || "BRL",
        origem: `engine_importer:${oferta.marketplace || job.marketplace || job.marketplace_detectado || "desconhecido"}`,
        textoOriginal: evento.texto_original || evento.textoOriginal || ""
      })
    };
  } catch (erro) {
    console.log("[OFC-V2.4-COMERCIAL-ERRO]", JSON.stringify({
      workspaceId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
      ofertaId: job.oferta_id || null,
      jobId: job.id || null,
      motivo: "normalizador_comercial_exception",
      erro: String(erro?.message || "erro_desconhecido").slice(0, 180),
      aplicouMudancasOperacionais: false
    }));
    return {
      ok: false,
      contrato: null,
      motivo: "normalizador_comercial_exception",
      erro: String(erro?.message || "erro_desconhecido").slice(0, 180)
    };
  }
}

function construirEspelhoComercialV24Seguro({ oferta = {}, ofertaEntrada = {}, job = {}, evento = {}, link = {}, metadata = {}, comercialNormalizado = null } = {}) {
  const resultado = construirEspelhoComercialV24FailOpen({ oferta, ofertaEntrada, job, evento, link, metadata, comercialNormalizado });
  if (!resultado.ok) {
    console.log("[OFC-V2.4-ESPELHO-COMERCIAL-ERRO]", JSON.stringify({
      workspaceId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
      ofertaId: job.oferta_id || null,
      jobId: job.id || null,
      motivo: resultado.motivo || "espelho_comercial_exception",
      erro: String(resultado.erro || "erro_desconhecido").slice(0, 180),
      aplicouMudancasOperacionais: false
    }));
  }
  return resultado;
}

function papelComercialIntegridade(papel = "") {
  const chave = normalizarTexto(papel)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .trim();

  if (["link_app", "app"].includes(chave)) return "link_app";
  if (["link_pc", "pc", "site", "desktop"].includes(chave)) return "link_pc";
  if (["link_moedas", "moedas", "coins"].includes(chave)) return "link_moedas";
  if (["produto", "link_produto", "cta", "link"].includes(chave)) return "produto";
  if (["resgate", "link_resgate"].includes(chave)) return "link_resgate";
  if (["cupom", "voucher"].includes(chave)) return "cupom";
  return chave || "desconhecido";
}

function tipoComercialIntegridade(papel = "") {
  const normalizado = papelComercialIntegridade(papel);
  if (normalizado === "link_resgate" || normalizado === "cupom") return "resgate";
  if (normalizado === "link_app") return "app";
  if (normalizado === "link_pc") return "pc";
  if (normalizado === "link_moedas") return "moedas";
  return normalizado;
}

function chaveUrlComercialIntegridade(url = "") {
  const valor = normalizarTexto(url);
  if (!valor) return "";
  try {
    const parsed = new URL(valor);
    parsed.hash = "";
    return `${parsed.hostname.replace(/^www\./i, "").toLowerCase()}${parsed.pathname}`.replace(/\/+$/, "");
  } catch (_) {
    return valor.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

function chaveUrlExataComercialIntegridade(url = "") {
  const valor = normalizarTexto(url);
  if (!valor) return "";
  try {
    const parsed = new URL(valor);
    parsed.hash = "";
    return parsed.toString().replace(/\/+$/, "").toLowerCase();
  } catch (_) {
    return valor.replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
  }
}

function chavesUrlOcorrenciaComercial(item = {}) {
  const metadata = objetoSeguro(item.metadata);
  return [
    item.urlOriginal,
    item.url_original,
    item.url,
    item.original,
    item.href,
    item.resolvido,
    item.urlExpandida,
    item.url_expandida,
    item.urlNormalizada,
    item.url_normalizada,
    item.urlProduto,
    item.urlDestinoFuncional,
    item.urlUsadaNaConversao,
    item.sourceValuesUsado,
    item.conversaoWorkspace?.urlOriginal,
    item.conversaoWorkspace?.sourceValuesUsado,
    metadata.linkOriginalCapturado,
    metadata.linkResolvido,
    metadata.urlProduto
  ].map(url => ({
    exata: chaveUrlExataComercialIntegridade(url),
    funcional: chaveUrlComercialIntegridade(url)
  })).filter(chave => chave.exata || chave.funcional);
}

function papeisComerciaisCompativeis(a = "", b = "") {
  const papelA = papelComercialIntegridade(a);
  const papelB = papelComercialIntegridade(b);
  if (!papelA || !papelB || papelA === "desconhecido" || papelB === "desconhecido") return false;
  if (papelA === papelB) return true;
  const resgate = new Set(["cupom", "link_resgate", "resgate"]);
  if (resgate.has(papelA) && resgate.has(papelB)) return true;
  return false;
}

function normalizarRotaFuncional(valor = "") {
  const texto = normalizarTexto(valor);
  if (!texto) return "";
  try {
    return new URL(texto).pathname.replace(/\/+$/, "").toLowerCase();
  } catch (_) {
    return texto.replace(/\/+$/, "").toLowerCase();
  }
}

function papelPadraoMarketplaceRadar(url = "", marketplace = "") {
  const valor = normalizarTexto(url);
  const mp = normalizarTexto(marketplace)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (!valor) return "";
  if (/mercadolivre\.com|meli\.la/i.test(valor) && /mercadolivre|mercado_livre|ml/.test(mp)) return "produto";
  if (/amazon\.com|amzn\.to/i.test(valor) && /amazon/.test(mp)) return "produto";
  if (/kabum\.com\.br|awin1?\.com|awin\.com/i.test(valor) && /kabum|awin/.test(mp)) return "produto";
  return "";
}

function destinoFuncionalDivergenteComercial(item = {}) {
  const destinoOriginal = objetoSeguro(item.destinoFuncionalOriginal);
  const destinoFinal = objetoSeguro(item.destinoFuncionalFinal);
  const tipoOriginal = normalizarTexto(destinoOriginal.tipo || "");
  const tipoFinal = normalizarTexto(destinoFinal.tipo || "");
  const tiposIgnorados = new Set(["", "desconhecido", "indisponivel"]);

  if (!tiposIgnorados.has(tipoOriginal) && !tiposIgnorados.has(tipoFinal) && tipoOriginal !== tipoFinal) {
    return true;
  }

  const shopOriginal = normalizarTexto(destinoOriginal.shopId || "");
  const itemOriginal = normalizarTexto(destinoOriginal.itemId || "");
  const shopFinal = normalizarTexto(destinoFinal.shopId || "");
  const itemFinal = normalizarTexto(destinoFinal.itemId || "");
  if (shopOriginal && itemOriginal && shopFinal && itemFinal) {
    return shopOriginal !== shopFinal || itemOriginal !== itemFinal;
  }

  const rotaOriginal = normalizarRotaFuncional(destinoOriginal.rota || destinoOriginal.url || "");
  const rotaFinal = normalizarRotaFuncional(destinoFinal.rota || destinoFinal.url || "");
  if (rotaOriginal && rotaFinal && rotaOriginal !== rotaFinal) return true;

  const destinoEsperado = chaveUrlComercialIntegridade(item.urlDestinoFuncional || item.uedOriginal || "");
  const destinoAfiliado = chaveUrlComercialIntegridade(item.uedFinalDecodificado || item.destinoFuncional || "");
  if (destinoEsperado && destinoAfiliado && destinoEsperado !== destinoAfiliado) return true;

  return false;
}

function dominioShopeeComercial(valor = "") {
  const texto = normalizarTexto(valor);
  if (!texto) return false;
  try {
    const host = new URL(texto).hostname.replace(/^www\./i, "").toLowerCase();
    return host === "s.shopee.com.br" || host === "shopee.com.br" || host.endsWith(".shopee.com.br");
  } catch (_) {
    return /(^|\/\/|\.)(s\.)?shopee\.com\.br\b/i.test(texto);
  }
}

function produtoShopeeRadarPreservado(item = {}, ocorrencia = {}) {
  const tipo = tipoComercialIntegridade(item.tipo || item.papel || item.papelLink || "");
  if (tipo !== "produto") return false;
  if (item.renderizavel !== true || !normalizarTexto(item.urlAfiliadaWorkspace || item.urlAfiliada || item.linkAfiliado || "")) return false;
  if (!papeisComerciaisCompativeis(item.papel || item.papelLink || item.tipo || "", ocorrencia.papel)) return false;

  const urlsOrigem = [
    item.urlOriginal,
    item.url,
    item.original,
    item.href,
    item.urlExpandida,
    item.resolvido,
    ocorrencia.urlOriginal
  ].filter(Boolean);
  if (!urlsOrigem.length || !urlsOrigem.every(dominioShopeeComercial)) return false;

  const motivo = normalizarTexto(item.motivoConversao || item.motivo || "");
  if (/produto_shopee_destino_divergente|ocorrencia_nao_capturada_radar/i.test(motivo)) return false;

  const destinoOriginal = objetoSeguro(item.destinoFuncionalOriginal);
  const destinoFinal = objetoSeguro(item.destinoFuncionalFinal);
  const shopOriginal = normalizarTexto(destinoOriginal.shopId || "");
  const itemOriginal = normalizarTexto(destinoOriginal.itemId || "");
  const shopFinal = normalizarTexto(destinoFinal.shopId || "");
  const itemFinal = normalizarTexto(destinoFinal.itemId || "");
  if (shopOriginal && itemOriginal && shopFinal && itemFinal) {
    return shopOriginal === shopFinal && itemOriginal === itemFinal;
  }

  return itemCorrespondeOcorrenciaRadar(item, ocorrencia);
}

function montarOcorrenciaRadarComercial(item = {}, indice = 0, marketplace = "", evento = {}) {
  const url = normalizarTexto(
    item.urlOriginal ||
    item.url_original ||
    item.url ||
    item.original ||
    item.href ||
    item.urlExpandida ||
    item.url_expandida ||
    ""
  );
  if (!url) return null;

  const classificacao = classificarLinkEngine({
    marketplace,
    evento,
    link: item,
    url
  });
  const papelClassificado = papelComercialIntegridade(item.papel || item.papelLink || item.tipo || classificacao.papelLink || "");
  const papel = papelClassificado && papelClassificado !== "desconhecido"
    ? papelClassificado
    : papelComercialIntegridade(papelPadraoMarketplaceRadar(url, marketplace));
  if (!papel || papel === "desconhecido") return null;

  const ordemCaptura = Number(item.ordemCaptura || item.ordem || item.indiceCaptura || indice + 1) || (indice + 1);
  return {
    papel,
    urlOriginal: url,
    ordemCaptura,
    ocorrenciaId: normalizarTexto(item.ocorrenciaId || item.idOcorrencia || item.id || `radar:${papel}:${ordemCaptura}`),
    chaves: chavesUrlOcorrenciaComercial({
      ...item,
      urlOriginal: url,
      url
    })
  };
}

function ocorrenciasRadarComerciais({ evento = {}, metadata = {}, ofertaEntrada = {}, marketplace = "" } = {}) {
  const ocorrencias = [];
  const vistos = new Set();
  const mp = normalizarTexto(marketplace || ofertaEntrada.marketplace || metadata.marketplace || "");

  function adicionar(item = {}, indice = 0) {
    const ocorrencia = montarOcorrenciaRadarComercial(item, indice, mp, evento);
    if (!ocorrencia) return;
    const chave = `${ocorrencia.ocorrenciaId}|${ocorrencia.papel}|${ocorrencia.ordemCaptura}|${ocorrencia.urlOriginal}`;
    if (vistos.has(chave)) return;
    vistos.add(chave);
    ocorrencias.push(ocorrencia);
  }

  const linksEvento = Array.isArray(evento.links_extraidos) ? evento.links_extraidos : [];
  linksEvento.forEach((url, indice) => adicionar({ urlOriginal: url, url, ordemCaptura: indice + 1 }, indice));

  const radarMirrorLinks = [
    ...(Array.isArray(metadata?.radarMirror?.links?.encontrados) ? metadata.radarMirror.links.encontrados : []),
    ...(Array.isArray(metadata?.radarMirror?.comercial?.links?.classificados) ? metadata.radarMirror.comercial.links.classificados : [])
  ];
  radarMirrorLinks.forEach((item, indice) => adicionar(item, ocorrencias.length + indice));

  if (!ocorrencias.length && Array.isArray(ofertaEntrada?.metadata?.linksClassificados)) {
    ofertaEntrada.metadata.linksClassificados.forEach((item, indice) => adicionar(item, indice));
  }

  return ocorrencias.sort((a, b) => Number(a.ordemCaptura || 0) - Number(b.ordemCaptura || 0));
}

function itemCorrespondeOcorrenciaRadar(item = {}, ocorrencia = {}) {
  if (!papeisComerciaisCompativeis(item.papel || item.papelLink || item.tipo || "", ocorrencia.papel)) return false;
  const chavesItem = chavesUrlOcorrenciaComercial(item);
  if (!chavesItem.length || !Array.isArray(ocorrencia.chaves) || !ocorrencia.chaves.length) return false;

  return chavesItem.some(itemChave => ocorrencia.chaves.some(radarChave => (
    (itemChave.exata && radarChave.exata && itemChave.exata === radarChave.exata) ||
    (itemChave.funcional && radarChave.funcional && itemChave.funcional === radarChave.funcional)
  )));
}

function aplicarGuardaOcorrenciasRadar(links = [], ocorrenciasRadar = []) {
  if (!Array.isArray(links) || !links.length || !Array.isArray(ocorrenciasRadar) || !ocorrenciasRadar.length) {
    return {
      linksComerciais: Array.isArray(links) ? links : [],
      descartados: [],
      ocorrenciasRadar: Array.isArray(ocorrenciasRadar) ? ocorrenciasRadar : [],
      aplicada: false
    };
  }

  const usados = new Set();
  const linksComerciais = [];
  const descartados = [];

  for (const item of links) {
    const indiceRadar = ocorrenciasRadar.findIndex((ocorrencia, indice) => !usados.has(indice) && itemCorrespondeOcorrenciaRadar(item, ocorrencia));
    if (indiceRadar < 0) {
      descartados.push({
        ...item,
        renderizavel: false,
        seguro: false,
        urlAfiliada: "",
        urlAfiliadaWorkspace: "",
        urlOptimus: "",
        conversaoStatus: "falhou",
        motivoConversao: "ocorrencia_nao_capturada_radar",
        motivo: "ocorrencia_nao_capturada_radar"
      });
      continue;
    }

    usados.add(indiceRadar);
    const radar = ocorrenciasRadar[indiceRadar];
    const divergente = destinoFuncionalDivergenteComercial(item) && !produtoShopeeRadarPreservado(item, radar);
    linksComerciais.push({
      ...item,
      papel: item.papel || item.tipo || radar.papel,
      tipo: tipoComercialIntegridade(item.tipo || item.papel || radar.papel),
      ordemCaptura: radar.ordemCaptura,
      ocorrenciaId: item.ocorrenciaId || radar.ocorrenciaId,
      radarOcorrenciaId: radar.ocorrenciaId,
      urlOriginalRadar: radar.urlOriginal,
      renderizavel: divergente ? false : item.renderizavel === true,
      seguro: divergente ? false : item.seguro === true,
      urlAfiliada: divergente ? "" : item.urlAfiliada,
      urlAfiliadaWorkspace: divergente ? "" : item.urlAfiliadaWorkspace,
      urlOptimus: divergente ? "" : item.urlOptimus,
      conversaoStatus: divergente ? "falhou" : item.conversaoStatus,
      motivoConversao: divergente ? "destino_funcional_divergente_radar" : item.motivoConversao,
      motivo: divergente ? "destino_funcional_divergente_radar" : item.motivo
    });
  }

  return {
    linksComerciais,
    descartados,
    ocorrenciasRadar,
    aplicada: true
  };
}

function afiliadoGlobalCorrespondeOcorrenciaIntegridade(item = {}, oferta = {}, ofertaEntrada = {}, urlOriginal = "", urlExpandida = "") {
  const ctaAfiliado = normalizarTexto(oferta.linkAfiliado || "");
  if (!ctaAfiliado) return false;
  const principal = normalizarTexto(
    oferta.linkOriginal ||
    oferta.urlOriginal ||
    ofertaEntrada.linkOriginal ||
    ofertaEntrada.link_original ||
    ofertaEntrada?.metadata?.linkOriginalEngine ||
    ""
  );
  if (!principal) return false;
  const chavePrincipal = chaveUrlComercialIntegridade(principal);
  const candidatos = [
    urlOriginal,
    urlExpandida,
    item.url,
    item.original,
    item.href,
    item.resolvido,
    item.urlNormalizada,
    item.url_normalizada
  ].map(chaveUrlComercialIntegridade).filter(Boolean);
  return candidatos.some(chave => chave === chavePrincipal);
}

function coletarLinksIntegridadeComercial({ oferta = {}, ofertaEntrada = {}, metadata = {} } = {}) {
  const classificados = Array.isArray(ofertaEntrada?.metadata?.linksClassificados)
    ? ofertaEntrada.metadata.linksClassificados
    : [];
  const existentes = Array.isArray(metadata.linksComerciais)
    ? metadata.linksComerciais
    : [];
  const links = [];
  let ordemAutomatica = 0;
  const ctaAfiliado = normalizarTexto(oferta.linkAfiliado || "");

  function adicionar(item = {}, origem = "") {
    ordemAutomatica += 1;
    const papel = papelComercialIntegridade(item.papel || item.papelLink || item.tipo || item.role || "");
    const urlOriginal = normalizarTexto(item.urlOriginal || item.url || item.original || item.href || "");
    const urlExpandida = normalizarTexto(item.urlExpandida || item.expandida || "");
    const urlAfiliadaWorkspace = normalizarTexto(item.urlAfiliadaWorkspace || item.urlAfiliada || item.afiliado || item.linkAfiliado || "");
    const urlAfiliada = urlAfiliadaWorkspace;
    const urlRenderizavel = normalizarTexto(urlAfiliada || item.renderizarUrl || "");
    const urlBase = urlOriginal || urlExpandida || urlRenderizavel;
    const ordemCaptura = Number(item.ordemCaptura || item.ordem || item.indiceCaptura || ordemAutomatica) || ordemAutomatica;
    const ocorrenciaId = normalizarTexto(item.ocorrenciaId || item.idOcorrencia || "");

    if (!papel || papel === "desconhecido" || !urlBase) return;

    const afiliadoGlobalSeguro = afiliadoGlobalCorrespondeOcorrenciaIntegridade(item, oferta, ofertaEntrada, urlOriginal, urlExpandida);
    const convertidoWorkspace = item.convertidoWorkspace === true
      || item.workspaceConvertido === true
      || item.linkAfiliadoWorkspace === true
      || Boolean(urlAfiliada && urlAfiliada === ctaAfiliado)
      || Boolean(urlRenderizavel && urlRenderizavel === ctaAfiliado)
      || afiliadoGlobalSeguro;
    const renderizavel = item.renderizavel === true || convertidoWorkspace;
    const urlAfiliadaFinal = renderizavel
      ? (urlAfiliada || urlRenderizavel || (afiliadoGlobalSeguro ? ctaAfiliado : ""))
      : "";

    links.push({
      papel,
      tipo: tipoComercialIntegridade(papel),
      urlOriginal,
      urlExpandida,
      urlAfiliada: urlAfiliadaFinal,
      urlAfiliadaWorkspace: urlAfiliadaFinal,
      urlOptimus: normalizarTexto(item.urlOptimus || ""),
      ordemCaptura,
      ocorrenciaId,
      renderizavel,
      seguro: renderizavel,
      origem: origem || item.origem || "integridade_comercial",
      conversaoStatus: normalizarTexto(item.conversaoStatus || (renderizavel ? "convertida" : "falhou")),
      motivoConversao: normalizarTexto(item.motivoConversao || item.conversaoWorkspace?.motivo || ""),
      afiliacaoWorkspace: item.afiliacaoWorkspace || item.conversaoWorkspace || null,
      motivo: normalizarTexto(item.papelLinkMotivo || item.motivo || item.motivoConversao || item.conversaoWorkspace?.motivo || (renderizavel ? "cta_workspace_convertido" : "preservado_nao_renderizavel")),
      destinoFuncionalOriginal: item.destinoFuncionalOriginal || null,
      destinoFuncionalFinal: item.destinoFuncionalFinal || null,
      urlDestinoFuncional: normalizarTexto(item.urlDestinoFuncional || ""),
      uedOriginal: normalizarTexto(item.uedOriginal || ""),
      uedFinalDecodificado: normalizarTexto(item.uedFinalDecodificado || ""),
      urlUsadaNaConversao: normalizarTexto(item.urlUsadaNaConversao || ""),
      sourceValuesUsado: normalizarTexto(item.sourceValuesUsado || "")
    });
  }

  for (const item of existentes) adicionar(item, "metadata.linksComerciais");
  for (const item of classificados) adicionar(item, "adapter.linksClassificados");

  return links;
}

function campoRadarConfiavel(campo = {}) {
  if (!campo || typeof campo !== "object") return false;
  const confianca = normalizarTexto(campo.confianca || campo.confidence || "").toLowerCase();
  const valor = campo.valor ?? campo.texto ?? campo.evidencia ?? "";
  return ["alta", "media", "high", "medium"].includes(confianca) && valor !== null && valor !== undefined && valor !== "";
}

function textoEventoComercial(evento = {}, metadata = {}) {
  return normalizarTexto(
    evento.texto_original ||
    evento.textoOriginal ||
    evento.texto ||
    metadata.textoOriginal ||
    metadata.textoComercialOriginal ||
    ""
  );
}

function evidenciaComercialRadar({ evento = {}, metadata = {}, radarMirror = null } = {}) {
  const mirror = radarMirror || metadata?.radarMirror || metadata?.radarEspelhoComercial?.radarMirror || {};
  const comercial = objetoSeguro(mirror.comercial);
  const cupom = objetoSeguro(comercial.cupom || mirror.cupom);
  const textoOriginal = textoEventoComercial(evento, metadata);
  const textoNormalizado = textoOriginal
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  return {
    preco: campoRadarConfiavel(comercial.precoAtual || mirror.preco?.atualCapturado),
    precoDe: campoRadarConfiavel(comercial.precoAnterior || comercial.precoAntigo || mirror.preco?.anteriorCapturado),
    pix: campoRadarConfiavel(comercial.precoPix) || /\bpix\b/.test(textoNormalizado),
    cupom: campoRadarConfiavel(cupom) || /\b(?:cupom|voucher|codigo|resgate)\b/.test(textoNormalizado),
    beneficio: Boolean(
      campoRadarConfiavel(comercial.beneficio) ||
      campoRadarConfiavel(comercial.descontoPercentual) ||
      campoRadarConfiavel(comercial.moedasShopee) ||
      /\b(?:off|desconto|cupom|voucher|codigo|moeda|moedas|cashback|leve|ganhe|resgate)\b/.test(textoNormalizado)
    )
  };
}

function origemRadarComercial({ evento = {}, metadata = {}, radarMirror = null } = {}) {
  const mirror = radarMirror || metadata?.radarMirror || metadata?.radarEspelhoComercial?.radarMirror || null;
  if (mirror && typeof mirror === "object" && Object.keys(mirror).length > 0) return true;
  if (textoEventoComercial(evento, metadata)) return true;
  if (Array.isArray(evento?.links_extraidos) && evento.links_extraidos.length > 0) return true;
  if (Array.isArray(metadata?.radarMirror?.links?.encontrados) && metadata.radarMirror.links.encontrados.length > 0) return true;
  if (Array.isArray(metadata?.radarMirror?.comercial?.links?.classificados) && metadata.radarMirror.comercial.links.classificados.length > 0) return true;
  return false;
}

function aplicarProtecaoCamposComerciaisRadar({ oferta = {}, metadata = {}, comercialNormalizado = null, evento = {}, radarMirror = null } = {}) {
  const evidencia = evidenciaComercialRadar({ evento, metadata, radarMirror });
  const proxima = { ...oferta };
  const origemRadar = origemRadarComercial({ evento, metadata, radarMirror });
  if (!origemRadar) {
    return { oferta: proxima, evidencia, aplicada: false };
  }
  const precoAtual = normalizarNumero(comercialNormalizado?.precoAtual);
  const precoConfiavelRadar = comercialNormalizado?.precoConfiavel === true
    && precoAtual !== null
    && /radar|texto_radar/i.test(normalizarTexto(comercialNormalizado?.precoOrigem || proxima.origemPreco || ""));

  if (precoConfiavelRadar) {
    proxima.preco = precoAtual;
    proxima.precoAtual = precoAtual;
    proxima.precoPor = precoAtual;
    proxima.precoPublicacao = precoAtual;
    proxima.origemPreco = "radar";
  }

  if (!evidencia.pix) {
    delete proxima.precoPix;
    delete proxima.condicaoPix;
    delete proxima.descontoPix;
  }

  if (!evidencia.cupom) {
    for (const campo of ["cupom", "codigoCupom", "codigo_cupom", "cupomTexto", "cupomCodigo"]) {
      delete proxima[campo];
    }
    proxima.cupomConfirmado = false;
    proxima.possivelCupom = false;
  }

  if (!evidencia.beneficio) {
    for (const campo of ["beneficioTexto", "beneficioExtra", "descricaoBeneficio", "avisoCupom"]) {
      delete proxima[campo];
    }
  }

  return { oferta: proxima, evidencia, aplicada: true };
}

function aplicarPonteIntegridadeComercial({ oferta = {}, ofertaEntrada = {}, metadata = {}, comercialNormalizado = null, evento = {}, radarMirror = null } = {}) {
  const precoAtual = normalizarNumero(comercialNormalizado?.precoAtual);
  const precoExistente = normalizarNumero(oferta.preco);
  const mirrorFonteRadar = radarMirror || metadata.radarMirror || metadata.radarEspelhoComercial?.radarMirror;
  const radarAplicavel = Boolean(mirrorFonteRadar);
  const precoConfiavel = comercialNormalizado?.precoConfiavel === true && precoAtual !== null &&
    (!radarAplicavel || (metadata.precedenciaComercial?.origemPreco === "radar" &&
      metadata.precedenciaComercial.precoPublicacao === precoAtual));
  const origemPreco = normalizarTexto(
    comercialNormalizado?.precoOrigem
    || ofertaEntrada.precoOrigem
    || ofertaEntrada.origemPreco
    || ofertaEntrada.metadata?.precoOrigem
    || ""
  );
  const protecaoRadar = aplicarProtecaoCamposComerciaisRadar({
    oferta,
    metadata,
    comercialNormalizado,
    evento,
    radarMirror: mirrorFonteRadar
  });
  const ofertaProtegida = protecaoRadar.oferta || oferta;
  const linksColetados = coletarLinksIntegridadeComercial({ oferta: ofertaProtegida, ofertaEntrada, metadata });
  const ocorrenciasRadar = ocorrenciasRadarComerciais({
    evento,
    metadata,
    ofertaEntrada,
    marketplace: ofertaProtegida.marketplace || oferta.marketplace || ofertaEntrada.marketplace || ""
  });
  const guardaRadar = aplicarGuardaOcorrenciasRadar(linksColetados, ocorrenciasRadar);
  const linksComerciais = guardaRadar.linksComerciais;
  const integridadeComercial = {
    versao: "v1",
    precoValidado: precoConfiavel ? {
      valor: precoAtual,
      origem: origemPreco || "comercial_normalizado",
      confiavel: true
    } : null,
    linksComerciais,
    guardaRadar: {
      aplicada: guardaRadar.aplicada,
      totalOcorrenciasRadar: ocorrenciasRadar.length,
      totalLinksEntrada: linksColetados.length,
      totalLinksRenderizaveis: linksComerciais.filter(item => item.renderizavel === true).length,
      totalDescartados: guardaRadar.descartados.length,
      evidenciasProtegidas: protecaoRadar.evidencia,
      protecaoCamposRadar: protecaoRadar.aplicada === true
    },
    linksDescartadosRadar: guardaRadar.descartados,
    aplicouMudancasOperacionais: false
  };
  const ofertaCorrigida = precoExistente === null && precoConfiavel
    ? { ...ofertaProtegida, preco: precoAtual }
    : ofertaProtegida;
  const metadataCorrigido = {
    ...metadata,
    integridadeComercial,
    ...(guardaRadar.aplicada ? { linksComerciais } : (linksComerciais.length ? { linksComerciais } : {}))
  };

  return { oferta: ofertaCorrigida, metadata: metadataCorrigido, integridadeComercial };
}

function emitirLogsEspelhoComercialV24(resultado = {}, contexto = {}) {
  if (!resultado.ok || !resultado.espelhoComercial) return;
  const resumo = resumoEspelhoComercialLog(resultado, contexto);
  console.log(resumo.confiavel ? "[OFC-V2.4-ESPELHO-COMERCIAL-CRIADO]" : "[OFC-V2.4-ESPELHO-COMERCIAL-INCOMPLETO]", JSON.stringify(resumo));
  if (resultado.imagemComercial) {
    console.log("[OFC-V2.4-IMAGEM-COMERCIAL-SELECIONADA]", JSON.stringify({
      workspaceId: resumo.workspaceId,
      marketplace: resumo.marketplace,
      ofertaId: resumo.ofertaId,
      jobId: resumo.jobId,
      imagemOrigem: resultado.imagemComercial.origemSelecionada || "",
      imagemLimpa: resultado.imagemComercial.imagemLimpa === true,
      imagemOficial: resultado.imagemComercial.imagemOficial === true,
      possuiMarcaFonte: resultado.imagemComercial.possuiMarcaFonte === true,
      motivoSelecao: resultado.imagemComercial.motivoSelecao || "",
      aplicouMudancasOperacionais: false
    }));
  }
  if (resultado.templateEspelhoShadow) {
    console.log("[OFC-V2.4-TEMPLATE-ESPELHO-SHADOW]", JSON.stringify({
      workspaceId: resumo.workspaceId,
      marketplace: resumo.marketplace,
      ofertaId: resumo.ofertaId,
      jobId: resumo.jobId,
      ok: resultado.templateEspelhoShadow.ok === true,
      linhas: resultado.templateEspelhoShadow.linhas || 0,
      aplicouMudancasOperacionais: false
    }));
  }
}

function normalizarMarketplaceMemoria(valor = "") {
  const marketplace = normalizarTexto(valor).toLowerCase().replace(/[\s_-]+/g, "");
  if (marketplace === "ml" || marketplace.includes("mercadolivre")) return "mercadolivre";
  if (marketplace.includes("amazon")) return "amazon";
  if (marketplace.includes("shopee")) return "shopee";
  if (marketplace.includes("aliexpress")) return "aliexpress";
  if (marketplace.includes("kabum")) return "kabum";
  if (marketplace.includes("awin")) return "awin";
  if (marketplace.includes("magalu") || marketplace.includes("magazineluiza")) return "magalu";
  return marketplace;
}

function imagemValidaParaPublicacao(valor = "") {
  const validacao = imagemUrlValidaUniversal(valor);
  return validacao.ok === true && !imagemUrlEfemeraUniversal(validacao.url || valor);
}

function avaliarGateQualidadeAliExpressImagem(oferta = {}, metadata = {}) {
  const marketplace = normalizarMarketplaceMemoria(oferta.marketplace || metadata.marketplace || "");
  if (marketplace !== "aliexpress") {
    return { retida: false, motivo: "" };
  }

  if (imagemValidaParaPublicacao(oferta.imagem || metadata.imagem || "")) {
    return { retida: false, motivo: "" };
  }

  return {
    retida: true,
    status: "retida_v2",
    motivo: "aliexpress_imagem_ausente",
    reprocessavel: true
  };
}

// Reuse the resolved product identity for captured titles; a listing does not
// need to be converted to a catalog or obtain a second official title.
function selecaoTituloCapturadoMercadoLivre(valor = "") {
  if (!urlDaFonteTecnica(valor, "mercadolivre")) return null;
  const catalogId = urlCatalogoTecnicoMercadoLivre(valor);
  if (catalogId) return { url: valor, catalogId, listingId: "" };
  try {
    const catalogo = urlCatalogo(valor) || urlSelecaoMlbu(valor);
    if (catalogo) return catalogo;
    const url = new URL(valor);
    const id = url.pathname.match(/(?:^|\/)MLB-?(\d{6,})(?:-|\/|$)/i)?.[1];
    if (!id || url.searchParams.has("variation_id") || url.searchParams.has("variation")) return null;
    return { url: valor, catalogId: "", listingId: `MLB${id}` };
  } catch (_) { return null; }
}

function validarCapturaFactualMercadoLivre(oferta = {}, metadata = {}, job = null) {
  const prova = objetoSeguro(metadata.tituloCapturadoAncorado);
  const identidade = objetoSeguro(metadata.identidadeCanonicaMl);
  let selecao;
  selecao = selecaoTituloCapturadoMercadoLivre(prova.urlTecnica);
  const radar = objetoSeguro(metadata.resolucaoRadar);
  const transporte = objetoSeguro(radar.provaTransporteShowProduct);
  const origemConfere = metadata.transporteTecnicoMl?.linkOriginalRadar === prova.urlOriginal;
  const redirectConfirmado = identidade.transporteRedirectConfirmado === true && origemConfere &&
    radar.ok === true && radar.urlCapturada === prova.urlOriginal && radar.linkOriginalRadar === prova.urlOriginal &&
    radar.urlResolvida === prova.urlTecnica && radar.tipoLinkRadar === "shortlink_meli" &&
    !radar.metodoResolucaoMeli && Number(radar.statusHttp) === 200;
  const ctaConfirmado = identidade.transporteShowProductConfirmado === true && origemConfere &&
    transporte.ok === true && transporte.actionId === "show_product" && transporte.ctaPrincipalUnico === true &&
    transporte.linkResolvidoTecnico === prova.urlTecnica &&
    String(transporte.imagemCandidataAnchor?.eventoId || "") === String(prova.eventoId || "") &&
    transporte.imagemCandidataAnchor?.linkOriginalRadar === prova.urlOriginal;
  const diretaConfirmada = origemConfere && prova.urlOriginal === prova.urlTecnica;
  const transporteConfirmado = identidade.status === "transporte_confirmado" &&
    (diretaConfirmada || redirectConfirmado || ctaConfirmado) && Boolean(identidade.mlbRevalidado) &&
    identidade.mlbProduto === identidade.mlbRevalidado &&
    [selecao?.catalogId, selecao?.listingId].includes(identidade.mlbRevalidado);
  const produtosDaOcorrencia = Array.isArray(metadata.linksClassificados) ? metadata.linksClassificados.filter(item => {
    const papel = normalizarTexto(item?.papelLink || item?.papel || "");
    return papel === "produto" || (["", "desconhecido"].includes(papel) &&
      detectarMarketplaceLink(item?.urlOriginal || item?.url_original || "") === "mercadolivre");
  }) : [];
  const vinculos = produtosDaOcorrencia.filter(item =>
    String(item?.id || item?.ocorrenciaId || "") === String(prova.ocorrenciaId || "") &&
    normalizarTexto(item?.urlOriginal || item?.url_original || "") === prova.urlOriginal);
  return prova.versao === 1 && prova.validacao === "captura_factual_vinculada" &&
    Boolean(prova.jobId && prova.eventoId && prova.workspaceId && prova.ocorrenciaId) &&
    String(prova.jobId) === String(metadata.jobId || "") &&
    String(prova.eventoId) === String(metadata.eventoId || "") &&
    String(prova.workspaceId) === String(metadata.clienteId || "") && vinculos.length === 1 &&
    produtosDaOcorrencia.length === 1 &&
    !identidadeMlTemConflitoComTitulo(identidade) &&
    (!job || (String(prova.jobId) === String(job.id || "") &&
      String(prova.eventoId) === String(job.evento_id || "") &&
      String(prova.workspaceId) === String(job.cliente_id || ""))) &&
    metadata.aguardaTituloMl === false &&
    prova.urlOriginal === normalizarTexto(metadata.linkOriginalEngine || "") &&
    prova.urlOriginal === normalizarTexto(oferta.linkOriginal || "") &&
    prova.urlTecnica === normalizarTexto(metadata.linkExpandidoEngine || "") &&
    prova.urlTecnica === normalizarTexto(oferta.linkExpandido || "") &&
    prova.titulo === normalizarTexto(oferta.titulo || oferta.nome || "") &&
    !prova.variationId && !metadata.produto?.variationId && !metadata.produto?.variantId &&
    !identidade.variationId && Boolean(selecao) && !selecao.pageMlbu &&
    selecao.catalogId === prova.catalogId && selecao.listingId === prova.listingId &&
    ((identidade.status === "consistente" && identidade.mlbForteConfirmado === true && Boolean(prova.listingId) &&
      identidade.mlbProduto === prova.listingId && identidade.mlbRevalidado === prova.listingId) || transporteConfirmado) &&
    identidade.urlOriginal === prova.urlOriginal &&
    identidade.urlCanonicaRevalidada === prova.urlTecnica &&
    [oferta.produtoId, oferta.produtoIdDetectado, metadata.produto?.produtoId,
      metadata.produto?.produtoIdDetectado, metadata.produto?.itemId].filter(Boolean).every(id =>
        [selecao.catalogId, selecao.listingId].includes(normalizarTexto(id).toUpperCase().replace(/^MLB-/, "MLB"))) &&
    tituloFactualConfiavelEngine(prova.titulo, "mercadolivre") &&
    tituloComercialUniversalValido(prova.titulo, { marketplace: "mercadolivre" });
}

function avaliarGateIdentidadeMercadoLivre(oferta = {}, metadata = {}, ancoraAtiva = false, job = null) {
  const marketplace = normalizarMarketplaceMemoria(oferta.marketplace || metadata.marketplace || "");
  if (marketplace !== "mercadolivre") {
    return { retida: false, motivo: "" };
  }

  const identidade = objetoSeguro(metadata.identidadeCanonicaMl || metadata.revalidacaoMeliLa);
  const motivoIdentidade = identidade.motivo === "mercadolivre_identidade_nao_confirmada"
    ? "mercadolivre_identidade_nao_confirmada"
    : "mercadolivre_identidade_inconsistente";
  if (
    identidade.status === "inconsistente" ||
    identidade.status === "nao_confirmada" ||
    identidade.motivo === "mercadolivre_identidade_inconsistente" ||
    identidade.motivo === "mercadolivre_identidade_nao_confirmada"
  ) {
    return {
      retida: true,
      status: "retida_v2",
      motivo: motivoIdentidade,
      reprocessavel: true,
      sinais: Array.isArray(identidade.sinais) ? identidade.sinais : [],
      mlbExpandidaPrevia: identidade.mlbExpandidaPrevia || "",
      mlbRevalidado: identidade.mlbRevalidado || "",
      mlbProduto: identidade.mlbProduto || "",
      precoRadar: identidade.precoRadar ?? null,
      precoImportador: identidade.precoImportador ?? null,
      tituloSimilaridade: identidade.tituloSimilaridade ?? null
    };
  }

  const provaTitulo = objetoSeguro(metadata.provaTituloTecnicoValidada);
  const provaOficialCorrespondente = provaTitulo.validacao === "confirmada_pelo_importador" &&
    provaTitulo.marketplace === "mercadolivre" &&
    normalizarTexto(provaTitulo.produto?.produtoIdCanonico || "").toUpperCase() ===
      normalizarTexto(identidade.mlbRevalidado || identidade.mlbProduto || "").toUpperCase() &&
    tituloFactualConfiavelEngine(provaTitulo.titulo?.valor || "", "mercadolivre");
  const tituloFactualAncorado = validarCapturaFactualMercadoLivre(oferta, metadata, job);
  const capturaMlUsadaComoFallback = metadata.fallbackMercadoLivreRadar === true ||
    metadata.fallbackMercadoLivreClonador === true;
  const identidadeMlForte = identidade.status === "consistente" && identidade.mlbForteConfirmado === true &&
    /^MLB\d+$/i.test(normalizarTexto(identidade.mlbRevalidado || identidade.mlbProduto || ""));
  if (capturaMlUsadaComoFallback && !provaOficialCorrespondente && !identidadeMlForte && !tituloFactualAncorado) {
    return { retida: true, status: "retida_v2", motivo: "mercadolivre_identidade_nao_confirmada", reprocessavel: true };
  }
  let catalogo = false;
  if (ancoraAtiva) try {
    catalogo = Boolean(urlCatalogo(identidade.urlCanonicaRevalidada) || urlSelecaoMlbu(oferta.linkExpandido));
  } catch (_) { catalogo = true; }
  if (catalogo && !provaOficialCorrespondente && !tituloFactualAncorado) {
    return { retida: true, status: "retida_v2", motivo: "mercadolivre_titulo_tecnico_nao_confirmado", reprocessavel: true };
  }
  if (identidade.status === "consistente" && identidade.mlbForteConfirmado === true &&
      metadata.fallbackMercadoLivreRadar !== true && metadata.fallbackMercadoLivreClonador !== true &&
      !provaOficialCorrespondente && !tituloFactualAncorado) {
    return {
      retida: true,
      status: "retida_v2",
      motivo: "mercadolivre_titulo_tecnico_nao_confirmado",
      reprocessavel: true,
      sinais: ["prova_titulo_tecnico_nao_propagada"]
    };
  }

  if (!tituloComercialUniversalValido(oferta.titulo || oferta.nome || "", { marketplace })) {
    return {
      retida: true,
      status: "retida_v2",
      motivo: "mercadolivre_titulo_tecnico_nao_confirmado",
      reprocessavel: true,
      sinais: []
    };
  }

  return { retida: false, motivo: "" };
}

function mapearOfertaMemoria(row = {}) {
  const inteligenciaV2 = row?.metadata?.inteligenciaUniversalV2 && typeof row.metadata.inteligenciaUniversalV2 === "object"
    ? row.metadata.inteligenciaUniversalV2
    : {};
  const oferta = {
    id: row.id,
    clienteId: row.cliente_id || "",
    marketplace: row.marketplace || "",
    titulo: row.titulo || "",
    tituloNormalizado: row.titulo_normalizado || "",
    preco: row.preco,
    precoAtual: row.preco,
    precoOriginal: row.preco_original,
    cupom: row.cupom || "",
    cupomTipo: row.tipo_cupom || "",
    tipoCupom: row.tipo_cupom || "",
    beneficioTexto: row.beneficio_extra || row.metadata?.beneficioTexto || row.metadata?.beneficioExtra || "",
    beneficioExtra: row.beneficio_extra || row.metadata?.beneficioExtra || "",
    linkOriginal: row.link_original || "",
    linkExpandido: row.link_expandido || "",
    linkAfiliado: row.link_afiliado || "",
    categoria: row.categoria || "",
    score: row.score,
    prioridade: row.prioridade,
    valorEfetivo: inteligenciaV2.valorEfetivo ?? null,
    valorEfetivoCentavos: inteligenciaV2.valorEfetivoCentavos ?? null,
    valorEfetivoOrigem: inteligenciaV2.valorEfetivoOrigem || "",
    valorEfetivoDetalhes: inteligenciaV2.valorEfetivoDetalhes || {},
    status: row.status || "",
    capturadaEm: row.capturada_em || row.criada_em || "",
    criadaEm: row.memoria_em || row.criada_em || "",
    metadata: row.metadata || {}
  };

  const identidade = detectarIdentidadeProdutoUniversal(oferta);
  return {
    ...oferta,
    produtoIdDetectado: identidade.produtoIdDetectado,
    tipoIdentidade: identidade.tipoIdentidade
  };
}

async function buscarMemoriaAnterioresEngine(oferta = {}, job = {}) {
  const clienteId = normalizarTexto(job.cliente_id || job.clienteId || "");
  const marketplace = normalizarMarketplaceMemoria(oferta.marketplace || job.marketplace || job.marketplace_detectado || "");
  const identidadeAtual = detectarIdentidadeProdutoUniversal(oferta);
  const usarMetadata = await engineOfertasTemMetadata();
  const campoMetadata = usarMetadata ? "o.metadata" : "'{}'::jsonb AS metadata";

  if (!clienteId || !marketplace) {
    console.log("[ENGINE-V2-MEMORIA]", JSON.stringify({
      jobId: job.id,
      clienteId,
      marketplace,
      memoriaDisponivel: false,
      memoria: "sem_historico",
      totalMemoriaCandidatos: 0,
      totalMemoriaAnteriores: 0,
      motivoMemoria: !clienteId ? "cliente_id_ausente" : "marketplace_ausente",
      produtoIdDetectado: identidadeAtual.produtoIdDetectado
    }));
    return {
      memoriaDisponivel: false,
      memoria: [],
      motivo: !clienteId ? "cliente_id_ausente" : "marketplace_ausente"
    };
  }

  const medirConsultaMemoria = criarMedidorEngineMemoryStage("engine_v2_memoria_consulta", {
    jobId: job.id || null,
    marketplace
  });
  const resultado = await queryEngine(
    `SELECT o.id, o.marketplace, o.titulo, o.titulo_normalizado,
            o.preco, o.preco_original, o.cupom, o.tipo_cupom,
            o.beneficio_extra, o.link_original, o.link_expandido,
            o.link_afiliado, o.categoria, o.score, o.prioridade,
            ${campoMetadata}, o.status, o.capturada_em, o.criada_em,
            COALESCE(publicacao.publicada_em, o.criada_em) AS memoria_em,
            j.cliente_id
       FROM engine_ofertas o
       JOIN engine_jobs_cliente j ON j.oferta_id = o.id
       LEFT JOIN LATERAL (
         SELECT MAX(p.criado_em) AS publicada_em
           FROM engine_processamentos p
          WHERE p.job_id = j.id
            AND p.etapa = 'distribuicao_final'
            AND p.status = 'ok'
            AND p.motivo = 'adicionada_fila'
       ) publicacao ON TRUE
      WHERE j.cliente_id = $1
        AND o.status = 'fila'
        AND CASE
              WHEN LOWER(REGEXP_REPLACE(COALESCE(o.marketplace, ''), '[[:space:]_-]+', '', 'g')) IN ('ml', 'mercadolivre') THEN 'mercadolivre'
              WHEN LOWER(REGEXP_REPLACE(COALESCE(o.marketplace, ''), '[[:space:]_-]+', '', 'g')) LIKE '%amazon%' THEN 'amazon'
              WHEN LOWER(REGEXP_REPLACE(COALESCE(o.marketplace, ''), '[[:space:]_-]+', '', 'g')) LIKE '%shopee%' THEN 'shopee'
              WHEN LOWER(REGEXP_REPLACE(COALESCE(o.marketplace, ''), '[[:space:]_-]+', '', 'g')) LIKE '%aliexpress%' THEN 'aliexpress'
              WHEN LOWER(REGEXP_REPLACE(COALESCE(o.marketplace, ''), '[[:space:]_-]+', '', 'g')) LIKE '%kabum%' THEN 'kabum'
              WHEN LOWER(REGEXP_REPLACE(COALESCE(o.marketplace, ''), '[[:space:]_-]+', '', 'g')) LIKE '%awin%' THEN 'awin'
              ELSE LOWER(REGEXP_REPLACE(COALESCE(o.marketplace, ''), '[[:space:]_-]+', '', 'g'))
            END = $2
        AND ($3::bigint IS NULL OR o.id <> $3::bigint)
        AND COALESCE(publicacao.publicada_em, o.criada_em) >= NOW() - INTERVAL '30 days'
      ORDER BY COALESCE(publicacao.publicada_em, o.criada_em) DESC NULLS LAST, o.id DESC
      LIMIT 300`,
    [clienteId, marketplace, job.oferta_id || null]
  );
  const rowsMemoriaBruta = resultado.ok && Array.isArray(resultado.resultado?.rows)
    ? resultado.resultado.rows
    : [];
  const bytesMemoriaHistorica = medirBytesJsonSeguro(rowsMemoriaBruta, {
    permitirSerializar: true,
    maxItens: 300
  });
  medirConsultaMemoria.fim({
    ok: resultado.ok === true,
    rowsMemoriaV2PorJob: rowsMemoriaBruta.length,
    bytesMemoriaHistorica
  });

  if (!resultado.ok) {
    console.log("[ENGINE-V2-MEMORIA-ERRO]", JSON.stringify({
      jobId: job.id,
      clienteId,
      marketplace,
      memoriaDisponivel: false,
      motivo: resultado.motivo || "query_falhou",
      erro: resultado.erro || ""
    }));
    return {
      memoriaDisponivel: false,
      memoria: [],
      motivo: "erro_consulta_memoria"
    };
  }

  const medirMapeamentoMemoria = criarMedidorEngineMemoryStage("engine_v2_memoria_mapear_rows", {
    jobId: job.id || null,
    marketplace,
    rowsMemoriaV2PorJob: rowsMemoriaBruta.length,
    bytesMemoriaHistorica
  });
  const memoria = rowsMemoriaBruta.map(mapearOfertaMemoria);
  medirMapeamentoMemoria.fim({
    ok: true,
    rowsMemoriaV2PorJob: memoria.length
  });
  console.log("[ENGINE-V2-MEMORIA]", JSON.stringify({
    jobId: job.id,
    clienteId,
    marketplace,
    memoriaDisponivel: true,
    memoria: memoria.length ? "historico_carregado" : "sem_historico",
    totalMemoriaCandidatos: memoria.length,
    totalMemoriaAnteriores: memoria.length,
    motivoMemoria: memoria.length ? "historico_operacional_fila_30d" : "sem_historico_operacional_fila_30d",
    produtoIdDetectado: identidadeAtual.produtoIdDetectado,
    tipoIdentidade: identidadeAtual.tipoIdentidade,
    metadataDisponivel: usarMetadata,
    dataMemoriaOrigem: "engine_processamentos.distribuicao_final; fallback engine_ofertas.criada_em",
    ofertaAtualIdExcluida: job.oferta_id || null
  }));

  return {
    memoriaDisponivel: true,
    memoria,
    motivo: memoria.length ? "historico_operacional_fila_30d" : "sem_historico_operacional_fila_30d"
  };
}

function resolverPrioridadeCupomImporter(oferta = {}, prioridadeV2 = 0) {
  return resolverPrioridadeFinalCupom(
    oferta,
    prioridadeV2,
    [oferta.prioridade, oferta.prioridadeEnvio, oferta.prioridadeFila]
  );
}

async function aplicarSombraInteligenciaUniversalV2(oferta = {}, ofertaEntrada = {}, job = {}, contextoExecucao = null) {
  try {
    let consultaMemoriaPromise = contextoExecucao?.consultaMemoriaHistoricaPromise;
    if (!consultaMemoriaPromise) {
      consultaMemoriaPromise = buscarMemoriaAnterioresEngine(oferta, job);
      if (contextoExecucao && typeof contextoExecucao === "object") {
        contextoExecucao.consultaMemoriaHistoricaPromise = consultaMemoriaPromise;
      }
    }
    const consultaMemoria = await consultaMemoriaPromise;
    const memoriaCandidatos = Array.isArray(consultaMemoria.memoria) ? consultaMemoria.memoria : [];
    const produtoMetadata = objetoSeguro(ofertaEntrada?.metadata?.produto);
    const resultadoV2 = avaliarOfertaUniversal({
      clienteId: job.cliente_id || job.clienteId || "",
      titulo: oferta.titulo,
      marketplace: oferta.marketplace,
      precoAtual: oferta.preco,
      preco: oferta.preco,
      precoOriginal: oferta.precoOriginal,
      precoAntigo: oferta.precoOriginal,
      cupom: oferta.cupom,
      cupomTipo: oferta.cupomTipo,
      tipoCupom: oferta.cupomTipo,
      valorCupom: ofertaEntrada.valorCupom || ofertaEntrada.cupomValor || produtoMetadata.valorCupom || produtoMetadata.cupomValor || "",
      percentualCupom: ofertaEntrada.percentualCupom || ofertaEntrada.cupomPercentual || produtoMetadata.percentualCupom || produtoMetadata.cupomPercentual || "",
      precoPix: ofertaEntrada.precoPix || produtoMetadata.precoPix || "",
      descontoPix: ofertaEntrada.descontoPix || produtoMetadata.descontoPix || "",
      beneficioTexto: ofertaEntrada.beneficioTexto || ofertaEntrada.beneficioExtra || ofertaEntrada.avisoCupom || "",
      beneficioExtra: ofertaEntrada.beneficioExtra || "",
      avisoCupom: ofertaEntrada.avisoCupom || "",
      parcelamento: ofertaEntrada.parcelamento || "",
      freteGratis: ofertaEntrada.freteGratis === true,
      freteValor: ofertaEntrada.freteValor || ofertaEntrada.valorFrete || produtoMetadata.freteValor || produtoMetadata.valorFrete || "",
      cashback: ofertaEntrada.cashback || "",
      cashbackValor: ofertaEntrada.cashbackValor || produtoMetadata.cashbackValor || "",
      cashbackPercentual: ofertaEntrada.cashbackPercentual || produtoMetadata.cashbackPercentual || "",
      beneficios: Array.isArray(ofertaEntrada.beneficios)
        ? ofertaEntrada.beneficios
        : (Array.isArray(produtoMetadata.beneficios) ? produtoMetadata.beneficios : []),
      metadata: ofertaEntrada.metadata || {},
      imagem: oferta.imagem,
      shopId: oferta.shopId || produtoMetadata.shopId || "",
      itemId: oferta.itemId || produtoMetadata.itemId || "",
      produtoIdDetectado: oferta.produtoIdDetectado || produtoMetadata.produtoId || "",
      linkOriginal: oferta.linkOriginal,
      linkExpandido: oferta.linkExpandido,
      linkAfiliado: oferta.linkAfiliado,
      categoria: oferta.categoria,
      descricao: ofertaEntrada.descricao || produtoMetadata.descricao || "",
      atributos: ofertaEntrada.atributos || produtoMetadata.atributos,
      score: oferta.score,
      origem: "engine_importer"
    }, {
      clienteId: job.cliente_id || job.clienteId || "",
      origem: "engine_importer",
      exigirLinkAfiliado: true,
      ...(oferta.categoriaOficialAncorada ? { categoriaOficialComprovada: oferta.categoriaOficialAncorada } : {}),
      memoriaAnteriores: memoriaCandidatos,
      memoriaDisponivel: consultaMemoria.memoriaDisponivel === true,
      memoriaMotivoIndisponivel: consultaMemoria.motivo || ""
    });

    const scoreCalculadoV2 = normalizarNumero(resultadoV2.score?.score ?? resultadoV2.score);
    const prioridadeCalculadaV2 = normalizarNumero(resultadoV2.prioridade);
    const scoreV2 = scoreCalculadoV2 ?? prioridadeCalculadaV2 ?? 0;
    const prioridadeV2 = prioridadeCalculadaV2 ?? scoreV2;
    const resultadoPrioridadeCupom = resolverPrioridadeCupomImporter(oferta, prioridadeV2);
    const prioridadeFinal = resultadoPrioridadeCupom.prioridadeFinal;
    const ofertaUniversal = resultadoV2.ofertaUniversal || {};
    const memoriaV2 = resultadoV2.memoria || {};
    const routingMetadata = resultadoV2.intelligenceV1Shadow?.metadata || null;
    const routingBridge = resultadoV2.intelligenceV1Shadow?.applied === true
      ? buildRoutingBridge(resultadoV2.intelligenceV1Shadow.metadata)
      : null;
    const routingBridgeValidation = routingBridge ? validateRoutingBridge(routingBridge) : null;
    observeMetadataBoundary("builder", {
      present: Boolean(routingBridge),
      valid: routingBridgeValidation?.valid === true,
      reasons: routingBridgeValidation
        ? reasonClassesFromValidationErrors(routingBridgeValidation.errors)
        : (routingMetadata ? metadataContractReasonClasses(routingMetadata) : ["envelope_missing"]),
      outcome: routingBridge ? "built" : "dropped"
    });
    const valorEfetivoDetalhes = objetoSeguro(resultadoV2.valorEfetivoDetalhes);
    const totalMemoriaCandidatos = memoriaCandidatos.length;
    const coerenciaPreco = validarCoerenciaPreco({
      ...oferta,
      precoAtual: oferta.preco,
      preco: oferta.preco,
      precoOriginal: oferta.precoOriginal,
      valorCupom: ofertaEntrada.valorCupom || ofertaEntrada.cupomValor || produtoMetadata.valorCupom || produtoMetadata.cupomValor || "",
      percentualCupom: ofertaEntrada.percentualCupom || ofertaEntrada.cupomPercentual || produtoMetadata.percentualCupom || produtoMetadata.cupomPercentual || "",
      cupomTipo: oferta.cupomTipo || ofertaEntrada.cupomTipo || ofertaEntrada.tipoCupom || produtoMetadata.cupomTipo || produtoMetadata.tipoCupom || ""
    }, {
      ofertaEntrada,
      job
    });
    const statusFinalV2 = coerenciaPreco.bloquear ? "retida" : (resultadoV2.status || "");
    const motivoFinalV2 = coerenciaPreco.bloquear ? coerenciaPreco.motivo : (resultadoV2.motivo || "");
    const okFinalV2 = resultadoV2.ok === true && coerenciaPreco.bloquear !== true;

    if (coerenciaPreco.bloquear) {
      console.log("[PRECO-COERENCIA]", JSON.stringify({
        jobId: job.id,
        clienteId: job.cliente_id || job.clienteId || "",
        marketplace: oferta.marketplace || "",
        classificacao: coerenciaPreco.classificacao,
        motivo: coerenciaPreco.motivo,
        precoAtual: coerenciaPreco.precoAtual,
        precoOriginal: coerenciaPreco.precoOriginal,
        radarPrecoAtual: coerenciaPreco.radarPrecoAtual,
        importadorPrecoAtual: coerenciaPreco.importadorPrecoAtual,
        cupomConfirmado: coerenciaPreco.cupomConfirmado === true
      }));
    }

    console.log("[V2-MEMORIA-DECISAO]", JSON.stringify({
      clienteId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || "",
      produtoIdDetectado: memoriaV2.produtoIdDetectado || "",
      memoriaDisponivel: memoriaV2.memoriaDisponivel === true,
      totalMemoriaCandidatos,
      totalMemoriaCompativeis: memoriaV2.totalMemoriaCompativeis || 0,
      totalMemoriaJanela2h: memoriaV2.totalMemoriaJanela2h || 0,
      valorEfetivoAtual: memoriaV2.valorEfetivoAtual ?? null,
      menorValorEfetivoJanela: memoriaV2.menorValorEfetivoJanela ?? null,
      memoriaOficialStatus: memoriaV2.memoriaOficialStatus || "neutra",
      memoriaOficialMotivo: memoriaV2.memoriaOficialMotivo || "",
      memoriaOficialShadowStatus: memoriaV2.memoriaOficialShadowStatus || "neutra",
      memoriaOficialShadowMotivo: memoriaV2.memoriaOficialShadowMotivo || "",
      motivoMemoria: memoriaV2.motivoMemoria || memoriaV2.motivo || "",
      repeticaoIdentica: memoriaV2.repeticaoIdentica === true,
      historicoCompativelSemMelhoria: memoriaV2.historicoCompativelSemMelhoria === true,
      precoCaiu: memoriaV2.precoCaiu === true,
      cupomNovo: memoriaV2.cupomNovo === true,
      beneficioMelhorou: memoriaV2.beneficioMelhorou === true,
      valorEfetivo: resultadoV2.valorEfetivo ?? null,
      valorEfetivoOrigem: resultadoV2.valorEfetivoOrigem || "",
      valorEfetivoComprovado: valorEfetivoDetalhes.comprovado === true,
      score: scoreV2,
      prioridade: prioridadeV2,
      status: statusFinalV2,
      motivoDecisao: motivoFinalV2
    }));

    return {
      ok: okFinalV2,
      oferta: {
        ...oferta,
        // Somente famílias funcionais homologadas: a categoria diagnosticada
        // deve chegar ao objeto persistido/roteado, sem promover laboratório.
        ...(!oferta.categoriaOficialAncorada && (resultadoV2.logs || []).some(log =>
          log.etapa === "categoria" && log.correcaoFuncionalHomologada === true)
          ? { categoria: resultadoV2.categoria } : {}),
        score: scoreV2 !== null ? scoreV2 : oferta.score,
        prioridade: prioridadeFinal
      },
      metadata: {
        ...(routingBridge ? { intelligenceV1Routing: routingBridge } : {}),
        inteligenciaUniversalV2: {
          modo: "oficial",
          ok: okFinalV2,
          status: statusFinalV2,
          motivo: motivoFinalV2,
          motivoDecisao: motivoFinalV2,
          score: scoreV2,
          prioridade: prioridadeFinal,
          prioridadeDecisaoV2: prioridadeV2,
          prioridadeFinal,
          prioridadeMinimaCupom: resultadoPrioridadeCupom.prioridadeMinimaCupom,
          prioridadeAnterior: resultadoPrioridadeCupom.prioridadeAnterior,
          pisoPrioridadeCupomAplicado: resultadoPrioridadeCupom.pisoAplicado,
          categoria: resultadoV2.categoria || "",
          valorEfetivo: resultadoV2.valorEfetivo ?? null,
          valorEfetivoCentavos: resultadoV2.valorEfetivoCentavos ?? null,
          valorEfetivoOrigem: resultadoV2.valorEfetivoOrigem || "",
          valorEfetivoComprovado: valorEfetivoDetalhes.comprovado === true,
          valorEfetivoDetalhes,
          precoCoerencia: coerenciaPreco,
          memoria: memoriaV2,
          memoriaDisponivel: memoriaV2.memoriaDisponivel === true,
          destino: resultadoV2.destino || {},
          templateInput: resultadoV2.templateInput || {},
          totalMemoriaCandidatos,
          totalMemoriaAnteriores: totalMemoriaCandidatos,
          totalMemoriaCompativeis: memoriaV2.totalMemoriaCompativeis || 0,
          totalMemoriaJanela2h: memoriaV2.totalMemoriaJanela2h || 0,
          valorEfetivoAtual: memoriaV2.valorEfetivoAtual ?? null,
          menorValorEfetivoJanela: memoriaV2.menorValorEfetivoJanela ?? null,
          memoriaOficialStatus: memoriaV2.memoriaOficialStatus || "neutra",
          memoriaOficialMotivo: memoriaV2.memoriaOficialMotivo || "",
          memoriaOficial: {
            disponivel: memoriaV2.memoriaDisponivel === true,
            status: memoriaV2.memoriaOficialStatus || "neutra",
            motivo: memoriaV2.memoriaOficialMotivo || "",
            totalCandidatos: totalMemoriaCandidatos,
            totalCompativeis: memoriaV2.totalMemoriaCompativeis || 0,
            totalJanela2h: memoriaV2.totalMemoriaJanela2h || 0,
            valorEfetivoAtual: memoriaV2.valorEfetivoAtual ?? null,
            menorValorEfetivoJanela: memoriaV2.menorValorEfetivoJanela ?? null
          },
          memoriaOficialShadowStatus: memoriaV2.memoriaOficialShadowStatus || "neutra",
          memoriaOficialShadowMotivo: memoriaV2.memoriaOficialShadowMotivo || "",
          motivoMemoria: memoriaV2.motivoMemoria || memoriaV2.motivo || "",
          produtoIdDetectado: memoriaV2.produtoIdDetectado || "",
          precoCaiu: memoriaV2.precoCaiu === true,
          cupomNovo: memoriaV2.cupomNovo === true,
          beneficioMelhorou: memoriaV2.beneficioMelhorou === true,
          repeticaoIdentica: memoriaV2.repeticaoIdentica === true,
          historicoCompativelSemMelhoria: memoriaV2.historicoCompativelSemMelhoria === true,
          comparativo: {
            precoAntes: oferta.preco,
            precoDepois: ofertaUniversal.precoAtual ?? oferta.preco,
            cupomAntes: oferta.cupom || "",
            cupomDepois: ofertaUniversal.cupom || "",
            categoriaAntes: oferta.categoria || "",
            categoriaDepois: resultadoV2.categoria || ofertaUniversal.categoria || "",
            scoreAntes: oferta.score ?? null,
            scoreDepois: scoreV2
          },
          logs: resultadoV2.logs || []
        }
      }
    };
  } catch (err) {
    console.log("[ENGINE-V2-ERRO]", JSON.stringify({
      jobId: job.id,
      clienteId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || "",
      erro: err.message
    }));

    return {
      ok: false,
      oferta: { ...oferta, prioridade: 0 },
      metadata: {
        inteligenciaUniversalV2: {
          modo: "oficial",
          ok: false,
          status: "retida",
          motivo: "erro_avaliacao_v2",
          motivoDecisao: "erro_avaliacao_v2",
          memoriaDisponivel: false,
          memoriaOficialStatus: "indisponivel",
          memoriaOficialMotivo: "erro_avaliacao_v2",
          memoriaOficial: {
            disponivel: false,
            status: "indisponivel",
            motivo: "erro_avaliacao_v2",
            totalCandidatos: 0,
            totalCompativeis: 0,
            totalJanela2h: 0,
            valorEfetivoAtual: null,
            menorValorEfetivoJanela: null
          },
          valorEfetivo: null,
          valorEfetivoOrigem: "erro_avaliacao_v2",
          valorEfetivoComprovado: false,
          valorEfetivoDetalhes: { comprovado: false },
          erro: err.message
        }
      }
    };
  }
}

async function enriquecerTituloMlPorOcorrencia({ job, evento, link, oferta, deps, agoraMs = Date.now() }) {
  const metadata = oferta.metadata || {};
  const workAtivoParaWorkspace = ancoraMlAtiva({ clienteId: job.cliente_id || job.clienteId, deps });
  if (metadata.adapter !== "mercadolivre" ||
      validarProvaTituloTecnico(oferta, metadata.produto, job, true)) return null;
  const ancora = vincularOcorrenciaProduto({ job, evento, link, marketplace: "mercadolivre", urlOriginal: metadata.linkOriginalEngine });
  if (!ancora || !Array.isArray(deps.linksEventoPersistidos) ||
      deps.linksEventoPersistidos.filter(item => item.url_original === ancora.urlOriginal).length !== 1 ||
      !deps.linksEventoPersistidos.some(item => item === link && String(item.evento_id) === ancora.eventoId) ||
      !verificarCapturaIngressReal(evento.capturado_em).ok) return null;
  const frescorCaptura = avaliarFrescorPreImporter({ ...job, evento_capturado_em: evento.capturado_em }, { agoraMs });
  const mirrorTituloCaptura = objetoSeguro(objetoSeguro(evento.metadata).radarMirror || metadata.radarMirror);
  const tituloCapturaOriginal = normalizarTexto(metadata.tituloCaptura?.valor ||
    mirrorTituloCaptura.produto?.tituloCapturado || oferta.titulo || oferta.nome || "");
  const tituloCapturado = limparTituloCapturadoMercadoLivre(tituloCapturaOriginal, evento.texto_original || evento.textoOriginal || "");
  const identidadeCaptura = objetoSeguro(metadata.identidadeCanonicaMl);
  const selecaoCaptura = selecaoTituloCapturadoMercadoLivre(identidadeCaptura.urlCanonicaRevalidada);
  if (!frescorCaptura.expirada && Date.parse(frescorCaptura.expiraEmComercial) > agoraMs && selecaoCaptura && tituloCapturado &&
      (!metadata.clienteId || String(metadata.clienteId) === ancora.workspaceId) &&
      [oferta.produtoId, oferta.produtoIdDetectado].filter(Boolean).every(id =>
        [selecaoCaptura.catalogId, selecaoCaptura.listingId].includes(normalizarTexto(id).toUpperCase().replace(/^MLB-/, "MLB")))) {
    const candidata = { ...oferta, titulo: tituloCapturado, nome: tituloCapturado,
      produtoId: selecaoCaptura.listingId || selecaoCaptura.catalogId,
      produtoIdDetectado: selecaoCaptura.listingId || selecaoCaptura.catalogId,
      metadata: { ...metadata, clienteId: ancora.workspaceId, aguardaTituloMl: false,
        tituloCaptura: { valor: tituloCapturaOriginal, fonte: "captura_radar" },
        tituloLimpo: { valor: tituloCapturado, fonte: "limpeza_conservadora" },
        tituloCapturadoAncorado: { versao: 1, validacao: "captura_factual_vinculada", ...ancora,
          catalogId: selecaoCaptura.catalogId, listingId: selecaoCaptura.listingId,
          urlTecnica: identidadeCaptura.urlCanonicaRevalidada, variationId: "",
          titulo: tituloCapturado, fonteTitulo: "captura_radar_limpa" } } };
    if (validarCapturaFactualMercadoLivre(candidata, candidata.metadata, job)) {
      return { capturadoAncorado: true, oferta: candidata };
    }
  }
  const linksProdutoOcorrencia = Array.isArray(metadata.linksClassificados)
    ? metadata.linksClassificados.filter(item => {
      const papel = normalizarTexto(item?.papelLink || item?.papel || "").toLowerCase();
      return papel === "produto" || (["", "desconhecido"].includes(papel) &&
        detectarMarketplaceLink(item?.urlOriginal || item?.url_original || "") === "mercadolivre");
    })
    : [];
  const urlsProdutoOcorrencia = new Set(linksProdutoOcorrencia.map(item =>
    normalizarTexto(item?.urlOriginal || item?.url_original || "")).filter(Boolean));
  if (urlsProdutoOcorrencia.size > 1) return null;
  const resolucao = objetoSeguro(metadata.resolucaoProduto || metadata.resolucaoRadar);
  const provaResolver = resolucao.provaTransporteShowProduct;
  const ancoraResolver = provaResolver?.imagemCandidataAnchor;
  const provaResolverDaOcorrencia = provaResolver?.ok === true &&
    provaResolver.actionId === "show_product" && provaResolver.ctaPrincipalUnico === true &&
    provaResolver.linkResolvidoTecnico === oferta.linkExpandido &&
    String(ancoraResolver?.eventoId || "") === ancora.eventoId &&
    ancoraResolver?.linkOriginalRadar === ancora.urlOriginal;
  const diretaMlbu = urlSelecaoMlbu(ancora.urlOriginal);
  const mlbuDaCaptura = diretaMlbu?.url === oferta.linkExpandido ? diretaMlbu : null;
  let selecaoResolver = mlbuDaCaptura;
  if (!selecaoResolver && provaResolverDaOcorrencia) try {
    selecaoResolver = urlCatalogo(provaResolver.linkResolvidoTecnico) || urlSelecaoMlbu(provaResolver.linkResolvidoTecnico);
  } catch (_) {}
  const idsProduto = [metadata.produto?.produtoId, metadata.produto?.produtoIdDetectado, metadata.produto?.itemId]
    .map(id => normalizarTexto(id).toUpperCase()).filter(id => /^MLB\d+$/.test(id));
  if (selecaoResolver && idsProduto.some(id => ![selecaoResolver.catalogId, selecaoResolver.listingId].includes(id))) return null;
  const identidade = metadata.identidadeCanonicaMl?.status ? metadata.identidadeCanonicaMl :
    selecaoResolver ? {
      status: "transporte_confirmado", urlOriginal: ancora.urlOriginal,
      urlCanonicaRevalidada: selecaoResolver.url, mlbProduto: selecaoResolver.listingId,
      mlbRevalidado: selecaoResolver.listingId, transporteShowProductConfirmado: true
    } : {};
  if (!["consistente", "transporte_confirmado"].includes(identidade.status) ||
      identidade.urlOriginal !== ancora.urlOriginal) return null;
  const transporte = metadata.resolucaoRadar?.provaTransporteShowProduct ||
    (provaResolverDaOcorrencia ? provaResolver : null);
  let selecao, direta;
  try {
    selecao = urlCatalogo(identidade.urlCanonicaRevalidada) || urlSelecaoMlbu(identidade.urlCanonicaRevalidada);
    direta = urlCatalogo(ancora.urlOriginal);
  } catch (_) { return null; }
  const redirect = metadata.resolucaoRadar || {};
  const redirectConfirmado = identidade.transporteRedirectConfirmado === true &&
    redirect.ok === true && redirect.urlCapturada === ancora.urlOriginal &&
    redirect.linkOriginalRadar === ancora.urlOriginal && redirect.urlResolvida === selecao?.url &&
    redirect.tipoLinkRadar === "shortlink_meli" && !redirect.metodoResolucaoMeli &&
    Number(redirect.statusHttp) === 200 &&
    metadata.transporteTecnicoMl?.linkOriginalRadar === ancora.urlOriginal;
  const selecaoDiretaMlbu = mlbuDaCaptura && selecao?.url === mlbuDaCaptura.url;
  if (!selecao || !(selecaoDiretaMlbu || (direta ? mesmaSelecaoCatalogo(direta, selecao) :
      (transporte?.ok === true && identidade.transporteShowProductConfirmado === true &&
        transporte.linkResolvidoTecnico === selecao.url &&
        (metadata.transporteTecnicoMl?.linkOriginalRadar === ancora.urlOriginal ||
           provaResolverDaOcorrencia)) || redirectConfirmado))) return null;
  // O CTA seleciona o anúncio em /up. Só a resposta da página comprova o vínculo MLBU/MLB.
  if (selecao.pageMlbu) {
    const idsInformados = [oferta.produtoId, oferta.produtoIdDetectado, metadata.produto?.produtoId,
      metadata.produto?.produtoIdDetectado, metadata.produto?.itemId];
    const idsCompativeis = idsInformados.every(id => !id ||
      [selecao.pageMlbu, selecao.listingId].includes(normalizarTexto(id).toUpperCase().replace(/^MLB-/, "MLB")));
    const ctaConfere = provaResolverDaOcorrencia && selecao.url === provaResolver.linkResolvidoTecnico &&
      resolucao.ok === true && Number(resolucao.statusHttp) === 200 &&
      resolucao.metodoResolucaoMeli === "social_action_links_show_product" &&
      resolucao.urlCapturada === ancora.urlOriginal && resolucao.linkOriginalRadar === ancora.urlOriginal;
    if ((!selecaoDiretaMlbu && !ctaConfere) || oferta.linkOriginal !== ancora.urlOriginal || !idsCompativeis ||
        (metadata.clienteId && String(metadata.clienteId) !== ancora.workspaceId) ||
        (metadata.jobId && String(metadata.jobId) !== ancora.jobId) ||
        (metadata.eventoId && String(metadata.eventoId) !== ancora.eventoId) ||
        (provaResolver?.mlbItem && provaResolver.mlbItem !== selecao.listingId) ||
        identidade.catalogId || (identidade.pageMlbu && identidade.pageMlbu !== selecao.pageMlbu) ||
        (metadata.produto?.pageMlbu && metadata.produto.pageMlbu !== selecao.pageMlbu)) return null;
  }
  if ([identidade.mlbProduto, identidade.mlbRevalidado].some(id =>
      id && ![selecao.catalogId, selecao.listingId].includes(id))) return null;
  const variationId = normalizarTexto(metadata.produto?.variationId || metadata.produto?.variantId ||
    identidade.variationId || selecao.variationId || "");
  if (variationId && !/^\d{1,30}$/.test(variationId)) return null;
  if (selecao.variationId && selecao.variationId !== variationId) return null;
  const frescor = avaliarFrescorPreImporter({ ...job, evento_capturado_em: evento.capturado_em }, { agoraMs });
  const deadline = Date.parse(frescor.expiraEmComercial);
  if (frescor.expirada || !Number.isFinite(deadline) || deadline <= agoraMs) return null;
  if (!workAtivoParaWorkspace) return null;
  if (typeof deps.garantirIdentidadeMercadoLivreLocalWorker !== "function") return null;
  const epoch = epochIngressReal();
  const chave = createHash("sha256").update(JSON.stringify([ancora, selecao.url, variationId, deadline, epoch])).digest("hex");
  const anterior = job.metadata?.localWorkerImageRetry?.vinculo;
  if (anterior && (anterior.chave !== chave || anterior.epoch !== epoch)) return null;
  const pagina = selecao.pageMlbu ? { pageMlbu: selecao.pageMlbu } : { catalogId: selecao.catalogId };
  const pendente = (taskId = anterior?.taskId) => ({ pendente: true,
    vinculo: { ...ancora, chave, epoch, ...(taskId ? { taskId: String(taskId) } : {}), deadline,
      ...pagina, listingId: selecao.listingId, urlTecnica: selecao.url, variationId,
      technicalSlug: createHash("sha256").update(JSON.stringify([selecao.url, variationId, epoch || ""])).digest("hex") + ":" + variationId } });
  let retorno;
  try {
    retorno = await executarOperacaoLocalComTimeout(() => deps.garantirIdentidadeMercadoLivreLocalWorker({
      productId: selecao.listingId, sourceUrl: selecao.url, vinculo: { workspaceId: ancora.workspaceId, chave, variationId, deadline, epoch }, taskId: anterior?.taskId
    }));
  } catch (_) { return pendente(); }
  if (["task_concorrente_nao_localizada", "database_indisponivel"].includes(retorno?.motivo)) return pendente();
  const task = retorno?.task;
  if (retorno?.ok !== true || !task?.id || (anterior?.taskId && String(task.id) !== anterior.taskId)) return null;
  if (["pending", "leased"].includes(task.status)) return pendente(task.id);
  const terminou = Date.parse(task.completedAt);
  const taskCriadaEm = Date.parse(task.createdAt);
  const taskExpiraEm = Date.parse(task.expiresAt);
  if (task.status !== "completed" || !Number.isFinite(terminou) || !Number.isFinite(taskCriadaEm) ||
      !Number.isFinite(taskExpiraEm) || terminou < taskCriadaEm || terminou >= deadline || terminou >= taskExpiraEm || Date.now() >= deadline) return null;
  let resultado;
  try {
    resultado = validarResultadoMlIdentity(task.resultMetadata, { expectedMlb: selecao.listingId,
      sourceUrl: selecao.url, variationId, agoraMs });
  } catch (_) { return null; }
  if (Date.parse(resultado.collectedAt) < taskCriadaEm ||
      Date.parse(resultado.collectedAt) >= deadline) return null;
  if (epoch && Date.parse(resultado.collectedAt) < Date.parse(epoch)) return null;
  const titulo = resultado.tituloOficial;
  if (!tituloComercialUniversalValido(titulo, { marketplace: "mercadolivre" })) return null;
  const prova = montarProvaTituloTecnico({ marketplace: "mercadolivre", job, workspaceId: ancora.workspaceId,
    links: deps.linksEventoPersistidos, linkEscolhido: { link, campo: "url_original" },
    urlOriginal: ancora.urlOriginal, urlCanonica: resultado.canonicalUrl, produtoId: selecao.listingId,
    titulo, fonteTitulo: resultado.origemTitulo });
  if (!prova) return null;
  const provaValidada = { ...prova, validacao: "confirmada_pelo_importador" };
  const tituloOferta = selecao.pageMlbu &&
    (metadata.fallbackMercadoLivreRadar === true || metadata.fallbackMercadoLivreClonador === true) &&
    tituloFactualMercadoLivreValido(tituloCapturado) &&
    tituloFactualConfiavelEngine(tituloCapturado, "mercadolivre") ? tituloCapturado : titulo;
  return { provaValidada, oferta: {
    ...oferta, titulo: tituloOferta, nome: tituloOferta, categoria: "", categoriaProduto: "",
    produtoId: selecao.listingId, produtoIdDetectado: selecao.listingId,
    metadata: { ...metadata, provaTituloTecnico: prova, provaTituloTecnicoValidada: provaValidada,
      identidadeCanonicaMl: { ...identidade, status: "consistente", mlbProduto: selecao.listingId, mlbRevalidado: selecao.listingId,
        mlbForteConfirmado: true, ...pagina, variationId: resultado.variationId },
      produto: { ...metadata.produto, produtoId: selecao.listingId, produtoIdDetectado: selecao.listingId,
        titulo, tituloFactual: titulo, tituloFonteOficial: resultado.origemTitulo } }
  } };
}

function vinculoSeguroParaImagemMlPendente({ job = {}, link = {}, oferta = {}, vinculo = {}, agoraMs = Date.now() } = {}) {
  const metadata = objetoSeguro(oferta.metadata);
  const produto = objetoSeguro(metadata.produto);
  const clienteId = normalizarTexto(job.cliente_id || job.clienteId || "");
  const jobId = String(job.id ?? "");
  const eventoId = String(job.evento_id ?? "");
  const urlOriginal = normalizarTexto(link.url_original || link.urlOriginal || "");
  const variationId = normalizarTexto(produto.variationId || produto.variantId || "");
  const listingId = normalizarTexto(vinculo.listingId || "").toUpperCase();
  const deadline = Number(vinculo.deadline || 0);
  if (normalizarTexto(metadata.adapter).toLowerCase() !== "mercadolivre" ||
      !clienteId || !jobId || !eventoId || !urlOriginal ||
      vinculo.marketplace !== "mercadolivre" || vinculo.workspaceId !== clienteId ||
      vinculo.jobId !== jobId || vinculo.eventoId !== eventoId ||
      vinculo.urlOriginal !== urlOriginal || metadata.linkOriginalEngine !== urlOriginal ||
      !/^MLB\d{6,}$/.test(listingId) || !normalizarTexto(vinculo.urlTecnica) ||
      !vinculo.chave || !vinculo.epoch || !Number.isFinite(deadline) || deadline <= Number(agoraMs) ||
      (variationId && variationId !== normalizarTexto(vinculo.variationId || "")) ||
      (oferta.linkOriginal && normalizarTexto(oferta.linkOriginal) !== urlOriginal)) return null;
  return { clienteId, jobId, eventoId, urlOriginal, listingId,
    urlTecnica: normalizarTexto(vinculo.urlTecnica), variationId: normalizarTexto(vinculo.variationId || ""),
    chave: String(vinculo.chave), epoch: String(vinculo.epoch), deadline, ocorrenciaId: String(vinculo.ocorrenciaId || "") };
}

function candidatoImagemOficialMlCorrespondeVinculo(candidato = {}, vinculo = {}, agoraMs = Date.now()) {
  const imageUrl = normalizarImagemMercadoLivre(candidato.imagem || "");
  let parsed;
  try { parsed = new URL(imageUrl); } catch (_) { return false; }
  let lookup;
  try { lookup = new URL(normalizarTexto(candidato.urlConsulta)); } catch (_) { return false; }
  const host = parsed.hostname.toLowerCase();
  const lookupMlbDigits = normalizarTexto(lookup.pathname).match(/MLB-?(\d{6,})/i)?.[1] || "";
  const lookupMlb = lookupMlbDigits ? `MLB${lookupMlbDigits}` : "";
  const lookupVariations = ["variation_id", "variationId", "searchVariation", "variant_id"]
    .flatMap(key => lookup.searchParams.getAll(key)).map(value => normalizarTexto(value)).filter(Boolean);
  const lookupHost = lookup.hostname.toLowerCase();
  const origemOficial = /^(?:polycard\.|canonical\.)/.test(normalizarTexto(candidato.origem)) ||
    ["og:image.picture_id", "twitter:image.picture_id"].includes(normalizarTexto(candidato.origem));
  return candidato.versao === 1 && candidato.provenance === "backend_public_mlb_page" &&
    origemOficial && parsed.protocol === "https:" &&
    (host === "mlstatic.com" || host.endsWith(".mlstatic.com") || host.endsWith(".mercadolivre.com.br")) &&
    lookup.protocol === "https:" && !lookup.username && !lookup.password && !lookup.hash &&
    (lookupHost === "mercadolivre.com.br" || lookupHost.endsWith(".mercadolivre.com.br")) &&
    normalizarTexto(lookupMlb).toUpperCase() === normalizarTexto(vinculo.listingId).toUpperCase() &&
    (!normalizarTexto(vinculo.variationId || "") || lookupVariations.length === 1 &&
      lookupVariations[0] === normalizarTexto(vinculo.variationId)) &&
    normalizarTexto(candidato.listingId).toUpperCase() === normalizarTexto(vinculo.listingId).toUpperCase() &&
    normalizarTexto(candidato.workspaceId) === normalizarTexto(vinculo.workspaceId) &&
    String(candidato.jobId || "") === String(vinculo.jobId || "") &&
    String(candidato.eventoId || "") === String(vinculo.eventoId || "") &&
    String(candidato.ocorrenciaId || "") === String(vinculo.ocorrenciaId || "") &&
    normalizarTexto(candidato.urlOriginal) === normalizarTexto(vinculo.urlOriginal) &&
    normalizarTexto(candidato.urlTecnica) === normalizarTexto(vinculo.urlTecnica) &&
    normalizarTexto(candidato.variationId || "") === normalizarTexto(vinculo.variationId || "") &&
    String(candidato.vinculoChave || "") === String(vinculo.chave || "") &&
    String(candidato.epoch || "") === String(vinculo.epoch || "") &&
    Number(candidato.deadline) === Number(vinculo.deadline) &&
    Number(candidato.deadline) > Number(agoraMs) &&
    Number.isFinite(Date.parse(candidato.recuperadaEm)) &&
    Date.parse(candidato.recuperadaEm) <= Number(agoraMs) &&
    Date.parse(candidato.recuperadaEm) < Number(candidato.deadline) &&
    (!candidato.pictureId || imageUrl.includes(String(candidato.pictureId)));
}

async function buscarCandidatoImagemOficialMlPendente({ job = {}, evento = {}, link = {}, oferta = {}, vinculo = {}, deps = {} } = {}) {
  const binding = vinculoSeguroParaImagemMlPendente({ job, link, oferta, vinculo });
  if (!binding || (link.evento_id != null && String(link.evento_id) !== binding.eventoId) ||
      (evento.id != null && String(evento.id) !== binding.eventoId)) return null;
  const metadata = objetoSeguro(oferta.metadata);
  const identidade = objetoSeguro(metadata.identidadeCanonicaMl || metadata.revalidacaoMeliLa);
  const idsVinculados = new Set([binding.listingId, normalizarTexto(vinculo.catalogId || "").toUpperCase()].filter(Boolean));
  if ([identidade.mlbProduto, identidade.mlbRevalidado].some(id =>
      id && !idsVinculados.has(normalizarTexto(id).toUpperCase()))) return null;
  const listingDigits = binding.listingId.replace(/^MLB/, "");
  const urlLookup = `https://produto.mercadolivre.com.br/MLB-${listingDigits}` +
    (binding.variationId ? `?variation_id=${encodeURIComponent(binding.variationId)}` : "");

  // A lookup receives only the verified listing and technical anchor. Captured
  // group media, user supplied OG images, and workspace OAuth are intentionally
  // not forwarded to this pre-title image attempt.
  const ofertaBusca = {
    marketplace: "mercadolivre",
    produtoId: binding.listingId,
    produtoIdDetectado: binding.listingId,
    itemId: binding.listingId,
    // The original short link stays bound in the job candidate; image lookup
    // itself must start at the already-verified listing, never re-resolve it.
    linkOriginal: urlLookup,
    linkExpandido: urlLookup,
    metadata: {
      adapter: "mercadolivre",
      linkOriginalEngine: urlLookup,
      linkExpandidoEngine: urlLookup,
      produto: { produtoId: binding.listingId, variationId: binding.variationId }
    }
  };
  let resultado;
  try {
    resultado = await buscarImagemCanonicaMercadoLivre(ofertaBusca, {
      ...(typeof deps.fetchImpl === "function" ? { fetchImpl: deps.fetchImpl } : {}),
      timeoutMs: 6500,
      rejeitarPaginaBloqueada: true
    });
  } catch (_) { return null; }
  const imagem = normalizarImagemMercadoLivre(resultado?.imagem || "");
  if (!imagem) return null;
  const candidato = {
    versao: 1,
    provenance: "backend_public_mlb_page",
    listingId: binding.listingId,
    workspaceId: binding.clienteId,
    jobId: binding.jobId,
    eventoId: binding.eventoId,
    ocorrenciaId: binding.ocorrenciaId,
    urlOriginal: binding.urlOriginal,
    urlTecnica: binding.urlTecnica,
    urlConsulta: urlLookup,
    variationId: binding.variationId,
    vinculoChave: binding.chave,
    epoch: binding.epoch,
    deadline: binding.deadline,
    imagem,
    origem: normalizarTexto(resultado.origem || ""),
    pictureId: normalizarTexto(resultado.pictureId || ""),
    recuperadaEm: new Date().toISOString()
  };
  return candidatoImagemOficialMlCorrespondeVinculo(candidato, vinculo) ? candidato : null;
}

function candidatoImagemMlElegivelAposTitulo({ candidato = {}, job = {}, evento = {}, link = {}, oferta = {}, agoraMs = Date.now() } = {}) {
  const retry = objetoSeguro(job.metadata?.localWorkerImageRetry);
  const vinculo = objetoSeguro(retry.vinculo);
  if (!candidatoImagemOficialMlCorrespondeVinculo(candidato, vinculo, agoraMs)) return false;
  const metadata = objetoSeguro(oferta.metadata);
  const proof = objetoSeguro(metadata.provaTituloTecnicoValidada);
  const identity = objetoSeguro(metadata.identidadeCanonicaMl);
  const product = objetoSeguro(metadata.produto);
  const currentVariationId = normalizarTexto(product.variationId || product.variantId || identity.variationId || "");
  const originalUrl = normalizarTexto(link.url_original || link.urlOriginal || "");
  const listingId = normalizarTexto(candidato.listingId).toUpperCase();
  const title = normalizarTexto(proof.titulo?.valor || "");
  return proof.validacao === "confirmada_pelo_importador" && proof.marketplace === "mercadolivre" &&
    String(proof.jobId || "") === String(job.id || "") &&
    String(proof.eventoId || "") === String(job.evento_id || "") &&
    String(proof.workspaceId || "") === normalizarTexto(job.cliente_id || job.clienteId || "") &&
    normalizarTexto(proof.ocorrenciaLink?.urlOriginal || "") === originalUrl &&
    normalizarTexto(proof.produto?.produtoIdCanonico || "").toUpperCase() === listingId &&
    tituloFactualConfiavelEngine(title, "mercadolivre") &&
    normalizarTexto(metadata.adapter).toLowerCase() === "mercadolivre" &&
    identity.status === "consistente" && identity.mlbForteConfirmado === true &&
    normalizarTexto(identity.mlbProduto).toUpperCase() === listingId &&
    normalizarTexto(identity.mlbRevalidado).toUpperCase() === listingId &&
    normalizarTexto(identity.urlOriginal) === originalUrl &&
    currentVariationId === normalizarTexto(candidato.variationId || "") &&
    (evento.id == null || String(evento.id) === String(candidato.eventoId)) &&
    (link.evento_id == null || String(link.evento_id) === String(candidato.eventoId)) &&
    String(job.id || "") === String(candidato.jobId) &&
    String(job.evento_id || "") === String(candidato.eventoId) &&
    normalizarTexto(job.cliente_id || job.clienteId || "") === normalizarTexto(candidato.workspaceId) &&
    originalUrl === normalizarTexto(candidato.urlOriginal) &&
    (!oferta.linkOriginal || normalizarTexto(oferta.linkOriginal) === originalUrl);
}

async function revalidarCandidatoImagemMlAposTitulo({ candidato = {}, job = {}, evento = {}, link = {}, oferta = {}, deps = {} } = {}) {
  if (!candidatoImagemMlElegivelAposTitulo({ candidato, job, evento, link, oferta })) return null;
  try {
    const validada = await validarImagemPolycardMercadoLivre({
      imagem: candidato.imagem,
      origem: candidato.origem,
      pictureId: candidato.pictureId,
      motivo: "imagem_oficial_recuperada_antes_do_titulo"
    }, {
      ...(typeof deps.fetchImpl === "function" ? { fetchImpl: deps.fetchImpl } : {})
    });
    if (!validada.imagem) return null;
    return {
      ...candidato,
      imagem: validada.imagem,
      origem: validada.origem || candidato.origem,
      linkResolvido: candidato.urlTecnica,
      statusHttp: validada.statusHttp ?? null,
      contentType: validada.contentType || "",
      motivo: "imagem_oficial_pre_titulo_revalidada",
      pictureId: candidato.pictureId || "",
      dimensoes: validada.dimensoes || null,
      variante: validada.variante || null,
      produtoId: candidato.listingId,
      verificadaAposTitulo: true,
      verificadaEm: new Date().toISOString()
    };
  } catch (_) { return null; }
}

async function gravarOfertaEngine(job = {}, evento = {}, link = {}, ofertaEntrada = {}, deps = {}) {
  const entradaSeguranca = { ...ofertaEntrada, evento_metadata: evento.metadata, job_metadata: job.metadata };
  const enriquecimento = await enriquecerTituloMlPorOcorrencia({ job, evento, link, oferta: ofertaEntrada, deps });
  if (enriquecimento?.pendente) {
    const candidatoAnterior = job.metadata?.localWorkerImageRetry?.imagemCandidataOficial;
    const imagemCandidataOficial = candidatoImagemOficialMlCorrespondeVinculo(candidatoAnterior, enriquecimento.vinculo)
      ? candidatoAnterior
      : await buscarCandidatoImagemOficialMlPendente({
        job, evento, link, oferta: ofertaEntrada, vinculo: enriquecimento.vinculo, deps
      });
    return { ok: false, retriavel: true,
      motivo: "mercadolivre_titulo_tecnico_nao_confirmado", motivoDetalhe: "aguardando_enriquecimento_local",
      localWorker: { capability: "ml_identity_v1", vinculo: enriquecimento.vinculo,
        ...(imagemCandidataOficial ? { imagemCandidataOficial } : {}) } };
  }
  // Keep the title gate at the final decision point: an unconfirmed title must
  // not short-circuit the official-image resolver or its bounded Work fallback.
  if (enriquecimento?.oferta) ofertaEntrada = enriquecimento.oferta;
  const contextoMemoriaHistoricaJob = {};
  const origemFluxo = resolverOrigemFluxo(ofertaEntrada, job, evento);
  const fidelidadeTraceIdPrincipal = fidelidadeObs.flagAtiva()
    ? fidelidadeObs.resolverFidelidadeTraceId(ofertaEntrada, ofertaEntrada.metadata, evento, evento.metadata, job, link)
    : "";
  const contextoFidelidadeImportador = fidelidadeTraceIdPrincipal
    ? { fidelidadeTraceId: fidelidadeTraceIdPrincipal }
    : {};
  fidelidadeObs.registrarSnapshot("importador_entrada", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    link,
    oferta: ofertaEntrada,
    clienteId: job.cliente_id || job.clienteId || "",
    marketplace: job.marketplace || job.marketplace_detectado || ""
  });
  fidelidadeObs.registrarLinks("importador_entrada", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    link,
    oferta: ofertaEntrada,
    links: evento.links_extraidos || [],
    linkProduto: link.url_expandida || link.url_original || ofertaEntrada.linkOriginal || ""
  });
  fidelidadeObs.registrarImagem("importador_entrada", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    link,
    oferta: ofertaEntrada,
    imagem: ofertaEntrada.imagem || ofertaEntrada.image || ofertaEntrada.imagemUrl || ofertaEntrada.thumbnail || "",
    status: ofertaEntrada.imagem || ofertaEntrada.image || ofertaEntrada.imagemUrl || ofertaEntrada.thumbnail
      ? "URL_http_presente"
      : "ausente_no_importador"
  });
  const ancoraAtiva = ancoraMlAtiva({ clienteId: job.cliente_id, deps });
  let oferta = normalizarOfertaImportada(ofertaEntrada, job, enriquecimento?.provaValidada, ancoraAtiva);
  if (origemFluxo && !oferta.origemFluxo) oferta = { ...oferta, origemFluxo };
  const comercialClonador = aplicarComercialCapturadoClonador({ oferta, ofertaEntrada, evento, job });
  oferta = comercialClonador.oferta || oferta;
  ofertaEntrada = comercialClonador.ofertaEntrada || ofertaEntrada;
  if (comercialClonador.aplicado) {
    console.log("[CLONADOR-COMERCIAL-CAPTURADO-APLICADO]", JSON.stringify({
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      workspaceId: job.cliente_id || job.clienteId || "",
      camposAplicados: comercialClonador.camposAplicados || []
    }));
  }
  if (fidelidadeTraceIdPrincipal) {
    oferta = {
      ...oferta,
      fidelidadeTraceId: fidelidadeTraceIdPrincipal,
      metadata: {
        ...(oferta.metadata && typeof oferta.metadata === "object" ? oferta.metadata : {}),
        fidelidadeTraceId: fidelidadeTraceIdPrincipal
      }
    };
  }
  const coberturaTraceIdPrincipal = coberturaRadar.flagAtiva()
    ? (
      ofertaEntrada.coberturaTraceId ||
      ofertaEntrada.metadata?.coberturaTraceId ||
      evento.coberturaTraceId ||
      evento.metadata?.coberturaTraceId ||
      job.coberturaTraceId ||
      job.metadata?.coberturaTraceId ||
      job.metadata?.metadataEvento?.coberturaTraceId ||
      ""
    )
    : "";
  if (coberturaTraceIdPrincipal) {
    oferta = {
      ...oferta,
      coberturaTraceId: coberturaTraceIdPrincipal,
      metadata: {
        ...(oferta.metadata && typeof oferta.metadata === "object" ? oferta.metadata : {}),
        coberturaTraceId: coberturaTraceIdPrincipal
      }
    };
  }
  const materializacaoRadarMirror = await materializarImagemRadarMirrorSeNecessario(oferta, {
    origem: "engine_importer",
    ofertaEntrada,
    evento,
    job,
    link
  });
  oferta = materializacaoRadarMirror.oferta || oferta;
  if (materializacaoRadarMirror.status && materializacaoRadarMirror.status !== "sem_imagem_radar") {
    console.log("[IMAGEM-RADAR-MIRROR-MATERIALIZACAO]", JSON.stringify({
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      clienteId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
      status: materializacaoRadarMirror.status,
      motivo: materializacaoRadarMirror.motivo || "",
      origem: "radar_mirror/mensagem",
      urlOriginalHost: (() => {
        try { return new URL(materializacaoRadarMirror.urlOriginal || "").hostname; } catch (_) { return ""; }
      })(),
      urlDuravelHost: (() => {
        try { return new URL(materializacaoRadarMirror.urlDuravel || "").hostname; } catch (_) { return ""; }
      })(),
      mimeType: materializacaoRadarMirror.mimeType || "",
      bytes: materializacaoRadarMirror.bytes || 0
    }));
  }

  oferta = resolverImagemUniversal(oferta, {
    origem: "engine_importer",
    ofertaEntrada,
    evento,
    job,
    link,
  });
  const temImagemImporter = Boolean(oferta.imagem);
  const campoImagemImporter = oferta.imagemOrigem || "";
  fidelidadeObs.registrarSnapshot("importador_saida", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    link,
    oferta,
    clienteId: job.cliente_id || job.clienteId || "",
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || ""
  });
  fidelidadeObs.registrarImagem("importador_saida", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    link,
    oferta,
    imagem: oferta.imagem || "",
    imagemOrigem: oferta.imagemOrigem || "",
    status: oferta.imagem ? "URL_http_presente" : "ausente_no_importador",
    motivo: oferta.imagem ? "" : "imagem_nao_resolvida_apos_importador"
  });
  fidelidadeObs.registrarIdentidade("importador_saida", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    link,
    oferta,
    marketplaceInicial: job.marketplace_detectado || "",
    marketplaceImportador: oferta.marketplace || "",
    marketplaceFinal: oferta.marketplace || "",
    urlOriginal: oferta.linkOriginal || link.url_original || "",
    produtoIdImportado: oferta.produtoIdDetectado || oferta.itemId || ""
  });
  fidelidadeObs.registrarPreco("importador_saida", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    oferta,
    precoDe: oferta.precoOriginal,
    precoPor: oferta.preco,
    precoImportador: ofertaEntrada.preco || ofertaEntrada.precoAtual || ""
  });
  fidelidadeObs.registrarCupom("importador_saida", {
    ...contextoFidelidadeImportador,
    job,
    evento,
    oferta,
    cupom: oferta.cupom,
    produzidoPor: "normalizarOfertaImportada"
  });
  let sombraV2 = await aplicarSombraInteligenciaUniversalV2(oferta, ofertaEntrada, job, contextoMemoriaHistoricaJob);
  oferta = sombraV2.oferta || oferta;
  let imagemResolucaoEngine = resolverImagemEngineFallback({ oferta, ofertaEntrada, evento, job, link });

  if (!oferta.imagem && imagemResolucaoEngine.imagem) {
    oferta.imagem = imagemResolucaoEngine.imagem;
    oferta.imagemOrigem = imagemResolucaoEngine.origem;
  }

  const imagemAnterior = await buscarImagemAnteriorEngine(oferta, job);
  let imagemCanonica = {
    imagem: "",
    origem: "",
    linkResolvido: oferta.linkExpandido || oferta.linkOriginal || "",
    statusHttp: oferta.statusHttp ?? ofertaEntrada.statusHttp ?? null,
    motivo: ""
  };

  if (!oferta.imagem && imagemAnterior.imagem) {
    oferta.imagem = imagemAnterior.imagem;
    oferta.imagemOrigem = imagemAnterior.origem;
    imagemResolucaoEngine = {
      imagem: imagemAnterior.imagem,
      origem: imagemAnterior.origem,
      tipo: "fallback_historico",
      fallbackUsado: true,
      motivo: imagemAnterior.motivo || ""
    };
  }

  const decisaoImagemCanonicaMl = normalizarMarketplaceMemoria(oferta.marketplace) === "mercadolivre"
    ? imagemMercadoLivreDeveBuscarCanonica(oferta)
    : { deveBuscar: false, motivo: "marketplace_nao_ml" };

  const entradaImagemCanonicaFinal = {
    eventoId: job.evento_id,
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
    linksExtraidos: evento.links_extraidos || [],
    metadataEvento: {
      ...objetoSeguro(job.metadata?.metadataEvento),
      ...objetoSeguro(evento.metadata)
    },
    ofertaEntrada,
    ofertaEnriquecida: oferta,
    job,
    link
  };
  const mercadoLivrePrecisaImagem = normalizarMarketplaceMemoria(oferta.marketplace) === "mercadolivre"
    && decisaoImagemCanonicaMl.deveBuscar;
  const imagemCandidataMlRevalidada = mercadoLivrePrecisaImagem
    ? await revalidarCandidatoImagemMlAposTitulo({
      candidato: job.metadata?.localWorkerImageRetry?.imagemCandidataOficial,
      job, evento, link, oferta, deps
    })
    : null;
  if (imagemCandidataMlRevalidada) {
    imagemCanonica = {
      imagem: imagemCandidataMlRevalidada.imagem,
      origem: imagemCandidataMlRevalidada.origem,
      linkResolvido: imagemCandidataMlRevalidada.linkResolvido,
      statusHttp: imagemCandidataMlRevalidada.statusHttp,
      motivo: imagemCandidataMlRevalidada.motivo,
      pictureId: imagemCandidataMlRevalidada.pictureId
    };
  }
  let imagemCanonicaFinal = mercadoLivrePrecisaImagem
    ? (imagemCandidataMlRevalidada
      ? {
        ...imagemCandidataMlRevalidada,
        imagemCanonicaDuravel: imagemCandidataMlRevalidada.imagem,
        imagemOrigem: imagemCandidataMlRevalidada.origem,
        imagemStatus: "imagem_oficial_pre_titulo_confirmada"
      }
      : { imagem: "", imagemCanonicaDuravel: "", imagemOrigem: "", imagemStatus: "nao_resolvida" })
    : await resolverImagemCanonicaFinalEvento(entradaImagemCanonicaFinal);
  if (mercadoLivrePrecisaImagem && !imagemCanonicaFinal.imagemCanonicaDuravel) {
    const getIntegracaoCliente = typeof deps.getIntegracaoCliente === "function"
      ? deps.getIntegracaoCliente
      : null;
    const candidataSocialMl = objetoSeguro(objetoSeguro(oferta.metadata).imagemCandidataSocial);
    const ofertaBuscaCanonicaMl = candidataSocialMl.imagem
      ? { ...oferta, imagem: candidataSocialMl.imagem, imagemOrigem: candidataSocialMl.origem }
      : oferta;
    imagemCanonica = await buscarImagemCanonicaMercadoLivre(ofertaBuscaCanonicaMl, {
      clienteId: job.cliente_id || job.clienteId || "",
      job,
      motivoBuscaCanonica: decisaoImagemCanonicaMl.motivo,
      ...(typeof deps.fetchImpl === "function" ? { fetchImpl: deps.fetchImpl } : {}),
      ...(getIntegracaoCliente ? { getIntegracaoCliente } : {})
    });
    if (imagemCanonica.imagem) {
      oferta.imagem = imagemCanonica.imagem;
      oferta.imagemOrigem = imagemCanonica.origem;
      oferta.linkResolvidoImagem = imagemCanonica.linkResolvido || "";
      imagemResolucaoEngine = {
        imagem: imagemCanonica.imagem,
        origem: imagemCanonica.origem,
        tipo: "fallback_canonico_ml",
        fallbackUsado: true,
        motivo: imagemCanonica.motivo || ""
      };
    }
    imagemCanonicaFinal = await resolverImagemCanonicaFinalEvento({
      ...entradaImagemCanonicaFinal,
      ofertaEnriquecida: oferta
    }, {
      imagemCanonicaMlConsultada: imagemCanonica,
      buscarImagemOficialMl: async () => imagemCanonica
    });
  }
  let taskMlWorkerPendente = null;
  let mlWorkIdentityShadowConsulta = null;
  let mlWorkPromocaoAtiva = null;
  let mlWorkImagemBaseline = null;
  if (normalizarMarketplaceMemoria(oferta.marketplace) === "mercadolivre"
    && (mercadoLivrePrecisaImagem || ancoraAtiva) && !enriquecimento?.provaValidada) {
    const metadataGateMlWorker = objetoSeguro(oferta.metadata);
    const metadataEntradaGateMlWorker = objetoSeguro(ofertaEntrada.metadata);
    const produtoMetadataGateMlWorker = objetoSeguro(metadataGateMlWorker.produto || metadataEntradaGateMlWorker.produto);
    const inteligenciaMetadataGateMlWorker = objetoSeguro(metadataGateMlWorker.inteligenciaUniversalV2 || metadataEntradaGateMlWorker.inteligenciaUniversalV2);
    const imagemCacheMetadataGateMlWorker = objetoSeguro(metadataGateMlWorker.imagemCacheCanonico || metadataEntradaGateMlWorker.imagemCacheCanonico);
    const cacheLookupDisponivelMlWorker = typeof deps.obterImagemCacheLocalWorker === "function";
    const taskCreatorDisponivelMlWorker = typeof deps.garantirImagemMercadoLivreLocalWorker === "function";
    const localWorkerDisponivelMlWorker = cacheLookupDisponivelMlWorker && taskCreatorDisponivelMlWorker;
    let imagemAtualGateMlWorker = normalizarValorImagem(oferta.imagem || oferta.imagemUrl || oferta.image || oferta.imageUrl || imagemCanonicaFinal.imagemCanonicaDuravel || "");
    let imagemEnviavelGateMlWorker = oferta.imagemEnviavel === true || Boolean(imagemCanonicaFinal.imagemCanonicaDuravel);
    let imagemStatusGateMlWorker = normalizarTexto(oferta.imagemStatus || metadataGateMlWorker.imagemStatus || imagemCanonicaFinal.imagemStatus || "");
    const sourceUrlMlWorker = normalizarTexto(oferta.linkExpandido || oferta.linkOriginal || imagemCanonicaFinal.linkResolvido || "");
    let catalogoMlWorker = false;
    // Catálogo sem anúncio selecionado nunca é uma tarefa ml_identity_v1 válida,
    // inclusive no shadow das workspaces fora do canário.
    try { catalogoMlWorker = Boolean(urlCatalogo(sourceUrlMlWorker)); }
    catch (_) { catalogoMlWorker = true; }
    let identidadeMlWorker = {};
    let produtoIdMlWorker = "";
    let cacheLookupExecutadoMlWorker = false;
    let cacheHitMlWorker = false;
    let gateMlWorkerRegistrado = false;
    const mlbsMetadataGateMlWorker = extrairMlbsGateMlWorker(
      metadataGateMlWorker.mlbsMetadata,
      metadataGateMlWorker.mlbs,
      metadataGateMlWorker.mlb,
      oferta.produtoIdDetectado,
      oferta.produtoId,
      oferta.itemId,
      oferta.linkExpandido,
      oferta.linkOriginal,
      oferta.linkAfiliado,
      metadataGateMlWorker.produtoId,
      metadataGateMlWorker.mlb,
      metadataGateMlWorker.itemId,
      produtoMetadataGateMlWorker.produtoId,
      produtoMetadataGateMlWorker.productId,
      produtoMetadataGateMlWorker.itemId,
      produtoMetadataGateMlWorker.linkExpandido,
      produtoMetadataGateMlWorker.urlFinal,
      metadataGateMlWorker.ofertaUniversal?.produto?.idExterno,
      metadataGateMlWorker.ofertaUniversal?.produto?.urlCanonica,
      metadataGateMlWorker.linkExpandidoEngine,
      metadataGateMlWorker.urlFinalImportador,
      metadataGateMlWorker.transporteTecnicoMl?.linkResolvidoTecnico,
      inteligenciaMetadataGateMlWorker.produtoIdDetectado,
      inteligenciaMetadataGateMlWorker.mlbsMetadata,
      inteligenciaMetadataGateMlWorker.mlbs,
      inteligenciaMetadataGateMlWorker.mlb,
      imagemCacheMetadataGateMlWorker.produtoId
    );
    const mlbsMetadataTecnicaGateMlWorker = extrairMlbsGateMlWorker(
      metadataGateMlWorker.mlbsMetadata,
      metadataGateMlWorker.mlbs,
      metadataGateMlWorker.mlb,
      metadataGateMlWorker.produtoId,
      metadataGateMlWorker.itemId,
      produtoMetadataGateMlWorker.mlbsMetadata,
      produtoMetadataGateMlWorker.mlbs,
      produtoMetadataGateMlWorker.mlb,
      produtoMetadataGateMlWorker.produtoId,
      produtoMetadataGateMlWorker.productId,
      produtoMetadataGateMlWorker.itemId,
      metadataGateMlWorker.ofertaUniversal?.produto?.idExterno,
      metadataGateMlWorker.ofertaUniversal?.produto?.mlb,
      metadataGateMlWorker.ofertaUniversal?.produto?.productId,
      metadataGateMlWorker.identidade?.produtoIdDetectado,
      metadataGateMlWorker.identidade?.mlb,
      inteligenciaMetadataGateMlWorker.mlbsMetadata,
      inteligenciaMetadataGateMlWorker.mlbs,
      inteligenciaMetadataGateMlWorker.mlb,
      inteligenciaMetadataGateMlWorker.identidade?.produtoIdDetectado,
      inteligenciaMetadataGateMlWorker.identidade?.mlb,
      imagemCacheMetadataGateMlWorker.produtoId
    );
    const registrarGateMlWorker = ({ decisao = "task_nao_criada", motivoTaskNaoCriada = "", taskId = null } = {}) => {
      if (gateMlWorkerRegistrado) return;
      gateMlWorkerRegistrado = true;
      registrarDiagnosticoGateImagemMercadoLivreLocalWorker(montarDiagnosticoGateImagemMercadoLivreLocalWorker({
        engineOfertaId: job.oferta_id || oferta.id || null,
        jobId: job.id || null,
        eventoId: job.evento_id || null,
        marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
        sourceUrl: sourceUrlMlWorker,
        identidade: identidadeMlWorker,
        mlbsMetadata: mlbsMetadataGateMlWorker,
        imagem: imagemAtualGateMlWorker,
        imagemEnviavel: imagemEnviavelGateMlWorker,
        imagemStatus: imagemStatusGateMlWorker,
        localWorkerDisponivel: localWorkerDisponivelMlWorker,
        cacheLookupDisponivel: cacheLookupDisponivelMlWorker,
        taskCreatorDisponivel: taskCreatorDisponivelMlWorker,
        cacheLookupExecutado: cacheLookupExecutadoMlWorker,
        cacheHit: cacheHitMlWorker,
        decisao,
        motivoTaskNaoCriada,
        taskId
      }));
    };
    identidadeMlWorker = detectarIdentidadeProdutoUniversal(oferta);
    const identidadeResolvidaMlWorker = resolverIdentidadeMlWorker({
      identidade: identidadeMlWorker,
      mlbsMetadata: mlbsMetadataTecnicaGateMlWorker,
      sourceUrl: sourceUrlMlWorker
    });
    produtoIdMlWorker = identidadeResolvidaMlWorker.produtoId || "";
    if (!catalogoMlWorker && (!imagemCanonicaFinal.imagemCanonicaDuravel ||
        (ancoraAtiva && !oferta.metadata?.provaTituloTecnicoValidada))) {
      const depsIdentity = mercadoLivrePrecisaImagem
        ? deps
        : { ...deps, garantirIdentidadeMercadoLivreLocalWorker: null };
      mlWorkIdentityShadowConsulta = await consultarMlWorkIdentityBestEffort({
        marketplace: "mercadolivre",
        expectedMlb: produtoIdMlWorker,
        sourceUrl: sourceUrlMlWorker,
        deps: depsIdentity
      });
      mlWorkPromocaoAtiva = prepararMlWorkEnrichmentAtivo({
        consulta: mlWorkIdentityShadowConsulta,
        expectedMlb: produtoIdMlWorker,
        marketplace: "mercadolivre",
        ativo: ancoraAtiva,
        tituloValido: tituloFactualConfiavelEngine
      });
      if (oferta.metadata?.provaTituloTecnicoValidada) {
        mlWorkPromocaoAtiva = { ...mlWorkPromocaoAtiva, tituloWork: "" };
      }
      if (imagemCanonicaFinal.imagemCanonicaDuravel) {
        mlWorkPromocaoAtiva = { ...mlWorkPromocaoAtiva, imagemWork: "" };
      } else if (mlWorkPromocaoAtiva.imagemWork) {
        mlWorkImagemBaseline = {
          imagem: imagemCanonicaFinal.imagemCanonicaDuravel || imagemCanonicaFinal.imagem || oferta.imagem || "",
          imagemUrl: imagemCanonicaFinal.imagemCanonicaDuravel || imagemCanonicaFinal.imagem || oferta.imagemUrl || oferta.imagem || "",
          imagemOrigem: imagemCanonicaFinal.imagemOrigem || oferta.imagemOrigem || "",
          imagemStatus: imagemCanonicaFinal.imagemStatus || oferta.imagemStatus || ""
        };
        imagemCanonicaFinal = aplicarImagemMlWorkCanonica(imagemCanonicaFinal, mlWorkPromocaoAtiva);
      }
    }

    if (imagemCanonicaFinal.imagemCanonicaDuravel) {
      registrarGateMlWorker({ motivoTaskNaoCriada: "imagem_ja_resolvida" });
    } else {
      if (!identidadeResolvidaMlWorker.ok) {
        registrarGateMlWorker({ motivoTaskNaoCriada: identidadeResolvidaMlWorker.motivo });
      } else if (!cacheLookupDisponivelMlWorker) {
        registrarGateMlWorker({ motivoTaskNaoCriada: "dependencia_indisponivel" });
      } else {
        cacheLookupExecutadoMlWorker = true;
        const cacheMlWorker = await deps.obterImagemCacheLocalWorker({ marketplace: "mercadolivre", productId: produtoIdMlWorker });
        if (cacheImagemMercadoLivreLocalValido(cacheMlWorker, produtoIdMlWorker)) {
          cacheHitMlWorker = true;
          imagemCanonicaFinal = {
            ...imagemCanonicaFinal,
            imagem: cacheMlWorker.imageUrl,
            imagemCanonicaDuravel: cacheMlWorker.imageUrl,
            imagemOrigem: "local_worker.ml_image_v1",
            imagemStatus: "local_worker_ml_image",
            produtoId: produtoIdMlWorker,
            motivo: "cache_local_worker_ml_image",
            cacheHit: true,
            localWorkerProof: cacheMlWorker.proof
          };
          imagemAtualGateMlWorker = normalizarValorImagem(cacheMlWorker.imageUrl);
          imagemEnviavelGateMlWorker = true;
          imagemStatusGateMlWorker = "local_worker_ml_image";
          registrarGateMlWorker({ motivoTaskNaoCriada: "cache_valido" });
        } else if (!taskCreatorDisponivelMlWorker) {
          registrarGateMlWorker({ motivoTaskNaoCriada: "dependencia_indisponivel" });
        } else if (!sourceUrlMlWorker) {
          registrarGateMlWorker({ motivoTaskNaoCriada: "gate_nao_elegivel" });
        } else {
          const taskMlWorker = await deps.garantirImagemMercadoLivreLocalWorker({ productId: produtoIdMlWorker, sourceUrl: sourceUrlMlWorker });
          if (taskMlWorker?.ok === true && taskMlWorker.task) {
            registrarGateMlWorker({ decisao: "task_criada", taskId: taskMlWorker.task.id || null });
            taskMlWorkerPendente = { capability: "ml_image_v1", productId: produtoIdMlWorker, task: taskMlWorker.task };
          } else {
            registrarGateMlWorker({ motivoTaskNaoCriada: "erro_criacao_task" });
          }
        }
      }
    }
  }
  if (mercadoLivrePrecisaImagem && !imagemCanonicaFinal.imagemCanonicaDuravel && taskMlWorkerPendente) {
    return {
      ok: false,
      retriavel: true,
      motivo: "sem_imagem",
      motivoDetalhe: "aguardando_enriquecimento_local",
      localWorker: taskMlWorkerPendente,
      metadata: { localWorkerImageRetry: true, productId: taskMlWorkerPendente.productId }
    };
  }
  oferta = aplicarImagemCanonicaFinalOferta(oferta, imagemCanonicaFinal);
  if (imagemCandidataMlRevalidada) {
    const metadataImagemMl = objetoSeguro(oferta.metadata);
    oferta = {
      ...oferta,
      imagemAusenteMotivo: "",
      motivoImagemNaoPublicavel: "",
      metadata: {
        ...metadataImagemMl,
        imagemAusenteMotivo: "",
        motivoImagemNaoPublicavel: ""
      }
    };
  }
  if (imagemCanonicaFinal.imagemOrigem === "local_worker.ml_image_v1") {
    oferta = {
      ...oferta,
      imagemEnviavel: true,
      imagemOrigem: "local_worker.ml_image_v1",
      metadata: {
        ...objetoSeguro(oferta.metadata),
        imagemOrigem: "local_worker.ml_image_v1",
        imagemBaseOrigem: "local_worker.ml_image_v1",
        localWorkerImageProof: imagemCanonicaFinal.localWorkerProof || null
      }
    };
  }
  if (imagemCanonicaFinal.imagemOrigem === "local_worker.ml_identity_v1") {
    oferta = {
      ...oferta,
      imagemEnviavel: true,
      imagemOrigem: "local_worker.ml_identity_v1",
      metadata: {
        ...objetoSeguro(oferta.metadata),
        imagemOrigem: "local_worker.ml_identity_v1",
        imagemBaseOrigem: "local_worker.ml_identity_v1",
        localWorkerIdentityProof: imagemCanonicaFinal.localWorkerIdentityProof || null
      }
    };
    oferta = resolverImagemUniversal(oferta, {
      origem: "engine_importer_ml_identity",
      ofertaEntrada,
      evento,
      job,
      link
    });
  }
  if (imagemCanonicaFinal.imagemCanonicaDuravel) {
    imagemResolucaoEngine = {
      imagem: imagemCanonicaFinal.imagemCanonicaDuravel,
      origem: imagemCanonicaFinal.imagemOrigem || "imagem_canonica_final",
      tipo: "imagem_canonica_final",
      fallbackUsado: !temImagemImporter,
      motivo: imagemCanonicaFinal.motivo || ""
    };
  }

  const identidadeImagem = detectarIdentidadeProdutoUniversal(oferta);
  const motivoFallbackImagem = imagemResolucaoEngine.motivo === "nenhuma_fonte_de_imagem"
    ? "sem_candidato"
    : imagemResolucaoEngine.motivo;
  const motivoSemImagem = oferta.imagem
    ? ""
    : (imagemCanonicaFinal.motivo || imagemCanonica.motivo || imagemAnterior.motivo || motivoFallbackImagem || "nenhuma_fonte_de_imagem");
  const imagemOrigemFinal = oferta.imagemOrigem || campoImagemImporter || "nenhuma";
  const imagemFallbackUsado = Boolean(oferta.imagem && (imagemResolucaoEngine.fallbackUsado === true || !temImagemImporter));
  const imagemAusenteMotivo = oferta.imagem ? "" : motivoSemImagem;
  logResolucaoImagemEngine({
    job,
    oferta,
    resolucao: {
      ...imagemResolucaoEngine,
      origem: imagemOrigemFinal,
      fallbackUsado: imagemFallbackUsado
    },
    motivoSemImagem: imagemAusenteMotivo
  });

  if (normalizarMarketplaceMemoria(oferta.marketplace) === "mercadolivre") {
    logSelecaoImagemMercadoLivre({
      job,
      evento,
      oferta,
      ofertaEntrada,
      imagemCanonicaFinal,
      imagemCanonica,
      imagemAnterior,
      motivoSemImagem
    });
    console.log("[ML-IMAGEM-FALLBACK]", JSON.stringify({
      clienteId: job.cliente_id || job.clienteId || "",
      titulo: oferta.titulo || "",
      produtoIdDetectado: identidadeImagem.produtoIdDetectado || "",
      linkOriginal: oferta.linkOriginal || link?.url_original || "",
      linkResolvido: imagemCanonicaFinal.linkResolvido || imagemCanonica.linkResolvido || oferta.linkExpandido || link?.url_expandida || "",
      statusHttp: imagemCanonicaFinal.statusHttp ?? imagemCanonica.statusHttp ?? oferta.statusHttp ?? ofertaEntrada.statusHttp ?? null,
      temImagemParser: temImagemImporter,
      temImagemHistorica: Boolean(imagemAnterior.imagem),
      imagemFinal: oferta.imagem || "",
      origemImagemFinal: imagemOrigemFinal,
      motivoSemImagem
    }));
  }

  const metadataEvento = objetoSeguro(evento.metadata || {});
  const metadataBase = objetoSeguro(oferta.metadata || ofertaEntrada.metadata || {});
  const radarMirrorBase = metadataBase.radarMirror || metadataEvento.radarMirror || null;
  const radarMirrorComparado = radarMirrorBase
    ? compararRadarMirrorComImportador(radarMirrorBase, oferta)
    : null;
  let metadataFinal = mergeRadarMirrorMetadata({
    ...metadataEvento,
    ...metadataBase,
    ...objetoSeguro(sombraV2.metadata || {}),
    ...(origemFluxo ? { origemFluxo } : {}),
    ...(coberturaTraceIdPrincipal ? { coberturaTraceId: coberturaTraceIdPrincipal } : {}),
    ...(fidelidadeTraceIdPrincipal ? { fidelidadeTraceId: fidelidadeTraceIdPrincipal } : {}),
    imagemOrigem: imagemOrigemFinal,
    imagemFallbackUsado,
    imagemAusenteMotivo,
    imagemStatus: oferta.imagemStatus || (oferta.imagem ? "imagem_enviavel" : "nao_resolvida"),
    imagemUrlPresente: oferta.imagemUrlPresente === true || Boolean(oferta.imagem),
    imagemRecuperavel: oferta.imagemRecuperavel === true,
    imagemDuravel: oferta.imagemDuravel === true,
    imagemEnviavel: oferta.imagemEnviavel === true,
    imagemAuditoria: {
      temImagemImporter,
      temImagemEngine: Boolean(oferta.imagem),
      campoImagemUsado: imagemOrigemFinal === "nenhuma" ? "" : imagemOrigemFinal,
      origemImagem: imagemOrigemFinal,
      fallbackUsado: imagemFallbackUsado,
      ausenciaMotivo: imagemAusenteMotivo,
      motivoSemImagem: imagemAusenteMotivo,
      status: oferta.imagemStatus || (oferta.imagem ? "imagem_enviavel" : "nao_resolvida"),
      urlPresente: oferta.imagemUrlPresente === true || Boolean(oferta.imagem),
      recuperavel: oferta.imagemRecuperavel === true,
      duravel: oferta.imagemDuravel === true,
      enviavel: oferta.imagemEnviavel === true,
      materializacao: materializacaoRadarMirror.status || "",
      temImagemHistorica: Boolean(imagemAnterior.imagem),
      linkResolvidoImagem: imagemCanonicaFinal.linkResolvido || imagemCanonica.linkResolvido || oferta.linkExpandido || "",
      statusHttpImagem: imagemCanonicaFinal.statusHttp ?? imagemCanonica.statusHttp ?? oferta.statusHttp ?? ofertaEntrada.statusHttp ?? null
    }
  }, radarMirrorComparado);
  if (radarMirrorComparado) {
    console.log("[RADAR-MIRROR-PRESERVADO]", JSON.stringify({
      ...resumirRadarMirrorLog(radarMirrorComparado, {
        clienteId: job.cliente_id || job.clienteId || "",
        marketplace: oferta.marketplace || ""
      }),
      etapa: "engine_ofertas"
    }));
    const resultadoPrecedenciaComercial = resolverPrecedenciaComercialRadar({
      ofertaImportador: oferta,
      radarMirror: radarMirrorComparado,
      metadata: metadataFinal,
      clienteId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || ""
    });
    metadataFinal = resultadoPrecedenciaComercial?.metadata || metadataFinal;
    oferta = resultadoPrecedenciaComercial?.oferta || oferta;
    console.log("[RADAR-COMERCIAL-RESOLVIDO]", JSON.stringify({
      ...resumirPrecedenciaComercialLog(resultadoPrecedenciaComercial),
      etapa: "engine_ofertas"
    }));
    if (deveLogarDivergenciaComercial(resultadoPrecedenciaComercial)) {
      console.log("[RADAR-COMERCIAL-DIVERGENCIA]", JSON.stringify({
        ...resumirPrecedenciaComercialLog(resultadoPrecedenciaComercial),
        etapa: "engine_ofertas"
      }));
    }
    emitirLogRadarPrecoSuspeito(resultadoPrecedenciaComercial, "engine_ofertas");
  }
  let mlWorkShadowBase = null;
  const categoriaAntesMlWork = normalizarTexto(oferta.categoria || "");
  if (
    normalizarMarketplaceMemoria(oferta.marketplace) === "mercadolivre"
    && mlWorkIdentityShadowConsulta
    && (mlWorkPromocaoAtiva?.tituloWork || mlWorkPromocaoAtiva?.imagemWork)
  ) {
    const ofertaBaselineMlWork = mlWorkImagemBaseline
      ? {
          ...oferta,
          imagem: mlWorkImagemBaseline.imagem,
          imagemUrl: mlWorkImagemBaseline.imagemUrl,
          imagemOrigem: mlWorkImagemBaseline.imagemOrigem,
          imagemStatus: mlWorkImagemBaseline.imagemStatus
        }
      : oferta;
    const categoriaBaselineMlWork = reclassificarCategoriaFinalEngine(ofertaBaselineMlWork, metadataFinal, job);
    mlWorkShadowBase = {
      oferta: categoriaBaselineMlWork.oferta || ofertaBaselineMlWork,
      metadataFinal: categoriaBaselineMlWork.metadataFinal || metadataFinal
    };
  }
  let provaTituloMlWorkFinal = null;
  if (mlWorkPromocaoAtiva?.tituloWork) {
    const provaMlWork = montarProvaTituloMlWorkAncorada({
      job, evento, link, oferta, ofertaEntrada, metadata: metadataFinal,
      consulta: mlWorkIdentityShadowConsulta, titulo: mlWorkPromocaoAtiva.tituloWork
    });
    if (provaMlWork) {
      provaTituloMlWorkFinal = provaMlWork;
      const tituloMlWork = aplicarTituloMlWork({ oferta, metadataFinal, promocao: mlWorkPromocaoAtiva });
      oferta = tituloMlWork.oferta;
      metadataFinal = {
        ...tituloMlWork.metadataFinal,
        provaTituloTecnico: provaMlWork.prova,
        provaTituloTecnicoValidada: provaMlWork.validada,
        produto: { ...objetoSeguro(tituloMlWork.metadataFinal.produto), ...provaMlWork.produto }
      };
    }
  }
  const categoriaFinalResolvida = reclassificarCategoriaFinalEngine(oferta, metadataFinal, job);
  oferta = categoriaFinalResolvida.oferta || oferta;
  metadataFinal = categoriaFinalResolvida.metadataFinal || metadataFinal;
  if (normalizarMarketplaceMemoria(oferta.marketplace) === "mercadolivre" && mlWorkIdentityShadowConsulta) {
    const shadowMlWork = montarMlWorkEnrichmentShadow({
      consulta: mlWorkIdentityShadowConsulta,
      oferta: mlWorkShadowBase?.oferta || oferta,
      metadataFinal: mlWorkShadowBase?.metadataFinal || metadataFinal,
      job,
      reclassificarCategoria: reclassificarCategoriaFinalEngine
    });
    metadataFinal = {
      ...metadataFinal,
      mlWorkEnrichmentShadow: shadowMlWork.telemetria
    };
    console.log("[ML_WORK_ENRICHMENT_SHADOW]", JSON.stringify({
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      workspaceId: job.cliente_id || job.clienteId || "",
      marketplace: "mercadolivre",
      ...shadowMlWork.telemetria
    }));
    const telemetriaAtivaMlWork = montarTelemetriaMlWorkAtivo({
      promocao: mlWorkPromocaoAtiva || {},
      consulta: mlWorkIdentityShadowConsulta || {},
      categoriaAntes: categoriaAntesMlWork,
      categoriaDepois: oferta.categoria || ""
    });
    metadataFinal = {
      ...metadataFinal,
      mlWorkEnrichmentActive: telemetriaAtivaMlWork
    };
    console.log("[ML_WORK_ENRICHMENT_ACTIVE]", JSON.stringify({
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      workspaceId: job.cliente_id || job.clienteId || "",
      marketplace: "mercadolivre",
      ...telemetriaAtivaMlWork
    }));
  }
  if (radarMirrorComparado) {
    sombraV2 = await aplicarSombraInteligenciaUniversalV2(oferta, ofertaEntrada, job, contextoMemoriaHistoricaJob);
    oferta = sombraV2.oferta || oferta;
    metadataFinal = {
      ...metadataFinal,
      ...objetoSeguro(sombraV2.metadata || {})
    };
  }
  if (provaTituloMlWorkFinal && mlWorkPromocaoAtiva?.tituloWork) {
    const tituloWorkFinal = aplicarTituloMlWork({ oferta, metadataFinal, promocao: mlWorkPromocaoAtiva });
    oferta = tituloWorkFinal.oferta;
    metadataFinal = {
      ...tituloWorkFinal.metadataFinal,
      provaTituloTecnico: provaTituloMlWorkFinal.prova,
      provaTituloTecnicoValidada: provaTituloMlWorkFinal.validada,
      produto: { ...objetoSeguro(tituloWorkFinal.metadataFinal.produto), ...provaTituloMlWorkFinal.produto }
    };
    const categoriaWorkFinal = reclassificarCategoriaFinalEngine(oferta, metadataFinal, job);
    oferta = categoriaWorkFinal.oferta || oferta;
    metadataFinal = categoriaWorkFinal.metadataFinal || metadataFinal;
  }
  const inteligenciaV2 = objetoSeguro(metadataFinal.inteligenciaUniversalV2);
  const gateQualidadeAliExpressImagem = avaliarGateQualidadeAliExpressImagem(oferta, metadataFinal);
  const gateIdentidadeMercadoLivre = avaliarGateIdentidadeMercadoLivre(oferta, metadataFinal, ancoraAtiva, job);
  if (gateQualidadeAliExpressImagem.retida) {
    metadataFinal = {
      ...metadataFinal,
      gateQualidade: {
        ...objetoSeguro(metadataFinal.gateQualidade),
        aliexpressImagem: gateQualidadeAliExpressImagem
      }
    };
    console.log("[ALIEXPRESS-IMAGEM-GATE]", JSON.stringify({
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      workspaceId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
      status: gateQualidadeAliExpressImagem.status,
      motivo: gateQualidadeAliExpressImagem.motivo,
      reprocessavel: gateQualidadeAliExpressImagem.reprocessavel === true
    }));
  }
  if (gateIdentidadeMercadoLivre.retida) {
    metadataFinal = {
      ...metadataFinal,
      gateQualidade: {
        ...objetoSeguro(metadataFinal.gateQualidade),
        mercadolivreIdentidade: gateIdentidadeMercadoLivre
      }
    };
    console.log("[ML-IDENTIDADE-GATE]", JSON.stringify({
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      workspaceId: job.cliente_id || job.clienteId || "",
      marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
      status: gateIdentidadeMercadoLivre.status,
      motivo: gateIdentidadeMercadoLivre.motivo,
      reprocessavel: gateIdentidadeMercadoLivre.reprocessavel === true,
      sinais: gateIdentidadeMercadoLivre.sinais || [],
      mlbExpandidaPrevia: gateIdentidadeMercadoLivre.mlbExpandidaPrevia || "",
      mlbRevalidado: gateIdentidadeMercadoLivre.mlbRevalidado || "",
      mlbProduto: gateIdentidadeMercadoLivre.mlbProduto || ""
    }));
  }
  const fidelidadeRadar = validarFidelidadeComercialRadar(oferta, metadataFinal);
  if (fidelidadeRadar.aplicavel) metadataFinal = { ...metadataFinal, fidelidadeComercialRadar: fidelidadeRadar };
  const seguranca = avaliarSegurancaPublicacao({ ...oferta, metadata: metadataFinal }, entradaSeguranca, ofertaEntrada);
  if (!seguranca.ok) metadataFinal = { ...metadataFinal, segurancaPublicacao: seguranca };
  const retidaV2 = !fidelidadeRadar.ok || !seguranca.ok || gateQualidadeAliExpressImagem.retida === true || gateIdentidadeMercadoLivre.retida === true || inteligenciaV2.status === "retida" || sombraV2.ok === false;
  const statusPersistencia = retidaV2 ? "retida_v2" : "importada";
  const motivoPersistencia = !seguranca.ok ? seguranca.motivo : !fidelidadeRadar.ok
    ? fidelidadeRadar.motivos[0]
    : gateQualidadeAliExpressImagem.retida
    ? gateQualidadeAliExpressImagem.motivo
    : gateIdentidadeMercadoLivre.retida
    ? gateIdentidadeMercadoLivre.motivo
    : retidaV2
    ? (inteligenciaV2.motivoDecisao || inteligenciaV2.motivo || "retida_v2")
    : null;
  const resultadoComercialV24 = normalizarDadosComerciaisV24Seguro({ oferta, ofertaEntrada, job, evento });
  const comercialNormalizadoV24 = resultadoComercialV24.contrato;
  const ponteIntegridadeComercial = aplicarPonteIntegridadeComercial({
    oferta,
    ofertaEntrada,
    metadata: metadataFinal,
    comercialNormalizado: comercialNormalizadoV24,
    evento,
    radarMirror: radarMirrorComparado
  });
  const importerBridge = metadataFinal?.intelligenceV1Routing || null;
  const importerValidation = importerBridge ? validateRoutingBridge(importerBridge) : null;
  observeMetadataBoundary("importer", {
    present: Boolean(importerBridge),
    valid: importerValidation?.valid === true,
    reasons: importerValidation
      ? reasonClassesFromValidationErrors(importerValidation.errors)
      : ["envelope_missing"],
    outcome: "assembled"
  });
  oferta = ponteIntegridadeComercial.oferta || oferta;
  metadataFinal = ponteIntegridadeComercial.metadata || metadataFinal;
  const resultadoEspelhoComercialV24 = construirEspelhoComercialV24Seguro({
    oferta,
    ofertaEntrada,
    job,
    evento,
    link,
    metadata: metadataFinal,
    comercialNormalizado: comercialNormalizadoV24
  });
  metadataFinal = {
    ...metadataFinal,
    ofcV24: {
      ...(objetoSeguro(metadataFinal.ofcV24)),
      comercialNormalizado: comercialNormalizadoV24,
      erroComercialNormalizado: resultadoComercialV24.ok ? null : {
        motivo: resultadoComercialV24.motivo,
        erro: resultadoComercialV24.erro
      },
      integridadeComercial: ponteIntegridadeComercial.integridadeComercial,
      espelhoComercial: resultadoEspelhoComercialV24.espelhoComercial,
      documentoComercialCanonico: resultadoEspelhoComercialV24.documentoComercialCanonico,
      erroBlocosComerciais: resultadoEspelhoComercialV24.documentoComercialCanonico?.erroBlocosComerciais || null,
      imagemComercial: resultadoEspelhoComercialV24.imagemComercial,
      templateEspelhoShadow: resultadoEspelhoComercialV24.templateEspelhoShadow,
      erroEspelhoComercial: resultadoEspelhoComercialV24.ok ? null : {
        motivo: resultadoEspelhoComercialV24.motivo,
        erro: resultadoEspelhoComercialV24.erro
      },
      aplicouMudancasOperacionais: false,
      fonte: "normalizador_comercial_shadow"
    }
  };
  const contextoProvaImagemMl = imagemCandidataMlRevalidada ? {
    jobId: job.id,
    eventId: job.evento_id,
    workspaceId: job.cliente_id || job.clienteId,
    imagemCandidataOficial: imagemCandidataMlRevalidada
  } : {};
  const promocaoImagemMl = promoverImagemOficialMercadoLivreConfirmada(oferta, metadataFinal, contextoProvaImagemMl);
  oferta = promocaoImagemMl.oferta;
  metadataFinal = promocaoImagemMl.metadata;
  if (promocaoImagemMl.promovida) {
    console.log("[ML-IMAGEM-OFICIAL-CONFIRMADA]", JSON.stringify({
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      clienteId: job.cliente_id || job.clienteId || "",
      origem: metadataFinal.imagemBaseOrigem || "",
      imagem: oferta.imagem || "",
      status: metadataFinal.imagemStatus || ""
    }));
  }
  emitirLogsEspelhoComercialV24(resultadoEspelhoComercialV24, {
    workspaceId: job.cliente_id || job.clienteId || "",
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
    ofertaId: job.oferta_id || null,
    jobId: job.id || null
  });
  if (comercialNormalizadoV24) {
    console.log(comercialNormalizadoV24.precoConfiavel ? "[OFC-V2.4-COMERCIAL-NORMALIZADO]" : "[OFC-V2.4-COMERCIAL-INVALIDO]", JSON.stringify({
      workspaceId: job.cliente_id || job.clienteId || "",
      marketplace: comercialNormalizadoV24.marketplace,
      ofertaId: job.oferta_id || null,
      jobId: job.id || null,
      precoAtual: comercialNormalizadoV24.precoAtual,
      precoAnterior: comercialNormalizadoV24.precoAnterior,
      descontoPercentual: comercialNormalizadoV24.descontoPercentual,
      precoComCupom: comercialNormalizadoV24.precoComCupom,
      precoOrigem: comercialNormalizadoV24.precoOrigem,
      precoConfiavel: comercialNormalizadoV24.precoConfiavel,
      motivo: comercialNormalizadoV24.avisoPreco || "",
      calculadoEm: comercialNormalizadoV24.calculadoEm
    }));
  }
  registrarPontoEngineMemoryStage("engine_v2_metadata_final_montada", {
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
    bytesMetadataFinal: "nao_medido"
  });
  const medirOfertaUniversal = criarMedidorEngineMemoryStage("engine_v2_oferta_universal_montar", {
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || ""
  });
  const ofertaUniversalInicial = montarOfertaUniversalEngine({
    oferta,
    ofertaEntrada,
    job,
    evento,
    link,
    metadata: metadataFinal,
    status: statusPersistencia,
    motivo: motivoPersistencia || ""
  });
  const bytesOfertaUniversal = medirBytesJsonSeguro(ofertaUniversalInicial, {
    permitirSerializar: true,
    maxChaves: 80
  });
  medirOfertaUniversal.fim({
    ok: true,
    bytesOfertaUniversal
  });
  const validacaoOfertaUniversal = validarContratoOfertaUniversal(ofertaUniversalInicial);
  metadataFinal = {
    ...metadataFinal,
    ofertaUniversalSchemaVersion: ofertaUniversalInicial.schemaVersion,
    ofertaUniversal: congelarOfertaUniversal(ofertaUniversalInicial),
    ofertaUniversalValidacao: validacaoOfertaUniversal
  };
  metadataFinal = {
    ...metadataFinal,
    classificacaoTurboCandidata: classificarTurboComercialCandidato({
      ...oferta,
      metadata: metadataFinal
    })
  };

  console.log("[OFERTA-UNIVERSAL-CRIADA]", JSON.stringify(resumoOfertaUniversalLog(ofertaUniversalInicial, validacaoOfertaUniversal)));
  console.log(validacaoOfertaUniversal.ok ? "[OFERTA-UNIVERSAL-VALIDADA]" : "[OFERTA-UNIVERSAL-REJEITADA]", JSON.stringify(resumoOfertaUniversalLog(ofertaUniversalInicial, validacaoOfertaUniversal)));
  if (retidaV2) {
    console.log("[OFERTA-UNIVERSAL-RETIDA]", JSON.stringify({
      ...resumoOfertaUniversalLog(ofertaUniversalInicial, validacaoOfertaUniversal),
      motivo: motivoPersistencia || "retida_v2"
    }));
  }
  console.log("[ENGINE-V2-INTELIGENCIA-APLICADA]", JSON.stringify({
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    workspaceId: job.cliente_id || job.clienteId || "",
    marketplace: oferta.marketplace || "",
    score: inteligenciaV2.score ?? oferta.score ?? null,
    prioridade: inteligenciaV2.prioridade ?? oferta.prioridade ?? null,
    categoria: inteligenciaV2.categoria || oferta.categoria || "",
    status: inteligenciaV2.status || "",
    motivo: inteligenciaV2.motivoDecisao || inteligenciaV2.motivo || ""
  }));
  console.log("[ENGINE-V2-AFILIACAO-CONCLUIDA]", JSON.stringify({
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    workspaceId: job.cliente_id || job.clienteId || "",
    marketplace: oferta.marketplace || "",
    statusConversao: ofertaUniversalInicial.afiliacao.statusConversao,
    temUrlBase: Boolean(ofertaUniversalInicial.afiliacao.urlBase),
    temUrlAfiliada: Boolean(ofertaUniversalInicial.afiliacao.urlAfiliada)
  }));
  const valores = [
    job.evento_id,
    link?.id || null,
    oferta.marketplace,
    oferta.titulo,
    normalizarTitulo(oferta.titulo),
    oferta.preco,
    oferta.precoOriginal,
    oferta.cupom,
    oferta.cupomTipo,
    ofertaEntrada.beneficioExtra || "",
    oferta.imagem,
    oferta.linkOriginal || link?.url_original || "",
    oferta.linkExpandido || link?.url_expandida || link?.url_normalizada || "",
    oferta.linkAfiliado,
    oferta.categoria,
    oferta.score,
    oferta.prioridade || 0,
    evento?.capturado_em || new Date(),
    statusPersistencia,
    motivoPersistencia
  ];

  let resultado;
  const medirMetadataStringify = criarMedidorEngineMemoryStage("engine_v2_metadata_json_stringify", {
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || ""
  });
  const metadataOferta = JSON.stringify(metadataFinal);
  medirMetadataStringify.fim({
    ok: true,
    bytesMetadataFinal: medirBytesJsonSeguro(metadataOferta),
    metadataSerializada: true
  });
  const usarMetadata = await engineOfertasTemMetadata();
  const medirPersistenciaOferta = criarMedidorEngineMemoryStage("engine_v2_oferta_universal_persistencia", {
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
    usarMetadata
  });

  if (job.oferta_id) {
    if (usarMetadata) {
      resultado = await queryEngine(
        `UPDATE engine_ofertas
            SET evento_id = $1,
                link_id = $2,
                marketplace = $3,
                titulo = $4,
                titulo_normalizado = $5,
                preco = $6,
                preco_original = $7,
                moeda = 'BRL',
                cupom = $8,
                tipo_cupom = $9,
                beneficio_extra = $10,
                imagem = $11,
                link_original = $12,
                link_expandido = $13,
                link_afiliado = $14,
                categoria = $15,
                score = $16,
                prioridade = $17,
                origem = 'engine_importer',
                status = $19,
                motivo_status = $20,
                capturada_em = $18,
                metadata = $21::jsonb,
                atualizada_em = NOW()
          WHERE id = $22
          RETURNING id, uuid`,
        [...valores, metadataOferta, job.oferta_id]
      );
    } else {
      resultado = await queryEngine(
        `UPDATE engine_ofertas
            SET evento_id = $1,
                link_id = $2,
                marketplace = $3,
                titulo = $4,
                titulo_normalizado = $5,
                preco = $6,
                preco_original = $7,
                moeda = 'BRL',
                cupom = $8,
                tipo_cupom = $9,
                beneficio_extra = $10,
                imagem = $11,
                link_original = $12,
                link_expandido = $13,
                link_afiliado = $14,
                categoria = $15,
                score = $16,
                prioridade = $17,
                origem = 'engine_importer',
                status = $19,
                motivo_status = $20,
                capturada_em = $18,
                atualizada_em = NOW()
          WHERE id = $21
          RETURNING id, uuid`,
        [...valores, job.oferta_id]
      );
    }
  } else if (usarMetadata) {
    resultado = await queryEngine(
      `INSERT INTO engine_ofertas (
         evento_id, link_id, marketplace, titulo, titulo_normalizado,
         preco, preco_original, moeda, cupom, tipo_cupom, beneficio_extra,
         imagem, link_original, link_expandido, link_afiliado, categoria,
         score, prioridade, origem, status, motivo_status, capturada_em, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'BRL', $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'engine_importer', $19, $20, $18, $21::jsonb)
       RETURNING id, uuid`,
      [...valores, metadataOferta]
    );
  } else {
    resultado = await queryEngine(
      `INSERT INTO engine_ofertas (
         evento_id, link_id, marketplace, titulo, titulo_normalizado,
         preco, preco_original, moeda, cupom, tipo_cupom, beneficio_extra,
         imagem, link_original, link_expandido, link_afiliado, categoria,
         score, prioridade, origem, status, motivo_status, capturada_em
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'BRL', $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'engine_importer', $19, $20, $18)
       RETURNING id, uuid`,
      valores
    );
  }

  if (!resultado.ok) {
    medirPersistenciaOferta.fim({
      ok: false,
      motivo: resultado.motivo || "oferta_gravacao_falhou",
      erroEtapa: resultado.erro || ""
    });
    logEngineImporterErro({ jobId: job.id, etapa: "oferta_gravada", motivo: resultado.motivo, erro: resultado.erro || "" });
    return { ok: false, motivo: resultado.motivo || "oferta_gravacao_falhou", erro: resultado.erro || "" };
  }

  const ofertaId = resultado.resultado.rows[0]?.id;
  if (!ofertaId) {
    medirPersistenciaOferta.fim({
      ok: false,
      motivo: "oferta_nao_retornada"
    });
    return { ok: false, motivo: "oferta_nao_retornada" };
  }
  medirPersistenciaOferta.fim({
    ok: true,
    ofertaId
  });

  if (usarMetadata) {
    const ofertaUniversalPersistida = congelarOfertaUniversal({
      ...metadataFinal.ofertaUniversal,
      ofertaId,
      atualizadoEm: new Date().toISOString()
    });
    metadataFinal = {
      ...metadataFinal,
      ofertaUniversal: ofertaUniversalPersistida
    };
    const metadataFinalPersistida = JSON.stringify(metadataFinal);
    const medirPersistenciaMetadata = criarMedidorEngineMemoryStage("engine_v2_oferta_universal_metadata_persistida", {
      jobId: job.id || null,
      eventoId: job.evento_id || null,
      marketplace: oferta.marketplace || job.marketplace || job.marketplace_detectado || "",
      ofertaId,
      bytesMetadataFinal: medirBytesJsonSeguro(metadataFinalPersistida),
      bytesOfertaUniversal: medirBytesJsonSeguro(ofertaUniversalPersistida, {
        permitirSerializar: true,
        maxChaves: 80
      })
    });
    const atualizacaoMetadata = await queryEngine(
      `UPDATE engine_ofertas
          SET metadata = $2::jsonb,
              atualizada_em = NOW()
        WHERE id = $1
        RETURNING id`,
      [ofertaId, metadataFinalPersistida]
    );
    const persistedBridge = metadataFinal?.intelligenceV1Routing || null;
    const persistedValidation = persistedBridge ? validateRoutingBridge(persistedBridge) : null;
    observeMetadataBoundary("persistence", {
      present: Boolean(persistedBridge),
      valid: persistedValidation?.valid === true,
      reasons: persistedValidation
        ? reasonClassesFromValidationErrors(persistedValidation.errors)
        : ["envelope_missing"],
      outcome: atualizacaoMetadata.ok === true ? "written" : "write_failed"
    });
    medirPersistenciaMetadata.fim({
      ok: atualizacaoMetadata.ok === true
    });
    if (!atualizacaoMetadata.ok) {
      logEngineImporterErro({
        jobId: job.id,
        ofertaId,
        etapa: "oferta_universal_metadata",
        motivo: atualizacaoMetadata.motivo || "metadata_update_falhou",
        erro: atualizacaoMetadata.erro || ""
      });
      return {
        ok: false,
        motivo: atualizacaoMetadata.motivo || "oferta_universal_metadata_falhou",
        erro: atualizacaoMetadata.erro || ""
      };
    }
    // Projeção leve após a Oferta Universal validada e persistida. Nunca interfere no Engine.
    if (seguranca.ok && validacaoOfertaUniversal.ok === true) {
      try {
        registrarAchado({
          clienteId: job.cliente_id || job.clienteId,
          ofertaId,
          ofertaUniversal: ofertaUniversalPersistida,
          metadata: metadataFinal,
          capturedAt: evento?.capturado_em || ofertaUniversalPersistida.criadoEm
        });
      } catch (error) {
        console.warn("[ACHADOS-V2-PROJECAO-FALHA]", {
          workspaceId: job.cliente_id || job.clienteId || "",
          ofertaId,
          motivo: String(error?.codigo || "storage_indisponivel").slice(0, 80)
        });
      }
    }
  }

  if (normalizarMarketplaceMemoria(oferta.marketplace) === "shopee") {
    const precoAuditoria = objetoSeguro(
      metadataFinal.precoAuditoria || metadataFinal.produto?.precoAuditoria || {}
    );
    const templateInputV2 = objetoSeguro(metadataFinal.inteligenciaUniversalV2?.templateInput || {});
    console.log("[SHOPEE-PRECO-AUDITORIA]", JSON.stringify({
      etapa: "engine_ofertas",
      jobId: job.id || null,
      clienteId: job.cliente_id || job.clienteId || "",
      urlOriginal: oferta.linkOriginal || link?.url_original || "",
      urlExpandida: oferta.linkExpandido || link?.url_expandida || "",
      shopId: oferta.shopId || "",
      itemId: oferta.itemId || "",
      titulo: oferta.titulo || "",
      precoTextoRadar: precoAuditoria.precoTextoRadar || "",
      precoApi: precoAuditoria.precoApi ?? "",
      precoBruto: precoAuditoria.precoBruto ?? "",
      precoNormalizado: precoAuditoria.precoNormalizado ?? "",
      precoAdapter: precoAuditoria.precoAdapter ?? ofertaEntrada.preco ?? ofertaEntrada.precoAtual ?? null,
      precoEngine: oferta.preco ?? null,
      precoTemplate: templateInputV2.precoAtual ?? oferta.preco ?? null,
      origemPreco: precoAuditoria.origemPreco || "",
      motivoEscolhaPreco: precoAuditoria.motivoEscolhaPreco || "",
      campoPrecoUsado: precoAuditoria.campoPrecoUsado || "",
      tipoCampoPrecoUsado: precoAuditoria.tipoCampoPrecoUsado || "",
      precoAntesNormalizacao: precoAuditoria.precoAntesNormalizacao ?? "",
      precoDepoisNormalizacao: precoAuditoria.precoDepoisNormalizacao ?? "",
      normalizadorAplicado: precoAuditoria.normalizadorAplicado || "",
      suspeitaFator100: precoAuditoria.suspeitaFator100 === true
    }));
  }

  logEngineImporterOfertaCriada({
    jobId: job.id,
    ofertaId,
    clienteId: job.cliente_id || job.clienteId || "",
    marketplace: oferta.marketplace,
    titulo: oferta.titulo,
    preco: oferta.preco,
    precoOriginal: oferta.precoOriginal,
    cupom: oferta.cupom,
    linkAfiliado: oferta.linkAfiliado,
    temImagem: Boolean(oferta.imagem),
    imagemPreview: normalizarTexto(oferta.imagem || "").slice(0, 140),
    categoria: oferta.categoria,
    score: oferta.score,
    prioridade: oferta.prioridade || 0,
    inteligenciaV2: metadataFinal.inteligenciaUniversalV2 ? {
      modo: metadataFinal.inteligenciaUniversalV2.modo,
      status: metadataFinal.inteligenciaUniversalV2.status,
      motivoDecisao: metadataFinal.inteligenciaUniversalV2.motivoDecisao,
      memoria: metadataFinal.inteligenciaUniversalV2.memoria?.motivo || "",
      memoriaDisponivel: metadataFinal.inteligenciaUniversalV2.memoriaDisponivel === true,
      totalMemoriaCandidatos: metadataFinal.inteligenciaUniversalV2.totalMemoriaCandidatos || 0,
      totalMemoriaAnteriores: metadataFinal.inteligenciaUniversalV2.totalMemoriaAnteriores || 0,
      totalMemoriaCompativeis: metadataFinal.inteligenciaUniversalV2.totalMemoriaCompativeis || 0,
      totalMemoriaJanela2h: metadataFinal.inteligenciaUniversalV2.totalMemoriaJanela2h || 0,
      valorEfetivoAtual: metadataFinal.inteligenciaUniversalV2.valorEfetivoAtual ?? null,
      menorValorEfetivoJanela: metadataFinal.inteligenciaUniversalV2.menorValorEfetivoJanela ?? null,
      memoriaOficialStatus: metadataFinal.inteligenciaUniversalV2.memoriaOficialStatus || "neutra",
      memoriaOficialMotivo: metadataFinal.inteligenciaUniversalV2.memoriaOficialMotivo || "",
      memoriaOficialShadowStatus: metadataFinal.inteligenciaUniversalV2.memoriaOficialShadowStatus || "neutra",
      memoriaOficialShadowMotivo: metadataFinal.inteligenciaUniversalV2.memoriaOficialShadowMotivo || "",
      motivoMemoria: metadataFinal.inteligenciaUniversalV2.motivoMemoria || "",
      produtoIdDetectado: metadataFinal.inteligenciaUniversalV2.produtoIdDetectado || "",
      precoCaiu: metadataFinal.inteligenciaUniversalV2.precoCaiu === true,
      cupomNovo: metadataFinal.inteligenciaUniversalV2.cupomNovo === true,
      beneficioMelhorou: metadataFinal.inteligenciaUniversalV2.beneficioMelhorou === true,
      repeticaoIdentica: metadataFinal.inteligenciaUniversalV2.repeticaoIdentica === true,
      historicoCompativelSemMelhoria: metadataFinal.inteligenciaUniversalV2.historicoCompativelSemMelhoria === true,
      valorEfetivo: metadataFinal.inteligenciaUniversalV2.valorEfetivo ?? null,
      valorEfetivoCentavos: metadataFinal.inteligenciaUniversalV2.valorEfetivoCentavos ?? null,
      valorEfetivoOrigem: metadataFinal.inteligenciaUniversalV2.valorEfetivoOrigem || "",
      valorEfetivoComprovado: metadataFinal.inteligenciaUniversalV2.valorEfetivoComprovado === true,
      valorEfetivoDetalhes: metadataFinal.inteligenciaUniversalV2.valorEfetivoDetalhes || {}
    } : null,
    status: statusPersistencia,
    atualizada: Boolean(job.oferta_id)
  });
  void registrarOfertaUniversalCriada({
    job,
    ofertaId,
    oferta,
    status: statusPersistencia,
    motivo: motivoPersistencia || "oferta_criada"
  });
  return {
    ok: true,
    ofertaId,
    ofertaUuid: resultado.resultado.rows[0]?.uuid,
    oferta,
    retidaV2,
    statusV2: inteligenciaV2.status || "",
    motivoV2: motivoPersistencia || ""
  };
}
async function marcarJobOfertaCriada(jobId, ofertaId) {
  const resultado = await queryEngine(
    `UPDATE engine_jobs_cliente
        SET status = 'oferta_criada', oferta_id = $2, motivo_final = 'oferta_criada', atualizado_em = NOW()
      WHERE id = $1 AND status = 'importando'
      RETURNING id, status, oferta_id`,
    [jobId, ofertaId]
  );

  if (!resultado.ok) {
    logEngineImporterErro({ jobId, etapa: "marcar_oferta_criada", motivo: resultado.motivo, erro: resultado.erro || "" });
  }

  if (resultado.ok && resultado.resultado.rowCount === 0) {
    logEngineImporterErro({ jobId, etapa: "marcar_oferta_criada", motivo: "job_nao_importando", erro: "" });
    return { ...resultado, ok: false, ignorado: true, motivo: "job_nao_importando" };
  }

  return resultado;
}

async function marcarJobRetidaV2(jobId, ofertaId, motivo = "retida_v2") {
  const resultado = await queryEngine(
    `UPDATE engine_jobs_cliente
        SET status = 'retida_v2', oferta_id = $2, motivo_final = $3, atualizado_em = NOW()
      WHERE id = $1 AND status = 'importando'
      RETURNING id, status, oferta_id, motivo_final`,
    [jobId, ofertaId, motivo || "retida_v2"]
  );

  if (!resultado.ok) {
    logEngineImporterErro({ jobId, etapa: "marcar_retida_v2", motivo: resultado.motivo, erro: resultado.erro || "" });
  }

  if (resultado.ok && resultado.resultado.rowCount === 0) {
    logEngineImporterErro({ jobId, etapa: "marcar_retida_v2", motivo: "job_nao_importando", erro: "" });
    return { ...resultado, ok: false, ignorado: true, motivo: "job_nao_importando" };
  }

  return resultado;
}

async function marcarJobErroImportacao(jobId, motivo = "erro_importacao", detalhes = {}) {
  await registrarEtapaImportacao(jobId, "importacao_finalizada", "erro", motivo, detalhes);
  return marcarJobStatus(jobId, "erro_importacao", motivo, { statusEsperado: ["importando", "pronto_para_importar"] });
}

function numeroRetryAfiliacaoShopee(job = {}) {
  const valor = Number(job?.metadata?.afiliacaoWorkspaceRetry?.tentativas || 0);
  return Number.isInteger(valor) && valor >= 0 ? valor : 0;
}

function planoRetryAfiliacaoShopee(job = {}, agora = new Date()) {
  const tentativasAnteriores = numeroRetryAfiliacaoShopee(job);
  const tentativa = tentativasAnteriores + 1;
  const atrasosMs = [30_000, 120_000, 300_000];
  const atrasoMs = atrasosMs[tentativa - 1] || null;
  const dataBase = agora instanceof Date ? agora : new Date(agora);

  if (!Number.isFinite(dataBase.getTime()) || !atrasoMs) {
    return { reagendar: false, tentativa, tentativasAnteriores };
  }

  const proximaTentativaEm = new Date(dataBase.getTime() + atrasoMs);
  return {
    reagendar: true,
    tentativa,
    tentativasAnteriores,
    atrasoMs,
    proximaTentativaEm: proximaTentativaEm.toISOString(),
    proximaTentativaEmMs: proximaTentativaEm.getTime()
  };
}

async function agendarRetryAfiliacaoShopee(job = {}, detalhes = {}, opcoes = {}) {
  const plano = planoRetryAfiliacaoShopee(job, opcoes.agora || new Date());
  if (!plano.reagendar) {
    return { ok: false, esgotado: true, motivo: "afiliacao_workspace_nao_confirmada_apos_retries", ...plano };
  }

  const estadoRetry = {
    tentativas: plano.tentativa,
    motivo: "afiliacao_workspace_nao_confirmada",
    ultimoErroEm: new Date(opcoes.agora || Date.now()).toISOString(),
    proximaTentativaEm: plano.proximaTentativaEm,
    proximaTentativaEmMs: plano.proximaTentativaEmMs
  };
  const resultado = await queryEngine(
    `UPDATE engine_jobs_cliente
        SET status = 'pronto_para_importar',
            tentativas = COALESCE(tentativas, 0) + 1,
            motivo_final = 'afiliacao_workspace_nao_confirmada',
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('afiliacaoWorkspaceRetry', $2::jsonb),
            atualizado_em = NOW()
      WHERE id = $1 AND status = 'importando'
      RETURNING id, status, tentativas, motivo_final, metadata`,
    [job.id, JSON.stringify(estadoRetry)]
  );

  if (!resultado.ok) return { ...resultado, ...plano };
  if (resultado.resultado.rowCount === 0) {
    return { ...resultado, ok: false, ignorado: true, motivo: "job_nao_importando", ...plano };
  }

  await registrarEtapaImportacao(job.id, "importacao_retry_agendado", "pendente", "afiliacao_workspace_nao_confirmada", {
    marketplace: "shopee",
    tentativa: plano.tentativa,
    atrasoMs: plano.atrasoMs,
    proximaTentativaEm: plano.proximaTentativaEm,
    ...detalhes
  });
  return { ok: true, ...plano, estadoRetry };
}

function planoRetryImagemMagaluLocal(job = {}, agora = new Date(), detalhes = {}) {
  const anterior = job?.metadata?.localWorkerImageRetry || {};
  const etapa = detalhes.capability === "magalu_identity_v1" && detalhes.motivo === "aguardando_identidade_local"
    ? "identidade"
    : detalhes.capability === "magalu_image_v1" && detalhes.motivo === "imagem_oficial_local_pendente"
      ? "imagem" : "";
  const identidadeAnterior = anterior.etapa === "identidade" && anterior.capability === "magalu_identity_v1";
  const imagemAnterior = anterior.etapa === "imagem" && anterior.capability === "magalu_image_v1";
  // One forward transition in the existing retry state; never reset legacy/unknown
  // budgets or allow image -> identity -> image to create an unbounded cycle.
  const tentativasAnteriores = etapa === "imagem" && identidadeAnterior
    ? 0 : Number(anterior.tentativas || 0);
  const tentativa = Number.isInteger(tentativasAnteriores) && tentativasAnteriores >= 0 ? tentativasAnteriores + 1 : 1;
  if (etapa === "identidade" && imagemAnterior) return { reagendar: false, tentativa, tentativasAnteriores };
  let atrasoMs = [30_000, 120_000, 300_000][tentativa - 1] || null;
  const dataBase = agora instanceof Date ? agora : new Date(agora);
  let identidadeTask;
  if (etapa === "identidade" && detalhes.identidadeTask) {
    const task = detalhes.identidadeTask;
    const old = anterior.identidadeTask;
    const bound = task.jobId === String(job.id) && task.eventoId === String(job.evento_id) &&
      task.workspaceId === String(job.cliente_id) && task.linkId && task.taskId && task.identityKey &&
      ["pending", "leased"].includes(task.status) &&
      (!old || ["jobId", "eventoId", "workspaceId", "linkId", "identityKey", "taskId"]
        .every(k => String(old[k]) === String(task[k])));
    const fresh = avaliarFrescorPreImporter(job, { agoraMs: dataBase.getTime() });
    const deadline = Math.min(Date.parse(task.expiresAt), Date.parse(task.createdAt) + 15 * 60_000,
      old ? Date.parse(old.deadline) : Infinity, fresh.manualV2 ? Infinity : Date.parse(fresh.expiraEmComercial));
    if (!bound || fresh.expirada || !Number.isFinite(deadline) || deadline <= dataBase.getTime()) {
      return { reagendar: false, tentativa, tentativasAnteriores };
    }
    identidadeTask = { ...task, deadline: new Date(deadline).toISOString() };
    atrasoMs = Math.min(atrasoMs || 30_000, deadline - dataBase.getTime());
  }
  if (!Number.isFinite(dataBase.getTime()) || !atrasoMs) return { reagendar: false, tentativa, tentativasAnteriores };
  const proximaTentativaEm = new Date(dataBase.getTime() + atrasoMs);
  const etapaPersistida = etapa || (identidadeAnterior ? "identidade" : imagemAnterior ? "imagem" : "");
  return { reagendar: true, tentativa, tentativasAnteriores, atrasoMs, ...(identidadeTask ? { identidadeTask } : {}), proximaTentativaEm: proximaTentativaEm.toISOString(), proximaTentativaEmMs: proximaTentativaEm.getTime(), ...(etapaPersistida ? { etapa: etapaPersistida } : {}) };
}

async function agendarRetryImagemMagaluLocal(job = {}, detalhes = {}, opcoes = {}) {
  const plano = planoRetryImagemMagaluLocal(job, opcoes.agora || new Date(), detalhes);
  if (!plano.reagendar) return { ok: false, esgotado: true, motivo: "sem_imagem_apos_retries", ...plano };
  const estadoRetry = {
    tentativas: plano.tentativa,
    ...(plano.identidadeTask ? { identidadeTask: plano.identidadeTask } : {}),
    ...(plano.etapa ? { etapa: plano.etapa, capability: plano.etapa === "identidade" ? "magalu_identity_v1" : "magalu_image_v1" } : {}),
    motivo: "sem_imagem_local_worker_pendente",
    ultimoErroEm: new Date(opcoes.agora || Date.now()).toISOString(),
    proximaTentativaEm: plano.proximaTentativaEm,
    proximaTentativaEmMs: plano.proximaTentativaEmMs
  };
  const resultado = await queryEngine(
    `UPDATE engine_jobs_cliente
        SET status = 'pronto_para_importar',
            tentativas = COALESCE(tentativas, 0) + 1,
            motivo_final = 'aguardando_enriquecimento_local',
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('localWorkerImageRetry', $2::jsonb),
            atualizado_em = NOW()
      WHERE id = $1 AND status = 'importando'
      RETURNING id, status, tentativas, motivo_final, metadata`,
    [job.id, JSON.stringify(estadoRetry)]
  );
  if (!resultado.ok) return { ...resultado, ...plano };
  if (resultado.resultado.rowCount === 0) return { ...resultado, ok: false, ignorado: true, motivo: "job_nao_importando", ...plano };
  await registrarEtapaImportacao(job.id, "importacao_retry_agendado", "pendente", "aguardando_enriquecimento_local", {
    marketplace: "magalu",
    tentativa: plano.tentativa,
    atrasoMs: plano.atrasoMs,
    proximaTentativaEm: plano.proximaTentativaEm,
    ...detalhes
  });
  return { ok: true, ...plano, estadoRetry };
}

function planoRetryImagemMercadoLivreLocal(job = {}, agora = new Date()) {
  const tentativasAnteriores = Number(job?.metadata?.localWorkerImageRetry?.tentativas || 0);
  const tentativa = Number.isInteger(tentativasAnteriores) && tentativasAnteriores >= 0 ? tentativasAnteriores + 1 : 1;
  const atrasoMs = [30_000, 120_000, 300_000][tentativa - 1] || null;
  const dataBase = agora instanceof Date ? agora : new Date(agora);
  if (!Number.isFinite(dataBase.getTime()) || !atrasoMs) return { reagendar: false, tentativa, tentativasAnteriores };
  const proximaTentativaEm = new Date(dataBase.getTime() + atrasoMs);
  return { reagendar: true, tentativa, tentativasAnteriores, atrasoMs, proximaTentativaEm: proximaTentativaEm.toISOString(), proximaTentativaEmMs: proximaTentativaEm.getTime() };
}

async function agendarRetryImagemMercadoLivreLocal(job = {}, detalhes = {}, opcoes = {}) {
  const agora = new Date(opcoes.agora || Date.now());
  const vinculo = detalhes.vinculo;
  const anterior = job.metadata?.localWorkerImageRetry?.vinculo;
  const tentativaAnterior = anterior ? Number(job.metadata.localWorkerImageRetry.tentativas) : 0;
  const plano = planoRetryImagemMercadoLivreLocal(vinculo ? { metadata: { localWorkerImageRetry: { tentativas: tentativaAnterior } } } : job, agora);
  const ultimaEspera = vinculo && (plano.tentativa > 2 || !(plano.proximaTentativaEmMs < vinculo.deadline));
  const aguardarConclusao = ultimaEspera && Boolean(vinculo.taskId && vinculo.epoch && vinculo.technicalSlug);
  if (vinculo && (job.metadata?.localWorkerImageRetry?.aguardandoConclusao ||
      vinculo.deadline <= agora.getTime() || (ultimaEspera && !aguardarConclusao) ||
      (anterior && (anterior.chave !== vinculo.chave || anterior.epoch !== vinculo.epoch ||
        (anterior.taskId && anterior.taskId !== vinculo.taskId))))) {
    return { ok: false, esgotado: true, motivo: "identidade_local_expirada", ...plano };
  }
  if (!plano.reagendar && !aguardarConclusao) return { ok: false, esgotado: true, motivo: "sem_imagem_apos_retries", ...plano };
  if (aguardarConclusao) {
    plano.proximaTentativaEmMs = vinculo.deadline;
    plano.proximaTentativaEm = new Date(vinculo.deadline).toISOString();
    plano.atrasoMs = vinculo.deadline - agora.getTime();
  }
  const candidatoInformado = detalhes.imagemCandidataOficial;
  const candidatoAnterior = job.metadata?.localWorkerImageRetry?.imagemCandidataOficial;
  const imagemCandidataOficial = vinculo && candidatoImagemOficialMlCorrespondeVinculo(candidatoInformado, vinculo, agora.getTime())
    ? candidatoInformado
    : (vinculo && candidatoImagemOficialMlCorrespondeVinculo(candidatoAnterior, vinculo, agora.getTime())
      ? candidatoAnterior : null);
  const estadoRetry = {
    tentativas: plano.tentativa,
    ...(aguardarConclusao ? { aguardandoConclusao: true } : {}),
    motivo: "sem_imagem_local_worker_pendente",
    ultimoErroEm: new Date(opcoes.agora || Date.now()).toISOString(),
    proximaTentativaEm: plano.proximaTentativaEm,
    proximaTentativaEmMs: plano.proximaTentativaEmMs,
    ...(vinculo ? { vinculo } : {}),
    ...(imagemCandidataOficial ? { imagemCandidataOficial } : {}),
    ...(detalhes.productId ? { productId: detalhes.productId } : {}),
    ...(detalhes.capability ? { capability: detalhes.capability } : {})
  };
  const reagendar = () => queryEngine(
    `UPDATE engine_jobs_cliente
        SET status = 'pronto_para_importar',
            tentativas = COALESCE(tentativas, 0) + 1,
            motivo_final = 'aguardando_enriquecimento_local',
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('localWorkerImageRetry', $2::jsonb),
            atualizado_em = NOW()
      WHERE id = $1 AND status = 'importando'
        AND ($3::bigint IS NULL OR (clock_timestamp() < to_timestamp($3::double precision / 1000)
          AND COALESCE(metadata #>> '{localWorkerImageRetry,vinculo,chave}', '') = $4
          AND (CASE WHEN $4 = '' THEN 0 ELSE (metadata #>> '{localWorkerImageRetry,tentativas}')::int END) = $5::int
          AND ($6::timestamptz IS NULL OR EXISTS (SELECT 1 FROM engine_operation_state s
            WHERE s.id=1 AND s.mode='UNIVERSAL' AND s.operation_epoch_started_at=$6::timestamptz))
          AND EXISTS (SELECT 1 FROM engine_eventos_brutos e WHERE e.id = engine_jobs_cliente.evento_id
            AND ${sqlFiltroEpochReal("e")})))
      RETURNING id, status, tentativas, motivo_final, metadata`,
    [job.id, JSON.stringify(estadoRetry), vinculo?.deadline || null,
      anterior?.chave || "", tentativaAnterior, vinculo?.epoch || null]
  );
  let resultado = await reagendar();
  if (vinculo && !resultado.ok) resultado = await reagendar();
  if (!resultado.ok) return { ...resultado, ...plano };
  if (resultado.resultado.rowCount === 0) return { ...resultado, ok: false, ignorado: true, motivo: "job_nao_importando", ...plano };
  await registrarEtapaImportacao(job.id, "importacao_retry_agendado", "pendente", "aguardando_enriquecimento_local", {
    marketplace: "mercadolivre",
    tentativa: plano.tentativa,
    atrasoMs: plano.atrasoMs,
    proximaTentativaEm: plano.proximaTentativaEm,
    productId: detalhes.productId || "",
    capability: detalhes.capability || "ml_image_v1"
  });
  return { ok: true, ...plano, estadoRetry };
}

module.exports = {
  buscarJobsProntos,
  separarResultadoJobsProntos,
  resolverImagemEngineFallback,
  tentarMarcarImportando,
  registrarEtapaImportacao,
  carregarEventoBruto,
  carregarLinksEvento,
  gravarOfertaEngine,
  marcarJobOfertaCriada,
  marcarJobRetidaV2,
  marcarJobErroImportacao,
  numeroRetryAfiliacaoShopee,
  planoRetryAfiliacaoShopee,
  agendarRetryAfiliacaoShopee,
  planoRetryImagemMagaluLocal,
  agendarRetryImagemMagaluLocal,
  validarCallbackIdentidadeMagaluParaAcordar,
  acordarJobMagaluPorIdentidade,
  planoRetryImagemMercadoLivreLocal,
  agendarRetryImagemMercadoLivreLocal,
  normalizarOfertaImportada,
  enriquecerTituloMlPorOcorrencia,
  limparTituloCapturadoMercadoLivre,
  avaliarGateQualidadeAliExpressImagem,
  avaliarGateIdentidadeMercadoLivre,
  validarCapturaFactualMercadoLivre,
  resolverCategoriaEngine,
  reclassificarCategoriaFinalEngine,
  resolverTituloFactualEngine,
  tituloFactualConfiavelEngine,
  buscarImagemCanonicaMercadoLivre,
  buscarImagemOficialMercadoLivrePorMlb,
  extrairImagemOficialMercadoLivreApi,
  imagemMercadoLivreDeveBuscarCanonica,
  extrairImagemPolycardMercadoLivreHtml,
  montarUrlImagemPolycardMl,
  validarImagemPolycardMercadoLivre,
  resolverIdentidadeMlWorker,
  montarDiagnosticoGateImagemMercadoLivreLocalWorker,
  materializarImagemRadarMirrorSeNecessario,
  comercialCapturadoClonador,
  aplicarComercialCapturadoClonador,
  aplicarPonteIntegridadeComercial,
  ocorrenciasRadarComerciais,
  aplicarGuardaOcorrenciasRadar,
  aplicarSombraInteligenciaUniversalV2,
  resolverPrioridadeCupomImporter
};
