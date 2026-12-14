"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { classificarCategoriaOferta, avaliarEvidenciaCategoria } = require("../marketplaces/inteligencia/classificador-categorias");
const { classificarCategoriaUniversal } = require("../modules/inteligencia-universal/categoria.service");
const { classifyMulticategoryShadow } = require("../modules/inteligencia-universal/classification-v1.service");
const { analisarDestinoOferta } = require("../utils/destinos");

const casos = [
  ["Brilhante Lava-Roupas Perfume", "Limpeza"],
  ["Alicate Knipex", "Ferramentas"], ["Desencapador Felo", "Ferramentas"], ["Cinzel Vanquish", "Ferramentas"],
  ["Chaves de fenda Craftsman", "Ferramentas"], ["Cabo Strimer Lian Li", "Gamer e Hardware"],
  ["Combo Galaxy A57 e Watch", "Celulares e Smartphones", "Eletrônicos"],
  ["Galaxy Watch", "Eletrônicos"], ["Mochila Tática Militar", "Pesca e Camping"],
  ["Mochila Esportiva Olympikus", "Esporte e Suplementos"], ["Kit Lavagem Automotiva", "Automotivo"],
  ["GALAK Pasta Cremosa", "Alimentos e Mercearia"], ["Mesa de camping", "Pesca e Camping", "Casa, Móveis e Decoração"],
  ["Colchão inflável de camping", "Pesca e Camping", "Casa, Móveis e Decoração"],
  ["Mochila para musculação", "Esporte e Suplementos"], ["Mochila de notebook", "Computadores e Notebook"],
  ["Lanterna tática", "Pesca e Camping", "Iluminação e Elétrica"], ["Farolete de camping", "Pesca e Camping", "Iluminação e Elétrica"],
  ["Jogo de frigideiras", "Casa, Móveis e Decoração"]
];
for (const [titulo, categoria, secundaria] of casos) test(titulo, () => {
  const oferta = { titulo };
  assert.equal(classificarCategoriaOferta(oferta), categoria);
  const resultado = classificarCategoriaUniversal(oferta);
  assert.equal(resultado.categoria, categoria);
  const shadow = classifyMulticategoryShadow({offer: oferta, identity: { confirmed:true, identityKey:"teste" },
    factualTitle: {factual:true, title:titulo, source:"produto_confirmado"}, safety:{class:"general"}});
  assert.equal(shadow.principal, categoria);
  assert.deepEqual(shadow.affinities, secundaria ? [secundaria] : []);
  assert.equal(shadow.subcategory, resultado.subcategoria);
  assert.ok(resultado.subcategoria);
});

test("preferências explícitas e compatibilidade dos destinos", () => {
  const oferta = { titulo:"Mesa de camping", categoria:"Pesca e Camping", marketplace:"amazon" };
  const aceita = (cats, mais={}) => analisarDestinoOferta({ ativo:true, categorias:cats,...mais },oferta).aceita;
  assert.ok(aceita(["pesca_e_camping"]));
  assert.equal(aceita(["casa_moveis_e_decoracao"]),false);
  assert.ok(aceita(["casa_moveis_e_decoracao"], {aceitarSecundarias:true}));
  assert.ok(aceita([], {subcategorias:["pesca_e_camping/equipamentos_camping"]}));
  assert.equal(aceita([], {subcategorias:["casa_moveis_e_decoracao/cozinha_e_utensilios"]}),false);
  assert.equal(aceita(["casa_moveis_e_decoracao"], {aceitarSecundarias:true,marketplaces:["shopee"]}),false);
});

test("acessórios e preço isolado não recebem as dimensões do produto anunciado", () => {
  for (const titulo of ["Capa para Galaxy Watch", "Manual do alicate Knipex", "R$ 59 à vista", "Miniatura de mesa de camping"]) {
    assert.equal(avaliarEvidenciaCategoria({titulo})?.subcategoria,undefined);
  }
  assert.equal(classificarCategoriaOferta({titulo:"R$ 59 à vista"}),"Diversos");
});


