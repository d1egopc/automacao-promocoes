"use strict";
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {requireOk}=require('./deployment.cjs');
function consume(dir='/var/lib/optimus-audit-read',now=Date.now()){
  const state=path.join(dir,'rate.json');
  let prior=[];try{prior=JSON.parse(fs.readFileSync(state,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  requireOk(Array.isArray(prior)&&prior.every(Number.isFinite),'audit_budget_invalid');
  const calls=prior.filter(t=>t>now-60000);requireOk(calls.length<12,'audit_rate_limited');
  calls.push(now);const temp=state+'.'+crypto.randomUUID();
  fs.writeFileSync(temp,JSON.stringify(calls),{mode:0o600,flag:'wx'});fs.renameSync(temp,state);
}
module.exports={consume};
