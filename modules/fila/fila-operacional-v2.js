"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  getClienteJsonPath,
  getClientePath,
  listClientes,
  readClienteJson,
  writeClienteJson
} = require("../../utils/storage");
const {
  FILA_VIVA_ARQUIVO,
  FILA_HISTORICO_ARQUIVO,
  FILA_LEGADA_ARQUIVO,
  FILA_PROJECAO_LEVE_ARQUIVO,
  classificarItemFilaV2,
  projetarFilaV2,
  projetarItemFilaLeve,
  projetarFilaLeve,
  atualizarItemProjecaoLeveFila
} = require("./fila-v2-shadow");
const {
  atualizarProjecaoHotPorItem,
  removerProjecaoHotPorItem,
  reconciliarProjecaoHotDaFila
} = require("./fila-read-model-publico");
const manifestStateRepository = require("./fila-manifest-state.repository");
const filaThumbnailService = require("./fila-thumbnail.service");
const vivaProofTelemetry = require("./viva-proof-telemetry");
const { publicarReferenciasFilaViva, bootstrapReferenciasFilaViva,
  checksumCoberturaCheckpoint, coletarReferenciasFila, referenciasCompartilhadasValidas } = require("./fila-gc-references");
const terminalIndexShadow = require("./terminal-index-shadow");
const terminalIndexAuthority = require("./terminal-index-authority");
const mutationIntent = require("./viva-mutation-intent");
const removalFence = require("./viva-removal-fence");
const filaClaimsRepository = require("./fila-claims.repository");

const FILA_V2_MANIFEST_ARQUIVO = "fila-v2-manifest.json";
const FILA_V2_MANIFEST_VERSION_ATUAL = 2;
const FLAG_OPERACIONAL_ATIVA = "FILA_V2_OPERACIONAL_ATIVA";
const FLAG_ROLLOUT_ATIVO = "FILA_V2_OPERACIONAL_ROLLOUT";
const FLAG_CANARY_CLIENTES = "FILA_V2_OPERACIONAL_CANARY_CLIENTES";
const FLAG_BLOCKLIST_CLIENTES = "FILA_V2_OPERACIONAL_BLOCKLIST_CLIENTES";
const FLAG_2B1_SHADOW_ATIVA = "FILA_V2_2B1_SHADOW_ATIVA";
const FLAG_RECOVERY_AUTORIDADE = "FILA_V2_RECOVERY_AUTORIDADE";
const HISTORICO_INCREMENTAL_DIR = "fila-historico-incremental";
const HISTORICO_LEVE_INCREMENTAL_DIR = "fila-historico-leve-incremental";
const TAG_TELEMETRIA = "[FILA-V2-OPERACIONAL]";
const TAG_MANIFEST = "[FILA-V2-MANIFEST]";
const TAG_CANARY_WRITER = "[FILA-V2-CANARY-WRITE]";
const TAG_2C = "[FILA-V2-2C]";
const TAG_RECOVERY_COMPARACAO = "[FILA-V2-RECOVERY-COMPARACAO]";
const TAG_MANIFEST_STATE = "[FILA-V2-MANIFEST-STATE]";
const FLAG_CHECKPOINT_MUTACOES = "FILA_V2_CHECKPOINT_MUTACOES";
const FLAG_CHECKPOINT_INTERVALO_MS = "FILA_V2_CHECKPOINT_INTERVALO_MS";
const FLAG_CHECKPOINT_MAX_DIRTY_MS = "FILA_V2_CHECKPOINT_MAX_DIRTY_MS";
const FILA_VIVA_PROOF_ARQUIVO = "fila-viva.proof.json";
const FILA_LEGADA_PROOF_ARQUIVO = "fila.proof.json";
const FILA_V2_FILE_PROOF_VERSION = 1;
const DEFAULT_CHECKPOINT_MUTACOES = 25;
const DEFAULT_CHECKPOINT_INTERVALO_MS = 60_000;
const DEFAULT_CHECKPOINT_MAX_DIRTY_MS = 120_000;
const RECOVERY_COMPARACAO_THROTTLE_MS = 5 * 60 * 1000;
const RECOVERY_COMPARACAO_THROTTLE_MAX_ENTRADAS = 2048;
const RECOVERY_COMPARACAO_THROTTLE_TARGET_ENTRADAS = 1536;
const MANIFEST_STATE_THROTTLE_MS = 5 * 60 * 1000;
const MANIFEST_STATE_THROTTLE_MAX_ENTRADAS = 2048;
const MANIFEST_STATE_THROTTLE_TARGET_ENTRADAS = 1536;
const cacheChavesHistorico = new Map();
const cacheHistoricoLeve = new Map();
const bootstrapHistoricoLeveInicializado = new Map();
const recoveryComparacaoLogThrottle = new Map();
const manifestStateLogThrottle = new Map();
const pendenciasProjecaoLeve = new Map();
const projectionReadyProjecaoLeve = new Map();
const atualizacoesProjecaoAposCheckpoint = new Map();
const workspaceHealthGuardTentativas = new Map();

function texto(valor = "") {
  return String(valor || "").trim();
}

function textoCurto(valor = "", limite = 160) {
  return texto(valor).replace(/[\r\n]+/g, " ").slice(0, limite);
}

function clienteSeguro(clienteId = "admin") {
  return texto(clienteId || "admin") || "admin";
}

function agoraIso(agora = Date.now()) {
  const ms = Number(agora || Date.now());
  return new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString();
}

function statusItem(item = {}) {
  return texto(item.status || item.estado || "pendente").toLowerCase();
}

function idItem(item = {}, indice = -1) {
  return texto(
    item.id ||
    item.ofertaId ||
    item.oferta_id ||
    item.engineOfertaId ||
    item.engine_oferta_id ||
    item.idOferta
  ) || `indice:${indice}`;
}

function identidadePrimariaExataFilaV2(item = {}) {
  const identidade = idItem(item, -1);
  return identidade && !identidade.startsWith("indice:") ? identidade : "";
}

function normalizarEntradaViva(valor = {}, indice = 0, agora = Date.now()) {
  if (valor && typeof valor === "object" && valor.item && typeof valor.item === "object") {
    return {
      posicaoLegada: Number.isInteger(Number(valor.posicaoLegada)) ? Number(valor.posicaoLegada) : indice,
      bucket: valor.bucket || "viva",
      motivoBucket: valor.motivoBucket || "",
      status: valor.status || statusItem(valor.item),
      id: valor.id || idItem(valor.item, indice),
      item: valor.item
    };
  }

  const item = valor && typeof valor === "object" ? valor : {};
  const classificacao = classificarItemFilaV2(item, { agora });
  return {
    posicaoLegada: indice,
    bucket: classificacao.bucket || "viva",
    motivoBucket: classificacao.motivo || "normalizado_operacional",
    status: statusItem(item),
    id: idItem(item, indice),
    item
  };
}

function lista(valor) {
  return Array.isArray(valor) ? valor : [];
}

function modoRollout(valor = "") {
  const modo = texto(valor).toLowerCase();
  if (["legacy", "canary", "auto", "global"].includes(modo)) return modo;
  return "legacy";
}

function listaCanaryClientes(valor = "") {
  return [...new Set(
    texto(valor)
      .split(/[\s,;|]+/)
      .map(clienteSeguro)
      .filter(Boolean)
  )];
}

function resolverModoOperacional(env = process.env) {
  return {
    operacionalAtivo: flagAtiva(FLAG_OPERACIONAL_ATIVA, env),
    shadow2B1Ativo: flagAtiva(FLAG_2B1_SHADOW_ATIVA, env),
    rolloutOperacional: modoRollout(env?.[FLAG_ROLLOUT_ATIVO] || ""),
    canaryClientes: listaCanaryClientes(env?.[FLAG_CANARY_CLIENTES] || ""),
    blocklistClientes: listaCanaryClientes(env?.[FLAG_BLOCKLIST_CLIENTES] || "")
  };
}

function resultadoBooleanoSincrono(valor) {
  if (valor && typeof valor.then === "function") return null;
  if (typeof valor === "boolean") return valor;
  if (valor && typeof valor === "object") {
    if (typeof valor.elegivel === "boolean") return valor.elegivel;
    if (typeof valor.ativo === "boolean") return valor.ativo;
    if (typeof valor.ok === "boolean") return valor.ok;
  }
  return null;
}

function workspaceElegivelAuto(clienteId = "admin", contexto = {}) {
  const cliente = clienteSeguro(clienteId);
  const fonte = contexto && typeof contexto === "object" ? contexto : {};
  const avaliadores = [
    fonte.workspaceElegivelFilaV2,
    fonte.workspaceAtivoOperacional,
    fonte.usuarioAtivoOperacional
  ].filter(fn => typeof fn === "function");

  for (const avaliar of avaliadores) {
    try {
      const resultado = resultadoBooleanoSincrono(avaliar(cliente));
      if (resultado !== null) return resultado;
    } catch (_) {
      return false;
    }
  }

  if (fonte.workspaceExiste === true && fonte.workspaceAtivo === true) return true;
  if (fonte.usuario && typeof fonte.usuario === "object") return fonte.usuario.ativo === true;
  return false;
}

function deveUsarFilaV2Operacional(clienteId = "admin", env = process.env, contexto = {}) {
  const cliente = clienteSeguro(clienteId);
  const modo = resolverModoOperacional(env);
  if (modo.blocklistClientes.includes(cliente)) return false;
  if (modo.operacionalAtivo) return true;
  if (modo.rolloutOperacional === "global") return true;
  if (modo.rolloutOperacional === "canary") {
    return modo.canaryClientes.includes(cliente);
  }
  if (modo.rolloutOperacional === "auto") return workspaceElegivelAuto(cliente, contexto);
  return false;
}

function autoridadeRecovery(env = process.env) {
  const valor = texto(env?.[FLAG_RECOVERY_AUTORIDADE] || "").toLowerCase();
  return valor === "generation" ? "generation" : "mtime";
}

function normalizarEntradasViva(valor = [], agora = Date.now()) {
  return lista(valor).map((item, indice) => normalizarEntradaViva(item, indice, agora));
}

function caminhoJsonCliente(clienteId = "admin", arquivo = "", deps = {}) {
  const resolver = deps.getClienteJsonPath || getClienteJsonPath;
  return typeof resolver === "function" ? resolver(clienteSeguro(clienteId), arquivo) : "";
}

function caminhoSeguroArquivo(file = "", clienteId = "admin") {
  const normalizado = texto(file).replace(/\\/g, "/");
  if (!normalizado) return "";
  const cliente = clienteSeguro(clienteId).toLowerCase();
  const partes = normalizado.split("/").filter(Boolean);
  const indiceCliente = partes.findIndex(parte => parte.toLowerCase() === cliente);
  const seguro = indiceCliente >= 0
    ? partes.slice(indiceCliente).join("/")
    : partes.slice(-2).join("/");
  return textoCurto(seguro, 200);
}

function errnoSeguro(erro = {}) {
  const numero = Number(erro?.errno);
  return Number.isFinite(numero) ? numero : null;
}

function causaInternaArquivo(erro = {}, etapa = "write", causaPadrao = "") {
  const code = texto(erro?.code || erro?.codigo || "");
  const name = texto(erro?.name || "");
  const message = texto(erro?.message || "").toLowerCase();
  if (code === "ENOENT") return etapa === "stat" ? "arquivo_ausente" : "diretorio_ou_arquivo_ausente";
  if (["EACCES", "EPERM"].includes(code)) return "permissao";
  if (["EBUSY", "ELOCKED", "EAGAIN"].includes(code)) return "concorrencia_lock";
  if (code === "EXDEV") return "rename_atomic_write";
  if (["ENOSPC", "EIO"].includes(code)) return "write_parcial_ou_io";
  if (name === "SyntaxError") return "parse_invalido";
  if (name === "TypeError" && /circular|serialize|serializ/i.test(message)) return "erro_serializacao";
  if (/partial|parcial/.test(message)) return "write_parcial";
  if (/generation|geracao|geração/.test(message)) return "geracao_inconsistente";
  if (/item.*invalid|item.*invalido|item_invalido/.test(message)) return "item_invalido";
  return texto(causaPadrao || erro?.message || etapa);
}

function detalheErroArquivo(erro = {}, etapa = "write", causaInterna = "") {
  const causa = causaInternaArquivo(erro, etapa, causaInterna);
  return {
    etapa,
    codigoErro: textoCurto(erro?.code || erro?.codigo || erro?.name || causa || etapa, 80),
    errno: errnoSeguro(erro),
    causaInterna: textoCurto(causa, 160)
  };
}

function caminhoDirCliente(clienteId = "admin", deps = {}) {
  const resolver = deps.getClientePath || getClientePath;
  if (typeof resolver === "function") return resolver(clienteSeguro(clienteId));
  const filaPath = caminhoJsonCliente(clienteId, FILA_VIVA_ARQUIVO, deps);
  return filaPath ? path.dirname(filaPath) : "";
}

function tamanhoArquivo(file = "", fsImpl = fs) {
  try {
    return file && fsImpl.existsSync(file) ? fsImpl.statSync(file).size : 0;
  } catch {
    return 0;
  }
}

function statArquivoSeguro(file = "", fsImpl = fs) {
  try {
    if (!file || !fsImpl.existsSync(file)) return { existe: false, bytes: 0, mtimeMs: 0 };
    const stat = fsImpl.statSync(file);
    return {
      existe: true,
      bytes: Number(stat.size || 0),
      size: Number(stat.size || 0),
      mtimeMs: Number(stat.mtimeMs || 0),
      ctimeMs: Number.isFinite(Number(stat.ctimeMs)) ? Number(stat.ctimeMs) : null,
      ino: Number.isFinite(Number(stat.ino)) ? Number(stat.ino) : null,
      dev: Number.isFinite(Number(stat.dev)) ? Number(stat.dev) : null
    };
  } catch {
    return { existe: false, bytes: 0, mtimeMs: 0 };
  }
}

function gerarFileRevision() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return crypto.randomBytes(16).toString("hex");
}

function proofArquivo(clienteId = "admin", arquivo = "", dados = {}, stat = {}, agora = Date.now()) {
  const generation = Number.isInteger(Number(dados.generation))
    ? Number(dados.generation)
    : Number(dados.targetGeneration || 0);
  return {
    proofVersion: FILA_V2_FILE_PROOF_VERSION,
    clienteId: clienteSeguro(clienteId),
    arquivo: texto(arquivo),
    generation,
    targetGeneration: generation,
    fileRevision: texto(dados.fileRevision),
    contentHash: /^[a-f0-9]{64}$/.test(String(dados.contentHash || ""))
      ? String(dados.contentHash)
      : "",
    size: Number(stat.size ?? stat.bytes ?? 0),
    mtimeMs: Number(stat.mtimeMs || 0),
    ctimeMs: Number.isFinite(Number(stat.ctimeMs)) ? Number(stat.ctimeMs) : null,
    ino: Number.isFinite(Number(stat.ino)) ? Number(stat.ino) : null,
    dev: Number.isFinite(Number(stat.dev)) ? Number(stat.dev) : null,
    publishedAt: agoraIso(agora)
  };
}

function publicarProofArquivo(clienteId = "admin", arquivoProof = "", proof = {}, deps = {}) {
  const escritor = deps.writeClienteJson || writeClienteJson;
  if (typeof escritor !== "function") return { ok: false, motivo: "writeClienteJson_indisponivel" };
  const telemetry = deps.vivaProofTelemetry || vivaProofTelemetry.obterOuCriarContexto(clienteId, deps, {
    caller: deps.caller || deps.origem
  });
  let renameStartedMonotonicNs = null;
  const hooksRenameProof = telemetry && arquivoProof === FILA_VIVA_PROOF_ARQUIVO
    ? {
        beforeRename: () => {
          renameStartedMonotonicNs = vivaProofTelemetry.monotonicNs();
        },
        afterRename: ({ renameMs } = {}) => vivaProofTelemetry.emit(telemetry, "proof_rename", {
          generation: proof?.generation ?? proof?.targetGeneration,
          fileRevision: proof?.fileRevision,
          proof,
          sucesso: true,
          detalhes: {
            renameStartedMonotonicNs,
            renameDoneMonotonicNs: vivaProofTelemetry.monotonicNs(),
            renameMs: Number.isFinite(Number(renameMs)) ? Number(renameMs) : null
          }
        }, deps)
      }
    : undefined;
  try {
    const ok = escritor(clienteSeguro(clienteId), arquivoProof, proof, hooksRenameProof);
    vivaProofTelemetry.emit(telemetry, "proof_publish_done", {
      generation: proof?.generation ?? proof?.targetGeneration,
      fileRevision: proof?.fileRevision,
      proof,
      sucesso: ok !== false
    }, deps);
    return {
      ok: ok !== false,
      motivo: ok === false ? "proof_write_false" : "proof_escrito",
      proof
    };
  } catch (erro) {
    vivaProofTelemetry.emit(telemetry, "proof_publish_done", {
      generation: proof?.generation ?? proof?.targetGeneration,
      fileRevision: proof?.fileRevision,
      proof,
      sucesso: false,
      error: erro
    }, deps);
    return {
      ok: false,
      motivo: "proof_write_error",
      erro: erro?.message || "erro_proof",
      proof
    };
  }
}

function publicarProofFilaViva(clienteId = "admin", dados = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const caminho = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const stat = statArquivoSeguro(caminho, fsImpl);
  if (!stat.existe) return { ok: false, motivo: "fila_viva_inexistente_para_proof" };
  let contentHash = String(dados.contentHash || "");
  if (!/^[a-f0-9]{64}$/.test(contentHash)) {
    const hashArquivo = typeof deps.hashArquivo === "function"
      ? deps.hashArquivo
      : mutationIntent.hashArquivo;
    contentHash = String(hashArquivo(caminho) || "");
  }
  if (!/^[a-f0-9]{64}$/.test(contentHash)) {
    return { ok: false, motivo: "content_hash_invalido" };
  }
  const proof = proofArquivo(cliente, FILA_VIVA_ARQUIVO, { ...dados, contentHash }, stat, deps.agora || Date.now());
  if (!proof.fileRevision) return { ok: false, motivo: "file_revision_invalido", proof };
  const telemetry = deps.vivaProofTelemetry || vivaProofTelemetry.obterOuCriarContexto(cliente, deps, {
    caller: deps.caller || deps.origem || deps.motivo
  });
  vivaProofTelemetry.emit(telemetry, "proof_publish_begin", {
    generation: proof.generation,
    fileRevision: proof.fileRevision,
    proof,
    sucesso: true
  }, deps);
  const resultado = publicarProofArquivo(cliente, FILA_VIVA_PROOF_ARQUIVO, proof, {
    ...deps,
    vivaProofTelemetry: telemetry
  });
  if (resultado.ok === true) vivaProofTelemetry.registrarPublicacao(telemetry, proof, deps);
  return resultado;
}

function projecaoLeveVazia(clienteId = "admin", agora = Date.now()) {
  return {
    versao: 1,
    clienteId: clienteSeguro(clienteId),
    geradoEm: agoraIso(agora),
    total: 0,
    contadores: {
      total: 0,
      emDistribuicao: 0,
      enviados: 0,
      naoEnviados: 0
    },
    itens: []
  };
}

function normalizarProjecaoLeve(valor = {}, clienteId = "admin", agora = Date.now()) {
  if (!valor || typeof valor !== "object" || !Array.isArray(valor.itens)) {
    return projecaoLeveVazia(clienteId, agora);
  }
  return {
    ...valor,
    versao: 1,
    clienteId: clienteSeguro(valor.clienteId || clienteId),
    total: valor.itens.length,
    contadores: valor.contadores || projecaoLeveVazia(clienteId, agora).contadores,
    itens: valor.itens
  };
}

function lerProjecaoLeve(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const caminho = caminhoJsonCliente(cliente, FILA_PROJECAO_LEVE_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(caminho, null, fsImpl);
  if (!leitura.ok && !["arquivo_ausente", "arquivo_vazio"].includes(leitura.motivo)) {
    return {
      ok: false,
      motivo: leitura.motivo,
      erro: leitura.erro,
      projecao: projecaoLeveVazia(cliente, deps.agora || Date.now()),
      bytes: leitura.bytes || 0,
      existe: false
    };
  }
  return {
    ok: true,
    motivo: leitura.ok ? "projecao_lida" : "projecao_inicializada",
    projecao: normalizarProjecaoLeve(leitura.valor, cliente, deps.agora || Date.now()),
    bytes: leitura.bytes || 0,
    existe: leitura.ok === true
  };
}

function lerItensFilaVivaParaProjecaoLeve(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const caminho = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(caminho, [], fsImpl);
  if (!leitura.ok && !["arquivo_ausente", "arquivo_vazio"].includes(leitura.motivo)) {
    return {
      ok: false,
      motivo: leitura.motivo,
      erro: leitura.erro,
      itens: [],
      bytes: leitura.bytes || 0
    };
  }
  const entradas = normalizarEntradasViva(leitura.valor, deps.agora || Date.now())
    .filter(entrada => entrada.item && typeof entrada.item === "object");
  return {
    ok: true,
    motivo: leitura.ok ? "fila_viva_lida" : "fila_viva_ausente",
    itens: entradas.map(entrada => entrada.item),
    bytes: leitura.bytes || 0
  };
}

function assinaturaArquivoProjecao(file = "", deps = {}) {
  const fsImpl = deps.fs || fs;
  if (!file || typeof fsImpl.statSync !== "function") return null;
  try {
    const stat = fsImpl.statSync(file, { bigint: true });
    if (!stat.isFile()) return null;
    return {
      size: Number(stat.size || 0),
      mtimeMs: Number(stat.mtimeMs || 0),
      dev: String(stat.dev || ""),
      ino: String(stat.ino || "")
    };
  } catch {
    return null;
  }
}

function mesmaAssinaturaArquivo(a = null, b = null) {
  return Boolean(a && b) && a.size === b.size && a.mtimeMs === b.mtimeMs &&
    (!a.dev || !b.dev || a.dev === b.dev) && (!a.ino || !b.ino || a.ino === b.ino);
}

function formaComparavelProjecao(projecao = {}) {
  if (!projecao || typeof projecao !== "object") return null;
  const { geradoEm, ...semGeradoEm } = projecao;
  return semGeradoEm;
}

async function reconstruirProjecaoLeveAposCheckpoint(clienteId = "admin", params = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const caminhoViva = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const caminhoLegado = caminhoJsonCliente(cliente, FILA_LEGADA_ARQUIVO, deps);
  const revision = texto(params.checkpointRevision);
  const target = Number(params.targetGeneration);
  const lerCheckpointState = deps.lerCheckpointState || manifestStateRepository.lerStateObservacional;
  const stateInicial = await lerCheckpointState(cliente, deps);
  const state = stateInicial.state;
  const proof = state?.legacyFileProof;
  if (stateInicial.ok !== true || !revision || !Number.isSafeInteger(target) ||
      state?.durableCheckpointGeneration !== target || state?.vivaGeneration !== target ||
      state?.pendingCheckpointRevision || proof?.fileRevision !== revision || proof?.generation !== target ||
      !/^[a-f0-9]{64}$/.test(String(proof?.contentHash || ""))) {
    projectionReadyProjecaoLeve.set(cliente, false);
    return { ok: false, clienteId: cliente, motivo: "checkpoint_projecao_autoridade_invalida" };
  }
  const proofValido = validarProofPublicado(cliente, {
    prefixo: "legacy", arquivoDados: FILA_LEGADA_ARQUIVO,
    arquivoProof: FILA_LEGADA_PROOF_ARQUIVO,
    generation: target, proofDb: proof
  }, deps);
  if (proofValido.ok !== true) {
    projectionReadyProjecaoLeve.set(cliente, false);
    return { ok: false, clienteId: cliente, motivo: proofValido.motivo || "checkpoint_proof_invalido" };
  }
  const assinaturaLegadoAntes = assinaturaArquivoProjecao(caminhoLegado, deps);
  const assinaturaAntes = assinaturaArquivoProjecao(caminhoViva, deps);
  if (!assinaturaAntes || !assinaturaLegadoAntes) {
    return { ok: false, clienteId: cliente, motivo: "checkpoint_fonte_inexistente_ou_ilegivel" };
  }

  const agora = params.agora || deps.agora || Date.now();
  let filaPublicada;
  let projecaoPreparada;
  let hashes;
  let sharedRefs;
  if (params.checkpointSnapshot) {
    const snapshot = params.checkpointSnapshot;
    if (snapshot.contentHash !== proof.contentHash ||
        snapshot.projecao?.clienteId !== cliente ||
        snapshot.projecao?.versao !== 1 ||
        !Array.isArray(snapshot.projecao?.itens) ||
        snapshot.projecao.total !== snapshot.projecao.itens.length ||
        !Array.isArray(snapshot.hashes) ||
        (snapshot.sharedRefs !== undefined && !referenciasCompartilhadasValidas(snapshot.sharedRefs)) ||
        snapshot.hashes.some((hash, index) => !/^[a-f0-9]{32,64}$/.test(hash) ||
          (index > 0 && snapshot.hashes[index - 1] >= hash))) {
      projectionReadyProjecaoLeve.set(cliente, false);
      return { ok: false, clienteId: cliente, motivo: "checkpoint_snapshot_worker_invalido" };
    }
    projecaoPreparada = snapshot.projecao;
    hashes = snapshot.hashes;
    sharedRefs = snapshot.sharedRefs;
  } else {
    // Recovery path only: the regular checkpoint supplies the compact worker snapshot.
    try {
      const fsImpl = deps.fs || fs;
      const raw = await fsImpl.promises.readFile(caminhoLegado, "utf8");
      if (crypto.createHash("sha256").update(raw).digest("hex") !== proof.contentHash) {
        throw new Error("checkpoint_snapshot_hash_mismatch");
      }
      filaPublicada = JSON.parse(raw);
      if (!Array.isArray(filaPublicada)) throw new Error("checkpoint_snapshot_invalido");
    } catch {
      projectionReadyProjecaoLeve.set(cliente, false);
      return { ok: false, clienteId: cliente, motivo: "checkpoint_snapshot_ilegivel" };
    }
  }
  if (!mesmaAssinaturaArquivo(assinaturaLegadoAntes, assinaturaArquivoProjecao(caminhoLegado, deps)) ||
      !mesmaAssinaturaArquivo(assinaturaAntes, assinaturaArquivoProjecao(caminhoViva, deps))) {
    projectionReadyProjecaoLeve.set(cliente, false);
    return { ok: false, clienteId: cliente, motivo: "checkpoint_fonte_alterada" };
  }
  try {
    let itensProjetados;
    if (!projecaoPreparada) {
      const viva = lerItensFilaVivaParaProjecaoLeve(cliente, { ...deps, agora });
      if (viva.ok !== true) throw new Error("fila_viva_ilegivel");
      ({ hashes, sharedRefs } = coletarReferenciasFila(filaPublicada, cliente));
      itensProjetados = viva.itens;
    } else {
      itensProjetados = projecaoPreparada.itens;
    }
    const projected = coletarReferenciasFila(itensProjetados, cliente, sharedRefs !== undefined);
    const coverage = new Set(hashes);
    const sharedCoverage = new Set(sharedRefs);
    if (projected.hashes.some(hash => !coverage.has(hash)) ||
        projected.sharedRefs.some(key => !sharedCoverage.has(key))) {
      throw new Error("checkpoint_projecao_referencias_inconsistentes");
    }
  }
  catch {
    projectionReadyProjecaoLeve.set(cliente, false);
    return { ok: false, clienteId: cliente, motivo: "checkpoint_referencias_invalidas" };
  }
  const coverage = {
    versao: 1, clienteId: cliente, checkpointRevision: revision, targetGeneration: target,
    proof: { fileRevision: proof.fileRevision, generation: proof.generation,
      size: proof.size, mtimeMs: proof.mtimeMs, contentHash: proof.contentHash,
      identity: assinaturaLegadoAntes.dev && assinaturaLegadoAntes.ino
        ? `${assinaturaLegadoAntes.dev}:${assinaturaLegadoAntes.ino}` : "" },
    hashes,
    ...(sharedRefs === undefined ? {} : { sharedRefs })
  };
  coverage.checksum = checksumCoberturaCheckpoint(coverage);
  const bootstrap = bootstrapProjecaoLeveCliente(cliente, {
    ...(projecaoPreparada ? { projecaoPronta: projecaoPreparada } : { fila: filaPublicada }),
    gcCoverage: coverage,
    agora
  }, deps);
  if (bootstrap.ok !== true || !bootstrap.projecao) {
    projectionReadyProjecaoLeve.set(cliente, false);
    return {
      ok: false,
      clienteId: cliente,
      motivo: bootstrap.motivo || "projecao_checkpoint_bootstrap_falhou",
      bootstrap
    };
  }

  const assinaturaDepois = assinaturaArquivoProjecao(caminhoViva, deps);
  const assinaturaLegadoDepois = assinaturaArquivoProjecao(caminhoLegado, deps);
  if (!mesmaAssinaturaArquivo(assinaturaAntes, assinaturaDepois) ||
      !mesmaAssinaturaArquivo(assinaturaLegadoAntes, assinaturaLegadoDepois)) {
    projectionReadyProjecaoLeve.set(cliente, false);
    return {
      ok: false,
      clienteId: cliente,
      motivo: "fila_viva_alterada_durante_projecao",
      bootstrap
    };
  }

  const stateFinal = await lerCheckpointState(cliente, deps);
  if (stateFinal.ok !== true || stateFinal.state?.vivaGeneration !== target ||
      stateFinal.state?.durableCheckpointGeneration !== target ||
      stateFinal.state?.legacyFileProof?.fileRevision !== revision ||
      stateFinal.state?.pendingCheckpointRevision) {
    projectionReadyProjecaoLeve.set(cliente, false);
    return { ok: false, clienteId: cliente, motivo: "checkpoint_projecao_generation_alterada" };
  }

  const leitura = lerProjecaoLeve(cliente, { ...deps, agora });
  if (leitura.ok !== true || JSON.stringify(formaComparavelProjecao(leitura.projecao)) !==
      JSON.stringify(formaComparavelProjecao(bootstrap.projecao))) {
    projectionReadyProjecaoLeve.set(cliente, false);
    return {
      ok: false,
      clienteId: cliente,
      motivo: "projecao_checkpoint_conteudo_inconsistente",
      bootstrap,
      leitura
    };
  }

  if (typeof deps.validarProjecaoAposCheckpoint !== "function") {
    projectionReadyProjecaoLeve.set(cliente, false);
    return {
      ok: false,
      clienteId: cliente,
      motivo: "projecao_checkpoint_validacao_nao_configurada",
      bootstrap
    };
  }
  if (typeof deps.validarProjecaoAposCheckpoint === "function") {
    let validacao;
    try {
      validacao = await deps.validarProjecaoAposCheckpoint({
        clienteId: cliente,
        agora,
        checkpointRevision: params.checkpointRevision || "",
        targetGeneration: params.targetGeneration || 0,
        projecao: leitura.projecao,
        filaViva: assinaturaDepois
      });
    } catch (erro) {
      projectionReadyProjecaoLeve.set(cliente, false);
      return {
        ok: false,
        clienteId: cliente,
        motivo: "projecao_checkpoint_validacao_falhou",
        erro: erro?.message || "validacao_projecao_falhou",
        bootstrap
      };
    }
    if (validacao?.ok !== true) {
      projectionReadyProjecaoLeve.set(cliente, false);
      return {
        ok: false,
        clienteId: cliente,
        motivo: validacao?.motivo || "projecao_checkpoint_fontes_inconsistentes",
        validacao,
        bootstrap
      };
    }
  }

  return {
    ok: true,
    clienteId: cliente,
    motivo: "projecao_checkpoint_confirmada",
    fonte: "checkpoint_mesclado_confirmado",
    bootstrap,
    leitura,
    filaViva: assinaturaDepois
  };
}

function agendarProjecaoLeveAposCheckpoint(clienteId = "admin", params = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  let estado = atualizacoesProjecaoAposCheckpoint.get(cliente);
  if (!estado) {
    estado = { pendente: null, promise: null };
    atualizacoesProjecaoAposCheckpoint.set(cliente, estado);
  }
  estado.pendente = { params: { ...params }, deps: { ...deps } };
  if (!estado.promise) {
    estado.promise = (async () => {
      await Promise.resolve();
      let resultado = { ok: false, motivo: "projecao_checkpoint_nao_executada" };
      while (estado.pendente) {
        const atual = estado.pendente;
        estado.pendente = null;
        try {
          resultado = await reconstruirProjecaoLeveAposCheckpoint(cliente, atual.params, atual.deps);
        } catch (erro) {
          projectionReadyProjecaoLeve.set(cliente, false);
          resultado = {
            ok: false,
            clienteId: cliente,
            motivo: "projecao_checkpoint_execucao_falhou",
            erro: erro?.message || "erro_projecao_checkpoint"
          };
        }
      }
      return resultado;
    })().finally(() => {
      atualizacoesProjecaoAposCheckpoint.delete(cliente);
    });
  }
  return { ok: true, agendado: true, clienteId: cliente, promise: estado.promise };
}

function bootstrapProjecaoLeveSeAusente(clienteId = "admin", leituraProjecao = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const bootstrapFilaVivaPermitido = deps.bootstrapProjecaoLeveDeFilaViva === true;
  if (leituraProjecao.existe === true || deps.bootstrapProjecaoLeve === false || !bootstrapFilaVivaPermitido) {
    return {
      ok: true,
      pulou: true,
      motivo: leituraProjecao.existe === true ? "projecao_existente" : "bootstrap_desativado",
      projecao: leituraProjecao.projecao
    };
  }
  const leituraViva = lerItensFilaVivaParaProjecaoLeve(cliente, deps);
  if (leituraViva.ok !== true) {
    return {
      ok: false,
      motivo: leituraViva.motivo,
      erro: leituraViva.erro,
      projecao: leituraProjecao.projecao,
      bytesLidosViva: leituraViva.bytes || 0
    };
  }
  return {
    ok: true,
    pulou: false,
    motivo: "bootstrap_fila_viva",
    projecao: projetarFilaLeve(leituraViva.itens, {
      clienteId: cliente,
      agora: deps.agora || Date.now()
    }),
    fonte: "fila_viva",
    totalBootstrap: leituraViva.itens.length,
    bytesLidosViva: leituraViva.bytes || 0
  };
}

function escreverProjecaoLeve(clienteId = "admin", projecao = {}, deps = {}) {
  const escritor = deps.writeClienteJson || writeClienteJson;
  const cliente = clienteSeguro(clienteId);
  if (typeof escritor !== "function") {
    return { ok: false, motivo: "writeClienteJson_indisponivel" };
  }
  try {
    const normalizada = normalizarProjecaoLeve(projecao, cliente, deps.agora || Date.now());
    const ok = escritor(cliente, FILA_PROJECAO_LEVE_ARQUIVO, normalizada);
    return {
      ok: ok !== false,
      motivo: ok === false ? "write_retorno_false" : "projecao_leve_escrita",
      bytesProjecaoLeve: tamanhoJsonBytes(normalizada),
      total: normalizada.total
    };
  } catch (erro) {
    return {
      ok: false,
      motivo: "erro_escrita_projecao_leve",
      erro: erro?.message || "erro_projecao_leve"
    };
  }
}

function estadoPendenteProjecaoLeve(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const existente = pendenciasProjecaoLeve.get(cliente);
  if (existente) return existente;
  const leitura = lerProjecaoLeve(cliente, deps);
  const bootstrap = bootstrapProjecaoLeveSeAusente(cliente, leitura, deps);
  const estado = {
    clienteId: cliente,
    projecao: bootstrap.projecao || leitura.projecao,
    deps,
    timer: null,
    dirty: false,
    alteracoes: 0,
    erroLeitura: leitura.ok === true ? "" : leitura.motivo,
    bootstrap,
    inicializadoNestaExecucao: true
  };
  pendenciasProjecaoLeve.set(cliente, estado);
  return estado;
}

function flushProjecaoLeveCliente(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const estado = pendenciasProjecaoLeve.get(cliente);
  if (!estado || estado.dirty !== true) {
    return { ok: true, pulou: true, motivo: "sem_dirty_projecao_leve" };
  }
  if (estado.timer) {
    clearTimeout(estado.timer);
    estado.timer = null;
  }
  const alteracoes = estado.alteracoes;
  const escrita = escreverProjecaoLeve(cliente, estado.projecao, { ...estado.deps, ...deps });
  if (escrita.ok === true) {
    estado.dirty = false;
    estado.alteracoes = 0;
  }
  return {
    ...escrita,
    alteracoes,
    clienteId: cliente
  };
}

function agendarFlushProjecaoLeve(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const estado = pendenciasProjecaoLeve.get(cliente);
  if (!estado || estado.timer) {
    return { ok: true, agendado: Boolean(estado?.timer), motivo: "flush_ja_agendado" };
  }
  estado.timer = setTimeout(() => {
    try {
      flushProjecaoLeveCliente(cliente, deps);
    } catch (erro) {
      logOperacional(deps.logger, {
        versao: 1,
        evento: "projecao_leve_flush_erro",
        clienteId: cliente,
        erro: erro?.message || "erro_flush_projecao_leve"
      });
    }
  }, 0);
  if (typeof estado.timer.unref === "function") estado.timer.unref();
  return { ok: true, agendado: true, motivo: "flush_agendado" };
}

function atualizarProjecaoLeveIncremental(clienteId = "admin", item = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId || item?.clienteId || "admin");
  try {
    const estado = estadoPendenteProjecaoLeve(cliente, deps);
    const itemCliente = { ...(item || {}), clienteId: cliente };
    estado.projecao = atualizarProjecaoHotPorItem(estado.projecao, itemCliente, {
      clienteId: cliente,
      agoraMs: deps.agora || Date.now()
    });
    estado.deps = { ...estado.deps, ...deps };
    estado.dirty = true;
    estado.alteracoes += 1;
    const flush = deps.flushProjecaoLeveSincrono === true
      ? flushProjecaoLeveCliente(cliente, deps)
      : agendarFlushProjecaoLeve(cliente, deps);
    return {
      ok: true,
      motivo: "projecao_leve_atualizada_incremental",
      clienteId: cliente,
      agendado: flush.agendado === true,
      flush,
      total: estado.projecao.total,
      bytesProjecaoLeve: tamanhoJsonBytes(estado.projecao),
      duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  } catch (erro) {
    return {
      ok: false,
      motivo: "erro_projecao_leve_incremental",
      erro: erro?.message || "erro_projecao_leve",
      clienteId: cliente,
      duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  }
}

function removerProjecaoLeveIncremental(clienteId = "admin", item = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId || item?.clienteId || "admin");
  try {
    const estado = estadoPendenteProjecaoLeve(cliente, deps);
    const itemCliente = { ...(item || {}), clienteId: cliente };
    estado.projecao = removerProjecaoHotPorItem(estado.projecao, itemCliente, {
      clienteId: cliente,
      agoraMs: deps.agora || Date.now()
    });
    estado.deps = { ...estado.deps, ...deps };
    estado.dirty = true;
    estado.alteracoes += 1;
    const flush = deps.flushProjecaoLeveSincrono === true
      ? flushProjecaoLeveCliente(cliente, deps)
      : agendarFlushProjecaoLeve(cliente, deps);
    return {
      ok: true,
      motivo: "projecao_leve_removida_incremental",
      clienteId: cliente,
      agendado: flush.agendado === true,
      flush,
      total: estado.projecao.total,
      bytesProjecaoLeve: tamanhoJsonBytes(estado.projecao),
      duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  } catch (erro) {
    return {
      ok: false,
      motivo: "erro_projecao_leve_remove_incremental",
      erro: erro?.message || "erro_projecao_leve",
      clienteId: cliente,
      duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  }
}

function bootstrapProjecaoLeveCliente(clienteId = "admin", params = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId || params.clienteId || "admin");
  const agora = params.agora || deps.agora || Date.now();
  let fonte = "parametros";
  let itens = [];
  let leituraMs = 0;

  if (params.projecaoPronta) {
    fonte = "checkpoint_worker";
  } else if (Array.isArray(params.fila)) {
    itens = params.fila.filter(item => clienteSeguro(item?.clienteId || "admin") === cliente);
  } else if (params.usarFilaViva === true) {
    const inicioLeitura = process.hrtime.bigint();
    const leitura = lerItensFilaVivaParaProjecaoLeve(cliente, { ...deps, agora });
    leituraMs = Math.round(Number(process.hrtime.bigint() - inicioLeitura) / 1e6);
    if (leitura.ok !== true) {
      return {
        ok: false,
        motivo: leitura.motivo || "fila_viva_leitura_falhou",
        erro: leitura.erro,
        clienteId: cliente,
        fonte: "fila_viva",
        leituraMs,
        totalMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
      };
    }
    fonte = "fila_viva";
    itens = Array.isArray(leitura?.itens) ? leitura.itens : [];
  } else {
    const inicioLeitura = process.hrtime.bigint();
    itens = lerFilaLegada(cliente, { ...deps, agora });
    leituraMs = Math.round(Number(process.hrtime.bigint() - inicioLeitura) / 1e6);
    fonte = "fila_json_legado";
  }

  const inicioProjecao = process.hrtime.bigint();
  const projecao = params.projecaoPronta
    ? { ...params.projecaoPronta }
    : projetarFilaLeve(itens, { clienteId: cliente, agora });
  if (params.gcCoverage) projecao.gcCoverage = params.gcCoverage;
  const projecaoMs = Math.round(Number(process.hrtime.bigint() - inicioProjecao) / 1e6);
  const escrita = escreverProjecaoLeve(cliente, projecao, { ...deps, agora });
  if (escrita.ok === true) {
    const anterior = pendenciasProjecaoLeve.get(cliente);
    if (anterior?.timer) clearTimeout(anterior.timer);
    pendenciasProjecaoLeve.set(cliente, {
      clienteId: cliente,
      projecao,
      deps,
      timer: null,
      dirty: false,
      alteracoes: 0,
      erroLeitura: "",
      bootstrap: {
        ok: true,
        pulou: false,
        motivo: "bootstrap_explicito",
        fonte,
        totalBootstrap: projecao.total
      },
      inicializadoNestaExecucao: true
    });
    projectionReadyProjecaoLeve.set(cliente, true);
  }
  return {
    ok: escrita.ok === true,
    motivo: escrita.motivo,
    clienteId: cliente,
    fonte,
    total: projecao.total,
    bytesProjecaoLeve: escrita.bytesProjecaoLeve || tamanhoJsonBytes(projecao),
    leituraMs,
    projecaoMs,
    totalMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6),
    projecao,
    escrita
  };
}

function reconciliarProjecaoHotPublicaCliente(clienteId = "admin", params = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId || params.clienteId || "admin");
  const agora = params.agora || deps.agora || Date.now();
  const filaMemoria = Array.isArray(params.fila) ? params.fila : [];
  const reconciliacao = reconciliarProjecaoHotDaFila(filaMemoria, {
    clienteId: cliente,
    agoraMs: agora
  });
  const escrita = escreverProjecaoLeve(cliente, reconciliacao.projecao, { ...deps, agora });
  if (escrita.ok === true) {
    const anterior = pendenciasProjecaoLeve.get(cliente);
    if (anterior?.timer) clearTimeout(anterior.timer);
    pendenciasProjecaoLeve.set(cliente, {
      clienteId: cliente,
      projecao: reconciliacao.projecao,
      deps,
      timer: null,
      dirty: false,
      alteracoes: 0,
      erroLeitura: "",
      bootstrap: {
        ok: true,
        pulou: false,
        motivo: "reconcile_fila_memoria",
        fonte: "fila_memoria",
        totalBootstrap: reconciliacao.projecao.total
      },
      inicializadoNestaExecucao: true
    });
    projectionReadyProjecaoLeve.set(cliente, true);
  } else {
    projectionReadyProjecaoLeve.set(cliente, false);
  }
  if (params.motivo === "carregarFila") {
    const filaV2Bootstrap = filaMemoria.length
      ? projetarFilaV2(filaMemoria, { agora })
      : null;
    void bootstrapReferenciasFilaViva(cliente, {
      getClienteJsonPath: deps.getClienteJsonPath || getClienteJsonPath,
      writeClienteJson: deps.writeClienteJson || writeClienteJson,
      fs: deps.fs || fs,
      entradas: filaV2Bootstrap?.viva,
      logger: deps.logger
    });
  }
  return {
    ok: escrita.ok === true,
    motivo: escrita.ok === true ? "projecao_hot_publica_reconciliada" : escrita.motivo,
    clienteId: cliente,
    projectionReady: escrita.ok === true,
    fonte: reconciliacao.fonte,
    arquivo: reconciliacao.arquivo,
    total: reconciliacao.projecao.total,
    bytesProjecaoLeve: escrita.bytesProjecaoLeve || tamanhoJsonBytes(reconciliacao.projecao),
    reconcileMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6),
    escrita
  };
}

