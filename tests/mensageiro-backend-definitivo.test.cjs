"use strict";
// The restored Mensageiro is the only active engine. Keep the critical gate,
// exercising its real routes, isolated workspaces, triggers and financial path.
const test=require("node:test"), assert=require("node:assert/strict"), {spawnSync}=require("node:child_process"), fs=require("node:fs"),path=require("node:path");
const files=["mensageiro-original-credit-identity.test.cjs","mensageiro-original-credits.test.cjs","mensageiro-original-outbox.test.cjs","mensageiro-original-pv-imagem.test.cjs","mensageiro-adapter-transport-isolation.test.cjs","mensageiro-v4-historico.test.cjs","mensageiro-original-grupo-escopo.test.cjs","mensageiro-grupo-envio.test.cjs","mensageiro-bot-comandos.test.cjs","mensageiro-programacoes.test.cjs","mensageiro-atendimento-perfil-pv.test.cjs","mensageiro-multiperfil-isolamento.test.cjs"];
test("motor original: financeiro, perfis, grupos, atendimento e programacoes",()=>{
 const env={...process.env}; delete env.NODE_TEST_CONTEXT;
 const run=spawnSync(process.execPath,["--test","--test-reporter=tap",...files.map(f=>path.join(__dirname,f))],{encoding:"utf8",env,timeout:120000,maxBuffer:4*1024*1024});
 assert.equal(run.status,0,`${run.error?.message||""}\n${(run.stdout||"").slice(-12000)}\n${(run.stderr||"").slice(-3000)}`);
 assert.match(run.stdout,/^# tests [1-9]\d*/m); assert.match(run.stdout,/^# skipped 0$/m);
});
test("listener e scheduler existentes usam somente o motor original",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../index.js"),"utf8");
 assert.match(source,/if \(false\) app\.use\("\/mensageiro-v4"/);
 assert.equal((source.match(/dispatchMensageiroV3Ingress\s*\(/g)||[]).length,1,"dispatch V3/V4 nao deve ser chamado");
 assert.equal((source.match(/mensageiro\.iniciarSchedulerProgramacoesMensageiro\s*\(/g)||[]).length,1);
 assert.match(source,/tratarMensagemGrupoComando\(\{/);assert.match(source,/tratarMensagemPrivadaAtendimento\(\{/);
 assert.match(source,/exigirTransporteAutorizado:\s*true/);assert.match(source,/mensageiroOriginalCredits\.observe\(/);
});
