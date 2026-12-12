"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {createRequire} = require("node:module");
const {EventEmitter} = require("node:events");
const {pathToFileURL} = require("node:url");
const {marcarSocketAtual} = require("../modules/whatsapp/socket-listener-lifecycle.service");
const patch = require("../scripts/apply-libsignal-log-aggregation.cjs");
const buffer = require("../modules/whatsapp/baileys-buffer-hotfix.service");
const retry = require("../scripts/apply-baileys-retry-hotfix.cjs");
const lib = path.dirname(require.resolve("@whiskeysockets/baileys"));
const hash = "0f0b8333d8a4946bc169ec17fb6e77e4f46b3473231a778dadc51b096d70e8ed";

// Reconstruct the production 6.7.22 detached retry variant in memory only.
function receiver() {
  const file = "lib/Socket/messages-recv.js";
  let src = fs.readFileSync(path.join(lib,"Socket/messages-recv.js"),"utf8");
  if (patch.hash(src) === buffer.ORIGINAL_HASHES[file]) src = buffer.transform(file,src);
  if (patch.hash(src) === buffer.PATCH_HASHES[file]) {
    const parallel = retry.PATCHED_BLOCK.replace("await retryMutex.mutex","void retryMutex.mutex")
      .replace(/\}\);$/, "}).catch(error => onUnexpectedError(error, 'retry request'));");
    src = src.replace(retry.PATCHED_BLOCK,parallel);
  }
  assert.equal(patch.hash(src),hash);
  const block = (start,end) => {
    const a=src.indexOf(start), b=src.indexOf(end,a+1);
    assert.ok(a>=0 && b>a);
    return src.slice(a,b);
  };
  return block("const handleMessage =","const fetchMessageHistory =") +
    block("const processNodeWithBuffer =","// Handles newsletter notifications") +
    block("ws.on('CB:message',","ws.on('CB:call',");
}

// Real X25519 ratchet and MAC checks with synthetic, non-persisted records.
function cryptoFixture(counts) {
  const file = require.resolve("libsignal/src/session_cipher.js");
  const local = createRequire(file), mod = {};
  const source = fs.readFileSync(file);
  const code = patch.hash(source) === patch.PATCHED_SHA256 ? source : patch.transform(source);
  const load = name => name.endsWith("/signal-aggregation.cjs") ? {
    reportSignalFailures(errors) {
      for (const error of errors) {
        assert.match(error.message,/Bad MAC/i);
        counts.mac++;
      }
    }
  } : local(name);
  new Function("module","require",code.toString())(mod,load);
  const cipher = Object.create(mod.exports.prototype);
  const curve=local("./curve"), Record=local("./session_record");
  const pair=curve.generateKeyPair(), peer=curve.generateKeyPair();
  cipher.storage={getOurIdentity:async()=>pair};
  const body=local("./protobufs").WhisperMessage.encode({
    ephemeralKey:peer.pubKey, counter:0, previousCounter:0, ciphertext:Buffer.alloc(16)
  }).finish();
  const bytes=Buffer.concat([Buffer.from([0x33]),body,Buffer.alloc(8)]);
  return async () => {
    const entries=Array.from({length:4},()=>{
      const entry=Record.createEntry();
      entry.indexInfo={remoteIdentityKey:peer.pubKey};
      entry.currentRatchet={ephemeralKeyPair:pair,rootKey:Buffer.alloc(32),lastRemoteEphemeralKey:pair.pubKey};
      return entry;
    });
    await assert.rejects(cipher.decryptWithSessions(bytes,entries),/No matching sessions/);
  };
}

