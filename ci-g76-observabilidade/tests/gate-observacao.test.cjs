const test=require('node:test'),assert=require('node:assert/strict');
const g=require('../ops/maintenance/universal-gates.cjs');
const host=(invoke)=>g.createGateHost({directory:'.',project:'p',backend:'x',postgres:'p',httpPort:3000},{},invoke);
test('falha recebe etapa e código sem stdout, stderr, argumentos ou segredos',()=>{
 const h=host(()=>({status:17,stdout:'TOKEN=SEGREDO',stderr:'MENSAGEM PRIVADA'}));let err;
 try{h.read()}catch(e){err=e}
 assert.equal(err.maintenanceReason,'gate_host_failed');assert.deepEqual({...err.gateObservation,duracaoMs:0},{gate:'docker_ps',esperado:'exit_0',encontrado:'exit_17',duracaoMs:0,resultado:'falha',motivo:'gate_host_failed'});
 const result=h.takeGateObservations();assert.equal(result.length,1);assert.doesNotMatch(JSON.stringify(result),/SEGREDO|PRIVADA|TOKEN/);assert.equal(h.takeGateObservations().length,0);
});
test('timeout é distinto de saída não zero',()=>{
 const h=host(()=>({status:null,error:{code:'ETIMEDOUT',message:'SEGREDO'}}));assert.throws(()=>h.read(),e=>e.maintenanceReason==='gate_host_timeout'&&e.gateObservation.encontrado==='timeout');
 assert.doesNotMatch(JSON.stringify(h.takeGateObservations()),/SEGREDO/);
});
