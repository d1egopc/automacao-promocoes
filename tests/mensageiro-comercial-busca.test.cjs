"use strict";
const {test}=require("node:test"),a=require("node:assert/strict");
const l=require("../modules/mensageiro/atendimento-local"),c=require("../modules/mensageiro/comercial-local");
const now=Date.now(),offer=(x={})=>({clienteId:"a",produtoId:"P",marketplace:"m",identidadeProdutoVerificada:{id:"P",marketplace:"m"},capturadoEm:new Date(now-1000).toISOString(),titulo:"Smart TV Samsung 55 polegadas",precoAtual:1899,urlAfiliada:"https://example.com/a",prova:"a",...x});
function get(rows){return c.buscarAchados("a",()=>({}),{fs:{statSync:()=>({size:100,isFile:()=>true})},storage:{getClienteJsonPath:()=>"x"},achados:{ARQUIVO_ACHADOS:"x",listarAchados:(w,{resolverLinkProduto})=>rows.filter(x=>x.clienteId===w).map(x=>({...x,urlProduto:resolverLinkProduto(x)?.urlAfiliada||""}))},listas:{linkAfiliadoAchado:(o,w)=>o.prova===w?{urlAfiliada:o.urlAfiliada}:null},frescor:({oferta},{agoraMs})=>({expirada:agoraMs-Date.parse(oferta.capturadoEm)>600000,origemComercialCampo:"capturadoEm"})});}
test("busca e refina produto sem inventar cupom",()=>{let r=l.responderLocal("Tem promoção?",{});r=c.criarResposta({texto:"uma televisão",contexto:r,itens:[]});r=c.criarResposta({texto:"55 polegadas até 2 mil",contexto:r,itens:get([offer()])});a.match(r.respostas[0].conteudo,/Samsung/);a.equal(r.pendencia.max,2000);a.doesNotMatch(r.respostas[0].conteudo,/cupom/i);});
test("confirma vínculo, identidade e prazo",()=>{a.equal(get([offer({clienteId:"b",prova:"b"}),offer({prova:"b"}),offer({identidadeProdutoVerificada:null}),offer({capturadoEm:new Date(now-700000).toISOString()}),offer({capturadoEm:new Date(now+100000).toISOString()})]).length,0);});
test("limita preço e reconhece mudança de assunto e humano",()=>{let it=get([offer()]);a.match(c.criarResposta({texto:"televisão Samsung até 1 mil",itens:it}).respostas[0].conteudo,/não encontrei/);const p={pendencia:{tipo:"busca_comercial",termos:["televisao"],max:2000}};a.equal(c.analisar("quero falar com um atendente",p),null);a.deepEqual(c.analisar("quero uma lanterna",p).termos,["lanterna"]);});
test("erro de digitação encontra oferta",()=>{a.match(c.criarResposta({texto:"quero televissao Samsung",itens:get([offer()])}).respostas[0].conteudo,/Samsung/);});
test("revalida o estado e o preço no Engine no escopo correto",async()=>{
 const xs=[{id:"1",precoAtual:100},{id:"2",precoAtual:200},{id:"3",precoAtual:300}];let received;
 const got=await c.confirmarOfertas("a",xs,{query:async(sql,params)=>{received={sql,params};return {ok:true,resultado:{rows:[{id:"1",preco:"100.00",capturado_em:new Date().toISOString()},{id:"2",preco:"199.00",capturado_em:new Date().toISOString()}]}};}});
 a.deepEqual(got,[{...xs[0],cupomConfirmado:""}]);a.deepEqual(received.params,[["1","2","3"],"a"]);a.match(received.sql,/j\.cliente_id=\$2/);a.match(received.sql,/o\.status IN/);
 await a.rejects(()=>c.confirmarOfertas("a",xs,{query:async()=>({ok:false})}),/indisponivel/);
});
test("interpreta orçamento brasileiro sem confundir centavos e milhares",()=>{
 a.equal(c.analisar("quero televisão até R$ 2.000,00").max,2000);
 a.equal(c.analisar("quero televisão até 1,5 mil").max,1500);
});
test("produto direto não obriga menu e pergunta não comercial não vira busca",()=>{
 a.match(c.criarResposta({texto:"televisão samsung",itens:get([offer()])}).respostas[0].conteudo,/Samsung/);
 a.equal(c.analisar("onde está meu pedido?"),null);
});
test("saudação com pedido consulta sem menu",()=>{
 a.match(c.criarResposta({texto:"oi quero televisão samsung",itens:get([offer()])}).respostas[0].conteudo,/Samsung/);
 a.equal(c.analisar("oi tudo bem"),null);
});
test("cupom só aparece com validade e prova consistentes",async()=>{
 const x={id:"1",titulo:"Lanterna Led",urlProduto:"https://example.com/x",precoAtual:100,cupom:"PROMO10"};
 const row={id:"1",preco:100,capturado_em:new Date().toISOString(),cupom:"PROMO10",cupom_fila:"PROMO10",cupom_expira_em:new Date(Date.now()+60000).toISOString()};
 const q=async()=>({ok:true,resultado:{rows:[row]}});let out=await c.confirmarOfertas("a",[x],{query:q});a.equal(out[0].cupomConfirmado,"PROMO10");a.match(c.criarResposta({texto:"quero lanterna led",itens:out}).respostas[0].conteudo,/Cupom: PROMO10/);
 row.cupom_expira_em=new Date(Date.now()-1000).toISOString();out=await c.confirmarOfertas("a",[x],{query:q});a.equal(out[0].cupomConfirmado,"");
});
