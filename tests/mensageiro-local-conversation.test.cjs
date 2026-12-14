"use strict";
const test=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"original-local-conversation-"));process.env.DATA_DIR=dir;
const storage=require("../modules/mensageiro/storage"),service=require("../modules/mensageiro/service"),local=require("../modules/mensageiro/atendimento-local");
const {writeGlobalJson}=require("../utils/storage"),{V4Repository}=require("../modules/mensageiro-v4/repository");
writeGlobalJson("usuarios.json",[{id:"ws",ativo:true},{id:"other",ativo:true}]);
let repo=new V4Repository({filePath:path.join(dir,"state.json")}),serial=0;
const C="5511999999999@s.whatsapp.net",P="profile",S="session";
const negocio={nomeEmpresa:"Loja A",catalogo:[{id:"vara",nome:"Vara de Pesca Azul",preco:"R$ 120,00",disponibilidade:"Disponível sob consulta",link:"https://example.com/vara"}],respostas:{pagamento:"Aceitamos somente Pix.",entrega:"Retirada na loja."}};
function config(patch={},w="ws",p=P,s=S){
 storage.setMensageiroCliente(w,{ativo:true,perfis:[{id:p,ativo:true,sessaoId:s,grupos:[]}]});
 return storage.setAtendimentoConfigPerfilCliente(w,p,{ativo:true,faqAtivo:true,fluxosAtivo:true,delaySegundos:0,cooldownMinutos:1,inteligencia:negocio,
   gatilhos:[{id:"manual",categoria:"atendimento",ativo:true,palavrasObrigatorias:["oi"],respostas:[{tipo:"texto",conteudo:"Manual confirmado"}]}],...patch});
}
function sock(){return {sent:[],async sendMessage(jid,payload){this.sent.push({jid,payload});return {key:{id:"SENT"+(++serial),remoteJid:jid,fromMe:true}};}};}
function control(args){return storage.controlarConversaAtendimento({...args,arquivoLegado:path.join(dir,"state.json")});}
async function send(text,socket,patch={}){
 const key={id:"EVENT"+(++serial),remoteJid:C,fromMe:false,...patch.key};
 return service.tratarMensagemPrivadaAtendimento({clienteId:"ws",sessaoId:S,sock:socket,planoLiberado:true,controleConversa:control,
  mensagem:{key,message:{conversation:text}},...patch});
}
function args(action,patch={}){return {workspaceId:"ws",profileId:P,sessionId:S,groupId:C,contactId:C,originalContext:{card:"attendance",sourceJid:C},action,...patch};}
test.after(async()=>{await repo.close();fs.rmSync(dir,{recursive:true,force:true});});

test("biblioteca brasileira interpreta expressões, abreviações e pequenos erros sem fatos inventados",()=>{
 for(const [text,intencao] of [["qto custa","preco"],["vcs aceita pix?","pagamento"],["faz entrega?","entrega"],["qual endereco?","localizacao"],["tem descoonto?","desconto"],["obg","agradecimento"],["bomdia","saudacao"],["falar com uma pessoa","humano"]])a.equal(local.interpretar(text).intencao,intencao,text);
 const produto=local.responderLocal("preço da Vara de Pesca Azul",negocio);a.match(produto.respostas[0].conteudo,/120,00/);a.equal(produto.produtoId,"vara");
 a.match(local.responderLocal("e a disponibilidade?",negocio,produto).respostas[0].conteudo,/sob consulta/);
 a.equal(local.responderLocal("tem desconto?",negocio).humano,true);
 a.notEqual(local.responderLocal("qual valor?",{nomeEmpresa:"Outra"}).humano,true);
 a.doesNotMatch(local.responderLocal("qual valor?",{}).respostas[0].conteudo,/R\$/);
});

test("manual, fluxo e inteligente têm prioridade única e ativação independente",async()=>{
 config();let s=sock();await send("oi",s);a.equal(s.sent.length,1);a.equal(s.sent[0].payload.text,"Manual confirmado");
 config({ativo:false,fluxosAtivo:false});s=sock();await send("qto custa a vara de pesca azul",s,{key:{remoteJid:"5511999999998@s.whatsapp.net"}});a.equal(s.sent.length,1);a.match(s.sent[0].payload.text,/120,00/);
 config({ativo:true,faqAtivo:false,fluxosAtivo:false});s=sock();await send("o que vocês vendem?",s);a.equal(s.sent.length,0);
 await send("oi",s,{key:{remoteJid:"5511999999997@s.whatsapp.net"}});a.equal(s.sent.length,1);
 config({ativo:false,faqAtivo:false,fluxosAtivo:false});s=sock();await send("oi",s);a.equal(s.sent.length,0);
});