function projectionReadyProjecaoHotPublica(clienteId = "admin") {
  return projectionReadyProjecaoLeve.get(clienteSeguro(clienteId)) === true;
}

function resetarEstadoProjecaoLeveParaTeste(clienteId = "") {
  const alvo = texto(clienteId || "");
  if (alvo) {
    const cliente = clienteSeguro(alvo);
    const estado = pendenciasProjecaoLeve.get(cliente);
    if (estado?.timer) clearTimeout(estado.timer);
    pendenciasProjecaoLeve.delete(cliente);
    atualizacoesProjecaoAposCheckpoint.delete(cliente);
    projectionReadyProjecaoLeve.delete(cliente);
    return;
  }
  for (const estado of pendenciasProjecaoLeve.values()) {
    if (estado?.timer) clearTimeout(estado.timer);
  }
  pendenciasProjecaoLeve.clear();
  atualizacoesProjecaoAposCheckpoint.clear();
  projectionReadyProjecaoLeve.clear();
}

function publicarProofFilaLegada(clienteId = "admin", dados = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const caminho = caminhoJsonCliente(cliente, FILA_LEGADA_ARQUIVO, deps);
  const stat = statArquivoSeguro(caminho, fsImpl);
  if (!stat.existe) return { ok: false, motivo: "fila_legada_inexistente_para_proof" };
  const proof = proofArquivo(cliente, FILA_LEGADA_ARQUIVO, dados, stat, deps.agora || Date.now());
  if (!proof.fileRevision) return { ok: false, motivo: "file_revision_invalido", proof };
  return publicarProofArquivo(cliente, FILA_LEGADA_PROOF_ARQUIVO, proof, deps);
}

function numeroProofEstrito(valor) {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero >= 0 ? numero : null;
}

function normalizarProofAutoridade(valor = null) {
  if (!valor || typeof valor !== "object") return null;
  const proofVersion = numeroProofEstrito(valor.proofVersion);
  const generation = numeroProofEstrito(valor.generation ?? valor.targetGeneration);
  const size = numeroProofEstrito(valor.size);
  const mtimeMs = Number(valor.mtimeMs);
  const fileRevision = texto(valor.fileRevision);
  if (proofVersion !== FILA_V2_FILE_PROOF_VERSION ||
      generation === null ||
      size === null ||
      !Number.isFinite(mtimeMs) ||
      !fileRevision) {
    return null;
  }
  return {
    proofVersion,
    clienteId: texto(valor.clienteId),
    arquivo: texto(valor.arquivo),
    generation,
    targetGeneration: generation,
    fileRevision,
    contentHash: /^[a-f0-9]{64}$/.test(String(valor.contentHash || "")) ? valor.contentHash : "",
    size,
    mtimeMs,
    ctimeMs: Number.isFinite(Number(valor.ctimeMs)) ? Number(valor.ctimeMs) : null,
    ino: Number.isFinite(Number(valor.ino)) ? Number(valor.ino) : null,
    dev: Number.isFinite(Number(valor.dev)) ? Number(valor.dev) : null
  };
}

function numeroOpcional(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

function textoOpcional(valor) {
  const resultado = texto(valor);
  return resultado || null;
}

function deveTelemetriaProofMismatch(clienteId = "admin", deps = {}) {
  return vivaProofTelemetry.canarioAtivo(clienteId, deps?.env || process.env);
}

function motivoDivergenciaProof(cliente, config, proofDb, proofArquivo) {
  const comparacoes = [
    ["proof_db_cliente_mismatch", proofDb.clienteId === cliente],
    ["proof_arquivo_cliente_mismatch", proofArquivo.clienteId === cliente],
    ["proof_db_arquivo_mismatch", proofDb.arquivo === config.arquivoDados],
    ["proof_arquivo_nome_mismatch", proofArquivo.arquivo === config.arquivoDados],
    ["proof_db_generation_mismatch", proofDb.generation === Number(config.generation)],
    ["proof_arquivo_generation_mismatch", proofArquivo.generation === Number(config.generation)],
    ["proof_file_revision_mismatch", proofDb.fileRevision === proofArquivo.fileRevision],
    ["proof_size_mismatch", proofDb.size === proofArquivo.size],
    ["proof_mtime_mismatch", mtimeCompatível(proofDb.mtimeMs, proofArquivo.mtimeMs)]
  ];
  return comparacoes.find(([, ok]) => !ok)?.[0] || `${config.prefixo}_proof_mismatch`;
}

function diagnosticoProofMismatch(cliente, config, leituraProof, proofArquivo, deps, rejectionReason) {
  if (config.prefixo !== "viva" || !deveTelemetriaProofMismatch(cliente, deps)) return null;
  const bruto = leituraProof?.valor && typeof leituraProof.valor === "object"
    ? leituraProof.valor
    : {};
  const stat = statArquivoSeguro(caminhoJsonCliente(cliente, config.arquivoDados, deps), deps.fs || fs);
  return {
    proofPresent: leituraProof?.ok === true,
    proofGeneration: proofArquivo?.generation ?? numeroOpcional(bruto.generation ?? bruto.targetGeneration),
    proofFileRevision: proofArquivo?.fileRevision || textoOpcional(bruto.fileRevision),
    proofSize: proofArquivo?.size ?? numeroOpcional(bruto.size),
    proofMtimeMs: proofArquivo?.mtimeMs ?? numeroOpcional(bruto.mtimeMs),
    proofPublishedAt: textoOpcional(bruto.publishedAt),
    proofFileMtimeMs: leituraProof?.ok === true ? numeroOpcional(leituraProof.mtimeMs) : null,
    statSize: stat.existe ? Number(stat.size ?? stat.bytes) : null,
    statMtimeMs: stat.existe ? numeroOpcional(stat.mtimeMs) : null,
    rejectionReason
  };
}

function idadeMs(timestampMs, agoraMs) {
  const timestamp = numeroOpcional(timestampMs);
  if (timestamp === null) return null;
  return Math.max(0, agoraMs - timestamp);
}

function montarTelemetriaProofMismatch(cliente, state, validacao, deps = {}) {
  if (!deveTelemetriaProofMismatch(cliente, deps)) return null;
  const agoraMs = numeroOpcional(deps.agora) ?? Date.now();
  const repo = repositoryManifestState(deps);
  let checkpoint = null;
  try {
    if (typeof repo?.obterUltimoCheckpointConfirmado === "function") {
      checkpoint = repo.obterUltimoCheckpointConfirmado(cliente);
    }
  } catch {}
  const durableGeneration = numeroOpcional(state?.durableCheckpointGeneration);
  if (checkpoint && numeroOpcional(checkpoint.targetGeneration) !== durableGeneration) checkpoint = null;
  const checkpointId = textoOpcional(checkpoint?.checkpointRevision) || textoOpcional(state?.legacyFileProof?.fileRevision);
  const checkpointConfirmedAtMs = numeroOpcional(checkpoint?.confirmedAtMs);
  const proofMtimeMs = numeroOpcional(validacao?.proofMtimeMs);
  const proofPublishedAtMs = validacao?.proofPublishedAt ? Date.parse(validacao.proofPublishedAt) : NaN;
  const proofObservedAtMs = Number.isFinite(proofPublishedAtMs)
    ? proofPublishedAtMs
    : (numeroOpcional(validacao?.proofFileMtimeMs) ?? proofMtimeMs);
  let monotonicNs = null;
  try {
    monotonicNs = typeof process.hrtime?.bigint === "function"
      ? process.hrtime.bigint().toString()
      : null;
  } catch {}
  return {
    workspaceKey: hashWorkspaceLog(cliente),
    observedAtUtc: new Date(agoraMs).toISOString(),
    observedMonotonicNs: monotonicNs,
    dbVivaGeneration: state?.vivaGeneration ?? null,
    dbDurableCheckpointGeneration: state?.durableCheckpointGeneration ?? null,
    dbDirtyGeneration: state?.dirtyGeneration ?? null,
    fileRevision: state?.vivaFileProof?.fileRevision || null,
    proofPresent: validacao?.proofPresent === true,
    proofGeneration: validacao?.proofGeneration ?? null,
    proofFileRevision: validacao?.proofFileRevision || null,
    proofSize: validacao?.proofSize ?? null,
    proofMtimeMs: validacao?.proofMtimeMs ?? null,
    proofPublishedAt: validacao?.proofPublishedAt || null,
    proofFileMtimeMs: validacao?.proofFileMtimeMs ?? null,
    statSize: validacao?.statSize ?? null,
    statMtimeMs: validacao?.statMtimeMs ?? null,
    lastCheckpointConfirmedAgeMs: idadeMs(checkpointConfirmedAtMs, agoraMs),
    lastCheckpointConfirmedId: checkpointId,
    proofAgeMs: idadeMs(proofObservedAtMs, agoraMs),
    rejectionReason: validacao?.rejectionReason || validacao?.motivo || "viva_proof_mismatch"
  };
}

function mtimeCompatível(a, b) {
  return Math.abs(Number(a || 0) - Number(b || 0)) <= 1;
}

function dirtyGenerationCoerente(vivaGeneration, durableCheckpointGeneration, dirtyGeneration) {
  if (vivaGeneration === durableCheckpointGeneration) return dirtyGeneration === null;
  return Number.isInteger(dirtyGeneration) &&
    dirtyGeneration > durableCheckpointGeneration &&
    dirtyGeneration <= vivaGeneration;
}

function validarStateRecoveryGenerationBase(state = {}) {
  const vivaGeneration = numeroProofEstrito(state.vivaGeneration);
  const durableCheckpointGeneration = numeroProofEstrito(state.durableCheckpointGeneration);
  const revision = numeroProofEstrito(state.revision);
  const dirtyGeneration = state.dirtyGeneration === null
    ? null
    : numeroProofEstrito(state.dirtyGeneration);
  if (vivaGeneration === null || durableCheckpointGeneration === null || revision === null) {
    return { ok: false, motivo: "generation_invalida" };
  }
  if (durableCheckpointGeneration > vivaGeneration) {
    return { ok: false, motivo: "generation_invalida" };
  }
  if (!dirtyGenerationCoerente(vivaGeneration, durableCheckpointGeneration, dirtyGeneration)) {
    return { ok: false, motivo: "generation_invalida" };
  }
  return { ok: true, vivaGeneration, durableCheckpointGeneration, revision, dirtyGeneration };
}

function validarStateRecoveryGeneration(state = {}) {
  const base = validarStateRecoveryGenerationBase(state);
  if (!base.ok) return base;
  const { vivaGeneration, revision } = base;
  if (state.authorityReady !== true ||
      Number(state.authorityReadyGeneration) !== vivaGeneration ||
      !Number.isInteger(Number(state.authorityReadyRevision)) ||
      Number(state.authorityReadyRevision) > revision) {
    return { ok: false, motivo: "authority_not_ready" };
  }
  if (state.pendingCheckpointRevision || state.pendingCheckpointTargetGeneration !== null) {
    return { ok: false, motivo: "pending_ambiguo" };
  }
  return base;
}

function validarManifestoRecoveryGeneration(clienteId = "admin", state = {}, deps = {}) {
  const leitura = lerManifestoFilaV2(clienteId, deps);
  if (leitura.ok !== true) return { ok: false, motivo: leitura.motivo || "manifest_ausente" };
  const manifesto = leitura.manifesto || {};
  if (Number(manifesto.vivaGeneration) !== Number(state.vivaGeneration) ||
      Number(manifesto.durableCheckpointGeneration) !== Number(state.durableCheckpointGeneration) ||
      (manifesto.dirtyGeneration ?? null) !== (state.dirtyGeneration ?? null)) {
    return { ok: false, motivo: "manifest_mismatch" };
  }
  return { ok: true, manifesto };
}

function validarProofPublicado(clienteId = "admin", config = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const proofDb = normalizarProofAutoridade(config.proofDb);
  if (!proofDb) return { ok: false, motivo: `${config.prefixo}_proof_ausente` };

  const proofPath = caminhoJsonCliente(cliente, config.arquivoProof, deps);
  const leituraProof = lerJsonArquivoDireto(proofPath, null, fsImpl);
  if (leituraProof.ok !== true) {
    const motivo = `${config.prefixo}_proof_ausente`;
    return {
      ok: false,
      motivo,
      ...(diagnosticoProofMismatch(cliente, config, leituraProof, null, deps, "proof_ausente") || {})
    };
  }
  const proofArquivo = normalizarProofAutoridade(leituraProof.valor);
  if (!proofArquivo) {
    const motivo = `${config.prefixo}_proof_mismatch`;
    return {
      ok: false,
      motivo,
      ...(diagnosticoProofMismatch(cliente, config, leituraProof, null, deps, "proof_payload_invalido") || {})
    };
  }

  const generationEsperada = Number(config.generation);
  if (proofDb.clienteId !== cliente ||
      proofArquivo.clienteId !== cliente ||
      proofDb.arquivo !== config.arquivoDados ||
      proofArquivo.arquivo !== config.arquivoDados ||
      proofDb.generation !== generationEsperada ||
      proofArquivo.generation !== generationEsperada ||
      proofDb.fileRevision !== proofArquivo.fileRevision ||
      proofDb.contentHash !== proofArquivo.contentHash ||
      proofDb.size !== proofArquivo.size ||
      !mtimeCompatível(proofDb.mtimeMs, proofArquivo.mtimeMs)) {
    const motivo = `${config.prefixo}_proof_mismatch`;
    return {
      ok: false,
      motivo,
      ...(diagnosticoProofMismatch(
        cliente,
        config,
        leituraProof,
        proofArquivo,
        deps,
        motivoDivergenciaProof(cliente, config, proofDb, proofArquivo)
      ) || {})
    };
  }

  const stat = statArquivoSeguro(caminhoJsonCliente(cliente, config.arquivoDados, deps), fsImpl);
  if (!stat.existe) return { ok: false, motivo: "arquivo_ausente" };
  if (Number(stat.size ?? stat.bytes) !== proofArquivo.size ||
      !mtimeCompatível(stat.mtimeMs, proofArquivo.mtimeMs)) {
    return {
      ok: false,
      motivo: "stat_mismatch",
      arquivo: config.arquivoDados,
      proofSize: proofArquivo.size,
      statSize: Number(stat.size ?? stat.bytes),
      proofMtimeMs: proofArquivo.mtimeMs,
      statMtimeMs: stat.mtimeMs
    };
  }

  return { ok: true, proof: proofArquivo, stat };
}

function validarEstadoFisicoRecoveryGeneration(clienteId = "admin", state = {}, deps = {}) {
  const stateValido = validarStateRecoveryGeneration(state);
  if (!stateValido.ok) return stateValido;

  const manifesto = validarManifestoRecoveryGeneration(clienteId, state, deps);
  if (!manifesto.ok) return manifesto;

  const vivaProof = validarProofPublicado(clienteId, {
    prefixo: "viva",
    arquivoDados: FILA_VIVA_ARQUIVO,
    arquivoProof: FILA_VIVA_PROOF_ARQUIVO,
    generation: state.vivaGeneration,
    proofDb: state.vivaFileProof
  }, deps);
  if (!vivaProof.ok) {
    const proofMismatchTelemetry = ["viva_proof_mismatch", "viva_proof_ausente"].includes(vivaProof.motivo)
      ? montarTelemetriaProofMismatch(clienteId, state, vivaProof, deps)
      : null;
    return {
      ...vivaProof,
      ...(proofMismatchTelemetry ? { proofMismatchTelemetry } : {})
    };
  }

  if (Number(state.vivaGeneration) === Number(state.durableCheckpointGeneration)) {
    const legacyProof = validarProofPublicado(clienteId, {
      prefixo: "legacy",
      arquivoDados: FILA_LEGADA_ARQUIVO,
      arquivoProof: FILA_LEGADA_PROOF_ARQUIVO,
      generation: state.durableCheckpointGeneration,
      proofDb: state.legacyFileProof
    }, deps);
    if (!legacyProof.ok) return legacyProof;
  }

  return { ok: true, manifesto: manifesto.manifesto, vivaProof: vivaProof.proof };
}

function tamanhoJsonBytes(valor) {
  try {
    return Buffer.byteLength(JSON.stringify(valor), "utf8");
  } catch {
    return 0;
  }
}

function numeroLimite(valor, padrao, minimo, maximo) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return padrao;
  return Math.min(maximo, Math.max(minimo, Math.floor(numero)));
}

function politicaCheckpointLegado(env = process.env) {
  return {
    mutacoes: numeroLimite(env?.[FLAG_CHECKPOINT_MUTACOES], DEFAULT_CHECKPOINT_MUTACOES, 1, 1000),
    intervaloMs: numeroLimite(env?.[FLAG_CHECKPOINT_INTERVALO_MS], DEFAULT_CHECKPOINT_INTERVALO_MS, 5_000, 3_600_000),
    maxDirtyMs: numeroLimite(env?.[FLAG_CHECKPOINT_MAX_DIRTY_MS], DEFAULT_CHECKPOINT_MAX_DIRTY_MS, 5_000, 3_600_000)
  };
}

function logOperacional(logger = console, payload = {}) {
  try {
    const destino = logger && typeof logger.log === "function" ? logger : console;
    destino.log(TAG_TELEMETRIA, JSON.stringify(payload));
  } catch {}
}

function log2C(logger = console, payload = {}) {
  try {
    const destino = logger && typeof logger.log === "function" ? logger : console;
    destino.log(TAG_2C, JSON.stringify(payload));
  } catch {}
}

function logManifest(logger = console, payload = {}) {
  try {
    const destino = logger && typeof logger.log === "function" ? logger : console;
    destino.log(TAG_MANIFEST, JSON.stringify(payload));
  } catch {}
}

function logRecoveryComparacao(logger = console, payload = {}) {
  try {
    const destino = logger && typeof logger.log === "function" ? logger : console;
    destino.log(TAG_RECOVERY_COMPARACAO, JSON.stringify(payload));
  } catch {}
}

function logManifestState(logger = console, payload = {}) {
  try {
    const destino = logger && typeof logger.log === "function" ? logger : console;
    const publico = { ...payload };
    const cliente = publico.clienteId;
    delete publico.clienteId;
    if (cliente) publico.workspaceKey = hashWorkspaceLog(cliente);
    destino.log(TAG_MANIFEST_STATE, JSON.stringify(publico));
  } catch {}
}

function logRecoveryAuthority(logger = console, payload = {}, agora = Date.now()) {
  const cliente = clienteSeguro(payload.clienteId || "admin");
  const resultado = texto(payload.resultado || "recovery_authority");
  if (!deveLogarManifestState(cliente, resultado, agora)) return;
  logManifestState(logger, payload);
}

function hashCurto(valor = "") {
  return crypto.createHash("sha1").update(String(valor || "")).digest("hex").slice(0, 12);
}

function hashWorkspaceLog(valor = "") {
  return crypto.createHash("sha256").update(String(valor || "")).digest("hex").slice(0, 12);
}

function classificarDbIndisponibilidade(resultado = {}, comparacao = {}, erro = null) {
  const motivo = String(
    resultado?.motivo ||
    resultado?.codigo ||
    erro?.code ||
    erro?.name ||
    erro?.message ||
    ""
  ).toLowerCase();
  if (motivo === "pool_indisponivel" || motivo.includes("pool")) return "pool_ausente";
  if (motivo === "state_ausente" || motivo.includes("linha_ausente")) return "linha_ausente_bootstrap";
  if (/(timeout|etimedout|57014)/i.test(motivo)) return "timeout";
  if (/(econn|connection|socket|enotfound|refused)/i.test(motivo)) return "conexao";
  if (comparacao?.resultado === "db_indisponivel" && resultado?.ok !== false) {
    return "comparacao_sem_estado";
  }
  return "query_falhou";
}

function resultadoDbIndisponivel(resultado = {}) {
  return resultado?.dbIndisponivel === true || String(resultado?.motivo || "") === "db_indisponivel";
}

function lerJsonArquivoDireto(file = "", fallback = null, fsImpl = fs) {
  if (!file) {
    return {
      ok: false,
      motivo: "caminho_indisponivel",
      valor: fallback,
      bytes: 0,
      etapa: "path",
      codigoErro: "caminho_indisponivel",
      errno: null,
      causaInterna: "caminho_indisponivel"
    };
  }
  let etapa = "stat";
  try {
    if (!fsImpl.existsSync(file)) {
      const tmpExiste = fsImpl.existsSync(`${file}.tmp`);
      return {
        ok: false,
        motivo: tmpExiste ? "arquivo_principal_ausente_tmp_presente" : "arquivo_ausente",
        valor: fallback,
        bytes: 0,
        etapa: "stat",
        codigoErro: tmpExiste ? "arquivo_principal_ausente_tmp_presente" : "arquivo_ausente",
        errno: null,
        causaInterna: tmpExiste ? "arquivo_principal_ausente_tmp_presente" : "arquivo_ausente"
      };
    }
    etapa = "read";
    const textoArquivo = fsImpl.readFileSync(file, "utf8");
    const bytes = Buffer.byteLength(textoArquivo || "", "utf8");
    if (!textoArquivo.trim()) {
      return {
        ok: false,
        motivo: "arquivo_vazio",
        valor: fallback,
        bytes,
        etapa: "read",
        codigoErro: "arquivo_vazio",
        errno: null,
        causaInterna: "arquivo_vazio"
      };
    }
    etapa = "parse";
    const valor = JSON.parse(textoArquivo);
    etapa = "stat";
    const stat = statArquivoSeguro(file, fsImpl);
    return { ok: true, motivo: "ok", valor, bytes, mtimeMs: stat.mtimeMs || 0 };
  } catch (erro) {
    const stat = statArquivoSeguro(file, fsImpl);
    const parseInvalido = etapa === "parse" || erro instanceof SyntaxError;
    const detalhe = detalheErroArquivo(
      erro,
      parseInvalido ? "parse" : etapa,
      parseInvalido ? "parse_invalido" : `erro_${etapa}`
    );
    return {
      ok: false,
      motivo: "json_corrompido",
      erro: erro?.message || "erro_json",
      valor: fallback,
      bytes: stat.bytes || tamanhoArquivo(file, fsImpl),
      mtimeMs: stat.mtimeMs || 0,
      ...detalhe
    };
  }
}

function lerFilaLegada(clienteId = "admin", deps = {}) {
  const leitor = deps.readClienteJson || readClienteJson;
  try {
    const valor = typeof leitor === "function"
      ? leitor(clienteSeguro(clienteId), FILA_LEGADA_ARQUIVO, [])
      : [];
    return Array.isArray(valor) ? valor : [];
  } catch {
    return [];
  }
}

function numeroManifesto(valor, padrao = 0) {
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero < 0) return padrao;
  return Math.floor(numero);
}

function numeroManifestoEstrito(valor) {
  return Number.isInteger(valor) && valor >= 0 ? valor : null;
}

function normalizarManifestoFilaV2(valor = {}, clienteId = "admin", agora = Date.now()) {
  const bruto = valor && typeof valor === "object" ? valor : {};
  const manifestVersion = numeroManifesto(bruto.manifestVersion ?? bruto.version, 1);
  const vivaGeneration = numeroManifesto(bruto.vivaGeneration, 0);
  const temDurableCheckpointGeneration = Object.prototype.hasOwnProperty.call(
    bruto,
    "durableCheckpointGeneration"
  );
  const durableCheckpointGeneration = Math.min(
    vivaGeneration,
    temDurableCheckpointGeneration
      ? numeroManifesto(bruto.durableCheckpointGeneration, 0)
      : 0
  );
  const dirtyGeneration = vivaGeneration > durableCheckpointGeneration
    ? Math.min(
        vivaGeneration,
        Math.max(
          durableCheckpointGeneration + 1,
          numeroManifesto(bruto.dirtyGeneration, durableCheckpointGeneration + 1)
        )
      )
    : null;
  return {
    version: manifestVersion,
    manifestVersion,
    clienteId: clienteSeguro(clienteId),
    vivaGeneration,
    checkpointGeneration: durableCheckpointGeneration,
    durableCheckpointGeneration,
    dirtyGeneration,
    itemCount: numeroManifesto(bruto.itemCount, 0),
    lastMutationAt: texto(bruto.lastMutationAt || ""),
    lastCheckpointAt: texto(bruto.lastCheckpointAt || ""),
    lastDurableCheckpointAt: texto(bruto.lastDurableCheckpointAt || bruto.lastCheckpointAt || ""),
    lastVivaWriteReason: texto(bruto.lastVivaWriteReason || ""),
    lastCheckpointReason: texto(bruto.lastCheckpointReason || ""),
    vivaFileProof: bruto.vivaFileProof && typeof bruto.vivaFileProof === "object" ? bruto.vivaFileProof : null,
    legacyFileProof: bruto.legacyFileProof && typeof bruto.legacyFileProof === "object" ? bruto.legacyFileProof : null,
    updatedAt: texto(bruto.updatedAt || agoraIso(agora))
  };
}

