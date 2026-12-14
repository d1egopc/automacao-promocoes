const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const cp=require('node:child_process');
const vm=require('node:vm');
const deployment=require('../ops/maintenance/deployment.cjs');
const gates=require('../ops/maintenance/universal-gates.cjs');
const epoch='2026-10-11T15:46:51.460Z';

test('controlador e continuidade executam ativacao e rollback com Docker real descartavel',
 {skip:process.env.CI_ONLY_DOCKER_FIXTURE!=='1',timeout:300000},async()=>{
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'optimus-controller-ci-'));
 const project='ci-ctrl-'+crypto.randomBytes(6).toString('hex'),backend=project+'-backend';
 const composeFile=path.join(dir,'compose.yml'),override=path.join(dir,'backend-release.yml');
 const run=(...args)=>{const r=cp.spawnSync('docker',args,{encoding:'utf8',timeout:120000});assert.equal(r.status,0,`${args.join(' ')}: ${r.stderr}`);return r.stdout.trim()};
 const compose=(...args)=>run('compose','--project-directory',dir,'-p',project,'-f',composeFile,'-f',override,...args);
 const images=[];
 try{
  for(const side of ['base','candidate']){
   fs.writeFileSync(path.join(dir,'Dockerfile'),`FROM alpine:3.20\nRUN echo ${side} > /fixture-revision\n`);
   const tag=project+':'+side;run('build','-t',tag,dir);images.push(tag);
  }
  const image=tag=>JSON.parse(run('image','inspect',tag))[0].Id;
  const artifact=tag=>{const id=image(tag);return {digest:id,imageId:id,ref:id}};
  const base=artifact(images[0]),candidate=artifact(images[1]);assert.notEqual(base.imageId,candidate.imageId);
  fs.writeFileSync(path.join(dir,'fixture.env'),'UNIVERSAL_PRESSURE_MODE=active\nSOLENOID_UNIVERSAL_MODE=active\n');
  fs.writeFileSync(path.join(dir,'fence'),'fixture');
  fs.writeFileSync(composeFile,`services:\n  backend:\n    container_name: ${backend}\n    pull_policy: never\n    environment:\n      UNIVERSAL_PRESSURE_MODE: active\n      SOLENOID_UNIVERSAL_MODE: active\n    command: ["sleep", "300"]\n    network_mode: none\n`);
  fs.writeFileSync(override,`services:\n  backend:\n    image: ${base.ref}\n`);
  compose('up','-d','--no-build');compose('up','-d','--no-build','--force-recreate');
  const actual=()=>JSON.parse(run('inspect',backend))[0];
  const actualModel=()=>JSON.parse(compose('config','--format','json'));
  assert.equal(actual().Config.Labels['com.docker.compose.replace'],backend);
  console.log('COMPOSE_FIXTURE',JSON.stringify({files:actual().Config.Labels['com.docker.compose.project.config_files'],expectedFiles:composeFile+','+override,labelHash:actual().Config.Labels['com.docker.compose.config-hash'],configHash:compose('config','--hash','backend')}));
  const flags={UNIVERSAL_PRESSURE_MODE:'active',SOLENOID_UNIVERSAL_MODE:'active',DEMAND_SCHEDULER_UNIVERSAL_MODE:null};
  const before=()=>({envFile:path.join(dir,'fixture.env'),envHash:'1'.repeat(64),nextEnvHash:'1'.repeat(64),protectedEnvHash:'2'.repeat(64),
   modelHash:gates.protectedModel(actualModel(),true,gates.KEYS),appHash:gates.protectedApp(actual(),true,gates.KEYS),postgresId:'fixture-db',
   composeHashes:{[composeFile]:deployment.hash(fs.readFileSync(composeFile)),[override]:deployment.hash(fs.readFileSync(override,'utf8').replace(/^    image:[^\n]*$/gm,'    image: <approved-image>'))},
   envIdentity:{uid:0,gid:0,mode:384},flags});
  let fence={ok:true,state:'OPEN',epoch,fenceEpoch:epoch,generation:72,claimed:0,sendStarted:0};
  let failCandidate=false;
  function spawn(exe,args,opts={}){
   if(exe==='/usr/bin/curl')return {status:failCandidate&&actual().Image===candidate.imageId?28:0,stdout:'200'};
   if(exe==='/usr/bin/docker'&&args[0]==='inspect'&&args[1]==='fixture-db')return {status:0,stdout:JSON.stringify([{Id:'fixture-db',State:{Running:true,Health:{Status:'healthy'}}}])};
   if(exe==='/usr/bin/docker'&&args[0]==='run'){
    const input=JSON.parse(opts.input),action=input.action;
    if(action==='version')return {status:0,stdout:'OP_MAINTENANCE_RESULT '+JSON.stringify({protocol:1})};
    if(action==='drain')fence={...fence,state:'DRAINING',owner:'maintenance:'+input.operation,generation:input.generation+1};
    if(action==='confirm')fence={...fence,state:'DRAINED'};
    if(action==='release')fence={...fence,state:'OPEN'};
    return {status:0,stdout:'OP_MAINTENANCE_RESULT '+JSON.stringify(fence)};
   }
   // GitHub-hosted runners execute without root; keep the runner's Docker
   // plugin directory while preserving the controller's command arguments.
   const ciOpts=exe==='/usr/bin/docker'?{...opts,env:{...opts.env,HOME:process.env.HOME}}:opts;
   const result=cp.spawnSync(exe,args,ciOpts);
   if(result.status!==0)console.log('DOCKER_FIXTURE_FAILURE',JSON.stringify({args,status:result.status,stderr:result.stderr,error:result.error?.message}));
   return result;
  }
  const hostModule={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ops/maintenance/docker-host.cjs'),'utf8'),
   {module:hostModule,structuredClone,Buffer,require(name){if(name==='node:child_process')return {spawnSync:spawn};
    if(name==='./deployment.cjs')return deployment;if(name==='./universal-gates.cjs')return gates;return require(name)}});
  const host=hostModule.exports.createDockerHost({directory:dir,project,backend,postgres:'fixture-db',httpPort:3000,controlImage:base.ref,controlNetwork:'none',fenceDbUrlFile:path.join(dir,'fence')});
  const records=new Map(),store={saveContinuation(record){records.set(record.operationId,structuredClone(record));return {operationId:record.operationId,sha256:hostModule.exports.fingerprint(record)}},loadContinuation(id){assert.ok(records.has(id));return records.get(id)}};
  const gateHost={bind(current){this.current=current;return this},transition(){return this},read(){return before()},verifyCurrent(current){
   gates.authority(current,store);const observed=before();for(const k of ['modelHash','appHash','postgresId','composeHashes'])assert.equal(JSON.stringify(observed[k]),JSON.stringify(current.before[k]));}};
  const fakeGates={...gates,rootSnapshot(current){return {root:{before:current.before}}}};
  const continuityModule={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ops/maintenance/gate-image-continuity.cjs'),'utf8'),
   {module:continuityModule,process,Buffer,require(name){if(name==='./universal-gates.cjs')return fakeGates;
    if(name==='./deployment.cjs')return deployment;if(name==='./docker-host.cjs')return hostModule.exports;return require(name)}});
  const continuity=continuityModule.exports.createImageContinuity({config:{policy:{}},baseHost:host,gateHost,store,rootSnapshot:fakeGates.rootSnapshot});
  const gateRoot={operationId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',requestId:'fixture-root',envHash:'1'.repeat(64)};
  const initial=before(),prior={version:1,operationId:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',epoch,gateRoot,before:initial,desired:flags,release:{base,candidate:base}};
  let op={id:'12345678-1234-1234-1234-123456789012',phase:'open',generation:72,epoch,target:base.digest,sourceSha:'a'.repeat(40),release:{sourceSha:'a'.repeat(40)},gateRoot,gateContinuation:store.saveContinuation(prior),before:initial,desired:flags};
  const journal={read:()=>op,write:value=>{op=value}};
  const controller=deployment.createDeployment({host,continuity,journal,audit(){},wait:async()=>{},healthAttempts:1});
  const release={id:'auto-fixture',baseSha:'a'.repeat(40),sourceSha:'b'.repeat(40),base,candidate};
  failCandidate=true;
  await assert.rejects(controller.publish(release),error=>{
   console.log('CONTROLLER_FAILURE',JSON.stringify({message:error.message,reason:error.maintenanceReason,recovery:error.maintenanceRecovery,phase:op.phase}));
   return true;
  });
  assert.equal(op.phase,'rolled_back');assert.equal(actual().Image,base.imageId);assert.equal(fence.state,'OPEN');
  assert.deepEqual(actual().HostConfig.LogConfig,{Type:'json-file',Config:{'max-size':'128m','max-file':'32'}});
  assert.equal(gates.protectedApp(actual(),true,gates.KEYS),op.before.appHash);
  failCandidate=false;
  const next=await controller.publish(release);
  assert.equal(next.phase,'open');assert.equal(actual().Image,candidate.imageId);
  assert.deepEqual(actual().HostConfig.LogConfig,{Type:'json-file',Config:{'max-size':'128m','max-file':'32'}});
 }finally{
  try{compose('down','--remove-orphans')}finally{
   for(const tag of images)cp.spawnSync('docker',['image','rm',tag],{encoding:'utf8'});
   fs.rmSync(dir,{recursive:true,force:true});
  }
 }
});
