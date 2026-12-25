"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRecurringLane, createShadowLane, validateReadOnly, summarizeGc, summarizeMediaBlockers } = require("../modules/engine/auto-clean/recurring-lane");
const flush = () => new Promise(resolve => setImmediate(resolve));

test("flag OFF has no work; default validation is detached, single-flight and respects ten minutes", async () => {
  let time = 0, on = false, reads = 0, deletes = 0, release;
  const deferred = [], logs = [];
  const lane = createRecurringLane({ enabled: () => on, intervalMs: () => 600000,
    now: () => time, defer: cb => deferred.push(cb), mode: () => undefined,
    validate: async () => { reads++; await new Promise(r => { release = r; }); return {ok:true, eligible:2}; },
    execute: async () => { deletes++; }, logger: {log: (...v) => logs.push(v)} });
  assert.equal(lane(), false); on = true;
  assert.equal(lane(), true); assert.equal(reads, 0);
  deferred.shift()(); await Promise.resolve();
  time = 700000; assert.equal(lane(), false); release(); await flush();
  assert.equal(deletes, 0); assert.equal(reads, 1); assert.equal(logs.length, 1);
  assert.equal(lane(), true); deferred.shift()(); await Promise.resolve(); release(); await flush();
  time += 599999; assert.equal(lane(), false);
  time++; assert.equal(lane(), true);
});

test("execution requires exact explicit mode, revocation before callback is honored", async () => {
  let mode = "execute", deletes = 0, reads = 0;
  const deferred = [];
  const lane = createRecurringLane({enabled:()=>true, intervalMs:()=>1, now:()=>0,
    mode:()=>mode, defer:cb=>deferred.push(cb), validate:async()=>{reads++;return {ok:true};},
    execute:async()=>{deletes++;return {ok:true,removed:1};},logger:{log(){}}});
  lane(); mode = "invalid"; deferred.shift()(); await flush();
  assert.equal(deletes,0); assert.equal(reads,1);
  const executeLane = createRecurringLane({enabled:()=>true,intervalMs:()=>1,mode:()=>"execute",
    validate:async()=>{throw Error("unexpected");},execute:async()=>{deletes++;return {ok:true};},logger:{log(){}}});
  executeLane(); await flush(); await flush(); assert.equal(deletes,1);
});

test("validation uses READ ONLY, bounded statements, ROLLBACK and releases on errors", async () => {
  for (const fail of [false,true]) {
    const sql = []; let released = false;
    const client = {query:async q => {sql.push(q);return {rows:[]};},release(){released=true;}};
    const work = () => validateReadOnly({pool:{connect:async()=>client},inventory:async options=>{
      assert.equal(options.execute,false); assert.equal(options.loteLimite,32);
      assert.equal(options.amostraRapida,true);
      await options.queryEngine("SELECT 1",[]);
      if(fail)throw Error("fixture");
      return [{elegiveis:2,protegidos:3},{erro:true}];
    }});
    if(fail)await assert.rejects(work); else {
      const result = await work(); assert.equal(result.eligible,2);assert.equal(result.protected,3);
      assert.equal(result.blocked,1);assert.equal(result.removed,0);
    }
    assert.equal(sql[0],"BEGIN READ ONLY");assert.equal(sql.at(-1),"ROLLBACK");
    assert.ok(sql.some(q=>q.includes("statement_timeout")));assert.equal(released,true);
    assert.equal(sql.some(q=>/DELETE|UPDATE|INSERT|TRUNCATE/.test(q)),false);
  }
});

test("quick sample removes only the six inventory sorts; normal inventory keeps them", async () => {
  const {inventariarPostgres}=require("../modules/engine/auto-clean/auto-clean.service");
  for (const quick of [false,true]) {
    const statements=[];
    const rows=await inventariarPostgres({amostraRapida:quick,loteLimite:32,
      queryEngine:async(sql)=>{statements.push(sql);return {ok:true,resultado:{rows:[]}};}});
    assert.equal(rows.length,6);
    assert.equal(statements.length,6);
    for (const sql of statements) {
      assert.match(sql,/\bLIMIT\s+\$2\b/i);
      assert.equal(/\bORDER BY\b/i.test(sql),!quick);
      assert.doesNotMatch(sql,/\bDELETE\b|\bUPDATE\b|\bINSERT\b/i);
    }
  }
});

