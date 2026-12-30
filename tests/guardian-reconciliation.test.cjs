"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { qualify, authorityPair, unchangedAuthority } = require("../.github/scripts/guardian-reconciliation.cjs");
const guardian = require("../scripts/guardian-v1.cjs");
const root = path.resolve(__dirname, "..");
const image = "sha256:" + "a".repeat(64);
function git(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function put(dir, file, text) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); }
function commit(dir) { git(dir, "add", "."); git(dir, "commit", "-qm", "fixture"); return git(dir, "rev-parse", "HEAD"); }
function fixture(t, { candidate = () => {}, historical = () => {}, differentTree = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "optimus-reconciliation-test-"));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
    assert(path.basename(dir).startsWith("optimus-reconciliation-test-"));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  git(dir, "init", "-q"); git(dir, "config", "user.name", "Fixture"); git(dir, "config", "user.email", "fixture@example.invalid");
  git(dir, "config", "core.autocrlf", "false");
  put(dir, "modules/engine/auto-clean/service.js", "module.exports=1;\n");
  put(dir, "modules/demo/published.js", "module.exports=1;\n");
  put(dir, "scripts/guardian-v1.cjs", git(root, "show", "HEAD:scripts/guardian-v1.cjs") + "\n");
  for (const file of ["scripts/maintenance-ci-sign.cjs", "scripts/deploy-backend-vps-manual.sh", ".github/workflows/deploy-backend-vps.yml", "package.json", "package-lock.json", "Dockerfile", ".dockerignore"]) put(dir, file, "fixture\n");
  const base = commit(dir);
  for (const file of ["modules/engine/auto-clean/rejected-lock.js", "modules/engine/auto-clean/rejected-warmup.js", "tests/rejected-coordination.cjs", "tests/rejected-expiry.cjs"]) put(dir, file, "module.exports=2;\n");
  put(dir, "modules/engine/auto-clean/service.js", "module.exports=2;\n");
  historical(dir);
  const history = commit(dir);
  git(dir, "checkout", "--detach", base);
  put(dir, "marketplaces/diversos.js", "module.exports='correction';\n");
  candidate(dir);
  const approved = commit(dir);
  let tree = git(dir, "rev-parse", approved + "^{tree}");
  if (differentTree) { put(dir, "marketplaces/extra.js", "module.exports='unapproved';\n"); tree = git(dir, "rev-parse", commit(dir) + "^{tree}"); }
  const source = git(dir, "commit-tree", tree, "-p", history, "-p", approved, "-m", "reconciliation");
  git(dir, "checkout", "--detach", source);
  return { repo: dir, source, approved, history, authority: { baseSha: base, baseImage: image } };
}
// Planning uses the real, unmodified deletion/path/recipe/mode gates. The full
// real Guardian is separately run on the preserved PR117 checkout (68 tests).
function plan(repo, base, source) { const p = guardian.buildPlan(repo, base, source); return { ...p, result: p.validation, tests: [] }; }