const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(protect,crypto=false) {
  const {makeMutex}=await import(pathToFileURL(path.join(lib,"Utils/make-mutex.js")).href);
  const queue=makeMutex(), ws=Object.assign(new EventEmitter(),{isOpen:true,isClosed:false});
  const sock={ws, processingMutex:queue}, sessoes={}, geracoes={}, logs=[];
  const calls={decrypt:0,mac:0,retry:0,ack:0,upsert:0,holds:0};
  const attempt=crypto?cryptoFixture(calls):async()=>{};
  const failures=[];
  const scope={
    ws,placeholderResendCache:new Map(),processingMutex:queue,retryMutex:makeMutex(),config:{},signalRepository:{},
    handleCall(){},handleReceipt(){},handleNotification(){},
    ev:{buffer(){calls.holds++},flush(){calls.holds--}},
    authState:{creds:{me:{id:"fixture"}}},shouldIgnoreJid:()=>false,
    getBinaryNodeChild:(n,t)=>n.content.find(p=>p.tag===t),
    decryptMessageNode(node){
      const fullMessage={key:{id:node.attrs.id,remoteJid:"fixture"}};
      return {fullMessage,async decrypt(){
        calls.decrypt++;
        await attempt();
        if(crypto)fullMessage.messageStubType=1;
      }};
    },
    proto:{Message:{ProtocolMessage:{Type:{SHARE_PHONE_NUMBER:99}}},WebMessageInfo:{StubType:{CIPHERTEXT:1}}},
    MISSING_KEYS_ERROR_TEXT:"Key used already or never filled",retryRequestDelayMs:0,
    sendRetryRequest:async()=>{calls.retry++},sendReceipt:async()=>{calls.ack++},
    sendMessageAck:async()=>{calls.ack++},sendActiveReceipts:true,
    getHistoryMsg:()=>null,cleanMessage(){},upsertMessage:async()=>{calls.upsert++},
    logger:{debug(){},error({error}){failures.push(error)}},onUnexpectedError:e=>failures.push(e)
  };
  new Function(...Object.keys(scope),receiver())(...Object.values(scope));
  const mark=s=>marcarSocketAtual({sessoes,geracoes,sessaoId:"fixture",sock:s,
    logger:{log:(tag,row)=>{if(tag==="[WHATSAPP-CLOSED-QUEUE]")logs.push(JSON.parse(row))}}});
  if(protect)mark(sock);
  const emit=(type="msg")=>ws.emit("CB:message",{attrs:{id:"fixture",from:"fixture"},content:[{tag:"enc",attrs:{type}}]});
  const close=()=>{ws.isOpen=false;ws.isClosed=true;};
  async function drain(){
    await queue.mutex(async()=>{});
    await tick();await tick();
    if (failures.length) throw failures[0];
    assert.equal(calls.holds,0);
  }
  return {ws,sock,queue,calls,mark,emit,close,drain,logs,remove:()=>delete sessoes.fixture};
}

test("G68 FIFO after close: 32 stale nodes x 4 Signal candidates vs guarded",async()=>{
  for(const protect of [false,true]){
    const h=await fixture(protect,true);
    for(let i=0;i<32;i++)assert.equal(h.emit(),true);
    h.close();h.remove();await h.drain();
    assert.deepEqual(h.calls,{decrypt:protect?0:32,mac:protect?0:128,retry:0,ack:0,upsert:protect?0:32,holds:0});
    assert.deepEqual(h.logs,protect?[{socketGeracao:1,sessionRef:patch.hash("fixture").slice(0,12),cancelled:32}]:[]);
  }
});
test("current socket retains failed decrypt, retry and upsert",async()=>{
  const h=await fixture(true,true);
  h.emit();await h.drain();
  assert.deepEqual(h.calls,{decrypt:1,mac:4,retry:1,ack:0,upsert:1,holds:0});
});
test("closed alone or replaced alone cannot cancel. open sockets keep ACKs",async()=>{
  for(const state of ["open","closed","replaced"]){
    const h=await fixture(true);
    h.emit("msg");h.emit("pkmsg");h.emit("skmsg");
    if(state==="closed")h.close();
    if(state==="replaced")h.mark({});
    await h.drain();assert.equal(h.calls.ack,3);assert.equal(h.calls.upsert,3);
  }
});
test("unrelated FIFO work, prior work, receipts and failures survive closure",async()=>{
  const h=await fixture(true), order=[];
  let release;
  const started=new Promise(resolve=>h.queue.mutex(async()=>{
    resolve();await new Promise(r=>{release=r});order.push("started");
  }));
  await started;
  h.emit();
  h.ws.on("CB:receipt",()=>h.queue.mutex(()=>order.push("receipt")));
  h.ws.emit("CB:receipt",{});
  const error=Error("must propagate"),failure=h.queue.mutex(()=>{throw error});
  const check=assert.rejects(failure,e=>e===error);
  h.close();h.mark({});release();await check;await h.drain();
  assert.deepEqual(order,["started","receipt"]);assert.equal(h.calls.decrypt,0);
});
test("ambiguous listener and unrelated work are not classified as decrypt",async()=>{
  const h=await fixture(true);
  let retained=0;
  h.ws.on("CB:message",()=>h.queue.mutex(()=>retained++));
  h.emit();h.close();h.remove();await h.drain();
  assert.equal(retained,1);assert.equal(h.calls.decrypt,1);
});

test("simultaneous generations: cancel only the retired queue, live transport retains order",async()=>{
  const a=await fixture(true), b=await fixture(true);
  for(let i=0;i<8;i++){a.emit();b.emit();}
  a.close();a.mark({});
  await Promise.all([a.drain(),b.drain()]);
  assert.equal(a.calls.decrypt,0);assert.equal(b.calls.ack,8);
  assert.equal(a.logs.length,1);assert.equal(b.logs.length,0);
});
test("unavailable guard leaves immutable integration objects operational",async()=>{
  const h=await fixture(false);
  const emit=h.ws.emit, mutex=h.queue.mutex;
  Object.freeze(h.queue);
  h.mark(h.sock);h.emit();await h.drain();
  assert.equal(h.calls.ack,1);
  assert.equal(h.ws.emit,emit);assert.equal(h.queue.mutex,mutex);
});
