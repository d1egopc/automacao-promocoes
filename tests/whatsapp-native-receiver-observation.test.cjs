"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{EventEmitter}=require("node:events");
const {createHash}=require("node:crypto");
const {createNativeReceiverObservation,LIMITS}=require("../modules/whatsapp/native-receiver-observation");
const GROUP="123@g.us",WORKSPACE="admin",SESSION="source_42";
function msg(id,stamp=1001,group=GROUP,text="Offer https://meli.la/2gSB39v"){
 return {key:{id,remoteJid:group,fromMe:false},messageTimestamp:stamp,message:{conversation:text}};
}
function setup(){
 let clock=1000000,current=true;
 const ev=new EventEmitter(),ws=new EventEmitter();ws.isOpen=true;
 const sock={ev,ws};const observer=createNativeReceiverObservation({socket:sock,workspaceId:WORKSPACE,sessionId:SESSION,
  groups:[{id:GROUP,nome:"Allowed Group"}],isCurrent:em=>current&&em===ev,now:()=>clock,
  runtime:{baileysVersion:"6.7.22",protocolVersion:[2,3000,1],protocolSource:"wa_web",secret:"NEVER_OUTPUT"}});
 return {sock,observer,advance:n=>{clock+=n;},stale:()=>{current=false;}};
}
test("every upsert array item is examined, including a monitored message after position 64",()=>{
 const h=setup(),messages=Array.from({length:130},(_,i)=>msg("m"+i,1001,i===129?GROUP:"999@g.us"));
 h.sock.ev.emit("messages.upsert",{messages,type:"notify"});
 const s=h.observer.snapshot();assert.equal(s.counts.items,130);assert.equal(s.counts.scopedItems,1);
 assert.equal(s.recent[0].index,129);assert.equal(s.recent[0].batchSize,130);
});
test("first native subscriber records immutable metadata before the business wrapper",()=>{
 const h=setup(),m=msg("id");let commercialCalls=0;
 h.sock.ev.on("messages.upsert",()=>{commercialCalls++;m.messageTimestamp=999;});
 h.sock.ev.emit("messages.upsert",{messages:[m],type:"notify"});
 assert.equal(commercialCalls,1);assert.equal(h.observer.snapshot().recent[0].nativeTimestamp,1001);
});
test("wire, before-buffer and native timestamps detect a native-buffer overwrite without correcting it",()=>{
 const h=setup(),m=msg("id");
 h.sock.ws.emit("frame",{tag:"message",attrs:{id:"id",from:GROUP,t:"1001",offline:"0"}});
 h.observer.packet({messages:[m],type:"notify"},"before_buffer");
 m.messageTimestamp=1100;h.advance(1000);h.sock.ev.emit("messages.upsert",{messages:[m],type:"notify"});
 h.observer.packet({messages:[m]},"callback");h.observer.decision(m,true,{pending:false,closed:false,cutoff:1100,historical:true});
 const r=h.observer.snapshot().recent[0];
 assert.equal(r.wireTimestamp,1001);assert.equal(r.beforeBufferTimestamp,1001);assert.equal(r.nativeTimestamp,1100);
 assert.equal(r.guardTimestamp,1100);assert.equal(m.messageTimestamp,1100);assert.equal(r.guardSuppressed,true);
});
test("old traffic cannot consume recent native or wire retention",()=>{
 const h=setup();
 h.sock.ws.emit("frame",{tag:"message",attrs:{id:"fresh",from:GROUP,t:"1002"}});
 h.sock.ev.emit("messages.upsert",{messages:[msg("fresh",1002)],type:"notify"});
 for(let i=0;i<600;i++){
  h.sock.ws.emit("frame",{tag:"message",attrs:{id:"old"+i,from:GROUP,t:"900"}});
  h.sock.ev.emit("messages.upsert",{messages:[msg("old"+i,900)],type:"notify"});
 }
 const s=h.observer.snapshot();assert.equal(s.recent.length,1);assert.equal(s.wireRecent.length,1);
 assert.equal(s.previous.length,LIMITS.previous);assert.equal(s.wirePrevious.length,LIMITS.wirePrevious);
 assert.equal(s.counts.items,601);
});
test("fresh wire timestamps protect a row even when its native timestamp becomes old",()=>{
 const h=setup();
 h.sock.ws.emit("frame",{tag:"message",attrs:{id:"changed",from:GROUP,t:"1002"}});
 h.sock.ev.emit("messages.upsert",{messages:[msg("changed",900)],type:"notify"});
 for(let i=0;i<100;i++)h.sock.ev.emit("messages.upsert",{messages:[msg("old"+i,900)],type:"append"});
 const row=h.observer.snapshot().recent[0];assert.equal(row.wireTimestamp,1002);assert.equal(row.nativeTimestamp,900);
});
test("records are bounded, snapshots independent and payload has no private text, IDs or URL queries",()=>{
 const h=setup();const secret="PRIVATE_TEXT_123";
 for(let i=0;i<400;i++){
  const m=msg("PRIVATE_ID_"+i,1001,GROUP,secret+" https://meli.la/2gSB39v?token=PRIVATE_TOKEN#PRIVATE_FRAGMENT https://user:PRIVATE_PASS@hidden.example/x");
  h.sock.ev.emit("messages.upsert",{messages:[m],type:"notify"});
  h.sock.ws.emit("frame",{tag:"message",attrs:{id:m.key.id,from:GROUP,t:"1001"}});
 }
 const s=h.observer.snapshot(),text=JSON.stringify(s);
 for(const token of [secret,"PRIVATE_ID_","PRIVATE_TOKEN","PRIVATE_FRAGMENT","PRIVATE_PASS","NEVER_OUTPUT",GROUP,SESSION])assert.equal(text.includes(token),false,token);
 assert.equal(s.recent.length,LIMITS.recent);assert.equal(s.wireRecent.length,LIMITS.wireRecent);
 assert.ok(text.length<220000);assert.equal(s.recent[0].anchors.length,1);
 const digest=createHash("sha256").update(`${WORKSPACE}\0${SESSION}\0https://meli.la/2gSB39v`).digest("hex");
 assert.equal(s.recent[0].anchors[0].anchorDigest,digest);
 s.recent[0].anchors[0].host="bad";s.runtime.protocolVersion[0]=999;
 assert.equal(h.observer.snapshot().recent[0].anchors[0].host,"meli.la");assert.equal(h.observer.snapshot().runtime.protocolVersion[0],2);
});
test("unmonitored message text is never read and malformed items do not skip later array items",()=>{
 const h=setup();const foreign=msg("outside",1001,"999@g.us");
 Object.defineProperty(foreign,"message",{get(){throw new Error("private text read");}});
 const broken={get key(){throw new Error("broken key");}};
 h.sock.ev.emit("messages.upsert",{messages:[foreign,broken,msg("ok")],type:"notify"});
 const s=h.observer.snapshot();assert.equal(s.counts.items,3);assert.equal(s.counts.malformedItems,1);assert.equal(s.counts.scopedItems,1);
});
test("stale socket and stop cannot observe or remove the commercial listener",()=>{
 const h=setup();let received=0;h.sock.ev.on("messages.upsert",()=>received++);
 h.stale();h.sock.ev.emit("messages.upsert",{messages:[msg("one")]});assert.equal(h.observer.snapshot().counts.items,0);
 h.observer.stop();h.sock.ev.emit("messages.upsert",{messages:[msg("two")]});
 assert.equal(received,2);assert.equal(h.sock.ev.listenerCount("messages.upsert"),1);assert.equal(h.sock.ws.listenerCount("frame"),0);
});
test("factory requires an explicit owned monitored scope and stop preserves the commercial listener",()=>{
 const h=setup();
 const denied=createNativeReceiverObservation({socket:h.sock,workspaceId:WORKSPACE,sessionId:SESSION,
  groups:[],isCurrent:em=>em===h.sock.ev,allowEmpty:false});
 assert.equal(denied,null);
 assert.equal(h.observer.snapshot().groupCount,1);
 let commercialCalls=0;h.sock.ev.on("messages.upsert",()=>commercialCalls++);
 h.sock.ev.emit("messages.upsert",{type:"notify",messages:[msg("owned",1001)]});
 assert.equal(h.observer.snapshot().counts.scopedItems,1);
 h.observer.stop();h.sock.ev.emit("messages.upsert",{type:"notify",messages:[msg("after-stop",1001)]});
 assert.equal(commercialCalls,2);assert.equal(h.sock.ev.listenerCount("messages.upsert"),1);
});
