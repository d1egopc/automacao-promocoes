"use strict";

const crypto = require("crypto");

const MAGALU_IDENTITY_CAPABILITY = "magalu_identity_v1";
const MAGALU_IDENTITY_CONTRACT_VERSION = 1;
const MAGALU_IDENTITY_TASK_TYPE = "identidade_oficial";
const MAGALU_IDENTITY_RESULT_TTL_MS = 10 * 60 * 1000;
const MAGALU_IDENTITY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CAMINHO_SENSIVEL = /(?:^|\/)(?:token|secret|api[_-]?key|authorization|bearer|password|session|cookie|signature|access[_-]?token)(?:\/|$)/i;
const VARIANT_QUERY_KEYS = Object.freeze(["variantid", "variant_id", "variant", "skuid", "sku_id", "variationid", "variation_id", "variation"]);
const TITULO_PROMOCIONAL = /(?:\bcupom\b|\boferta\b|\bpromo(?:ç|c)[aã]o\b|\bdesconto\b|\bfrete grátis\b|\bcashback\b|\bpor apenas\b|R\$\s*\d|\b\d{1,2}%\s*off\b|https?:\/\/)/i;

function texto(valor = "") { return String(valor ?? "").trim(); }

function erroContrato(codigo) {
  const erro = new Error(codigo);
  erro.codigo = codigo;
  return erro;
}

function sanitizarUrlOneLinkMagalu(valor = "") {
  try {
    const url = new URL(texto(valor));
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "magazineluiza.onelink.me" ||
      url.username || url.password || url.port || url.search || url.hash) return "";
    if (!/^\/[a-z0-9._~-]{1,120}\/[a-z0-9._~-]{1,160}\/?$/i.test(url.pathname)) return "";
    return `https://magazineluiza.onelink.me${url.pathname}`;
  } catch (_) { return ""; }
}

function hostProdutoMagalu(host = "") {
  const valor = texto(host).toLowerCase().replace(/\.$/, "");
  return valor === "magazineluiza.com.br" || valor.endsWith(".magazineluiza.com.br") ||
    valor === "magazinevoce.com.br" || valor.endsWith(".magazinevoce.com.br") ||
    valor === "magalu.com" || valor.endsWith(".magalu.com");
}

function varianteIdMagaluUrl(valor = "") {
  try {
    const url = valor instanceof URL ? valor : new URL(texto(valor));
    const valores = [];
    for (const [chave, bruto] of url.searchParams.entries()) {
      if (!VARIANT_QUERY_KEYS.includes(chave.toLowerCase())) continue;
      const valorId = texto(bruto);
      if (!/^[a-z0-9_-]{1,80}$/i.test(valorId)) return null;
      valores.push(valorId);
    }
    const unicos = [...new Set(valores.map(item => item.toLowerCase()))];
    return unicos.length > 1 ? null : (unicos[0] || "");
  } catch (_) { return ""; }
}

function produtoIdUrlMagalu(valor = "") {
  try {
    const url = new URL(texto(valor));
    if (url.protocol !== "https:" || !hostProdutoMagalu(url.hostname) || url.username || url.password || url.port) return "";
    if (CAMINHO_SENSIVEL.test(decodeURIComponent(url.pathname))) return "";
    const produtoId = texto(url.pathname.match(/\/p\/([^/]+)/i)?.[1]).toLowerCase();
    return /^[a-z0-9-]{5,80}$/.test(produtoId) ? produtoId : "";
  } catch (_) { return ""; }
}

function sanitizarUrlProdutoMagalu(valor = "") {
  try {
    const url = new URL(texto(valor));
    if (!produtoIdUrlMagalu(url.toString())) return "";
    const variantId = varianteIdMagaluUrl(url);
    if (variantId === null) return "";
    const sellerId = texto(url.searchParams.get("seller_id"));
    const parametros = new URLSearchParams();
    if (/^[a-z0-9_-]{1,80}$/i.test(sellerId)) parametros.set("seller_id", sellerId);
    if (variantId) parametros.set("variantId", variantId);
    const query = parametros.toString();
    return "https://" + url.hostname.toLowerCase() + url.pathname.slice(0, 512) + (query ? "?" + query : "");
  } catch (_) { return ""; }
}

