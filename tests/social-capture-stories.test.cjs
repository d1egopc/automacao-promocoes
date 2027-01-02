"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "capture-stories-"));
const { writeClienteJson, readClienteJson, writeGlobalJson } = require("../utils/storage");
const storage = require("../modules/social/storage");
const instagram = require("../modules/social/instagram");
const { publicarNoInstagram } = require("../modules/social/publicador-instagram.service");
const { criarOfertaManualV2 } = require("../modules/manual-v2/manual-offers.storage");
const { executarAutomaticoCliente, executarAgendamentosPendentesCliente } = require("../modules/social/automatico.service");
const { montarPayloadArteSocial } = require("../modules/social/social-art-renderer.client");
const express = require("express");
const routes = require("../modules/social/routes");
const auth = require("../optimus-capture/services/auth");
const polling = { primeiraEsperaMs: 0, intervaloMs: 0, maxTentativas: 2 };
const oferta = (id, clienteId = "a") => ({ id, clienteId, titulo: `Produto ${id}`, marketplace: "amazon", precoAtual: 100,
  precoOriginal: 150, imagem: "https://cdn.test/product.jpg", linkAfiliado: `https://affiliate.test/${clienteId}/${id}`,
  ofertaUniversal: true, versaoOfertaUniversal: "v2-oficial", score: 85, criadoEm: new Date().toISOString() });
