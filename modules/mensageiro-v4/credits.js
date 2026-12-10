"use strict";
const { createHash } = require("node:crypto");
const official = require("../manual-v2/manual-universal-credit");
const { normalizarAckStatus } = require("../mensageiro-v3/src/v3/baileys-ack-correlator");

// Diagnostics contain fixed codes only, never exception text, SQL or payloads.
const failureCodes = new Set([
  "sem_creditos", "credit_blocked", "plan_blocked", "context_changed",
  "human_paused", "conversation_changed", "outbound_duplicate_no_replay",
  "historical_credits_unclassified", "manual_credit_reservation_terminal",
  "manual_universal_credit_pool_required", "manual_universal_credit_mode_required",
  "manual_universal_credit_identity_invalid", "manual_universal_credit_idempotency_conflict",
  "manual_universal_credit_source_missing", "manual_universal_credit_release_conflict",
  "manual_universal_credit_source_hold_missing", "universal_credit_opening_missing",
  "universal_credit_policy_amount_invalid", "universal_credit_policy_deferred",
  "universal_credit_pool_required", "universal_credit_read_identity_invalid",
  "universal_credit_source_pool_required", "universal_credit_source_balance_missing",
  "universal_credit_source_workspace_required", "universal_credit_source_amount_invalid",
  "universal_credit_source_set_requires_financial_ledger",
  "universal_admin_credit_identity_invalid", "universal_admin_credit_mode_required",
  "universal_admin_credit_opening_missing", "universal_admin_credit_idempotency_conflict",
  "universal_admin_credit_holds_open", "universal_credit_set_type_invalid",
  "transport_timeout", "transport_identity_changed", "v4_backpressure",
  "ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN",
  "v4_worker_indisponivel", "v4_operacao_incerta_sem_retry", "unclassified_error",
]);
const sqlStates = new Set(["08000", "08001", "08003", "08006", "08004", "08P01",
  "22001", "22003", "22P02", "23502", "23503", "23505", "23514", "25006",
  "40001", "40P01", "42501", "42601", "42703", "42P01", "42883", "53300",
  "57014", "57P01", "57P02", "57P03"]);
const failurePhases = new Set(["prepare", "reserve", "revalidate_before_start",
  "eligibility_before_start", "mark_send_started", "revalidate_before_transport",
  "eligibility_before_transport", "transport", "local_resolved"]);
const sendFailures = new WeakMap();
function failureCode(error) {
  for (const value of [error?.codigo, error?.code, error?.message]) {
    if (failureCodes.has(value)) return value;
    if (sqlStates.has(value)) return "sqlstate_" + value;
  }
  return "unclassified_error";
}
function sanitizeSendDiagnostic(value) {
  if (!value || !failurePhases.has(value.sendPhase) ||
      typeof value.transportStarted !== "boolean") return {};
  const code = v => failureCodes.has(v) ||
    typeof v === "string" && v.startsWith("sqlstate_") && sqlStates.has(v.slice(9));
  if (!code(value.sendCode)) return {};
  return { sendPhase: value.sendPhase, sendCode: value.sendCode,
    transportStarted: value.transportStarted,
    ...(code(value.cleanupCode) ? { cleanupCode: value.cleanupCode } : {}),
    ...(code(value.persistenceCode) ? { persistenceCode: value.persistenceCode } : {}) };
}
function getSendFailure(error) { return sendFailures.get(error); }

