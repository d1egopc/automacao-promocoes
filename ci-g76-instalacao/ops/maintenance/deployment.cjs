"use strict";
const ciRuntimePath = /^(?:index\.js|modules\/[A-Za-z0-9._/-]+|utils\/[A-Za-z0-9._/-]+|marketplaces\/[A-Za-z0-9._/-]+|optimus-capture\/[A-Za-z0-9._/-]+)$/;
const ciForbiddenPath = /^(?:\.github\/|scripts\/|ops\/maintenance\/|docs\/|AGENTS\.md$|Dockerfile(?:\..*)?$|package(?:-lock)?\.json$|\.env(?:\.|$))/;

const { createHash, createPublicKey, KeyObject, randomUUID, verify } = require("node:crypto");
const digest = /^sha256:[a-f0-9]{64}$/;
const sha = /^[a-f0-9]{40}$/;
const releaseId = /^[a-z0-9][a-z0-9-]{0,63}$/;
const opId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const imageRef = /^[a-z0-9][a-z0-9./:-]{0,150}@sha256:[a-f0-9]{64}$/;

function requireOk(condition, reason) {
  if (!condition) throw Object.assign(new Error(reason), { maintenanceReason: reason });
}

// Root-protected, independently approved policy; never infer acceptance from CI
// output, environment variables or the release author's signed request alone.
const mlDebtTests = Object.freeze([
  "tests/ml-work-enrichment-active-integration.test.js",
  "tests/mercadolivre-radar-fallback.test.js",
  "tests/magalu-v2-golden-path.test.js",
  "tests/amazon-rio-captcha-guard.test.js"
]);
const sha256 = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function validateVerifiedBaseline(release, policy) {
  const rule = policy.verifiedBaseline;
  const evidence = release.gates.verifiedBaseline;
  const fail = value => requireOk(value, "verified_baseline_not_approved");
  fail(["source_integrity", "artifact_integrity", "syntax", "startup", "protected_contracts", "pg17", "recovery"]
    .every(check => policy.requiredChecks.includes(check) && release.gates.results[check] === "pass"));
  fail(rule?.version === 1 && sha256(rule.authorizationSha256) && evidence?.version === 1 &&
    evidence.authorizationSha256 === rule.authorizationSha256 &&
    evidence.sourceSha === release.sourceSha && evidence.baseSha === release.baseSha &&
    evidence.baseDigest === release.base.digest && evidence.candidateDigest === release.candidate.digest &&
    evidence.runId === release.gates.runId && sha256(evidence.reportSha256));
  fail(Array.isArray(rule.checks) && rule.checks.length > 0 &&
    rule.checks.every(check => ["golden", "guardian", "regressions"].includes(check)) &&
    Array.isArray(rule.gateIds) && rule.gateIds.length > 0 && new Set(rule.gateIds).size === rule.gateIds.length &&
    Array.isArray(rule.criticalGateIds) && rule.criticalGateIds.length > 0 &&
    rule.criticalGateIds.every(id => rule.gateIds.includes(id)) && rule.gateChecks &&
    rule.gateIds.every(id => rule.checks.includes(rule.gateChecks[id])) && Array.isArray(evidence.gates));
  const dynamic = rule.dynamicGates === true;
  fail(evidence.gates.length >= rule.gateIds.length &&
    new Set(evidence.gates.map(gate => gate.id)).size === evidence.gates.length &&
    rule.gateIds.every(id => evidence.gates.some(gate => gate.id === id)) &&
    (dynamic || evidence.gates.every(gate => rule.gateIds.includes(gate.id))));
  if (dynamic) fail(sha256(rule.guardianSha256) && evidence.guardianSha256 === rule.guardianSha256 &&
    evidence.gates.every(gate => typeof gate.critical === "boolean" && rule.checks.includes(gate.check)) &&
    evidence.matrixSha256 === hash(Buffer.from(JSON.stringify(evidence.gates.map(({ id, critical, check }) => ({ id, critical, check }))))));
  let debts = 0;
  for (const gate of evidence.gates) {
    const a = gate.base, b = gate.candidate;
    fail(b && b.error === null && b.skip === false && Number.isInteger(b.exit) && sha256(b.testFileSha256));
    if (gate.status === "PASS") { fail(b.exit === 0); continue; }
    fail(a && a.error === null && a.skip === false && sha256(a.testFileSha256) &&
      gate.status === "BASELINE_DEBT" && !rule.criticalGateIds.includes(gate.id) && (!dynamic || gate.critical === false) &&
      a.exit === 1 && b.exit === 1 && a.testFileSha256 === b.testFileSha256 &&
      sha256(a.fingerprint) && a.fingerprint === b.fingerprint);
    debts++;
  }
  fail(debts > 0);
  for (const [check, result] of Object.entries(release.gates.results)) {
    fail(result === "pass" || (rule.checks.includes(check) && ["fail", "baseline_debt"].includes(result) &&
      evidence.gates.some(gate => (rule.gateChecks[gate.id] || (dynamic && gate.check)) === check && gate.status === "BASELINE_DEBT")));
  }
  return evidence;
}

