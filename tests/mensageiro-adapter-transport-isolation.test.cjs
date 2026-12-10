"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{createV3HandlerAdapters}=require("../modules/mensageiro-v3/handler-adapters");
test("adaptadores bloqueiam socket cru quando falta transporte autorizado",async()=>{
 const group="fixture@g.us",phone="5511888888888@s.whatsapp.net";
 const p={id:"p",workspaceId:"w",name:"Fixture",sessionId:"s",active:true,destinations:[group],cards:{
 commands:{active:true,configuration:{comandos:[{id:"c",ativo:true,gatilhos:["!x"],resposta:{tipo:"texto",texto:"ok"}}]}},
 attendance:{active:true,configuration:{gatilhos:[{ativo:true,palavrasObrigatorias:["x"],respostas:[{tipo:"texto",conteudo:"ok"}]}]}},
 welcome:{active:true,configuration:{mensagem:"Oi",envio:{destino:"grupo"}}}}};
 let sends=0;const sock={async sendMessage(){sends++;return {key:{id:"fixture"}};}};
 const adapters=createV3HandlerAdapters({store:{reload(){},getProfile(){return p;}}});
 const common={workspaceId:"w",profileId:"p",sessaoId:"s",sock,planoLiberado:true};
 await adapters.commands({...common,mensagem:{key:{id:"cmd",remoteJid:group,fromMe:false},message:{conversation:"!x"}}});
 await adapters.attendance({...common,mensagem:{key:{id:"pv",remoteJid:phone,fromMe:false},message:{conversation:"x"}}});
 await adapters.welcome({...common,evento:{id:group,action:"add",participants:[phone]}});
 assert.equal(sends,0,"socket cru nao envia sem callback protegido");
});