test("partial inventory failure is reported as failed without allowing writes", async () => {
  const queries=[];
  const client={query:async q=>{queries.push(q);return {rows:[]};},release(){}};
  const result=await validateReadOnly({pool:{connect:async()=>client},inventory:async()=>[
    {elegiveis:1,protegidos:2},{erro:true,motivoEncerramento:"query_indisponivel"}
  ]});
  assert.equal(result.ok,false);
  assert.equal(result.blocked,1);
  assert.equal(result.removed,0);
  assert.equal(queries[0],"BEGIN READ ONLY");
  assert.equal(queries.at(-1),"ROLLBACK");
});

test("GC missing/stale references remain blocked; metadata contains no workspace or paths",()=>{
  const result=summarizeGc({mediaPhysical:{scanned:500,removed:0,bytesFreed:0,dryRun:false,
    targetResults:[{referenceComplete:false,referenceReasonCode:"REFERENCE_COMPACT_SOURCE_MISSING"},
      {referenceComplete:false,referenceReasonCode:"REFERENCE_COMPACT_SOURCE_STALE"},
      {referenceComplete:false,referenceReasonCode:"private/path/token"}]}});
  assert.equal(result.blocked,3);assert.equal(result.removed,0);
  assert.equal(result.reasons.REFERENCE_UNAVAILABLE,1);
  assert.equal(JSON.stringify(result).includes("private"),false);
});

test("recurring media receipts expose bounded reasons without target identifiers or error details",async()=>{
  const mediaBlockers=summarizeMediaBlockers({targetsProcessed:4,targetResults:[
    {blocked:1,referenceReasonCode:"REFERENCE_COMPACT_SOURCE_STALE",workspace:"private-workspace"},
    {errors:1,stopReason:"MEDIA_RECOVERY_CAPACITY_EXCEEDED"},
    {blocked:1,stopReason:"/private/path"},
    {blocked:0,errors:0,stopReason:"REFERENCE_COMPACT_SOURCE_MISSING"}
  ]});
  assert.deepEqual(mediaBlockers,{REFERENCE_COMPACT_SOURCE_STALE:1,MEDIA_RECOVERY_CAPACITY_EXCEEDED:1,UNKNOWN:1});
  assert.deepEqual(summarizeMediaBlockers({targetsProcessed:0,blocked:1}),{BATCH_BLOCKED:1});
  const logs=[];
  const lane=createRecurringLane({enabled:()=>true,intervalMs:()=>1,mode:()=>"execute",
    execute:async()=>({ok:true,mediaBlockers,removed:0,physicalBytesRecovered:0}),logger:{log:(...line)=>logs.push(line)}});
  lane(); await flush(); await flush();
  assert.deepEqual(JSON.parse(logs[0][1]).mediaBlockers,mediaBlockers);
  assert.doesNotMatch(logs[0][1],/private/);
});

