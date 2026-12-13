// Emit only the SQL and bound parameters. No service, database or app bootstrap.
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const path = process.argv[2] || 'modules/engine/auto-clean/auto-clean.service.js';
const source = fs.readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
function slice(from, to) {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  if (a < 0 || b < a) throw new Error('Unexpected native source');
  return source.slice(a, b);
}
const core = slice('const STATUS_OFERTA_TERMINAL_AUTO_CLEAN', 'const CONDICAO_OFERTA_BLOQUEIA_LINK_SQL')
  + slice('async function executarBatchOfertasPostgresAutoClean', 'async function executarOfertasPostgresAutoClean');
const query = (sql, params) => {
  console.log(JSON.stringify({sql, params, coreSha256: crypto.createHash('sha256').update(core).digest('hex')}));
  return {rows: []};
};
vm.runInNewContext(core + '\nexecutarBatchOfertasPostgresAutoClean({query}, {horasMinimas:168,loteLimite:32})', {query});
