'use strict';
const t=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),c=require('node:crypto'),cp=require('node:child_process');
const pkg=process.env.SIGNAL_PROFILE_PACKAGE||path.resolve(__dirname,'../../outputs/g67-protected-build-profile/package-review');
const repo=process.env.SIGNAL_REPO||String.raw`C:\Users\Liva D1EGOPC\.codex\worktrees\g67-signal-incident\backend`;
const policy=JSON.parse(fs.readFileSync(path.join(pkg,'ci-signing-policy.json'))),profile=policy.libsignalLogAggregation;
const hash=b=>c.createHash('sha256').update(b).digest('hex'),proof={name:profile.name,sha256:hash(Buffer.from(JSON.stringify(profile)))};
const source=fs.readFileSync(path.join(pkg,'ops/maintenance/deployment.cjs'),'utf8');
const body=source.slice(source.indexOf('function ciSignerScope('),source.indexOf('\nfunction approvedRelease('));
const ctx={hash,Buffer,requireOk:(ok,msg)=>{if(!ok)throw Error(msg)},ciRuntimePath:/^(?:index\.js|(?:modules|utils|marketplaces|optimus-capture)\/[A-Za-z0-9._/-]+)$/,ciForbiddenPath:/^(?:\.github\/|scripts\/|ops\/maintenance\/|docs\/|AGENTS\.md$|Dockerfile(?:\..*)?$|package(?:-lock)?\.json$|\.env(?:\.|$))/};
vm.runInNewContext(body+';this.check=ciSignerScope;',ctx);
const signer=require(path.join(repo,'scripts/maintenance-ci-sign.cjs'));
function release(){return {approvalMode:'ci-incremental',provenance:{repo:policy.repo,branch:policy.branch,workflow:policy.workflow},baseSha:profile.baseSha,base:{digest:profile.baseImage},runtimeFiles:Object.keys(profile.runtimeHashes).sort(),ci:{closedBuildProfile:{...proof}}}}
const check=(r,p=policy)=>{signer.validateRelease(r);ctx.check(r,p)};
t('exact closed source and policy accepted by existing signer and Maintenance scope',()=>a.doesNotThrow(()=>check(release())));
for(const [name,mutate] of [
 ['wrong base',r=>r.baseSha='0'.repeat(40)],['wrong image',r=>r.base.digest='sha256:'+'0'.repeat(64)],
 ['added runtime',r=>r.runtimeFiles.push('modules/extra.js')],['changed script',r=>r.runtimeFiles[1]='scripts/unapproved.cjs'],
 ['missing proof',r=>delete r.ci.closedBuildProfile],['changed proof',r=>r.ci.closedBuildProfile.sha256='0'.repeat(64)],
 ['wrong provenance',r=>r.provenance.branch='other'],['policy mutation',r=>r.policyUpdate={}]
])t('reject '+name,()=>{const r=release();mutate(r);a.throws(()=>check(r))});
t('root policy cannot authorize a broader profile',()=>{const p=structuredClone(policy);p.libsignalLogAggregation.runtimeHashes['scripts/unapproved.cjs']='a'.repeat(64);a.throws(()=>ctx.check(release(),p),/ci_runtime_scope_denied/)});
t('normal CI paths remain accepted and arbitrary scripts remain rejected',()=>{const r=release();delete r.ci.closedBuildProfile;r.runtimeFiles=['modules/unrelated.js'];a.doesNotThrow(()=>check(r));r.runtimeFiles=['scripts/unapproved.cjs'];a.throws(()=>check(r))});
t('existing protected procedure, signature, bundle and matrix checks are retained verbatim',()=>{
 const old=fs.readFileSync(path.join(pkg,'tests/submitter-before.cjs'),'utf8');
 const next=fs.readFileSync(path.join(pkg,'optimus-release-submit.cjs'),'utf8');
 for(const s of ['if (!crypto.verify(null, payload, key, Buffer.from(envelope.signature, "base64"))) fail("invalid_build_signature");','fail("ci_trusted_procedure_changed");','if (H(bundle) !== request.bundleSha256) fail("ci_bundle_hash_mismatch");','fail("ci_guardian_matrix_mismatch");','verifyProtectedTestHash(H(candidate), result.status===0?H(result.stdout):null, false);']){a.ok(old.includes(s),s);a.ok(next.includes(s),s)}
});
t('build is restricted to build-only with exact base and before/after dependency hashes',()=>{
 const s=fs.readFileSync(path.join(repo,'scripts/deploy-backend-vps-manual.sh'),'utf8');
 const b=s.slice(s.indexOf('if [[ "$guardian_mode" == libsignal_log_aggregation ]]; then'),s.indexOf('test -n "$guardian_runtime"'));
 const bash=process.platform==='win32'?String.raw`C:\Program Files\Git\bin\bash.exe`:'bash';
 for(const [mode,base,image,runtime,ok] of [['true',profile.baseSha,profile.baseImage,Object.keys(profile.runtimeHashes).sort().join(','),true],['false',profile.baseSha,profile.baseImage,Object.keys(profile.runtimeHashes).sort().join(','),false],['true','0'.repeat(40),profile.baseImage,Object.keys(profile.runtimeHashes).sort().join(','),false],['true',profile.baseSha,'sha256:'+'0'.repeat(64),Object.keys(profile.runtimeHashes).sort().join(','),false]]){
  const r=cp.spawnSync(bash,['-c','set -e\n'+b],{env:{...process.env,guardian_mode:profile.name,build_only:mode,BASE_SHA:base,BASE_IMAGE:image,guardian_runtime:runtime},encoding:'utf8'});a.equal(r.status===0,ok,r.stderr);
 }
 for(const d of Object.values(profile.dependencies))for(const h of Object.values(d))a.ok(s.includes(h));
 for(const h of Object.values(profile.preservedDependencies))a.ok(s.includes(h));
});
