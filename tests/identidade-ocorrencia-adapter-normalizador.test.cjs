"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { resolve } = require("node:path");
const root = process.env.OPTIMUS_TEST_ROOT || resolve(__dirname, "..");
const { importarShopeeEngine } = require(root + "/modules/engine/importer/adapters/shopee.adapter");
const { importarAliExpressEngine } = require(root + "/modules/engine/importer/adapters/aliexpress.adapter");
const { normalizarOfertaImportada } = require(root + "/modules/engine/importer/importer.service");
const job = { id: 100, evento_id: 200, cliente_id: "workspace-fixture", marketplace: "shopee" };
const short = "https://s.shopee.com.br/fixture-original";
const canonical = "https://shopee.com.br/product/900011/900022";
const affiliate = "https://s.shopee.com.br/fixture-workspace";

async function shopee({ titulo = "Bits Phillips Encaixe 1/4 Pol PH1 10 peças", link = {}, original = short, expectedOk = true } = {}) {
  const result = await importarShopeeEngine({
    job, evento: { id: job.evento_id, texto_original: `Oferta do dia\nR$ 99,90\n${original}`, marketplace: "shopee" },
    links: [{ id: 301, url_original: original, url_expandida: canonical, ordem_captura: 4, ...link }],
    deps: {
      getIntegracaoCliente: () => ({ credenciais: { appId: "18362140789", secret: "fixture" } }),
      expandirShortlinkShopee: async () => canonical + "?mmp_pid=an_18362140789",
      importarShopee: async () => ({ ok: true, titulo, precoAtual: "99,90", preco: "99,90",
        imagem: "https://cf.shopee.com.br/file/fixture.jpg", imagemOrigem: "api_productOfferV2.imageUrl",
        linkAfiliado: affiliate, linkFinal: affiliate, link: affiliate, linkOriginal: original, linkExpandido: canonical,
        shopId: "900011", itemId: "900022", categoria: "Shopee", tituloOrigem: "api.productOfferV2",
        identidadeProdutoValidada: { fonte: "api.productOfferV2", shopId: "900011", itemId: "900022", urlCanonica: canonical } })
    }
  });
  assert.equal(result.ok, expectedOk, JSON.stringify({ motivo: result.motivo, detalhe: result.motivoDetalhe }));
  return result;
}

// Títulos reais sanitizados; links/IDs/credenciais são sintéticos. A amostra
// histórica comprova rejeição, mas não expõe a ordem/ID que a causou.
for (const titulo of [
  "Bits Phillips Encaixe 1/4 Pol PH1 Aço S2 10 peças",
  "Kit 2 Desodorante Rexona Feminino Clinical 58Gr Creme Classic",
  "Vestido Dress Liso Macaquinho Curto Festa Rodeio Feminino"
]) test("Shopee adapter → normalizador conserva título API e captura: " + titulo, async () => {
  const raw = await shopee({ titulo });
  const normalized = normalizarOfertaImportada(raw, job);
  assert.equal(normalized.metadata.provaTituloTecnicoValidada?.titulo.valor, titulo);
  assert.equal(normalized.titulo, titulo);
  const link = raw.metadata.linksComerciais.find(l => l.tipo === "produto");
  assert.equal(link.ocorrenciaId, "301");
  assert.equal(link.ordemCaptura, 4);
  assert.equal(link.urlOriginal, short);
  assert.equal(normalized.linkAfiliado, raw.linkAfiliado);
  assert.equal(normalized.preco, raw.preco);
  assert.equal(normalized.imagem, raw.imagem);
  assert.deepEqual(normalized.metadata.linksComerciais, raw.metadata.linksComerciais);
  assert.deepEqual(normalized.metadata.afiliacaoWorkspace, raw.metadata.afiliacaoWorkspace);
});

test("Shopee ocorrência classificada conserva ordem_captura não contígua", async () => {
  const raw = await shopee({ original: canonical, link: { ordem_captura: 7 } });
  assert.equal(normalizarOfertaImportada(raw, job).metadata.provaTituloTecnicoValidada?.ocorrenciaLink.ordem, 7);
});

