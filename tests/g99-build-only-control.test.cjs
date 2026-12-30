'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {g99BuildOnlySource}=require('../scripts/maintenance-ci-sign.cjs');
const {validate,validatePromotion,verifyMain,sourceSha,baseSha,baseImage,hashes,qualifiedImage,qualifiedTree,approvedControlDelta}=require('../.github/scripts/g99-build-only-evidence.cjs');
const env={GITHUB_REF:'refs/heads/main',GITHUB_REPOSITORY:'d1egopc/automacao-promocoes',GITHUB_WORKFLOW:'Deploy Backend VPS',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ID:'12345',GITHUB_RUN_ATTEMPT:'1'};
test('only the exact source and G99 baseline can use the dedicated build signer',()=>{
  assert.equal(g99BuildOnlySource(sourceSha,baseSha,baseImage,env),sourceSha);
  for(const args of [['a'.repeat(40),baseSha,baseImage],[sourceSha,'b'.repeat(40),baseImage],[sourceSha,baseSha,'sha256:'+'c'.repeat(64)]]) assert.throws(()=>g99BuildOnlySource(...args,env),/scope_denied/);
  for(const key of ['GITHUB_REF','GITHUB_REPOSITORY','GITHUB_WORKFLOW','GITHUB_EVENT_NAME']) assert.throws(()=>g99BuildOnlySource(sourceSha,baseSha,baseImage,{...env,[key]:'bad'}),/scope_denied/);
});
const fixture=()=>{
  const t={id:'t',critical:true,testFileSha256:'d'.repeat(64),status:'PASS'};
  const runtimeFiles=Object.keys(hashes);
  return [{id:`auto-${sourceSha.slice(0,12)}-12345-1`,sourceSha,baseSha,baseImage,candidateImage:'sha256:'+'a'.repeat(64),published:false,runId:'12345',runAttempt:'1',runtimeHashes:{...hashes},runtimeFiles,guardianMatrix:[{id:t.id,critical:t.critical,testFileSha256:t.testFileSha256}]},{sourceSha,baseSha,runtimeFiles,result:'PASS',tests:[t]}];
};
test('build evidence must identify exact files, hashes, run and immutable digest',()=>{
  const [e,r]=fixture(); assert.equal(validate(e,r,env).published,false);
  for(const [key,v] of Object.entries({published:true,sourceSha:'bad',baseImage:'bad',candidateImage:'bad',runId:'other',runtimeHashes:{},runtimeFiles:['unexpected']})) assert.throws(()=>validate({...e,[key]:v},r,env));
});
test('Guardian failure or unproven baseline debt cannot qualify the build',()=>{
  const [e,r]=fixture();
  for(const status of ['FAIL','BLOCKED','BASELINE_DEBT']) assert.throws(()=>validate(e,{...r,tests:[{...r.tests[0],status}]},env));
  assert.throws(()=>validate(e,{...r,tests:[{...r.tests[0],testFileSha256:'bad'}]},env));
});
test('build-only job is separate from activation and never signs a release',()=>{
  const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/deploy-backend-vps.yml'),'utf8');
  const only=workflow.split('  build_only_g99:')[1].split('  promote_g99:')[0];
  const deploy=workflow.split('  deploy:')[1].split('  build_only_g99:')[0];
  assert.match(only,/github\.ref == 'refs\/heads\/main' && inputs\.build_only == true/);
  assert.match(only,/needs: \[baseline, ci\]/);
  assert.match(only,/ref: \$\{\{ github.sha \}\}/);
  assert.match(only,/--build-only-g99/); assert.match(only,/optimus-release-submit --build/);
  assert.doesNotMatch(only,/--release|optimus-release-submit "\$release_id"/);
  assert.match(deploy,/inputs\.build_only == false && inputs\.source_sha == github\.sha/);
  assert.match(only,/g99-build-only-evidence\.cjs/);
});
test('main must contain the exact candidate tree and only the five CI differences',()=>{
  const main='b'.repeat(40), context={...env,GITHUB_SHA:main};
  const git=args=>args[0]==='rev-parse'?qualifiedTree:args[0]==='diff'?approvedControlDelta.join('\n'):'';
  assert.equal(verifyMain('.',main,context,git).runtimeIdentical,true);
  assert.throws(()=>verifyMain('.',main,context,args=>args[0]==='diff'?'M\tmodules/radar/comercial-precedencia.js':git(args)));
  assert.throws(()=>verifyMain('.',main,context,args=>args[0]==='rev-parse'?'bad':git(args)));
  assert.throws(()=>verifyMain('.',main,context,args=>{if(args[0]==='merge-base')throw Error('not ancestor');return git(args);}));
  assert.throws(()=>verifyMain('.',main,{...context,GITHUB_SHA:'c'.repeat(40)},git));
});
test('promotion requires the already approved image and all 73 PASS tests',()=>{
  const [e,r]=fixture(); e.candidateImage=qualifiedImage;
  r.tests=Array.from({length:73},(_,i)=>({id:`test-${i}`,critical:true,testFileSha256:'d'.repeat(64),status:'PASS'}));
  e.guardianMatrix=r.tests.map(({id,critical,testFileSha256})=>({id,critical,testFileSha256}));
  assert.equal(validatePromotion(e,r,env).candidateImage,qualifiedImage);
  assert.throws(()=>validatePromotion({...e,candidateImage:'sha256:'+'b'.repeat(64)},r,env));
  assert.throws(()=>validatePromotion(e,{...r,tests:r.tests.slice(1)},env));
});
test('promotion is exclusive to an authorized main dispatch and the actual qualified digest',()=>{
  const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/deploy-backend-vps.yml'),'utf8');
  const promotion=workflow.split('\n  promote_g99:\n')[1];
  assert.match(promotion,/inputs\.build_only == false && inputs\.source_sha == github\.sha/);
  const proof=promotion.indexOf('--verify-main'), build=promotion.indexOf('--build-only-g99'), digest=promotion.indexOf('--promotion'), sign=promotion.indexOf('--release-g99'), submit=promotion.indexOf('optimus-release-submit "$release_id"');
  assert.ok(proof>0&&build>proof&&digest>build&&sign>digest&&submit>sign);
});
test('official release signer signs only the qualified source under the actual GO workflow context',()=>{
  const [e,r]=fixture(); e.candidateImage=qualifiedImage;e.candidateRef=qualifiedImage;e.baseRef=baseImage;
  r.tests=Array.from({length:73},(_,i)=>({id:`test-${i}`,critical:true,testFileSha256:'d'.repeat(64),status:'PASS'}));
  e.guardianMatrix=r.tests.map(({id,critical,testFileSha256})=>({id,critical,testFileSha256}));
  const signer=fs.readFileSync(path.join(__dirname,'../scripts/maintenance-ci-sign.cjs'),'utf8');
  const fragment=signer.slice(signer.indexOf('function signBuiltRelease('),signer.indexOf('\nif (require.main === module)'));
  let signed;
  const main='b'.repeat(40), context={...env,GITHUB_SHA:main,G99_PROMOTION_GO:'true',G99_PROMOTION_MAIN_SHA:main};
  const make=(ctx,ev)=>vm.runInNewContext(fragment+';signBuiltRelease',{
    fs:{readFileSync:f=>Buffer.from(JSON.stringify(f==='evidence'?ev:r)),writeFileSync:(_,bytes)=>{signed=JSON.parse(bytes);}},
    crypto,Buffer,Date,process:{env:ctx},g99BuildOnlySource,fail:x=>{throw Error(x);},sign:()=>({ok:true})
  });
  assert.equal(make(context,e)('evidence','report','payload','envelope',sourceSha).ok,true);
  assert.equal(signed.sourceSha,sourceSha);assert.equal(signed.candidate.digest,qualifiedImage);
  assert.throws(()=>make({...context,G99_PROMOTION_GO:'false'},e)('evidence','report','payload','envelope',sourceSha),/scope_denied/);
  assert.throws(()=>make({...context,G99_PROMOTION_MAIN_SHA:'c'.repeat(40)},e)('evidence','report','payload','envelope',sourceSha),/scope_denied/);
  assert.throws(()=>make(context,{...e,candidateImage:'sha256:'+'a'.repeat(64)})('evidence','report','payload','envelope',sourceSha),/scope_denied/);
});
