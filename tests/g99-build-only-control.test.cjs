'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {g99BuildOnlySource}=require('../scripts/maintenance-ci-sign.cjs');
const {validate,sourceSha,baseSha,baseImage,hashes}=require('../scripts/g99-build-only-evidence.cjs');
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
  const only=workflow.split('  build_only_g99:')[1].split('  deploy:')[0];
  const deploy=workflow.split('  deploy:')[1];
  assert.match(only,/github\.ref == 'refs\/heads\/main' && inputs\.build_only == true/);
  assert.match(only,/needs: \[baseline, ci\]/);
  assert.match(only,/ref: \$\{\{ github.sha \}\}/);
  assert.match(only,/--build-only-g99/); assert.match(only,/optimus-release-submit --build/);
  assert.doesNotMatch(only,/--release|optimus-release-submit "\$release_id"/);
  assert.match(deploy,/inputs\.build_only == false && inputs\.source_sha == github\.sha/);
  assert.match(only,/g99-build-only-evidence\.cjs/);
});
