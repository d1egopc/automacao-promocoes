"use strict";

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { releaseId, opId, requireOk } = require("./deployment.cjs");
const { auditWorkspace } = require("./audit.cjs");

const configRoot = "/etc/optimus-maintenance";
const account = /^[a-z_][a-z0-9_-]{0,30}$/;
const workspaceName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
const env = { PATH: "/usr/bin:/bin", HOME: "/var/empty" };

function request(command, profile) {
  requireOk(typeof command === "string" && command.length <= 220, "invalid_command");
  const args = command.split(" ");
  if (profile === "deploy") {
    const [action, id] = args;
    requireOk(args.length === 2 && (
      (["preflight", "deploy"].includes(action) && releaseId.test(id)) ||
      (["status", "recover"].includes(action) && opId.test(id)) ||
      (action === "status" && id === "current")
    ), "command_denied");
    return { action, id };
  }
  if (profile === "audit" && args[0] === "v2") return require("./audit-v2.cjs").parse(args.slice(1));
  const [action, workspace, minutes, limit] = args;
  requireOk(args.length === 4 && ["jobs", "funil", "logs", "work", "acks"].includes(action) &&
    workspaceName.test(workspace) && /^[1-9][0-9]{0,3}$/.test(minutes) && /^[1-9][0-9]{0,2}$/.test(limit),
    "command_denied");
  return { action, workspace, minutes: Number(minutes), limit: Number(limit) };
}

function audit(record) {
  const result = spawnSync("/usr/bin/logger", ["--tag", "optimus-maintenance-v1", "--",
    JSON.stringify({ at: new Date().toISOString(), ...record })], {
    env, encoding: "utf8", timeout: 2500, stdio: "ignore"
  });
  requireOk(result.status === 0, "audit_unavailable");
}

function publishClient(id, invoke = spawnSync) {
  requireOk(releaseId.test(id), "invalid_release_id");
  const call = action => {
    const result = invoke("ssh", ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
      "optimus-release", action + " " + id], { encoding: "utf8", windowsHide: true, timeout: 480000,
      maxBuffer: 1024 * 1024 });
    const records = (String(result.stdout || "") + "\n" + String(result.stderr || "")).split(/\r?\n/).filter(line => line.startsWith("{"))
      .map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    const generic = new Set(["broker_stopped_check_status", "maintenance_failed_or_locked"]);
    const record = records.find(item => item.ok === false && item.reason && !generic.has(item.reason)) || records.at(-1);
    if (result.error || result.status !== 0 || record?.ok !== true) {
      const stderr = String(result.stderr || "");
      const sshReason = /Could not resolve hostname/i.test(stderr) ? "ssh_alias_unavailable"
        : /Host key verification failed/i.test(stderr) ? "ssh_host_key_failed"
          : /Permission denied/i.test(stderr) ? "ssh_authorization_failed"
            : result.error ? "ssh_interrupted_check_status" : "maintenance_rejected";
      const error = new Error(record?.reason || sshReason);
      error.maintenanceReason = error.message;
      error.operation = record?.operation || null;
      error.phase = record?.phase || null;
      // The broker owns recovery. Never replay deploy or recover an unrelated
      // operation merely because an SSH response was lost.
      throw error;
    }
    return record;
  };
  const preflight = call("preflight");
  requireOk(preflight.phase === "preflight_ok", "preflight_not_complete");
  const deployed = call("deploy");
  requireOk(deployed.phase === "open" && deployed.target === preflight.candidate, "publication_not_open");
  return { ok: true, release: id, phase: deployed.phase, operation: deployed.id,
    target: deployed.target, generation: deployed.generation, epoch: deployed.epoch };
}

