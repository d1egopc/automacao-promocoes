"use strict";
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),Module=require('node:module');
const {fingerprint}=require('../ops/maintenance/docker-host.cjs');
function fixture(fault={}){
 const filename=require.resolve('../ops/maintenance/universal-gates.cjs'),mod=new Module(filename,module);mod.filename=filename;mod.paths=Module._nodeModulePaths(require('node:path').dirname(filename));
 // Isolate only the private store and root-file adapter. Signature, authority,
 // request, continuation, controller and recovery code remain the actual module.
 mod._compile(fs.readFileSync(filename,'utf8')+'\nmodule.exports._originalRootSnapshot=rootSnapshot;module.exports._testAdapters=(s,r)=>{createStore=()=>s;rootSnapshot=r;};',filename);const g=mod.exports;
 const image='sha256:'+'8'.repeat(64),artifact={digest:image,imageId:image,ref:'local/fixture@'+image};
 const roots={operationId:crypto.randomUUID(),requestId:'fixture-signed-root',envHash:'a'.repeat(64)},legacy=g.flags(g.STAGES.admission);
 let raw=Buffer.from('SECRET=fixture-only\nUNIVERSAL_PRESSURE_MODE=active\nSOLENOID_UNIVERSAL_MODE=active\nOPTIMUS_AUTO_CLEAN_RECURRING_SCOPE=engine_eventos_brutos:admin\n'),physical={...legacy},current;
 const priv=new Map(),snapshots=new Map(),used=new Set();
 const env=()=>g.envMap(raw.toString().trim().split('\n'));
 const before=(desired,next)=>({envFile:'/fixture/.env',envHash:require('../ops/maintenance/deployment.cjs').hash(raw),nextEnvHash:require('../ops/maintenance/deployment.cjs').hash(next),protectedEnvHash:require('../ops/maintenance/deployment.cjs').hash(g.stripGates(raw,g.keysFor(desired))),modelHash:'d'.repeat(64),appHash:'e'.repeat(64),postgresId:'fixture-postgres',composeHashes:{fixture:'f'.repeat(64)},envIdentity:{uid:0,gid:0,mode:0o600},flags:g.pick(env(),g.keysFor(desired))});
 const first=before(legacy,raw),record={version:1,operationId:crypto.randomUUID(),epoch:g.EPOCH,gateRoot:roots,before:first,desired:legacy,release:{base:{digest:g.IMAGE,imageId:g.IMAGE,ref:'local/fixture@'+g.IMAGE},candidate:artifact}};priv.set(record.operationId,record);
 current={id:crypto.randomUUID(),generation:52,phase:'open',epoch:g.EPOCH,target:image,before:first,desired:legacy,gateRoot:roots,gateContinuation:{operationId:record.operationId,sha256:fingerprint(record)}};
 let fence={ok:true,state:'OPEN',epoch:g.EPOCH,fenceEpoch:g.EPOCH,generation:52,claimed:0,sendStarted:0},changes=0;
 const store={load:id=>snapshots.get(id).op,loadContinuation:id=>{a.ok(priv.has(id));return priv.get(id)},saveContinuation:r=>{a.ok(!priv.has(r.operationId));priv.set(r.operationId,structuredClone(r));return {operationId:r.operationId,sha256:fingerprint(r)}},create(op,original,next){a.ok(!used.has(op.requestId));used.add(op.requestId);snapshots.set(op.id,{op:structuredClone(op),raw:Buffer.from(original),next:Buffer.from(next)})},verify(op){a.ok(snapshots.has(op.id));a.deepEqual(snapshots.get(op.id).op.before,op.before)},original:op=>snapshots.get(op.id).raw};
 g._testAdapters(store,(op)=>{const rec=g.continuation(op,store).record;return {root:{before:{...rec.before,flags:{...g.flags([null,null,null]),...(rec.autoCleanOrigin||{})}}},raw:Buffer.from(raw)}});
 const host={bind(){return this},read(){return before(current.desired,raw)},verifyCurrent(op){g.authority(op,store);a.deepEqual(physical,op.desired)},prepare(desired,restore){const next=restore?restore.raw:g.rewriteEnv(raw,desired);return {before:before(desired,next),raw:Buffer.from(raw),next}},fence(action,op){if(action==='drain'){a.equal(fence.state,'OPEN');fence={...fence,state:'DRAINING',generation:op.generation+1,owner:'maintenance:'+op.id}}if(action==='confirm')fence.state='DRAINED';if(action==='release')fence.state='OPEN';return {...fence}},health(op,desired){a.equal(op.target,image);a.deepEqual(physical,desired);if(fault.activationHealth&&desired.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE==='approved')throw Error('fixture_unhealthy')},recoveryCheck(op){a.ok([op.before.envHash,op.before.nextEnvHash].includes(require('../ops/maintenance/deployment.cjs').hash(raw)))},switch(op,next,desired){a.equal(fence.state,'DRAINED');a.equal(fence.owner,'maintenance:'+op.id);raw=Buffer.from(next);physical={...desired};changes++;}};
 const journal={read:()=>current,write:op=>current=op},controller=g.createController({host,journal,store,audit(){},wait:async()=>{},attempts:2});
 const policy={purpose:'fixture-approved',profile:'maintenance-v1'},pair=crypto.generateKeyPairSync('ed25519'),pub=pair.publicKey.export({type:'spki',format:'pem'});
 const sign=r=>{const b=Buffer.from(JSON.stringify(r));return {payload:b.toString('base64'),signature:crypto.sign(null,b,pair.privateKey).toString('base64')}};
 const prepare=stage=>g.makeRequest({id:'fixture-'+crypto.randomUUID(),stage,current,policy,host,store});
 return {g,host,store,journal,controller,prepare,sign,pub,policy,priv,roots,snapshots,changes:()=>changes,state:()=>current,physical:()=>physical,raw:()=>raw,fence:()=>fence};
}
test('signed Auto-Clean transition on published G52 preserves root, image, epoch and original Solenoid gates',async()=>{
 const f=fixture(),old=structuredClone(f.state()),r=f.prepare('auto-clean-pg-on');a.deepEqual(f.g.pick(r.desired),old.desired);f.g.approve(f.sign(r),f.pub,f.state(),f.policy);const out=await f.controller.apply(r);
 a.equal(out.phase,'open');a.equal(out.generation,53);a.equal(out.target,old.target);a.equal(out.epoch,old.epoch);a.deepEqual(f.state().gateRoot,old.gateRoot);a.deepEqual(f.g.pick(f.state().desired),old.desired);a.equal(f.state().desired.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE,'approved');a.equal(f.state().desired.OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE,null);f.g.authority(f.state(),f.store);
 const rec=f.g.continuation(f.state(),f.store).record;a.equal(rec.autoCleanOrigin.OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE,'engine_eventos_brutos:admin');a.deepEqual(f.priv.get(old.gateContinuation.operationId).before,old.before);a.equal(f.fence().state,'OPEN');
});
test('activation HTTP failure restores original exact bytes, permission and continuation authority',async()=>{
 const f=fixture({activationHealth:true}),original=Buffer.from(f.raw()),r=f.prepare('auto-clean-pg-on');await a.rejects(f.controller.apply(r),/fixture_unhealthy/);a.equal(f.state().phase,'rolled_back');a.deepEqual(f.raw(),original);a.equal(f.state().desired.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE,null);a.equal(f.state().desired.OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE,'engine_eventos_brutos:admin');a.equal(f.fence().state,'OPEN');f.g.authority(f.state(),f.store);
});
test('revocation reuses the same controller without changing commercial gates',async()=>{
 const f=fixture();await f.controller.apply(f.prepare('auto-clean-pg-on'));const gates=f.g.pick(f.state().desired);await f.controller.apply(f.prepare('auto-clean-pg-off'));a.deepEqual(f.g.pick(f.state().desired),gates);a.equal(f.state().desired.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE,null);f.g.authority(f.state(),f.store);
});
for(const [name,mutate] of [['Solenoid',r=>r.desired.SOLENOID_UNIVERSAL_MODE='off'],['media',r=>r.desired.OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE='approved'],['scope',r=>r.desired.OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE='tenant:any'],['TTL',r=>r.desired.TTL='1'],['epoch',r=>r.base.epoch='2000-01-01T00:00:00Z'],['generation',r=>r.base.generation--]])test('signed closed Auto-Clean request rejects '+name,()=>{const f=fixture(),r=f.prepare('auto-clean-pg-on');mutate(r);a.throws(()=>f.g.approve(f.sign(r),f.pub,f.state(),f.policy));});
test('foreign signature, payload tampering and replay are rejected',async()=>{
 const f=fixture(),r=f.prepare('auto-clean-pg-on'),e=f.sign(r);const bad={...e,signature:Buffer.alloc(64).toString('base64')};a.throws(()=>f.g.approve(bad,f.pub,f.state(),f.policy));const tampered={...e,payload:Buffer.from(JSON.stringify({...r,stage:'auto-clean-pg-off'})).toString('base64')};a.throws(()=>f.g.approve(tampered,f.pub,f.state(),f.policy));await f.controller.apply(r);a.throws(()=>f.g.approve(e,f.pub,f.state(),f.policy));
});
test('root and old continuation tampering remain rejected',()=>{
 const f=fixture();f.state().gateRoot.requestId='foreign-root';a.throws(()=>f.g.authority(f.state(),f.store));
});