function lerManifestoFilaV2(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const file = caminhoJsonCliente(cliente, FILA_V2_MANIFEST_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(file, null, fsImpl);
  if (!leitura.ok) {
    if (!["arquivo_ausente", "arquivo_vazio"].includes(leitura.motivo)) {
      logManifest(deps.logger, {
        evento: "manifest_read_error",
        clienteId: cliente,
        motivo: leitura.motivo,
        erro: leitura.erro || "",
        bytes: leitura.bytes || 0
      });
    }
    return {
      ok: false,
      motivo: leitura.motivo,
      erro: leitura.erro || "",
      manifesto: normalizarManifestoFilaV2({}, cliente, deps.agora || Date.now()),
      bytes: leitura.bytes || 0
    };
  }
  return {
    ok: true,
    motivo: "ok",
    manifesto: normalizarManifestoFilaV2(leitura.valor, cliente, deps.agora || Date.now()),
    bytes: leitura.bytes || 0,
    mtimeMs: leitura.mtimeMs || 0
  };
}

function avaliarRecoveryPeloManifesto(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const file = caminhoJsonCliente(cliente, FILA_V2_MANIFEST_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(file, null, fsImpl);
  if (!leitura.ok) {
    return {
      available: false,
      motivo: leitura.motivo,
      recoveryNeeded: false,
      vivaGeneration: 0,
      checkpointGeneration: 0,
      manifesto: null
    };
  }

  const bruto = leitura.valor && typeof leitura.valor === "object" ? leitura.valor : {};
  const manifestVersion = numeroManifestoEstrito(bruto.manifestVersion ?? bruto.version);
  const vivaGeneration = numeroManifestoEstrito(bruto.vivaGeneration);
  const durableCheckpointGeneration = numeroManifestoEstrito(bruto.durableCheckpointGeneration);
  const valido = manifestVersion !== null &&
    manifestVersion >= FILA_V2_MANIFEST_VERSION_ATUAL &&
    vivaGeneration !== null &&
    durableCheckpointGeneration !== null &&
    durableCheckpointGeneration <= vivaGeneration;

  if (!valido) {
    return {
      available: false,
      motivo: manifestVersion !== null && manifestVersion < FILA_V2_MANIFEST_VERSION_ATUAL
        ? "manifesto_v1_sem_durable"
        : "manifesto_invalido",
      recoveryNeeded: false,
      vivaGeneration: 0,
      checkpointGeneration: 0,
      durableCheckpointGeneration: 0,
      manifesto: null
    };
  }

  return {
    available: true,
    motivo: "ok",
    recoveryNeeded: vivaGeneration > durableCheckpointGeneration,
    vivaGeneration,
    checkpointGeneration: durableCheckpointGeneration,
    durableCheckpointGeneration,
    manifesto: {
      manifestVersion,
      vivaGeneration,
      checkpointGeneration: durableCheckpointGeneration,
      durableCheckpointGeneration,
      dirtyGeneration: bruto.dirtyGeneration === null
        ? null
        : numeroManifestoEstrito(bruto.dirtyGeneration)
    }
  };
}

function classificarComparacaoRecovery(mtimeRecoveryNeeded = false, manifestDecision = {}) {
  if (!manifestDecision.available) return "manifest_indisponivel";
  if (Boolean(mtimeRecoveryNeeded) === Boolean(manifestDecision.recoveryNeeded)) return "equivalente";
  if (manifestDecision.recoveryNeeded && !mtimeRecoveryNeeded) return "manifest_recuperaria_mtime_nao";
  return "mtime_recuperaria_manifest_nao";
}

function podarThrottleRecoveryComparacao(agora = Date.now()) {
  if (recoveryComparacaoLogThrottle.size < RECOVERY_COMPARACAO_THROTTLE_MAX_ENTRADAS) return;
  for (const [chave, timestamp] of recoveryComparacaoLogThrottle.entries()) {
    if (agora - timestamp >= RECOVERY_COMPARACAO_THROTTLE_MS) {
      recoveryComparacaoLogThrottle.delete(chave);
    }
  }
  if (recoveryComparacaoLogThrottle.size < RECOVERY_COMPARACAO_THROTTLE_MAX_ENTRADAS) return;
  const ordenadas = [...recoveryComparacaoLogThrottle.entries()]
    .sort((a, b) => a[1] - b[1]);
  const remover = Math.max(0, recoveryComparacaoLogThrottle.size - RECOVERY_COMPARACAO_THROTTLE_TARGET_ENTRADAS);
  for (let i = 0; i < remover; i += 1) {
    recoveryComparacaoLogThrottle.delete(ordenadas[i][0]);
  }
}

function deveLogarComparacaoRecovery(clienteId = "admin", resultadoComparacao = "", agora = Date.now()) {
  if (resultadoComparacao !== "equivalente" && resultadoComparacao !== "manifest_indisponivel") return true;
  const chave = `${clienteSeguro(clienteId)}|${resultadoComparacao}`;
  const ultimo = recoveryComparacaoLogThrottle.get(chave) || 0;
  if (agora - ultimo < RECOVERY_COMPARACAO_THROTTLE_MS) return false;
  podarThrottleRecoveryComparacao(agora);
  recoveryComparacaoLogThrottle.set(chave, agora);
  return true;
}

function resetarThrottleRecoveryComparacaoParaTeste() {
  recoveryComparacaoLogThrottle.clear();
}

function tamanhoThrottleRecoveryComparacaoParaTeste() {
  return recoveryComparacaoLogThrottle.size;
}

function podarThrottleManifestState(agora = Date.now()) {
  if (manifestStateLogThrottle.size < MANIFEST_STATE_THROTTLE_MAX_ENTRADAS) return;
  for (const [chave, timestamp] of manifestStateLogThrottle.entries()) {
    if (agora - timestamp >= MANIFEST_STATE_THROTTLE_MS) {
      manifestStateLogThrottle.delete(chave);
    }
  }
  if (manifestStateLogThrottle.size < MANIFEST_STATE_THROTTLE_MAX_ENTRADAS) return;
  const ordenadas = [...manifestStateLogThrottle.entries()]
    .sort((a, b) => a[1] - b[1]);
  const remover = Math.max(0, manifestStateLogThrottle.size - MANIFEST_STATE_THROTTLE_TARGET_ENTRADAS);
  for (let i = 0; i < remover; i += 1) {
    manifestStateLogThrottle.delete(ordenadas[i][0]);
  }
}

function deveLogarManifestState(clienteId = "admin", resultado = "", agora = Date.now()) {
  if (resultado !== "db_json_equivalente" && resultado !== "db_indisponivel") return true;
  const chave = `${clienteSeguro(clienteId)}|${resultado}`;
  const ultimo = manifestStateLogThrottle.get(chave) || 0;
  if (agora - ultimo < MANIFEST_STATE_THROTTLE_MS) return false;
  podarThrottleManifestState(agora);
  manifestStateLogThrottle.set(chave, agora);
  return true;
}

function resetarThrottleManifestStateParaTeste() {
  manifestStateLogThrottle.clear();
}

function tamanhoThrottleManifestStateParaTeste() {
  return manifestStateLogThrottle.size;
}

function repositoryManifestState(deps = {}) {
  return deps.manifestStateRepository || manifestStateRepository;
}

function deveUsarManifestStatePostgres(clienteId = "admin", deps = {}) {
  if (deps.manifestStatePostgres === false) return false;
  if (!deveUsarFilaV2Operacional(clienteId, deps.env || process.env, deps)) return false;
  if (deps.manifestStateRepository) return true;
  return Boolean(process.env.DATABASE_URL);
}

function compararDbJsonManifestState(clienteId = "admin", dbResultado = {}, jsonManifest = {}, contexto = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const repo = repositoryManifestState(deps);
  const dbState = dbResultado?.state || null;
  const comparacao = typeof repo.compararDbJson === "function"
    ? repo.compararDbJson(dbState, jsonManifest)
    : { resultado: dbState ? "db_json_indisponivel" : "db_indisponivel" };
  const motivoDb = texto(dbResultado?.motivo || "");
  const resultado = resultadoDbIndisponivel(dbResultado)
    ? "db_indisponivel"
    : dbResultado?.ok === false
      ? (motivoDb === "arquivo_viva_falhou"
        ? "arquivo_viva_falhou"
        : motivoDb === "mutacao_viva_nao_confirmada"
          ? "mutacao_viva_nao_confirmada"
          : motivoDb || "mutacao_nao_confirmada")
      : comparacao.resultado;
  const agora = contexto.agora || deps.agora || Date.now();

  if (deveLogarManifestState(cliente, resultado, agora)) {
    logManifestState(deps.logger, {
      versao: 1,
      evento: contexto.evento || "db_json_comparacao",
      clienteId: cliente,
      resultado,
      motivo: contexto.motivo || dbResultado?.motivo || "",
      mtimeRecoveryNeeded: contexto.mtimeRecoveryNeeded,
      dbRevision: dbState?.revision ?? null,
      dbVivaGeneration: dbState?.vivaGeneration ?? null,
      dbDurableCheckpointGeneration: dbState?.durableCheckpointGeneration ?? null,
      dbDirtyGeneration: dbState?.dirtyGeneration ?? null,
      dbAuthorityReady: dbState?.authorityReady === true,
      dbAuthorityReadyGeneration: dbState?.authorityReadyGeneration ?? null,
      dbAuthorityReadyRevision: dbState?.authorityReadyRevision ?? null,
      jsonVivaGeneration: jsonManifest?.vivaGeneration ?? null,
      jsonDurableCheckpointGeneration: jsonManifest?.durableCheckpointGeneration ?? null,
      jsonDirtyGeneration: jsonManifest?.dirtyGeneration ?? null,
      ...(resultado === "db_indisponivel"
        ? {
            dbDisponibilidade: classificarDbIndisponibilidade(dbResultado, comparacao),
            dbMotivo: textoCurto(dbResultado?.motivo || "db_indisponivel", 120)
          }
        : {})
    });
  }

  return { ...comparacao, resultado };
}

async function prepararReadinessAutoridadeRecovery(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  if (!deveUsarManifestStatePostgres(cliente, deps)) {
    return { ok: true, pulou: true, motivo: "manifest_state_desabilitado" };
  }
  const repo = repositoryManifestState(deps);
  if (typeof repo.prepararReadinessAutoridade !== "function") {
    return { ok: false, motivo: "repository_sem_readiness" };
  }
  const fsImpl = deps.fs || fs;
  const manifestoPath = caminhoJsonCliente(cliente, FILA_V2_MANIFEST_ARQUIVO, deps);
  const resultado = await repo.prepararReadinessAutoridade(cliente, {
    expectedRevision: deps.expectedRevision,
    lerManifesto: () => {
      const leitura = lerJsonArquivoDireto(manifestoPath, null, fsImpl);
      if (!leitura.ok) {
        return {
          ok: false,
          motivo: leitura.motivo,
          erro: leitura.erro || "",
          bytes: leitura.bytes || 0
        };
      }
      return {
        ok: true,
        manifesto: leitura.valor,
        bytes: leitura.bytes || 0,
        mtimeMs: leitura.mtimeMs || 0
      };
    },
    escreverManifesto: ({ reconciliado }) => escreverManifestoFilaV2(cliente, {
      vivaGeneration: reconciliado.vivaGeneration,
      durableCheckpointGeneration: reconciliado.durableCheckpointGeneration,
      checkpointGeneration: reconciliado.durableCheckpointGeneration,
      dirtyGeneration: reconciliado.dirtyGeneration,
      motivo: "authority_readiness_bootstrap"
    }, deps, "manifest_authority_bootstrap")
  }, deps);
  return resultado;
}

async function invalidarReadinessAutoridadeRecovery(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const repo = repositoryManifestState(deps);
  if (!repo || typeof repo.invalidarAuthorityReady !== "function") {
    return { ok: false, invalidado: false, motivo: "repository_sem_invalidacao_authority" };
  }
  const expectedRevision = numeroProofEstrito(deps.expectedRevision);
  const expectedVivaGeneration = numeroProofEstrito(deps.expectedVivaGeneration);
  if (expectedRevision === null || expectedVivaGeneration === null) {
    return { ok: false, invalidado: false, motivo: "authority_invalidation_precondition_invalida" };
  }
  return repo.invalidarAuthorityReady(cliente, {
    expectedRevision,
    expectedVivaGeneration,
    motivo: deps.motivo || "workspace_health_guard_revalidation_failed"
  }, deps);
}

function executarManifestStateAsync(clienteId = "admin", operacao = "", payload = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  if (!deveUsarManifestStatePostgres(cliente, deps)) {
    return { ok: true, pulou: true, motivo: "manifest_state_desabilitado" };
  }
  const repo = repositoryManifestState(deps);
  const logger = deps.logger || console;

  Promise.resolve()
    .then(async () => {
      let resultado;
      if (operacao === "checkpoint") {
        resultado = await repo.confirmarCheckpointDuravel(cliente, payload, deps);
      } else if (operacao === "legacy_sync") {
        resultado = await repo.registrarLegacySyncDuravel(cliente, payload, deps);
      } else if (operacao === "read") {
        resultado = await repo.lerStateObservacional(cliente, deps);
      } else if (operacao === "authority_bootstrap") {
        resultado = await prepararReadinessAutoridadeRecovery(cliente, deps);
      } else {
        resultado = await repo.registrarMutacaoDuravel(cliente, payload, deps);
      }
      compararDbJsonManifestState(cliente, resultado, resultado?.jsonManifest || payload.jsonManifest, {
        evento: payload.evento || `db_${operacao}`,
        motivo: payload.motivo || operacao,
        mtimeRecoveryNeeded: payload.mtimeRecoveryNeeded,
        agora: payload.agora
      }, { ...deps, logger });
    })
    .catch(erro => {
      if (deveLogarManifestState(cliente, "db_indisponivel", deps.agora || Date.now())) {
        logManifestState(logger, {
          versao: 1,
          evento: payload.evento || `db_${operacao}`,
          clienteId: cliente,
          resultado: "db_indisponivel",
          motivo: "manifest_state_async_error",
          dbDisponibilidade: classificarDbIndisponibilidade({}, {}, erro),
          dbErrorCode: textoCurto(erro?.code || erro?.name || "DB_ERROR", 80)
        });
      }
    });

  return { ok: true, observacional: true, motivo: "manifest_state_agendado" };
}

function patchManifestoMutacaoCoordenada(state = {}, nextGeneration = 0, dados = {}, resultadoArquivo = {}, agora = Date.now()) {
  const legacyFileProof = normalizarProofAutoridade(resultadoArquivo?.legacyFileProof);
  const checkpointSincronizado = dados.checkpointSincronizado === true &&
    Boolean(legacyFileProof) &&
    legacyFileProof.generation === Number(nextGeneration) &&
    legacyFileProof.arquivo === FILA_LEGADA_ARQUIVO;
  const durableCheckpointGeneration = checkpointSincronizado
    ? nextGeneration
    : numeroManifesto(state.durableCheckpointGeneration, 0);
  return {
    vivaGeneration: nextGeneration,
    durableCheckpointGeneration,
    checkpointGeneration: durableCheckpointGeneration,
    dirtyGeneration: checkpointSincronizado
      ? null
      : (state.dirtyGeneration || durableCheckpointGeneration + 1),
    itemCount: resultadoArquivo?.totalViva ?? dados.itemCount,
    lastMutationAt: agoraIso(agora),
    lastVivaWriteReason: dados.motivo || "mutacao_viva",
    vivaFileProof: resultadoArquivo?.vivaFileProof || state.vivaFileProof || null,
    motivo: dados.motivo || "mutacao_viva",
    ...(checkpointSincronizado ? {
      lastCheckpointAt: agoraIso(agora),
      lastDurableCheckpointAt: agoraIso(agora),
      lastCheckpointReason: dados.motivo || "mutacao_viva_sincronizada",
      legacyFileProof
    } : {})
  };
}

function anexarProofLegadoSeSolicitado(clienteId = "admin", resultado = {}, generation = 0, fileRevision = "", deps = {}) {
  if (deps.publicarLegacyProof !== true || resultado?.ok !== true) return resultado;
  const proof = publicarProofFilaLegada(clienteId, {
    targetGeneration: generation,
    fileRevision: deps.legacyFileRevision || fileRevision
  }, deps);
  if (proof.ok !== true) {
    return {
      ...resultado,
      legacyFileProof: null,
      legacyFileProofOk: false,
      legacyFileProofMotivo: proof.motivo || "proof_legado_falhou",
      legacyFileProofErro: proof.erro || ""
    };
  }
  return {
    ...resultado,
    legacyFileProof: proof.proof,
    legacyFileProofOk: true
  };
}

async function executarMutacaoVivaNoModoConfigurado(clienteId, mutationType, item, contexto, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const modo = typeof deps.modoPersistenciaViva === "function"
    ? deps.modoPersistenciaViva(cliente)
    : "legacy";
  if (modo !== "worker") return contexto.escritor();
  if (typeof deps.agendarMutacaoViva !== "function") {
    return { ok: false, motivo: "viva_mutation_worker_indisponivel", persistenceMode: "worker" };
  }

  const resultado = await deps.agendarMutacaoViva({
    clienteId: cliente,
    checkpointRevision: contexto.fileRevision,
    targetGeneration: contexto.nextGeneration,
    mutationType,
    item,
    posicaoLegada: deps.posicaoLegada,
    permitirRegressaoStatus: deps.permitirRegressaoStatus === true,
    exigirMutacao: deps.exigirMutacao === true,
    checkpointSincronizado: deps.checkpointSincronizado === true,
    caller: deps.caller || deps.origem || deps.motivo,
    motivo: deps.motivo,
    rodadaId: deps.rodadaId,
    cicloId: deps.cicloId,
    mutationId: contexto.vivaProofTelemetry?.mutationId,
    transactionId: contexto.vivaProofTelemetry?.transactionId,
    correlationId: contexto.vivaProofTelemetry?.correlationId,
    expectedCurrentVivaHash: deps.expectedCurrentVivaHash || "",
    nowMs: deps.agora || Date.now(),
    persistenceMode: "worker",
    requiresCommit: true
  });
  if (resultado?.ok !== true) return resultado;
  if (resultado.idempotente === true && resultado.terminalHistorico === true) {
    return { ...resultado, persistenceMode: "worker" };
  }

  const proof = publicarProofFilaViva(cliente, {
    generation: contexto.nextGeneration,
    fileRevision: contexto.fileRevision,
    contentHash: resultado.targetHash
  }, deps);
  if (proof.ok !== true) {
    return {
      ...resultado,
      ok: false,
      motivo: proof.motivo || "proof_viva_falhou",
      vivaFileProof: proof.proof || null,
      etapa: "proof"
    };
  }
  const itemConfirmado = mutationType === "remove" ? {} : {
    item: Number.isSafeInteger(resultado.itemPosition)
      ? { ...item, posicaoLegada: resultado.itemPosition }
      : item
  };
  return { ...resultado, ...itemConfirmado, vivaFileProof: proof.proof, persistenceMode: "worker" };
}

async function executarEscritaFilaV2Coordenada(clienteId = "admin", operacao = "mutacao", escritor = null, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  if (!deveUsarManifestStatePostgres(cliente, deps)) {
    return { ok: false, motivo: "manifest_state_desabilitado", dbIndisponivel: false };
  }
  if (typeof escritor !== "function") {
    return { ok: false, motivo: "writer_indisponivel" };
  }

  if (deps.skipIntentRecovery !== true) {
    const recuperado = await reconciliarIntentMutacaoViva(cliente, deps);
    if (recuperado.ok !== true) return { ok: false, motivo: recuperado.motivo, failClosed: true };
    if (recuperado.publicado && deps.mutationType === recuperado.intent.mutationType &&
        deps.mutationItem && mutationIntent.digest(JSON.stringify(deps.mutationItem)) === recuperado.intent.inputHash) {
      return { ok: true, idempotente: true, motivo: "intent_retry_confirmado",
        item: deps.mutationItem, generation: recuperado.intent.targetGeneration,
        totalViva: recuperado.intent.itemCount };
    }
  }

  const repo = repositoryManifestState(deps);
  const agora = deps.agora || Date.now();
  const bootstrap = lerManifestoFilaV2(cliente, deps).manifesto;
  let resultadoArquivo = null;
  let resultadoManifesto = null;

  const resultadoDb = await repo.registrarMutacaoDuravel(cliente, {
    bootstrapManifest: bootstrap,
    checkpointSincronizado: deps.checkpointSincronizado === true,
    fileRevision: deps.fileRevision || gerarFileRevision(),
    motivo: deps.motivo || operacao,
    escreverArquivo: async ({ state, nextGeneration, fileRevision, vivaProofTelemetry }) => {
      if (deps.expectedCurrentVivaGeneration !== undefined &&
          Number(state?.vivaGeneration) !== Number(deps.expectedCurrentVivaGeneration)) {
        return { ok: false, motivo: "workspace_health_guard_generation_changed" };
      }
      resultadoArquivo = await escritor({ clienteId: cliente, state, nextGeneration, fileRevision, vivaProofTelemetry });
      if (resultadoArquivo === false || resultadoArquivo?.ok === false) {
        return resultadoArquivo || { ok: false, motivo: "writer_retorno_false" };
      }
      if (resultadoArquivo?.idempotente === true && resultadoArquivo?.terminalHistorico === true) {
        return { ok: true, idempotente: true, terminalHistorico: true };
      }
      const fencePendente = removalFence.listar(
        deps.env?.DATA_DIR || process.env.DATA_DIR || "/data", cliente
      ).length > 0;
      const resultadoDuravel = fencePendente
        ? { ...resultadoArquivo, legacyFileProof: null }
        : resultadoArquivo;
      resultadoManifesto = escreverManifestoFilaV2(
        cliente,
        patchManifestoMutacaoCoordenada(state, nextGeneration, {
          ...deps,
          motivo: deps.motivo || operacao
        }, resultadoDuravel, agora),
        deps,
        "manifest_write"
      );
      if (resultadoManifesto.ok !== true) return resultadoManifesto;
      return {
        ok: true,
        vivaFileProof: resultadoArquivo?.vivaFileProof || null,
        legacyFileProof: resultadoDuravel?.legacyFileProof || null
      };
    }
  }, deps);

  compararDbJsonManifestState(cliente, resultadoDb, resultadoManifesto?.manifesto, {
    evento: deps.evento || `db_${operacao}_coordenado`,
    motivo: resultadoDb?.motivo || deps.motivo || operacao,
    agora
  }, deps);

  if (resultadoDb.ok !== true) {
    return {
      ok: false,
      motivo: resultadoDb.motivo || "db_lock_falhou",
      erro: resultadoDb.erro || "",
      dbIndisponivel: resultadoDbIndisponivel(resultadoDb),
      resultadoDb,
      resultadoArquivo,
      resultadoManifesto
    };
  }

  if (resultadoArquivo?.persistenceMode === "worker") {
    const dataDir = deps.env?.DATA_DIR || process.env.DATA_DIR || "/data";
    const pendente = mutationIntent.ler(dataDir, cliente);
    if (pendente.ok === true && pendente.exists &&
        pendente.intent.targetGeneration === resultadoDb.state?.vivaGeneration &&
        pendente.intent.fileRevision === resultadoArquivo?.vivaFileProof?.fileRevision) {
      try { mutationIntent.limpar(dataDir, cliente, pendente.intent.jobId); } catch (_) {}
    }
  }

  return {
    ...(resultadoArquivo || {}),
    ok: true,
    motivo: resultadoArquivo?.motivo || resultadoDb.motivo || "escrita_v2_coordenada",
    coordenada: true,
    generation: resultadoDb.state?.vivaGeneration || 0,
    dbState: resultadoDb.state,
    manifest: resultadoManifesto?.manifesto || null,
    resultadoDb,
    resultadoArquivo,
    resultadoManifesto
  };
}

async function invalidarAuthorityReadyPorRewriteLegado(clienteId = "admin", dados = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  if (!deveUsarManifestStatePostgres(cliente, deps)) {
    return { ok: true, pulou: true, motivo: "manifest_state_desabilitado" };
  }
  const repo = repositoryManifestState(deps);
  if (!repo || typeof repo.invalidarAuthorityReady !== "function") {
    return { ok: false, motivo: "repo_sem_invalidacao_authority_ready" };
  }

  const bootstrap = lerManifestoFilaV2(cliente, deps).manifesto;
  const resultadoDb = await repo.invalidarAuthorityReady(cliente, {
    bootstrapManifest: bootstrap,
    motivo: dados.motivo || "legacy_rewrite_sem_proof"
  }, deps);

  compararDbJsonManifestState(cliente, resultadoDb, bootstrap, {
    evento: dados.evento || "db_legacy_rewrite_sem_proof",
    motivo: resultadoDb?.motivo || dados.motivo || "legacy_rewrite_sem_proof",
    agora: deps.agora || Date.now()
  }, deps);

  return resultadoDb;
}

function mesclarManifestoFilaV2(atual = {}, patch = {}, clienteId = "admin", agora = Date.now()) {
  const base = normalizarManifestoFilaV2(atual, clienteId, agora);
  const temViva = Object.prototype.hasOwnProperty.call(patch, "vivaGeneration");
  const temDurable = Object.prototype.hasOwnProperty.call(patch, "durableCheckpointGeneration") ||
    Object.prototype.hasOwnProperty.call(patch, "checkpointGeneration");
  const vivaGeneration = Math.max(base.vivaGeneration, temViva ? numeroManifesto(patch.vivaGeneration, base.vivaGeneration) : base.vivaGeneration);
  const durableDesejado = temDurable
    ? numeroManifesto(
        patch.durableCheckpointGeneration ?? patch.checkpointGeneration,
        base.durableCheckpointGeneration
      )
    : base.durableCheckpointGeneration;
  const durableCheckpointGeneration = Math.min(vivaGeneration, Math.max(base.durableCheckpointGeneration, durableDesejado));

  let dirtyGeneration = base.dirtyGeneration;
  if (Object.prototype.hasOwnProperty.call(patch, "dirtyGeneration")) {
    if (patch.dirtyGeneration === null) {
      dirtyGeneration = null;
    } else {
      const dirtyPatch = numeroManifesto(patch.dirtyGeneration, vivaGeneration);
      dirtyGeneration = dirtyGeneration === null ? dirtyPatch : Math.min(dirtyGeneration, dirtyPatch);
    }
  }
  if (durableCheckpointGeneration >= vivaGeneration) {
    dirtyGeneration = null;
  } else if (dirtyGeneration === null) {
    dirtyGeneration = Math.max(1, durableCheckpointGeneration + 1);
  } else if (dirtyGeneration <= durableCheckpointGeneration) {
    dirtyGeneration = durableCheckpointGeneration + 1;
  } else if (dirtyGeneration > vivaGeneration) {
    dirtyGeneration = vivaGeneration;
  }

  return {
    version: FILA_V2_MANIFEST_VERSION_ATUAL,
    manifestVersion: FILA_V2_MANIFEST_VERSION_ATUAL,
    clienteId: clienteSeguro(clienteId),
    vivaGeneration,
    checkpointGeneration: durableCheckpointGeneration,
    durableCheckpointGeneration,
    dirtyGeneration,
    itemCount: Object.prototype.hasOwnProperty.call(patch, "itemCount")
      ? numeroManifesto(patch.itemCount, base.itemCount)
      : base.itemCount,
    lastMutationAt: texto(patch.lastMutationAt || base.lastMutationAt || ""),
    lastCheckpointAt: texto(patch.lastCheckpointAt || base.lastCheckpointAt || ""),
    lastDurableCheckpointAt: texto(patch.lastDurableCheckpointAt || base.lastDurableCheckpointAt || ""),
    lastVivaWriteReason: texto(patch.lastVivaWriteReason || base.lastVivaWriteReason || ""),
    lastCheckpointReason: texto(patch.lastCheckpointReason || base.lastCheckpointReason || ""),
    vivaFileProof: Object.prototype.hasOwnProperty.call(patch, "vivaFileProof")
      ? (patch.vivaFileProof || null)
      : (base.vivaFileProof || null),
    legacyFileProof: Object.prototype.hasOwnProperty.call(patch, "legacyFileProof")
      ? (patch.legacyFileProof || null)
      : (base.legacyFileProof || null),
    updatedAt: agoraIso(agora)
  };
}

function escreverManifestoFilaV2(clienteId = "admin", patch = {}, deps = {}, evento = "manifest_write") {
  const cliente = clienteSeguro(clienteId);
  const agora = deps.agora || Date.now();
  const leitura = lerManifestoFilaV2(cliente, deps);
  const manifesto = mesclarManifestoFilaV2(leitura.manifesto, patch, cliente, agora);
  const escritor = deps.writeClienteJson || writeClienteJson;
  try {
    const ok = typeof escritor === "function"
      ? escritor(cliente, FILA_V2_MANIFEST_ARQUIVO, manifesto)
      : false;
    if (ok === false) throw new Error("write_retorno_false");
    logManifest(deps.logger, {
      evento,
      clienteId: cliente,
      vivaGeneration: manifesto.vivaGeneration,
      checkpointGeneration: manifesto.checkpointGeneration,
      durableCheckpointGeneration: manifesto.durableCheckpointGeneration,
      dirtyGeneration: manifesto.dirtyGeneration,
      itemCount: manifesto.itemCount,
      motivo: patch.motivo || ""
    });
    return { ok: true, motivo: "manifesto_escrito", manifesto, leitura };
  } catch (erro) {
    logManifest(deps.logger, {
      evento: "manifest_write_error",
      clienteId: cliente,
      vivaGeneration: manifesto.vivaGeneration,
      checkpointGeneration: manifesto.checkpointGeneration,
      durableCheckpointGeneration: manifesto.durableCheckpointGeneration,
      dirtyGeneration: manifesto.dirtyGeneration,
      itemCount: manifesto.itemCount,
      motivo: patch.motivo || "",
      erro: erro?.message || "erro_manifesto"
    });
    return {
      ok: false,
      motivo: "erro_escrita_manifesto",
      erro: erro?.message || "erro_manifesto",
      manifesto,
      leitura
    };
  }
}

function registrarManifestoMutacaoObservacional(clienteId = "admin", dados = {}, deps = {}) {
  const leituraAtual = lerManifestoFilaV2(clienteId, deps);
  const base = leituraAtual.manifesto || normalizarManifestoFilaV2({}, clienteId, deps.agora || Date.now());
  const generation = base.vivaGeneration + 1;
  const legacyFileProof = normalizarProofAutoridade(dados.legacyFileProof);
  const checkpointSincronizado = dados.checkpointSincronizado === true &&
    Boolean(legacyFileProof) &&
    legacyFileProof.generation === generation &&
    legacyFileProof.arquivo === FILA_LEGADA_ARQUIVO;
  const durableCheckpointGeneration = checkpointSincronizado
    ? generation
    : base.durableCheckpointGeneration;
  const patch = {
    vivaGeneration: generation,
    durableCheckpointGeneration,
    checkpointGeneration: durableCheckpointGeneration,
    dirtyGeneration: checkpointSincronizado ? null : Math.min(generation, durableCheckpointGeneration + 1),
    itemCount: dados.itemCount,
    lastMutationAt: agoraIso(deps.agora || Date.now()),
    lastVivaWriteReason: dados.motivo || "mutacao_viva",
    motivo: dados.motivo || "mutacao_viva"
  };
  if (checkpointSincronizado) {
    patch.lastCheckpointAt = patch.lastMutationAt;
    patch.lastDurableCheckpointAt = patch.lastMutationAt;
    patch.lastCheckpointReason = dados.motivo || "mutacao_viva_sincronizada";
    patch.legacyFileProof = legacyFileProof;
  }
  const resultado = escreverManifestoFilaV2(clienteId, patch, deps, "manifest_write");
  if (resultado.ok === true) {
    executarManifestStateAsync(clienteId, checkpointSincronizado ? "legacy_sync" : "mutacao", {
      bootstrapManifest: base,
      checkpointSincronizado,
      itemCount: dados.itemCount,
      motivo: dados.motivo || "mutacao_viva",
      jsonManifest: resultado.manifesto,
      evento: "db_manifest_mutacao",
      agora: deps.agora || Date.now()
    }, deps);
  }
  return resultado;
}

function registrarManifestoCheckpointObservacional(clienteId = "admin", dados = {}, deps = {}) {
  const leituraAtual = lerManifestoFilaV2(clienteId, deps);
  const base = leituraAtual.manifesto || normalizarManifestoFilaV2({}, clienteId, deps.agora || Date.now());
  const generationAlvo = numeroManifesto(
    dados.targetGeneration ??
      dados.vivaGenerationAlvo ??
      dados.durableCheckpointGeneration ??
      dados.checkpointGeneration ??
      dados.generation,
    0
  );
  if (generationAlvo <= 0) {
    return { ok: true, pulou: true, motivo: "checkpoint_generation_indisponivel" };
  }
  const durableCheckpointGeneration = Math.min(
    base.vivaGeneration,
    Math.max(base.durableCheckpointGeneration, generationAlvo)
  );
  const resultado = escreverManifestoFilaV2(clienteId, {
    vivaGeneration: base.vivaGeneration,
    durableCheckpointGeneration,
    checkpointGeneration: durableCheckpointGeneration,
    dirtyGeneration: base.vivaGeneration > durableCheckpointGeneration
      ? durableCheckpointGeneration + 1
      : null,
    itemCount: dados.itemCount,
    lastCheckpointAt: agoraIso(deps.agora || Date.now()),
    lastDurableCheckpointAt: agoraIso(deps.agora || Date.now()),
    lastCheckpointReason: dados.motivo || "checkpoint",
    vivaFileProof: base.vivaFileProof || null,
    legacyFileProof: base.legacyFileProof || null,
    motivo: dados.motivo || "checkpoint"
  }, deps, "manifest_checkpoint");
  if (resultado.ok === true) {
    executarManifestStateAsync(clienteId, "checkpoint", {
      bootstrapManifest: base,
      targetGeneration: generationAlvo,
      itemCount: dados.itemCount,
      motivo: dados.motivo || "checkpoint",
      jsonManifest: resultado.manifesto,
      evento: "db_manifest_checkpoint",
      agora: deps.agora || Date.now()
    }, deps);
  }
  return resultado;
}

async function capturarTargetCheckpointCoordenado(clienteId = "admin", dados = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  if (!deveUsarManifestStatePostgres(cliente, deps)) {
    return { ok: false, motivo: "manifest_state_desabilitado", dbIndisponivel: false };
  }
  const repo = repositoryManifestState(deps);
  const bootstrap = lerManifestoFilaV2(cliente, deps).manifesto;
  return repo.capturarTargetCheckpoint(cliente, {
    ...dados,
    bootstrapManifest: dados.bootstrapManifest || bootstrap
  }, {
    ...deps,
    validarRetomadaCheckpoint: state => validarProofPublicado(cliente, {
      prefixo: "viva", arquivoDados: FILA_VIVA_ARQUIVO,
      arquivoProof: FILA_VIVA_PROOF_ARQUIVO,
      generation: state.vivaGeneration, proofDb: state.vivaFileProof
    }, deps).ok === true
  });
}

async function confirmarCheckpointCoordenado(clienteId = "admin", dados = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  if (!deveUsarManifestStatePostgres(cliente, deps)) {
    return { ok: false, motivo: "manifest_state_desabilitado", dbIndisponivel: false };
  }
  const repo = repositoryManifestState(deps);
  const bootstrap = lerManifestoFilaV2(cliente, deps).manifesto;
  const fencesAlvo = removalFence.listar(
    deps.env?.DATA_DIR || process.env.DATA_DIR || "/data", cliente
  ).filter(fence => fence.generation <= Number(dados.targetGeneration || 0));
  if (fencesAlvo.length && typeof dados.publicarCheckpoint !== "function") {
    return { ok: false, motivo: "checkpoint_removal_fence_publish_required" };
  }
  const resultadoDb = await repo.confirmarCheckpointDuravel(cliente, {
    ...dados,
    ...(fencesAlvo.length ? {
      publicarCheckpoint: async contexto => {
        const publicado = await dados.publicarCheckpoint(contexto);
        return publicado?.ok === true && publicado.fenceCoverageVerified === true
          ? publicado
          : { ok: false, motivo: "checkpoint_removal_fence_not_covered" };
      }
    } : {}),
    bootstrapManifest: dados.bootstrapManifest || bootstrap
  }, {
    ...deps,
    validarCheckpointConfirmado: proof => {
      const valido = validarProofPublicado(cliente, {
        prefixo: "legacy", arquivoDados: FILA_LEGADA_ARQUIVO,
        arquivoProof: FILA_LEGADA_PROOF_ARQUIVO,
        generation: proof.generation, proofDb: proof
      }, deps);
      if (valido.ok !== true || !/^[a-f0-9]{64}$/.test(proof.contentHash)) return false;
      const caminho = caminhoJsonCliente(cliente, FILA_LEGADA_ARQUIVO, deps);
      const before = assinaturaArquivoProjecao(caminho, deps);
      const hash = mutationIntent.hashArquivo(caminho);
      return hash === proof.contentHash &&
        mesmaAssinaturaArquivo(before, assinaturaArquivoProjecao(caminho, deps));
    }
  });

  if (resultadoDb.ok !== true) {
    compararDbJsonManifestState(cliente, resultadoDb, bootstrap, {
      evento: dados.evento || "db_checkpoint_coordenado",
      motivo: resultadoDb.motivo || dados.motivo || "checkpoint",
      agora: deps.agora || Date.now()
    }, deps);
    return {
      ok: false,
      motivo: resultadoDb.motivo || "checkpoint_db_falhou",
      erro: resultadoDb.erro || "",
      dbIndisponivel: resultadoDbIndisponivel(resultadoDb),
      resultadoDb
    };
  }

  const state = resultadoDb.state || {};
  const manifesto = escreverManifestoFilaV2(cliente, {
    vivaGeneration: state.vivaGeneration,
    durableCheckpointGeneration: state.durableCheckpointGeneration,
    checkpointGeneration: state.durableCheckpointGeneration,
    dirtyGeneration: state.dirtyGeneration,
    itemCount: dados.itemCount,
    lastCheckpointAt: agoraIso(deps.agora || Date.now()),
    lastDurableCheckpointAt: agoraIso(deps.agora || Date.now()),
    lastCheckpointReason: dados.motivo || "checkpoint",
    vivaFileProof: state.vivaFileProof || null,
    legacyFileProof: state.legacyFileProof || resultadoDb.legacyFileProof || null,
    motivo: dados.motivo || "checkpoint"
  }, deps, "manifest_checkpoint");

  compararDbJsonManifestState(cliente, resultadoDb, manifesto?.manifesto, {
    evento: dados.evento || "db_checkpoint_coordenado",
    motivo: resultadoDb.motivo || dados.motivo || "checkpoint",
    agora: deps.agora || Date.now()
  }, deps);

  if (manifesto.ok === true && Number(state.durableCheckpointGeneration) > 0 &&
      Number(state.legacyFileProof?.generation) === Number(state.durableCheckpointGeneration)) {
    const proofLegado = validarProofPublicado(cliente, {
      prefixo: "legacy", arquivoDados: FILA_LEGADA_ARQUIVO,
      arquivoProof: FILA_LEGADA_PROOF_ARQUIVO,
      generation: state.durableCheckpointGeneration, proofDb: state.legacyFileProof
    }, deps);
    if (proofLegado.ok === true) {
      try {
        removalFence.limparAte(deps.env?.DATA_DIR || process.env.DATA_DIR || "/data",
          cliente, state.durableCheckpointGeneration);
      } catch (error) {
        deps.logger?.warn?.("[FILA-V2-REMOVAL-FENCE]", { clienteId: cliente,
          motivo: "cleanup_failed", erro: error.message });
      }
    }
  }

  return {
    ok: manifesto.ok === true,
    motivo: manifesto.ok === true ? resultadoDb.motivo : manifesto.motivo,
    generation: state.vivaGeneration || 0,
    targetGeneration: dados.targetGeneration,
    dbState: state,
    manifest: manifesto.manifesto,
    resultadoDb,
    resultadoManifesto: manifesto
  };
}

function cloneSet(set = new Set()) {
  return new Set(Array.from(set || []));
}

function resumosEntradasHistorico(clienteId = "admin", entradas = [], agora = Date.now()) {
  const resumo = {
    total: 0,
    ids: new Set(),
    chaves: new Set(),
    status: {},
    vivosEssenciais: 0,
    enviadosRecentes: 0,
    terminais: 0
  };

  for (const entrada of lista(entradas)) {
    const normalizada = normalizarEntradaViva(entrada, entrada?.posicaoLegada || 0, agora);
    const item = normalizada.item || {};
    const classificacao = classificarItemFilaV2(item, { agora });
    const chave = chaveHistorico(clienteId, item, normalizada.posicaoLegada);
    const id = normalizada.id;
    resumo.total += 1;
    resumo.ids.add(id);
    resumo.chaves.add(chave);
    resumo.status[normalizada.status || "desconhecido"] = (resumo.status[normalizada.status || "desconhecido"] || 0) + 1;
    if (classificacao.bucket === "viva") resumo.vivosEssenciais += 1;
    if (classificacao.motivo === "enviado_recente_executor_2h") resumo.enviadosRecentes += 1;
    if (classificacao.bucket === "historico") resumo.terminais += 1;
  }

  return resumo;
}

function chaveHistoricoLegada(clienteId = "admin", item = {}, posicaoLegada = -1) {
  const base = [
    clienteSeguro(clienteId),
    idItem(item, posicaoLegada),
    statusItem(item),
    texto(item.enviadoEm || item.dataEnvio || item.finalizadoEm || item.retidaEm || item.erroEm || item.expiradaEm || ""),
    String(posicaoLegada)
  ].join("|");
  return crypto.createHash("sha1").update(base).digest("hex");
}

function chaveHistoricoAtual(clienteId = "admin", item = {}, posicaoLegada = -1) {
  const base = [
    clienteSeguro(clienteId),
    idItem(item, posicaoLegada),
    statusItem(item),
    texto(item.enviadoEm || item.dataEnvio || item.finalizadoEm || item.retidaEm || item.erroEm || item.expiradaEm || "")
  ].join("|");
  return crypto.createHash("sha1").update(base).digest("hex");
}

function normalizarChave(valor = "") {
  return texto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function numeroComparavel(valor) {
  if (valor === null || valor === undefined || valor === "") return "";
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero.toFixed(2) : texto(valor);
}

function identidadesItemFilaV2(item = {}) {
  const identidades = [];
  const camposId = [
    item.id,
    item.ofertaId,
    item.oferta_id,
    item.engineOfertaId,
    item.engine_oferta_id,
    item.idOferta
  ];

  for (const valor of camposId) {
    const id = texto(valor);
    if (id) identidades.push(`id:${id}`);
  }

  const produtoId = normalizarChave(item.produtoId || item.produto_id || item.sku || "");
  if (produtoId) identidades.push(`produto:${produtoId}`);

  const linkOriginal = normalizarChave(item.linkOriginal || item.link_original || "");
  const linkAfiliado = normalizarChave(item.linkAfiliado || item.link || item.linkFinal || "");
  if (linkOriginal) identidades.push(`link:${linkOriginal}`);
  if (linkAfiliado) identidades.push(`link:${linkAfiliado}`);

  const titulo = normalizarChave(item.titulo || item.nome || "");
  const preco = numeroComparavel(item.preco || item.precoAtual);
  if (titulo && preco) identidades.push(`titulo_preco:${titulo}|${preco}`);

  return [...new Set(identidades)];
}

function identidadesEntradaFilaV2(entrada = {}) {
  const normalizada = normalizarEntradaViva(entrada, entrada?.posicaoLegada || -1, Date.now());
  return [
    normalizada.id ? `id:${normalizada.id}` : "",
    ...identidadesItemFilaV2(normalizada.item || {})
  ].filter(Boolean);
}

function entradasReferemMesmoItemFilaV2(entrada = {}, item = {}) {
  const identidadesEntrada = new Set(identidadesEntradaFilaV2(entrada));
  const identidadesAlvo = [
    idItem(item, item?.posicaoLegada || -1) ? `id:${idItem(item, item?.posicaoLegada || -1)}` : "",
    ...identidadesItemFilaV2(item)
  ].filter(Boolean);
  return identidadesAlvo.some(chave => identidadesEntrada.has(chave));
}

function mesmaIdentidadePrimariaFilaV2(entrada = {}, item = {}) {
  const entradaItem = entrada?.item && typeof entrada.item === "object" ? entrada.item : entrada;
  const idEntrada = identidadePrimariaExataFilaV2(entradaItem);
  const idAlvo = identidadePrimariaExataFilaV2(item);
  if (!idEntrada || !idAlvo) return false;
  return idEntrada === idAlvo;
}

function provarItemTerminalizadoNoHistorico(clienteId = "admin", item = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const agora = deps.agora || Date.now();
  const authority = terminalIndexAuthority.decidirAuthority(cliente, item, {
    ...deps,
    agora,
    identidadePrimariaExataFilaV2
  });
  if (authority.decision === "authority") {
    return {
      provado: authority.proved === true,
      fonte: "fila-terminal-index.json",
      status: authority.status,
      itemId: identidadePrimariaExataFilaV2(item),
      motivo: authority.hit === true
        ? "terminal_index_authority_hit"
        : "terminal_index_authority_miss",
      terminalIndexAuthority: true,
      authority
    };
  }

  const candidatos = [];
  const leitorLegado = typeof deps.lerHistoricoLegadoCliente === "function"
    ? deps.lerHistoricoLegadoCliente
    : lerHistoricoLegadoCliente;
  const leitorTecnico = typeof deps.lerItensHistoricoTecnicoParaLeve === "function"
    ? deps.lerItensHistoricoTecnicoParaLeve
    : lerItensHistoricoTecnicoParaLeve;

  try {
    const legado = leitorLegado(cliente, deps);
    if (legado.ok === true) {
      candidatos.push(...normalizarEntradasViva(legado.historico, agora).map(entrada => ({
        fonte: FILA_HISTORICO_ARQUIVO,
        entrada
      })));
    }
  } catch (_) {}

  try {
    const tecnico = leitorTecnico(cliente, { ...deps, agora });
    candidatos.push(...lista(tecnico?.itens).map(entrada => ({
      fonte: HISTORICO_INCREMENTAL_DIR,
      entrada
    })));
  } catch (_) {}

  let resultado = { provado: false, motivo: "item_terminal_nao_comprovado" };
  for (const candidato of candidatos) {
    const entrada = candidato.entrada || {};
    if (!mesmaIdentidadePrimariaFilaV2(entrada, item)) continue;
    if (!itemTerminal(entrada.item || entrada, agora)) continue;
    resultado = {
      provado: true,
      fonte: candidato.fonte,
      status: statusItem(entrada.item || entrada),
      itemId: idItem(entrada.item || entrada, entrada.posicaoLegada || -1)
    };
    break;
  }

  try {
    terminalIndexShadow.avaliarTerminalIndexShadow(
      cliente,
      identidadePrimariaExataFilaV2(item),
      resultado,
      deps
    );
  } catch (_) {}

  return resultado;
}

function itemTerminal(item = {}, agora = Date.now()) {
  return classificarItemFilaV2(item, { agora }).bucket === "historico";
}

function preservarTerminalContraRegressao(atual = {}, candidato = {}, permitirRegressao = false, agora = Date.now()) {
  if (permitirRegressao) return candidato;
  if (itemTerminal(atual, agora) && !itemTerminal(candidato, agora)) return atual;
  return candidato;
}

function identidadePrincipalItemFilaV2(item = {}, indice = -1) {
  return identidadesItemFilaV2(item)[0] || `indice:${indice}`;
}

function rankStatusFilaV2(status = "") {
  const valor = statusItem({ status });
  if (["enviado", "enviada", "finalizado", "concluido", "concluida"].includes(valor)) return 60;
  if (["expirada_operacional", "expirado", "expirada", "cancelada", "descartada"].includes(valor)) return 55;
  if (["enviando", "processando"].includes(valor)) return 45;
  if (["erro", "falha", "retida"].includes(valor)) return 35;
  if (["pendente", "novo", "nova"].includes(valor)) return 20;
  return 10;
}

function escolherItemMaisAvancadoFilaV2(atual = {}, candidato = {}) {
  const rankAtual = rankStatusFilaV2(statusItem(atual));
  const rankCandidato = rankStatusFilaV2(statusItem(candidato));
  if (rankCandidato > rankAtual) return { item: candidato, trocou: true, motivo: "status_mais_avancado" };
  return { item: atual, trocou: false, motivo: "preservar_legado_ou_empate" };
}

function mesclarFilaLegadaComViva(clienteId = "admin", filaLegadaCliente = [], entradasViva = [], opcoes = {}) {
  const cliente = clienteSeguro(clienteId);
  const agora = opcoes.agora || Date.now();
  const filaFinal = [];
  const indicePorIdentidade = new Map();
  let itensInseridos = 0;
  let itensAtualizados = 0;
  let duplicatasEvitadas = 0;
  let statusPreservados = 0;
  let itensRemovidos = 0;
  const fences = removalFence.listar(
    opcoes.removalFenceDataDir || opcoes.env?.DATA_DIR || process.env.DATA_DIR || "/data", cliente
  );
  const removidos = new Set([
    ...(opcoes.removedIdentityHashes || []),
    ...fences.flatMap(fence => fence.identityHashes)
  ]);
  const entradasNormalizadas = normalizarEntradasViva(entradasViva, agora);
  const identidadesViva = new Set();
  if (removidos.size) {
    for (const entrada of entradasNormalizadas) {
      if (entrada.bucket !== "viva") continue;
      for (const id of identidadesItemFilaV2(entrada.item || {})) identidadesViva.add(id);
    }
  }

  for (const item of lista(filaLegadaCliente)) {
    if (clienteSeguro(item?.clienteId || "admin") !== cliente) continue;
    const identidades = identidadesItemFilaV2(item);
    if (removidos.size && identidades.some(id => removidos.has(mutationIntent.digest(id))) &&
        !identidades.some(id => identidadesViva.has(id))) {
      itensRemovidos += 1;
      continue;
    }
    const indice = filaFinal.length;
    filaFinal.push(item);
    for (const identidade of identidades) {
      if (!indicePorIdentidade.has(identidade)) indicePorIdentidade.set(identidade, indice);
    }
  }

  for (const entrada of entradasNormalizadas) {
    if (entrada.bucket !== "viva") continue;
    const itemViva = entrada.item || {};
    if (clienteSeguro(itemViva?.clienteId || cliente) !== cliente) continue;
    const identidades = identidadesItemFilaV2(itemViva);
    let indiceExistente = -1;
    for (const identidade of identidades) {
      if (indicePorIdentidade.has(identidade)) {
        indiceExistente = indicePorIdentidade.get(identidade);
        break;
      }
    }

    if (indiceExistente >= 0) {
      duplicatasEvitadas += 1;
      const itemLegado = filaFinal[indiceExistente] || {};
      const itemVivaComIndice = {
        ...itemViva,
        posicaoLegada: Number.isInteger(Number(itemLegado.posicaoLegada))
          ? Number(itemLegado.posicaoLegada)
          : indiceExistente
      };
      const escolhido = escolherItemMaisAvancadoFilaV2(itemLegado, itemVivaComIndice);
      if (escolhido.trocou) {
        filaFinal[indiceExistente] = escolhido.item;
        itensAtualizados += 1;
      } else {
        statusPreservados += 1;
      }
      for (const identidade of identidades) {
        if (!indicePorIdentidade.has(identidade)) indicePorIdentidade.set(identidade, indiceExistente);
      }
      continue;
    }

    const indiceNovo = filaFinal.length;
    filaFinal.push({
      ...itemViva,
      posicaoLegada: Number.isInteger(Number(entrada.posicaoLegada)) ? Number(entrada.posicaoLegada) : indiceNovo
    });
    itensInseridos += 1;
    for (const identidade of identidades) indicePorIdentidade.set(identidade, indiceNovo);
    if (!identidades.length) indicePorIdentidade.set(identidadePrincipalItemFilaV2(itemViva, indiceNovo), indiceNovo);
  }

  return {
    ok: true,
    clienteId: cliente,
    filaCliente: filaFinal,
    totalLegado: lista(filaLegadaCliente).length,
    totalViva: normalizarEntradasViva(entradasViva, agora).filter(entrada => entrada.bucket === "viva").length,
    totalFinal: filaFinal.length,
    itensInseridos,
    itensAtualizados,
    itensRemovidos,
    duplicatasEvitadas,
    statusPreservados
  };
}

function hashesFenceCheckpoint(clienteId, generation, deps = {}) {
  const fences = removalFence.listar(
    deps.removalFenceDataDir || deps.env?.DATA_DIR || process.env.DATA_DIR || "/data", clienteSeguro(clienteId)
  ).filter(fence => fence.generation <= generation);
  return new Set(fences.flatMap(fence => fence.identityHashes));
}

function contemIdentidadeCercadaCheckpoint(clienteId, itens, generation, deps = {}) {
  const hashes = hashesFenceCheckpoint(clienteId, generation, deps);
  return hashes.size > 0 && lista(itens).some(item =>
    identidadesItemFilaV2(item).some(id => hashes.has(mutationIntent.digest(id))));
}

function filtrarItensCercadosCheckpoint(clienteId, itens, generation, deps = {}) {
  const hashes = hashesFenceCheckpoint(clienteId, generation, deps);
  if (!hashes.size) return itens;
  return lista(itens).filter(item =>
    !identidadesItemFilaV2(item).some(id => hashes.has(mutationIntent.digest(id))));
}

function lerFilaVivaParaMerge(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const caminhoViva = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(caminhoViva, [], fsImpl);
  if (!leitura.ok && !["arquivo_ausente", "arquivo_vazio"].includes(leitura.motivo)) {
    return {
      ok: false,
      motivo: leitura.motivo,
      erro: leitura.erro,
      entradas: [],
      bytes: leitura.bytes || 0,
      mtimeMs: leitura.mtimeMs || 0
    };
  }

  return {
    ok: true,
    motivo: leitura.motivo,
    entradas: normalizarEntradasViva(leitura.valor, deps.agora || Date.now()),
    bytes: leitura.bytes || 0,
    mtimeMs: leitura.mtimeMs || 0
  };
}

function filaVivaMaisNovaQueLegado(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const agora = deps.agora || Date.now();
  const viva = statArquivoSeguro(caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps), fsImpl);
  const legado = statArquivoSeguro(caminhoJsonCliente(cliente, FILA_LEGADA_ARQUIVO, deps), fsImpl);
  const maisNova = viva.existe && (!legado.existe || viva.mtimeMs > legado.mtimeMs);
  let manifestDecision = {
    available: false,
    recoveryNeeded: false,
    vivaGeneration: 0,
    checkpointGeneration: 0,
    durableCheckpointGeneration: 0
  };
  let resultadoComparacao = "telemetria_desativada";
  const compararManifesto = deveUsarFilaV2Operacional(cliente, deps.env || process.env, deps);
  if (compararManifesto) {
    manifestDecision = avaliarRecoveryPeloManifesto(cliente, deps);
    resultadoComparacao = classificarComparacaoRecovery(maisNova, manifestDecision);
    executarManifestStateAsync(cliente, "authority_bootstrap", {
      jsonManifest: manifestDecision.manifesto,
      evento: "db_manifest_recovery_comparacao",
      motivo: resultadoComparacao,
      mtimeRecoveryNeeded: maisNova,
      agora
    }, deps);
    if (deveLogarComparacaoRecovery(cliente, resultadoComparacao, agora)) {
      logRecoveryComparacao(deps.logger, {
        versao: 1,
        clienteId: cliente,
        mtimeRecoveryNeeded: maisNova,
        manifestRecoveryNeeded: manifestDecision.available ? manifestDecision.recoveryNeeded : false,
        manifestDecisionAvailable: manifestDecision.available,
        resultadoComparacao,
        vivaGeneration: manifestDecision.vivaGeneration || 0,
        checkpointGeneration: manifestDecision.checkpointGeneration || 0,
        durableCheckpointGeneration: manifestDecision.durableCheckpointGeneration || 0,
        mtimeViva: viva.mtimeMs,
        mtimeLegado: legado.mtimeMs
      });
    }
  }
  return {
    ok: true,
    clienteId: cliente,
    vivaExiste: viva.existe,
    legadoExiste: legado.existe,
    vivaMtimeMs: viva.mtimeMs,
    legadoMtimeMs: legado.mtimeMs,
    bytesFilaViva: viva.bytes,
    bytesLegado: legado.bytes,
    maisNova,
    recoveryComparacaoManifesto: {
      manifestDecisionAvailable: manifestDecision.available,
      manifestRecoveryNeeded: manifestDecision.available ? manifestDecision.recoveryNeeded : false,
      resultadoComparacao,
      vivaGeneration: manifestDecision.vivaGeneration || 0,
      checkpointGeneration: manifestDecision.checkpointGeneration || 0,
      durableCheckpointGeneration: manifestDecision.durableCheckpointGeneration || 0
    }
  };
}

async function consultarSnapshotNoWorker(clienteId, deps, opcoes = {}) {
  if (typeof deps.agendarProbeViva !== "function") return { ok: false, motivo: "viva_snapshot_probe_indisponivel" };
  return deps.agendarProbeViva({
    clienteId,
    checkpointRevision: "viva-recovery-probe-01",
    probeViva: opcoes.probeViva !== false,
    previousHash: opcoes.previousHash || null,
    targetHash: opcoes.targetHash || null,
    legacyFenceHashes: opcoes.legacyFenceHashes || [],
    vivaFenceHashes: opcoes.vivaFenceHashes || [],
    includeFenceCandidates: opcoes.includeFenceCandidates === true,
    persistenceMode: "worker"
  });
}

async function provarAusenciaClaimAtivoWorkspace(clienteId, deps = {}) {
  const consultarClaims = typeof deps.consultarTaxonomiaClaimsAtivosWorkspace === "function"
    ? deps.consultarTaxonomiaClaimsAtivosWorkspace
    : (typeof deps.existeClaimAtivoWorkspace === "function"
        ? deps.existeClaimAtivoWorkspace
        : filaClaimsRepository.consultarTaxonomiaClaimsAtivosWorkspace);
  if (typeof consultarClaims !== "function") {
    return { ok: false, motivo: "authority_readiness_claim_reader_indisponivel", failClosed: true };
  }
  let claims;
  try { claims = await consultarClaims(clienteSeguro(clienteId), deps); }
  catch { return { ok: false, motivo: "authority_readiness_claim_query_failed", failClosed: true }; }
  if (claims?.ok !== true) {
    return { ok: false, motivo: claims?.motivo || "authority_readiness_claim_query_failed", failClosed: true };
  }
  if (typeof claims.blockingClaims === "number" || typeof claims.unknownClaims === "number") {
    const activeClaimsTotal = Number(claims.activeClaimsTotal ?? claims.total ?? 0);
    const commercialClaimsIgnored = Number(claims.commercialClaimsIgnored || 0);
    const blockingClaims = Number(claims.blockingClaims || 0);
    const unknownClaims = Number(claims.unknownClaims || 0);
    const structuralBlockingClaims = Number(claims.structuralBlockingClaims || 0);
    const readinessDecision = texto(claims.readinessDecision || "");
    if (blockingClaims > 0) {
      return {
        ok: false,
        motivo: unknownClaims > 0 ? "authority_readiness_claim_desconhecido" : "authority_readiness_claim_bloqueador",
        failClosed: true,
        activeClaimsTotal,
        commercialClaimsIgnored,
        blockingClaims,
        unknownClaims,
        structuralBlockingClaims,
        readinessDecision: readinessDecision || "blocked_claim"
      };
    }
    return {
      ok: true,
      existe: false,
      activeClaimsTotal,
      commercialClaimsIgnored,
      blockingClaims: 0,
      unknownClaims: 0,
      structuralBlockingClaims: 0,
      readinessDecision: readinessDecision || (commercialClaimsIgnored > 0 ? "allowed_commercial_claims_ignored" : "claims_absent")
    };
  }
  if (claims.existe === true) {
    return { ok: false, motivo: "authority_readiness_claim_ativo", failClosed: true };
  }
  return { ok: true, existe: false };
}

async function provarRecoveryRemovalFencesPendentes(clienteId = "admin", fences = [], deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const repo = repositoryManifestState(deps);
  if (!repo || typeof repo.lerStateObservacional !== "function") {
    return { ok: false, motivo: "removal_fence_db_reader_indisponivel", failClosed: true };
  }
  const db = await repo.lerStateObservacional(cliente, deps);
  if (db?.ok !== true || !db.state) {
    return { ok: false, motivo: "removal_fence_db_indisponivel", failClosed: true };
  }
  const state = db.state;
  if (fences.some(fence => fence.generation > Number(state.vivaGeneration))) {
    return { ok: false, motivo: "removal_fence_generation_incoerente", failClosed: true };
  }
  const pendentes = fences.filter(fence => fence.generation > Number(state.durableCheckpointGeneration));
  if (!pendentes.length) return { ok: true, checkpointRequired: false, state };

  const pendingRevision = texto(state.pendingCheckpointRevision || "");
  const pendingTarget = state.pendingCheckpointTargetGeneration;
  const pendingParcial = Boolean(pendingRevision) !== (pendingTarget !== null && pendingTarget !== undefined);
  if (pendingParcial || (pendingRevision && Number(pendingTarget) > Number(state.vivaGeneration))) {
    return { ok: false, motivo: "pending_ambiguo", failClosed: true };
  }
  const stateParaValidacao = pendingRevision
    ? {
        ...state,
        pendingCheckpointRevision: null,
        pendingCheckpointTargetGeneration: null,
        pendingCheckpointStartedAt: null,
        authorityReady: true,
        authorityReadyGeneration: state.vivaGeneration,
        authorityReadyRevision: state.revision
      }
    : state;
  const stateValido = validarStateRecoveryGeneration(stateParaValidacao);
  if (!stateValido.ok) return { ...stateValido, failClosed: true };
  const manifesto = validarManifestoRecoveryGeneration(cliente, state, deps);
  if (!manifesto.ok) return { ...manifesto, failClosed: true };
  const vivaProof = validarProofPublicado(cliente, {
    prefixo: "viva",
    arquivoDados: FILA_VIVA_ARQUIVO,
    arquivoProof: FILA_VIVA_PROOF_ARQUIVO,
    generation: state.vivaGeneration,
    proofDb: state.vivaFileProof
  }, deps);
  if (!vivaProof.ok) return { ...vivaProof, failClosed: true };

  const probe = await consultarSnapshotNoWorker(cliente, deps, {
    vivaFenceHashes: pendentes.flatMap(fence => fence.identityHashes),
    includeFenceCandidates: deps.workspaceHealthGuard === true
  });
  if (probe.ok !== true || !probe.currentHash || probe.vivaFenceCovered !== true) {
    const motivo = probe.ok !== true ? "removal_fence_snapshot_probe_failed" :
      probe.vivaFenceCovered !== true ? "removal_fence_viva_not_covered" : "removal_fence_snapshot_hash_ausente";
    return {
      ok: false,
      motivo,
      failClosed: true,
      ...(motivo === "removal_fence_viva_not_covered" && deps.workspaceHealthGuard === true ? {
        workspaceHealthGuardContext: {
          clienteId: cliente,
          state,
          pendentes,
          probe,
          vivaProof: vivaProof.proof,
          intentAbsent: true
        }
      } : {})
    };
  }
  const identity = probe.currentIdentity || {};
  if (Number(identity.size) !== Number(vivaProof.proof.size) ||
      !mtimeCompatível(identity.mtimeMs, vivaProof.proof.mtimeMs)) {
    return { ok: false, motivo: "removal_fence_snapshot_proof_mismatch", failClosed: true };
  }
  return {
    ok: true,
    pendente: false,
    checkpointRequired: true,
    motivo: "removal_fence_checkpoint_required",
    targetGeneration: Number(state.vivaGeneration),
    expectedVivaHash: probe.currentHash,
    fenceGenerations: pendentes.map(fence => fence.generation),
    state
  };
}

function normalizarFencesAuthorityReadiness(fences = []) {
  return lista(fences).map(fence => ({
    jobId: texto(fence?.jobId),
    generation: Number(fence?.generation || 0),
    operation: texto(fence?.operation),
    identityHashes: [...new Set(lista(fence?.identityHashes).map(texto).filter(Boolean))].sort()
  })).sort((a, b) => `${a.generation}:${a.jobId}`.localeCompare(`${b.generation}:${b.jobId}`));
}

function identidadeAuthorityReadiness(clienteId, state = {}, fences = [], probe = {}) {
  return mutationIntent.digest(JSON.stringify({
    clienteId: clienteSeguro(clienteId),
    revision: Number(state.revision || 0),
    vivaGeneration: Number(state.vivaGeneration || 0),
    durableCheckpointGeneration: Number(state.durableCheckpointGeneration || 0),
    dirtyGeneration: state.dirtyGeneration ?? null,
    currentHash: texto(probe.currentHash),
    fences: normalizarFencesAuthorityReadiness(fences)
  }));
}

function mesmoStateAuthorityReadiness(a = {}, b = {}) {
  return [
    "revision",
    "vivaGeneration",
    "durableCheckpointGeneration",
    "dirtyGeneration",
    "pendingCheckpointRevision",
    "pendingCheckpointTargetGeneration",
    "authorityReady",
    "authorityReadyGeneration",
    "authorityReadyRevision"
  ].every(chave => (a?.[chave] ?? null) === (b?.[chave] ?? null));
}

async function provarAuthorityReadinessRemovalFences(clienteId = "admin", fences = [], deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const recusar = (motivo, extras = {}) => ({ ok: false, motivo, failClosed: true, ...extras });
  const repo = repositoryManifestState(deps);
  if (!repo || typeof repo.lerStateObservacional !== "function") {
    return recusar("authority_readiness_db_reader_indisponivel");
  }

  const db = await repo.lerStateObservacional(cliente, deps);
  if (db?.ok !== true || !db.state) return recusar("authority_readiness_db_indisponivel");
  const state = db.state;
  const base = validarStateRecoveryGenerationBase(state);
  if (!base.ok) return recusar(base.motivo);
  if (state.authorityReady !== false) return recusar("authority_readiness_estado_divergente");
  if (state.authorityReadyGeneration !== null || state.authorityReadyRevision !== null) {
    return recusar("authority_readiness_metadata_divergente");
  }
  if (state.pendingCheckpointRevision || state.pendingCheckpointTargetGeneration !== null) {
    return recusar("pending_ambiguo");
  }

  const pendentes = normalizarFencesAuthorityReadiness(fences)
    .filter(fence => fence.generation > base.durableCheckpointGeneration);
  if (!pendentes.length) return recusar("authority_readiness_fence_ausente");
  if (pendentes.length !== lista(fences).length) return recusar("authority_readiness_fence_set_ambiguo");
  if (pendentes.some(fence => !fence.jobId || fence.operation !== "terminal" || !fence.identityHashes.length)) {
    return recusar("authority_readiness_fence_nao_terminal");
  }
  if (pendentes.some(fence => fence.generation > base.vivaGeneration)) {
    return recusar("removal_fence_generation_incoerente");
  }

  const manifesto = validarManifestoRecoveryGeneration(cliente, state, deps);
  if (!manifesto.ok) return recusar(manifesto.motivo, { validacao: manifesto });
  const vivaProof = validarProofPublicado(cliente, {
    prefixo: "viva",
    arquivoDados: FILA_VIVA_ARQUIVO,
    arquivoProof: FILA_VIVA_PROOF_ARQUIVO,
    generation: base.vivaGeneration,
    proofDb: state.vivaFileProof
  }, deps);
  if (!vivaProof.ok) return recusar(vivaProof.motivo, { validacao: vivaProof });

  const probe = await consultarSnapshotNoWorker(cliente, deps, {
    vivaFenceHashes: pendentes.flatMap(fence => fence.identityHashes),
    includeFenceCandidates: true
  });
  if (probe?.ok !== true) return recusar(probe?.motivo || "authority_readiness_snapshot_probe_failed");
  if (!texto(probe.currentHash)) return recusar("authority_readiness_snapshot_hash_ausente");
  if (probe.vivaFenceCovered !== true || lista(probe.vivaFenceCandidates).length ||
      lista(probe.vivaFenceRelatedCandidates).length) {
    return recusar("authority_readiness_representante_protegido_presente");
  }
  if (!Number.isSafeInteger(Number(probe.vivaItemCount)) || Number(probe.vivaItemCount) < 0) {
    return recusar("authority_readiness_snapshot_cardinalidade_invalida");
  }
  if (Number(probe.currentIdentity?.size) !== Number(vivaProof.proof.size) ||
      !mtimeCompatível(probe.currentIdentity?.mtimeMs, vivaProof.proof.mtimeMs)) {
    return recusar("authority_readiness_snapshot_proof_mismatch");
  }

  const dataDir = deps.env?.DATA_DIR || process.env.DATA_DIR || "/data";
  const intent = mutationIntent.ler(dataDir, cliente);
  if (!intent.ok) return recusar(intent.motivo || "authority_readiness_intent_invalido");
  if (intent.exists) return recusar("authority_readiness_mutation_intent_ativo");

  const claims = await provarAusenciaClaimAtivoWorkspace(cliente, deps);
  if (!claims.ok) return recusar(claims.motivo, {
    activeClaimsTotal: claims.activeClaimsTotal,
    commercialClaimsIgnored: claims.commercialClaimsIgnored,
    blockingClaims: claims.blockingClaims,
    unknownClaims: claims.unknownClaims,
    readinessDecision: claims.readinessDecision
  });

  let fencesAtuais;
  try { fencesAtuais = normalizarFencesAuthorityReadiness(removalFence.listar(dataDir, cliente)); }
  catch { return recusar("authority_readiness_fence_invalido"); }
  if (JSON.stringify(fencesAtuais) !== JSON.stringify(pendentes)) {
    return recusar("authority_readiness_fence_changed");
  }

  const dbRevalidado = await repo.lerStateObservacional(cliente, deps);
  if (dbRevalidado?.ok !== true || !dbRevalidado.state) {
    return recusar("authority_readiness_db_revalidation_failed");
  }
  if (!mesmoStateAuthorityReadiness(state, dbRevalidado.state)) {
    return recusar("authority_readiness_state_changed");
  }

  return {
    ok: true,
    motivo: "authority_readiness_safe_class_proven",
    clienteId: cliente,
    state,
    pendentes,
    probe,
    vivaProof: vivaProof.proof,
    claimTaxonomy: {
      activeClaimsTotal: claims.activeClaimsTotal || 0,
      commercialClaimsIgnored: claims.commercialClaimsIgnored || 0,
      blockingClaims: claims.blockingClaims || 0,
      unknownClaims: claims.unknownClaims || 0,
      readinessDecision: claims.readinessDecision || "claims_absent"
    },
    attemptId: identidadeAuthorityReadiness(cliente, state, pendentes, probe)
  };
}

async function provarReadinessPreparadaAindaSegura(clienteId, prova = {}, readiness = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const recusar = motivo => ({ ok: false, motivo, failClosed: true });
  const repo = repositoryManifestState(deps);
  const db = await repo.lerStateObservacional(cliente, deps);
  if (db?.ok !== true || !db.state) return recusar("authority_readiness_db_revalidation_failed");
  const state = db.state;
  const esperado = readiness.state || {};
  if (!mesmoStateAuthorityReadiness(state, esperado) ||
      state.authorityReady !== true ||
      Number(state.authorityReadyGeneration) !== Number(state.vivaGeneration) ||
      Number(state.authorityReadyRevision) !== Number(state.revision)) {
    return recusar("authority_readiness_state_changed");
  }

  const dataDir = deps.env?.DATA_DIR || process.env.DATA_DIR || "/data";
  const intent = mutationIntent.ler(dataDir, cliente);
  if (!intent.ok) return recusar(intent.motivo || "authority_readiness_intent_invalido");
  if (intent.exists) return recusar("authority_readiness_mutation_intent_ativo");

  const claims = await provarAusenciaClaimAtivoWorkspace(cliente, deps);
  if (!claims.ok) return claims;

  let fencesAtuais;
  try { fencesAtuais = normalizarFencesAuthorityReadiness(removalFence.listar(dataDir, cliente)); }
  catch { return recusar("authority_readiness_fence_invalido"); }
  if (JSON.stringify(fencesAtuais) !== JSON.stringify(prova.pendentes || [])) {
    return recusar("authority_readiness_fence_changed");
  }
  return { ok: true, state };
}

async function tentarWorkspaceHealthGuardAuthorityReadiness(clienteId = "admin", fences = [], deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const inicio = Date.now();
  const generation = Number(fences.reduce((maior, fence) => Math.max(maior, Number(fence?.generation || 0)), 0));
  logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_authority_not_ready_detected", {
    clienteId: cliente,
    generation,
    motivo: "authority_not_ready"
  });

  const prova = await provarAuthorityReadinessRemovalFences(cliente, fences, deps);
  if (prova.ok !== true) {
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_authority_readiness_refused", {
      clienteId: cliente,
      generation,
      motivo: prova.motivo,
      activeClaimsTotal: prova.activeClaimsTotal,
      commercialClaimsIgnored: prova.commercialClaimsIgnored,
      blockingClaims: prova.blockingClaims,
      unknownClaims: prova.unknownClaims,
      readinessDecision: prova.readinessDecision,
      durationMs: Date.now() - inicio
    });
    return prova;
  }

  logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_authority_safe_class_proven", {
    clienteId: cliente,
    generation: prova.state.vivaGeneration,
    fenceIdentity: prova.attemptId,
    motivo: prova.motivo,
    activeClaimsTotal: prova.claimTaxonomy?.activeClaimsTotal || 0,
    commercialClaimsIgnored: prova.claimTaxonomy?.commercialClaimsIgnored || 0,
    blockingClaims: prova.claimTaxonomy?.blockingClaims || 0,
    unknownClaims: prova.claimTaxonomy?.unknownClaims || 0,
    readinessDecision: prova.claimTaxonomy?.readinessDecision || "claims_absent"
  });
  const readiness = await prepararReadinessAutoridadeRecovery(cliente, {
    ...deps,
    expectedRevision: Number(prova.state.revision)
  });
  if (readiness?.ok !== true || readiness.ready !== true) {
    const motivo = readiness?.motivo || "authority_readiness_prepare_failed";
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_authority_readiness_refused", {
      clienteId: cliente,
      generation: prova.state.vivaGeneration,
      fenceIdentity: prova.attemptId,
      motivo,
      durationMs: Date.now() - inicio
    });
    return { ok: false, motivo, failClosed: true,
      workspaceHealthGuardReadiness: { tentou: true, preparada: false, attemptId: prova.attemptId } };
  }

  logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_authority_readiness_prepared", {
    clienteId: cliente,
    generation: readiness.state?.vivaGeneration || prova.state.vivaGeneration,
    fenceIdentity: prova.attemptId,
    motivo: readiness.motivo || "authority_readiness_ready"
  });
  const preRevalidacao = await provarReadinessPreparadaAindaSegura(cliente, prova, readiness, deps);
  const revalidado = preRevalidacao.ok === true
    ? await reconciliarIntentMutacaoViva(cliente, {
        ...deps,
        workspaceHealthGuardReadinessAttempted: true,
        workspaceHealthGuardReadinessRevalidation: true
      })
    : preRevalidacao;
  const readinessContext = {
    tentou: true,
    iniciou: true,
    preparada: true,
    attemptId: prova.attemptId,
    startedAt: inicio,
    generationBefore: Number(prova.state.vivaGeneration),
    revisionBefore: Number(prova.state.revision),
    checkpointBefore: Number(prova.state.durableCheckpointGeneration)
  };
  if (revalidado?.ok !== true) {
    const invalidacao = await invalidarReadinessAutoridadeRecovery(cliente, {
      ...deps,
      expectedRevision: readiness.state?.revision,
      expectedVivaGeneration: readiness.state?.vivaGeneration,
      motivo: "workspace_health_guard_revalidation_failed"
    });
    readinessContext.invalidacao = {
      ok: invalidacao?.ok === true,
      invalidado: invalidacao?.invalidado === true,
      motivo: invalidacao?.motivo || "authority_invalidation_failed"
    };
  }
  logWorkspaceHealthGuard(deps.logger,
    revalidado?.ok === true
      ? "workspace_health_guard_authority_revalidation_success"
      : "workspace_health_guard_authority_revalidation_failed", {
      clienteId: cliente,
      generation: revalidado?.state?.vivaGeneration || prova.state.vivaGeneration,
      fenceIdentity: prova.attemptId,
      motivo: revalidado?.motivo || "authority_readiness_revalidation_failed",
      durationMs: Date.now() - inicio
    });
  return { ...revalidado, workspaceHealthGuardReadiness: readinessContext };
}

