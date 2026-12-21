"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { runMediaPhysical, runMediaPhysicalBatch, RETENTION_MS, OBSERVATION_DELAY_MS } =
  require("../modules/engine/auto-clean/gc-media-physical.service");
const { HOLD_MS } = require("../modules/engine/auto-clean/gc-media-quarantine");
const { loadReferences } = require("../modules/engine/auto-clean/gc-media-physical.service");
const { chavesFonteMagaluEmValor } = require("../modules/engine/auto-clean/gc-reference-index");
const { coletarArquivosElegiveisAutoClean } = require("../modules/engine/auto-clean/auto-clean.service");

const now = Date.parse("2026-10-30T12:00:00Z");
const old = new Date(now - RETENTION_MS - 1000);

test("Magalu shared: bounded PostgreSQL reader rejects incomplete results without exposing payloads", async()=>{
  const {referenciasMagaluWorkerPostgres}=require('../modules/engine/auto-clean/gc-social-reference-index');
  const url='https://a-static.mlcdn.com.br/fixture.jpg';
  for(const [rows,complete]of [
    [[{urls:[url],too_large:false}],true],
    [[{urls:[],too_large:false}],false],
    [[{urls:[url],too_large:true}],false],
    [[{urls:Array(17).fill(url),too_large:false}],false],
    [Array(201).fill({urls:[url],too_large:false}),false],
    [[{urls:['https://evil.test/fixture.jpg'],too_large:false}],false]
  ]){
    const commands=[];
    const pool={connect:async()=>({query:async(sql)=>{const text=typeof sql==='string'?sql:sql.text;commands.push(text);return {rows:text.startsWith('WITH')?rows:[]};},release(){}})};
    const result=await referenciasMagaluWorkerPostgres({pool});assert.equal(result.complete,complete);
    if(rows.length>200)assert.equal(result.reasonCode,"GC_MAGALU_SHARED_REFERENCE_BUDGET");
    assert.equal(commands[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    assert(commands.some(s=>s==='ROLLBACK'));assert(!JSON.stringify(result).includes(url));
  }
  assert.equal((await referenciasMagaluWorkerPostgres({pool:{connect:async()=>{throw Error('sensitive fixture error')}}})).complete,false);
});

test("Magalu shared: bounded admission needs no deletion release", () => {
  const {verificarCapacidade}=require('../modules/local-worker/magalu-image-bytes');
  const {MAX_BYTES,MAX_FILES}=require('../modules/engine/auto-clean/gc-media-quarantine');
  function io({count=0,size=1,free=2*MAX_BYTES}={}){
    let n=0;return {existsSync:()=>true,lstatSync:()=>({isFile:()=>true,isSymbolicLink:()=>false,size}),
      statfsSync:()=>({bavail:free,bsize:1}),opendirSync:()=>({readSync:()=>n++<count?{name:'fixture.png'}:null,closeSync(){}})};
  }
  assert.deepEqual(verificarCapacidade('/fixture/renderizados/new.png',8,io()),{files:0,bytes:0});
  assert.throws(()=>verificarCapacidade('/fixture/renderizados/new.png',8,io({count:MAX_FILES})),/storage_limite/);
  assert.throws(()=>verificarCapacidade('/fixture/renderizados/new.png',8,io({count:1,size:MAX_BYTES})),/storage_limite/);
  assert.throws(()=>verificarCapacidade('/fixture/renderizados/new.png',8,io({free:MAX_BYTES})),/storage_sem_reserva/);
});

test("Magalu shared: Worker source references are inventoried but never deleted by existing releases", async()=>{
  const {hashRenderEmValor}=require('../modules/engine/auto-clean/gc-reference-index');
  const {deleteEnabled}=require('../modules/engine/auto-clean/gc-media-physical.service');
  const hash='a'.repeat(64), target={id:'worker-source:user_safe',kind:'worker-source',workspace:'user_safe'};
  assert.deepEqual(hashRenderEmValor(`/clientes/user_safe/worker-fontes/${hash}.png`,'user_safe'),[hash]);
  assert.deepEqual(hashRenderEmValor(`/clientes/other/worker-fontes/${hash}.png`,'user_safe'),[]);
  assert.equal(deleteEnabled({execute:true,mediaDeleteEnabled:true},target),false);
  const f=setup(),prev=process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;
  process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS='user_safe';
  try {
    const dir=path.join(path.dirname(f.dir),'worker-fontes');fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,`${hash}.png`),'fixture');
    const result=await runMediaPhysical({dataDir:f.dataDir,targetId:target.id,nowMs:now,
      referenceLoader:async()=>({complete:true,refs:new Map([[hash,new Set(['other_workspace'])]])})});
    assert.equal(result.target,target.id);assert.equal(result.referenced,1);assert.equal(result.removed,0);
    assert(fs.existsSync(path.join(dir,`${hash}.png`)));
  } finally { if(prev===undefined)delete process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;else process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS=prev;fs.rmSync(f.dataDir,{recursive:true,force:true}); }
});

