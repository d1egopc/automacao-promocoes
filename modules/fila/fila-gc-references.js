"use strict";

const fs = require("fs");
const crypto = require("crypto");
const { hashRenderEmValor, chavesMidiaSocialEmValor, chavesFonteMagaluEmValor,
  chavesRenderCompartilhadoEmValor } = require("../engine/auto-clean/gc-reference-index");

const FILA_GC_REFERENCES_ARQUIVO = "fila-gc-references.json";
const FILA_GC_REFERENCES_VERSION = 1;
const sharedKey = /^(?:magalu:[a-f0-9]{64}|identity:[A-Za-z0-9_-]+\/[a-f0-9]{32,64}|social:[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp|mp4|mov|webm))$/i;
function referenciasCompartilhadasValidas(value) {
  return Array.isArray(value) && value.every((key, i) => typeof key === "string" && sharedKey.test(key) && (i === 0 || value[i - 1] < key));
}

function checksumCoberturaCheckpoint(cobertura = {}) {
  return crypto.createHash("sha256").update(JSON.stringify({
    versao: cobertura.versao,
    clienteId: cobertura.clienteId,
    checkpointRevision: cobertura.checkpointRevision,
    targetGeneration: cobertura.targetGeneration,
    proof: cobertura.proof,
    hashes: cobertura.hashes,
    ...(cobertura.sharedRefs === undefined ? {} : { sharedRefs: cobertura.sharedRefs })
  })).digest("hex");
}

function coberturaCheckpointValida(cobertura, workspaceId, proof, guard) {
  if (cobertura?.versao !== 1 || cobertura.clienteId !== workspaceId ||
      !Array.isArray(cobertura.hashes) || !/^[a-f0-9]{64}$/.test(String(cobertura.checksum || "")) ||
      !cobertura.hashes.every(hash => /^[a-f0-9]{32,64}$/.test(hash)) ||
      cobertura.hashes.some((hash, index) => index > 0 && cobertura.hashes[index - 1] >= hash) ||
      (cobertura.sharedRefs !== undefined && !referenciasCompartilhadasValidas(cobertura.sharedRefs)) ||
      cobertura.checksum !== checksumCoberturaCheckpoint(cobertura)) return false;
  const expected = cobertura.proof;
  return Boolean(proof && guard && expected &&
    cobertura.checkpointRevision === proof.fileRevision &&
    cobertura.targetGeneration === proof.generation &&
    proof.clienteId === workspaceId && proof.arquivo === "fila.json" &&
    expected.fileRevision === proof.fileRevision && expected.generation === proof.generation &&
    expected.size === proof.size && expected.mtimeMs === proof.mtimeMs &&
    /^[a-f0-9]{64}$/.test(String(expected.contentHash || "")) &&
    expected.contentHash === proof.contentHash &&
    expected.size === guard.size && Math.trunc(expected.mtimeMs) === guard.mtimeMs &&
    Boolean(expected.identity && guard.identity) && expected.identity === guard.identity);
}

function identidadeArquivo(stat = {}) {
  const dev = stat.dev;
  const ino = stat.ino;
  const devValido = typeof dev === "bigint" ? dev >= 0n : Number.isFinite(Number(dev)) && Number(dev) >= 0;
  const inoValido = typeof ino === "bigint" ? ino > 0n : Number.isFinite(Number(ino)) && Number(ino) > 0;
  return devValido && inoValido ? `${dev}:${ino}` : "";
}

function coberturaArquivo(stat = {}) {
  return {
    size: Number(stat.size),
    mtimeMs: Math.trunc(Number(stat.mtimeMs)),
    identity: identidadeArquivo(stat)
  };
}

function coletarReferenciasFila(entradas = [], workspaceId = "", includeShared = true) {
  const hashes = new Set();
  const sharedRefs = new Set();
  let nodes = 0;
  function visitar(valor, profundidade) {
    if (profundidade > 32 || ++nodes > 300000) {
      throw new Error("FILA_GC_REFERENCES_COMPLEXITY_LIMIT");
    }
    if (typeof valor === "string") {
      for (const hash of hashRenderEmValor(valor, workspaceId)) hashes.add(hash);
      if (includeShared) {
        for (const key of chavesMidiaSocialEmValor(valor)) sharedRefs.add(key);
        for (const key of chavesFonteMagaluEmValor(valor)) sharedRefs.add(`magalu:${key}`);
        for (const key of chavesRenderCompartilhadoEmValor(valor, workspaceId)) sharedRefs.add(key);
      }
    } else if (Array.isArray(valor)) {
      for (const item of valor) visitar(item, profundidade + 1);
    } else if (valor && typeof valor === "object") {
      for (const item of Object.values(valor)) visitar(item, profundidade + 1);
    }
  }
  // Cada item e uma unidade de complexidade independente; nenhum item pode
  // ser parcialmente projetado, mas a fila inteira pode ter muitos itens.
  for (const entrada of entradas) {
    nodes = 0;
    visitar(entrada, 0);
  }
  return { hashes: [...hashes].sort(), sharedRefs: [...sharedRefs].sort() };
}

