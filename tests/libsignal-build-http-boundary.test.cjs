'use strict';
const t=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const source=fs.readFileSync(path.resolve(__dirname,'../scripts/deploy-backend-vps-manual.sh'),'utf8');
const start=source.indexOf('if [[ "$guardian_mode" == libsignal_log_aggregation ]]; then'),end=source.indexOf('test -n "$guardian_runtime"',start),input=source.slice(start,end);
const h=source.indexOf('# Image-only closed builds'),gate=source.slice(h,source.indexOf('\nfi',h)+4);
const base='3fae6900069f0cb0fe41f3e3e94475c342af2895',image='sha256:2358b30d9b123dcc1c7ffd628a316bdc52f55f06eb89aafedf5b0ec17ed3df6a',runtime='modules/whatsapp/signal-aggregation.cjs,scripts/apply-libsignal-log-aggregation.cjs';
const cases=[
 ['closed exact build can proceed with unavailable source HTTP',{build_only:'true',guardian_mode:'libsignal_log_aggregation',HTTP:'fail'},true,0],
 ['ordinary overlay build still requires HTTP',{build_only:'true',guardian_mode:'overlay',HTTP:'fail'},false,1],
 ['ordinary publication still requires HTTP',{build_only:'false',guardian_mode:'overlay',HTTP:'fail'},false,1],
 ['healthy ordinary build remains accepted',{build_only:'true',guardian_mode:'overlay',HTTP:'200'},true,1],
 ['healthy ordinary publication remains accepted',{build_only:'false',guardian_mode:'overlay',HTTP:'200'},true,1],
 ['closed profile cannot directly activate',{build_only:'false',guardian_mode:'libsignal_log_aggregation',HTTP:'200'},false,0],
 ['wrong source cannot select the exception',{build_only:'true',guardian_mode:'libsignal_log_aggregation',BASE_SHA:'0'.repeat(40)},false,0],
 ['wrong image cannot select the exception',{build_only:'true',guardian_mode:'libsignal_log_aggregation',BASE_IMAGE:'sha256:'+'0'.repeat(64)},false,0],
 ['extra runtime cannot select the exception',{build_only:'true',guardian_mode:'libsignal_log_aggregation',guardian_runtime:runtime+',index.js'},false,0]
];
for(const [name,env,ok,calls] of cases)t(name,()=>{const temp=fs.mkdtempSync(path.join(os.tmpdir(),'closed-http-fixture-'));try{const file=path.join(temp,'calls'),shell=p=>p.replaceAll('\\','/'),bash=process.platform==='win32'?String.raw`C:\Program Files\Git\bin\bash.exe`:'bash';const code='set -euo pipefail\ncurl() { printf x >> "$CALLS"; if [[ "$HTTP" == 200 ]]; then printf 200; else return 28; fi; }\n'+input+gate;const r=cp.spawnSync(bash,['-c',code],{env:{...process.env,BASE_SHA:base,BASE_IMAGE:image,guardian_runtime:runtime,HTTP:'fail',CALLS:shell(file),...env},encoding:'utf8'});a.equal(r.status===0,ok,r.stderr);a.equal(fs.existsSync(file)?fs.readFileSync(file).length:0,calls)}finally{fs.rmSync(temp,{recursive:true,force:true})}});
t('only the exact approved builder bytes are accepted',()=>a.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),'a1b28e3752c2bd9dbe954700659f0934d521c371b7b0578317e818dfa566efa5'));

// G68. Exercise the actual shell boundary and workflow against the PR 92 tree.
const queueFile='modules/whatsapp/socket-listener-lifecycle.service.js', queueBase='38b1bd309e6341a3bbfedc50f213aa7bf68f9c1f', queueImage='sha256:38111dff0021c65d707412840bc9d2f6f72324e992c094afbbcf716a7eceeb62';
const workflow=fs.readFileSync(path.resolve(__dirname,'../.github/workflows/deploy-backend-vps.yml'),'utf8');
const afterSign=workflow.slice(workflow.indexOf('# BEGIN closed libsignal build-only'),workflow.indexOf('# END closed libsignal build-only')).replace(/^ {10}/gm,'');
const src='d0ed9d251b98b3d1092f6fc217e948b1acd0ed6f';
function runQueue(body,overrides={}){
  const cwd=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'queue-g68-'));
  const dir=tmp.replaceAll('\\','/'), bash=process.platform==='win32'?String.raw`C:\Program Files\Git\bin\bash.exe`:'bash';
  try{
    for(const f of ['envelope.json','guardian-report.json','image-evidence.json'])
      fs.writeFileSync(path.join(tmp,f),JSON.stringify({runtimeFiles:[queueFile]}));
    const r=cp.spawnSync(bash,['-c','set -euo pipefail\ncurl(){ echo HTTP_REQUIRED >&2; return 28; }\n'+body+'\necho CONTINUE'],{cwd,encoding:'utf8',env:{
      ...process.env,BASE_IMAGE:queueImage,BASE_SHA:queueBase,guardian_runtime:queueFile,source_dir:'.',SOURCE_SHA:src,
      GITHUB_SHA:src,guardian_mode:'overlay',build_only:'true',closed_mode:'overlay',work:dir,RUNNER_TEMP:dir,
      GITHUB_OUTPUT:dir+'/output',release_id:'fixture',...overrides}});
    return r;
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
t('G68 approved builder + signed export are pinned',()=>{
  a.equal(require('node:crypto').createHash('sha256').update(workflow).digest('hex'),'7a3713dd37570ffc73d80e991cfcc32b2bd408e20fe3025fc66b79840fef2e7a');
  const r=runQueue(gate+'\ntest "$g68_queue_build" = true');a.equal(r.status,0,r.stderr);
  const w=runQueue(afterSign);a.equal(w.status,0,w.stderr);a.match(w.stdout,/publication=NOT_EXECUTED/);a.doesNotMatch(w.stdout,/CONTINUE/);
});
for(const [key,value] of Object.entries({BASE_SHA:base,BASE_IMAGE:image,guardian_runtime:queueFile+',index.js',build_only:'false',guardian_mode:'full_image'})){
  t('G68 still requires HTTP for other '+key,()=>{const r=runQueue(gate,{[key]:value});a.notEqual(r.status,0);a.match(r.stderr,/HTTP_REQUIRED/);});
}
t('G68 wrong hash or ancestry aborts before publication',()=>{
  for(const script of [gate,afterSign]){
    for(const env of [{SOURCE_SHA:queueBase,GITHUB_SHA:queueBase},{}]){
      const r=runQueue(env.SOURCE_SHA?script:script.replace('f9950095f0594c580f9c667dfcded896ab1cbbc9aaf68bedf815286788d7315a','0'.repeat(64)),env);
      a.notEqual(r.status,0);a.doesNotMatch(r.stdout,/CONTINUE/);
    }
  }
});
