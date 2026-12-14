const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const deployment=require('../ops/maintenance/deployment.cjs');
const realGates=require('../ops/maintenance/universal-gates.cjs');
const epoch='2026-10-11T15:46:51.460Z';
const artifact=c=>({digest:'sha256:'+c.repeat(64),imageId:'sha256:'+c.repeat(64),ref:'sha256:'+c.repeat(64)});
const base=artifact('a'),candidate=artifact('b');
const release={id:'auto-fixture',baseSha:'a'.repeat(40),sourceSha:'b'.repeat(40),base,candidate};
const targetLog={Type:'json-file',Config:{'max-size':'128m','max-file':'32'}};
const modelLog={driver:'json-file',options:{'max-size':'128m','max-file':'32'}};

function fixture({candidateFails=false,postOpenFails=false,drainFails=false,upFails=false,releaseFails=false,unauthorizedDelta=false,noContinuity=false,noReplace=false,wrongReplace=false}={}){
 const dir='/fixture',compose=dir+'/compose.yml',override=dir+'/backend-release.yml';
 const files={[compose]:'services: fixture\n',[override]:'services:\n  backend:\n    image: '+base.ref+'\n',[dir+'/fence']:'fixture'};
 const flags={UNIVERSAL_PRESSURE_MODE:'active',SOLENOID_UNIVERSAL_MODE:'active',DEMAND_SCHEDULER_UNIVERSAL_MODE:null};
 const env=['UNIVERSAL_PRESSURE_MODE=active','SOLENOID_UNIVERSAL_MODE=active','KEEP=value'];
 let app={Id:'app',Name:'/optimus-backend',Image:base.imageId,RestartCount:0,State:{Running:true,OOMKilled:false},
  Config:{Image:base.ref,Hostname:'fixture',Env:env,Labels:{'com.docker.compose.project.config_files':compose+','+override,'com.docker.compose.config-hash':'fixture-hash','com.docker.compose.service':'backend','com.docker.compose.container-number':'1',...(!noReplace?{'com.docker.compose.replace':wrongReplace?'outro-container':'optimus-backend'}:{})}},
  HostConfig:{LogConfig:{Type:'json-file',Config:{}},Memory:123},Mounts:[{Destination:'/data',Source:'/fixture-data'}]};
 const db={Id:'db',State:{Running:true,Health:{Status:'healthy'}}};
 let fence={ok:true,state:'OPEN',epoch,fenceEpoch:epoch,generation:72,claimed:0,sendStarted:0};
 let changed=[];
 const read=file=>{if(!(file in files))throw Error('unknown fixture path '+file);return files[file]};
 const model=raw=>({services:{backend:{image:raw.match(/^    image: (.+)$/m)[1],pull_policy:'never',environment:{UNIVERSAL_PRESSURE_MODE:'active',SOLENOID_UNIVERSAL_MODE:'active',KEEP:unauthorizedDelta&&raw.includes('    logging:')?'changed':'value'},...(raw.includes('    logging:')?{logging:structuredClone(modelLog)}:{})},postgres:{image:'db'}}});
 const fakefs={readFileSync(file,encoding){const value=read(file);return encoding?value:Buffer.from(value)},writeFileSync(file,data){files[file]=String(data)}};
 const sha=x=>deployment.hash(Buffer.from(x));
 const before=()=>({envFile:'/fixture/env',envHash:'1'.repeat(64),nextEnvHash:'1'.repeat(64),protectedEnvHash:'2'.repeat(64),
  modelHash:realGates.protectedModel(model(read(override)),true,realGates.KEYS),appHash:realGates.protectedApp(app,true,realGates.KEYS),postgresId:'db',
  composeHashes:{[compose]:sha(read(compose)),[override]:sha(read(override).replace(/^    image:[^\n]*$/gm,'    image: <approved-image>'))},
  envIdentity:{uid:0,gid:0,mode:384},flags});
 const fakeg={...realGates,rootSnapshot(current){return {root:{before:current.before}}}};
 function spawn(exe,args,opts={}){
  if(exe==='/usr/bin/curl')return {status:(candidateFails||postOpenFails&&fence.state==='OPEN')&&app.Image===candidate.imageId?28:0,stdout:'200'};
  if(args[0]==='ps')return {status:0,stdout:'app'};
  if(args[0]==='inspect')return {status:0,stdout:JSON.stringify([args[1]==='db'?db:app])};
  if(args[0]==='image')return {status:0,stdout:JSON.stringify([{Id:args.at(-1)}])};
  if(args[0]==='run'){
   const input=JSON.parse(opts.input),action=input.action;
   if(action==='version')return {status:0,stdout:'OP_MAINTENANCE_RESULT '+JSON.stringify({protocol:1})};
   if(action==='drain'){
    if(drainFails)throw Error('fixture interruption before drain');
    fence={...fence,state:'DRAINING',owner:'maintenance:'+input.operation,generation:input.generation+1};
   }
   if(action==='confirm')fence={...fence,state:'DRAINED'};
   if(action==='release'){
    if(releaseFails){releaseFails=false;throw Error('fixture release interrupted');}
    fence={...fence,state:'OPEN'};
   }
   return {status:0,stdout:'OP_MAINTENANCE_RESULT '+JSON.stringify(fence)};
  }
  if(args[0]==='compose'){
   if(args.includes('--hash'))return {status:0,stdout:'backend fixture-hash'};
   if(args.includes('config'))return {status:0,stdout:JSON.stringify(model(args.includes('-')?opts.input:read(override)))};
   if(args.includes('up')){if(upFails){upFails=false;return {status:1,stdout:''};}const next=model(read(override)).services.backend;app={...app,Image:next.image,Config:{...app.Config,Image:next.image},HostConfig:{...app.HostConfig,LogConfig:next.logging?structuredClone(targetLog):{Type:'json-file',Config:{}}}};changed.push(app.Image);return {status:0,stdout:''};}
  }
  throw Error('unexpected fixture docker call '+args.join(' '));
 }
 const hostFile=path.join(__dirname,'../ops/maintenance/docker-host.cjs');
 const hostSource=fs.readFileSync(hostFile,'utf8').replace('atomicWrite(override, selected);','fs.writeFileSync(override, selected);');
 const hostModule={exports:{}};
 vm.runInNewContext(hostSource,{module:hostModule,structuredClone,Buffer,require(name){
  if(name==='node:fs')return fakefs;if(name==='node:path')return path.posix;if(name==='node:child_process')return {spawnSync:spawn};
  if(name==='./deployment.cjs')return deployment;if(name==='./universal-gates.cjs')return fakeg;return require(name);
 }});
 const host=hostModule.exports.createDockerHost({directory:dir,project:'fixture',backend:'optimus-backend',postgres:'db',httpPort:3000,controlImage:base.ref,controlNetwork:'fixture',fenceDbUrlFile:dir+'/fence'});
 const start=before();let bound;
 const records=new Map();
 const store={saveContinuation(record){records.set(record.operationId,structuredClone(record));return {operationId:record.operationId,sha256:hostModule.exports.fingerprint(record)}},
  loadContinuation(id){assert.ok(records.has(id));return records.get(id)}};
 const gateHost={bind(current){bound=current;return this},transition(){return this},read(){return before()},verifyCurrent(current){
  realGates.authority(current,store);
  const observed=before();for(const k of ['modelHash','appHash','postgresId','composeHashes'])assert.equal(JSON.stringify(observed[k]),JSON.stringify(current.before[k]));
 }};
 const continuityFile=path.join(__dirname,'../ops/maintenance/gate-image-continuity.cjs');const continuityModule={exports:{}};
 vm.runInNewContext(fs.readFileSync(continuityFile,'utf8'),{module:continuityModule,process,Buffer,require(name){
  if(name==='./universal-gates.cjs')return fakeg;if(name==='./deployment.cjs')return deployment;
  if(name==='./docker-host.cjs')return hostModule.exports;return require(name);
 }});
 const continuity=continuityModule.exports.createImageContinuity({config:{policy:{}},baseHost:host,gateHost,store,rootSnapshot:fakeg.rootSnapshot});
 const gateRoot={operationId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',requestId:'fixture-root',envHash:'1'.repeat(64)};
 const prior={version:1,operationId:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',epoch,gateRoot,before:start,desired:flags,release:{base,candidate:base}};
 const priorRef=store.saveContinuation(prior);
 let op={id:'12345678-1234-1234-1234-123456789012',phase:'open',generation:72,epoch,target:base.digest,
  sourceSha:release.baseSha,release:{sourceSha:release.baseSha},gateRoot,gateContinuation:priorRef,before:start,desired:flags};
 const journal={read:()=>op,write:value=>{op=value}};
 const qualification={epoch,sourceSha:release.baseSha,image:base.imageId,rejectedSourceSha:release.sourceSha,rejectedImage:candidate.imageId,validationSha256:'d'.repeat(64)};
 const controller=deployment.createDeployment({host,continuity:noContinuity?undefined:continuity,journal,audit(){},wait:async()=>{},healthAttempts:1,
  automaticRollbackTargets:[qualification],observationWait:postOpenFails?async()=>{}:null});
 return {controller,host,journal,getApp:()=>app,getFiles:()=>files,getFence:()=>fence,changed};
}

test('publicacao protegida atualiza imagem, logging e continuidade',async()=>{
 const f=fixture();const op=await f.controller.publish(release);
 assert.equal(op.phase,'open');assert.equal(op.generation,73);assert.deepEqual(f.getApp().HostConfig.LogConfig,targetLog);
 assert.deepEqual(f.changed,[candidate.digest]);assert.equal(f.getFence().state,'OPEN');
});
test('delta externo ao logging bloqueia a publicacao antes de qualquer troca',async()=>{
 const f=fixture({unauthorizedDelta:true});await assert.rejects(f.controller.publish(release),/logging_delta_outside_scope/);
 assert.equal(f.journal.read().generation,72);assert.deepEqual(f.changed,[]);assert.equal(f.getFence().state,'OPEN');
});
test('transicao exige continuidade existente antes de qualquer troca',async()=>{
 const f=fixture({noContinuity:true});await assert.rejects(f.controller.publish(release),/logging_continuity_required/);
 assert.equal(f.journal.read().generation,72);assert.deepEqual(f.changed,[]);assert.equal(f.getFence().state,'OPEN');
});
test('transicao rejeita origem divergente antes de qualquer troca',async()=>{
 const f=fixture(),bad={...release,baseSha:'f'.repeat(40)};
 await assert.rejects(f.controller.publish(bad),/logging_continuity_required/);
 assert.equal(f.journal.read().generation,72);assert.deepEqual(f.changed,[]);assert.equal(f.getFence().state,'OPEN');
});
test('transicao recusa etiqueta de substituicao nao comprovada',async()=>{
 const f=fixture({noReplace:true});await assert.rejects(f.controller.publish(release),/logging_replace_label_unproven/);
 assert.equal(f.journal.read().generation,72);assert.deepEqual(f.changed,[]);assert.equal(f.getFence().state,'OPEN');
});
test('transicao recusa etiqueta de outro container',async()=>{
 const f=fixture({wrongReplace:true});await assert.rejects(f.controller.publish(release),/logging_replace_label_unproven/);
 assert.equal(f.journal.read().generation,72);assert.deepEqual(f.changed,[]);
});
test('rollback emergencial nao depende da transicao de logging pendente',()=>{
 const f=fixture({noReplace:true});const p=f.host.preflight({...release,emergencyRollbackApproved:true});
 assert.equal(p.loggingTransition,false);assert.equal(p.candidateOverride.includes('logging:'),false);
 assert.deepEqual(f.changed,[]);assert.equal(f.getFence().state,'OPEN');
});
test('falha na ativacao recupera imagem base preservando logging e continuidade',async()=>{
 const f=fixture({candidateFails:true});
 await assert.rejects(f.controller.publish(release));
 assert.equal(f.journal.read().phase,'rolled_back');assert.equal(f.getApp().Image,base.digest);
 assert.deepEqual(f.getApp().HostConfig.LogConfig,targetLog);assert.deepEqual(f.changed,[candidate.digest,base.digest]);
 assert.equal(f.getFence().state,'OPEN');
});
test('falha apos abertura usa alvo qualificado e preserva logging na recuperacao',async()=>{
 const f=fixture({postOpenFails:true});await assert.rejects(f.controller.publish(release));
 assert.equal(f.journal.read().phase,'rolled_back');assert.equal(f.journal.read().generation,74);
 assert.equal(f.getApp().Image,base.digest);assert.deepEqual(f.getApp().HostConfig.LogConfig,targetLog);
 assert.equal(f.getFence().state,'OPEN');
});
test('interrupcao antes da drenagem preserva autoridade anterior',async()=>{
 const f=fixture({drainFails:true});await assert.rejects(f.controller.publish(release));
 assert.equal(f.journal.read().phase,'abandoned');assert.equal(f.journal.read().gateContinuation.operationId,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
 assert.deepEqual(f.getApp().HostConfig.LogConfig,{Type:'json-file',Config:{}});assert.deepEqual(f.changed,[]);
});
test('interrupcao apos gravar compose recupera a base com logging',async()=>{
 const f=fixture({upFails:true});await assert.rejects(f.controller.deploy(release));
 assert.equal(f.journal.read().phase,'switch_pending');assert.deepEqual(f.getApp().HostConfig.LogConfig,{Type:'json-file',Config:{}});
 await f.controller.recover(f.journal.read().id);
 assert.equal(f.journal.read().phase,'rolled_back');assert.equal(f.getApp().Image,base.digest);
 assert.deepEqual(f.getApp().HostConfig.LogConfig,targetLog);assert.equal(f.getFence().state,'OPEN');
});
test('interrupcao antes de liberar fence recupera a base com logging',async()=>{
 const f=fixture({releaseFails:true});await assert.rejects(f.controller.deploy(release));
 assert.equal(f.journal.read().phase,'release_pending');await f.controller.recover(f.journal.read().id);
 assert.equal(f.journal.read().phase,'rolled_back');assert.equal(f.getApp().Image,base.digest);
 assert.deepEqual(f.getApp().HostConfig.LogConfig,targetLog);
});
test('publicacao posterior preserva logging sem aplicar transicao novamente',async()=>{
 const f=fixture();await f.controller.publish(release);
 const next=artifact('c'),r={id:'auto-next',baseSha:release.sourceSha,sourceSha:'c'.repeat(40),base:candidate,candidate:next};
 const out=await f.controller.publish(r);assert.equal(out.phase,'open');assert.equal(out.generation,74);
 assert.equal(f.getApp().Image,next.digest);assert.deepEqual(f.getApp().HostConfig.LogConfig,targetLog);
 assert.equal((f.getFiles()['/fixture/backend-release.yml'].match(/    logging:/g)||[]).length,1);
});
