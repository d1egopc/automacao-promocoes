"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {buildOrLoadReferenceIndex, INDEX_MAX_AGE_MS} = require("../modules/engine/auto-clean/gc-reference-index-builder");

test("expired index with unchanged large source requires a new bounded build", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-clean-expiry-evidence-"));
  try {
    const workspaceId = "fixture_peer", owner = "fixture_owner";
    const directory = path.join(dataDir, "clientes", workspaceId);
    fs.mkdirSync(directory, {recursive:true});
    const hash = "a".repeat(64);
    const row = {imagem:`clientes/${owner}/renderizados/${hash}.png`, texto:"x".repeat(1024)};
    fs.writeFileSync(path.join(directory, "social-agendamentos.json"), JSON.stringify(Array.from({length:5000}, () => row)));
    const args = {dataDir, workspaceId, nowMs:1800000000000, maxBytesPerRun:1024*1024, maxDurationMs:10000, logger:{log(){}}};
    let result;
    for (let n=0; n<12 && !result?.complete; n++) result=await buildOrLoadReferenceIndex(args);
    assert.equal(result.complete,true);
    assert.ok(result.refs.has(`identity:${owner}/${hash}`));
    const stale = await buildOrLoadReferenceIndex({...args, nowMs:args.nowMs + INDEX_MAX_AGE_MS + 1});
    assert.equal(stale.complete,false);
    assert.equal(stale.reasonCode,"REFERENCE_INDEX_BUILD_BUDGET");
    assert.equal(stale.refs.size,0);
    assert.ok(stale.nextCursor>0);
  } finally { fs.rmSync(dataDir,{recursive:true,force:true}); }
});
