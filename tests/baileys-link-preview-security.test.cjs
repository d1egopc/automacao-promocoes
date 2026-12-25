"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Readable } = require("node:stream");
const { test } = require("node:test");
const {
  PREVIEW_REEXPORT,
  aplicarPreviewPatch
} = require("../scripts/apply-baileys-retry-hotfix.cjs");

const root = path.resolve(__dirname, "..");
const safeModulePath = path.join(root, "modules/whatsapp/baileys-safe-link-preview.mjs");
const baileysDir = path.dirname(require.resolve("@whiskeysockets/baileys/package.json"));
const previewEntry = path.join(baileysDir, "lib/Utils/link-preview.js");

async function loadSafePreview() {
  return import(pathToFileURL(safeModulePath).href);
}

test("Baileys resolves link previews through the pinned SSRF-safe implementation", async () => {
  const applied = aplicarPreviewPatch({ rootDir: root, log() {} });
  assert.ok(["applied", "already_applied"].includes(applied.status));
  assert.equal(fs.readFileSync(previewEntry, "utf8"), PREVIEW_REEXPORT);
  const [{ getUrlInfo: patched }, safe] = await Promise.all([
    import(pathToFileURL(previewEntry).href),
    loadSafePreview()
  ]);
  assert.equal(patched, safe.getUrlInfo);
});

test("preview URL validation rejects private, local, malformed and credential-bearing URLs", async () => {
  const { assertPublicHttpUrl } = await loadSafePreview();
  const literalLookup = async hostname => [{ address: hostname, family: hostname.includes(":") ? 6 : 4 }];

  for (const address of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fc00::1", "::ffff:127.0.0.1"]) {
    const host = address.includes(":") ? `[${address}]` : address;
    await assert.rejects(
      assertPublicHttpUrl(`http://${host}/`, literalLookup),
      /public address/
    );
  }
  await assert.rejects(assertPublicHttpUrl("file:///etc/passwd", literalLookup), /http or https/);
  await assert.rejects(assertPublicHttpUrl("https://user:secret@example.com/", literalLookup), /Credentials/);
  await assert.rejects(assertPublicHttpUrl("not a URL", literalLookup), /Invalid link preview URL/);
});

test("mixed DNS answers fail closed and connection-time lookup rechecks DNS", async () => {
  const { assertPublicHttpUrl, createPublicOnlyLookup } = await loadSafePreview();
  await assert.rejects(
    assertPublicHttpUrl("https://preview.example/", async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.8", family: 4 }
    ]),
    /public address/
  );

  let callbackError;
  const lookup = createPublicOnlyLookup(async () => [{ address: "127.0.0.1", family: 4 }]);
  await new Promise(resolve => lookup("preview.example", {}, error => {
    callbackError = error;
    resolve();
  }));
  assert.match(callbackError.message, /public address/);
});

test("redirects are revalidated and credentials do not cross origins", async () => {
  const { fetchPreviewResource } = await loadSafePreview();
  const checked = [];
  const calls = [];
  await assert.rejects(
    fetchPreviewResource("https://preview.example/", {
      headers: { authorization: "secret", accept: "text/html" }
    }, undefined, {
      assertPublicHttpUrl: async value => {
        checked.push(value);
        if (new URL(value).hostname === "127.0.0.1") throw new Error("blocked private address");
      },
      requestDirect: async (url, headers) => {
        calls.push({ url: url.toString(), headers });
        return { status: 302, headers: { location: "http://127.0.0.1/admin" }, body: Readable.from([]) };
      }
    }),
    /blocked private address/
  );
  assert.equal(checked.length, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.authorization, "secret");

  const crossOriginCalls = [];
  await fetchPreviewResource("https://preview.example/", {
    headers: { authorization: "secret", accept: "text/html" }
  }, undefined, {
    assertPublicHttpUrl: async () => {},
    requestDirect: async (url, headers) => {
      crossOriginCalls.push({ url: url.toString(), headers });
      if (crossOriginCalls.length === 1) {
        return { status: 302, headers: { location: "https://cdn.example/page" }, body: Readable.from([]) };
      }
      return { status: 200, headers: {}, body: Readable.from(["ok"]) };
    }
  });
  assert.equal(crossOriginCalls.length, 2);
  assert.equal(crossOriginCalls[1].headers.authorization, undefined);
  assert.equal(crossOriginCalls[1].headers.accept, "text/html");
});

test("custom proxy and dispatcher cannot bypass connect-time address pinning", async () => {
  const { fetchPreviewResource } = await loadSafePreview();
  await assert.rejects(fetchPreviewResource("https://preview.example/", { proxyUrl: "http://proxy/" }), /Custom proxy/);
  await assert.rejects(fetchPreviewResource("https://preview.example/", { dispatcher: {} }), /Custom proxy/);
});

test("safe HTML extraction still creates the WhatsApp link card fields", async () => {
  const { parsePreviewHtml } = await loadSafePreview();
  const { generateWAMessageContent } = await import("@whiskeysockets/baileys/lib/Utils/messages.js");
  const text = "Veja https://example.com/produto";
  const info = parsePreviewHtml(`<!doctype html><html><head>
    <meta property="og:title" content="Oferta &amp; novidade">
    <meta property="og:description" content="Preço e detalhes">
    <meta property="og:site_name" content="Loja segura">
    <meta property="og:image" content="/images/card.jpg">
  </head><body></body></html>`, "https://example.com/produto", { "content-type": "text/html" });
  assert.equal(info.title, "Oferta & novidade");
  assert.equal(info.description, "Preço e detalhes");
  assert.equal(info.siteName, "Loja segura");
  assert.deepEqual(info.images, ["https://example.com/images/card.jpg"]);

  const linkPreview = {
    "canonical-url": info.url,
    "matched-text": "https://example.com/produto",
    title: info.title,
    description: info.description,
    originalThumbnailUrl: info.images[0]
  };
  const message = await generateWAMessageContent({ text, linkPreview }, {
    logger: { warn() {}, debug() {} }
  });
  assert.equal(message.extendedTextMessage.text, text);
  assert.equal(message.extendedTextMessage.title, info.title);
  assert.equal(message.extendedTextMessage.description, info.description);
  assert.equal(message.extendedTextMessage.matchedText, "https://example.com/produto");
});
