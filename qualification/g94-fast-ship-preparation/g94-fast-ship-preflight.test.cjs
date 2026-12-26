'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const p = require('./g94-fast-ship-profile.json');
const {checkSource,checkEnvironment,inspectContainer} = require('./g94-fast-ship-preflight.cjs');
test('disabled environment is accepted without granting production readiness',()=>{
 assert.equal(p.productionReady,false);
 assert.equal(checkEnvironment({}).ok,true);
 assert.equal(checkEnvironment(p.disabledEnvironment).ok,true);
});
test('each explicit deletion authorization is rejected independently',()=>{
 for (const [key,value] of Object.entries(p.disabledEnvironment)) {
  const active = /SCOPES$|_SCOPE$/.test(key)?'identity:admin':/RELEASE/.test(key)?'approved':value==='validate'?'execute':'true';
  assert.equal(checkEnvironment({...p.disabledEnvironment,[key]:active}).ok,false,key);
 }
});
test('scoped authorization cannot bypass disabled global flags',()=>{
 const r = checkEnvironment({...p.disabledEnvironment,OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_RELEASE:'approved',OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES:'identity:admin'});
 assert.equal(r.ok,false);
 assert.ok(r.violations.includes('OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_RELEASE'));
});
test('unknown release switch fails closed and values are never returned',()=>{
 const r=checkEnvironment({OPTIMUS_AUTO_CLEAN_NEW_RELEASE:'approved',UNRELATED_SECRET:'private'});
 assert.deepEqual(r.violations,['OPTIMUS_AUTO_CLEAN_NEW_RELEASE']);
 assert.ok(!JSON.stringify(r).includes('private'));
});
test('arbitrary and dirty checkout cannot stand in for the qualified commit',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'g94-readonly-'));
 try {
  const git=a=>execFileSync('git',['-C',root,...a],{stdio:'pipe'});
  git(['init']);fs.writeFileSync(path.join(root,'fixture'),'a');git(['add','fixture']);
  git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture']);
  assert.equal(checkSource(root).ok,false);
  fs.writeFileSync(path.join(root,'untracked'),'a');assert.equal(checkSource(root).clean,false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('container arguments are validated before calling Docker',()=>{
 assert.throws(()=>inspectContainer('--help'),/invalid_container_name/);
});
test('profile pins the full delta and full candidate tree',()=>{
 assert.equal(p.delta.length,39);
 assert.equal(new Set(p.delta.map(x=>x.path)).size,39);
 assert.match(p.candidate.tree,/^[a-f0-9]{40}$/);
 for(const x of p.delta)assert.match(x.blob,/^[a-f0-9]{40}$/);
 for(const file of ['Dockerfile','package.json','package-lock.json','scripts/apply-baileys-retry-hotfix.cjs'])assert.ok(p.delta.some(x=>x.path===file));
});
