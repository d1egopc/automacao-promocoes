const {
  listClientes
} = require("../../utils/storage");
const storagePadrao = require("./manual-offers.storage");
const {
  processarAgendamentosManuaisV2Cliente
} = require("./manual-scheduler");
const {
  autorizarProximoDespachoAutomaticoCliente,
  registrarTentativaDespachoAutomatico
} = require("./manual-auto-dispatch");
const { processarListasCliente } = require("./ofertas-v2-listas");
const { getEnginePool } = require("../engine/database");

const INTERVALO_PADRAO_MS = 60 * 1000;
const INTERVALO_MINIMO_MS = 30 * 1000;

const estado = {
  timer: null,
  rodando: false,
  intervalMs: 0
};

function texto(valor = "") {
  return String(valor ?? "").trim();
}

function inteiro(valor = 0) {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero >= 0 ? Math.floor(numero) : 0;
}

function intervaloManualV2Ms(valor = process.env.MANUAL_V2_SCHEDULER_INTERVAL_MS) {
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) return INTERVALO_PADRAO_MS;
  return Math.max(INTERVALO_MINIMO_MS, Math.floor(numero));
}

function loggerSeguro(deps = {}) {
  const logger = deps.logger || console;
  return typeof logger.log === "function" ? logger : console;
}

function logar(deps = {}, evento = "", dados = {}) {
  loggerSeguro(deps).log(`[MANUAL-V2-SCHEDULER] ${evento}`, dados);
}

function listarClientesComAgendadas(deps = {}) {
  const listarClientes = deps.listClientes || listClientes;
  const listarOfertas = deps.listarOfertasManuaisV2 || storagePadrao.listarOfertasManuaisV2;
  const clientes = Array.isArray(deps.clientes) ? deps.clientes : listarClientes();
  const storageOptions = deps.storageOptions || {};
  const resultado = [];

  for (const clienteId of clientes.map(texto).filter(Boolean)) {
    const ofertas = listarOfertas(clienteId, storageOptions)
      .filter((oferta) => texto(oferta.status).toLowerCase() === "agendada");
    if (ofertas.length) {
      resultado.push({
        clienteId,
        totalAgendadas: ofertas.length
      });
    }
  }

  return resultado;
}

function resumoResultadoOferta(item = {}) {
  const oferta = item.oferta || {};
  const resultado = item.resultado || {};
  return {
    ofertaId: texto(item.ofertaId || oferta.id),
    processado: item.processado === true,
    ok: item.ok === true,
    status: texto(oferta.status),
    motivo: texto(item.motivo),
    enviados: inteiro(resultado.enviados),
    erros: inteiro(resultado.erros)
  };
}

