'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ORIGINAL_SHA256 = '031b3282489ffec6a0cab23520bdf956a5bf4d15c57cb868e89fa6643255cd2b';
const PATCHED_SHA256 = 'c780716a93834b160a6e5e509bd57dbce41446beb51e7dcd9fab98b45c18f1fc';
const AGGREGATION_SHA256 = '13c4567958dceb9ba44dbae5ca821aeaf414b2857b3386d17080bcbb10ab2ca3';
const TARGET = 'node_modules/libsignal/src/session_cipher.js';
const ORIGINAL_BLOCK = [
  '        console.error("Failed to decrypt message with any known session...");',
  '        for (const e of errs) {',
  '            console.error("Session error:" + e, e.stack);',
  '        }'
].join('\n');
const PATCHED_BLOCK = '        require("../../../modules/whatsapp/signal-aggregation.cjs").reportSignalFailures(errs);';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function transform(input) {
  if (hash(input) !== ORIGINAL_SHA256) throw new Error('libsignal_source_hash_mismatch');
  const source = input.toString('utf8');
  if (source.split(ORIGINAL_BLOCK).length !== 2) throw new Error('libsignal_log_block_mismatch');
  const result = Buffer.from(source.replace(ORIGINAL_BLOCK, PATCHED_BLOCK));
  if (hash(result) !== PATCHED_SHA256) throw new Error('libsignal_result_hash_mismatch');
  return result;
}
function apply({ rootDir, checkOnly = false } = {}) {
  if (!rootDir || !path.isAbsolute(rootDir)) throw new Error('absolute_build_root_required');
  const target = path.join(rootDir, TARGET);
  const before = fs.readFileSync(target);
  const current = hash(before);
  const aggregation = fs.readFileSync(path.join(rootDir, 'modules/whatsapp/signal-aggregation.cjs'));
  if (hash(aggregation) !== AGGREGATION_SHA256) throw new Error('aggregation_module_hash_mismatch');
  if (current === PATCHED_SHA256) return { status: 'already_applied', sha256: current };
  const after = transform(before);
  if (!checkOnly) {
    fs.writeFileSync(target, after);
    if (hash(fs.readFileSync(target)) !== PATCHED_SHA256) throw new Error('libsignal_write_verification_failed');
  }
  return { status: checkOnly ? 'patchable' : 'applied', before: current, after: PATCHED_SHA256 };
}
if (require.main === module) {
  try {
    const [mode, rootDir, ...extra] = process.argv.slice(2);
    if (!['--check', '--apply'].includes(mode) || extra.length) throw new Error('usage: --check|--apply ABSOLUTE_BUILD_ROOT');
    console.log(JSON.stringify(apply({ rootDir, checkOnly: mode === '--check' })));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { ORIGINAL_SHA256, PATCHED_SHA256, AGGREGATION_SHA256, ORIGINAL_BLOCK, PATCHED_BLOCK, TARGET, transform, apply, hash };
