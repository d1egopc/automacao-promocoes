(function publicarLocalWorkerRunner(global) {
  "use strict";

  const INTERVAL_MINUTES = 0.5;
  const ALARM_NAME = "optimus-local-worker-poll";
  const STORAGE_KEYS = Object.freeze({
    STATE: "optimus_local_worker_task_state_v1",
    LEASE: "optimus_local_worker_task_lease_v1",
    BREADCRUMBS: "optimus_local_worker_breadcrumbs_v1"
  });
  const STAGES = Object.freeze({
    CLAIMED: "CLAIMED",
    RESOLVING_PAGE: "RESOLVING_PAGE",
    IDENTITY_IDENTIFIED: "IDENTITY_IDENTIFIED",
    IMAGE_IDENTIFIED: "IMAGE_IDENTIFIED",
    IMAGE_PROBED: "IMAGE_PROBED",
    RESULT_PENDING: "RESULT_PENDING",
    FAILURE_PENDING: "FAILURE_PENDING",
    COMPLETED: "COMPLETED"
  });
  const MAX_BREADCRUMBS = 20;
  const MAGALU_HOST = "www.magazinevoce.com.br";
  const MAGALU_IDENTITY_CAPABILITY = "magalu_identity_v1";
  const MAGALU_IDENTITY_RESULT_TTL_MS = 10 * 60 * 1000;
  const MAGALU_IDENTITY_MAX_FUTURE_SKEW_MS = 30_000;
  const MAGALU_OPPORTUNITY_CAPABILITY = "magalu_opportunity_v1";
  const ML_CAPABILITY = "ml_image_v1";
  const ML_IDENTITY_CAPABILITY = "ml_identity_v1";
  const LIVENESS = Object.freeze({
    maxNoProgressCount: 2,
    maxStageAgeMs: 75_000,
    stages: Object.freeze([
      STAGES.RESOLVING_PAGE,
      STAGES.IDENTITY_IDENTIFIED,
      STAGES.IMAGE_IDENTIFIED,
      STAGES.FAILURE_PENDING
    ])
  });
  let executando = false;
  let alarmeRegistrado = false;

  function texto(valor = "") { return String(valor ?? "").trim(); }
  function agora() { return new Date().toISOString(); }
  function timestampMs(valor) {
    const numero = Date.parse(texto(valor));
    return Number.isFinite(numero) ? numero : 0;
  }
  function emitir(nome, dados = {}) {
    try { console.info(`[${nome}]`, JSON.stringify(dados)); } catch (_) {}
  }
  function erroTexto(erro, fallback = "local_worker_falhou") {
    const bruto = texto(erro?.codigo || erro?.message || erro) || fallback;
    return bruto.replace(/[^a-zA-Z0-9_.:-]+/g, "_").slice(0, 160);
  }
  function classificarFrescorMagaluIdentity(collectedAt, agoraMs = Date.now()) {
    const collectedAtMs = Date.parse(texto(collectedAt));
    if (!Number.isFinite(collectedAtMs)) return "magalu_identity_resultado_stale_timestamp_invalido";
    if (collectedAtMs > Number(agoraMs) + MAGALU_IDENTITY_MAX_FUTURE_SKEW_MS) return "magalu_identity_resultado_stale_timestamp_futuro";
    if (Number(agoraMs) - collectedAtMs >= MAGALU_IDENTITY_RESULT_TTL_MS) return "magalu_identity_resultado_stale_timestamp_expirado";
    return "";
  }
  function motivoFrescorResultadoMagaluIdentity(erro, collectedAt) {
    const codigo = erroTexto(erro, "").toLowerCase();
    if (codigo === "magalu_identity_resultado_stale" &&
        ["timestamp_invalido", "timestamp_futuro", "timestamp_expirado"].includes(erro?.body?.submotivo)) {
      return `magalu_identity_resultado_stale_${erro.body.submotivo}`;
    }
    if (/^magalu_identity_resultado_stale_timestamp_(?:invalido|futuro|expirado)$/.test(codigo)) return codigo;
    if (codigo === "magalu_identity_resultado_stale") {
      return classificarFrescorMagaluIdentity(collectedAt) || "magalu_identity_resultado_stale_backend";
    }
    return "";
  }
  function storageLocal() { return global.chrome?.storage?.local || null; }
  function storageSession() { return global.chrome?.storage?.session || null; }
  function hrefTecnico(valor) {
    try {
      const url = new URL(texto(valor), `https://${MAGALU_HOST}`);
      return url.protocol === "https:" && url.hostname.toLowerCase() === MAGALU_HOST
        ? `${url.protocol}//${url.hostname}${url.pathname}`
        : "";
    } catch (_) { return ""; }
  }
  function urlTecnicaMagalu(valor) {
    try {
      const url = new URL(texto(valor));
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      const hostOk = host === "magazineluiza.com.br" || host.endsWith(".magazineluiza.com.br") ||
        host === "magazinevoce.com.br" || host.endsWith(".magazinevoce.com.br") ||
        host === "magalu.com" || host.endsWith(".magalu.com");
      const productId = texto(url.pathname.match(/\/p\/([^/]+)/i)?.[1]);
      if (url.protocol !== "https:" || !hostOk || url.username || url.password || url.port || url.hash ||
          !/^[a-z0-9-]{5,80}$/i.test(productId)) return "";
      const params = new URLSearchParams();
      const sellerId = texto(url.searchParams.get("seller_id"));
      if (/^[a-z0-9_-]{1,80}$/i.test(sellerId)) params.set("seller_id", sellerId);
      const variantKeys = new Set(["variantid", "variant_id", "variant", "skuid", "sku_id", "variationid", "variation_id", "variation"]);
      const variants = [...url.searchParams.entries()].filter(([key]) => variantKeys.has(key.toLowerCase())).map(([, value]) => texto(value));
      if (variants.some(value => !/^[a-z0-9_-]{1,80}$/i.test(value)) ||
          new Set(variants.map(value => value.toLowerCase())).size > 1) return "";
      if (variants.length) params.set("variantId", variants[0]);
      const query = params.toString();
      return `https://${host}${url.pathname.slice(0, 512)}${query ? `?${query}` : ""}`;
    } catch (_) { return ""; }
  }
  function hostTecnico(valor) {
    try { return new URL(texto(valor)).hostname.toLowerCase(); } catch (_) { return ""; }
  }
  async function lerChave(store, chave) {
    if (!store) return null;
    const dados = await store.get(chave);
    return dados?.[chave] || null;
  }
  async function salvarChave(store, chave, valor) {
    if (!store) throw new Error("storage_indisponivel");
    await store.set({ [chave]: valor });
    return valor;
  }
  async function removerChave(store, chave) {
    if (store) await store.remove(chave);
  }
  function tarefaPublica(task = {}) {
    return {
      id: texto(task.id),
      type: texto(task.type),
      marketplace: texto(task.marketplace),
      productId: texto(task.productId),
      sourceUrl: texto(task.sourceUrl),
      capability: texto(task.capability),
      technicalSlug: texto(task.technicalSlug),
      attempt: Number(task.attempt ?? task.attempts ?? 0),
      expiresAt: texto(task.expiresAt)
    };
  }
  function provaPublica(prova = {}) {
    const resultado = {
      origem: texto(prova.origem),
      source: texto(prova.source),
      productId: texto(prova.productId),
      skuConfirmado: prova.skuConfirmado === true,
      hrefConfirmado: prova.hrefConfirmado === true,
      hrefProduto: hrefTecnico(prova.hrefProduto || prova.href),
      hostFinal: texto(prova.hostFinal),
      imagemOficialUrl: texto(prova.imagemOficialUrl),
    };
    // Campos adicionais sÃ³ fazem parte da prova quando o resolver os produz.
    // Isso preserva o contrato/shape histÃ³rico das provas Magalu.
    if (prova.provenance !== undefined) resultado.provenance = texto(prova.provenance);
    if (prova.productIdObserved !== undefined) resultado.productIdObserved = texto(prova.productIdObserved);
    if (prova.sameProductObject !== undefined) resultado.sameProductObject = prova.sameProductObject === true;
    if (prova.finalUrl !== undefined) resultado.finalUrl = texto(prova.finalUrl);
    if (prova.checkedAt !== undefined) resultado.checkedAt = texto(prova.checkedAt);
    if (prova.origin !== undefined) resultado.origin = texto(prova.origin);
    if (prova.contentType !== undefined) resultado.contentType = texto(prova.contentType);
    if (prova.statusHttp !== undefined) resultado.statusHttp = Number(prova.statusHttp || 0) || undefined;
    if (prova.capability !== undefined) resultado.capability = texto(prova.capability);
    if (prova.contractVersion !== undefined) resultado.contractVersion = Number(prova.contractVersion || 0) || undefined;
    if (prova.expectedMlb !== undefined) resultado.expectedMlb = texto(prova.expectedMlb);
    if (prova.observedMlb !== undefined) resultado.observedMlb = texto(prova.observedMlb);
    if (prova.identidadeTipo !== undefined) resultado.identidadeTipo = texto(prova.identidadeTipo);
    if (prova.origemTitulo !== undefined) resultado.origemTitulo = texto(prova.origemTitulo);
    if (prova.origemImagem !== undefined) resultado.origemImagem = texto(prova.origemImagem);
    if (prova.canonicalUrl !== undefined) resultado.canonicalUrl = texto(prova.canonicalUrl);
    if (prova.listingId !== undefined) resultado.listingId = texto(prova.listingId);
    if (prova.catalogId !== undefined) resultado.catalogId = texto(prova.catalogId);
    if (prova.variationId !== undefined) resultado.variationId = texto(prova.variationId);
    if (prova.collectedAt !== undefined) resultado.collectedAt = texto(prova.collectedAt);
    if (prova.identityKey !== undefined) resultado.identityKey = texto(prova.identityKey);
    if (prova.observedProductId !== undefined) resultado.observedProductId = texto(prova.observedProductId);
    if (prova.redirected !== undefined) resultado.redirected = prova.redirected === true;
    if (prova.provenance === "local_worker.magalu_image_v1") {
      resultado.sha256Imagem = texto(prova.sha256Imagem);
      resultado.bytesImagem = Number(prova.bytesImagem || 0);
    }
    if (prova.pageLoaded !== undefined) resultado.pageLoaded = prova.pageLoaded === true;
    if (prova.titulo && typeof prova.titulo === "object") {
      const titulo = prova.titulo;
      const valor = texto(titulo.valor);
      const fonte = texto(titulo.fonte);
      const productId = texto(titulo.productId).toLowerCase();
      const variantId = texto(titulo.variantId);
      const canonicalUrl = urlTecnicaMagalu(titulo.canonicalUrl);
      const collectedAt = texto(titulo.collectedAt);
      const sha256 = texto(titulo.sha256).toLowerCase();
      if (valor.length >= 8 && valor.length <= 180 && ["jsonld.name", "dom_magalu_v1"].includes(fonte) &&
          /^[a-z0-9-]{5,80}$/.test(productId) && (!variantId || /^[a-z0-9_-]{1,80}$/i.test(variantId)) &&
          titulo.variantConfirmed === true && canonicalUrl && collectedAt && /^[a-f0-9]{64}$/.test(sha256)) {
        resultado.titulo = { valor, fonte, productId, identityKey: texto(titulo.identityKey), variantId,
          variantConfirmed: true, canonicalUrl, collectedAt, sha256 };
      }
    }
    if (prova.associacaoPagina && typeof prova.associacaoPagina === "object") {
      const associacao = prova.associacaoPagina;
      resultado.associacaoPagina = {
        source: texto(associacao.source),
        pageMlbu: texto(associacao.pageMlbu),
        mlb: texto(associacao.mlb),
        bookmarkItem: texto(associacao.bookmarkItem),
        trackItem: texto(associacao.trackItem),
        bookmarkPage: texto(associacao.bookmarkPage),
        trackPage: texto(associacao.trackPage)
      };
    }
    return resultado;
  }
  function resultadoOportunidadePublico(resultado = {}) {
    return {
      accessible: resultado.accessible === true,
      indicatorFound: resultado.indicatorFound === true,
      finalUrl: texto(resultado.finalUrl),
      checkedAt: texto(resultado.checkedAt)
    };
  }
  const MOTIVOS_ML_IDENTITY = new Set([
    "ml_identity_binding_conflitante", "ml_identity_binding_invalido", "ml_identity_canonical_divergente",
    "ml_identity_captcha", "ml_pdp_captcha", "ml_wall_captcha", "ml_identity_resultado_stale",
    "ml_identity_catalogo_sem_prova_anuncio", "ml_identity_catalogo_sem_titulo_oficial",
    "ml_identity_catalogo_url_invalida", "ml_identity_catalogo_vinculo_divergente",
    "ml_identity_contexto_ausente_ou_ambiguo", "ml_identity_contexto_invalido",
    "ml_identity_contexto_produto_divergente", "ml_identity_entrada_invalida",
    "ml_identity_final_url_invalida", "ml_identity_imagem_http_invalida",
    "ml_identity_product_ausente", "ml_identity_product_identificadores_conflitantes",
    "ml_identity_products_conflitantes", "ml_identity_redirect_produto_divergente",
    "ml_identity_sem_identidade_factual", "ml_identity_variacao_conflitante",
    "ml_identity_resultado_incompleto", "ml_identity_fetch_timeout", "ml_identity_fetch_sem_resposta",
    "ml_identity_resposta_leitura_falhou",
    "ml_identity_imagem_fetch_timeout", "ml_identity_imagem_fetch_sem_resposta"
  ]);
  function diagnosticoMlIdentity(erro, etapa) {
    const codigo = texto(erro?.codigo || erro?.message);
    const statusDoCodigo = /^ml_identity_http_(\d{3})$/.exec(codigo);
    const bruto = Number(erro?.statusHttp || erro?.status || statusDoCodigo?.[1] || 0);
    const statusHttp = Number.isInteger(bruto) && bruto >= 100 && bruto <= 599 ? bruto : 0;
    const etapaInferida = /(?:entrada_invalida|catalogo_url_invalida)/.test(codigo) ? "entrada_url"
      : /(?:final_url_invalida|redirect_produto_divergente|_http_|_captcha|_fetch_|resposta_leitura_falhou)/.test(codigo) ? "consulta_pdp"
      : /imagem_/.test(codigo) ? "imagem_oficial" : etapa;
    const etapaSegura = etapa === "envio_resultado" ? etapa
      : ["entrada_url", "consulta_pdp", "parser_produto", "imagem_oficial"].includes(erro?.mlIdentityStage)
        ? erro.mlIdentityStage : etapaInferida;
    const motivo = MOTIVOS_ML_IDENTITY.has(codigo) || statusDoCodigo ? codigo
      : erro?.name === "AbortError" ? (etapa === "envio_resultado" ? "ml_identity_resultado_timeout" : "ml_identity_fetch_timeout")
      : erro?.name === "SyntaxError" ? "ml_identity_parser_erro"
      : etapa === "envio_resultado" ? "ml_identity_resultado_envio_falhou"
      : "ml_identity_resolver_erro";
    return { motivo, metadata: { etapa: etapaSegura, statusHttp } };
  }
  const ML_CAPABILITIES = new Set([ML_CAPABILITY, ML_IDENTITY_CAPABILITY]);
  const ML_IDENTITY_RESULT_TTL_MS = 10 * 60 * 1000;
  const ML_IDENTITY_MAX_FUTURE_SKEW_MS = 30_000;
  function tarefaMl(task = {}) { return ML_CAPABILITIES.has(texto(task.capability)); }
  function motivoMlTerminal(task = {}, motivo = "") {
    if (!tarefaMl(task)) return false;
    return /^(?:ml_pdp_captcha|ml_identity_captcha|ml_wall_captcha|ml_image_captcha)$/.test(texto(motivo).toLowerCase());
  }
  function classificarFrescorMlIdentity(collectedAt, agoraMs = Date.now()) {
    const collectedAtMs = Date.parse(texto(collectedAt));
    if (!Number.isFinite(collectedAtMs)) return "ml_identity_resultado_stale_timestamp_invalido";
    if (collectedAtMs > Number(agoraMs) + ML_IDENTITY_MAX_FUTURE_SKEW_MS) return "ml_identity_resultado_stale_timestamp_futuro";
    if (Number(agoraMs) - collectedAtMs >= ML_IDENTITY_RESULT_TTL_MS) return "ml_identity_resultado_stale_timestamp_expirado";
    return "";
  }
  function motivoFrescorResultadoMlIdentity(erro, collectedAt) {
    const codigo = erroTexto(erro, "").toLowerCase();
    if (codigo === "ml_identity_resultado_stale" &&
        ["timestamp_invalido", "timestamp_futuro", "timestamp_expirado"].includes(erro?.body?.submotivo)) {
      return `ml_identity_resultado_stale_${erro.body.submotivo}`;
    }
    if (/^ml_identity_resultado_stale_timestamp_(?:invalido|futuro|expirado)$/.test(codigo)) return codigo;
    if (codigo === "ml_identity_resultado_stale") return classificarFrescorMlIdentity(collectedAt) || "ml_identity_resultado_stale_backend";
    return "";
  }
  function failureMetadataPublico(metadata = {}, task = {}) {
    if (!ML_CAPABILITIES.has(texto(task.capability))) return resultadoOportunidadePublico(metadata);
    const etapa = texto(metadata.etapa);
    const statusHttp = Number(metadata.statusHttp || 0);
    return {
      etapa: ["entrada_url", "consulta_pdp", "parser_produto", "imagem_oficial", "envio_resultado"].includes(etapa) ? etapa : "resolver",
      statusHttp: Number.isInteger(statusHttp) && statusHttp >= 100 && statusHttp <= 599 ? statusHttp : 0,
      ...(metadata.terminal === true ? { terminal: true, retryable: false } : {})
    };
  }
  function estadoPublico(valor = {}) {
    const agoraIso = agora();
    const causaOriginal = erroTexto(valor.originalFailureReason || (texto(valor.stage) === STAGES.FAILURE_PENDING ? valor.lastTechnicalError : ""), "");
    return {
      version: 3,
      stage: texto(valor.stage),
      task: tarefaPublica(valor.task),
      imagemOficialUrl: texto(valor.imagemOficialUrl),
      ...(valor.task?.marketplace === "magalu" && valor.task?.capability === "magalu_image_v1" && valor.imagemLocal
        ? { imagemLocal: valor.imagemLocal } : {}),
      tituloOficial: texto(valor.tituloOficial),
      identidadeValidada: valor.identidadeValidada === true,
      expectedMlb: texto(valor.expectedMlb),
      observedMlb: texto(valor.observedMlb),
      observedProductId: texto(valor.observedProductId),
      identityKey: texto(valor.identityKey),
      origemTitulo: texto(valor.origemTitulo),
      origemImagem: texto(valor.origemImagem),
      canonicalUrl: texto(valor.canonicalUrl),
      variationId: texto(valor.variationId),
      collectedAt: texto(valor.collectedAt),
      freshCaptureCount: Math.max(0, Number(valor.freshCaptureCount || 0)),
      finalUrl: texto(valor.finalUrl),
      checkedAt: texto(valor.checkedAt),
      provaTecnica: valor.provaTecnica ? provaPublica(valor.provaTecnica) : null,
      resultadoOportunidade: valor.resultadoOportunidade ? resultadoOportunidadePublico(valor.resultadoOportunidade) : null,
      failureMetadata: valor.failureMetadata ? failureMetadataPublico(valor.failureMetadata, valor.task) : null,
      ...(texto(valor.task?.capability) === ML_IDENTITY_CAPABILITY
        ? { mlIdentityResultErrors: Math.max(0, Math.min(2, Number(valor.mlIdentityResultErrors || 0))) } : {}),
      ...(tarefaMl(valor.task) && valor.failureTerminal === true ? { failureTerminal: true } : {}),
      originalFailureReason: causaOriginal,
      reportingError: erroTexto(valor.reportingError, ""),
      lastTechnicalError: causaOriginal || erroTexto(valor.lastTechnicalError, ""),
      stageEnteredAt: texto(valor.stageEnteredAt) || agoraIso,
      lastProgressAt: texto(valor.lastProgressAt) || agoraIso,
      noProgressCount: Math.max(0, Number(valor.noProgressCount || 0)),
      updatedAt: agoraIso
    };
  }
  async function lerEstado() { return lerChave(storageLocal(), STORAGE_KEYS.STATE); }
  async function salvarEstado(valor) { return salvarChave(storageLocal(), STORAGE_KEYS.STATE, estadoPublico(valor)); }
  async function lerLease() { return lerChave(storageSession(), STORAGE_KEYS.LEASE); }
  async function salvarLease(task) {
    return salvarChave(storageSession(), STORAGE_KEYS.LEASE, { taskId: texto(task.id), leaseToken: texto(task.leaseToken) });
  }
  async function registrarBreadcrumb(stage, task, detalhes = {}) {
    const store = storageLocal();
    if (!store) return;
    const existentes = await lerChave(store, STORAGE_KEYS.BREADCRUMBS);
    const seguro = {
      at: agora(),
      stage: texto(stage),
      taskId: texto(task?.id),
      productId: texto(task?.productId),
      attempt: Number(task?.attempt ?? task?.attempts ?? 0),
      motivo: erroTexto(detalhes.motivo, "").slice(0, 120),
      status: Number(detalhes.status || 0) || undefined,
      skuConfirmado: detalhes.skuConfirmado === true || undefined,
      hrefConfirmado: detalhes.hrefConfirmado === true || undefined,
      hostImagem: texto(detalhes.hostImagem) || undefined,
      taskStage: texto(detalhes.taskStage) || undefined,
      noProgressCount: Number.isFinite(Number(detalhes.noProgressCount)) ? Math.max(0, Number(detalhes.noProgressCount)) : undefined,
      stageAgeMs: Number.isFinite(Number(detalhes.stageAgeMs)) ? Math.max(0, Number(detalhes.stageAgeMs)) : undefined,
      originalFailureReason: erroTexto(detalhes.originalFailureReason, "").slice(0, 120) || undefined,
      reportingError: erroTexto(detalhes.reportingError, "").slice(0, 120) || undefined
    };
    const lista = [...(Array.isArray(existentes) ? existentes : []), seguro].slice(-MAX_BREADCRUMBS);
    await salvarChave(store, STORAGE_KEYS.BREADCRUMBS, lista);
  }
  async function limparEstado(opcoes = {}) {
    await removerChave(storageLocal(), STORAGE_KEYS.STATE);
    await removerChave(storageSession(), STORAGE_KEYS.LEASE);
    if (opcoes.limparBreadcrumbs === true) await removerChave(storageLocal(), STORAGE_KEYS.BREADCRUMBS);
  }
  function erroAmbiguo(erro) {
    const codigo = erroTexto(erro, "").toLowerCase();
    const status = Number(erro?.status || 0);
    return erro?.name === "AbortError" || status === 429 || status >= 500 || /timeout|network|failed.?to.?fetch|load.?failed/.test(codigo);
  }
  function leaseInvalido(erro) {
    const codigo = erroTexto(erro, "").toLowerCase();
    return erro?.status === 409 || /lease_invalido|lease_expirado/.test(codigo);
  }
  function autenticacaoWorkerInvalida(erro) {
    const codigo = erroTexto(erro, "").toLowerCase();
    return erro?.status === 401 || /worker_nao_autenticado|token_worker_invalido/.test(codigo);
  }
  function taskCompleta(task) {
    if (!task || !texto(task.id) || !texto(task.type) || !texto(task.productId)) return false;
    const capability = texto(task.capability);
    if (texto(task.marketplace) === "mercadolivre" && capability === ML_CAPABILITY) {
      return texto(task.type) === "imagem_oficial" && Boolean(texto(task.sourceUrl)) && /^MLB\d+$/i.test(texto(task.productId));
    }
    if (texto(task.marketplace) === "mercadolivre" && capability === ML_IDENTITY_CAPABILITY) {
      return texto(task.type) === "identidade_oficial" && Boolean(texto(task.sourceUrl)) && /^MLB\d+$/i.test(texto(task.productId));
    }
    if (texto(task.marketplace) !== "magalu") return false;
    if (capability === MAGALU_IDENTITY_CAPABILITY) {
      return texto(task.type) === "identidade_oficial" &&
        /^url_[a-f0-9]{32}$/.test(texto(task.productId)) &&
        Boolean(global.OptimusMagaluIdentityResolver?.sourceUrlSegura?.(task.sourceUrl));
    }
    if (capability === MAGALU_OPPORTUNITY_CAPABILITY) {
      return texto(task.type) === "oportunidade_oficial" && texto(task.sourceUrl) === global.OptimusMagaluOpportunityResolver?.URL_OFICIAL;
    }
    return capability === global.OptimusLocalWorkerClient?.CAPABILITY && Boolean(texto(task.technicalSlug));
  }
  function taskComLease(estado, lease) {
    if (!estado?.task || !lease || texto(estado.task.id) !== texto(lease.taskId) || !texto(lease.leaseToken)) return null;
    return { ...estado.task, leaseToken: texto(lease.leaseToken) };
  }
  function taskParaResultado(estado, lease) {
    if (!estado?.task) return null;
    const leaseToken = lease && texto(estado.task.id) === texto(lease.taskId) ? texto(lease.leaseToken) : "";
    return { ...estado.task, leaseToken };
  }
  function livenessAplicavel(stage) {
    return LIVENESS.stages.includes(texto(stage));
  }
  function resumoLiveness(estado = {}, agoraMs = Date.now()) {
    const inicio = timestampMs(estado.stageEnteredAt) || timestampMs(estado.lastProgressAt) || agoraMs;
    return {
      noProgressCount: Math.max(0, Number(estado.noProgressCount || 0)),
      stageAgeMs: Math.max(0, agoraMs - inicio)
    };
  }
  function livenessEsgotado(estado = {}, agoraMs = Date.now()) {
    if (!livenessAplicavel(estado.stage)) return false;
    const resumo = resumoLiveness(estado, agoraMs);
    return resumo.noProgressCount >= LIVENESS.maxNoProgressCount || resumo.stageAgeMs >= LIVENESS.maxStageAgeMs;
  }
  async function relinquishSeEsgotado(estado, task) {
    if (!livenessEsgotado(estado)) return false;
    const resumo = resumoLiveness(estado);
    await registrarBreadcrumb("LIVENESS_EXHAUSTED", task, {
      motivo: "liveness_exhausted",
      taskStage: estado.stage,
      originalFailureReason: estado.originalFailureReason,
      reportingError: estado.reportingError,
      ...resumo
    });
    await limparEstado();
    return true;
  }
  async function registrarSemProgresso(estado, task) {
    const atual = estado || {};
    const proximo = await salvarEstado({
      ...atual,
      task: atual.task || task,
      noProgressCount: Math.max(0, Number(atual.noProgressCount || 0)) + 1
    });
    return proximo;
  }
  async function validarLease(task, estado) {
    if (await relinquishSeEsgotado(estado, task)) return false;
    if (tarefaMl(task) && Number.isFinite(Date.parse(texto(task.expiresAt))) && Date.parse(texto(task.expiresAt)) <= Date.now()) {
      await registrarBreadcrumb("TASK_EXPIRED", task, { motivo: "task_expirada", taskStage: estado?.stage });
      await limparEstado();
      return false;
    }
    try {
      await registrarBreadcrumb("HEARTBEAT_START", task, { taskStage: estado?.stage });
      const resposta = await global.OptimusLocalWorkerClient.heartbeat(task.id, task.leaseToken);
      if (!resposta || resposta.ok === false) throw new Error(texto(resposta?.motivo) || "lease_invalido");
      await registrarBreadcrumb("HEARTBEAT_OK", task, { taskStage: estado?.stage });
      return true;
    } catch (erro) {
      if (leaseInvalido(erro)) {
        await registrarBreadcrumb("LEASE_INVALID", task, { motivo: "lease_invalido", status: erro?.status, taskStage: estado?.stage });
        await limparEstado();
        return false;
      }
      await registrarBreadcrumb("HEARTBEAT_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: estado?.stage });
      if (erroAmbiguo(erro)) {
        await registrarSemProgresso(estado, task);
        return false;
      }
      throw erro;
    }
  }
  async function prepararRecapturaMagaluIdentity(estado, task, motivo) {
    if (Number(estado?.freshCaptureCount || 0) >= 1) {
      await registrarBreadcrumb("MAGALU_IDENTITY_RESULT_REFRESH_LIMIT", task, { motivo, taskStage: estado?.stage });
      return null;
    }
    if (!await validarLease(task, estado)) return false;
    const identidadeLimpa = {
      identityKey: "",
      observedProductId: "",
      identidadeValidada: false,
      finalUrl: "",
      canonicalUrl: "",
      collectedAt: "",
      provaTecnica: null,
      freshCaptureCount: Number(estado?.freshCaptureCount || 0) + 1
    };
    await registrarBreadcrumb("MAGALU_IDENTITY_RESULT_REFRESH", task, { motivo, taskStage: estado?.stage });
    return marcarStage(estado, STAGES.RESOLVING_PAGE, identidadeLimpa, { motivo });
  }
  async function prepararRecapturaMercadoLivreIdentity(estado, task, motivo) {
    if (Number(estado?.freshCaptureCount || 0) >= 1) {
      await registrarBreadcrumb("ML_IDENTITY_RESULT_REFRESH_LIMIT", task, { motivo, taskStage: estado?.stage });
      return null;
    }
    if (!await validarLease(task, estado)) return false;
    const identidadeLimpa = {
      tituloOficial: "",
      imagemOficialUrl: "",
      identidadeValidada: false,
      expectedMlb: "",
      observedMlb: "",
      origemTitulo: "",
      origemImagem: "",
      finalUrl: "",
      canonicalUrl: "",
      variationId: "",
      collectedAt: "",
      provaTecnica: null,
      freshCaptureCount: Number(estado?.freshCaptureCount || 0) + 1,
      mlIdentityResultErrors: 0,
      failureTerminal: false,
      failureMetadata: null,
      originalFailureReason: "",
      lastTechnicalError: "",
      reportingError: ""
    };
    await registrarBreadcrumb("ML_IDENTITY_RESULT_REFRESH", task, { motivo, taskStage: estado?.stage });
    return marcarStage(estado, STAGES.RESOLVING_PAGE, identidadeLimpa, { motivo });
  }
  async function marcarStage(estado, stage, extras = {}, opcoes = {}) {
    const mudou = texto(estado?.stage) !== texto(stage);
    const progressoEm = agora();
    const proximo = await salvarEstado({
      ...estado,
      ...extras,
      stage,
      stageEnteredAt: mudou ? progressoEm : estado?.stageEnteredAt,
      lastProgressAt: mudou ? progressoEm : estado?.lastProgressAt,
      noProgressCount: mudou ? 0 : estado?.noProgressCount
    });
    if (mudou || opcoes.registrarMesmoStage === true) {
      await registrarBreadcrumb(stage, proximo.task, {
        motivo: opcoes.motivo,
        skuConfirmado: proximo.provaTecnica?.skuConfirmado,
        hrefConfirmado: proximo.provaTecnica?.hrefConfirmado,
        hostImagem: proximo.provaTecnica?.hostFinal,
        taskStage: stage,
        noProgressCount: proximo.noProgressCount,
        originalFailureReason: proximo.originalFailureReason,
        reportingError: proximo.reportingError
      });
    }
    return proximo;
  }
  async function enviarFailure(estado, task) {
    if (!await validarLease(task, estado)) return null;
    const originalFailureReason = erroTexto(estado.originalFailureReason || estado.lastTechnicalError);
    emitir("LOCAL-WORKER-FAILURE", { taskId: texto(task.id), productId: texto(task.productId), motivo: originalFailureReason });
    await registrarBreadcrumb("FAILURE_SEND", task, { motivo: originalFailureReason, originalFailureReason, reportingError: estado.reportingError, taskStage: estado.stage });
    try {
      const metadata = estado.failureMetadata ? failureMetadataPublico(estado.failureMetadata, task) : {};
      if (estado.failureTerminal === true) {
        metadata.terminal = true;
        metadata.retryable = false;
      }
      const resposta = await global.OptimusLocalWorkerClient.failure(task, {
        leaseToken: task.leaseToken,
        motivo: originalFailureReason.slice(0, 120),
        ...(Object.keys(metadata).length ? { metadata } : {})
      });
      if (!resposta || resposta.ok === false) throw new Error(texto(resposta?.motivo) || "failure_rejeitado");
      await registrarBreadcrumb("FAILURE_OK", task, { motivo: originalFailureReason, originalFailureReason, taskStage: estado.stage });
      await limparEstado();
      return resposta;
    } catch (erro) {
      if (leaseInvalido(erro)) {
        await registrarBreadcrumb("LEASE_INVALID", task, { motivo: "lease_invalido", status: erro?.status, taskStage: estado.stage });
        await limparEstado();
        return null;
      }
      if (autenticacaoWorkerInvalida(erro)) throw erro;
      const reportingError = texto(task.capability) === ML_IDENTITY_CAPABILITY
        ? `ml_identity_failure_post_${Number(erro?.status) || 0}` : erroTexto(erro);
      await registrarBreadcrumb("FAILURE_ERROR", task, { motivo: reportingError, originalFailureReason, reportingError, status: erro?.status, taskStage: estado.stage });
      await registrarSemProgresso({ ...estado, originalFailureReason, lastTechnicalError: originalFailureReason, reportingError }, task);
      return null;
    }
  }
  async function continuarOportunidade(estado, task) {
    let atual = estado;
    while (atual) {
      if (atual.stage === STAGES.CLAIMED) {
        atual = await marcarStage(atual, STAGES.RESOLVING_PAGE);
        continue;
      }
      if (atual.stage === STAGES.RESOLVING_PAGE) {
        if (!await validarLease(task, atual)) return;
        await registrarBreadcrumb("OPPORTUNITY_CHECK_START", task, { taskStage: atual.stage });
        const resultado = await global.OptimusMagaluOpportunityResolver.verificar({ sourceUrl: task.sourceUrl });
        if (resultado?.accessible !== true) {
          const motivo = erroTexto(resultado?.reason || "magalu_oportunidade_fonte_indisponivel");
          await registrarBreadcrumb("OPPORTUNITY_CHECK_UNAVAILABLE", task, { motivo, taskStage: atual.stage });
          const falha = await marcarStage(atual, STAGES.FAILURE_PENDING, {
            originalFailureReason: motivo,
            reportingError: "",
            lastTechnicalError: motivo,
            failureMetadata: resultadoOportunidadePublico(resultado)
          }, { motivo });
          await enviarFailure(falha, task);
          return;
        }
        await registrarBreadcrumb("OPPORTUNITY_CHECK_OK", task, { taskStage: atual.stage });
        atual = await marcarStage(atual, STAGES.RESULT_PENDING, { resultadoOportunidade: resultadoOportunidadePublico(resultado) });
        continue;
      }
      if (atual.stage === STAGES.RESULT_PENDING) {
        await registrarBreadcrumb("RESULT_SEND", task, { taskStage: atual.stage });
        const resultado = atual.resultadoOportunidade;
        try {
          const resposta = await global.OptimusLocalWorkerClient.result(task, {
            leaseToken: task.leaseToken,
            capability: MAGALU_OPPORTUNITY_CAPABILITY,
            accessible: resultado?.accessible === true,
            indicatorFound: resultado?.indicatorFound === true,
            finalUrl: texto(resultado?.finalUrl),
            checkedAt: texto(resultado?.checkedAt)
          });
          if (!resposta || resposta.ok === false) throw new Error(texto(resposta?.motivo) || "result_rejeitado");
          await registrarBreadcrumb("RESULT_OK", task, { taskStage: atual.stage });
          atual = await marcarStage(atual, STAGES.COMPLETED);
          await limparEstado();
          return;
        } catch (erro) {
          await registrarBreadcrumb("RESULT_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: atual.stage });
          if (erroAmbiguo(erro)) return;
          throw erro;
        }
      }
      if (atual.stage === STAGES.FAILURE_PENDING) {
        await enviarFailure(atual, task);
        return;
      }
      if (atual.stage === STAGES.COMPLETED) {
        await limparEstado();
        return;
      }
      throw new Error("local_worker_stage_invalido");
    }
  }
  async function continuarMercadoLivre(estado, task) {
    let atual = estado;
    while (atual) {
      if (atual.stage === STAGES.CLAIMED) {
        atual = await marcarStage(atual, STAGES.RESOLVING_PAGE);
        continue;
      }
      if (atual.stage === STAGES.RESOLVING_PAGE) {
        if (!await validarLease(task, atual)) return;
        await registrarBreadcrumb("ML_IDENTIFY_START", task, { taskStage: atual.stage });
        try {
          const resolvido = await global.OptimusMercadoLivreLocalResolver.resolver({ productId: task.productId, sourceUrl: task.sourceUrl });
          if (!resolvido?.imagemOficialUrl || !resolvido?.provaTecnica) throw new Error("ml_resultado_incompleto");
          await registrarBreadcrumb("ML_IDENTIFY_OK", task, { taskStage: atual.stage, hostImagem: hostTecnico(resolvido.imagemOficialUrl) });
          atual = await marcarStage(atual, STAGES.IMAGE_IDENTIFIED, {
            imagemOficialUrl: resolvido.imagemOficialUrl,
            finalUrl: resolvido.finalUrl,
            checkedAt: resolvido.checkedAt,
            provaTecnica: resolvido.provaTecnica
          });
          continue;
        } catch (erro) {
          const motivo = erroTexto(erro);
          if (motivoMlTerminal(task, motivo)) {
            const statusHttp = Number(erro?.statusHttp || erro?.status || 0);
            const falha = await marcarStage(atual, STAGES.FAILURE_PENDING, {
              originalFailureReason: motivo,
              lastTechnicalError: motivo,
              failureMetadata: { etapa: "consulta_pdp", statusHttp },
              failureTerminal: true,
              reportingError: ""
            }, { motivo });
            await registrarBreadcrumb("ML_IDENTIFY_ERROR", task, { motivo, status: statusHttp, taskStage: atual.stage });
            await enviarFailure(falha, task);
            return;
          }
          await registrarBreadcrumb("ML_IDENTIFY_ERROR", task, { motivo, status: erro?.status, taskStage: atual.stage });
          if (erroAmbiguo(erro)) { await registrarSemProgresso(atual, task); return; }
          throw erro;
        }
      }
      if (atual.stage === STAGES.IMAGE_IDENTIFIED) {
        if (!await validarLease(task, atual)) return;
        await registrarBreadcrumb("ML_PROBE_OK", task, { taskStage: atual.stage, hostImagem: hostTecnico(atual.imagemOficialUrl) });
        atual = await marcarStage(atual, STAGES.IMAGE_PROBED);
        continue;
      }
      if (atual.stage === STAGES.IMAGE_PROBED) {
        atual = await marcarStage(atual, STAGES.RESULT_PENDING);
        continue;
      }
      if (atual.stage === STAGES.RESULT_PENDING) {
        emitir("LOCAL-WORKER-ML-RESULT-ENVIO", { taskId: texto(task.id), productId: texto(task.productId) });
        try {
          const resposta = await global.OptimusLocalWorkerClient.result(task, {
            leaseToken: task.leaseToken,
            capability: ML_CAPABILITY,
            marketplace: "mercadolivre",
            productId: task.productId,
            imagemOficialUrl: atual.imagemOficialUrl,
            finalUrl: atual.finalUrl,
            checkedAt: atual.checkedAt,
            provaTecnica: atual.provaTecnica
          });
          if (!resposta || resposta.ok === false) throw new Error(texto(resposta?.motivo) || "result_rejeitado");
          await registrarBreadcrumb("ML_RESULT_OK", task, { taskStage: atual.stage, hostImagem: hostTecnico(atual.imagemOficialUrl) });
          atual = await marcarStage(atual, STAGES.COMPLETED);
          await limparEstado();
          return;
        } catch (erro) {
          await registrarBreadcrumb("ML_RESULT_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: atual.stage });
          if (erroAmbiguo(erro)) return;
          throw erro;
        }
      }
      if (atual.stage === STAGES.FAILURE_PENDING) { await enviarFailure(atual, task); return; }
      if (atual.stage === STAGES.COMPLETED) { await limparEstado(); return; }
      throw new Error("local_worker_stage_invalido");
    }
  }
  async function continuarMercadoLivreIdentidade(estado, task) {
    let atual = estado;
    while (atual) {
      if (atual.stage === STAGES.CLAIMED) {
        atual = await marcarStage(atual, STAGES.RESOLVING_PAGE);
        continue;
      }
      if (atual.stage === STAGES.RESOLVING_PAGE) {
        if (!await validarLease(task, atual)) return;
        await registrarBreadcrumb("ML_IDENTITY_START", task, { taskStage: atual.stage });
        try {
          const resolvido = await global.OptimusMercadoLivreIdentityResolver.resolver({ productId: task.productId, sourceUrl: task.sourceUrl });
          if (resolvido?.identidadeValidada !== true || !resolvido?.provaTecnica) throw new Error("ml_identity_resultado_incompleto");
          atual = await marcarStage(atual, STAGES.IDENTITY_IDENTIFIED, {
            tituloOficial: resolvido.tituloOficial,
            imagemOficialUrl: resolvido.imagemOficial,
            identidadeValidada: true,
            expectedMlb: resolvido.expectedMlb,
            observedMlb: resolvido.observedMlb,
            origemTitulo: resolvido.origemTitulo,
            origemImagem: resolvido.origemImagem,
            finalUrl: resolvido.finalUrl,
            canonicalUrl: resolvido.canonicalUrl,
            variationId: resolvido.variationId,
            collectedAt: resolvido.collectedAt,
            provaTecnica: resolvido.provaTecnica
          });
          continue;
        } catch (erro) {
          const diagnostico = diagnosticoMlIdentity(erro, erro?.mlIdentityStage || "parser_produto");
          await registrarBreadcrumb("ML_IDENTITY_ERROR", task, { motivo: diagnostico.motivo, status: diagnostico.metadata.statusHttp, taskStage: diagnostico.metadata.etapa });
          atual = await marcarStage(atual, STAGES.FAILURE_PENDING, {
            originalFailureReason: diagnostico.motivo, lastTechnicalError: diagnostico.motivo,
            failureMetadata: diagnostico.metadata,
            failureTerminal: motivoMlTerminal(task, diagnostico.motivo),
            reportingError: ""
          }, { motivo: diagnostico.motivo });
          await enviarFailure(atual, task);
          return;
        }
      }
      if (atual.stage === STAGES.IDENTITY_IDENTIFIED) {
        atual = await marcarStage(atual, STAGES.RESULT_PENDING);
        continue;
      }
      if (atual.stage === STAGES.RESULT_PENDING) {
        const frescorLocal = classificarFrescorMlIdentity(atual.collectedAt);
        if (frescorLocal) {
          const recapturada = await prepararRecapturaMercadoLivreIdentity(atual, task, frescorLocal);
          if (recapturada === false) return;
          if (recapturada) { atual = recapturada; continue; }
          const falha = await marcarStage(atual, STAGES.FAILURE_PENDING, {
            originalFailureReason: frescorLocal,
            lastTechnicalError: frescorLocal,
            failureMetadata: { etapa: "envio_resultado", statusHttp: 422 },
            failureTerminal: true,
            reportingError: ""
          }, { motivo: frescorLocal });
          await enviarFailure(falha, task);
          return;
        }
        emitir("LOCAL-WORKER-ML-IDENTITY-RESULT-ENVIO", { taskId: texto(task.id), productId: texto(task.productId) });
        try {
          const resposta = await global.OptimusLocalWorkerClient.result(task, {
            leaseToken: task.leaseToken,
            capability: ML_IDENTITY_CAPABILITY,
            marketplace: "mercadolivre",
            productId: task.productId,
            expectedMlb: atual.expectedMlb,
            observedMlb: atual.observedMlb,
            identidadeValidada: atual.identidadeValidada === true,
            tituloOficial: atual.tituloOficial,
            imagemOficial: atual.imagemOficialUrl,
            origemTitulo: atual.origemTitulo,
            origemImagem: atual.origemImagem,
            finalUrl: atual.finalUrl,
            canonicalUrl: atual.canonicalUrl,
            variationId: atual.variationId,
            collectedAt: atual.collectedAt,
            provaTecnica: atual.provaTecnica
          });
          if (!resposta || resposta.ok === false) throw new Error(texto(resposta?.motivo) || "result_rejeitado");
          await registrarBreadcrumb("ML_IDENTITY_RESULT_OK", task, { taskStage: atual.stage });
          atual = await marcarStage(atual, STAGES.COMPLETED);
          await limparEstado();
          return;
        } catch (erro) {
          if (leaseInvalido(erro) || autenticacaoWorkerInvalida(erro)) throw erro;
          const diagnostico = diagnosticoMlIdentity(erro, "envio_resultado");
          await registrarBreadcrumb("ML_IDENTITY_RESULT_ERROR", task, { motivo: diagnostico.motivo, status: diagnostico.metadata.statusHttp, taskStage: atual.stage });
          const motivoFrescor = motivoFrescorResultadoMlIdentity(erro, atual.collectedAt);
          if (motivoFrescor) {
            const recapturada = await prepararRecapturaMercadoLivreIdentity(atual, task, motivoFrescor);
            if (recapturada === false) return;
            if (recapturada) { atual = recapturada; continue; }
            const falha = await marcarStage(atual, STAGES.FAILURE_PENDING, {
              originalFailureReason: motivoFrescor,
              lastTechnicalError: motivoFrescor,
              failureMetadata: { etapa: "envio_resultado", statusHttp: diagnostico.metadata.statusHttp || 422 },
              failureTerminal: true,
              reportingError: ""
            }, { motivo: motivoFrescor });
            await enviarFailure(falha, task);
            return;
          }
          if (erroAmbiguo(erro) && Number(atual.mlIdentityResultErrors || 0) < 1) {
            await salvarEstado({ ...atual, mlIdentityResultErrors: 1, lastTechnicalError: diagnostico.motivo });
            return;
          }
          atual = await marcarStage(atual, STAGES.FAILURE_PENDING, {
            originalFailureReason: diagnostico.motivo, lastTechnicalError: diagnostico.motivo,
            failureMetadata: diagnostico.metadata,
            failureTerminal: motivoMlTerminal(task, diagnostico.motivo),
            reportingError: ""
          }, { motivo: diagnostico.motivo });
          await enviarFailure(atual, task);
          return;
        }
      }
      if (atual.stage === STAGES.FAILURE_PENDING) { await enviarFailure(atual, task); return; }
      if (atual.stage === STAGES.COMPLETED) { await limparEstado(); return; }
      throw new Error("local_worker_stage_invalido");
    }
  }

  async function continuarMagaluIdentidade(estado, task) {
    let atual = estado;
    while (atual) {
      if (atual.stage === STAGES.CLAIMED) {
        atual = await marcarStage(atual, STAGES.RESOLVING_PAGE);
        continue;
      }
      if (atual.stage === STAGES.RESOLVING_PAGE) {
        if (!await validarLease(task, atual)) return;
        await registrarBreadcrumb("MAGALU_IDENTITY_START", task, { taskStage: atual.stage });
        try {
          const resolvido = await global.OptimusMagaluIdentityResolver.resolver({ sourceUrl: task.sourceUrl, identityKey: task.productId });
          if (resolvido?.identidadeValidada !== true || !resolvido?.observedProductId || !resolvido?.provaTecnica) {
            throw new Error("magalu_identity_resultado_incompleto");
          }
          atual = await marcarStage(atual, STAGES.IDENTITY_IDENTIFIED, {
            identityKey: resolvido.identityKey,
            observedProductId: resolvido.observedProductId,
            identidadeValidada: true,
            finalUrl: resolvido.finalUrl,
            canonicalUrl: resolvido.canonicalUrl,
            collectedAt: resolvido.collectedAt,
            provaTecnica: resolvido.provaTecnica
          });
          continue;
        } catch (erro) {
          await registrarBreadcrumb("MAGALU_IDENTITY_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: atual.stage });
          if (erroAmbiguo(erro)) { await registrarSemProgresso(atual, task); return; }
          throw erro;
        }
      }
      if (atual.stage === STAGES.IDENTITY_IDENTIFIED) {
        atual = await marcarStage(atual, STAGES.RESULT_PENDING);
        continue;
      }
      if (atual.stage === STAGES.RESULT_PENDING) {
        const frescorLocal = classificarFrescorMagaluIdentity(atual.collectedAt);
        if (frescorLocal) {
          const recapturada = await prepararRecapturaMagaluIdentity(atual, task, frescorLocal);
          if (recapturada === false) return;
          if (recapturada) { atual = recapturada; continue; }
          throw new Error(frescorLocal);
        }
        try {
          const resposta = await global.OptimusLocalWorkerClient.result(task, {
            leaseToken: task.leaseToken,
            capability: MAGALU_IDENTITY_CAPABILITY,
            marketplace: "magalu",
            identityKey: atual.identityKey,
            sourceUrl: task.sourceUrl,
            observedProductId: atual.observedProductId,
            identidadeValidada: atual.identidadeValidada === true,
            finalUrl: atual.finalUrl,
            canonicalUrl: atual.canonicalUrl,
            collectedAt: atual.collectedAt,
            provaTecnica: atual.provaTecnica
          });
          if (!resposta || resposta.ok === false) throw new Error(texto(resposta?.motivo) || "result_rejeitado");
          await registrarBreadcrumb("MAGALU_IDENTITY_RESULT_OK", task, { taskStage: atual.stage });
          atual = await marcarStage(atual, STAGES.COMPLETED);
          await limparEstado();
          return;
        } catch (erro) {
          await registrarBreadcrumb("MAGALU_IDENTITY_RESULT_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: atual.stage });
          const motivoFrescor = motivoFrescorResultadoMagaluIdentity(erro, atual.collectedAt);
          if (motivoFrescor) {
            const recapturada = await prepararRecapturaMagaluIdentity(atual, task, motivoFrescor);
            if (recapturada === false) return;
            if (recapturada) { atual = recapturada; continue; }
            throw new Error(motivoFrescor);
          }
          if (erroAmbiguo(erro)) return;
          throw erro;
        }
      }
      if (atual.stage === STAGES.FAILURE_PENDING) { await enviarFailure(atual, task); return; }
      if (atual.stage === STAGES.COMPLETED) { await limparEstado(); return; }
      throw new Error("local_worker_stage_invalido");
    }
  }
  async function continuar(estado, task) {
    if (texto(task?.capability) === MAGALU_IDENTITY_CAPABILITY) return continuarMagaluIdentidade(estado, task);
    if (texto(task?.capability) === ML_IDENTITY_CAPABILITY) return continuarMercadoLivreIdentidade(estado, task);
    if (texto(task?.capability) === ML_CAPABILITY) return continuarMercadoLivre(estado, task);
    if (texto(task?.capability) === MAGALU_OPPORTUNITY_CAPABILITY) return continuarOportunidade(estado, task);
    let atual = estado;
    while (atual) {
      if (atual.stage === STAGES.CLAIMED) {
        atual = await marcarStage(atual, STAGES.RESOLVING_PAGE);
        continue;
      }
      if (atual.stage === STAGES.RESOLVING_PAGE) {
        if (!await validarLease(task, atual)) return;
        await registrarBreadcrumb("IDENTIFY_START", task, { taskStage: atual.stage });
        let identificado;
        try {
          identificado = await global.OptimusMagaluLocalResolver.identificar({ productId: task.productId, slugWorkspace: task.technicalSlug });
          if (!identificado?.imagemOficialUrl || !identificado?.provaTecnica) throw new Error("magalu_resultado_incompleto");
          await registrarBreadcrumb("IDENTIFY_OK", task, {
            taskStage: atual.stage,
            skuConfirmado: identificado.provaTecnica.skuConfirmado,
            hrefConfirmado: identificado.provaTecnica.hrefConfirmado,
            hostImagem: identificado.provaTecnica.hostFinal
          });
        } catch (erro) {
          await registrarBreadcrumb("IDENTIFY_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: atual.stage });
          if (erroAmbiguo(erro)) {
            await registrarSemProgresso(atual, task);
            return;
          }
          throw erro;
        }
        atual = await marcarStage(atual, STAGES.IMAGE_IDENTIFIED, { imagemOficialUrl: identificado.imagemOficialUrl, provaTecnica: identificado.provaTecnica });
        continue;
      }
      if (atual.stage === STAGES.IMAGE_IDENTIFIED) {
        if (!await validarLease(task, atual)) return;
        const provaTecnica = atual.provaTecnica;
        await registrarBreadcrumb("PROBE_START", task, {
          taskStage: atual.stage,
          skuConfirmado: provaTecnica?.skuConfirmado,
          hrefConfirmado: provaTecnica?.hrefConfirmado,
          hostImagem: hostTecnico(atual.imagemOficialUrl)
        });
        let provado;
        try {
          provado = await global.OptimusMagaluLocalResolver.provarImagem({ productId: task.productId, imagemOficialUrl: atual.imagemOficialUrl, provaTecnica });
          if (!provado?.imagemOficialUrl || !provado?.provaTecnica) throw new Error("magalu_resultado_incompleto");
          await registrarBreadcrumb("PROBE_OK", task, {
            taskStage: atual.stage,
            skuConfirmado: provado.provaTecnica.skuConfirmado,
            hrefConfirmado: provado.provaTecnica.hrefConfirmado,
            hostImagem: provado.provaTecnica.hostFinal
          });
        } catch (erro) {
          await registrarBreadcrumb("PROBE_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: atual.stage });
          if (erroAmbiguo(erro)) {
            await registrarSemProgresso(atual, task);
            return;
          }
          throw erro;
        }
        atual = await marcarStage(atual, STAGES.IMAGE_PROBED, { imagemOficialUrl: provado.imagemOficialUrl, provaTecnica: provado.provaTecnica,
          ...(provado.imagemLocal ? { imagemLocal: provado.imagemLocal } : {}) });
        emitir("LOCAL-WORKER-MAGALU-RESOLVIDA", { taskId: texto(task.id), productId: texto(task.productId), skuConfirmado: provado.provaTecnica.skuConfirmado === true, hrefConfirmado: provado.provaTecnica.hrefConfirmado === true, origem: texto(provado.provaTecnica.origem || provado.provaTecnica.source) });
        continue;
      }
      if (atual.stage === STAGES.IMAGE_PROBED) {
        atual = await marcarStage(atual, STAGES.RESULT_PENDING);
        continue;
      }
      if (atual.stage === STAGES.RESULT_PENDING) {
        await registrarBreadcrumb("RESULT_SEND", task, { taskStage: atual.stage });
        emitir("LOCAL-WORKER-RESULT-ENVIO", { taskId: texto(task.id), productId: texto(task.productId) });
        try {
          const resposta = await global.OptimusLocalWorkerClient.result(task, { leaseToken: task.leaseToken, marketplace: "magalu", productId: task.productId, imagemOficialUrl: atual.imagemOficialUrl, provaTecnica: atual.provaTecnica,
            ...(atual.imagemLocal ? { imagemLocal: atual.imagemLocal } : {}) });
          if (!resposta || resposta.ok === false) throw new Error(texto(resposta?.motivo) || "result_rejeitado");
          await registrarBreadcrumb("RESULT_OK", task, { taskStage: atual.stage });
          atual = await marcarStage(atual, STAGES.COMPLETED);
          emitir("LOCAL-WORKER-RESULT-OK", { taskId: texto(task.id), productId: texto(task.productId) });
          await limparEstado();
          return;
        } catch (erro) {
          await registrarBreadcrumb("RESULT_ERROR", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: atual.stage });
          if (erroAmbiguo(erro)) return;
          throw erro;
        }
      }
      if (atual.stage === STAGES.FAILURE_PENDING) {
        await enviarFailure(atual, task);
        return;
      }
      if (atual.stage === STAGES.COMPLETED) {
        await limparEstado();
        return;
      }
      throw new Error("local_worker_stage_invalido");
    }
  }
  async function processar() {
    if (executando || !global.OptimusLocalWorkerClient || (!global.OptimusMagaluLocalResolver && !global.OptimusMagaluIdentityResolver && !global.OptimusMercadoLivreLocalResolver && !global.OptimusMercadoLivreIdentityResolver && !global.OptimusMagaluOpportunityResolver)) return;
    executando = true;
    let estado = null;
    let task = null;
    let etapa = "resume";
    try {
      if (typeof global.OptimusLocalWorkerClient.bootstrap === "function") {
        etapa = "bootstrap";
        const autenticado = await global.OptimusLocalWorkerClient.bootstrap();
        if (!autenticado?.token || !autenticado?.workerId) return;
      }
      estado = await lerEstado();
      let lease = await lerLease();
      if (estado) {
        task = estado.stage === STAGES.RESULT_PENDING ? taskParaResultado(estado, lease) : taskComLease(estado, lease);
        if (!task) {
          await registrarBreadcrumb("LEASE_SESSION_MISSING", estado.task, { motivo: "lease_session_ausente" });
          await limparEstado();
          return;
        }
      } else {
        if (lease) await removerChave(storageSession(), STORAGE_KEYS.LEASE);
        etapa = "claim";
        const claimed = await global.OptimusLocalWorkerClient.claim();
        if (claimed?.ok === false) throw new Error(texto(claimed?.motivo) || "claim_falhou");
        task = claimed?.task || null;
        if (!task) return;
        if (!taskCompleta(task)) throw new Error("task_magalu_capability_invalida");
        await salvarLease(task);
        estado = await salvarEstado({ stage: STAGES.CLAIMED, task });
        task = taskComLease(estado, await lerLease());
        if (!task) throw new Error("lease_session_ausente");
        await registrarBreadcrumb(STAGES.CLAIMED, task);
        emitir("LOCAL-WORKER-TASK-INICIO", { taskId: texto(task.id), productId: texto(task.productId), marketplace: texto(task.marketplace), capability: texto(task.capability), attempts: task.attempt });
      }
      etapa = estado.stage;
      await continuar(estado, task);
    } catch (erro) {
      emitir("LOCAL-WORKER-ERRO", { etapa, taskId: texto(task?.id || estado?.task?.id), productId: texto(task?.productId || estado?.task?.productId), motivo: erroTexto(erro) });
      if (!estado || !task) return;
      estado = await lerEstado() || estado;
      if (autenticacaoWorkerInvalida(erro)) {
        await registrarBreadcrumb("WORKER_REAUTH_PENDING", task, { motivo: "worker_reauth_pendente", status: erro?.status, taskStage: estado.stage });
        await global.OptimusLocalWorkerClient.invalidarToken?.();
        return;
      }
      if (leaseInvalido(erro)) {
        if (estado.stage === STAGES.RESULT_PENDING) await registrarBreadcrumb("RESULT_RECONCILIATION_MISS", task, { motivo: "lease_invalido", status: erro?.status });
        else await registrarBreadcrumb("LEASE_INVALID", task, { motivo: "lease_invalido", status: erro?.status, taskStage: estado.stage });
        await limparEstado();
        return;
      }
      if (erroAmbiguo(erro)) {
        await registrarBreadcrumb("TASK_ERROR_AMBIGUOUS", task, { motivo: erroTexto(erro), status: erro?.status, taskStage: estado.stage });
        return;
      }
      if (estado.stage === STAGES.FAILURE_PENDING) {
        const originalFailureReason = erroTexto(estado.originalFailureReason || estado.lastTechnicalError);
        const reportingError = erroTexto(erro);
        await registrarBreadcrumb("FAILURE_ERROR", task, { motivo: reportingError, originalFailureReason, reportingError, status: erro?.status, taskStage: estado.stage });
        await registrarSemProgresso({ ...estado, originalFailureReason, lastTechnicalError: originalFailureReason, reportingError }, task);
        return;
      }
      const motivo = erroTexto(erro);
      const falha = await marcarStage(estado, STAGES.FAILURE_PENDING, { originalFailureReason: motivo, reportingError: "", lastTechnicalError: motivo }, { motivo });
      await enviarFailure(falha, task);
    } finally {
      executando = false;
    }
  }
  function aoAlarme(alarm) {
    if (alarm?.name !== ALARM_NAME) return;
    void processar().catch(erro => emitir("LOCAL-WORKER-ERRO", { etapa: "alarme", motivo: erroTexto(erro) }));
  }
  function garantirAlarme() {
    try {
      global.chrome.alarms.get(ALARM_NAME, existente => {
        if (!existente) global.chrome.alarms.create(ALARM_NAME, { periodInMinutes: INTERVAL_MINUTES });
      });
    } catch (_) {}
  }
  function iniciar() {
    if (!global.chrome?.alarms || alarmeRegistrado) return;
    try {
      global.chrome.alarms.onAlarm?.addListener(aoAlarme);
      alarmeRegistrado = true;
      garantirAlarme();
      if (typeof global.OptimusLocalWorkerClient?.bootstrap === "function") {
        void global.OptimusLocalWorkerClient.bootstrap().catch(erro => emitir("LOCAL-WORKER-ERRO", { etapa: "bootstrap", motivo: erroTexto(erro) }));
      }
    } catch (_) {}
  }
  global.OptimusLocalWorkerRunner = {
    iniciar, processar, limparEstado, INTERVAL_MINUTES, ALARM_NAME, STAGES, STORAGE_KEYS,
    MAX_BREADCRUMBS, LIVENESS, MAGALU_IDENTITY_CAPABILITY, classificarFrescorMagaluIdentity,
    motivoFrescorResultadoMagaluIdentity,
    ML_CAPABILITY, ML_IDENTITY_CAPABILITY, classificarFrescorMlIdentity,
    motivoFrescorResultadoMlIdentity, motivoMlTerminal
  };
  if (typeof module !== "undefined" && module.exports) module.exports = global.OptimusLocalWorkerRunner;
})(typeof globalThis !== "undefined" ? globalThis : self);
