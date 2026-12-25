"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "qualification/g94-startup/dependency-manifest.json"), "utf8"));
const visited = new Set();
const missing = [];
const dynamic = [];
const patterns = [
  /\brequire\s*\(\s*(["'])([^"']+)\1\s*\)/g,
  /\bimport\s*(?:[^"';]*?\s+from\s*)?(["'])([^"']+)\1/g,
  /\bimport\s*\(\s*(["'])([^"']+)\1\s*\)/g
];

function resolve(from, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), specifier);
  for (const candidate of [base, `${base}.js`, `${base}.cjs`, `${base}.json`, path.join(base, "index.js"), path.join(base, "index.cjs")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  missing.push({ from: path.relative(root, from).replaceAll("\\", "/"), specifier });
  return null;
}

function walk(file) {
  file = path.resolve(file);
  if (visited.has(file)) return;
  visited.add(file);
  const text = fs.readFileSync(file, "utf8");
  for (const re of patterns) {
    re.lastIndex = 0;
    for (let match; (match = re.exec(text));) {
      const target = resolve(file, match[2]);
      if (target) walk(target);
    }
  }
  text.split(/\r?\n/).forEach((line, index) => {
    if (/\brequire\s*\((?!\s*["'])|\bimport\s*\((?!\s*["'])/.test(line)) {
      dynamic.push({ file: path.relative(root, file).replaceAll("\\", "/"), line: index + 1 });
    }
  });
}

walk(path.join(root, "index.js"));
assert.deepEqual(missing, [], `runtime-relative dependencies missing: ${JSON.stringify(missing)}`);
assert.deepEqual(dynamic, [], `dynamic module edges require manual closure review: ${JSON.stringify(dynamic)}`);

for (const row of manifest.runtimeRecovered) {
  const file = path.join(root, row.path);
  const raw = fs.readFileSync(file);
  assert.equal(raw.length, row.bytes, `${row.path}: byte length differs from source manifest`);
  assert.equal(crypto.createHash("sha256").update(raw).digest("hex"), row.sha256, `${row.path}: source hash differs`);
  assert.equal(row.sourceBlobVerified, true, `${row.path}: historical source blob was not verified`);
  assert.ok(visited.has(file), `${row.path}: recovered file is not reachable from index.js`);
}

for (const row of manifest.runtimeSecurityOverlays || []) {
  // The repository stores text as LF. Normalize the Windows checkout's CRLF
  // before comparing it with the manifest's canonical Git-blob hash.
  const raw = Buffer.from(fs.readFileSync(path.join(root, row.path), "utf8").replace(/\r\n/g, "\n"));
  assert.equal(crypto.createHash("sha256").update(raw).digest("hex"), row.sha256, `${row.path}: security overlay hash differs`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "node_modules/parse5/package.json"), "utf8")).version, row.dependency.parse5);
  assert.match(fs.readFileSync(path.join(root, "Dockerfile"), "utf8"), /COPY modules\/whatsapp\/baileys-safe-link-preview\.mjs \.\/modules\/whatsapp\//);
}

for (const row of manifest.originalAutoCleanCandidateFiles) {
  const raw = fs.readFileSync(path.join(root, row.path));
  assert.equal(crypto.createHash("sha256").update(raw).digest("hex"), row.sha256, `${row.path}: original Auto-Clean candidate changed`);
}

for (const row of manifest.historicalRegressionTests) {
  const raw = fs.readFileSync(path.join(root, row.path));
  assert.equal(crypto.createHash("sha256").update(raw).digest("hex"), row.sha256, `${row.path}: historical regression test changed`);
}

const dockerfile = fs.readFileSync(path.join(root, "Dockerfile"), "utf8");
const dockerignore = fs.readFileSync(path.join(root, ".dockerignore"), "utf8").split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith("#"));
assert.match(dockerfile, /^COPY\s+\.\s+\./m, "Dockerfile no longer copies the verified source tree");
assert.equal(manifest.dockerContext.dockerignoreExcludesRuntimeSources, false);
assert.equal(dockerignore.some(rule => /^(?:modules|index\.js)(?:\/|$)/.test(rule)), false, "dockerignore excludes a runtime root");

console.log(JSON.stringify({
  result: "PASS",
  root: "index.js",
  reachableFiles: visited.size,
  missingRelativeDependencies: missing.length,
  dynamicRelativeLoads: dynamic.length,
  recoveredRuntimeFiles: manifest.runtimeRecovered.length,
  runtimeSecurityOverlays: (manifest.runtimeSecurityOverlays || []).length,
  originalAutoCleanCandidateFilesPinned: manifest.originalAutoCleanCandidateFiles.length,
  historicalRegressionTestsPinned: manifest.historicalRegressionTests.length,
  dockerfileCopy: "COPY . .",
  dockerignoreRuntimeExclusions: 0
}));
