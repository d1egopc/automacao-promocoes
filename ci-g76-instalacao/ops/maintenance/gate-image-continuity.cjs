'use strict';
// Adapter for the existing, signed image-release controller. No new operation,
// identity, policy, environment setting or commercial runtime is introduced.
const g=require('./universal-gates.cjs');
const {requireOk:ok}=require('./deployment.cjs');
const {fingerprint}=require('./docker-host.cjs');
const {verify,createPublicKey}=require('node:crypto');
function createImageContinuity({config,baseHost,store=g.createStore(),gateHost=g.createGateHost(config.host,baseHost),rootSnapshot=g.rootSnapshot}){
 const applies=current=>Boolean(current?.gateRoot||current?.gateContinuation||current?.kind==='universal-gates');
 function observe(current,target,options={}){
  if(options.integrityOnly)ok(process.getuid?.()===0,"owner_integrity_observation_only");
  ok(current?.phase==='open'&&applies(current),'reconciliation_requires_open_authority');
  g.authority(current,store);
  const fence=baseHost.fence('status');
  ok(fence.ok===true&&fence.state==='OPEN'&&fence.generation===current.generation&&fence.epoch===current.epoch&&!fence.epochMismatch&&(!fence.fenceEpoch||fence.fenceEpoch===current.epoch),'reconciliation_fence_changed');
  ok(/^sha256:[a-f0-9]{64}$/.test(target?.digest||'')&&target.imageId===target.digest&&typeof target.ref==='string'&&(target.ref===target.digest||target.ref.endsWith('@'+target.digest)),'reconciliation_artifact_invalid');
  const {root}=rootSnapshot(current,store,config.policy);
  gateHost.transition(current,target,store);
  const before=gateHost.read(options.integrityOnly===true);
  ok(before.envFile===root.before.envFile&&fingerprint(before.flags)===fingerprint(current.desired),'reconciliation_flags_changed');
  for(const key of g.PROTECTED)ok(fingerprint(before[key])===fingerprint(root.before[key]),'reconciliation_protected_drift');
  return {before,epoch:current.epoch,generation:current.generation,recordedImage:current.target,image:target.digest};
 }
 return {
  takeGateObservations:()=>typeof gateHost.takeGateObservations==='function'?gateHost.takeGateObservations():[],
  observe,
  reconcile({approval,publicKey,journal,audit=()=>{}}){
   ok(process.getuid?.()===0,'owner_reconciliation_only');
   const bytes=Buffer.from(approval.payload,'base64'),key=createPublicKey(publicKey);
   ok(bytes.length>0&&bytes.length<=16384&&key.asymmetricKeyType==='ed25519'&&verify(null,bytes,key,Buffer.from(approval.signature,'base64')),'reconciliation_signature_invalid');
   const request=JSON.parse(bytes),current=journal.read(),now=Date.now(),at=Date.parse(request.approvedAt),until=Date.parse(request.expiresAt);
   ok(request.version===1&&request.kind==='observed-image-reconciliation'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request.operationId||'')&&/^[a-f0-9]{40}$/.test(request.sourceSha||'')&&
    /^[a-f0-9]{64}$/.test(request.sourceProofSha256||'')&&request.sourceProofSha256===fingerprint(request.sourceProof)&&request.sourceProof?.sourceSha===request.sourceSha&&request.sourceProof?.image===request.artifact?.digest&&request.sourceProof?.previousImage===current.target&&request.sourceProof?.baseLayersPreserved===true&&request.currentSha256===fingerprint(current)&&Number.isFinite(at)&&at<=now&&now<until&&until-at<=3600000,'reconciliation_request_invalid');
   const observation=observe(current,request.artifact);
   ok(request.beforeSha256===fingerprint(observation.before),'reconciliation_observation_changed');
   const previous=g.continuation(current,store);
   const record={...previous.record,operationId:request.operationId,previousOperation:current.id,before:observation.before,desired:current.desired,
    release:{sourceSha:request.sourceSha,baseSha:previous.record.release.sourceSha,base:previous.artifact,candidate:request.artifact},reconciliation:approval};
   const ref=store.saveContinuation(record);
   const next={...current,target:request.artifact.digest,sourceSha:request.sourceSha,before:observation.before,gateContinuation:ref};
   g.authority(next,store);rootSnapshot(next,store,config.policy);gateHost.bind(next,store);gateHost.verifyCurrent(next);
   ok(fingerprint(journal.read())===request.currentSha256,'reconciliation_journal_changed');
   try{
    journal.write(next);
    g.authority(journal.read(),store);gateHost.bind(next,store);gateHost.verifyCurrent(next);
    const fence=baseHost.fence('status');
    ok(fence.ok===true&&fence.state==='OPEN'&&fence.epoch===current.epoch&&fence.generation===current.generation&&!fence.epochMismatch,'reconciliation_fence_changed');
    audit({action:'authority_reconciled',operation:current.id,authorityObservation:request.operationId,generation:current.generation,epoch:current.epoch,sourceSha:request.sourceSha,target:next.target,receiptSha256:fingerprint(approval)});
   }catch(error){journal.write(current);throw error;}
   return {ok:true,action:'AUTHORITY_RECONCILED',authorityObservation:request.operationId,generation:next.generation,epoch:next.epoch,target:next.target,sourceSha:next.sourceSha,gatesUnchanged:true,imageChanged:false};
  },
  prepare(current,release,id,prepared){
   const integrityOnly=release.emergencyRollbackApproved===true;
   if(!applies(current))return null;
   g.authority(current,store);const fence=baseHost.fence('status');ok(fence.ok===true&&fence.state==='OPEN'&&fence.generation===current.generation&&fence.epoch===current.epoch&&!fence.epochMismatch&&(!fence.fenceEpoch||fence.fenceEpoch===current.epoch),'gate_release_fence_changed');gateHost.bind(current,store);gateHost.verifyCurrent(current,integrityOnly);
   ok(release.base.digest===current.target,'gate_release_base_changed');
   const {root}=rootSnapshot(current,store,config.policy);
   // Verify the legacy, signed G49 state first. Only then capture fingerprints
   // with the precise image fields accounted for by this signed image release.
   gateHost.transition(current,release.base,store);
   const sourceBefore=gateHost.read(integrityOnly);
   ok(sourceBefore.envFile===root.before.envFile&&sourceBefore.protectedEnvHash===root.before.protectedEnvHash&&sourceBefore.postgresId===root.before.postgresId&&fingerprint(sourceBefore.envIdentity)===fingerprint(root.before.envIdentity),'gate_root_protected_drift');
   ok(fingerprint(sourceBefore.flags)===fingerprint(current.desired),'gate_flags_changed');
   if(prepared?.loggingTransition)ok(current.gateContinuation,'logging_requires_existing_continuity');
   const before=prepared?.loggingTransition?baseHost.predictLogging(sourceBefore,prepared):sourceBefore;
   const previous=current.gateContinuation?g.continuation(current,store).record:null;
   const authorityObservation=previous?.reconciliation?current.gateContinuation:previous?.authorityObservation;
   return {version:1,operationId:id,epoch:current.epoch,previousOperation:current.id,...(authorityObservation?{authorityObservation}:{}),
    gateRoot:current.gateRoot,release,before,desired:current.desired,...(current.gateContinuation&&g.continuation(current,store).record.autoCleanOrigin?{autoCleanOrigin:g.continuation(current,store).record.autoCleanOrigin}:{})};
  },
  seal(record){
   if(!record)return {};
   return {gateRoot:record.gateRoot,gateContinuation:store.saveContinuation(record),
    before:record.before,desired:record.desired,target:record.release.base.digest};
  },
  health(op,target){
   if(!op.gateContinuation)return;
   const current={...op,phase:'open',target:target.digest};
   gateHost.bind(current,store);gateHost.verifyCurrent(current);
  }
 };
}
module.exports={createImageContinuity};
