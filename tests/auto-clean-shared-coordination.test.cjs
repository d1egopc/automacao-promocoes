"use strict";
const test=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const {buildOrLoadReferenceIndex,indexDir,BUILDING_FILE,INDEX_MAX_AGE_MS}=require("../modules/engine/auto-clean/gc-reference-index-builder");
const {createReferenceWarmup}=require("../modules/engine/auto-clean/gc-reference-warmup");
const {inventariarReferenciasVivas}=require("../modules/engine/auto-clean/gc-reference-index");
const silent={log(){}};
function fixture() {
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),"gc-coordination-")), owner="owner", hash="d".repeat(64);
 for(const id of ["a","b","peer"]) {
  const dir=path.join(dataDir,"clientes",id);fs.mkdirSync(dir,{recursive:true});
  const row={imagem:`clientes/${owner}/renderizados/${hash}.png`,texto:"x".repeat(1024)};
  fs.writeFileSync(path.join(dir,"social-agendamentos.json"),JSON.stringify(Array.from({length:2500},()=>row)));
 }
 return {dataDir,owner,hash};
}
test("round robin builds all peers before TTL and preserves shared references",async()=>{
 const f=fixture();let now=1800000000000;const seen=new Set();let blocked=0;
 try{
  let expired;
  for(let n=0;n<10 && !expired?.complete;n++) expired=await buildOrLoadReferenceIndex({dataDir:f.dataDir,workspaceId:"a",nowMs:now-INDEX_MAX_AGE_MS-1,maxBytesPerRun:512*1024,maxDurationMs:10000,logger:silent});
  assert.equal(expired.complete,true);
  const lane=createReferenceWarmup({dataDir:f.dataDir,enabled:()=>true,loadGuard:()=>true,logger:silent,
   builder:async o=>{seen.add(o.workspaceId);const v=await buildOrLoadReferenceIndex({...o,nowMs:now,maxBytesPerRun:512*1024,maxDurationMs:10000});if(!v.complete)blocked++;return v;}});
  for(let n=0;n<24;n++){await lane.tick();now+=15000;}
  assert.deepEqual([...seen].sort(),["a","b","peer"]);assert.ok(blocked>0);
  for(const workspaceId of seen){const r=await buildOrLoadReferenceIndex({dataDir:f.dataDir,workspaceId,nowMs:now,maxBytesPerRun:512*1024,maxDurationMs:10000,logger:silent});
   assert.equal(r.complete,true);assert.ok(r.refs.has(`identity:${f.owner}/${f.hash}`));
   const shared=await inventariarReferenciasVivas({dataDir:f.dataDir,workspaceId,referenceOwnerId:f.owner,completeIndex:r,nowMs:now});
   assert.equal(shared.complete,true);assert.ok(shared.refs.has(f.hash));}
  assert.ok(now-1800000000000<INDEX_MAX_AGE_MS);
 }finally{fs.rmSync(f.dataDir,{recursive:true,force:true});}
});
test("overlapping writers fail closed and release after failure",async()=>{
 const f=fixture(), args={dataDir:f.dataDir,workspaceId:"a",maxBytesPerRun:512*1024,maxDurationMs:10000,logger:silent};
 try{
  const [a,b]=await Promise.all([buildOrLoadReferenceIndex(args),buildOrLoadReferenceIndex(args)]);
  assert.equal([a,b].filter(x=>x.reasonCode==="REFERENCE_INDEX_LOCK_BUSY").length,1);
  const before=JSON.parse(fs.readFileSync(path.join(indexDir(f.dataDir,"a"),BUILDING_FILE)));
  const bad=Object.create(fs.promises);bad.writeFile=async()=>{throw Error("simulated interruption")};
  await assert.rejects(buildOrLoadReferenceIndex({...args,fsApi:bad}));
  const after=await buildOrLoadReferenceIndex(args);assert.equal(after.complete,false);
  const state=JSON.parse(fs.readFileSync(path.join(indexDir(f.dataDir,"a"),BUILDING_FILE)));
  assert.ok(state.sourceStates["compact:social-agendamentos"].cursor>before.sourceStates["compact:social-agendamentos"].cursor);
 }finally{fs.rmSync(f.dataDir,{recursive:true,force:true});}
});

test("Linux writer death releases kernel lock for another process",{skip:process.platform!=="linux"},async()=>{
 const cp=require("node:child_process"), lock=require("../modules/engine/auto-clean/gc-reference-lock");
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"gc-lock-process-")), file=path.join(dir,"lock");
 const modulePath=require.resolve("../modules/engine/auto-clean/gc-reference-lock");
 const child=cp.spawn(process.execPath,["-e",`require(${JSON.stringify(modulePath)}).acquire(${JSON.stringify(file)}).then(r=>{if(!r)process.exit(2);console.log('READY');setInterval(()=>{},1000)})`],{stdio:["ignore","pipe","pipe"]});
 try{
  await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error("holder timeout")),5000);child.stdout.once("data",()=>{clearTimeout(t);resolve()});child.once("exit",()=>reject(Error("holder failed")));});
  assert.equal(await lock.acquire(file),null);
  child.kill("SIGKILL"); await new Promise(resolve=>child.once("exit",resolve));
  let release=null;for(let i=0;i<50&&!release;i++){release=await lock.acquire(file);if(!release)await new Promise(r=>setTimeout(r,20));}
  assert.equal(typeof release,"function");await release();
 }finally{child.kill("SIGKILL");fs.rmSync(dir,{recursive:true,force:true});}
});

test("shared budget records bytes and time separately while retaining the gate",async()=>{
 const {loadReferences}=require("../modules/engine/auto-clean/gc-media-physical.service");
 const f=fixture(), events=[], realNow=Date.now;
 const target={kind:"identity",workspace:"a"};
 const opts={dataDir:f.dataDir,fsApi:fs.promises,execute:true,logger:{log:(k,v)=>events.push([k,JSON.parse(v)])},
   referenceIndexBuilder:async o=>({complete:true,workspaceId:o.workspaceId,refs:new Map(),bytesProcessed:16*1024*1024,sourceSnapshot:[]})};
 try {
  let r=await loadReferences(target,opts);assert.equal(r.complete,false);assert.equal(r.reasonCode,"GC_MAGALU_SHARED_REFERENCE_BUDGET");assert.equal(events.at(-1)[1].kind,"bytes");
  events.length=0;let calls=0;Date.now=()=>calls++===0?0:2000;
  r=await loadReferences(target,{...opts,referenceIndexBuilder:async o=>({complete:true,workspaceId:o.workspaceId,refs:new Map(),bytesProcessed:0,sourceSnapshot:[]})});
  assert.equal(r.complete,false);assert.equal(r.reasonCode,"GC_MAGALU_SHARED_REFERENCE_BUDGET");assert.equal(events.at(-1)[1].kind,"time");
 }finally{Date.now=realNow;fs.rmSync(f.dataDir,{recursive:true,force:true});}
});

test("missing data root fails closed without creating a mount directory",async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"gc-missing-mount-")), dataDir=path.join(root,"absent");
 try { const r=await buildOrLoadReferenceIndex({dataDir,workspaceId:"fixture",logger:silent});
  assert.equal(r.complete,false);assert.equal(r.reasonCode,"REFERENCE_INDEX_LOCK_UNAVAILABLE");assert.equal(fs.existsSync(dataDir),false);
 } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test("flag desligada reconhece não em UTF-8",()=>{
 const {flagDesligada}=require("../modules/engine/auto-clean/auto-clean.service");
 assert.equal(flagDesligada("não"),true);
});
