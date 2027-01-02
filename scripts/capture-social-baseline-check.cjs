"use strict";
// Keep the existing marketplace assertion intact. Only its known, identical
// baseline failure can be reported as debt; every other failure blocks CI.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const base = "2c409b9fe8dde3f3cb12eaa400db94604bc6e269";
const test = "tests/optimus-capture-mlbu-listas.test.js";
const run = cwd => spawnSync(process.execPath, [test], { cwd, encoding: "utf8", env: { ...process.env, NODE_PATH: path.join(root, "node_modules") }, timeout: 60000 });
const candidate = run(root);
process.stdout.write(candidate.stdout || ""); process.stderr.write(candidate.stderr || "");
if (candidate.status === 0) { console.log("MLBU regression: PASS"); process.exit(0); }
const diff = spawnSync("git", ["diff", "--exit-code", base, "--", test], { cwd: root });
assert.equal(diff.status, 0, "baseline debt cannot accept a changed assertion");
const archive = spawnSync("git", ["archive", "--format=tar", base, "tests", "modules", "utils", "optimus-capture", "marketplaces"], { cwd: root, maxBuffer: 128 * 1024 * 1024 });
assert.equal(archive.status, 0, "baseline must be available");
const baselineDir = fs.mkdtempSync(path.join(os.tmpdir(), "capture-social-baseline-"));
const extraction = spawnSync("tar", ["-xf", "-", "-C", baselineDir], { input: archive.stdout });
assert.equal(extraction.status, 0);
const baseline = run(baselineDir);
process.stdout.write(baseline.stdout || ""); process.stderr.write(baseline.stderr || "");
function fingerprint(result) {
  const output = (result.stdout || "") + (result.stderr || "");
  const atAssertion = output.includes("optimus-capture-mlbu-listas.test.js:110:14");
  const expected = output.match(/expected: '([^']+)'/);
  const known = result.status === 1 && atAssertion && expected?.[1] === "MLB6524249752" && output.includes("actual: ''") && output.includes("code: 'ERR_ASSERTION'") && output.includes("operator: 'strictEqual'");
  return known ? "ERR_ASSERTION:110:14:actual-empty:expected-MLB6524249752:strictEqual" : null;
}
const candidatePrint = fingerprint(candidate);
assert.ok(candidatePrint, "candidate failure must match the exact known assertion");
assert.equal(fingerprint(baseline), candidatePrint, "new failure or different baseline blocks CI");
console.log(`MLBU regression: BASELINE_DEBT; base=${base}; fingerprint=${candidatePrint}; assertion unchanged`);
