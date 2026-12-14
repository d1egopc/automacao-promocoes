"use strict";
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g75-human-resume-'));process.env.DATA_DIR=dir;
const storage=require('../modules/mensageiro/storage'),{writeGlobalJson}=require('../utils/storage');
const w='fixture',p='perfil',s='sessao',contact='5511999999999@s.whatsapp.net';
writeGlobalJson('usuarios.json',[{id:w,ativo:true}]);storage.setMensageiroCliente(w,{ativo:true,perfis:[{id:p,ativo:true,sessaoId:s,grupos:[]}]});
storage.setAtendimentoConfigPerfilCliente(w,p,{ativo:true,faqAtivo:true,configurado:true,humano:{inatividadeMinutos:15}});
const args=(action,extra={})=>({workspaceId:w,profileId:p,sessionId:s,contactId:contact,groupId:contact,originalContext:{card:'attendance',sourceJid:contact},action,...extra});
let clock=Date.parse('2026-12-14T01:01:36Z');const real=Date.now;Date.now=()=>clock;
test.after(()=>{Date.now=real;fs.rmSync(dir,{recursive:true,force:true});});
test('cliente não prolonga pausa humana, mas atendimento humano recente renova',async()=>{
 const inicial=await storage.controlarConversaAtendimento(args('human',{paused:true,minutes:15}));const prazo=inicial.humanUntil;
 clock+=10*60000;let msg=await storage.controlarConversaAtendimento(args('begin',{messageId:'CLIENT1'}));a.equal(msg.humanPaused,true);a.equal(msg.humanUntil,prazo);
 clock+=4*60000;msg=await storage.controlarConversaAtendimento(args('begin',{messageId:'CLIENT2'}));a.equal(msg.humanUntil,prazo);
 clock+=61000;msg=await storage.controlarConversaAtendimento(args('begin',{messageId:'CLIENT3'}));a.equal(msg.humanPaused,false);a.equal(msg.resumed,true);
 const again=await storage.controlarConversaAtendimento(args('begin',{messageId:'CLIENT3'}));a.equal(again.duplicate,true);
 const human=await storage.controlarConversaAtendimento(args('human',{paused:true,minutes:15}));clock+=10*60000;
 const human2=await storage.controlarConversaAtendimento(args('human',{paused:true,minutes:15}));a.ok(human2.humanUntil>human.humanUntil);
});
test('pausa configurada como manual permanece até liberação humana',async()=>{
 await storage.controlarConversaAtendimento(args('human',{paused:true,minutes:0}));clock+=48*3600000;
 const msg=await storage.controlarConversaAtendimento(args('begin',{messageId:'MANUAL1'}));a.equal(msg.humanPaused,true);a.equal(msg.humanUntil,0);
 await storage.controlarConversaAtendimento(args('human',{paused:false,minutes:0}));
 a.equal((await storage.controlarConversaAtendimento(args('begin',{messageId:'MANUAL2'}))).humanPaused,false);
});
