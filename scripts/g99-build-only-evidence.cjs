'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const sourceSha='04e79edd82f91f6492ae5a384dcacdec061ddf57';
const baseSha='2c409b9fe8dde3f3cb12eaa400db94604bc6e269';
const baseImage='sha256:6b5535b576fde15ee00c7a4c251bb8a9a10e1a497e0149a7b23ac937f3605c24';
const hashes={
  'marketplaces/inteligencia/classificador-categorias.js':'5830023a01c60d397576c482aff97cbeee6b66536e7be62718b0eb0749a60ac9',
  'marketplaces/inteligencia/segmentos-contextuais.js':'e174a838b616ad2f08d8ad359e591b3e9d65b7176658c9c38e36bc520209e15b',
  'modules/radar/comercial-precedencia.js':'fa63b734cfc12e2ab026144cea206b5edf6021cb2aef4b1ebcdd0d4b54d5376f'
};
function validate(e,r,env=process.env){
  assert.equal(e.sourceSha,sourceSha); assert.equal(r.sourceSha,sourceSha);
  assert.equal(e.baseSha,baseSha); assert.equal(r.baseSha,baseSha); assert.equal(e.baseImage,baseImage);
  assert.equal(e.published,false); assert.match(e.candidateImage,/^sha256:[a-f0-9]{64}$/);
  assert.equal(e.id,`auto-${sourceSha.slice(0,12)}-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`);
  assert.equal(e.runId,env.GITHUB_RUN_ID); assert.equal(e.runAttempt,env.GITHUB_RUN_ATTEMPT);
  assert.deepEqual(e.runtimeHashes,hashes);
  assert.deepEqual([...e.runtimeFiles].sort(),Object.keys(hashes).sort()); assert.deepEqual(r.runtimeFiles,e.runtimeFiles);
  assert.ok(['PASS','BASELINE_DEBT'].includes(r.result));
  assert.ok(Array.isArray(r.tests)&&r.tests.length>0&&Array.isArray(e.guardianMatrix)&&e.guardianMatrix.length===r.tests.length);
  assert.equal(new Set(r.tests.map(t=>t.id)).size,r.tests.length);
  for(const expected of e.guardianMatrix){
    const t=r.tests.find(t=>t.id===expected.id);
    assert.ok(t&&t.critical===expected.critical&&t.testFileSha256===expected.testFileSha256);
    assert.ok(t.status==='PASS'||(t.status==='BASELINE_DEBT'&&!t.critical&&/^[a-f0-9]{64}$/.test(t.candidateFingerprint||'')&&t.candidateFingerprint===t.baselineFingerprint));
  }
  assert.equal(new Set(e.guardianMatrix.map(t=>t.id)).size,e.guardianMatrix.length);
  return {ok:true,sourceSha,baseSha,candidateImage:e.candidateImage,published:false,guardian:r.result,tests:r.tests.length};
}
if(require.main===module) console.log(JSON.stringify(validate(JSON.parse(fs.readFileSync(process.argv[2])),JSON.parse(fs.readFileSync(process.argv[3])))));
module.exports={validate,sourceSha,baseSha,baseImage,hashes};
