const assert = require("assert");
const { CATEGORIAS_OPTIMUS } = require("../marketplaces/inteligencia/categorias-globais");
const { CATEGORIAS_DESTINOS } = require("../marketplaces/inteligencia/categorias-destinos");
const { classificarCategoriaOferta } = require("../marketplaces/inteligencia/classificador-categorias");
const { classificarCategoriaUniversal } = require("../modules/inteligencia-universal/categoria.service");
const { montarOfertaUniversalEngine } = require("../modules/engine/oferta-universal.contract");
const {
  categoriaPermitidaNoDestino,
  destinoAceitaTodasCategorias
} = require("../utils/destinos");

const casos = [
  ["Truss Illuminate Oil | Óleo Capilar Finalizador para Controle de Frizz e Brilho | 60ml", "amazon", "Perfumaria, Farmácia e Beleza"],
  ["KIT 30/20/10/5 Unidades Adesivos Protetores de Ralo Tela Descartável Anti Entupimento e Insetos", "shopee", "Casa, Móveis e Decoração"],
  ["Hidrográfica com 24 Cores Estojo Cartão, Faber-Castell", "amazon", "Papelaria e Livros"],
  ["Kit 5 Formas De Pastel Fogazza Risole Conjunto Keita Salgados", "shopee", "Casa, Móveis e Decoração"],
  ["Puff Gigante Redondo", "shopee", "Casa, Móveis e Decoração"],
  ["Glade Difusor de Ambiente Toque de Maciez", "amazon", "Limpeza"],
  ["Maca Peruana 120 Cápsulas", "mercadolivre", "Esporte e Suplementos"],
  ["Perfume Paco Rabanne One Million", "magalu", "Perfumaria, Farmácia e Beleza"],
  ["Conjunto de 6 Canecas", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Pack Energy Gel Atlhetica Nutrition", "amazon", "Esporte e Suplementos"],
  ["Murdoku: 80 mistérios para resolver usando a lógica", "amazon", "Papelaria e Livros"],
  ["Kit 3 Banquetas Altas Tolix", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Mala de 10kg Bordo com Frasqueira", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Máscara de Tratamento Dove Bond Intense Repair", "magalu", "Perfumaria, Farmácia e Beleza"],
  ["Camiseta Calvin Klein", "mercadolivre", "Roupas e Moda Masculina"],
  ["Papel Higiênico Softys", "magalu", "Limpeza"],
  ["3 Calças de Treino", "mercadolivre", "Diversos"],
  ["Smartwatch Digital Pro Series", "magalu", "Eletrônicos"],
  ["Sebastian Professional Dark Oil Óleo Capilar", "mercadolivre", "Perfumaria, Farmácia e Beleza"],
  ["Lupo Dry camiseta masculina", "mercadolivre", "Roupas e Moda Masculina"],
  ["Under Armour Tribase Cross 2 SE", "mercadolivre", "Tênis e Chinelos"],
  ["Kit 3 Luminárias de Emergência", "mercadolivre", "Iluminação e Elétrica"],
  ["Kit 4 Bermudas", "mercadolivre", "Diversos"],
  ["Conjunto short feminino academia", "mercadolivre", "Roupas e Moda Feminina"],
  ["Kit 10 Iscas Artificiais Meia Água 7,2cm Cor Sortida", "mercadolivre", "Pesca e Camping"],
  ["Conjunto de chaves de extensão com ângulo (1 chave de extensão + 4 adaptadores + 1 chave catraca)", "shopee", "Ferramentas"],
  ["Alicate de ponta fina, ferramentas de Hardware, alicate de fio", "shopee", "Ferramentas"],
  ["Alicate aberto de anel de pé de pássaro, alicate de ponta aberta, alicate de anel de pé", "shopee", "Ferramentas"],
  ["Rayhaan Cordova Edp 100ml", "mercadolivre", "Perfumaria, Farmácia e Beleza"],
  ["O CARA DAS OFERTAS ACHOU PRA VOCÊ! Your Touch Intense Maison Alhambra 100mL", "mercadolivre", "Perfumaria, Farmácia e Beleza"],
  ["NAUTICA CLASSIC MEN RED EDT 100ML", "amazon", "Perfumaria, Farmácia e Beleza"],
  ["Kit 4 Baby Tee Feminina - Blusa Slim Fit Manga Curta", "shopee", "Roupas e Moda Feminina"],
  ["Kit 8 camisas sandrini dry fit masculina caminhada academia", "mercadolivre", "Roupas e Moda Masculina"],
  ["Kit 4 Boias Cevadeira Tamba 60g - Pro Pesque", "shopee", "Pesca e Camping"],
  ["Isca Lori-m 105mm 14g Superfície Zara Rattlin Tucunaré", "mercadolivre", "Pesca e Camping"],
  ["Vara Albatroz Atlantic Surf 4,2m Carbono 487g Rápida", "mercadolivre", "Pesca e Camping"],
  ["Kit 2 Amaciantes Concentrados Baby Soft Carinho e Cuidado - 3l", "shopee", "Limpeza"],
  ["Kit Bolas de Natal Com Foto Personalizada", "shopee", "Casa, Móveis e Decoração"],
  ["Jogo de Pratos Natalino Azevinho Xícaras e Travessas em Cerâmica", "shopee", "Casa, Móveis e Decoração"],
  ["Fechadura eletrônica", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Camiseta Dark Lab", "mercadolivre", "Roupas e Moda Masculina"],
  ["Palatinose 100% pura", "mercadolivre", "Esporte e Suplementos"],
  ["YoPRO Bebida Láctea", "amazon", "Alimentos e Mercearia"],
  ["Kit Maçarico Portátil com gás butano", "mercadolivre", "Diversos"],
  ["Suporte Articulado a Gás para 2 Monitores", "shopee", "Periféricos"]
];

const casosOnda1 = [
  // Beleza: apenas identidades capilares específicas.
  ["Widi Care Creme de Pentear Juba 500ml", "amazon", "Perfumaria, Farmácia e Beleza"],
  ["Tonalizante Capilar Profissional 60g", "mercadolivre", "Perfumaria, Farmácia e Beleza"],
  ["Truss Night Spa Sérum Capilar", "amazon", "Perfumaria, Farmácia e Beleza"],
  ["Máscara Blond Expert 250g", "magalu", "Perfumaria, Farmácia e Beleza"],

  // Esporte: hidratação e identidades esportivas auditadas.
  ["Z2 Saltz Repositor Eletrolítico Sachê", "mercadolivre", "Esporte e Suplementos"],
  ["Eletrólitos para Hidratação com Sódio e Potássio", "amazon", "Esporte e Suplementos"],
  ["Eletrólitos Ocean Drop com Sódio Fósforo Potássio e Magnésio", "amazon", "Esporte e Suplementos"],
  ["Energy Gel Limão 30g", "amazon", "Esporte e Suplementos"],
  ["Taurina Essencial Lab 120 cápsulas", "mercadolivre", "Esporte e Suplementos"],

  // Alimentos e bebidas: nomes factuais inequívocos.
  ["Ketchup Tradicional 400g", "amazon", "Alimentos e Mercearia"],
  ["Maionese Tradicional 500g", "mercadolivre", "Alimentos e Mercearia"],
  ["Molho de Tomate Tradicional 300g", "magalu", "Alimentos e Mercearia"],
  ["Bourbon Whiskey Jim Beam 1L", "amazon", "Bebidas"],
  ["Gin Bombay Sapphire 750ml", "amazon", "Bebidas"],
  ["Vinho Casillero del Diablo 750ml", "mercadolivre", "Bebidas"],
  ["Energético Red Bull 250ml", "amazon", "Bebidas"],

  // Casa e cozinha: expressões completas, sem termos genéricos isolados.
  ["Kit 3 Cestos Organizadores de Bambu com Forro", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Kit 2 Travesseiros Antialérgicos", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Cadeira Escritório Ergonômica", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Tela Mosquiteiro para Janela", "shopee", "Casa, Móveis e Decoração"],
  ["Jogo de Panelas 5 Peças", "amazon", "Casa, Móveis e Decoração"],
  ["Caçarola Tefal 24cm", "mercadolivre", "Casa, Móveis e Decoração"],
  ["Cortador Mandoline Ajustável", "amazon", "Casa, Móveis e Decoração"],
  ["Jogo de Facas Tramontina 6 Peças", "magalu", "Casa, Móveis e Decoração"],

  // Eletrônicos: somente subtipos inequívocos.
  ["Kit 4 Câmeras de Segurança Wi-Fi", "mercadolivre", "Eletrônicos"],
  ["Câmera de Ação DJI Osmo Action", "amazon", "Eletrônicos"],
  ["Internet via Satélite Starlink Mini", "mercadolivre", "Eletrônicos"]
];

const negativosOnda1 = [
  ["Máscara de Solda Automática", "Diversos"],
  ["Creme Culinário Tradicional 200g", "Diversos"],
  ["Cabo USB para Celular 2m", "Celulares e Smartphones"],
  ["Kit Promocional Exclusivo", "Diversos"],
  ["Soundbar para TV com Bluetooth", "Audio TV"],
  ["Cadeira Gamer Reclinável", "Gamer e Hardware"],
  ["Câmera de Celular com Lente Macro", "Celulares e Smartphones"],
  ["Molho de desconto para sua compra", "Diversos"],
  ["Eletrólito para Bateria Automotiva", "Automotivo"],
  ["Eletrólitos em Análise Industrial", "Diversos"],
  ["Ração Canina com Taurina", "Pet Shop e Fazendinha"],
  ["Faca Avulsa Multiuso", "Limpeza"],
  ["Câmera de Celular 4K", "Celulares e Smartphones"]
];

const casosAdendoFidelidadeComercial = [
  ["Universal Aluminum Base Stand with Wheels for Refrigerator Stove and Dishwasher Base Cart up to 200kg", "Casa, Móveis e Decoração"],
  ["Lava Roupas Líquido Baby Soft Max Performance Azul 3L", "Limpeza"],
  ["Pack de 4 latas Red Bull Energy Drink 355 ml", "Bebidas"],
  ["Paçoca Quadrada Paçoquita, 50 unidades, 1 kg", "Alimentos e Mercearia"],
  ["Creatina Ultra Pote 300 g FTW", "Esporte e Suplementos"],
  ["Kawana Lite Drag 7,5 kg", "Pesca e Camping"],
  ["Carretilha Marine Lite Drag 8 kg", "Pesca e Camping"],
  ["Carretilha Black Max Drag 12 kg", "Pesca e Camping"],
  ["Churrasqueira Portátil Galvanizada", "Casa, Móveis e Decoração"],
  ["Calça Poly Ripstop para pesca/mato/tática", "Pesca e Camping"]
];

const logOriginal = console.log;
try {
  console.log = () => {};
  const casosV21 = [
    ["Kit 5 Iscas Frog Sapo Sortidas Anti Enrosco", "Pesca e Camping"],
    ["Kit 5 Iscas Frog Sapo Sortidas Anti Enrosco Predadores", "Pesca e Camping"],
    ["Jumping Jig Glow Slow Hook Duplo Isca Alto Mar", "Pesca e Camping"],
    ["Kit 4 Boias Cevadeira Tamba 60g", "Pesca e Camping"],
    ["Suporte De Vara 60cm Praia / Pesqueiro", "Pesca e Camping"],
    ["Kit 5 Massa Mafish Vários Sabores Fedidinha", "Pesca e Camping"],
    ["CK One Calvin Klein 200mL", "Perfumaria, Farmácia e Beleza"],
    ["Brinquedo Bancada Interativa Ferramentas Mecânico Parafusadeira Oficina", "Brinquedos e Artigos Infantis"],
    ["Macaquinho feminino fitness roupa academia suplex", "Roupas e Moda Feminina"],
    ["Calça dry fit masculina tecnológica poliamida com elastano", "Roupas e Moda Masculina"]
  ];
  for (const [titulo, esperada] of casosV21) {
    const oferta = { titulo, categoria: "Diversos", workspaceId: "fixture-v21" };
    const antes = structuredClone(oferta);
    assert.strictEqual(classificarCategoriaUniversal(oferta).categoria, esperada, titulo);
    assert.deepStrictEqual(oferta, antes, "o classificador não pode alterar a oferta");
  }
  assert.strictEqual(classificarCategoriaUniversal({
    titulo: "Kit 2 Calças Jogger Tactel Com Elastano", categoria: "Diversos",
    descricao: "Calça jogger masculina" // Público confirmado pelo proprietário; não inferido do título.
  }).categoria, "Roupas e Moda Masculina");
  assert.strictEqual(classificarCategoriaUniversal({
    titulo: "Kit 2 Calças Jogger Tactel Com Elastano", categoria: "Diversos"
  }).categoria, "Diversos", "sem atributo de público não deve inventar gênero");
  assert.strictEqual(classificarCategoriaUniversal({
    titulo: casosV21[7][0], categoria: "Ferramentas"
  }).categoria, "Brinquedos e Artigos Infantis", "natureza explícita corrige a categoria factual errada");
  assert.strictEqual(classificarCategoriaUniversal({
    titulo: "Brinquedo Bancada com vibrador infantil", categoria: "Ferramentas"
  }).categoria, "Diversos", "a exceção factual deve preservar a proteção contra conteúdo adulto");
  assert.strictEqual(classificarCategoriaUniversal({
    titulo: "Bancada Oficina com Parafusadeira Profissional", categoria: "Ferramentas"
  }).categoria, "Ferramentas", "ferramenta real continua ferramenta");
  for (const titulo of ["Frog Sapo decorativo", "Jig gabarito para montagem", "Suporte De Vara", "Mafish adesivo decorativo"]) {
    assert.notStrictEqual(classificarCategoriaUniversal({ titulo }).categoria, "Pesca e Camping", titulo);
  }
  assert.strictEqual(classificarCategoriaUniversal({ titulo: "Camiseta Calvin Klein" }).categoria,
    "Roupas e Moda Masculina", "marca Calvin Klein isolada não identifica perfume");
  for (const titulo of ["Camiseta CK One Calvin Klein", "Cueca CK One Calvin Klein"]) {
    assert.strictEqual(classificarCategoriaUniversal({ titulo }).categoria, "Roupas e Moda Masculina",
      "a linha CK One também pode identificar roupa; perfume exige evidência de volume");
  }
  assert.strictEqual(classificarCategoriaUniversal({ titulo: "CK One Calvin Klein" }).categoria, "Diversos");
  for (const [titulo, marketplace, esperada] of casos) {
    const oferta = {
      titulo, marketplace, categoria: "Diversos",
      precoAtual: 1379, precoAnterior: 2199, cupom: "TESTE",
      linkAfiliado: "https://example.test/workspace", workspaceId: "workspace-a"
    };
    const antes = structuredClone(oferta);
    assert.strictEqual(classificarCategoriaOferta(oferta, titulo), esperada, titulo);
    assert.deepStrictEqual(oferta, antes, "classificação não pode alterar a oferta ou verdade comercial");
  }

  for (const [titulo, marketplace, esperada] of casosOnda1) {
    assert.strictEqual(
      classificarCategoriaOferta({ titulo, marketplace, categoria: "Diversos" }, titulo),
      esperada,
      titulo
    );
  }

  for (const [titulo, esperada] of casosAdendoFidelidadeComercial) {
    assert.strictEqual(classificarCategoriaOferta({ titulo, categoria: "Diversos", marketplace: "shopee" }, titulo), esperada, titulo);
  }

  const negativosAdendoFidelidadeComercial = [
    ["Lavadora de roupas automática 11kg", "Eletrodomésticos"],
    ["Máquina de lavar roupas 12kg", "Eletrodomésticos"],
    ["Grill elétrico Mondial", "Eletroportáteis"],
    ["Camiseta masculina com estampa de pesca", "Roupas e Moda Masculina"],
    ["Calça casual Poly Ripstop urbana", "Diversos"],
    ["Calça para pesca sem atributo técnico", "Diversos"],
    ["Calça feminina de alfaiataria", "Roupas e Moda Feminina"],
    ["Calça masculina de sarja", "Roupas e Moda Masculina"],
    ["Organizador Lite Drag com capacidade para 7,5 kg", "Casa, Móveis e Decoração"],
    ["Churrasqueira elétrica portátil", "Eletroportáteis"],
    ["Churrasqueira de brinquedo infantil", "Brinquedos e Artigos Infantis"]
  ];
  for (const [titulo, esperada] of negativosAdendoFidelidadeComercial) {
    assert.strictEqual(classificarCategoriaOferta({ titulo, categoria: "Diversos", marketplace: "shopee" }, titulo), esperada, titulo);
  }

  for (const [titulo, esperada] of negativosOnda1) {
    assert.strictEqual(classificarCategoriaOferta({ titulo }, titulo), esperada, titulo);
  }

  for (const titulo of [
    "THERMO FLAME POR 28 REAIS",
    "Loja Oficial Polo Wear no ML",
    "Loja Oficial Dark Lab no ML",
    "Vendido por Loja Oficial no ML"
  ]) {
    assert.strictEqual(classificarCategoriaOferta({ titulo }, titulo), "Diversos", titulo);
  }
  assert.strictEqual(classificarCategoriaOferta({ titulo: "Murdoku e conjunto de canecas" }), "Diversos",
    "identidades conflitantes não devem escolher categoria por prioridade arbitrária");
  assert.strictEqual(classificarCategoriaOferta({ titulo: "Creme de pentear com ketchup" }), "Diversos",
    "identidades novas conflitantes também devem permanecer em Diversos");
  assert.strictEqual(classificarCategoriaOferta({ titulo: "EDT ajuste de sincronização do sistema" }), "Diversos",
    "sigla ambígua isolada não deve classificar como perfumaria");
  assert.strictEqual(classificarCategoriaOferta({ titulo: "Fantasia infantil para festa" }), "Roupas e Calçados Infantil");
  for (const titulo of ["Vibrador com fantasia infantil", "Produto erótico infantil", "Dildo para criança fantasia", "Fantasia infantil tamanho adulto"]) {
    assert.notStrictEqual(
      classificarCategoriaOferta({ titulo, categoria: "Roupas e Calçados Infantil" }, titulo),
      "Roupas e Calçados Infantil",
      "sinal adulto explícito não pode cair em categoria infantil"
    );
  }
  assert.notStrictEqual(
    classificarCategoriaOferta({ titulo: "Meias de mergulho antiderrapante para adultos 3mm" }),
    "Roupas e Calçados Infantil",
    "a palavra adultos isolada não deve criar classificação infantil"
  );
  assert.strictEqual(
    classificarCategoriaOferta({ titulo: "Cadeira gamer com tela mosquiteiro" }, "Cadeira gamer com tela mosquiteiro"),
    "Gamer e Hardware",
    "regra existente deve vencer identidade confiável de fallback"
  );
  assert.strictEqual(
    classificarCategoriaOferta({ titulo: "Ketchup Tradicional", categoria: "Limpeza" }),
    "Alimentos e Mercearia",
    "identidade culinária explícita corrige categoria declarada contraditória na V2"
  );

  assert.strictEqual(
    classificarCategoriaUniversal({
      titulo: "Suporte Articulado a Gás para 2 Monitores",
      categoria: "Perfumaria, Farmácia e Beleza"
    }).categoria,
    "Perfumaria, Farmácia e Beleza",
    "categoria canônica declarada deve vencer fallback de título"
  );
  assert.strictEqual(classificarCategoriaUniversal({
    titulo: "Hidrográfica com 24 Cores Estojo Cartão, Faber-Castell",
    categoria: "Amazon"
  }).categoria, "Papelaria e Livros");
  assert.strictEqual(classificarCategoriaOferta({
    titulo: "Hidrográfica com 24 Cores Estojo Cartão, Faber-Castell",
    categoria: "Casa, Móveis e Decoração"
  }, "Hidrográfica com 24 Cores Estojo Cartão, Faber-Castell"), "Casa, Móveis e Decoração");
  assert.ok(CATEGORIAS_OPTIMUS.includes("Papelaria e Livros"));
  assert.ok(!Object.values(CATEGORIAS_DESTINOS).some(item => item.nome === "Papelaria e Livros"),
    "snapshot antigo de todas as categorias deve conservar sua semântica");

  const ofertaNovaCategoria = { categoria: "Papelaria e Livros" };
  const snapshotAntigo = { categorias: Object.values(CATEGORIAS_DESTINOS).map(item => item.nome) };
  assert.strictEqual(destinoAceitaTodasCategorias(snapshotAntigo), true);
  assert.strictEqual(categoriaPermitidaNoDestino(ofertaNovaCategoria, snapshotAntigo), true);
  assert.strictEqual(categoriaPermitidaNoDestino(ofertaNovaCategoria, { categorias: ["Papelaria e Livros"] }), true);
  assert.strictEqual(categoriaPermitidaNoDestino(ofertaNovaCategoria, { categorias: ["Diversos"] }), false);

  const universal = montarOfertaUniversalEngine({
    oferta: {
      id: 1, marketplace: "amazon", titulo: "Hidrográfica com 24 Cores",
      categoria: "Papelaria e Livros", preco: 1379, precoOriginal: 2199,
      cupom: "TESTE", linkOriginal: "https://example.test/original",
      linkAfiliado: "https://example.test/workspace"
    },
    ofertaEntrada: { categoria: "Amazon" },
    job: { id: 2, workspaceId: "workspace-a" }
  });
  assert.strictEqual(universal.produto.categoriaOrigem, "Amazon");
  assert.strictEqual(universal.produto.categoriaNormalizada, "Papelaria e Livros");
  assert.strictEqual(universal.comercial.precoAtual, 1379);
  assert.strictEqual(universal.comercial.precoAnterior, 2199);
  assert.strictEqual(universal.comercial.cupom, "TESTE");
  assert.strictEqual(universal.afiliacao.urlAfiliada, "https://example.test/workspace");
  assert.strictEqual(universal.workspaceId, "workspace-a");
} finally {
  console.log = logOriginal;
}

assert.strictEqual(casos.filter(([, , categoria]) => categoria === "Diversos").length, 3);
console.log(`categorias-reducao-diversos: ok (${casos.length + casosOnda1.length + negativosOnda1.length} casos anteriores + fixtures V2.1)`);
