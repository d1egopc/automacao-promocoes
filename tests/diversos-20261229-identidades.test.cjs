"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { classificarCategoriaOferta: classificar } = require("../marketplaces/inteligencia/classificador-categorias");
const casos = [
 ["Vaso Decorado com Gemas de Vidro", "Casa, Móveis e Decoração"],
 ["Colmeia Organizadora de Gaveta Clean", "Casa, Móveis e Decoração"],
 ["Organizador de Gavetas Transparente", "Casa, Móveis e Decoração"],
 ["Arara Dupla para Roupas Madeira", "Casa, Móveis e Decoração"],
 ["Assento Sanitário Oval", "Casa, Móveis e Decoração"],
 ["Cofre MDF Desafio 10 Mil", "Casa, Móveis e Decoração"],
 ["BOLD Wafer Sabor Avelã 10g de Proteína 40g", "Esporte e Suplementos"],
 ["Creatine Turbo 500g Refil Black Skull USA", "Esporte e Suplementos"],
 ["Taurina 1500g Alta Concentração 60 Cápsulas", "Esporte e Suplementos"],
 ["Numbuzin No.9 Glow Boosting Toner 150ml", "Perfumaria, Farmácia e Beleza"],
 ["Kit Tônico Rapunzel Bemdita Ghee Lola Cosmetics", "Perfumaria, Farmácia e Beleza"],
 ["Óleo Rosa Rubiginosa Puro", "Perfumaria, Farmácia e Beleza"],
 ["Óleo de Rosa Mosqueta Puro", "Perfumaria, Farmácia e Beleza"],
 ["Modelador de Cachos Infinity Mondial", "Perfumaria, Farmácia e Beleza"],
 ["Kit Fran By Franciny Ehlke Bride", "Perfumaria, Farmácia e Beleza"],
 ["Régua de Extensão Elétrica 6 Tomadas", "Iluminação e Elétrica"],
 ["Filtro Linha 10A", "Iluminação e Elétrica"],
 ["Vanish Crystal White Refil 1kg", "Limpeza"],
 ["Bateria Wap Li-ion 1500mah 12v", "Ferramentas"],
 ["Piscina Estrutural Infantil Mor 1000 L", "Brinquedos e Artigos Infantis"],
 ["Piscina Inflável Infantil 460L", "Brinquedos e Artigos Infantis"],
];
for (const [titulo, categoria] of casos) test(`identidade de fallback: ${titulo}`, () => {
 assert.equal(classificar({ titulo, marketplace: "shopee" }), categoria);
});
test("identidades não substituem uma regra já reconhecida", () => {
 assert.equal(classificar({ titulo: "Notebook com bateria Wap de brinde" }), "Computadores e Notebook");
 assert.equal(classificar({ titulo: "Wafer de chocolate com proteína" }), "Alimentos e Mercearia");
});
test("identidades conflitantes e texto sem produto permanecem incertos", () => {
 assert.equal(classificar({ titulo: "Vaso Decorado e Taurina Cápsulas" }), "Diversos");
 assert.equal(classificar({ titulo: "Objeto modelo QX" }), "Diversos");
});
