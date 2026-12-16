"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { classificarCategoriaUniversal: classificar } = require("../modules/inteligencia-universal/categoria.service");
const { classifyMulticategoryShadow } = require("../modules/inteligencia-universal/classification-v1.service");
const { taxonomiaContextual: catalogo, idSubcategoria } = require("../marketplaces/inteligencia/evidencia-funcional");
const {
  analisarDestinoOferta,
  categoriaPermitidaNoDestino,
  normalizarDestinoContratoCategorias: salvar,
  categoriasOficiaisDestinoNormalizadas,
} = require("../utils/destinos");
const { analisarDestinosOferta } = require("../modules/engine/distributor/distributor.service");
const pesca = "Pesca e Camping";
const casa = "Casa, Móveis e Decoração";
const clima = "Climatização e Ventilação";
const luz = "Iluminação e Elétrica";
const mesa = { titulo: "Mesa dobrável de camping", categoria: pesca, marketplace: "amazon" };
const filho = idSubcategoria(pesca, "mobiliario_camping");
const pai = idSubcategoria(pesca, "equipamentos_camping");

test("catálogo antigo e negociação explícita de exclusões no endpoint autenticado", () => {
  const src = require("node:fs").readFileSync(require.resolve("../index.js"), "utf8");
  const trecho = src.slice(src.indexOf('app.get("/destinos/taxonomia"'), src.indexOf('app.get("/destinos",'));
  let handler;
  const app = {
    get: (rota, fn) => {
      assert.equal(rota, "/destinos/taxonomia");
      handler = fn;
    },
  };
  const rootRequire = require("node:module").createRequire(require.resolve("../index.js"));
  const res = { json: (obj) => obj };
  let semCache = 0;
  new Function("app", "require", "exigirClienteAutenticado", "aplicarNoStoreDestinos", trecho)(
    app,
    rootRequire,
    (req) => req.auth,
    () => semCache++,
  );
  const contrato = "destinos-exclusoes-v1";
  assert.equal(handler({ auth: false, query: { contrato } }, res), undefined);
  assert.equal(handler({ auth: true, query: {} }, res), catalogo);
  assert.deepEqual(handler({ auth: true, query: { contrato } }, res), { contrato, categorias: catalogo });
  assert.equal(semCache, 2);
});

test("28 categorias específicas, identificadores únicos e pais publicados", () => {
  assert.equal(Object.keys(catalogo).filter((c) => c !== "Diversos").length, 28);
  const ids = new Set();
  for (const [categoria, opcoes] of Object.entries(catalogo)) {
    if (categoria === "Diversos") continue;
    assert.ok(opcoes.length >= 2, categoria);
    for (const x of opcoes) {
      assert.ok(x.label && !ids.has(x.id) && x.id.startsWith(idSubcategoria(categoria, "")), x.id);
      ids.add(x.id);
      if (x.parentId)
        assert.ok(
          opcoes.some((p) => !p.parentId && p.id === x.parentId && p.id !== x.id),
          x.id,
        );
    }
  }
});

