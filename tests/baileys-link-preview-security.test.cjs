"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");

test("outbound WhatsApp text remains sendable without the unsafe optional preview fetcher", async () => {
  assert.throws(() => require.resolve("link-preview-js"), { code: "MODULE_NOT_FOUND" });

  const baileysDir = path.dirname(require.resolve("@whiskeysockets/baileys/package.json"));
  const importBaileysFile = file => import(pathToFileURL(path.join(baileysDir, file)).href);
  const [{ getUrlInfo }, { generateWAMessageContent }] = await Promise.all([
    importBaileysFile("lib/Utils/link-preview.js"),
    importBaileysFile("lib/Utils/messages.js")
  ]);

  const warnings = [];
  const text = "Confira https://example.com/";
  const content = await generateWAMessageContent({ text }, {
    getUrlInfo: url => getUrlInfo(url, {}),
    logger: { warn: (...args) => warnings.push(args) }
  });

  assert.equal(content.extendedTextMessage.text, text);
  assert.equal(content.extendedTextMessage.canonicalUrl, undefined);
  assert.equal(warnings.length, 1);
});
