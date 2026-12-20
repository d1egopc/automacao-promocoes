const crypto = require("crypto");
const fs = require("fs");
const { registrarArquivo } = require("../../utils/painel-latencia");
const { getClienteJsonPath, writeClienteJson, normalizarClienteId } = require("../../utils/storage");
const storageManual = require("./manual-offers.storage");
const { normalizarOfertaManualV2 } = require("./manual-offers.contract");
const { listarDestinosManuaisV2Async } = require("./manual-destinations");
const { enviarOfertaManualV2 } = require("./manual-dispatcher");
const { INTERVALO_AUTO_MINIMO_MS, INTERVALO_AUTO_MAXIMO_MS } = require("./manual-auto-dispatch");
const { buscarAchado } = require("./ofertas-v2-achados");
const { gerarPreviewCaptureManualV2, urlAliExpressCaptureSegura } = require("./manual-capture.service");
const {
  identidadeCanonica: identidadeCanonicaBase,
  identidadeIsoladaObservacao,
  componentesIdentidadeCaptura
} = require("./ofertas-v2-identidade");
const {
  JANELA_ENVIO_RECENTE_MS,
  listarEnviosRecentes,
  filtrarDestinosRecentes,
  destinosRecentesDaOferta
} = require("./ofertas-v2-envios-recentes");
const {
  validarOfertaAfiliacaoWorkspaceShopee, validarProvaAfiliacaoWorkspaceShopee
} = require("../marketplaces/shopee/afiliacao-workspace");
const {
  validarOfertaAfiliacaoWorkspaceAliExpress, validarProvaAfiliacaoWorkspaceAliExpress
} = require("../marketplaces/aliexpress/afiliacao-workspace");
const { validarOfertaAfiliacaoWorkspaceMagalu } = require("../marketplaces/magalu/afiliacao-workspace");

const ARQUIVO_LISTAS = "manual_listas_v2.json";
const ARQUIVO_DEDUPE = "manual_listas_dedupe_v2.json";
const MAX_LISTAS = 6;
const DEDUPE_MS = JANELA_ENVIO_RECENTE_MS;
const RETENCAO_ITEM_TERMINAL_MS = 7 * 24 * 60 * 60 * 1000;
const enviosEmMemoria = new Set();
const { engineDbHabilitado, getEnginePool } = require("../engine/database");
const { adquirirAdvisoryLockFila, liberarAdvisoryLockFila } = require("../fila/fila-claims.repository");

// Shared JSON is one document per workspace. Serialize its mutations with the
// existing PostgreSQL advisory repository. The scheduler uses a separate key
// while a transport is in flight, so another process cannot recover a live send.
async function comLockListas(clienteId, chave, operar) {
  if (!engineDbHabilitado()) return operar();
  if (chave === "processamento" && Number(getEnginePool()?.options?.max) < 2)
    throw erro("listas_pool_insuficiente", 503);
  const entrada = { clienteId, filaItemId: "manual-listas-v2:" + chave };
  let estado = await adquirirAdvisoryLockFila(entrada);
  if (chave === "estado") {
    for (let tentativa = 0; !estado.adquirido && tentativa < 40; tentativa++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      estado = await adquirirAdvisoryLockFila(entrada);
    }
  }
  if (!estado.adquirido) throw erro("listas_em_operacao", 409);
  try { return await operar(); }
  finally { await liberarAdvisoryLockFila(estado.handle); }
}
function comMutacaoListas(clienteId, operar) {
  return comLockListas(clienteId, "estado", operar);
}
function texto(valor) { return String(valor ?? "").trim(); }
function lista(valor) { return Array.isArray(valor) ? valor : []; }
function erro(codigo, statusCode = 400) { const e = new Error(codigo); e.codigo = codigo; e.statusCode = statusCode; return e; }
function agora(deps = {}) { return typeof deps.now === "function" ? deps.now() : Date.now(); }
function ms(valor) { const numero = Number(valor); return Number.isFinite(numero) ? numero : Date.parse(texto(valor)); }

