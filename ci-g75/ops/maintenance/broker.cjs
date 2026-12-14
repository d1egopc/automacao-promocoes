"use strict";

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { request, audit } = require("./entry.cjs");
const { approvedRelease, createDeployment, requireOk, hash } = require("./deployment.cjs");
const { atomicWrite, createDockerHost } = require("./docker-host.cjs");

const root = "/etc/optimus-maintenance";
const stateFile = "/var/lib/optimus-maintenance/current.json";

// G72 is qualified only for this exact, receipt-only Auto-Clean runtime.
const autoCleanRollback = Object.freeze({
  generation: 72,
  image: 'sha256:3d19632930e3be65bee1a7e007232c970723d7f2dbc1033246dba730aa7051ed',
  sourceSha: 'a7ff535de79a213877bae52ead10e79ee7fa879d',
  operationId: '5d3a6f7c-5b1c-4494-a1f2-916a8032fcc4',
  epoch: '2026-10-11T15:46:51.460Z',
  validationSha256: '13dd0cef04be318b4ed481010b4d1046c54510fc045909a236fea0029d8957e0',
  runtimeHashes: {'modules/engine/auto-clean/auto-clean.service.js':'e8ae909a2329d7a53745e0edfbb264446c53333fcc7e7ff4cf05ddd73f9e35a2'}
});

const commercialRollback = Object.freeze({
  "generation": 73,
  "image": "sha256:af3534a838fd318b48590a87e4469b5df59b6ba3e9ebfdee549a03faa2473408",
  "sourceSha": "3bf5db3fb864f3749a2404b2afe77c35c3284a1c",
  "operationId": "e41e7fee-6656-472b-84fb-94b780248975",
  "epoch": "2026-10-11T15:46:51.460Z",
  "validationSha256": "95e13237232303d15978be6af81248895934fc48b5cc68d41ed6e320270ef5f0",
  "runtimeHashes": {
    "index.js": "052f8489a16e390b05e56f43c1658ca6957e231d1e76ef685963c1f025ca6e55",
    "modules/mensageiro/atendimento-local.js": "97e80da5f908a73889571f909c6ce458cac30a49509e80662e08cbe8a2dfd169",
    "modules/mensageiro/comercial-local.js": "50f50c88e790dc154475e3af0ff899e08caf675f3cf154e5c95cc82d103aabdb",
    "modules/mensageiro/service.js": "7d1fcee213394800a1c9d3b86251e31ea839684c8d35bce939639eb28c090859"
  }
});

const commercialG74Rollback = Object.freeze({
  "generation": 74,
  "image": "sha256:421c392cc1f43b567cacf50d1b0b9bee221f02e6c2aa226686e680e6913bed86",
  "sourceSha": "46121da69aedea20e1d7837ca976aee4b87e9f14",
  "operationId": "ead7794e-1c2a-49a7-a14d-441115a6c778",
  "epoch": "2026-10-11T15:46:51.460Z",
  "validationSha256": "be2a47b58e9a5df5a650181f0d6f5934fa3c8d1bac1abc82251d03e326844973",
  "runtimeHashes": {
    "modules/mensageiro/comercial-local.js": "7d6a729a4827c1cab5446864968c5493b8604728bd3d8e2abc5570cc28c16dfd",
    "modules/mensageiro/service.js": "a6c9c7e7c0a8159505081755bcadf06899e29dade6ab2f4ad6e3397fa1898f1d",
    "modules/mensageiro/storage.js": "5ef1c7e06c09bd221594c27e41f9856304dc7b6b786734ece1ea972dcbf6cf49"
  }
});

const humanResumeG75Rollback = Object.freeze({
  "generation": 75,
  "image": "sha256:5ee04ab3c754e27c5050f3c1c14111df82f71ec25c4c46ef000c50470d525c7c",
  "sourceSha": "f87a26cb314ceb9ee3313bbd69790aff2549275f",
  "operationId": "60edfefa-036a-4917-8cc2-fc1f57d7148c",
  "epoch": "2026-10-11T15:46:51.460Z",
  "validationSha256": "87fc46d13a9e7cf58241a5af88691eb59501105635fd4413a3d392c8938e34e8",
  "runtimeHashes": {
    "modules/mensageiro/storage.js": "eae97f5260a2c8427dd33ce59c7af6d4f8cb4cdc110f2319fc6886657c365968"
  }
});

