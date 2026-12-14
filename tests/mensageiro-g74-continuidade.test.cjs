"use strict";
const {test}=require('node:test'),a=require('node:assert/strict'),c=require('../modules/mensageiro/comercial-local');
const context={pendencia:{tipo:'busca_comercial',termos:['barra','camping'],max:null,tentativas:1}};
test('retoma busca sem tratar palavras de diálogo como produto',()=>{
 a.deepEqual(c.analisar('Achei uma barraca',context).termos,['barraca']);
 a.deepEqual(c.analisar('Qualquer barraca',context).termos,['barraca']);
});
test('mensagens distintas recebem continuidade em vez da mesma resposta suprimida',()=>{
 const x=c.criarResposta({texto:'Barra Camping',itens:[]});
 const y=c.criarResposta({texto:'Achei uma barraca',contexto:x,itens:[]});
 const z=c.criarResposta({texto:'Qualquer barraca',contexto:y,itens:[]});
 a.notEqual(x.respostas[0].conteudo,y.respostas[0].conteudo);
 a.notEqual(y.respostas[0].conteudo,z.respostas[0].conteudo);
});
test('palavra truncada exige outra característica exata',()=>{
 const item={titulo:'Barraca Camping',precoAtual:100,urlProduto:'https://example.com'};
 a.equal(c.selecionar({texto:'barra camping',itens:[item]}).resultados.length,1);
 a.equal(c.selecionar({texto:'barra pesca',itens:[item]}).resultados.length,0);
 a.equal(c.selecionar({texto:'barra',itens:[item]}).resultados.length,0);
});