const gatilho = { ativo: true, palavra: "QUERO", ctaPublico: "Responda QUERO", textoDirect: "Aqui está sua oferta" };
function conectar(id) {
  writeClienteJson(id, "social-instagram.json", { clienteId: id, conectado: true, instagramUserId: `ig_${id}`,
    accountType: "BUSINESS", scopes: instagram.scopesInstagramConexao(), token: { accessToken: "fixture-only", expiresAt: "2099-01-01" } });
}
function http() {
  const calls = [];
  return { calls, async post(url, body) { calls.push({ url, params: new URLSearchParams(body) });
    return { data: { id: url.endsWith("/media") ? `container_${calls.length}` : `media_${calls.length}`, message_id: url.endsWith("/messages") ? `message_${calls.length}` : undefined } }; },
    async get() { return { data: { status_code: "FINISHED" } }; } };
}
function reply(media, mid = "mid_1", overrides = {}) {
  return { field: "story_reply", instagramUserId: "ig_a", instagramMediaId: media, instagramMessageId: mid,
    fromId: "buyer", textoComentario: "QUERO", timestamp: Date.now(), ...overrides };
}
(async () => {
  writeGlobalJson("usuarios.json", [{ id: "a", ativo: true, plano: "social" }, { id: "b", ativo: true, plano: "basic" }]);
  writeGlobalJson("planos.json", { social: { nome: "social", recursos: { social: true } }, basic: { nome: "basic", recursos: { social: false } } });
  conectar("a"); conectar("b");
  writeClienteJson("a", "fila.json", [oferta("one"), oferta("two"), oferta("three"), oferta("four")]);
  const manual = criarOfertaManualV2("a", { ...oferta("manual"), urlAfiliada: "https://affiliate.test/a/manual", urlOriginal: "https://amazon.com.br/dp/B000000001" });
  const ref = `capture:${manual.id}`;
  assert.equal(auth.usuarioPublico({ usuario: { id: "a", recursos: { social: true } } }).recursos.social, true);
  assert.equal(auth.usuarioPublico({ usuario: { id: "a" } }).recursos.social, false);
  assert.equal((await instagram.carregarOfertaClienteOperacional("a", ref)).linkAfiliado, manual.urlAfiliada);
  assert.throws(() => instagram.carregarOfertaClienteOperacional("b", ref), /oferta_nao_encontrada/);
  const app = express(); app.use(express.json());
  app.use("/social", routes({ getClienteId: req => req.headers["x-workspace"], usuarioTemRecurso: req => req.headers["x-workspace"] === "a" }));
  const server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}/social`;
    const request = (endpoint, workspace = "a", payload) => fetch(base + endpoint, { method: payload ? "POST" : "GET", headers: { "x-workspace": workspace, "content-type": "application/json" }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
    assert.equal((await request(`/capture/ofertas/${manual.id}?workspace=a`)).status, 200);
    assert.equal((await request(`/capture/ofertas/${manual.id}?workspace=b`)).status, 403);
    assert.equal((await request(`/capture/ofertas/${manual.id}?workspace=b`, "b")).status, 403);
    assert.equal((await request("/rascunhos", "a", { tipoPublicacao: "oferta", ofertaId: ref, formato: "stories", gatilho })).status, 200);
    assert.equal(storage.listarRascunhosSocial("a")[0].formato, "stories");
    assert.equal((await request("/agendamentos", "a", { tipoPublicacao: "oferta", ofertaId: ref, formato: "stories", agendadoPara: new Date(Date.now()+3600000).toISOString(), redes: ["instagram"] })).status, 200);
  } finally { await new Promise(resolve => server.close(resolve)); }
  // Draft/scheduling never renders or duplicates the original image.
  assert.equal(readClienteJson("a", "manual_ofertas_v2.json", []).length, 1);
  const renders = [];
  const renderer = async args => { renders.push(args); return { imagemUrlPublica: "https://cdn.test/story.jpg", hash: "fixture", templateVersao: 1 }; };
  const feed = montarPayloadArteSocial({ clienteId: "a", ofertaId: "one", oferta: oferta("one"), gatilho });
  const vertical = montarPayloadArteSocial({ clienteId: "a", ofertaId: "one", oferta: oferta("one"), gatilho, formato: "stories" });
  assert.notEqual(feed.hash, vertical.hash); assert.equal(vertical.altura, 1920); assert.equal(vertical.mimeType, "image/jpeg"); assert.match(vertical.cta, /RESPONDA/);
  const client = http();
  const publicada = await publicarNoInstagram({ clienteId: "a", ofertaId: "one", formato: "stories", gatilho, renderizadorArte: renderer, httpClient: client, polling });
  assert.equal(publicada.publicacao.formato, "stories"); assert.equal(publicada.publicacao.status, "publicada");
  assert.equal(renders[0].formato, "stories");
  const params = client.calls.find(c => c.url.endsWith("/media")).params;
  assert.equal(params.get("media_type"), "STORIES"); assert.equal(params.has("caption"), false); assert.equal(params.has("link_sticker"), false);
  const duplicate = await publicarNoInstagram({ clienteId: "a", ofertaId: "one", formato: "stories", gatilho, renderizadorArte: renderer, httpClient: client, polling });
  assert.equal(duplicate.duplicada, true); assert.equal(renders.length, 1);
  await assert.rejects(publicarNoInstagram({ clienteId: "b", tipoPublicacao: "livre", imagemUrl: "https://cdn.test/story.jpg", formato: "stories" }), /social_nao_permitido/);
  await assert.rejects(publicarNoInstagram({ clienteId: "a", tipoPublicacao: "livre", imagemUrl: "https://cdn.test/story.png", formato: "stories" }), /jpeg/);
  await assert.rejects(publicarNoInstagram({ clienteId: "a", tipoPublicacao: "livre", imagemUrl: "https://cdn.test/story.jpg", formato: "reels" }), /reels_video_ausente/);
  const media = publicada.publicacao.instagramMediaId;
  const normalized = instagram.normalizarEventosWebhookInstagram({ entry: [{ id: "ig_a", messaging: [{ sender: { id: "buyer" }, recipient: { id: "ig_a" }, timestamp: Date.now(), message: { mid: "x", text: "QUERO", reply_to: { story: { id: media } } } }] }] });
  assert.equal(normalized[0].instagramMediaId, media); assert.equal(normalized[0].field, "story_reply");
  const direct = http();
  assert.equal((await instagram.processarEventoStoryInstagram(reply(media), { httpClient: direct })).status, "concluido");
  const dm = direct.calls.find(c => c.url.endsWith("/messages"));
  assert.deepEqual(JSON.parse(dm.params.get("recipient")), { id: "buyer" }); assert.match(JSON.parse(dm.params.get("message")).text, /affiliate.test\/a\/one/);
  assert.equal((await instagram.processarEventoStoryInstagram(reply(media), { httpClient: direct })).status, "duplicado");
  for (const event of [reply("unknown", "unknown"), reply(media, "echo", { removido: true }), reply(media, "old", { timestamp: Date.now()-86400001 }), reply(media, "self", { fromId: "ig_a" }), reply(media, "wrong", { instagramUserId: "ig_b" }), reply(media, "empty", { textoComentario: "olá" })]) {
    assert.equal((await instagram.processarEventoStoryInstagram(event, { httpClient: direct })).status, "ignorado");
  }
  assert.equal(direct.calls.length, 1);
  const webhook = { object: "instagram", entry: [{ id: "ig_a", messaging: [{ sender: { id: "buyer" }, recipient: { id: "ig_a" }, timestamp: Date.now(), message: { mid: "signed", text: "QUERO", reply_to: { story: { id: media } } } }] }] };
  const rawBody = Buffer.from(JSON.stringify(webhook));
  const config = { appSecret: "fixture-secret", metaAppSecret: "" };
  await assert.rejects(instagram.processarWebhookInstagram({ payload: webhook, rawBody, assinatura: "sha256=invalid", config, httpClient: direct }), /assinatura_invalida/);
  const assinatura = "sha256=" + require("node:crypto").createHmac("sha256", config.appSecret).update(rawBody).digest("hex");
  assert.equal((await instagram.processarWebhookInstagram({ payload: webhook, rawBody, assinatura, config, httpClient: direct })).resultados[0].status, "concluido");
  const concurrent = await Promise.all([instagram.processarEventoStoryInstagram(reply(media, "concurrent"), { httpClient: direct }), instagram.processarEventoStoryInstagram(reply(media, "concurrent"), { httpClient: direct })]);
  assert.deepEqual(concurrent.map(r => r.status).sort(), ["concluido", "duplicado"]);
  // A network ambiguity persists intent and cannot send twice.
  const ambiguous = { async post() { throw new Error("timeout"); } };
  assert.equal((await instagram.processarEventoStoryInstagram(reply(media, "ambiguous"), { httpClient: ambiguous })).status, "erro");
  assert.equal((await instagram.processarEventoStoryInstagram(reply(media, "ambiguous"), { httpClient: direct })).status, "duplicado");
  writeClienteJson("a", "fila.json", [oferta("two"), oferta("three"), oferta("four")]);
  assert.equal((await instagram.processarEventoStoryInstagram(reply(media, "removed_offer"), { httpClient: direct })).status, "ignorado");
  // Scheduling carries format into the original publisher and rechecks the offer.
  storage.salvarAgendamentoSocial("a", { id: "scheduled_story", tipoPublicacao: "oferta", formato: "stories", ofertaId: "two", status: "agendada", ativo: true, agendadoPara: new Date(Date.now()-1000).toISOString() });
  const agenda = await executarAgendamentosPendentesCliente({ clienteId: "a", renderizadorArte: renderer, httpClient: http(), polling });
  assert.equal(agenda.executados.find(a => a.agendamentoId === "scheduled_story").status, "publicada");
  const agora = new Date();
  storage.setConfigAutomaticoSocial("a", { ativo: true, formatos: ["stories"], quantidadeDiaria: 2, scoreMinimo: 70, janelaFuncionamento: { inicio: "00:00", fim: "23:59" }, intervaloMinimoMinutos: 10, idadeMaximaHoras: 6 });
  const automatico = await executarAutomaticoCliente({ clienteId: "a", agora });
  assert.ok(automatico.agendamentosCriados.length > 0);
  assert.ok(automatico.agendamentosCriados.every(a => a.formato === "stories"));
  assert.equal(renders.length, 2, "automation schedules metadata only; render happens at publication");
  console.log("social-capture-stories: all behavioral checks passed");
})().catch(e => { console.error(e); process.exitCode = 1; });
