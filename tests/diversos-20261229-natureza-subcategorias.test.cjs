"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { classificarCategoriaOferta, avaliarEvidenciaCategoria } = require("../marketplaces/inteligencia/classificador-categorias");
const { classificarCategoriaUniversal } = require("../modules/inteligencia-universal/categoria.service");
const { taxonomiaContextual, idSubcategoria } = require("../marketplaces/inteligencia/evidencia-funcional");
const casos = [
 ["Lousa Mágica Tela LCD Tablet Infantil De Escrever E Desenhar 8.5 Polegadas brinquedo", "Brinquedos e Artigos Infantis"],
 ["Smart TV 4K 55 LG NANO UHD Processador alpha7 HDR10 Xbox", "Audio TV"],
 ["Kit Produto para Lavar Moto Cera Shampoo Desengraxante Pretinho", "Automotivo"],
 ["Guelph Kit Mochila Escolar Infantil de Rodinhas 3 Peças com Estojo", "Papelaria e Livros", "escolar_escritorio"],
 ["Bolsa Escolar Reforçada", "Papelaria e Livros", "escolar_escritorio"],
 ["Smartwatch Samsung Galaxy Fit3 Display 1.6 Grafite", "Eletrônicos", "relogios_inteligentes"],
 ["Smartband Xiaomi Mi Band 9", "Eletrônicos", "relogios_inteligentes"],
 ["Relógio inteligente feminino Bluetooth", "Eletrônicos", "relogios_inteligentes"],
 ["Pulseira inteligente com monitor cardíaco", "Eletrônicos", "relogios_inteligentes"],
 ["Apple Watch SE GPS", "Eletrônicos", "relogios_inteligentes"],
 ["OLEVS Relógio Feminino Quadrado Aço Inoxidável Dourado", "Roupas e Moda Feminina", "acessorios_moda"],
 ["Relógio Masculino Analógico Aço Inoxidável", "Roupas e Moda Masculina", "acessorios_moda"],
 ["Relógio Analógico Aço Inoxidável", "Diversos"],
 ["Relógio Unissex Analógico", "Diversos"],
 ["Calça Pantalona Sensorial Marrant Elegante com Amarracion", "Roupas e Moda Feminina", "parte_inferior"],
 ["Calça Pantalona Masculina Linho", "Roupas e Moda Masculina", "parte_inferior"],
 ["Calça Pantalona Infantil Linho", "Roupas e Calçados Infantil", "parte_inferior"],
];
for(const [titulo,categoria,subcategoria] of casos) test(`natureza principal e subcategoria: ${titulo}`,()=>{
 for(const marketplace of ["mercadolivre","shopee","amazon","magalu","aliexpress","awin"]){
  const oferta={titulo,marketplace};
  assert.equal(classificarCategoriaOferta(oferta),categoria);
  const r=classificarCategoriaUniversal(oferta);
  assert.equal(r.categoria,categoria);
  if(subcategoria){
   assert.equal(r.subcategoria,subcategoria);
   assert.ok(taxonomiaContextual[categoria].some(x=>x.id===idSubcategoria(categoria,subcategoria)));
  }
 }
});
for(const [titulo,categoria] of [
 ["Tablet Android 64GB Tela 10 polegadas", "Computadores e Notebook"],
 ["Processador AMD Ryzen 5 7600X", "Gamer e Hardware"],
 ["Shampoo Infantil Johnson 400ml", "Perfumaria, Farmácia e Beleza"],
 ["Mochila para Notebook Lenovo 15 polegadas", "Computadores e Notebook"],
 ["Vara para Molinete 1,80m 8-17lbs", "Pesca e Camping"],
 ["Calça Poly Ripstop para pesca/mato/tática", "Pesca e Camping"],
])test(`controle de produto legítimo: ${titulo}`,()=>assert.equal(classificarCategoriaOferta({titulo}),categoria));
test("evidência focal corrige categoria contaminada, sem criar categoria principal",()=>{
 const r=avaliarEvidenciaCategoria({titulo:casos[0][0],categoria:"Computadores e Notebook"});
 assert.equal(r.categoria,"Brinquedos e Artigos Infantis");assert.equal(r.confianca,"alta");
 assert.equal(Object.keys(taxonomiaContextual).length,29);
});

test("livro e acessórios não assumem a identidade do relógio",()=>{
 assert.equal(classificarCategoriaOferta({titulo:"Livro sobre smartwatch feminino"}),"Papelaria e Livros");
 for(const titulo of ["Pulseira de silicone para smartwatch", "Carregador para Apple Watch", "Capa para Galaxy Watch"]){
  const oferta={titulo};
  assert.notEqual(avaliarEvidenciaCategoria(oferta)?.motivo,"relogio_inteligente_identificado");
  assert.notEqual(classificarCategoriaUniversal(oferta).subcategoria,"relogios_inteligentes");
 }
});
