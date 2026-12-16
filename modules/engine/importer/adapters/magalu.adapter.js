"use strict";

const { normalizarNumeroMoeda } = require("../../../../utils/moeda");
const {
  produtoIdPorUrl,
  hostMagaluValido
} = require("../../../marketplaces/magalu/magalu-parser");
const {
  resolverFatosMagalu
} = require("../../../marketplaces/magalu/magalu-factual-resolver");
const {
  PROOF_TYPE_PAGE_VALIDATED,
  PROOF_TYPE_DETERMINISTIC_WORKSPACE,
  criarProvaAfiliacaoWorkspaceMagalu
} = require("../../../marketplaces/magalu/afiliacao-workspace");
const {
  construirUrlDeterministicaWorkspaceMagalu,
  normalizarPromoterIdMagalu
} = require("../../../marketplaces/magalu/magalu-affiliate-link");
const {
  resolverImagemMagazineVoce,
  hostnameMlcdnSeguro,
  urlImagemResumo
} = require("../../../marketplaces/magalu/magalu-image-resolver");
const {
  escolherProdutoPrincipal,
  resumoLinksClassificados
} = require("../../link-role.service");
const {
  sanitizarUrlFonteMagalu,
  sanitizarUrlOneLinkMagalu,
  sanitizarUrlProdutoMagalu,
  produtoIdUrlMagalu,
  varianteIdMagaluUrl,
  chaveIdentidadeMagalu,
  validarResultadoMagaluIdentity,
  MAGALU_IDENTITY_RESULT_TTL_MS,
  MAGALU_IDENTITY_CACHE_TTL_MS
} = require("../../../local-worker/magalu-identity.contract");
const { resolverRedirectUniversal } = require("../../../radar/redirect/redirect-resolver");
const { tituloComercialUniversalValido } = require("../../../radar/comercial-precedencia");
const { montarProvaTituloTecnico } = require("./prova-identidade-tecnica");

const POLITICA_MAGALU_ENGINE = Object.freeze({
  timeoutMs: 2500,
  retries: 0,
  retryDelayMs: 0
});

function texto(valor = "") {
  return String(valor || "").trim();
}

function valorPresente(valor) {
  return valor !== null && valor !== undefined && texto(valor) !== "";
}

function primeiroValor(...valores) {
  for (const valor of valores) {
    if (valorPresente(valor)) return valor;
  }
  return "";
}

function numeroPreco(valor = "") {
  return normalizarNumeroMoeda(valor);
}

function textoOriginalEvento(evento = {}) {
  return texto(evento.texto_original || evento.textoOriginal || evento.texto || "");
}

function objetosPrecoRadarEvento(evento = {}) {
  const candidatos = [
    evento,
    evento.metadata,
    evento.radarMirror,
    evento.metadata?.radarMirror,
    evento.metadata?.radarEspelhoComercial,
    evento.metadata?.ofcV24?.comercialNormalizado,
    evento.metadata?.ofcV24?.documentoComercialCanonico
  ];

  return candidatos.filter(item => item && typeof item === "object" && !Array.isArray(item));
}

function campoValorPrecoRadar(campo) {
  if (campo && typeof campo === "object" && !Array.isArray(campo)) {
    return primeiroValor(campo.valor, campo.atualCapturado, campo.precoAtual, campo.texto, campo.raw);
  }
  return campo;
}

function extrairPrecoEstruturadoRadarMagalu(evento = {}) {
  const chavesDiretas = ["precoAtual", "preco", "precoOferta", "precoPor", "valorEfetivo"];

  for (const origem of objetosPrecoRadarEvento(evento)) {
    for (const chave of chavesDiretas) {
      const valor = campoValorPrecoRadar(origem[chave]);
      if (numeroPreco(valor) !== null) return valor;
    }

    const preco = origem.preco && typeof origem.preco === "object" ? origem.preco : null;
    if (preco) {
      for (const chave of ["atualCapturado", "atual", "precoAtual", "valor"]) {
        const valor = campoValorPrecoRadar(preco[chave]);
        if (numeroPreco(valor) !== null) return valor;
      }
    }

    const comercial = origem.comercial && typeof origem.comercial === "object" ? origem.comercial : null;
    if (comercial) {
      for (const chave of chavesDiretas) {
        const valor = campoValorPrecoRadar(comercial[chave]);
        if (numeroPreco(valor) !== null) return valor;
      }
    }
  }

  return "";
}

function extrairPrecoTextoRadarMagalu(textoRadar = "") {
  const ofertaComercial = extrairOfertaComercialTextoRadarMagalu(textoRadar);
  if (numeroPreco(ofertaComercial.precoAtual) !== null) return ofertaComercial.precoAtual;

  const linhas = String(textoRadar || "")
    .split(/\r?\n/)
    .map(linha => linha.trim())
    .filter(Boolean);

  for (const linha of linhas) {
    const normalizada = linha.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (!/r\$\s*\d/i.test(linha)) continue;
    if (/\b(cupom|off|desconto|cashback|frete|economia|voucher|sku|codigo|quantidade|qtd|parcela|parcelamento)\b/i.test(normalizada)) continue;
    if (/\b\d{1,2}\s*x\s+de\b/i.test(normalizada)) continue;
    if (/^\s*de\b/i.test(normalizada) && !/\bpor\b/i.test(normalizada)) continue;
    const match = linha.match(/R\$\s*\d{1,3}(?:[\.\s]?\d{3})*(?:,\d{2})?|R\$\s*\d+(?:,\d{2})?/i);
    if (match) return match[0].replace(/\s+/g, " ").trim();
  }

  return "";
}

function extrairOfertaComercialTextoRadarMagalu(textoRadar = "") {
  const texto = String(textoRadar || "").replace(/\r/g, "");
  const valorMonetario = "(\\d{1,3}(?:\\.\\d{3})*,\\d{2}|\\d+,\\d{2})";
  const capturar = rotulo => {
    const padrao = new RegExp(
      `(?:^|[|;\\n])\\s*${rotulo}\\s*:?\\s*(?:R\\$\\s*)?${valorMonetario}(?=\\s*(?:$|[|;\\n]))`,
      "i"
    );
    return texto.match(padrao)?.[1] || "";
  };

  return {
    precoAtual: capturar("por"),
    precoAnterior: capturar("de")
  };
}

function extrairPrecoRadarSeguroMagalu(evento = {}) {
  return primeiroValor(
    extrairPrecoTextoRadarMagalu(textoOriginalEvento(evento)),
    extrairPrecoEstruturadoRadarMagalu(evento)
  );
}

function extrairPrecoAnteriorRadarSeguroMagalu(evento = {}) {
  const precoAnteriorTexto = extrairOfertaComercialTextoRadarMagalu(textoOriginalEvento(evento)).precoAnterior;
  if (numeroPreco(precoAnteriorTexto) !== null) return precoAnteriorTexto;

  const chaves = ["precoAnterior", "precoOriginal", "precoDe", "precoAntes"];
  for (const origem of objetosPrecoRadarEvento(evento)) {
    for (const chave of chaves) {
      const valor = campoValorPrecoRadar(origem[chave]);
      if (numeroPreco(valor) !== null) return valor;
    }
    const preco = origem.preco && typeof origem.preco === "object" ? origem.preco : null;
    if (preco) {
      for (const chave of chaves) {
        const valor = campoValorPrecoRadar(preco[chave]);
        if (numeroPreco(valor) !== null) return valor;
      }
    }
  }
  return "";
}

function extrairCupomRadarSeguroMagalu(evento = {}) {
  const candidatos = [
    evento.cupom,
    evento.codigoCupom,
    evento.metadata?.cupom,
    evento.metadata?.codigoCupom,
    evento.radarMirror?.cupom,
    evento.metadata?.radarMirror?.cupom,
    evento.metadata?.ofcV24?.comercialNormalizado?.cupom
  ];
  for (const candidato of candidatos) {
    const valor = texto(candidato && typeof candidato === "object"
      ? primeiroValor(candidato.codigo, candidato.valor, candidato.texto)
      : candidato);
    if (valor) return valor;
  }
  return "";
}

