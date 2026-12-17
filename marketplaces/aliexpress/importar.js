const crypto = require("crypto");
const { criarEvidenciaCategoriaMarketplace } = require("../inteligencia/classificador-categorias");
const { normalizarPrecoTextoBR } = require("../../utils/moeda");
const {
  buscarProdutosAliExpressAPI,
  gerarLinkCurtoAliExpress: gerarLinkCurtoAliExpressApi
} = require("./api");

const provenienciaCategoriaAliExpress = new WeakMap();
function evidenciaCategoriaAliExpress(produto = {}, produtoIdEsperado = "", fonte = provenienciaCategoriaAliExpress.get(produto)) {
  const recebido = String(produto.product_id || produto.productId || "");
  const esperado = String(produtoIdEsperado || "");
  if (recebido && esperado && recebido !== esperado) return null;
  return criarEvidenciaCategoriaMarketplace({ marketplace: "aliexpress",
    fonte, produtoId: esperado || recebido,
    categoriaId: produto.second_level_category_id || produto.first_level_category_id || "",
    hierarquia: [produto.first_level_category_name, produto.second_level_category_name] });
}

// ================= IMPORTADOR API ALIEXPRESS =================

async function importarAliExpressLegado(urlEntrada, config = {}) {
  try {
    if (urlEntrada && !urlEntrada.startsWith("http")) {
      urlEntrada = "https://" + urlEntrada;
    }

    const ehBrasil =
      String(urlEntrada).includes("ship_from%22%3A%22BR") ||
      String(urlEntrada).includes('"ship_from":"BR"') ||
      String(urlEntrada).includes("%22ship_from%22%3A%22BR%22");

    const productId =
      String(urlEntrada).match(/\/item\/(\d+)\.html/i)?.[1] ||
      String(urlEntrada).match(/[?&]productId=(\d+)/i)?.[1];

    if (!productId) {
      throw new Error("Product ID não encontrado no link AliExpress");
    }

    const credenciais = config?.credenciais || config || {};
    const appKey = credenciais.appKey || "";
    const secret = credenciais.secret || credenciais.appSecret || "";
    const trackingId = credenciais.trackingId || "";

    if (!appKey || !secret || !trackingId) {
      throw new Error("Credenciais AliExpress incompletas");
    }

    const params = {
      method: "aliexpress.affiliate.productdetail.get",
      app_key: appKey,
      timestamp: timestampGMT8(),
      sign_method: "md5",
      format: "json",
      v: "2.0",
      product_ids: productId,
      fields: "product_id,product_title,product_main_image_url,product_small_image_urls,target_sale_price,sale_price,target_app_sale_price,app_sale_price,target_min_sale_price,min_sale_price,target_original_price,original_price,discount,promotion_link,promotion_link_short,product_detail_url,product_url,first_level_category_name,second_level_category_name",
      target_currency: "BRL",
      target_language: "PT",
      ship_to_country: "BR",
      tracking_id: trackingId
    };

    params.sign = assinar(params, secret);

    const response = await fetch("https://api-sg.aliexpress.com/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=utf-8"
      },
      body: new URLSearchParams(params)
    });

    const data = await response.json();

    console.log("[INFO] ALIEXPRESS API RESPONSE:", JSON.stringify(data));

    const result =
      data?.aliexpress_affiliate_productdetail_get_response?.resp_result?.result ||
      data?.resp_result?.result ||
      data?.result ||
      {};

    const listaProdutos = [];
    const adicionarProduto = valor => {
      if (Array.isArray(valor)) {
        for (const item of valor) adicionarProduto(item);
        return;
      }
      if (valor && typeof valor === "object") listaProdutos.push(valor);
    };

    adicionarProduto(result?.products?.product);
    adicionarProduto(result?.products);
    adicionarProduto(result?.product);

    const produto = listaProdutos.find(item => item && typeof item === "object" && !Array.isArray(item)) || {};

    const avisoCupom = ehBrasil
      ? "🇧🇷 Produto no Brasil. Confira cupom ou desconto com moedas na página."
      : "🌍 Compra internacional. Pode haver imposto/taxa. Confira cupom ou desconto com moedas na página.";

    if (!produto || Object.keys(produto).length === 0) {
      return {
        marketplace: "aliexpress",
        titulo: "Produto AliExpress",
        precoAntigo: "",
        precoAtual: "",
        cupom: "",
        linkOriginal: urlEntrada,
        linkAfiliado: urlEntrada,
        imagem: "",
        categoria: "AliExpress",
        avisoCupom,
        aviso: "AliExpress não retornou dados pela API."
      };
    }

    let titulo =
      produto.product_title ||
      produto.title ||
      produto.productTitle ||
      "Produto AliExpress";