function lerJsonEstrito(clienteId, arquivo, fallback, validar) {
  const file = getClienteJsonPath(normalizarClienteId(clienteId), arquivo);
  if (!fs.existsSync(file)) return fallback;
  let dado;
  try {
    const inicioRead = process.hrtime.bigint();
    const texto = fs.readFileSync(file, "utf8");
    const readMs = Number(process.hrtime.bigint() - inicioRead) / 1e6;
    const bytes = Buffer.byteLength(texto, "utf8");
    registrarArquivo("readFileSync", file, readMs, bytes);
    const inicioParse = process.hrtime.bigint();
    try { dado = JSON.parse(texto); }
    finally { registrarArquivo("JSON.parse", file, Number(process.hrtime.bigint() - inicioParse) / 1e6, bytes); }
  }
  catch { throw erro("listas_storage_corrompido", 500); }
  if (!validar(dado)) throw erro("listas_storage_corrompido", 500);
  return dado;
}
function lerListas(clienteId) {
  const id = normalizarClienteId(clienteId);
  return lerJsonEstrito(id, ARQUIVO_LISTAS, [], (v) => Array.isArray(v) && v.every((l) => l && l.clienteId === id &&
    typeof l.id === "string" && Array.isArray(l.itens)));
}
function salvarListas(clienteId, listas) { writeClienteJson(normalizarClienteId(clienteId), ARQUIVO_LISTAS, listas); return listas; }
function lerDedupe(clienteId) {
  const id = normalizarClienteId(clienteId);
  return lerJsonEstrito(id, ARQUIVO_DEDUPE, {}, (v) => v && !Array.isArray(v) && typeof v === "object" &&
    (!v.clienteId || v.clienteId === id));
}
function salvarDedupe(clienteId, dedupe) { writeClienteJson(normalizarClienteId(clienteId), ARQUIVO_DEDUPE, dedupe); }
function publicoLista(item) {
  return { ...item, itens: item.itens.map(({ oferta, ...publico }) => ({ ...publico,
    titulo: oferta.titulo, marketplace: oferta.marketplace, precoAtual: oferta.precoAtual,
    categoria: oferta.categoria, imagem: oferta.imagem, cupom: Boolean(oferta.cupom) })) };
}
function listarListas(clienteId) { return lerListas(clienteId).map(publicoLista); }
function atualizarLista(clienteId, listaId, alterar) {
  const listas = lerListas(clienteId);
  const indice = listas.findIndex((item) => item.id === texto(listaId));
  if (indice < 0) throw erro("lista_nao_encontrada", 404);
  const proxima = alterar(listas[indice], listas);
  if (proxima) listas[indice] = proxima;
  salvarListas(clienteId, listas);
  return publicoLista(listas[indice]);
}
function criarLista(clienteId, nome, deps = {}) {
  const id = normalizarClienteId(clienteId);
  const nomeLimpo = texto(nome).slice(0, 80);
  if (!nomeLimpo) throw erro("lista_nome_obrigatorio");
  const listas = lerListas(id);
  if (listas.length >= MAX_LISTAS) throw erro("limite_de_6_listas", 409);
  const nova = { id: crypto.randomUUID(), clienteId: id, nome: nomeLimpo, itens: [],
    status: "parada", destinosIds: [], intervaloMs: 0, proximoEm: 0,
    criadoEm: new Date(agora(deps)).toISOString(), atualizadoEm: new Date(agora(deps)).toISOString() };
  salvarListas(id, [...listas, nova]);
  return publicoLista(nova);
}
function nomeCopiaSeguro(nomeOriginal, listas) {
  const nomes = new Set(lista(listas).map((item) => texto(item?.nome).toLocaleLowerCase("pt-BR")));
  const base = texto(nomeOriginal) || "Lista";
  for (let numero = 1; numero <= MAX_LISTAS + 1; numero += 1) {
    const sufixo = numero === 1 ? " — cópia" : ` — cópia ${numero}`;
    const candidato = `${base.slice(0, Math.max(1, 80 - sufixo.length)).trimEnd()}${sufixo}`;
    if (!nomes.has(candidato.toLocaleLowerCase("pt-BR"))) return candidato;
  }
  throw erro("lista_nome_copia_indisponivel", 409);
}
function duplicarLista(clienteId, listaId, deps = {}) {
  const id = normalizarClienteId(clienteId);
  const listas = lerListas(id);
  if (listas.length >= MAX_LISTAS) throw erro("limite_de_6_listas", 409);
  const original = listas.find((item) => item.id === texto(listaId));
  if (!original) throw erro("lista_nao_encontrada", 404);
  const instante = new Date(agora(deps)).toISOString();
  const itens = original.itens.map((item) => ({
    id: crypto.randomUUID(),
    origem: texto(item.origem),
    origemId: texto(item.origemId),
    canonicalKey: texto(item.canonicalKey),
    identityKeys: chavesIdentidadeItem(item),
    ...(item.sourceProductIdentity ? { sourceProductIdentity: { ...item.sourceProductIdentity } } : {}),
    ...(item.operationalMarketplaceIdentity ? { operationalMarketplaceIdentity: { ...item.operationalMarketplaceIdentity } } : {}),
    oferta: JSON.parse(JSON.stringify(item.oferta || {})),
    status: "aguardando",
    motivo: ""
  }));
  const copia = {
    id: crypto.randomUUID(), clienteId: id, nome: nomeCopiaSeguro(original.nome, listas), itens,
    status: "parada", destinosIds: [], intervaloMs: 0, proximoEm: 0,
    criadoEm: instante, atualizadoEm: instante
  };
  salvarListas(id, [...listas, copia]);
  return publicoLista(copia);
}
function renomearLista(clienteId, listaId, nome) {
  const nomeLimpo = texto(nome).slice(0, 80);
  if (!nomeLimpo) throw erro("lista_nome_obrigatorio");
  return atualizarLista(clienteId, listaId, (item) => ({ ...item, nome: nomeLimpo }));
}
function exigirParada(item) {
  if (item.status === "enviando" || item.inFlight) throw erro("lista_em_execucao", 409);
}
function excluirLista(clienteId, listaId) {
  const listas = lerListas(clienteId);
  const atual = listas.find((item) => item.id === texto(listaId));
  if (!atual) throw erro("lista_nao_encontrada", 404);
  exigirParada(atual);
  salvarListas(clienteId, listas.filter((item) => item.id !== atual.id));
  return { ok: true };
}
function semAgendamento(item) {
  const { agendamento, ...resto } = item;
  return resto;
}
function esvaziarLista(clienteId, listaId) {
  return atualizarLista(clienteId, listaId, (item) => { exigirParada(item); return { ...semAgendamento(item), itens: [] }; });
}
function removerItem(clienteId, listaId, itemId) {
  return atualizarLista(clienteId, listaId, (item) => { exigirParada(item); const itens = item.itens.filter((entrada) => entrada.id !== texto(itemId));
    return { ...(itens.length ? item : semAgendamento(item)), itens }; });
}

function identidadeCanonica(oferta) {
  const identidade = identidadeCanonicaBase(oferta) || identidadeIsoladaObservacao(oferta);
  if (!identidade) throw erro("produto_sem_identidade_operacional", 422);
  return identidade;
}
function identidadeCaptura(oferta) {
  const identidade = componentesIdentidadeCaptura(oferta);
  if (identidade) return identidade;
  const prova = oferta.afiliacaoWorkspaceVerificada?.principal || oferta.afiliacaoWorkspaceVerificada || {};
  if (oferta.marketplace === "magalu" && texto(prova.productId) &&
      texto(prova.productId) === texto(oferta.produtoId) &&
      texto(prova.workspaceId) === texto(oferta.clienteId)) {
    const canonicalKey = crypto.createHash("sha256")
      .update(JSON.stringify(["magalu", texto(prova.productId)]))
      .digest("hex");
    return {
      canonicalKey,
      identityKeys: [canonicalKey],
      sourceProductIdentity: {
        marketplace: "magalu",
        type: "marketplace_product",
        value: texto(prova.productId),
        source: "affiliate_workspace_proof"
      }
    };
  }
  throw erro("produto_sem_identidade_operacional", 422);
}

function chavesIdentidadeItem(item = {}) {
  return [...new Set([texto(item.canonicalKey), ...lista(item.identityKeys).map(texto)].filter(Boolean))];
}

function mesmaIdentidadeOperacional(a, b) {
  return texto(a?.marketplace) === texto(b?.marketplace) &&
    texto(a?.type) === texto(b?.type) && texto(a?.value) === texto(b?.value);
}