function chaveEntradaWorkspaceHealthGuard(entrada = {}) {
  const item = entrada?.item && typeof entrada.item === "object" ? entrada.item : entrada;
  return mutationIntent.digest(JSON.stringify({
    id: texto(entrada?.id || idItem(item, entrada?.posicaoLegada || -1)),
    identidades: identidadesItemFilaV2(item).sort()
  }));
}

function identidadeEstadoWorkspaceHealthGuard(clienteId, contexto = {}) {
  const fences = lista(contexto.pendentes).map(fence => ({
    jobId: texto(fence.jobId),
    generation: Number(fence.generation || 0),
    operation: texto(fence.operation),
    identityHashes: lista(fence.identityHashes).slice().sort()
  })).sort((a, b) => `${a.generation}:${a.jobId}`.localeCompare(`${b.generation}:${b.jobId}`));
  return mutationIntent.digest(JSON.stringify({
    clienteId: clienteSeguro(clienteId),
    revision: Number(contexto.state?.revision || 0),
    vivaGeneration: Number(contexto.state?.vivaGeneration || 0),
    durableCheckpointGeneration: Number(contexto.state?.durableCheckpointGeneration || 0),
    currentHash: texto(contexto.probe?.currentHash),
    fences
  }));
}

function logWorkspaceHealthGuard(logger, evento, dados = {}) {
  logOperacional(logger, {
    versao: 1,
    evento,
    clienteId: clienteSeguro(dados.clienteId),
    generation: Number(dados.generation || 0),
    fenceIdentity: texto(dados.fenceIdentity).slice(0, 12),
    motivo: texto(dados.motivo),
    candidatos: Number(dados.candidatos || 0),
    removidos: Number(dados.removidos || 0),
    unrelatedRemoved: Number(dados.unrelatedRemoved || 0),
    checkpointBefore: Number(dados.checkpointBefore || 0),
    checkpointAfter: Number(dados.checkpointAfter || 0),
    activeClaimsTotal: Number(dados.activeClaimsTotal || 0),
    commercialClaimsIgnored: Number(dados.commercialClaimsIgnored || 0),
    blockingClaims: Number(dados.blockingClaims || 0),
    unknownClaims: Number(dados.unknownClaims || 0),
    readinessDecision: texto(dados.readinessDecision || ""),
    durationMs: Number(dados.durationMs || 0)
  });
}

function avaliarWorkspaceHealthGuardRemovalFence(clienteId, falha = {}) {
  const cliente = clienteSeguro(clienteId);
  const contexto = falha.workspaceHealthGuardContext || {};
  const state = contexto.state || {};
  const probe = contexto.probe || {};
  const pendentes = lista(contexto.pendentes);
  const candidatos = lista(probe.vivaFenceCandidates);
  const relacionados = lista(probe.vivaFenceRelatedCandidates);
  const stateIdentity = identidadeEstadoWorkspaceHealthGuard(cliente, contexto);
  const recusar = motivo => ({ ok: false, motivo, stateIdentity, contexto, candidatos, relacionados });

  if (falha.motivo !== "removal_fence_viva_not_covered") return recusar("classe_nao_recuperavel");
  if (contexto.intentAbsent !== true) return recusar("mutation_intent_ambiguo");
  if (!texto(probe.currentHash) || probe.vivaFenceCovered !== false || !candidatos.length) {
    return recusar("snapshot_candidatos_ausentes");
  }
  if (!Number.isSafeInteger(Number(probe.vivaItemCount)) || Number(probe.vivaItemCount) < candidatos.length) {
    return recusar("snapshot_cardinalidade_invalida");
  }
  if (!contexto.vivaProof || Number(contexto.vivaProof.generation) !== Number(state.vivaGeneration)) {
    return recusar("proof_generation_incoerente");
  }
  if (Number(probe.currentIdentity?.size) !== Number(contexto.vivaProof.size) ||
      !mtimeCompatível(probe.currentIdentity?.mtimeMs, contexto.vivaProof.mtimeMs)) {
    return recusar("snapshot_proof_mismatch");
  }

  const chavesCandidatos = new Set(candidatos.map(chaveEntradaWorkspaceHealthGuard));
  const chavesRelacionados = new Set(relacionados.map(chaveEntradaWorkspaceHealthGuard));
  if (chavesCandidatos.size !== candidatos.length || chavesRelacionados.size !== relacionados.length ||
      chavesCandidatos.size !== chavesRelacionados.size ||
      [...chavesRelacionados].some(chave => !chavesCandidatos.has(chave))) {
    return recusar("remocao_simulada_nao_exata");
  }

  const fencesPorCandidato = candidatos.map(entrada => {
    const item = entrada?.item && typeof entrada.item === "object" ? entrada.item : entrada;
    const hashes = new Set(identidadesItemFilaV2(item).map(mutationIntent.digest));
    return pendentes.filter(fence => lista(fence.identityHashes).some(hash => hashes.has(hash)));
  });
  if (fencesPorCandidato.some(fences => fences.length !== 1)) return recusar("fence_terminal_ambiguo");
  const fencesTerminais = new Map();
  for (const fences of fencesPorCandidato) {
    const fence = fences[0];
    fencesTerminais.set(`${fence.jobId}:${fence.generation}`, fence);
  }
  if (fencesTerminais.size !== 1) return recusar("terminal_multiplo");
  const fence = [...fencesTerminais.values()][0];
  if (fence.operation !== "terminal") return recusar("fence_nao_terminal");
  if (Number(fence.generation) > Number(state.vivaGeneration) ||
      Number(fence.generation) <= Number(state.durableCheckpointGeneration)) {
    return recusar("fence_generation_incoerente");
  }

  const alvo = candidatos[0];
  const alvoItem = alvo?.item && typeof alvo.item === "object" ? alvo.item : alvo;
  if (candidatos.some(entrada => {
    const item = entrada?.item && typeof entrada.item === "object" ? entrada.item : entrada;
    const workspaceExplicita = texto(item.clienteId);
    return (workspaceExplicita && clienteSeguro(workspaceExplicita) !== cliente) ||
      !entradasReferemMesmoItemFilaV2(entrada, alvoItem) ||
      !entradasReferemMesmoItemFilaV2(alvo, item);
  })) {
    return recusar("identidade_ou_workspace_conflitante");
  }

  return {
    ok: true,
    motivo: "removal_fence_aliases_recuperaveis",
    stateIdentity,
    contexto,
    candidatos,
    relacionados,
    alvo,
    alvoItem,
    fence,
    expectedRemoved: candidatos.length,
    expectedTotalAfter: Number(probe.vivaItemCount) - candidatos.length
  };
}