function hashesFilaViva(entradas, workspaceId) {
  return coletarReferenciasFila(entradas, workspaceId, false).hashes;
}

function checksumProjecao(documento = {}) {
  return crypto.createHash("sha256").update(JSON.stringify({
    versao: documento.versao,
    clienteId: documento.clienteId,
    filaViva: documento.filaViva,
    totalItens: documento.totalItens,
    totalRefs: documento.totalRefs,
    hashes: documento.hashes,
    ...(documento.sharedRefs !== undefined ? {sharedRefs:documento.sharedRefs} : {})
  })).digest("hex");
}

function projetarReferenciasFilaViva(entradas, workspaceId, stat, includeShared = true) {
  if (!Array.isArray(entradas) || !/^[a-zA-Z0-9_-]+$/.test(String(workspaceId || ""))) {
    throw new Error("FILA_GC_REFERENCES_INPUT_INVALID");
  }
  const coverage = coberturaArquivo(stat);
  if (!Number.isSafeInteger(coverage.size) || coverage.size < 0 ||
      !Number.isSafeInteger(coverage.mtimeMs) || coverage.mtimeMs <= 0) {
    throw new Error("FILA_GC_REFERENCES_GUARD_INVALID");
  }
  const { hashes, sharedRefs } = coletarReferenciasFila(entradas, workspaceId, includeShared);
  const documento = {
    versao: FILA_GC_REFERENCES_VERSION,
    clienteId: workspaceId,
    filaViva: coverage,
    totalItens: entradas.length,
    totalRefs: hashes.length,
    hashes,
    ...(includeShared ? { sharedRefs } : {})
  };
  return { ...documento, checksum: checksumProjecao(documento) };
}

function projecaoCobreFilaViva(projecao, workspaceId, guard) {
  if (!projecao || projecao.versao !== FILA_GC_REFERENCES_VERSION ||
      projecao.clienteId !== workspaceId || !Array.isArray(projecao.hashes) ||
      !Number.isSafeInteger(projecao.totalItens) || projecao.totalItens < 0 ||
      projecao.totalRefs !== projecao.hashes.length ||
      !projecao.hashes.every(hash => typeof hash === "string" && /^[a-f0-9]{32,64}$/.test(hash)) ||
      new Set(projecao.hashes).size !== projecao.hashes.length ||
      (projecao.sharedRefs !== undefined && !referenciasCompartilhadasValidas(projecao.sharedRefs)) ||
      !/^[a-f0-9]{64}$/.test(String(projecao.checksum || "")) ||
      projecao.checksum !== checksumProjecao(projecao)) return false;
  const covered = projecao.filaViva;
  return Boolean(guard && covered && covered.identity && guard.identity &&
    covered.size === guard.size && covered.mtimeMs === guard.mtimeMs &&
    String(covered.identity || "") === String(guard.identity || ""));
}

function publicarReferenciasFilaViva(clienteId, entradas, deps = {}) {
  const resolver = deps.getClienteJsonPath;
  const escritor = deps.writeClienteJson;
  const fsImpl = deps.fs || fs;
  if (typeof resolver !== "function" || typeof escritor !== "function") {
    return { ok: false, motivo: "gc_references_storage_unavailable" };
  }
  try {
    const filaPath = resolver(clienteId, "fila-viva.json");
    const before = fsImpl.lstatSync(filaPath, { bigint: true });
    if (!before.isFile() || before.isSymbolicLink()) return { ok: false, motivo: "gc_references_guard_invalid" };
    if (!identidadeArquivo(before)) return { ok: false, motivo: "gc_references_identity_unavailable" };
    if (deps.expectedQueueGuard && !mesmaCobertura(coberturaArquivo(before), deps.expectedQueueGuard)) {
      return { ok: false, motivo: "gc_references_guard_changed" };
    }
    const documento = projetarReferenciasFilaViva(entradas, clienteId, before, deps.includeSharedCoverage !== false);
    if (escritor(clienteId, FILA_GC_REFERENCES_ARQUIVO, documento) === false) {
      return { ok: false, motivo: "gc_references_write_failed" };
    }
    const after = fsImpl.lstatSync(filaPath, { bigint: true });
    if (!projecaoCobreFilaViva(documento, clienteId, coberturaArquivo(after))) {
      return { ok: false, motivo: "gc_references_guard_changed" };
    }
    return { ok: true, totalRefs: documento.totalRefs,
      bytes: Buffer.byteLength(JSON.stringify(documento)) };
  } catch (error) {
    return { ok: false, motivo: error?.message === "FILA_GC_REFERENCES_COMPLEXITY_LIMIT"
      ? "gc_references_complexity_limit" : "gc_references_projection_failed" };
  }
}

