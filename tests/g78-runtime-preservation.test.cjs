const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const origin='ea646879d6167a9a935d65bff018d1a9aec7699b';
const file='modules/engine/importer/importer.service.js';
const runtime=fs.readFileSync(path.join(__dirname,'fixtures/g78-runtime/importer.service.source.txt'),'utf8');
const candidate=fs.readFileSync(path.join(root,file),'utf8');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function functions(s){
 const matches=[...s.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)\(/gm)];
 return new Map(matches.map((m,i)=>[m[1],s.slice(m.index,matches[i+1]?.index||s.indexOf('\nmodule.exports =',m.index)).trim()]));
}
test('conteúdo de origem coincide com o hash root G78, não com uma árvore presumida',()=>{
 assert.equal(hash(runtime),'e4d9d8fd6bfde76942c58902058cd260492fd3a09bc4f7b2af75e64c5cd827e3');
 const classifier=fs.readFileSync(path.join(__dirname,'fixtures/g78-runtime/classificador-categorias.source.txt'));
 assert.equal(hash(classifier),'1fd58da388e59329d9e6bdf9aae3426635ad9b68eb87aa97d95c7d7de781b00a');
});
test('todas as funções do importer produtivo exceto as duas da V2 permanecem idênticas',()=>{
 const before=functions(runtime),after=functions(candidate),changed=[];
 assert(before.size>100);assert.deepEqual([...after.keys()],[...before.keys()]);
 for(const [name,body] of before)if(body!==after.get(name))changed.push(name);
 assert.deepEqual(changed,['resolverCategoriaEngine','normalizarOfertaImportada']);
 assert.equal(runtime.slice(runtime.indexOf('\nmodule.exports =')),candidate.slice(candidate.indexOf('\nmodule.exports =')));
});
test('conflito preserva título canônico da G78 e projeção técnica V2 juntos',()=>{
 assert(candidate.includes('metadata: metadataClassificacao, titulo: tituloCanonicoCategoria ? `${tituloParaCategoria} ${tituloCanonicoCategoria}` : tituloParaCategoria'));
 assert(!candidate.includes('<<<<<<<'));assert(!candidate.includes('>>>>>>>'));
});
test('classificador mantém proteções e cobertura que já estavam na G78',()=>{
 const s=fs.readFileSync(path.join(root,'marketplaces/inteligencia/classificador-categorias.js'),'utf8');
 for(const term of ['"aparelho de barbear"','"secador e modelador"','"secador modelador"','"azeitonas"','conector|adaptador|interface|display|tela|painel|notebook'])assert(s.includes(term),term);
});
test('ordem ML, identidade, afiliação e retry passam na G78 real e na candidata',()=>{
 const hook=`const M=require('node:module'),fs=require('node:fs'),path=require('node:path');
 const original=M._extensions['.js'],target=path.resolve('modules/engine/importer/importer.service.js');
 M._extensions['.js']=(m,f)=>f===target?m._compile(fs.readFileSync('tests/fixtures/g78-runtime/importer.service.source.txt','utf8'),f):original(m,f);
 require('./tests/mercadolivre-work-backend-order.test.js');`;
 for(const args of [['-e',hook],['tests/mercadolivre-work-backend-order.test.js']]){
  const r=cp.spawnSync(process.execPath,args,{cwd:root,env:process.env,encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,r.stdout+r.stderr);
  assert.match(r.stdout,/mercadolivre-work-backend-order.test.js ok/);
 }
});
