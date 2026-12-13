const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),p=require('node:path');
const s=fs.readFileSync(p.join(__dirname,'submitter.cjs'),'utf8');
const start=s.indexOf('    const exactG73Reconciliation ='),end=s.indexOf('    if (sourceHash !== installedHash',start);
const code=s.slice(start,end)+'\nexactG73Reconciliation';
const original={file:'scripts/deploy-backend-vps-manual.sh',request:{baseSha:'3bf5db3fb864f3749a2404b2afe77c35c3284a1c',baseImage:'sha256:af3534a838fd318b48590a87e4469b5df59b6ba3e9ebfdee549a03faa2473408',sourceSha:'46121da69aedea20e1d7837ca976aee4b87e9f14'},sourceHash:'7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6',installedHash:'7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d'};
test('aceita somente par aprovado',()=>a.equal(vm.runInNewContext(code,structuredClone(original)),true));
for(const key of ['file','baseSha','baseImage','sourceSha','sourceHash','installedHash'])test('rejeita '+key,()=>{const x=structuredClone(original);if(key in x.request)x.request[key]='divergente';else x[key]='divergente';a.equal(vm.runInNewContext(code,x),false)});
test('outras divergências continuam bloqueadas',()=>a.match(s.slice(end,end+160),/sourceHash !== installedHash && !exactG72Reconciliation && !exactG73Reconciliation/));

