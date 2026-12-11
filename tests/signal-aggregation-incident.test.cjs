'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const patch=require('../scripts/apply-libsignal-log-aggregation.cjs');
const logging=require('../modules/whatsapp/signal-aggregation.cjs');
const fixture=process.env.OPTIMUS_LIBSIGNAL_SOURCE || require.resolve('libsignal/src/session_cipher.js');
const original=fs.readFileSync(fixture);const patched=patch.transform(original);
const originalConsole=console.error;
const originalFatalListeners={uncaught:process.listeners('uncaughtException'),rejection:process.listeners('unhandledRejection')};
const cases=[];
function pass(name){cases.push(name)}
function engine(buffer,reporter,attempt){
 const source=buffer.toString();const begin=source.indexOf('    async decryptWithSessions(data, sessions) {');const end=source.indexOf('    async decryptWhisperMessage(data) {',begin);
 assert.ok(begin>=0&&end>begin);
 const errors={SessionError:class SessionError extends Error{constructor(m){super(m);this.name='SessionError'}}};
 const Cipher=vm.runInNewContext('class Cipher {\n'+source.slice(begin,end)+'\n}; Cipher',{
  errors,Date,console:{error:(...args)=>reporter.raw.push(args)},require:p=>{assert.equal(p,'../../../modules/whatsapp/signal-aggregation.cjs');return reporter.api}
 });
 const obj=Object.create(Cipher.prototype);obj.doDecryptWhisperMessage=attempt;return obj;
}
function harness(){let time=0, timerId=0;const timers=new Map(),records=[],raw=[];
 const api=logging.createSignalFailureReporter({emit:r=>records.push(r),raw:(...a)=>raw.push(a),now:()=>time,intervalMs:100,schedule:cb=>{const id=++timerId;timers.set(id,cb);return id},cancel:id=>timers.delete(id)});
 return {api,raw,records,timers,setTime:t=>{time=t},fire:()=>{const list=[...timers.values()];timers.clear();for(const cb of list)cb()}};
}
function known(){const e=new Error('Chain closed');e.name='SessionError';return e}
(async()=>{
 assert.equal(patch.hash(original),patch.ORIGINAL_SHA256);assert.equal(patch.hash(patched),patch.PATCHED_SHA256);
 assert.equal(patched.toString().replace(patch.PATCHED_BLOCK,patch.ORIGINAL_BLOCK),original.toString());pass('only logging block changes; original/patched hashes pinned');
 {
  const h=harness(),attempts=[],plain=Buffer.from('fixture plaintext'),sessions=[{indexInfo:{}},{indexInfo:{}},{indexInfo:{}}];
  const cipher=engine(patched,h,async(data,s)=>{attempts.push(s);assert.equal(data,'ciphertext');if(s===sessions[0])throw known();return plain});
  const result=await cipher.decryptWithSessions('ciphertext',sessions);
  assert.equal(result.plaintext,plain);assert.equal(result.session,sessions[1]);assert.deepEqual(attempts,sessions.slice(0,2));assert.ok(sessions[1].indexInfo.used);assert.equal(h.records.length+h.raw.length,0);pass('attempt order, early success, exact plaintext/session and state update preserved');
 }
 {
  const h=harness();let tries=0;const cipher=engine(patched,h,async()=>{tries++;throw known()});
  for(let i=0;i<400;i++)await assert.rejects(cipher.decryptWithSessions('fixture',Array.from({length:25},()=>({}))),e=>e.name==='SessionError'&&e.message==='No matching sessions found for message');
  assert.equal(tries,10000);assert.equal(h.records.length,1);assert.equal(h.timers.size,1);h.fire();
  assert.equal(h.records.length,2);assert.equal(h.records.reduce((s,r)=>s+r.ocorrencias,0),10000);assert.equal(h.raw.length,0);assert.equal(h.timers.size,0);pass('10000 legitimate attempts retained; 10000 diagnostics counted in two records; timer flush');
 }
 {
  const h=harness(),unexpected=new TypeError('fixture unexpected');let tries=0;
  const cipher=engine(patched,h,async()=>{tries++;throw unexpected});
  await assert.rejects(cipher.decryptWithSessions('fixture',[{}]),e=>e.name==='SessionError');
  assert.equal(tries,1);assert.equal(h.raw.length,2);assert.equal(h.raw[1][1],unexpected.stack);assert.equal(h.records.length,0);pass('unknown error retains original message and stack; final crypto rejection retained');
 }
 {
  const h=harness();const cipher=engine(patched,h,async()=>{throw new Error('must not execute')});
  await assert.rejects(cipher.decryptWithSessions('fixture',[]),e=>e.message==='No sessions available');assert.equal(h.records.length+h.raw.length,0);pass('empty session behavior unchanged');
 }
 {
  const h=harness();h.api.reportSignalFailures([known(),known()]);h.setTime(101);h.api.reportSignalFailures([known()]);h.api.flush();
  assert.equal(h.records.reduce((s,r)=>s+r.ocorrencias,0),3);pass('interval rollover preserves exact occurrence count');
 }
 {
  const h=harness();const error=known();error.message='unexpected sensitive fixture';assert.equal(logging.classify(error),null);
  assert.equal(logging.classify(Object.assign(new Error('Invalid PreKey ID'),{name:'PreKeyError'})),'invalid_prekey_id');
  assert.notEqual(logging.classify(known()),logging.classify(Object.assign(new Error('Over 2000 messages into the future!'),{name:'SessionError'})));pass('distinct known reasons retained; unrecognized messages not silently aggregated');
 }
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'optimus-signal-build-'));
 try {
  const target=path.join(temp,patch.TARGET),helper=path.join(temp,'modules/whatsapp/signal-aggregation.cjs');
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.mkdirSync(path.dirname(helper),{recursive:true});fs.copyFileSync(path.join(__dirname,'../modules/whatsapp/signal-aggregation.cjs'),helper);fs.writeFileSync(target,original);
  assert.equal(patch.apply({rootDir:temp,checkOnly:true}).status,'patchable');assert.deepEqual(fs.readFileSync(target),original);
  assert.equal(patch.apply({rootDir:temp}).status,'applied');assert.equal(patch.apply({rootDir:temp}).status,'already_applied');assert.deepEqual(fs.readFileSync(target),patched);pass('build check read-only, apply exact and idempotent');
  const before=fs.readFileSync(target);fs.appendFileSync(helper,'\n');assert.throws(()=>patch.apply({rootDir:temp}),/aggregation_module_hash_mismatch/);assert.deepEqual(fs.readFileSync(target),before);pass('unexpected helper hash fails before write');
  fs.copyFileSync(path.join(__dirname,'../modules/whatsapp/signal-aggregation.cjs'),helper);fs.writeFileSync(target,Buffer.concat([original,Buffer.from('\n')]));const unknown=fs.readFileSync(target);assert.throws(()=>patch.apply({rootDir:temp}),/source_hash_mismatch/);assert.deepEqual(fs.readFileSync(target),unknown);pass('unexpected dependency hash fails before write');
 }finally{fs.rmSync(temp,{recursive:true,force:true})}
 assert.equal(console.error,originalConsole);assert.deepEqual(process.listeners('uncaughtException'),originalFatalListeners.uncaught);assert.deepEqual(process.listeners('unhandledRejection'),originalFatalListeners.rejection);pass('global console and global fatal handlers untouched');
 {
  const {spawnSync}=require('node:child_process');
  const code='require('+JSON.stringify(path.join(__dirname,'../modules/whatsapp/signal-aggregation.cjs'))+'); const {Writable}=require("node:stream"); const w=new Writable({write(c,e,cb){cb(Object.assign(new Error("fixture"),{code:"ENOBUFS",errno:-105,syscall:"write"}))}}); w.write("fixture");';
  const child=spawnSync(process.execPath,['-e',code],{encoding:'utf8',timeout:5000});
  assert.equal(child.status,1);assert.match(child.stderr,/ENOBUFS/);pass('anti-masking control: unrelated stream ENOBUFS remains fatal');
 }
 console.log(JSON.stringify({passed:cases.length,cases,patchedHash:patch.PATCHED_SHA256},null,2));
})().catch(error=>{console.error(error);process.exitCode=1});