function prepareApproval({ release, report, imageEvidence, policy }, now = Date.now()) {
  requireOk(release && report && imageEvidence && policy, "approval_inputs_missing");
  requireOk(releaseId.test(release.id) && sha.test(release.sourceSha) && sha.test(release.baseSha) &&
    release.sourceSha === report.source && release.baseSha === report.base && report.readyForApproval === true &&
    ["PASS", "BASELINE_DEBT"].includes(report.status) && report.preflight === "PASS" &&
    report.guardian?.exit === 0 && report.guardian.skip === false && report.guardian.error === null &&
    ["PASS", "BASELINE_DEBT"].includes(report.guardian.result), "composition_not_approved");
  for (const artifact of [release.base, release.candidate]) requireOk(artifact && digest.test(artifact.digest) &&
    digest.test(artifact.imageId) && imageRef.test(artifact.ref) && artifact.ref.endsWith("@" + artifact.digest), "invalid_artifact");
  requireOk(imageEvidence.sourceSha === release.sourceSha && imageEvidence.baseSha === release.baseSha &&
    imageEvidence.baseDigest === release.base.digest && imageEvidence.candidateDigest === release.candidate.digest &&
    imageEvidence.candidateImageId === release.candidate.imageId && imageEvidence.runtimeDiffVerified === true &&
    JSON.stringify(imageEvidence.runtimeFiles) === JSON.stringify(release.runtimeFiles) &&
    /^[1-9][0-9]{0,19}$/.test(imageEvidence.runId) && sha256(imageEvidence.reportSha256), "image_evidence_mismatch");
  const record = structuredClone(release);
  record.version = 1;
  record.purpose = policy.purpose;
  record.profile = policy.profile;
  record.approvedAt = new Date(now).toISOString();
  record.expiresAt = new Date(now + 3600000).toISOString();
  record.gates = { sourceSha: record.sourceSha, baseDigest: record.base.digest, candidateDigest: record.candidate.digest,
    runId: imageEvidence.runId, runtimeDiffVerified: true, results: { ...imageEvidence.results,
      guardian: report.guardian.result === "BASELINE_DEBT" ? "baseline_debt" : "pass" } };
  if (report.status === "BASELINE_DEBT") {
    record.gates.verifiedBaseline = { version: 1, authorizationSha256: policy.verifiedBaseline?.authorizationSha256,
      sourceSha: record.sourceSha, baseSha: record.baseSha, baseDigest: record.base.digest,
      candidateDigest: record.candidate.digest, runId: imageEvidence.runId,
      reportSha256: hash(Buffer.from(JSON.stringify(report))), gates: report.gates.map(gate => {
        const side = value => ({ exit: value.exit, skip: value.skip, error: value.error,
          testFileSha256: value.testFileSha256, ...(gate.status === "BASELINE_DEBT" ? { fingerprint: value.fingerprint } : {}) });
        return { id: gate.id, status: gate.status, candidate: side(gate.candidate),
          ...(policy.verifiedBaseline.dynamicGates ? { critical: gate.critical === true ||
            policy.verifiedBaseline.criticalGateIds.includes(gate.id),
            check: policy.verifiedBaseline.gateChecks[gate.id] || gate.check || "guardian" } : {}),
          ...(gate.status === "BASELINE_DEBT" ? { base: side(gate.base) } : {}) };
      }) };
    if (policy.verifiedBaseline.dynamicGates) {
      record.gates.verifiedBaseline.guardianSha256 = imageEvidence.guardianSha256;
      record.gates.verifiedBaseline.matrixSha256 = hash(Buffer.from(JSON.stringify(record.gates.verifiedBaseline.gates
        .map(({ id, critical, check }) => ({ id, critical, check })))));
    }
    validateVerifiedBaseline(record, policy);
  } else {
    requireOk(policy.requiredChecks.every(check => record.gates.results[check] === "pass") &&
      Object.values(record.gates.results).every(result => result === "pass"), "required_checks_not_approved");
  }
  requireOk(Buffer.byteLength(JSON.stringify(record)) <= 16384, "approval_payload_too_large");
  return record;
}

