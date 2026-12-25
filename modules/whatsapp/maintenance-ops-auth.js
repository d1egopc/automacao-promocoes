"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const POLICY_PATH = "/data/.maintenance-ops/runtime.json";
const SESSION = /^[^/\\\u0000-\u001f\u007f]{1,150}$/;
const WORKSPACE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
const ACTIONS = Object.freeze({
  status: ["GET", "/admin/whatsapp/claro-quiescence/status"],
  ingress: ["GET", "/admin/whatsapp/ingress-boundary"],
  journal: ["GET", "/admin/whatsapp/ingress-boundary/journal"],
  pause: ["POST", "/admin/whatsapp/claro-quiescence/pause"],
  snapshot: ["POST", "/admin/whatsapp/claro-quiescence/snapshot"],
  resume: ["POST", "/admin/whatsapp/claro-quiescence/resume"],
  recover: ["POST", "/admin/whatsapp/claro-quiescence/recover"]
});
const MUTATIONS = new Set(["pause", "snapshot", "resume", "recover"]);
function need(ok, reason) { if (!ok) { const e = new Error(reason); e.code = reason; throw e; } }
function validatePolicy(p) {
  need(p?.version === 1 && p.enabled === true && /^[a-f0-9]{64}$/.test(p.machineSecret || ""), "ops_disabled");
  need(Array.isArray(p.sessions) && p.sessions.length <= 100, "ops_scope_invalid");
  const seen = new Set();
  for (const s of p.sessions) {
    need(SESSION.test(s.sessionId || "") && WORKSPACE.test(s.workspaceId || "") && !seen.has(s.sessionId), "ops_scope_invalid");
    need(Number.isSafeInteger(s.expectedGroups) && s.expectedGroups >= 1 && s.expectedGroups <= 128, "ops_scope_invalid");
    seen.add(s.sessionId);
  }
  return p;
}
function readPolicy() {
  const dir = fs.lstatSync("/data/.maintenance-ops"), st = fs.lstatSync(POLICY_PATH);
  need(dir.isDirectory() && !dir.isSymbolicLink() && dir.uid === 0 && !(dir.mode & 0o022), "ops_policy_untrusted");
  need(st.isFile() && !st.isSymbolicLink() && st.uid === 0 && !(st.mode & 0o022) && st.size <= 65536, "ops_policy_untrusted");
  const fd = fs.openSync(POLICY_PATH, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { const actual=fs.fstatSync(fd); need(actual.ino===st.ino && actual.dev===st.dev,"ops_policy_changed"); return validatePolicy(JSON.parse(fs.readFileSync(fd,"utf8"))); }
  finally { fs.closeSync(fd); }
}
function createMaintenanceOpsAuth({ loadPolicy = readPolicy, now = Date.now } = {}) {
  const seen = new Map(); let windowAt = 0, calls = 0;
  function authenticate(req) {
    const remote = req.socket?.remoteAddress;
    need(["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote), "ops_loopback_required");
    need(!req.headers?.["x-forwarded-for"] && !req.headers?.["x-real-ip"], "ops_forwarded_denied");
    const p = validatePolicy(loadPolicy());
    const supplied = String(req.headers?.["x-optimus-ops-key"] || "");
    need(/^[a-f0-9]{64}$/.test(supplied) && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(p.machineSecret)), "ops_auth_denied");
    const action = Object.keys(ACTIONS).find(a => ACTIONS[a][0] === req.method && ACTIONS[a][1] === req.path);
    need(action, "ops_action_denied");
    const id = req.method === "GET" ? req.query?.sessaoId : req.body?.sessaoId;
    need(typeof id === "string" && SESSION.test(id), "ops_session_required");
    const scope = p.sessions.find(s => s.sessionId === id && s.enabled === true);
    need(scope, "ops_session_denied");
    const keys = Object.keys(req.method === "GET" ? req.query || {} : req.body || {});
    need(keys.every(k => ["sessaoId", "epoch"].includes(k)), "ops_argument_denied");
    const requestId = String(req.headers?.["x-optimus-ops-request"] || "");
    const at = now();
    need(/^[a-f0-9-]{36}$/.test(requestId), "ops_request_invalid");
    for (const [key, expiry] of seen) if (expiry < at) seen.delete(key);
    need(!seen.has(requestId) && seen.size < 256, "ops_request_replayed");
    if (at - windowAt >= 60000) { windowAt = at; calls = 0; }
    need(++calls <= 12, "ops_rate_limited");
    if (MUTATIONS.has(action)) {
      need(scope.recoveryAuthorization && /^[a-f0-9-]{36}$/.test(scope.recoveryAuthorization.id || ""), "ops_recovery_not_authorized");
      need(Number.isSafeInteger(req.body?.epoch) && req.body.epoch >= 0, "ops_epoch_required");
      need(req.headers["x-optimus-ops-authorization"] === scope.recoveryAuthorization.id, "ops_recovery_not_authorized");
    }
    seen.set(requestId, at + 60000);
    req.optimusOps = Object.freeze({ principal: "optimus-ops", action, sessionId: id,
      workspaceId: scope.workspaceId, expectedGroups: scope.expectedGroups, requestId,
      authorizationId: MUTATIONS.has(action) ? scope.recoveryAuthorization.id : null });
    return req.optimusOps;
  }
  function middleware(req, res, next) {
    try { authenticate(req); return next(); }
    catch (e) { return res.status(e.code === "ops_rate_limited" ? 429 : 403).json({ ok: false, reason: e.code || "ops_unavailable" }); }
  }
  return { authenticate, middleware,
    // Internal diagnostic attachment only: same root-owned allowlist, no secret
    // or mutation grant leaves this projection. Disabled/missing policy fails closed.
    observationScope(sessionId, workspaceId) {
      try {
        const p = validatePolicy(loadPolicy());
        const s = p.sessions.find(s => s.enabled === true && s.sessionId === sessionId && s.workspaceId === workspaceId);
        return s ? Object.freeze({sessionId:s.sessionId,workspaceId:s.workspaceId,expectedGroups:s.expectedGroups}) : null;
      } catch { return null; }
    },
    orAdmin: admin => (req,res,next) => req.headers?.["x-optimus-ops-key"] !== undefined ? middleware(req,res,next) : admin(req,res,next),
    machineOnly: (req,res,next) => req.headers?.["x-optimus-ops-key"] === undefined ? next("route") : middleware(req,res,next)
  };
}
module.exports = { createMaintenanceOpsAuth, readPolicy, validatePolicy, ACTIONS, MUTATIONS, SESSION, WORKSPACE };
