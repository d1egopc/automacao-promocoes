"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  SAFE_SESSION_ID,
  pathsPrivadosSessao,
  createSessionQuiescenceAdminCaller
} = require("../modules/whatsapp/session-quiescence-admin-caller");

const TARGET = "admin_Radar Claro 1";
const OTHER = "admin_Radar TIM";
const FINGERPRINT = "a".repeat(64);

function createHarness(overrides = {}) {
  const states = new Map([
    [TARGET, { state: "active", epoch: 0, socketClosed: false, pending: 0, blockedWrites: 0, writeErrors: 0 }],
    [OTHER, { state: "active", epoch: 0, socketClosed: false, pending: 0, blockedWrites: 0, writeErrors: 0 }]
  ]);
  const calls = { quiesce: [], resume: [], recover: [], start: [] };
  const registry = {
    status: id => ({ ...states.get(id), sessionId: id }),
    trackerFor: id => ({ fail: reason => { states.get(id).lastFailureReason = reason; } }),
    assertSnapshotAllowed: (id, epoch) => {
      const state = states.get(id);
      if (!state || state.state !== "quiesced" || state.epoch !== epoch || state.pending !== 0 ||
          state.blockedWrites !== 0 || state.writeErrors !== 0) {
        const error = new Error("snapshot_not_allowed");
        error.code = "snapshot_not_allowed";
        throw error;
      }
      return { sessionId: id, epoch };
    }
  };
  const targetDetails = {
    [TARGET]: {
      ok: true, sessionId: TARGET, workspaceId: "admin", channelType: "whatsapp", radarMonitored: true,
      monitoredGroupCount: 21, groupFingerprint: FINGERPRINT, authValid: true, runtimeCurrent: true
    },
    [OTHER]: {
      ok: true, sessionId: OTHER, workspaceId: "admin", channelType: "whatsapp", radarMonitored: true,
      monitoredGroupCount: 1, groupFingerprint: FINGERPRINT, authValid: true, runtimeCurrent: true
    }
  };
  Object.assign(targetDetails[TARGET], overrides.target || {});
  const caller = createSessionQuiescenceAdminCaller({
    registry,
    expectedWorkspaceId: "admin",
    resolveSessionTarget: id => targetDetails[id] || { ok: false, reason: "session_not_registered" },
    quiesceSession: async id => {
      calls.quiesce.push(id);
      const current = states.get(id);
      states.set(id, { ...current, state: "quiesced", epoch: current.epoch + 1, socketClosed: true });
      return { ok: true, epoch: current.epoch + 1, state: "quiesced", socketClosed: true };
    },
    resumeSession: (id, epoch) => {
      calls.resume.push([id, epoch]);
      states.set(id, { ...states.get(id), state: "active", socketClosed: false });
      return { ok: true };
    },
    recoverSession: (id, epoch) => {
      calls.recover.push([id, epoch]);
      states.set(id, { ...states.get(id), state: "active", socketClosed: false });
      return { ok: true };
    },
    startSession: async id => { calls.start.push(id); return true; },
    ...overrides.options
  });
  return { caller, registry, states, calls, targetDetails };
}

function request(sessionId = TARGET, epoch) {
  return { body: { sessaoId: sessionId, ...(epoch === undefined ? {} : { epoch }) } };
}

function authorizedRequest(sessionId = TARGET) {
  return {
    ...request(sessionId),
    socket: { remoteAddress: "127.0.0.1" },
    headers: {},
    usuario: { papel: "admin_master" }
  };
}

test("explicit target is required and Admin Master loopback authorization remains enforced", () => {
  const { caller } = createHarness();
  assert.equal(caller.authorizeRequest({ socket: { remoteAddress: "127.0.0.1" }, headers: {}, usuario: { papel: "admin_master" } }).reason,
    "session_id_required");
  assert.equal(caller.authorizeRequest({ ...authorizedRequest(), socket: { remoteAddress: "10.0.0.1" } }).reason,
    "loopback_required");
  assert.equal(caller.authorizeRequest({ ...authorizedRequest(), usuario: { papel: "admin" } }).reason,
    "admin_master_required");
  assert.equal(caller.authorizeRequest(authorizedRequest()).ok, true);
  assert.equal(caller.authorizeRequest(authorizedRequest("admin_DiegoPC")).reason, "session_not_registered");
});