function reconciliarAliasesCaptura(item, identidade) {
  const atual = chavesIdentidadeItem(item);
  const novas = [...new Set([...atual, ...lista(identidade.identityKeys).map(texto).filter(Boolean)])];
  const operacionalAtual = item.operationalMarketplaceIdentity;
  const operacionalNovo = identidade.operationalMarketplaceIdentity;
  if (operacionalAtual && operacionalNovo && !mesmaIdentidadeOperacional(operacionalAtual, operacionalNovo)) {
    throw erro("identidade_operacional_conflitante", 422);
  }
  const mudouChaves = novas.length !== atual.length || novas.some((chave, indice) => chave !== atual[indice]);
  const precisaFonte = !item.sourceProductIdentity && identidade.sourceProductIdentity;
  const precisaOperacional = !operacionalAtual && operacionalNovo;
  if (!mudouChaves && !precisaFonte && !precisaOperacional) return { item, mudou: false };
  return {
    item: {
      ...item,
      identityKeys: novas,
      ...(precisaFonte ? { sourceProductIdentity: identidade.sourceProductIdentity } : {}),
      ...(precisaOperacional ? { operationalMarketplaceIdentity: operacionalNovo } : {})
    },
    mudou: true
  };
}
function identidadePersistidaDoItem(item) {
  return {
    identityKeys: chavesIdentidadeItem(item),
    ...(item.sourceProductIdentity ? { sourceProductIdentity: item.sourceProductIdentity } : {}),
    ...(item.operationalMarketplaceIdentity ? { operationalMarketplaceIdentity: item.operationalMarketplaceIdentity } : {})
  };
}
function indicePrincipalParaAlias(itens, indices) {
  // When an MLBU-first capture is later linked to MLB, keep the source-page
  // item as the durable record. It preserves the factual page identity rather
  // than replacing it with an operational alias.
  const fonteMlbu = indices.find((indice) => texto(itens[indice]?.sourceProductIdentity?.type) === "MLBU");
  return fonteMlbu === undefined ? indices[0] : fonteMlbu;
}
function reconciliarItensComAlias(itens, indices, identidade) {
  const indicePrincipal = indicePrincipalParaAlias(itens, indices);
  let reconciliada = reconciliarAliasesCaptura(itens[indicePrincipal], identidade).item;
  for (const indice of indices) {
    if (indice === indicePrincipal) continue;
    reconciliada = reconciliarAliasesCaptura(reconciliada, identidadePersistidaDoItem(itens[indice])).item;
  }
  return { indicePrincipal, item: reconciliada };
}
function provarAfiliacao(oferta, clienteId, deps = {}) {
  const marketplace = oferta.marketplace;
  if (!["shopee", "aliexpress", "magalu"].includes(marketplace)) return;
  const integracao = typeof deps.getIntegracaoCliente === "function" ? deps.getIntegracaoCliente(clienteId, marketplace) || {} : {};
  const credenciais = integracao.credenciais || integracao || {};
  const principal = oferta.afiliacaoWorkspaceVerificada?.principal || oferta.afiliacaoWorkspaceVerificada;
  if (!principal || texto(oferta.urlAfiliada) === texto(oferta.urlOriginal) ||
      texto(principal.urlAfiliadaWorkspace) !== texto(oferta.urlAfiliada) ||
      (marketplace === "shopee" && texto(principal.urlFinalPublicada) !== texto(oferta.urlAfiliada)))
    throw erro("afiliacao_workspace_incompleta", 422);
  const opcoes = { clienteId, credenciais, exigirAssinatura: true };
  const validacao = marketplace === "shopee"
    ? validarOfertaAfiliacaoWorkspaceShopee(oferta, opcoes)
    : marketplace === "aliexpress"
      ? validarOfertaAfiliacaoWorkspaceAliExpress(oferta, opcoes)
      : validarOfertaAfiliacaoWorkspaceMagalu(oferta, { clienteId, promoterId: credenciais.promoterId || integracao.promoterId || "" });
  if (!validacao.ok) throw erro("afiliacao_workspace_incompleta", 422);
}
function papelContextual(marketplace, link) {
  const papel = texto(link?.papelLink || link?.papel || link?.tipo).toLowerCase();
  if (marketplace === "aliexpress") {
    if (["produto", "link_produto"].includes(papel)) return "produto";
    if (["app", "link_app"].includes(papel)) return "link_app";
    if (["pc", "link_pc"].includes(papel)) return "link_pc";
    if (["moedas", "link_moedas"].includes(papel)) return "link_moedas";
  }
  if (marketplace === "shopee") {
    if (["produto", "link_produto"].includes(papel)) return "produto";
    if (["resgate", "cupom", "link_resgate", "link_cupom"].includes(papel)) return "resgate";
  }
  return "";
}

async function revalidarAchadoAliExpress(achado, clienteId, deps, credenciais) {
  const provaLegada = achado.afiliacaoWorkspace || {};
  const urlProduto = urlAliExpressCaptureSegura(achado.urlOriginal);
  if (texto(provaLegada.assinatura) ||
      !validarProvaAfiliacaoWorkspaceAliExpress(provaLegada, { clienteId, credenciais }).valida ||
      texto(provaLegada.urlAfiliadaWorkspace) !== texto(achado.urlAfiliada) ||
      !urlProduto.ok || urlProduto.itemId !== texto(achado.produtoId) ||
      typeof deps.gerarLinkAfiliadoCliente !== "function")
    throw erro("afiliacao_workspace_incompleta", 422);

  for (const link of lista(achado.linksComerciais)) {
    const prova = link?.afiliacaoWorkspace || {};
    const urlLink = urlAliExpressCaptureSegura(link?.urlOriginal);
    if (papelContextual("aliexpress", link) !== "produto" ||
        !urlLink.ok || urlLink.itemId !== texto(achado.produtoId) ||
        texto(link.urlAfiliadaWorkspace || link.urlAfiliada) !== texto(achado.urlAfiliada) ||
        !validarProvaAfiliacaoWorkspaceAliExpress(prova, { clienteId, credenciais }).valida)
      throw erro("afiliacao_workspace_incompleta", 422);
  }

  let resultado;
  try {
    resultado = await gerarPreviewCaptureManualV2({
      marketplace: "aliexpress", urlOriginal: urlProduto.url,
      titulo: achado.titulo, produtoId: achado.produtoId, precoAtual: achado.precoAtual
    }, {
      clienteId, getIntegracaoCliente: deps.getIntegracaoCliente,
      gerarLinkAfiliadoCliente: deps.gerarLinkAfiliadoCliente, fetch: deps.fetch
    });
  } catch (_) {
    throw erro("afiliacao_workspace_incompleta", 422);
  }
  const oferta = resultado?.oferta || {};
  const prova = oferta.afiliacaoWorkspaceVerificada || {};
  if (texto(oferta.produtoId) !== texto(achado.produtoId) ||
      texto(oferta.urlOriginal) !== urlProduto.url ||
      texto(prova.urlOriginal) !== urlProduto.url ||
      texto(prova.urlAfiliadaWorkspace) !== texto(oferta.urlAfiliada) ||
      texto(prova.papel) !== "produto" ||
      !validarProvaAfiliacaoWorkspaceAliExpress(prova, { clienteId, credenciais, exigirAssinatura: true }).valida)
    throw erro("afiliacao_workspace_incompleta", 422);
  return { urlOriginal: oferta.urlOriginal, urlAfiliada: oferta.urlAfiliada, prova };
}

