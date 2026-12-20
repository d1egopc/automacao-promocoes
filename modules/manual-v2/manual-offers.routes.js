const { avaliarSegurancaPublicacao } = require("../inteligencia-universal/foundation-v1.service");
const express = require("express");
const crypto = require("crypto");
const { registrarEtapa, marcarEntradaHandler } = require("../../utils/painel-latencia");
const {
  importarUrlManualV2
} = require("./manual-import.adapters");
const {
  iniciarImportacaoMagaluManualV2Async,
  buscarImportacaoMagaluManualV2,
  metricasImportacaoMagaluManualV2
} = require("./magalu-factual-jobs.service");
const storagePadrao = require("./manual-offers.storage");
const {
  listarDestinosManuaisV2Async
} = require("./manual-destinations");
const {
  enviarOfertaManualV2
} = require("./manual-dispatcher");
const {
  gerarPreviewCaptureManualV2
} = require("./manual-capture.service");
const vitrineHookPadrao = require("../vitrine/hook");
const vitrineStoragePadrao = require("../vitrine/storage");
const achadosV2 = require("./ofertas-v2-achados");
const listasV2 = require("./ofertas-v2-listas");
const { enriquecerOfertasComDestinosRecentes } = require("./ofertas-v2-envios-recentes");

function texto(valor = "") {
  return String(valor ?? "").trim();
}

function statusErro(e) {
  if (e.codigo === "oferta_manual_v2_agendamento_status_bloqueado") return 409;
  return e.statusCode || e.status || 500;
}

function payloadErro(e, fallback = "manual_v2_erro") {
  return {
    ok: false,
    erro: e.codigo || e.motivo || e.message || fallback,
    motivo: e.motivo || e.codigo || e.message || fallback
  };
}

function agoraIso(deps = {}) {
  return typeof deps.now === "function" ? deps.now() : new Date().toISOString();
}

function listaTexto(valor) {
  if (!Array.isArray(valor)) return [];
  return valor
    .map((item) => texto(item))
    .filter(Boolean);
}

function idempotencyHash(req) {
  const chave = texto(req?.get?.("Idempotency-Key") || req?.headers?.["idempotency-key"] || "");
  if (!chave) return "";
  if (chave.length < 16 || chave.length > 256) {
    const erro = new Error("idempotency_key_invalida");
    erro.codigo = "idempotency_key_invalida";
    erro.statusCode = 400;
    throw erro;
  }
  return crypto.createHash("sha256").update(chave).digest("hex");
}

function contextoIdempotencia(req, clienteId, etapa, inicio) {
  const chaveHash = idempotencyHash(req);
  return {
    chaveHash,
    log(resultado, extra = {}) {
      const logger = req?.app?.locals?.logger || console;
      if (!logger || typeof logger.log !== "function") return;
      logger.log("[MANUAL-V2-IDEMPOTENCY]", {
        requestId: texto(req?.perfRequestId || req?.get?.("x-request-id") || ""),
        clienteId: texto(clienteId),
        etapa,
        resultado,
        chaveHashParcial: chaveHash ? chaveHash.slice(0, 12) : "",
        duracaoMs: Math.max(0, Date.now() - inicio),
        ...extra
      });
    }
  };
}

function timezoneValido(timezone = "") {
  const zona = texto(timezone) || "America/Sao_Paulo";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zona }).format(new Date());
    return zona;
  } catch (_e) {
    return "";
  }
}

function partesTimezone(data, timezone) {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).formatToParts(data);
  const mapa = {};
  for (const parte of partes) {
    if (parte.type !== "literal") mapa[parte.type] = Number(parte.value);
  }
  return mapa;
}

function dataHoraLocalParaIso(dataHoraLocal = "", timezoneEntrada = "") {
  const timezone = timezoneValido(timezoneEntrada) || "America/Sao_Paulo";
  const match = texto(dataHoraLocal).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    const erro = new Error("manual_v2_agendamento_data_invalida");
    erro.statusCode = 400;
    erro.codigo = "manual_v2_agendamento_data_invalida";
    throw erro;
  }

  const alvo = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0)
  };
  const utcAlvo = Date.UTC(alvo.year, alvo.month - 1, alvo.day, alvo.hour, alvo.minute, alvo.second);
  if (!Number.isFinite(utcAlvo)) {
    const erro = new Error("manual_v2_agendamento_data_invalida");
    erro.statusCode = 400;
    erro.codigo = "manual_v2_agendamento_data_invalida";
    throw erro;
  }

  let tentativa = utcAlvo;
  for (let i = 0; i < 3; i += 1) {
    const partes = partesTimezone(new Date(tentativa), timezone);
    const localComoUtc = Date.UTC(partes.year, partes.month - 1, partes.day, partes.hour, partes.minute, partes.second || 0);
    const proxima = utcAlvo - (localComoUtc - utcAlvo);
    if (Math.abs(proxima - tentativa) < 1000) {
      tentativa = proxima;
      break;
    }
    tentativa = proxima;
  }

  const conferida = partesTimezone(new Date(tentativa), timezone);
  const confere = conferida.year === alvo.year &&
    conferida.month === alvo.month &&
    conferida.day === alvo.day &&
    conferida.hour === alvo.hour &&
    conferida.minute === alvo.minute;

  if (!confere) {
    const erro = new Error("manual_v2_agendamento_data_invalida");
    erro.statusCode = 400;
    erro.codigo = "manual_v2_agendamento_data_invalida";
    throw erro;
  }

  return {
    agendadoPara: new Date(tentativa).toISOString(),
    agendamentoLocal: texto(dataHoraLocal),
    agendamentoTimezone: timezone
  };
}

function erroResumo(resultados = []) {
  return resultados
    .filter((item) => item?.status === "erro" && texto(item.erro))
    .map((item) => `${texto(item.nome || item.destinoId)}: ${texto(item.erro)}`)
    .filter(Boolean)
    .join("; ")
    .slice(0, 1000);
}

function erroStatusAgendamentoBloqueado() {
  const erro = new Error("oferta_manual_v2_agendamento_status_bloqueado");
  erro.codigo = "oferta_manual_v2_agendamento_status_bloqueado";
  erro.statusCode = 409;
  return erro;
}