const mensageiroRollback = Object.freeze({
  "generation": 71,
  "image": "sha256:1bc43fbd1be35ef08b761c7ab4f77c253364ebfc7d965d00395b202ea5d7e998",
  "sourceSha": "454141971604c69287e81f857c1b9983b20395c8",
  "operationId": "494eec29-d866-4606-a59a-70b6ab67ddb2",
  "epoch": "2026-10-11T15:46:51.460Z",
  "validationSha256": "16b940752b61f4e955dc3dd224fc40a3f2ff5d216f149075ebb6cf46d863db76",
  "runtimeHashes": {
    "index.js": "d4e6b82b831c13bb5b05df738c7ffd66967d18e5ff668d9d4d60c2e39b87a8a7",
    "modules/mensageiro/atendimento-local.js": "3ff9c335f44f1b7d911511fdbcce0df14984624e1d0855990bfca747d32e5d1f",
    "modules/mensageiro/gerente.service.js": "30cd567ef1b8a0e279c92356af4ddc6c6322bdd9bffb61585afb6d4acc647482",
    "modules/mensageiro/service.js": "a80c87e842daa741b7c3cbbf4ae7f149ec974eda0bbbe8ac6c990d345a342705",
    "modules/mensageiro/storage.js": "d5e797c7bead65497c4a1dd69eec544241ed99cdbc0082993be905e8c16dc68f"
  }
});

function bindMensageiroRollback({ pin, release, current, config, targets, configFile, fs, hash, atomicWrite, requireOk }) {
  if (release.baseSha !== pin.sourceSha || release.base.imageId !== pin.image) return null;
  const expected = Object.keys(pin.runtimeHashes).sort();
  const declared = release.runtimeFiles.slice().sort();
  if (JSON.stringify(declared) !== JSON.stringify(expected)) return null;

  requireOk(release.approvalSigner === "ci" && !release.emergencyRollback &&
    current?.phase === "open" && current.id === pin.operationId &&
    current.generation === pin.generation && current.epoch === pin.epoch &&
    current.target === pin.image && (current.sourceSha || current.release?.sourceSha) === pin.sourceSha,
  "mensageiro_rollback_base_changed");
  requireOk(release.base.digest === pin.image && release.candidate.digest === release.candidate.imageId,
    "mensageiro_rollback_image_identity_invalid");

  const buildDir = "/var/lib/optimus-maintenance/ci-builds/" + release.id;
  const file = buildDir + "/image-evidence.json";
  for (const dir of ["/var/lib/optimus-maintenance/ci-builds", buildDir]) {
    const stat = fs.lstatSync(dir);
    requireOk(stat.isDirectory() && stat.uid === 0 && (stat.mode & 0o022) === 0, "mensageiro_rollback_build_untrusted");
  }
  const stat = fs.lstatSync(file);
  requireOk(stat.isFile() && stat.uid === 0 && (stat.mode & 0o077) === 0 && stat.size <= 131072,
    "mensageiro_rollback_build_untrusted");
  const bytes = fs.readFileSync(file);
  requireOk(hash(bytes) === release.ci?.imageEvidenceSha256, "mensageiro_rollback_build_signature_mismatch");
  const build = JSON.parse(bytes);
  requireOk(build.id === release.id && build.sourceSha === release.sourceSha &&
    build.baseSha === pin.sourceSha && build.baseImage === pin.image &&
    build.candidateImage === release.candidate.imageId &&
    JSON.stringify(build.runtimeFiles.slice().sort()) === JSON.stringify(expected) &&
    Object.keys(build.runtimeHashes || {}).length === expected.length &&
    expected.every(name => build.runtimeHashes?.[name] === pin.runtimeHashes[name]),
  "mensageiro_rollback_runtime_hash_mismatch");

  const binding = {
    epoch: pin.epoch, sourceSha: pin.sourceSha, image: pin.image,
    rejectedSourceSha: release.sourceSha, rejectedImage: release.candidate.imageId,
    validationSha256: pin.validationSha256
  };
  const identical = entry => Object.keys(binding).every(key => entry?.[key] === binding[key]);
  if (targets.some(identical)) return binding;

  const configStat = fs.lstatSync(configFile);
  requireOk(configStat.isFile() && configStat.uid === 0 && (configStat.mode & 0o077) === 0 &&
    JSON.stringify(JSON.parse(fs.readFileSync(configFile))) === JSON.stringify(config),
  "mensageiro_rollback_config_changed");
  const next = [...targets, binding];
  atomicWrite(configFile, JSON.stringify({ ...config, automaticRollbackTargets: next }) + "\n");
  targets.push(binding);
  return binding;
}


