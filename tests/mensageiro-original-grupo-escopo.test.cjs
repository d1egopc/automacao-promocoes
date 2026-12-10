"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const data=fs.mkdtempSync(path.join(os.tmpdir(),"mensageiro-original-grupo-"));
process.env.DATA_DIR=data;
const storage=require("../modules/mensageiro/storage");
const service=require("../modules/mensageiro/service");
test.after(()=>fs.rmSync(data,{recursive:true,force:true}));

test("eventos respeitam workspace, sessão, perfil e grupo, sem adotar perfil ambíguo",async()=>{
  const group="teste@g.us",participant="5511999999999@s.whatsapp.net",sent=[];
  const socket={sendMessage:async(jid,payload)=>{sent.push({jid,payload});return {key:{id:"fixture"}};}};
  const profile=(id,session,text)=>({id,ativo:true,sessaoId:session,grupos:[group],modulos:{
    boasVindas:{ativo:true,configuracao:{mensagem:text}},despedida:{ativo:true,configuracao:{mensagem:"Tchau "+text}}
  }});
  storage.setMensageiroCliente("ws_a",{ativo:true,perfis:[profile("a","sessao_a","Olá A")]});
  storage.setMensageiroCliente("ws_b",{ativo:true,perfis:[profile("b","sessao_b","Olá B")]});
  const event=action=>({id:group,action,participants:[participant]});
  const dispatch=(clienteId,sessaoId,acao)=>service.tratarEventoGrupoMensageiro({clienteId,sessaoId,sock:socket,evento:event(acao)});
  await dispatch("ws_a","sessao_b","add");assert.equal(sent.length,0);
  await dispatch("ws_a","sessao_a","add");assert.equal(sent.length,1);assert.equal(sent[0].payload.text,"Olá A");
  await dispatch("ws_a","sessao_a","add");assert.equal(sent.length,1);
  await dispatch("ws_b","sessao_b","add");assert.equal(sent.length,2);assert.equal(sent[1].payload.text,"Olá B");
  await dispatch("ws_b","sessao_b","remove");assert.equal(sent.length,3);assert.equal(sent[2].payload.text,"Tchau Olá B");
  storage.setMensageiroCliente("ws_a",{ativo:true,perfis:[profile("a","sessao_a","A"),profile("outro","sessao_a","Outro")]});
  await dispatch("ws_a","sessao_a","remove");assert.equal(sent.length,3);
});

test("destino privado explícito prevalece e LID sem vínculo não gera envio",async()=>{
  const group="teste@g.us",sent=[];
  const socket={sendMessage:async(jid,payload)=>{sent.push({jid,payload});return {key:{id:"fixture"}};}};
  storage.setMensageiroCliente("ws_c",{ativo:true,boasVindasEnvio:{destino:"grupo"},perfis:[{
    id:"c",ativo:true,sessaoId:"sessao_c",grupos:[group],modulos:{boasVindas:{ativo:true,conteudoConfigurado:true,
      configuracao:{mensagem:"Olá",envio:{destino:"privado"}}}}
  }]});
  const dispatch=participant=>service.tratarEventoGrupoMensageiro({clienteId:"ws_c",sessaoId:"sessao_c",sock:socket,
    evento:{id:group,action:"add",participants:[participant]}});
  await dispatch("5511888888888@s.whatsapp.net");
  assert.equal(sent.length,1);assert.equal(sent[0].jid,"5511888888888@s.whatsapp.net");
  await dispatch("peer@lid");assert.equal(sent.length,1);
});

test("comando de grupo exige perfil, sessão, plano e transporte autorizado",async()=>{
  const group="comandos@g.us",sent=[];
  storage.setMensageiroCliente("ws_cmd",{ativo:true,perfis:[{id:"cmd",ativo:true,sessaoId:"sessao_cmd",grupos:[group],
    modulos:{comandos:{ativo:true,comandos:[{id:"oi",ativo:true,gatilhos:["!oi"],resposta:{tipo:"texto",texto:"Olá"}}]}}}]});
  const enviarAutorizado=async value=>sent.push(value);
  const request={clienteId:"ws_cmd",sessaoId:"sessao_cmd",planoLiberado:true,enviarAutorizado,
    mensagem:{key:{id:"fixture-1",remoteJid:group,fromMe:false},message:{conversation:"!oi"}}};
  assert.equal(await service.tratarMensagemGrupoComando({...request,enviarAutorizado:undefined}),false);
  assert.equal(await service.tratarMensagemGrupoComando({...request,sessaoId:"outra"}),false);
  assert.equal(await service.tratarMensagemGrupoComando({...request,planoLiberado:false}),false);
  assert.equal(await service.tratarMensagemGrupoComando({...request,mensagem:{...request.mensagem,key:{...request.mensagem.key,remoteJid:"fora@g.us"}}}),false);
  assert.equal(await service.tratarMensagemGrupoComando(request),true);
  assert.equal(await service.tratarMensagemGrupoComando(request),false);
  assert.equal(sent.length,1);assert.equal(sent[0].perfilId,"cmd");assert.equal(sent[0].payload.text,"Olá");
});
