"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const local=require("../modules/mensageiro/atendimento-local.js");
function saida(x){return x.respostas.map(r=>r.conteudo).join(" ");}
test("busca sem catálogo não encaminha prematuramente e preserva intenção",()=>{
  const r=local.responderLocal("Tem promoção?",{});
  assert.notEqual(r.humano,true);
  assert.match(saida(r),/produto|procur/i);
  assert.ok(r.pendencia);
});
test("solicitação explícita de humano permanece prioritária",()=>{
  const r=local.responderLocal("quero falar com um atendente",{});
  assert.equal(r.humano,true);
});
test("não inventa preço ou link para produto desconhecido",()=>{
  const r=local.responderLocal("quanto custa uma televisão?",{});
  assert.doesNotMatch(saida(r),/R\$\s*\d|https?:\/\//);
  assert.notEqual(r.humano,true);
});
test("mantém o produto entre turnos sem inventar oferta",()=>{
  let r=local.responderLocal("Tem promoção?",{});
  r=local.responderLocal("Uma televisão",{},r);
  assert.match(saida(r),/preferência|preço/i);
  assert.match(r.pendencia.produto,/televisão/i);
  r=local.responderLocal("55 polegadas até 2 mil",{},r);
  assert.notEqual(r.humano,true);
  assert.doesNotMatch(saida(r),/R\$\s*\d|https?:\/\//);
});

