"use strict";
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Credits}=require('../modules/mensageiro-v4/credits');
const official=require('../modules/manual-v2/manual-universal-credit');
test('wiring original usa reserva Universal sem reset legado para PV e programada',async()=>{
 const text=fs.readFileSync(path.join(__dirname,'../index.js'),'utf8');
 const block=text.match(/const mensageiroOriginalCredits = new V4Credits\(\{[\s\S]*?\}\);/)[0];
 let renewals=0,reserves=0,sends=0,serial=0;const rows=new Map();
 const repo={async call(op,x){if(op==='authorize_original')return ['attendance','scheduled'].includes(x.originalContext.card);if(op==='outbound_create'){if(rows.has(x.key))return false;rows.set(x.key,{...x});return true;}if(op==='outbound_patch'){Object.assign(rows.get(x.key),x);return true;}throw Error('unexpected');}};
 const old=official.reservarCreditoManualUniversal;
 official.reservarCreditoManualUniversal=async()=>{reserves++;return {ok:true,duplicate:false};};
 try{
  class WiringCredits extends Credits {constructor(o){super({...o,makeMessageId:()=>`FIXTUREID${++serial}000`});}}
  const context={V4Credits:WiringCredits,mensageiroV4Repository:repo,getEnginePool:()=>null,modoMotorReal:'UNIVERSAL',usuarioAtivoOperacional:()=>true,clienteTemRecursoMensageiro:()=>true,obterUsuario:()=>({id:'ws'}),renovarCreditosUniversalSeNecessario:()=>{renewals++;throw Error('universal_credit_source_set_requires_financial_ledger');}};
  vm.runInNewContext(block+'\nthis.credits=mensageiroOriginalCredits;',context);
  for(const card of ['attendance','scheduled'])await context.credits.send({workspaceId:'ws',sessionId:'session',profileId:'profile',groupId:'destination',parentKey:'original:'+card,slot:1,originalContext:{card},revalidate:async()=>{},content:{text:'fixture'},transport:async(_,o)=>{sends++;a.equal(reserves,sends);return {key:{id:o.messageId}};}});
  a.equal(renewals,0);a.equal(reserves,2);a.equal(sends,2);a.ok([...rows.values()].every(r=>r.stage==='local_resolved'));
  official.reservarCreditoManualUniversal=async()=>({ok:false,reason:'sem_creditos'});
  await a.rejects(()=>context.credits.send({workspaceId:'ws',sessionId:'session',profileId:'profile',groupId:'destination',parentKey:'original:no-credit',slot:1,originalContext:{card:'attendance'},revalidate:async()=>{},transport:async()=>{sends++;}}),/sem_creditos/);
  a.equal(sends,2);
 }finally{official.reservarCreditoManualUniversal=old;}
});