async function ofertaDoAchado(achado, clienteId, deps = {}) {
  const marketplace = achado.marketplace;
  const integracao = typeof deps.getIntegracaoCliente === "function" ? deps.getIntegracaoCliente(clienteId, marketplace) || {} : {};
  const credenciais = integracao.credenciais || integracao || {};
  // Achados só é alimentada depois do importer. Reusar sua conversão comprovada,
  // inclusive para shortlinks APP/PC/resgate que o capture manual rejeita.
  let urlPrincipal = texto(achado.urlAfiliada);
  let provaPrincipal = achado.afiliacaoWorkspace || {};
  let linksAchado = lista(achado.linksComerciais);
  let urlOriginalAchado = achado.urlOriginal;
  if (marketplace === "aliexpress" &&
      (!validarProvaAfiliacaoWorkspaceAliExpress(provaPrincipal, { clienteId, credenciais, exigirAssinatura: true }).valida ||
       texto(provaPrincipal.urlAfiliadaWorkspace) !== urlPrincipal)) {
    // O importer pode escolher o PC já convertido como CTA principal técnico.
    // A prova continua com papel PC (ou APP), sem reinterpretá-lo como Produto.
    provaPrincipal = linksAchado.map((link) => link?.afiliacaoWorkspace || {})
      .find((prova) => ["link_pc", "link_app"].includes(texto(prova.papel)) &&
        texto(prova.urlAfiliadaWorkspace) === urlPrincipal &&
        validarProvaAfiliacaoWorkspaceAliExpress(prova, { clienteId, credenciais, exigirAssinatura: true }).valida) || {};
    if (!Object.keys(provaPrincipal).length) {
      const revalidada = await revalidarAchadoAliExpress(achado, clienteId, deps, credenciais);
      urlPrincipal = revalidada.urlAfiliada;
      urlOriginalAchado = revalidada.urlOriginal;
      provaPrincipal = revalidada.prova;
      linksAchado = [];
    }
  }
  const principal = { url: urlPrincipal, prova: provaPrincipal };
  const urlOriginalMagalu = marketplace === "magalu" &&
    texto(achado.urlOriginal) === urlPrincipal &&
    texto(provaPrincipal.workspaceId) === texto(clienteId) &&
    texto(provaPrincipal.productId) === texto(achado.produtoId) &&
    texto(provaPrincipal.urlAfiliadaWorkspace) === urlPrincipal
    ? texto(provaPrincipal.urlOriginal) : "";
  const contextuais = new Map();
  const provas = principal.prova ? [principal.prova] : [];
  const linksVerificados = ["produto", "link_produto"].includes(texto(principal.prova?.papel)) ? [{
    papel: texto(principal.prova.papel), tipo: "produto", urlOriginal: texto(principal.prova.urlOriginal || achado.urlOriginal),
    urlAfiliadaWorkspace: principal.url, urlAfiliada: principal.url,
    renderizavel: true, conversaoStatus: "convertida", afiliacaoWorkspace: principal.prova
  }] : [];
  const ocorrencias = new Set();
  for (const link of linksAchado) {
    const papel = papelContextual(marketplace, link);
    if (!papel) continue; // Papéis incompatíveis são descartados, nunca reinterpretados.
    const original = texto(link.urlOriginal || link.url);
    const final = texto(link.urlAfiliadaWorkspace || link.urlAfiliada);
    const prova = link.afiliacaoWorkspace || {};
    if (!original || !final || original === final || link.renderizavel !== true ||
        texto(link.conversaoStatus) !== "convertida" ||
        papelContextual(marketplace, { papel: prova.papel }) !== papel ||
        texto(prova.urlAfiliadaWorkspace) !== final ||
        (marketplace === "shopee" && texto(prova.urlFinalPublicada) !== final))
      throw erro("achado_cta_contextual_incompleto", 422);
    const valida = marketplace === "shopee"
      ? validarProvaAfiliacaoWorkspaceShopee(prova, { clienteId, credenciais, exigirAssinatura: true }).valida
      : validarProvaAfiliacaoWorkspaceAliExpress(prova, { clienteId, credenciais, exigirAssinatura: true }).valida;
    if (!valida) throw erro("afiliacao_workspace_incompleta", 422);
    if (marketplace === "shopee" && papel === "resgate" &&
        texto(prova.urlOriginal) !== original &&
        texto(link.destinoFuncionalOriginal?.url) !== texto(prova.urlOriginal))
      throw erro("achado_cta_contextual_incompleto", 422);
    const ocorrencia = JSON.stringify([papel, original]);
    if (ocorrencias.has(ocorrencia) || (papel === "produto" && final === principal.url)) continue;
    ocorrencias.add(ocorrencia);
    if (!contextuais.has(papel)) contextuais.set(papel, final);
    provas.push(prova);
    linksVerificados.push({
      papel: texto(prova.papel), papelLink: texto(prova.papel), tipo: papel, urlOriginal: original,
      urlAfiliadaWorkspace: final, urlAfiliada: final, renderizavel: true,
      conversaoStatus: "convertida", afiliacaoWorkspace: prova,
      destinoFuncionalOriginal: link.destinoFuncionalOriginal || null,
      ordemCaptura: link.ordemCaptura || linksVerificados.length
    });
  }
  const oferta = normalizarOfertaManualV2({
    marketplace, titulo: achado.titulo, produtoId: achado.produtoId,
    identidadeProdutoVerificada: achado.identidadeProdutoVerificada,
    identidadeObservacaoId: achado.id,
    precoAtual: achado.precoAtual, precoAnterior: achado.precoAnterior,
    cupom: achado.cupom, categoria: achado.categoria, imagem: achado.imagem,
    parcelamento: achado.parcelamento, frete: achado.frete,
    beneficioTexto: lista(achado.beneficios).map(texto).filter(Boolean).join("\n"),
    urlOriginal: urlOriginalMagalu || urlOriginalAchado, urlAfiliada: principal.url,
    linkApp: contextuais.get("link_app") || "", linkPC: contextuais.get("link_pc") || "",
    linkMoedas: contextuais.get("link_moedas") || "",
    linkResgate: contextuais.get("resgate") || "",
    linksComerciais: linksVerificados,
    afiliacaoWorkspaceVerificada: marketplace === "magalu"
      ? (principal.prova || {}) : { principal: principal.prova || {}, links: provas },
    fonteImportacao: { adapter: "engine_achados_v2", marketplaceDetectado: marketplace }
  }, { clienteId, identidadeImportadorConfiavel: true });
  provarAfiliacao(oferta, clienteId, deps);
  return oferta;
}

