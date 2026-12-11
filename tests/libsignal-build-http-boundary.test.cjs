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
t('only the exact approved builder bytes are accepted',()=>a.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),'be26bd1dc1bb80c69d975c8628beeac49ff97f1849dd4a7a3acdd2e7f8798007'));
