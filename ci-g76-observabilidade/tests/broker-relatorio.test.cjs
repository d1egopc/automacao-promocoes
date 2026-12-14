"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { generateKeyPairSync, sign } = require("node:crypto");
const path = require("node:path");
const vm = require("node:vm");
const deployment = require("../ops/maintenance/deployment.cjs");

test("broker autentica o envelope e devolve o mesmo relatório que entrega ao Audit", async () => {
  const epoch = "2026-10-11T15:46:51.460Z";
  const image = letter => {
    const digest = "sha256:" + letter.repeat(64);
    return { digest, imageId: digest, ref: "localhost:5000/fixture@" + digest };
  };
  const base = image("a"), candidate = image("b");
  const baseSha = "a".repeat(40), sourceSha = "b".repeat(40);
  const now = Date.now();
  const policy = { purpose: "publication-fixture", profile: "maintenance-v1", requiredChecks: ["golden"] };
  const release = {
    version: 1, id: "broker-fixture", baseSha, sourceSha, base, candidate,
    purpose: policy.purpose, profile: policy.profile, runtimeFiles: ["index.js"],
    approvedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 60000).toISOString(),
    gates: { sourceSha, baseDigest: base.digest, candidateDigest: candidate.digest,
      runId: "1", runtimeDiffVerified: true, results: { golden: "pass" } }
  };
  const owner = generateKeyPairSync("ed25519");
  const payload = Buffer.from(JSON.stringify(release));
  const envelope = { payload: payload.toString("base64"), signature: sign(null, payload, owner.privateKey).toString("base64") };
  let state = null, active = base.digest, commandRead = false, unhealthy = false;
  let fence = { ok: true, state: "OPEN", epoch, generation: 70, claimed: 0, sendStarted: 0 };
  const stdout = [], stderr = [], audited = [];
  const config = { principals: ["fixture"], host: {}, policy, automaticRollbackTargets: [
    { epoch, sourceSha: baseSha, image: base.imageId, rejectedSourceSha: sourceSha,
      rejectedImage: candidate.imageId, validationSha256: "c".repeat(64) }
  ] };
  const host = {
    preflight() { return { baseline: {}, originalOverride: "base", candidateOverride: "candidate" }; },
    recoveryPreflight() { assert.equal(active, candidate.digest); assert.equal(unhealthy, true); },
    health(target) { deployment.requireOk(target.digest === active && !(unhealthy && target.digest === candidate.digest), "backend_http_unhealthy"); },
    fence(action, op) {
      if (action === "drain") {
        assert.equal(fence.generation, op.generation);
        fence = { ...fence, state: "DRAINING", generation: fence.generation + 1, owner: "maintenance:" + op.id };
      } else if (action === "confirm") fence = { ...fence, state: "DRAINED" };
      else if (action === "release") fence = { ...fence, state: "OPEN" };
      return fence;
    },
    switchImage(op, target) { assert.equal(fence.state, "DRAINED"); active = target.digest; }
  };
  const fakeFs = {
    readSync(fd, dest, offset) {
      if (commandRead) return 0;
      commandRead = true;
      return dest.write("deploy broker-fixture", offset);
    },
    readFileSync(file) {
      if (file.endsWith("/deploy.json")) return JSON.stringify(config);
      if (file.endsWith("/current.json")) return JSON.stringify(state);
      if (file.endsWith("/release-approval.pub.pem")) return owner.publicKey.export({ type: "spki", format: "pem" });
      if (file.endsWith("/releases/broker-fixture.json")) return JSON.stringify(envelope);
      throw new Error("unexpected file in broker test");
    },
    existsSync() { return false; }
  };
  const proc = { env: { SUDO_USER: "fixture" }, getuid: () => 0, argv: ["node", "broker", "locked"],
    stdout: { write: value => stdout.push(JSON.parse(value)) },
    stderr: { write: value => stderr.push(JSON.parse(value)) } };
  const injected = {
    "node:fs": fakeFs,
    "node:timers/promises": { setTimeout: async ms => { if (ms === 15000) unhealthy = true; } },
    "./entry.cjs": {
      request: (command, profile) => {
        assert.equal(command, "deploy broker-fixture");
        assert.equal(profile, "deploy");
        return { action: "deploy", id: release.id };
      },
      audit: record => audited.push(JSON.parse(JSON.stringify(record)))
    },
    "./deployment.cjs": deployment,
    "./docker-host.cjs": { createDockerHost: () => host, atomicWrite: (file, value) => { state = JSON.parse(value); } },
    "./gate-image-continuity.cjs": { createImageContinuity: () => ({ prepare() {}, seal() {}, health() {} }) }
  };
  const file = path.resolve(__dirname, "../ops/maintenance/broker.cjs");
  await vm.runInNewContext(readFileSync(file, "utf8"), {
    Buffer, process: proc, __filename: file,
    require: name => Object.hasOwn(injected, name) ? injected[name] : require(name)
  }, { filename: file });
  const receipt = stdout.at(-1);
  assert.equal(proc.exitCode, 1);
  assert.equal(stderr.at(-1).reason, "backend_http_unhealthy");
  assert.equal(receipt.ok, false);
  assert.equal(receipt.generation, 72);
  assert.equal(receipt.target, base.digest);
  assert.equal(receipt.relatorioRollback.motivo, "Falha persistente após a abertura da publicação");
  assert.equal(receipt.relatorioRollback.resultado, "recuperado");
  assert.equal(receipt.relatorioRollback.versaoRestaurada.codigo, baseSha);
  assert.deepEqual(receipt.relatorioRollback, audited.find(record => record.outcome === "automatic_rollback_report").report);
});

