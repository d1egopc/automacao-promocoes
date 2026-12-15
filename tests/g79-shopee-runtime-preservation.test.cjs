const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),cp=require('node:child_process'),crypto=require('node:crypto');
const H=b=>crypto.createHash('sha256').update(b).digest('hex');
const file='modules/engine/importer/adapters/shopee.adapter.js';
const oldLine='urlOriginalEngine = recuperado?.original || urlCandidato;';
const prodLine='urlOriginalEngine = recuperado?.original || candidato.link?.url_original || urlCandidato;';
const read=ref=>cp.execFileSync('git',['show',ref+':'+file]);
test('origem Git recompõe exatamente o hash Shopee observado pelo root',()=>{
 const base=read('498f000a933e328437fae384b31adc2c20475d6e').toString();
 assert.equal(base.split(oldLine).length,2);
 assert.equal(H(base.replace(oldLine,prodLine)),'2f1cf02abf5ac42c111db712ae951c78e7607d5e6e4188c8870e034784e4b7bf');
});
test('candidata conserva integralmente PR104 e a única linha produtiva comprovada',()=>{
 const reviewed=read('03ac6e14fca013c074fee86b414823804c685a98').toString();
 assert.equal(reviewed.split(oldLine).length,2);
 assert.equal(fs.readFileSync(file,'utf8'),reviewed.replace(oldLine,prodLine));
});
test('AliExpress conserva exatamente o delta já aprovado',()=>{
 assert.equal(H(fs.readFileSync('modules/engine/importer/adapters/aliexpress.adapter.js')),'24891f6476c97e7412ff9221d6e4b479a303abcae30a63d54e9ae36fa5a95b33');
});
test('validador compartilhado, Mensageiro e classificação não mudam',()=>{
 const paths=['modules/engine/importer/importer.service.js','modules/mensageiro','modules/inteligencia-universal','marketplaces/inteligencia','utils/destinos.js'];
 assert.equal(cp.execFileSync('git',['diff','498f000a933e328437fae384b31adc2c20475d6e','--name-only','--',...paths],{encoding:'utf8'}),'');
});