test("Magalu shared: other workspace, official URL, legacy reference and incomplete DB", async () => {
  const f=setup(), previous=process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;
  process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS='user_safe';
  const url='https://a-static.mlcdn.com.br/280x210/fixture/magazineluiza/234587800/test.jpg';
  const key=chavesFonteMagaluEmValor(url)[0];
  const consumer=path.join(f.dataDir,'clientes','other_workspace');fs.mkdirSync(consumer,{recursive:true});
  fs.writeFileSync(path.join(consumer,'manual_achados_v2.json'),JSON.stringify([{id:'fixture',imagem:url}]));
  const base=new Map([['b'.repeat(64),new Set(['legacy'])]]);
  const opts={dataDir:f.dataDir,nowMs:now,fsApi:fs.promises,referenceIndexBuilder:async()=>({complete:true,refs:base}),
    magaluReferenceProvider:async()=>({complete:true,refs:new Set(['c'.repeat(64)])})};
  try {
    let r=await loadReferences({id:'identity:user_safe',kind:'identity',workspace:'user_safe'},opts);
    assert.equal(r.complete,true);assert(r.refs.has(key));assert(r.refs.has('b'.repeat(64)));assert(r.refs.has('c'.repeat(64)));
    assert.equal(base.size,1,'legacy index must not be mutated');
    r=await loadReferences({id:'identity:user_safe',kind:'identity',workspace:'user_safe'}, {...opts,magaluReferenceProvider:async()=>({complete:false})});
    assert.equal(r.complete,false);
    const untouched=await loadReferences({kind:'identity',workspace:'unrelated'}, {...opts,magaluReferenceProvider:async()=>{throw Error('must not query')}});
    assert.equal(untouched.refs,base,'unrelated owners retain their existing behavior');
    fs.writeFileSync(path.join(consumer,'manual_achados_v2.json'),'{invalid');
    r=await loadReferences({kind:'identity',workspace:'user_safe'},opts);assert.equal(r.complete,false);
  } finally {
    if(previous===undefined)delete process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;else process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS=previous;
    fs.rmSync(f.dataDir,{recursive:true,force:true});
  }
});

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-clean-scoped-media-"));
  const workspace = "user_safe";
  const dir = path.join(dataDir, "identidade-visual-ofertas", "clientes", workspace, "renderizados");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, "clientes", workspace), { recursive: true });
  const name = `${"a".repeat(64)}.png`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.from("recovery fixture"));
  fs.utimesSync(file, old, old);
  return { dataDir, dir, file, name, target: `identity:${workspace}` };
}

test("identity deletion requires complete peer references even outside the Magalu Worker scope", async () => {
  const f = setup();
  const peer = path.join(f.dataDir, "clientes", "peer_workspace");
  const source = path.join(peer, "manual_achados_v2.json");
  fs.mkdirSync(peer);
  fs.writeFileSync(source, JSON.stringify([{
    imagem: `https://example.test/clientes/user_safe/renderizados/${f.name}`
  }]));
  const target = { id: f.target, kind: "identity", workspace: "user_safe" };
  const options = {
    dataDir: f.dataDir, nowMs: now, fsApi: fs.promises, execute: true,
    referenceIndexBuilder: async () => ({ complete: true, refs: new Map() })
  };
  try {
    const live = await loadReferences(target, options);
    assert.equal(live.complete, true);
    assert.ok(live.refs.has(f.name.slice(0, -4)));
    fs.writeFileSync(source, "{invalid");
    assert.equal((await loadReferences(target, options)).complete, false);
  } finally {
    fs.rmSync(f.dataDir, { recursive: true, force: true });
  }
});

