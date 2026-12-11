'use strict';
const SESSION_CODES = Object.freeze({
  'No sessions': 'no_sessions', 'No open session': 'no_open_session',
  'No sessions available': 'no_sessions_available', 'No session record': 'no_session_record',
  'No matching sessions found for message': 'no_matching_sessions',
  'Over 2000 messages into the future!': 'over_2000_messages', 'Chain closed': 'chain_closed'
});
const ALLOWED_CODES = new Set([...Object.values(SESSION_CODES), 'invalid_prekey_id', 'key_used_already', 'bad_mac']);

// Counts diagnostics only. It never receives keys, sessions, ciphertext or plaintext.
function createSignalAggregation({ emit, now = Date.now, intervalMs = 60000,
  schedule = setTimeout, cancel = clearTimeout, maxKeys = 16 } = {}) {
  if (typeof emit !== 'function' || !Number.isSafeInteger(intervalMs) || intervalMs < 1 ||
      !Number.isSafeInteger(maxKeys) || maxKeys < 1) throw new TypeError('invalid_aggregation_options');
  const active = new Map();
  let timer = null;
  function flushOne(type, entry, at) {
    active.delete(type);
    if (entry.pending) emit({ evento: 'libsignal_error_summary', erroTipo: type,
      ocorrencias: entry.pending, primeiraEm: entry.startedAt, ultimaEm: entry.lastAt, encerradoEm: at });
  }
  function arm() {
    if (timer !== null || !active.size) return;
    timer = schedule(() => { timer = null; flush(); }, intervalMs);
    timer?.unref?.();
  }
  function report(type) {
    if (!ALLOWED_CODES.has(type)) return false;
    const at = now();
    let entry = active.get(type);
    if (entry && at - entry.startedAt >= intervalMs) { flushOne(type, entry, at); entry = null; }
    if (!entry) {
      if (active.size >= maxKeys) { const [key, old] = active.entries().next().value; flushOne(key, old, at); }
      entry = { startedAt: at, lastAt: at, pending: 0 };
      active.set(type, entry);
      emit({ evento: 'libsignal_error_first', erroTipo: type, ocorrencias: 1, primeiraEm: at });
    } else { entry.pending++; entry.lastAt = at; }
    arm();
    return true;
  }
  function flush() {
    if (timer !== null) { cancel(timer); timer = null; }
    const at = now();
    for (const [type, entry] of active) flushOne(type, entry, at);
  }
  return Object.freeze({ report, flush });
}

function classify(error) {
  if (!error || typeof error.message !== 'string') return null;
  const message = error.message;
  if (error.name === 'SessionError' && Object.hasOwn(SESSION_CODES, message)) return SESSION_CODES[message];
  if (error.name === 'PreKeyError' && /^Invalid [Pp]re[Kk]ey ID(?:$|: \d+$)/.test(message)) return 'invalid_prekey_id';
  if (error.name === 'MessageCounterError' && message === 'Key used already or never filled') return 'key_used_already';
  if (error.name === 'Error' && message === 'Bad MAC') return 'bad_mac';
  return null;
}

function createSignalFailureReporter({ emit = record => console.error('[LIBSIGNAL-DIAGNOSTIC]', JSON.stringify(record)),
  raw = (...args) => console.error(...args), ...options } = {}) {
  const aggregation = createSignalAggregation({ ...options, emit });
  function reportSignalFailures(errors) {
    const unknown = [];
    for (const error of errors) {
      const type = classify(error);
      if (type) aggregation.report(type); else unknown.push(error);
    }
    // Preserve the original diagnostic for every unrecognized/unexpected error.
    if (unknown.length) {
      raw('Failed to decrypt message with any known session...');
      for (const error of unknown) raw('Session error:' + error, error.stack);
    }
  }
  return Object.freeze({ reportSignalFailures, flush: aggregation.flush });
}
let defaultReporter;
function reportSignalFailures(errors) {
  defaultReporter ||= createSignalFailureReporter();
  return defaultReporter.reportSignalFailures(errors);
}
module.exports = { createSignalAggregation, createSignalFailureReporter, reportSignalFailures, classify };
