"use strict";
const test=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"context-continuity-"));process.env.DATA_DIR=dir;
const local=require("../modules/mensageiro/atendimento-local"),storage=require("../modules/mensageiro/storage"),service=require("../modules/mensageiro/service"),{writeGlobalJson}=require("../utils/storage");
const config={nomeEmpresa:"Loja Azul",catalogo:[{id:"azul",nome:"Vara Azul",preco:"R$ 100,00",link:"https://example.com/azul"},{id:"verde",nome:"Vara Verde",preco:"R$ 200,00"}],respostas:{pagamento:"Somente Pix."}};
writeGlobalJson("usuarios.json",[{id:"ws",ativo:true},{id:"other",ativo:true}]);
let serial=0;const C="5511999999999@s.whatsapp.net",P="p",S="s",sent=[];
storage.setMensageiroCliente("ws",{ativo:true,perfis:[{id:P,ativo:true,sessaoId:S,grupos:[]}]});
storage.setAtendimentoConfigPerfilCliente("ws",P,{ativo:true,faqAtivo:true,delaySegundos:0,cooldownMinutos:1,inteligencia:config,gatilhos:[{id:"manual",categoria:"atendimento",palavrasObrigatorias:["oi"],respostas:[{tipo:"texto",conteudo:"Manual homologado"}]}]});
const control=x=>storage.controlarConversaAtendimento({...x,estadoLegado:{}}),sock={async sendMessage(jid,payload){sent.push(payload);return {key:{id:"REPLY"+(++serial)}}}};
const args=action=>({workspaceId:"ws",profileId:P,sessionId:S,contactId:C,groupId:C,action});
const send=text=>service.tratarMensagemPrivadaAtendimento({clienteId:"ws",sessaoId:S,sock,planoLiberado:true,controleConversa:control,mensagem:{key:{id:"EVENT"+(++serial),remoteJid:C,fromMe:false},message:{conversation:text}}});
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test("pergunta incompleta mantém intenção até resposta por nome, erro pequeno ou número",()=>{
 const q=local.responderLocal("qto custa?",config);a.equal(q.pendencia.intencao,"preco");a.notEqual(q.humano,true);
 const greeting=local.responderLocal("boa tarde",config,q);a.equal(greeting.pendencia.intencao,"preco");
 const named=local.responderLocal("a azlu",config,greeting);a.match(named.respostas[0].conteudo,/100,00/);a.equal(named.pendencia,null);a.equal(named.produtoId,"azul");
 const numbered=local.responderLocal("2",config,q);a.match(numbered.respostas[0].conteudo,/200,00/);a.equal(numbered.produtoId,"verde");
 const unknown=local.responderLocal("Nintendo",config,q);a.notEqual(unknown.humano,true);a.ok(unknown.pendencia);a.doesNotMatch(unknown.respostas[0].conteudo,/100,00|200,00/);
 const finished=local.responderLocal("Vara Verde",config,unknown);a.match(finished.respostas[0].conteudo,/200,00/);
});
test("dúvida vaga pede assunto; resposta curta é interpretada sem inventar fatos",()=>{
 const q=local.responderLocal("queria uma informação",config);a.equal(q.pendencia.tipo,"assunto");a.notEqual(q.humano,true);
 const answer=local.responderLocal("pagamento",config,q);a.equal(answer.respostas[0].conteudo,"Somente Pix.");a.equal(answer.pendencia,null);
 a.equal(local.responderLocal("tem desconto?",config).humano,true);
 const prior=local.responderLocal("preço Vara Azul",config),other=local.responderLocal("qual preço Nintendo?",config,prior);a.doesNotMatch(other.respostas[0].conteudo,/100,00/);a.equal(other.produtoId,"");
});
test("FAQ cadastrada aproveita produto esclarecido e não atravessa configuração",()=>{
 const faq={id:"faq",ativo:true,categoria:"faq",palavrasObrigatorias:["preço Vara Azul"],respostas:[{tipo:"texto",conteudo:"Preço específico confirmado"}]};
 const q=local.responderLocal("qual valor?",config);a.equal(local.encontrarFaqLocal("a azul",[faq],q,config)?.id,"faq");a.equal(local.encontrarFaqLocal("1",[faq],q,config)?.id,"faq");
 a.equal(local.encontrarFaqLocal("a verde",[faq],q,config),null);
 const own={catalogo:[{id:"other",nome:"Camiseta",preco:"R$ 80,00"}]};const r=local.responderLocal("Vara Azul",own,q);a.doesNotMatch(r.respostas[0].conteudo,/100,00/);
});
test("controlador original persiste esclarecimento, conclui e conserva prioridade manual/humana",async()=>{
 await send("qto custa?");let row=await control(args("get"));a.equal(row.pendencia.intencao,"preco");
 await send("a azul");a.match(sent.at(-1).text,/100,00/);row=await control(args("get"));a.equal(row.pendencia,null);a.equal(row.produtoId,"azul");
 await send("e o link?");a.match(sent.at(-1).text,/example.com\/azul/);
 await send("qual valor Nintendo?");await send("oi");a.equal(sent.at(-1).text,"Manual homologado");a.equal((await control(args("get"))).pendencia,null);
 await send("qual disponibilidade Nintendo?");a.ok((await control(args("get"))).pendencia);await service.controlarHumanoAtendimento({clienteId:"ws",perfilId:P,contatoId:C,pausado:true,controleConversa:control});const n=sent.length;await send("Vara Verde");a.equal(sent.length,n);a.equal((await control(args("get"))).pendencia,null);
});