async function rodarCicloManualV2Scheduler(deps = {}) {
  if (estado.rodando) {
    return {
      ok: true,
      pulado: true,
      motivo: "ciclo_em_execucao"
    };
  }

  estado.rodando = true;
  try {
    const listarClientes = deps.listClientes || listClientes;
    const clientesBase = Array.isArray(deps.clientes) ? deps.clientes : listarClientes();
    const autorizarAutomatico = deps.autorizarProximoDespachoAutomaticoCliente || autorizarProximoDespachoAutomaticoCliente;
    const dependenciasAuto = {
      ...deps,
      lerConfigManualV2: deps.lerConfigManualV2 || storagePadrao.lerConfigManualV2,
      listarOfertasManuaisV2: deps.listarOfertasManuaisV2 || storagePadrao.listarOfertasManuaisV2,
      agendarOfertaManualV2Automaticamente: deps.agendarOfertaManualV2Automaticamente || storagePadrao.agendarOfertaManualV2Automaticamente
    };
    const autorizacoesAutomaticas = [];

    for (const clienteId of clientesBase.map(texto).filter(Boolean)) {
      try {
        autorizacoesAutomaticas.push(await autorizarAutomatico(clienteId, dependenciasAuto));
      } catch (e) {
        logar(deps, "despacho_automatico_erro_fail_open", {
          clienteId,
          erro: e.message || "despacho_automatico_falhou"
        });
      }
    }

    // Listas compartilham este mesmo ciclo do Manual V2; não há segundo timer.
    const processarListas = async (clienteId) => {
      try {
        return { clienteId, resultados: await (deps.processarListasCliente || processarListasCliente)(clienteId, { ...deps, intervalMs: intervaloManualV2Ms(deps.intervalMs) }) };
      } catch (e) {
        logar(deps, "listas_erro_fail_open", { clienteId, motivo: texto(e?.codigo || "listas_indisponiveis") });
        return { clienteId, erro: texto(e?.codigo || "listas_indisponiveis") };
      }
    };
    const pool = getEnginePool();
    const capacidade = Number(pool?.options?.max || 0);
    // A execução mantém um advisory por workspace. Reservar a maior parte
    // do pool para mutações, coordenador de transporte e demais fluxos.
    const concorrencia = pool ? Math.max(1, Math.floor(capacidade / 3)) : Math.max(1, clientesBase.length);
    const resultadosListas = [];
    for (let i = 0; i < clientesBase.length; i += concorrencia) {
      const lote = clientesBase.slice(i, i + concorrencia);
      resultadosListas.push(...await Promise.all(lote.map(processarListas)));
    }

    const clientes = listarClientesComAgendadas({ ...deps, clientes: clientesBase });
    const totalAgendadas = clientes.reduce((total, item) => total + item.totalAgendadas, 0);
    if (!totalAgendadas) {
      return {
        ok: true,
        semTrabalho: true,
        clientes: 0,
        totalAgendadas: 0,
        autorizacoesAutomaticas,
        resultadosListas
      };
    }

    logar(deps, "ciclo_iniciado", {
      clientes: clientes.length,
      totalAgendadas
    });

    const resultados = [];
    const processarCliente = deps.processarAgendamentosManuaisV2Cliente || processarAgendamentosManuaisV2Cliente;
    const registrarTentativaAuto = deps.registrarTentativaDespachoAutomatico || registrarTentativaDespachoAutomatico;
    for (const item of clientes) {
      const resultadoCliente = await processarCliente({
        clienteId: item.clienteId
      }, deps);
      resultados.push(resultadoCliente);

      for (const resultadoOferta of resultadoCliente.resultados || []) {
        try {
          registrarTentativaAuto(item.clienteId, resultadoOferta, {
            ...deps,
            lerConfigManualV2: deps.lerConfigManualV2 || storagePadrao.lerConfigManualV2,
            salvarConfigManualV2: deps.salvarConfigManualV2 || storagePadrao.salvarConfigManualV2
          });
        } catch (e) {
          logar(deps, "despacho_automatico_checkpoint_erro_fail_open", {
            clienteId: item.clienteId,
            ofertaId: texto(resultadoOferta.ofertaId || resultadoOferta.oferta?.id),
            erro: e.message || "despacho_automatico_checkpoint_falhou"
          });
        }
        const resumo = resumoResultadoOferta(resultadoOferta);
        if (resumo.processado || resumo.motivo) {
          logar(deps, "oferta_agendada_processada", {
            clienteId: item.clienteId,
            ...resumo
          });
        }
      }
    }

    logar(deps, "ciclo_finalizado", {
      clientes: clientes.length,
      totalAgendadas,
      processados: resultados.reduce((total, item) => total + inteiro(item.processados), 0)
    });

    return {
      ok: true,
      semTrabalho: false,
      clientes: clientes.length,
      totalAgendadas,
      autorizacoesAutomaticas,
      resultadosListas,
      resultados
    };
  } catch (e) {
    logar(deps, "erro_fail_open", {
      erro: e.message || "manual_v2_scheduler_falhou"
    });
    return {
      ok: false,
      erro: e.message || "manual_v2_scheduler_falhou"
    };
  } finally {
    estado.rodando = false;
  }
}

function iniciarManualV2Scheduler(deps = {}) {
  if (estado.timer) {
    return {
      ok: true,
      iniciado: false,
      motivo: "manual_v2_scheduler_ja_iniciado",
      intervalMs: estado.intervalMs
    };
  }

  const intervalMs = intervaloManualV2Ms(deps.intervalMs);
  const setIntervalFn = deps.setInterval || setInterval;
  const clearIntervalFn = deps.clearInterval || clearInterval;
  const defer = deps.defer || ((fn) => Promise.resolve().then(fn));
  const ciclo = () => rodarCicloManualV2Scheduler(deps);

  estado.intervalMs = intervalMs;
  estado.clearInterval = clearIntervalFn;
  estado.timer = setIntervalFn(() => {
    ciclo().catch((e) => {
      logar(deps, "erro_intervalo_fail_open", {
        erro: e.message || "manual_v2_scheduler_intervalo_falhou"
      });
    });
  }, intervalMs);

  if (estado.timer && typeof estado.timer.unref === "function") {
    estado.timer.unref();
  }

  defer(() => {
    ciclo().catch((e) => {
      logar(deps, "erro_startup_fail_open", {
        erro: e.message || "manual_v2_scheduler_startup_falhou"
      });
    });
  });

  return {
    ok: true,
    iniciado: true,
    intervalMs
  };
}

function pararManualV2Scheduler() {
  if (estado.timer && typeof estado.clearInterval === "function") {
    estado.clearInterval(estado.timer);
  }
  estado.timer = null;
  estado.rodando = false;
  estado.intervalMs = 0;
}

module.exports = {
  INTERVALO_PADRAO_MS,
  INTERVALO_MINIMO_MS,
  intervaloManualV2Ms,
  listarClientesComAgendadas,
  rodarCicloManualV2Scheduler,
  iniciarManualV2Scheduler,
  pararManualV2Scheduler
};
