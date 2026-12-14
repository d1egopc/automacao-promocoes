'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const g=require('../ops/maintenance/universal-gates.cjs'),{fingerprint}=require('../ops/maintenance/docker-host.cjs');
function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'g47-gate-host-'));t.after(()=>fs.rmSync(directory,{recursive:true}));
 const files=['compose.yml','backend-release.yml'].map(n=>path.join(directory,n)),file=path.join(directory,'.env'),raw=Buffer.from('SECRET=fixture-only\nSOLENOID_ENABLED=1\nSOLENOID_SHADOW=0\r\nUNIVERSAL_PRESSURE_MODE=active\r\nSOLENOID_UNIVERSAL_MODE=active\r\nOPTIMUS_AUTO_CLEAN_RECURRING_SCOPE=engine_eventos_brutos:admin\r\nOPTIMUS_AUTO_CLEAN_RECURRING=1\r\nOPTIMUS_AUTO_CLEAN_RECURRING_MODE=execute\r\nOPTIMUS_AUTO_CLEAN_FILE_DELETE_RELEASE=blocked');
 files.forEach((f,i)=>fs.writeFileSync(f,'fixture-compose-'+i));fs.writeFileSync(file,raw);const composeBytes=files.map(f=>fs.readFileSync(f));
 const config={directory,project:'fixture-project',backend:'optimus-backend',postgres:'optimus-postgres',httpPort:3000};
 const fault={},events=[];let serial=0,active;
 const parse=()=>Object.fromEntries(fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)];}));
 const model=()=>({services:{backend:{image:'local/optimus-ci-incremental@'+g.IMAGE,pull_policy:'never',environment:{...parse(),...(fault.otherEnv?{SECRET:'external-change'}:{})}},postgres:{image:'fixture-pg',environment:{POSTGRES_PASSWORD:'fixture-only'}}},volumes:{data:{}}});
 function app(){return {Id:'fixture-app-'+serial,Name:'/optimus-backend',Image:g.IMAGE,RestartCount:0,State:{Running:true,OOMKilled:false},Config:{Hostname:'generated-'+serial,Image:'local/optimus-ci-incremental@'+g.IMAGE,Env:Object.entries(parse()).map(([k,v])=>k+'='+v),Labels:{'com.docker.compose.project.config_files':files.join(','),'com.docker.compose.config-hash':fingerprint(model()),pinned:'same'}},HostConfig:{ReadonlyRootfs:true,NetworkMode:'fixture-network'},Mounts:[{Source:path.join(directory,'data'),Destination:'/data',RW:true}]};}
 active=app();const db={Id:'fixture-pg-id',State:{Running:true,Health:{Status:'healthy'}}};let op;
 const base={fence:()=>({ok:true,state:'DRAINED',owner:'maintenance:'+op.id,generation:op.generation,epoch:g.EPOCH,fenceEpoch:g.EPOCH,claimed:0,sendStarted:0}),health:()=>events.push('existing-image-health')};
 const invoke=(cmd,args)=>{
  const answer=value=>({status:0,stdout:typeof value==='string'?value:JSON.stringify(value)});
  if(cmd==='/usr/bin/curl')return answer(fault.http?'503':'200');a.equal(cmd,'/usr/bin/docker');events.push(args.join(' '));
  if(args[0]==='inspect')return answer([args[1]==='optimus-postgres'?db:active]);
  if(args[0]==='ps')return answer(active.Id);
  a.equal(args[0],'compose');
  if(args.includes('up')){a.ok(args.includes('--no-build')&&args.includes('--pull')&&args.includes('never')&&args.includes('--no-deps'));serial++;active=app();return answer('same G47 image recreated');}
  if(args.includes('--no-env-resolution'))return answer({services:{backend:{env_file:[{path:file,required:true}],environment:fault.explicitGate?{UNIVERSAL_PRESSURE_MODE:'off'}:{}},postgres:{env_file:fault.shared?[{path:file}]:[]}}});
  if(args.includes('--hash'))return answer('backend '+fingerprint(model()));return answer(model());
 };
 const host=g.createGateHost(config,base,invoke);
 return {host,config,file,raw,fault,events,setOp:o=>op=o,active:()=>active,model,files,assertCompose:()=>files.forEach((f,i)=>a.deepEqual(fs.readFileSync(f),composeBytes[i]))};
}