function provaImportadorLegado(achado = {}, clienteId = "", marketplace = "", url = "", credenciais = {}) {
  if (texto(achado.clienteId) !== texto(clienteId) ||
      texto(achado.identidadeProdutoVerificada?.origem) !== "engine_importer" ||
      !texto(achado.identidadeProdutoVerificada?.marketplace) ||
      texto(achado.identidadeProdutoVerificada.marketplace) !== marketplace ||
      texto(achado.identidadeProdutoVerificada?.id) !== texto(achado.produtoId)) return {};
  let parsed;
  try { parsed = new URL(url); } catch { return {}; }
  if (!["http:", "https:"].includes(parsed.protocol)) return {};
  const host = parsed.hostname.toLowerCase();
  if (marketplace === "amazon") {
    const tagEsperada = texto(credenciais.trackingId || credenciais.partnerTag ||
      credenciais.tag || credenciais.affiliateTag);
    const tagAtual = texto(parsed.searchParams.get("tag"));
    if (!tagEsperada || !tagAtual || tagAtual !== tagEsperada ||
        !(host === "amzn.to" || host.endsWith(".amazon.com") || host.endsWith(".amazon.com.br"))) return {};
  } else if (marketplace === "mercadolivre") {
    if (!(host === "meli.la" || host.endsWith(".mercadolivre.com") || host.endsWith(".mercadolivre.com.br")) ||
        texto(url) === texto(achado.urlOriginal)) return {};
  } else if (marketplace === "kabum") {
    if (!(host === "www.awin1.com" || host.endsWith(".awin1.com") || host.endsWith(".kabum.com.br")) ||
        texto(url) === texto(achado.urlOriginal)) return {};
  } else return {};
  const urlOriginal = texto(achado.urlOriginal);
  if (!urlOriginal) return {};
  return {
    marketplace, workspaceId: texto(clienteId), papel: "produto",
    urlOriginal, urlAfiliadaWorkspace: texto(url), urlFinalPublicada: texto(url),
    origemConversao: "oferta_universal_validada_legada", conversaoStatus: "convertida"
  };
}

/**
 * Retorna somente um link de produto já afiliado e comprovado para a workspace.
 * A leitura não recaptura, não expande URLs e não gera uma nova conversão.
 */
function linkAfiliadoAchado(achado = {}, clienteId = "", deps = {}) {
  const id = normalizarClienteId(clienteId);
  const marketplace = texto(achado.marketplace).toLowerCase();
  const integracao = typeof deps.getIntegracaoCliente === "function"
    ? deps.getIntegracaoCliente(id, marketplace) || {} : {};
  const credenciais = integracao.credenciais || integracao || {};
  const provaSalva = achado.afiliacaoWorkspace && typeof achado.afiliacaoWorkspace === "object"
    ? achado.afiliacaoWorkspace : {};
  const provaPrincipal = Object.keys(provaSalva).length
    ? provaSalva
    : provaImportadorLegado(achado, id, marketplace, texto(achado.urlAfiliada), credenciais);
  const candidatos = [
    { url: texto(achado.urlAfiliada), prova: provaPrincipal },
    ...lista(achado.linksComerciais).map((link) => ({
      url: texto(link?.urlAfiliadaWorkspace || link?.urlAfiliada),
      prova: link?.afiliacaoWorkspace || {}
    }))
  ];
  for (const candidato of candidatos) {
    const url = candidato.url;
    if (!url) continue;
    try {
      if (!["http:", "https:"].includes(new URL(url).protocol)) continue;
    } catch { continue; }
    const prova = candidato.prova || {};
    const papel = texto(prova.papel || prova.papelLink || prova.tipo).toLowerCase();
    const papelProduto = marketplace === "aliexpress"
      ? ["produto", "link_produto", "link_app", "link_pc"].includes(papel)
      : marketplace === "shopee"
        ? ["produto", "link_produto"].includes(papel)
        : (!papel || ["produto", "link_produto"].includes(papel));
    if (!papelProduto) continue;
    let valida = texto(prova.workspaceId) === id &&
      texto(prova.urlAfiliadaWorkspace) === url &&
      (!prova.conversaoStatus || texto(prova.conversaoStatus) === "convertida");
    if (valida && marketplace === "aliexpress") {
      valida = validarProvaAfiliacaoWorkspaceAliExpress(prova, {
        clienteId: id, credenciais, exigirAssinatura: true
      }).valida;
    } else if (valida && marketplace === "shopee") {
      valida = validarProvaAfiliacaoWorkspaceShopee(prova, {
        clienteId: id, credenciais, exigirAssinatura: true
      }).valida;
    }
    if (valida) return { urlAfiliada: url, marketplace, produtoId: texto(achado.produtoId), papel: texto(prova.papel) };
  }
  return null;
}

async function adicionarItem(clienteId, listaId, { origem, ofertaId, oferta: ofertaCapturada } = {}, deps = {}) {
  const id = normalizarClienteId(clienteId);
  let oferta;
  if (origem === "ofertas") {
    const existente = storageManual.buscarOfertaManualV2(id, ofertaId);
    if (!existente) throw erro("oferta_nao_encontrada", 404);
    oferta = normalizarOfertaManualV2({ ...existente,
      identidadeObservacaoId: existente.identidadeObservacaoId || existente.id },
    { clienteId: id, identidadeImportadorConfiavel: true });
    provarAfiliacao(oferta, id, deps);
  } else if (origem === "achados") {
    const achado = buscarAchado(id, ofertaId, agora(deps));
    if (!achado) throw erro("achado_expirado_ou_nao_encontrado", 404);
    oferta = await ofertaDoAchado(achado, id, deps);
  } else if (origem === "captura_extensao") {
    if (!ofertaCapturada || typeof ofertaCapturada !== "object" || Array.isArray(ofertaCapturada)) {
      throw erro("oferta_captura_obrigatoria");
    }
    oferta = normalizarOfertaManualV2({ ...ofertaCapturada, id: "", clienteId: id }, { clienteId: id });
    provarAfiliacao(oferta, id, deps);
  } else throw erro("origem_lista_invalida");
  if (!texto(oferta.urlAfiliada)) throw erro("oferta_sem_link_afiliado", 422);
  const identidade = origem === "captura_extensao"
    ? identidadeCaptura(oferta)
    : (() => {
      const canonicalKey = identidadeCanonica(oferta);
      return { canonicalKey, identityKeys: [canonicalKey] };
    })();
  const canonicalKey = identidade.canonicalKey;
  const existente = lerListas(id).find((item) => item.id === texto(listaId));
  if (!existente) throw erro("lista_nao_encontrada", 404);
  const indicesExistentes = existente.itens.reduce((indices, item, indice) => {
    if (chavesIdentidadeItem(item).some((chave) => lista(identidade.identityKeys).includes(chave))) indices.push(indice);
    return indices;
  }, []);
  if (indicesExistentes.length) {
    const reconciliada = reconciliarItensComAlias(existente.itens, indicesExistentes, identidade);
    const itemOriginal = existente.itens[reconciliada.indicePrincipal];
    const mudou = reconciliada.item !== itemOriginal || indicesExistentes.length > 1;
    if (mudou) {
      atualizarLista(id, listaId, (item) => {
        exigirParada(item);
        return { ...item, itens: item.itens.reduce((resultado, entrada, indice) => {
          if (!indicesExistentes.includes(indice)) resultado.push(entrada);
          else if (indice === reconciliada.indicePrincipal) resultado.push(reconciliada.item);
          return resultado;
        }, []) };
      });
    }
    throw erro("item_ja_na_lista", 409);
  }
  return atualizarLista(id, listaId, (item) => {
    exigirParada(item);
    if (item.itens.some((i) => chavesIdentidadeItem(i).some((chave) => lista(identidade.identityKeys).includes(chave))))
      throw erro("item_ja_na_lista", 409);
    return { ...item, itens: [...item.itens, { id: crypto.randomUUID(), origem, origemId: texto(ofertaId),
      canonicalKey, identityKeys: identidade.identityKeys,
      ...(identidade.sourceProductIdentity ? { sourceProductIdentity: identidade.sourceProductIdentity } : {}),
      ...(identidade.operationalMarketplaceIdentity ? { operationalMarketplaceIdentity: identidade.operationalMarketplaceIdentity } : {}),
      oferta, status: "aguardando", motivo: "" }] };
  });
}