let imagem =
  produto.product_main_image_url ||
  produto.product_small_image_urls?.string?.[0] ||
  produto.product_small_image_urls?.string ||
  produto.product_small_image_urls?.[0] ||
  produto.image_url ||
  produto.product_image ||
  "";

    let precoAtual =
  produto.sale_price ||
  produto.target_sale_price ||
  produto.app_sale_price ||
  produto.target_app_sale_price ||
  produto.target_min_sale_price ||
  produto.min_sale_price ||
  produto.target_sale_price_min ||
  "";

    let precoAntigo =
      produto.target_original_price ||
      produto.original_price ||
      "";

    precoAtual = limparPreco(precoAtual);
    precoAntigo = limparPreco(precoAntigo);

    if (precoAntigo === precoAtual) {
      precoAntigo = "";
    }

    let linkAfiliado =
      produto.promotion_link ||
      produto.promotion_link_short ||
      produto.product_detail_url ||
      produto.product_url ||
      urlEntrada;

    if (String(linkAfiliado).includes("s.click.aliexpress.com/s/")) {
      const match = String(linkAfiliado).match(
        /https:\/\/s\.click\.aliexpress\.com\/e\/_[a-zA-Z0-9]+/i
      );

      if (match?.[0]) {
        linkAfiliado = match[0];
      }
    }


console.log("[INFO] ALIEXPRESS PRODUTO FINAL:", {
  titulo,
  precoAtual,
  precoAntigo,
  imagem,
  camposPreco: {
    sale_price: produto.sale_price,
    target_sale_price: produto.target_sale_price,
    app_sale_price: produto.app_sale_price,
    target_app_sale_price: produto.target_app_sale_price,
    target_min_sale_price: produto.target_min_sale_price,
    min_sale_price: produto.min_sale_price,
    target_original_price: produto.target_original_price,
    original_price: produto.original_price
  }
});

    return {
      marketplace: "aliexpress",
      produtoId: productId,
      productId,
      categoriaMarketplace: evidenciaCategoriaAliExpress(produto, productId, "aliexpress.affiliate.productdetail.get"),
      titulo: htmlDecode(titulo),
      precoAntigo,
      precoAtual,
      cupom: "",
      linkOriginal: urlEntrada,
      linkAfiliado,
      imagem: corrigirImagemUrl(imagem),
      categoria:
        produto.first_level_category_name ||
        produto.second_level_category_name ||
        "AliExpress",
      categoriaProduto:
        produto.first_level_category_name ||
        produto.second_level_category_name ||
        "AliExpress",
      avisoCupom,
      aviso: !imagem || titulo === "Produto AliExpress"
        ? "Dados parciais retornados pela API AliExpress."
        : ""
    };

  } catch (e) {
    console.log("[API] ERRO IMPORTAR ALIEXPRESS:", e.message);

    return {
      marketplace: "aliexpress",
      titulo: "Produto AliExpress",
      precoAntigo: "",
      precoAtual: "",
      cupom: "",
      linkOriginal: urlEntrada,
      linkAfiliado: urlEntrada,
      imagem: "",
      categoria: "AliExpress",
      aviso: "Erro ao consultar API AliExpress"
    };
  }
}

function timestampGMT8() {
  const d = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const pad = n => String(n).padStart(2, "0");

  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function assinar(params, appSecret) {
  const sortedKeys = Object.keys(params).sort();
  let base = appSecret;

  for (const key of sortedKeys) {
    if (key === "sign") continue;
    base += key + params[key];
  }

  base += appSecret;

  return crypto
    .createHash("md5")
    .update(base, "utf8")
    .digest("hex")
    .toUpperCase();
}

function limparPreco(valor) {
  return normalizarPrecoTextoBR(valor);
}

function htmlDecode(str = "") {
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function corrigirImagemUrl(url = "") {
  if (!url) return "";
  if (url.startsWith("//")) return "https:" + url;
  return url;
}

function extrairProductIdAliExpressManual(urlEntrada = "") {
  const urlTexto = String(urlEntrada || "");
  const candidatos = [
    urlTexto.match(/\/item\/(\d+)\.html/i)?.[1],
    urlTexto.match(/[?&](?:productId|product_id|itemId|item_id)=(\d+)/i)?.[1],
    urlTexto.match(/\b(1005\d{8,})\b/)?.[1]
  ].filter(Boolean);

  if (candidatos.length) return candidatos[0];

  try {
    const decodificada = decodeURIComponent(urlTexto);
    return decodificada.match(/\/item\/(\d+)\.html/i)?.[1] ||
      decodificada.match(/[?&](?:productId|product_id|itemId|item_id)=(\d+)/i)?.[1] ||
      decodificada.match(/\b(1005\d{8,})\b/)?.[1] ||
      "";
  } catch {
    return "";
  }
}

const ALIEXPRESS_SHORTLINK_HOSTS = new Set(["a.aliexpress.com", "s.click.aliexpress.com"]);
const ALIEXPRESS_HOSTS_OFICIAIS = new Set(["aliexpress.com", "a.aliexpress.com", "s.click.aliexpress.com"]);
const ALIEXPRESS_IMAGEM_HOSTS_OFICIAIS = [
  "alicdn.com",
  "aliexpress-media.com",
  "aliexpress.com"
];
const ALIEXPRESS_REDIRECT_TIMEOUT_MS = 5000;
const ALIEXPRESS_REDIRECT_MAX = 5;

function hostPrivadoOuInseguro(hostname = "") {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const partes = ipv4.slice(1).map(Number);
    if (partes.some(parte => Number.isNaN(parte) || parte < 0 || parte > 255)) return true;
    const [a, b] = partes;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }

  if (host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) {
    return true;
  }

  return false;
}

function hostAliExpressOficial(hostname = "") {
  const host = String(hostname || "").toLowerCase().replace(/^www\./, "");
  return ALIEXPRESS_HOSTS_OFICIAIS.has(host) || host.endsWith(".aliexpress.com");
}

function urlAliExpressSegura(urlEntrada = "", { permitirShortlink = true } = {}) {
  try {
    const url = new URL(String(urlEntrada || ""));
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!["http:", "https:"].includes(url.protocol)) return false;
    if (url.protocol !== "https:") return false;
    if (url.username || url.password || url.port) return false;
    if (hostPrivadoOuInseguro(host)) return false;
    if (!hostAliExpressOficial(host)) return false;
    if (!permitirShortlink && ALIEXPRESS_SHORTLINK_HOSTS.has(host)) return false;
    return true;
  } catch {
    return false;
  }
}

