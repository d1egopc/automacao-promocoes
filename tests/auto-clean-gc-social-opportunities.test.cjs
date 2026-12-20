"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildOrLoadReferenceIndex } = require("../modules/engine/auto-clean/gc-reference-index-builder");
const { inventariarReferenciasVivas, REFERENCE_REASON } = require("../modules/engine/auto-clean/gc-reference-index");
const { loadReferences } = require("../modules/engine/auto-clean/gc-media-physical.service");

const NOW = Date.parse("2026-10-30T12:00:00.000Z");
const HASH = "a".repeat(64);
const WORKSPACE = "user_gc_social";
const render = workspace => `https://go.optimuspromo.com.br/identidade-visual-ofertas/public/clientes/${workspace}/renderizados/${HASH}.png`;

async function verify(dataDir, expectedComplete, expectedHash, expectedReason) {
  const indexed = await buildOrLoadReferenceIndex({ dataDir, workspaceId: WORKSPACE, nowMs: NOW,
    logger: { log() {} } });
  const legacy = await inventariarReferenciasVivas({ dataDir, workspaceId: WORKSPACE, nowMs: NOW });
  assert.equal(indexed.complete, expectedComplete);
  assert.equal(legacy.complete, expectedComplete);
  if (expectedComplete) {
    assert.equal(indexed.refs.has(HASH), expectedHash);
    assert.equal(legacy.refs.has(HASH), expectedHash);
  } else {
    assert.equal(indexed.reasonCode, expectedReason);
    assert.equal(legacy.reasonCode, expectedReason);
  }
}

async function scenario(value, expectedComplete, expectedHash, expectedReason, shared = false) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "optimus-gc-social-"));
  try {
    const root = path.join(dataDir, "clientes", WORKSPACE);
    fs.mkdirSync(root, { recursive: true });
    if (value !== undefined) fs.writeFileSync(path.join(root, "social-oportunidades.json"), JSON.stringify(value));
    if (shared) fs.writeFileSync(path.join(root, "social-rascunhos.json"), JSON.stringify([{ imagem: render(WORKSPACE) }]));
    await verify(dataDir, expectedComplete, expectedHash, expectedReason);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

async function main() {
  await scenario(undefined, true, false); // fonte ausente
  await scenario({ clienteId: WORKSPACE, ocultas: { oferta: { imagem: render(WORKSPACE) } },
    atualizadoEm: new Date(NOW).toISOString() }, true, true); // fonte oficial
  await scenario({ clienteId: WORKSPACE, ocultas: {}, atualizadoEm: "" }, true, true,
    undefined, true); // referência compartilhada por outra fonte
  await scenario({ clienteId: "outro_tenant", ocultas: {}, atualizadoEm: "" }, false, false,
    REFERENCE_REASON.FORMAT_INVALID); // nunca atravessar workspace
  await scenario({ clienteId: WORKSPACE, ocultas: [], atualizadoEm: "" }, false, false,
    REFERENCE_REASON.FORMAT_INVALID); // formato inválido falha fechado
  await scenario([{ imagem: render(WORKSPACE) }], true, true); // legado preservado
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "optimus-gc-social-index-"));
  try {
    const dir = path.join(dataDir, "clientes", WORKSPACE);
    fs.mkdirSync(dir, { recursive: true });
    const key = "social:engine/future.jpg";
    const url = "https://go.optimuspromo.com.br/" + key.replace("social:", "social/midia/publica/");
    fs.writeFileSync(path.join(dir, "social-agendamentos.json"), JSON.stringify([{ imagemUrl: url }]));
    const args = { dataDir, workspaceId: WORKSPACE, nowMs: NOW, logger: { log() {} } };
    let indexed = await buildOrLoadReferenceIndex(args);
    assert.equal(indexed.complete, true);
    assert.ok(indexed.refs.has(key));
    indexed = await buildOrLoadReferenceIndex(args);
    assert.ok(indexed.refs.has(key), "a persisted index must retain social keys");
    // The direct reader must protect references omitted by legacy projections.
    fs.writeFileSync(path.join(dir, "fila-viva.json"), JSON.stringify([{ imagem: url }]));
    const target = {kind:"social",workspace:"engine"};
    const coverage = await loadReferences(target, { dataDir, nowMs: NOW, fsApi: fs.promises,
      referenceIndexBuilder: async () => ({complete:true,refs:new Map()}),
      socialReferenceProvider: async () => ({complete:true,refs:new Set()}) });
    assert.equal(coverage.complete,true);assert.ok(coverage.refs.has(key));
    fs.writeFileSync(path.join(dir, "fila-viva.json"), "{invalid");
    const incomplete = await loadReferences(target, { dataDir, nowMs: NOW, fsApi: fs.promises,
      referenceIndexBuilder: async () => ({complete:true,refs:new Map()}),
      socialReferenceProvider: async () => ({complete:true,refs:new Set()}) });
    assert.equal(incomplete.complete,false);
  } finally { fs.rmSync(dataDir,{recursive:true,force:true}); }
  console.log("AUTO_CLEAN_GC_SOCIAL_OPPORTUNITIES_PASS");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
