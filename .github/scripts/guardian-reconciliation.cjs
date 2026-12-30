#!/usr/bin/env node
"use strict";

// CI qualification only. Authority must come from the trusted Submitter job,
// never from a candidate file, PR field, historical merge-base or fallback.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const guardian = require("../../scripts/guardian-v1.cjs");
const SHA = /^[a-f0-9]{40}$/;
const IMAGE = /^sha256:[a-f0-9]{64}$/;
const controls = ["scripts/guardian-v1.cjs", "scripts/maintenance-ci-sign.cjs",
  "scripts/deploy-backend-vps-manual.sh", ".github/workflows/deploy-backend-vps.yml",
  "package.json", "package-lock.json", "Dockerfile", ".dockerignore"];

function check(value, message) { if (!value) throw new Error(message); }
function git(repo, args) {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8", windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024
  });
  check(result.status === 0, "reconciliation_git_failed:" + args[0]);
  return result.stdout.trimEnd();
}
function authorityPair(value) {
  check(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).sort().join(",") === "baseImage,baseSha" &&
    typeof value.baseSha === "string" && SHA.test(value.baseSha) &&
    typeof value.baseImage === "string" && IMAGE.test(value.baseImage),
  "reconciliation_authority_invalid");
  return { baseSha: value.baseSha, baseImage: value.baseImage };
}
function unchangedAuthority(before, after) {
  const a = authorityPair(before), b = authorityPair(after);
  check(a.baseSha === b.baseSha && a.baseImage === b.baseImage,
    "reconciliation_authority_changed");
  return a;
}
function validateExistingGuardian(repo, base, source) {
  // Keep the public CLI as the integration boundary; no new export or change
  // to the protected Guardian is required.
  const executed = spawnSync(process.execPath, [path.join(__dirname, "../../scripts/guardian-v1.cjs"),
    "validate", "--repo", repo, "--base", base, "--source", source], {
    encoding: "utf8", windowsHide: true, timeout: 20 * 60 * 1000, maxBuffer: 8 * 1024 * 1024
  });
  check([0, 1].includes(executed.status), "reconciliation_guardian_execution_failed");
  const report = JSON.parse(executed.stdout);
  check((executed.status === 0 && report.result === "PASS") ||
    (executed.status === 1 && ["FAIL", "BLOCKED"].includes(report.result)),
  "reconciliation_guardian_exit_mismatch");
  return report;
}
function qualify({ repo, source, history, approved, authority }, validate = validateExistingGuardian) {
  const active = authorityPair(authority);
  for (const sha of [source, history, approved]) check(typeof sha === "string" && SHA.test(sha), "reconciliation_sha_invalid");
  check(git(repo, ["rev-parse", "HEAD"]) === source, "reconciliation_checkout_mismatch");
  check(git(repo, ["status", "--porcelain=v1"]) === "", "reconciliation_checkout_dirty");
  for (const ref of [source, history, approved, active.baseSha]) git(repo, ["cat-file", "-e", ref + "^{commit}"]);
  check(git(repo, ["show", "-s", "--format=%P", source]) === history + " " + approved,
    "reconciliation_parents_mismatch");
  for (const ref of [active.baseSha, history, approved]) git(repo, ["merge-base", "--is-ancestor", ref, source]);
  git(repo, ["merge-base", "--is-ancestor", active.baseSha, history]);
  git(repo, ["merge-base", "--is-ancestor", active.baseSha, approved]);
  const tree = git(repo, ["rev-parse", source + "^{tree}"]);
  check(tree === git(repo, ["rev-parse", approved + "^{tree}"]), "reconciliation_unapproved_tree");
  // Changing approval inputs must never permit swapping out the trusted gate.
  const trustedRoot = path.resolve(__dirname, "../..");
  check(git(repo, ["rev-parse", source + ":scripts/guardian-v1.cjs"]) ===
    git(trustedRoot, ["rev-parse", "HEAD:scripts/guardian-v1.cjs"]), "reconciliation_guardian_changed");
  for (const file of controls) {
    check(git(repo, ["ls-tree", active.baseSha, "--", file]) === git(repo, ["ls-tree", source, "--", file]),
      "reconciliation_control_changed:" + file);
  }
  const removed = git(repo, ["diff", "--no-renames", "--diff-filter=D", "--name-only", "-z", history, source])
    .split("\0").filter(Boolean);
  for (const file of removed) {
    guardian.normalizeRuntimePath(file);
    check(git(repo, ["ls-tree", active.baseSha, "--", file]) === "",
      "reconciliation_removes_published_file:" + file);
  }
  // No exception is added to buildPlan: active->candidate deletions, unknown
  // paths, recipes, modes, dirty checkout, syntax and test failures still fail.
  const report = validate(repo, active.baseSha, source);
  check(report.sourceSha === source && report.baseSha === active.baseSha, "reconciliation_report_mismatch");
  return {
    kind: "rollback-reconciliation-ci-only", activationAuthority: false,
    sourceSha: source, approvedSha: approved, tree, historySha: history,
    active, restoredAbsences: removed, guardian: report, result: report.result
  };
}

function main(args) {
  const opts = {};
  const allowed = new Set(["repo", "source", "history", "approved", "report"]);
  check(args.length % 2 === 0, "reconciliation_arguments_invalid");
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace(/^--/, "");
    check(args[i] === "--" + key && allowed.has(key) && !Object.hasOwn(opts, key) && args[i + 1], "reconciliation_arguments_invalid");
    opts[key] = args[i + 1];
  }
  check([...allowed].every(key => typeof opts[key] === "string"), "reconciliation_arguments_missing");
  // Only the trusted workflow sets this from needs.authority.outputs. There is
  // deliberately no --base, --allow-delete, PR-file or baseline fallback.
  const authority = authorityPair(JSON.parse(process.env.OPTIMUS_RECONCILIATION_AUTHORITY || "null"));
  const report = qualify({ ...opts, authority });
  fs.writeFileSync(opts.report, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify(report, null, 2));
  if (report.result !== "PASS") process.exitCode = 1;
}
if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error("RECONCILIATION_BLOCKED " + error.message); process.exitCode = 1; }
}
module.exports = { qualify, authorityPair, unchangedAuthority };