async function withScoped(f) {
  const oldRelease = process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_RELEASE;
  const oldScopes = process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES;
  const oldGlobal = process.env.OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE;
  const oldUnlink = process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_UNLINK_RELEASE;
  const oldUnlinkScopes = process.env.OPTIMUS_AUTO_CLEAN_MEDIA_UNLINK_SCOPES;
  process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_RELEASE = "approved";
  process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES = "identity:user_safe";
  delete process.env.OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE;
  delete process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_UNLINK_RELEASE;
  delete process.env.OPTIMUS_AUTO_CLEAN_MEDIA_UNLINK_SCOPES;
  try { await f(); } finally {
    for (const [key, value] of [["OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_RELEASE", oldRelease],
      ["OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES", oldScopes],
      ["OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE", oldGlobal],
      ["OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_UNLINK_RELEASE", oldUnlink],
      ["OPTIMUS_AUTO_CLEAN_MEDIA_UNLINK_SCOPES", oldUnlinkScopes]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test("scoped identity stages and restores, while unlink needs a separate exact release", async () => {
  const f = setup();
  try { await withScoped(async () => {
    let refs = new Map();
    const options = { dataDir: f.dataDir, targetId: f.target, maxScan: 10, execute: true,
      referenceLoader: async () => ({ complete: true, refs, generation: "fixture" }) };
    const first = await runMediaPhysical({ ...options, nowMs: now });
    assert.equal(first.removed, 0);
    const staged = await runMediaPhysical({ ...options, nowMs: now + OBSERVATION_DELAY_MS + 1 });
    assert.equal(staged.quarantined, 1);
    assert.equal(staged.bytesFreed, 0);
    assert.equal(fs.existsSync(f.file), false);
    const recovery = path.join(f.dataDir, ".auto-clean-media-quarantine", "identity", "user_safe");
    assert.equal(fs.readFileSync(path.join(recovery, `${f.name}.bin`), "utf8"), "recovery fixture");
    assert.equal(coletarArquivosElegiveisAutoClean({ dataDir: f.dataDir,
      agoraMs: now + HOLD_MS + 10 }).some(item => item.caminho.startsWith(recovery)), false,
    "o limpador genérico não pode remover a recuperação");
    if (process.platform !== "win32")
      assert.equal(fs.statSync(path.join(recovery, `${f.name}.json`)).mode & 0o077, 0);
    refs = new Map([["a".repeat(64), new Set(["fila"])]]);
    const restored = await runMediaPhysical({ ...options, nowMs: now + OBSERVATION_DELAY_MS + 2 });
    assert.equal(restored.restored, 1);
    assert.equal(fs.readFileSync(f.file, "utf8"), "recovery fixture");
    refs = new Map();
    await runMediaPhysical({ ...options, nowMs: now + OBSERVATION_DELAY_MS + 3 });
    await runMediaPhysical({ ...options, nowMs: now + 2 * OBSERVATION_DELAY_MS + 4 });
    const stillHeld = await runMediaPhysical({ ...options,
      nowMs: now + 2 * OBSERVATION_DELAY_MS + HOLD_MS + 5 });
    assert.equal(stillHeld.removed, 0);
    assert.equal(stillHeld.bytesFreed, 0);
    assert.equal(fs.existsSync(path.join(recovery, `${f.name}.bin`)), true,
      "quarantine authorization alone never unlinks an expired payload");
    process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_UNLINK_RELEASE = "approved";
    process.env.OPTIMUS_AUTO_CLEAN_MEDIA_UNLINK_SCOPES = f.target;
    const purged = await runMediaPhysical({ ...options,
      nowMs: now + 2 * OBSERVATION_DELAY_MS + HOLD_MS + 6 });
    assert.equal(purged.removed, 1);
    assert.equal(purged.bytesFreed, Buffer.byteLength("recovery fixture"));
    assert.equal(fs.existsSync(path.join(recovery, `${f.name}.bin`)), false);
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("no scoped authorization or incomplete references never removes media", async () => {
  const f = setup();
  try { await withScoped(async () => {
    process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES = "identity:user_other";
    const blocked = await runMediaPhysical({ dataDir: f.dataDir, targetId: f.target,
      nowMs: now, execute: true, referenceLoader: async () => ({ complete: true, refs: new Map() }) });
    assert.equal(blocked.dryRun, true);
    process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES = f.target;
    const missing = await runMediaPhysical({ dataDir: f.dataDir, targetId: f.target,
      nowMs: now + OBSERVATION_DELAY_MS + 1, execute: true,
      referenceLoader: async () => ({ complete: false, refs: new Map() }) });
    assert.equal(missing.removed, 0);
    assert.equal(missing.quarantined, 0);
    assert.equal(fs.existsSync(f.file), true);
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("batch scans only released workspaces and rejects an empty scope", async () => {
  const f = setup();
  try { await withScoped(async () => {
    const loaded = [];
    const onlySafe = await runMediaPhysicalBatch({ dataDir: f.dataDir, nowMs: now, execute: true,
      referenceLoader: async target => { loaded.push(target.id); return { complete: true, refs: new Map() }; } });
    assert.deepEqual(loaded, [f.target]);
    assert.deepEqual(onlySafe.targets, [f.target]);
    process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES = "identity:user_other";
    const empty = await runMediaPhysicalBatch({ dataDir: f.dataDir, nowMs: now + 1, execute: true });
    assert.equal(empty.errors, 1);
    assert.equal(empty.stopReason, "no_scoped_targets_verified");
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("wildcard scope never grants physical authorization", async () => {
  const f = setup();
  const newWorkspace = "user_new";
  const newDir = path.join(f.dataDir, "identidade-visual-ofertas", "clientes", newWorkspace, "renderizados");
  fs.mkdirSync(newDir, { recursive: true });
  const newName = `${"b".repeat(64)}.png`;
  const newFile = path.join(newDir, newName);
  fs.writeFileSync(newFile, Buffer.from("new workspace fixture"));
  fs.utimesSync(newFile, old, old);
  try { await withScoped(async () => {
    process.env.OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES = "identity:*";
    const loaded = [];
    const result = await runMediaPhysicalBatch({ dataDir: f.dataDir,
      nowMs: now + OBSERVATION_DELAY_MS + 1, execute: true,
      referenceLoader: async target => {
        loaded.push(target.id);
        return { complete: true, refs: new Map() };
      } });
    assert.deepEqual(loaded, []);
    assert.equal(result.quarantined, 0);
    assert.equal(result.errors, 1);
    assert.equal(result.stopReason, "no_scoped_targets_verified");
    assert.equal(fs.existsSync(f.file), true);
    assert.equal(fs.existsSync(newFile), true);
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("scoped quarantine requires a coherent completed census", async () => {
  const f = setup();
  const otherName = `${"b".repeat(64)}.png`;
  const otherFile = path.join(f.dir, otherName);
  fs.writeFileSync(otherFile, Buffer.from("second census fixture"));
  fs.utimesSync(otherFile, old, old);
  const stat = fs.statSync(f.file);
  const candidateId = `${f.target}/${f.name}`;
  const fingerprint = `${Number(stat.dev || 0)}:${Number(stat.ino || 0)}:${Number(stat.size || 0)}:${Math.trunc(Number(stat.mtimeMs || 0))}`;
  fs.writeFileSync(path.join(f.dataDir, "auto-clean-media-physical-state.json"), JSON.stringify({
    version: 2, lastTarget: "", cursors: {}, cursorNames: {},
    candidates: { [candidateId]: { firstSeenAt: now - OBSERVATION_DELAY_MS - 1,
      fingerprint, size: stat.size } }, lastObservedAt: {}, census: {}
  }));
  try { await withScoped(async () => {
    const result = await runMediaPhysical({ dataDir: f.dataDir, targetId: f.target,
      nowMs: now, maxScan: 1, execute: true,
      referenceLoader: async () => ({ complete: true, refs: new Map(), generation: "ready" }) });
    assert.equal(result.quarantined, 0);
    assert.equal(result.stopReason, "media_census_incomplete");
    assert.equal(result.blocked, 1);
    assert.equal(fs.existsSync(f.file), true);
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("unexpected quarantine content blocks without deleting either file", async () => {
  const f = setup();
  try { await withScoped(async () => {
    const recovery = path.join(f.dataDir, ".auto-clean-media-quarantine", "identity", "user_safe");
    fs.mkdirSync(recovery, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") fs.chmodSync(recovery, 0o700);
    const protectedFile = path.join(recovery, "protected-backup.dump");
    fs.writeFileSync(protectedFile, "protected");
    await runMediaPhysical({ dataDir: f.dataDir, targetId: f.target, nowMs: now, execute: true,
      referenceLoader: async () => ({ complete: true, refs: new Map() }) });
    const result = await runMediaPhysical({ dataDir: f.dataDir, targetId: f.target,
      nowMs: now + OBSERVATION_DELAY_MS + 1, execute: true,
      referenceLoader: async () => ({ complete: true, refs: new Map() }) });
    assert.equal(result.quarantined, 0);
    assert.equal(result.removed, 0);
    assert.equal(result.stopReason, "MEDIA_RECOVERY_UNKNOWN_FILE");
    assert.equal(fs.readFileSync(protectedFile, "utf8"), "protected");
    assert.equal(fs.existsSync(f.file), true);
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("missing quarantine payload never treats an expired manifest as proof of safe deletion", async () => {
  const f = setup();
  try { await withScoped(async () => {
    const options = { dataDir: f.dataDir, targetId: f.target, execute: true,
      referenceLoader: async () => ({ complete: true, refs: new Map() }) };
    await runMediaPhysical({ ...options, nowMs: now });
    await runMediaPhysical({ ...options, nowMs: now + OBSERVATION_DELAY_MS + 1 });
    const recovery = path.join(f.dataDir, ".auto-clean-media-quarantine", "identity", "user_safe");
    const manifest = path.join(recovery, `${f.name}.json`);
    fs.unlinkSync(path.join(recovery, `${f.name}.bin`));
    const result = await runMediaPhysical({ ...options,
      nowMs: now + OBSERVATION_DELAY_MS + HOLD_MS + 2 });
    assert.equal(result.stopReason, "MEDIA_RECOVERY_INCOMPLETE");
    assert.equal(result.removed, 0);
    assert.equal(fs.existsSync(manifest), true);
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("world-readable quarantine refuses scoped media cleanup", async t => {
  if (process.platform === "win32") { t.skip("POSIX permissions only"); return; }
  const f = setup();
  try { await withScoped(async () => {
    const recovery = path.join(f.dataDir, ".auto-clean-media-quarantine", "identity", "user_safe");
    fs.mkdirSync(recovery, { recursive: true, mode: 0o700 });
    fs.chmodSync(recovery, 0o755);
    const result = await runMediaPhysical({ dataDir: f.dataDir, targetId: f.target,
      nowMs: now, execute: true,
      referenceLoader: async () => ({ complete: true, refs: new Map() }) });
    assert.equal(result.stopReason, "MEDIA_RECOVERY_PATH_UNSAFE");
    assert.equal(result.removed, 0);
    assert.equal(fs.existsSync(f.file), true);
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});

test("symlink target directory is rejected before reference lookup or mutation", async t => {
  const f = setup();
  try { await withScoped(async () => {
    const outside = path.join(f.dataDir, "outside");
    fs.mkdirSync(outside);
    fs.rmSync(f.dir, { recursive: true });
    try { fs.symlinkSync(outside, f.dir, "dir"); }
    catch (error) { if (process.platform === "win32") { t.skip("Windows symlink privilege unavailable"); return; } throw error; }
    const result = await runMediaPhysical({ dataDir: f.dataDir, targetId: f.target,
      nowMs: now, execute: true, referenceLoader: async () => { throw Error("must not read"); } });
    assert.equal(result.removed, 0);
    assert.equal(result.quarantined, 0);
    assert.equal(result.stopReason, "media_target_directory_unsafe");
  }); } finally { fs.rmSync(f.dataDir, { recursive: true, force: true }); }
});
