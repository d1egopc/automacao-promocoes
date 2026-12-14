"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createDeployment, requireOk } = require("../ops/maintenance/deployment.cjs");

const epoch = "2026-10-11T15:46:51.460Z";
const baseSha = "a".repeat(40), sourceSha = "b".repeat(40);
const artifact = letter => {
  const image = "sha256:" + letter.repeat(64);
  return { digest: image, imageId: image, ref: image };
};
const base = artifact("a"), candidate = artifact("b");
const release = { id: "auto-teste", baseSha, sourceSha, base, candidate };
const qualification = { epoch, sourceSha: baseSha, image: base.imageId,
  rejectedSourceSha: sourceSha, rejectedImage: candidate.imageId, validationSha256: "c".repeat(64) };

function fixture({ failures = [], qualified = true, badFallback = false, failStartup = false, continuity = null, preflightFails = false, initial = null } = {}) {
  let op = initial, image = base, probe = 0, clock = 0;
  let fence = { ok: true, state: "OPEN", epoch, generation: 70, claimed: 0, sendStarted: 0 };
  const switches = [], audit = [];
  const host = {
    preflight: () => { if(preflightFails) throw Error("preflight_failed"); return { baseline: {}, originalOverride: "base", candidateOverride: "candidate" }; },
    recoveryPreflight: () => {
      assert.ok([base, candidate].includes(image));
      if (probe > 1) assert.equal(image, candidate);
    },
    health(target) {
      assert.equal(image, target);
      requireOk(target === candidate ? !failStartup && !failures.includes(probe) : !badFallback,
        "backend_http_unhealthy");
    },
    fence(action, input) {
      if (action === "drain") {
        assert.equal(fence.state, "OPEN");
        assert.equal(fence.generation, input.generation);
        fence = { ...fence, state: "DRAINING", owner: "maintenance:" + input.id, generation: fence.generation + 1 };
      }
      if (action === "confirm") fence = { ...fence, state: "DRAINED" };
      if (action === "release") {
        assert.equal(fence.state, "DRAINED");
        fence = { ...fence, state: "OPEN" };
      }
      return fence;
    },
    switchImage(operation, target) {
      assert.equal(fence.state, "DRAINED");
      assert.equal(operation.generation, fence.generation);
      switches.push(target.digest);
      image = target;
    }
  };
  const journal = { read: () => op, write: value => { op = value; } };
  const controller = createDeployment({
    host, journal, continuity, audit: event => audit.push(event), wait: async () => { clock += 2500; },
    observationWait: async () => { probe++; clock += 15000; }, healthAttempts: 2, now: () => clock,
    automaticRollbackTargets: qualified ? [qualification] : []
  });
  return { controller, switches, audit, journal, fence: () => fence };
}

test("publicação saudável confirma geração e tolera timeout isolado", async () => {
  const f = fixture({ failures: [1, 6] });
  const result = await f.controller.publish(release);
  assert.equal(result.phase, "open");
  assert.equal(result.generation, 71);
  assert.equal(result.sourceSha, sourceSha);
  assert.deepEqual(f.switches, [candidate.digest]);
  assert.equal(f.audit.some(event => event.report), false);
});

test("HTTP indisponível após OPEN aciona troca, valida recuperação e gera recibo em português", async () => {
  const f = fixture({ failures: [2, 3] });
  await assert.rejects(f.controller.publish(release), error => {
    const report = error.rollbackReport;
    assert.equal(report.erroObservado.codigo, "backend_http_unhealthy");
    assert.equal(report.resultado, "recuperado");
    assert.equal(report.versaoRejeitada.imagem, candidate.digest);
    assert.equal(report.versaoRestaurada.imagem, base.digest);
    assert.equal(report.versaoRestaurada.geracao, 72);
    assert.equal(report.causaRaiz, "em investigação");
    assert.deepEqual(f.audit.find(event => event.report).report, report);
    return true;
  });
  assert.equal(f.fence().state, "OPEN");
  assert.equal(f.controller.status("current").sourceSha, baseSha);
  assert.deepEqual(f.switches, [candidate.digest, base.digest]);
  const diag=f.journal.read().gateDiagnostics;
  assert.equal(diag.recoveryEligible,true);assert.equal(diag.rollbackDecision,"recuperacao_tentada");
  assert.ok(diag.entries.some(e=>e.gate==="saude_backend"&&e.encontrado==="backend_http_unhealthy"));
});

test("sem alvo qualificado, reporta indisponibilidade sem tentar troca", async () => {
  const f = fixture({ qualified: false, failures: [1, 2] });
  await assert.rejects(f.controller.publish(release), error => {
    assert.equal(error.rollbackReport.erroRecuperacao.codigo, "rollback_target_not_qualified");
    assert.equal(error.rollbackReport.versaoRestaurada, null);
    return true;
  });
  assert.deepEqual(f.switches, [candidate.digest]);
  assert.equal(f.fence().generation, 71);
});

test("falha do destino mantém fence fechado e impede retorno em ciclo", async () => {
  const f = fixture({ failures: [1, 2], badFallback: true });
  await assert.rejects(f.controller.publish(release), error => {
    assert.equal(error.rollbackReport.versaoRestaurada, null);
    assert.equal(error.maintenanceRecovery.phase, "rollback_pending");
    return true;
  });
  assert.equal(f.fence().state, "DRAINED");
  assert.deepEqual(f.switches, [candidate.digest, base.digest]);
});

test("preserva a recuperação existente antes de OPEN mesmo sem destino pós-publicação cadastrado", async () => {
  const f = fixture({ failStartup: true, qualified: false });
  await assert.rejects(f.controller.publish(release), error => {
    assert.equal(error.rollbackReport.resultado, "recuperado");
    assert.equal(error.rollbackReport.versaoRestaurada.geracao, 71);
    return true;
  });
  assert.deepEqual(f.switches, [candidate.digest, base.digest]);
});


test("falha p�s-abertura registra gate sem acionar rollback n�o eleg�vel", async () => {
 let calls=0;
 const record={gate:"docker_ps",esperado:"exit_0",encontrado:"exit_1",duracaoMs:3,resultado:"falha",motivo:"gate_host_failed"};
 const continuity={prepare:()=>null,seal:()=>({}),health:()=>{if(++calls===3){const e=Error("private");e.maintenanceReason="gate_host_failed";throw e;}},takeGateObservations:()=>[record]};
 const f=fixture({continuity});
 await assert.rejects(f.controller.publish(release),e=>e.maintenanceReason==="gate_host_failed");
 assert.deepEqual(f.switches,[candidate.digest]);assert.equal(f.journal.read().phase,"open");
 assert.equal(f.journal.read().gateDiagnostics.recoveryEligible,false);
 assert.equal(f.journal.read().gateDiagnostics.rollbackDecision,"motivo_fora_dos_gatilhos");
 assert.deepEqual(f.journal.read().gateDiagnostics.entries.find(x=>x.gate==="docker_ps"),record);
 assert.ok(f.journal.read().gateDiagnostics.entries.some(x=>x.gate==="saude_backend"&&x.resultado==="aprovado"));
});


test("preflight falho n�o atribui diagn�stico � opera��o anterior", async () => {
 const old={id:"previous",phase:"open",generation:70,marker:"preservado"};
 const continuity={takeGateObservations:()=>[{gate:"docker_ps"}]};
 const f=fixture({continuity,preflightFails:true,initial:old});
 await assert.rejects(f.controller.publish(release),/preflight_failed/);
 assert.deepEqual(f.journal.read(),old);
});