test("wiring admits recurring and shadow lanes without awaiting commercial cycle",()=>{
  const source=require("node:fs").readFileSync(require.resolve("../modules/engine/orchestrator.runner"),"utf8");
  assert.match(source,/agendarAutoCleanRecorrente\(\);\s*if \(autoCleanShadowAtivo\(\)\)/);
  assert.doesNotMatch(source,/await agendarAutoCleanRecorrente/);
  assert.match(source,/autoCleanShadow = agendarAutoCleanShadow/);
  assert.doesNotMatch(source,/await executarEtapaRastreada\("auto_clean_shadow"/);
});

test("orchestrator Shadow executes the existing V1 GC Relay read-only so index checkpoints recur", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  // This test exercises only Auto-Clean orchestration, not image processing.
  // The Windows sandbox does not carry the native `sharp` package, so stub
  // that optional runtime dependency while loading the existing service.
  const Module = require("node:module");
  const load = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "sharp") return () => ({ resize() { return this; }, png() { return this; }, toBuffer: async () => Buffer.alloc(0) });
    return load.call(this, request, parent, isMain);
  };
  let autoClean;
  try { autoClean = require("../modules/engine/auto-clean/auto-clean.service"); }
  finally { Module._load = load; }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-clean-shadow-relay-"));
  const keys = ["OPTIMUS_AUTO_CLEAN_MEDIA_PHYSICAL", "OPTIMUS_AUTO_CLEAN_MEDIA_EXECUTE",
    "OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE"];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, {
    OPTIMUS_AUTO_CLEAN_MEDIA_PHYSICAL: "true",
    OPTIMUS_AUTO_CLEAN_MEDIA_EXECUTE: "true",
    OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE: "approved"
  });
  try {
    let relayCalls = 0;
    const result = await autoClean.executarAutoCleanShadowSeguro({
      dataDir, incluirPostgres: false, shadowReadOnly: true, logger: { log() {} },
      gcRelay: async options => {
        relayCalls++;
        assert.equal(options.mediaPhysicalEnabled, true);
        assert.equal(options.execute, false);
        assert.equal(options.mediaDeleteEnabled, false);
        return { mediaPhysical: { blocked: 0, removed: 0, bytesFreed: 0, targetResults: [] } };
      }
    });
    assert.equal(result.ok, true);
    assert.equal(relayCalls, 1);
    assert.equal(result.aplicouMudancas, false);
    const source = fs.readFileSync(require.resolve("../modules/engine/auto-clean/auto-clean.service"), "utf8");
    assert.match(source, /run: async \(\{ signal, deadlineAt \}\) => \{[\s\S]*?executarAutoCleanShadowSeguro\(\{ signal, deadlineAt, shadowReadOnly: true \}\)/);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("shadow lane is detached, read-only, scope single-flight and globally bounded", async()=>{
  const deferred=[]; const releases=[]; const calls=[];
  const lane=createShadowLane({enabled:()=>true,maxGlobal:1,deadlineMs:()=>5000,
    defer:cb=>deferred.push(cb),run:async options=>{calls.push(options);await new Promise(r=>releases.push(r));return {ok:true};},
    logger:{log(){}}});
  assert.equal(lane({scope:"identity:a"}).accepted,true);
  assert.equal(lane({scope:"identity:a"}).reason,"scope_busy");
  assert.equal(lane({scope:"identity:b"}).reason,"global_concurrency_limit");
  assert.equal(calls.length,0);
  deferred.shift()(); await Promise.resolve(); await Promise.resolve();
  assert.equal(calls.length,1);
  assert.equal(calls[0].execute,false);
  assert.equal(calls[0].shadowReadOnly,true);
  assert.ok(calls[0].signal instanceof AbortSignal);
  releases.shift()(); await flush(); await flush();
  assert.equal(lane.status().active,0);
  assert.equal(lane({scope:"identity:b"}).accepted,true);
});

test("shadow deadline aborts cooperatively and failures never admit a destructive option", async()=>{
  const deferred=[]; const timers=[]; let observed;
  const lane=createShadowLane({enabled:()=>true,deadlineMs:()=>100,
    defer:cb=>deferred.push(cb),setTimer:cb=>{timers.push(cb);return 1;},clearTimer(){},
    run:async options=>{observed=options;await new Promise((resolve,reject)=>options.signal.addEventListener("abort",()=>reject(options.signal.reason)));},
    logger:{log(){}}});
  assert.equal(lane({scope:"global",execute:true}).accepted,true);
  deferred.shift()(); await Promise.resolve(); await Promise.resolve();
  assert.equal(observed.execute,false);
  timers.shift()(); await flush(); await flush();
  assert.equal(lane.status().active,0);
});

test("100k disabled admissions have bounded local CPU cost",()=>{
  const lane=createRecurringLane({enabled:()=>false});const start=performance.now();
  for(let i=0;i<100000;i++)assert.equal(lane(),false);
  const durationMs=performance.now()-start;
  console.log(JSON.stringify({benchmark:"disabled_admission_100k",durationMs}));
  assert.ok(durationMs<1000);
});
