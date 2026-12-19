"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { testMatrix } = require("../scripts/guardian-v1.cjs");

test("mudancas comerciais e worker selecionam Golden dos seis marketplaces", () => {
  const paths = ["modules/engine/importer/adapters/mercadolivre.adapter.js", "modules/engine/importer/adapters/amazon.adapter.js", "modules/engine/importer/adapters/shopee.adapter.js", "modules/engine/importer/adapters/aliexpress.adapter.js", "modules/engine/importer/adapters/magalu.adapter.js", "modules/engine/importer/adapters/awin.adapter.js", "modules/local-worker/magalu-image-bytes.js", "optimus-capture/local-worker/magalu-image.js"];
  const golden = ["mercadolivre-identidade-canonica.test.js", "amazon-shortlink-afiliacao.test.js", "shopee-resgate-ocorrencias.test.js", "aliexpress-app-moedas-contrato.test.js", "magalu-v2-golden-path.test.js", "kabum-hotfix.test.js"];
  for (const file of paths) {
    const extension = file.startsWith("optimus-capture/");
    const matrix = testMatrix({runtimeFiles: extension ? [] : [file], ignoredFiles: extension ? [file] : []});
    for (const name of golden) assert.ok(matrix.some(spec => spec.file === `tests/${name}`), `${file}: ${name}`);
  }
});
