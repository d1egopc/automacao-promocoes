"use strict";

// Regression fixture: an incomplete peer inventory must never authorize GC.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildOrLoadReferenceIndex } = require("../modules/engine/auto-clean/gc-reference-index-builder");
const { inventariarReferenciasVivas } = require("../modules/engine/auto-clean/gc-reference-index");
const { executarGcRelaySeguro } = require("../modules/engine/auto-clean/gc-relay.service");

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

test("large social reference checkpoints advance across invocations and survive a process reload", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-g94-checkpoint-"));
  try {
    const workspaceId = "fixture_peer", owner = "fixture_owner";
    const dir = path.join(dataDir, "clientes", workspaceId);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "social-agendamentos.json");
    const hash = "c".repeat(64);
    const row = { imagem: `clientes/${owner}/renderizados/${hash}.png`, texto: "x".repeat(1024) };
    fs.writeFileSync(file, JSON.stringify(Array.from({ length: 17000 }, () => row)));
    const builderPath = require.resolve("../modules/engine/auto-clean/gc-reference-index-builder");
    let builder = require(builderPath);
    const readBuild = () => JSON.parse(fs.readFileSync(path.join(
      builder.indexDir(dataDir, workspaceId), builder.BUILDING_FILE), "utf8"));
    const cursorFor = state => state.sourceStates["compact:social-agendamentos"].cursor;

    let result = await builder.buildOrLoadReferenceIndex({ dataDir, workspaceId,
      maxBytesPerRun: 1024 * 1024, maxDurationMs: 10000, logger: { log() {} } });
    assert.equal(result.complete, false);
    const initial = readBuild();
    const firstCursor = cursorFor(initial);
    assert.ok(firstCursor > 0 && firstCursor < fs.statSync(file).size);

    // Simulate a fresh process: only building.json carries progress.
    delete require.cache[builderPath];
    builder = require(builderPath);
    let previousCursor = firstCursor;
    for (let pass = 0; pass < 40 && !result.complete; pass++) {
      result = await builder.buildOrLoadReferenceIndex({ dataDir, workspaceId,
        maxBytesPerRun: 1024 * 1024, maxDurationMs: 10000, logger: { log() {} } });
      if (!result.complete) {
        const persisted = readBuild();
        assert.equal(persisted.generation, initial.generation);
        assert.ok(cursorFor(persisted) > previousCursor, "checkpoint must advance, not restart");
        previousCursor = cursorFor(persisted);
      }
    }
    assert.equal(result.complete, true);
    assert.ok(result.refs.has(`identity:${owner}/${hash}`));
    const shared = await inventariarReferenciasVivas({ dataDir, workspaceId,
      referenceOwnerId: owner, completeIndex: result, coveredSharedQueues: result.coveredSharedQueues });
    assert.equal(shared.complete, true);
    assert.ok(shared.refs.has(hash));
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("obsolete complete index cannot discard a new checkpoint or authorize incomplete shared coverage", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-old-schema-resume-"));
  try {
    const workspaceId = "fixture_peer", owner = "fixture_owner";
    const directory = path.join(dataDir, "clientes", workspaceId);
    fs.mkdirSync(directory, { recursive: true });
    const hash = "e".repeat(64);
    fs.writeFileSync(path.join(directory, "social-agendamentos.json"), JSON.stringify(Array.from({ length: 17000 }, () => ({
      imagem: `clientes/${owner}/renderizados/${hash}.png`, texto: "x".repeat(1024)
    }))));
    const builder = require("../modules/engine/auto-clean/gc-reference-index-builder");
    const indexDirectory = builder.indexDir(dataDir, workspaceId);
    fs.mkdirSync(indexDirectory, { recursive: true });
    fs.writeFileSync(path.join(indexDirectory, builder.CURRENT_FILE), JSON.stringify({
      schemaVersion: 7, status: "complete", workspaceId, refs: {}
    }));
    const options = { dataDir, workspaceId, maxBytesPerRun: 1024 * 1024,
      maxDurationMs: 10000, logger: { log() {} } };
    let result = await builder.buildOrLoadReferenceIndex(options);
    assert.equal(result.complete, false);
    const buildingPath = path.join(indexDirectory, builder.BUILDING_FILE);
    const first = JSON.parse(fs.readFileSync(buildingPath, "utf8"));
    const firstCursor = first.sourceStates["compact:social-agendamentos"].cursor;
    assert.ok(firstCursor > 0);
    assert.equal((await inventariarReferenciasVivas({ dataDir, workspaceId, referenceOwnerId: owner, completeIndex: result })).complete, false);
    result = await builder.buildOrLoadReferenceIndex(options);
    const second = JSON.parse(fs.readFileSync(buildingPath, "utf8"));
    assert.equal(second.generation, first.generation);
    assert.ok(second.sourceStates["compact:social-agendamentos"].cursor > firstCursor);
    for (let pass = 0; pass < 40 && !result.complete; pass++) result = await builder.buildOrLoadReferenceIndex(options);
    assert.equal(result.complete, true);
    assert.ok(result.refs.has(`identity:${owner}/${hash}`));
    const shared = await inventariarReferenciasVivas({ dataDir, workspaceId, referenceOwnerId: owner,
      completeIndex: result, coveredSharedQueues: result.coveredSharedQueues });
    assert.equal(shared.complete, true);
    assert.ok(shared.refs.has(hash));
    const current = JSON.parse(fs.readFileSync(path.join(indexDirectory, builder.CURRENT_FILE), "utf8"));
    assert.equal(current.schemaVersion, builder.SCHEMA_VERSION);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("malformed or foreign current index still rejects an existing checkpoint", async () => {
  for (const invalidCurrent of ["{broken", JSON.stringify({ schemaVersion: 7, status: "complete", workspaceId: "other_workspace" })]) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-corrupt-current-"));
    try {
      const workspaceId = "fixture_peer";
      const directory = path.join(dataDir, "clientes", workspaceId);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, "social-agendamentos.json"), JSON.stringify(Array.from({ length: 2000 }, () => ({ texto: "x".repeat(1024) }))));
      const builder = require("../modules/engine/auto-clean/gc-reference-index-builder");
      const indexDirectory = builder.indexDir(dataDir, workspaceId);
      const options = { dataDir, workspaceId, maxBytesPerRun: 256 * 1024, maxDurationMs: 10000, logger: { log() {} } };
      await builder.buildOrLoadReferenceIndex(options);
      const buildingPath = path.join(indexDirectory, builder.BUILDING_FILE);
      const first = JSON.parse(fs.readFileSync(buildingPath, "utf8"));
      fs.writeFileSync(path.join(indexDirectory, builder.CURRENT_FILE), invalidCurrent);
      const result = await builder.buildOrLoadReferenceIndex(options);
      const second = JSON.parse(fs.readFileSync(buildingPath, "utf8"));
      assert.notEqual(second.generation, first.generation);
      assert.equal(result.complete, false);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }
});

test("changed social snapshot resets only its checkpoint and remains fail-closed", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gc-g94-snapshot-change-"));
  try {
    const workspaceId = "fixture_peer", owner = "fixture_owner";
    const dir = path.join(dataDir, "clientes", workspaceId);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "social-agendamentos.json");
    const row = { imagem: `clientes/${owner}/renderizados/${"d".repeat(64)}.png`, texto: "x".repeat(1024) };
    fs.writeFileSync(file, JSON.stringify(Array.from({ length: 17000 }, () => row)));
    const builder = require("../modules/engine/auto-clean/gc-reference-index-builder");
    const first = await builder.buildOrLoadReferenceIndex({ dataDir, workspaceId,
      maxBytesPerRun: 1024 * 1024, maxDurationMs: 10000, logger: { log() {} } });
    const buildingPath = path.join(builder.indexDir(dataDir, workspaceId), builder.BUILDING_FILE);
    const before = JSON.parse(fs.readFileSync(buildingPath, "utf8"));
    assert.ok(before.sourceStates["compact:social-agendamentos"].cursor > 0);
    fs.appendFileSync(file, " ");
    const changed = await builder.buildOrLoadReferenceIndex({ dataDir, workspaceId,
      maxBytesPerRun: 1024 * 1024, maxDurationMs: 1, logger: { log() {} } });
    assert.equal(changed.complete, false);
    const after = JSON.parse(fs.readFileSync(buildingPath, "utf8"));
    assert.equal(after.generation, before.generation, "source change must not discard unrelated workspace progress");
    assert.equal(after.sourceStates["compact:social-agendamentos"].cursor, 0);
    const shared = await inventariarReferenciasVivas({ dataDir, workspaceId, referenceOwnerId: owner });
    assert.equal(shared.complete, false);
    assert.ok(["REFERENCE_INDEX_BUILD_TIME", "REFERENCE_INDEX_BUILD_BUDGET"].includes(changed.reasonCode));
    assert.ok(first.generation);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("missing data mount skips relay state and physical work without creating files", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gc-g94-missing-root-"));
  try {
    const dataDir = path.join(root, "not-mounted");
    let physicalCalls = 0;
    const result = await executarGcRelaySeguro({ dataDir, mediaPhysicalEnabled: true, execute: true,
      mediaDeleteEnabled: true, mediaPhysicalRunner: async () => { physicalCalls++; return {}; }, logger: { log() {} } });
    assert.equal(result.reason, "data_directory_missing");
    assert.equal(result.skipped, true);
    assert.equal(result.mediaPhysical.reason, "data_directory_missing");
    assert.equal(physicalCalls, 0);
    assert.equal(fs.existsSync(dataDir), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