test("fluxo original mantém pergunta, contexto, imagem e espera pela próxima resposta",async()=>{
 config({ativo:false,faqAtivo:false,gatilhos:[{id:"fluxo",categoria:"fluxos",ativo:true,palavrasObrigatorias:["orcamento"],respostas:[
  {tipo:"texto",conteudo:"Qual é seu nome?",aguardarResposta:true},{tipo:"imagemUrl",conteudo:"https://example.com/foto.jpg"},{tipo:"texto",conteudo:"Obrigado, {resposta}!"}]}]});
 const s=sock(),contact="5511999999996@s.whatsapp.net";await send("orcamento",s,{key:{remoteJid:contact}});a.equal(s.sent.length,1);a.match(s.sent[0].payload.text,/nome/);
 await send("Maria",s,{key:{remoteJid:contact}});a.equal(s.sent.length,3);a.equal(s.sent[1].payload.image.url,"https://example.com/foto.jpg");a.equal(s.sent[2].payload.text,"Obrigado, Maria!");
});

test("intervenção humana cancela pendência, não confunde automação e persiste após reinício",async()=>{
 config({delaySegundos:0.08,humano:{inatividadeMinutos:0}});const s=sock(),contact="5511999999995@s.whatsapp.net";
 const pending=send("oi",s,{key:{remoteJid:contact}});
 for(let i=0;i<20;i++){const row=await control(args("get",{groupId:contact,contactId:contact}));if(row.turn)break;await new Promise(r=>setTimeout(r,2));}
 await service.observarSaidaHumanaAtendimento({clienteId:"ws",sessaoId:S,sock:s,tipo:"notify",mensagem:{key:{id:"HUMAN1",remoteJid:contact,fromMe:true}},isAutomated:async()=>false,controleConversa:control});
 await pending;a.equal(s.sent.length,0);a.equal((await control(args("get",{groupId:contact,contactId:contact}))).humanPaused,true);
 await repo.close();repo=new V4Repository({filePath:path.join(dir,"state.json")});
 await send("oi",s,{key:{remoteJid:contact}});a.equal(s.sent.length,0);
 await service.controlarHumanoAtendimento({clienteId:"ws",perfilId:P,contatoId:contact,pausado:false,controleConversa:control});
 await service.observarSaidaHumanaAtendimento({clienteId:"ws",sessaoId:S,sock:s,tipo:"notify",mensagem:{key:{id:"AUTO1",remoteJid:contact,fromMe:true}},isAutomated:async()=>true,controleConversa:control});
 await send("oi",s,{key:{remoteJid:contact}});a.equal(s.sent.length,1);
});

test("contexto comercial e pausa não atravessam workspace, perfil ou sessão; eventos não duplicam",async()=>{
 config({delaySegundos:0});config({delaySegundos:0,inteligencia:{nomeEmpresa:"Outra Loja"}},"other","other-profile","other-session");
 const s=sock(),contact="5511999999994@s.whatsapp.net",id="DEDUPLICATED";
 await Promise.all([send("oi",s,{key:{remoteJid:contact,id}}),send("oi",s,{key:{remoteJid:contact,id}})]);a.equal(s.sent.length,1);
 await control(args("human",{groupId:contact,contactId:contact,paused:true,minutes:0}));
 const other={workspaceId:"other",profileId:"other-profile",sessionId:"other-session",groupId:contact,contactId:contact,action:"get"};
 a.deepEqual(await control(other),{});
 await a.rejects(()=>control({...other,profileId:P}));await a.rejects(()=>control({...args("get"),sessionId:"other-session"}));
});


test("FAQ interpreta pergunta equivalente, dados desconhecidos pedem humano e o contexto não troca de produto",async()=>{
 const faq={id:"pagar",categoria:"faq",ativo:true,palavrasObrigatorias:["formas de pagamento"],respostas:[{tipo:"texto",conteudo:"Somente débito na loja."}]};
 a.equal(local.encontrarFaqLocal("vcs aceita pix?",[faq]).id,"pagar");
 const contexto=local.responderLocal("preço da vara de pesca azul",negocio);
 const outro=local.responderLocal("qual preço do Nintendo?",negocio,contexto);
 a.doesNotMatch(outro.respostas[0].conteudo,/120,00/);
 config({ativo:false,fluxosAtivo:false,gatilhos:[faq]});const s=sock(),contact="5511999999993@s.whatsapp.net";
 await send("vcs aceita pix?",s,{key:{remoteJid:contact}});a.equal(s.sent[0].payload.text,"Somente débito na loja.");
 const unknown="5511999999992@s.whatsapp.net";await send("tem desconto?",s,{key:{remoteJid:unknown}});
 a.equal((await control(args("get",{groupId:unknown,contactId:unknown}))).humanPaused,true);
 const antes=s.sent.length;await send("bom dia",s,{key:{remoteJid:unknown}});a.equal(s.sent.length,antes);
});

