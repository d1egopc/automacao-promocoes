"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),test=require("node:test");
const {pins,transform}=require("../modules/whatsapp/g69-signal-recovery.cjs");
const patch=require("../scripts/apply-libsignal-log-aggregation.cjs");
const retry=require("../scripts/apply-baileys-retry-hotfix.cjs");
const h=require("../modules/whatsapp/baileys-buffer-hotfix.service.js");
const [recv,cipher]=Object.keys(pins);
function sources(){
 const f="lib/Socket/messages-recv.js";
 let s=fs.readFileSync(path.join(path.dirname(require.resolve("@whiskeysockets/baileys")),"Socket/messages-recv.js"),"utf8");
 if(patch.hash(s)===h.ORIGINAL_HASHES[f])s=h.transform(f,s);
 if(patch.hash(s)===h.PATCH_HASHES[f])s=s.replace(retry.PATCHED_BLOCK,retry.PATCHED_BLOCK.replace("await retryMutex.mutex","void retryMutex.mutex").replace(/\}\);$/, "}).catch(error => onUnexpectedError(error, 'retry request'));"));
 const c=fs.readFileSync(require.resolve("libsignal/src/session_cipher.js"));
 return [s,patch.hash(c)===patch.ORIGINAL_SHA256?patch.transform(c).toString():c.toString()];
}
const [rx,sc]=sources(),patched=transform(recv,rx),fair=transform(cipher,sc);
test("exact signed-image inputs and outputs, no unknown bytes",()=>{
 for(const [file,src,out] of [[recv,rx,patched],[cipher,sc,fair]]){
  assert.equal(patch.hash(out),pins[file].after);assert.throws(()=>transform(file,src+" "),/source_hash/);
 }
 assert.equal(patched.replace("        if (!msgs.some(Boolean)) return;\n",""),rx);
 assert.ok(fair.includes(patch.PATCHED_BLOCK));
});
function sender(source,available) {
 const calls={forced:0,reset:0,relay:0};
 const scope={getMessage:async k=>available.has(k.id)?{id:k.id}:undefined,logger:{debug(){}},msgRetryCache:new Map(),maxMsgRetryCount:5,jidDecode:()=>({device:1}),isJidGroup:()=>true,authState:{keys:{set:async()=>{calls.reset++}}},assertSessions:async()=>{calls.forced++},relayMessage:async()=>{calls.relay++}};
 const part=source.slice(source.indexOf("const willSendMessageAgain"),source.indexOf("const handleReceipt ="));
 const send=new Function(...Object.keys(scope),part+";return sendMessagesAgain")(...Object.values(scope));
 return {calls,run:ids=>send({remoteJid:"fixture",participant:"one"},ids,{attrs:{count:1}})};
}
test("64 unavailable requests no longer force 64 sessions or touch sender-key memory",async()=>{
 for(const s of [rx,patched]){
  const x=sender(s,new Set());for(let i=0;i<64;i++)await x.run(["missing"]);
  assert.deepEqual(x.calls,{forced:s===rx?64:0,reset:s===rx?64:0,relay:0});
 }
});
test("available messages, including mixed batch, still relay",async()=>{
 for(const s of [rx,patched]){
  const x=sender(s,new Set(["valid"]));await x.run(["missing","valid"]);
  assert.deepEqual(x.calls,{forced:1,reset:1,relay:1});
 }
});
function simulate(stop){
 const events=[],reported=[],sessions=Array.from({length:2113},(_,i)=>({i,indexInfo:{}}));
 const method=fair.slice(fair.indexOf("    async decryptWithSessions("),fair.indexOf("    async decryptWhisperMessage("));
 const obj=new Function("require","errors","performance","return ({"+method+"})")(
  ()=>({reportSignalFailures:list=>reported.push(...list)}),{SessionError:Error},{now:()=>events.length});
 obj.doDecryptWhisperMessage=async(_,entry)=>{events.push(entry);if(entry.i===stop)return 42;throw Error("fixture");};
 return {events,reported,sessions,run:()=>obj.decryptWithSessions(Buffer.alloc(0),sessions)};
}
test("all 2113 failures reach aggregation in order and yield to the event loop",async()=>{
 let seen=false;setImmediate(()=>{seen=true});const x=simulate(-1);
 await assert.rejects(x.run(),/No matching sessions/);assert.ok(seen);assert.equal(x.reported.length,2113);assert.deepEqual(x.events,x.sessions);
});
test("later success returns exact plaintext and session without extra attempts",async()=>{
 const x=simulate(49),result=await x.run();assert.equal(result.plaintext,42);assert.equal(result.session,x.sessions[49]);assert.deepEqual(x.events,x.sessions.slice(0,50));assert.equal(x.reported.length,0);
});