async function main() {
  const principal = process.env.SUDO_USER;
  requireOk(process.getuid() === 0 && /^[a-z_][a-z0-9_-]{0,30}$/.test(principal || ""), "profile_denied");
  const configFile = root + "/deploy.json";
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  requireOk(Array.isArray(config.principals) && config.principals.includes(principal), "profile_denied");
  const raw = Buffer.alloc(221);
  let length = 0;
  while (length < raw.length) {
    const n = fs.readSync(0, raw, length, raw.length - length);
    if (!n) break;
    length += n;
  }
  requireOk(length <= 220, "invalid_command");
  const command = raw.subarray(0, length).toString("utf8");
  const { action, id } = request(command, "deploy");
  const report = record => audit({ principal, profile: "deploy", action, id, ...record });
  if (process.argv.length === 2) {
    report({ outcome: "requested" });
    const result = spawnSync("/usr/bin/flock", ["-n", "-F", config.host.directory + "/backend-release.lock",
      process.execPath, "--", __filename, "locked"], {
      env: { PATH: "/usr/bin:/bin", HOME: "/root", SUDO_USER: principal },
      input: command, stdio: ["pipe", "inherit", "inherit"]
    });
    requireOk(result.status === 0, "maintenance_failed_or_locked");
    return;
  }
  requireOk(process.argv.length === 3 && process.argv[2] === "locked", "invalid_broker_invocation");
  const host = createDockerHost(config.host);
  const journal = {
    read() {
      try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); }
      catch (error) { if (error.code === "ENOENT") return null; throw error; }
    },
    write(value) { atomicWrite(stateFile, JSON.stringify(value)); }
  };
  const continuity = require("./gate-image-continuity.cjs").createImageContinuity({config, baseHost:host});
  const targets = Array.isArray(config.automaticRollbackTargets) ? config.automaticRollbackTargets.slice() : [];
  const controller = createDeployment({
    host, journal, audit: report, continuity, wait: () => delay(2500),
    automaticRollbackTargets: targets,
    observationWait: () => delay(15000)
  });
  try {
    if (action.startsWith("gates-")) {
      const result = await require("./universal-gates.cjs").dispatch({ action, id, config, journal, host, audit: report, wait: () => delay(2500) });
      report({ outcome: "ok", kind: "universal-gates" });
      process.stdout.write(JSON.stringify({ ok: true, ...result }) + "\n");
      return;
    }
    let result;
    if (action === "status") {
      result = controller.status(id);
    } else if (action === "recover") {
      await controller.recover(id);
      result = controller.status(id);
    } else {
      const key = fs.readFileSync(root + "/release-approval.pub.pem");
      const envelope = JSON.parse(fs.readFileSync(root + "/releases/" + id + ".json", "utf8"));
      const ciKeyFile=root+"/release-approval-ci.pub.pem",ciPolicyFile=root+"/ci-signing-policy.json";
      const candidates=[{name:"owner",mode:"owner",key}];let ciPolicy=null;
      if(fs.existsSync(ciKeyFile)||fs.existsSync(ciPolicyFile)){
        const trusted=(file,permissions)=>{const s=fs.lstatSync(file);requireOk(s.isFile()&&s.uid===0&&(s.mode&0o077)===permissions,"ci_trust_file_untrusted");return fs.readFileSync(file);};
        const ciKey=trusted(ciKeyFile,0o044);ciPolicy=JSON.parse(trusted(ciPolicyFile,0));
        candidates.push({name:"ci",mode:"ci",key:ciKey});
      }
      const release=approvedRelease(envelope,candidates,id,config.policy,Date.now(),ciPolicy);
      if(release.emergencyRollbackApproved){const c=journal.read(),r=release.emergencyRollback;
        requireOk(c?.phase==="open"&&c.id===r.operationId&&c.generation===r.generation&&c.epoch===r.epoch&&
          c.target===release.base.digest&&(c.release?.sourceSha||c.sourceSha)===release.baseSha,"emergency_rollback_authority_changed");
        report({outcome:"OWNER_SIGNED_EMERGENCY_ROLLBACK",release:id,operation:c.id,target:release.candidate.digest});}
      if (release.gates.verifiedBaseline) report({
        outcome: "VERIFIED_BASELINE_ACCEPTED", release: release.id, sourceSha: release.sourceSha,
        candidateDigest: release.candidate.digest, runId: release.gates.runId,
        reportSha256: release.gates.verifiedBaseline.reportSha256,
        authorizationSha256: release.gates.verifiedBaseline.authorizationSha256,
        debtGates: release.gates.verifiedBaseline.gates.filter(gate => gate.status === "BASELINE_DEBT").map(gate => gate.id)
      });
      if (release.gates.baselineDebtDecision) report({
        outcome: "BASELINE_DEBT_ACCEPTED", golden: release.gates.results.golden,
        release: release.id, sourceSha: release.sourceSha,
        candidateDigest: release.candidate.digest,
        authorizationSha256: config.policy.mlBaselineDebtAcceptance.authorizationSha256,
        evidenceSha256: config.policy.mlBaselineDebtAcceptance.evidenceSha256
      });
      if (action === "preflight") {
        const prepared = host.preflight(release);
        continuity.prepare(journal.read(), release, require("node:crypto").randomUUID(), prepared);
        const fence = host.fence("status");
        requireOk(fence.state === "OPEN" && typeof fence.epoch === "string" && !fence.epochMismatch &&
          (!fence.fenceEpoch || fence.fenceEpoch === fence.epoch), "fence_not_open");
        result = { phase: "preflight_ok", base: release.base.digest, candidate: release.candidate.digest,
          generation: fence.generation, epoch: fence.epoch };
      } else {
        const binding = bindMensageiroRollback({ pin: mensageiroRollback, release,
          current: journal.read(), config, targets, configFile, fs, hash, atomicWrite, requireOk });
        if (binding) report({ outcome: "destino_rollback_mensageiro_vinculado", binding });
        const autoCleanBinding = bindMensageiroRollback({ pin: autoCleanRollback, release,
          current: journal.read(), config, targets, configFile, fs, hash, atomicWrite, requireOk });
        if (autoCleanBinding) report({ outcome: "destino_rollback_auto_clean_vinculado", binding: autoCleanBinding });
        const commercialBinding = bindMensageiroRollback({ pin: commercialRollback, release,
          current: journal.read(), config, targets, configFile, fs, hash, atomicWrite, requireOk });
        if (release.baseSha === commercialRollback.sourceSha && release.base.imageId === commercialRollback.image &&
            release.runtimeFiles.includes("modules/mensageiro/comercial-local.js"))
          requireOk(commercialBinding, "commercial_rollback_target_not_qualified");
        if (commercialBinding) report({ outcome: "destino_rollback_comercial_vinculado", binding: commercialBinding });
        const commercialG74Binding = bindMensageiroRollback({ pin: commercialG74Rollback, release,
          current: journal.read(), config, targets, configFile, fs, hash, atomicWrite, requireOk });
        if (release.baseSha === commercialG74Rollback.sourceSha && release.base.imageId === commercialG74Rollback.image &&
            release.runtimeFiles.includes("modules/mensageiro/comercial-local.js"))
          requireOk(commercialG74Binding, "commercial_g74_rollback_target_not_qualified");
        if (commercialG74Binding) report({ outcome: "destino_rollback_comercial_g74_vinculado", binding: commercialG74Binding });
        const humanResumeG75Binding = bindMensageiroRollback({ pin: humanResumeG75Rollback, release,
          current: journal.read(), config, targets, configFile, fs, hash, atomicWrite, requireOk });
        if (release.baseSha === humanResumeG75Rollback.sourceSha && release.base.imageId === humanResumeG75Rollback.image &&
            release.runtimeFiles.includes("modules/mensageiro/storage.js"))
          requireOk(humanResumeG75Binding, "human_resume_g75_rollback_target_not_qualified");
        if (humanResumeG75Binding) report({ outcome: "destino_rollback_retomada_g75_vinculado", binding: humanResumeG75Binding });
        const op = await controller.publish(release);
        result = controller.status(op.id);
      }
    }
    report({ outcome: "ok" });
    process.stdout.write(JSON.stringify({ ok: true, ...result }) + "\n");
  } catch (error) {
    const state = journal.read();
    report({ outcome: error.maintenanceReason || "operation_failed", operation: state?.id, phase: state?.phase });
    if (state) process.stdout.write(JSON.stringify({ ok: false, operation: state.id, phase: state.phase,
      generation: state.generation, target: state.target || null,
      reason: error.maintenanceReason || "operation_failed", recovery: error.maintenanceRecovery || null,
      ...(error.rollbackReport ? { relatorioRollback: error.rollbackReport } : {}) }) + "\n");
    throw error;
  }
}

(process.argv[2] === "ops" ? Promise.resolve().then(() => require("./ops-session.cjs").main()) : main()).catch(error => {
  process.stderr.write(JSON.stringify({ ok: false, reason: error.maintenanceReason || "operation_failed" }) + "\n");
  process.exitCode = 1;
});