test("target identity, workspace, channel, Radar scope and monitored group count fail closed", () => {
  const { caller, targetDetails } = createHarness();
  assert.equal(caller.status(request(TARGET)).ok, true);
  targetDetails[TARGET] = { ...targetDetails[TARGET], sessionId: OTHER };
  assert.equal(caller.status(request(TARGET)).reason, "session_target_unverified");
  targetDetails[TARGET] = { ...targetDetails[TARGET], sessionId: TARGET, workspaceId: "user_pss60lus" };
  assert.equal(caller.status(request(TARGET)).reason, "session_target_unverified");
  targetDetails[TARGET] = { ...targetDetails[TARGET], workspaceId: "admin", channelType: "telegram" };
  assert.equal(caller.status(request(TARGET)).reason, "session_target_unverified");
  targetDetails[TARGET] = { ...targetDetails[TARGET], channelType: "whatsapp", radarMonitored: false };
  assert.equal(caller.status(request(TARGET)).reason, "session_target_unverified");
  targetDetails[TARGET] = { ...targetDetails[TARGET], radarMonitored: true, monitoredGroupCount: 0 };
  assert.equal(caller.status(request(TARGET)).reason, "session_target_unverified");
});

test("quiesce, private snapshot and resume stay bound to Radar Claro 1 and its 21-group fingerprint", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "optimus-quiescence-caller-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dataRoot = path.join(root, "data");
  const snapshotRoot = path.join(root, "snapshots");
  const authRoot = path.join(dataRoot, `auth_${TARGET}`);
  await fs.mkdir(authRoot, { recursive: true });
  await fs.writeFile(path.join(authRoot, "synthetic-auth-fixture.json"), "fixture-only; no production credentials\n");

  const { caller, states, calls } = createHarness({ options: { dataRoot, snapshotRoot } });
  assert.equal(caller.authorizeRequest(authorizedRequest()).ok, true);
  const paused = await caller.pause(request(TARGET));
  assert.equal(paused.ok, true);
  assert.equal(paused.targetSessionId, TARGET);
  assert.equal(paused.monitoredGroupCount, 21);
  assert.deepEqual(calls.quiesce, [TARGET]);
  assert.equal(states.get(OTHER).state, "active");
  assert.equal((await caller.pause(request(OTHER))).reason, "session_recovery_in_progress");
  assert.equal((await caller.snapshot(request(TARGET, paused.epoch + 1))).reason, "epoch_mismatch");

  const snap = await caller.snapshot(request(TARGET, paused.epoch));
  assert.equal(snap.ok, true);
  const paths = pathsPrivadosSessao(TARGET, { dataRoot, snapshotRoot });
  const manifestPath = path.join(paths.snapshotRoot, snap.snapshotId, "MANIFEST.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  assert.equal(manifest.target, TARGET);
  assert.equal(manifest.entries.some(entry => entry.relativePath === "synthetic-auth-fixture.json"), true);
  await assert.rejects(fs.access(pathsPrivadosSessao(OTHER, { dataRoot, snapshotRoot }).snapshotRoot));

  const resumed = await caller.resume(request(TARGET, paused.epoch));
  assert.equal(resumed.ok, true);
  assert.deepEqual(calls.resume, [[TARGET, paused.epoch]]);
  assert.deepEqual(calls.start, [TARGET]);
  assert.equal(states.get(TARGET).state, "active");
  assert.equal(states.get(OTHER).state, "active");
});

test("runtime/auth preconditions and group changes stop before touching the socket", async () => {
  const runtimeInvalid = createHarness({ target: { runtimeCurrent: false } });
  assert.equal((await runtimeInvalid.caller.pause(request(TARGET))).reason, "session_runtime_not_current");
  assert.deepEqual(runtimeInvalid.calls.quiesce, []);

  const authInvalid = createHarness({ target: { authValid: false } });
  assert.equal((await authInvalid.caller.pause(request(TARGET))).reason, "session_auth_not_reconnectable");
  assert.deepEqual(authInvalid.calls.quiesce, []);

  const groupChanged = createHarness();
  const paused = await groupChanged.caller.pause(request(TARGET));
  assert.equal(paused.ok, true);
  groupChanged.targetDetails[TARGET] = { ...groupChanged.targetDetails[TARGET], groupFingerprint: "b".repeat(64) };
  assert.equal((await groupChanged.caller.snapshot(request(TARGET, paused.epoch))).reason, "monitored_groups_changed");
  assert.deepEqual(groupChanged.calls.start, []);
});

test("auth and snapshot paths are per-session and reject path separators", () => {
  assert.equal(SAFE_SESSION_ID.test(TARGET), true);
  assert.throws(() => pathsPrivadosSessao("../admin_Radar Claro 1"), /session_id_invalid/);
  const target = pathsPrivadosSessao(TARGET);
  const other = pathsPrivadosSessao(OTHER);
  assert.notEqual(target.authRoot, other.authRoot);
  assert.notEqual(target.snapshotRoot, other.snapshotRoot);
});