async function main() {
  const profile = process.argv[2];
  const command = process.env.SSH_ORIGINAL_COMMAND;
  requireOk(process.argv.length === 3 && ["audit", "deploy"].includes(profile), "profile_denied");
  const login = spawnSync("/usr/bin/id", ["-un"], { env, encoding: "utf8", timeout: 1500 });
  const principal = (login.stdout || "").trim();
  requireOk(login.status === 0 && account.test(principal) && process.getuid() !== 0, "identity_unavailable");
  let parsed;
  try {
    parsed = request(command, profile);
    audit({ principal, profile, action: parsed.action, outcome: "requested" });
    if (profile === "deploy") {
      const result = spawnSync("/usr/bin/sudo", ["-n", "--", "/usr/local/bin/node", "--",
        "/opt/optimus-maintenance/ops/maintenance/broker.cjs"], {
        env, input: command, encoding: "utf8", stdio: ["pipe", "inherit", "inherit"], timeout: 450000
      });
      requireOk(result.status === 0, "broker_stopped_check_status");
      return;
    }
    if (process.env.OPTIMUS_AUDIT_LOCKED !== "yes") {
      const lock = spawnSync("/usr/bin/flock", ["-n", "-E", "75", "-F", "/var/lib/optimus-audit-read/active.lock",
        "/usr/local/bin/node", "--", __filename, "audit"], {
        env: { ...env, SSH_ORIGINAL_COMMAND: command, OPTIMUS_AUDIT_LOCKED: "yes" },
        encoding: "utf8", timeout: 30000, stdio: ["ignore", "inherit", "inherit"]
      });
      requireOk(lock.status === 0, lock.status === 75 ? "audit_busy" : "audit_read_failed");
      return;
    }
    require("./audit-budget.cjs").consume();
    const cfg = JSON.parse(fs.readFileSync(`${configRoot}/audit/${principal}.json`, "utf8"));
    requireOk(cfg.principal === principal && Array.isArray(cfg.workspaces) &&
      /^[a-f0-9]{64}$/.test(cfg.salt) && typeof cfg.databaseUrl === "string", "invalid_audit_profile");
    const { Pool } = require("pg");
    const pool = new Pool({ connectionString: cfg.databaseUrl, max: 1, connectionTimeoutMillis: 3000,
      options: "-c default_transaction_read_only=on -c statement_timeout=2000" });
    try {
      requireOk(cfg.enabled !== false, "audit_disabled");
      const invokeHost = value => {
        const read = spawnSync("/usr/bin/sudo", ["-n", "--", "/usr/local/bin/node", "--", "/opt/optimus-maintenance/ops/maintenance/audit-host.cjs"], {
          env, input: JSON.stringify(value), encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024
        });
        requireOk(read.status === 0, "audit_host_unavailable");
        return JSON.parse(read.stdout);
      };
      const result = parsed.version === 2
        ? await require("./audit-v2.cjs").run({ pool, cfg, parsed, invokeHost })
        : await auditWorkspace({ pool, scopes: cfg.workspaces, salt: cfg.salt, ...parsed });
      requireOk(Buffer.byteLength(JSON.stringify(result)) <= 1024 * 1024, "audit_output_too_large");
      audit({ principal, profile, action: parsed.action, workspace: result.workspace,
        machineKeyFingerprint: cfg.machineKeyFingerprint, from: parsed.from, to: parsed.to, minutes: result.minutes, limit: result.limit, rows: result.rows.length, outcome: "ok" });
      process.stdout.write(JSON.stringify(result) + "\n");
    } finally {
      await pool.end();
    }
  } catch (error) {
    audit({ principal, profile, action: parsed?.action || "denied", outcome: error.maintenanceReason || "operation_failed" });
    throw error;
  }
}

if (require.main === module) {
  const started = process.argv[2] === "--publish" ? Promise.resolve().then(() => {
    requireOk(process.argv.length === 4, "usage_publish_release_id");
    process.stdout.write(JSON.stringify(publishClient(process.argv[3])) + "\n");
  }) : main();
  started.catch(error => {
    process.stderr.write(JSON.stringify({ ok: false, reason: error.maintenanceReason || "operation_failed",
      operation: error.operation || null, phase: error.phase || null }) + "\n");
    process.exitCode = 1;
  });
}

module.exports = { request, audit, publishClient };