function ehShortlinkAliExpress(urlEntrada = "") {
  try {
    const url = new URL(String(urlEntrada || ""));
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "a.aliexpress.com") return true;
    return host === "s.click.aliexpress.com" && /^\/(?:e|s)\/_[a-z0-9]+/i.test(url.pathname);
  } catch {
    return false;
  }
}

function resolverLocationRedirect(baseUrl = "", location = "") {
  const destino = String(location || "").trim();
  if (!destino) return "";
  try {
    const url = new URL(destino, baseUrl);
    // Alguns shortlinks oficiais anunciam HTTP. Consultar o mesmo destino
    // exclusivamente por HTTPS, sem alterar produto, caminho ou parametros.
    if (url.protocol === "http:" && !url.username && !url.password && !url.port &&
        hostAliExpressOficial(url.hostname) && !hostPrivadoOuInseguro(url.hostname)) {
      url.protocol = "https:";
    }
    return url.toString();
  } catch {
    return "";
  }
}

// Regional transport observed from an official .com product redirect only.
// This is not an affiliate host, new ingress family or proof from a bare shortlink.
function produtoRegionalAliExpress(urlEntrada, productId) {
  if (!/^\d{12,20}$/.test(productId || "")) return false;
  try {
    const url = new URL(urlEntrada);
    return url.protocol === "https:" && url.hostname === "www.aliexpress.us" &&
      !url.username && !url.password && !url.port &&
      url.pathname === `/item/${productId}.html`;
  } catch (_) { return false; }
}

