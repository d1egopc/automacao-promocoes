"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{EventEmitter}=require("node:events");
const {createReceptionFoundation}=require("../modules/whatsapp/reception-foundation.service");
const {createBufferRecovery}=require("../modules/whatsapp/baileys-buffer-recovery.service");
const {avaliarGateCapturaRadarWhatsapp}=require("../modules/radar/whatsapp-capture-gate");
const S="renamed source",W="admin",G="123@g.us";
function harness(){
 let at=Date.parse("2026-12-03T15:00:00Z"),authorized=false,groups=[],current=null,owned=true;
 const journal=[];const foundation=createReceptionFoundation({now:()=>at,journal:{append:x=>journal.push(x)},
  isOwned:(w,s)=>owned&&w===W&&s===S,isCurrent:(w,s,sock)=>w===W&&s===S&&sock===current,
  getScope:(w,s)=>authorized&&w===W&&s===S?{workspaceId:w,sessionId:s,expectedGroups:18}:null,
  getGroups:()=>groups});
 const socket=()=>{const x={ev:new EventEmitter(),ws:new EventEmitter()};x.ws.isOpen=true;current=x;return x;};
 const message=(id="one",stamp=Math.floor(at/1000)+1)=>({key:{id,remoteJid:G,fromMe:false},messageTimestamp:stamp,message:{conversation:"https://meli.la/legitimate?token=PRIVATE"}});
 return {foundation,journal,socket,message,now:()=>at,advance:ms=>at+=ms,authorize:()=>authorized=true,
  revoke:()=>authorized=false,setGroups:g=>{groups=g;at+=2001;},disown:()=>owned=false};
}
test("unqualified owned session receives passive observation without enabling buffer recovery",()=>{
 const h=harness(),p=h.foundation.prepare({workspaceId:W,sessionId:S,generation:1,radarScope:{monitoramentoAtivo:false}});
 assert.equal(p.recovery,null);
 const sock=h.socket();assert.equal(p.bind(sock,{}).ok,true);
 assert.ok(sock.__optimusNativeReceiver.snapshot().active);
 sock.ev.emit("messages.upsert",{type:"notify",messages:[h.message()]});
 assert.equal(sock.__optimusNativeReceiver.snapshot().counts.items,1);
 sock.__optimusNativeReceiver.stop();
});
test("QR/auth/sync metadata survives authorization and group selection performed AFTER socket creation",()=>{
 const h=harness(),p=h.foundation.prepare({workspaceId:W,sessionId:S,generation:1});
 p.bootstrapObserver.syncState("Connecting");const sock=h.socket();sock.__optimusBufferRecovery=p.recovery;p.bind(sock,{baileysVersion:"6.7.22"});
 sock.ev.emit("connection.update",{qr:"PRIVATE_QR"});sock.ev.emit("creds.update",{PRIVATE_AUTH:true});
 sock.ev.emit("messages.upsert",{type:"notify",messages:[h.message()]});
 assert.equal(sock.__optimusNativeReceiver.snapshot().counts.scopedItems,0);
 h.authorize();h.setGroups([{id:G}]);sock.ev.emit("messages.upsert",{type:"notify",messages:[h.message("two")]});
 const s=sock.__optimusNativeReceiver.snapshot();assert.equal(s.counts.scopedItems,1);assert.ok(s.milestones.qr_available);
 assert.ok(s.milestones.auth_update);assert.equal(s.bootstrapCounts.syncState,1);assert.equal(JSON.stringify(s).includes("PRIVATE"),false);
 sock.ev.emit("connection.update",{connection:"close",lastDisconnect:{error:{output:{statusCode:515}}}});
});
test("late attachment is idempotent on an existing socket, preserves business listeners and does not create recovery or sends",()=>{
 const h=harness(),sock=h.socket();let business=0;sock.ev.on("messages.upsert",()=>business++);h.authorize();h.setGroups([{id:G}]);
 const ensure=()=>h.foundation.ensure({workspaceId:W,sessionId:S,socket:sock,generation:3});
 assert.equal(ensure().alreadyAttached,false);for(let i=0;i<20;i++)assert.equal(ensure().alreadyAttached,true);
 assert.equal(sock.ev.listenerCount("messages.upsert"),2);assert.equal(sock.ws.listenerCount("frame"),1);
 assert.equal(sock.__optimusBufferRecovery,undefined);sock.ev.emit("messages.upsert",{messages:[h.message()],type:"notify"});assert.equal(business,1);
 sock.__optimusNativeReceiver.stop();assert.equal(sock.ev.listenerCount("messages.upsert"),1);
});
test("foreign workspace, unowned and stale sockets fail closed; observation authorization is independently revocable",()=>{
 const h=harness(),old=h.socket();h.authorize();h.setGroups([{id:G}]);
 assert.equal(h.foundation.ensure({workspaceId:"foreign",sessionId:S,socket:old}).ok,false);
 const fresh=h.socket();assert.equal(h.foundation.ensure({workspaceId:W,sessionId:S,socket:old}).ok,false);
 assert.equal(h.foundation.ensure({workspaceId:W,sessionId:S,socket:fresh,generation:2}).ok,true);
 h.revoke();h.advance(3000);fresh.ev.emit("messages.upsert",{type:"notify",messages:[h.message()]});assert.equal(fresh.__optimusNativeReceiver.snapshot().counts.scopedItems,0);
 h.disown();fresh.ev.emit("messages.upsert",{type:"notify",messages:[h.message()]});assert.equal(fresh.__optimusNativeReceiver.snapshot().counts.items,1);
 fresh.__optimusNativeReceiver.stop();
});
test("successive generations retain close codes and bounded lifecycle history without old message bodies",()=>{
 const h=harness();h.authorize();h.setGroups([{id:G}]);
 for(let generation=1;generation<=9;generation++){
  const sock=h.socket();h.foundation.ensure({workspaceId:W,sessionId:S,socket:sock,generation});
  sock.ev.emit("messages.upsert",{type:"notify",messages:[h.message()]});
  sock.ev.emit("connection.update",{connection:"close",lastDisconnect:{error:{output:{statusCode:515}}}});
 }
 const rows=h.foundation.history(W,S);assert.deepEqual(rows.map(x=>x.generation),[6,7,8,9]);
 assert.equal(rows[3].milestones.close.lastFields.code,515);assert.equal(JSON.stringify(rows).includes("anchorDigest"),false);
 h.revoke();assert.deepEqual(h.foundation.history(W,S),[]);
});
test("protocol classification repair does not admit history, wrong group or pre-activation messages to existing Radar gate",()=>{
 const now=new Date("2026-12-03T15:00:00Z"),stamp=now.getTime()/1000;
 const config={monitoramentoAtivo:true,monitoramentoAtivadoEm:new Date(now-60000).toISOString(),
  monitoramento:{horaInicial:"00:00",horaFinal:"23:59"},sessoesWhatsappMonitoradas:[{sessaoId:S,gruposMonitorados:[{grupoId:G}]}]};
 const check=extras=>avaliarGateCapturaRadarWhatsapp({config,sessaoId:S,grupoId:G,agora:now,
  exigirMensagemNova:true,upsertType:"notify",mensagemTimestamp:stamp,...extras});
 assert.equal(check({}).ok,true);assert.equal(check({upsertType:"append"}).ok,false);
 assert.equal(check({mensagemTimestamp:stamp-120}).ok,false);assert.equal(check({grupoId:"456@g.us"}).ok,false);
});
test("ownership alone never enables Radar suppression, and diagnostic absence is not an allowed guard decision",()=>{
 const h=harness();h.authorize();h.setGroups([{id:G}]);const p=h.foundation.prepare({workspaceId:W,sessionId:S,generation:1});
 assert.equal(p.recovery,null);
 const sock=h.socket();p.bind(sock,{});
 const message=h.message();sock.ev.emit("messages.upsert",{type:"notify",messages:[message]});
 sock.__optimusNativeReceiver.decision(message,false,{guardEnabled:false,reason:"not_applied",pending:false,closed:false,cutoff:null,historical:false});
 const c=sock.__optimusNativeReceiver.snapshot().counts;assert.equal(c.allowed,0);assert.equal(c.guardNotApplied,1);
 sock.__optimusNativeReceiver.stop();
 const denied=createBufferRecovery({workspaceId:W,sessionId:S,isCurrent:()=>true,ownedSession:{verified:true,workspaceId:"foreign",sessionId:S,channelType:"whatsapp"}});
 assert.equal(denied,null);
});