test("IDs de subcategoria pertencem à categoria correta", () => {
  const {taxonomiaContextual} = require("../marketplaces/inteligencia/evidencia-funcional");
  const all = Object.values(taxonomiaContextual).flat().map(x=>x.id);
  assert.equal(new Set(all).size, all.length);
  const result=analisarDestinoOferta({ativo:true,categorias:[],subcategorias:["eletrodomesticos/lavanderia"]},
    {titulo:"Lava-Roupas em pó",categoria:"Limpeza",marketplace:"amazon"});
  assert.equal(result.aceita,false);
});

test("destinos elegíveis são unidos uma vez, com isolamento e opt-in", () => {
  const {analisarDestinosOferta}=require("../modules/engine/distributor/distributor.service");
  const destinations=[
    {id:"principal",ativo:true,categorias:["Pesca e Camping"],subcategorias:["pesca_e_camping/equipamentos_camping"],aceitarSecundarias:true},
    {id:"secundaria",ativo:true,categorias:["Casa, Móveis e Decoração"],aceitarSecundarias:true},
    {id:"sem_optin",ativo:true,categorias:["Casa, Móveis e Decoração"]},
    {id:"subcategoria",ativo:true,categorias:[],subcategorias:["pesca_e_camping/equipamentos_camping"]}
  ];
  const oferta={titulo:"Mesa de camping",categoria:"Pesca e Camping",marketplace:"amazon"};
  const contexto={destinosPorCliente:{fixture_a:destinations,fixture_b:[{id:"outro_tenant",ativo:true,categorias:["geral"]}]}};
  const result=analisarDestinosOferta("fixture_a",oferta,contexto);
  assert.deepEqual(result.compativeis.map(x=>x.destino.id),["principal","secundaria","subcategoria"]);
  assert.equal(new Set(result.compativeis.map(x=>x.destino.id)).size,result.compativeis.length);
});

test("famílias novas preservam limites e dados comerciais", () => {
  for(const titulo of ["Alicate de cutícula", "Isca inseticida 8cm 7g", "Brinquedo martelo infantil",
    "Manual de martelo de borracha", "Capa de alicate de pressão", "Camiseta com estampa martelo", "Perfume Alicate Knipex 100ml"]) {
    assert.notEqual(avaliarEvidenciaCategoria({titulo})?.categoria,"Ferramentas");
  }
  const input={titulo:"Mesa de camping",preco:45,cupom:"CAPTURADO",linkAfiliado:"https://example.test/afiliado"};
  const snapshot=structuredClone(input);
  classificarCategoriaUniversal(input);
  assert.deepEqual(input,snapshot);
});

test("tipos em conflito não ganham destino pela primeira regra",()=>{
 assert.equal(classificarCategoriaOferta({titulo:"Mesa de camping + kit lavagem automotiva"}),"Diversos");
 const input={titulo:"Produto X",atributos:{tipo:"Mesa",finalidade:"camping"}};
 const classified=classifyMulticategoryShadow({offer:input,identity:{confirmed:true,identityKey:"fixture"},
   factualTitle:{factual:true,title:input.titulo,source:"produto_confirmado"},safety:{class:"general"}});
 assert.equal(classified.principal,"Pesca e Camping");
});
test("jogos familiares preservam classificação após materialização",()=>{
 const titulo="UNO Jogo de cartas para Crianças, Família e Adultos, jogadores a partir de 7 anos";
 const first=classificarCategoriaOferta({titulo});
 assert.equal(first,"Brinquedos e Artigos Infantis");
 assert.equal(classificarCategoriaOferta({titulo,categoria:first}),first);
 for(const explicit of ["Jogo de cartas erótico infantil","Dildo para criança"]) {
   assert.equal(classificarCategoriaOferta({titulo:explicit}),"Diversos");
 }
});
