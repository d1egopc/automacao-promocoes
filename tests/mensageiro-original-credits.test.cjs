"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),crypto=require("node:crypto");
const official=require("../modules/manual-v2/manual-universal-credit"),{Credits}=require("../modules/mensageiro-v4/credits");
const old={...official};
test.after(()=>Object.assign(official,old));
test("reserva, ACK, duplicação e falhas preservam o saldo e a identidade do Mensageiro original",async()=>{
 const rows=new Map(),holds=new Map(),sent=[];let balance=2,releases=0,confirmations=0,serial=0;
 const repository={async call(op,a){
  if(op==="outbound_create"){if(rows.has(a.key))return false;rows.set(a.key,{...a,stage:"prepared"});return true;}
  if(op==="outbound_patch"){Object.assign(rows.get(a.key),{stage:a.stage});return true;}
  if(op==="outbound_targets")return [...rows.values()].filter(r=>!["not_sent","settled"].includes(r.stage)).map(r=>({workspaceId:r.workspaceId,sessionId:r.sessionId,profileId:r.profileId,groupId:r.groupId}));
  if(op==="outbound_ack"){const matched=[...rows.values()].filter(r=>r.workspaceId===a.workspaceId&&r.sessionId===a.sessionId&&r.profileId===a.profileId&&r.groupId===a.groupId&&r.messageId===a.messageId&&["send_started","local_resolved","ambiguous"].includes(r.stage));return matched.map(r=>{r.ack=a.ack;return {key:r.key,identity:r.identity};});}
  if(op==="outbound_recover")return [...rows.values()].filter(r=>r.workspaceId===a.workspaceId&&r.sessionId===a.sessionId&&r.profileId===a.profileId&&r.groupId===a.groupId&&r.ack&&r.stage!=="settled").map(r=>({key:r.key,identity:r.identity}));
  throw Error("unexpected_operation");
 }};
 official.reservarCreditoManualUniversal=async({workspaceId,operationId,origin,destinationId})=>{
  assert.equal(origin,"mensageiro_original");const k=JSON.stringify([workspaceId,operationId,destinationId]);
  if(holds.has(k))return {ok:true,duplicate:true};if(balance-[...holds.values()].filter(x=>x==="held").length<1)return {ok:false,reason:"sem_creditos"};holds.set(k,"held");return {ok:true,duplicate:false};};
 official.liberarCreditoManualUniversal=async({reserva:r})=>{holds.set(JSON.stringify([r.workspaceId,r.operationId,r.destinationId]),"released");releases++;};
 official.confirmarCreditoManualUniversal=async({reserva:r})=>{const k=JSON.stringify([r.workspaceId,r.operationId,r.destinationId]);if(holds.get(k)==="held"){holds.set(k,"consumed");balance--;confirmations++;}};
 const create=()=>new Credits({repository,getPool:()=>null,scope:{targets:[]},allowed:()=>true,origin:"mensageiro_original",authorizeOriginal:async x=>x.workspaceId==="ws_a"&&x.sessionId==="session_a"&&x.profileId==="profile_a"&&x.groupId==="test@g.us",makeMessageId:()=>`FIXTUREID${++serial}000`});
 let credits=create();const parentKey="original:"+crypto.createHash("sha256").update("event_a").digest("hex");
 const args={workspaceId:"ws_a",sessionId:"session_a",profileId:"profile_a",groupId:"test@g.us",parentKey,slot:1,originalContext:{card:"commands",sourceGroup:"test@g.us"},revalidate:async()=>{},content:{text:"fixture"},transport:async(_content,options)=>{sent.push(options.messageId);return {key:{id:options.messageId}};}};
 await assert.rejects(()=>credits.send({...args,workspaceId:"ws_b"}),/credit_scope_blocked/);
 await credits.send(args);assert.equal(sent.length,1);assert.equal(balance,2);
 await assert.rejects(()=>credits.send(args),/outbound_duplicate_no_replay/);assert.equal(sent.length,1);
 await credits.observe({sessionId:"session_a",updates:[{key:{id:sent[0],remoteJid:"other@g.us",fromMe:true},update:{status:3}}]});assert.equal(balance,2);
 const ack={sessionId:"session_a",updates:[{key:{id:sent[0],remoteJid:"test@g.us",fromMe:true},update:{status:3}}]};
 await credits.observe(ack);await credits.observe(ack);assert.equal(balance,1);assert.equal(confirmations,1);
 const other={...args,slot:2,revalidate:async()=>{throw Error("context_changed");}};
 await assert.rejects(()=>credits.send(other),/context_changed/);assert.equal(releases,1);assert.equal(sent.length,1);
 const uncertain={...args,slot:3,transport:async()=>{throw Error("connection_lost");}};
 await assert.rejects(()=>credits.send(uncertain),/connection_lost/);assert.equal(releases,1);assert.equal(balance,1);
 const row=[...rows.values()].find(x=>x.stage==="ambiguous");assert.ok(row);
 await repository.call("outbound_ack",{workspaceId:"ws_a",sessionId:"session_a",profileId:"profile_a",groupId:"test@g.us",messageId:row.messageId,ack:"delivery_ack"});
 credits=create();await credits.recover({discover:true});assert.equal(balance,0);assert.equal(confirmations,2);
 await assert.rejects(()=>credits.send({...args,slot:4}),/sem_creditos/);assert.equal(sent.length,1);
});
test("crédito V4 existente mantém a origem e a autorização anteriores",async()=>{
 let created,attempted;
 official.reservarCreditoManualUniversal=async args=>{attempted=args;return {ok:false,reason:"sem_creditos"};};
 const repository={async call(op,args){if(op==="outbound_create"){created=args;return true;}if(op==="outbound_patch")return true;throw Error("unexpected_operation");}};
 const scope={targets:[],match:()=>({profileId:"profile"})};
 const credits=new Credits({repository,getPool:()=>null,scope,allowed:()=>true,makeMessageId:()=>"FIXTUREID12345"});
 await assert.rejects(()=>credits.send({workspaceId:"ws",sessionId:"session",profileId:"profile",groupId:"test@g.us",parentKey:"event",slot:1,revalidate:async()=>{},transport:async()=>{throw Error("must_not_send");}}),/sem_creditos/);
 assert.equal(attempted.origin,"mensageiro_v4");assert.equal(created.identity.origin,"mensageiro_v4");assert.match(created.key,/^v4:[a-f0-9]{64}$/);assert.equal(Object.hasOwn(created,"originalContext"),false);
});
