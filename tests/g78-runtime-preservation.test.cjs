const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const origin='ea646879d6167a9a935d65bff018d1a9aec7699b';
const file='modules/engine/importer/importer.service.js';
const runtime=cp.execFileSync('git',['show',origin+':'+file],{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024});
const candidate=fs.readFileSync(path.join(root,file),'utf8');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function functions(s){
 const matches=[...s.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)\(/gm)];
 return new Map(matches.map((m,i)=>[m[1],s.slice(m.index,matches[i+1]?.index||s.indexOf('\nmodule.exports =',m.index)).trim()]));
}
test('conteúdo de origem coincide com o hash root G78, não com uma árvore presumida',()=>{
 assert.equal(hash(runtime),'e4d9d8fd6bfde76942c58902058cd260492fd3a09bc4f7b2af75e64c5cd827e3');
 const classifier=cp.execFileSync('git',['show',origin+':marketplaces/inteligencia/classificador-categorias.js'],{cwd:root});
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
