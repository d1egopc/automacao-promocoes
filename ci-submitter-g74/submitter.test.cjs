const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),p=require('node:path');
const s=fs.readFileSync(p.join(__dirname,'submitter.cjs'),'utf8');
const start=s.indexOf('    const exactG74Reconciliation ='),end=s.indexOf('    if (sourceHash !== installedHash',start);
const code=s.slice(start,end)+'\nexactG74Reconciliation';
const original={file:'scripts/deploy-backend-vps-manual.sh',source:'fixture',request:{baseSha:'46121da69aedea20e1d7837ca976aee4b87e9f14',baseImage:'sha256:421c392cc1f43b567cacf50d1b0b9bee221f02e6c2aa226686e680e6913bed86',sourceSha:'c'.repeat(40)},sourceHash:'7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6',installedHash:'7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d'};
function evalua(o,tree='b47d07521787987c5134fa81a4a55854ccfb3091'){return vm.runInNewContext(code,{...structuredClone(o),git:()=>tree});}
test('aceita somente base e arvore aprovadas',()=>a.equal(evalua(original),true));
for(const key of ['file','baseSha','baseImage','sourceHash','installedHash'])test('rejeita '+key,()=>{const x=structuredClone(original);if(key in x.request)x.request[key]='divergente';else x[key]='divergente';a.equal(evalua(x),false)});
test('rejeita outra arvore',()=>a.equal(evalua(original,'a'.repeat(40)),false));
test('preserva verificacao dos outros arquivos',()=>a.match(s.slice(end,end+180),/sourceHash !== installedHash && !exactG72Reconciliation && !exactG73Reconciliation && !exactG74Reconciliation/));