test("Shopee conserva ID textual da captura e alias de ordem", async () => {
  const raw = await shopee({ link: { id: "capture-row", ordem_captura: undefined, ordemCaptura: 8 } });
  const proof = normalizarOfertaImportada(raw, job).metadata.provaTituloTecnicoValidada;
  assert.equal(proof?.ocorrenciaLink.id, "capture-row");
  assert.equal(proof?.ocorrenciaLink.ordem, 8);
});

for (const id of [301, undefined]) test("Shopee mantém índice original quando ordem está ausente: ID " + id, async () => {
  const raw = await shopee({ link: { id, ordem_captura: undefined } });
  const proof = normalizarOfertaImportada(raw, job).metadata.provaTituloTecnicoValidada;
  assert.equal(proof?.ocorrenciaLink.ordem, 1);
  assert.equal(proof?.ocorrenciaLink.id, id ? String(id) : undefined);
});

for (const original of [
  "https://shopee.com.br.evil.invalid/product/900011/900022",
  "https://shopee.com.br@evil.invalid/product/900011/900022",
  "javascript:alert(1)"
]) test("Shopee rejeita URL falsa sem usar a identidade do destino anunciado: " + original, async () => {
  const raw = await shopee({ original, link: { url_expandida: "", url_normalizada: "" }, expectedOk: false });
  assert.equal(Boolean(raw.metadata?.provaTituloTecnico), false);
});

test("Shopee prova não atravessa workspace mesmo com produto e contato iguais", async () => {
  const raw = await shopee();
  const n = normalizarOfertaImportada(raw, { ...job, cliente_id: "workspace-fixture-b" });
  assert.equal(n.metadata.provaTituloTecnicoRejeitada, true);
  assert.equal(n.titulo, "");
});

for (const [name, change] of [
  ["workspace", r => r.metadata.provaTituloTecnico.workspaceId = "outro-workspace"],
  ["job", r => r.metadata.provaTituloTecnico.jobId = "999"],
  ["evento", r => r.metadata.provaTituloTecnico.eventoId = "999"],
  ["ID da ocorrência", r => r.metadata.provaTituloTecnico.ocorrenciaLink.id = "outra"],
  ["ordem da ocorrência", r => r.metadata.provaTituloTecnico.ocorrenciaLink.ordem = 99],
  ["âncora original", r => r.metadata.provaTituloTecnico.ocorrenciaLink.urlOriginal = canonical],
  ["produto", r => r.metadata.provaTituloTecnico.produto.produtoIdCanonico = "900011/999999"],
  ["fonte técnica", r => r.metadata.produto.identidadeProdutoValidada.fonte = "texto_radar"],
  ["papel de resgate", r => r.metadata.linksComerciais.forEach(l => { l.papel = "resgate"; l.tipo = "resgate"; })]
]) test("Shopee continua rejeitando divergência de " + name, async () => {
  const raw = await shopee(); change(raw);
  const n = normalizarOfertaImportada(raw, job);
  assert.equal(n.metadata.provaTituloTecnicoRejeitada, true);
  assert.equal(Boolean(n.metadata.provaTituloTecnicoValidada), false);
  assert.equal(n.titulo, "");
});

