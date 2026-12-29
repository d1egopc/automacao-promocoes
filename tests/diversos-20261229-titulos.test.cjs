"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { tituloComercialUniversalValido: valido, tituloPublicitarioOuInstrucao: propaganda } = require("../modules/radar/comercial-precedencia");
const recusados = ["Amazon.com.br Algo deu errado", "Amazon.com.br: Algo deu errado!", "Algo deu errado. Tente novamente", "Página não encontrada", "16 CONTO CADA PEITA BÁSICA", "16 contos cada camiseta básica", "SUPORTA ATÉ 2 TONELADAS!!", "Suporta até 200 kg"];
for (const titulo of recusados) test(`rejeita título sem produto: ${titulo}`, () => {
 for (const marketplace of ["mercadolivre", "shopee", "amazon", "magalu", "aliexpress", "awin"]) {
  assert.equal(propaganda(titulo, marketplace), true);
  assert.equal(valido(titulo, { marketplace }), false);
 }
});
const legitimos = ["Macaco hidráulico jacaré suporta até 2 toneladas", "Camiseta básica masculina algodão tamanho M", "Kit 3 camisetas básicas Hering 16 reais cada", "Camiseta com estampa Algo deu errado tamanho G", "Livro Algo deu errado edição ilustrada", "Suporte articulado para monitor suporta até 10 kg", "Balança digital suporta até 200 kg", "Smart TV Samsung 55 polegadas processador Crystal 4K", "Tablet Samsung Galaxy Tab A9 infantil 64GB", "Shampoo infantil Johnson 400ml", "Kit Shampoo Automotivo Vonixx para lavar moto", "Notebook Lenovo Ideapad Intel Core i5", "Perfume Feminino Lancôme 100ml", "Vara para molinete 1,80m 8-17lbs", "Cabo USB Amazon Basics 1 metro"];
for (const titulo of legitimos) test(`preserva título legítimo: ${titulo}`, () => assert.equal(valido(titulo, {marketplace:"amazon"}), true));
test("continua rejeitando vazio, cupom e instrução", () => {
 for(const titulo of ["", "   ", "Cupom GANHE10", "Clique no link", "Produto Amazon"]) assert.equal(valido(titulo,{marketplace:"amazon"}),false);
});
