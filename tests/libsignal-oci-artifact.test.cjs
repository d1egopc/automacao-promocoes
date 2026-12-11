'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),c=require('node:crypto');
const file='/app/node_modules/libsignal/src/session_cipher.js';
const source=fs.readFileSync(file),hash=c.createHash('sha256').update(source).digest('hex');
a.equal(hash,'c780716a93834b160a6e5e509bd57dbce41446beb51e7dcd9fab98b45c18f1fc');
const Cipher=require(file),helper=require('/app/modules/whatsapp/signal-aggregation.cjs'),originalConsole=console.error;
const originalReport=helper.reportSignalFailures;let invoked=0;
helper.reportSignalFailures=errors=>{invoked++;return originalReport(errors)};
(async()=>{try{const cipher=Object.create(Cipher.prototype);let attempts=0;cipher.doDecryptWhisperMessage=async()=>{attempts++;const e=new Error('Chain closed');e.name='SessionError';throw e};for(let i=0;i<100;i++)await a.rejects(cipher.decryptWithSessions(Buffer.alloc(0),[{},{}]),e=>e.name==='SessionError'&&e.message==='No matching sessions found for message');a.equal(invoked,100);a.equal(attempts,200);a.equal(console.error,originalConsole);console.log(JSON.stringify({realLibsignalLoaded:true,aggregationInvoked:invoked,legitimateAttempts:attempts,cryptoRejectionPreserved:true,hash}))}finally{helper.reportSignalFailures=originalReport}})().catch(e=>{console.error(e);process.exitCode=1});