function mesmaCobertura(a, b) {
  return Boolean(a && b && a.size === b.size && a.mtimeMs === b.mtimeMs &&
    a.identity && b.identity && a.identity === b.identity);
}

const bootstrapEmAndamento = new Map();

function bootstrapReferenciasFilaViva(clienteId, deps = {}) {
  if (bootstrapEmAndamento.has(clienteId)) return bootstrapEmAndamento.get(clienteId);
  const tarefa = (async () => {
    const inicio = Date.now();
    const fsImpl = deps.fs || fs;
    const resolver = deps.getClienteJsonPath;
    const escritor = deps.writeClienteJson;
    if (typeof resolver !== "function" || typeof escritor !== "function") {
      return { ok: false, motivo: "gc_references_storage_unavailable" };
    }
    let filaPath;
    let projectionPath;
    try {
      filaPath = resolver(clienteId, "fila-viva.json");
      projectionPath = resolver(clienteId, FILA_GC_REFERENCES_ARQUIVO);
    } catch {
      return { ok: false, motivo: "gc_references_storage_unavailable" };
    }
    let guard;
    try {
      const stat = await fsImpl.promises.lstat(filaPath, { bigint: true });
      if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, motivo: "gc_references_guard_invalid" };
      guard = coberturaArquivo(stat);
      if (!guard.identity) return { ok: false, motivo: "gc_references_identity_unavailable" };
    } catch (error) {
      return error?.code === "ENOENT" ? { ok: true, pulou: true, motivo: "fila_viva_ausente" }
        : { ok: false, motivo: "gc_references_guard_read_failed" };
    }
    try {
      const stat = await fsImpl.promises.lstat(projectionPath, { bigint: true });
      if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 4n * 1024n * 1024n) {
        const parsed = JSON.parse(await fsImpl.promises.readFile(projectionPath, "utf8"));
        if (projecaoCobreFilaViva(parsed, clienteId, guard) &&
            (Array.isArray(parsed.sharedRefs) || Array.isArray(deps.entradas))) {
          return { ok: true, pulou: true, motivo: "projecao_atual" };
        }
      }
    } catch {
      // Ausente/corrompida: o dominio da fila reconstrói; o GC segue fail-closed.
    }
    let resultado;
    try {
      const fromMemory = Array.isArray(deps.entradas);
      if (!fromMemory && Number.isFinite(deps.maxReadBytes) && guard.size > deps.maxReadBytes) {
        return { ok: false, motivo: "gc_references_bootstrap_read_budget" };
      }
      const conteudo = fromMemory
        ? ""
        : await fsImpl.promises.readFile(filaPath, "utf8");
      const afterRead = await fsImpl.promises.lstat(filaPath, { bigint: true });
      if (!mesmaCobertura(guard, coberturaArquivo(afterRead))) {
        resultado = { ok: false, motivo: "gc_references_guard_changed" };
      } else {
        const entradas = fromMemory
          ? deps.entradas
          : JSON.parse(conteudo);
        resultado = publicarReferenciasFilaViva(clienteId, entradas, {
          ...deps, expectedQueueGuard: guard,
          // A bootstrapped read model in memory may differ from the durable VIVA
          // snapshot. Only producers and guarded disk reads attest shared coverage.
          includeSharedCoverage: !fromMemory
        });
      }
    } catch (error) {
      resultado = { ok: false, motivo: error instanceof SyntaxError
        ? "gc_references_queue_invalid_json" : "gc_references_bootstrap_failed" };
    }
    try {
      const logger = deps.logger && typeof deps.logger.log === "function" ? deps.logger : console;
      logger.log(resultado.ok ? "[FILA-GC-REFERENCES-BOOTSTRAP]" : "[FILA-GC-REFERENCES-ERROR]", JSON.stringify({
        workspace: clienteId, count: resultado.totalRefs || 0, bytes: resultado.bytes || 0,
        durationMs: Date.now() - inicio, reasonCode: resultado.ok ? "PUBLISHED" : resultado.motivo
      }));
    } catch {}
    return resultado;
  })().finally(() => bootstrapEmAndamento.delete(clienteId));
  bootstrapEmAndamento.set(clienteId, tarefa);
  return tarefa;
}

module.exports = {
  FILA_GC_REFERENCES_ARQUIVO,
  FILA_GC_REFERENCES_VERSION,
  checksumCoberturaCheckpoint,
  coberturaCheckpointValida,
  coberturaArquivo,
  hashesFilaViva,
  coletarReferenciasFila,
  referenciasCompartilhadasValidas,
  projetarReferenciasFilaViva,
  projecaoCobreFilaViva,
  publicarReferenciasFilaViva,
  bootstrapReferenciasFilaViva
};