test("invalid generation cannot attach an observer or replace any socket property",()=>{
 const h=harness(),sock=h.socket();h.authorize();h.setGroups([{id:G}]);
 for(const generation of [undefined,0,-1,1.5,Infinity,"1"]){
  assert.equal(h.foundation.ensure({workspaceId:W,sessionId:S,socket:sock,generation}).reason,"socket_generation_invalid");
 }
 assert.equal(sock.__optimusNativeReceiver,undefined);assert.equal(sock.ev.listenerCount("messages.upsert"),0);
});

test("recent consumer/result metadata reaches the existing bounded sanitized journal without the legacy binding",()=>{
 const {sanitizeRecord}=require("../modules/whatsapp/ingress-observation-journal");
 const h=harness();h.authorize();h.setGroups([{id:G}]);const sock=h.socket();
 h.foundation.ensure({workspaceId:W,sessionId:S,socket:sock,generation:1});
 const m=h.message("real");sock.ev.emit("messages.upsert",{messages:[m],type:"notify"});
 const n=sock.__optimusNativeReceiver;n.packet({messages:[m]},"callback");
 n.stage("early",m,{decision:"ignored",reason:"radar_monitoramento_inativo"});
 n.engineResult(m,{ok:true,id:278999});n.stage("mensageiro_comando",m,{decision:"accepted",reason:"accepted"});
 const rows=h.journal.map(sanitizeRecord).filter(r=>r?.kind==="stage");
 assert.deepEqual(rows.map(r=>r.stage),["emit_completed","callback","listener_gate","engine","mensageiro_comando"]);
 assert.equal(new Set(rows.map(r=>r.eventRef)).size,1);
 assert.equal(rows.find(r=>r.stage==="listener_gate").reason,"radar_monitoramento_inativo");
 assert.equal(n.snapshot().recent[0].eventId,"278999");assert.equal(JSON.stringify(rows).includes("PRIVATE"),false);
 n.stop();
});