async function ali(order, { titulo = "Teclado Akko 5087 V3 HE", idTextual = false } = {}) {
  const id = "1005011819697704", original = "https://a.aliexpress.com/_fixturePc";
  const url = `https://www.aliexpress.com/item/${id}.html`;
  const target = "https://s.click.aliexpress.com/e/_fixtureWorkspace";
  const creds = { appKey: "app-fixture", secret: "secret-fixture", trackingId: "tracking-fixture" };
  const j = { ...job, marketplace: "aliexpress" };
  const raw = await importarAliExpressEngine({ job: j,
    evento: { id: 200, texto_original: `Teclado Akko 5087 V3 HE\nR$ 99,90\nPelo PC: ${original}` },
    links: [{ id: 305, ordem_captura: order, url_original: original, url_expandida: url,
      metadata: { papelLink: "link_pc", papelLinkMotivo: "fixture" } }],
    deps: { getIntegracaoCliente: () => ({ credenciais: creds }),
      importarAliExpress: async (source, config) => ({ ok: true, titulo,
        productId: idTextual ? id : Number(id), precoAtual: "99.90", precoOriginal: "149.90", imagem: "https://ae01.alicdn.com/kf/fixture.jpg",
        linkOriginal: original, linkExpandido: url, linkAfiliado: target, categoria: "Computador e escritório",
        metadata: { tituloFonteOficial: "aliexpress_api.produto", papelLink: config.contextoEngine.papelLink,
          afiliacaoWorkspace: { workspaceId: j.cliente_id, appKey: creds.appKey, trackingIdEnviado: creds.trackingId,
            origemConversao: "workspace_api", conversaoStatus: "convertida", urlAfiliadaWorkspace: target } } }) }
  });
  assert.equal(raw.ok, true);
  return { raw, j };
}

for (const order of [1, 5]) test("AliExpress adapter → normalizador conserva captura ordem " + order, async () => {
  const { raw, j } = await ali(order);
  const n = normalizarOfertaImportada(raw, j);
  assert.equal(n.metadata.provaTituloTecnicoValidada?.ocorrenciaLink.id, "305");
  assert.equal(n.metadata.provaTituloTecnicoValidada?.ocorrenciaLink.ordem, order);
  assert.equal(n.titulo, "Teclado Akko 5087 V3 HE");
  assert.equal(n.linkAfiliado, raw.linkAfiliado);
  assert.equal(n.preco, raw.preco);
});

for (const titulo of ["Teclado Mecânico Gamer Akko TAC75 HE", "Controle Sem Fio 8BitDo Ultimate 2 Efeito Hall"])
test("AliExpress conserva título API com ordem não contígua: " + titulo, async () => {
  const { raw, j } = await ali(5, { titulo });
  const n = normalizarOfertaImportada(raw, j);
  assert.equal(n.titulo, titulo);
  assert.equal(n.metadata.provaTituloTecnicoValidada?.ocorrenciaLink.ordem, 5);
});

test("AliExpress controle Cusu com ordem original preserva prova já aceita na G78", async () => {
  const titulo = "Cusu memória RAM DDR4 16GB 3200MHz";
  const { raw, j } = await ali(1, { titulo });
  assert.equal(normalizarOfertaImportada(raw, j).metadata.provaTituloTecnicoValidada?.titulo.valor, titulo);
});

test("AliExpress IDs numérico seguro e textual produzem a mesma identidade", async () => {
  const a = await ali(1), b = await ali(1, { idTextual: true });
  assert.deepEqual(normalizarOfertaImportada(a.raw, a.j).metadata.provaTituloTecnicoValidada,
    normalizarOfertaImportada(b.raw, b.j).metadata.provaTituloTecnicoValidada);
});

for (const [name, change] of [
  ["workspace", r => r.metadata.provaTituloTecnico.workspaceId = "outra-workspace"],
  ["ocorrência", r => r.metadata.provaTituloTecnico.ocorrenciaLink.id = "outro-id"],
  ["ordem", r => r.metadata.provaTituloTecnico.ocorrenciaLink.ordem = 99],
  ["produto", r => r.metadata.produtoCanonico.produtoId = "1005011819697999"],
  ["fonte", r => r.metadata.produto.metadata.tituloFonteOficial = "texto_radar"]
]) test("AliExpress continua rejeitando divergência de " + name, async () => {
  const { raw, j } = await ali(5); change(raw);
  const n = normalizarOfertaImportada(raw, j);
  assert.equal(n.metadata.provaTituloTecnicoRejeitada, true);
  assert.equal(Boolean(n.metadata.provaTituloTecnicoValidada), false);
  assert.equal(n.titulo, "");
});