async function tentarWorkspaceHealthGuardRemovalFence(clienteId, falha = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const inicio = Date.now();
  const avaliacao = avaliarWorkspaceHealthGuardRemovalFence(cliente, falha);
  const generation = Number(avaliacao.contexto?.state?.vivaGeneration || 0);
  const checkpointBefore = Number(avaliacao.contexto?.state?.durableCheckpointGeneration || 0);
  const fenceIdentity = avaliacao.stateIdentity;

  if (workspaceHealthGuardTentativas.get(cliente)?.stateIdentity === avaliacao.stateIdentity) {
    return { ...falha, workspaceHealthGuard: { tentou: false, repetida: true,
      motivo: "workspace_health_guard_state_already_attempted", stateIdentity: avaliacao.stateIdentity } };
  }
  workspaceHealthGuardTentativas.set(cliente, {
    stateIdentity: avaliacao.stateIdentity,
    startedAt: inicio,
    motivo: avaliacao.motivo
  });
  logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_detected", {
    clienteId: cliente, generation, fenceIdentity, motivo: falha.motivo,
    candidatos: avaliacao.candidatos.length, checkpointBefore
  });

  if (avaliacao.ok !== true) {
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_recovery_refused", {
      clienteId: cliente, generation, fenceIdentity, motivo: avaliacao.motivo,
      candidatos: avaliacao.candidatos.length, checkpointBefore, durationMs: Date.now() - inicio
    });
    return { ...falha, workspaceHealthGuard: { tentou: true, recusada: true,
      motivo: avaliacao.motivo, stateIdentity: avaliacao.stateIdentity } };
  }

  logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_recovery_started", {
    clienteId: cliente, generation, fenceIdentity, motivo: avaliacao.motivo,
    candidatos: avaliacao.candidatos.length, checkpointBefore
  });
  const remover = typeof deps.removerAliasesWorkspaceHealthGuard === "function"
    ? deps.removerAliasesWorkspaceHealthGuard
    : removerItemFilaVivaCoordenado;
  const modoPersistencia = typeof deps.modoPersistenciaViva === "function"
    ? deps.modoPersistenciaViva(cliente)
    : "legacy";
  if (modoPersistencia !== "worker" || typeof deps.agendarMutacaoViva !== "function") {
    const motivo = "workspace_health_guard_worker_required";
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_recovery_refused", {
      clienteId: cliente, generation, fenceIdentity, motivo,
      candidatos: avaliacao.candidatos.length, checkpointBefore, durationMs: Date.now() - inicio
    });
    return { ...falha, workspaceHealthGuard: { tentou: true, recusada: true,
      motivo, stateIdentity: avaliacao.stateIdentity } };
  }
  const mutacao = await remover(cliente, avaliacao.alvoItem, {
    ...deps,
    skipIntentRecovery: true,
    exigirMutacao: true,
    checkpointSincronizado: false,
    expectedCurrentVivaGeneration: generation,
    expectedCurrentVivaHash: avaliacao.contexto.probe.currentHash,
    motivo: "workspace_health_guard_removal_fence"
  });
  const totalDepois = Number(mutacao?.totalViva);
  if (mutacao?.ok !== true || mutacao?.removeuDaViva !== true ||
      !Number.isSafeInteger(totalDepois) || totalDepois !== avaliacao.expectedTotalAfter) {
    const motivo = mutacao?.motivo || "workspace_health_guard_mutation_unverified";
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_recovery_refused", {
      clienteId: cliente, generation, fenceIdentity, motivo,
      candidatos: avaliacao.candidatos.length, removidos: 0,
      unrelatedRemoved: Math.max(0, avaliacao.expectedTotalAfter - totalDepois),
      checkpointBefore, durationMs: Date.now() - inicio
    });
    return { ok: false, motivo, failClosed: true,
      workspaceHealthGuard: { tentou: true, recusada: true, motivo,
        stateIdentity: avaliacao.stateIdentity } };
  }

  const postProbe = await consultarSnapshotNoWorker(cliente, deps, {
    vivaFenceHashes: lista(avaliacao.contexto.pendentes).flatMap(fence => fence.identityHashes),
    includeFenceCandidates: true
  });
  const proof = mutacao.vivaFileProof || mutacao.resultadoArquivo?.vivaFileProof;
  const dbState = mutacao.dbState || mutacao.resultadoDb?.state;
  const manifest = mutacao.manifest || mutacao.resultadoManifesto?.manifesto;
  const generationDepois = Number(mutacao.generation || dbState?.vivaGeneration || 0);
  const provaPosMutacao = postProbe?.ok === true && postProbe.vivaFenceCovered === true &&
    lista(postProbe.vivaFenceCandidates).length === 0 &&
    Number(postProbe.vivaItemCount) === avaliacao.expectedTotalAfter &&
    proof && Number(proof.generation) === generationDepois &&
    Number(postProbe.currentIdentity?.size) === Number(proof.size) &&
    mtimeCompatível(postProbe.currentIdentity?.mtimeMs, proof.mtimeMs) &&
    Number(dbState?.vivaGeneration) === generationDepois &&
    Number(manifest?.vivaGeneration) === generationDepois;
  if (!provaPosMutacao) {
    const motivo = "workspace_health_guard_postcondition_failed";
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_recovery_refused", {
      clienteId: cliente, generation: generationDepois, fenceIdentity, motivo,
      candidatos: avaliacao.candidatos.length, removidos: avaliacao.candidatos.length,
      checkpointBefore, durationMs: Date.now() - inicio
    });
    return { ok: false, motivo, failClosed: true,
      workspaceHealthGuard: { tentou: true, recusada: true, motivo,
        stateIdentity: avaliacao.stateIdentity } };
  }

  return {
    ok: true,
    pendente: false,
    checkpointRequired: true,
    motivo: "workspace_health_guard_checkpoint_required",
    targetGeneration: generationDepois,
    expectedVivaHash: postProbe.currentHash,
    fenceGenerations: lista(avaliacao.contexto.pendentes).map(fence => fence.generation),
    state: dbState,
    workspaceHealthGuard: {
      tentou: true,
      iniciou: true,
      stateIdentity: avaliacao.stateIdentity,
      fenceIdentity,
      candidatos: avaliacao.candidatos.length,
      removidos: avaliacao.candidatos.length,
      unrelatedRemoved: 0,
      checkpointBefore,
      startedAt: inicio
    }
  };
}

function registrarWorkspaceHealthGuardConcluido(clienteId, recovered = {}, confirmado = {}, deps = {}) {
  const guard = recovered.workspaceHealthGuard;
  if (guard?.iniciou) {
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_recovery_success", {
      clienteId,
      generation: recovered.targetGeneration,
      fenceIdentity: guard.fenceIdentity,
      motivo: confirmado.motivo || "workspace_health_guard_recovery_success",
      candidatos: guard.candidatos,
      removidos: guard.removidos,
      unrelatedRemoved: guard.unrelatedRemoved,
      checkpointBefore: guard.checkpointBefore,
      checkpointAfter: confirmado.state?.durableCheckpointGeneration || recovered.targetGeneration,
      durationMs: Date.now() - Number(guard.startedAt || Date.now())
    });
  }
  const readiness = recovered.workspaceHealthGuardReadiness;
  if (readiness?.iniciou) {
    logWorkspaceHealthGuard(deps.logger, "workspace_health_guard_authority_recovery_success", {
      clienteId,
      generation: recovered.targetGeneration || readiness.generationBefore,
      fenceIdentity: readiness.attemptId,
      motivo: confirmado.motivo || "authority_readiness_recovery_success",
      checkpointBefore: readiness.checkpointBefore,
      checkpointAfter: confirmado.state?.durableCheckpointGeneration || recovered.targetGeneration,
      durationMs: Date.now() - Number(readiness.startedAt || Date.now())
    });
  }
}

function resetarWorkspaceHealthGuardParaTeste() {
  workspaceHealthGuardTentativas.clear();
}

async function reconciliarIntentMutacaoViva(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const dataDir = deps.env?.DATA_DIR || process.env.DATA_DIR || "/data";
  let fences;
  try { fences = removalFence.listar(dataDir, cliente); }
  catch { return { ok: false, motivo: "removal_fence_invalid", failClosed: true }; }
  const leitura = mutationIntent.ler(dataDir, cliente);
  if (!leitura.ok) return { ok: false, motivo: leitura.motivo, failClosed: true };
  if (!leitura.exists) {
    if (fences.length) {
      const repo = repositoryManifestState(deps);
      if (!repo || typeof repo.lerStateObservacional !== "function") {
        return { ok: false, motivo: "removal_fence_db_reader_indisponivel", failClosed: true };
      }
      const db = await repo.lerStateObservacional(cliente, deps);
      if (db?.ok !== true || !db.state ||
          fences.some(fence => fence.generation > Number(db.state.vivaGeneration))) {
        return { ok: false, motivo: "removal_fence_generation_incoerente", failClosed: true };
      }
      const durable = Number(db.state.durableCheckpointGeneration);
      if (fences.some(fence => fence.generation <= durable) &&
          validarManifestoRecoveryGeneration(cliente, db.state, deps).ok === true &&
          validarProofPublicado(cliente, {
            prefixo: "legacy", arquivoDados: FILA_LEGADA_ARQUIVO,
            arquivoProof: FILA_LEGADA_PROOF_ARQUIVO,
            generation: durable, proofDb: db.state.legacyFileProof
          }, deps).ok === true) {
        const cobertos = fences.filter(fence => fence.generation <= durable);
        const probe = await consultarSnapshotNoWorker(cliente, deps, {
          probeViva: false,
          legacyFenceHashes: cobertos.flatMap(fence => fence.identityHashes)
        });
        if (probe.ok !== true || probe.legacyFenceCovered !== true) {
          return { ok: false, motivo: "removal_fence_checkpoint_unverified", failClosed: true };
        }
        try { removalFence.limparAte(dataDir, cliente, durable); }
        catch { return { ok: false, motivo: "removal_fence_cleanup_failed", failClosed: true }; }
      }
    }
    const restantes = removalFence.listar(dataDir, cliente);
    if (restantes.length && deps.recoveryRemovalFenceCheckpoint === true) {
      const prova = await provarRecoveryRemovalFencesPendentes(cliente, restantes, deps);
      if (prova.ok !== true && prova.motivo === "authority_not_ready" &&
          deps.workspaceHealthGuard === true && deps.workspaceHealthGuardReadinessAttempted !== true) {
        return tentarWorkspaceHealthGuardAuthorityReadiness(cliente, restantes, deps);
      }
      if (prova.ok !== true && prova.motivo === "removal_fence_viva_not_covered" &&
          deps.workspaceHealthGuard === true && deps.workspaceHealthGuardReadinessRevalidation !== true) {
        return tentarWorkspaceHealthGuardRemovalFence(cliente, prova, deps);
      }
      return prova;
    }
    return { ok: true, pendente: false, checkpointRequired: false };
  }

  const intent = leitura.intent;
  const repo = repositoryManifestState(deps);
  if (!repo || typeof repo.lerStateObservacional !== "function") {
    return { ok: false, motivo: "intent_db_reader_indisponivel", failClosed: true };
  }
  const db = await repo.lerStateObservacional(cliente, deps);
  if (db?.ok !== true || !db.state) return { ok: false, motivo: "intent_db_indisponivel", failClosed: true };
  const state = db.state;
  const probe = await consultarSnapshotNoWorker(cliente, deps, {
    previousHash: intent.previousHash,
    targetHash: intent.targetHash
  });
  if (probe.ok !== true) return { ok: false, motivo: "intent_snapshot_probe_failed", failClosed: true };
  const anterior = probe.matchPrevious === true;
  const target = probe.matchTarget === true;
  if (!anterior && !target) return { ok: false, motivo: "intent_snapshot_unknown", failClosed: true };
  if (fences.some(fence => fence.generation > Number(state.vivaGeneration) &&
      !(target && fence.jobId === intent.jobId && fence.generation === intent.targetGeneration))) {
    return { ok: false, motivo: "removal_fence_generation_incoerente", failClosed: true };
  }

  if (Number(state.vivaGeneration) === intent.expectedGeneration && anterior) {
    if (fences.some(fence => fence.jobId === intent.jobId)) {
      return { ok: false, motivo: "removal_fence_without_snapshot", failClosed: true };
    }
    const previousVerified = intent.previousHash === null && intent.expectedGeneration === 0 &&
      !state.vivaFileProof
      ? true
      : validarProofPublicado(cliente, {
          prefixo: "viva", arquivoDados: FILA_VIVA_ARQUIVO,
          arquivoProof: FILA_VIVA_PROOF_ARQUIVO,
          generation: intent.expectedGeneration, proofDb: state.vivaFileProof
        }, deps).ok === true;
    if (!previousVerified || !validarManifestoRecoveryGeneration(cliente, state, deps).ok) {
      return { ok: false, motivo: "intent_previous_unverified", failClosed: true };
    }
    if (!mutationIntent.limpar(dataDir, cliente, intent.jobId)) {
      return { ok: false, motivo: "intent_cleanup_failed", failClosed: true };
    }
    return { ok: true, pendente: true, publicado: false, intent };
  }

  if (Number(state.vivaGeneration) === intent.expectedGeneration && target) {
    try { removalFence.garantirDoIntent(dataDir, cliente, intent); }
    catch { return { ok: false, motivo: "removal_fence_write_failed", failClosed: true }; }
    let legacyProof = null;
    if (intent.checkpointSincronizado) {
      const leituraLegacy = lerJsonArquivoDireto(
        caminhoJsonCliente(cliente, FILA_LEGADA_PROOF_ARQUIVO, deps), null, deps.fs || fs
      );
      if (leituraLegacy.ok === true) {
        const validacaoLegacy = validarProofPublicado(cliente, {
          prefixo: "legacy", arquivoDados: FILA_LEGADA_ARQUIVO,
          arquivoProof: FILA_LEGADA_PROOF_ARQUIVO,
          generation: intent.targetGeneration, proofDb: leituraLegacy.valor
        }, deps);
        if (validacaoLegacy.ok === true && validacaoLegacy.proof.fileRevision === intent.fileRevision) {
          legacyProof = validacaoLegacy.proof;
        }
      }
    }
    const concluido = await executarEscritaFilaV2Coordenada(cliente, "recovery_intent", async ({
      state: bloqueado, nextGeneration, fileRevision
    }) => {
      const revalidado = await consultarSnapshotNoWorker(cliente, deps, {
        targetHash: intent.targetHash
      });
      if (Number(bloqueado.vivaGeneration) !== intent.expectedGeneration ||
          nextGeneration !== intent.targetGeneration || fileRevision !== intent.fileRevision ||
          revalidado.ok !== true || revalidado.matchTarget !== true) {
        return { ok: false, motivo: "intent_state_changed" };
      }
      const proof = publicarProofFilaViva(cliente, {
        generation: intent.targetGeneration, fileRevision: intent.fileRevision,
        contentHash: revalidado.currentHash
      }, deps);
      return proof.ok === true
        ? { ok: true, vivaFileProof: proof.proof, legacyFileProof: legacyProof,
            totalViva: intent.itemCount }
        : { ok: false, motivo: proof.motivo || "intent_proof_failed" };
    }, { ...deps, skipIntentRecovery: true, fileRevision: intent.fileRevision,
      checkpointSincronizado: Boolean(legacyProof),
      motivo: intent.motivo || "recovery_intent" });
    if (concluido.ok !== true) {
      if (deps.intentRetry !== true) {
        return reconciliarIntentMutacaoViva(cliente, { ...deps, intentRetry: true });
      }
      return { ok: false, motivo: concluido.motivo || "intent_commit_failed", failClosed: true };
    }
    const readiness = await prepararReadinessAutoridadeRecovery(cliente, deps);
    if (readiness.ok !== true || readiness.ready !== true) {
      return { ok: false, motivo: "intent_readiness_failed", failClosed: true };
    }
    if (!mutationIntent.limpar(dataDir, cliente, intent.jobId)) {
      return { ok: false, motivo: "intent_cleanup_failed", failClosed: true };
    }
    return { ok: true, pendente: true, publicado: true, intent };
  }

  if (Number(state.vivaGeneration) === intent.targetGeneration && target) {
    try { removalFence.garantirDoIntent(dataDir, cliente, intent); }
    catch { return { ok: false, motivo: "removal_fence_write_failed", failClosed: true }; }
    const manifesto = validarManifestoRecoveryGeneration(cliente, state, deps);
    const proof = validarProofPublicado(cliente, {
      prefixo: "viva", arquivoDados: FILA_VIVA_ARQUIVO,
      arquivoProof: FILA_VIVA_PROOF_ARQUIVO,
      generation: intent.targetGeneration, proofDb: state.vivaFileProof
    }, deps);
    if (!manifesto.ok || !proof.ok || proof.proof.fileRevision !== intent.fileRevision) {
      return { ok: false, motivo: "intent_committed_unverified", failClosed: true };
    }
    if (state.authorityReady !== true) {
      const readiness = await prepararReadinessAutoridadeRecovery(cliente, deps);
      if (readiness.ok !== true || readiness.ready !== true) {
        return { ok: false, motivo: "intent_readiness_failed", failClosed: true };
      }
    }
    if (!mutationIntent.limpar(dataDir, cliente, intent.jobId)) {
      return { ok: false, motivo: "intent_cleanup_failed", failClosed: true };
    }
    return { ok: true, pendente: true, publicado: true, intent };
  }
  return { ok: false, motivo: "intent_generation_unknown", failClosed: true };
}

async function reconciliarFilaV2ParaLeitura(clienteId = "admin", contexto = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const intentRecovery = await reconciliarIntentMutacaoViva(cliente, deps);
  if (intentRecovery.ok !== true) {
    return { ok: false, clienteId: cliente, autoridadeUsada: "intent", maisNova: false,
      motivo: intentRecovery.motivo, failClosed: true };
  }
  if (intentRecovery.publicado === true) {
    return { ok: true, clienteId: cliente, autoridadeUsada: "intent", generationConclusiva: true,
      maisNova: true, recoveryAplicado: false, fallbackMtime: false,
      motivo: "intent_target_committed", recoveryIntent: intentRecovery.intent };
  }
  const ctx = contexto && typeof contexto === "object" ? contexto : { contexto };
  const autoridadeSolicitada = autoridadeRecovery(deps.env || process.env);
  const resultadoMtime = () => {
    const decisao = filaVivaMaisNovaQueLegado(cliente, deps);
    return {
      ok: decisao.ok !== false,
      clienteId: cliente,
      autoridadeSolicitada,
      autoridadeUsada: "mtime",
      generationConclusiva: false,
      maisNova: decisao.maisNova === true,
      recoveryAplicado: false,
      fallbackMtime: autoridadeSolicitada === "generation",
      motivo: autoridadeSolicitada === "generation" ? "fallback_mtime" : "authority_mtime",
      decisaoMtime: decisao
    };
  };

  if (autoridadeSolicitada !== "generation") {
    const resultado = resultadoMtime();
    logRecoveryAuthority(deps.logger, {
      versao: 1,
      evento: "recovery_authority",
      clienteId: cliente,
      contexto: texto(ctx.contexto || ""),
      resultado: "authority_mtime",
      autoridadeSolicitada,
      autoridadeUsada: "mtime",
      maisNova: resultado.maisNova
    }, deps.agora || Date.now());
    return resultado;
  }

  if (!deveUsarFilaV2Operacional(cliente, deps.env || process.env, deps)) {
    const resultado = resultadoMtime();
    resultado.motivo = "off_canary_fallback_mtime";
    logRecoveryAuthority(deps.logger, {
      versao: 1,
      evento: "recovery_authority",
      clienteId: cliente,
      contexto: texto(ctx.contexto || ""),
      resultado: "authority_generation_fallback_mtime",
      motivo: "off_canary",
      autoridadeSolicitada,
      autoridadeUsada: "mtime",
      maisNova: resultado.maisNova
    }, deps.agora || Date.now());
    return resultado;
  }

  const repo = repositoryManifestState(deps);
  if (!repo || typeof repo.avaliarAutoridadeRecovery !== "function") {
    const resultado = resultadoMtime();
    resultado.motivo = "db_indisponivel";
    logRecoveryAuthority(deps.logger, {
      versao: 1,
      evento: "recovery_authority",
      clienteId: cliente,
      contexto: texto(ctx.contexto || ""),
      resultado: "authority_generation_fallback_mtime",
      motivo: "db_indisponivel",
      autoridadeSolicitada,
      autoridadeUsada: "mtime",
      maisNova: resultado.maisNova
    }, deps.agora || Date.now());
    return resultado;
  }

  let decisaoGeneration;
  try {
    decisaoGeneration = await repo.avaliarAutoridadeRecovery(cliente, {
      contexto: texto(ctx.contexto || ""),
      validarEstadoFisico: ({ state }) => validarEstadoFisicoRecoveryGeneration(cliente, state, deps)
    }, deps);
  } catch (erro) {
    decisaoGeneration = {
      ok: false,
      conclusiva: false,
      fallbackMtime: true,
      motivo: erro?.message || "db_indisponivel"
    };
  }

  if (decisaoGeneration?.ok === true && decisaoGeneration.conclusiva === true) {
    const maisNova = decisaoGeneration.maisNova === true;
    logRecoveryAuthority(deps.logger, {
      versao: 1,
      evento: "recovery_authority",
      clienteId: cliente,
      contexto: texto(ctx.contexto || ""),
      resultado: "authority_generation_conclusiva",
      motivo: decisaoGeneration.motivo || "",
      autoridadeSolicitada,
      autoridadeUsada: "generation",
      maisNova,
      dbRevision: decisaoGeneration.state?.revision ?? null,
      dbVivaGeneration: decisaoGeneration.state?.vivaGeneration ?? null,
      dbDurableCheckpointGeneration: decisaoGeneration.state?.durableCheckpointGeneration ?? null,
      dbDirtyGeneration: decisaoGeneration.state?.dirtyGeneration ?? null
    }, deps.agora || Date.now());
    return {
      ok: true,
      clienteId: cliente,
      autoridadeSolicitada,
      autoridadeUsada: "generation",
      generationConclusiva: true,
      maisNova,
      recoveryAplicado: false,
      fallbackMtime: false,
      motivo: decisaoGeneration.motivo || (maisNova ? "generation_viva_mais_nova" : "generation_legado_cobre_viva"),
      state: decisaoGeneration.state || null
    };
  }

  const resultado = resultadoMtime();
  resultado.motivo = decisaoGeneration?.motivo || "generation_inconclusiva";
  resultado.validacaoGeneration = decisaoGeneration?.validacao || null;
  logRecoveryAuthority(deps.logger, {
    versao: 1,
    evento: "recovery_authority",
    clienteId: cliente,
    contexto: texto(ctx.contexto || ""),
    resultado: "authority_generation_fallback_mtime",
    motivo: resultado.motivo,
    autoridadeSolicitada,
    autoridadeUsada: "mtime",
    maisNova: resultado.maisNova,
    dbRevision: decisaoGeneration?.state?.revision ?? null,
    dbVivaGeneration: decisaoGeneration?.state?.vivaGeneration ?? null,
    dbDurableCheckpointGeneration: decisaoGeneration?.state?.durableCheckpointGeneration ?? null,
    dbDirtyGeneration: decisaoGeneration?.state?.dirtyGeneration ?? null,
    proofSize: decisaoGeneration?.validacao?.proofSize ?? null,
    statSize: decisaoGeneration?.validacao?.statSize ?? null,
    proofMtimeMs: decisaoGeneration?.validacao?.proofMtimeMs ?? null,
    statMtimeMs: decisaoGeneration?.validacao?.statMtimeMs ?? null,
    ...(decisaoGeneration?.validacao?.proofMismatchTelemetry
      ? { proofMismatchTelemetry: decisaoGeneration.validacao.proofMismatchTelemetry }
      : {})
  }, deps.agora || Date.now());
  return resultado;
}

function escreverFilaViva(clienteId = "admin", entradas = [], deps = {}) {
  const escritor = deps.writeClienteJson || writeClienteJson;
  if (typeof escritor !== "function") {
    return {
      ok: false,
      motivo: "writeClienteJson_indisponivel",
      etapa: "write",
      codigoErro: "writeClienteJson_indisponivel",
      errno: null,
      causaInterna: "writeClienteJson_indisponivel"
    };
  }
  const normalizada = normalizarEntradasViva(entradas, deps.agora || Date.now())
    .filter(entrada => entrada.bucket === "viva");
  const cliente = clienteSeguro(clienteId);
  const caminhoViva = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const telemetry = deps.vivaProofTelemetry || vivaProofTelemetry.obterOuCriarContexto(cliente, deps, {
    caller: deps.caller || deps.origem || deps.motivo
  });
  try {
    vivaProofTelemetry.emit(telemetry, "viva_write_begin", {
      generation: deps.generation,
      fileRevision: deps.fileRevision,
      sucesso: true
    }, deps);
    let ok;
    try {
      ok = escritor(cliente, FILA_VIVA_ARQUIVO, normalizada);
    } catch (erro) {
      vivaProofTelemetry.emit(telemetry, "viva_write_done", {
        generation: deps.generation,
        fileRevision: deps.fileRevision,
        sucesso: false,
        error: erro
      }, deps);
      throw erro;
    }
    vivaProofTelemetry.emit(telemetry, "viva_write_done", {
      generation: deps.generation,
      fileRevision: deps.fileRevision,
      sucesso: ok !== false
    }, deps);
    let vivaFileProof = null;
    if (ok !== false && deps.publicarFileProof === true) {
      const proof = publicarProofFilaViva(cliente, {
        generation: deps.generation,
        fileRevision: deps.fileRevision,
        contentHash: deps.contentHash
      }, deps);
      if (proof.ok !== true) {
        return {
          ok: false,
          motivo: proof.motivo || "proof_viva_falhou",
          erro: proof.erro || "",
          totalViva: normalizada.length,
          bytesFilaViva: tamanhoJsonBytes(normalizada),
          vivaFileProof: proof.proof || null,
          etapa: "proof",
          codigoErro: textoCurto(proof.motivo || "proof_viva_falhou", 80),
          errno: null,
          path: caminhoSeguroArquivo(caminhoViva, cliente),
          causaInterna: textoCurto(proof.erro || proof.motivo || "proof_viva_falhou", 160)
        };
      }
      vivaFileProof = proof.proof;
    }
    if (ok !== false) {
      const referencias = publicarReferenciasFilaViva(cliente, normalizada, {
        getClienteJsonPath: deps.getClienteJsonPath || getClienteJsonPath,
        writeClienteJson: escritor,
        fs: deps.fs || fs
      });
      if (!referencias.ok) {
        logOperacional(deps.logger, {
          evento: "fila_gc_references_error", clienteId: cliente,
          reasonCode: referencias.motivo
        });
      }
    }
    return {
      ok: ok !== false,
      motivo: ok === false ? "write_retorno_false" : "fila_viva_escrita",
      totalViva: normalizada.length,
      bytesFilaViva: tamanhoJsonBytes(normalizada),
      vivaFileProof,
      etapa: ok === false ? "write" : "",
      codigoErro: ok === false ? "write_retorno_false" : "",
      errno: null,
      path: ok === false ? caminhoSeguroArquivo(caminhoViva, cliente) : "",
      causaInterna: ok === false ? "write_retorno_false" : ""
    };
  } catch (erro) {
    const detalhe = detalheErroArquivo(erro, "write", "erro_escrita_fila_viva");
    return {
      ok: false,
      motivo: "erro_escrita_fila_viva",
      erro: erro?.message || "erro_escrita",
      ...detalhe,
      path: caminhoSeguroArquivo(caminhoViva, cliente)
    };
  }
}

function inserirItemFilaVivaIncremental(clienteId = "admin", item = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const agora = deps.agora || Date.now();
  const fsImpl = deps.fs || fs;
  const caminhoViva = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(caminhoViva, [], fsImpl);

  if (!leitura.ok && !["arquivo_ausente", "arquivo_vazio"].includes(leitura.motivo)) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    log2C(deps.logger, {
      versao: 1,
      evento: "insert_viva_incremental",
      clienteId: cliente,
      ok: false,
      fallbackLegado: true,
      motivo: leitura.motivo,
      bytesLidosViva: leitura.bytes || 0,
      insertVivaMs: duracaoMs
    });
    return {
      ok: false,
      motivo: leitura.motivo,
      erro: leitura.erro,
      fallbackLegado: true,
      etapa: leitura.etapa || "read",
      codigoErro: leitura.codigoErro || leitura.motivo,
      errno: leitura.errno ?? null,
      path: caminhoSeguroArquivo(caminhoViva, cliente),
      itemId: idItem(item),
      statusAntes: "",
      statusDepois: statusItem(item),
      causaInterna: leitura.causaInterna || leitura.motivo,
      bytesLidosViva: leitura.bytes || 0,
      insertVivaMs: duracaoMs
    };
  }

  const entradasExistentes = normalizarEntradasViva(leitura.valor, agora)
    .filter(entrada => entrada.bucket === "viva");
  const posicaoLegada = Number.isInteger(Number(deps.posicaoLegada))
    ? Number(deps.posicaoLegada)
    : entradasExistentes.length;
  const entradaNova = normalizarEntradaViva(item, posicaoLegada, agora);

  if (entradaNova.bucket !== "viva") {
    const historico = appendHistoricoIncremental(cliente, entradaNova, { ...deps, agora });
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    log2C(deps.logger, {
      versao: 1,
      evento: "insert_terminal_historico_incremental",
      clienteId: cliente,
      ok: historico.ok === true,
      motivo: historico.motivo,
      bytesHistorico: historico.bytes || 0,
      insertVivaMs: duracaoMs
    });
    return {
      ok: historico.ok === true,
      motivo: historico.motivo,
      entrada: entradaNova,
      item: entradaNova.item,
      terminalHistorico: true,
      bytesHistorico: historico.bytes || 0,
      insertVivaMs: duracaoMs
    };
  }

  const idNovo = entradaNova.id;
  const jaExiste = entradasExistentes.some(entrada => entrada.id === idNovo);
  const entradasAtualizadas = jaExiste
    ? entradasExistentes.map(entrada => entrada.id === idNovo ? entradaNova : entrada)
    : entradasExistentes.concat(entradaNova);
  const escrita = escreverFilaViva(cliente, entradasAtualizadas, { ...deps, agora });
  const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);

  if (escrita.ok !== true || deps.logSucesso === true) {
    log2C(deps.logger, {
      versao: 1,
      evento: "insert_viva_incremental",
      clienteId: cliente,
      ok: escrita.ok === true,
      fallbackLegado: escrita.ok !== true,
      idempotente: jaExiste,
      totalViva: escrita.totalViva || entradasAtualizadas.length,
      bytesLidosViva: leitura.bytes || 0,
      bytesFilaViva: escrita.bytesFilaViva || 0,
      insertVivaMs: duracaoMs
    });
  }

  return {
    ok: escrita.ok === true,
    motivo: escrita.motivo,
    entrada: entradaNova,
    item: entradaNova.item,
    etapa: escrita.etapa || "",
    codigoErro: escrita.codigoErro || "",
    errno: escrita.errno ?? null,
    path: escrita.path || caminhoSeguroArquivo(caminhoViva, cliente),
    itemId: entradaNova.id,
    statusAntes: "",
    statusDepois: entradaNova.status,
    causaInterna: escrita.causaInterna || "",
    idempotente: jaExiste,
    totalViva: escrita.totalViva || entradasAtualizadas.length,
    bytesLidosViva: leitura.bytes || 0,
    bytesFilaViva: escrita.bytesFilaViva || 0,
    vivaFileProof: escrita.vivaFileProof || null,
    insertVivaMs: duracaoMs,
    fallbackLegado: escrita.ok !== true
  };
}

function atualizarItemFilaVivaIncremental(clienteId = "admin", item = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const agora = deps.agora || Date.now();
  const fsImpl = deps.fs || fs;
  const caminhoViva = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(caminhoViva, [], fsImpl);

  if (!leitura.ok && !["arquivo_ausente", "arquivo_vazio"].includes(leitura.motivo)) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    log2C(deps.logger, {
      versao: 1,
      evento: "update_viva_incremental",
      clienteId: cliente,
      ok: false,
      fallbackLegado: true,
      motivo: leitura.motivo,
      bytesLidosViva: leitura.bytes || 0,
      updateVivaMs: duracaoMs
    });
    return {
      ok: false,
      motivo: leitura.motivo,
      erro: leitura.erro,
      fallbackLegado: true,
      atualizouViva: false,
      removeuDaViva: false,
      etapa: leitura.etapa || "read",
      codigoErro: leitura.codigoErro || leitura.motivo,
      errno: leitura.errno ?? null,
      path: caminhoSeguroArquivo(caminhoViva, cliente),
      itemId: idItem(item),
      statusAntes: "",
      statusDepois: statusItem(item),
      causaInterna: leitura.causaInterna || leitura.motivo,
      bytesLidosViva: leitura.bytes || 0,
      updateVivaMs: duracaoMs
    };
  }

  const entradasExistentes = normalizarEntradasViva(leitura.valor, agora)
    .filter(entrada => entrada.bucket === "viva");
  const indice = entradasExistentes.findIndex(entrada => entradasReferemMesmoItemFilaV2(entrada, item));
  if (indice < 0) {
    const provaTerminal = provarItemTerminalizadoNoHistorico(cliente, item, { ...deps, agora });
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    if (provaTerminal.provado === true) {
      return {
        ok: true,
        idempotente: true,
        terminalHistorico: true,
        motivo: "item_ja_terminal_idempotente",
        atualizouViva: false,
        removeuDaViva: false,
        etapa: "validacao_item",
        codigoErro: "item_ja_terminal_idempotente",
        errno: null,
        path: caminhoSeguroArquivo(caminhoViva, cliente),
        itemId: idItem(item),
        statusAntes: provaTerminal.status || "",
        statusDepois: statusItem(item),
        causaInterna: "item_ja_terminal_idempotente",
        terminalHistoricoFonte: provaTerminal.fonte,
        totalViva: entradasExistentes.length,
        bytesLidosViva: leitura.bytes || 0,
        updateVivaMs: duracaoMs,
        rodadaId: texto(deps.rodadaId || deps.cicloId || "")
      };
    }
    return {
      ok: false,
      idempotente: false,
      tipoFalha: "mutacao_viva_nao_confirmada",
      motivo: "mutacao_viva_nao_confirmada",
      atualizouViva: false,
      removeuDaViva: false,
      etapa: "validacao_item",
      codigoErro: "item_nao_encontrado_na_viva",
      errno: null,
      path: caminhoSeguroArquivo(caminhoViva, cliente),
      itemId: idItem(item),
      statusAntes: "",
      statusDepois: statusItem(item),
      causaInterna: "item_nao_encontrado_na_viva",
      totalViva: entradasExistentes.length,
      bytesLidosViva: leitura.bytes || 0,
      updateVivaMs: duracaoMs,
      rodadaId: texto(deps.rodadaId || deps.cicloId || "")
    };
  }

  const entradaAtual = entradasExistentes[indice];
  const posicaoFinal = Number.isInteger(Number(deps.posicaoLegada))
    ? Number(deps.posicaoLegada)
    : entradaAtual.posicaoLegada;
  const itemAtualizado = preservarTerminalContraRegressao(
    entradaAtual.item || {},
    { ...item, posicaoLegada: item.posicaoLegada ?? posicaoFinal },
    deps.permitirRegressaoStatus === true,
    agora
  );
  const classificacao = classificarItemFilaV2(itemAtualizado, { agora });

  if (classificacao.bucket === "historico") {
    const transicao = moverTerminalParaHistorico(cliente, entradasExistentes, {
      ...entradaAtual,
      item: itemAtualizado,
      status: statusItem(itemAtualizado),
      bucket: "historico",
      motivoBucket: classificacao.motivo || "status_terminal"
    }, { ...deps, agora });
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    const terminalProof = transicao.escrita?.vivaFileProof || null;
    const telemetry = deps.vivaProofTelemetry || vivaProofTelemetry.obterOuCriarContexto(cliente, deps, {
      caller: "terminal_transition"
    });
    vivaProofTelemetry.emit(telemetry, "terminal_transition", {
      generation: terminalProof?.generation ?? deps.generation,
      fileRevision: terminalProof?.fileRevision || deps.fileRevision,
      proof: terminalProof,
      caller: "terminal_transition",
      sucesso: transicao.ok === true,
      detalhes: {
        vivaFileProofProduzido: Boolean(terminalProof),
        vivaFileProofRetornadoNoResultado: false,
        transicaoEscritaOk: transicao.escrita?.ok === true,
        transicaoMotivo: transicao.motivo || ""
      }
    }, deps);
    return {
      ok: transicao.ok === true,
      motivo: transicao.motivo,
      item: itemAtualizado,
      entrada: {
        ...entradaAtual,
        item: itemAtualizado,
        status: statusItem(itemAtualizado),
        bucket: "historico",
        motivoBucket: classificacao.motivo || "status_terminal"
      },
      atualizouViva: false,
      removeuDaViva: transicao.removeuDaViva === true,
      totalViva: transicao.filaViva?.length ?? entradasExistentes.length,
      bytesLidosViva: leitura.bytes || 0,
      bytesFilaViva: transicao.escrita?.bytesFilaViva || 0,
      updateVivaMs: duracaoMs,
      fallbackLegado: transicao.ok !== true,
      historico: transicao.historico
    };
  }

  const entradaAtualizada = normalizarEntradaViva({
    ...entradaAtual,
    posicaoLegada: posicaoFinal,
    bucket: "viva",
    motivoBucket: classificacao.motivo || entradaAtual.motivoBucket || "",
    status: statusItem(itemAtualizado),
    item: itemAtualizado
  }, posicaoFinal, agora);
  const entradasAtualizadas = entradasExistentes.map((entrada, i) => i === indice ? entradaAtualizada : entrada);
  const escrita = escreverFilaViva(cliente, entradasAtualizadas, { ...deps, agora });
  const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);

  if (escrita.ok !== true || deps.logSucesso === true) {
    log2C(deps.logger, {
      versao: 1,
      evento: "update_viva_incremental",
      clienteId: cliente,
      ok: escrita.ok === true,
      fallbackLegado: escrita.ok !== true,
      status: entradaAtualizada.status,
      totalViva: escrita.totalViva || entradasAtualizadas.length,
      bytesLidosViva: leitura.bytes || 0,
      bytesFilaViva: escrita.bytesFilaViva || 0,
      updateVivaMs: duracaoMs
    });
  }

  return {
    ok: escrita.ok === true,
    motivo: escrita.motivo,
    entrada: entradaAtualizada,
    item: entradaAtualizada.item,
    atualizouViva: escrita.ok === true,
    removeuDaViva: false,
    etapa: escrita.etapa || "",
    codigoErro: escrita.codigoErro || "",
    errno: escrita.errno ?? null,
    path: escrita.path || caminhoSeguroArquivo(caminhoViva, cliente),
    itemId: entradaAtualizada.id,
    statusAntes: entradaAtual.status || "",
    statusDepois: entradaAtualizada.status,
    causaInterna: escrita.causaInterna || "",
    totalViva: escrita.totalViva || entradasAtualizadas.length,
    bytesLidosViva: leitura.bytes || 0,
    bytesFilaViva: escrita.bytesFilaViva || 0,
    vivaFileProof: escrita.vivaFileProof || null,
    updateVivaMs: duracaoMs,
    fallbackLegado: escrita.ok !== true
  };
}