test("pausa humana tardia após elegibilidade cancela antes do transporte e libera a reserva",async()=>{
 const official=require("../modules/manual-v2/manual-universal-credit"),{Credits}=require("../modules/mensageiro-v4/credits"),crypto=require("node:crypto");
 const before={...official};config({delaySegundos:0});const contact="5511999999991@s.whatsapp.net";
 const row=await control(args("begin",{groupId:contact,contactId:contact,messageId:"LATEHUMAN"}));
 let calls=0,released=0,physical=0;
 official.reservarCreditoManualUniversal=async()=>({ok:true,duplicate:false});
 official.liberarCreditoManualUniversal=async()=>{released++;return {ok:true};};
 const x={workspaceId:"ws",profileId:P,sessionId:S,groupId:contact,originalContext:{card:"attendance",sourceJid:contact}};
 const credits=new Credits({repository:repo,getPool:()=>null,scope:{targets:[]},origin:"mensageiro_original",authorizeOriginal:x=>repo.call("authorize_original",x),
  allowed:async()=>{if(++calls===3)await control(args("human",{groupId:contact,contactId:contact,paused:true,minutes:0}));return true;},makeMessageId:()=>"FIXTURELATE1234"});
 try {
  await a.rejects(()=>credits.send({...x,parentKey:"original:"+crypto.createHash("sha256").update("late-human").digest("hex"),slot:1,content:{text:"fixture"},
   revalidate:async()=>{if(!(await control(args("check",{groupId:contact,contactId:contact,turn:row.turn}))).allowed)throw Error("human_paused");},transport:async()=>{physical++;return {key:{id:"FIXTURELATE1234"}};}}),/human_paused/);
  a.equal(physical,0);a.equal(released,1);
 } finally {Object.assign(official,before);}
});

test("controles existentes de contatos mantêm isolamento e assumem/liberam somente o perfil selecionado",async()=>{
 const express=require("express"),routes=require("../modules/mensageiro/routes");config({delaySegundos:0});
 const app=express();app.use(express.json());app.use("/mensageiro",routes({getClienteId:req=>req.headers["x-fixture-workspace"]||"ws",usuarioTemRecurso:()=>true,
  ...storage,sessaoPertenceAoCliente:()=>true,
  listarConversasAtendimento:(w,p,s)=>control({workspaceId:w,profileId:p,sessionId:s,action:"list"}),
  controlarHumanoAtendimento:x=>service.controlarHumanoAtendimento({...x,controleConversa:control})}));
 const server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));
 const root=`http://127.0.0.1:${server.address().port}/mensageiro/perfis/${P}/contatos`,contact="5511999999990@s.whatsapp.net";
 try {
  let r=await fetch(root,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({acao:"assumir",contatoId:contact})});a.equal(r.status,200);
  r=await fetch(root);let data=await r.json();a.equal(data.conversas.find(x=>x.contactId===contact).humanPaused,true);
  r=await fetch(root,{method:"POST",headers:{"content-type":"application/json","x-fixture-workspace":"other"},body:JSON.stringify({acao:"liberar",contatoId:contact})});a.equal(r.status,404);
  r=await fetch(root,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({acao:"liberar",contatoId:contact})});a.equal(r.status,200);
  r=await fetch(root);data=await r.json();a.equal(data.conversas.find(x=>x.contactId===contact).humanPaused,false);
 } finally {await new Promise(r=>server.close(r));}
});


test("Manual isolado não cria gatilhos novos nem respostas inteligentes",async()=>{
 config({ativo:true,faqAtivo:false,fluxosAtivo:false,delaySegundos:0});
 const s=sock(),contact="5511999999989@s.whatsapp.net";
 await send("humano",s,{key:{remoteJid:contact}});
 a.equal(s.sent.length,0,"somente palavras cadastradas respondem no modo Manual isolado");
 a.notEqual((await control(args("get",{groupId:contact,contactId:contact}))).humanPaused,true);
 await send("oi",s,{key:{remoteJid:contact}});a.equal(s.sent[0].payload.text,"Manual confirmado");
});