function preflightLista(clienteId, listaId, destinosIds = [], deps = {}) {
  const ids = [...new Set(lista(destinosIds).map(texto).filter(Boolean))];
  const atual = lerListas(clienteId).find((item) => item.id === texto(listaId));
  if (!atual) throw erro("lista_nao_encontrada", 404);
  const registros = listarEnviosRecentes(clienteId, deps);
  const paresPulados = [];
  const retomar = atual.status === "pausada" && atual.itens.some((item) => item.status === "aguardando");
  const itensElegiveis = retomar ? atual.itens.filter((item) => item.status === "aguardando") : atual.itens;
  const itens = itensElegiveis.map((item) => {
    const recentes = filtrarDestinosRecentes(item.oferta, ids, registros);
    for (const destino of recentes) paresPulados.push({
      itemId: item.id,
      destinoId: destino.destinoId,
      destinoNome: destino.nome,
      enviadoEm: destino.enviadoEm
    });
    return {
      itemId: item.id,
      repetidos: recentes.map((destino) => destino.destinoId),
      permitidos: ids.filter((id) => !recentes.some((destino) => destino.destinoId === id))
    };
  });
  return { totalPares: itensElegiveis.length * ids.length, paresPulados: paresPulados.length, pares: paresPulados, itens };
}

function reservarDestinos(clienteId, listaId, destinosIds, intervaloMs, deps = {}, opcoes = {}) {
  const ids = [...new Set(lista(destinosIds).map(texto).filter(Boolean))];
  const intervalo = Number(intervaloMs);
  if (!ids.length || !Number.isInteger(intervalo) || intervalo < INTERVALO_AUTO_MINIMO_MS ||
      intervalo > INTERVALO_AUTO_MAXIMO_MS) throw erro("lista_destinos_ou_intervalo_invalidos");
  return (deps.listarDestinosManuaisV2Async || listarDestinosManuaisV2Async)(clienteId, deps).then((destinos) => {
    const mapa = new Map(destinos.map((destino) => [destino.id, destino]));
    if (ids.some((id) => mapa.get(id)?.utilizavel !== true)) throw erro("destino_indisponivel", 422);
    return comMutacaoListas(clienteId, () => atualizarLista(clienteId, listaId, (item, todas) => {
      if (item.status === "enviando" || item.inFlight) throw erro("lista_em_execucao", 409);
      if (!item.itens.length) throw erro("lista_vazia", 422);
      const agendamento = item.agendamento;
      if (opcoes.agendamentoId) {
        if (agendamento?.id !== opcoes.agendamentoId || agendamento.estado !== "agendada")
          throw erro("agendamento_alterado", 409);
        const inicio = Date.parse(agendamento.inicioEm);
        if (!Number.isFinite(inicio) || agora(deps) - inicio > toleranciaAgendamento(deps))
          throw erro("agendamento_vencido");
        if (agora(deps) < inicio) throw erro("agendamento_antecipado", 409);
      }
      if (!opcoes.agendamentoId && agendamento && opcoes.cancelarAgendamentoId !== agendamento.id)
        throw erro("lista_agendada_requer_confirmacao", 409);
      if (opcoes.cancelarAgendamentoId && agendamento?.id !== opcoes.cancelarAgendamentoId)
        throw erro("agendamento_alterado", 409);
      const conflito = todas.find((outra) => outra.id !== item.id && outra.status === "enviando" &&
        lista(outra.destinosIds).some((id) => ids.includes(id)));
      if (conflito) throw erro(`destino_em_uso_pela_lista:${conflito.nome}`, 409);
      const retomar = item.status === "pausada" && item.itens.some((i) => i.status === "aguardando");
      if (item.itens.some((i) => texto(i.motivo).startsWith("resultado_indeterminado")) && !retomar)
        throw erro("lista_resultado_indeterminado_requer_reconciliacao", 409);
      return { ...semAgendamento(item), status: "enviando", pauseRequested: false, destinosIds: ids, intervaloMs: intervalo,
        proximoEm: agora(deps), itens: retomar ? item.itens : item.itens.map((i) => ({ ...i, status: "aguardando", motivo: "" })) };
    }));
  });
}
// One persisted reservation per list. A scheduled start consumes that reservation
// in the same synchronous update that marks the list as sending.
async function agendarLista(clienteId, listaId, destinosIds, intervaloMs, inicioEm, deps = {}) {
  const ids = [...new Set(lista(destinosIds).map(texto).filter(Boolean))];
  const intervalo = Number(intervaloMs);
  const inicio = typeof inicioEm === "string" ? Date.parse(inicioEm) : NaN;
  if (!Number.isFinite(inicio) || inicio <= agora(deps) || new Date(inicio).toISOString() !== inicioEm)
    throw erro("agendamento_data_invalida");
  if (!ids.length || !Number.isInteger(intervalo) || intervalo < INTERVALO_AUTO_MINIMO_MS ||
      intervalo > INTERVALO_AUTO_MAXIMO_MS) throw erro("lista_destinos_ou_intervalo_invalidos");
  const destinos = await (deps.listarDestinosManuaisV2Async || listarDestinosManuaisV2Async)(clienteId, deps);
  if (ids.some(id => !destinos.some(destino => destino.id === id && destino.utilizavel === true)))
    throw erro("destino_indisponivel", 422);
  return comMutacaoListas(clienteId, () => atualizarLista(clienteId, listaId, item => {
    exigirParada(item);
    if (!item.itens.length) throw erro("lista_vazia", 422);
    if (item.agendamento) throw erro("lista_ja_agendada", 409);
    if (inicio <= agora(deps)) throw erro("agendamento_data_invalida");
    return { ...item, agendamento: { id: crypto.randomUUID(), estado: "agendada",
      inicioEm: new Date(inicio).toISOString(), destinosIds: ids, intervaloMs: intervalo } };
  }));
}

function cancelarAgendamento(clienteId, listaId, agendamentoId) {
  return atualizarLista(clienteId, listaId, item => {
    if (!item.agendamento || item.agendamento.id !== agendamentoId) throw erro("agendamento_alterado", 409);
    return semAgendamento(item);
  });
}

function toleranciaAgendamento(deps) {
  return Math.max(60000, Number(deps.intervalMs) || 60000) + 60000;
}

