const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'submitter.cjs'),'utf8');
const start=src.indexOf('    const exactG72Reconciliation =');
const end=src.indexOf('    if (sourceHash !== installedHash',start);
assert.ok(start>0&&end>start);
const code=src.slice(start,end)+'\nexactG72Reconciliation';
const original={file:'scripts/deploy-backend-vps-manual.sh',request:{baseSha:'a7ff535de79a213877bae52ead10e79ee7fa879d',baseImage:'sha256:3d19632930e3be65bee1a7e007232c970723d7f2dbc1033246dba730aa7051ed',sourceSha:'3bf5db3fb864f3749a2404b2afe77c35c3284a1c'},sourceHash:'7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6',installedHash:'7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d'};
test('aceita apenas o par comprovado de procedimentos',()=>assert.equal(vm.runInNewContext(code,structuredClone(original)),true));
for(const key of ['file','baseSha','baseImage','sourceSha','sourceHash','installedHash'])test('recusa divergencia em '+key,()=>{
 const c=structuredClone(original);if(key in c.request)c.request[key]='divergente';else c[key]='divergente';
 assert.equal(vm.runInNewContext(code,c),false);
});
test('demais arquivos mantem comparacao de hash',()=>assert.match(src.slice(end,end+140),/sourceHash !== installedHash && !exactG72Reconciliation/));