function removerItemFilaVivaIncremental(clienteId = "admin", item = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const agora = deps.agora || Date.now();
  const fsImpl = deps.fs || fs;
  const caminhoViva = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(caminhoViva, [], fsImpl);

  if (!leitura.ok && !["arquivo_ausente", "arquivo_vazio"].includes(leitura.motivo)) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    log2C(deps.logger, {
      versao: 1,
      evento: "removal_viva_incremental",
      clienteId: cliente,
      ok: false,
      fallbackLegado: true,
      motivo: leitura.motivo,
      bytesLidosViva: leitura.bytes || 0,
      removalVivaMs: duracaoMs
    });
    return {
      ok: false,
      motivo: leitura.motivo,
      erro: leitura.erro,
      fallbackLegado: true,
      removeuDaViva: false,
      etapa: leitura.etapa || "read",
      codigoErro: leitura.codigoErro || leitura.motivo,
      errno: leitura.errno ?? null,
      path: caminhoSeguroArquivo(caminhoViva, cliente),
      itemId: idItem(item),
      statusAntes: "",
      statusDepois: statusItem(item),
      causaInterna: leitura.causaInterna || leitura.motivo,
      bytesLidosViva: leitura.bytes || 0,
      removalVivaMs: duracaoMs
    };
  }

  const entradasExistentes = normalizarEntradasViva(leitura.valor, agora)
    .filter(entrada => entrada.bucket === "viva");
  const entradasAtualizadas = entradasExistentes.filter(entrada => !entradasReferemMesmoItemFilaV2(entrada, item));
  const removeu = entradasAtualizadas.length !== entradasExistentes.length;

  if (!removeu) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    return {
      ok: true,
      idempotente: true,
      motivo: "item_ausente_na_viva",
      removeuDaViva: false,
      etapa: "validacao_item",
      codigoErro: "item_ausente_na_viva",
      errno: null,
      path: caminhoSeguroArquivo(caminhoViva, cliente),
      itemId: idItem(item),
      statusAntes: "",
      statusDepois: statusItem(item),
      causaInterna: "item_ausente_na_viva",
      totalViva: entradasExistentes.length,
      bytesLidosViva: leitura.bytes || 0,
      removalVivaMs: duracaoMs
    };
  }

  const escrita = escreverFilaViva(cliente, entradasAtualizadas, { ...deps, agora });
  const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);

  if (escrita.ok !== true || deps.logSucesso === true) {
    log2C(deps.logger, {
      versao: 1,
      evento: "removal_viva_incremental",
      clienteId: cliente,
      ok: escrita.ok === true,
      fallbackLegado: escrita.ok !== true,
      totalVivaAntes: entradasExistentes.length,
      totalVivaDepois: escrita.totalViva || entradasAtualizadas.length,
      bytesLidosViva: leitura.bytes || 0,
      bytesFilaViva: escrita.bytesFilaViva || 0,
      removalVivaMs: duracaoMs
    });
  }

  return {
    ok: escrita.ok === true,
    motivo: escrita.motivo,
    removeuDaViva: escrita.ok === true,
    etapa: escrita.etapa || "",
    codigoErro: escrita.codigoErro || "",
    errno: escrita.errno ?? null,
    path: escrita.path || caminhoSeguroArquivo(caminhoViva, cliente),
    itemId: idItem(item),
    statusAntes: statusItem(item),
    statusDepois: "",
    causaInterna: escrita.causaInterna || "",
    totalViva: escrita.totalViva || entradasAtualizadas.length,
    bytesLidosViva: leitura.bytes || 0,
    bytesFilaViva: escrita.bytesFilaViva || 0,
    vivaFileProof: escrita.vivaFileProof || null,
    removalVivaMs: duracaoMs,
    fallbackLegado: escrita.ok !== true
  };
}

function recuperarFilaVivaDoLegado(clienteId = "admin", deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const filaLegada = Array.isArray(deps.filaLegada)
    ? deps.filaLegada.filter(item => clienteSeguro(item?.clienteId || "admin") === cliente)
    : lerFilaLegada(cliente, deps);
  const projecao = projetarFilaV2(filaLegada, { agora: deps.agora || Date.now() });
  const escrita = escreverFilaViva(cliente, projecao.viva, deps);
  const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);

  logOperacional(deps.logger, {
    versao: 1,
    evento: "recovery_viva",
    clienteId: cliente,
    ok: escrita.ok === true,
    fonte: "fila_json_legado",
    motivo: escrita.motivo,
    totalLegado: projecao.totalLegado,
    totalViva: projecao.totalViva,
    totalHistorico: projecao.totalHistorico,
    divergencias: projecao.comparacao?.divergencias || 0,
    bytesFilaViva: escrita.bytesFilaViva || 0,
    duracaoMs
  });

  return {
    ok: escrita.ok === true,
    fonte: "fila_json_legado",
    motivo: escrita.motivo,
    recovery: true,
    entradas: projecao.viva,
    itens: projecao.viva.map(entrada => entrada.item),
    projecao,
    escrita,
    vivaFileProof: escrita.vivaFileProof || null
  };
}

async function inserirItemFilaVivaCoordenado(clienteId = "admin", item = {}, deps = {}) {
  const resultado = await executarEscritaFilaV2Coordenada(
    clienteId,
    "insert_viva",
    ({ nextGeneration, fileRevision, vivaProofTelemetry }) => executarMutacaoVivaNoModoConfigurado(
      clienteId,
      "insert",
      item,
      {
        nextGeneration,
        fileRevision,
        vivaProofTelemetry,
        escritor: () => inserirItemFilaVivaIncremental(clienteId, item, {
          ...deps,
          generation: nextGeneration,
          fileRevision,
          publicarFileProof: true
        })
      },
      deps
    ),
    {
      ...deps,
      mutationType: "insert",
      mutationItem: item,
      checkpointSincronizado: false,
      motivo: deps.motivo || "insert_viva"
    }
  );
  const projecaoLeve = resultado.ok === true
    ? atualizarProjecaoLeveIncremental(clienteId, resultado.item || item, deps)
    : { ok: true, pulou: true, motivo: "insert_viva_falhou" };
  return { ...resultado, projecaoLeve };
}

async function atualizarItemFilaVivaCoordenado(clienteId = "admin", item = {}, deps = {}) {
  const resultado = await executarEscritaFilaV2Coordenada(
    clienteId,
    deps.checkpointSincronizado === false ? "update_viva" : "legacy_sync_update",
    async ({ nextGeneration, fileRevision, vivaProofTelemetry }) => {
      const depsCoordenadas = terminalIndexAuthority.marcarCoordenada({
        ...deps, checkpointSincronizado: deps.checkpointSincronizado !== false
      });
      let resultado = await executarMutacaoVivaNoModoConfigurado(
        clienteId,
        "update",
        item,
        {
          nextGeneration,
          fileRevision,
          vivaProofTelemetry,
          escritor: () => atualizarItemFilaVivaIncremental(clienteId, item, {
            ...depsCoordenadas,
            generation: nextGeneration,
            fileRevision,
            publicarFileProof: true
          })
        },
        depsCoordenadas
      );
      if (deps.exigirMutacao === true &&
          resultado?.atualizouViva !== true &&
          resultado?.removeuDaViva !== true &&
          resultado?.terminalHistorico !== true) {
        return {
          ...resultado,
          ok: false,
          tipoFalha: "mutacao_viva_nao_confirmada",
          motivo: "mutacao_viva_nao_confirmada"
        };
      }
      return anexarProofLegadoSeSolicitado(clienteId, resultado, nextGeneration, fileRevision, deps);
    },
    {
      ...deps,
      mutationType: "update",
      mutationItem: item,
      checkpointSincronizado: deps.checkpointSincronizado === false ? false : true,
      motivo: deps.motivo || (deps.checkpointSincronizado === false ? "update_viva" : "legacy_sync_update")
    }
  );
  const projecaoLeve = resultado.ok === true && resultado.idempotente !== true
    ? atualizarProjecaoLeveIncremental(clienteId, resultado.item || item, deps)
    : { ok: true, pulou: true, motivo: resultado.idempotente === true ? "update_viva_idempotente" : "update_viva_falhou" };
  return { ...resultado, projecaoLeve };
}

async function removerItemFilaVivaCoordenado(clienteId = "admin", item = {}, deps = {}) {
  const resultado = await executarEscritaFilaV2Coordenada(
    clienteId,
    "legacy_sync_remove",
    async ({ nextGeneration, fileRevision, vivaProofTelemetry }) => {
      const resultado = await executarMutacaoVivaNoModoConfigurado(
        clienteId,
        "remove",
        item,
        {
          nextGeneration,
          fileRevision,
          vivaProofTelemetry,
          escritor: () => removerItemFilaVivaIncremental(clienteId, item, {
            ...deps,
            generation: nextGeneration,
            fileRevision,
            publicarFileProof: true
          })
        },
        { ...deps, checkpointSincronizado: true }
      );
      return anexarProofLegadoSeSolicitado(clienteId, resultado, nextGeneration, fileRevision, deps);
    },
    {
      ...deps,
      mutationType: "remove",
      mutationItem: item,
      checkpointSincronizado: true,
      motivo: deps.motivo || "legacy_sync_remove"
    }
  );
  const projecaoLeve = resultado.ok === true
    ? removerProjecaoLeveIncremental(clienteId, resultado.item || item, deps)
    : { ok: true, pulou: true, motivo: "remove_viva_falhou" };
  return { ...resultado, projecaoLeve };
}

async function recuperarFilaVivaDoLegadoCoordenado(clienteId = "admin", deps = {}) {
  return executarEscritaFilaV2Coordenada(
    clienteId,
    "recovery_viva",
    ({ nextGeneration, fileRevision }) => {
      const resultado = recuperarFilaVivaDoLegado(clienteId, {
        ...deps,
        generation: nextGeneration,
        fileRevision,
        publicarFileProof: true
      });
      return anexarProofLegadoSeSolicitado(clienteId, resultado, nextGeneration, fileRevision, {
        ...deps,
        publicarLegacyProof: true
      });
    },
    {
      ...deps,
      checkpointSincronizado: true,
      motivo: deps.motivo || deps.motivoRecovery || "recovery_viva"
    }
  );
}

function mapaPorId(entradas = []) {
  const mapa = new Map();
  for (const entrada of lista(entradas)) {
    const normalizada = normalizarEntradaViva(entrada, entrada?.posicaoLegada || 0, Date.now());
    const chave = normalizada.id;
    if (!mapa.has(chave)) {
      mapa.set(chave, normalizada);
    }
  }
  return mapa;
}

function compararVivaComLegadoInterno(clienteId = "admin", entradasViva = [], filaLegada = [], deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const legadoCliente = lista(filaLegada).filter(item => clienteSeguro(item?.clienteId || "admin") === cliente);
  const projecao = projetarFilaV2(legadoCliente, { agora: deps.agora || Date.now() });
  const vivaNormalizada = normalizarEntradasViva(entradasViva, deps.agora || Date.now());
  const idsEsperados = projecao.viva.map(entrada => entrada.id);
  const idsViva = vivaNormalizada.map(entrada => entrada.id);
  const mapaEsperado = mapaPorId(projecao.viva);
  const mapaAtual = mapaPorId(vivaNormalizada);
  const idsAusentes = [];
  const idsExtras = [];
  const statusDivergentes = [];
  const idsDuplicados = [];
  const idsRecentesAusentes = [];

  const contagemViva = new Map();
  for (const id of idsViva) {
    contagemViva.set(id, (contagemViva.get(id) || 0) + 1);
  }
  for (const [id, quantidade] of contagemViva.entries()) {
    if (quantidade > 1) idsDuplicados.push(id);
  }

  for (const id of idsEsperados) {
    const esperado = mapaEsperado.get(id);
    const atual = mapaAtual.get(id);
    if (!atual) {
      idsAusentes.push(id);
      if (esperado && esperado.bucket === "viva" && esperado.motivoBucket === "enviado_recente_executor_2h") {
        idsRecentesAusentes.push(id);
      }
      continue;
    }
    if (statusItem(esperado.item) !== statusItem(atual.item) || esperado.bucket !== atual.bucket) {
      statusDivergentes.push(id);
    }
    if ((esperado.motivoBucket || "") !== (atual.motivoBucket || "")) {
      statusDivergentes.push(id);
    }
  }

  for (const id of idsViva) {
    if (!mapaEsperado.has(id)) idsExtras.push(id);
  }

  const amostrarDivergencias = (ids = [], mapa = new Map(), limite = 5) => ids.slice(0, limite).map(id => {
    const entrada = mapa.get(id) || {};
    return {
      id,
      status: entrada.status || statusItem(entrada.item || {}),
      posicaoLegada: Number.isInteger(Number(entrada.posicaoLegada)) ? Number(entrada.posicaoLegada) : null,
      bucket: entrada.bucket || "",
      motivoBucket: entrada.motivoBucket || ""
    };
  });

  const divergencias =
    idsAusentes.length +
    idsExtras.length +
    statusDivergentes.length +
    idsDuplicados.length +
    idsRecentesAusentes.length;

  return {
    ok: divergencias === 0,
    totalLegado: legadoCliente.length,
    totalVivaEsperado: idsEsperados.length,
    totalVivaAtual: idsViva.length,
    idsAusentes: idsAusentes.slice(0, 20),
    idsExtras: idsExtras.slice(0, 20),
    statusDivergentes: Array.from(new Set(statusDivergentes)).slice(0, 20),
    idsDuplicados: idsDuplicados.slice(0, 20),
    idsRecentesAusentes: idsRecentesAusentes.slice(0, 20),
    amostraExtrasNaViva: amostrarDivergencias(idsExtras, mapaAtual),
    amostraAusentesNaViva: amostrarDivergencias(idsAusentes, mapaEsperado),
    amostraDuplicadosNaViva: amostrarDivergencias(idsDuplicados, mapaAtual),
    divergencias
  };
}

function lerFilaViva(clienteId = "admin", deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const file = caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps);
  const leitura = lerJsonArquivoDireto(file, null, fsImpl);
  const permitirRecovery = deps.permitirRecovery !== false;

  if (leitura.ok && Array.isArray(leitura.valor)) {
    const entradas = normalizarEntradasViva(leitura.valor, deps.agora || Date.now())
      .filter(entrada => entrada.bucket === "viva");
    const legado = deps.filaLegada || lerFilaLegada(cliente, deps);
    const comparacao = compararVivaComLegado(cliente, entradas, legado, deps);
      if (!comparacao.ok) {
        const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
      if (!permitirRecovery || deveUsarFilaV2Operacional(cliente, deps.env || process.env, deps)) {
        logOperacional(deps.logger, {
          versao: 1,
          evento: "divergencia_viva_legado",
          clienteId: cliente,
          ok: false,
          totalLegado: comparacao.totalLegado,
          totalViva: comparacao.totalVivaAtual,
          divergencias: comparacao.divergencias,
          idsRecentesAusentes: comparacao.idsRecentesAusentes.length,
          idsDuplicados: comparacao.idsDuplicados.length,
          idsExtras: comparacao.idsExtras.length,
          idsAusentes: comparacao.idsAusentes.length,
          extrasNaViva: comparacao.idsExtras.length,
          ausentesNaViva: comparacao.idsAusentes.length,
          duplicadosNaViva: comparacao.idsDuplicados.length,
          amostraExtrasNaViva: comparacao.amostraExtrasNaViva,
          amostraAusentesNaViva: comparacao.amostraAusentesNaViva,
          amostraDuplicadosNaViva: comparacao.amostraDuplicadosNaViva,
          recoveryBloqueado: true,
          recoveryRequerLock: permitirRecovery === true,
          duracaoMs
        });
        return {
          ok: false,
          fonte: "fila_viva",
          recovery: false,
          recuperacaoBloqueada: true,
          sideEffectBlocked: true,
          fallbackLegado: true,
          motivoFallback: "viva_divergente_legado",
          entradas,
          itens: entradas.map(entrada => entrada.item),
          bytes: leitura.bytes || 0,
          comparacao
        };
      }
      const recovery = recuperarFilaVivaDoLegado(cliente, {
        ...deps,
        motivoRecovery: "viva_divergente_legado",
        logger: deps.logger
      });
      logOperacional(deps.logger, {
        versao: 1,
        evento: "divergencia_viva_legado",
        clienteId: cliente,
        ok: false,
        totalLegado: comparacao.totalLegado,
        totalViva: comparacao.totalVivaAtual,
        divergencias: comparacao.divergencias,
        idsRecentesAusentes: comparacao.idsRecentesAusentes.length,
        idsDuplicados: comparacao.idsDuplicados.length,
        idsExtras: comparacao.idsExtras.length,
        idsAusentes: comparacao.idsAusentes.length,
        extrasNaViva: comparacao.idsExtras.length,
        ausentesNaViva: comparacao.idsAusentes.length,
        duplicadosNaViva: comparacao.idsDuplicados.length,
        amostraExtrasNaViva: comparacao.amostraExtrasNaViva,
        amostraAusentesNaViva: comparacao.amostraAusentesNaViva,
        amostraDuplicadosNaViva: comparacao.amostraDuplicadosNaViva,
        duracaoMs
      });
      return {
        ...recovery,
        fallbackLegado: true,
        motivoFallback: "viva_divergente_legado",
        comparacao
      };
    }
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    logOperacional(deps.logger, {
      versao: 1,
      evento: "read_fila_viva",
      clienteId: cliente,
      ok: true,
      fonte: "fila_viva",
      totalViva: entradas.length,
      bytesFilaViva: leitura.bytes || 0,
      fallbackLegado: false,
      divergencias: 0,
      duracaoMs
    });
    return {
      ok: true,
      fonte: "fila_viva",
      recovery: false,
      entradas,
      itens: entradas.map(entrada => entrada.item),
      bytes: leitura.bytes || 0,
      comparacao
    };
  }

  if (!permitirRecovery) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    logOperacional(deps.logger, {
      versao: 1,
      evento: "read_fila_viva_indisponivel",
      clienteId: cliente,
      ok: false,
      fonte: "fila_viva",
      motivo: leitura.motivo,
      recoveryBloqueado: true,
      bytesFilaViva: leitura.bytes || 0,
      duracaoMs
    });
    return {
      ok: false,
      fonte: "fila_viva",
      recovery: false,
      recuperacaoBloqueada: true,
      sideEffectBlocked: true,
      fallbackLegado: true,
      motivoFallback: leitura.motivo,
      erroFallback: leitura.erro || "",
      entradas: [],
      itens: [],
      bytes: leitura.bytes || 0
    };
  }

  if (deveUsarFilaV2Operacional(cliente, deps.env || process.env, deps)) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    logOperacional(deps.logger, {
      versao: 1,
      evento: "read_fila_viva_indisponivel",
      clienteId: cliente,
      ok: false,
      fonte: "fila_viva",
      motivo: leitura.motivo,
      recoveryBloqueado: true,
      recoveryRequerLock: true,
      bytesFilaViva: leitura.bytes || 0,
      duracaoMs
    });
    return {
      ok: false,
      fonte: "fila_viva",
      recovery: false,
      recuperacaoBloqueada: true,
      sideEffectBlocked: true,
      fallbackLegado: true,
      motivoFallback: leitura.motivo,
      erroFallback: leitura.erro || "",
      entradas: [],
      itens: [],
      bytes: leitura.bytes || 0
    };
  }

  const recovery = recuperarFilaVivaDoLegado(cliente, {
    ...deps,
    motivoRecovery: leitura.motivo,
    logger: deps.logger
  });
  return {
    ...recovery,
    fallbackLegado: true,
    motivoFallback: leitura.motivo,
    erroFallback: leitura.erro || ""
  };
}

function lerFilaVivaReadOnly(clienteId = "admin", deps = {}) {
  return lerFilaViva(clienteId, { ...deps, permitirRecovery: false });
}

function dataSegmentoHistorico(item = {}, agora = Date.now()) {
  const terminalOriginal = timestampTerminalOriginalItem(item);
  if (Number.isFinite(terminalOriginal)) return new Date(terminalOriginal).toISOString().slice(0, 10);
  const candidatos = [
    item.enviadoEm,
    item.dataEnvio,
    item.finalizadoEm,
    item.retidaEm,
    item.erroEm,
    item.expiradaEm,
    item.atualizadoEm,
    item.updatedAt
  ];
  for (const valor of candidatos) {
    const ms = Date.parse(valor);
    if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
  }
  return agoraIso(agora).slice(0, 10);
}

function timestampTerminalOriginalItem(item = {}) {
  const primeiroValido = valores => {
    for (const valor of valores) {
      const ms = Date.parse(valor);
      if (Number.isFinite(ms)) return ms;
    }
    return null;
  };
  const explicito = primeiroValido([item.terminalOcorridoEm, item.terminalizadoEm, item.concluidoEm]);
  if (Number.isFinite(explicito)) return explicito;
  const envio = primeiroValido([item.enviadoEm, item.dataEnvio]);
  if (Number.isFinite(envio)) return envio;
  const falha = primeiroValido([item.erroEm]);
  if (Number.isFinite(falha)) return falha;
  const encerramentoOperacional = primeiroValido([item.retidaEm, item.expiradaEm, item.expiradoEm]);
  if (Number.isFinite(encerramentoOperacional)) return encerramentoOperacional;
  return primeiroValido([item.finalizadoEm]);
}

function chaveHistorico(clienteId = "admin", item = {}, posicaoLegada = -1) {
  const base = [
    clienteSeguro(clienteId),
    idItem(item, posicaoLegada),
    statusItem(item),
    texto(item.enviadoEm || item.dataEnvio || item.finalizadoEm || item.retidaEm || item.erroEm || item.expiradaEm || "")
  ].join("|");
  return crypto.createHash("sha1").update(base).digest("hex");
}

function caminhoSegmentoHistorico(clienteId = "admin", item = {}, deps = {}) {
  const dirCliente = caminhoDirCliente(clienteId, deps);
  if (!dirCliente) return "";
  const dir = path.join(dirCliente, HISTORICO_INCREMENTAL_DIR);
  const data = dataSegmentoHistorico(item, deps.agora || Date.now());
  return path.join(dir, `${data}.jsonl`);
}

function caminhoSegmentoHistoricoLeve(clienteId = "admin", item = {}, deps = {}) {
  const dirCliente = caminhoDirCliente(clienteId, deps);
  if (!dirCliente) return "";
  const dir = path.join(dirCliente, HISTORICO_LEVE_INCREMENTAL_DIR);
  const data = dataSegmentoHistorico(item, deps.agora || Date.now());
  return path.join(dir, `${data}.jsonl`);
}

function chaveHistoricoLeveResultado(clienteId = "admin", item = {}, posicaoLegada = -1) {
  const identidadeExecucao = texto(
    item.id ||
    item.filaItemId ||
    item.itemFilaId ||
    item.filaId ||
    item.idFila ||
    item.execucaoId ||
    item.executionId ||
    item.distribuicaoId ||
    item.distributionId ||
    item.jobId ||
    item.job_id ||
    item.ofertaOperacionalId ||
    item.operacionalId
  );
  const identidadeFallback = texto(
    item.ofertaId ||
    item.oferta_id ||
    item.engineOfertaId ||
    item.engine_oferta_id ||
    item.idOferta ||
    idItem(item, posicaoLegada)
  );
  const nascimentoExecucao = texto(
    item.criadoEm ||
    item.createdAt ||
    item.created_at ||
    item.filaCriadoEm ||
    item.inseridoEm ||
    item.adicionadoEm ||
    item.recebidoEm ||
    item.importadoEm ||
    item.created ||
    ""
  );
  const base = [
    clienteSeguro(clienteId),
    identidadeExecucao
      ? `exec:${identidadeExecucao}`
      : `fallback:${identidadeFallback}|criado:${nascimentoExecucao || `pos:${posicaoLegada}`}`
  ].join("|");
  return crypto.createHash("sha1").update(base).digest("hex");
}

function statusPublicoHistoricoLeve(item = {}, projetado = {}) {
  const progresso = projetado?.progresso && typeof projetado.progresso === "object"
    ? projetado.progresso
    : {};
  const total = Number(progresso.total || 0);
  const enviados = Number(progresso.enviados || 0);
  const status = statusItem(item);
  if (total > 0) {
    if (enviados >= total) return "enviado";
    if (enviados > 0 && enviados < total) return "parcial";
    return "nao_enviado";
  }
  return status === "enviado" || status === "enviada" ? "enviado" : "nao_enviado";
}

function rankEstadoTerminalLeve(valor = "") {
  const estado = texto(valor).trim().toLowerCase();
  if (["enviado", "enviada"].includes(estado)) return 50;
  if (["parcial", "parcialmente_enviado"].includes(estado)) return 45;
  if (/erro|falha/.test(estado)) return 40;
  if (/expir|bloqueado|retid|nao_enviado|não_enviado/.test(estado)) return 30;
  if (/aguard|pendent|process/.test(estado)) return 20;
  return estado ? 10 : 0;
}

function chaveDestinoHistoricoLeve(destino = {}, indice = -1) {
  const canal = texto(destino.canal).trim().toLowerCase();
  const id = texto(destino.destinoId).trim().toLowerCase();
  const nome = texto(destino.destinoNome).trim().toLowerCase();
  if (id) return `${canal}|id:${id}`;
  if (nome) return `${canal}|nome:${nome}`;
  return `pos:${indice}`;
}

function mesclarDestinosHistoricoLeve(anteriores = [], atuais = []) {
  const porChave = new Map();
  const adicionar = (destino, indice) => {
    if (!destino || typeof destino !== "object") return;
    const chave = chaveDestinoHistoricoLeve(destino, indice);
    const anterior = porChave.get(chave);
    if (!anterior) {
      porChave.set(chave, { ...destino });
      return;
    }
    const forte = rankEstadoTerminalLeve(destino.estado) >= rankEstadoTerminalLeve(anterior.estado)
      ? destino
      : anterior;
    const fraco = forte === destino ? anterior : destino;
    porChave.set(chave, { ...fraco, ...forte });
  };
  lista(anteriores).forEach(adicionar);
  lista(atuais).forEach(adicionar);
  return [...porChave.values()];
}

function mesclarItemHistoricoLeveMonotonico(anterior = {}, atual = {}) {
  if (!anterior || typeof anterior !== "object" || !Object.keys(anterior).length) return atual;
  const rankAnterior = Math.max(
    rankEstadoTerminalLeve(anterior.statusPublico),
    rankEstadoTerminalLeve(anterior.statusOperacional)
  );
  const rankAtual = Math.max(
    rankEstadoTerminalLeve(atual.statusPublico),
    rankEstadoTerminalLeve(atual.statusOperacional)
  );
  const terminalAnteriorMs = timestampTerminalOriginalItem(anterior);
  const terminalAtualMs = timestampTerminalOriginalItem(atual);
  if (Number.isFinite(terminalAnteriorMs) && Number.isFinite(terminalAtualMs) &&
      terminalAtualMs < terminalAnteriorMs && rankAtual <= rankAnterior) {
    return anterior;
  }
  const destinos = mesclarDestinosHistoricoLeve(anterior.destinos, atual.destinos);
  const aplicaveis = destinos.filter(destino => destino.aplicavel !== false);
  const enviados = Math.max(
    aplicaveis.filter(destino => rankEstadoTerminalLeve(destino.estado) === 50).length,
    Number(anterior?.progresso?.enviados || 0),
    Number(atual?.progresso?.enviados || 0)
  );
  const total = Math.max(
    aplicaveis.length,
    Number(anterior?.progresso?.total || 0),
    Number(atual?.progresso?.total || 0),
    enviados
  );
  const erros = Math.min(total - enviados, Math.max(
    aplicaveis.filter(destino => /erro|falha/.test(texto(destino.estado).toLowerCase())).length,
    Number(anterior?.progresso?.erros || 0),
    Number(atual?.progresso?.erros || 0)
  ));
  const pendentes = Math.max(0, total - enviados - erros);
  const statusAnterior = anterior.statusPublico || anterior.statusOperacional;
  const statusAtual = atual.statusPublico || atual.statusOperacional;
  const atualMaisForte = rankAtual > rankAnterior;
  const statusPublico = enviados > 0
    ? (total > enviados ? "parcial" : "enviado")
    : (atualMaisForte ? atual.statusPublico : anterior.statusPublico) || "nao_enviado";
  const statusOperacional = atualMaisForte
    ? (atual.statusOperacional || anterior.statusOperacional)
    : (anterior.statusOperacional || atual.statusOperacional);
  const terminalEscolhidoMs = atualMaisForte && Number.isFinite(terminalAtualMs)
    ? terminalAtualMs
    : (Number.isFinite(terminalAnteriorMs) ? terminalAnteriorMs : terminalAtualMs);
  const terminalOcorridoEm = Number.isFinite(terminalEscolhidoMs) ? new Date(terminalEscolhidoMs).toISOString() : "";

  return {
    ...atual,
    ...anterior,
    statusPublico,
    statusOperacional,
    destinos,
    progresso: { enviados, total, pendentes, erros },
    motivoPublico: atualMaisForte ? (atual.motivoPublico || anterior.motivoPublico) : (anterior.motivoPublico || atual.motivoPublico),
    terminalOcorridoEm,
    finalizadoEm: terminalOcorridoEm || anterior.finalizadoEm || atual.finalizadoEm,
    enviadoEm: anterior.enviadoEm || atual.enviadoEm,
    updatedAt: anterior.updatedAt || atual.updatedAt
  };
}

function projetarItemHistoricoLeveTerminal(clienteId = "admin", entradaOuItem = {}, deps = {}) {
  const agora = deps.agora || Date.now();
  const entrada = normalizarEntradaViva(entradaOuItem, entradaOuItem?.posicaoLegada || 0, agora);
  const item = { ...(entrada.item || {}), clienteId: clienteSeguro(clienteId) };
  const projetado = projetarItemFilaLeve(item, {
    clienteId: clienteSeguro(clienteId),
    indice: entrada.posicaoLegada,
    agora
  });
  const statusPublico = statusPublicoHistoricoLeve(item, projetado);
  const detalheArquivo = deps.detalheArquivo || HISTORICO_INCREMENTAL_DIR;
  const terminalMs = timestampTerminalOriginalItem(item);
  const terminalOcorridoEm = Number.isFinite(terminalMs) ? new Date(terminalMs).toISOString() : agoraIso(agora);

  return {
    ...projetado,
    clienteId: clienteSeguro(clienteId),
    statusPublico,
    statusOperacional: statusItem(item),
    terminalOcorridoEm,
    finalizadoEm: terminalOcorridoEm,
    updatedAt: projetado.updatedAt || agoraIso(agora),
    detalheRef: {
      arquivo: detalheArquivo,
      id: projetado.id
    }
  };
}

function hashRegistroHistoricoLeve(registro = {}) {
  const { registradoEm: _registradoEm, hashRegistro: _hashRegistro, ...estavel } = registro || {};
  return crypto.createHash("sha1").update(JSON.stringify(estavel)).digest("hex");
}

