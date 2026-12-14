"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {normalizarOfertaImportada}=require("../modules/engine/importer/importer.service");
const {avaliarEvidenciaCategoria,classificarCategoriaOferta}=require("../marketplaces/inteligencia/classificador-categorias");
const {camposClassificacaoProduto,taxonomiaContextual}=require("../marketplaces/inteligencia/evidencia-funcional");
const {classificarCategoriaUniversal}=require("../modules/inteligencia-universal/categoria.service");
const {analisarDestinoOferta}=require("../utils/destinos");
const fixture=require("./fixtures/classificacao-global-g78-producao.json");
const {entrada}=require("./fixtures/classificacao-atributos-entrada.cjs");
test("normalizador mantém campos técnicos e selo já validado do mesmo produto",()=>{
 const {job,raw}=entrada(),n=normalizarOfertaImportada(raw,job);
 assert.ok(n.metadata.provaTituloTecnicoValidada);
 assert.equal(n.metadata.produto.marca,raw.marca);assert.equal(n.metadata.produto.modelo,raw.modelo);
 assert.equal(n.metadata.produto.tipoProduto,"Mochila");
 assert.deepEqual(n.metadata.produto.atributos,[{nome:"Finalidade",valor:"notebook"}]);
 assert.equal(n.categoriaMarketplace,raw.categoriaMarketplace);
 assert.equal(n.metadata.produto.categoriaMarketplace,raw.categoriaMarketplace);
 assert.equal(n.categoria,"Computadores e Notebook");
 assert.equal(classificarCategoriaUniversal(n).categoria,"Computadores e Notebook");
 for(const k of ["preco","cupom","imagem","linkAfiliado","linkOriginal"])assert.equal(n[k],raw[k],k);
});
test("título e atributos sem prova válida não autorizam retenção a virar oferta publicada",()=>{
 for(const options of [{prova:false},{divergente:true}]){
  const {job,raw}=entrada(options),n=normalizarOfertaImportada(raw,job);
  assert.equal(n.titulo,"");assert.equal(n.categoria,"Diversos");
  assert.equal(n.metadata.produto.tipoProduto,undefined);
  assert.equal(n.categoriaMarketplace,undefined);
 }
});
test("JSON persistido não recebe selo de proveniência ao passar pelo normalizador",()=>{
 const {job,raw}=entrada();const parsed=JSON.parse(JSON.stringify(raw));
 const n=normalizarOfertaImportada(parsed,job);assert.equal(n.categoriaMarketplace,undefined);
 assert.notEqual(avaliarEvidenciaCategoria(n)?.origem,"marketplace_oficial");
});
test("projeção de atributos limita dimensão e ignora campos comerciais e objetos",()=>{
 const p=camposClassificacaoProduto({attributes:[{name:"Uso",value_name:"camping"},{name:"preco",value:1},
  {name:"Finalidade",value:{texto:"outro"}},{name:"token",value:"segredo"}],marca:"M".repeat(1000)});
 assert.deepEqual(p.atributos,[{nome:"Uso",valor:"camping"}]);assert.equal(p.marca.length,240);
 assert.equal(camposClassificacaoProduto({attributes:Array.from({length:100},()=>({name:"Uso",value:"pesca"}))}).atributos.length,32);
});
const cases=[
 ["349116","Pesca e Camping"],["348654","Ferramentas"],["349103","Perfumaria, Farmácia e Beleza"],
 ["348210","Papelaria e Livros"],["349091","Ferramentas"],["349096","Perfumaria, Farmácia e Beleza"],
 ["349138","Roupas e Moda Feminina"],["343456","Games e Console"],["343450","Periféricos"],["343427","Periféricos"],
 ["349039","Diversos"],["349108","Casa, Móveis e Decoração"],["343439","Computadores e Notebook"]
];
for(const [id,expected]of cases)test("caso real sanitizado "+id+" sem liberar identidade retida",()=>{
 const r=fixture.rows.find(x=>x.offer===id);assert.ok(r);
 // Importador é avaliado separadamente para diagnóstico; não substitui o título publicado.
 const titulo=r.title||r.importer?.titulo;
 assert.equal(classificarCategoriaOferta({titulo,marketplace:r.marketplace}),expected);
 if(!r.title)assert.equal(classificarCategoriaOferta({titulo:"",marketplace:r.marketplace}),"Diversos");
 if(expected!=="Diversos"){
  const result=classificarCategoriaUniversal({titulo,marketplace:r.marketplace});
  if(result.subcategoria)assert.ok(taxonomiaContextual[expected]?.some(x=>x.id===require("../marketplaces/inteligencia/evidencia-funcional").idSubcategoria(expected,result.subcategoria)));
  assert.equal(analisarDestinoOferta({ativo:true,categorias:[expected]}, {titulo,marketplace:r.marketplace,categoria:expected}).aceita,true);
 }
});
test("finalidade não é herdada de manual, peça, brinquedo ou marca isolada",()=>{
 for(const titulo of ["Manual da chave para tubos","Miniatura de aparador de pelos","Bits de videogame","Philips","Dolce Gabbana Light Blue"]){
  assert.equal(avaliarEvidenciaCategoria({titulo})?.subcategoria,undefined,titulo);
 }
 for(const titulo of ["Produto Amazon","Produto Shopee","Produto AliExpress"]){
  assert.equal(classificarCategoriaOferta({titulo}),"Diversos");
 }
 for(const categoria of ["Amazon","Shopee","AliExpress"]){
  assert.equal(classificarCategoriaOferta({categoria,titulo:""}),"Diversos");
 }
});

test("os oito títulos ausentes são registros retidos, não ofertas publicadas",()=>{
 const blank=fixture.rows.filter(r=>!r.title);assert.equal(blank.length,8);
 for(const r of blank)assert.equal(r.observed.offers.status,"retida_v2",r.offer);
 const counts={};for(const r of fixture.rows){const k=r.observed.offers.status||r.observed.jobs.status;counts[k]=(counts[k]||0)+1;}
 assert.deepEqual(counts,{retida_v2:13,fila:10,retida:2});
});

test("atributos originais permanecem intactos, inclusive os não consumidos pelo classificador",()=>{
 const {job,raw}=entrada();raw.metadata.produto.atributos={tipo:"Mochila",finalidade:"notebook",codigoFabricante:"fixture-123",campoNaoClassificatorio:{valor:7}};
 const before=structuredClone(raw.metadata.produto);
 const n=normalizarOfertaImportada(raw,job);
 assert.deepEqual(n.metadata.produto.atributos,before.atributos);
 assert.deepEqual(raw.metadata.produto,before);
 assert.equal(n.categoria,"Computadores e Notebook");
});

test("tipo de cuidado humano não substitui finalidade animal explícita",()=>{
 for(const titulo of ["Aparador de pelos para cachorro","Kit 4 toalhas de banho para gatos"]){
  const categoria="Pet Shop e Fazendinha";
  assert.equal(classificarCategoriaOferta({titulo,categoria}),categoria);
  assert.notEqual(avaliarEvidenciaCategoria({titulo})?.categoria,"Perfumaria, Farmácia e Beleza");
  assert.notEqual(avaliarEvidenciaCategoria({titulo})?.categoria,"Casa, Móveis e Decoração");
 }
});