test("journal sampling never prevents all native items and consumer outcomes from being inspected",()=>{
 const h=harness();h.authorize();h.setGroups([{id:G}]);const sock=h.socket();
 h.foundation.ensure({workspaceId:W,sessionId:S,socket:sock,generation:1});
 const messages=Array.from({length:400},(_,i)=>h.message(String(i)));
 sock.ev.emit("messages.upsert",{messages,type:"notify"});
 const n=sock.__optimusNativeReceiver;
 for(const m of messages)n.stage("mensageiro_comando",m,{decision:"accepted"});
 assert.equal(n.snapshot().counts.scopedItems,400);assert.equal(n.snapshot().consumers.mensageiro_comando,400);
 assert.equal(h.journal.filter(r=>r.kind==="stage").length,60);assert.ok(n.snapshot().journalCoverage.sampledOut>0);
 n.stop();
});

test("wire retransmission and duplicate callbacks cannot manufacture a longer original ingress latency",()=>{
 const h=harness();h.authorize();h.setGroups([{id:G}]);const sock=h.socket();
 h.foundation.ensure({workspaceId:W,sessionId:S,socket:sock,generation:1});
 const m=h.message("retry");const frame={tag:"message",attrs:{id:"retry",from:G,t:String(m.messageTimestamp)}};
 sock.ws.emit("frame",frame);const first=h.now();h.advance(100);
 sock.ev.emit("messages.upsert",{messages:[m],type:"notify"});const n=sock.__optimusNativeReceiver;
 n.packet({messages:[m]},"callback");h.advance(60000);
 sock.ws.emit("frame",frame);sock.ev.emit("messages.upsert",{messages:[m],type:"notify"});n.packet({messages:[m]},"callback");
 const row=n.snapshot().recent[0];assert.equal(row.wireAt,first);assert.equal(row.nativeAt,first+100);
 assert.equal(row.callbackAt,first+100);assert.equal(row.lastWireAt,first+60100);n.stop();
});

test("permanent passive guard reasons come from the actual predicate, without changing old or new decisions",()=>{
 const h=harness();h.authorize();h.setGroups([{id:G}]);
 const p=h.foundation.prepare({workspaceId:W,sessionId:S,generation:1,radarScope:{workspaceId:W,monitoramentoAtivo:true,
   sessoesWhatsappMonitoradas:[{sessaoId:S,gruposMonitorados:[{grupoId:G}]}]}});
 const sock=h.socket();assert.equal(p.recovery,null);p.bind(sock,{});
 const config={monitoramentoAtivo:true,monitoramentoAtivadoEm:new Date(h.now()-60000).toISOString(),
  monitoramento:{horaInicial:"00:00",horaFinal:"23:59"},sessoesWhatsappMonitoradas:[{sessaoId:S,gruposMonitorados:[{grupoId:G}]}]};
 const stamp=Math.floor(h.now()/1000),fresh=h.message("fresh",stamp),future=h.message("future",stamp+600);
 const gate=m=>avaliarGateCapturaRadarWhatsapp({config,sessaoId:S,grupoId:G,agora:new Date(h.now()),
  exigirMensagemNova:true,upsertType:"notify",mensagemTimestamp:m.messageTimestamp});
 const before=[gate(fresh).ok,gate(future).ok];
 sock.ev.emit("messages.upsert",{type:"notify",messages:[fresh,future]});
 const after=[gate(fresh).ok,gate(future).ok];
 assert.deepEqual(after,before);assert.equal(sock.__optimusNativeReceiver.snapshot().counts.scopedItems,2);
 sock.__optimusNativeReceiver.stop();
});