test('auto-clean host changes only DB release and legacy scope; keeps Solenoid, secrets, media and exact rollback bytes',t=>{
 const f=fixture(t),before=f.host.read(),legacy=g.pick(g.envMap(f.active().Config.Env)),desired=g.desiredForStage('auto-clean-pg-on',legacy);
 const p=f.host.prepare(desired),op={id:crypto.randomUUID(),generation:53,epoch:g.EPOCH,before:p.before};f.setOp(op);
 a.deepEqual(g.pick(desired),legacy);f.host.switch(op,p.next,desired);f.host.health(op,desired);
 const env=g.envMap(f.active().Config.Env);a.equal(env.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE,'approved');a.equal(env.OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE,undefined);a.equal(env.OPTIMUS_AUTO_CLEAN_FILE_DELETE_RELEASE,'blocked');a.equal(env.SECRET,'fixture-only');a.deepEqual(g.pick(env),legacy);f.assertCompose();
 a.notEqual(g.stripGates(p.raw),g.stripGates(p.next),'legacy projection keeps Auto-Clean changes protected');
 a.equal(g.stripGates(p.raw,g.keysFor(desired)),g.stripGates(p.next,g.keysFor(desired)));
 f.host.switch(op,p.raw,p.before.flags);f.host.health(op,p.before.flags);a.deepEqual(fs.readFileSync(f.file),f.raw);f.assertCompose();
});
test('auto-clean new projection rejects unrelated env drift during recovery',t=>{
 const f=fixture(t),desired=g.desiredForStage('auto-clean-pg-on',g.flags(g.STAGES.admission)),p=f.host.prepare(desired),op={id:crypto.randomUUID(),generation:53,epoch:g.EPOCH,before:p.before};f.setOp(op);
 f.fault.otherEnv=true;a.throws(()=>f.host.switch(op,p.next,desired),/gate_protected_drift/);a.deepEqual(fs.readFileSync(f.file),f.raw);
});
test('auto-clean revoke keeps all commercial gates and removes only DB permission',()=>{
 const enabled=g.desiredForStage('auto-clean-pg-on',g.flags(g.STAGES.admission));const off=g.desiredForStage('auto-clean-pg-off',enabled);a.deepEqual(g.pick(off),g.pick(enabled));a.equal(off.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE,null);a.equal(off.OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE,null);
 const scheduler=g.desiredForStage('scheduler',enabled);a.equal(scheduler.OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE,'approved');a.equal(scheduler.DEMAND_SCHEDULER_UNIVERSAL_MODE,'active');
});
for(const [name,extra] of [['media',{OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE:'approved'}],['TTL',{TTL:'1'}],['workspace',{workspace:'any'}],['arbitrary release',{OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE:'any'}],['arbitrary scope',{OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE:'any'}]])test('auto-clean rejects scope escalation '+name,()=>{a.throws(()=>g.rewriteEnv(Buffer.from('SECRET=fixture\n'),{...g.desiredForStage('auto-clean-pg-on',g.flags(g.STAGES.admission)),...extra}));});

test('health registra HTTP 503 sanitizado sem modificar decisão do gate',t=>{
 const f=fixture(t);f.fault.http=true;
 a.throws(()=>f.host.read(),/gate_http_unhealthy/);
 const rows=f.host.takeGateObservations();const http=rows.findLast(r=>r.esperado==='http_200');
 a.equal(http.gate,'http_local');a.equal(http.encontrado,'http_503');a.equal(http.resultado,'falha');a.equal(http.motivo,'gate_http_unhealthy');
 a.doesNotMatch(JSON.stringify(rows),/fixture-only|SECRET|http:\/\//);
});
test('gate de continuidade identifica falha sem alterar decisão operacional',t=>{
 const f=fixture(t),before=f.host.read(),op={id:crypto.randomUUID(),generation:53,epoch:g.EPOCH,before};f.setOp(op);f.host.takeGateObservations();f.fault.http=true;
 a.throws(()=>f.host.health(op,before.flags),/gate_http_unhealthy/);
 const events=f.host.takeGateObservations(),end=events.at(-1);
 a.equal(end.gate,'continuidade');a.equal(end.esperado,'aprovado');a.equal(end.encontrado,'gate_http_unhealthy');a.equal(end.resultado,'falha');a.ok(end.duracaoMs>=0);
});