for (const [titulo, segmento, secundaria] of [
  ["Vara de pesca para molinete", "varas_pesca"],
  ["Maruri Hyperion Green 2,40m 30-60lbs Carretilha 2p", "varas_pesca"],
  ["Molinete de pesca", "molinetes_carretilhas"],
  ["Isca artificial de pesca", "iscas"],
  ["Linha multifilamento de pesca", "linhas_terminais"],
  ["Anzol de pesca", "linhas_terminais"],
  ["Gazebo para camping", "barracas_tendas"],
  ["Mesa dobrável de camping", "mobiliario_camping", casa],
  ["Saco de dormir para camping", "descanso_camping"],
  ["Fogareiro de camping", "cozinha_outdoor"],
  ["Cooler para camping", "refrigeracao_portatil"],
  ["Colchão inflável de camping", "descanso_camping", casa],
  ["Geladeira portátil camping", "refrigeracao_portatil", "Eletrodomésticos"],
  ["Farolete tático", "iluminacao_outdoor", luz],
  ["Refletor de campo para camping", "iluminacao_outdoor", luz],
  ["Lanterna de cabeça para camping", "iluminacao_cabeca", luz],
  ["Faca de camping", "laminas_camping"],
  ["Mochila camping", "mochilas_aventura"],
  ["Mochila tática para atividades esportivas", "mochilas_aventura", "Esporte e Suplementos"],
  ["Bolsa para pesca", "bolsas_pesca"],
  ["Camiseta UV para pesca", "vestuario_outdoor"],
  ["Bota para trilha", "calcados_trilha"],
  ["Alicate multifuncional camping", "multifuncionais_outdoor"],
])
  test(titulo + " — finalidade, dimensão e rota", () => {
    const o = { titulo, marketplace: "amazon" };
    const r = classificar(o);
    assert.equal(r.categoria, pesca);
    assert.equal(r.segmentosEspecificos?.[0] || r.subcategoria, segmento);
    assert.deepEqual(
      (r.categoriasSecundarias || []).map((x) => x.categoria),
      secundaria ? [secundaria] : [],
    );
    const item = { ...o, categoria: pesca };
    const id = idSubcategoria(pesca, segmento);
    assert.equal(categoriaPermitidaNoDestino(item, { categorias: [], subcategorias: [id] }), true);
    assert.equal(
      categoriaPermitidaNoDestino(item, {
        categorias: ["geral"],
        subcategoriasExcluidas: [id],
        aceitarSecundarias: true,
      }),
      false,
    );
    if (secundaria) {
      const shadow = classifyMulticategoryShadow({
        offer: o,
        identity: { confirmed: true, identityKey: "fixture" },
        safety: { class: "general" },
        factualTitle: { factual: true, title: titulo, source: "produto_confirmado" },
      });
      assert.equal(shadow.principal, pesca);
      assert.deepEqual(shadow.affinities, [secundaria]);
    }
  });

test("finalidade estruturada, sem usar descrição de venda", () => {
  const estrutura = { titulo: "Produto X", atributos: { tipo: "Mesa", finalidade: "camping" }, categoria: pesca };
  assert.equal(categoriaPermitidaNoDestino(estrutura, { categorias: [pesca], subcategoriasExcluidas: [filho] }), false);
  assert.equal(categoriaPermitidaNoDestino(estrutura, { categorias: [], subcategorias: [filho] }), true);
  const o = {
    titulo: "Mochila tática",
    metadata: { produto: { atributos: [{ nome: "Uso", valor: "Treino esportivo" }] } },
  };
  assert.deepEqual(
    classificar(o).categoriasSecundarias.map((x) => x.categoria),
    ["Esporte e Suplementos"],
  );
  assert.deepEqual(classificar({ titulo: o.titulo, descricao: "Treino esportivo" }).categoriasSecundarias, []);
  assert.equal(classificar({ titulo: "Mochila notebook" }).categoria, "Computadores e Notebook");
  assert.equal(classificar({ titulo: "Faca de cozinha" }).categoria, casa);
  assert.equal(classificar({ titulo: "Mochila esportiva" }).categoria, "Esporte e Suplementos");
});

