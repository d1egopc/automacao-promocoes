'use strict';
// A signed, closed configuration transition. The ordinary image-release path,
// docker-host drift checks, commercial runtime and security profiles are unchanged.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {randomUUID,createPublicKey,verify}=require('node:crypto');
const {hash,requireOk:ok,releaseId,opId}=require('./deployment.cjs');
const {atomicWrite,fingerprint,createDockerHost}=require('./docker-host.cjs');
const KEYS=Object.freeze(['UNIVERSAL_PRESSURE_MODE','SOLENOID_UNIVERSAL_MODE','DEMAND_SCHEDULER_UNIVERSAL_MODE']);
const AUTO_KEYS=Object.freeze(['OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE','OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE']);
const CONFIG_STAGES=Object.freeze(['auto-clean-pg-on','auto-clean-pg-off']);
const keysFor=f=>AUTO_KEYS.some(k=>Object.hasOwn(f||{},k))?[...KEYS,...AUTO_KEYS]:KEYS;
const isConfigStage=s=>CONFIG_STAGES.includes(s);
const isStage=s=>Object.hasOwn(STAGES,s)||isConfigStage(s);
const IMAGE='sha256:7f00f2de8e7ad3a02df0fd43f624ed6771a4179f8ecc4eaf156f350caef52da5';
const EPOCH='2026-10-11T15:46:51.460Z',INITIAL='a6f1b626-6634-4cd8-8585-bb94ffe25b2d';
const STAGES=Object.freeze({shadow:['shadow',null,null],admission:['active','active',null],scheduler:['active','active','active']});
const flags=values=>Object.fromEntries(KEYS.map((k,i)=>[k,values[i]]));
const exactKeys=(o,ks)=>ok(o&&JSON.stringify(Object.keys(o).sort())===JSON.stringify(ks.slice().sort()),'gate_scope_invalid');
function envMap(lines){const out={};for(const line of lines||[]){const i=line.indexOf('=');ok(i>0&&!Object.hasOwn(out,line.slice(0,i)),'environment_ambiguous');out[line.slice(0,i)]=line.slice(i+1);}return out;}
const pick=(map,keys=KEYS)=>Object.fromEntries(keys.map(k=>[k,Object.hasOwn(map,k)?map[k]:null]));
function desiredForStage(stage,before){
 ok(isStage(stage),'gate_stage_invalid');validateFlags(before);
 if(isConfigStage(stage))return {...pick(before),OPTIMUS_AUTO_CLEAN_DB_DELETE_RELEASE:stage==='auto-clean-pg-on'?'approved':null,OPTIMUS_AUTO_CLEAN_RECURRING_SCOPE:null};
 return {...flags(STAGES[stage]),...(keysFor(before).length>KEYS.length?pick(before,AUTO_KEYS):{})};
}
function validateFlags(f){exactKeys(f,keysFor(f));ok(KEYS.every(k=>f[k]===null||['','off','shadow','active'].includes(f[k])),'gate_value_invalid');if(keysFor(f).length>KEYS.length){ok([null,'','blocked','approved'].includes(f[AUTO_KEYS[0]])&&[null,'','engine_eventos_brutos:admin'].includes(f[AUTO_KEYS[1]]),'auto_clean_value_invalid');}}
function stripGates(raw,keys=KEYS){
 const text=Buffer.isBuffer(raw)?raw.toString('utf8'):raw;ok(Buffer.from(text).equals(Buffer.from(raw))&&!text.startsWith('\ufeff'),'env_encoding_unsupported');
 const seen=new Set(),keep=[];
 for(const line of text.match(/[^\n]*(?:\n|$)/g)||[]){
  if(!line)continue;const body=line.replace(/\r?\n$/,'');
  if(/^\s*(?:#.*)?$/.test(body)){keep.push(line);continue;}
  const m=body.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);ok(m,'env_syntax_unsupported');
  // Do not reinterpret multiline secrets, continuations, or expressions whose
  // meaning could change when one of the three gates changes.
  const value=m[2];if(value[0]==='"'||value[0]==="'"){
   let closing=false;for(let i=1;i<value.length;i++){if(value[i]==='\\'){i++;continue;}if(value[i]===value[0]){closing=true;break;}}
   ok(closing,'multiline_env_unsupported');
  }else ok(!/\\$/.test(value),'continued_env_unsupported');
  if(keys.includes(m[1])){ok(!seen.has(m[1]),'duplicate_gate_assignment');seen.add(m[1]);continue;}
  ok(!keys.some(k=>body.includes('${'+k)||new RegExp('\\$'+k+'(?:\\W|$)').test(body)),'gate_interpolation_outside_scope');keep.push(line);
 }
 return keep.join('');
}
function rewriteEnv(raw,target){validateFlags(target);const keys=keysFor(target),clean=stripGates(raw,keys),nl=String(raw).includes('\r\n')?'\r\n':'\n';return Buffer.from(keys.filter(k=>target[k]!==null).map(k=>k+'='+target[k]+nl).join('')+clean);}
function protectedModel(model,imageTransition=false,keys=KEYS){const c=structuredClone(model);for(const k of keys)delete c.services.backend.environment?.[k];if(imageTransition)delete c.services.backend.image;return fingerprint(c);}
function protectedApp(app,imageTransition=false,keys=KEYS){const c=structuredClone(app.Config);delete c.Hostname;c.Env=envMap(c.Env);for(const k of keys)delete c.Env[k];delete c.Labels?.['com.docker.compose.config-hash'];if(imageTransition){delete c.Image;for(const k of IMAGE_LABELS)delete c.Labels?.[k];}return fingerprint({config:c,host:app.HostConfig,mounts:[...app.Mounts].sort((a,b)=>a.Destination.localeCompare(b.Destination))});}
const IMAGE_LABELS=Object.freeze(['com.docker.compose.image','org.opencontainers.image.revision','org.opencontainers.image.base.digest','org.opencontainers.image.base.name']);
function matchesComposeImageLabel(label,image,inspectPlatform){
 if(label===image.Id)return true;
 if(!/^sha256:[a-f0-9]{64}$/.test(label||'')||!['application/vnd.oci.image.index.v1+json','application/vnd.docker.distribution.manifest.list.v2+json'].includes(image.Descriptor?.mediaType)||
    !/^[a-z0-9]+$/.test(image.Os||'')||!/^[a-z0-9_]+$/.test(image.Architecture||'')||
    (image.Variant&&!/^[a-z0-9]+$/.test(image.Variant)))return false;
 const platform=image.Os+'/'+image.Architecture+(image.Variant?'/'+image.Variant:'');
 const child=inspectPlatform(platform),descriptor=child?.Descriptor;
 return child?.Id===label&&descriptor?.digest===label&&
  ['application/vnd.oci.image.manifest.v1+json','application/vnd.docker.distribution.manifest.v2+json'].includes(descriptor?.mediaType)&&
  descriptor?.platform?.os===image.Os&&descriptor?.platform?.architecture===image.Architecture&&
  (!image.Variant||descriptor?.platform?.variant===image.Variant);
}
const PROTECTED=Object.freeze(['protectedEnvHash','modelHash','appHash','postgresId','composeHashes','envIdentity']);
function continuation(current,store=createStore()){
 const ref=current?.gateContinuation;ok(ref&&opId.test(ref.operationId)&&/^[a-f0-9]{64}$/.test(ref.sha256),'gate_continuation_invalid');
 const record=store.loadContinuation(ref.operationId,current.gateRoot?.operationId);ok(fingerprint(record)===ref.sha256&&record.version===1&&record.operationId===ref.operationId,'gate_continuation_changed');
 ok(fingerprint(record.gateRoot)===fingerprint(current.gateRoot)&&record.epoch===current.epoch,'gate_continuation_root_changed');
 if(record.autoCleanOrigin){exactKeys(record.autoCleanOrigin,AUTO_KEYS);validateFlags({...flags([null,null,null]),...record.autoCleanOrigin});ok(keysFor(record.before.flags).length>KEYS.length,'auto_clean_continuation_invalid');}
 for(const k of PROTECTED)ok(fingerprint(record.before[k])===fingerprint(current.before?.[k]),'gate_continuation_protected_drift');
 const artifact=[record.release.base,record.release.candidate].find(a=>a.digest===current.target);
 ok(artifact&&/^sha256:[a-f0-9]{64}$/.test(artifact.imageId)&&typeof artifact.ref==='string'&&(artifact.ref.endsWith('@'+artifact.digest)||(artifact.ref===artifact.imageId&&artifact.digest===artifact.imageId)),'gate_continuation_target_invalid');
 return {record,artifact};
}
function authority(current,store){
 if(current?.gateContinuation){
  ok(['open','rolled_back','abandoned'].includes(current.phase)&&current.epoch===EPOCH&&Number.isSafeInteger(current.generation)&&current.generation>=49,'gate_base_not_open');
  ok(opId.test(current.gateRoot?.operationId)&&releaseId.test(current.gateRoot?.requestId),'gate_authority_mismatch');continuation(current,store);return;
 }

 ok(['open','rolled_back','abandoned'].includes(current?.phase)&&current.target===IMAGE&&current.epoch===EPOCH&&Number.isSafeInteger(current.generation)&&current.generation>=47,'gate_base_not_open');
 ok(current.kind==='universal-gates'?opId.test(current.gateRoot?.operationId)&&releaseId.test(current.gateRoot?.requestId):current.id===INITIAL&&current.generation===47,'gate_authority_mismatch');
}
function validateRequest(request,current,policy,now=Date.now(),restoring=false){
 exactKeys(request,['version','kind','id','purpose','profile','approvedAt','expiresAt','base','stage','desired','before','root','rollbackAuthorized']);
 ok(request.version===1&&request.kind==='universal-gates'&&releaseId.test(request.id)&&request.purpose===policy.purpose+':universal-gates'&&request.profile===policy.profile&&request.rollbackAuthorized===true,'gate_request_invalid');
 const at=Date.parse(request.approvedAt),until=Date.parse(request.expiresAt);ok(Number.isFinite(at)&&at<=now&&until>at&&until-at<=3600000&&(restoring||now<until),'gate_approval_expired');
 ok(isStage(request.stage)&&fingerprint(request.desired)===fingerprint(desiredForStage(request.stage,request.before.flags)),'gate_stage_invalid');validateFlags(request.desired);if(isConfigStage(request.stage)&&!restoring)ok(current?.gateContinuation&&current.generation>=52,'auto_clean_requires_published_continuity');
 exactKeys(request.base,['operationId','generation','epoch','image']);ok(request.base.image===(restoring?IMAGE:current?.target)&&request.base.epoch===EPOCH,'gate_image_or_epoch_changed');
 if(!restoring){authority(current);ok(current.id===request.base.operationId&&current.generation===request.base.generation,'gate_generation_changed');ok(fingerprint(request.root)===fingerprint(current.gateRoot||null),'gate_root_changed');}
 exactKeys(request.before,['envFile','envHash','nextEnvHash','protectedEnvHash','modelHash','appHash','postgresId','composeHashes','envIdentity','flags']);validateFlags(request.before.flags);
 for(const key of ['envHash','nextEnvHash','protectedEnvHash','modelHash','appHash'])ok(/^[a-f0-9]{64}$/.test(request.before[key]),'gate_snapshot_invalid');
 return request;
}
function approve(envelope,pub,current,policy,restoring=false,now=Date.now()){
 exactKeys(envelope,['payload','signature']);const bytes=Buffer.from(envelope.payload,'base64'),key=pub?.type==='public'?pub:createPublicKey(pub);
 ok(bytes.length>0&&bytes.length<=16384&&key.asymmetricKeyType==='ed25519'&&verify(null,bytes,key,Buffer.from(envelope.signature,'base64')),'gate_signature_invalid');
 return validateRequest(JSON.parse(bytes),current,policy,now,restoring);
}
function createGateHost(config,baseHost=createDockerHost(config),invoke=cp.spawnSync){
 const files=['compose.yml','backend-release.yml'].map(f=>path.join(config.directory,f));
 const core=['compose','--project-directory',config.directory,'-p',config.project,...files.flatMap(f=>['-f',f])];
 const observations=[];let droppedObservations=0;
 const pushObservation=value=>{observations.push(value);if(observations.length>256){observations.shift();droppedObservations++;}};
 const run=(cmd,args,input,timeout=15000)=>{
  const start=process.hrtime.bigint();
  const gate=cmd==='/usr/bin/curl'?'http_local':args[0]==='inspect'?'docker_inspect':args[0]==='ps'?'docker_ps':args[0]==='image'?'docker_image_inspect':args[0]==='compose'?'docker_compose':'docker_outro';
  let r;
  try{r=invoke(cmd,args,{input,encoding:'utf8',timeout,maxBuffer:8*1024*1024,cwd:config.directory,env:{PATH:'/usr/bin:/bin',HOME:'/root',DOCKER_HOST:'unix:///var/run/docker.sock'}});}catch(e){const obs={gate,esperado:'exit_0',encontrado:'sem_codigo',duracaoMs:Number((process.hrtime.bigint()-start)/1000000n),resultado:'falha',motivo:'invocacao_falhou'};pushObservation(obs);throw e;}
  const passed=r.status===0,reason=passed?null:r.error?.code==='ETIMEDOUT'?'gate_host_timeout':'gate_host_failed';
  const obs={gate,esperado:'exit_0',encontrado:Number.isInteger(r.status)?'exit_'+r.status:(r.error?.code==='ETIMEDOUT'?'timeout':'sem_codigo'),duracaoMs:Number((process.hrtime.bigint()-start)/1000000n),resultado:passed?'aprovado':'falha',motivo:reason};
  pushObservation(obs);
  if(!passed){try{ok(false,reason);}catch(e){e.gateObservation=obs;throw e;}}
  return r.stdout.trim();
 };
 const docker=(args,input,timeout)=>run('/usr/bin/docker',args,input,timeout);
 const model=()=>JSON.parse(docker([...core,'config','--format','json']));
 const inspect=name=>JSON.parse(docker(['inspect',name]))[0];
 let binding=null,boundStore,managedKeys=KEYS;
 const artifact=()=>binding?.artifact||{digest:IMAGE,imageId:IMAGE,ref:'local/optimus-ci-incremental@'+IMAGE};
 const hashes=()=>Object.fromEntries(files.map((f,i)=>{let raw=fs.readFileSync(f);if(binding&&i===1){const text=raw.toString('utf8'),matches=[...text.matchAll(/^    image:[^\n]*$/gm)];ok(matches.length===1,'gate_image_line_invalid');raw=Buffer.from(text.replace(/^    image:[^\n]*$/gm,'    image: <approved-image>'));}return [f,hash(raw)];}));
 const modelHash=m=>protectedModel(m,Boolean(binding),managedKeys),appHash=a=>protectedApp(a,Boolean(binding),managedKeys);
 function envFile(){
  const raw=JSON.parse(docker([...core,'config','--no-env-resolution','--format','json']));const backend=raw.services.backend;
  ok(Array.isArray(backend.env_file)&&backend.env_file.length===1,'single_existing_backend_env_file_required');
  const entry=backend.env_file[0],declared=path.resolve(config.directory,typeof entry==='string'?entry:entry.path),file=fs.realpathSync(declared);
  ok(!files.includes(file),'gate_env_is_compose_file');
  for(const [name,s]of Object.entries(raw.services)){if(name==='backend')continue;ok(!(s.env_file||[]).some(v=>{const f=path.resolve(config.directory,typeof v==='string'?v:v.path);return fs.existsSync(f)&&fs.realpathSync(f)===file;}),'gate_env_shared_with_other_service');}
  ok(!managedKeys.some(k=>Object.hasOwn(backend.environment||{},k)),'gate_overridden_in_compose');
  for(const f of files){ok(!fs.lstatSync(f).isSymbolicLink(),'compose_symlink_denied');const text=fs.readFileSync(f,'utf8');ok(!managedKeys.some(k=>text.includes('${'+k)||new RegExp('\\$'+k+'(?:\\W|$)').test(text)),'gate_interpolation_in_compose');}
  const stat=fs.lstatSync(file);ok(stat.isFile()&&!stat.isSymbolicLink(),'gate_env_symlink_denied');return file;
 }
 function sameImage(ref){return typeof ref==='string'&&([artifact().imageId,artifact().ref].includes(ref)||JSON.parse(docker(['image','inspect','--',ref]))[0].Id===artifact().imageId);}
 function selected(m){ok(m.services.backend.pull_policy==='never'&&sameImage(m.services.backend.image),'gate_image_unpinned');}
 function context(allowAbsent=false){
  const ids=docker(['ps','-a','--no-trunc','--quiet','--filter','label=com.docker.compose.project='+config.project,'--filter','label=com.docker.compose.service=backend']).split(/\s+/).filter(Boolean);ok(ids.length<=1&&(allowAbsent||ids.length===1),'gate_backend_not_unique');
  const app=ids.length?inspect(ids[0]):null,db=inspect(config.postgres),m=model();selected(m);
  if(app){ok(app.Name==='/'+config.backend&&app.Image===artifact().imageId,'gate_running_image_changed');if(binding){
   ok(sameImage(app.Config.Image),'gate_container_image_ref_changed');
   const image=JSON.parse(docker(['image','inspect',artifact().ref]))[0];ok(image.Id===artifact().imageId,'gate_image_inspect_mismatch');
   for(const k of IMAGE_LABELS){const actual=app.Config.Labels?.[k];
    const matches=k==='com.docker.compose.image'?matchesComposeImageLabel(actual,image,platform=>JSON.parse(docker(['image','inspect','--platform',platform,artifact().ref]))[0]):actual===image.Config?.Labels?.[k];
    ok(matches,'gate_image_label_drift');}
  }}
  ok(db.State.Running&&db.State.Health?.Status==='healthy','gate_postgres_unhealthy');return {app,db,m};
 }
 function runningHash(app){ok(app.Config.Labels['com.docker.compose.project.config_files']===files.join(','),'gate_compose_selection_changed');ok(docker([...core,'config','--hash','backend']).split(/\s+/).at(-1)===app.Config.Labels['com.docker.compose.config-hash'],'gate_running_compose_drift');}
 function healthy(ctx,expected,desired,integrityOnly=false){
  const {app,db,m}=ctx;ok(app&&(integrityOnly||(app.State.Running&&!app.State.OOMKilled&&app.RestartCount===0)),'gate_backend_unhealthy');
  ok(db.Id===expected.postgresId&&modelHash(m)===expected.modelHash&&appHash(app)===expected.appHash,'gate_protected_drift');
  ok(fingerprint(pick(envMap(app.Config.Env),managedKeys))===fingerprint(desired)&&fingerprint(pick(m.services.backend.environment||{},managedKeys))===fingerprint(desired),'gate_env_not_applied');runningHash(app);
  if(!integrityOnly){
   const httpStart=process.hrtime.bigint();
   const http=run('/usr/bin/curl',['--silent','--show-error','--output','/dev/null','--write-out','%{http_code}','--max-time','4','http://127.0.0.1:'+config.httpPort+'/']);
   const valid=/^[1-5][0-9]{2}$/.test(http),passed=http==='200';
   pushObservation({gate:'http_local',esperado:'http_200',encontrado:valid?'http_'+http:'sem_codigo',duracaoMs:Number((process.hrtime.bigint()-httpStart)/1000000n),resultado:passed?'aprovado':'falha',motivo:passed?null:'gate_http_unhealthy'});
   ok(passed,'gate_http_unhealthy');
  }
 }
 return {
  takeGateObservations(){const result=observations.splice(0);result.omitted=droppedObservations;droppedObservations=0;return result;},
  fence:(action,op)=>baseHost.fence(action,op),
  bind(current,store){managedKeys=keysFor(current?.desired);boundStore=store;if(current?.gateContinuation)binding=continuation(current,store);else binding=null;return this;},
  transition(current,target,store){authority(current,store);managedKeys=keysFor(current?.desired);binding={artifact:target};boundStore=store;return this;},
  read(integrityOnly=false){const ctx=context();return this.prepare(pick(envMap(ctx.app.Config.Env),managedKeys),undefined,true,integrityOnly).before;},
  verifyCurrent(current,integrityOnly=false){
   authority(current,boundStore);
   if(current.kind==='universal-gates'||current.gateContinuation){
    this.health(current,current.desired,integrityOnly);const raw=fs.readFileSync(current.before.envFile);
    const pin=fingerprint(current.desired)===fingerprint(current.before.flags)?current.before.envHash:current.before.nextEnvHash;
    ok(hash(raw)===pin,'gate_env_drift');const st=fs.statSync(current.before.envFile);ok(fingerprint({uid:st.uid,gid:st.gid,mode:st.mode&0o777})===fingerprint(current.before.envIdentity),'gate_env_permissions_changed');
   }else baseHost.health({digest:IMAGE,imageId:IMAGE,ref:current.release.candidate.ref},current.baseline);
  },
  prepare(desired,restore,allowNoChange=false,integrityOnly=false){
   validateFlags(desired);managedKeys=keysFor(desired);const file=envFile(),raw=fs.readFileSync(file),ctx=context(Boolean(restore)),current=pick(restore?ctx.m.services.backend.environment||{}:envMap(ctx.app.Config.Env),managedKeys);validateFlags(current);
   const environment=ctx.app?envMap(ctx.app.Config.Env):ctx.m.services.backend.environment||{};
   ok(environment.UNIVERSAL_EXECUTOR_ISOLATION===undefined||['','off','disabled','0','false'].includes(environment.UNIVERSAL_EXECUTOR_ISOLATION),'two_slots_forbidden');
   if(desired.SOLENOID_UNIVERSAL_MODE==='active')ok(['1','true','on','yes'].includes(String(environment.SOLENOID_ENABLED||'').toLowerCase())&&!['1','true','on','yes'].includes(String(environment.SOLENOID_SHADOW||'').toLowerCase()),'legacy_solenoid_not_active');
   const next=restore?restore.raw:rewriteEnv(raw,desired);
   const st=fs.statSync(file);
   const before={envFile:file,envHash:hash(raw),nextEnvHash:hash(next),protectedEnvHash:hash(stripGates(raw,managedKeys)),modelHash:modelHash(ctx.m),appHash:ctx.app?appHash(ctx.app):restore.original.appHash,postgresId:ctx.db.Id,composeHashes:hashes(),envIdentity:{uid:st.uid,gid:st.gid,mode:st.mode&0o777},flags:current};
   if(restore){ok(hash(raw)===restore.currentHash&&hash(stripGates(next,managedKeys))===before.protectedEnvHash&&before.protectedEnvHash===restore.original.protectedEnvHash&&before.modelHash===restore.original.modelHash&&before.appHash===restore.original.appHash&&before.postgresId===restore.original.postgresId&&fingerprint(before.composeHashes)===fingerprint(restore.original.composeHashes),'gate_restore_scope_changed');}
   else {ok(allowNoChange||fingerprint(current)!==fingerprint(desired),'gate_no_change');healthy(ctx,before,current,integrityOnly);}
   return {before,raw,next};
  },
  health(op,desired,integrityOnly=false){
   const start=process.hrtime.bigint();
   const allowed=['gate_compose_bytes_changed','gate_backend_not_unique','gate_backend_unhealthy','gate_postgres_unhealthy','gate_protected_drift','gate_env_not_applied','gate_running_compose_drift','gate_running_image_changed','gate_image_unpinned','gate_container_image_ref_changed','gate_image_inspect_mismatch','gate_image_label_drift','gate_compose_selection_changed','gate_host_failed','gate_host_timeout','gate_http_unhealthy'];
   const record=(result,reason)=>{pushObservation({gate:'continuidade',esperado:'aprovado',encontrado:result==='aprovado'?'aprovado':reason,resultado:result,duracaoMs:Number((process.hrtime.bigint()-start)/1000000n),motivo:result==='falha'?reason:null});};
   try{managedKeys=keysFor(desired);ok(fingerprint(hashes())===fingerprint(op.before.composeHashes),'gate_compose_bytes_changed');healthy(context(),op.before,desired,integrityOnly);record('aprovado',null);}
   catch(e){record('falha',allowed.includes(e.maintenanceReason)?e.maintenanceReason:'falha_nao_identificada');throw e;}
  },
  recoveryCheck(op){
   managedKeys=keysFor(op.before.flags);
   ok(envFile()===op.before.envFile&&fingerprint(hashes())===fingerprint(op.before.composeHashes),'gate_compose_or_path_changed');
   const raw=fs.readFileSync(op.before.envFile);ok([op.before.envHash,op.before.nextEnvHash].includes(hash(raw))&&hash(stripGates(raw,managedKeys))===op.before.protectedEnvHash,'gate_env_drift');
   const st=fs.statSync(op.before.envFile),identity={uid:st.uid,gid:st.gid,mode:st.mode&0o777};ok(fingerprint(identity)===fingerprint(op.before.envIdentity)||(identity.uid===0&&identity.gid===0&&identity.mode===0o600),'gate_env_permissions_changed');
   const ctx=context(true);ok(ctx.db.Id===op.before.postgresId&&modelHash(ctx.m)===op.before.modelHash,'gate_protected_drift');if(ctx.app)ok(appHash(ctx.app)===op.before.appHash,'gate_container_drift');
  },
  switch(op,raw,desired){
   const s=baseHost.fence('status');ok(s.state==='DRAINED'&&s.owner==='maintenance:'+op.id&&s.generation===op.generation&&s.epoch===op.epoch&&s.claimed===0&&s.sendStarted===0&&!s.epochMismatch,'gate_fence_not_drained');
   this.recoveryCheck(op);const file=op.before.envFile;atomicWrite(file,raw);fs.chownSync(file,op.before.envIdentity.uid,op.before.envIdentity.gid);fs.chmodSync(file,op.before.envIdentity.mode);
   const ctx=context(true);ok(modelHash(ctx.m)===op.before.modelHash&&fingerprint(pick(ctx.m.services.backend.environment||{},managedKeys))===fingerprint(desired),'gate_resolved_delta_outside_scope');
   if(ctx.app){try{healthy(ctx,op.before,desired);return;}catch{}}
   docker([...core,'up','-d','--no-deps','--no-build','--pull','never','--force-recreate','backend'],undefined,75000);
  }
 };
}
function createController({host,journal,store,audit,wait,attempts=24}){
 const save=(op,phase)=>{const value={...op,phase};journal.write(value);audit({kind:'universal-gates',operation:op.id,phase,generation:op.generation,epoch:op.epoch,image:op.target});return value;};
 function owned(op,s){ok(s.ok===true&&!s.epochMismatch&&s.epoch===op.epoch&&(!s.fenceEpoch||s.fenceEpoch===op.epoch)&&s.generation===op.generation&&s.owner==='maintenance:'+op.id,'gate_fence_authority_changed');return s;}
 async function drain(op){for(let i=0;i<attempts;i++){const s=owned(op,host.fence('status'));if(s.state==='DRAINED'&&s.claimed===0&&s.sendStarted===0)return;ok(s.state==='DRAINING','gate_fence_state_invalid');if(s.claimed===0&&s.sendStarted===0){const c=owned(op,host.fence('confirm',op));ok(c.state==='DRAINED'&&c.claimed===0&&c.sendStarted===0,'gate_drain_not_confirmed');return;}await wait();}throw Error('gate_drain_timeout');}
 async function health(op,desired){for(let i=0;i<12;i++){owned(op,host.fence('status'));try{host.health(op,desired);return;}catch(e){if(i===11)throw e;await wait();}}}
 function result(op){return {id:op.id,phase:op.phase,generation:op.generation,epoch:op.epoch,target:op.target,gates:op.desired,rootRequestId:op.gateRoot.requestId};}
 function finish(op,desired,phase){owned(op,host.fence('status'));host.health(op,desired);op=save({...op,desired,completion:phase},'gate_release_pending');ok(owned(op,host.fence('release',op)).state==='OPEN','gate_release_failed');host.health(op,desired);op=save(op,phase);return result(op);}
 async function execute(request,restoring=false,restore){
  const current=journal.read();authority(current,store);const prepared=host.prepare(request.desired,restore);ok(fingerprint(prepared.before)===fingerprint(request.before),'gate_preflight_changed');
  const op={kind:'universal-gates',id:randomUUID(),phase:'gate_drain_pending',generation:current.generation+1,epoch:current.epoch,target:current.target,...(current.gateContinuation?{gateContinuation:current.gateContinuation}:{}),requestId:request.id,before:prepared.before,desired:request.desired,previous:current,completion:restoring?'rolled_back':'open'};
  const s=host.fence('status');ok(s.ok===true&&s.state==='OPEN'&&s.generation===current.generation&&s.epoch===EPOCH&&!s.epochMismatch,'gate_fence_not_open');
  op.gateRoot=current.gateRoot||{operationId:op.id,requestId:request.id,envHash:op.before.envHash};
  if(keysFor(request.desired).length>KEYS.length&&!continuation(current,store).record.autoCleanOrigin){
   const previous=continuation(current,store).record;
   op.gateContinuation=store.saveContinuation({...previous,operationId:op.id,previousOperation:current.id,before:prepared.before,desired:request.desired,autoCleanOrigin:pick(prepared.before.flags,AUTO_KEYS),configRequestId:request.id});
  }
  store.create(op,prepared.raw,prepared.next);save(op,op.phase);
  try{owned(op,host.fence('drain',{...op,generation:current.generation}));await drain(op);save(op,'gate_switch_pending');host.switch(op,prepared.next,request.desired);await health(op,request.desired);return finish(op,request.desired,op.completion);}
  catch(error){try{error.maintenanceRecovery=await this.recover(op.id);}catch(e){error.maintenanceRecovery={id:op.id,phase:journal.read()?.phase,reason:e.maintenanceReason||'gate_recovery_required'};}if(error.maintenanceRecovery.phase==='open')return {...error.maintenanceRecovery,recoveredCommittedOperation:true};throw error;}
 }
 return {
  apply:execute,
  async recover(id){
   let op=journal.read();ok(op?.kind==='universal-gates'&&op.id===id&&!['open','rolled_back','abandoned'].includes(op.phase),'gate_operation_not_recoverable');store.verify(op);host.recoveryCheck(op);let s=host.fence('status');
   if(op.phase==='gate_drain_pending'&&s.state==='OPEN'&&s.generation===op.generation-1&&s.epoch===op.epoch&&!s.epochMismatch){host.health(op,op.before.flags);save({...op,generation:op.previous.generation,desired:op.before.flags},'abandoned');return result(journal.read());}
   if(op.phase==='gate_redrain_pending'&&s.state==='OPEN'&&s.generation===op.generation-1&&s.epoch===op.epoch&&!s.epochMismatch)s=host.fence('drain',{...op,generation:op.generation-1});
   owned(op,s);
   if(op.phase==='gate_release_pending'&&s.state==='OPEN'){
    try{host.health(op,op.desired);save(op,op.completion);return result(journal.read());}
    catch{op=save({...op,generation:op.generation+1,recoveryDrain:true},'gate_redrain_pending');owned(op,host.fence('drain',{...op,generation:op.generation-1}));}
   }
   await drain(op);save(op,'gate_rollback_pending');host.switch(op,store.original(op),op.before.flags);await health(op,op.before.flags);return finish(op,op.before.flags,'rolled_back');
  },
  result:()=>result(journal.read())
 };
}
function createStore(directory='/var/lib/optimus-maintenance'){
 const folder=id=>{ok(opId.test(id),'gate_operation_id_invalid');return path.join(directory,'gates-'+id);};
 function trusted(file){for(let p=file;;p=path.dirname(p)){const s=fs.lstatSync(p);ok(!s.isSymbolicLink()&&s.uid===0&&!(s.mode&0o022),'gate_snapshot_untrusted');if(p===directory)break;ok(p!==path.dirname(p),'gate_snapshot_outside_store');}}
 return {
  create(op,original,next){
   const dir=folder(op.id);fs.mkdirSync(dir,{mode:0o700});
   fs.writeFileSync(path.join(directory,'gates-used-'+op.requestId+'.json'),JSON.stringify({operationId:op.id}),{flag:'wx',mode:0o600});
   atomicWrite(path.join(dir,'original.env'),original);atomicWrite(path.join(dir,'next.env'),next);
   atomicWrite(path.join(dir,'snapshot.json'),JSON.stringify(op));
  },
  saveContinuation(record){ok(opId.test(record.operationId),'gate_operation_id_invalid');const dir=folder(record.gateRoot.operationId);trusted(path.join(dir,'snapshot.json'));const f=path.join(dir,'image-'+record.operationId+'.json');fs.writeFileSync(f,JSON.stringify(record),{flag:'wx',mode:0o600});const fd=fs.openSync(f,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}const parent=fs.openSync(dir,'r');try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}return {operationId:record.operationId,sha256:fingerprint(record)};},
  loadContinuation(id,rootId){ok(opId.test(id),'gate_operation_id_invalid');const file=path.join(folder(rootId),'image-'+id+'.json');trusted(file);return JSON.parse(fs.readFileSync(file));},
  load(id){const f=path.join(folder(id),'snapshot.json');trusted(f);return JSON.parse(fs.readFileSync(f));},
  original(op){const f=path.join(folder(op.id),'original.env');trusted(f);const b=fs.readFileSync(f);ok(hash(b)===op.before.envHash,'gate_original_snapshot_changed');return b;},
  verify(op){const saved=this.load(op.id);for(const k of ['id','requestId','epoch','target','before','previous','gateRoot'])ok(fingerprint(saved[k])===fingerprint(op[k]),'gate_journal_changed');ok(op.generation===saved.generation||op.recoveryDrain===true&&op.generation===saved.generation+1,'gate_recovery_generation_changed');this.original(op);const f=path.join(folder(op.id),'next.env');trusted(f);ok(hash(fs.readFileSync(f))===op.before.nextEnvHash,'gate_next_snapshot_changed');}
 };
}
function requestFile(id){ok(releaseId.test(id),'gate_request_id_invalid');return '/etc/optimus-maintenance/releases/'+id+'.gates.json';}
function readApproval(id,current,policy,restoring=false){const file=requestFile(id),stat=fs.lstatSync(file);ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===0&&!(stat.mode&0o077),'gate_approval_untrusted');const request=approve(JSON.parse(fs.readFileSync(file)),fs.readFileSync('/etc/optimus-maintenance/release-approval.pub.pem'),current,policy,restoring);ok(request.id===id,'gate_request_id_mismatch');return request;}
function rootSnapshot(current,store,policy){
 ok((current.kind==='universal-gates'||current.gateContinuation)&&current.gateRoot,'gate_root_missing');const root=store.load(current.gateRoot.operationId);store.verify(root);
 const approval=readApproval(root.requestId,null,policy,true);ok(root.requestId===current.gateRoot.requestId&&root.before.envHash===current.gateRoot.envHash&&approval.before.envHash===root.before.envHash&&root.target===IMAGE&&root.epoch===EPOCH,'gate_root_snapshot_changed');
 const record=current.gateContinuation?continuation(current,store).record:null;
 return {root:record?{...root,before:{...root.before,...Object.fromEntries(PROTECTED.map(k=>[k,record.before[k]])),flags:{...root.before.flags,...(record.autoCleanOrigin||{})}}}:root,raw:store.original(root)};
}
function makeRequest({id,stage,current,policy,host,store=createStore(),now=Date.now()}){
 authority(current,store);host.bind?.(current,store);ok(releaseId.test(id)&&isStage(stage),'gate_request_invalid');host.verifyCurrent(current);
 const bridge=isConfigStage(stage)&&keysFor(current.desired).length===KEYS.length;
 if(bridge){ok(current.gateContinuation&&current.generation>=52,'auto_clean_requires_published_continuity');const {root}=rootSnapshot(current,store,policy),before=host.read();for(const k of PROTECTED)ok(fingerprint(root.before[k])===fingerprint(before[k]),'gate_root_protected_drift');}
 const prepared=host.prepare(desiredForStage(stage,current.desired));
 if(!bridge&&(current.kind==='universal-gates'||current.gateContinuation)){
  const {root}=rootSnapshot(current,store,policy);for(const k of ['protectedEnvHash','modelHash','appHash','postgresId','composeHashes'])ok(fingerprint(root.before[k])===fingerprint(prepared.before[k]),'gate_root_protected_drift');
 }else if(!bridge)ok(Object.values(prepared.before.flags).every(v=>v===null||v===''||v==='off'),'initial_gates_not_dormant');
 return {version:1,kind:'universal-gates',id,purpose:policy.purpose+':universal-gates',profile:policy.profile,approvedAt:new Date(now).toISOString(),expiresAt:new Date(now+3600000).toISOString(),base:{operationId:current.id,generation:current.generation,epoch:EPOCH,image:current.target},stage,desired:desiredForStage(stage,current.desired),before:prepared.before,root:current.gateRoot||null,rollbackAuthorized:true};
}
async function dispatch({action,id,config,journal,host:baseHost,audit,wait}){
 const host=createGateHost(config.host,baseHost),store=createStore(),controller=createController({host,journal,store,audit,wait});
 if(action==='gates-recover'){host.bind(journal.read(),store);return controller.recover(id);}
 const current=journal.read();host.bind(current,store);
 if(action==='gates-revert'){
  authority(current,store);ok(current.gateRoot?.requestId===id,'gate_revert_foreign_root');
  const {root,raw}=rootSnapshot(current,store,config.policy);
  // The original signed, consumed operation authorizes only exact restoration;
  // its activation expiry cannot prevent emergency return to that snapshot.
  const currentHash=fingerprint(current.desired)===fingerprint(current.before.flags)?current.before.envHash:current.before.nextEnvHash;
  const restore={raw,original:root.before,currentHash};const desired=root.before.flags;
  if(currentHash===root.before.envHash&&fingerprint(current.desired)===fingerprint(desired)){host.verifyCurrent(current);return {id:current.id,phase:current.phase,generation:current.generation,epoch:EPOCH,target:current.target,gates:desired,fullGateReversal:true,alreadyRestored:true};}
  const prepared=host.prepare(desired,restore);
  const internal={id:'revert-'+randomUUID(),before:prepared.before,desired};return {...await controller.apply(internal,true,restore),fullGateReversal:true};
 }
 ok(['gates-preflight','gates-apply'].includes(action),'gate_action_invalid');const request=readApproval(id,current,config.policy);
 host.verifyCurrent(current);const p=host.prepare(request.desired);ok(fingerprint(p.before)===fingerprint(request.before),'gate_signed_snapshot_changed');
 if(action==='gates-preflight'){
  const s=host.fence('status');ok(s.ok===true&&s.state==='OPEN'&&s.generation===current.generation&&s.epoch===EPOCH&&!s.epochMismatch,'gate_fence_not_open');
  return {phase:'gate_preflight_ok',generation:current.generation,epoch:EPOCH,target:current.target,before:p.before.flags,desired:request.desired,rollbackAuthorized:true};
 }
 return controller.apply(request);
}
module.exports={AUTO_KEYS,CONFIG_STAGES,keysFor,isStage,isConfigStage,desiredForStage,validateFlags,continuation,PROTECTED,KEYS,IMAGE,EPOCH,INITIAL,STAGES,flags,pick,envMap,stripGates,rewriteEnv,protectedModel,protectedApp,authority,validateRequest,approve,createGateHost,createController,createStore,makeRequest,dispatch,rootSnapshot};
