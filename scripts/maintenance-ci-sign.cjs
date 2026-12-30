"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");

const PUBLIC_KEY_SHA256 = "e5168ccaa215d74f54e6ceb8a0814588da651cdcacc916da07674ea8acd56dcf";
const runtimePath = /^(?:index\.js|(?:modules|utils|marketplaces|optimus-capture|templates|bootstrap|campanhas|assets)\/[A-Za-z0-9._/-]+)$/;
const forbiddenPath = /^(?:\.github\/|scripts\/|ops\/maintenance\/|docs\/|AGENTS\.md$|Dockerfile(?:\..*)?$|package(?:-lock)?\.json$|\.env(?:\.|$))/;

function fail(reason) { const error = new Error(reason); error.code = reason; throw error; }

const LIBSIGNAL_BUILD_PROFILE_HASH = "7a3298ec217ef464c3b8eaa30f74f9936f1a052e3531bb84859d0de6c260f624";
function isClosedSignalRelease(release) {
  return release.baseSha === "3fae6900069f0cb0fe41f3e3e94475c342af2895" && release.base?.digest === "sha256:2358b30d9b123dcc1c7ffd628a316bdc52f55f06eb89aafedf5b0ec17ed3df6a" &&
    JSON.stringify(release.runtimeFiles) === JSON.stringify(["modules/whatsapp/signal-aggregation.cjs", "scripts/apply-libsignal-log-aggregation.cjs"]) &&
    release.ci?.closedBuildProfile?.name === "libsignal_log_aggregation" &&
    release.ci.closedBuildProfile.sha256 === LIBSIGNAL_BUILD_PROFILE_HASH;
}
function validateRelease(release) {
  if (!release || release.approvalMode !== "ci-incremental") fail("ci_approval_mode_required");
  if (release.provenance?.repo !== "d1egopc/automacao-promocoes" ||
      release.provenance?.branch !== "main" || release.provenance?.workflow !== "Deploy Backend VPS") fail("ci_provenance_denied");
  if (!isClosedSignalRelease(release) && (!Array.isArray(release.runtimeFiles) || release.runtimeFiles.length === 0 ||
      release.runtimeFiles.some(file => !runtimePath.test(file) || forbiddenPath.test(file) || file.split("/").includes("..")))) fail("ci_runtime_scope_denied");
  if (Object.hasOwn(release, "maintenanceUpdate") || Object.hasOwn(release, "policyUpdate") || Object.hasOwn(release, "gatePolicy")) fail("ci_policy_scope_denied");
}

function sign(payloadPath, envelopePath) {
  if (!payloadPath || !envelopePath) fail("usage_payload_envelope");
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

const G99_BUILD_ONLY = Object.freeze({sourceSha:"04e79edd82f91f6492ae5a384dcacdec061ddf57",baseSha:"2c409b9fe8dde3f3cb12eaa400db94604bc6e269",baseImage:"sha256:6b5535b576fde15ee00c7a4c251bb8a9a10e1a497e0149a7b23ac937f3605c24"});
function g99BuildOnlySource(sourceSha, baseSha, baseImage, env = process.env) {
  if(env.GITHUB_REF!=="refs/heads/main" || env.GITHUB_REPOSITORY!=="d1egopc/automacao-promocoes" || env.GITHUB_WORKFLOW!=="Deploy Backend VPS" || env.GITHUB_EVENT_NAME!=="workflow_dispatch" ||
     sourceSha!==G99_BUILD_ONLY.sourceSha || baseSha!==G99_BUILD_ONLY.baseSha || baseImage!==G99_BUILD_ONLY.baseImage) fail("g99_build_only_scope_denied");
  return sourceSha;
}
function signBuild(bundlePath, envelopePath, baseSha, baseImage, buildOnlySource) {
  const env = process.env;
  if (env.GITHUB_REPOSITORY !== "d1egopc/automacao-promocoes" || env.GITHUB_REF !== "refs/heads/main" ||
      env.GITHUB_WORKFLOW !== "Deploy Backend VPS" || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || "") ||
      !/^[1-9][0-9]{0,19}$/.test(env.GITHUB_RUN_ID || "") || !/^[1-9][0-9]{0,3}$/.test(env.GITHUB_RUN_ATTEMPT || "") ||
      !/^[a-f0-9]{40}$/.test(baseSha || "") || !/^sha256:[a-f0-9]{64}$/.test(baseImage || "")) fail("ci_build_context_denied");
  const sourceSha = buildOnlySource === undefined ? env.GITHUB_SHA : g99BuildOnlySource(buildOnlySource,baseSha,baseImage,env);
  const request = { operation: "build", id: `auto-${sourceSha.slice(0,12)}-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`,
    repo: env.GITHUB_REPOSITORY, branch: "main", workflow: env.GITHUB_WORKFLOW, sourceSha,
    ...(buildOnlySource === undefined ? {} : {buildOnly:true,workflowSha:env.GITHUB_SHA}),
    baseSha, baseImage, runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT,
    bundlePath: require("node:path").resolve(bundlePath),
    bundleSha256: crypto.createHash("sha256").update(fs.readFileSync(bundlePath)).digest("hex"),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString() };
  const key = crypto.createPrivateKey(env.OPTIMUS_MAINTENANCE_CI_SIGNING_KEY);
  const fingerprint = crypto.createHash("sha256").update(crypto.createPublicKey(key).export({type:"spki",format:"der"})).digest("hex");
  if (key.asymmetricKeyType !== "ed25519" || fingerprint !== PUBLIC_KEY_SHA256) fail("ci_signing_key_fingerprint");
  const bytes = Buffer.from(JSON.stringify(request));
  fs.writeFileSync(envelopePath, JSON.stringify({payload:bytes.toString("base64"),signature:crypto.sign(null,bytes,key).toString("base64")})+"\n", {flag:"wx",mode:0o600});
  return {ok:true,release:request.id,operation:"build",sourceSha:request.sourceSha};
}