test('preflight transmite a transicao completa para a continuidade',async()=>{
 const prepared={loggingTransition:true,proof:'fixture'},out=[],state={id:'fixture'};
 const host={preflight(){return prepared},fence(){return {state:'OPEN',epoch:'2026-10-11T15:46:51.460Z',generation:72}}};
 let read=false,checked=false;
 const fakeFs={readSync(_fd,dest,offset){if(read)return 0;read=true;return dest.write('preflight fixture',offset)},
  readFileSync(file){if(file.endsWith('/deploy.json'))return JSON.stringify({principals:['fixture'],host:{},policy:{}});
   if(file.endsWith('/current.json'))return JSON.stringify(state);if(file.endsWith('/release-approval.pub.pem'))return 'fixture';
   if(file.endsWith('/releases/fixture.json'))return '{}';throw Error('fixture file')},existsSync(){return false}};
 const proc={env:{SUDO_USER:'fixture'},getuid:()=>0,argv:['node','broker','locked'],stdout:{write:s=>out.push(JSON.parse(s))},stderr:{write:s=>{throw Error(s)}}};
 const release={base:{digest:'a'},candidate:{digest:'b'},gates:{}};
 const injected={'node:fs':fakeFs,'node:timers/promises':{setTimeout:async()=>{}},
  './entry.cjs':{request:()=>({action:'preflight',id:'fixture'}),audit(){}},
  './deployment.cjs':{...deployment,approvedRelease:()=>release,createDeployment:()=>({})},
  './docker-host.cjs':{createDockerHost:()=>host,atomicWrite(){}},
  './gate-image-continuity.cjs':{createImageContinuity:()=>({prepare(_current,_release,_id,p){assert.equal(p,prepared);checked=true}})}};
 const file=path.resolve(__dirname,'../ops/maintenance/broker.cjs');
 await vm.runInNewContext(readFileSync(file,'utf8'),{Buffer,process:proc,__filename:file,require:n=>Object.hasOwn(injected,n)?injected[n]:require(n)});
 assert.equal(checked,true);assert.equal(out.at(-1).phase,'preflight_ok');
});
