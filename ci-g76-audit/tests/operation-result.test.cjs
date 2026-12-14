const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {runHost}=require('../ops/maintenance/audit-host.cjs'),v2=require('../ops/maintenance/audit-v2.cjs');
const req={action:'operation-result',workspace:'platform'}, policy={enabled:true,operationRead:true,salt:'a'.repeat(64),containers:['optimus-backend','optimus-postgres']};
const sha=x=>'sha256:'+x.repeat(64), source='a'.repeat(40),rejected='b'.repeat(40);
const op={id:'5c2db67c-3fca-4794-ab47-4f4ed67cc554',generation:76,phase:'open',epoch:'epoch',sourceSha:rejected,target:sha('b'),release:{baseSha:source,sourceSha:rejected,base:{imageId:sha('a')},candidate:{imageId:sha('b')}},secret:'MUST_NOT_LEAK'};
const config={automaticRollbackTargets:[{epoch:'epoch',sourceSha:source,image:sha('a'),rejectedSourceSha:rejected,rejectedImage:sha('b'),validationSha256:'c'.repeat(64)}],password:'MUST_NOT_LEAK'};
test('ação exige permissão específica e plataforma, mesmo com acesso host',async()=>{
 let calls=0;const p={action:'operation-result',workspace:'platform'};
 await assert.rejects(v2.run({cfg:{workspaces:[],platformRead:true,hostRead:true},parsed:p,invokeHost:()=>{calls++}}),/audit_operation_scope_denied/);assert.equal(calls,0);
 assert.throws(()=>runHost(req,{...policy,operationRead:false}),/audit_operation_scope_denied/);
 assert.throws(()=>runHost({...req,workspace:'cliente'},policy),/audit_operation_scope_denied/);
});
test('metadados limitados sem logs e sem presumir resultado ausente',()=>{
 const read=fs.readFileSync,stat=fs.lstatSync,seen=[];
 fs.lstatSync=p=>({isFile:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o600,size:100});
 fs.readFileSync=p=>{seen.push(p);if(p==='/var/lib/optimus-maintenance/current.json')return JSON.stringify(op);if(p==='/etc/optimus-maintenance/deploy.json')return JSON.stringify(config);throw Error('unexpected read');};
 try{
  const result=runHost(req,policy,(cmd,args)=>{assert.equal(cmd,'/usr/bin/docker');assert.deepEqual(args.slice(0,3),['inspect','--type','container']);seen.push(args[3]);return {status:0,stdout:JSON.stringify([{State:{Status:'running',OOMKilled:false,Health:{Status:'healthy'}},RestartCount:0,Image:sha('b'),Config:{Env:['MUST_NOT_LEAK']}}])};});
  assert.equal(result.vinculosQualificados,1);assert.deepEqual(result.gates,[]);assert.equal(result.elegibilidade,null);assert.equal(result.detalhe,'nao_registrado_no_estado_atual');assert.equal(result.saude.backend.restarts,0);assert.doesNotMatch(JSON.stringify(result),/MUST_NOT_LEAK|password/);assert.equal(seen.length,4);
 }finally{fs.readFileSync=read;fs.lstatSync=stat;}
});
test('resultado tipado permite somente enums e remove informações não previstas',()=>{
 const read=fs.readFileSync,stat=fs.lstatSync;
 fs.lstatSync=()=>({isFile:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o600,size:100});
 const state={...op,gateDiagnostics:{entries:[{gate:'http_local',esperado:'http_200',encontrado:'http_503',duracaoMs:15,resultado:'falha',motivo:'gate_http_unhealthy',raw:'MUST_NOT_LEAK'},{gate:'senha',esperado:'exit_0',encontrado:'exit_1',duracaoMs:1,resultado:'falha'}],recoveryEligible:false,rollbackDecision:'motivo_fora_dos_gatilhos'}};
 fs.readFileSync=p=>p==='/var/lib/optimus-maintenance/current.json'?JSON.stringify(state):JSON.stringify(config);
 try {const r=runHost(req,policy,()=>({status:0,stdout:JSON.stringify([{State:{Status:'running',Health:{Status:'healthy'}},RestartCount:0,Image:sha('b')}])}));
  assert.equal(r.gates.length,1);assert.equal(r.gates[0].encontrado,'http_503');assert.equal(r.elegibilidade,false);assert.equal(r.motivoRollback,'motivo_fora_dos_gatilhos');assert.doesNotMatch(JSON.stringify(r),/MUST_NOT_LEAK|senha/);
 } finally{fs.readFileSync=read;fs.lstatSync=stat;}
});
test('HTTP local usa apenas loopback e devolve somente status',()=>{
 const read=fs.readFileSync,stat=fs.lstatSync,calls=[];fs.lstatSync=()=>({isFile:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o600,size:100});
 fs.readFileSync=p=>p==='/var/lib/optimus-maintenance/current.json'?JSON.stringify(op):JSON.stringify({...config,host:{httpPort:3000}});
 try{const r=runHost(req,policy,(exe,args)=>{calls.push([exe,args]);if(exe==='/usr/bin/curl')return {status:0,stdout:'200'};return {status:0,stdout:JSON.stringify([{State:{Status:'running',Health:{Status:'healthy'}},RestartCount:0,Image:sha('b')}])};});
  assert.equal(r.httpLocal,200);assert.equal(calls.at(-1)[0],'/usr/bin/curl');assert.equal(calls.at(-1)[1].at(-1),'http://127.0.0.1:3000/');
 }finally{fs.readFileSync=read;fs.lstatSync=stat;}
});