function updateMaintenance(plan, staging, { paths, verify, write, audit }) {
  const fs = require("node:fs"), path = require("node:path");
  const files = ["ops/maintenance/broker.cjs", "ops/maintenance/deployment.cjs", "ops/maintenance/entry.cjs"];
  requireOk(plan?.version === 1 && sha.test(plan.sourceSha) &&
    JSON.stringify(Object.keys(plan.files || {}).sort()) === JSON.stringify(files), "update_scope_invalid");
  const managed = files.map(file => path.join(paths.base, file)).concat([paths.manifest, paths.state, paths.config]);
  for (const target of [...managed, staging]) {
    let cursor = path.resolve(target);
    while (true) {
      requireOk(!fs.lstatSync(cursor).isSymbolicLink(), "update_symlink_denied");
      const parent = path.dirname(cursor); if (parent === cursor) break; cursor = parent;
    }
  }
  const before = managed.map(file => ({ file, bytes: fs.readFileSync(file), mode: fs.statSync(file).mode & 0o777 }));
  const manifest = JSON.parse(fs.readFileSync(paths.manifest)), state = JSON.parse(fs.readFileSync(paths.state));
  const config = JSON.parse(fs.readFileSync(paths.config));
  for (const file of files) {
    const pin = plan.files[file], source = path.join(staging, file);
    requireOk(sha256(pin?.before) && sha256(pin?.after) && !fs.lstatSync(source).isSymbolicLink() &&
      hash(fs.readFileSync(source)) === pin.after, "update_pin_invalid");
  }
  if (files.every(file => hash(fs.readFileSync(path.join(paths.base, file))) === plan.files[file].after)) {
    requireOk(state.maintenanceRevision === plan.sourceSha && files.every(file =>
      manifest.files.some(item => item.path === file && item.sha256 === plan.files[file].after)) &&
      JSON.stringify(config.policy.requiredChecks) === JSON.stringify(plan.policy.requiredChecks) &&
      JSON.stringify(config.policy.verifiedBaseline) === JSON.stringify(plan.policy.verifiedBaseline), "update_already_applied_mismatch");
    verify();
    return { ok: true, action: "maintenance_already_updated", sourceSha: plan.sourceSha };
  }
  const intended = [];
  for (const file of files) {
    const pin = plan.files[file], source = path.join(staging, file), target = path.join(paths.base, file);
    requireOk(sha256(pin?.before) && sha256(pin?.after) && !fs.lstatSync(source).isSymbolicLink(), "update_pin_invalid");
    requireOk(hash(fs.readFileSync(target)) === pin.before && hash(fs.readFileSync(source)) === pin.after, "update_hash_mismatch");
    requireOk(manifest.files.filter(item => item.path === file && item.sha256 === pin.before).length === 1,
      "update_manifest_mismatch");
    manifest.files.find(item => item.path === file).sha256 = pin.after;
    intended.push({ file: target, bytes: fs.readFileSync(source), mode: 0o644 });
  }
  requireOk(plan.policy && Array.isArray(plan.policy.requiredChecks) && plan.policy.verifiedBaseline?.version === 1 &&
    ["golden", "guardian", "source_integrity", "artifact_integrity", "syntax", "startup", "protected_contracts", "pg17", "recovery"]
      .every(check => plan.policy.requiredChecks.includes(check)) && sha256(plan.policy.verifiedBaseline.authorizationSha256),
  "update_policy_invalid");
  requireOk(config.policy.requiredChecks.every(check => plan.policy.requiredChecks.includes(check)), "update_required_check_removed");
  const rule = plan.policy.verifiedBaseline;
  requireOk(Array.isArray(rule.checks) && rule.checks.length > 0 && rule.checks.every(check =>
    ["guardian", "golden", "regressions"].includes(check)) && Array.isArray(rule.gateIds) && rule.gateIds.length > 0 &&
    new Set(rule.gateIds).size === rule.gateIds.length && Array.isArray(rule.criticalGateIds) && rule.criticalGateIds.length > 0 &&
    rule.criticalGateIds.every(id => rule.gateIds.includes(id)) && rule.gateChecks &&
    rule.gateIds.every(id => rule.checks.includes(rule.gateChecks[id])) &&
    (rule.dynamicGates === undefined || rule.dynamicGates === false ||
      (rule.dynamicGates === true && sha256(rule.guardianSha256))), "update_baseline_policy_invalid");
  requireOk(JSON.stringify(Object.keys(plan.policy).sort()) === JSON.stringify(["requiredChecks", "verifiedBaseline"]),
    "update_policy_scope_invalid");
  verify(); // Existing installed verifier: exit 0 is success, with or without JSON.
  const backup = fs.mkdtempSync(path.join(paths.backups, "maintenance-policy-"));
  fs.chmodSync(backup, 0o700);
  for (const [index, item] of before.entries()) fs.writeFileSync(path.join(backup, String(index)), item.bytes, { mode: 0o600 });
  fs.writeFileSync(path.join(backup, "recovery.json"), JSON.stringify(before.map(({ file, mode, bytes }) =>
    ({ file, mode, sha256: hash(bytes) }))), { mode: 0o600 });
  config.policy = { ...config.policy, ...plan.policy };
  manifest.maintenanceRevision = plan.sourceSha;
  const manifestBytes = Buffer.from(JSON.stringify(manifest) + "\n");
  state.maintenanceRevision = plan.sourceSha;
  state.payloadManifestSha256 = hash(manifestBytes);
  intended.push({ file: paths.config, bytes: Buffer.from(JSON.stringify(config) + "\n"), mode: 0o600 },
    { file: paths.manifest, bytes: manifestBytes, mode: 0o644 },
    { file: paths.state, bytes: Buffer.from(JSON.stringify(state) + "\n"), mode: 0o600 });
  try {
    audit({ action: "maintenance_update_started", sourceSha: plan.sourceSha });
    for (const item of intended) write(item.file, item.bytes, item.mode);
    verify();
    audit({ action: "maintenance_update_verified", sourceSha: plan.sourceSha });
    return { ok: true, action: "maintenance_updated", sourceSha: plan.sourceSha, backup };
  } catch (error) {
    try {
      for (const item of before) write(item.file, item.bytes, item.mode);
      verify();
      error.maintenanceReason = "maintenance_update_reverted";
    } catch (_) { error.maintenanceReason = "maintenance_update_recovery_required"; }
    error.backup = backup;
    throw error;
  }
}