function normalizarTextoComparacaoMagalu(valor = "") {
  return texto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function tituloRadarPromocionalOuOperacionalMagalu(valor = "") {
  const titulo = normalizarTextoComparacaoMagalu(valor).replace(/\s+/g, " ").trim();
  if (!titulo) return true;
  return /^(?:menor preco\b|pra quem\b|para quem\b|aproveita\b|aproveite\b|corre\b|convide\b|convida\b|garanta\b|grupo de ofertas\b|bot de alertas\b|cupons? costumam\b)/i.test(titulo) ||
    /^(?:suas?\b.*\b(?:agradecem|merecem|pedem)\b)/i.test(titulo) ||
    /\b(?:imperdivel|oferta do dia|ultimas unidades|link abaixo|enviando o link)\b/i.test(titulo);
}

function tituloRadarSeguroMagalu(valor = "") {
  if (valor && typeof valor === "object") return "";
  const titulo = texto(valor).replace(/\s+/g, " ");
  if (titulo.length < 4) return "";
  if (!tituloComercialUniversalValido(titulo, { marketplace: "magalu" })) return "";
  if (/https?:\/\//i.test(titulo)) return "";
  if (/r\$\s*\d/i.test(titulo)) return "";

  const normalizado = normalizarTextoComparacaoMagalu(titulo);
  if (/\b(captcha|complete o captcha|nao e possivel acessar a pagina)\b/i.test(normalizado)) return "";
  if (/^(?:oferta|promocao|promo|produto|achadinho)\s*(?:magalu|magazine luiza)?$/i.test(normalizado)) return "";
  if (/^(?:por|de|pix|preco|valor|parcel|cupom|codigo|cod|frete|desconto|economia|off|link)\b/i.test(normalizado)) return "";
  if (tituloRadarPromocionalOuOperacionalMagalu(titulo)) return "";

  return titulo;
}

function limparTituloCapturadoMagalu(valor = "") {
  if (typeof valor !== "string" || valor.length > 500 || /[\r\n]/.test(valor)) return "";
  const semEmojis = valor
    .replace(/([#*0-9])\uFE0F?\u20E3/gu, "$1")
    .replace(/\p{Regional_Indicator}{2}|\p{Extended_Pictographic}|\p{Emoji_Modifier}|[\u200D\uFE0E\uFE0F]/gu, "")
    .normalize("NFC");
  const separador = /\s*(?:[|:!–—]+|\s+-\s+)\s*/u;
  const chamada = /^(?:(?:oferta|promo[çc][ãa]o)(?:\s+(?:do dia|imperd[ií]vel|rel[âa]mpago))?|imperd[ií]vel|aproveite|garanta j[áa]|[úu]ltimas unidades|frete gr[áa]tis|\d{1,3}\s*%\s*(?:off|de desconto))$/iu;
  const condicao = /^(?:(?:use\s+o\s+)?cupom\s*:?\s*[a-z][a-z0-9_-]{2,29}|(?:s[oó]\s+|a\s+partir\s+de\s+)?(?:por\s+)?r\$\s*[0-9][0-9.]*,[0-9]{2}(?:\s+no pix)?)$/iu;
  const formatado = semEmojis.replace(/^[\s*_]+|[\s*_]+$/gu, "");
  const segmentos = formatado.split(new RegExp("(" + separador.source + ")", "u"));
  while (segmentos.length > 1 && chamada.test(segmentos[0].trim())) segmentos.splice(0, 2);
  while (segmentos.length > 1) {
    const ultimo = segmentos.at(-1).trim();
    if (chamada.test(ultimo) || condicao.test(ultimo)) {
      segmentos.splice(-2);
    } else if (segmentos.length >= 5 && segmentos.at(-2).trim() === ":" &&
        condicao.test(segmentos.slice(-3).join("").trim())) {
      segmentos.splice(-4);
    } else {
      break;
    }
  }
  const candidato = segmentos.join("").replace(/^[\s*_]+|[\s*_]+$/gu, "").replace(/\s+/gu, " ");
  if (chamada.test(candidato) || condicao.test(candidato)) return "";
  return tituloRadarSeguroMagalu(candidato);
}

function extrairTitulosCapturadosMagalu(evento = {}) {
  const candidatos = [
    [evento.titulo, "campo_titulo"],
    [evento.nome, "campo_nome"],
    [evento.produto, "campo_produto"],
    [evento.metadata?.titulo, "metadata_titulo"],
    [evento.metadata?.nome, "metadata_nome"],
    [evento.metadata?.produto?.titulo, "metadata_produto"],
    [evento.radarMirror?.produto?.tituloCapturado, "radar_mirror"],
    [evento.metadata?.radarMirror?.produto?.tituloCapturado, "metadata_radar_mirror"],
    [evento.metadata?.radarEspelhoComercial?.titulo, "radar_espelho"],
    [evento.metadata?.ofcV24?.comercialNormalizado?.titulo, "ofc_comercial"],
    [evento.metadata?.ofcV24?.documentoComercialCanonico?.titulo, "ofc_documento"],
    [evento.metadata?.ofcV24?.documentoComercialCanonico?.tituloOriginal, "ofc_titulo_original"]
  ];

  let tituloCaptura = "";
  for (const [candidato, fonte] of candidatos) {
    if (typeof candidato !== "string" || !candidato.trim() || candidato.length > 500 || /[\r\n]|https?:\/\//i.test(candidato)) continue;
    tituloCaptura ||= candidato.trim();
    const tituloLimpo = limparTituloCapturadoMagalu(candidato);
    if (tituloLimpo) return { tituloCaptura: candidato.trim(), tituloLimpo, fonte };
  }

  for (const linha of textoOriginalEvento(evento).split(/\r?\n/).map(item => item.trim()).filter(Boolean)) {
    if (linha.length > 500 || /https?:\/\//i.test(linha)) continue;
    tituloCaptura ||= linha;
    const tituloLimpo = limparTituloCapturadoMagalu(linha);
    if (tituloLimpo) return { tituloCaptura: linha, tituloLimpo, fonte: "texto_capturado" };
  }
  return { tituloCaptura, tituloLimpo: "", fonte: "" };
}

function extrairTituloRadarSeguroMagalu(evento = {}) {
  return extrairTitulosCapturadosMagalu(evento).tituloLimpo;
}

function atributosCriticosTituloMagalu(valor = "") {
  const titulo = normalizarTextoComparacaoMagalu(valor).replace(/\s+/g, " ");
  const modelos = new Set();
  for (const match of titulo.matchAll(/\b([a-z]{1,12})[- ]?(\d{1,6}[a-z0-9-]*)\b/giu)) {
    const prefixo = match[1].toLowerCase();
    if (["de", "por", "com", "para", "em", "kg", "cm", "mm", "ml", "mah"].includes(prefixo)) continue;
    modelos.add((prefixo + match[2]).replace(/[^a-z0-9]/g, ""));
  }
  const medidas = new Map();
  const dimensao = { ml: "volume", l: "volume", g: "massa", kg: "massa", mm: "comprimento", cm: "comprimento", m: "comprimento", w: "potencia", kw: "potencia", v: "voltagem", mah: "capacidade", gb: "armazenamento", tb: "armazenamento", pol: "tela", polegadas: "tela" };
  for (const match of titulo.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(ml|kg|mah|gb|tb|kw|cm|mm|pol|polegadas|l|g|m|w|v)\b/giu)) {
    const numero = Number(match[1].replace(",", "."));
    const unidade = match[2].toLowerCase();
    if (!Number.isFinite(numero)) continue;
    let valorNormalizado = numero;
    if (unidade === "l") valorNormalizado *= 1000;
    if (unidade === "kg") valorNormalizado *= 1000;
    if (unidade === "m") valorNormalizado *= 100;
    if (unidade === "kw") valorNormalizado *= 1000;
    if (unidade === "tb") valorNormalizado *= 1000;
    medidas.set(dimensao[unidade], [...(medidas.get(dimensao[unidade]) || []), valorNormalizado]);
  }
  return { modelos, medidas };
}

function divergenciaAtributoCriticoTituloMagalu(tituloCapturado = "", tituloReferencia = "") {
  const capturado = atributosCriticosTituloMagalu(tituloCapturado);
  const referencia = atributosCriticosTituloMagalu(tituloReferencia);
  if (capturado.modelos.size && referencia.modelos.size &&
      ![...capturado.modelos].some(item => referencia.modelos.has(item))) return "modelo_divergente";
  for (const [campo, valores] of capturado.medidas.entries()) {
    const esperados = referencia.medidas.get(campo);
    if (esperados?.length && !valores.some(item => esperados.some(valor => Math.abs(valor - item) < 0.001))) return campo + "_divergente";
  }
  const marcaCapturada = normalizarTextoComparacaoMagalu(tituloCapturado).match(/\bmarca\s+([a-z0-9][a-z0-9-]*)\b/i)?.[1];
  const marcaReferencia = normalizarTextoComparacaoMagalu(tituloReferencia).match(/\bmarca\s+([a-z0-9][a-z0-9-]*)\b/i)?.[1];
  if (marcaCapturada && marcaReferencia && marcaCapturada !== marcaReferencia) return "marca_divergente";
  return "";
}

function atributosVarianteTituloMagalu(valor = "") {
  const titulo = normalizarTextoComparacaoMagalu(valor).replace(/\s+/g, " ");
  const atributos = [];
  for (const match of titulo.matchAll(/\b(110|127|220)\s*v\b/giu)) {
    atributos.push({ tipo: "voltagem", valor: `${match[1]}v` });
  }
  for (const match of titulo.matchAll(/\b(cor|tamanho|voltagem)\s*[:=-]?\s*([a-z0-9-]+)\b/giu)) {
    atributos.push({ tipo: match[1].toLowerCase(), valor: match[2].toLowerCase() });
  }
  return atributos;
}

function varianteDescritaConfirmadaMagalu(titulo = "", urlOriginal = "", urlCanonica = "", tituloOficial = "") {
  const atributosCapturados = atributosVarianteTituloMagalu(titulo);
  if (!atributosCapturados.length) return true;
  const original = varianteIdMagaluUrl(urlOriginal);
  const canonica = varianteIdMagaluUrl(urlCanonica);
  if (!original || !canonica || original.toLowerCase() !== canonica.toLowerCase()) return false;

  const atributosOficiais = atributosVarianteTituloMagalu(tituloOficial);
  const identificador = original.toLowerCase().split(/[^a-z0-9]+/u).filter(Boolean);
  return atributosCapturados.every(atributo => {
    const oficiaisDoTipo = atributosOficiais.filter(item => item.tipo === atributo.tipo);
    if (oficiaisDoTipo.length) return oficiaisDoTipo.every(item => item.valor === atributo.valor);
    return identificador.includes(atributo.valor);
  });
}

function identidadeCanonicalMagaluConfirmada({
  produto = {}, identidadeWork = null, provaAfiliado = null, produtoIdEsperado = "", urlOriginal = ""
} = {}) {
  const esperado = texto(produtoIdEsperado || produtoIdPorUrl(urlOriginal)).toLowerCase();
  if (!esperado || !identidadeProdutoMagaluConfirmada({ produto, urlOriginal, produtoIdRadar: esperado })) return false;
  const workCanonical = sanitizarUrlProdutoMagalu(identidadeWork?.canonicalUrl || identidadeWork?.finalUrl || "");
  const workSource = sanitizarUrlFonteMagalu(identidadeWork?.sourceUrl || "");
  const workConfirmado = identidadeWork?.identidadeValidada === true &&
    texto(identidadeWork.observedProductId).toLowerCase() === esperado &&
    Boolean(workSource) && identidadeWork.identityKey === chaveIdentidadeMagalu(workSource) &&
    produtoIdUrlMagalu(workCanonical) === esperado &&
    identidadeWork.provaTecnica?.provenance === "local_worker.magalu_identity_v1";
  const tentativas = Array.isArray(produto.metadata?.factualResolver?.tentativas)
    ? produto.metadata.factualResolver.tentativas : [];
  const factualConfirmado = produto.metadata?.factualResolver?.status === "ok" && tentativas.some(item =>
    item?.statusFactual === "aceita" && item?.canonicalValida === true &&
    texto(item.productIdObservado).toLowerCase() === esperado &&
    ["canonical", "og:url"].includes(texto(item.canonicalOrigem))
  );
  // A prova de página do resolvedor também confirma o produto sem um histórico de tentativas.
  const paginaWorkspaceConfirmada = produto.metadata?.factualResolver?.status === "ok" &&
    /^magazinevoce_(?:promoter|magazine_promoter|original)$/.test(texto(produto.fonteWorkspaceValidada)) &&
    ["canonical", "og:url"].includes(texto(produto.metadata?.fontes?.urlCanonica)) &&
    produtoIdUrlMagalu(produto.urlCanonica) === esperado &&
    [produto.produtoId, produto.codigo, produto.idExterno].map(texto).filter(Boolean)
      .every(id => id.toLowerCase() === esperado) &&
    provaAfiliado?.proofType === PROOF_TYPE_PAGE_VALIDATED &&
    provaAfiliado.paginaValidada === true &&
    provaAfiliado.conversaoStatus === "convertida" &&
    produtoIdUrlMagalu(provaAfiliado.urlAfiliadaWorkspace) === esperado;
  return workConfirmado || factualConfirmado || paginaWorkspaceConfirmada;
}

function tituloCapturadoVinculadoAoProdutoMagalu({ titulo = {}, links = [], linkEscolhido = {}, produtoIdEsperado = "", urlOriginal = "", sourceUrl = "" } = {}) {
  if (!titulo.tituloLimpo || !produtoIdEsperado) return false;
  const urls = [...new Set((Array.isArray(links) ? links : []).flatMap(link => [
    link?.url_original, link?.urlOriginal, link?.url_normalizada, link?.urlNormalizada,
    link?.url_expandida, link?.urlExpandida
  ]).map(texto).filter(Boolean))];
  const ids = [...new Set(urls.map(produtoIdPorUrl).filter(Boolean).map(item => item.toLowerCase()))];
  if (ids.some(id => id !== texto(produtoIdEsperado).toLowerCase())) return false;
  if (ids.length === 1) return true;
  const linkSelecionadoId = produtoIdUrlMagalu(linkEscolhido.url || "");
  if (linkSelecionadoId && linkSelecionadoId !== texto(produtoIdEsperado).toLowerCase()) return false;
  if (urls.length !== 1 || ids.length || !texto(urlOriginal)) return false;
  const origem = sanitizarUrlFonteMagalu(sourceUrl || "");
  return Boolean(origem && origem === sanitizarUrlFonteMagalu(urls[0]));
}

function identidadeProdutoMagaluConfirmada({ produto = {}, urlOriginal = "", produtoIdRadar = "" } = {}) {
  const esperado = texto(produtoIdRadar || produtoIdPorUrl(urlOriginal)).toLowerCase();
  if (!esperado) return false;
  const idsProduto = [produto.produtoId, produto.codigo, produto.idExterno]
    .map(valor => texto(valor).toLowerCase())
    .filter(Boolean);
  if (!idsProduto.includes(esperado)) return false;
  const idsUrl = [produto.urlCanonica, produto.urlOriginal, produto.urlAfiliavelComprovada]
    .map(url => texto(produtoIdPorUrl(url)).toLowerCase())
    .filter(Boolean);
  return idsUrl.length > 0 && idsUrl.every(id => id === esperado);
}

function validarIdentidadeWorkMagalu({ identidade = {}, sourceUrl = "", produtoIdEsperado = "", canonicalEsperada = "", cacheBackend = false } = {}) {
  const origem = sanitizarUrlFonteMagalu(sourceUrl || identidade?.sourceUrl || "");
  const identityKey = chaveIdentidadeMagalu(origem);
  if (!origem || !identityKey) return null;
  let validada;
  try {
    const agoraMs = Date.now();
    let ttlMs = MAGALU_IDENTITY_RESULT_TTL_MS;
    if (cacheBackend) {
      // Only callers consuming the authenticated backend cache opt into its TTL.
      // Incoming worker results retain their separate ten-minute contract.
      const validatedAt = Date.parse(identidade.cacheValidatedAt);
      const expiresAt = Date.parse(identidade.cacheExpiresAt);
      if (!Number.isFinite(validatedAt) || !Number.isFinite(expiresAt) ||
          validatedAt > agoraMs + 30_000 || expiresAt <= agoraMs || expiresAt <= validatedAt ||
          expiresAt - validatedAt > MAGALU_IDENTITY_CACHE_TTL_MS) return null;
      ttlMs = MAGALU_IDENTITY_CACHE_TTL_MS;
    }
    validada = validarResultadoMagaluIdentity(identidade, { sourceUrl: origem, identityKey, agoraMs, ttlMs });
  } catch (_) {
    return null;
  }
  const esperado = texto(produtoIdEsperado).toLowerCase();
  const canonical = sanitizarUrlProdutoMagalu(canonicalEsperada || validada.canonicalUrl);
  const idCanonical = produtoIdUrlMagalu(canonical);
  const variantExpected = varianteIdMagaluUrl(origem);
  const variantCanonical = varianteIdMagaluUrl(canonical);
  if (esperado && validada.observedProductId !== esperado) return null;
  if (!canonical || idCanonical !== validada.observedProductId || variantExpected === null || variantCanonical === null ||
      (variantExpected && variantExpected.toLowerCase() !== variantCanonical.toLowerCase())) return null;
  return cacheBackend ? { ...validada,
    cacheValidatedAt: identidade.cacheValidatedAt, cacheExpiresAt: identidade.cacheExpiresAt
  } : validada;
}

function tituloOficialMagaluVinculadoProduto(produto = {}, produtoIdEsperado = "") {
  const esperado = texto(produtoIdEsperado).toLowerCase();
  const titulo = tituloRadarSeguroMagalu(produto.titulo || produto.nome);
  const fontes = produto.metadata?.fontes || {};
  const resolverFactualOk = produto.metadata?.factualResolver?.status === "ok";
  const tentativas = Array.isArray(produto.metadata?.factualResolver?.tentativas)
    ? produto.metadata.factualResolver.tentativas
    : [];
  const identidadeAceita = tentativas.some(tentativa =>
    tentativa?.statusFactual === "aceita" &&
    tentativa?.canonicalValida === true &&
    texto(tentativa.productIdObservado).toLowerCase() === esperado &&
    ["canonical", "og:url"].includes(texto(tentativa.canonicalOrigem))
  );
  const idsObservados = [
    produto.produtoId || produto.codigo,
    produtoIdPorUrl(produto.urlOriginal),
    produtoIdPorUrl(produto.urlCanonica),
    produtoIdPorUrl(produto.urlAfiliavelComprovada)
  ].map(texto).filter(Boolean).map(id => id.toLowerCase());
  const tituloOficial = ["jsonld.name", "meta_ou_title"].includes(texto(fontes.titulo));
  const workTitle = validarIdentidadeWorkMagalu({
    identidade: produto.metadata?.magaluIdentityWork,
    sourceUrl: produto.metadata?.magaluIdentityWork?.sourceUrl,
    produtoIdEsperado: esperado,
    canonicalEsperada: produto.urlCanonica
  });

  if (workTitle?.tituloOficial && workTitle.tituloOficial === titulo && texto(fontes.titulo) === "jsonld.name") {
    return titulo;
  }

  if (!esperado || !titulo || !tituloOficial || !resolverFactualOk || !identidadeAceita || idsObservados.length < 4) return "";
  if (idsObservados.some(id => id !== esperado)) return "";
  return titulo;
}

function escolherLinkMagalu(links = [], evento = {}) {
  const candidatos = [];

  for (const link of Array.isArray(links) ? links : []) {
    candidatos.push({ url: link.url_expandida, link, campo: "url_expandida" });
    candidatos.push({ url: link.url_normalizada, link, campo: "url_normalizada" });
    candidatos.push({ url: link.url_original, link, campo: "url_original" });
  }

  if (Array.isArray(evento.links_extraidos)) {
    for (const url of evento.links_extraidos) {
      candidatos.push({ url, link: null, campo: "links_extraidos" });
    }
  }

  const validos = candidatos
    .map(candidato => ({ ...candidato, url: texto(candidato.url) }))
    .filter(candidato => /magazineluiza\.com\.br|magazinevoce\.com\.br|magalu\.com|magazineluiza\.onelink\.me|magalu\.divulgador\.shop/i.test(candidato.url));

  if (!validos.length) return { url: "", link: null, campo: "" };
  return escolherProdutoPrincipal(validos, "magalu", evento);
}

function escolherOneLinkMagalu(links = [], evento = {}) {
  const candidatos = [];
  for (const link of Array.isArray(links) ? links : []) {
    candidatos.push({ url: link.url_expandida, link, campo: "url_expandida" });
    candidatos.push({ url: link.url_original, link, campo: "url_original" });
    candidatos.push({ url: link.url_normalizada, link, campo: "url_normalizada" });
  }
  if (Array.isArray(evento.links_extraidos)) {
    for (const url of evento.links_extraidos) candidatos.push({ url, link: null, campo: "links_extraidos" });
  }
  for (const candidato of candidatos) {
    const url = sanitizarUrlOneLinkMagalu(candidato.url);
    if (url) return { ...candidato, url };
  }
  return { url: "", link: null, campo: "" };
}

function urlProdutoMagaluConfirmada(valor = "") {
  const url = texto(valor);
  if (!url || !/^https:\/\//i.test(url) || !hostMagaluValido(url) || !produtoIdPorUrl(url)) return "";
  return url;
}

function varianteUnicaMagalu(...urls) {
  const variantes = urls.map(url => texto(url)).filter(Boolean).map(url => varianteIdMagaluUrl(url));
  if (variantes.some(variant => variant === null)) return null;
  const unicas = [...new Set(variantes.filter(Boolean).map(variant => variant.toLowerCase()))];
  return unicas.length > 1 ? null : (unicas[0] || "");
}

function varianteTituloMagaluConfirmada(urlReferencia = "", urlCanonica = "") {
  if (!texto(urlReferencia)) return true;
  const varianteReferencia = varianteIdMagaluUrl(urlReferencia);
  const varianteCanonica = varianteIdMagaluUrl(urlCanonica);
  if (varianteReferencia === null || varianteCanonica === null) return false;
  if (varianteReferencia || varianteCanonica) {
    return Boolean(varianteReferencia && varianteCanonica &&
      varianteReferencia.toLowerCase() === varianteCanonica.toLowerCase());
  }
  return true;
}

function preservarVarianteLinkAfiliadoMagalu(urlAfiliada = "", productId = "", variantId = "") {
  try {
    const url = new URL(texto(urlAfiliada));
    const id = texto(productId).toLowerCase();
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "www.magazinevoce.com.br" ||
        produtoIdUrlMagalu(url.toString()) !== id || variantId === null) return "";
    const varianteAfiliada = varianteIdMagaluUrl(url);
    if (varianteAfiliada === null || (varianteAfiliada && variantId && varianteAfiliada.toLowerCase() !== variantId.toLowerCase())) return "";
    if (variantId && !varianteAfiliada) url.searchParams.set("variantId", variantId);
    return url.toString();
  } catch (_) { return ""; }
}

function urlShortlinkMagaluSegura(valor = "") {
  try {
    const url = new URL(texto(valor));
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
      ["divulgador.magalu.com", "magalu.divulgador.shop"].includes(url.hostname.toLowerCase())
      ? url.toString() : "";
  } catch (_) { return ""; }
}

function credencialPromoterIdMagalu(integracao = {}) {
  return texto(integracao?.credenciais?.promoterId || integracao?.promoterId);
}

function adicionarAvisoMagalu(avisos = [], aviso = "") {
  if (aviso && !avisos.includes(aviso)) avisos.push(aviso);
}

function motivoAfiliacaoMagalu({ produto = {}, prova = {}, erroResolver = null } = {}) {
  const avisos = Array.isArray(produto.avisos) ? produto.avisos : [];
  if (avisos.includes("magalu_http_403")) return "magalu_http_403";
  if (avisos.includes("magalu_captcha_detectado")) return "magalu_captcha_detectado";
  if (avisos.includes("magalu_pagina_indisponivel") || avisos.includes("magalu_http_404")) return "magalu_pagina_indisponivel";
  if (avisos.some(aviso => /(?:canonica|canonical)/i.test(aviso))) return "magalu_canonical_invalido";
  if (avisos.some(aviso => /produto.*divergente|divergente.*produto|seller_divergente/i.test(aviso))) return "magalu_produto_divergente";
  if (erroResolver) return "erro_parser_magalu";
  if (produto.magaluWorkspaceValidado !== true) return "magalu_workspace_nao_confirmado";
  if (!texto(produto.urlAfiliavelComprovada)) return "magalu_prova_afiliacao_ausente";
  return texto(prova.motivoConversao) || texto(produto.motivo) || "outro_motivo_magalu";
}

function tipoUrlMagaluObservabilidade(url = "") {
  try {
    const parsed = new URL(texto(url));
    const caminho = parsed.pathname.toLowerCase();
    if (caminho.includes("/divulgador/oferta/")) return "divulgador_oferta";
    if (parsed.hostname.toLowerCase().includes("magazinevoce.com.br")) return "magazinevoce_produto";
    if (caminho.includes("/p/")) return "pdp_produto";
    return "magalu_url";
  } catch (_) {
    return "desconhecida";
  }
}

function montarDiagnosticoAfiliacaoMagalu({ job = {}, clienteId = "", promoterId = "", urlOriginal = "", produto = {}, prova = {}, erroResolver = null } = {}) {
  const tentativas = Array.isArray(produto.metadata?.factualResolver?.tentativas)
    ? produto.metadata.factualResolver.tentativas
    : [];
  const ultima = tentativas[tentativas.length - 1] || {};
  const motivoInterno = motivoAfiliacaoMagalu({ produto, prova, erroResolver });
  return {
    clienteId,
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    productIdEsperado: produtoIdPorUrl(urlOriginal),
    promoterIdEsperado: promoterId,
    slugEsperado: texto(prova.slugLoja),
    fonteTentada: texto(ultima.fonte || produto.metadata?.factualResolver?.fonteUsada),
    candidatasTentadas: tentativas.map(item => ({
      fonte: texto(item.fonte),
      statusFactual: texto(item.statusFactual),
      motivo: texto(item.motivo),
      statusHttp: Number(item.statusHttp || 0),
      urlFinalTipo: texto(item.urlFinalTipo) || tipoUrlMagaluObservabilidade(urlOriginal),
      canonicalValida: item.canonicalValida === true,
      productIdObservado: texto(item.productIdObservado),
      avisos: Array.isArray(item.avisos) ? item.avisos.map(texto).filter(Boolean) : [],
      avisosBloqueantes: Array.isArray(item.avisosBloqueantes) ? item.avisosBloqueantes.map(texto).filter(Boolean) : [],
      evidenciasAvisosBloqueantes: Array.isArray(item.evidenciasAvisosBloqueantes) ? item.evidenciasAvisosBloqueantes : [],
      canonicalObservada: texto(item.canonicalObservada),
      canonicalOrigem: texto(item.canonicalOrigem),
      ogUrlObservada: texto(item.ogUrlObservada),
      urlFinalObservada: texto(item.urlFinalObservada),
      productIdsSkusJsonLd: Array.isArray(item.productIdsSkusJsonLd) ? item.productIdsSkusJsonLd.map(texto).filter(Boolean) : []
    })),
    statusHttp: Number(ultima.statusHttp || 0),
    urlFinalTipo: texto(ultima.urlFinalTipo) || tipoUrlMagaluObservabilidade(urlOriginal),
    motivoInterno,
    motivoResolver: texto(produto.motivo) || texto(ultima.motivo) || motivoInterno,
    canonicalValida: Boolean(
      texto(produto.urlCanonica) &&
      produtoIdPorUrl(produto.urlCanonica) === produtoIdPorUrl(urlOriginal)
    ),
    productIdObservado: texto(produto.produtoId || produto.codigo),
    workspaceLojaValidada: produto.magaluWorkspaceValidado === true,
    workspaceDeterministicoValidado: prova.proofType === PROOF_TYPE_DETERMINISTIC_WORKSPACE && prova.conversaoStatus === "convertida",
    proofType: texto(prova.proofType),
    paginaValidada: prova.paginaValidada === true,
    conversaoStatus: texto(prova.conversaoStatus),
    urlAfiliavelComprovadaExiste: Boolean(texto(produto.urlAfiliavelComprovada)),
    provaAfiliacaoExiste: Boolean(prova.conversaoStatus === "convertida" && texto(prova.assinatura)),
    avisos: [...new Set((Array.isArray(produto.avisos) ? produto.avisos : []).map(texto).filter(Boolean))],
    avisosBloqueantes: [...new Set(tentativas.flatMap(item => Array.isArray(item.avisosBloqueantes) ? item.avisosBloqueantes : []))]
  };
}

function lojaDivergenteRevalidadaNoWorkspaceMagalu(produto = {}) {
  const productId = texto(produto.produtoId || produto.codigo);
  const urlAfiliavel = texto(produto.urlAfiliavelComprovada);
  return Boolean(
    productId &&
    produto.magaluWorkspaceValidado === true &&
    urlAfiliavel &&
    produtoIdPorUrl(urlAfiliavel) === productId
  );
}

function avisosProdutoBloqueiamFallbackRadarMagalu(avisos = [], produto = {}) {
  const bloqueadores = [
    "magalu_canonica_produto_divergente_ignorada",
    "magalu_og_url_produto_divergente_ignorada",
    "magalu_response_url_produto_divergente_ignorada",
    "magalu_jsonld_produto_divergente_ignorado",
    "magalu_conteudo_produto_divergente_ignorado",
    "magalu_link_produto_divergente_ignorado",
    "magalu_link_loja_divergente"
  ];

  return bloqueadores.some(aviso => avisos.includes(aviso) && !(
    aviso === "magalu_link_loja_divergente" && lojaDivergenteRevalidadaNoWorkspaceMagalu(produto)
  ));
}

function falhaLeituraPermiteAfiliacaoDeterministicaMagalu(produto = {}) {
  const avisos = Array.isArray(produto.avisos) ? produto.avisos : [];
  const tentativas = Array.isArray(produto.metadata?.factualResolver?.tentativas)
    ? produto.metadata.factualResolver.tentativas
    : [];
  const sinais = [produto.motivo, ...avisos, ...tentativas.flatMap(item => [item.motivo, ...(item.avisos || [])])]
    .map(texto)
    .filter(Boolean);
  return sinais.some(sinal => /magalu_(?:captcha_detectado|http_403)|challenge/i.test(sinal));
}

function logMagaluAdapter(evento, payload = {}) {
  console.log(evento, JSON.stringify(payload));
}

function imagemMlcdnValidaMagalu(url = "") {
  return /^https:\/\//i.test(texto(url)) && hostnameMlcdnSeguro(url);
}

function registrarBuscaImagemMagazineVoce({ job = {}, clienteId = "", productId = "", resultado = {} } = {}) {
  logMagaluAdapter("[ENGINE-MAGALU-IMAGEM-BUSCA]", {
    jobId: job.id || null,
    eventoId: job.evento_id || null,
    clienteId,
    productId,
    fonte: "magazinevoce_busca",
    statusHttp: Number(resultado.statusHttp || 0),
    skuConfirmado: resultado.skuConfirmado === true,
    hrefConfirmado: resultado.hrefConfirmado === true,
    candidatos: Array.isArray(resultado.candidatos)
      ? resultado.candidatos.map(item => ({
        origem: texto(item.origem),
        imagem: urlImagemResumo(item.imagem || ""),
        largura: Number(item.largura || 0),
        altura: Number(item.altura || 0)
      }))
      : [],
    imagemSelecionada: urlImagemResumo(resultado.imagem || ""),
    motivoFinal: texto(resultado.motivoFinal)
  });
}

async function importarProdutoMagaluEngine({ job = {}, evento = {}, links = [], deps = {} } = {}) {
  const clienteId = texto(job.cliente_id || job.clienteId || "");
  let linkEscolhido = escolherLinkMagalu(links, evento);
  const urlSelecionada = texto(linkEscolhido.url);
  const urlAncoraCapturada = texto(linkEscolhido.link?.url_original || linkEscolhido.link?.urlOriginal || urlSelecionada);
  let urlOriginalEngine = urlProdutoMagaluConfirmada(urlSelecionada);
  let linksClassificados = resumoLinksClassificados(links, evento, "magalu");
  let integracao = null;
  let promoterId = "";
  let identidadeLocalWorker = null;
  let provaRedirectMagalu = null;

  if (!clienteId) {
    return { ok: false, marketplace: "magalu", motivo: "cliente_invalido" };
  }

  let linkOriginalOcorrencia = texto(urlAncoraCapturada || urlSelecionada || urlOriginalEngine);
  if (urlShortlinkMagaluSegura(urlSelecionada) || urlShortlinkMagaluSegura(urlAncoraCapturada)) {
    const shortlink = urlShortlinkMagaluSegura(urlSelecionada) || urlShortlinkMagaluSegura(urlAncoraCapturada);
    const resolverRedirect = typeof deps.resolverRedirectUniversal === "function"
      ? deps.resolverRedirectUniversal : resolverRedirectUniversal;
    let redirect = null;
    try {
      redirect = await resolverRedirect(shortlink, {
        timeout: 4500,
        maxRedirects: 5,
        ...(deps.magaluRedirectResolverOptions || {})
      });
    } catch (_) { /* Sem destino comprovado, o link curto continua fail-closed. */ }
    const canonical = sanitizarUrlProdutoMagalu(redirect?.urlExpandida || redirect?.urlFinal || "");
    const productId = produtoIdUrlMagalu(canonical);
    const redirectProof = redirect?.provaProduto || {};
    if (redirect?.ok !== true || redirect.marketplaceDetectado !== "magalu" || redirect.produtoConfirmado !== true ||
        !canonical || redirectProof.origem !== "redirect_magalu_shortlink" ||
        redirectProof.chave !== `magalu:${productId}` ||
        (urlOriginalEngine && produtoIdUrlMagalu(urlOriginalEngine) !== productId)) {
      return {
        ok: false,
        marketplace: "magalu",
        motivo: "magalu_shortlink_produto_nao_confirmado",
        linkOriginal: linkOriginalOcorrencia,
        metadata: { adapter: "magalu", linksClassificados }
      };
    }
    urlOriginalEngine = canonical;
    linkOriginalOcorrencia = texto(urlAncoraCapturada || shortlink);
    provaRedirectMagalu = { confirmed: true, sourceUrl: shortlink, canonicalUrl: canonical, productId, source: redirectProof.origem };
    linkEscolhido = {
      ...linkEscolhido,
      url: canonical,
      campo: "shortlink_resolved",
      papelLink: "produto",
      papelLinkMotivo: "magalu_shortlink_produto_confirmado"
    };
    linksClassificados = linksClassificados.map(item => item.urlOriginal === linkOriginalOcorrencia
      ? {
          ...item,
          urlExpandida: canonical,
          urlProduto: canonical,
          papelLink: "produto",
          papelLinkMotivo: "magalu_shortlink_produto_confirmado",
          papelLinkConfianca: "alta",
          provaRedirectMagalu
        }
      : item);
  }
  const oneLinkPendente = !urlOriginalEngine ? escolherOneLinkMagalu(links, evento) : { url: "" };
  const workSourceUrl = texto(oneLinkPendente.url || urlOriginalEngine);
  if (oneLinkPendente.url) linkOriginalOcorrencia = texto(oneLinkPendente.link?.url_original || oneLinkPendente.link?.urlOriginal || oneLinkPendente.url);
  if (!urlOriginalEngine && oneLinkPendente.url &&
    typeof deps.obterIdentidadeMagaluLocalWorker === "function" &&
    typeof deps.garantirIdentidadeMagaluLocalWorker === "function") {
    if (typeof deps.getIntegracaoCliente !== "function") {
      return { ok: false, marketplace: "magalu", motivo: "get_integracao_indisponivel", linkOriginal: oneLinkPendente.url };
    }
    integracao = deps.getIntegracaoCliente(clienteId, "magalu");
    promoterId = credencialPromoterIdMagalu(integracao);
    if (!integracao || !promoterId) {
      return { ok: false, marketplace: "magalu", motivo: "integracao_ausente", linkOriginal: oneLinkPendente.url };
    }
    try {
      const cacheIdentidade = await deps.obterIdentidadeMagaluLocalWorker({ sourceUrl: oneLinkPendente.url });
      identidadeLocalWorker = validarIdentidadeWorkMagalu({ identidade: cacheIdentidade, sourceUrl: oneLinkPendente.url,
        canonicalEsperada: cacheIdentidade?.canonicalUrl || cacheIdentidade?.finalUrl, cacheBackend: true });
    } catch (erro) {
      logMagaluAdapter("[ENGINE-MAGALU-IDENTIDADE-LOCAL-CACHE-ERRO]", {
        jobId: job.id || null,
        eventoId: job.evento_id || null,
        clienteId,
        motivo: "identidade_cache_consulta_falhou",
        erro: texto(erro?.message).slice(0, 180)
      });
    }
    const urlIdentificada = sanitizarUrlProdutoMagalu(identidadeLocalWorker?.canonicalUrl || identidadeLocalWorker?.finalUrl);
    const productIdIdentificado = produtoIdUrlMagalu(urlIdentificada);
    if (identidadeLocalWorker?.identidadeValidada === true && urlIdentificada &&
      productIdIdentificado === texto(identidadeLocalWorker.observedProductId).toLowerCase()) {
      urlOriginalEngine = urlIdentificada;
      linkEscolhido = {
        url: urlIdentificada,
        link: oneLinkPendente.link,
        campo: "local_worker_identity",
        papelLink: "produto",
        papelLinkMotivo: "magalu_identity_v1"
      };
      linksClassificados = linksClassificados.map(item => item.urlOriginal === oneLinkPendente.url
        ? {
            ...item,
            papelLink: "produto",
            papelLinkMotivo: "magalu_identity_v1",
            papelLinkConfianca: "alta",
            urlProduto: urlIdentificada
          }
        : item);
    } else {
      let taskIdentidade = null;
      try {
        taskIdentidade = await deps.garantirIdentidadeMagaluLocalWorker({ sourceUrl: oneLinkPendente.url });
      } catch (erro) {
        logMagaluAdapter("[ENGINE-MAGALU-IDENTIDADE-LOCAL-TASK-ERRO]", {
          jobId: job.id || null,
          eventoId: job.evento_id || null,
          clienteId,
          motivo: "identidade_task_criacao_falhou",
          erro: texto(erro?.message).slice(0, 180)
        });
      }
      const task = taskIdentidade?.task;
      const identityKey = chaveIdentidadeMagalu(oneLinkPendente.url);
      const taskBinding = task && String(task.productId) === identityKey &&
        sanitizarUrlFonteMagalu(task.sourceUrl) === sanitizarUrlFonteMagalu(oneLinkPendente.url) &&
        task.capability === "magalu_identity_v1" && ["pending", "leased"].includes(texto(task.status)) &&
        job.id && job.evento_id && clienteId && oneLinkPendente.link?.id && Number.isFinite(Date.parse(task.createdAt)) &&
        Number.isFinite(Date.parse(task.expiresAt))
        ? { taskId: String(task.id), status: task.status, expiresAt: task.expiresAt,
            createdAt: task.createdAt, identityKey, jobId: String(job.id),
            eventoId: String(job.evento_id), workspaceId: clienteId,
            linkId: String(oneLinkPendente.link?.id || "") } : null;
      return {
        ok: false,
        marketplace: "magalu",
        motivo: "sem_link_produto_confirmado",
        motivoDetalhe: "aguardando_identidade_local",
        retriavel: Boolean(taskIdentidade?.ok),
        linkOriginal: oneLinkPendente.url,
        metadata: {
          adapter: "magalu",
          linksClassificados,
          localWorkerIdentity: taskIdentidade?.task
            ? { taskId: taskIdentidade.task.id, status: taskIdentidade.task.status, capability: taskIdentidade.task.capability, ...(taskBinding ? { binding: taskBinding } : {}) }
            : null
        }
      };
    }
  }

  if (!urlOriginalEngine) {
    return {
      ok: false,
      marketplace: "magalu",
      motivo: linkEscolhido.papelLinkMotivo || "link_produto_magalu_nao_confirmado",
      metadata: {
        adapter: "magalu",
        linksClassificados
      }
    };
  }

  if (typeof deps.getIntegracaoCliente !== "function") {
    return { ok: false, marketplace: "magalu", motivo: "get_integracao_indisponivel", linkOriginal: linkOriginalOcorrencia || urlOriginalEngine };
  }

  if (!integracao) integracao = deps.getIntegracaoCliente(clienteId, "magalu");
  if (!promoterId) promoterId = credencialPromoterIdMagalu(integracao);
  if (!integracao || !promoterId) {
    return { ok: false, marketplace: "magalu", motivo: "integracao_ausente", linkOriginal: linkOriginalOcorrencia || urlOriginalEngine };
  }

  const produtoIdRadar = produtoIdPorUrl(urlOriginalEngine);
  let imagemCacheLocal = null;
  let taskLocalWorker = null;
  if (typeof deps.obterImagemCacheLocalWorker === "function" && texto(produtoIdRadar)) {
    try {
      const cache = await deps.obterImagemCacheLocalWorker({ marketplace: "magalu", productId: produtoIdRadar });
      if (cache?.source === "local_first_party" && texto(cache.imageUrl) && imagemMlcdnValidaMagalu(cache.imageUrl)) {
        imagemCacheLocal = texto(cache.imageUrl);
      }
    } catch (erro) {
      logMagaluAdapter("[ENGINE-MAGALU-LOCAL-WORKER-CACHE-ERRO]", {
        jobId: job.id || null,
        eventoId: job.evento_id || null,
        clienteId,
        productId: produtoIdRadar,
        motivo: "cache_consulta_falhou",
        erro: texto(erro?.message).slice(0, 180)
      });
    }
  }
  if (!imagemCacheLocal && typeof deps.obterTaskImagemMagaluLocalWorker === "function" && texto(produtoIdRadar)) {
    try {
      taskLocalWorker = await deps.obterTaskImagemMagaluLocalWorker({ productId: produtoIdRadar });
    } catch (erro) {
      logMagaluAdapter("[ENGINE-MAGALU-LOCAL-WORKER-STATUS-ERRO]", {
        jobId: job.id || null,
        eventoId: job.evento_id || null,
        clienteId,
        productId: produtoIdRadar,
        motivo: "task_local_worker_status_falhou",
        erro: texto(erro?.message).slice(0, 180)
      });
    }
  }
  if (!imagemCacheLocal && ["pending", "leased"].includes(texto(taskLocalWorker?.task?.status))) {
    const tentativaFinalLocalWorker = Number(job?.metadata?.localWorkerImageRetry?.tentativas || 0) >= 3;
    if (tentativaFinalLocalWorker && typeof deps.obterImagemCacheLocalWorker === "function") {
      try {
        const cacheFinal = await deps.obterImagemCacheLocalWorker({ marketplace: "magalu", productId: produtoIdRadar });
        if (cacheFinal?.source === "local_first_party" && imagemMlcdnValidaMagalu(cacheFinal.imageUrl)) {
          imagemCacheLocal = texto(cacheFinal.imageUrl);
        }
      } catch (erro) {
        logMagaluAdapter("[ENGINE-MAGALU-LOCAL-WORKER-CACHE-FINAL-ERRO]", {
          jobId: job.id || null,
          eventoId: job.evento_id || null,
          clienteId,
          productId: produtoIdRadar,
          motivo: "cache_final_consulta_falhou",
          erro: texto(erro?.message).slice(0, 180)
        });
      }
    }
    if (!imagemCacheLocal) {
      return {
        ok: false,
        marketplace: "magalu",
        motivo: "sem_imagem",
        retriavel: Boolean(taskLocalWorker?.ok),
        linkOriginal: linkOriginalOcorrencia || urlOriginalEngine,
        imagemEnviavel: false,
        metadata: {
          adapter: "magalu",
          localWorker: {
            taskId: taskLocalWorker.task.id || null,
            status: taskLocalWorker.task.status || "",
            capability: taskLocalWorker.task.capability || ""
          }
        }
      };
    }
  }

  const resolverMagalu = typeof deps.resolverFatosMagalu === "function"
    ? deps.resolverFatosMagalu
    : resolverFatosMagalu;
  logMagaluAdapter("[ENGINE-MAGALU-IMPORTADOR-CHAMADA]", {
    jobId: job.id,
    eventoId: job.evento_id,
    clienteId,
    urlUsada: urlOriginalEngine,
    campoLink: linkEscolhido.campo || "",
    papelLink: linkEscolhido.papelLink || "",
    papelLinkMotivo: linkEscolhido.papelLinkMotivo || "",
    temPromoterId: Boolean(promoterId)
  });

  let produto;
  let erroResolver = null;
  try {
    const resolucao = await resolverMagalu(
      { urlOriginal: urlOriginalEngine, promoterId },
      {
        consultarProdutoMagalu: deps.consultarProdutoMagalu,
        parserOptions: {
          ...POLITICA_MAGALU_ENGINE,
          ...(deps.magaluParserOptions || {}),
          contextoEngine: {
            jobId: job.id,
            eventoId: job.evento_id,
            clienteId
          }
        }
      }
    );
    produto = {
      ...(resolucao?.fatos || {}),
      sellerIdOriginal: resolucao?.sellerIdOriginal || "",
      fonteWorkspaceValidada: resolucao?.fonteUsada || "",
      magaluWorkspaceValidado: resolucao?.fatos?.magaluWorkspaceValidado === true,
      metadata: {
        ...(resolucao?.fatos?.metadata || {}),
        factualResolver: {
          status: resolucao?.ok === true ? "ok" : "falhou",
          fonteUsada: resolucao?.fonteUsada || "",
          tentativas: Array.isArray(resolucao?.tentativas) ? resolucao.tentativas : []
        }
      },
      avisos: [...new Set([...(resolucao?.avisos || []), ...(resolucao?.fatos?.avisos || [])])]
    };
  } catch (e) {
    erroResolver = e;
    logMagaluAdapter("[ENGINE-MAGALU-IMPORTADOR-ERRO]", {
      jobId: job.id,
      eventoId: job.evento_id,
      clienteId,
      motivo: "erro_parser_magalu",
      erro: e.message
    });
    produto = {
      ok: false,
      motivo: "erro_parser_magalu",
      avisos: ["magalu_resolver_factual_falhou"],
      metadata: {
        factualResolver: {
          status: "falhou",
          fonteUsada: "",
          tentativas: [],
          erro: e.message
        }
      }
    };
  }

  if (produtoIdRadar && workSourceUrl && !tituloOficialMagaluVinculadoProduto(produto, produtoIdRadar) &&
      falhaLeituraPermiteAfiliacaoDeterministicaMagalu(produto) &&
      typeof deps.obterIdentidadeMagaluLocalWorker === "function" &&
      typeof deps.garantirIdentidadeMagaluLocalWorker === "function") {
    let cacheWork = identidadeLocalWorker &&
      sanitizarUrlFonteMagalu(identidadeLocalWorker.sourceUrl) === sanitizarUrlFonteMagalu(workSourceUrl)
      ? identidadeLocalWorker : null;
    if (!cacheWork) {
      try { cacheWork = await deps.obterIdentidadeMagaluLocalWorker({ sourceUrl: workSourceUrl }); }
      catch (_) { cacheWork = null; }
    }
    const identidadeWork = validarIdentidadeWorkMagalu({
      identidade: cacheWork,
      cacheBackend: true,
      sourceUrl: workSourceUrl,
      produtoIdEsperado: produtoIdRadar,
      canonicalEsperada: cacheWork?.canonicalUrl || cacheWork?.finalUrl
    });
    const titleProof = identidadeWork?.provaTecnica?.titulo;
    const valoresProduto = [produto.produtoId, produto.codigo, produto.idExterno]
      .map(value => texto(value).toLowerCase()).filter(Boolean);
    const idsUrlProduto = [produto.urlOriginal, produto.urlCanonica, produto.urlAfiliavelComprovada]
      .map(value => texto(produtoIdPorUrl(value)).toLowerCase()).filter(Boolean);
    const identidadePreexistenteDivergente = [...valoresProduto, ...idsUrlProduto]
      .some(id => id !== produtoIdRadar);
    if (identidadeWork && identidadePreexistenteDivergente) {
      return {
        ok: false,
        marketplace: "magalu",
        motivo: "identidade_produto_insegura",
        linkOriginal: linkOriginalOcorrencia || urlOriginalEngine,
        metadata: { adapter: "magalu", linksClassificados }
      };
    }
    if (identidadeWork) {
      identidadeLocalWorker = identidadeWork;
      produto.produtoId = produto.produtoId || identidadeWork.observedProductId;
      produto.codigo = produto.codigo || identidadeWork.observedProductId;
      produto.urlOriginal = produto.urlOriginal || identidadeWork.canonicalUrl;
      produto.urlCanonica = identidadeWork.canonicalUrl;
      produto.metadata = {
        ...(produto.metadata || {}),
        magaluIdentityWork: identidadeWork
      };
      if (identidadeWork.tituloOficial && titleProof) {
        produto.titulo = identidadeWork.tituloOficial;
        produto.metadata.fontes = { ...(produto.metadata.fontes || {}), titulo: "jsonld.name" };
      }
    } else {
      let taskIdentidade = null;
      try { taskIdentidade = await deps.garantirIdentidadeMagaluLocalWorker({ sourceUrl: workSourceUrl }); }
      catch (_) { taskIdentidade = null; }
      const task = taskIdentidade?.task;
      const identityKey = chaveIdentidadeMagalu(workSourceUrl);
      const sourceSanitizada = sanitizarUrlFonteMagalu(workSourceUrl);
      const taskBinding = task && String(task.productId) === identityKey &&
        sanitizarUrlFonteMagalu(task.sourceUrl) === sourceSanitizada &&
        task.capability === "magalu_identity_v1" && ["pending", "leased"].includes(texto(task.status)) &&
        job.id && job.evento_id && clienteId && linkEscolhido.link?.id &&
        Number.isFinite(Date.parse(task.createdAt)) && Number.isFinite(Date.parse(task.expiresAt))
        ? { taskId: String(task.id), status: task.status, expiresAt: task.expiresAt,
            createdAt: task.createdAt, identityKey, jobId: String(job.id),
            eventoId: String(job.evento_id), workspaceId: clienteId,
            linkId: String(linkEscolhido.link.id) } : null;
      if (taskBinding) {
        const tituloPendente = extrairTitulosCapturadosMagalu(evento);
        const identidadeFactual = identidadeCanonicalMagaluConfirmada({
          produto, produtoIdEsperado: produtoIdRadar, urlOriginal: urlOriginalEngine
        });
        const varianteFactual = varianteTituloMagaluConfirmada(urlOriginalEngine, produto.urlCanonica) &&
          varianteTituloMagaluConfirmada(linkOriginalOcorrencia || urlOriginalEngine, produto.urlCanonica);
        const tituloOficialAtual = tituloOficialMagaluVinculadoProduto(produto, produtoIdRadar);
        const vinculoTitulo = tituloCapturadoVinculadoAoProdutoMagalu({
          titulo: tituloPendente, links, linkEscolhido, produtoIdEsperado: produtoIdRadar,
          urlOriginal: urlOriginalEngine, sourceUrl: workSourceUrl
        });
        const atributosDivergentes = divergenciaAtributoCriticoTituloMagalu(
          tituloPendente.tituloLimpo, tituloOficialAtual
        );
        const varianteDescritaFactual = varianteDescritaConfirmadaMagalu(
          tituloPendente.tituloLimpo, urlOriginalEngine, produto.urlCanonica, tituloOficialAtual
        );
        if (!(tituloPendente.tituloLimpo && identidadeFactual && varianteFactual && varianteDescritaFactual && vinculoTitulo && !atributosDivergentes)) {
          return {
            ok: false,
            marketplace: "magalu",
            motivo: "radar_identidade_titulo_nao_confirmada",
            motivoDetalhe: "aguardando_identidade_canonica_ou_vinculo_do_titulo",
            retriavel: true,
            linkOriginal: linkOriginalOcorrencia || urlOriginalEngine,
            metadata: {
              adapter: "magalu",
              linksClassificados,
              localWorkerIdentity: {
                taskId: String(task.id), status: task.status, capability: task.capability,
                sourceUrl: sourceSanitizada, binding: taskBinding
              }
            }
          };
        }
      }
    }
  }

  const avisosProduto = Array.isArray(produto.avisos) ? produto.avisos : [];
  if (!produto || produto.ok === false) {
    adicionarAvisoMagalu(avisosProduto, produto?.motivo || "parser_sem_retorno");
  }

  const identidadeOrigemSegura = !avisosProdutoBloqueiamFallbackRadarMagalu(avisosProduto, produto);
  const paginaValidada = Boolean(
    identidadeOrigemSegura &&
    produto.magaluWorkspaceValidado === true &&
    texto(produto.urlAfiliavelComprovada)
  );
  const fallbackDeterministicoPermitido = Boolean(
    !paginaValidada &&
    identidadeOrigemSegura &&
    falhaLeituraPermiteAfiliacaoDeterministicaMagalu(produto)
  );
  const urlDeterministica = fallbackDeterministicoPermitido
    ? construirUrlDeterministicaWorkspaceMagalu(urlOriginalEngine, promoterId, normalizarPromoterIdMagalu(promoterId))
    : { aliasLoja: "", url: "" };
  const urlWorkspaceBase = paginaValidada
    ? texto(produto.urlAfiliavelComprovada)
    : texto(urlDeterministica.url);
  const varianteAfiliacao = varianteUnicaMagalu(
    urlOriginalEngine,
    produto.urlCanonica,
    identidadeLocalWorker?.canonicalUrl
  );
  const urlWorkspaceValidada = urlWorkspaceBase
    ? preservarVarianteLinkAfiliadoMagalu(urlWorkspaceBase, produtoIdRadar, varianteAfiliacao)
    : "";
  const proofType = paginaValidada
    ? PROOF_TYPE_PAGE_VALIDATED
    : (urlWorkspaceValidada ? PROOF_TYPE_DETERMINISTIC_WORKSPACE : "");
  const provaAfiliado = criarProvaAfiliacaoWorkspaceMagalu({
    clienteId,
    promoterId,
    productId: produtoIdRadar,
    seller: produto.sellerIdOriginal || "",
    urlOriginal: urlOriginalEngine,
    urlAfiliadaWorkspace: urlWorkspaceValidada,
    paginaValidada,
    proofType,
    papelLink: linkEscolhido.papelLink || "",
    urlConstruidaPor: proofType === PROOF_TYPE_DETERMINISTIC_WORKSPACE ? "magalu_deterministic_builder_v1" : ""
  });
  const diagnosticoAfiliacao = montarDiagnosticoAfiliacaoMagalu({
    job,
    clienteId,
    promoterId,
    urlOriginal: urlOriginalEngine,
    produto,
    prova: provaAfiliado,
    erroResolver
  });
  const urlCanonica = primeiroValor(urlWorkspaceValidada, produto.urlOriginal, urlOriginalEngine);
  const linkAfiliado = provaAfiliado.conversaoStatus === "convertida" ? texto(provaAfiliado.urlAfiliadaWorkspace) : "";
  const tituloCapturadoMagalu = extrairTitulosCapturadosMagalu(evento);
  const identidadeProdutoConfirmada = identidadeCanonicalMagaluConfirmada({
    produto,
    identidadeWork: identidadeLocalWorker,
    provaAfiliado,
    urlOriginal: urlOriginalEngine,
    produtoIdEsperado: produtoIdRadar
  });
  const tituloOficialVinculado = tituloOficialMagaluVinculadoProduto(produto, produtoIdRadar);
  const varianteTituloConfirmada = varianteTituloMagaluConfirmada(urlOriginalEngine, produto.urlCanonica) &&
    varianteTituloMagaluConfirmada(linkOriginalOcorrencia || urlOriginalEngine, produto.urlCanonica) &&
    varianteTituloMagaluConfirmada(produto.urlOriginal, produto.urlCanonica) &&
    varianteTituloMagaluConfirmada(produto.urlAfiliavelComprovada, produto.urlCanonica);
  const tituloCapturadoVinculado = tituloCapturadoVinculadoAoProdutoMagalu({
    titulo: tituloCapturadoMagalu, links, linkEscolhido, produtoIdEsperado: produtoIdRadar,
    urlOriginal: urlOriginalEngine, sourceUrl: workSourceUrl
  });
  const divergenciaTituloCapturado = tituloCapturadoMagalu.tituloLimpo
    ? divergenciaAtributoCriticoTituloMagalu(tituloCapturadoMagalu.tituloLimpo, tituloOficialVinculado)
    : "";
  const varianteDescritaConfirmada = varianteDescritaConfirmadaMagalu(
    tituloCapturadoMagalu.tituloLimpo, urlOriginalEngine, produto.urlCanonica, tituloOficialVinculado
  );
  let tituloFinal = "";
  let tituloMagalu = {
    tituloCaptura: tituloCapturadoMagalu.tituloCaptura,
    tituloLimpo: tituloCapturadoMagalu.tituloLimpo,
    tituloOficial: tituloOficialVinculado,
    origem: "",
    identidadeCanonicaConfirmada: identidadeProdutoConfirmada,
    varianteConfirmada: varianteTituloConfirmada && varianteDescritaConfirmada,
    associacaoCapturaLinkConfirmada: tituloCapturadoVinculado,
    divergenciaAtributoCritico: divergenciaTituloCapturado
  };
  let falhaTituloMagalu = "";
  if (tituloCapturadoMagalu.tituloLimpo) {
    if (!identidadeProdutoConfirmada) falhaTituloMagalu = "radar_identidade_titulo_nao_confirmada";
    else if (!varianteTituloConfirmada || !varianteDescritaConfirmada) falhaTituloMagalu = "magalu_variante_nao_confirmada";
    else if (!tituloCapturadoVinculado) falhaTituloMagalu = "magalu_titulo_capturado_sem_vinculo_inequivoco";
    else if (divergenciaTituloCapturado) falhaTituloMagalu = "magalu_titulo_capturado_divergente";
    else {
      tituloFinal = tituloCapturadoMagalu.tituloLimpo;
      tituloMagalu.origem = "captura_vinculada_identidade";
    }
  } else if (tituloOficialVinculado && identidadeProdutoConfirmada && varianteTituloConfirmada) {
    tituloFinal = tituloOficialVinculado;
    tituloMagalu.origem = "marketplace_oficial";
  } else {
    falhaTituloMagalu = tituloOficialVinculado ? "radar_identidade_titulo_nao_confirmada" : "titulo_indisponivel";
  }
  const provaTituloTecnico = identidadeProdutoConfirmada && tituloOficialVinculado
    ? montarProvaTituloTecnico({
        marketplace: "magalu", job, workspaceId: clienteId, links, linkEscolhido,
        urlOriginal: urlOriginalEngine, urlCanonica: produto.urlCanonica,
        produtoId: produtoIdRadar, titulo: tituloOficialVinculado, fonteTitulo: produto.metadata?.fontes?.titulo
      }) : null;
  const precoRadarSeguro = extrairPrecoRadarSeguroMagalu(evento);
  const radarDefiniuPreco = numeroPreco(precoRadarSeguro) !== null;
  const precoAtual = radarDefiniuPreco ? precoRadarSeguro : "";
  const precoNumerico = numeroPreco(precoAtual);
  const precoPagina = primeiroValor(produto.precoAtual, produto.preco);
  const precoPaginaNumerico = numeroPreco(precoPagina);
  const precoOriginal = extrairPrecoAnteriorRadarSeguroMagalu(evento);
  const economiaCalculada = { economia: "", percentual: "" };
  let imagemSecundaria = null;
  let imagemAtualValida = imagemMlcdnValidaMagalu(produto.imagem);
  if (!imagemAtualValida && imagemCacheLocal) {
    produto.imagem = imagemCacheLocal;
    imagemAtualValida = true;
    produto.metadata = {
      ...(produto.metadata || {}),
      imagemOficial: {
        origem: "local_first_party",
        url: imagemCacheLocal,
        dimensoes: null,
        variantes: []
      },
      imagemLocalWorker: {
        fonte: "local_first_party",
        productId: produtoIdRadar
      }
    };
  }
  if (!imagemAtualValida && typeof deps.consultarProdutoMagalu === "function") {
    const resolverImagem = typeof deps.resolverImagemMagazineVoce === "function"
      ? deps.resolverImagemMagazineVoce
      : resolverImagemMagazineVoce;
    try {
      imagemSecundaria = await resolverImagem({
        productId: produtoIdRadar,
        promoterId,
        slugWorkspace: normalizarPromoterIdMagalu(promoterId),
        ...(deps.magaluImageResolverOptions || {})
      });
    } catch (erro) {
      imagemSecundaria = {
        ok: false,
        productId: produtoIdRadar,
        statusHttp: 0,
        candidatos: [],
        motivoFinal: "magalu_imagem_busca_fetch_falhou",
        erro: erro.message
      };
    }
    registrarBuscaImagemMagazineVoce({ job, clienteId, productId: produtoIdRadar, resultado: imagemSecundaria });

    const imagemSecundariaValida = Boolean(
      imagemSecundaria?.ok === true &&
      texto(imagemSecundaria.productId) === texto(produtoIdRadar) &&
      imagemMlcdnValidaMagalu(imagemSecundaria.imagem) &&
      imagemSecundaria.skuConfirmado === true &&
      imagemSecundaria.hrefConfirmado === true &&
      imagemSecundaria.validacaoHttp?.ok === true
    );
    if (imagemSecundariaValida) {
      produto.imagem = texto(imagemSecundaria.imagem);
      const imagemSelecionada = Array.isArray(imagemSecundaria.candidatos)
        ? imagemSecundaria.candidatos.find(item => item.imagem === produto.imagem)
        : null;
      produto.metadata = {
        ...(produto.metadata || {}),
        imagemOficial: {
          origem: "magazinevoce_busca",
          url: produto.imagem,
          dimensoes: imagemSelecionada
            ? { largura: imagemSelecionada.largura || 0, altura: imagemSelecionada.altura || 0 }
            : null,
          variantes: Array.isArray(imagemSecundaria.candidatos) ? imagemSecundaria.candidatos : []
        },
        imagemSecundaria: {
          fonte: "magazinevoce_busca",
          statusHttp: Number(imagemSecundaria.statusHttp || 0),
          productId: imagemSecundaria.productId,
          skuConfirmado: true,
          hrefConfirmado: true
        }
      };
    }
  }

  let imagemOficial = imagemMlcdnValidaMagalu(produto.imagem) ? texto(produto.imagem) : "";
  const linkPrincipalComercial = linksClassificados.some(item => item.urlOriginal === linkOriginalOcorrencia)
    ? linkOriginalOcorrencia
    : urlOriginalEngine;

  const payloadRetornoMagalu = {
    jobId: job.id,
    eventoId: job.evento_id,
    clienteId,
    titulo: tituloFinal,
    precoAtual,
    precoPagina,
    precoOriginal,
    precoOrigem: radarDefiniuPreco ? "texto_radar" : "radar_ausente",
    linkAfiliado,
    imagem: imagemOficial,
    categoria: produto.categoria || "",
    camposRetorno: Object.keys(produto || {})
  };

  const rejeicaoTitulo = falhaTituloMagalu
    ? {
      ok: false,
      marketplace: "magalu",
      motivo: falhaTituloMagalu,
      linkOriginal: linkOriginalOcorrencia || urlOriginalEngine,
      metadata: { adapter: "magalu", tituloMagalu, linksClassificados }
    }
    : null;
  if (rejeicaoTitulo && falhaTituloMagalu !== "radar_identidade_titulo_nao_confirmada") {
    return rejeicaoTitulo;
  }

  if (avisosProdutoBloqueiamFallbackRadarMagalu(avisosProduto, produto)) {
    logMagaluAdapter("[ENGINE-MAGALU-AFILIACAO-DIAGNOSTICO]", diagnosticoAfiliacao);
    return {
      ok: false,
      marketplace: "magalu",
      motivo: "identidade_produto_insegura",
      linkOriginal: linkOriginalOcorrencia || urlOriginalEngine,
      metadata: {
        adapter: "magalu",
        linksClassificados,
        avisos: avisosProduto,
        afiliacaoWorkspaceDiagnostico: diagnosticoAfiliacao
      }
    };
  }

  if (precoNumerico === null) {
    return { ok: false, marketplace: "magalu", motivo: "preco_indisponivel", linkOriginal: linkOriginalOcorrencia || urlOriginalEngine };
  }

  if (!linkAfiliado) {
    logMagaluAdapter("[ENGINE-MAGALU-AFILIACAO-DIAGNOSTICO]", diagnosticoAfiliacao);
    return {
      ok: false,
      marketplace: "magalu",
      motivo: "afiliacao_workspace_incompleta",
      linkOriginal: linkOriginalOcorrencia || urlOriginalEngine,
      metadata: {
        adapter: "magalu",
        linksClassificados,
        provaAfiliado: {
          slugLoja: provaAfiliado.slugLoja || "",
          productId: provaAfiliado.productId || "",
          proofType: provaAfiliado.proofType || "",
          paginaValidada: provaAfiliado.paginaValidada === true,
          conversaoStatus: provaAfiliado.conversaoStatus || "",
          motivoConversao: provaAfiliado.motivoConversao || ""
        },
        afiliacaoWorkspaceDiagnostico: diagnosticoAfiliacao
      }
    };
  }

  if (!imagemOficial) {
    if (!taskLocalWorker?.task && typeof deps.garantirImagemMagaluLocalWorker === "function" && texto(produtoIdRadar)) {
      try {
        taskLocalWorker = await deps.garantirImagemMagaluLocalWorker({
          productId: produtoIdRadar,
          sourceUrl: urlOriginalEngine
        });
      } catch (erro) {
        logMagaluAdapter("[ENGINE-MAGALU-LOCAL-WORKER-TASK-ERRO]", {
          jobId: job.id || null,
          eventoId: job.evento_id || null,
          clienteId,
          productId: produtoIdRadar,
          motivo: "task_local_worker_falhou",
          erro: texto(erro?.message).slice(0, 180)
        });
      }
    }
    const tentativaFinalLocalWorker = Number(job?.metadata?.localWorkerImageRetry?.tentativas || 0) >= 3;
    if (tentativaFinalLocalWorker && typeof deps.obterImagemCacheLocalWorker === "function" && texto(produtoIdRadar)) {
      try {
        const cacheFinal = await deps.obterImagemCacheLocalWorker({ marketplace: "magalu", productId: produtoIdRadar });
        if (cacheFinal?.source === "local_first_party" && imagemMlcdnValidaMagalu(cacheFinal.imageUrl)) {
          imagemOficial = texto(cacheFinal.imageUrl);
          produto.imagem = imagemOficial;
          produto.metadata = {
            ...(produto.metadata || {}),
            imagemOficial: {
              origem: "local_first_party",
              url: imagemOficial,
              dimensoes: null,
              variantes: []
            },
            imagemLocalWorker: {
              fonte: "local_first_party",
              productId: produtoIdRadar
            }
          };
          payloadRetornoMagalu.imagem = imagemOficial;
        }
      } catch (erro) {
        logMagaluAdapter("[ENGINE-MAGALU-LOCAL-WORKER-CACHE-FINAL-ERRO]", {
          jobId: job.id || null,
          eventoId: job.evento_id || null,
          clienteId,
          productId: produtoIdRadar,
          motivo: "cache_final_consulta_falhou",
          erro: texto(erro?.message).slice(0, 180)
        });
      }
    }
    if (!imagemOficial) {
      logMagaluAdapter("[ENGINE-MAGALU-AFILIACAO-DIAGNOSTICO]", diagnosticoAfiliacao);
      return {
        ok: false,
        marketplace: "magalu",
        motivo: "sem_imagem",
        retriavel: Boolean(taskLocalWorker?.ok),
        linkOriginal: linkOriginalOcorrencia || urlOriginalEngine,
        imagemEnviavel: false,
        metadata: {
          adapter: "magalu",
          linksClassificados,
          papelLinkEscolhido: linkEscolhido.papelLink || "",
          provaAfiliado: {
            slugLoja: provaAfiliado.slugLoja || "",
            productId: provaAfiliado.productId || "",
            proofType: provaAfiliado.proofType || "",
            paginaValidada: provaAfiliado.paginaValidada === true,
            conversaoStatus: provaAfiliado.conversaoStatus || "",
            motivoConversao: provaAfiliado.motivoConversao || ""
          },
          afiliacaoWorkspace: provaAfiliado,
          afiliacaoWorkspaceDiagnostico: diagnosticoAfiliacao,
          imagemAusenteMotivo: "magalu_sem_imagem_oficial_mlcdn",
          localWorker: taskLocalWorker?.task
            ? { taskId: taskLocalWorker.task.id, status: taskLocalWorker.task.status, capability: taskLocalWorker.task.capability }
            : null
        }
      };
    }
  }

  // Identidade ainda não confirmada não impede o diagnóstico de preço, afiliação ou imagem.
  if (rejeicaoTitulo) return rejeicaoTitulo;

  logMagaluAdapter("[ENGINE-MAGALU-IMPORTADOR-RETORNO]", {
    ...payloadRetornoMagalu,
    ok: true
  });

  return {
    ok: true,
    marketplace: "magalu",
    titulo: tituloFinal,
    preco: precoNumerico,
    precoAtual: precoNumerico,
    precoPagina: precoPaginaNumerico,
    precoOriginal: numeroPreco(precoOriginal) !== null ? precoOriginal : "",
    precoAntigo: precoOriginal,
    economia: economiaCalculada.economia,
    percentual: economiaCalculada.percentual,
    descontoPercentual: economiaCalculada.percentual,
    imagem: imagemOficial,
    imagemOriginalOficial: imagemOficial,
    origemImagemOficial: imagemOficial
      ? (produto.metadata?.imagemLocalWorker?.fonte || produto.metadata?.imagemSecundaria?.fonte || "magazinevoce_pagina_validada")
      : "",
    dominioImagem: imagemOficial ? new URL(imagemOficial).hostname : "",
    dimensoesImagem: produto.metadata?.imagemOficial?.dimensoes || null,
    imagemEnviavel: Boolean(imagemOficial),
    linkOriginal: linkOriginalOcorrencia || primeiroValor(produto.urlOriginal, urlOriginalEngine),
    linkExpandido: urlCanonica,
    linkAfiliado,
    categoria: produto.categoria || "",
    categoriaMarketplace: produto.categoriaMarketplace || null,
    seller: produto.seller || "",
    produtoId: produto.produtoId || produto.codigo || "",
    produtoIdDetectado: produto.produtoId || produto.codigo || "",
    cupom: extrairCupomRadarSeguroMagalu(evento),
    cupomTipo: "",
    tipoCupom: "",
    avisoCupom: "",
    beneficioTexto: "",
    beneficioExtra: "",
    parcelamento: "",
    valorEfetivo: "",
    valorEfetivoOrigem: "",
    precoOrigem: radarDefiniuPreco ? "texto_radar" : "radar_ausente",
    origem: "engine_importer_magalu",
    clienteId,
    metadata: {
      adapter: "magalu",
      jobId: job.id,
      eventoId: job.evento_id,
      clienteId,
      linkOriginalEngine: urlOriginalEngine,
      linkOriginalOcorrencia,
      campoLinkEscolhido: linkEscolhido.campo || "",
      papelLinkEscolhido: linkEscolhido.papelLink || "",
      papelLinkMotivo: linkEscolhido.papelLinkMotivo || "",
      linksClassificados,
      identidadeLocalWorker: identidadeLocalWorker
        ? {
            capability: identidadeLocalWorker.capability || "",
            identityKey: identidadeLocalWorker.identityKey || "",
            sourceUrl: identidadeLocalWorker.sourceUrl || oneLinkPendente.url || "",
            observedProductId: identidadeLocalWorker.observedProductId || "",
            canonicalUrl: identidadeLocalWorker.canonicalUrl || "",
            collectedAt: identidadeLocalWorker.collectedAt || ""
          }
        : null,
      ...(provaRedirectMagalu ? { provaRedirectMagalu } : {}),
      linksComerciais: linksClassificados.map(item => ({
        ...item,
        papel: item.papelLink,
        tipo: item.papelLink,
        urlAfiliada: item.urlOriginal === linkPrincipalComercial ? linkAfiliado : "",
        urlAfiliadaWorkspace: item.urlOriginal === linkPrincipalComercial ? linkAfiliado : "",
        renderizavel: item.urlOriginal === linkPrincipalComercial && provaAfiliado.conversaoStatus === "convertida",
        convertidoWorkspace: item.urlOriginal === linkPrincipalComercial && provaAfiliado.conversaoStatus === "convertida",
        conversaoStatus: item.urlOriginal === linkPrincipalComercial
          ? provaAfiliado.conversaoStatus
          : "nao_aplicavel",
        motivoConversao: item.urlOriginal === linkPrincipalComercial
          ? provaAfiliado.motivoConversao
          : "link_nao_principal"
      })),
      provaAfiliado: {
        slugLoja: provaAfiliado.slugLoja || "",
        productId: provaAfiliado.productId || "",
        proofType: provaAfiliado.proofType || "",
        paginaValidada: provaAfiliado.paginaValidada === true,
        conversaoStatus: provaAfiliado.conversaoStatus || "",
        motivoConversao: provaAfiliado.motivoConversao || ""
      },
      afiliacaoWorkspace: provaAfiliado,
      tituloMagalu,
      fallbackRadar: {
        usado: !texto(produto.titulo) || erroResolver !== null || produto.ok === false,
        tituloRadarUsado: tituloMagalu.origem === "captura_vinculada_identidade",
        tituloOficialUsado: tituloMagalu.origem === "marketplace_oficial",
        tituloPaginaUsado: tituloMagalu.origem === "marketplace_oficial",
        identidadeProdutoConfirmada,
        resolverFalhou: erroResolver !== null,
        motivoResolver: produto?.motivo || "",
        avisos: avisosProduto
      },
      precoRadarUsado: radarDefiniuPreco,
        precoOrigem: radarDefiniuPreco ? "texto_radar" : "",
      precoAuditoria: {
        precoRadar: numeroPreco(precoRadarSeguro),
        precoPagina: precoPaginaNumerico,
        precoEscolhido: precoNumerico,
        origemPreco: radarDefiniuPreco ? "texto_radar" : "radar_ausente",
        motivoEscolhaPreco: radarDefiniuPreco ? "preco_radar_explicito_confiavel" : "preco_radar_ausente_nao_publicavel"
      },
      ...(provaTituloTecnico ? { provaTituloTecnico } : {}),
      camposProduto: Object.keys(produto || {}),
      produto
    }
  };
}

module.exports = {
  importarProdutoMagaluEngine,
  escolherLinkMagalu,
  tituloOficialMagaluVinculadoProduto,
  extrairPrecoRadarSeguroMagalu
};
