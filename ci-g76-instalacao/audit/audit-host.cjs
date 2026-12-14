"use strict";
const fs=require('node:fs'),crypto=require('node:crypto'),cp=require('node:child_process');
const {requireOk}=require('./deployment.cjs');
const ROOT='/etc/optimus-maintenance';
const {label}=require('./audit-v2.cjs');
function protectedFile(file, maxBytes=1024*1024) {
  const st=fs.lstatSync(file);
  requireOk(st.isFile()&&!st.isSymbolicLink()&&st.uid===0&&!(st.mode&0o022)&&st.size<=maxBytes,'audit_host_file_denied');
  return fs.readFileSync(file,'utf8');
}
const code=x=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_.:-]{0,100}$/.test(x)&&!/token|cookie|password|secret|bearer|tel_|eyJ/i.test(x)?x:null;
function sanitizeLog(text,salt) {
  const rows=[];let omitted=0;
  for(const line of text.split('\n')){
    const at=line.indexOf('{');let row;
    try{row=JSON.parse(line.slice(at));}catch{omitted++;continue;}
    const out={};
    for(const key of ['operacao','evento','erroCodigo','etapa','status','motivo','capability']) if(code(row[key]))out[key]=row[key];
    if(typeof row.erroCodigo==='string'&&/^[0-9A-Z]{5}$/.test(row.erroCodigo))out.erroCodigo=row.erroCodigo;
    if(row.erroCodigo==='42702'){
      const m=String(row.erroMensagem||'').match(/^column reference "([a-zA-Z_][a-zA-Z0-9_]{0,63})" is ambiguous$/);
      if(m)out.ambiguousColumn=code(m[1]);
    }
    for(const key of ['tempoMs','tempoPoolMs','tempoSqlMs','poolWaitingAntes','poolMaxAntes','duracaoMs']) if(typeof row[key]==='number'&&Number.isFinite(row[key]))out[key]=row[key];
    const recurring=row.operacao==='auto_clean_recorrente'||row.origem==='auto_clean_recorrente';
    const stage=row.etapa||row.stage;
    if(recurring && ['jobs','ofertas','links','eventos_brutos','historico','processamentos_orfaos','eventos_comerciais_orfaos'].includes(stage)){
      out.operacao='auto_clean_recorrente';out.etapa=stage;
      if(typeof row.ok==='boolean')out.ok=row.ok;
      else if(typeof row.failOpen==='boolean')out.ok=!row.failOpen;
      if(typeof out.ok==='boolean')out.status=out.ok?'concluido':'falha';
      if(typeof row.erroTipo==='string'&&/^[0-9A-Z]{5}$/.test(row.erroTipo))out.erroCodigo=row.erroTipo;
      for(const key of ['mutacoes','protegidos']) if(Number.isSafeInteger(row[key])&&row[key]>=0&&row[key]<=1000000)out[key]=row[key];
      const timestamp=line.match(/^(\d{4}-\d\d-\d\dT[0-9:.]+Z) /)?.[1];
      if(timestamp&&Number.isFinite(Date.parse(timestamp)))out.timestamp=new Date(timestamp).toISOString();
    }
    if(typeof row.ok==='boolean')out.ok=row.ok;
    if(typeof row.timestamp==='string'&&Number.isFinite(Date.parse(row.timestamp)))out.timestamp=new Date(row.timestamp).toISOString();
    if(!Object.keys(out).length){omitted++;continue;}
    out.recordRef=crypto.createHmac('sha256',salt).update(line).digest('hex').slice(0,20);
    rows.push(out);
  }
  return {rows,omitted};
}
function runHost(request,policy,invoke=cp.spawnSync) {
  const started=Date.now();
  requireOk(policy.enabled===true&&/^[a-f0-9]{64}$/.test(policy.salt||''),'audit_host_disabled');
  const action=request.action;
  requireOk(['health','stats','service-logs','releases','config','operation-result'].includes(action),'audit_host_action_denied');
  // No caller-supplied command, path, service or Docker flag enters this list.
  const containers=policy.containers;
  requireOk(Array.isArray(containers)&&containers.length<=8&&containers.every(c=>/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/.test(c)),'audit_host_containers_invalid');
  const docker=args=>{
    const remaining=5000-(Date.now()-started);requireOk(remaining>0,'audit_host_timeout');
    const r=invoke('/usr/bin/docker',args,{encoding:'utf8',timeout:remaining,maxBuffer:1024*1024,
      env:{PATH:'/usr/bin:/bin',HOME:'/var/empty',DOCKER_HOST:'unix:///var/run/docker.sock'}});
    requireOk(!r.error&&r.status===0,'audit_host_unavailable');return args[0]==='logs' ? r.stdout+'\n'+r.stderr : r.stdout;
  };
  if(action==='health')return {ok:true,readOnly:true,rows:containers.map(name=>{
    const [r]=JSON.parse(docker(['inspect','--type','container',name]));
    return {name,status:r.State?.Status,health:r.State?.Health?.Status||null,restarts:r.RestartCount,oom:r.State?.OOMKilled===true,
      image:/^sha256:[a-f0-9]{64}$/.test(r.Image)?r.Image:null,startedAt:r.State?.StartedAt||null};
  })};
  if(action==='stats')return {ok:true,readOnly:true,rows:docker(['stats','--no-stream','--format','{{json .}}',...containers]).trim().split('\n').filter(Boolean).map(line=>{
    const r=JSON.parse(line);return {name:r.Name,cpu:r.CPUPerc,memory:r.MemUsage,memoryPercent:r.MemPerc,pids:r.PIDs};
  })};
  if(action==='service-logs'){
    requireOk(request.workspace==='platform','audit_host_log_scope_denied');
    const limit=Math.min(200,Number(request.limit)||50);
    return {ok:true,readOnly:true,rows:containers.map(name=>({name,...sanitizeLog(docker(['logs','--timestamps','--since',request.from,'--until',request.to,'--tail',String(limit),name]),policy.salt)})),
      semantics:'bounded service-level sample; no raw messages, SQL text, environment or client credentials'};
  }
  if(action==='operation-result'){
    requireOk(request.workspace==='platform' && policy.operationRead===true,'audit_operation_scope_denied');
    const op=JSON.parse(protectedFile('/var/lib/optimus-maintenance/current.json'));
    const config=JSON.parse(protectedFile(ROOT+'/deploy.json'));
    const release=op.release||{}, base=release.base||{}, candidate=release.candidate||{};
    const img=v=>typeof v==='string' && /^sha256:[a-f0-9]{64}$/.test(v)?v:null;
    const source=v=>typeof v==='string' && /^[a-f0-9]{40}$/.test(v)?v:null;
    const id=v=>typeof v==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)?v:null;
    const qualified=(config.automaticRollbackTargets||[]).filter(t=>t.epoch===op.epoch && t.sourceSha===release.baseSha && img(t.image) && t.image===base.imageId && t.rejectedSourceSha===release.sourceSha && img(t.rejectedImage) && t.rejectedImage===candidate.imageId && /^[0-9a-f]{64}$/.test(t.validationSha256||''));
    const [backend]=JSON.parse(docker(['inspect','--type','container','optimus-backend']));
    const [postgres]=JSON.parse(docker(['inspect','--type','container','optimus-postgres']));
    let localHttp=null;
    if(Number.isInteger(config.host?.httpPort)&&config.host.httpPort>0&&config.host.httpPort<=65535){
      const remaining=5000-(Date.now()-started);
      if(remaining>0){const probe=invoke('/usr/bin/curl',['--silent','--show-error','--output','/dev/null','--write-out','%{http_code}','--max-time','3','http://127.0.0.1:'+config.host.httpPort+'/'],{encoding:'utf8',timeout:remaining,maxBuffer:1024,env:{PATH:'/usr/bin:/bin',HOME:'/var/empty'}});if(!probe.error&&probe.status===0&&/^[1-5][0-9]{2}$/.test(String(probe.stdout||'').trim()))localHttp=Number(probe.stdout.trim());}
    }
    const diag=op.gateDiagnostics||{}, knownGates=['http_local','docker_inspect','docker_ps','docker_image_inspect','docker_compose','docker_outro','continuidade','saude_backend'];
    const safeGateReasons=['gate_compose_bytes_changed','gate_backend_not_unique','gate_backend_unhealthy','gate_postgres_unhealthy','gate_protected_drift','gate_env_not_applied','gate_running_compose_drift','gate_running_image_changed','gate_image_unpinned','gate_container_image_ref_changed','gate_image_inspect_mismatch','gate_image_label_drift','gate_compose_selection_changed','gate_host_failed','gate_host_timeout','gate_http_unhealthy','backend_not_unique','backend_or_postgres_unhealthy','backend_http_unhealthy','compose_image_not_pinned','backend_image_changed','postgres_changed','falha_nao_identificada'];
    const entries=Array.isArray(diag.entries)?diag.entries.slice(-256).filter(e=>knownGates.includes(e.gate)&&['exit_0','http_200','aprovado'].includes(e.esperado)&&(/^(exit_[0-9]{1,3}|http_[1-5][0-9]{2}|timeout|sem_codigo|aprovado|falha_nao_identificada)$/.test(e.encontrado||'')||safeGateReasons.includes(e.encontrado))&&['aprovado','falha'].includes(e.resultado)&&Number.isSafeInteger(e.duracaoMs)&&e.duracaoMs>=0&&e.duracaoMs<=3600000).map(e=>({gate:e.gate,esperado:e.esperado,encontrado:e.encontrado,duracaoMs:e.duracaoMs,resultado:e.resultado,motivo:[...safeGateReasons,'invocacao_falhou'].includes(e.motivo)?e.motivo:null})):[];
    const decision=['recuperacao_tentada','motivo_fora_dos_gatilhos','nao_avaliado'].includes(diag.rollbackDecision)?diag.rollbackDecision:null;
    return {ok:true,readOnly:true,operacao:id(op.id),geracao:Number.isSafeInteger(op.generation)?op.generation:null,
      fase:['open','rolled_back','abandoned','drain_pending','switch_pending','release_pending','post_open_rollback_pending','rollback_pending'].includes(op.phase)?op.phase:'other',
      codigo:source(op.sourceSha),imagem:img(op.target),vinculosQualificados:qualified.length,
      saude:{backend:{status:backend.State?.Status==='running'?'running':'other',restarts:Number.isSafeInteger(backend.RestartCount)?backend.RestartCount:null,oom:backend.State?.OOMKilled===true,imagem:img(backend.Image)},postgres:{health:postgres.State?.Health?.Status==='healthy'?'healthy':'other'}},
      gates:entries,omitidos:Number.isSafeInteger(diag.omitted)&&diag.omitted>=0?diag.omitted:null,elegibilidade:typeof diag.recoveryEligible==='boolean'?diag.recoveryEligible:null,motivoRollback:decision,
      detalhe:entries.length?'registrado':'nao_registrado_no_estado_atual',httpLocal:localHttp};
  }
  if(action==='releases'){
    const current=JSON.parse(protectedFile('/var/lib/optimus-maintenance/current.json'));
    const rows=[current];
    const ids=fs.readdirSync(ROOT+'/releases').filter(id=>/^[a-z0-9][a-z0-9-]{0,63}\.json$/.test(id)).sort((a,b)=>fs.statSync(ROOT+'/releases/'+b).mtimeMs-fs.statSync(ROOT+'/releases/'+a).mtimeMs).slice(0,20).map(id=>id.slice(0,-5));
    for(const id of ids){
      requireOk(/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id),'audit_release_id_denied');
      const envelope=JSON.parse(protectedFile(ROOT+'/releases/'+id+'.json'));
      if(typeof envelope.payload==='string'){
        const r=JSON.parse(Buffer.from(envelope.payload,'base64').toString('utf8'));
        rows.push({id:r.id,sourceSha:r.sourceSha,base:r.base?.digest,candidate:r.candidate?.digest});
      }
    }
    return {ok:true,readOnly:true,rows:rows.map(r=>Object.fromEntries(['id','sourceSha','base','candidate','generation','phase','target','epoch'].filter(k=>r[k]!==undefined).map(k=>[k,r[k]])))};
  }
  const selected=(policy.configFiles||[]).filter(c=>c.workspace===request.workspace);
  return {ok:true,readOnly:true,rows:selected.map(c=>{
    requireOk(typeof policy.dataRoot==='string'&&typeof c.path==='string'&&c.path.startsWith(policy.dataRoot+'/clientes/'+c.owner+'/')&&!c.path.includes('..')&&['radar-config.json','config.json','destinos.json','teleradar-sources.json','teleradar-operational-config.json'].includes(c.path.split('/').at(-1)),'audit_config_file_denied');
    const real=fs.realpathSync(c.path);requireOk(real===c.path,'audit_config_symlink_denied');
    requireOk(fs.statSync(c.path).isFile()&&fs.statSync(c.path).size<=1024*1024,'audit_config_size_denied');
    const r=JSON.parse(fs.readFileSync(c.path,{encoding:'utf8'}));
    return {configRef:code(c.name),values:projectConfig(r,c.owner,policy.salt)};
  }),semantics:selected.length?'approved operational fields only':'no approved config adapter; unavailable, not an empty configuration',available:selected.length>0};
}
function projectConfig(r,owner,salt){
  const ref=x=>crypto.createHmac('sha256',salt).update(String(x)).digest('hex').slice(0,20);
  const safe=r=>Object.fromEntries(['monitoramentoAtivo','horarioInicio','horarioFim','ativo','intervaloMinutos','turboAtivo','solenoideAuto'].filter(k=>typeof r[k]==='boolean'||(typeof r[k]==='number'&&Number.isFinite(r[k]))||(typeof r[k]==='string'&&/^\d\d:\d\d$/.test(r[k]))).map(k=>[k,r[k]]));
  const out={...safe(r)};
  if(Array.isArray(r.categoriasPermitidas))out.categories=r.categoriasPermitidas.map(code).filter(Boolean).slice(0,100);
  out.groups=[];
  for(const session of Array.isArray(r.sessoesWhatsappMonitoradas)?r.sessoesWhatsappMonitoradas:[])
    for(const g of Array.isArray(session.gruposMonitorados)?session.gruposMonitorados:[])out.groups.push({source:'whatsapp',groupRef:ref(g.remoteJid||g.id||''),label:label(g.nome||g.title),sessionRef:ref(session.sessaoId||''),enabled:g.ativo!==false});
  for(const g of Array.isArray(r.telegramMonitorados)?r.telegramMonitorados:[])out.groups.push({source:'telegram',groupRef:ref(g.chatId||g.id||''),label:label(g.nome||g.title),enabled:g.ativo!==false});
  out.monitoredGroupsAvailable=Array.isArray(r.sessoesWhatsappMonitoradas)||Array.isArray(r.telegramMonitorados)||!!r.entries;
  if(r.entries&&typeof r.entries==='object'){
    out.contexts=[];
    for(const [key,value] of Object.entries(r.entries).slice(0,500)){
      let ctx=value?.context;
      if(!ctx){try{const parts=JSON.parse(Buffer.from(key.split('.v1.')[1],'base64url').toString('utf8'));ctx={clientId:parts[0],workspaceId:parts[1]};}catch{continue;}}
      if(ctx.clientId!==owner||ctx.workspaceId!==owner)continue;
      out.contexts.push(safe(value));
      if(value.chatId)out.groups.push({source:'telegram',groupRef:ref(value.chatId),label:label(value.title),enabled:value.enabled===true});
    }
  }
  out.destinationsAvailable=Array.isArray(r)||Array.isArray(r.destinos);
  const dest=Array.isArray(r)?r:Array.isArray(r.destinos)?r.destinos:[];
  out.destinations=dest.slice(0,100).map(d=>({destinationRef:ref(d.id||d.destinationId||d.nome||''),enabled:d.ativo===true,categories:Array.isArray(d.categorias)?d.categorias.map(code).filter(Boolean):[],marketplaces:Array.isArray(d.marketplaces)?d.marketplaces.map(code).filter(Boolean):[]}));
  out.groups=out.groups.slice(0,200);return out;
}
if(require.main===module){
  try{
    requireOk(process.getuid()===0&&process.env.SUDO_USER==='optimus-audit'&&process.argv.length===2,'audit_host_identity_denied');
    const input=Buffer.alloc(2049);let length=0;
    while(length<input.length){const n=fs.readSync(0,input,length,input.length-length);if(!n)break;length+=n;}
    requireOk(length<=2048,'audit_host_input_too_large');const raw=input.subarray(0,length).toString('utf8');
    const request=JSON.parse(raw),{parse}=require('./audit-v2.cjs');
    const normalized=parse([request.action,request.workspace,request.from,request.to,String(request.limit)]);
    const profile=JSON.parse(protectedFile(ROOT+'/audit/optimus-audit.json'));
    requireOk(profile.enabled!==false&&profile.hostRead===true&&(normalized.workspace==='platform'?profile.platformRead===true:profile.workspaces.includes(normalized.workspace)),'workspace_denied');
    if(normalized.action==='operation-result')requireOk(profile.operationRead===true,'audit_operation_scope_denied');
    const policy=JSON.parse(protectedFile(ROOT+'/audit-host.json')); 
    const log=cp.spawnSync('/usr/bin/logger',['--tag','optimus-maintenance-v1','--',JSON.stringify({principal:'optimus-audit',profile:'audit-host',action:normalized.action,outcome:'requested'})],{timeout:2000,stdio:'ignore'});
    requireOk(log.status===0,'audit_unavailable');
    const r=runHost(normalized,policy);const out=JSON.stringify(r);
    requireOk(Buffer.byteLength(out)<=1024*1024,'audit_host_output_too_large');process.stdout.write(out+'\n');
  }catch(e){process.stderr.write(JSON.stringify({ok:false,reason:e.maintenanceReason||'audit_host_unavailable'})+'\n');process.exitCode=1;}
}
module.exports={sanitizeLog,runHost,projectConfig};