function restoreMaintenance(backup, { paths, verify, write, audit }) {
  const fs = require("node:fs"), path = require("node:path");
  const allowed = ["broker.cjs", "deployment.cjs", "entry.cjs"].map(file => path.join(paths.base, "ops/maintenance", file))
    .concat([paths.manifest, paths.state, paths.config]);
  const records = JSON.parse(fs.readFileSync(path.join(backup, "recovery.json")));
  requireOk(Array.isArray(records) && records.length === allowed.length &&
    new Set(records.map(record => record.file)).size === allowed.length &&
    records.every(record => allowed.includes(record.file) && [0o600, 0o644].includes(record.mode) && sha256(record.sha256)),
  "maintenance_recovery_scope_invalid");
  const contents = records.map((record, index) => {
    const source = path.join(backup, String(index));
    requireOk(!fs.lstatSync(source).isSymbolicLink(), "maintenance_recovery_symlink_denied");
    const bytes = fs.readFileSync(source);
    requireOk(hash(bytes) === record.sha256, "maintenance_recovery_hash_mismatch");
    return { ...record, bytes };
  });
  for (const record of contents) write(record.file, record.bytes, record.mode);
  verify();
  audit({ action: "maintenance_previous_version_restored" });
  return { ok: true, action: "maintenance_restored", backup };
}
function validateMlBaselineDebt(release, policy, now) {
  const acceptance = policy.mlBaselineDebtAcceptance;
  const evidence = release.gates.baselineDebt;
  const fail = condition => requireOk(condition, "baseline_debt_not_approved");
  fail(acceptance && evidence && acceptance.version === 1 && evidence.version === 1 &&
    acceptance.decision === "BASELINE_DEBT_ACCEPTED" &&
    release.gates.baselineDebtDecision === "BASELINE_DEBT_ACCEPTED" &&
    acceptance.releaseId === release.id && acceptance.sourceSha === release.sourceSha &&
    acceptance.baseSha === release.baseSha && acceptance.baseDigest === release.base.digest &&
    acceptance.baseImageId === release.base.imageId &&
    acceptance.candidateDigest === release.candidate.digest &&
    acceptance.candidateImageId === release.candidate.imageId &&
    sha256(acceptance.authorizationSha256) &&
    evidence.authorizationSha256 === acceptance.authorizationSha256 &&
    sha256(acceptance.evidenceSha256) &&
    hash(Buffer.from(JSON.stringify(evidence))) === acceptance.evidenceSha256 &&
    sha256(acceptance.runtimeFilesSha256) &&
    hash(Buffer.from(JSON.stringify(release.runtimeFiles))) === acceptance.runtimeFilesSha256 &&
    Date.parse(acceptance.approvedAt) <= now && now < Date.parse(acceptance.expiresAt) &&
    Date.parse(acceptance.expiresAt) <= Date.parse(release.expiresAt) &&
    Date.parse(acceptance.expiresAt) - Date.parse(acceptance.approvedAt) <= 7 * 86400000 &&
    JSON.stringify(release.runtimeFiles.slice().sort()) === JSON.stringify([
      "modules/engine/importer/importer.service.js", "ops/maintenance/broker.cjs",
      "ops/maintenance/deployment.cjs"
    ]));
  fail(evidence.baseline?.sourceSha === release.baseSha &&
    evidence.baseline.digest === release.base.digest &&
    evidence.candidate?.sourceSha === release.sourceSha &&
    evidence.candidate.digest === release.candidate.digest &&
    evidence.candidate.runId === release.gates.runId);
  for (const report of [evidence.baseline, evidence.candidate]) {
    fail(sha256(report.reportSha256) && /^[1-9][0-9]{0,19}$/.test(report.runId) &&
      report.golden === "fail" && Array.isArray(report.failures) && report.failures.length === 4);
    const tests = new Set();
    for (const failure of report.failures) {
      fail(mlDebtTests.includes(failure.test) && !tests.has(failure.test) &&
        sha256(failure.testFileSha256) && sha256(failure.assertionSha256) && sha256(failure.fingerprint));
      tests.add(failure.test);
    }
  }
  fail(evidence.baseline.failures.every(before => {
    const after = evidence.candidate.failures.find(item => item.test === before.test);
    return after.testFileSha256 === before.testFileSha256 &&
      after.assertionSha256 === before.assertionSha256 && after.fingerprint === before.fingerprint;
  }));
}

function keyCandidates(publicKey) {
  if (!Array.isArray(publicKey)) return [{ name: "owner", mode: "owner", key: publicKey }];
  return publicKey.map(item => ({ name: item.name, mode: item.mode, key: item.key }));
}

function ciSignerScope(release, ciPolicy) {
  requireOk(ciPolicy?.version === 1 && ciPolicy.mode === "ci-incremental", "ci_signer_policy_missing");
  requireOk(JSON.stringify(ciPolicy.runtimePrefixes) === JSON.stringify([
    "index.js", "modules/", "utils/", "marketplaces/", "optimus-capture/"
  ]) && JSON.stringify(ciPolicy.deniedPrefixes) === JSON.stringify([
    ".github/", "scripts/", "ops/maintenance/", "docs/", "AGENTS.md", "Dockerfile",
    "package.json", "package-lock.json", ".env"
  ]), "ci_signer_policy_scope_invalid");
  requireOk(release.approvalMode === "ci-incremental" &&
    release.provenance?.repo === ciPolicy.repo && release.provenance?.branch === ciPolicy.branch &&
    release.provenance?.workflow === ciPolicy.workflow, "ci_provenance_denied");
  const closed = ciPolicy.libsignalLogAggregation;
  const closedAccepted = closed && hash(Buffer.from(JSON.stringify(closed))) === "7a3298ec217ef464c3b8eaa30f74f9936f1a052e3531bb84859d0de6c260f624" &&
    release.baseSha === closed.baseSha && release.base?.digest === closed.baseImage &&
    release.ci?.closedBuildProfile?.name === closed.name && release.ci.closedBuildProfile.sha256 === "7a3298ec217ef464c3b8eaa30f74f9936f1a052e3531bb84859d0de6c260f624" &&
    JSON.stringify(release.runtimeFiles) === JSON.stringify(Object.keys(closed.runtimeHashes).sort());
  requireOk(closedAccepted || (Array.isArray(release.runtimeFiles) && release.runtimeFiles.length > 0 &&
    release.runtimeFiles.every(file => ciRuntimePath.test(file) && !ciForbiddenPath.test(file) &&
      !file.split("/").includes(".."))), "ci_runtime_scope_denied");
  requireOk(!Object.hasOwn(release, "maintenanceUpdate") && !Object.hasOwn(release, "policyUpdate") &&
    !Object.hasOwn(release, "gatePolicy") && !Object.hasOwn(release, "emergencyRollback"), "ci_policy_scope_denied");
}

