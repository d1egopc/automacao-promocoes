"use strict";

// Regression fixture: an incomplete peer inventory must never authorize GC.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildOrLoadReferenceIndex } = require("../modules/engine/auto-clean/gc-reference-index-builder");
const { inventariarReferenciasVivas } = require("../modules/engine/auto-clean/gc-reference-index");

test("fonte social acima de 16 MiB permanece bloqueada sem cobertura comprovada", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-g91-social-"));
  try {
    const workspaceId = "workspace_fixture";
    const dir = path.join(dataDir, "clientes", workspaceId);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "social-agendamentos.json");
    const hash = "a".repeat(64);
    const row = { imagem: `clientes/outro_workspace/renderizados/${hash}.png`, texto: "x".repeat(1024) };
    fs.writeFileSync(file, JSON.stringify(Array.from({ length: 17000 }, () => row)));
    assert.ok(fs.statSync(file).size > 16 * 1024 * 1024);
    const result = await buildOrLoadReferenceIndex({ dataDir, workspaceId, logger: { log() {} } });
    assert.equal(result.complete, false);
    assert.ok(["REFERENCE_INDEX_BUILD_BUDGET", "REFERENCE_INDEX_BUILD_TIME"].includes(result.reasonCode));
    const shared = await inventariarReferenciasVivas({ dataDir, workspaceId, referenceOwnerId: "outro_workspace" });
    assert.equal(shared.complete, false);
    assert.equal(shared.reasonCode, "REFERENCE_FILE_TOO_LARGE");
    let complete = result;
    for (let i = 0; i < 40 && !complete.complete; i++) {
      complete = await buildOrLoadReferenceIndex({ dataDir, workspaceId, logger: { log() {} } });
    }
    assert.equal(complete.complete, true);
    assert.ok(complete.refs.has(`identity:outro_workspace/${hash}`));
    const covered = await inventariarReferenciasVivas({ dataDir, workspaceId, referenceOwnerId: "outro_workspace", completeIndex: complete });
    assert.equal(covered.complete, true);
    assert.ok(covered.refs.has(hash));
    fs.appendFileSync(file, " ");
    const stale = await inventariarReferenciasVivas({ dataDir, workspaceId, referenceOwnerId: "outro_workspace", completeIndex: complete });
    assert.equal(stale.complete, false);
    assert.equal(stale.reasonCode, "REFERENCE_SOURCE_CHANGED");
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("VIVA and legacy history above 16 MiB preserve peer references after incremental checkpoints", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-g93-queue-"));
  try {
    const workspaceId = "fixture_peer", owner = "fixture_owner";
    const dir = path.join(dataDir, "clientes", workspaceId);
    fs.mkdirSync(dir, { recursive: true });
    const { projetarReferenciasFilaViva } = require("../modules/fila/fila-gc-references");
    const h1 = "a".repeat(64), h2 = "b".repeat(64);
    const data = (hash) => Array.from({ length: 17000 }, () => ({ imagem: `clientes/${owner}/renderizados/${hash}.png`, texto: "x".repeat(1024) }));
    const viva = path.join(dir, "fila-viva.json"), history = path.join(dir, "fila-historico.json");
    fs.writeFileSync(viva, JSON.stringify(data(h1)));
    fs.writeFileSync(history, JSON.stringify(data(h2)));
    fs.writeFileSync(path.join(dir, "fila-gc-references.json"), JSON.stringify(projetarReferenciasFilaViva([], workspaceId, fs.statSync(viva,{bigint:true}), false)));
    fs.writeFileSync(path.join(dir, "fila-projecao-leve.json"), JSON.stringify({versao:1,clienteId:workspaceId,total:0,itens:[]}));
    let index;
    for (let i = 0; i < 60 && !index?.complete; i++) index = await buildOrLoadReferenceIndex({ dataDir, workspaceId, logger:{log(){}} });
    assert.equal(index.complete,true);
    const result = await inventariarReferenciasVivas({dataDir,workspaceId,referenceOwnerId:owner,completeIndex:index});
    assert.equal(result.complete,true);
    assert.ok(result.refs.has(h1)); assert.ok(result.refs.has(h2));
    fs.appendFileSync(viva," ");
    assert.equal((await inventariarReferenciasVivas({dataDir,workspaceId,referenceOwnerId:owner,completeIndex:index})).complete,false);
  } finally { fs.rmSync(dataDir,{recursive:true,force:true}); }
});