// Only operational correlation lives in V3 claims. Money remains exclusively in
// the official Universal balance/ledger and its existing transactional service.
class Credits {
  constructor({ repository, getPool, allowed = () => false, prepare = async () => {},
    makeMessageId = () => require("@whiskeysockets/baileys").generateMessageIDV2(), scope,
    origin = "mensageiro_v4", authorizeOriginal = async () => false } = {}) {
    if (!["mensageiro_v4", "mensageiro_original"].includes(origin)) throw new Error("credit_origin_invalid");
    Object.assign(this, { repository, getPool, allowed, prepare, makeMessageId, scope, origin, authorizeOriginal });
    this.ackInFlight = 0;
    this.settlementTargets = new Map();
  }
  remember(target) {
    const { workspaceId, sessionId, groupId, profileId } = target;
    const key = JSON.stringify([workspaceId, sessionId, groupId, profileId]);
    if (!this.settlementTargets.has(key) && this.settlementTargets.size >= 4096)
      throw new Error("credit_scope_blocked");
    this.settlementTargets.set(key, { workspaceId, sessionId, groupId, profileId });
  }
  targets() {
    const targets = new Map(this.settlementTargets);
    for (const t of this.scope.targets) targets.set(JSON.stringify([t.workspaceId, t.sessionId, t.groupId, t.profileId]), t);
    return [...targets.values()];
  }
  async send({ workspaceId, sessionId, profileId, groupId, parentKey, slot,
    revalidate, transport, content, options, originalContext }) {
    const scopeAuthorized = this.origin === "mensageiro_original"
      ? await this.authorizeOriginal({ workspaceId, sessionId, profileId, groupId, originalContext })
      : this.scope.match({ workspaceId, sessionId, groupId, profileId });
    if (!(await this.allowed(workspaceId)) || !scopeAuthorized)
      throw new Error("credit_scope_blocked");
    // Settlement survives functional OFF/expiry; this grants no send authority.
    this.remember({ workspaceId, sessionId, profileId, groupId });
    const operationId = (this.origin === "mensageiro_original" ? "original:" : "v4:") + createHash("sha256")
      .update(JSON.stringify([parentKey, slot])).digest("hex");
    const key = operationId;
    const identity = { origin: this.origin, workspaceId, operationId, destinationId: groupId };
    const messageId = this.makeMessageId();
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(messageId || "")) throw new Error("transport_identity_invalid");
    const created = await this.repository.call("outbound_create", {
      workspaceId, key, parentKey, sessionId, profileId, groupId, identity, messageId,
      ...(this.origin === "mensageiro_original" ? { originalContext } : {}),
    });
    if (!created) throw new Error("outbound_duplicate_no_replay");
    let reservation, started = false, phase = "prepare";
    try {
      await this.prepare(workspaceId);
      phase = "reserve";
      reservation = await official.reservarCreditoManualUniversal({ pool: this.getPool(), ...identity });
      if (!reservation.ok) throw Object.assign(
        new Error(reservation.reason === "sem_creditos" ? "sem_creditos" : "credit_blocked"),
        { codigo: reservation.reason });
      // An earlier hold/settlement never authorizes another physical send.
      if (reservation.duplicate) throw new Error("outbound_duplicate_no_replay");
      phase = "revalidate_before_start";
      await revalidate();
      if (this.origin === "mensageiro_original" && !(await this.authorizeOriginal({ workspaceId, sessionId, profileId, groupId, originalContext })))
        throw new Error("credit_scope_blocked");
      phase = "eligibility_before_start";
      if (!(await this.allowed(workspaceId))) throw new Error("plan_blocked");
      phase = "mark_send_started";
      await this.repository.call("outbound_patch", { workspaceId, key, stage: "send_started" });
      phase = "revalidate_before_transport";
      await revalidate();
      if (this.origin === "mensageiro_original" && !(await this.authorizeOriginal({ workspaceId, sessionId, profileId, groupId, originalContext })))
        throw new Error("credit_scope_blocked");
      phase = "eligibility_before_transport";
      if (!(await this.allowed(workspaceId))) throw new Error("plan_blocked");
      // Human takeover can arrive while eligibility is checked. Revalidate the
      // existing PV context once more before any physical attempt or ambiguity.
      if (this.origin === "mensageiro_original" && originalContext?.card === "attendance") {
        phase = "revalidate_before_transport";
        await revalidate();
      }
      started = true;
      phase = "transport";
      // Baileys 6.7.22 supports options.messageId. Persist it before invocation
      // so even a crash/ACK before sendMessage resolves remains correlatable.
      const result = await transport(content, { ...options, messageId });
      if (result?.key?.id !== messageId) throw new Error("transport_identity_changed");
      phase = "local_resolved";
      await this.repository.call("outbound_patch", { workspaceId, key,
        stage: "local_resolved", messageId });
      return result;
    } catch (error) {
      const diagnostic = { sendPhase: phase, sendCode: failureCode(error), transportStarted: started };
      // Associate only errors created in this send; a thrown object cannot
      // forge a pre-transport result in the parent engine.
      const remember = value => {
        const err = value && (typeof value === "object" || typeof value === "function")
          ? value : new Error("unclassified_error");
        sendFailures.set(err, Object.freeze({ ...diagnostic }));
        return err;
      };
      // Only a proven pre-transport failure releases a new hold. An exception
      // after invocation is ambiguous; retain the hold, never resend/refund it.
      if (reservation?.ok && !reservation.duplicate && !started) {
        try { await official.liberarCreditoManualUniversal({ pool: this.getPool(), reserva: identity }); }
        catch (cleanupError) {
          diagnostic.cleanupCode = failureCode(cleanupError);
          // Keep the unresolved outbound/hold as before; never mark it released.
          throw remember(cleanupError);
        }
      }
      try {
        await this.repository.call("outbound_patch", { workspaceId, key,
          stage: started ? "ambiguous" : "not_sent", ...diagnostic });
      } catch (persistenceError) {
        diagnostic.persistenceCode = failureCode(persistenceError);
        throw remember(persistenceError);
      }
      throw remember(error);
    }
  }
  async recover({ discover = false } = {}) {
    if (discover) for (const t of await this.repository.call("outbound_targets")) this.remember(t);
    // One bounded settlement pass only. No physical sends, release or replay.
    for (const target of this.targets()) {
      const rows = await this.repository.call("outbound_recover", target);
      for (const row of rows) {
        await official.confirmarCreditoManualUniversal({ pool: this.getPool(), reserva: row.identity });
        await this.repository.call("outbound_patch", { workspaceId: target.workspaceId, key: row.key, stage: "settled" });
      }
    }
  }
  async observe({ sessionId, updates = [] }) {
    const targets = this.targets().filter(t => t.sessionId === sessionId);
    if (!targets.length) return { observed: 0 };
    if (this.ackInFlight >= 4 || updates.length > 64) throw new Error("v4_ack_backpressure");
    this.ackInFlight++;
    let observed = 0;
    try {
      for (const item of updates) {
        const messageId = item?.key?.id;
        const status = normalizarAckStatus(item?.update?.status);
        // A transport return / pending / server acceptance is not delivery.
        if (!messageId || !["delivery_ack", "read", "played"].includes(status) ||
            item.key.fromMe !== true) continue;
        const groupId = item.key.remoteJid;
        for (const target of targets.filter(t => t.groupId === groupId)) {
          const workspaceId = target.workspaceId;
          const rows = await this.repository.call("outbound_ack", {
            workspaceId, sessionId, groupId, profileId: target.profileId, messageId, ack: status,
          });
          for (const row of rows) {
            // ACK persisted before idempotent financial settlement. A repeated
            // ACK after process restart safely completes a previously pending debit.
            await official.confirmarCreditoManualUniversal({ pool: this.getPool(), reserva: row.identity });
            await this.repository.call("outbound_patch", { workspaceId, key: row.key, stage: "settled" });
            observed++;
          }
        }
      }
      return { observed };
    } finally { this.ackInFlight--; }
  }
}
module.exports = { Credits, failureCode, sanitizeSendDiagnostic, getSendFailure };