function timestampHistoricoLeveRegistro(registro = {}) {
  const item = registro?.item && typeof registro.item === "object" ? registro.item : registro;
  const candidatos = [
    item.terminalOcorridoEm,
    item.finalizadoEm,
    item.enviadoEm,
    item.erroEm,
    item.expiradoEm,
    item.updatedAt,
    item.criadoEm,
    registro.registradoEm
  ];
  for (const valor of candidatos) {
    const ms = Date.parse(valor);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function normalizarInfoCacheHistoricoLeve(valor) {
  if (valor && typeof valor === "object") {
    return {
      hash: texto(valor.hash || valor.hashRegistro || ""),
      timestampMs: Number.isFinite(Number(valor.timestampMs)) ? Number(valor.timestampMs) : 0,
      registro: valor.registro && typeof valor.registro === "object" ? valor.registro : null
    };
  }
  return { hash: texto(valor), timestampMs: 0, registro: null };
}

function registroHistoricoLeveJaMaterializado(infoExistente, hashRegistro = "", timestampMs = 0) {
  const existente = normalizarInfoCacheHistoricoLeve(infoExistente);
  if (!existente.hash) return false;
  if (existente.hash === hashRegistro) return true;
  if (existente.registro) return false;
  return Number(existente.timestampMs || 0) >= Number(timestampMs || 0);
}

function mesclarPreparadoHistoricoLeve(preparado = {}, infoExistente = null) {
  const existente = normalizarInfoCacheHistoricoLeve(infoExistente);
  const itemAnterior = existente.registro?.item;
  if (!itemAnterior || typeof itemAnterior !== "object") return preparado;
  const itemLeve = mesclarItemHistoricoLeveMonotonico(itemAnterior, preparado.itemLeve);
  const {
    hashRegistro: _hashRegistroAnterior,
    timestampMs: _timestampAnterior,
    ...registroPreparado
  } = preparado.registro || {};
  const registroBase = {
    ...registroPreparado,
    statusPublico: itemLeve.statusPublico,
    statusOperacional: itemLeve.statusOperacional,
    item: itemLeve
  };
  const hashRegistro = hashRegistroHistoricoLeve(registroBase);
  const timestampMs = timestampHistoricoLeveRegistro(registroBase);
  return {
    ...preparado,
    itemLeve,
    registro: { ...registroBase, hashRegistro, timestampMs },
    hashRegistro,
    timestampMs
  };
}

function identidadeDedupeHistoricoLeveRegistro(clienteId = "admin", registro = {}, posicaoFallback = -1) {
  const chave = texto(registro?.chave);
  if (chave) return `chave:${chave}`;
  const item = registro?.item && typeof registro.item === "object" ? registro.item : null;
  if (!item) return "";
  const posicaoRaw = registro?.posicaoLegada ?? item.posicaoLegada ?? posicaoFallback;
  const posicaoLegada = Number.isInteger(Number(posicaoRaw)) ? Number(posicaoRaw) : -1;
  const chaveFallback = chaveHistoricoLeveResultado(clienteId, item, posicaoLegada);
  return chaveFallback ? `chave:${chaveFallback}` : "";
}

function montarRegistroHistoricoLeve(clienteId = "admin", entradaOuItem = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const entrada = normalizarEntradaViva(entradaOuItem, entradaOuItem?.posicaoLegada || 0, deps.agora || Date.now());
  const item = entrada.item || {};
  const file = caminhoSegmentoHistoricoLeve(cliente, item, deps);
  const chave = chaveHistoricoLeveResultado(cliente, item, entrada.posicaoLegada);
  const itemLeve = projetarItemHistoricoLeveTerminal(cliente, entrada, {
    ...deps,
    detalheArquivo: deps.detalheArquivo || HISTORICO_INCREMENTAL_DIR
  });
  const registroBase = {
    versao: 1,
    tipo: "historico_leve_terminal",
    chave,
    clienteId: cliente,
    id: itemLeve.id,
    ofertaId: itemLeve.ofertaId,
    engineOfertaId: itemLeve.engineOfertaId,
    statusPublico: itemLeve.statusPublico,
    statusOperacional: itemLeve.statusOperacional,
    registradoEm: agoraIso(deps.agora || Date.now()),
    item: itemLeve
  };
  const hashRegistro = hashRegistroHistoricoLeve(registroBase);
  const timestampMs = timestampHistoricoLeveRegistro(registroBase);
  const registro = { ...registroBase, hashRegistro, timestampMs };
  return {
    cliente,
    entrada,
    item,
    itemLeve,
    file,
    chave,
    registro,
    hashRegistro,
    timestampMs
  };
}

function ultimoRegistroHistoricoLevePorChave(clienteId = "admin", chave = "", deps = {}, fileInicial = "") {
  const fsImpl = deps.fs || fs;
  let encontrado = null;
  const arquivos = arquivosHistoricoLeve(clienteId, deps);
  const indiceInicial = fileInicial ? arquivos.indexOf(fileInicial) : -1;
  const arquivosRelevantes = indiceInicial >= 0 ? arquivos.slice(indiceInicial) : arquivos;
  for (const file of arquivosRelevantes) {
    try {
      const linhas = fsImpl.readFileSync(file, "utf8").split(/\r?\n/);
      for (const linha of linhas) {
        if (!linha.trim()) continue;
        try {
          const registro = JSON.parse(linha);
          if (texto(registro?.chave) === texto(chave) && registro?.item && typeof registro.item === "object") {
            encontrado = { file, registro };
          }
        } catch {}
      }
    } catch {}
  }
  return encontrado;
}

function persistirThumbRefHistoricoLeve(clienteId = "admin", dados = {}, deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const chave = texto(dados.chave);
  const thumbRef = texto(dados.thumbRef);
  const imagemRefEsperada = texto(dados.imagemRefEsperada);
  if (!chave || !thumbRef || !imagemRefEsperada) {
    return { ok: false, motivo: "thumbnail_atualizacao_incompleta" };
  }

  const atual = ultimoRegistroHistoricoLevePorChave(cliente, chave, deps, texto(dados.fileEsperado));
  if (!atual) return { ok: false, motivo: "thumbnail_snapshot_ausente" };
  const itemAtual = atual.registro.item || {};
  if (texto(itemAtual.imagemRef) !== imagemRefEsperada) {
    return { ok: false, motivo: "thumbnail_snapshot_fonte_alterada" };
  }
  if (texto(itemAtual.thumbRef)) {
    return {
      ok: texto(itemAtual.thumbRef) === thumbRef,
      idempotente: texto(itemAtual.thumbRef) === thumbRef,
      motivo: texto(itemAtual.thumbRef) === thumbRef
        ? "thumbnail_snapshot_ja_atualizado"
        : "thumbnail_snapshot_mais_novo_preservado"
    };
  }

  try {
    const registroBase = {
      ...atual.registro,
      registradoEm: agoraIso(deps.agora || Date.now()),
      item: { ...itemAtual, thumbRef }
    };
    delete registroBase.hashRegistro;
    delete registroBase.timestampMs;
    const hashRegistro = hashRegistroHistoricoLeve(registroBase);
    const timestampMs = timestampHistoricoLeveRegistro(registroBase);
    const registro = { ...registroBase, hashRegistro, timestampMs };
    const linha = `${JSON.stringify(registro)}\n`;
    fsImpl.appendFileSync(atual.file, linha, "utf8");
    cacheHistoricoLeve.delete(chaveCacheHistoricoLeve(atual.file));
    return {
      ok: true,
      idempotente: false,
      motivo: "thumbnail_snapshot_atualizado",
      chave,
      file: atual.file,
      bytesAppend: Buffer.byteLength(linha, "utf8")
    };
  } catch (erro) {
    return {
      ok: false,
      motivo: "thumbnail_snapshot_atualizacao_falhou",
      erro: erro?.message || "thumbnail_snapshot_atualizacao_falhou"
    };
  }
}

function agendarThumbnailHistoricoLeve(clienteId = "admin", entradaOuItem = {}, deps = {}) {
  if (deps.gerarThumbnailHistorico === false) {
    return { ok: true, agendada: false, motivo: "thumbnail_desativada" };
  }
  const cliente = clienteSeguro(clienteId);
  const entrada = normalizarEntradaViva(entradaOuItem, entradaOuItem?.posicaoLegada || 0, deps.agora || Date.now());
  const item = entrada.item || {};
  const preparado = montarRegistroHistoricoLeve(cliente, entrada, deps);
  const imagemRef = texto(preparado.itemLeve?.imagemRef);
  const service = deps.thumbnailService || filaThumbnailService;
  if (!service || typeof service.agendarThumbnail !== "function" || typeof service.imagemFontePublicavel !== "function") {
    return { ok: false, agendada: false, motivo: "thumbnail_service_indisponivel" };
  }
  const publicavel = service.imagemFontePublicavel(item, imagemRef, deps.thumbnailDeps || deps);
  if (!publicavel?.ok) {
    return { ok: true, agendada: false, motivo: publicavel?.motivo || "imagem_nao_publicavel" };
  }

  return service.agendarThumbnail({
    clienteId: cliente,
    marketplace: preparado.itemLeve?.marketplace || item.marketplace || "",
    identidade: preparado.itemLeve?.id || preparado.chave,
    imagemRef,
    item,
    onSuccess(resultado) {
      const persistencia = persistirThumbRefHistoricoLeve(cliente, {
        chave: preparado.chave,
        fileEsperado: preparado.file,
        imagemRefEsperada: imagemRef,
        thumbRef: resultado.thumbRef
      }, deps);
      if (persistencia.ok !== true) {
        try {
          (deps.logger?.log || console.log).call(deps.logger || console, TAG_TELEMETRIA, JSON.stringify({
            versao: 1,
            evento: "historico_thumbnail_persistencia",
            clienteId: cliente,
            ok: false,
            motivo: persistencia.motivo || "thumbnail_snapshot_atualizacao_falhou"
          }));
        } catch {}
      }
      return persistencia;
    }
  }, deps.thumbnailDeps || deps);
}

function chaveCacheHistoricoLeve(file = "") {
  return texto(file);
}

function limparCacheHistoricoLeve() {
  cacheHistoricoLeve.clear();
  bootstrapHistoricoLeveInicializado.clear();
  return true;
}

function arquivosHistoricoTecnico(clienteId = "admin", deps = {}) {
  const fsImpl = deps.fs || fs;
  const dirCliente = caminhoDirCliente(clienteId, deps);
  if (!dirCliente) return [];
  const dir = path.join(dirCliente, HISTORICO_INCREMENTAL_DIR);
  try {
    if (!fsImpl.existsSync(dir)) return [];
    return fsImpl.readdirSync(dir)
      .filter(nome => /\.jsonl$/i.test(nome))
      .sort()
      .map(nome => path.join(dir, nome));
  } catch {
    return [];
  }
}

function lerItensHistoricoTecnicoParaLeve(clienteId = "admin", deps = {}) {
  const fsImpl = deps.fs || fs;
  const itens = [];
  let bytesLidos = 0;
  let linhas = 0;
  for (const file of arquivosHistoricoTecnico(clienteId, deps)) {
    try {
      const conteudo = fsImpl.readFileSync(file, "utf8");
      bytesLidos += Buffer.byteLength(conteudo || "", "utf8");
      for (const linha of (conteudo || "").split(/\r?\n/)) {
        if (!linha.trim()) continue;
        linhas += 1;
        try {
          const registro = JSON.parse(linha);
          if (registro?.item && typeof registro.item === "object") {
            itens.push({
              item: registro.item,
              posicaoLegada: Number.isInteger(Number(registro.posicaoLegada)) ? Number(registro.posicaoLegada) : itens.length,
              bucket: "historico",
              motivoBucket: registro.motivoBucket || "",
              status: registro.status || statusItem(registro.item),
              id: registro.id || idItem(registro.item, itens.length)
            });
          }
        } catch {}
      }
    } catch {}
  }
  return { itens, bytesLidos, linhas };
}

function lerCacheHistoricoLeve(file = "", fsImpl = fs, logger = console, clienteId = "admin") {
  const chaveArquivo = chaveCacheHistoricoLeve(file);
  if (!chaveArquivo) {
    return { chaves: new Map(), bytes: 0, linhas: 0, cacheHit: false, motivo: "caminho_indisponivel" };
  }

  let stat = null;
  try {
    stat = fsImpl.existsSync(file) ? fsImpl.statSync(file) : null;
  } catch {
    stat = null;
  }

  const cached = cacheHistoricoLeve.get(chaveArquivo);
  if (cached && stat && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return {
      chaves: new Map(cached.chaves),
      bytes: cached.bytes || 0,
      linhas: cached.linhas || 0,
      cacheHit: true,
      motivo: "cache_hit"
    };
  }

  const chaves = new Map();
  let bytes = 0;
  let linhas = 0;
  try {
    if (file && fsImpl.existsSync(file)) {
      const conteudo = fsImpl.readFileSync(file, "utf8");
      bytes = Buffer.byteLength(conteudo || "", "utf8");
      for (const linha of (conteudo || "").split(/\r?\n/)) {
        if (!linha.trim()) continue;
        try {
          const registro = JSON.parse(linha);
          const chave = texto(registro?.chave);
          if (chave) {
            chaves.set(chave, {
              hash: texto(registro?.hashRegistro || ""),
              timestampMs: timestampHistoricoLeveRegistro(registro),
              registro
            });
          }
          linhas += 1;
        } catch {}
      }
    }
  } catch {}

  const snapshot = {
    chaves,
    bytes,
    linhas,
    mtimeMs: stat ? Number(stat.mtimeMs || 0) : 0,
    size: stat ? Number(stat.size || 0) : 0
  };
  cacheHistoricoLeve.set(chaveArquivo, snapshot);
  logOperacional(logger, {
    versao: 1,
    evento: "historico_leve_cache",
    clienteId: clienteSeguro(clienteId),
    fileHash: hashCurto(file),
    linhas: snapshot.linhas,
    bytes: snapshot.bytes
  });
  return { chaves: new Map(chaves), bytes, linhas, cacheHit: false, motivo: "cache_miss" };
}

function chaveCacheHistorico(file = "") {
  return texto(file);
}

function limparCacheHistorico() {
  cacheChavesHistorico.clear();
  return true;
}

function invalidaCacheHistorico(file = "") {
  const chave = chaveCacheHistorico(file);
  if (chave) cacheChavesHistorico.delete(chave);
}

function lerCacheHistorico(file = "", fsImpl = fs, logger = console, clienteId = "admin") {
  const chaveArquivo = chaveCacheHistorico(file);
  if (!chaveArquivo) {
    return {
      chaves: new Set(),
      bytes: 0,
      linhas: 0,
      cacheHit: false,
      motivo: "caminho_indisponivel"
    };
  }

  let stat = null;
  try {
    stat = fsImpl.existsSync(file) ? fsImpl.statSync(file) : null;
  } catch {
    stat = null;
  }

  const cached = cacheChavesHistorico.get(chaveArquivo);
  if (cached && stat && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    logOperacional(logger, {
      versao: 1,
      evento: "cache_hit_dedupe",
      clienteId: clienteSeguro(clienteId),
      fileHash: hashCurto(file),
      linhas: cached.linhas || 0,
      bytes: cached.bytes || 0
    });
    return {
      chaves: cloneSet(cached.chaves),
      bytes: cached.bytes || 0,
      linhas: cached.linhas || 0,
      cacheHit: true,
      motivo: "cache_hit"
    };
  }

  const chaves = new Set();
  let bytes = 0;
  let linhas = 0;
  try {
    if (file && fsImpl.existsSync(file)) {
      const conteudo = fsImpl.readFileSync(file, "utf8");
      bytes = Buffer.byteLength(conteudo || "", "utf8");
      const partes = (conteudo || "").split(/\r?\n/);
      for (const linha of partes) {
        if (!linha.trim()) continue;
        try {
          const registro = JSON.parse(linha);
          const clienteRegistro = texto(registro?.clienteId || clienteId);
          const itemRegistro = registro?.item && typeof registro.item === "object" ? registro.item : {};
          const posicaoRegistro = Number.isInteger(Number(registro?.posicaoLegada))
            ? Number(registro.posicaoLegada)
            : -1;
          const chaveAtual = texto(registro?.chave) || chaveHistoricoAtual(clienteRegistro, itemRegistro, posicaoRegistro);
          const chaveLegada = texto(registro?.chaveLegada) || chaveHistoricoLegada(clienteRegistro, itemRegistro, posicaoRegistro);
          if (chaveAtual) chaves.add(chaveAtual);
          if (chaveLegada) chaves.add(chaveLegada);
          linhas += 1;
        } catch {}
      }
    }
  } catch {}

  const snapshot = {
    chaves,
    bytes,
    linhas,
    mtimeMs: stat ? Number(stat.mtimeMs || 0) : 0,
    size: stat ? Number(stat.size || 0) : 0
  };
  cacheChavesHistorico.set(chaveArquivo, snapshot);
  logOperacional(logger, {
    versao: 1,
    evento: "cache_miss_dedupe",
    clienteId: clienteSeguro(clienteId),
    fileHash: hashCurto(file),
    linhas: snapshot.linhas,
    bytes: snapshot.bytes
  });
  return {
    chaves: cloneSet(snapshot.chaves),
    bytes: snapshot.bytes,
    linhas: snapshot.linhas,
    cacheHit: false,
    motivo: "cache_miss"
  };
}

function appendHistoricoLeveBatch(clienteId = "admin", entradas = [], deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const dedupePorIdentidadeGlobal = deps.dedupeHistoricoLevePorIdentidadeGlobal === true;
  const porArquivo = new Map();
  let processados = 0;
  const inicioPreparar = process.hrtime.bigint();

  for (const entrada of lista(entradas)) {
    const preparado = montarRegistroHistoricoLeve(cliente, entrada, deps);
    if (!preparado.file) continue;
    processados += 1;
    const grupo = porArquivo.get(preparado.file) || new Map();
    const anterior = grupo.get(preparado.chave);
    grupo.set(preparado.chave, anterior
      ? mesclarPreparadoHistoricoLeve(preparado, {
          hash: anterior.hashRegistro,
          timestampMs: anterior.timestampMs,
          registro: anterior.registro
        })
      : preparado);
    porArquivo.set(preparado.file, grupo);
  }
  const prepararMs = Math.round(Number(process.hrtime.bigint() - inicioPreparar) / 1e6);

  let escritos = 0;
  let idempotentes = 0;
  let erros = 0;
  let bytesAppend = 0;
  let writes = 0;
  let maiorTrechoSyncMs = 0;
  let totalTrechosSyncMs = 0;

  for (const [file, grupo] of porArquivo.entries()) {
    const inicioArquivo = process.hrtime.bigint();
    try {
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      const cache = lerCacheHistoricoLeve(file, fsImpl, deps.logger, cliente);
      const linhas = [];
      const chaves = new Map(cache.chaves);
      const identidadesGlobais = dedupePorIdentidadeGlobal
        ? lerIdentidadesHistoricoLeveGlobais(cliente, deps).identidades
        : null;

      for (const preparadoBruto of grupo.values()) {
        const preparado = mesclarPreparadoHistoricoLeve(preparadoBruto, chaves.get(preparadoBruto.chave));
        if (identidadesGlobais) {
          const identidade = identidadeDedupeHistoricoLeveRegistro(cliente, preparado.registro, preparado?.entrada?.posicaoLegada);
          if (identidade && identidadesGlobais.has(identidade)) {
            idempotentes += 1;
            continue;
          }
          if (identidade) {
            linhas.push(`${JSON.stringify(preparado.registro)}\n`);
            identidadesGlobais.add(identidade);
            chaves.set(preparado.chave, {
              hash: preparado.hashRegistro,
              timestampMs: preparado.timestampMs,
              registro: preparado.registro
            });
            continue;
          }
        }
        const existente = chaves.get(preparado.chave);
        if (registroHistoricoLeveJaMaterializado(existente, preparado.hashRegistro, preparado.timestampMs)) {
          idempotentes += 1;
          continue;
        }
        linhas.push(`${JSON.stringify(preparado.registro)}\n`);
        chaves.set(preparado.chave, {
          hash: preparado.hashRegistro,
          timestampMs: preparado.timestampMs,
          registro: preparado.registro
        });
      }

      if (linhas.length) {
        const payload = linhas.join("");
        fsImpl.appendFileSync(file, payload, "utf8");
        writes += 1;
        escritos += linhas.length;
        bytesAppend += Buffer.byteLength(payload, "utf8");
        try {
          const stat = fsImpl.existsSync(file) ? fsImpl.statSync(file) : null;
          cacheHistoricoLeve.set(chaveCacheHistoricoLeve(file), {
            chaves,
            bytes: stat ? Number(stat.size || 0) : (cache.bytes || 0) + Buffer.byteLength(payload, "utf8"),
            linhas: (cache.linhas || 0) + linhas.length,
            mtimeMs: stat ? Number(stat.mtimeMs || 0) : 0,
            size: stat ? Number(stat.size || 0) : 0
          });
        } catch {}
      }
    } catch {
      erros += grupo.size;
    } finally {
      const trechoMs = Math.round(Number(process.hrtime.bigint() - inicioArquivo) / 1e6);
      totalTrechosSyncMs += trechoMs;
      if (trechoMs > maiorTrechoSyncMs) maiorTrechoSyncMs = trechoMs;
    }
  }

  return {
    ok: erros === 0,
    clienteId: cliente,
    processados,
    escritos,
    idempotentes,
    erros,
    bytesAppend,
    writes,
    prepararMs,
    maiorTrechoSyncMs,
    totalTrechosSyncMs,
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function itemTerminalHistoricoLevePublico(item = {}, agora = Date.now()) {
  const status = statusItem(item);
  if (status === "enviado" || status === "enviada") return true;
  return classificarItemFilaV2(item, { agora }).bucket === "historico";
}

function entradasTerminaisHistoricoLeveLegado(clienteId = "admin", itens = [], deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const agora = deps.agora || Date.now();
  const entradas = [];
  let examinados = 0;

  for (let indice = 0; indice < lista(itens).length; indice += 1) {
    const item = lista(itens)[indice];
    if (!item || typeof item !== "object") continue;
    const entrada = item.item && typeof item.item === "object"
      ? normalizarEntradaViva(item, indice, agora)
      : normalizarEntradaViva({
        item,
        posicaoLegada: Number.isInteger(Number(item.posicaoLegada)) ? Number(item.posicaoLegada) : indice
      }, indice, agora);
    if (clienteSeguro(entrada.item?.clienteId || cliente) !== cliente) continue;
    examinados += 1;
    if (!itemTerminalHistoricoLevePublico(entrada.item, agora)) continue;
    entradas.push(entrada);
  }

  return { entradas, examinados, agora };
}

function lerHistoricoLegadoCliente(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const leitor = deps.readClienteJson || readClienteJson;
  const inicio = process.hrtime.bigint();
  try {
    const historico = typeof leitor === "function"
      ? leitor(cliente, FILA_HISTORICO_ARQUIVO, [])
      : [];
    return {
      ok: true,
      clienteId: cliente,
      fonte: FILA_HISTORICO_ARQUIVO,
      historico: lista(historico),
      registrosLidos: lista(historico).length,
      duracaoLeituraMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  } catch (erro) {
    return {
      ok: false,
      clienteId: cliente,
      fonte: FILA_HISTORICO_ARQUIVO,
      historico: [],
      registrosLidos: 0,
      motivo: "erro_ler_fila_historico_legado",
      erro: erro?.message || "erro_ler_fila_historico_legado",
      duracaoLeituraMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  }
}

function prepararBackfillHistoricoLeveLegado(clienteId = "admin", historico = [], deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const inicio = process.hrtime.bigint();
  const { entradas, examinados, agora } = entradasTerminaisHistoricoLeveLegado(cliente, historico, deps);
  const finaisPorChave = new Map();

  for (const entrada of entradas) {
    const preparado = montarRegistroHistoricoLeve(cliente, entrada, {
      ...deps,
      agora,
      detalheArquivo: FILA_HISTORICO_ARQUIVO,
      bootstrapHistoricoLeve: false
    });
    const anterior = finaisPorChave.get(preparado.chave);
    if (!anterior || Number(preparado.timestampMs || 0) >= Number(anterior.preparado.timestampMs || 0)) {
      finaisPorChave.set(preparado.chave, { entrada, preparado });
    }
  }

  return {
    clienteId: cliente,
    entradas: [...finaisPorChave.values()].map(item => item.entrada),
    examinados,
    candidatos: entradas.length,
    colapsados: entradas.length - finaisPorChave.size,
    prepararMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function entradasBackfillIgnorandoExistentesGlobais(clienteId = "admin", entradas = [], deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const leitura = lerIdentidadesHistoricoLeveGlobais(cliente, deps);
  const existentes = new Set(leitura.identidades);

  const filtradas = [];
  let idempotentesGlobais = 0;
  for (const entrada of lista(entradas)) {
    const preparado = montarRegistroHistoricoLeve(cliente, entrada, {
      ...deps,
      detalheArquivo: FILA_HISTORICO_ARQUIVO,
      bootstrapHistoricoLeve: false
    });
    const identidade = identidadeDedupeHistoricoLeveRegistro(cliente, preparado.registro, entrada?.posicaoLegada);
    if (identidade && existentes.has(identidade)) {
      idempotentesGlobais += 1;
      continue;
    }
    filtradas.push(entrada);
    if (identidade) existentes.add(identidade);
  }

  return {
    entradas: filtradas,
    idempotentesGlobais,
    linhasHistoricoLeveExistentes: leitura.linhas,
    bytesHistoricoLeveExistentes: leitura.bytesLidos
  };
}

function backfillHistoricoLeveLegadoCliente(clienteId = "admin", params = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId || params.clienteId || "admin");
  const leitura = Array.isArray(params.historico)
    ? {
      ok: true,
      clienteId: cliente,
      fonte: FILA_HISTORICO_ARQUIVO,
      historico: params.historico,
      registrosLidos: params.historico.length,
      duracaoLeituraMs: 0
    }
    : lerHistoricoLegadoCliente(cliente, deps);

  if (leitura.ok !== true) {
    return {
      ...leitura,
      ok: false,
      registrosProjetados: 0,
      duplicadosIgnorados: 0,
      writesFisicos: 0,
      bytesGerados: 0,
      maiorTrechoSyncMs: 0,
      duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  }

  const preparado = prepararBackfillHistoricoLeveLegado(cliente, leitura.historico, {
    ...deps,
    agora: params.agora || deps.agora || Date.now()
  });
  const filtro = entradasBackfillIgnorandoExistentesGlobais(cliente, preparado.entradas, {
    ...deps,
    agora: params.agora || deps.agora || Date.now()
  });
  const batch = appendHistoricoLeveBatch(cliente, filtro.entradas, {
    ...deps,
    agora: params.agora || deps.agora || Date.now(),
    detalheArquivo: FILA_HISTORICO_ARQUIVO,
    bootstrapHistoricoLeve: false,
    dedupeHistoricoLevePorIdentidadeGlobal: true,
    _backfillHistoricoLeveLegado: true
  });

  return {
    ...batch,
    ok: batch.ok === true,
    clienteId: cliente,
    fonte: FILA_HISTORICO_ARQUIVO,
    registrosLidos: leitura.registrosLidos,
    examinados: preparado.examinados,
    candidatos: preparado.candidatos,
    registrosProjetados: preparado.entradas.length,
    colapsados: preparado.colapsados,
    duplicadosIgnorados: filtro.idempotentesGlobais + batch.idempotentes,
    writesFisicos: batch.writes,
    bytesGerados: batch.bytesAppend,
    linhasHistoricoLeveExistentes: filtro.linhasHistoricoLeveExistentes,
    bytesHistoricoLeveExistentes: filtro.bytesHistoricoLeveExistentes,
    prepararMs: preparado.prepararMs + batch.prepararMs,
    duracaoLeituraMs: leitura.duracaoLeituraMs,
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function clientesBackfillHistoricoLeveLegado(params = {}, deps = {}) {
  if (Array.isArray(params.clientes) && params.clientes.length) {
    return [...new Set(params.clientes.map(clienteSeguro).filter(Boolean))];
  }
  if (params.clienteId) return [clienteSeguro(params.clienteId)];
  const listar = deps.listClientes || listClientes;
  if (typeof listar !== "function") return [];
  return [...new Set(lista(listar()).map(clienteSeguro).filter(Boolean))];
}

function backfillHistoricoLeveLegado(params = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const clientes = clientesBackfillHistoricoLeveLegado(params, deps);
  const resultados = clientes.map(cliente => backfillHistoricoLeveLegadoCliente(cliente, params, deps));
  const soma = campo => resultados.reduce((total, item) => total + Number(item?.[campo] || 0), 0);
  const ok = resultados.every(item => item.ok === true);

  return {
    ok,
    fonte: FILA_HISTORICO_ARQUIVO,
    clientes,
    totalClientes: clientes.length,
    registrosLidos: soma("registrosLidos"),
    registrosProjetados: soma("registrosProjetados"),
    duplicadosIgnorados: soma("duplicadosIgnorados"),
    writesFisicos: soma("writesFisicos"),
    bytesGerados: soma("bytesGerados"),
    maiorTrechoSyncMs: Math.max(0, ...resultados.map(item => Number(item?.maiorTrechoSyncMs || 0))),
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6),
    resultados
  };
}

function registrarHistoricoLeveTerminaisLegado(clienteId = "admin", itens = [], deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const { entradas, examinados, agora } = entradasTerminaisHistoricoLeveLegado(cliente, itens, deps);

  if (!entradas.length) {
    return {
      ok: true,
      pulou: true,
      motivo: "sem_terminal_publico_historico_leve",
      clienteId: cliente,
      examinados,
      candidatos: 0,
      processados: 0,
      escritos: 0,
      idempotentes: 0,
      erros: 0,
      bytesAppend: 0,
      writes: 0,
      prepararMs: 0,
      maiorTrechoSyncMs: 0,
      totalTrechosSyncMs: 0,
      duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
    };
  }

  const batch = appendHistoricoLeveBatch(cliente, entradas, {
    ...deps,
    agora,
    detalheArquivo: FILA_LEGADA_ARQUIVO,
    bootstrapHistoricoLeve: false,
    _terminalLegadoPosSave: true
  });

  let thumbnailsAgendadas = 0;
  if (batch.ok === true) {
    for (const entrada of entradas) {
      try {
        const thumbnail = agendarThumbnailHistoricoLeve(cliente, entrada, { ...deps, agora });
        if (thumbnail?.agendada === true) thumbnailsAgendadas += 1;
      } catch {}
    }
  }

  return {
    ...batch,
    ok: batch.ok === true,
    clienteId: cliente,
    examinados,
    candidatos: entradas.length,
    thumbnailsAgendadas,
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function registrarHistoricoLeveTerminalLegado(clienteId = "admin", item = {}, deps = {}) {
  return registrarHistoricoLeveTerminaisLegado(clienteId, item ? [item] : [], deps);
}

function sincronizarHistoricoLeveLegado(clienteId = "admin", filaCliente = [], deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const agora = deps.agora || Date.now();
  const itens = lista(filaCliente);
  const entradas = [];
  let examinados = 0;
  const inicioFiltro = process.hrtime.bigint();

  for (let indice = 0; indice < itens.length; indice += 1) {
    const item = itens[indice];
    if (clienteSeguro(item?.clienteId || "admin") !== cliente) continue;
    examinados += 1;
    if (!itemTerminalHistoricoLevePublico(item, agora)) continue;
    entradas.push(normalizarEntradaViva({ item, posicaoLegada: indice }, indice, agora));
  }
  const filtroMs = Math.round(Number(process.hrtime.bigint() - inicioFiltro) / 1e6);

  const batch = appendHistoricoLeveBatch(cliente, entradas, {
    ...deps,
    agora,
    detalheArquivo: FILA_LEGADA_ARQUIVO,
    bootstrapHistoricoLeve: false,
    _bridgeHistoricoLeveLegado: true
  });

  return {
    ...batch,
    ok: batch.ok === true,
    clienteId: cliente,
    examinados,
    candidatos: entradas.length,
    filtroMs,
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function executarBootstrapHistoricoLeveDeTecnico(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  const leitura = lerItensHistoricoTecnicoParaLeve(cliente, deps);
  if (!leitura.itens.length) {
    return {
      ok: true,
      clienteId: cliente,
      pulou: true,
      motivo: "historico_tecnico_vazio",
      bytesLidosTecnico: leitura.bytesLidos,
      linhasTecnico: leitura.linhas
    };
  }
  const resultado = bootstrapHistoricoLeveCliente(cliente, {
    itens: leitura.itens,
    agora: deps.agora || Date.now()
  }, {
    ...deps,
    bootstrapHistoricoLeve: false,
    _bootstrapHistoricoLeveInterno: true
  });
  return {
    ...resultado,
    fonte: HISTORICO_INCREMENTAL_DIR,
    bytesLidosTecnico: leitura.bytesLidos,
    linhasTecnico: leitura.linhas
  };
}

function garantirBootstrapHistoricoLeveCliente(clienteId = "admin", deps = {}) {
  const cliente = clienteSeguro(clienteId);
  if (deps.bootstrapHistoricoLeve === false || deps._bootstrapHistoricoLeveInterno === true) {
    return { ok: true, pulou: true, motivo: "bootstrap_desativado" };
  }
  if (bootstrapHistoricoLeveInicializado.get(cliente) === true) {
    return { ok: true, pulou: true, motivo: "bootstrap_ja_inicializado_processo" };
  }
  bootstrapHistoricoLeveInicializado.set(cliente, true);

  const executar = () => {
    try {
      const resultado = executarBootstrapHistoricoLeveDeTecnico(cliente, deps);
      logOperacional(deps.logger, {
        versao: 1,
        evento: "historico_leve_bootstrap",
        clienteId: cliente,
        ok: resultado.ok === true,
        fonte: resultado.fonte || HISTORICO_INCREMENTAL_DIR,
        processados: resultado.processados || 0,
        escritos: resultado.escritos || 0,
        idempotentes: resultado.idempotentes || 0,
        erros: resultado.erros || 0,
        writes: resultado.writes || 0,
        maiorTrechoSyncMs: resultado.maiorTrechoSyncMs || 0,
        bytesLidosTecnico: resultado.bytesLidosTecnico || 0,
        duracaoMs: resultado.duracaoMs || 0
      });
      return resultado;
    } catch (erro) {
      logOperacional(deps.logger, {
        versao: 1,
        evento: "historico_leve_bootstrap",
        clienteId: cliente,
        ok: false,
        erro: erro?.message || "erro_bootstrap_historico_leve"
      });
      return { ok: false, motivo: "erro_bootstrap_historico_leve", erro: erro?.message || "erro_bootstrap_historico_leve" };
    }
  };

  if (deps.bootstrapHistoricoLeveSincrono === true) {
    return executar();
  }

  const timer = setTimeout(executar, 0);
  if (typeof timer.unref === "function") timer.unref();
  return { ok: true, agendado: true, motivo: "bootstrap_historico_leve_agendado" };
}

function appendHistoricoLeveIncremental(clienteId = "admin", entradaOuItem = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const preparado = montarRegistroHistoricoLeve(cliente, entradaOuItem, deps);
  const { file, chave, itemLeve, hashRegistro, timestampMs } = preparado;

  if (!file) {
    return {
      ok: false,
      motivo: "caminho_historico_leve_indisponivel",
      chave,
      bytesAppend: 0
    };
  }

  try {
    const bootstrap = garantirBootstrapHistoricoLeveCliente(cliente, deps);
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    const cache = lerCacheHistoricoLeve(file, fsImpl, deps.logger, cliente);
    const infoAnterior = cache.chaves.get(chave);
    const preparadoMesclado = mesclarPreparadoHistoricoLeve(preparado, infoAnterior);
    const hashMesclado = preparadoMesclado.hashRegistro;
    const timestampMesclado = preparadoMesclado.timestampMs;
    if (registroHistoricoLeveJaMaterializado(infoAnterior, hashMesclado, timestampMesclado)) {
      const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
      logOperacional(deps.logger, {
        versao: 1,
        evento: "historico_leve_append",
        clienteId: cliente,
        ok: true,
        idempotente: true,
        bytesAppend: 0,
        duracaoMs
      });
      return { ok: true, idempotente: true, motivo: "historico_leve_ja_registrado", chave, file, bootstrap };
    }

    const registro = preparadoMesclado.registro;
    const linha = `${JSON.stringify(registro)}\n`;
    fsImpl.appendFileSync(file, linha, "utf8");
    try {
      const stat = fsImpl.existsSync(file) ? fsImpl.statSync(file) : null;
      const chaves = new Map(cache.chaves);
      chaves.set(chave, { hash: hashMesclado, timestampMs: timestampMesclado, registro });
      cacheHistoricoLeve.set(chaveCacheHistoricoLeve(file), {
        chaves,
        bytes: (stat ? stat.size : (cache.bytes || 0)) + Buffer.byteLength(linha, "utf8"),
        linhas: (cache.linhas || 0) + 1,
        mtimeMs: stat ? Number(stat.mtimeMs || 0) : 0,
        size: stat ? Number(stat.size || 0) : 0
      });
    } catch {}
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    logOperacional(deps.logger, {
      versao: 1,
      evento: "historico_leve_append",
      clienteId: cliente,
      ok: true,
      idempotente: false,
      upsert: Boolean(infoAnterior),
      statusPublico: preparadoMesclado.itemLeve.statusPublico,
      bytesAppend: Buffer.byteLength(linha, "utf8"),
      duracaoMs
    });
    return {
      ok: true,
      idempotente: false,
      upsert: Boolean(infoAnterior),
      motivo: "historico_leve_append_ok",
      chave,
      file,
      bytesAppend: Buffer.byteLength(linha, "utf8"),
      item: preparadoMesclado.itemLeve,
      bootstrap
    };
  } catch (erro) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    logOperacional(deps.logger, {
      versao: 1,
      evento: "historico_leve_append",
      clienteId: cliente,
      ok: false,
      erro: erro?.message || "erro_append_historico_leve",
      duracaoMs
    });
    return {
      ok: false,
      motivo: "erro_append_historico_leve",
      erro: erro?.message || "erro_append_historico_leve",
      chave,
      file,
      bytesAppend: 0
    };
  }
}

function arquivosHistoricoLeve(clienteId = "admin", deps = {}) {
  const fsImpl = deps.fs || fs;
  const dirCliente = caminhoDirCliente(clienteId, deps);
  if (!dirCliente) return [];
  const dir = path.join(dirCliente, HISTORICO_LEVE_INCREMENTAL_DIR);
  try {
    if (!fsImpl.existsSync(dir)) return [];
    return fsImpl.readdirSync(dir)
      .filter(nome => /\.jsonl$/i.test(nome))
      .sort()
      .map(nome => path.join(dir, nome));
  } catch {
    return [];
  }
}

function lerRegistrosHistoricoLeve(clienteId = "admin", deps = {}) {
  const fsImpl = deps.fs || fs;
  const registros = new Map();
  let bytesLidos = 0;
  let linhas = 0;
  for (const file of arquivosHistoricoLeve(clienteId, deps)) {
    try {
      const conteudo = fsImpl.readFileSync(file, "utf8");
      bytesLidos += Buffer.byteLength(conteudo || "", "utf8");
      for (const linha of (conteudo || "").split(/\r?\n/)) {
        if (!linha.trim()) continue;
        linhas += 1;
        try {
          const registro = JSON.parse(linha);
          const chave = texto(registro?.chave);
          const item = registro?.item && typeof registro.item === "object" ? registro.item : null;
          if (!chave || !item) continue;
          registros.set(chave, { ...registro, item });
        } catch {}
      }
    } catch {}
  }
  return { registros: [...registros.values()], bytesLidos, linhas };
}

function lerIdentidadesHistoricoLeveGlobais(clienteId = "admin", deps = {}) {
  const fsImpl = deps.fs || fs;
  const cliente = clienteSeguro(clienteId);
  const identidades = new Set();
  let bytesLidos = 0;
  let linhas = 0;
  for (const file of arquivosHistoricoLeve(cliente, deps)) {
    try {
      const conteudo = fsImpl.readFileSync(file, "utf8");
      bytesLidos += Buffer.byteLength(conteudo || "", "utf8");
      for (const linha of (conteudo || "").split(/\r?\n/)) {
        if (!linha.trim()) continue;
        linhas += 1;
        try {
          const registro = JSON.parse(linha);
          const identidade = identidadeDedupeHistoricoLeveRegistro(cliente, registro);
          if (identidade) identidades.add(identidade);
        } catch {}
      }
    } catch {}
  }
  return { identidades, bytesLidos, linhas };
}

function dataOrdenacaoHistoricoLeve(registro = {}) {
  const item = registro?.item || {};
  const candidatos = [
    item.updatedAt,
    item.finalizadoEm,
    item.enviadoEm,
    registro.registradoEm,
    item.criadoEm
  ];
  for (const valor of candidatos) {
    const ms = Date.parse(valor);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function listarHistoricoLeveIncremental(clienteId = "admin", opcoes = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const limite = Math.max(0, Math.min(500, Number(opcoes.limite || opcoes.limit || 20) || 20));
  const leitura = lerRegistrosHistoricoLeve(clienteId, deps);
  const itens = leitura.registros
    .map(registro => registro.item)
    .sort((a, b) => dataOrdenacaoHistoricoLeve({ item: b }) - dataOrdenacaoHistoricoLeve({ item: a }))
    .slice(0, limite);
  return {
    ok: true,
    clienteId: clienteSeguro(clienteId),
    total: leitura.registros.length,
    limite,
    itens,
    bytesLidos: leitura.bytesLidos,
    linhas: leitura.linhas,
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function contarHistoricoLeveHoje(clienteId = "admin", opcoes = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const hoje = texto(opcoes.data || agoraIso(opcoes.agora || deps.agora || Date.now()).slice(0, 10));
  const leitura = lerRegistrosHistoricoLeve(clienteId, deps);
  const contadores = { enviadosHoje: 0, naoEnviadosHoje: 0, parciaisHoje: 0, totalHoje: 0 };
  for (const registro of leitura.registros) {
    const item = registro.item || {};
    const data = agoraIso(Date.parse(item.finalizadoEm || item.updatedAt || registro.registradoEm || "") || (opcoes.agora || deps.agora || Date.now())).slice(0, 10);
    if (data !== hoje) continue;
    contadores.totalHoje += 1;
    if (item.statusPublico === "enviado") contadores.enviadosHoje += 1;
    else if (item.statusPublico === "parcial") contadores.parciaisHoje += 1;
    else contadores.naoEnviadosHoje += 1;
  }
  return {
    ok: true,
    clienteId: clienteSeguro(clienteId),
    data: hoje,
    ...contadores,
    bytesLidos: leitura.bytesLidos,
    linhas: leitura.linhas,
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function bootstrapHistoricoLeveCliente(clienteId = "admin", params = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId || params.clienteId || "admin");
  bootstrapHistoricoLeveInicializado.set(cliente, true);
  const itens = Array.isArray(params.itens)
    ? params.itens
    : lista(params.historico);
  const agora = params.agora || deps.agora || Date.now();
  const entradas = [];

  for (let indice = 0; indice < itens.length; indice += 1) {
    const item = itens[indice];
    const entrada = normalizarEntradaViva(item?.item ? item : { item, posicaoLegada: indice }, indice, agora);
    if (classificarItemFilaV2(entrada.item, { agora }).bucket !== "historico") continue;
    entradas.push(entrada);
  }

  const batch = appendHistoricoLeveBatch(cliente, entradas, {
    ...deps,
    agora,
    bootstrapHistoricoLeve: false,
    _bootstrapHistoricoLeveInterno: true
  });

  return {
    ...batch,
    ok: batch.ok === true,
    clienteId: cliente,
    duracaoMs: Math.round(Number(process.hrtime.bigint() - inicio) / 1e6)
  };
}

function appendHistoricoIncremental(clienteId = "admin", entradaOuItem = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const fsImpl = deps.fs || fs;
  const entrada = normalizarEntradaViva(entradaOuItem, entradaOuItem?.posicaoLegada || 0, deps.agora || Date.now());
  const item = entrada.item || {};
  const file = caminhoSegmentoHistorico(cliente, item, deps);
  const chave = chaveHistorico(cliente, item, entrada.posicaoLegada);
  const chaveLegada = chaveHistoricoLegada(cliente, item, entrada.posicaoLegada);
  let leituraCache = {
    chaves: new Set(),
    bytes: 0,
    linhas: 0,
    cacheHit: false,
    motivo: "nao_carregado"
  };

  if (!file) {
    return {
      ok: false,
      motivo: "caminho_historico_indisponivel",
      chave,
      etapa: "path",
      codigoErro: "caminho_historico_indisponivel",
      errno: null,
      path: "",
      itemId: entrada.id || idItem(item, entrada.posicaoLegada),
      statusAntes: entrada.status || statusItem(item),
      statusDepois: "historico",
      causaInterna: "caminho_historico_indisponivel"
    };
  }

  try {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    leituraCache = lerCacheHistorico(file, fsImpl, deps.logger, cliente);
    const existentes = leituraCache.chaves;
    if (existentes.has(chave) || existentes.has(chaveLegada)) {
      const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
      logOperacional(deps.logger, {
        versao: 1,
        evento: "historico_append",
        clienteId: cliente,
        ok: true,
        idempotente: true,
        cacheHit: leituraCache.cacheHit === true,
        status: entrada.status || statusItem(item),
        bytesAppend: 0,
        duracaoMs
      });
      logOperacional(deps.logger, {
        versao: 1,
        evento: "append_idempotente_ignorado",
        clienteId: cliente,
        cacheHit: leituraCache.cacheHit === true,
        status: entrada.status || statusItem(item),
        fileHash: hashCurto(file),
        duracaoMs
      });
      return { ok: true, idempotente: true, motivo: "historico_ja_registrado", chave, chaveLegada, file };
    }

    const registro = {
      versao: 1,
      chave,
      chaveLegada,
      clienteId: cliente,
      id: entrada.id || idItem(item, entrada.posicaoLegada),
      status: entrada.status || statusItem(item),
      posicaoLegada: entrada.posicaoLegada,
      motivoBucket: entrada.motivoBucket || "",
      registradoEm: agoraIso(deps.agora || Date.now()),
      item
    };
    const linha = `${JSON.stringify(registro)}\n`;
    fsImpl.appendFileSync(file, linha, "utf8");
    const historicoLeve = appendHistoricoLeveIncremental(cliente, entrada, {
      ...deps,
      agora: deps.agora || Date.now(),
      detalheArquivo: HISTORICO_INCREMENTAL_DIR
    });
    let thumbnail = { ok: true, agendada: false, motivo: "historico_leve_nao_materializado" };
    if (historicoLeve?.ok === true) {
      try {
        thumbnail = agendarThumbnailHistoricoLeve(cliente, entrada, deps);
      } catch {}
    }
    try {
      const stat = fsImpl.existsSync(file) ? fsImpl.statSync(file) : null;
      cacheChavesHistorico.set(chaveCacheHistorico(file), {
        chaves: new Set([...existentes, chave, chaveLegada]),
        bytes: (stat ? stat.size : (leituraCache.bytes || 0)) + Buffer.byteLength(linha, "utf8"),
        linhas: (leituraCache.linhas || 0) + 1,
        mtimeMs: stat ? Number(stat.mtimeMs || 0) : 0,
        size: stat ? Number(stat.size || 0) : 0
      });
    } catch {}
    if (terminalIndexShadow.flagAtiva(deps.env || process.env)) {
      try {
        const terminalDeps = {
          env: deps.env || process.env,
          fs: fsImpl,
          getClientePath: deps.getClientePath
        };
        const validacao = terminalIndexShadow.validarTerminalIndex(cliente, terminalDeps);
        const classificacao = terminalIndexShadow.classificarRecuperacaoTerminalIndex(cliente, terminalDeps, validacao);
        const usarDelta = classificacao.tipo === "delta_safe";
        const tipo = usarDelta ? "delta" : "bootstrap";
        const agendar = usarDelta ? deps.agendarTerminalIndexDelta : deps.agendarTerminalIndexBootstrap;
        const sourceRevisionHash = classificacao.currentSourceRevision
          ? terminalIndexShadow.hashConteudo(classificacao.currentSourceRevision).slice(0, 12)
          : "";
        const logSignal = (evento, motivo, extras = {}) => logOperacional(deps.logger, {
          versao: 1,
          evento,
          workspaceKey: hashWorkspaceLog(cliente),
          motivo: String(motivo || "").slice(0, 80),
          attempt: 0,
          circuitClass: "terminal_index",
          queueDepth: null,
          sourceRevision: sourceRevisionHash,
          ...extras
        });
        logSignal(usarDelta ? "delta_signal_primary" : "bootstrap_signal_primary", classificacao.motivo);
        if (typeof agendar === "function") {
          let agendamento;
          try {
            agendamento = agendar({
              clienteId: cliente,
              checkpointRevision: `terminal-delta-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
              targetGeneration: 0,
              dataDir: deps.dataDir,
              sourceRevision: classificacao.currentSourceRevision || ""
            });
          } catch (erroAgendamento) {
            logSignal(`${tipo}_signal_rejected`, erroAgendamento?.code || "callback_exception");
          }
          if (agendamento !== undefined) {
            const aceitoImediato = agendamento?.accepted === true;
            Promise.resolve(agendamento).then(resultado => {
              const aceito = aceitoImediato || resultado?.accepted === true || resultado?.ok === true || resultado?.coalesced === true;
              const coalesced = resultado?.coalesced === true;
              logSignal(aceito ? (coalesced ? `${tipo}_signal_coalesced` : `${tipo}_signal_accepted`) : `${tipo}_signal_rejected`, resultado?.motivo || (aceito ? "accepted" : "rejected"), {
                attempt: Number(resultado?.attempt || 0),
                queueDepth: Number.isFinite(Number(resultado?.queueDepthGlobal)) ? Number(resultado.queueDepthGlobal) : null,
                sourceRevision: String(resultado?.sourceRevisionHash || sourceRevisionHash).slice(0, 12)
              });
            }, erroAgendamento => {
              logSignal(`${tipo}_signal_rejected`, erroAgendamento?.code || "promise_rejected");
            });
          } else {
            logSignal(`${tipo}_signal_rejected`, "callback_sem_resultado");
          }
        } else {
          logSignal(`${tipo}_signal_rejected`, `${tipo}_callback_ausente`);
        }
      } catch (erroShadow) {
        // A shadow maintenance hint must never affect the factual append.
        logOperacional(deps.logger, {
          versao: 1,
          evento: "delta_signal_rejected",
          workspaceKey: hashWorkspaceLog(cliente),
          motivo: String(erroShadow?.code || erroShadow?.message || "shadow_signal_exception").slice(0, 80),
          attempt: 0,
          circuitClass: "terminal_index",
          queueDepth: null,
          sourceRevision: ""
        });
      }
    }
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    logOperacional(deps.logger, {
      versao: 1,
      evento: "historico_append",
      clienteId: cliente,
      ok: true,
      idempotente: false,
      cacheHit: leituraCache.cacheHit === true,
      status: registro.status,
      bytesAppend: Buffer.byteLength(linha, "utf8"),
      duracaoMs
    });
    return {
      ok: true,
      idempotente: false,
      motivo: "historico_append_ok",
      chave,
      chaveLegada,
      file,
      bytesAppend: Buffer.byteLength(linha, "utf8"),
      historicoLeve,
      thumbnail
    };
  } catch (erro) {
    const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
    logOperacional(deps.logger, {
      versao: 1,
      evento: "historico_append",
      clienteId: cliente,
      ok: false,
      cacheHit: leituraCache.cacheHit === true,
      status: entrada.status || statusItem(item),
      erro: erro?.message || "erro_append_historico",
      duracaoMs
    });
    return {
      ok: false,
      motivo: "erro_append_historico",
      erro: erro?.message || "erro_append",
      chave,
      chaveLegada,
      file,
      ...detalheErroArquivo(erro, "historico_append", "erro_append_historico"),
      path: caminhoSeguroArquivo(file, cliente),
      itemId: entrada.id || idItem(item, entrada.posicaoLegada),
      statusAntes: entrada.status || statusItem(item),
      statusDepois: "historico"
    };
  }
}

function itemTerminalParaHistorico(item = {}, agora = Date.now()) {
  const classificacao = classificarItemFilaV2(item, { agora });
  return classificacao.bucket === "historico";
}

function moverTerminalParaHistorico(clienteId = "admin", filaViva = [], alvo = {}, deps = {}) {
  const inicio = process.hrtime.bigint();
  const cliente = clienteSeguro(clienteId);
  const entradas = normalizarEntradasViva(filaViva, deps.agora || Date.now());
  const alvoId = idItem(alvo?.item || alvo, alvo?.posicaoLegada || -1);
  const entradaEncontrada = entradas.find(item => item.id === alvoId);
  const entrada = entradaEncontrada
    ? {
        ...entradaEncontrada,
        item: alvo?.item || alvo || entradaEncontrada.item,
        status: statusItem(alvo?.item || alvo || entradaEncontrada.item),
        bucket: alvo?.bucket || entradaEncontrada.bucket,
        motivoBucket: alvo?.motivoBucket || entradaEncontrada.motivoBucket
      }
    :
    normalizarEntradaViva(alvo?.item ? alvo : { item: alvo, posicaoLegada: alvo?.posicaoLegada }, alvo?.posicaoLegada || -1, deps.agora || Date.now());

  if (!itemTerminalParaHistorico(entrada.item, deps.agora || Date.now())) {
    return {
      ok: false,
      motivo: "item_nao_terminal",
      removeuDaViva: false,
      etapa: "validacao_item",
      codigoErro: "item_nao_terminal",
      errno: null,
      itemId: entrada.id,
      statusAntes: entrada.status || statusItem(entrada.item),
      statusDepois: statusItem(entrada.item),
      causaInterna: "item_nao_terminal"
    };
  }

  const historico = appendHistoricoIncremental(cliente, entrada, deps);
  if (!historico.ok) {
    logOperacional(deps.logger, {
      versao: 1,
      evento: "transicao_terminal",
      clienteId: cliente,
      ok: false,
      motivo: "historico_falhou_item_permanece_vivo",
      removeuDaViva: false
    });
    return {
      ok: false,
      motivo: "historico_falhou_item_permanece_vivo",
      removeuDaViva: false,
      etapa: historico.etapa || "historico_append",
      codigoErro: historico.codigoErro || historico.motivo,
      errno: historico.errno ?? null,
      path: historico.path || caminhoSeguroArquivo(historico.file || "", cliente),
      itemId: entrada.id,
      statusAntes: entrada.status || statusItem(entrada.item),
      statusDepois: "historico",
      causaInterna: historico.causaInterna || historico.motivo,
      historico
    };
  }

  const restante = entradas.filter(item => !entradasReferemMesmoItemFilaV2(item, entrada.item));
  const escrita = escreverFilaViva(cliente, restante, deps);
  const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
  if (!escrita.ok) {
    logOperacional(deps.logger, {
      versao: 1,
      evento: "conflito_viva_historico",
      clienteId: cliente,
      ok: false,
      historicoOk: true,
      vivaOk: false,
      cacheHit: true,
      removeuDaViva: false,
      totalVivaAntes: entradas.length,
      totalVivaDepois: entradas.length,
      fileHash: hashCurto(caminhoSegmentoHistorico(cliente, entrada.item || {}, deps))
    });
  }
  logOperacional(deps.logger, {
    versao: 1,
    evento: "transicao_terminal",
      clienteId: cliente,
      ok: escrita.ok === true,
      removeuDaViva: escrita.ok === true,
      totalVivaAntes: entradas.length,
      totalVivaDepois: escrita.ok === true ? restante.length : entradas.length,
      historicoOk: true,
      duracaoMs
    });

  return {
    ok: escrita.ok === true,
    motivo: escrita.ok ? "terminal_movido_para_historico" : "historico_ok_viva_nao_atualizada",
    removeuDaViva: escrita.ok === true,
    etapa: escrita.etapa || "",
    codigoErro: escrita.codigoErro || "",
    errno: escrita.errno ?? null,
    path: escrita.path || caminhoSeguroArquivo(caminhoJsonCliente(cliente, FILA_VIVA_ARQUIVO, deps), cliente),
    itemId: entrada.id,
    statusAntes: entrada.status || statusItem(entrada.item),
    statusDepois: "historico",
    causaInterna: escrita.causaInterna || "",
    historico,
    escrita,
    filaViva: escrita.ok ? restante : entradas
  };
}

function compararVivaComLegado(clienteId = "admin", entradasViva = [], filaLegada = [], deps = {}) {
  return compararVivaComLegadoInterno(clienteId, entradasViva, filaLegada, deps);
}

function flagAtiva(nome, env = process.env) {
  return String(env?.[nome] || "").trim().toLowerCase() === "true";
}

function modoOperacional(env = process.env) {
  return resolverModoOperacional(env);
}

function sincronizarCanaryEscrita(params = {}, deps = {}, opcoes = {}) {
  const cliente = clienteSeguro(params.clienteId || "admin");
  const env = opcoes.env || deps.env || process.env;
  const modo = resolverModoOperacional(env);

  if (!deveUsarFilaV2Operacional(cliente, env, { ...opcoes, ...deps, ...params })) {
    return {
      ok: true,
      pulou: true,
      motivo: "rollout_desativado",
      ...modo
    };
  }

  const inicio = process.hrtime.bigint();
  const filaLegada = Array.isArray(params.fila)
    ? params.fila.filter(item => clienteSeguro(item?.clienteId || "admin") === cliente)
    : lerFilaLegada(cliente, { ...opcoes, ...deps });
  const agora = params.agora || deps.agora || Date.now();
  const projecao = projetarFilaV2(filaLegada, { agora });
  const escrita = escreverFilaViva(cliente, projecao.viva, { ...opcoes, ...deps, agora });
  const comparacao = compararVivaComLegado(cliente, projecao.viva, filaLegada, { ...opcoes, ...deps, agora });
  const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
  const logger = params.logger || deps.logger || opcoes.logger || console;

  logOperacional(logger, {
    versao: 1,
    evento: "canary_write_operacional",
    clienteId: cliente,
    rollout: modo.rolloutOperacional,
    canaryClientes: modo.canaryClientes.length,
    ok: escrita.ok === true && comparacao.ok === true,
    totalLegado: projecao.totalLegado,
    totalViva: projecao.totalViva,
    totalHistorico: projecao.totalHistorico,
    divergencias: comparacao.divergencias || 0,
    bytesFilaViva: escrita.bytesFilaViva || 0,
    fallbackLegado: escrita.ok !== true || comparacao.ok !== true,
    duracaoMs
  });

  console.log(TAG_CANARY_WRITER, JSON.stringify({
    versao: 1,
    clienteId: cliente,
    rollout: modo.rolloutOperacional,
    canaryAtivo: true,
    ok: escrita.ok === true && comparacao.ok === true,
    totalLegado: projecao.totalLegado,
    totalViva: projecao.totalViva,
    totalHistorico: projecao.totalHistorico,
    divergencias: comparacao.divergencias || 0,
    bytesFilaViva: escrita.bytesFilaViva || 0,
    fallbackLegado: escrita.ok !== true || comparacao.ok !== true,
    duracaoMs
  }));

  return {
    ok: escrita.ok === true && comparacao.ok === true,
    pulou: false,
    ...modo,
    projecao,
    escrita,
    comparacao
  };
}

async function sincronizarCanaryEscritaCoordenada(params = {}, deps = {}, opcoes = {}) {
  const cliente = clienteSeguro(params.clienteId || "admin");
  const env = opcoes.env || deps.env || process.env;
  const modo = resolverModoOperacional(env);

  if (!deveUsarFilaV2Operacional(cliente, env, { ...opcoes, ...deps, ...params })) {
    return {
      ok: true,
      pulou: true,
      motivo: "rollout_desativado",
      ...modo
    };
  }

  const inicio = process.hrtime.bigint();
  const filaLegada = Array.isArray(params.fila)
    ? params.fila.filter(item => clienteSeguro(item?.clienteId || "admin") === cliente)
    : lerFilaLegada(cliente, { ...opcoes, ...deps });
  const agora = params.agora || deps.agora || Date.now();
  let projecao = null;
  let comparacao = null;
  const logger = params.logger || deps.logger || opcoes.logger || console;

  const escrita = await executarEscritaFilaV2Coordenada(
    cliente,
    "canary_write_operacional",
    ({ nextGeneration, fileRevision }) => {
      projecao = projetarFilaV2(filaLegada, { agora });
      const resultadoEscrita = escreverFilaViva(cliente, projecao.viva, {
        ...opcoes,
        ...deps,
        agora,
        generation: nextGeneration,
        fileRevision,
        publicarFileProof: true
      });
      comparacao = compararVivaComLegado(cliente, projecao.viva, filaLegada, { ...opcoes, ...deps, agora });
      return resultadoEscrita.ok === true && comparacao.ok === true
        ? { ...resultadoEscrita, totalViva: projecao.totalViva }
        : {
            ok: false,
            motivo: resultadoEscrita.ok !== true ? resultadoEscrita.motivo : "comparacao_viva_legado_falhou",
            totalViva: projecao.totalViva
          };
    },
    {
      ...opcoes,
      ...deps,
      agora,
      logger,
      checkpointSincronizado: true,
      motivo: params.motivo || "canary_write_operacional"
    }
  );

  const duracaoMs = Math.round(Number(process.hrtime.bigint() - inicio) / 1e6);
  logOperacional(logger, {
    versao: 1,
    evento: "canary_write_operacional",
    clienteId: cliente,
    rollout: modo.rolloutOperacional,
    canaryClientes: modo.canaryClientes.length,
    ok: escrita.ok === true && (!comparacao || comparacao.ok === true),
    coordenada: true,
    totalLegado: projecao?.totalLegado || filaLegada.length,
    totalViva: projecao?.totalViva || escrita.totalViva || 0,
    totalHistorico: projecao?.totalHistorico || 0,
    divergencias: comparacao?.divergencias || 0,
    bytesFilaViva: escrita.bytesFilaViva || 0,
    fallbackLegado: escrita.ok !== true || (comparacao && comparacao.ok !== true),
    duracaoMs
  });

  return {
    ...escrita,
    pulou: false,
    ...modo,
    projecao,
    comparacao
  };
}

function criarControladorCheckpointLegadoV2(opcoes = {}) {
  const politica = opcoes.politica || politicaCheckpointLegado(opcoes.env || process.env);
  const estados = new Map();

  function obterEstado(clienteId = "admin") {
    const cliente = clienteSeguro(clienteId);
    if (!estados.has(cliente)) {
      estados.set(cliente, {
        clienteId: cliente,
        dirty: false,
        mutacoes: 0,
        dirtyDesde: 0,
        ultimoCheckpoint: 0,
        checkpoints: 0,
        ultimoMotivo: "",
        generation: 0,
        checkpointEmAndamento: false,
        checkpointGeneration: 0,
        checkpointMutacoes: 0,
        checkpointConcurrentSkip: 0
      });
    }
    return estados.get(cliente);
  }

  function snapshot(clienteId = "admin", agora = Date.now()) {
    const estado = obterEstado(clienteId);
    return {
      clienteId: estado.clienteId,
      dirty: estado.dirty,
      mutacoes: estado.mutacoes,
      dirtyAgeMs: estado.dirty && estado.dirtyDesde ? Math.max(0, agora - estado.dirtyDesde) : 0,
      checkpoints: estado.checkpoints,
      ultimoMotivo: estado.ultimoMotivo,
      generation: estado.generation,
      checkpointEmAndamento: estado.checkpointEmAndamento,
      checkpointGeneration: estado.checkpointGeneration,
      checkpointConcurrentSkip: estado.checkpointConcurrentSkip
    };
  }

  function marcarDirty(clienteId = "admin", motivo = "mutacao_viva", agora = Date.now()) {
    const estado = obterEstado(clienteId);
    if (!estado.dirty) {
      estado.dirty = true;
      estado.dirtyDesde = agora;
    }
    estado.mutacoes += 1;
    estado.ultimoMotivo = texto(motivo || "mutacao_viva");
    estado.generation += 1;
    return snapshot(clienteId, agora);
  }

  function deveCheckpoint(clienteId = "admin", opcoesCheckpoint = {}) {
    const agora = opcoesCheckpoint.agora || Date.now();
    const estado = obterEstado(clienteId);
    if (!estado.dirty && opcoesCheckpoint.removalFenceRecovery !== true) {
      return { deve: false, motivo: "limpo", estado: snapshot(clienteId, agora), politica };
    }
    if (opcoesCheckpoint.forcar) return { deve: true, motivo: opcoesCheckpoint.motivo || "forcado", estado: snapshot(clienteId, agora), politica };
    const dirtyAgeMs = estado.dirtyDesde ? Math.max(0, agora - estado.dirtyDesde) : 0;
    const desdeCheckpointMs = estado.ultimoCheckpoint ? Math.max(0, agora - estado.ultimoCheckpoint) : dirtyAgeMs;
    if (estado.mutacoes >= politica.mutacoes) {
      return { deve: true, motivo: "mutacoes", estado: snapshot(clienteId, agora), politica };
    }
    if (desdeCheckpointMs >= politica.intervaloMs) {
      return { deve: true, motivo: "intervalo", estado: snapshot(clienteId, agora), politica };
    }
    if (dirtyAgeMs >= politica.maxDirtyMs) {
      return { deve: true, motivo: "max_dirty", estado: snapshot(clienteId, agora), politica };
    }
    return { deve: false, motivo: "aguardando_batch", estado: snapshot(clienteId, agora), politica };
  }

  function iniciarCheckpoint(clienteId = "admin", opcoesCheckpoint = {}) {
    const agora = opcoesCheckpoint.agora || Date.now();
    const estado = obterEstado(clienteId);
    if (estado.checkpointEmAndamento) {
      estado.checkpointConcurrentSkip += 1;
      return {
        deve: false,
        motivo: "checkpoint_em_andamento",
        checkpointConcurrentSkip: true,
        estado: snapshot(clienteId, agora),
        politica
      };
    }

    const decisao = deveCheckpoint(clienteId, opcoesCheckpoint);
    if (!decisao.deve) return decisao;

    estado.checkpointEmAndamento = true;
    estado.checkpointGeneration = estado.generation;
    estado.checkpointMutacoes = estado.mutacoes;
    return {
      ...decisao,
      generationInicial: estado.checkpointGeneration,
      mutacoesCapturadas: estado.checkpointMutacoes,
      estado: snapshot(clienteId, agora)
    };
  }

  function concluirCheckpoint(clienteId = "admin", opcoesConclusao = {}) {
    const agora = opcoesConclusao.agora || Date.now();
    const estado = obterEstado(clienteId);
    const generationInicial = Number(opcoesConclusao.generationInicial || estado.checkpointGeneration || 0);
    const mutacoesCapturadas = Number(opcoesConclusao.mutacoesCapturadas || estado.checkpointMutacoes || 0);

    estado.checkpointEmAndamento = false;
    estado.checkpointGeneration = 0;
    estado.checkpointMutacoes = 0;

    if (opcoesConclusao.ok !== true) {
      estado.dirty = true;
      if (!estado.dirtyDesde) estado.dirtyDesde = agora;
      estado.ultimoMotivo = texto(opcoesConclusao.motivo || "checkpoint_falhou");
      return snapshot(clienteId, agora);
    }

    if (estado.generation === generationInicial) {
      estado.dirty = false;
      estado.mutacoes = 0;
      estado.dirtyDesde = 0;
    } else {
      estado.dirty = true;
      estado.mutacoes = Math.max(1, estado.mutacoes - mutacoesCapturadas);
      if (!estado.dirtyDesde) estado.dirtyDesde = agora;
    }
    estado.ultimoCheckpoint = agora;
    estado.checkpoints += 1;
    estado.ultimoMotivo = texto(opcoesConclusao.motivo || "checkpoint_confirmado");
    return snapshot(clienteId, agora);
  }

  function confirmarCheckpoint(clienteId = "admin", opcoesConfirmacao = {}) {
    const agora = opcoesConfirmacao.agora || Date.now();
    const estado = obterEstado(clienteId);
    estado.dirty = false;
    estado.mutacoes = 0;
    estado.dirtyDesde = 0;
    estado.ultimoCheckpoint = agora;
    estado.checkpoints += 1;
    estado.ultimoMotivo = texto(opcoesConfirmacao.motivo || "checkpoint_confirmado");
    return snapshot(clienteId, agora);
  }

  function pendentes(agora = Date.now()) {
    return Array.from(estados.values())
      .filter(estado => estado.dirty)
      .map(estado => snapshot(estado.clienteId, agora));
  }

  return {
    politica,
    marcarDirty,
    deveCheckpoint,
    iniciarCheckpoint,
    concluirCheckpoint,
    confirmarCheckpoint,
    snapshot,
    pendentes
  };
}

function criarControladorFilaOperacionalV2(opcoes = {}) {
  function prepararSeHabilitado(params = {}) {
    const modo = modoOperacional(opcoes.env || process.env);
    const cliente = clienteSeguro(params.clienteId || "admin");
    if (deveUsarFilaV2Operacional(cliente, opcoes.env || process.env, { ...opcoes, ...params })) {
      return { ok: true, pulou: true, motivo: "operacional_requer_lock", ...modo };
    }
    if (!modo.shadow2B1Ativo && !modo.operacionalAtivo) {
      return { ok: true, pulou: true, motivo: "flag_desativada", ...modo };
    }

    const filaLegada = Array.isArray(params.fila)
      ? params.fila.filter(item => clienteSeguro(item?.clienteId || "admin") === cliente)
      : lerFilaLegada(cliente, { ...opcoes, ...params });
    const projecao = projetarFilaV2(filaLegada, { agora: params.agora || Date.now() });
    const escrita = escreverFilaViva(cliente, projecao.viva, { ...opcoes, ...params });
    const comparacao = compararVivaComLegado(cliente, projecao.viva, filaLegada, { ...opcoes, ...params });

    logOperacional(params.logger || opcoes.logger, {
      versao: 1,
      evento: "preparacao_2b1",
      clienteId: cliente,
      ok: escrita.ok === true && comparacao.ok === true,
      operacionalAtivo: modo.operacionalAtivo,
      shadow2B1Ativo: modo.shadow2B1Ativo,
      totalLegado: projecao.totalLegado,
      totalViva: projecao.totalViva,
      totalHistorico: projecao.totalHistorico,
      divergencias: comparacao.divergencias,
      idsAusentes: comparacao.idsAusentes.length,
      idsExtras: comparacao.idsExtras.length,
      idsDuplicados: comparacao.idsDuplicados.length,
      idsRecentesAusentes: comparacao.idsRecentesAusentes.length,
      fallbackLegado: false,
      bytesFilaViva: escrita.bytesFilaViva || 0
    });

    return {
      ok: escrita.ok === true && comparacao.ok === true,
      pulou: false,
      ...modo,
      projecao,
      escrita,
      comparacao
    };
  }

  return {
    prepararSeHabilitado,
    deveUsarFilaV2Operacional: clienteId => deveUsarFilaV2Operacional(clienteId, opcoes.env || process.env, opcoes),
    sincronizarCanaryEscrita: (params = {}, deps = {}) => sincronizarCanaryEscrita(params, deps, opcoes),
    sincronizarCanaryEscritaCoordenada: (params = {}, deps = {}) => sincronizarCanaryEscritaCoordenada(params, deps, opcoes),
    inserirItemFilaVivaIncremental: (clienteId, item, deps = {}) => inserirItemFilaVivaIncremental(clienteId, item, { ...opcoes, ...deps }),
    atualizarItemFilaVivaIncremental: (clienteId, item, deps = {}) => atualizarItemFilaVivaIncremental(clienteId, item, { ...opcoes, ...deps }),
    removerItemFilaVivaIncremental: (clienteId, item, deps = {}) => removerItemFilaVivaIncremental(clienteId, item, { ...opcoes, ...deps }),
    inserirItemFilaVivaCoordenado: (clienteId, item, deps = {}) => inserirItemFilaVivaCoordenado(clienteId, item, { ...opcoes, ...deps }),
    atualizarItemFilaVivaCoordenado: (clienteId, item, deps = {}) => atualizarItemFilaVivaCoordenado(clienteId, item, { ...opcoes, ...deps }),
    removerItemFilaVivaCoordenado: (clienteId, item, deps = {}) => removerItemFilaVivaCoordenado(clienteId, item, { ...opcoes, ...deps }),
    recuperarFilaVivaDoLegadoCoordenado: (clienteId, deps = {}) => recuperarFilaVivaDoLegadoCoordenado(clienteId, { ...opcoes, ...deps }),
    capturarTargetCheckpointCoordenado: (clienteId, dados = {}, deps = {}) => capturarTargetCheckpointCoordenado(clienteId, dados, { ...opcoes, ...deps }),
    confirmarCheckpointCoordenado: (clienteId, dados = {}, deps = {}) => confirmarCheckpointCoordenado(clienteId, dados, { ...opcoes, ...deps }),
    invalidarAuthorityReadyPorRewriteLegado: (clienteId, dados = {}, deps = {}) => invalidarAuthorityReadyPorRewriteLegado(clienteId, dados, { ...opcoes, ...deps }),
    lerFilaVivaParaMerge: (clienteId, deps = {}) => lerFilaVivaParaMerge(clienteId, { ...opcoes, ...deps }),
    filaVivaMaisNovaQueLegado: (clienteId, deps = {}) => filaVivaMaisNovaQueLegado(clienteId, { ...opcoes, ...deps }),
    prepararReadinessAutoridadeRecovery: (clienteId, deps = {}) => prepararReadinessAutoridadeRecovery(clienteId, { ...opcoes, ...deps }),
    reconciliarFilaV2ParaLeitura: (clienteId, contexto = {}, deps = {}) => reconciliarFilaV2ParaLeitura(clienteId, contexto, { ...opcoes, ...deps }),
    reconciliarIntentMutacaoViva: (clienteId, deps = {}) => reconciliarIntentMutacaoViva(clienteId, { ...opcoes, ...deps }),
    tentarWorkspaceHealthGuardRemovalFence: (clienteId, falha = {}, deps = {}) =>
      tentarWorkspaceHealthGuardRemovalFence(clienteId, falha, { ...opcoes, ...deps }),
    registrarWorkspaceHealthGuardConcluido: (clienteId, recovered = {}, confirmado = {}, deps = {}) =>
      registrarWorkspaceHealthGuardConcluido(clienteId, recovered, confirmado, { ...opcoes, ...deps }),
    provarRecoveryRemovalFencesPendentes: (clienteId, fences = [], deps = {}) =>
      provarRecoveryRemovalFencesPendentes(clienteId, fences, { ...opcoes, ...deps }),
    provarAuthorityReadinessRemovalFences: (clienteId, fences = [], deps = {}) =>
      provarAuthorityReadinessRemovalFences(clienteId, fences, { ...opcoes, ...deps }),
    lerIntentMutacaoViva: (clienteId, deps = {}) => mutationIntent.ler(
      deps.env?.DATA_DIR || opcoes.env?.DATA_DIR || process.env.DATA_DIR || "/data", clienteId),
    lerRemovalFences: (clienteId, deps = {}) => removalFence.listar(
      deps.env?.DATA_DIR || opcoes.env?.DATA_DIR || process.env.DATA_DIR || "/data", clienteId),
    mesclarFilaLegadaComViva: (clienteId, filaLegadaCliente, entradasViva, deps = {}) => mesclarFilaLegadaComViva(clienteId, filaLegadaCliente, entradasViva, { ...opcoes, ...deps }),
    filtrarItensCercadosCheckpoint: (clienteId, itens, generation, deps = {}) => filtrarItensCercadosCheckpoint(clienteId, itens, generation, { ...opcoes, ...deps }),
    contemIdentidadeCercadaCheckpoint: (clienteId, itens, generation, deps = {}) => contemIdentidadeCercadaCheckpoint(clienteId, itens, generation, { ...opcoes, ...deps }),
    lerFilaViva: (clienteId, deps = {}) => lerFilaViva(clienteId, { ...opcoes, ...deps }),
    lerFilaVivaReadOnly: (clienteId, deps = {}) => lerFilaVivaReadOnly(clienteId, { ...opcoes, ...deps }),
    escreverFilaViva: (clienteId, entradas, deps = {}) => escreverFilaViva(clienteId, entradas, { ...opcoes, ...deps }),
    atualizarProjecaoLeveIncremental: (clienteId, item, deps = {}) => atualizarProjecaoLeveIncremental(clienteId, item, { ...opcoes, ...deps }),
    removerProjecaoLeveIncremental: (clienteId, item, deps = {}) => removerProjecaoLeveIncremental(clienteId, item, { ...opcoes, ...deps }),
    flushProjecaoLeveCliente: (clienteId, deps = {}) => flushProjecaoLeveCliente(clienteId, { ...opcoes, ...deps }),
    bootstrapProjecaoLeveCliente: (clienteId, params = {}, deps = {}) => bootstrapProjecaoLeveCliente(clienteId, params, { ...opcoes, ...deps }),
    reconstruirProjecaoLeveAposCheckpoint: (clienteId, params = {}, deps = {}) =>
      reconstruirProjecaoLeveAposCheckpoint(clienteId, params, { ...opcoes, ...deps }),
    agendarProjecaoLeveAposCheckpoint: (clienteId, params = {}, deps = {}) =>
      agendarProjecaoLeveAposCheckpoint(clienteId, params, { ...opcoes, ...deps }),
    reconciliarProjecaoHotPublicaCliente: (clienteId, params = {}, deps = {}) => reconciliarProjecaoHotPublicaCliente(clienteId, params, { ...opcoes, ...deps }),
    projectionReadyProjecaoHotPublica,
    resetarEstadoProjecaoLeveParaTeste,
    appendHistoricoIncremental: (clienteId, entrada, deps = {}) => appendHistoricoIncremental(clienteId, entrada, { ...opcoes, ...deps }),
    appendHistoricoLeveIncremental: (clienteId, entrada, deps = {}) => appendHistoricoLeveIncremental(clienteId, entrada, { ...opcoes, ...deps }),
    persistirThumbRefHistoricoLeve: (clienteId, dados, deps = {}) => persistirThumbRefHistoricoLeve(clienteId, dados, { ...opcoes, ...deps }),
    agendarThumbnailHistoricoLeve: (clienteId, entrada, deps = {}) => agendarThumbnailHistoricoLeve(clienteId, entrada, { ...opcoes, ...deps }),
    registrarHistoricoLeveTerminalLegado: (clienteId, item, deps = {}) => registrarHistoricoLeveTerminalLegado(clienteId, item, { ...opcoes, ...deps }),
    registrarHistoricoLeveTerminaisLegado: (clienteId, itens, deps = {}) => registrarHistoricoLeveTerminaisLegado(clienteId, itens, { ...opcoes, ...deps }),
    sincronizarHistoricoLeveLegado: (clienteId, filaCliente, deps = {}) => sincronizarHistoricoLeveLegado(clienteId, filaCliente, { ...opcoes, ...deps }),
    listarHistoricoLeveIncremental: (clienteId, params = {}, deps = {}) => listarHistoricoLeveIncremental(clienteId, params, { ...opcoes, ...deps }),
    contarHistoricoLeveHoje: (clienteId, params = {}, deps = {}) => contarHistoricoLeveHoje(clienteId, params, { ...opcoes, ...deps }),
    bootstrapHistoricoLeveCliente: (clienteId, params = {}, deps = {}) => bootstrapHistoricoLeveCliente(clienteId, params, { ...opcoes, ...deps }),
    moverTerminalParaHistorico: (clienteId, filaViva, alvo, deps = {}) => moverTerminalParaHistorico(clienteId, filaViva, alvo, { ...opcoes, ...deps }),
    compararVivaComLegado: (clienteId, entradasViva, filaLegada, deps = {}) => compararVivaComLegado(clienteId, entradasViva, filaLegada, { ...opcoes, ...deps }),
    lerManifestoFilaV2: (clienteId, deps = {}) => lerManifestoFilaV2(clienteId, { ...opcoes, ...deps }),
    registrarManifestoMutacaoObservacional: (clienteId, dados = {}, deps = {}) => registrarManifestoMutacaoObservacional(clienteId, dados, { ...opcoes, ...deps }),
    registrarManifestoCheckpointObservacional: (clienteId, dados = {}, deps = {}) => registrarManifestoCheckpointObservacional(clienteId, dados, { ...opcoes, ...deps }),
    publicarProofFilaLegada: (clienteId, dados = {}, deps = {}) => publicarProofFilaLegada(clienteId, dados, { ...opcoes, ...deps }),
    resetarCacheHistoricoParaTeste: limparCacheHistorico
  };
}

module.exports = {
  FILA_V2_MANIFEST_ARQUIVO,
  FLAG_OPERACIONAL_ATIVA,
  FLAG_ROLLOUT_ATIVO,
  FLAG_CANARY_CLIENTES,
  FLAG_BLOCKLIST_CLIENTES,
  FLAG_2B1_SHADOW_ATIVA,
  FLAG_RECOVERY_AUTORIDADE,
  FLAG_CHECKPOINT_MUTACOES,
  FLAG_CHECKPOINT_INTERVALO_MS,
  FLAG_CHECKPOINT_MAX_DIRTY_MS,
  FILA_VIVA_PROOF_ARQUIVO,
  FILA_LEGADA_PROOF_ARQUIVO,
  FILA_V2_FILE_PROOF_VERSION,
  HISTORICO_INCREMENTAL_DIR,
  HISTORICO_LEVE_INCREMENTAL_DIR,
  TAG_TELEMETRIA,
  TAG_MANIFEST,
  TAG_CANARY_WRITER,
  TAG_2C,
  TAG_RECOVERY_COMPARACAO,
  TAG_MANIFEST_STATE,
  RECOVERY_COMPARACAO_THROTTLE_MAX_ENTRADAS,
  MANIFEST_STATE_THROTTLE_MAX_ENTRADAS,
  DEFAULT_CHECKPOINT_MUTACOES,
  DEFAULT_CHECKPOINT_INTERVALO_MS,
  DEFAULT_CHECKPOINT_MAX_DIRTY_MS,
  normalizarEntradasViva,
  identidadePrimariaExataFilaV2,
  identidadesItemFilaV2,
  identidadesEntradaFilaV2,
  entradasReferemMesmoItemFilaV2,
  identidadePrincipalItemFilaV2,
  rankStatusFilaV2,
  escolherItemMaisAvancadoFilaV2,
  mesclarFilaLegadaComViva,
  filtrarItensCercadosCheckpoint,
  contemIdentidadeCercadaCheckpoint,
  lerFilaVivaParaMerge,
  filaVivaMaisNovaQueLegado,
  reconciliarFilaV2ParaLeitura,
  reconciliarIntentMutacaoViva,
  avaliarWorkspaceHealthGuardRemovalFence,
  tentarWorkspaceHealthGuardRemovalFence,
  registrarWorkspaceHealthGuardConcluido,
  resetarWorkspaceHealthGuardParaTeste,
  provarRecoveryRemovalFencesPendentes,
  provarAuthorityReadinessRemovalFences,
  lerIntentMutacaoViva: (clienteId, deps = {}) => mutationIntent.ler(
    deps.env?.DATA_DIR || process.env.DATA_DIR || "/data", clienteId),
  lerRemovalFences: (clienteId, deps = {}) => removalFence.listar(
    deps.env?.DATA_DIR || process.env.DATA_DIR || "/data", clienteId),
  autoridadeRecovery,
  lerFilaViva,
  lerFilaVivaReadOnly,
  escreverFilaViva,
  atualizarProjecaoLeveIncremental,
  removerProjecaoLeveIncremental,
  flushProjecaoLeveCliente,
  bootstrapProjecaoLeveCliente,
  reconstruirProjecaoLeveAposCheckpoint,
  agendarProjecaoLeveAposCheckpoint,
  reconciliarProjecaoHotPublicaCliente,
  projectionReadyProjecaoHotPublica,
  resetarEstadoProjecaoLeveParaTeste,
  appendHistoricoLeveIncremental,
  persistirThumbRefHistoricoLeve,
  agendarThumbnailHistoricoLeve,
  registrarHistoricoLeveTerminalLegado,
  registrarHistoricoLeveTerminaisLegado,
  sincronizarHistoricoLeveLegado,
  backfillHistoricoLeveLegadoCliente,
  backfillHistoricoLeveLegado,
  listarHistoricoLeveIncremental,
  contarHistoricoLeveHoje,
  bootstrapHistoricoLeveCliente,
  limparCacheHistoricoLeve,
  publicarProofFilaViva,
  publicarProofFilaLegada,
  inserirItemFilaVivaIncremental,
  atualizarItemFilaVivaIncremental,
  removerItemFilaVivaIncremental,
  provarItemTerminalizadoNoHistorico,
  recuperarFilaVivaDoLegado,
  inserirItemFilaVivaCoordenado,
  atualizarItemFilaVivaCoordenado,
  removerItemFilaVivaCoordenado,
  recuperarFilaVivaDoLegadoCoordenado,
  appendHistoricoIncremental,
  moverTerminalParaHistorico,
  compararVivaComLegado,
  executarEscritaFilaV2Coordenada,
  capturarTargetCheckpointCoordenado,
  confirmarCheckpointCoordenado,
  invalidarAuthorityReadyPorRewriteLegado,
  prepararReadinessAutoridadeRecovery,
  avaliarRecoveryPeloManifesto,
  lerManifestoFilaV2,
  registrarManifestoMutacaoObservacional,
  registrarManifestoCheckpointObservacional,
  itemTerminalParaHistorico,
  politicaCheckpointLegado,
  criarControladorCheckpointLegadoV2,
  modoOperacional,
  deveUsarFilaV2Operacional,
  criarControladorFilaOperacionalV2,
  limparCacheHistorico,
  resetarThrottleRecoveryComparacaoParaTeste,
  tamanhoThrottleRecoveryComparacaoParaTeste,
  resetarThrottleManifestStateParaTeste,
  tamanhoThrottleManifestStateParaTeste
};
