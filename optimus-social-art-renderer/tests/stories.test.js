"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { renderizarPng } = require("../src/renderer.service");
const { criarPayloadRenderer } = require("../../modules/social/post-visual-template.contract");
const { normalizarPayloadRenderer } = require("../src/contract");
const { salvar } = require("../src/social-art-storage");
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
(async () => {
  const payload = criarPayloadRenderer({ clienteIdInterno: "fixture", ofertaId: "sample", formato: "stories", template: { faixaSuperiorAtiva: true, faixaInferiorAtiva: true, mostrarCardPreco: true }, dados: { imagem: "https://fixture.test/image.png", titulo: "Oferta de teste", preco: "99.90" }, cta: 'RESPONDA "QUERO"' });
  const normalized = normalizarPayloadRenderer(payload);
  assert.equal(normalized.altura, 1920); assert.equal(normalized.hash, payload.hash);
  const browser = await chromium.launch({ headless: true });
  try {
    let bounds;
    const buffer = await renderizarPng(payload, { baixarImagem: async () => ({ buffer: pixel, mimeType: "image/png" }), browserFactory: async () => ({ newPage: async opts => {
      const page = await browser.newPage(opts);
      const screenshot = page.screenshot.bind(page);
      page.screenshot = async options => {
        bounds = await page.evaluate(() => Array.from(document.querySelectorAll(".card, .top-band, .bottom-band")).map(el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
        return screenshot(options);
      };
      return page;
    } }) });
    assert.equal(buffer.subarray(0, 3).toString("hex"), "ffd8ff");
    assert.ok(buffer.length < 8 * 1024 * 1024);
    assert.ok(bounds.length >= 3); assert.ok(bounds.every(b => b.top >= 250 && b.bottom <= 1620), JSON.stringify(bounds));
    const check = await browser.newPage();
    await check.setContent(`<img src="data:image/jpeg;base64,${buffer.toString("base64")}">`);
    const dimensions = await check.evaluate(async () => { const img = document.querySelector("img"); await img.decode(); return [img.naturalWidth, img.naturalHeight]; });
    assert.deepEqual(dimensions, [1080, 1920]);
    if (process.env.SOCIAL_STORY_TEST_OUTPUT) {
      const dir = path.resolve(process.env.SOCIAL_STORY_TEST_OUTPUT); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "story-fixture.jpg"), buffer);
    }
    // Existing object cache: the second save never writes another object.
    process.env.SOCIAL_ART_PUBLIC_BASE_URL = "https://cdn.test/"; process.env.R2_BUCKET = "fixture";
    let exists = false; let puts = 0;
    class Head { constructor(input) { this.input = input; } }
    class Put { constructor(input) { this.input = input; } }
    const client = { async send(cmd) { if (cmd instanceof Head && !exists) { const e = new Error("missing"); e.$metadata = { httpStatusCode: 404 }; throw e; } if (cmd instanceof Put) { exists = true; puts++; assert.equal(cmd.input.ContentType, "image/jpeg"); } } };
    const args = { clienteId: "fixture", ofertaId: "sample", hash: payload.hash, buffer, mimeType: "image/jpeg", s3Client: client, comandos: { HeadObjectCommand: Head, PutObjectCommand: Put } };
    const first = await salvar(args); const second = await salvar(args);
    assert.match(first.key, /\.jpg$/); assert.equal(second.cache, true); assert.equal(puts, 1);
    console.log("stories renderer: real Chromium JPEG 1080x1920, safe areas and cache passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
