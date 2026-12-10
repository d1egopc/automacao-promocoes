"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"mensageiro-pv-imagem-"));process.env.DATA_DIR=root;
const {writeGlobalJson}=require("../utils/storage"),storage=require("../modules/mensageiro/storage"),service=require("../modules/mensageiro/service"),official=require("../modules/manual-v2/manual-universal-credit"),{Credits}=require("../modules/mensageiro-v4/credits"),{V4Repository}=require("../modules/mensageiro-v4/repository");
const original={...official};test.after(()=>{Object.assign(official,original);fs.rmSync(root,{recursive:true,force:true});});
test("imagemUrl original persiste, usa sessao PV e reserva antes do transporte; ACK liquida uma vez",async()=>{
 const w="ws_image",groupSession="session_group",pvSession="session_pv",profile="profile_image",jid="5511888888888@s.whatsapp.net",url="https://example.invalid/product.png";
 writeGlobalJson("usuarios.json",[{id:w,ativo:true}]);
 storage.setMensageiroCliente(w,{ativo:true,sessaoId:groupSession,perfis:[{id:profile,ativo:true,sessaoId:groupSession,grupos:[],modulos:{}}]});
 storage.setAtendimentoConfigPerfilCliente(w,profile,{ativo:true,sessaoAtendimentoId:pvSession,delaySegundos:0,gatilhos:[{id:"imagem",ativo:true,modo:"qualquer",palavrasObrigatorias:["foto"],respostas:[{tipo:"imagemUrl",conteudo:url}]}]});
 const disk=JSON.parse(fs.readFileSync(path.join(root,"clientes",w,"mensageiro-config.json"),"utf8"));assert.equal(disk.atendimentosPorPerfil[profile].gatilhos[0].respostas[0].conteudo,url);
 assert.equal(storage.getAtendimentoConfigPerfilCliente(w,profile).sessaoId,pvSession);
 let held=0,debited=0;const sent=[];
 official.reservarCreditoManualUniversal=async()=>{held++;return {ok:true,duplicate:false};};
 official.liberarCreditoManualUniversal=async()=>{held--;};
 official.confirmarCreditoManualUniversal=async()=>{if(held){held--;debited++;}return {ok:true};};
 const repo=new V4Repository({filePath:path.join(root,"outbox.json")});
 const credits=new Credits({repository:repo,getPool:()=>null,scope:{targets:[]},origin:"mensageiro_original",allowed:()=>true,authorizeOriginal:a=>repo.call("authorize_original",a),makeMessageId:()=>"FIXTUREIMG123456"});
 const sock={sendMessage:async(to,payload,options)=>{assert.equal(held,1,"reserva precede o transporte");sent.push({to,payload,id:options.messageId});return {key:{id:options.messageId}};}};
 const mensagem={key:{id:"INPUTIMAGE123",remoteJid:jid,fromMe:false},message:{conversation:"foto"}};
 const protegerTransporte=args=>({sendMessage:(destino,content,options)=>credits.send({workspaceId:w,sessionId:pvSession,profileId:args.perfilId,groupId:destino,
   originalContext:{card:"attendance",sourceGroup:"",virtual:false},parentKey:"original:"+"a".repeat(64),slot:1,content,options,revalidate:async()=>{},transport:(body,opts)=>sock.sendMessage(destino,body,opts)})});
 try{
  await service.tratarMensagemPrivadaAtendimento({clienteId:w,sessaoId:pvSession,sock,mensagem,planoLiberado:true,exigirTransporteAutorizado:true,protegerTransporte});
  assert.equal(sent.length,1);assert.equal(sent[0].to,jid);assert.deepEqual(sent[0].payload,{image:{url}});assert.equal(debited,0);
  const ack={sessionId:pvSession,updates:[{key:{id:sent[0].id,remoteJid:jid,fromMe:true},update:{status:3}}]};await credits.observe(ack);await credits.observe(ack);assert.equal(debited,1);assert.equal(held,0);
 }finally{await repo.close();}
});