function approvedRelease(envelope, publicKey, id, policy, now = Date.now(), ciPolicy = null) {
  requireOk(releaseId.test(id), "invalid_release_id");
  requireOk(typeof envelope.payload === "string" && typeof envelope.signature === "string", "invalid_approval");
  const payload = Buffer.from(envelope.payload, "base64");
  requireOk(payload.length > 0 && payload.length <= 16384, "invalid_signature");
  const signature = Buffer.from(envelope.signature, "base64");
  const candidates = keyCandidates(publicKey);
  let signer = null;
  let signerKey = null;
  for (const candidate of candidates) {
    try {
      const key = candidate.key instanceof KeyObject ? candidate.key : createPublicKey(candidate.key);
      if (key.type === "public" && key.asymmetricKeyType === "ed25519" && verify(null, payload, key, signature)) {
        signer = candidate;
        signerKey = key;
        break;
      }
    } catch (_) { /* try the next explicitly configured public key */ }
  }
  requireOk(signer !== null, "invalid_signature");
  const release = JSON.parse(payload.toString("utf8"));
  if (signer.mode === "ci") {
    requireOk(ciPolicy?.publicKeySha256 === createHash("sha256").update(
      signerKey.export({ type: "spki", format: "der" })).digest("hex"), "ci_key_fingerprint_mismatch");
    ciSignerScope(release, ciPolicy);
  }
  const checkedAt = Date.parse(release.approvedAt);
  const expires = Date.parse(release.expiresAt);
  const validArtifact = item => item && digest.test(item.digest) && digest.test(item.imageId) &&
    ((imageRef.test(item.ref) && item.ref.endsWith("@" + item.digest)) ||
     ((signer.mode === "ci" || signer.mode === "owner" && release.emergencyRollback) && item.ref === item.imageId && item.digest === item.imageId));
  requireOk(release.version === 1 && release.id === id &&
    sha.test(release.sourceSha) && sha.test(release.baseSha) &&
    validArtifact(release.base) && validArtifact(release.candidate) &&
    release.base.digest !== release.candidate.digest &&
    release.purpose === policy.purpose && release.profile === policy.profile &&
    checkedAt <= now && now < expires && expires - checkedAt <= 7 * 86400000 &&
    Array.isArray(release.runtimeFiles) && release.runtimeFiles.length > 0 &&
    release.runtimeFiles.every(file => /^[a-zA-Z0-9_-]+(?:[./-][a-zA-Z0-9_-]+)*$/.test(file)) &&
    new Set(release.runtimeFiles).size === release.runtimeFiles.length,
    "invalid_release");
  const gates = release.gates;
  if (release.emergencyRollback) {
    const r=release.emergencyRollback,h=r.historicalApproval;
    requireOk(signer.mode==="owner" && opId.test(r.operationId||"") && Number.isSafeInteger(r.generation) && r.generation>=0 &&
      typeof r.epoch==="string" && Number.isFinite(Date.parse(r.epoch)) && expires>checkedAt && expires-checkedAt<=3600000 &&
      !["maintenanceUpdate","policyUpdate","gatePolicy"].some(k=>Object.hasOwn(release,k)) && h && releaseId.test(h.id||""),"emergency_rollback_authorization_invalid");
    const priorRaw=JSON.parse(Buffer.from(h.envelope?.payload||"","base64").toString("utf8"));
    requireOk(!priorRaw.emergencyRollback && priorRaw.id===h.id && Number.isFinite(Date.parse(priorRaw.approvedAt)),"emergency_rollback_history_invalid");
    // Expiry is checked at the historical approval's issuance ONLY for proving
    // the unchanged old image. This new owner authorization must be fresh.
    const prior=approvedRelease(h.envelope,publicKey,h.id,policy,Date.parse(priorRaw.approvedAt),ciPolicy);
    requireOk(prior.sourceSha===release.sourceSha && prior.candidate.digest===release.candidate.digest &&
      prior.candidate.imageId===release.candidate.imageId && prior.candidate.ref===release.candidate.ref &&
      gates?.mode==="EXACT_SIGNED_IMAGE_ROLLBACK", "emergency_rollback_target_not_approved");
    Object.defineProperty(release,"approvalSigner",{value:signer.name,enumerable:false});
    Object.defineProperty(release,"emergencyRollbackApproved",{value:true,enumerable:false});
    return release;
  }
  if (signer.mode === "ci" && ciPolicy.evidenceContract === "native-guardian-v1") {
    const ci = release.ci, report = ci?.nativeGuardian;
    requireOk(gates?.sourceSha === release.sourceSha && gates.baseDigest === release.base.digest &&
      gates.candidateDigest === release.candidate.digest && /^[1-9][0-9]{0,19}$/.test(gates.runId) &&
      /^[1-9][0-9]{0,3}$/.test(ci?.runAttempt) && sha256(ci.imageEvidenceSha256) && sha256(ci.reportSha256) &&
      report && ["PASS", "BASELINE_DEBT"].includes(report.result) && Array.isArray(report.tests) && report.tests.length > 0 &&
      new Set(report.tests.map(test => test.id)).size === report.tests.length && report.tests.every(test =>
        typeof test.critical === "boolean" && sha256(test.testFileSha256) && (test.status === "PASS" ||
          (test.status === "BASELINE_DEBT" && test.critical === false && sha256(test.candidateFingerprint) &&
           test.candidateFingerprint === test.baselineFingerprint))), "ci_essential_checks_not_approved");
    Object.defineProperty(release, "approvalSigner", { value: signer.name, enumerable: false });
    return release;
  }
  requireOk(Array.isArray(policy.requiredChecks) && policy.requiredChecks.includes("golden") &&
    gates?.sourceSha === release.sourceSha && gates?.baseDigest === release.base.digest &&
    gates?.candidateDigest === release.candidate.digest &&
    /^[1-9][0-9]{0,19}$/.test(gates.runId) && gates.runtimeDiffVerified === true &&
    policy.requiredChecks.every(check => Object.hasOwn(gates.results || {}, check)),
    "required_checks_not_approved");
  const verifiedDebtRequested = Boolean(gates.verifiedBaseline);
  const debtRequested = gates.results.golden === "fail";
  if (verifiedDebtRequested) {
    requireOk(!gates.baselineDebt && !gates.baselineDebtDecision, "baseline_policy_conflict");
    validateVerifiedBaseline(release, policy);
    return release;
  }
  requireOk(policy.requiredChecks.every(check => gates.results[check] === "pass" ||
    (check === "golden" && debtRequested)) &&
    Object.entries(gates.results).every(([check, result]) => result === "pass" ||
      (check === "golden" && debtRequested)), "required_checks_not_approved");
  if (debtRequested) validateMlBaselineDebt(release, policy, now);
  else requireOk(!gates.baselineDebt && !gates.baselineDebtDecision, "baseline_debt_not_approved");
  Object.defineProperty(release, "approvalSigner", { value: signer.name, enumerable: false });
  return release;
}

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const owner = operation => "maintenance:" + operation.id;
const sameEpoch = (status, operation) => status.ok === true && !status.epochMismatch &&
  status.epoch === operation.epoch && (!status.fenceEpoch || status.fenceEpoch === operation.epoch);