function sanitizarUrlFonteMagalu(valor = "") {
  const oneLink = sanitizarUrlOneLinkMagalu(valor);
  if (oneLink) return oneLink;
  try {
    const url = new URL(texto(valor));
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash ||
        !hostProdutoMagalu(url.hostname) || !produtoIdUrlMagalu(url.toString())) return "";
    return sanitizarUrlProdutoMagalu(url.toString());
  } catch (_) { return ""; }
}

function chaveIdentidadeMagalu(sourceUrl = "") {
  const url = sanitizarUrlFonteMagalu(sourceUrl);
  return url ? `url_${crypto.createHash("sha256").update(url).digest("hex").slice(0, 32)}` : "";
}

function validarResultadoMagaluIdentity(payload = {}, opcoes = {}) {
  const sourceUrl = sanitizarUrlFonteMagalu(opcoes.sourceUrl);
  const identityKey = chaveIdentidadeMagalu(sourceUrl);
  if (!sourceUrl || !identityKey || texto(opcoes.identityKey) !== identityKey) throw erroContrato("magalu_identity_task_invalida");
  if (texto(payload.capability) !== MAGALU_IDENTITY_CAPABILITY || Number(payload.contractVersion) !== MAGALU_IDENTITY_CONTRACT_VERSION) {
    throw erroContrato("magalu_identity_capability_invalida");
  }
  if (texto(payload.marketplace).toLowerCase() !== "magalu" || payload.identidadeValidada !== true) {
    throw erroContrato("magalu_identity_resultado_invalido");
  }
  if (texto(payload.identityKey) !== identityKey || sanitizarUrlFonteMagalu(payload.sourceUrl) !== sourceUrl) {
    throw erroContrato("magalu_identity_origem_divergente");
  }
  const finalUrl = sanitizarUrlProdutoMagalu(payload.finalUrl);
  const canonicalUrl = sanitizarUrlProdutoMagalu(payload.canonicalUrl || payload.finalUrl);
  const observedProductId = produtoIdUrlMagalu(finalUrl);
  if (!finalUrl || !canonicalUrl || !observedProductId || produtoIdUrlMagalu(canonicalUrl) !== observedProductId ||
    texto(payload.observedProductId).toLowerCase() !== observedProductId) {
    throw erroContrato("magalu_identity_produto_nao_confirmado");
  }
  const idFonteDireta = produtoIdUrlMagalu(sourceUrl);
  const variantEsperada = varianteIdMagaluUrl(sourceUrl);
  const variantsPagina = [varianteIdMagaluUrl(finalUrl), varianteIdMagaluUrl(canonicalUrl)].filter(Boolean);
  if (variantEsperada === null || (idFonteDireta && idFonteDireta !== observedProductId) ||
      new Set(variantsPagina.map(item => item.toLowerCase())).size > 1 ||
      (variantEsperada && !variantsPagina.some(item => item.toLowerCase() === variantEsperada.toLowerCase()))) {
    throw erroContrato("magalu_identity_produto_ou_variante_divergente");
  }
  const variantConfirmada = variantsPagina[0] || variantEsperada || "";
  const coletado = new Date(payload.collectedAt);
  const agoraMs = Number(opcoes.agoraMs || Date.now());
  const ttlMs = Math.max(60_000, Number(opcoes.ttlMs || MAGALU_IDENTITY_RESULT_TTL_MS));
  if (!Number.isFinite(coletado.getTime()) || coletado.getTime() > agoraMs + 30_000 || agoraMs - coletado.getTime() >= ttlMs) {
    const erro = erroContrato("magalu_identity_resultado_stale");
    erro.submotivo = !Number.isFinite(coletado.getTime()) ? "timestamp_invalido"
      : coletado.getTime() > agoraMs + 30_000 ? "timestamp_futuro" : "timestamp_expirado";
    throw erro;
  }
  const prova = payload.provaTecnica && typeof payload.provaTecnica === "object" ? payload.provaTecnica : {};
  const sourceIsOneLink = Boolean(sanitizarUrlOneLinkMagalu(sourceUrl));
  const directSourceProductId = produtoIdUrlMagalu(sourceUrl);
  const direct403IdentityOnly = !sourceIsOneLink && directSourceProductId === observedProductId &&
    Number(prova.statusHttp || 0) === 403 && !prova.titulo;
  if (texto(prova.capability) !== MAGALU_IDENTITY_CAPABILITY || Number(prova.contractVersion) !== MAGALU_IDENTITY_CONTRACT_VERSION ||
    texto(prova.source) !== "local_first_party" || texto(prova.provenance) !== "local_worker.magalu_identity_v1" ||
    texto(prova.identityKey) !== identityKey || texto(prova.observedProductId).toLowerCase() !== observedProductId ||
    (sourceIsOneLink ? prova.redirected !== true : (prova.pageLoaded !== true && !direct403IdentityOnly)) ||
    sanitizarUrlProdutoMagalu(prova.finalUrl) !== finalUrl ||
    Date.parse(texto(prova.collectedAt)) !== coletado.getTime()) {
    throw erroContrato("magalu_identity_prova_invalida");
  }
  const tituloRaw = texto(prova.titulo?.valor);
  const titulo = tituloRaw.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const titleProof = prova.titulo && typeof prova.titulo === "object" ? prova.titulo : null;
  if ((tituloRaw || titleProof) && (!titleProof || prova.pageLoaded !== true || tituloRaw !== titulo || titulo.length < 8 || titulo.length > 180 || TITULO_PROMOCIONAL.test(titulo) ||
      !["jsonld.name", "dom_magalu_v1"].includes(texto(titleProof.fonte)) || texto(titleProof.productId).toLowerCase() !== observedProductId ||
      texto(titleProof.identityKey) !== identityKey || sanitizarUrlProdutoMagalu(titleProof.canonicalUrl) !== canonicalUrl ||
      texto(titleProof.variantId).toLowerCase() !== variantConfirmada.toLowerCase() || titleProof.variantConfirmed !== true ||
      Date.parse(texto(titleProof.collectedAt)) !== coletado.getTime() ||
      !/^[a-f0-9]{64}$/.test(texto(titleProof.sha256)) ||
      crypto.createHash("sha256").update(titulo).digest("hex") !== texto(titleProof.sha256))) {
    throw erroContrato("magalu_identity_titulo_oficial_invalido");
  }
  return {
    capability: MAGALU_IDENTITY_CAPABILITY,
    contractVersion: MAGALU_IDENTITY_CONTRACT_VERSION,
    marketplace: "magalu",
    identityKey,
    sourceUrl,
    observedProductId,
    identidadeValidada: true,
    finalUrl,
    canonicalUrl,
    collectedAt: coletado.toISOString(),
    ...(titulo ? { tituloOficial: titulo } : {}),
    provaTecnica: {
      capability: MAGALU_IDENTITY_CAPABILITY,
      contractVersion: MAGALU_IDENTITY_CONTRACT_VERSION,
      source: "local_first_party",
      provenance: "local_worker.magalu_identity_v1",
      identityKey,
      observedProductId,
      redirected: prova.redirected === true,
      pageLoaded: prova.pageLoaded === true,
      finalUrl,
      statusHttp: Number(prova.statusHttp || 0),
      collectedAt: coletado.toISOString(),
      ...(titulo ? { titulo: {
        valor: titulo,
        fonte: texto(titleProof.fonte),
        productId: observedProductId,
        identityKey,
        variantId: variantConfirmada,
        variantConfirmed: true,
        canonicalUrl,
        collectedAt: coletado.toISOString(),
        sha256: titleProof.sha256
      } } : {})
    }
  };
}

module.exports = {
  MAGALU_IDENTITY_CAPABILITY,
  MAGALU_IDENTITY_CONTRACT_VERSION,
  MAGALU_IDENTITY_TASK_TYPE,
  MAGALU_IDENTITY_RESULT_TTL_MS,
  MAGALU_IDENTITY_CACHE_TTL_MS,
  sanitizarUrlOneLinkMagalu,
  sanitizarUrlFonteMagalu,
  sanitizarUrlProdutoMagalu,
  produtoIdUrlMagalu,
  varianteIdMagaluUrl,
  chaveIdentidadeMagalu,
  validarResultadoMagaluIdentity
};
