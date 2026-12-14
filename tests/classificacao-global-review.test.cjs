"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {classificarCategoriaOferta,avaliarEvidenciaCategoria}=require("../marketplaces/inteligencia/classificador-categorias");
const {analisarDestinosOferta}=require("../modules/engine/distributor/distributor.service");
const {idSubcategoria}=require("../marketplaces/inteligencia/evidencia-funcional");
const changed=require("./fixtures/classificacao-global-255-review.json").records;
const pending=require("./fixtures/classificacao-global-156-review.json").records;
const corpus=require("./fixtures/classificacao-global-corpus.json").publications;

test("as 255 reclassificações são verificadas por categoria, dimensões e destinos",()=>{
 const oldLog=console.log;
 try {
  console.log=()=>{};
  for(const row of changed){
   const oferta={titulo:row.title,marketplace:row.market,categoria:classificarCategoriaOferta({titulo:row.title,marketplace:row.market})};
   const e=avaliarEvidenciaCategoria(oferta);
   assert.equal(oferta.categoria,row.reviewedPrimary,row.title);
   assert.equal(e?.subcategoria||null,row.reviewedSubcategory,row.title);
   assert.deepEqual(e?.categoriasSecundarias||[],row.reviewedSecondary,row.title);
   const sub=e?.subcategoria?idSubcategoria(e.categoria,e.subcategoria):null;
   const destinos=[
    {id:"pai",ativo:true,categorias:[row.reviewedPrimary]},
    {id:"pai_e_filho",ativo:true,categorias:[row.reviewedPrimary],subcategorias:sub?[sub]:[],aceitarSecundarias:true},
    {id:"filho",ativo:true,categorias:[],subcategorias:sub?[sub]:[]},
    {id:"errado",ativo:true,categorias:["categoria_inexistente"]}
   ];
   const contexto={destinosPorCliente:{fixture_a:destinos,fixture_b:[{id:"outro_workspace",ativo:true,categorias:["geral"]}]}};
   const result=analisarDestinosOferta("fixture_a",oferta,contexto).compativeis.map(x=>x.destino.id);
   assert.deepEqual(result,sub?["pai","pai_e_filho","filho"]:["pai","pai_e_filho"],row.title);
   assert.equal(new Set(result).size,result.length,row.title);
  }
 }finally{console.log=oldLog}
 assert.equal(changed.length,255);
});

test("triagem individual cobre os 156 casos sem perder recorrências",()=>{
 const indices=pending.flatMap(x=>x.indices);
 assert.equal(indices.length,156);
 assert.equal(new Set(indices).size,156);
 for(const row of pending){
  for(const index of row.indices)assert.equal(corpus[index].title,row.title);
  if(row.expected)assert.equal(classificarCategoriaOferta({titulo:row.title,marketplace:row.market}),row.expected,row.title);
  if(row.abstentionJustified)assert.equal(classificarCategoriaOferta({titulo:row.title,marketplace:row.market}),"Diversos",row.title);
 }
});

test("atributos existentes complementam títulos genéricos, com contradições retidas",()=>{
 const {normalizarOfertaUniversal}=require("../modules/inteligencia-universal/normalizacao.service");
 const {classificarCategoriaUniversal}=require("../modules/inteligencia-universal/categoria.service");
 const cases=[
  ["Produto X",{tipo:"Mesa",finalidade:"camping"},"Pesca e Camping"],
  ["Modelo X",{tipo:"Mochila",uso:"notebook"},"Computadores e Notebook"],
  ["Equipamento X",{tipo:"Kit lavagem automotiva"},"Automotivo"]
 ];
 for(const [titulo,atributos,expected]of cases){
  const offer={titulo,atributos};
  const before=structuredClone(offer);
  const result=classificarCategoriaUniversal(normalizarOfertaUniversal(offer));
  assert.equal(result.categoria,expected);
  assert.ok(result.fontes.includes("atributos"));
  assert.deepEqual(offer,before);
 }
 const conflict={titulo:"Produto X",atributos:[{nome:"tipo",valor:"Mesa de camping"},{nome:"tipo",valor:"Kit lavagem automotiva"}]};
 assert.equal(avaliarEvidenciaCategoria(conflict).categoria,"Diversos");
 assert.equal(avaliarEvidenciaCategoria({titulo:"Produto X",atributos:{tipo:"Mesa de camping",uso:"produto erótico"}}).categoria,"Diversos");
 assert.notEqual(avaliarEvidenciaCategoria({titulo:"Perfume X",atributos:{tipo:"Mesa de camping"}})?.categoria,"Pesca e Camping");
});

test("normalização não cria identidade por marca ou cifra",()=>{
 assert.equal(classificarCategoriaOferta({titulo:"Vara Tambamax Albatroz 2,40mt Carbono 50lbs Pesqueiro Tamba"}),"Pesca e Camping");
 assert.equal(classificarCategoriaOferta({titulo:"R$ 473 no PIX"}),"Diversos");
 const {familiaContextual}=require("../marketplaces/inteligencia/evidencia-funcional");
 assert.equal(familiaContextual("marine master ex60"),null);
});

test("projeção nos dez destinos atuais sanitizados preserva geral e não duplica",()=>{
 const snapshot=require("./fixtures/classificacao-global-destinos-audit.json");
 const origem=snapshot.workspace;
 const results=[];
 const old=console.log;
 try{console.log=()=>{};
 for(const row of changed){
  const source=corpus[row.index];
  assert.equal(source.title,row.title);
  const base={titulo:row.title,marketplace:row.market,categoria:source.baselineCategory};
  const current={...base,categoria:classificarCategoriaOferta(base)};
  const context={destinosPorCliente:{[origem]:snapshot.destinations}};
  const project=offer=>analisarDestinosOferta(origem,offer,context).compativeis.map(x=>x.destino.id);
  const before=project(base),after=project(current);
  const geral=snapshot.destinations.filter(x=>x.ativo&&x.categorias.includes("geral")).map(x=>x.id);
  assert.deepEqual(before.filter(x=>geral.includes(x)),after.filter(x=>geral.includes(x)),row.title);
  assert.equal(new Set(after).size,after.length,row.title);
  results.push({index:row.index,before,after});
 }}finally{console.log=old}
 assert.equal(results.length,255);
 assert.equal(snapshot.destinations.length,10);
});

test("mudanças entre categorias específicas preservam a identidade e a eletrificação",()=>{
 const rows=require("./fixtures/classificacao-global-specific-review.json").records;
 for(const row of rows)assert.equal(classificarCategoriaOferta({titulo:row.title,marketplace:row.market}),row.expected,row.title);
 assert.equal(rows.length,25);
});