async function iniciarAgendamento(clienteId, item, deps) {
  const agendamento = item.agendamento;
  const inicio = Date.parse(agendamento.inicioEm);
  const tolerancia = toleranciaAgendamento(deps);
  if (agora(deps) < inicio) return;
  try {
    if (!Number.isFinite(inicio) || agora(deps) - inicio > tolerancia)
      throw erro("agendamento_vencido");
    const depsInicio = {
      ...deps,
      destinosPorCliente: typeof deps.getDestinosPorCliente === "function" ? deps.getDestinosPorCliente() : deps.destinosPorCliente,
      plano: typeof deps.resolverPlanoManualV2 === "function" ? deps.resolverPlanoManualV2(clienteId) : deps.plano
    };
    await reservarDestinos(clienteId, item.id, agendamento.destinosIds, agendamento.intervaloMs, depsInicio,
      { agendamentoId: agendamento.id });
  } catch (e) {
    // A cancel/replacement while validating destinations wins. No stale start.
    if (["agendamento_antecipado", "listas_em_operacao"].includes(e.codigo)) return;
    await comMutacaoListas(clienteId, () => {
      const atual = lerListas(clienteId).find(lista => lista.id === item.id);
      if (atual?.agendamento?.id !== agendamento.id || atual.agendamento.estado !== "agendada") return;
      atualizarLista(clienteId, item.id, lista => ({ ...lista, agendamento: {
        ...agendamento, estado: "pendente_confirmacao", motivo: texto(e.codigo || "agendamento_indisponivel")
      } }));
    });
  }
}

function interromperLista(clienteId, listaId, modo = "pausada") {
  if (!["pausada", "parada"].includes(modo)) throw erro("estado_lista_invalido");
  return atualizarLista(clienteId, listaId, (item) => ({ ...semAgendamento(item),
    ...(item.inFlight ? { pauseRequested: modo } : { status: modo, destinosIds: [], pauseRequested: false }) }));
}
function recuperarExecucoes(clienteId, deps = {}) {
  const listas = lerListas(clienteId);
  let alterou = false;
  for (const item of listas) {
    if (item.inFlight && !enviosEmMemoria.has(`${clienteId}:${item.id}`)) {
      const atual = item.itens.find((i) => i.id === item.inFlight.itemId);
      if (atual) { atual.status = "erro"; atual.motivo = "resultado_indeterminado_apos_restart"; }
      item.status = "pausada";
      item.destinosIds = [];
      item.inFlight = null;
      item.pauseRequested = false;
      alterou = true;
    }
    const antes = item.itens.length;
    item.itens = item.itens.filter((entrada) => !["enviado", "repetido"].includes(entrada.status) ||
      !Number.isFinite(ms(entrada.terminalEm)) || agora(deps) - ms(entrada.terminalEm) < RETENCAO_ITEM_TERMINAL_MS);
    if (item.itens.length !== antes) {
      if (!item.itens.length) delete item.agendamento;
      alterou = true;
    }
  }
  if (alterou) salvarListas(clienteId, listas);
  return listas;
}

function chaveDedupe(canonicalKey, destinoId) { return crypto.createHash("sha256").update(JSON.stringify([canonicalKey, destinoId])).digest("hex"); }
function reservarMemoria(clienteId, canonicalKey, destinosIds, attemptId, nowMs) {
  const dedupe = lerDedupe(clienteId);
  for (const [key, registro] of Object.entries(dedupe)) {
    if (key !== "clienteId" && nowMs - ms(registro?.em) >= DEDUPE_MS) delete dedupe[key];
  }
  const permitidos = [];
  const repetidos = [];
  for (const destinoId of destinosIds) {
    const key = chaveDedupe(canonicalKey, destinoId);
    if (dedupe[key]?.estado === "enviado" && nowMs - ms(dedupe[key].em) < DEDUPE_MS) repetidos.push(destinoId);
    else { permitidos.push(destinoId); dedupe[key] = { estado: "pendente", em: nowMs, attemptId }; }
  }
  salvarDedupe(clienteId, dedupe);
  return { permitidos, repetidos };
}
function concluirMemoria(clienteId, canonicalKey, attemptId, resultados, nowMs) {
  const dedupe = lerDedupe(clienteId);
  for (const resultado of lista(resultados)) {
    const key = chaveDedupe(canonicalKey, resultado.destinoId);
    if (dedupe[key]?.attemptId === attemptId && resultado.status === "enviado")
      dedupe[key] = { estado: "enviado", em: nowMs, attemptId };
  }
  salvarDedupe(clienteId, dedupe);
}
function liberarMemoriaAntesDoDispatcher(clienteId, canonicalKey, attemptId, destinosIds) {
  const dedupe = lerDedupe(clienteId);
  for (const destinoId of destinosIds) {
    const key = chaveDedupe(canonicalKey, destinoId);
    if (dedupe[key]?.attemptId === attemptId && dedupe[key]?.estado === "pendente") delete dedupe[key];
  }
  salvarDedupe(clienteId, dedupe);
}