const drained = status => status.state === "DRAINED" && status.claimed === 0 && status.sendStarted === 0;
const terminal = new Set(["open", "rolled_back", "abandoned"]);

const failureLabels = {
  backend_not_unique: "O backend deixou de executar",
  backend_or_postgres_unhealthy: "A saúde do backend ou do PostgreSQL falhou",
  backend_http_unhealthy: "O backend deixou de responder com HTTP 200",
  docker_timeout: "O Docker não respondeu dentro do prazo",
  rollback_postgres_unhealthy: "O PostgreSQL não atende à verificação de recuperação",
  rollback_target_not_qualified: "A versão anterior não está qualificada para recuperar esta publicação",
  recovery_failed: "A verificação ou a troca da imagem falhou"
};

function describeFailure(error) {
  const code = error.maintenanceReason;
  return Object.hasOwn(failureLabels, code)
    ? { codigo: code, descricao: failureLabels[code] }
    : { codigo: "recovery_failed", descricao: failureLabels.recovery_failed };
}

function createDeployment({ host, journal, audit, wait, attempts = 24, healthAttempts = 12, continuity,
  automaticRollbackTargets = [], observationWait = null, now = Date.now }) {
  const qualifies = (release, epoch) => automaticRollbackTargets.some(target =>
    target?.epoch === epoch && target.sourceSha === release.baseSha &&
    target.image === release.base.imageId && target.rejectedSourceSha === release.sourceSha &&
    target.rejectedImage === release.candidate.imageId && sha256(target.validationSha256));

  const healthObservations = [];
  let omittedHealth = 0;
  function observedHealth(target, baseline) {
    const started = process.hrtime.bigint();
    const allowed = ["backend_not_unique", "backend_or_postgres_unhealthy", "backend_http_unhealthy", "compose_image_not_pinned", "backend_image_changed", "postgres_changed"];
    const add = (result, reason) => {
      healthObservations.push({gate:"saude_backend",esperado:"aprovado",encontrado:result === "aprovado" ? "aprovado" : reason,resultado:result,duracaoMs:Number((process.hrtime.bigint()-started)/1000000n),motivo:result === "falha" ? reason : null});
      if (healthObservations.length > 256) {healthObservations.shift();omittedHealth++;}
    };
    try { const result=host.health(target, baseline); add("aprovado",null); return result; }
    catch (error) {add("falha",allowed.includes(error.maintenanceReason)?error.maintenanceReason:"falha_nao_identificada");throw error;}
  }

  function persistGateObservations(id, eligibility = null, rollback = "nao_avaliado") {
    try {
      const entries = continuity?.takeGateObservations?.() || [];
      const health = healthObservations.splice(0);
      const omitted = (Number.isSafeInteger(entries.omitted) ? entries.omitted : 0) + omittedHealth + Math.max(0, entries.length + health.length - 256);
      omittedHealth = 0;
      entries.push(...health);
      if (!entries.length) return;
      const current = journal.read();
      if (!current || current.id !== id) return;
      journal.write({ ...current, gateDiagnostics: { entries: entries.slice(-256), omitted,
        recoveryEligible: eligibility, rollbackDecision: rollback } });
    } catch (_) {
      try { audit({ outcome: "gate_diagnostics_unavailable", operation: id }); } catch (_) {}
    }
  }

  function reportRecovery(op, error, started, moment, recovery) {
    const final = journal.read();
    const restored = recovery?.phase === "rolled_back" && final?.id === op.id &&
      final.target === op.release.base.digest;
    const report = {
      versaoPublicada: moment === "post_open" ? { imagem: op.release.candidate.digest, codigo: op.release.sourceSha } : null,
      versaoRejeitada: { imagem: op.release.candidate.digest, codigo: op.release.sourceSha },
      versaoRestaurada: restored ? { imagem: final.target, codigo: op.release.baseSha, geracao: final.generation } : null,
      horarioOcorrencia: new Date(started).toISOString(),
      motivo: moment === "post_open" ? "Falha persistente após a abertura da publicação" : "Falha durante a ativação",
      erroObservado: describeFailure(error),
      duracaoRecuperacaoMs: Math.max(0, now() - started),
      resultado: restored ? "recuperado" : recovery?.phase === "abandoned" ? "troca não iniciada" : "recuperação não confirmada",
      erroRecuperacao: recovery?.reason ? describeFailure({ maintenanceReason: recovery.reason }) : null,
      causaRaiz: "em investigação"
    };
    error.rollbackReport = report;
    audit({ outcome: "automatic_rollback_report", operation: op.id, report });
  }

  async function observePublished(op) {
    if (!observationWait) return;
    let failed = 0;
    for (let sample = 0; sample < 6 || failed > 0; sample++) {
      await observationWait();
      requireOk(state(op, host.fence("status")).state === "OPEN", "release_not_verified");
      try {
        observedHealth(op.release.candidate, op.baseline);
        continuity?.health(op, op.release.candidate);
        failed = 0;
      } catch (error) {
        // Only failures that can indicate an unhealthy backend count as evidence.
        if (!["backend_not_unique", "backend_or_postgres_unhealthy", "backend_http_unhealthy"].includes(error.maintenanceReason)) throw error;
        if (++failed >= 2) throw error;
      }
    }
  }
  function save(op, phase) {
    const next = { ...op, phase };
    journal.write(next);
    audit({ operation: op.id, release: op.release.id, phase, epoch: op.epoch, generation: op.generation });
    return next;
  }

  function state(op, status) {
    requireOk(sameEpoch(status, op) && status.generation === op.generation &&
      status.owner === owner(op), "fence_ownership_or_epoch_changed");
    return status;
  }

  async function awaitDrained(op) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const s = state(op, host.fence("status"));
      if (drained(s)) return;
      requireOk(s.state === "DRAINING", "unexpected_fence_state");
      if (s.claimed === 0 && s.sendStarted === 0) {
        const confirmed = state(op, host.fence("confirm", op));
        requireOk(drained(confirmed), "drain_not_confirmed");
        return;
      }
      await wait();
    }
    throw new Error("drain_timeout");
  }

  async function awaitHealth(op, target) {
    for (let attempt = 0; attempt < healthAttempts; attempt++) {
      state(op, host.fence("status"));
      try { observedHealth(target, op.baseline); continuity?.health(op, target); return; }
      catch (error) {
        if (attempt + 1 === healthAttempts) throw error;
        await wait();
      }
    }
  }

  function releaseFence(op, target) {
    requireOk(drained(state(op, host.fence("status"))), "fence_not_drained");
    observedHealth(target, op.baseline);
    continuity?.health(op, target);
    op = save({ ...op, target: target.digest }, "release_pending");
    const opened = state(op, host.fence("release", op));
    requireOk(opened.state === "OPEN", "release_not_confirmed");
    requireOk(state(op, host.fence("status")).state === "OPEN", "release_not_verified");
    return finish(op, target);
  }

  function finish(op, target) {
    const restored = target.digest === op.release.base.digest;
    return save({ ...op, sourceSha: restored ? op.release.baseSha : op.release.sourceSha },
      restored ? "rolled_back" : "open");
  }

  return {
    async publish(release) {
      const previousOperation = journal.read()?.id;
      let published;
      try {
        published = await this.deploy(release);
        if (!release.emergencyRollbackApproved) await observePublished(published);
        persistGateObservations(published.id);
        return published;
      }
      catch (error) {
        const op = journal.read();
        const postOpenUnhealthy = published?.id === op?.id && op?.phase === "open" &&
          ["backend_not_unique", "backend_or_postgres_unhealthy", "backend_http_unhealthy"].includes(error.maintenanceReason);
        if (!release.emergencyRollbackApproved && op?.id !== previousOperation &&
            op?.release?.id === release.id && op.release.sourceSha === release.sourceSha &&
            (!terminal.has(op.phase) || postOpenUnhealthy)) {
          const started = now();
          try {
            if (postOpenUnhealthy) {
              // A reabertura libera o runtime e pode produzir novos dados. O
              // retorno depois desse ponto exige compatibilidade comprovada.
              requireOk(qualifies(release, op.epoch), "rollback_target_not_qualified");
              const fence = host.fence("status");
              requireOk(op.target === release.candidate.digest && op.generation === published.generation &&
                state(op, fence).state === "OPEN", "rollback_authority_changed");
              host.recoveryPreflight(op);
              save({ ...op, recoveryGeneration: op.generation, generation: op.generation + 1 }, "post_open_rollback_pending");
            }
            await this.recover(op.id);
            error.maintenanceRecovery = this.status(op.id);
          } catch (recoveryError) {
            error.maintenanceRecovery = { id: op.id, phase: journal.read()?.phase,
              reason: recoveryError.maintenanceReason || "recovery_failed" };
          }
          reportRecovery(op, error, started, postOpenUnhealthy ? "post_open" : "activation", error.maintenanceRecovery);
        }
        if (op?.id !== previousOperation && op?.release?.id === release.id && op.release.sourceSha === release.sourceSha)
          persistGateObservations(op.id, postOpenUnhealthy ? qualifies(release, op.epoch) : (op.phase === "open" ? false : null),
            error.maintenanceRecovery ? "recuperacao_tentada" : (op.phase === "open" && !postOpenUnhealthy ? "motivo_fora_dos_gatilhos" : "nao_avaliado"));
        throw error;
      }
    },
    status(id) {
      requireOk(id === "current" || opId.test(id), "invalid_operation_id");
      const op = journal.read();
      requireOk(op && (id === "current" || op.id === id), "operation_not_found");
      return { id: op.id, phase: op.phase, epoch: op.epoch, generation: op.generation,
        target: op.target || null, ...(op.sourceSha ? { sourceSha: op.sourceSha } : {}) };
    },
    async deploy(release) {
      const current = journal.read();
      requireOk(!current || terminal.has(current.phase), "recovery_required");
      if(release.emergencyRollbackApproved){const r=release.emergencyRollback;
        requireOk(current?.phase==="open" && current.id===r.operationId && current.generation===r.generation &&
          current.epoch===r.epoch && current.target===release.base.digest &&
          (current.release?.sourceSha||current.sourceSha)===release.baseSha,"emergency_rollback_authority_changed");}
      const prepared = host.preflight(release);
      const s = host.fence("status");
      requireOk(s.ok === true && s.state === "OPEN" && !s.epochMismatch &&
        typeof s.epoch === "string" && (!s.fenceEpoch || s.fenceEpoch === s.epoch) &&
        Number.isSafeInteger(s.generation) && s.generation >= 0, "fence_not_open");
      const id = randomUUID();
      const carry = continuity?.prepare(current, release, id, prepared);
      if(prepared.loggingTransition)requireOk(continuity&&current?.gateContinuation&&current?.gateRoot&&carry&&
        (current.release?.sourceSha||current.sourceSha)===release.baseSha,
        'logging_continuity_required');
      const sourceAuthority=prepared.loggingTransition ? Object.fromEntries(
        ['release','gateRoot','gateContinuation','before','desired','target','sourceSha'].filter(k=>current[k]!==undefined).map(k=>[k,current[k]])) : undefined;
      const op = save({
        ...continuity?.seal(carry),
        id, release, epoch: s.epoch, generation: s.generation + 1,
        baseline: prepared.baseline, originalOverride: prepared.originalOverride,
        candidateOverride: prepared.candidateOverride,
        ...(prepared.loggingTransition?{sourceBaseline:prepared.sourceBaseline,rollbackOverride:prepared.rollbackOverride,sourceAuthority}: {})
      }, "drain_pending");
      const applied = state(op, host.fence("drain", { ...op, generation: s.generation }));
      requireOk(applied.state === "DRAINING", "drain_not_requested");
      await awaitDrained(op);
      save(op, "switch_pending");
      host.switchImage(op, release.candidate);
      await awaitHealth(op, release.candidate);
      return releaseFence(op, release.candidate);
    },
    async recover(id) {
      requireOk(opId.test(id), "invalid_operation_id");
      const op = journal.read();
      requireOk(op?.id === id && !terminal.has(op.phase), "operation_not_recoverable");
      host.recoveryPreflight(op);
      let s = host.fence("status");
      if (op.phase === "post_open_rollback_pending") {
        requireOk(qualifies(op.release, op.epoch) && op.recoveryGeneration === op.generation - 1,
          "rollback_target_not_qualified");
        if (sameEpoch(s, op) && s.state === "OPEN" && s.owner === owner(op) && s.generation === op.recoveryGeneration) {
          s = state(op, host.fence("drain", { ...op, generation: op.recoveryGeneration }));
          requireOk(s.state === "DRAINING", "drain_not_requested");
        }
      }
      if (op.phase === "drain_pending" && sameEpoch(s, op) && s.state === "OPEN" &&
          s.generation === op.generation - 1) {
        observedHealth(op.release.base, op.sourceBaseline||op.baseline);
        continuity?.health(op.sourceAuthority?{...op,...op.sourceAuthority}:op, op.release.base);
        return save(op.gateContinuation ? {...op,...(op.sourceAuthority||{}), target:op.release.base.digest, generation:s.generation} : op, "abandoned");
      }
      state(op, s);
      if (op.phase === "release_pending" && s.state === "OPEN") {
        const target = [op.release.base, op.release.candidate].find(item => item.digest === op.target);
        requireOk(target, "invalid_release_target");
        observedHealth(target, op.baseline);
        continuity?.health(op, target);
        return finish(op, target);
      }
      await awaitDrained(op);
      const target=op.release.emergencyRollback?op.release.candidate:op.release.base;
      save(op, op.release.emergencyRollback?"switch_pending":"rollback_pending");
      host.switchImage(op, target);
      await awaitHealth(op, target);
      return releaseFence(op, target);
    }
  };
}