test("distingue eletrodoméstico, consumo, peça, equipamento e compatibilidade", () => {
  for (const [titulo, categoria, id] of [
    ["Climatizador de ar com filtro colmeia", clima, "climatizadores"],
    ["Controle remoto para ventilador de teto", clima, "acessorios_climatizacao"],
    ["Ventilador de teto com controle remoto", clima, "ventiladores_teto"],
    ["Ar condicionado split inverter", clima, "ar_split"],
    ["Kit com 2 Limpa Máquina de Lavar Roupas", "Limpeza", "limpeza_domestica"],
    ["Mop Lava e Seca", "Limpeza", "utensilios_limpeza"],
    ["Kit detergente lava louças", "Limpeza", "limpeza_domestica"],
    ["Lava louças 14 serviços", "Eletrodomésticos", "lava_loucas"],
    ["Shampoo automotivo", "Automotivo", "estetica_automotiva"],
  ]) {
    const r = classificar({ titulo });
    assert.equal(r.categoria, categoria, titulo);
    assert.equal(r.segmentosEspecificos?.[0] || r.subcategoria, id, titulo);
  }
  for (const [titulo, categoria] of [
    ["Controle para celular compatível com iPhone", "Celulares e Smartphones"],
    ["Capa de mesa para camping", pesca],
    ["Graxa para carretilhas e molinetes", pesca],
    ["Resina UV para reparos de vara de pesca", pesca],
  ])
    assert.equal(
      classificar({ titulo, categoria }, { categoriaOficialComprovada: categoria }).subcategoria,
      undefined,
      titulo,
    );
});

test("exclusão tem precedência nas duas rotas, sem ampliar seleção incompleta", () => {
  const casos = [
    [{ categorias: [casa] }, false],
    [{ categorias: [casa], aceitarSecundarias: true }, true],
    [{ categorias: [casa], aceitarSecundarias: true, categoriasExcluidas: [pesca] }, false],
    [{ categorias: [casa], aceitarSecundarias: true, subcategoriasExcluidas: [filho] }, false],
    [{ categorias: ["geral"], subcategoriasExcluidas: [pai] }, false],
    [{ categorias: [], subcategorias: [pai] }, true],
    [{ categorias: [pesca], subcategoriasExcluidas: Array(257).fill(filho) }, false],
    [{ categorias: [pesca], subcategoriasExcluidas: "corrompido" }, false],
  ];
  for (const [d, ok] of casos) {
    const salvo = JSON.parse(JSON.stringify(salvar({ ativo: true, ...d })));
    assert.equal(analisarDestinoOferta(salvo, mesa).aceita, ok);
    assert.equal(categoriaPermitidaNoDestino(mesa, salvo), ok);
  }
  const fallback = { ...mesa, marketplace: "aliexpress", categoria: "Diversos" };
  const destino = { id: "geral", ativo: true, categorias: ["geral"], subcategoriasExcluidas: [filho] };
  assert.equal(analisarDestinosOferta("a", fallback, { destinosPorCliente: { a: [destino] } }).compativeis.length, 0);
  const sem = { titulo: "Item sem tipo", categoria: pesca };
  assert.equal(categoriaPermitidaNoDestino(sem, { categorias: [pesca] }), true);
  assert.equal(categoriaPermitidaNoDestino(sem, { categorias: [pesca], subcategoriasExcluidas: [filho] }), false);
  assert.equal(categoriaPermitidaNoDestino(sem, { categorias: [], subcategorias: [filho] }), false);
});

test("snapshot geral legado não reabre categorias editadas parcialmente", () => {
  const categorias = categoriasOficiaisDestinoNormalizadas();
  assert.equal(salvar({ categorias }).todasCategorias, true);
  const explicito = salvar({
    categorias,
    subcategorias: ["iluminacao_e_eletrica/instalacao_eletrica"],
    categoriasExcluidas: [],
  });
  assert.equal(explicito.todasCategorias, false);
  assert.equal(categoriaPermitidaNoDestino({ titulo: "Item", categoria: "Diversos" }, explicito), false);
});

test("destino compatível por três dimensões é único e isolado", () => {
  const d = { id: "destino", ativo: true, categorias: [pesca, casa], subcategorias: [filho], aceitarSecundarias: true };
  const r = analisarDestinosOferta("a", mesa, { destinosPorCliente: { a: [d], b: [{ ...d, id: "outro" }] } });
  assert.deepEqual(
    r.compativeis.map((x) => x.destino.id),
    ["destino"],
  );
});
