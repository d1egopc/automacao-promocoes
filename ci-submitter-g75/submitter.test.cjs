const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),p=require('node:path');
const s=fs.readFileSync(p.join(__dirname,'submitter.cjs'),'utf8');
const start=s.indexOf('    const exactG75Reconciliation ='),end=s.indexOf('    if (sourceHash !== installedHash',start);
const code=s.slice(start,end)+'\nexactG75Reconciliation';
const original={file:'scripts/deploy-backend-vps-manual.sh',source:'fixture',request:{baseSha:'f87a26cb314ceb9ee3313bbd69790aff2549275f',baseImage:'sha256:5ee04ab3c754e27c5050f3c1c14111df82f71ec25c4c46ef000c50470d525c7c',sourceSha:'c'.repeat(40)},sourceHash:'7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6',installedHash:'7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d'};
function evalua(o,tree='38375a3d8f1e1f540b01b598438d1175a61cbb43'){return vm.runInNewContext(code,{...structuredClone(o),git:()=>tree});}
test('aceita somente base e arvore aprovadas',()=>a.equal(evalua(original),true));
for(const key of ['file','baseSha','baseImage','sourceHash','installedHash'])test('rejeita '+key,()=>{const x=structuredClone(original);if(key in x.request)x.request[key]='divergente';else x[key]='divergente';a.equal(evalua(x),false)});
test('rejeita outra arvore',()=>a.equal(evalua(original,'a'.repeat(40)),false));
test('preserva verificacao dos outros arquivos',()=>a.match(s.slice(end,end+180),/sourceHash !== installedHash && !exactG72Reconciliation && !exactG73Reconciliation && !exactG74Reconciliation && !exactG75Reconciliation/));