async function processarLista(clienteId, listaId, deps = {}) {
  return comLockListas(clienteId, "processamento", () => processarListaInterna(clienteId, listaId, deps));
}
async function processarListaInterna(clienteId, listaId, deps = {}) {
  const preparado = await comMutacaoListas(clienteId, () => {
    const memoriaKey = `${clienteId}:${listaId}`;
    if (enviosEmMemoria.has(memoriaKey)) return { processado: false, motivo: "em_voo" };
    const listaAtual = lerListas(clienteId).find((item) => item.id === listaId);
    if (!listaAtual || listaAtual.status !== "enviando" || listaAtual.inFlight || agora(deps) < Number(listaAtual.proximoEm || 0))
      return { processado: false, motivo: "nao_elegivel" };
    const proximo = listaAtual.itens.find((item) => item.status === "aguardando");
    if (!proximo) {
      atualizarLista(clienteId, listaId, (item) => ({ ...item, status: "concluida", destinosIds: [] }));
      return { processado: true, motivo: "concluida" };
    }
    const attemptId = crypto.randomUUID();
    const agoraProcessamento = agora(deps);
    const recentesOficiais = destinosRecentesDaOferta(clienteId, proximo.oferta, listaAtual.destinosIds, deps);
    const idsRecentesOficiais = new Set(recentesOficiais.map((destino) => destino.destinoId));
    const livresOficiais = listaAtual.destinosIds.filter((destinoId) => !idsRecentesOficiais.has(destinoId));
    const reserva = reservarMemoria(clienteId, proximo.canonicalKey, livresOficiais, attemptId, agoraProcessamento);
    reserva.repetidos = [...new Set([...idsRecentesOficiais, ...reserva.repetidos])];
    if (!reserva.permitidos.length) {
      atualizarLista(clienteId, listaId, (item) => {
        const itens = item.itens.map((i) => i.id === proximo.id ? { ...i, status: "repetido",
          motivo: "ignorado_enviado_recentemente", repetidos: reserva.repetidos, terminalEm: agora(deps) } : i);
        const concluida = !itens.some((i) => i.status === "aguardando");
        return { ...item, status: concluida ? "concluida" : "enviando",
          destinosIds: concluida ? [] : item.destinosIds,
          proximoEm: agora(deps) + item.intervaloMs, itens };
      });
      return { processado: true, motivo: "repetido", paresPulados: reserva.repetidos.length };
    }
    enviosEmMemoria.add(memoriaKey);
    let manualId = "";
    try {
      const manual = storageManual.criarOfertaManualV2(clienteId, {
        ...proximo.oferta, origemAgendamento: "lista_v2",
        identidadeObservacaoId: proximo.oferta.identidadeObservacaoId || proximo.oferta.id
      }, { identidadeImportadorConfiavel: true });
      manualId = manual.id;
      atualizarLista(clienteId, listaId, (item) => ({ ...item, inFlight: { attemptId, itemId: proximo.id, manualId,
        destinosIds: reserva.permitidos, repetidos: reserva.repetidos, iniciadoEm: agora(deps) } }));
      return { proximo, attemptId, reserva, manualId };
    } catch (e) {
      if (!manualId) liberarMemoriaAntesDoDispatcher(clienteId, proximo.canonicalKey, attemptId, reserva.permitidos);
      enviosEmMemoria.delete(memoriaKey);
      atualizarLista(clienteId, listaId, (item) => ({ ...item, status: "pausada", destinosIds: [],
        inFlight: null, pauseRequested: false,
        itens: item.itens.map(i => i.id === proximo.id ? { ...i, status: "erro",
          motivo: manualId ? "resultado_indeterminado" : "falha_antes_do_dispatcher", manualOfferId: manualId } : i) }));
      return { processado: true, motivo: "resultado_indeterminado", erro: texto(e?.codigo || e?.message).slice(0, 120) };
    }
  });
  if (!preparado.manualId) return preparado;
  const { proximo, attemptId, reserva, manualId } = preparado;
  const memoriaKey = `${clienteId}:${listaId}`;
  try {
    const resultado = await (deps.enviarOfertaManualV2 || enviarOfertaManualV2)(
      { clienteId, ofertaId: manualId, destinosIds: reserva.permitidos }, deps);
    const fim = agora(deps);
    const resultados = lista(resultado?.resultados);
    const ignoradosConcorrencia = resultados.filter((r) =>
      texto(r?.status).toLowerCase() === "ignorado_enviado_recentemente");
    await comMutacaoListas(clienteId, () => {
      concluirMemoria(clienteId, proximo.canonicalKey, attemptId, resultados, fim);
      storageManual.atualizarMetadadosEnvioManualV2(clienteId, manualId, {
        status: resultados.some((r) => r.status === "enviado") ? "enviada" : ignoradosConcorrencia.length ? "salva" : "erro",
        enviadoEm: resultados.some((r) => r.status === "enviado") ? new Date(fim).toISOString() : "",
        envioManual: { solicitadoEm: new Date(fim).toISOString(), concluidoEm: new Date(fim).toISOString(),
          resultados, enviados: resultado?.enviados || 0, erros: resultado?.erros || 0,
          creditosDebitados: resultado?.creditosDebitados || 0 }
      });
      atualizarLista(clienteId, listaId, (item) => {
        const houveEnvio = resultados.some((r) => r.status === "enviado");
        const totalmenteIgnorado = !houveEnvio && ignoradosConcorrencia.length === reserva.permitidos.length;
        const itens = item.itens.map((i) => i.id === proximo.id ? { ...i,
          status: houveEnvio ? "enviado" : totalmenteIgnorado ? "repetido" : "erro",
          motivo: houveEnvio ? "" : totalmenteIgnorado ? "ignorado_enviado_recentemente" : "falha_no_dispatcher",
          terminalEm: fim, manualOfferId: manualId,
          repetidos: [...new Set([...reserva.repetidos, ...ignoradosConcorrencia.map((r) => r.destinoId)])] } : i);
        const concluida = !itens.some((i) => i.status === "aguardando");
        const status = item.pauseRequested || (concluida ? "concluida" : "enviando");
        return { ...item, inFlight: null, status,
          destinosIds: status === "enviando" ? item.destinosIds : [],
          pauseRequested: false, proximoEm: fim + item.intervaloMs, itens };
      });
    });
    return { processado: true, motivo: ignoradosConcorrencia.length === reserva.permitidos.length
      ? "repetido" : "despachado", resultado,
    paresPulados: reserva.repetidos.length + ignoradosConcorrencia.length };
  } catch (e) {
    await comMutacaoListas(clienteId, () => {
      // Depois da reserva ou do início do dispatcher, o resultado externo pode ser indeterminado.
      if (!manualId) liberarMemoriaAntesDoDispatcher(clienteId, proximo.canonicalKey, attemptId, reserva.permitidos);
      atualizarLista(clienteId, listaId, (item) => ({ ...item, status: "pausada", destinosIds: [],
        inFlight: null, pauseRequested: false,
        itens: item.itens.map((i) => i.id === proximo.id ? { ...i, status: "erro",
          motivo: manualId ? "resultado_indeterminado" : "falha_antes_do_dispatcher", manualOfferId: manualId } : i) }));
    });
    return { processado: true, motivo: "resultado_indeterminado", erro: texto(e?.codigo || e?.message).slice(0, 120) };
  } finally { enviosEmMemoria.delete(memoriaKey); }
}
async function processarListasCliente(clienteId, deps = {}) {
  if (!lerListas(clienteId).length) return [];
  return comLockListas(clienteId, "processamento", async () => {
    const recuperadas = await comMutacaoListas(clienteId, () => recuperarExecucoes(clienteId, deps));
    for (const item of recuperadas) {
      if (item.agendamento?.estado === "agendada") await iniciarAgendamento(clienteId, item, deps);
    }
    const listas = lerListas(clienteId).filter((item) => item.status === "enviando");
    const resultados = await Promise.allSettled(listas.map(item => processarListaInterna(clienteId, item.id, deps)));
    // Keep the processing lock until every in-flight list has settled.
    const erroLista = resultados.find(resultado => resultado.status === "rejected");
    if (erroLista) throw erroLista.reason;
    return resultados.map(resultado => resultado.value);
  });
}

module.exports = {
  ARQUIVO_LISTAS, ARQUIVO_DEDUPE, MAX_LISTAS, DEDUPE_MS,
  comMutacaoListas, lerListas, listarListas, criarLista, duplicarLista, renomearLista, excluirLista, esvaziarLista,
  adicionarItem, removerItem, reservarDestinos, agendarLista, cancelarAgendamento, interromperLista, recuperarExecucoes,
  preflightLista, processarLista, processarListasCliente, identidadeCanonica, ofertaDoAchado,
  linkAfiliadoAchado
};