test('original signed root and full Solenoid contingency remain valid after Auto-Clean activation',async()=>{
 const f=fixture(),g=f.g,hash=require('../ops/maintenance/deployment.cjs').hash;
 const rootRaw=g.rewriteEnv(f.raw(),g.flags([null,null,null]));f.roots.envHash=hash(rootRaw);
 const rec=f.priv.get(f.state().gateContinuation.operationId);f.state().gateContinuation.sha256=fingerprint(rec);
 const before={...rec.before,envHash:hash(rootRaw),nextEnvHash:hash(f.raw()),flags:g.flags([null,null,null])};
 const root={id:f.roots.operationId,requestId:f.roots.requestId,target:g.IMAGE,epoch:g.EPOCH,before,gateRoot:f.roots};f.store.create(root,rootRaw,f.raw());
 const now=Date.now(),request={version:1,kind:'universal-gates',id:f.roots.requestId,purpose:f.policy.purpose+':universal-gates',profile:f.policy.profile,approvedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+60000).toISOString(),base:{operationId:g.INITIAL,generation:47,epoch:g.EPOCH,image:g.IMAGE},stage:'admission',desired:g.flags(g.STAGES.admission),before,root:null,rollbackAuthorized:true};
 const signed=f.sign(request),approvalBytes=Buffer.from(JSON.stringify(signed));
 await f.controller.apply(f.prepare('auto-clean-pg-on'));
 const realRead=fs.readFileSync,realStat=fs.lstatSync,approval='/etc/optimus-maintenance/releases/'+root.requestId+'.gates.json';
 fs.readFileSync=(file,...args)=>String(file)===approval?approvalBytes:String(file)==='/etc/optimus-maintenance/release-approval.pub.pem'?Buffer.from(f.pub):realRead(file,...args);
 fs.lstatSync=(file,...args)=>String(file)===approval?{isFile:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o100600}:realStat(file,...args);
 let restored;try{restored=g._originalRootSnapshot(f.state(),f.store,f.policy);}finally{fs.readFileSync=realRead;fs.lstatSync=realStat;}
 a.deepEqual(restored.raw,rootRaw);a.equal(restored.root.before.flags.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE,null);a.equal(restored.root.before.flags.OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE,'engine_eventos_brutos:admin');a.deepEqual(g.pick(restored.root.before.flags),g.flags([null,null,null]));
 const restore={raw:restored.raw,original:restored.root.before,currentHash:f.state().before.nextEnvHash},desired=restored.root.before.flags;
 await f.controller.apply({id:'fixture-full-restore',desired,before:f.host.prepare(desired,restore).before},true,restore);
 a.deepEqual(f.raw(),rootRaw);a.equal(f.state().target,'sha256:'+'8'.repeat(64));a.equal(f.state().phase,'rolled_back');a.equal(f.fence().state,'OPEN');g.authority(f.state(),f.store);a.deepEqual(signed,f.sign(request));
});
test('future signed image continuation retains the original Auto-Clean revocation state',async()=>{
 const f=fixture();await f.controller.apply(f.prepare('auto-clean-pg-on'));
 const {createImageContinuity}=require('../ops/maintenance/gate-image-continuity.cjs');
 f.host.transition=()=>f.host;
 const base={digest:f.state().target,imageId:f.state().target,ref:'local/fixture@'+f.state().target},candidate={digest:'sha256:'+'9'.repeat(64),imageId:'sha256:'+'9'.repeat(64),ref:'local/fixture@sha256:'+'9'.repeat(64)};
 const root={before:f.host.read()};const c=createImageContinuity({config:{policy:f.policy},baseHost:{fence:()=>f.fence()},store:f.store,gateHost:f.host,rootSnapshot:()=>({root})});
 const next=c.prepare(f.state(),{base,candidate},crypto.randomUUID());a.deepEqual(next.autoCleanOrigin,{OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE:null,OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE:'engine_eventos_brutos:admin'});
 const sealed=c.seal(next),current={...f.state(),...sealed,phase:'open',target:candidate.digest,before:next.before,desired:next.desired};f.g.authority(current,f.store);
});