test("busca comercial mantém prioridade manual, contexto e escopo",async()=>{
 const comercial=require("../modules/mensageiro/comercial-local"),original=comercial.buscarOfertas,visitas=[];
 comercial.buscarOfertas=(w)=>{visitas.push(w);return [{titulo:"Smart TV Samsung 55 polegadas",precoAtual:1800,urlProduto:"https://example.com/tv"}];};
 try {
  config({inteligencia:{},delaySegundos:0});const s=sock(),contact="5511999999871@s.whatsapp.net";
  await send("oi",s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});a.equal(s.sent[0].payload.text,"Manual confirmado");a.equal(visitas.length,0);
  await send("Tem promoção?",s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});a.match(s.sent.at(-1).payload.text,/produto/i);
  await send("quero televisão samsung 55",s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});a.match(s.sent.at(-1).payload.text,/Samsung/);a.deepEqual(visitas,["ws"]);
  await send("quero um atendente",s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});a.equal((await control(args("get",{groupId:contact,contactId:contact}))).humanPaused,true);
 } finally {comercial.buscarOfertas=original;}
});

test("buscas reformuladas continuam respondendo durante cooldown",async()=>{
 const comercial=require("../modules/mensageiro/comercial-local"),original=comercial.buscarOfertas;
 comercial.buscarOfertas=()=>[];
 try{
  config({inteligencia:{},delaySegundos:0});const s=sock(),contact="5511999999869@s.whatsapp.net";
  for(const texto of ["Sobre oferta","Barra Camping","Achei uma barraca","Qualquer barraca"])
   await send(texto,s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});
  a.equal(s.sent.length,4);a.notEqual(s.sent[1].payload.text,s.sent[2].payload.text);a.notEqual(s.sent[2].payload.text,s.sent[3].payload.text);
  const ctx=await control(args("get",{groupId:contact,contactId:contact}));a.equal(ctx.pendencia.tipo,"busca_comercial");a.deepEqual(ctx.pendencia.termos,["barraca"]);
 }finally{comercial.buscarOfertas=original;}
});

test("doze turnos novos continuam enquanto duplicatas rápidas são bloqueadas",async()=>{
 const comercial=require("../modules/mensageiro/comercial-local"),original=comercial.buscarOfertas;
 comercial.buscarOfertas=()=>[];
 try{
  config({inteligencia:{},delaySegundos:0});const s=sock(),contact="5511999999868@s.whatsapp.net";
  const textos=["quero lanterna","qualquer lanterna","busco barraca","quero barraca","busco fogao","qualquer fogao","preciso vara","quero vara","busco televisao","qualquer televisao","busco geladeira","quero geladeira"];
  for(const texto of textos)await send(texto,s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});
  a.equal(s.sent.length,12);await send(textos.at(-1),s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});a.equal(s.sent.length,12);
  await send(textos.at(-2),s,{key:{remoteJid:contact},getIntegracaoCliente:()=>({})});a.equal(s.sent.length,12);
  const ctx=await control(args("get",{groupId:contact,contactId:contact}));a.ok(ctx.recentLocalInputs.length<=8);
 }finally{comercial.buscarOfertas=original;}
});

test("G76 | pergunta anterior, Oferta e vara são entradas distintas, com um envio por ID e somente no privado",async()=>{
 const comercial=require("../modules/mensageiro/comercial-local"),original=comercial.buscarOfertas;
 const s=sock(),contact="5511999999812@s.whatsapp.net";
 config({inteligencia:{},delaySegundos:0});
 comercial.buscarOfertas=async(w)=>{a.equal(w,"ws");return [{titulo:"Vara Molinete Saint Snook",precoAtual:602.89,urlProduto:"https://meli.la/fixture76",imagemPrivada:"https://http2.mlstatic.com/fixture.jpg"}];};
 try{
  for(const [id,texto] of [["a","?"],["b","Oferta"],["c","Vara de molinete"],["c","Vara de molinete"]])
    await send(texto,s,{key:{remoteJid:contact,id},getIntegracaoCliente:()=>({})});
  a.ok(s.sent.every(x=>x.jid===contact));
  a.equal(s.sent.filter(x=>/Qual produto/i.test(x.payload.text)).length,1);
  const imagens=s.sent.filter(x=>x.payload.image);a.equal(imagens.length,1);
  a.match(imagens[0].payload.caption,/602,89/);a.equal(s.sent.filter(x=>x.payload.caption?.includes("fixture76")).length,1);
 }finally{comercial.buscarOfertas=original;}
});