test("authorized exact-tree restoration uses published authority, not historical main", t => {
  const f = fixture(t);
  const historical = guardian.buildPlan(f.repo, f.history, f.source);
  assert.equal(historical.validation, "BLOCKED");
  assert.equal(historical.blocked.filter(x => x.cause === "deleted_file_not_supported").length, 4);
  const r = qualify(f, plan);
  assert.equal(r.result, "PASS"); assert.equal(r.restoredAbsences.length, 4);
  assert.equal(r.guardian.baseSha, f.authority.baseSha);
  assert.deepEqual(r.guardian.runtimeFiles, ["marketplaces/diversos.js"]);
  assert.equal(r.activationAuthority, false);
});
test("tree different from explicitly approved candidate is rejected", t => assert.throws(() => qualify(fixture(t, { differentTree: true }), plan), /unapproved_tree/));
test("changing the approved SHA without matching both parents is rejected", t => {
  const f = fixture(t); f.approved = f.authority.baseSha;
  assert.throws(() => qualify(f, plan), /parents_mismatch/);
});
test("deleting a published file is rejected even if approval contains the deletion", t => {
  const f = fixture(t, { candidate: d => fs.unlinkSync(path.join(d, "modules/demo/published.js")) });
  assert.throws(() => qualify(f, plan), /removes_published_file/);
});
test("deletion hidden in both historical main and approved tree still hits normal Guardian", t => {
  const del = d => fs.unlinkSync(path.join(d, "modules/demo/published.js"));
  const r = qualify(fixture(t, { historical: del, candidate: del }), plan);
  assert.equal(r.result, "BLOCKED");
  assert(r.guardian.blocked.some(x => x.file === "modules/demo/published.js" && x.cause === "deleted_file_not_supported"));
});
for (const file of [".github/workflows/deploy-backend-vps.yml", "scripts/maintenance-ci-sign.cjs", "Dockerfile", "package-lock.json"]) {
  test("protected control remains immutable: " + file, t => {
    const f = fixture(t, { candidate: d => put(d, file, "changed\n") });
    assert.throws(() => qualify(f, plan), /control_changed/);
  });
}
test("candidate cannot replace the trusted Guardian", t => {
  const f = fixture(t, { candidate: d => put(d, "scripts/guardian-v1.cjs", "module.exports={};\n") });
  assert.throws(() => qualify(f, plan), /guardian_changed/);
});
test("unknown runtime path remains blocked", t => {
  const r = qualify(fixture(t, { candidate: d => put(d, "unknown/runtime.js", "module.exports=1;\n") }), plan);
  assert.equal(r.result, "BLOCKED"); assert(r.guardian.blocked.some(x => x.cause === "unknown_or_disallowed_runtime_path"));
});
test("dirty checkout is never silently cleaned", t => {
  const f = fixture(t); put(f.repo, "untracked.txt", "preserve me\n");
  assert.throws(() => qualify(f, plan), /checkout_dirty/);
  assert.equal(fs.readFileSync(path.join(f.repo, "untracked.txt"), "utf8"), "preserve me\n");
});
test("checkout SHA mismatch is rejected", t => {
  const f = fixture(t); f.source = f.approved;
  assert.throws(() => qualify(f, plan), /checkout_mismatch/);
});
test("unrelated authority commit is rejected", t => {
  const f = fixture(t);
  const tree = git(f.repo, "rev-parse", f.authority.baseSha + "^{tree}");
  f.authority.baseSha = git(f.repo, "commit-tree", tree, "-m", "unrelated");
  assert.throws(() => qualify(f, plan), /git_failed:merge-base/);
});
test("missing, malformed and extended authority objects fail closed", () => {
  for (const a of [null, {}, { baseSha: "main", baseImage: image }, { baseSha: "a".repeat(40), baseImage: "latest" }, { baseSha: "a".repeat(40), baseImage: image, allowDelete: true }]) assert.throws(() => authorityPair(a), /authority_invalid/);
});
test("authority must stay identical through the qualification window", () => {
  const a = { baseSha: "a".repeat(40), baseImage: image };
  assert.deepEqual(unchangedAuthority(a, { ...a }), a);
  assert.throws(() => unchangedAuthority(a, { ...a, baseSha: "b".repeat(40) }), /authority_changed/);
  assert.throws(() => unchangedAuthority(a, { ...a, baseImage: "sha256:" + "b".repeat(64) }), /authority_changed/);
});
for (const result of ["FAIL", "BLOCKED", "BASELINE_DEBT"]) test("Guardian result is preserved: " + result, t => {
  const r = qualify(fixture(t), (repo, base, source) => ({ ...plan(repo, base, source), result, tests: [{ status: result }] }));
  assert.equal(r.result, result); assert.equal(r.guardian.tests[0].status, result);
});
test("mismatched Guardian report is rejected", t => {
  assert.throws(() => qualify(fixture(t), () => ({ sourceSha: "a".repeat(40), baseSha: "b".repeat(40), result: "PASS" })), /report_mismatch/);
});
test("default integration executes the real protected Guardian CLI, not a test substitute", t => {
  const f = fixture(t);
  const r = qualify(f);
  assert.equal(r.guardian.sourceSha, f.source);
  assert.equal(r.guardian.baseSha, f.authority.baseSha);
  assert.equal(r.result, "BLOCKED");
  assert(r.guardian.tests.some(x => x.cause === "test_file_missing"));
});
test("proposed workflow isolates trusted authority reads from all candidate execution", () => {
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/guardian-reconciliation.yml"), "utf8");
  const before = workflow.split("  qualify:")[0];
  const after = workflow.split("  authority-unchanged:")[1];
  assert(before.includes("github.ref == 'refs/heads/main'"));
  assert(after.includes("github.ref == 'refs/heads/main'"));
  assert(!/actions\/checkout|npm ci/.test(before.replace(/^\s*#.*$/gm, "")));
  assert(!/actions\/checkout|npm ci/.test(after));
  assert.equal((workflow.match(/optimus-release-submit --baseline/g) || []).length, 2);
  assert(!/--build|--release|signing|workflow_call|pull_request:|secrets\./.test(workflow.replace(/^\s*#.*$/gm, "")));
  assert(workflow.includes("permissions:\n  contents: read"));
  assert(workflow.includes("OPTIMUS_RECONCILIATION_AUTHORITY: ${{ needs.authority.outputs.pair }}"));
  assert(workflow.includes("path: controls")); assert(workflow.includes("path: candidate"));
  assert(workflow.includes('test "$GITHUB_REF" = refs/heads/main'));
  assert(workflow.includes('test "$GITHUB_EVENT_NAME" = workflow_dispatch'));
  assert(workflow.includes("  authority:\n    needs: policy"));
});