module.exports = { approvedRelease, createDeployment, hash, requireOk, releaseId, opId, validateVerifiedBaseline, prepareApproval, updateMaintenance, restoreMaintenance };

if (require.main === module) {
  try {
    const fs = require("node:fs");
    if (["update", "restore"].includes(process.argv[2])) {
      requireOk(process.getuid?.() === 0 && process.argv.length === 4, "root_update_only");
      const path = require("node:path"), { spawnSync } = require("node:child_process");
      const input = path.resolve(process.argv[3]), staging = path.dirname(input);
      const restoring = process.argv[2] === "restore";
      requireOk(restoring ? input.startsWith("/root/maintenance-policy-") :
        staging.startsWith("/root/") && input === path.join(staging, "update-plan.json"), "update_staging_denied");
      // Validate the complete staged chain and restrict the source to the three pins.
      const targets = restoring ? [input, path.join(input, "recovery.json"), ...Array.from({length: 6}, (_, i) => path.join(input, String(i)))]
        : [input, ...Object.keys(JSON.parse(fs.readFileSync(input)).files || {}).map(file => path.join(staging, file))];
      for (const target of targets) {
        let cursor = target;
        while (cursor !== "/") {
          const stat = fs.lstatSync(cursor);
          requireOk(!stat.isSymbolicLink() && stat.uid === 0 && !(stat.mode & 0o022), "update_staging_untrusted");
          cursor = path.dirname(cursor);
        }
      }
      const plan = restoring ? null : JSON.parse(fs.readFileSync(input));
      const paths = { base: "/opt/optimus-maintenance", manifest: "/opt/optimus-maintenance/ops/maintenance/bootstrap/payload-manifest.json",
        state: "/var/lib/optimus-maintenance/bootstrap-v1.json", config: "/etc/optimus-maintenance/deploy.json", backups: "/root" };
      const exec = (command, args, input) => {
        const result = spawnSync(command, args, { input, encoding: "utf8", timeout: 120000,
          env: { PATH: "/usr/bin:/bin", HOME: "/root" } });
        requireOk(result.status === 0, "update_verification_or_audit_failed");
      };
      const effects = { paths,
        verify: () => exec("/usr/bin/python3", [paths.base + "/ops/maintenance/bootstrap/install.py", "verify"]),
        write(file, bytes, mode) { const { atomicWrite } = require(paths.base + "/ops/maintenance/docker-host.cjs"); atomicWrite(file, bytes); fs.chmodSync(file, mode); },
        audit: event => exec("/usr/bin/logger", ["--tag", "optimus-maintenance-v1", "--", JSON.stringify(event)]) };
      const result = restoring ? restoreMaintenance(input, effects) : updateMaintenance(plan, staging, effects);
      console.log(JSON.stringify(result));
      process.exit(0);
    }
    requireOk(process.argv.length === 5 && process.argv[2] === "prepare", "usage_prepare_input_output");
    const record = prepareApproval(JSON.parse(fs.readFileSync(process.argv[3], "utf8")));
    fs.writeFileSync(process.argv[4], JSON.stringify(record) + "\n", { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify({ ok: true, action: "prepared_unsigned", release: record.id, sourceSha: record.sourceSha,
      candidateDigest: record.candidate.digest, approvalRequired: true, publishable: false }));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, reason: error.maintenanceReason || "prepare_failed", backup: error.backup || null }));
    process.exitCode = 1;
  }
}
