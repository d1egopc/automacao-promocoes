#!/usr/local/bin/node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");

const root = "/etc/optimus-maintenance";
const entry = "/opt/optimus-maintenance/ops/maintenance/entry.cjs";
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
// 16 KiB payload remains enforced by Maintenance; allow its base64 envelope.
const maxEnvelopeBytes = 22528;

function fail(reason) { const error = new Error(reason); error.code = reason; throw error; }
function readStdin() { const chunks = []; let size = 0; for (;;) { const buf = Buffer.alloc(4096); const n = fs.readSync(0, buf, 0, buf.length, null); if (!n) break; size += n; if (size > maxEnvelopeBytes) fail("approval_envelope_too_large"); chunks.push(buf.subarray(0, n)); } return Buffer.concat(chunks); }
function validateId(id) { if (!idPattern.test(id)) fail("invalid_release_id"); }
function verifyProtectedTestHash(candidateHash, baselineHash, initial, pinnedHash) {
  if (initial && pinnedHash !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(pinnedHash) || candidateHash !== pinnedHash) fail("ci_protected_test_changed");
    return;
  }
  if (!baselineHash || candidateHash !== baselineHash) fail("ci_protected_test_changed");
}
function requireCompleted(result, stage) {
  if (result.error?.code === "ETIMEDOUT") fail(stage + "_timeout");
  if (result.error) fail(stage + "_spawn_failed");
  if (result.signal) fail(stage + "_signaled");
  if (!Number.isInteger(result.status) || result.status < 0) fail(stage + "_exit_status_missing");
  return result;
}
function buildFailureReason(command, result, args = []) {
  if (command === "/usr/bin/bash" && typeof result.stderr === "string") {
    const m = result.stderr.match(/(?:^|\n)deploy_failure stage=([a-z][a-z0-9_]{0,63}) line=([0-9]{1,6}|unknown) exit_code=([1-9][0-9]{0,2}) result=command_failed(?:\r?\n|$)/);
    const stages = new Set(["initialize", "validate_inputs", "validate_source_checkout", "validate_runtime_allowlist",
      "validate_production_baseline", "validate_runtime_hashes", "validate_baileys_dependency_base",
      "prepare_release_artifacts", "validate_compose_baseline", "build_candidate_image", "build_and_compare_full_image",
      "verify_candidate_runtime_files", "verify_full_image_runtime_equivalence", "verify_baileys_dependency_image",
      "validate_compose_overlay", "final_pre_switch_check", "switch_backend", "post_deploy_readiness",
      "verify_backend", "post_deploy_operational_observation"]);
    if (m && stages.has(m[1])) return `ci_build_failed_${m[1]}_line_${m[2]}_exit_${m[3]}`;
  }
  if (command === "/usr/bin/git") {
    const action = args.find(arg => ["clone", "ls-tree", "checkout", "rev-parse", "merge-base", "diff"].includes(arg));
    return action ? `ci_build_git_${action.replaceAll("-", "_")}_failed` : "ci_build_git_failed";
  }
  const stage = { "/usr/bin/git": "git", "/usr/local/bin/node": "guardian", "/usr/bin/bash": "builder" }[command] || "command";
  return `ci_build_${stage}_failed`;
}
function buildCandidate(envelope, id) {
  const policyPath = path.join(root, "ci-signing-policy.json");
  const trustedRead = file => {
    const s = fs.lstatSync(file);
    if (!s.isFile() || s.uid !== 0 || (s.mode & 0o022)) fail("ci_build_trust_invalid");
    return fs.readFileSync(file);
  };
  const policy = JSON.parse(trustedRead(policyPath));
  const key = crypto.createPublicKey(trustedRead(path.join(root, "release-approval-ci.pub.pem")));
  if (crypto.createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex") !== policy.publicKeySha256)
    fail("ci_build_key_fingerprint_mismatch");
  const payload = Buffer.from(envelope.payload, "base64");
  if (!crypto.verify(null, payload, key, Buffer.from(envelope.signature, "base64"))) fail("invalid_build_signature");
  const request = JSON.parse(payload);
  const sha = /^[a-f0-9]{40}$/, digest = /^sha256:[a-f0-9]{64}$/, hash = /^[a-f0-9]{64}$/;
  if (request.operation !== "build" || request.id !== id || request.repo !== policy.repo ||
      request.branch !== policy.branch || request.workflow !== policy.workflow ||
      !sha.test(request.sourceSha) || !sha.test(request.baseSha) || !digest.test(request.baseImage) ||
      !/^[1-9][0-9]{0,19}$/.test(request.runId) || !/^[1-9][0-9]{0,3}$/.test(request.runAttempt) ||
      !hash.test(request.bundleSha256) || !Number.isFinite(Date.parse(request.expiresAt)) ||
      Date.parse(request.expiresAt) <= Date.now() || Date.parse(request.expiresAt) > Date.now() + 3600000)
    fail("ci_build_request_denied");
  if (id !== `auto-${request.sourceSha.slice(0,12)}-${request.runId}-${request.runAttempt}`) fail("ci_build_id_mismatch");
  const bundlePath = path.resolve(String(request.bundlePath));
  const runnerRoot = "/home/optimus/actions-runner/_work/";
  if (!bundlePath.startsWith(runnerRoot) || !bundlePath.endsWith(".bundle")) fail("ci_bundle_path_denied");
  // Walk through open directory descriptors so runner renames cannot redirect root reads.
  const parts=bundlePath.split("/").filter(Boolean);
  let directoryFd=fs.openSync("/",fs.constants.O_RDONLY|fs.constants.O_DIRECTORY), fd;
  try {
    for (const part of parts.slice(0,-1)) {
      const next=fs.openSync(`/proc/self/fd/${directoryFd}/${part}`,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
      fs.closeSync(directoryFd);directoryFd=next;
    }
    fd=fs.openSync(`/proc/self/fd/${directoryFd}/${parts.at(-1)}`,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  } finally {fs.closeSync(directoryFd);}
  let bundle;
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.nlink !== 1 || s.size > 256 * 1024 * 1024) fail("ci_bundle_size_denied");
    bundle = fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
  const H = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
  if (H(bundle) !== request.bundleSha256) fail("ci_bundle_hash_mismatch");
  const parent = "/var/lib/optimus-maintenance/ci-builds";
  const ps = fs.lstatSync(parent);
  if (!ps.isDirectory() || ps.uid !== 0 || (ps.mode & 0o077)) fail("ci_build_store_untrusted");
  const directory = path.join(parent, id);
  fs.mkdirSync(directory, { mode: 0o700 });
  const env = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/var/empty", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const exec = (command, args, options = {}) => {
    const r = requireCompleted(spawnSync(command, args, { cwd: directory, env, encoding: "utf8", timeout: 600000, maxBuffer: 16 * 1024 * 1024, ...options }), "ci_build");
    if (r.status !== 0) fail(buildFailureReason(command, r, args));
    return r.stdout;
  };
  const savedBundle = path.join(directory, "source.bundle");
  fs.writeFileSync(savedBundle, bundle, { flag: "wx", mode: 0o600 });
  const git = args => exec("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "-c", "init.templateDir=/var/empty", ...args]);
  git(["clone", "--no-checkout", savedBundle, "release-source"]);
  const source = path.join(directory, "release-source");
  const tree = git(["-C", source, "ls-tree", "-r", request.sourceSha]);
  if (tree.split("\n").filter(Boolean).some(line => !/^100(?:644|755) blob /.test(line))) fail("ci_source_special_file_denied");
  git(["-C", source, "checkout", "--detach", request.sourceSha]);
  for (const file of ["scripts/deploy-backend-vps-manual.sh", "scripts/guardian-v1.cjs", "scripts/maintenance-ci-sign.cjs", ".github/workflows/deploy-backend-vps.yml"]) {
    const sourceHash = H(fs.readFileSync(path.join(source,file)));
    const installedHash = H(trustedRead("/usr/local/lib/optimus-release-builder/"+file));
    const exactG72Reconciliation = file === "scripts/deploy-backend-vps-manual.sh" &&
      request.baseSha === "a7ff535de79a213877bae52ead10e79ee7fa879d" &&
      request.baseImage === "sha256:3d19632930e3be65bee1a7e007232c970723d7f2dbc1033246dba730aa7051ed" &&
      request.sourceSha === "3bf5db3fb864f3749a2404b2afe77c35c3284a1c" &&
      sourceHash === "7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6" &&
      installedHash === "7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d";
    const exactG73Reconciliation = file === "scripts/deploy-backend-vps-manual.sh" &&
      request.baseSha === "3bf5db3fb864f3749a2404b2afe77c35c3284a1c" &&
      request.baseImage === "sha256:af3534a838fd318b48590a87e4469b5df59b6ba3e9ebfdee549a03faa2473408" &&
      request.sourceSha === "46121da69aedea20e1d7837ca976aee4b87e9f14" &&
      sourceHash === "7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6" &&
      installedHash === "7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d";
    const exactG74Reconciliation = file === "scripts/deploy-backend-vps-manual.sh" &&
      request.baseSha === "46121da69aedea20e1d7837ca976aee4b87e9f14" &&
      request.baseImage === "sha256:421c392cc1f43b567cacf50d1b0b9bee221f02e6c2aa226686e680e6913bed86" &&
      sourceHash === "7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6" &&
      installedHash === "7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d" &&
      git(["-C",source,"rev-parse",request.sourceSha+"^{tree}"]).trim() === "b47d07521787987c5134fa81a4a55854ccfb3091";
    const exactG75Reconciliation = file === "scripts/deploy-backend-vps-manual.sh" &&
      request.baseSha === "f87a26cb314ceb9ee3313bbd69790aff2549275f" &&
      request.baseImage === "sha256:5ee04ab3c754e27c5050f3c1c14111df82f71ec25c4c46ef000c50470d525c7c" &&
      sourceHash === "7762054d6a13c99700cd59c98f3e51f23d1aab5fa33a4957187c7530853035d6" &&
      installedHash === "7e0212c352e196d390d3a01fc93405b52d80ad727aecbd0a6e889e6773571f1d" &&
      git(["-C",source,"rev-parse",request.sourceSha+"^{tree}"]).trim() === "38375a3d8f1e1f540b01b598438d1175a61cbb43";
    if (sourceHash !== installedHash && !exactG72Reconciliation && !exactG73Reconciliation && !exactG74Reconciliation && !exactG75Reconciliation) fail("ci_trusted_procedure_changed");
  }
  const scripts = ["deploy-backend-vps-manual.sh", "guardian-v1.cjs", "garimpei-infra-guard.py", "full-image-runtime-manifest.cjs", "verify-full-image-equivalence.cjs"];
  fs.mkdirSync(path.join(directory, "scripts"), { mode: 0o700 });
  for (const name of scripts) fs.writeFileSync(path.join(directory, "scripts", name),
    trustedRead("/usr/local/lib/optimus-release-builder/scripts/" + name), { flag: "wx", mode: 0o600 });
  const runtime = exec("/usr/local/bin/node", [path.join(directory, "scripts/guardian-v1.cjs"), "prepare", "--repo", source,
    "--base", request.baseSha, "--source", request.sourceSha, "--format", "value"]).trim();
  const guardian = require(path.join(directory, "scripts/guardian-v1.cjs"));
  const plan = guardian.buildPlan(source, request.baseSha, request.sourceSha);
  const retryProfile = plan.deployMode === "signal_retry_yield";
  const closedProfile = retryProfile ? guardian.SIGNAL_RETRY_PROFILE : plan.deployMode === "libsignal_log_aggregation" ? policy.libsignalLogAggregation : null;
  const approvedProfile = retryProfile ? guardian.SIGNAL_RETRY_PROFILE : guardian.LIBSIGNAL_LOG_PROFILE;
  if (closedProfile) {
    if (H(Buffer.from(JSON.stringify(closedProfile))) !== (retryProfile ? "5b7d0f6f2e77d469f8ecbef30eb9dded586e9394b7d76534b87c954ca0ccd185" : "7a3298ec217ef464c3b8eaa30f74f9936f1a052e3531bb84859d0de6c260f624") ||
        plan.validation !== "PASS" || request.baseSha !== closedProfile.baseSha || request.baseImage !== closedProfile.baseImage ||
        JSON.stringify(plan.runtimeFiles) !== JSON.stringify(Object.keys(closedProfile.runtimeHashes).sort()) ||
        JSON.stringify(approvedProfile.runtimeHashes) !== JSON.stringify(closedProfile.runtimeHashes) ||
        JSON.stringify(approvedProfile.dependencies) !== JSON.stringify(closedProfile.dependencies) ||
        plan.runtimeFiles.some(file => H(fs.readFileSync(path.join(source,file))) !== closedProfile.runtimeHashes[file]))
      fail("ci_closed_build_scope_denied");
  } else if (plan.deployMode !== "overlay" || plan.runtimeFiles.some(file =>
      file !== "index.js" && !/^(?:modules|utils|marketplaces|optimus-capture)\//.test(file))) fail("ci_incremental_scope_denied");
  const initial=!fs.existsSync(path.join(parent,"current.json"));
  if(initial){
    if(request.baseSha!==policy.initialBaseline.baseSha||request.baseImage!==policy.initialBaseline.baseImage)
      fail("initial_baseline_changed");
  }
  const mensageiroDependencies=["tests/mensageiro-backend-definitivo.test.cjs", "tests/mensageiro-original-credit-identity.test.cjs", "tests/mensageiro-original-credits.test.cjs", "tests/mensageiro-original-outbox.test.cjs", "tests/mensageiro-original-pv-imagem.test.cjs", "tests/mensageiro-adapter-transport-isolation.test.cjs", "tests/mensageiro-v4-historico.test.cjs", "tests/mensageiro-universal.test.cjs", "tests/fixtures/messenger-flower-cc0.mp4", "tests/mensageiro-original-grupo-escopo.test.cjs", "tests/mensageiro-grupo-envio.test.cjs", "tests/mensageiro-bot-comandos.test.cjs", "tests/mensageiro-programacoes.test.cjs", "tests/mensageiro-atendimento-perfil-pv.test.cjs", "tests/mensageiro-multiperfil-isolamento.test.cjs", "tests/mensageiro-v4-credit-scope.postgres.test.cjs", "tests/mensageiro-original-credit.postgres.test.cjs"];
  const verifyTest=file=>{
    const candidate=fs.readFileSync(path.join(source,file));
    if (closedProfile && Object.hasOwn(closedProfile.addedTestHashes,file)) {
      if (H(candidate) !== closedProfile.addedTestHashes[file]) fail("ci_protected_test_changed");
      return;
    }
    if(initial && Object.hasOwn(policy.firstRelease?.protectedTestHashes||{},file)){
      verifyProtectedTestHash(H(candidate), null, true, policy.firstRelease.protectedTestHashes[file]);
      return;
    }
    const result=requireCompleted(spawnSync("/usr/bin/git",["-C",source,"show",request.baseSha+":"+file],
      {cwd:directory,env,encoding:null,timeout:10000,maxBuffer:16*1024*1024}),"ci_test_baseline");
    // Owner approved only the two fixture callbacks, with every assertion preserved.
    // This authorization expires naturally when the deployed baseline advances.
    if (file === "tests/mensageiro-gerente-grupo.test.cjs" &&
        request.sourceSha === "b82a12610e0c26f06f586bf1000e8afcb67c1f86" &&
        request.baseSha === "17e0fa355eccf2991b6ed22f65ae93dd73dfb517" &&
        request.baseImage === "sha256:d7a303e1950bbbf82ec52d870e62a0141fbf92a4e16d218a6477f73cd02471ea" &&
        request.runId === "48530500103" && result.status === 0 &&
        H(candidate) === "10eadfc83d6018089e575d4f13427d03badc8ce36d2c2fa043fedda9678cfa98" &&
        H(result.stdout) === "028a0959f79e3f31c65caf224f64b477dac46dcc1f004ecb45a7de135a66e59a") return;
    verifyProtectedTestHash(H(candidate), result.status===0?H(result.stdout):null, false);
  };
  // These files form one protected critical suite; check them on every release,
  // so a later unrelated deployment cannot silently replace a future gate.
  for (const file of mensageiroDependencies) verifyTest(file);
  const guardianMatrix = guardian.testMatrix(plan).map(spec => {
    const candidate = fs.readFileSync(path.join(source, spec.file));
    const protectedFiles=new Set([spec.file,...spec.args.filter(file=>/^(?:tests|scripts)\//.test(file))]);
    for(const file of protectedFiles)if(file.startsWith("tests/")||file==="scripts/audit-encoding.cjs")verifyTest(file);
    return {id:spec.id,critical:!spec.compareBaseline,testFileSha256:H(candidate)};
  });
  const log = exec("/usr/bin/bash", [path.join(directory, "scripts/deploy-backend-vps-manual.sh")], { env: { ...env,
    HOME:"/root",DOCKER_HOST:"unix:///var/run/docker.sock",
    OPTIMUS_BUILD_ONLY: "true", GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main", GITHUB_SHA: request.sourceSha,
    GITHUB_WORKSPACE: directory, GITHUB_RUN_ID: request.runId, GITHUB_RUN_ATTEMPT: request.runAttempt,
    SOURCE_SHA: request.sourceSha, BASE_SHA: request.baseSha, BASE_IMAGE: request.baseImage, RUNTIME_FILES: runtime } });
  fs.writeFileSync(path.join(directory, "build.log"), log, { flag: "wx", mode: 0o600 });
  const result = log.trim().split("\n").map(line => { try { return JSON.parse(line); } catch { return null; } })
    .find(value => value?.action === "candidate_built");
  if (!result || result.sourceSha !== request.sourceSha || result.baseImage !== request.baseImage ||
      result.runId !== request.runId || !digest.test(result.candidateImage) || result.published !== false) fail("ci_build_evidence_missing");
  const runtimeHashes = {};
  for (const file of result.runtimeFiles) runtimeHashes[file] = H(fs.readFileSync(path.join(source, file)));
  const evidence = { ...result, id, bundleSha256: request.bundleSha256, runtimeHashes, guardianMatrix,
    ...(closedProfile ? {closedBuildProfile:{name:closedProfile.name,sha256:H(Buffer.from(JSON.stringify(closedProfile)))}} : {}),
    runtimeDiffSha256: H(git(["-C", source, "diff", "--binary", request.baseSha, request.sourceSha])),
    requestSha256: H(payload), buildLogSha256: H(log) };
  fs.writeFileSync(path.join(directory, "image-evidence.json"), JSON.stringify(evidence) + "\n", { flag: "wx", mode: 0o600 });
  fs.rmSync(source,{recursive:true,force:true});
  fs.unlinkSync(savedBundle);
  return evidence;
}
function runAsRelease(action, id) {
  const identity = flag => {
    const result = requireCompleted(spawnSync("/usr/bin/id", [flag, "optimus-release"], { encoding: "utf8" }), "release_identity");
    const value = result.stdout.trim();
    if (result.status !== 0 || !/^[1-9][0-9]*$/.test(value)) fail("release_identity_unavailable");
    return Number(value);
  };
  const uid = identity("-u"), gid = identity("-g");
  return requireCompleted(spawnSync("/usr/local/bin/node", [entry, "deploy"], {
    uid, gid, encoding: "utf8", timeout: 450000, maxBuffer: 1024 * 1024,
    env: { PATH: "/usr/bin:/bin", HOME: "/var/empty", SSH_ORIGINAL_COMMAND: action + " " + id },
    stdio: ["pipe", "pipe", "pipe"]
  }), action);
}

function main() {
  if (process.argv[2] === "--baseline" || process.argv[2] === "--root-baseline") {
    if (process.argv.length !== 3) fail("baseline_invocation_denied");
    if (process.argv[2] === "--baseline") {
      if (process.getuid?.() === 0) fail("baseline_invocation_denied");
      const result = requireCompleted(spawnSync("/usr/bin/sudo", ["-n", "/usr/local/sbin/optimus-release-submit", "--root-baseline"],
        {encoding:"utf8",timeout:10000,maxBuffer:16384}), "baseline");
      process.stdout.write(result.stdout || ""); process.stderr.write(result.stderr || ""); process.exitCode = result.status; return;
    }
    if (process.getuid?.() !== 0) fail("baseline_invocation_denied");
    const current = "/var/lib/optimus-maintenance/ci-builds/current.json";
    const baseline = fs.existsSync(current) ? JSON.parse(fs.readFileSync(current)) :
      JSON.parse(fs.readFileSync(path.join(root,"ci-signing-policy.json"))).initialBaseline;
    if (!/^[a-f0-9]{40}$/.test(baseline?.baseSha || "") || !/^sha256:[a-f0-9]{64}$/.test(baseline?.baseImage || "")) fail("baseline_unavailable");
    const authority=JSON.parse(fs.readFileSync("/var/lib/optimus-maintenance/current.json"));
    if(!["open","rolled_back","abandoned"].includes(authority.phase) || authority.target!==baseline.baseImage) fail("maintenance_baseline_drift");
    console.log(JSON.stringify({baseSha:baseline.baseSha,baseImage:baseline.baseImage})); return;
  }
  const buildMode = process.argv[2] === "--build" || process.argv[2] === "--root-build";
  const rootMode = process.argv[2] === "--root" || process.argv[2] === "--root-build";
  const id = rootMode || buildMode ? process.argv[3] : process.argv[2];
  validateId(id);
  if (!rootMode) {
    if (process.getuid?.() === 0 || process.argv.length !== (buildMode ? 4 : 3)) fail("submit_invocation_denied");
    const result = spawnSync("/usr/bin/sudo", ["-n", "/usr/local/sbin/optimus-release-submit", buildMode ? "--root-build" : "--root", id], {
      input: readStdin(), encoding: "utf8", timeout: buildMode ? 900000 : 450000, maxBuffer: 1024 * 1024
    });
    process.stdout.write(result.stdout || ""); process.stderr.write(result.stderr || "");
    process.exitCode = requireCompleted(result, "root_submit").status;
    return;
  }
  if (process.getuid?.() !== 0 || process.argv.length !== 4) fail("root_submit_invocation_denied");
  const bytes = readStdin();
  const envelope = JSON.parse(bytes.toString("utf8"));
  if (!envelope || typeof envelope.payload !== "string" || typeof envelope.signature !== "string" ||
      Object.keys(envelope).some(key => !["payload", "signature"].includes(key))) fail("invalid_approval_envelope");
  if (buildMode) { console.log(JSON.stringify(buildCandidate(envelope, id))); return; }
  const ciKey = fs.readFileSync(path.join(root, "release-approval-ci.pub.pem"));
  const ciPolicy = JSON.parse(fs.readFileSync(path.join(root, "ci-signing-policy.json")));
  const deployPolicy = JSON.parse(fs.readFileSync(path.join(root, "deploy.json"))).policy;
  const release = require("/opt/optimus-maintenance/ops/maintenance/deployment.cjs").approvedRelease(
    envelope, [{name:"ci",mode:"ci",key:ciKey}], id, deployPolicy, Date.now(), ciPolicy);
  const proofBytes = fs.readFileSync(path.join("/var/lib/optimus-maintenance/ci-builds", id, "image-evidence.json"));
  const proof = JSON.parse(proofBytes);
  if (release.sourceSha !== proof.sourceSha || release.baseSha !== proof.baseSha ||
      release.base.imageId !== proof.baseImage || release.candidate.imageId !== proof.candidateImage ||
      release.base.ref !== proof.baseRef || release.candidate.ref !== proof.candidateRef ||
      release.gates.runId !== proof.runId || release.ci?.runAttempt !== proof.runAttempt ||
      release.ci?.imageEvidenceSha256 !== crypto.createHash("sha256").update(proofBytes).digest("hex") ||
      JSON.stringify(release.runtimeFiles) !== JSON.stringify(proof.runtimeFiles)) fail("ci_build_release_mismatch");
  if (JSON.stringify(release.ci.closedBuildProfile || null) !== JSON.stringify(proof.closedBuildProfile || null))
    fail("ci_closed_build_release_mismatch");
  if (!Array.isArray(release.ci.nativeGuardian?.tests) || release.ci.nativeGuardian.tests.length !== proof.guardianMatrix.length ||
      proof.guardianMatrix.some(expected => !release.ci.nativeGuardian.tests.some(actual =>
        actual.id === expected.id && actual.critical === expected.critical && actual.testFileSha256 === expected.testFileSha256)))
    fail("ci_guardian_matrix_mismatch");
  const releases = path.join(root, "releases");
  const target = path.join(releases, id + ".json");
  const parent = fs.lstatSync(releases);
  if (!parent.isDirectory() || parent.uid !== 0 || (parent.mode & 0o022) !== 0) fail("release_store_untrusted");
  fs.writeFileSync(target, JSON.stringify(envelope) + "\n", { flag: "wx", mode: 0o600 });
  const envelopeStat = fs.statSync(target);
  if (envelopeStat.uid !== 0 || (envelopeStat.mode & 0o077) !== 0) fail("release_envelope_untrusted");
  const preflight = runAsRelease("preflight", id);
  process.stdout.write(preflight.stdout || ""); process.stderr.write(preflight.stderr || "");
  if (preflight.status !== 0) { process.exitCode = preflight.status || 1; return; }
  const deploy = runAsRelease("deploy", id);
  process.stdout.write(deploy.stdout || ""); process.stderr.write(deploy.stderr || "");
  process.exitCode = deploy.status;
  if (deploy.status === 0) {
    const result = (deploy.stdout || "").trim().split("\n").map(line => {try{return JSON.parse(line);}catch{return null;}})
      .find(item => item?.ok === true && item.phase === "open" && item.target === release.candidate.digest);
    if (!result) fail("deployment_confirmation_missing");
    const current = "/var/lib/optimus-maintenance/ci-builds/current.json", temporary = current + "." + id;
    fs.writeFileSync(temporary, JSON.stringify({baseSha:release.sourceSha,baseImage:release.candidate.imageId,release:id})+"\n",{flag:"wx",mode:0o600});
    fs.renameSync(temporary,current);
  }
}

try { main(); } catch (error) { console.error(JSON.stringify({ ok: false, reason: error.code || "release_submit_failed" })); process.exitCode = 1; }