function signBuiltRelease(evidencePath, reportPath, payloadPath, envelopePath, promotionSource) {
  const evidenceBytes=fs.readFileSync(evidencePath), reportBytes=fs.readFileSync(reportPath);
  const e=JSON.parse(evidenceBytes), report=JSON.parse(reportBytes), env=process.env;
  const H=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
  const sourceSha=promotionSource===undefined?env.GITHUB_SHA:g99BuildOnlySource(promotionSource,e.baseSha,e.baseImage,env);
  if(promotionSource!==undefined && (env.G99_PROMOTION_GO!=="true" || env.G99_PROMOTION_MAIN_SHA!==env.GITHUB_SHA || e.candidateImage!=="sha256:157683413130234b6b68a38a8321c239ac43a4668ea6f936c3e19d45a47ff89f" || e.published!==false || report.result!=="PASS" || report.tests?.length!==73 || !report.tests.every(t=>t.status==="PASS"))) fail("g99_promotion_scope_denied");
  if (env.GITHUB_REPOSITORY!=="d1egopc/automacao-promocoes" || env.GITHUB_REF!=="refs/heads/main" ||
      env.GITHUB_WORKFLOW!=="Deploy Backend VPS" || e.sourceSha!==sourceSha ||
      e.runId!==env.GITHUB_RUN_ID || e.runAttempt!==env.GITHUB_RUN_ATTEMPT ||
      e.id!==`auto-${sourceSha.slice(0,12)}-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}` ||
      report.sourceSha!==e.sourceSha || report.baseSha!==e.baseSha ||
      JSON.stringify(report.runtimeFiles)!==JSON.stringify(e.runtimeFiles) ||
      !["PASS","BASELINE_DEBT"].includes(report.result) || !Array.isArray(report.tests) || !report.tests.length)
    fail("ci_build_report_mismatch");
  if (!Array.isArray(e.guardianMatrix) || e.guardianMatrix.length!==report.tests.length ||
      e.guardianMatrix.some(expected=>!report.tests.some(test=>test.id===expected.id &&
        test.critical===expected.critical && test.testFileSha256===expected.testFileSha256 &&
        (test.status==="PASS" || (test.status==="BASELINE_DEBT" && !test.critical &&
          /^[a-f0-9]{64}$/.test(test.candidateFingerprint||"") && test.candidateFingerprint===test.baselineFingerprint)))))
    fail("ci_guardian_report_denied");
  const now=Date.now(), artifact=(image,ref)=>({digest:image,imageId:image,ref});
  const nativeGuardian = e.fastShip?.version === 2 ? {
    result: report.result, format: "compact-v1",
    tests: report.tests.map(({ id, status, critical, testFileSha256, candidateFingerprint }) =>
      [id, critical ? 1 : 0, Buffer.from(testFileSha256, "hex").toString("base64url"),
        ...(status === "BASELINE_DEBT" ? [Buffer.from(candidateFingerprint, "hex").toString("base64url")] : [])])
  } : {
    result: report.result,
    tests: report.tests.map(({id,status,critical,testFileSha256,candidateFingerprint,baselineFingerprint}) =>
      ({id,status,critical,testFileSha256,...(status==="BASELINE_DEBT"?{candidateFingerprint,baselineFingerprint}:{})}))
  };
  const release={version:1,id:e.id,sourceSha:e.sourceSha,baseSha:e.baseSha,
    purpose:"approved-backend-release",profile:"maintenance-v1",approvedAt:new Date(now).toISOString(),
    expiresAt:new Date(now+3600000).toISOString(),runtimeFiles:e.runtimeFiles,
    base:artifact(e.baseImage,e.baseRef),candidate:artifact(e.candidateImage,e.candidateRef),
    gates:{sourceSha:e.sourceSha,baseDigest:e.baseImage,candidateDigest:e.candidateImage,runId:e.runId,runtimeDiffVerified:true},
    ci:{runAttempt:e.runAttempt,imageEvidenceSha256:H(evidenceBytes),reportSha256:H(reportBytes),
      ...(e.closedBuildProfile ? {closedBuildProfile:e.closedBuildProfile} : {}),
      nativeGuardian}};
  fs.writeFileSync(payloadPath,JSON.stringify(release)+"\n",{flag:"wx",mode:0o600});
  return sign(payloadPath,envelopePath);
}

if (require.main === module) {
  try { console.log(JSON.stringify(process.argv[2] === "--build"
    ? signBuild(process.argv[3], process.argv[4], process.argv[5], process.argv[6])
    : process.argv[2] === "--build-only-g99" ? signBuild(process.argv[3],process.argv[4],process.argv[5],process.argv[6],process.argv[7] || "")
    : process.argv[2] === "--release-g99" ? signBuiltRelease(process.argv[3],process.argv[4],process.argv[5],process.argv[6],process.argv[7] || "")
    : process.argv[2] === "--release" ? signBuiltRelease(process.argv[3],process.argv[4],process.argv[5],process.argv[6])
    : sign(process.argv[2], process.argv[3]))); }
  catch (error) { console.error(JSON.stringify({ ok: false, reason: error.code || "ci_sign_failed" })); process.exitCode = 1; }
}

module.exports = { validateRelease, sign, signBuild, signBuiltRelease, PUBLIC_KEY_SHA256, g99BuildOnlySource };