async function expandirShortlinkAliExpressSeguro(urlEntrada = "", opcoes = {}) {
  const urlInicial = String(urlEntrada || "").trim();
  const timeoutMs = Number(opcoes.timeoutMs || ALIEXPRESS_REDIRECT_TIMEOUT_MS);
  const maxRedirects = Number(opcoes.maxRedirects || ALIEXPRESS_REDIRECT_MAX);
  const fetchFn = typeof opcoes.fetch === "function" ? opcoes.fetch : fetch;

  if (!ehShortlinkAliExpress(urlInicial)) {
    return { ok: false, url: urlInicial, motivo: "nao_shortlink_aliexpress" };
  }
  if (!urlAliExpressSegura(urlInicial)) {
    return { ok: false, url: urlInicial, motivo: "shortlink_inseguro" };
  }

  let atual = urlInicial;
  let produtoRegionalId = "";
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    for (let i = 0; i < maxRedirects; i += 1) {
      const response = await fetchFn(atual, {
        method: "GET",
        redirect: "manual",
        signal: controller?.signal,
        headers: {
          "user-agent": "OptimusPromo/1.0 AliExpressCanonicalResolver"
        }
      });

      const location = typeof response.headers?.get === "function" ? response.headers.get("location") : "";
      const status = Number(response.status || 0);

      if (status >= 300 && status < 400 && location) {
        const proxima = resolverLocationRedirect(atual, location);
        if (!proxima) return { ok: false, url: atual, motivo: "redirect_location_invalido" };
        const idPaginaCom = urlAliExpressSegura(atual, { permitirShortlink: false })
          ? new URL(atual).pathname.match(/^\/item\/(\d{12,20})\.html$/i)?.[1] || "" : "";
        const idRegional = extrairProductIdAliExpressManual(proxima);
        if (!produtoRegionalId && idPaginaCom && idRegional !== idPaginaCom &&
            produtoRegionalAliExpress(proxima, idRegional)) {
          // Do not infer equivalence between regional IDs. Keep the official
          // .com PDP already observed; the existing API must confirm that ID.
          // Never request the regional target or use its identity/affiliate URL.
          return { ok: true, url: atual, motivo: "pdp_com_para_validacao_api" };
        }
        const regionalVinculado = produtoRegionalAliExpress(proxima, produtoRegionalId || idPaginaCom);
        if (produtoRegionalId
          ? !regionalVinculado
          : !urlAliExpressSegura(proxima, { permitirShortlink: true }) && !regionalVinculado) {
          return { ok: false, url: atual, motivo: "redirect_destino_inseguro" };
        }
        if (regionalVinculado) produtoRegionalId = produtoRegionalId || idPaginaCom;
        atual = proxima;
        continue;
      }

      const final = response.url || atual;
      if (produtoRegionalId
        ? !produtoRegionalAliExpress(final, produtoRegionalId)
        : !urlAliExpressSegura(final, { permitirShortlink: false })) {
        return { ok: false, url: atual, motivo: "destino_final_inseguro" };
      }
      return { ok: true, url: final, motivo: "shortlink_expandido" };
    }

    return { ok: false, url: atual, motivo: "limite_redirects" };
  } catch (erro) {
    return {
      ok: false,
      url: atual,
      motivo: erro?.name === "AbortError" ? "timeout_expansao_shortlink" : "erro_expansao_shortlink"
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function listaAliExpress(valor) {
  if (Array.isArray(valor)) return valor;
  if (!valor) return [];
  return [valor];
}

function primeiroCampoAliExpress(objeto = {}, campos = []) {
  for (const campo of campos) {
    const valor = campo.split(".").reduce((atual, chave) => atual?.[chave], objeto);
    if (Array.isArray(valor) && valor.length) return valor[0];
    if (valor && typeof valor === "object" && Array.isArray(valor.string) && valor.string.length) return valor.string[0];
    if (valor && typeof valor === "object" && typeof valor.string === "string") return valor.string;
    if (valor !== undefined && valor !== null && String(valor).trim() !== "") return valor;
  }

  return "";
}

function urlImagemAliExpressSegura(urlEntrada = "") {
  const urlTexto = corrigirImagemUrl(htmlDecode(String(urlEntrada || "").trim()));
  if (!urlTexto) return "";
  try {
    const url = new URL(urlTexto);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (url.protocol !== "https:") return "";
    if (hostPrivadoOuInseguro(host)) return "";
    const hostPermitido = ALIEXPRESS_IMAGEM_HOSTS_OFICIAIS.some(permitido =>
      host === permitido || host.endsWith(`.${permitido}`)
    );
    if (!hostPermitido) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function extrairImagemMetadataAliExpressHtml(html = "") {
  const fonte = String(html || "");
  const padroes = [
    /<meta\b[^>]*(?:property|name)=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    /<meta\b[^>]*content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image(?::secure_url)?["'][^>]*>/i,
    /<meta\b[^>]*(?:property|name)=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    /<meta\b[^>]*content=["']([^"']+)["'][^>]*(?:property|name)=["']twitter:image(?::src)?["'][^>]*>/i
  ];

  for (const padrao of padroes) {
    const imagem = urlImagemAliExpressSegura(fonte.match(padrao)?.[1] || "");
    if (imagem) return imagem;
  }
  return "";
}

async function buscarImagemMetadataAliExpressHtml(urlEntrada = "", opcoes = {}) {
  const url = String(urlEntrada || "").trim();
  const fetchFn = typeof opcoes.fetch === "function" ? opcoes.fetch : fetch;
  const timeoutMs = Number(opcoes.timeoutMs || ALIEXPRESS_REDIRECT_TIMEOUT_MS);
  if (!urlAliExpressSegura(url, { permitirShortlink: true })) {
    return { imagem: "", origem: "", motivo: "url_html_insegura" };
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    const response = await fetchFn(url, {
      method: "GET",
      redirect: "follow",
      signal: controller?.signal,
      headers: {
        "user-agent": "OptimusPromo/1.0 AliExpressImageMetadataResolver",
        "accept": "text/html,application/xhtml+xml"
      }
    });
    const final = response.url || url;
    if (!urlAliExpressSegura(final, { permitirShortlink: true })) {
      return { imagem: "", origem: "", motivo: "html_destino_inseguro" };
    }
    if (response.ok === false) {
      return { imagem: "", origem: "", motivo: "html_status_invalido" };
    }
    if (typeof response.text !== "function") {
      return { imagem: "", origem: "", motivo: "html_sem_texto" };
    }
    const html = await response.text();
    const imagem = extrairImagemMetadataAliExpressHtml(html);
    return imagem
      ? { imagem, origem: "aliexpress_html_metadata", motivo: "metadata_imagem_oficial" }
      : { imagem: "", origem: "", motivo: "metadata_imagem_ausente" };
  } catch (erro) {
    return {
      imagem: "",
      origem: "",
      motivo: erro?.name === "AbortError" ? "timeout_metadata_imagem" : "erro_metadata_imagem"
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function deveBuscarImagemMetadataAliExpress({ expansaoShortlink = {}, urlCanonicaProduto = "" } = {}) {
  if (!urlAliExpressSegura(urlCanonicaProduto, { permitirShortlink: true })) return false;
  const motivo = expansaoShortlink?.motivo || "";
  return ![
    "redirect_destino_inseguro",
    "url_shortlink_insegura",
    "timeout_expansao_shortlink",
    "erro_expansao_shortlink"
  ].includes(motivo);
}

function extrairProdutosAliExpressResposta(data = {}) {
  const resposta = data?.aliexpress_affiliate_productdetail_get_response || data || {};
  const respResult = resposta?.resp_result || data?.resp_result || {};
  const result = respResult?.result || resposta?.result || data?.result || {};
  const produtos = result?.products || result?.product || data?.products || data?.product || {};
  return [
    ...listaAliExpress(produtos?.product),
    ...listaAliExpress(produtos),
    ...listaAliExpress(result?.products?.product),
    ...listaAliExpress(result?.products),
    ...listaAliExpress(result?.product)
  ].filter(item => item && typeof item === "object" && !Array.isArray(item));
}

function produtoAliExpressTemCamposEssenciais(produto = {}) {
  return Boolean(
    primeiroCampoAliExpress(produto, ["product_title", "title", "productTitle", "product_subject"]) &&
    primeiroCampoAliExpress(produto, ["target_sale_price", "sale_price", "target_app_sale_price", "app_sale_price", "target_min_sale_price", "min_sale_price"]) &&
    primeiroCampoAliExpress(produto, ["promotion_link", "promotion_link_short", "product_detail_url", "product_url", "target_sale_url"])
  );
}

function extrairProductIdAliExpressProduto(produto = {}, campo = "") {
  if (campo === "productId") {
    return String(
      produto.product_id ||
      produto.productId ||
      produto.item_id ||
      produto.itemId ||
      ""
    ).trim();
  }

  return extrairProductIdAliExpressManual(
    primeiroCampoAliExpress(produto, [campo])
  );
}

function selecionarProdutoAliExpressPorId(produtos = [], productId = "") {
  const campos = [
    "productId",
    "product_detail_url",
    "product_url",
    "promotion_link",
    "promotion_link_short"
  ];

  for (const campo of campos) {
    const produto = produtos.find(item => extrairProductIdAliExpressProduto(item, campo) === productId);
    if (produto) {
      return {
        produto,
        campo
      };
    }
  }

  return {
    produto: null,
    campo: ""
  };
}

function limparLinkAfiliadoAliExpress(link = "") {
  let linkAfiliado = String(link || "").trim();
  if (linkAfiliado.includes("s.click.aliexpress.com/s/")) {
    const match = linkAfiliado.match(/https:\/\/s\.click\.aliexpress\.com\/e\/_[a-zA-Z0-9]+/i);
    if (match?.[0]) linkAfiliado = match[0];
  }
  return linkAfiliado;
}

function montarProdutoAliExpressManual(produto = {}, urlEntrada = "", avisoCupom = "", linkAfiliado = "") {
  const titulo = primeiroCampoAliExpress(produto, ["product_title", "title", "productTitle", "product_subject"]) || "Produto AliExpress";
  const imagem = primeiroCampoAliExpress(produto, [
    "product_main_image_url",
    "product_small_image_urls.string",
    "product_small_image_urls",
    "image_url",
    "product_image"
  ]);
  let precoAtual = primeiroCampoAliExpress(produto, [
    "target_sale_price",
    "sale_price",
    "target_app_sale_price",
    "app_sale_price",
    "target_min_sale_price",
    "min_sale_price",
    "target_sale_price_min"
  ]);
  let precoAntigo = primeiroCampoAliExpress(produto, [
    "target_original_price",
    "original_price",
    "product_original_price"
  ]);

  precoAtual = limparPreco(precoAtual);
  precoAntigo = limparPreco(precoAntigo);

  if (precoAntigo === precoAtual) precoAntigo = "";

  return {
    marketplace: "aliexpress",
    titulo: htmlDecode(titulo),
    produtoId: primeiroCampoAliExpress(produto, ["product_id", "productId", "item_id", "itemId"]) || extrairProductIdAliExpressManual(urlEntrada),
    productId: primeiroCampoAliExpress(produto, ["product_id", "productId", "item_id", "itemId"]) || extrairProductIdAliExpressManual(urlEntrada),
    categoriaMarketplace: evidenciaCategoriaAliExpress(produto, extrairProductIdAliExpressManual(urlEntrada)),
    precoAntigo,
    precoAtual,
    cupom: "",
    linkOriginal: urlEntrada,
    linkAfiliado,
    imagem: corrigirImagemUrl(imagem),
    categoria: primeiroCampoAliExpress(produto, ["first_level_category_name", "second_level_category_name"]) || "AliExpress",
    categoriaProduto: primeiroCampoAliExpress(produto, ["first_level_category_name", "second_level_category_name"]) || "AliExpress",
    desconto: primeiroCampoAliExpress(produto, ["discount", "discount_rate", "evaluate_rate"]) || "",
    avisoCupom,
    aviso: !imagem || titulo === "Produto AliExpress"
      ? "Dados parciais retornados pela API AliExpress."
      : ""
  };
}

function produtoAliExpressGenerico(urlEntrada = "", aviso = "Erro ao consultar API AliExpress", extras = {}) {
  console.log("[ALIEXPRESS-MANUAL-FALLBACK-GENERICO]", {
    productId: extras.productId || "",
    motivo: extras.motivo || aviso
  });

  return {
    marketplace: "aliexpress",
    titulo: "Produto AliExpress",
    precoAntigo: "",
    precoAtual: "",
    cupom: "",
    linkOriginal: urlEntrada,
    linkAfiliado: extras.linkAfiliado || urlEntrada,
    imagem: extras.imagem || "",
    imagemOrigem: extras.imagemOrigem || "",
    categoria: "AliExpress",
    aviso,
    erroTecnico: extras.erroTecnico || "aliexpress_manual_fallback_generico",
    motivoErroAliExpress: extras.motivo || "",
    metadata: {
      ...(extras.metadata || {}),
      ...(extras.imagem ? {
        imagemOrigem: extras.imagemOrigem || "aliexpress_html_metadata",
        imagemFallbackConservador: true,
        imagemFallbackMotivo: extras.imagemMotivo || ""
      } : {})
    }
  };
}

async function consultarDetalheAliExpress(productId, credenciais = {}) {
  const params = {
    method: "aliexpress.affiliate.productdetail.get",
    app_key: credenciais.appKey || "",
    timestamp: timestampGMT8(),
    sign_method: "md5",
    format: "json",
    v: "2.0",
    product_ids: productId,
    fields: "product_id,product_title,product_main_image_url,product_small_image_urls,target_sale_price,sale_price,target_app_sale_price,app_sale_price,target_min_sale_price,min_sale_price,target_original_price,original_price,discount,promotion_link,promotion_link_short,product_detail_url,product_url,first_level_category_name,second_level_category_name",
    target_currency: "BRL",
    target_language: "PT",
    ship_to_country: "BR",
    tracking_id: credenciais.trackingId || ""
  };

  params.sign = assinar(params, credenciais.secret || credenciais.appSecret || "");

  const response = await fetch("https://api-sg.aliexpress.com/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=utf-8"
    },
    body: new URLSearchParams(params)
  });

  const data = await response.json();
  const respostaApi = data?.aliexpress_affiliate_productdetail_get_response || data || {};
  const erroApi = data?.error_response || respostaApi?.error_response || null;
  const respResult = respostaApi?.resp_result || data?.resp_result || {};
  const codigoApi = erroApi?.code || respResult?.resp_code || respostaApi?.code || "";
  const mensagemApi = erroApi?.msg || erroApi?.sub_msg || respResult?.resp_msg || respostaApi?.msg || "";

  if (!response.ok || erroApi || (codigoApi && !["200", "20010000"].includes(String(codigoApi)))) {
    const erro = new Error(mensagemApi || "AliExpress API retornou erro");
    erro.status = response.status;
    erro.codigo = codigoApi || "api_erro";
    throw erro;
  }

  const produtos = extrairProdutosAliExpressResposta(data);
  return produtos[0] || {};
}

async function buscarProdutoAliExpressPorQuery(productId, credenciais = {}) {
  const produtos = await buscarProdutosAliExpressAPI(productId, credenciais, {
    page: 1,
    limit: 20
  });
  const match = selecionarProdutoAliExpressPorId(produtos, productId);

  console.log("[ALIEXPRESS-QUERY-MATCH]", {
    productId,
    total: produtos.length,
    encontrou: Boolean(match.produto),
    campo: match.campo || ""
  });

  return match.produto;
}

async function importarAliExpress(urlEntrada, config = {}) {
  let urlOriginal = String(urlEntrada || "").trim();
  if (urlOriginal && !urlOriginal.startsWith("http")) {
    urlOriginal = "https://" + urlOriginal;
  }

  const credenciais = config?.credenciais || config || {};
  const appKey = credenciais.appKey || "";
  const secret = credenciais.secret || credenciais.appSecret || "";
  const trackingId = credenciais.trackingId || "";
  const clienteId = config?.clienteId || config?.cliente || "";
  const cacheProdutoAliExpress = config?.cacheProdutoAliExpress instanceof Map
    ? config.cacheProdutoAliExpress
    : null;
  const contextoEngine = config?.contextoEngine && typeof config.contextoEngine === "object" ? config.contextoEngine : {};
  const papelLinkAlternativo = String(contextoEngine.papelLink || "").trim();
  const conversaoOcorrenciaRadar = contextoEngine.conversaoLinkAlternativo === true;
  const conversaoLinkAlternativo = conversaoOcorrenciaRadar
    && ["link_app", "link_moedas"].includes(papelLinkAlternativo);
  const expansaoShortlink = await expandirShortlinkAliExpressSeguro(urlOriginal);
  const urlCanonicaProduto = expansaoShortlink.ok ? expansaoShortlink.url : urlOriginal;
  const productId = extrairProductIdAliExpressManual(urlCanonicaProduto);
  let landingMoedasComProdutoFactual = false;
  if (conversaoLinkAlternativo && /^\d{12,20}$/.test(productId || "")) {
    try {
      const landing = new URL(urlCanonicaProduto);
      landingMoedasComProdutoFactual = landing.protocol === "https:" &&
        ["m.aliexpress.com", "best.aliexpress.com"].includes(landing.hostname.toLowerCase()) &&
        landing.pathname === "/p/coin-index/index.html" &&
        landing.searchParams.get("productIds") === productId;
    } catch (_) { /* URL invalida continua no tratamento existente. */ }
  }
  const ehBrasil =
    urlCanonicaProduto.includes("ship_from%22%3A%22BR") ||
    urlCanonicaProduto.includes('"ship_from":"BR"') ||
    urlCanonicaProduto.includes("%22ship_from%22%3A%22BR%22");
  const avisoCupom = ehBrasil
    ? "Produto no Brasil. Confira cupom ou desconto com moedas na pagina."
    : "Compra internacional. Pode haver imposto/taxa. Confira cupom ou desconto com moedas na pagina.";

  console.log("[ALIEXPRESS-MANUAL-INICIO]", {
    clienteId,
    temUrl: Boolean(urlOriginal)
  });
  console.log("[ALIEXPRESS-PRODUCT-ID]", {
    clienteId,
    productId: productId || "",
    encontrado: Boolean(productId),
    shortlinkExpandido: expansaoShortlink.ok === true,
    expansaoMotivo: expansaoShortlink.motivo || ""
  });

  if (!productId) {
    const imagemMetadata = deveBuscarImagemMetadataAliExpress({ expansaoShortlink, urlCanonicaProduto })
      ? await buscarImagemMetadataAliExpressHtml(urlCanonicaProduto)
      : { imagem: "", origem: "", motivo: "metadata_nao_avaliada_shortlink_inseguro" };
    if (conversaoLinkAlternativo && urlAliExpressSegura(urlCanonicaProduto, { permitirShortlink: true })) {
      if (!appKey || !secret || !trackingId) {
        return produtoAliExpressGenerico(urlOriginal, "Erro ao consultar API AliExpress", {
          motivo: "credenciais_incompletas",
          imagem: imagemMetadata.imagem,
          imagemOrigem: imagemMetadata.origem,
          imagemMotivo: imagemMetadata.motivo
        });
      }

      const gerarLinkCurto = typeof config.gerarLinkCurtoAliExpress === "function"
        ? config.gerarLinkCurtoAliExpress
        : gerarLinkCurtoAliExpressApi;
      const aplicarLinkOptimus = typeof config.gerarLinkOptimus === "function"
        ? config.gerarLinkOptimus
        : (link) => link;
      const sourceValuesAfiliado = urlOriginal;
      const linkAliCurto = await gerarLinkCurto(sourceValuesAfiliado, credenciais);
      const conversaoWorkspaceValida = Boolean(linkAliCurto && String(linkAliCurto).trim() !== String(sourceValuesAfiliado).trim());
      const linkFinal = conversaoWorkspaceValida
        ? aplicarLinkOptimus(linkAliCurto, "aliexpress", { clienteId })
        : "";

      return {
        marketplace: "aliexpress",
        titulo: "Produto AliExpress",
        precoAntigo: "",
        precoAtual: "",
        cupom: "",
        linkOriginal: urlCanonicaProduto,
        linkAfiliado: linkFinal || linkAliCurto || "",
        imagem: imagemMetadata.imagem || "",
        imagemOrigem: imagemMetadata.origem || "",
        categoria: "AliExpress",
        avisoCupom,
        aviso: "Landing AliExpress convertida sem productId direto.",
        tipoLinkAfiliado: papelLinkAlternativo,
        papelLink: papelLinkAlternativo,
        conversaoPapel: papelLinkAlternativo,
        landingMoedasAliExpress: papelLinkAlternativo === "link_moedas",
        metadata: {
          papelLink: papelLinkAlternativo,
          conversaoPapel: papelLinkAlternativo,
          conversaoLinkAlternativo: true,
          productId: "",
          sourceValuesUsado: sourceValuesAfiliado,
          afiliacaoWorkspace: {
            workspaceId: clienteId,
            appKey,
            trackingIdEnviado: trackingId,
            origemConversao: "workspace_api",
            conversaoStatus: conversaoWorkspaceValida ? "convertida" : "falhou",
            urlAfiliadaWorkspace: conversaoWorkspaceValida ? (linkFinal || linkAliCurto) : "",
            motivoConversao: conversaoWorkspaceValida ? "link_api_convertido" : "link_api_sem_retorno"
          },
          urlCanonicaProduto,
          motivo: "landing_sem_product_id_convertida",
          imagemOrigem: imagemMetadata.origem || "",
          imagemFallbackConservador: Boolean(imagemMetadata.imagem),
          imagemFallbackMotivo: imagemMetadata.motivo || ""
        }
      };
    }

    return produtoAliExpressGenerico(urlOriginal, "Erro ao consultar API AliExpress", {
      imagem: imagemMetadata.imagem,
      imagemOrigem: imagemMetadata.origem,
      imagemMotivo: imagemMetadata.motivo,
      motivo: expansaoShortlink.motivo && expansaoShortlink.motivo !== "nao_shortlink_aliexpress"
        ? expansaoShortlink.motivo
        : "product_id_ausente"
    });
  }

  if (!appKey || !secret || !trackingId) {
    return produtoAliExpressGenerico(urlOriginal, "Erro ao consultar API AliExpress", {
      productId,
      motivo: "credenciais_incompletas"
    });
  }

  let produto = {};
  let origemProduto = "";
  let detalheErro = "";

  const produtoCache = cacheProdutoAliExpress?.get(productId);
  const matchCache = selecionarProdutoAliExpressPorId([produtoCache], productId);
  if (matchCache.produto && produtoAliExpressTemCamposEssenciais(matchCache.produto)) {
    produto = matchCache.produto;
    origemProduto = "cache_execucao";
  } else {
    try {
      const detalhe = await consultarDetalheAliExpress(productId, credenciais);
      const matchDetalhe = selecionarProdutoAliExpressPorId([detalhe], productId);
      produto = matchDetalhe.produto || {};
      if (matchDetalhe.produto) provenienciaCategoriaAliExpress.set(produto, "aliexpress.affiliate.productdetail.get");
      origemProduto = matchDetalhe.produto ? "productdetail" : "";
      if (!matchDetalhe.produto && detalhe && Object.keys(detalhe).length) {
        detalheErro = "productdetail_product_id_divergente";
      }
    } catch (erro) {
      detalheErro = erro.message || "erro_productdetail";
    }
  }

  console.log("[ALIEXPRESS-DETAIL-RESULTADO]", {
    productId,
    sucesso: Boolean(produto && Object.keys(produto).length),
    temCamposEssenciais: produtoAliExpressTemCamposEssenciais(produto),
    motivo: detalheErro
  });

  if (!produtoAliExpressTemCamposEssenciais(produto)) {
    console.log("[ALIEXPRESS-QUERY-FALLBACK]", {
      productId,
      motivo: detalheErro || "campos_essenciais_ausentes"
    });

    try {
      const produtoQuery = await buscarProdutoAliExpressPorQuery(productId, credenciais);
      if (produtoQuery) {
        produto = produtoQuery;
        provenienciaCategoriaAliExpress.set(produto, "aliexpress.affiliate.product.query");
        origemProduto = "product_query";
      }
    } catch (erroQuery) {
      console.log("[ALIEXPRESS-QUERY-FALLBACK]", {
        productId,
        erro: erroQuery.message || "erro_query"
      });
    }
  }

  if (!produtoAliExpressTemCamposEssenciais(produto)) {
    return produtoAliExpressGenerico(urlOriginal, "Erro ao consultar API AliExpress", {
      productId,
      motivo: "produto_sem_campos_essenciais"
    });
  }

  if (cacheProdutoAliExpress) {
    cacheProdutoAliExpress.set(productId, produto);
  }

  const linkOriginalAfiliado = primeiroCampoAliExpress(produto, [
    "promotion_link_short",
    "promotion_link",
    "product_detail_url",
    "product_url",
    "target_sale_url"
  ]) || urlOriginal;
  const linkAfiliadoBase = limparLinkAfiliadoAliExpress(linkOriginalAfiliado);
  const sourceValuesAfiliado = conversaoOcorrenciaRadar ? urlOriginal : linkAfiliadoBase;
  const gerarLinkCurto = typeof config.gerarLinkCurtoAliExpress === "function"
    ? config.gerarLinkCurtoAliExpress
    : gerarLinkCurtoAliExpressApi;
  const aplicarLinkOptimus = typeof config.gerarLinkOptimus === "function"
    ? config.gerarLinkOptimus
    : (link) => link;
  const linkAliCurto = await gerarLinkCurto(sourceValuesAfiliado, credenciais);
  const conversaoWorkspaceValida = Boolean(linkAliCurto && String(linkAliCurto).trim() !== String(sourceValuesAfiliado).trim());
  const linkFinal = conversaoWorkspaceValida
    ? aplicarLinkOptimus(linkAliCurto, "aliexpress", { clienteId })
    : "";

  console.log("[ALIEXPRESS-DEEPLINK]", {
    productId,
    origemProduto,
    papelLink: papelLinkAlternativo || "",
    sourceValuesUsado: sourceValuesAfiliado,
    deeplinkGerado: Boolean(linkAliCurto && linkAliCurto !== linkAfiliadoBase),
    linkOptimusAplicado: Boolean(linkFinal && linkFinal !== (linkAliCurto || sourceValuesAfiliado))
  });

  const produtoFinal = montarProdutoAliExpressManual(produto, urlCanonicaProduto, avisoCupom, conversaoWorkspaceValida ? (linkFinal || linkAliCurto) : "");
  produtoFinal.tipoLinkAfiliado = papelLinkAlternativo || produtoFinal.tipoLinkAfiliado || "";
  produtoFinal.papelLink = papelLinkAlternativo || produtoFinal.papelLink || "";
  produtoFinal.conversaoPapel = papelLinkAlternativo || produtoFinal.conversaoPapel || "";
  produtoFinal.landingMoedasAliExpress = landingMoedasComProdutoFactual;
  produtoFinal.metadata = {
    ...(produtoFinal.metadata || {}),
    papelLink: papelLinkAlternativo || produtoFinal.metadata?.papelLink || "",
    conversaoPapel: papelLinkAlternativo || produtoFinal.metadata?.conversaoPapel || "",
    conversaoLinkAlternativo: conversaoOcorrenciaRadar || produtoFinal.metadata?.conversaoLinkAlternativo === true,
    landingMoedasAliExpress: landingMoedasComProdutoFactual,
    productId,
    ...(extrairProductIdAliExpressProduto(produto, "productId") === productId
      ? { tituloFonteOficial: "aliexpress_api.produto" } : {}),
    sourceValuesUsado: sourceValuesAfiliado,
    linkAfiliadoBaseProduto: linkAfiliadoBase,
    afiliacaoWorkspace: {
      workspaceId: clienteId,
      appKey,
      trackingIdEnviado: trackingId,
      origemConversao: "workspace_api",
      conversaoStatus: conversaoWorkspaceValida ? "convertida" : "falhou",
      urlAfiliadaWorkspace: conversaoWorkspaceValida ? (linkFinal || linkAliCurto) : "",
      motivoConversao: conversaoWorkspaceValida ? "link_api_convertido" : "link_api_sem_retorno"
    }
  };
  return produtoFinal;
}

module.exports = {
  importarAliExpress,
  extrairProductIdAliExpressManual,
  expandirShortlinkAliExpressSeguro,
  extrairImagemMetadataAliExpressHtml,
  buscarImagemMetadataAliExpressHtml,
  selecionarProdutoAliExpressPorId
};