function bloquearAgendamentoPorStatus(oferta = {}) {
  const status = texto(oferta.status).toLowerCase();
  if (status === "enviando" || status === "enviada") {
    throw erroStatusAgendamentoBloqueado();
  }
}

function diagnosticoVitrinePublicacao(resultado = {}) {
  return {
    ok: resultado.ok === true,
    motivo: texto(resultado.motivo || (resultado.ok === true ? "publicada" : "vitrine_nao_publicada"))
  };
}

function criarRotasManualV2(deps = {}) {
  const router = express.Router();
  const getClienteId = typeof deps.getClienteId === "function" ? deps.getClienteId : () => "admin";
  const importarManual = typeof deps.importarUrlManualV2 === "function" ? deps.importarUrlManualV2 : importarUrlManualV2;
  const iniciarMagaluAsync = typeof deps.iniciarImportacaoMagaluManualV2Async === "function"
    ? deps.iniciarImportacaoMagaluManualV2Async
    : iniciarImportacaoMagaluManualV2Async;
  const buscarMagaluAsync = typeof deps.buscarImportacaoMagaluManualV2 === "function"
    ? deps.buscarImportacaoMagaluManualV2
    : buscarImportacaoMagaluManualV2;
  const metricasMagaluAsync = typeof deps.metricasImportacaoMagaluManualV2 === "function"
    ? deps.metricasImportacaoMagaluManualV2
    : metricasImportacaoMagaluManualV2;
  const dispatcherManual = typeof deps.enviarOfertaManualV2 === "function" ? deps.enviarOfertaManualV2 : enviarOfertaManualV2;
  const gerarPreviewCapture = typeof deps.gerarPreviewCaptureManualV2 === "function"
    ? deps.gerarPreviewCaptureManualV2
    : gerarPreviewCaptureManualV2;
  const storage = {
    listarOfertasManuaisV2: deps.listarOfertasManuaisV2 || storagePadrao.listarOfertasManuaisV2,
    listarOfertasManuaisV2IncluindoTecnicas: deps.listarOfertasManuaisV2IncluindoTecnicas || storagePadrao.listarOfertasManuaisV2IncluindoTecnicas,
    lerConfigManualV2: deps.lerConfigManualV2 || storagePadrao.lerConfigManualV2,
    salvarConfigManualV2: deps.salvarConfigManualV2 || storagePadrao.salvarConfigManualV2,
    buscarOfertaManualV2: deps.buscarOfertaManualV2 || storagePadrao.buscarOfertaManualV2,
    criarOfertaManualV2: deps.criarOfertaManualV2 || storagePadrao.criarOfertaManualV2,
    criarOfertaManualV2Idempotente: deps.criarOfertaManualV2Idempotente || storagePadrao.criarOfertaManualV2Idempotente,
    criarOfertaTecnicaEnvioManualV2Idempotente: deps.criarOfertaTecnicaEnvioManualV2Idempotente || storagePadrao.criarOfertaTecnicaEnvioManualV2Idempotente,
    reservarEnvioManualV2Idempotente: deps.reservarEnvioManualV2Idempotente || storagePadrao.reservarEnvioManualV2Idempotente,
    iniciarProcessamentoEnvioManualV2Idempotente: deps.iniciarProcessamentoEnvioManualV2Idempotente || storagePadrao.iniciarProcessamentoEnvioManualV2Idempotente,
    marcarFalhaConfirmadaEnvioManualV2Idempotente: deps.marcarFalhaConfirmadaEnvioManualV2Idempotente || storagePadrao.marcarFalhaConfirmadaEnvioManualV2Idempotente,
    atualizarOfertaManualV2: deps.atualizarOfertaManualV2 || storagePadrao.atualizarOfertaManualV2,
    excluirOfertaManualV2: deps.excluirOfertaManualV2 || storagePadrao.excluirOfertaManualV2,
    excluirOfertasManuaisSalvasV2: deps.excluirOfertasManuaisSalvasV2 || storagePadrao.excluirOfertasManuaisSalvasV2,
    limparHistoricoManualV2: deps.limparHistoricoManualV2 || storagePadrao.limparHistoricoManualV2,
    atualizarMetadadosEnvioManualV2: deps.atualizarMetadadosEnvioManualV2 || storagePadrao.atualizarMetadadosEnvioManualV2,
    marcarOfertaManualV2Agendada: deps.marcarOfertaManualV2Agendada || storagePadrao.marcarOfertaManualV2Agendada,
    reprogramarOfertaManualV2Agendada: deps.reprogramarOfertaManualV2Agendada || storagePadrao.reprogramarOfertaManualV2Agendada,
    cancelarAgendamentoOfertaManualV2: deps.cancelarAgendamentoOfertaManualV2 || storagePadrao.cancelarAgendamentoOfertaManualV2
  };

  function cliente(req) {
    return getClienteId(req) || "admin";
  }

  function clienteAutenticado(req, res) {
    if (typeof deps.exigirClienteAutenticado === "function") {
      return deps.exigirClienteAutenticado(req, res);
    }
    const clienteId = getClienteId(req);
    if (clienteId) return clienteId;
    res.status(401).json({
      ok: false,
      erro: "cliente_nao_autenticado",
      motivo: "cliente_nao_autenticado"
    });
    return null;
  }

  function destinosPorClienteAtual() {
    if (typeof deps.getDestinosPorCliente === "function") {
      return deps.getDestinosPorCliente() || {};
    }
    return deps.destinosPorCliente || {};
  }

  function derivarNovaOfertaManualV2ParaVitrine(clienteId, oferta) {
    const seguranca = avaliarSegurancaPublicacao(oferta);
    if (!seguranca.ok) return { acionada: false, ok: false, motivo: seguranca.motivo };
    const logger = deps.logger || console;
    let etapa = "config";

    try {
      const config = storage.lerConfigManualV2(clienteId, deps.storageOptions || {});
      if (config.automacoesNovasOfertas?.vitrine?.ativa !== true) {
        return { acionada: false, ok: false, motivo: "manual_v2_vitrine_flag_inativa" };
      }

      etapa = "feature_gate";
      const temRecurso = typeof deps.clienteTemRecurso === "function"
        ? deps.clienteTemRecurso(clienteId, "vitrine")
        : false;
      if (temRecurso !== true) {
        return { acionada: true, ok: false, motivo: "recurso_indisponivel" };
      }

      etapa = "dependencias";
      const montarOfertaVitrine = typeof deps.montarOfertaVitrine === "function"
        ? deps.montarOfertaVitrine
        : vitrineHookPadrao.montarOfertaVitrine;
      const upsertOfertaVitrine = typeof deps.upsertOfertaVitrine === "function"
        ? deps.upsertOfertaVitrine
        : vitrineStoragePadrao.upsertOfertaVitrine;
      if (typeof montarOfertaVitrine !== "function" || typeof upsertOfertaVitrine !== "function") {
        return { acionada: true, ok: false, motivo: "vitrine_indisponivel" };
      }

      etapa = "montar";
      const ofertaVitrine = montarOfertaVitrine(oferta);
      etapa = "upsert";
      const resultado = upsertOfertaVitrine(clienteId, ofertaVitrine, deps.vitrineStorageOptions || deps.storageOptions || {});
      return {
        acionada: true,
        ok: resultado?.ok === true,
        motivo: resultado?.motivo || (resultado?.ok === true ? "publicada" : "vitrine_nao_publicada")
      };
    } catch (e) {
      if (logger && typeof logger.warn === "function") {
        logger.warn("[MANUAL-V2-VITRINE-DERIVACAO-FALHA]", {
          clienteId,
          ofertaId: texto(oferta?.id || oferta?.ofertaId || ""),
          marketplace: texto(oferta?.marketplace || ""),
          etapa,
          errorName: texto(e?.name || "Error").slice(0, 80),
          errorMessage: texto(e?.message || "erro").slice(0, 180),
          motivo: "manual_v2_vitrine_derivacao_falhou"
        });
      }
      return { acionada: true, ok: false, motivo: "manual_v2_vitrine_derivacao_falhou" };
    }
  }

  function depsDestinos(req, clienteId) {
    const plano = typeof deps.getPlanoUsuario === "function"
      ? deps.getPlanoUsuario(req)
      : deps.plano || {};
    return {
      destinosPorCliente: destinosPorClienteAtual(),
      configsPorCliente: deps.configsPorCliente || {},
      sessoes: deps.sessoes || {},
      statusSessao: deps.statusSessao || {},
      plano,
      discordConexoes: deps.discordConexoes || [],
      discordConexoesPorCliente: deps.discordConexoesPorCliente || {},
      discordCanaisPorConexao: deps.discordCanaisPorConexao || {},
      listarConexoesDiscord: deps.listarConexoesDiscord,
      listarCanaisDiscord: deps.listarCanaisDiscord,
      enviarDiscord: deps.enviarDiscord,
      discordSenderDisponivel: deps.discordSenderDisponivel,
      env: deps.env || process.env,
      httpClient: deps.httpClient
    };
  }

  function responderOfertasV2(req, res, operar) {
    const clienteId = clienteAutenticado(req, res);
    if (!clienteId) return;
    Promise.resolve().then(() => operar(clienteId)).then((resultado) => res.json({ ok: true, ...resultado }))
      .catch((e) => res.status(statusErro(e)).json(payloadErro(e, "ofertas_v2_falhou")));
  }

  router.get("/achados", (req, res) => responderOfertasV2(req, res, (id) => {
    const achados = achadosV2.listarAchados(id, {
      marketplace: texto(req.query.marketplace),
      categoria: texto(req.query.categoria),
      busca: texto(req.query.busca),
      resolverLinkProduto: (achado) => listasV2.linkAfiliadoAchado(achado, id, {
        getIntegracaoCliente: deps.getIntegracaoCliente
      })
    });
    return { achados: enriquecerOfertasComDestinosRecentes(id, achados, {
      now: deps.now,
      listarEnviosRecentesAutomaticos: deps.listarEnviosRecentesAutomaticos,
      listarOfertasManuaisV2: storage.listarOfertasManuaisV2IncluindoTecnicas,
      storageOptions: deps.storageOptions
    }) };
  }));
  router.get("/achados/:id/produto", (req, res) => {
    const clienteId = clienteAutenticado(req, res);
    if (!clienteId) return;
    try {
      const agoraMs = Date.parse(agoraIso(deps));
      const achado = achadosV2.buscarAchado(clienteId, req.params.id,
        Number.isFinite(agoraMs) ? agoraMs : Date.now());
      if (!achado) {
        return res.status(404).json({ ok: false, erro: "achado_expirado_ou_nao_encontrado", motivo: "achado_expirado_ou_nao_encontrado" });
      }
      const link = listasV2.linkAfiliadoAchado(achado, clienteId, {
        getIntegracaoCliente: deps.getIntegracaoCliente
      });
      if (!link) {
        return res.status(422).json({ ok: false, erro: "achado_link_afiliado_indisponivel", motivo: "achado_link_afiliado_indisponivel" });
      }
      return res.json({ ok: true, produto: link });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "achado_link_produto_falhou"));
    }
  });
  router.get("/listas", (req, res) => responderOfertasV2(req, res, (id) => ({ listas: listasV2.listarListas(id) })));
  router.post("/listas", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => ({ lista: listasV2.criarLista(id, req.body?.nome) }))));
  router.post("/listas/:id/duplicar", (req, res) => responderOfertasV2(req, res,
    (id) => listasV2.comMutacaoListas(id, () => ({ lista: listasV2.duplicarLista(id, req.params.id) }))));
  router.put("/listas/:id", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => ({ lista: listasV2.renomearLista(id, req.params.id, req.body?.nome) }))));
  router.delete("/listas/:id", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => listasV2.excluirLista(id, req.params.id))));
  router.delete("/listas/:id/itens", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => ({ lista: listasV2.esvaziarLista(id, req.params.id) }))));
  router.delete("/listas/:id/itens/:itemId", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => ({ lista: listasV2.removerItem(id, req.params.id, req.params.itemId) }))));
  router.post("/listas/:id/itens", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, async () => ({ lista: await listasV2.adicionarItem(
    id, req.params.id, { origem: req.body?.origem, ofertaId: req.body?.ofertaId, oferta: req.body?.oferta }, {
      getIntegracaoCliente: deps.getIntegracaoCliente,
      gerarLinkAfiliadoCliente: deps.gerarLinkAfiliadoCliente,
      gerarShortLinkShopee: deps.gerarShortLinkShopee,
      expandirShortlinkShopee: deps.expandirShortlinkShopee,
      fetch: deps.fetch
    }
  ) }))));
  router.post("/listas/:id/play", (req, res) => responderOfertasV2(req, res, async (id) => {
    const dependencias = {
      ...depsDestinos(req, id),
      getIntegracaoCliente: deps.getIntegracaoCliente,
      now: deps.now,
      listarEnviosRecentesAutomaticos: deps.listarEnviosRecentesAutomaticos,
      listarOfertasManuaisV2: storage.listarOfertasManuaisV2IncluindoTecnicas,
      storageOptions: deps.storageOptions
    };
    const preflight = listasV2.preflightLista(id, req.params.id, req.body?.destinosIds, dependencias);
    const lista = await listasV2.reservarDestinos(
      id, req.params.id, req.body?.destinosIds, req.body?.intervaloMs, dependencias,
      { cancelarAgendamentoId: req.body?.cancelarAgendamentoId }
    );
    return { lista, preflight };
  }));
  router.post("/listas/:id/agendar", (req, res) => responderOfertasV2(req, res, async (id) => ({
    lista: await listasV2.agendarLista(id, req.params.id, req.body?.destinosIds,
      req.body?.intervaloMs, req.body?.inicioEm, { ...depsDestinos(req, id), now: deps.now })
  })));
  router.post("/listas/:id/cancelar-agendamento", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => ({
    lista: listasV2.cancelarAgendamento(id, req.params.id, req.body?.agendamentoId)
  }))));
  router.post("/listas/:id/pause", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => ({ lista: listasV2.interromperLista(id, req.params.id, "pausada") }))));
  router.post("/listas/:id/finish", (req, res) => responderOfertasV2(req, res, (id) => listasV2.comMutacaoListas(id, () => ({ lista: listasV2.interromperLista(id, req.params.id, "parada") }))));

  router.get("/destinos", async (req, res) => {
    try {
      res.set("Cache-Control", "no-store, no-cache, must-revalidate");
      res.set("Pragma", "no-cache");
      res.set("Expires", "0");
      const clienteId = cliente(req);
      const destinos = await listarDestinosManuaisV2Async(clienteId, depsDestinos(req, clienteId));

      return res.json({
        ok: true,
        destinos
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_destinos_falhou"));
    }
  });

  router.post("/importar", async (req, res) => {
    try {
      const clienteId = cliente(req);
      const urlOriginal = texto(req.body?.urlOriginal || req.body?.url);
      if (!urlOriginal) {
        return res.status(400).json({
          ok: false,
          erro: "url_original_obrigatoria",
          motivo: "url_original_obrigatoria"
        });
      }

      const asyncMagalu = iniciarMagaluAsync({
        clienteId,
        urlOriginal,
        importOptions: deps.importOptions || {},
        importarManual
      }, {
        now: deps.now,
        idFactory: deps.magaluJobIdFactory
      });

      if (asyncMagalu?.assinc === true) {
        return res.status(202).json({
          ok: true,
          assinc: true,
          mensagem: "Resolucao factual Magalu iniciada.",
          job: asyncMagalu.job
        });
      }

      const oferta = await importarManual(urlOriginal, {
        ...(deps.importOptions || {}),
        clienteId
      });

      if (!oferta || oferta.ok === false) {
        return res.status(400).json({
          ok: false,
          erro: oferta?.erro || oferta?.motivo || "manual_v2_importacao_falhou",
          motivo: oferta?.motivo || oferta?.erro || "manual_v2_importacao_falhou",
          aviso: oferta?.aviso || ""
        });
      }

      return res.json({
        ok: true,
        oferta
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_importacao_falhou"));
    }
  });

  router.post("/capture/ofertas", async (req, res) => {
    const clienteId = clienteAutenticado(req, res);
    if (!clienteId) return undefined;

    try {
      const resultado = await gerarPreviewCapture(req.body || {}, {
        clienteId,
        gerarLinkAfiliadoCliente: deps.gerarLinkAfiliadoCliente,
        getIntegracaoCliente: deps.getIntegracaoCliente,
        gerarShortLinkShopee: deps.gerarShortLinkShopee,
        expandirShortlinkShopee: deps.expandirShortlinkShopee,
        fetch: deps.fetch,
        now: typeof deps.now === "function" ? deps.now() : undefined
      });

      const logger = deps.logger || console;
      if (logger && typeof logger.log === "function") {
        logger.log("[MANUAL-CAPTURE-PREVIEW]", {
          requestId: texto(req?.perfRequestId || req?.get?.("x-request-id") || ""),
          clienteId,
          marketplace: resultado?.oferta?.marketplace || "",
          resultado: "ok",
          motivo: "",
          host: (() => {
            try {
              return new URL(resultado?.oferta?.urlOriginal || "").hostname;
            } catch {
              return "";
            }
          })()
        });
      }

      return res.json(resultado);
    } catch (e) {
      const status = statusErro(e);
      const host = texto(e.host || "");
      const marketplace = texto(req.body?.marketplace);
      const motivo = e.codigo || e.motivo || e.message || "manual_v2_capture_falhou";
      const logger = deps.logger || console;
      if (logger && typeof logger.log === "function") {
        logger.log("[MANUAL-CAPTURE-PREVIEW]", {
          requestId: texto(req?.perfRequestId || req?.get?.("x-request-id") || ""),
          clienteId,
          marketplace,
          resultado: "erro",
          motivo,
          host
        });
      }
      return res.status(status).json(payloadErro(e, "manual_v2_capture_falhou"));
    }
  });

  router.get("/importacoes/magalu/metricas", (req, res) => {
    try {
      return res.json({
        ok: true,
        marketplace: "magalu",
        metricas: metricasMagaluAsync()
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_magalu_metricas_falhou"));
    }
  });

  router.get("/importacoes/magalu/:jobId", (req, res) => {
    try {
      const job = buscarMagaluAsync(req.params.jobId, cliente(req));
      if (!job) {
        return res.status(404).json({
          ok: false,
          erro: "manual_v2_magalu_job_nao_encontrado",
          motivo: "manual_v2_magalu_job_nao_encontrado"
        });
      }

      return res.json(job);
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_magalu_status_falhou"));
    }
  });

  router.get("/ofertas", (req, res) => {
    marcarEntradaHandler(req);
    try {
      const inicioLista = process.hrtime.bigint();
      const ofertas = storage.listarOfertasManuaisV2(cliente(req), deps.storageOptions || {});
      registrarEtapa("ofertas_ler_filtrar", Number(process.hrtime.bigint() - inicioLista) / 1e6);
      return res.json({
        ok: true,
        ofertas
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_listagem_falhou"));
    }
  });

  router.get("/config", (req, res) => {
    marcarEntradaHandler(req);
    try {
      const inicioConfig = process.hrtime.bigint();
      const config = storage.lerConfigManualV2(cliente(req), deps.storageOptions || {});
      registrarEtapa("manual_config_ler", Number(process.hrtime.bigint() - inicioConfig) / 1e6);
      return res.json({
        ok: true,
        config
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_config_falhou"));
    }
  });

  router.put("/config", (req, res) => {
    marcarEntradaHandler(req);
    try {
      const inicioConfig = process.hrtime.bigint();
      const config = storage.salvarConfigManualV2(cliente(req), req.body?.config || req.body || {}, deps.storageOptions || {});
      registrarEtapa("manual_config_salvar", Number(process.hrtime.bigint() - inicioConfig) / 1e6);
      return res.json({
        ok: true,
        config
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_config_salvar_falhou"));
    }
  });

  router.post("/ofertas", (req, res) => {
    const inicio = Date.now();
    let observabilidade = null;
    try {
      const clienteId = cliente(req);
      observabilidade = contextoIdempotencia(req, clienteId, "salvar", inicio);
      const resultadoCriacao = observabilidade.chaveHash
        ? storage.criarOfertaManualV2Idempotente(clienteId, req.body?.oferta || req.body || {}, observabilidade.chaveHash, deps.storageOptions || {})
        : { oferta: storage.criarOfertaManualV2(clienteId, req.body?.oferta || req.body || {}, deps.storageOptions || {}), idempotencyReplayed: false };
      if (resultadoCriacao.idempotencyConflict === true) {
        observabilidade.log("idempotency_conflict", { ofertaId: texto(resultadoCriacao.oferta?.id) });
        return res.status(409).json({
          ok: false,
          erro: "idempotency_conflict",
          motivo: "idempotency_conflict"
        });
      }
      const oferta = resultadoCriacao.oferta;
      const vitrinePublicacao = resultadoCriacao.idempotencyReplayed ? { acionada: false } : derivarNovaOfertaManualV2ParaVitrine(clienteId, oferta);
      const resposta = {
        ok: true,
        oferta,
        idempotencyReplayed: resultadoCriacao.idempotencyReplayed === true
      };
      if (vitrinePublicacao.acionada === true) {
        resposta.vitrinePublicacao = diagnosticoVitrinePublicacao(vitrinePublicacao);
      }
      observabilidade.log(resultadoCriacao.idempotencyReplayed ? "retry_recuperado" : "oferta_criada", { ofertaId: texto(oferta?.id) });
      return res.status(resultadoCriacao.idempotencyReplayed ? 200 : 201).json(resposta);
    } catch (e) {
      if (observabilidade) observabilidade.log("falha_antes_persistencia", { motivo: texto(e?.codigo || e?.message).slice(0, 120) });
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_criacao_falhou"));
    }
  });

  router.put("/ofertas/:id", (req, res) => {
    try {
      const oferta = storage.atualizarOfertaManualV2(cliente(req), req.params.id, req.body?.oferta || req.body || {}, deps.storageOptions || {});
      if (!oferta) {
        return res.status(404).json({
          ok: false,
          erro: "oferta_manual_v2_nao_encontrada",
          motivo: "oferta_manual_v2_nao_encontrada"
        });
      }

      return res.json({
        ok: true,
        oferta
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_atualizacao_falhou"));
    }
  });

  const executarEnvioAgora = async (req, res) => {
    const inicio = Date.now();
    const clienteId = cliente(req);
    const ofertaId = texto(req.params.id);
    const destinosIds = listaTexto(req.body?.destinosIds);
    const storageOptions = deps.storageOptions || {};
    let observabilidade = null;
    let attemptId = "";
    let dispatcherIniciado = false;

    if (!destinosIds.length) {
      return res.status(400).json({
        ok: false,
        erro: "manual_v2_destinos_obrigatorios",
        motivo: "manual_v2_destinos_obrigatorios"
      });
    }

    try {
      observabilidade = contextoIdempotencia(req, clienteId, "enviar_agora", inicio);
      const ofertaAtual = storage.buscarOfertaManualV2(clienteId, ofertaId, storageOptions);
      if (!ofertaAtual) {
        return res.status(404).json({
          ok: false,
          erro: "oferta_manual_v2_nao_encontrada",
          motivo: "oferta_manual_v2_nao_encontrada"
        });
      }

      const solicitadoEm = agoraIso(deps);
      const plano = typeof deps.getPlanoUsuario === "function"
        ? deps.getPlanoUsuario(req)
        : deps.plano || {};
      const destinosSanitizados = await listarDestinosManuaisV2Async(clienteId, depsDestinos(req, clienteId));
      const destinosEscolhidos = destinosSanitizados.filter((destino) =>
        destinosIds.includes(destino.id)
      );

      const todosDestinosUtilizaveis =
        destinosEscolhidos.length === destinosIds.length &&
        destinosEscolhidos.every((destino) => destino.utilizavel === true);
      if (!todosDestinosUtilizaveis) {
        return res.status(400).json({
          ok: false,
          erro: "manual_v2_destino_indisponivel",
          motivo: "manual_v2_destino_indisponivel",
          destinos: destinosEscolhidos
        });
      }

      const reserva = storage.reservarEnvioManualV2Idempotente(
        clienteId,
        ofertaId,
        observabilidade.chaveHash,
        storageOptions
      );
      if (!reserva.oferta) {
        return res.status(404).json({ ok: false, erro: "oferta_manual_v2_nao_encontrada", motivo: "oferta_manual_v2_nao_encontrada" });
      }
      if (reserva.motivo === "manual_v2_envio_resultado_indeterminado") {
        observabilidade.log("envio_resultado_indeterminado", { ofertaId, estado: reserva.estado });
        return res.status(409).json({
          ok: false,
          erro: "manual_v2_envio_resultado_indeterminado",
          motivo: "manual_v2_envio_resultado_indeterminado",
          oferta: reserva.oferta,
          reconciliacaoNecessaria: true
        });
      }
      if (reserva.motivo === "oferta_manual_v2_ja_enviando") {
        observabilidade.log("envio_ja_solicitado", { ofertaId });
        return res.status(409).json({ ok: false, erro: reserva.motivo, motivo: reserva.motivo });
      }
      if (reserva.idempotencyReplayed) {
        const envioExistente = reserva.oferta.envioManual || {};
        observabilidade.log("envio_ja_solicitado", { ofertaId, emAndamento: reserva.envioEmAndamento === true });
        return res.status(reserva.envioEmAndamento ? 202 : 200).json({
          ok: reserva.envioEmAndamento ? true : Number(envioExistente.enviados || 0) > 0,
          oferta: reserva.oferta,
          idempotencyReplayed: true,
          envioSolicitado: reserva.envioEmAndamento === true,
          envio: {
            ok: Number(envioExistente.enviados || 0) > 0,
            ofertaId,
            enviados: Number(envioExistente.enviados || 0),
            erros: Number(envioExistente.erros || 0),
            creditosDebitados: Number(envioExistente.creditosDebitados || 0),
            resultados: envioExistente.resultados || [],
            erroResumo: texto(envioExistente.erroResumo)
          }
        });
      }

      if (observabilidade.chaveHash) {
        attemptId = texto(reserva.oferta?.idempotencia?.enviar?.attemptId);
        const emProcessamento = storage.iniciarProcessamentoEnvioManualV2Idempotente(
          clienteId,
          ofertaId,
          attemptId,
          storageOptions
        );
        if (!emProcessamento) {
          return res.status(409).json({
            ok: false,
            erro: "manual_v2_envio_resultado_indeterminado",
            motivo: "manual_v2_envio_resultado_indeterminado",
            reconciliacaoNecessaria: true
          });
        }
      }

      const resultado = await dispatcherManual({
        clienteId,
        ofertaId,
        destinosIds,
        ...(attemptId ? { attemptId } : {})
      }, {
        buscarOfertaManualV2: storage.buscarOfertaManualV2,
        storageOptions,
        destinosPorCliente: deps.destinosPorCliente || {},
        configsPorCliente: deps.configsPorCliente || {},
        sessoes: deps.sessoes || {},
        statusSessao: deps.statusSessao || {},
        plano,
        usuarioTemCreditos: deps.usuarioTemCreditos,
        debitarCreditos: deps.debitarCreditos,
        reservarCreditoEnvio: deps.reservarCreditoEnvio,
        confirmarCreditoEnvio: deps.confirmarCreditoEnvio,
        liberarCreditoEnvio: deps.liberarCreditoEnvio,
        montarMensagemOferta: deps.montarMensagemOferta,
        resolverLinkOfertaPorDestino: deps.resolverLinkOfertaPorDestino,
        getIntegracaoCliente: deps.getIntegracaoCliente,
        enviarWhatsApp: deps.enviarWhatsApp,
        enviarTelegram: deps.enviarTelegram,
        destinosPorCliente: destinosPorClienteAtual(),
        getDestinosPorCliente: deps.getDestinosPorCliente,
        listarConexoesDiscord: deps.listarConexoesDiscord,
        listarCanaisDiscord: deps.listarCanaisDiscord,
        enviarDiscord: deps.enviarDiscord,
        discordSenderDisponivel: deps.discordSenderDisponivel,
        env: deps.env || process.env,
        corrigirImagemUrl: deps.corrigirImagemUrl,
        baixarImagemComoBuffer: deps.baixarImagemComoBuffer,
        prepareWAMessageMedia: deps.prepareWAMessageMedia,
        httpClient: deps.httpClient,
        aplicarIdentidadeVisualOferta: deps.aplicarIdentidadeVisualOferta,
        coordenadorEnvioProdutoDestino: deps.coordenadorEnvioProdutoDestino,
        verificarEnvioRecenteProdutoDestino: deps.verificarEnvioRecenteProdutoDestino,
        onTransporteIniciado: () => { dispatcherIniciado = true; },
        now: deps.now
      });

      const concluidoEm = agoraIso(deps);
      const algumSucesso = Number(resultado?.enviados || 0) > 0;
      const resultadosDispatcher = resultado?.resultados || [];
      const todosIgnoradosRecentemente = resultadosDispatcher.length > 0 && resultadosDispatcher.every((item) =>
        texto(item?.status).toLowerCase() === "ignorado_enviado_recentemente");
      const operacaoConcluida = algumSucesso || todosIgnoradosRecentemente;
      const efeitoExternoPossivel = resultadosDispatcher.some((item) => item?.efeitoExternoPossivel === true);
      const falhaConfirmada = !operacaoConcluida && !efeitoExternoPossivel;
      const motivoGlobal = texto(resultado?.motivoGlobal);
      const resumoErro = motivoGlobal ? `Motivo: ${motivoGlobal}` : erroResumo(resultadosDispatcher);
      const envioManual = {
        solicitadoEm,
        concluidoEm,
        destinosEscolhidos,
        resultados: resultadosDispatcher,
        enviados: Number(resultado?.enviados || 0),
        erros: Number(resultado?.erros || 0),
        creditosDebitados: Number(resultado?.creditosDebitados || 0),
        motivoGlobal,
        erroResumo: resumoErro
      };
      const ofertaFinal = storage.atualizarMetadadosEnvioManualV2(clienteId, ofertaId, {
        status: algumSucesso ? "enviada" : todosIgnoradosRecentemente ? ofertaAtual.status : "erro",
        enviadoEm: algumSucesso ? concluidoEm : "",
        envioManual,
        idempotenciaEnvio: observabilidade.chaveHash ? {
          estado: operacaoConcluida ? "concluido" : falhaConfirmada ? "falha_confirmada" : "resultado_indeterminado",
          concluidoEm,
          atualizadoEm: concluidoEm,
          motivoSeguro: operacaoConcluida ? "" : falhaConfirmada ? "falha_confirmada_antes_provider" : "dispatcher_sem_confirmacao_externa"
        } : undefined
      }, storageOptions);
      const envioPersistido = ofertaFinal?.envioManual || envioManual;

      observabilidade.log("envio_concluido", { ofertaId, enviados: envioPersistido.enviados, erros: envioPersistido.erros });
      return res.status(operacaoConcluida ? 200 : falhaConfirmada ? 400 : 409).json({
        ok: operacaoConcluida,
        ...(!operacaoConcluida && !falhaConfirmada ? {
          erro: "manual_v2_envio_resultado_indeterminado",
          motivo: "manual_v2_envio_resultado_indeterminado",
          reconciliacaoNecessaria: true
        } : falhaConfirmada ? {
          erro: "manual_v2_envio_falha_confirmada",
          motivo: resumoErro || "manual_v2_envio_falha_confirmada",
          reconciliacaoNecessaria: false
        } : {}),
        oferta: ofertaFinal,
        envio: {
          ok: operacaoConcluida,
          ofertaId: resultado?.ofertaId || ofertaId,
          enviados: envioPersistido.enviados,
          erros: envioPersistido.erros,
          creditosDebitados: envioPersistido.creditosDebitados,
          resultados: envioPersistido.resultados,
          ignorados: Number(resultado?.ignorados || 0),
          motivoGlobal: envioPersistido.motivoGlobal,
          erroResumo: envioPersistido.erroResumo
        }
      });
    } catch (e) {
      const concluidoEm = agoraIso(deps);
      const falhaAntesDoProvider = Boolean(observabilidade?.chaveHash && attemptId && !dispatcherIniciado);
      const envioManual = {
        solicitadoEm: concluidoEm,
        concluidoEm,
        destinosEscolhidos: [],
        resultados: [{
          destinoId: "",
          nome: "",
          tipo: "",
          status: "erro",
          enviadoEm: "",
          erro: e.message || "manual_v2_envio_falhou"
        }],
        enviados: 0,
        erros: 1,
        creditosDebitados: 0,
        erroResumo: e.message || "manual_v2_envio_falhou"
      };
      if (falhaAntesDoProvider) {
        storage.atualizarMetadadosEnvioManualV2(clienteId, ofertaId, {
          status: "erro",
          enviadoEm: "",
          envioManual,
          idempotenciaEnvio: {
            estado: "falha_confirmada",
            concluidoEm,
            atualizadoEm: concluidoEm,
            motivoSeguro: "falha_antes_do_provider"
          }
        }, storageOptions);
      } else {
        storage.atualizarMetadadosEnvioManualV2(clienteId, ofertaId, {
          status: "erro",
          enviadoEm: "",
          envioManual,
          idempotenciaEnvio: observabilidade?.chaveHash && dispatcherIniciado ? {
            estado: "resultado_indeterminado",
            concluidoEm,
            atualizadoEm: concluidoEm,
            motivoSeguro: "erro_apos_inicio_do_provider"
          } : undefined
        }, storageOptions);
      }
      if (observabilidade) observabilidade.log("falha_envio", { ofertaId, motivo: texto(e?.codigo || e?.message).slice(0, 120) });
      if (dispatcherIniciado) {
        return res.status(409).json({
          ok: false,
          erro: "manual_v2_envio_resultado_indeterminado",
          motivo: "manual_v2_envio_resultado_indeterminado",
          reconciliacaoNecessaria: true
        });
      }
      return res.status(statusErro(e)).json({
        ok: false,
        erro: "manual_v2_envio_falha_confirmada",
        motivo: texto(e?.message || e?.codigo) || "manual_v2_envio_falha_confirmada",
        reconciliacaoNecessaria: false
      });
    }
  };

  router.post("/achados/:id/enviar-agora", async (req, res) => {
    try {
      const clienteId = clienteAutenticado(req, res);
      if (!clienteId) return;
      const chaveHash = idempotencyHash(req);
      if (!chaveHash) {
        return res.status(400).json({ ok: false, erro: "idempotency_key_obrigatoria", motivo: "idempotency_key_obrigatoria" });
      }
      const agoraMs = Date.parse(agoraIso(deps));
      const achado = achadosV2.buscarAchado(clienteId, req.params.id,
        Number.isFinite(agoraMs) ? agoraMs : Date.now());
      if (!achado) {
        return res.status(404).json({ ok: false, erro: "achado_expirado_ou_nao_encontrado", motivo: "achado_expirado_ou_nao_encontrado" });
      }
      const oferta = await listasV2.ofertaDoAchado(achado, clienteId, {
        getIntegracaoCliente: deps.getIntegracaoCliente,
        gerarLinkAfiliadoCliente: deps.gerarLinkAfiliadoCliente,
        gerarShortLinkShopee: deps.gerarShortLinkShopee,
        expandirShortlinkShopee: deps.expandirShortlinkShopee,
        fetch: deps.fetch
      });
      const criacao = storage.criarOfertaTecnicaEnvioManualV2Idempotente(
        clienteId,
        oferta,
        `achado-send-now:${chaveHash}`,
        deps.storageOptions || {}
      );
      if (criacao.idempotencyConflict) {
        return res.status(409).json({ ok: false, erro: "idempotency_conflict", motivo: "idempotency_conflict" });
      }
      req.params.id = texto(criacao.oferta?.id);
      return executarEnvioAgora(req, res);
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "achado_envio_falhou"));
    }
  });

  router.post("/ofertas/enviar-agora", async (req, res) => {
    try {
      const clienteId = cliente(req);
      const chaveHash = idempotencyHash(req);
      if (!chaveHash) {
        return res.status(400).json({ ok: false, erro: "idempotency_key_obrigatoria", motivo: "idempotency_key_obrigatoria" });
      }
      const criacao = storage.criarOfertaTecnicaEnvioManualV2Idempotente(
        clienteId,
        req.body?.oferta || {},
        `send-now:${chaveHash}`,
        deps.storageOptions || {}
      );
      if (criacao.idempotencyConflict) {
        return res.status(409).json({ ok: false, erro: "idempotency_conflict", motivo: "idempotency_conflict" });
      }
      req.params.id = texto(criacao.oferta?.id);
      return executarEnvioAgora(req, res);
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_envio_falhou"));
    }
  });
  router.post("/ofertas/:id/enviar-agora", executarEnvioAgora);

  async function destinosSelecionadosAgendamento(req, clienteId, destinosIds) {
    const destinosSanitizados = await listarDestinosManuaisV2Async(clienteId, depsDestinos(req, clienteId));
    const mapa = new Map(destinosSanitizados.map((destino) => [destino.id, destino]));
    const selecionados = destinosIds.map((id) => mapa.get(id)).filter(Boolean);
    const todosUtilizaveis = selecionados.length === destinosIds.length &&
      selecionados.every((destino) => destino.utilizavel === true);

    if (!todosUtilizaveis) {
      const erro = new Error("manual_v2_destino_indisponivel");
      erro.statusCode = 400;
      erro.codigo = "manual_v2_destino_indisponivel";
      throw erro;
    }

    return selecionados;
  }

  async function dadosAgendamento(req, clienteId) {
    const destinosIds = listaTexto(req.body?.destinosIds);
    if (!destinosIds.length) {
      const erro = new Error("manual_v2_destinos_obrigatorios");
      erro.statusCode = 400;
      erro.codigo = "manual_v2_destinos_obrigatorios";
      throw erro;
    }

    const tempo = dataHoraLocalParaIso(req.body?.dataHoraLocal, req.body?.timezone || "America/Sao_Paulo");
    const agendadoMs = Date.parse(tempo.agendadoPara);
    const agoraMs = Date.parse(agoraIso(deps));
    if (!Number.isFinite(agendadoMs) || agendadoMs <= agoraMs) {
      const erro = new Error("manual_v2_agendamento_no_passado");
      erro.statusCode = 400;
      erro.codigo = "manual_v2_agendamento_no_passado";
      throw erro;
    }

    return {
      ...tempo,
      destinosIds,
      destinosAgendados: await destinosSelecionadosAgendamento(req, clienteId, destinosIds)
    };
  }

  router.post("/ofertas/:id/agendar", async (req, res) => {
    try {
      const clienteId = cliente(req);
      const ofertaAtual = storage.buscarOfertaManualV2(clienteId, req.params.id, deps.storageOptions || {});
      if (!ofertaAtual) {
        return res.status(404).json({
          ok: false,
          erro: "oferta_manual_v2_nao_encontrada",
          motivo: "oferta_manual_v2_nao_encontrada"
        });
      }

      bloquearAgendamentoPorStatus(ofertaAtual);
      const dados = await dadosAgendamento(req, clienteId);
      const oferta = storage.marcarOfertaManualV2Agendada(clienteId, req.params.id, dados, deps.storageOptions || {});

      return res.status(201).json({
        ok: true,
        oferta
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_agendamento_falhou"));
    }
  });

  router.put("/ofertas/:id/agendamento", async (req, res) => {
    try {
      const clienteId = cliente(req);
      const ofertaAtual = storage.buscarOfertaManualV2(clienteId, req.params.id, deps.storageOptions || {});
      if (!ofertaAtual) {
        return res.status(404).json({
          ok: false,
          erro: "oferta_manual_v2_nao_encontrada",
          motivo: "oferta_manual_v2_nao_encontrada"
        });
      }

      bloquearAgendamentoPorStatus(ofertaAtual);
      const dados = await dadosAgendamento(req, clienteId);
      const oferta = storage.reprogramarOfertaManualV2Agendada(clienteId, req.params.id, dados, deps.storageOptions || {});

      return res.json({
        ok: true,
        oferta
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_reprogramacao_falhou"));
    }
  });

  router.post("/ofertas/:id/agendamento/cancelar", (req, res) => {
    try {
      const clienteId = cliente(req);
      const ofertaAtual = storage.buscarOfertaManualV2(clienteId, req.params.id, deps.storageOptions || {});
      if (!ofertaAtual) {
        return res.status(404).json({
          ok: false,
          erro: "oferta_manual_v2_nao_encontrada",
          motivo: "oferta_manual_v2_nao_encontrada"
        });
      }

      bloquearAgendamentoPorStatus(ofertaAtual);
      const oferta = storage.cancelarAgendamentoOfertaManualV2(clienteId, req.params.id, deps.storageOptions || {});

      return res.json({
        ok: true,
        oferta
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_cancelamento_agendamento_falhou"));
    }
  });

  router.delete("/ofertas/salvas", (req, res) => {
    try {
      const clienteId = clienteAutenticado(req, res);
      if (!clienteId) return undefined;

      const resultado = storage.excluirOfertasManuaisSalvasV2(clienteId, deps.storageOptions || {});
      return res.json({ ok: true, removidas: Number(resultado && resultado.removidas) || 0 });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_exclusao_salvas_falhou"));
    }
  });

  router.delete("/historico", (req, res) => {
    try {
      const clienteId = clienteAutenticado(req, res);
      if (!clienteId) return undefined;

      const resultado = storage.limparHistoricoManualV2(clienteId, deps.storageOptions || {});
      return res.json({ ok: true, removidas: Number(resultado && resultado.removidas) || 0 });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_limpeza_historico_falhou"));
    }
  });

  router.delete("/ofertas/:id", (req, res) => {
    try {
      const excluida = storage.excluirOfertaManualV2(cliente(req), req.params.id, deps.storageOptions || {});
      if (!excluida) {
        return res.status(404).json({
          ok: false,
          erro: "oferta_manual_v2_nao_encontrada",
          motivo: "oferta_manual_v2_nao_encontrada"
        });
      }

      return res.json({
        ok: true,
        excluida: true
      });
    } catch (e) {
      return res.status(statusErro(e)).json(payloadErro(e, "manual_v2_exclusao_falhou"));
    }
  });

  return router;
}

module.exports = criarRotasManualV2;
