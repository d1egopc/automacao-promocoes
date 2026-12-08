"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");

const PUBLIC_KEY_SHA256 = "e5168ccaa215d74f54e6ceb8a0814588da651cdcacc916da07674ea8acd56dcf";
const runtimePath = /^(?:index\.js|modules\/[A-Za-z0-9._/-]+|utils\/[A-Za-z0-9._/-]+|marketplaces\/[A-Za-z0-9._/-]+|optimus-capture\/[A-Za-z0-9._/-]+)$/;
const forbiddenPath = /^(?:\.github\/|scripts\/|ops\/maintenance\/|docs\/|AGENTS\.md$|Dockerfile(?:\..*)?$|package(?:-lock)?\.json$|\.env(?:\.|$))/;

function fail(reason) { const error = new Error(reason); error.code = reason; throw error; }

function validateRelease(release) {
  if (!release || release.approvalMode !== "ci-incremental") fail("ci_approval_mode_required");
  if (release.provenance?.repo !== "d1egopc/automacao-promocoes" ||
      release.provenance?.branch !== "main" || release.provenance?.workflow !== "Deploy Backend VPS") fail("ci_provenance_denied");
  if (!Array.isArray(release.runtimeFiles) || release.runtimeFiles.length === 0 ||
      release.runtimeFiles.some(file => !runtimePath.test(file) || forbiddenPath.test(file) || file.split("/").includes(".."))) fail("ci_runtime_scope_denied");
  if (Object.hasOwn(release, "maintenanceUpdate") || Object.hasOwn(release, "policyUpdate") || Object.hasOwn(release, "gatePolicy")) fail("ci_policy_scope_denied");
}

function sign(payloadPath, envelopePath) {
  if (!payloadPath || !envelopePath || process.argv.length !== 4) fail("usage_payload_envelope");
  if (!process.env.OPTIMUS_MAINTENANCE_CI_SIGNING_KEY) fail("ci_signing_key_missing");
  const original = JSON.parse(fs.readFileSync(payloadPath, "utf8"));
  if (original.approvalMode && original.approvalMode !== "ci-incremental") fail("ci_approval_mode_conflict");
  if (original.provenance && (original.provenance.repo !== "d1egopc/automacao-promocoes" || original.provenance.branch !== "main" || original.provenance.workflow !== "Deploy Backend VPS")) fail("ci_provenance_conflict");
  const release = { ...original, approvalMode: "ci-incremental", provenance: {
    ...(original.provenance || {}), repo: "d1egopc/automacao-promocoes", branch: "main", workflow: "Deploy Backend VPS"
  } };
  validateRelease(release);
  const payload = Buffer.from(JSON.stringify(release) + "\n");
  if (payload.length > 16384) fail("approval_payload_too_large");
  const privateKey = crypto.createPrivateKey(process.env.OPTIMUS_MAINTENANCE_CI_SIGNING_KEY);
  if (privateKey.asymmetricKeyType !== "ed25519") fail("ci_signing_key_type");
  const publicKey = crypto.createPublicKey(privateKey);
  const fingerprint = crypto.createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex");
  if (fingerprint !== PUBLIC_KEY_SHA256) fail("ci_signing_key_fingerprint");
  const signature = crypto.sign(null, payload, privateKey);
  fs.writeFileSync(envelopePath, JSON.stringify({ payload: payload.toString("base64"), signature: signature.toString("base64") }) + "\n", { flag: "wx", mode: 0o600 });
  return { ok: true, release: release.id, signer: "ci", payloadBytes: payload.length };
}

if (require.main === module) {
  try { console.log(JSON.stringify(sign(process.argv[2], process.argv[3]))); }
  catch (error) { console.error(JSON.stringify({ ok: false, reason: error.code || "ci_sign_failed" })); process.exitCode = 1; }
}

module.exports = { validateRelease, sign, PUBLIC_KEY_SHA256 };
