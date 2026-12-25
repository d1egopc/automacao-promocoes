'use strict';
// Pure planning inside the existing Solenoid. No SQL, timer, capture or sends.
const destinos=require('../../utils/destinos');
const {resolverCadenciaDestino}=require('../engine/cadencia.service');
const {avaliarFrescorPreImporter}=require('../engine/frescor-pre-importer.service');
const {classificarTurboComercialCandidato}=require('../engine/turbo-classification.candidate');
const flow=()=>require('../engine/flow-manager/flow-manager.service');
const capacity=(...args)=>require('../engine/ofc/absorption-gate.service').capacidadeDestinoShadow(...args);
const list=v=>Array.isArray(v)?v:[],time=v=>v==null?null:new Date(v).getTime(),quiet={log(){}};
function originOf(j){
 const s=[j.evento_origem_tipo,j.evento_origem,j.origemFluxo,j.metadata?.origemFluxo].join(' ').toLowerCase();
 return /clonador|manual/.test(s)?null:/teleradar|telegram/.test(s)?'teleradar':/radar|whatsapp/.test(s)?'radar':null;
}
async function readOriginModes(readers={}){
 return Object.fromEntries(await Promise.all(['radar','teleradar'].map(async k=>{
  try{const cfg=await readers[k]();return [k,typeof cfg?.solenoideAuto==='boolean'?cfg.solenoideAuto:null];}catch(_){return [k,null];}
 })));
}
function unknown(workspaceId,reason){return {workspaceId,known:false,reason,deficit:null,destinations:[]};}
function deadline(offer,now){
 const commercial=Date.parse(flow().avaliarFrescorComercialOferta({oferta:offer},{agoraMs:now}).expiraEmComercial);
 const explicit=time(offer.expiraEm||offer.metadata?.flowOperacional?.expiraEm);
 return Math.min(Number.isFinite(explicit)?explicit:Infinity,commercial);
}
function jobOffer(j){const m=j.metadata&&typeof j.metadata==='object'?j.metadata:{};
 return {...m,titulo:j.titulo||m.titulo||j.evento_titulo||'',marketplace:j.marketplace||j.marketplace_detectado,
  categoria:j.categoria||m.categoria||j.evento_metadata?.categoria||m.categoriaProduto||m.metadataEvento?.categoria,metadata:m,job_metadata:m,evento_metadata:j.evento_metadata,
  origemFluxo:j.origemFluxo,capturadoEm:j.evento_capturado_em};}
function accepts(d,o){return destinos.destinoAceitaOferta(d,o,{logger:quiet});}
function withinWindow(d,at){
 // Per-plan, bounded memo of the existing schedule contract. No configuration
 // or result survives a new SQL/context evaluation; minute precision matches
 // destinoDentroHorario, including overnight windows and Sao Paulo timezone.
 if(!Number.isFinite(at))return false;
 const c=d.config,start=c.horarioInicio||c.horaInicio||c.horaInicial||c.inicio||c.horarioInicial||'00:00';
 const end=c.horarioFim||c.horaFim||c.horaFinal||c.fim||c.horarioFinal||'23:59';
 // Exact all-day case of the existing contract: every Sao Paulo minute fits.
 // Avoid allocating Intl formatters for the overwhelmingly common default.
 if(String(start)==='00:00'&&String(end)==='23:59')return true;
 const key=Math.floor(at/60000),memo=d.windowMemo;
 if(memo?.has(key))return memo.get(key);
 const value=destinos.destinoDentroHorario(d.config,at);
 if(memo){if(memo.size>=64)memo.clear();memo.set(key,value);}return value;
}
function nextOpportunity(d,offer,now,available=now){
 const c=resolverCadenciaDestino({destino:d.config,configCliente:d.customerConfig,configGlobal:d.globalConfig,oferta:offer});
 const intervalMs=c.intervaloEfetivoMin*60000;
 let at=Math.max(now,available,d.last===null?now:d.last+intervalMs,d.busyUntil||0);
 if(!Number.isFinite(at))return null;
 if(!withinWindow(d,at))at=Number(destinos.proximoInstanteDentroHorario(d.config,at));
 const integration=d.integrationApta ?? capacity(d.config,0,[],at,offer).integracaoApta;
 if(!Number.isFinite(at)||!integration||!withinWindow(d,at)||d.remaining!==null&&d.remaining<=0)return null;
 // The shared Executor owns its tick and the actual SQL claim order. Pending
 // stock, fanout and admissions are observations/forecasts, never future ACKs,
 // cadence clocks, financial holds or committed portions of that tick.
 // Coverage is descriptive; it must not reject a real slot within offer TTL.
 const coverage=(c.turboAplicado?flow().COBERTURA_TURBO_MINUTOS:flow().COBERTURA_NORMAL_MINUTOS)*60000;
 return {at,intervalMs,turbo:c.turboAplicado,withinCoverage:at<now+coverage};
}
function forecastOpportunity(d,offer,now,available=now){
 const c=resolverCadenciaDestino({destino:d.config,configCliente:d.customerConfig,configGlobal:d.globalConfig,oferta:offer});
 const intervalMs=c.intervaloEfetivoMin*60000;
 let at=Math.max(now,available,d.last===null?now:d.last+intervalMs,d.busyUntil||0);
 if(!withinWindow(d,at))at=Number(destinos.proximoInstanteDentroHorario(d.config,at));
 if(!Number.isFinite(at)||!(d.integrationApta ?? capacity(d.config,0,[],at,offer).integracaoApta)||d.remaining!==null&&d.remaining<=0)return null;
 const horizon=(c.turboAplicado?flow().COBERTURA_TURBO_MINUTOS:flow().COBERTURA_NORMAL_MINUTOS)*60000;
 const ordered=d.reservations.slice().sort((a,b)=>a.at-b.at);
 // Pending Normal stock is a forecast, not a committed send. The existing
 // factual Turbo priority may use an earlier opportunity and move those
 // forecasts only while every affected offer remains within its own TTL.
 // Confirmed destination clocks and live leases remain hard boundaries.
 if(c.turboAplicado&&ordered.some(r=>!r.turbo)){
  let candidate=at;
  for(const r of ordered)if(r.turbo||r.at<candidate)candidate=Math.max(candidate,r.at+intervalMs);
  let previous=candidate,valid=candidate<now+horizon;const reflow=[];
  for(const r of ordered){
   if(r.at<candidate){reflow.push(r);continue;}
   let shifted=Math.max(r.at,previous+r.intervalMs);
   if(!withinWindow(d,shifted))shifted=Number(destinos.proximoInstanteDentroHorario(d.config,shifted));
   if(!Number.isFinite(r.until)||!Number.isFinite(shifted)||shifted>=r.until){valid=false;break;}
   reflow.push({...r,at:shifted});previous=shifted;
  }
  if(valid&&(d.integrationApta ?? capacity(d.config,0,[],candidate,offer).integracaoApta))return {at:candidate,intervalMs,turbo:true,reflow};
 }
 // Normal and Turbo share the same destination clock. Existing reservations
 // bound the next slot; they are not independent demand lanes.
 for(const r of ordered){
  if(at>=r.at)at=Math.max(at,r.at+intervalMs);
  else if(at+r.intervalMs>r.at)at=r.at+intervalMs;
 }
 if(!withinWindow(d,at))at=Number(destinos.proximoInstanteDentroHorario(d.config,at));
 return Number.isFinite(at)&&at<now+horizon?{at,intervalMs,turbo:c.turboAplicado}:null;
}
function reserve(d,slot){
 d.forecastCount=(d.forecastCount||0)+1;
 if(!slot)return;
 if(slot.reflow)d.reservations=slot.reflow;
 const {reflow,...forecast}=slot;d.reservations.push(forecast);
 // No financial hold, daily consumption, confirmed clock or ACK is fabricated.
}
function planWorkspace(s,context,now,previous){
 const id=s.workspaceId;if(!s.complete||!s.claimAllowed)return unknown(id,'sql_incomplete_or_unclaimable');
 const ctx=context?.getWorkspace?.(id);
 if(!ctx||typeof ctx.operational!=='boolean'||!Array.isArray(ctx.destinations))return unknown(id,'context_unknown');
 const credits=s.credits;
 if(!credits||!Number.isFinite(credits.available))return unknown(id,'credits_unknown');
 const plans=[];
 for(const config of ctx.destinations.filter(d=>d?.ativo!==false)){
  const did=String(config.id||config.destinoId||'');if(!did)return unknown(id,'destination_identity_unknown');
  const clock=list(s.clocks).find(c=>String(c.destination_id)===did);if(!clock)return unknown(id,'clock_unknown');
  if(clock.last_confirmed_at!==null&&clock.last_confirmed_at!==undefined&&!Number.isFinite(time(clock.last_confirmed_at)))return unknown(id,'clock_invalid');
  const configured={...config,enviosHoje:Number(clock.sent_today||0)};
  const capacityKey=require('node:crypto').createHash('sha256').update(JSON.stringify(configured)).digest('hex');
  const prior=previous?.destinations?.find(d=>d.destinationId===did&&d.capacityKey===capacityKey);
  // Reuse only time-independent technical facts from the same tenant/epoch/SQL
  // snapshot. Live config hashes must match. Never reuse windows, reservations,
  // credit holds or decisions; the existing Solenoid already owns that plan.
  const cap=prior?.capacityFacts||capacity(configured,0,[],now,{});
  const d={destinationId:did,last:time(clock.last_confirmed_at),remaining:cap.limiteDiarioRestante,reservations:[],integrationApta:cap.integracaoApta,busyUntil:null,stock:0,projected:0};
  for(const [k,v] of Object.entries({config:configured,customerConfig:ctx.configCliente||{},globalConfig:ctx.configGlobal||{},windowMemo:new Map(),capacityKey,capacityFacts:{integracaoApta:cap.integracaoApta,limiteDiarioRestante:cap.limiteDiarioRestante}}))Object.defineProperty(d,k,{value:v});
  plans.push(d);
 }
 const byId=new Map(list(s.items).map(i=>[String(i.id),i])),seen=new Set();
 for(const t of list(s.destinations)){
  const d=plans.find(d=>d.destinationId===String(t.destination_id));if(!d)continue;
  // A live destination lease is factual even when its source item is stale.
  if(['claimed','send_started'].includes(t.status)){
   const until=time(t.lease_until);if(!Number.isFinite(until))return unknown(id,'lease_unknown');
   d.busyUntil=Math.max(d.busyUntil||0,until);
  }
  const i=byId.get(String(t.queue_item_id)),key=t.queue_item_id+'|'+t.destination_id;
  if(seen.has(key)||!i?.fresh||t.status!=='pending')continue;seen.add(key);d.stock++;
 }
 // SQL already reports physical stock, due/future targets and leased work.
 // Counting them does not promise a send order, fanout budget or future ACK.
 // Do not re-simulate every pending payload as a committed future timeline.
 const result={workspaceId:id,known:true,operational:ctx.operational,creditsAvailable:credits.available,stockUseful:Number.isFinite(s.counts?.technicalUseful)?s.counts.technicalUseful:null,stockPendingTargetsObserved:plans.reduce((n,d)=>n+d.stock,0),forecastMayDefer:false,inFlightObserved:list(s.inflight).length,destinations:plans};
 Object.defineProperty(result,'marketplaceEnabled',{value:ctx.marketplaceEnabled||(()=>null)});
 Object.defineProperty(result,'checkOpportunity',{value:ctx.checkOpportunity||(()=>null)});
 Object.defineProperty(result,'opportunities',{value:new Map()});return result;
}
function planUniversalDemand(snapshot,context,now=Date.now(),maxAgeMs=120000){
 if(!snapshot?.ok||!Number.isFinite(snapshot.observedAtMs)||now-snapshot.observedAtMs>maxAgeMs||snapshot.observedAtMs>now+5000)
  return {ok:false,reason:'sql_unknown_or_stale',now,workspaces:[]};
 return {ok:true,epoch:snapshot.epoch,observedAtMs:snapshot.observedAtMs,now,workspaces:list(snapshot.workspaces).map(s=>{
  try{const p=context?.previousDemand;const prior=p?.ok&&p.epoch===snapshot.epoch&&p.observedAtMs===snapshot.observedAtMs?p.workspaces.find(w=>w.workspaceId===s.workspaceId):null;return planWorkspace(s,context,now,prior);}catch(_){return unknown(s.workspaceId,'commercial_context_unknown');}})};
}
function eligible(j,ws,plan){
 if(!ws?.known)return null;
 const frescor=avaliarFrescorPreImporter(j,{agoraMs:plan.now});
 if(frescor.manualV2||frescor.expirada)return null;
 const offer=jobOffer(j);if(!offer.categoria||!Number.isFinite(Date.parse(j.evento_capturado_em || "")))return null;
 const enabled=ws.marketplaceEnabled(offer.marketplace);if(enabled===false)return [];if(enabled!==true)return null;
 if(!ws.operational||ws.creditsAvailable<=0)return [];
 const until=deadline(offer,plan.now);
 const signature=JSON.stringify([offer.marketplace,offer.categoria,classificarTurboComercialCandidato(offer).turbo]);
 let candidates=ws.opportunities.get(signature);
 if(!candidates){
   candidates=[];
   for(const d of ws.destinations){const slot=nextOpportunity(d,offer,plan.now);if(slot)candidates.push({dest:d,slot});}
   // Per-plan only, based only on factual clocks/context, never forecast counts. No persisted cache,
   // timer or reuse across changing workspace/destination configurations.
   if(ws.opportunities.size>=64)ws.opportunities.clear();ws.opportunities.set(signature,candidates);
 }
 let targets=candidates.filter(t=>t.slot.at<until&&accepts(t.dest.config,offer)).map(t=>({...t,slot:{...t.slot,until}}));
 if(ws.forecastEnabled&&!plan.forecastExemptIds?.has(String(j.id))&&targets.every(t=>until-t.slot.at>120000)){
  const provisional=targets.map(t=>({...t,slot:t.slot.withinCoverage?forecastOpportunity(t.dest,offer,plan.now):t.slot})).filter(t=>t.slot&&t.slot.at<until).map(t=>({...t,slot:{...t.slot,until}}));
  if(targets.length&&!provisional.length)plan.forecastDeferrals?.add(String(j.id));
  targets=provisional;
 }
 if(ws.checkOpportunity(offer,targets.map(t=>t.dest.config))===false)return [];
 return targets.slice(0,Math.max(0,ws.creditsAvailable));
}
function reserveAdmissions(plan,jobs=[]){
 if(!plan?.ok)return;
 const ws=new Map(plan.workspaces.map(w=>[w.workspaceId,w]));
 for(const j of jobs){
  const w=ws.get(String(j.cliente_id));if(!w)continue;w.admissionsObserved=(w.admissionsObserved||0)+1;
  if(!w.forecastEnabled)continue;
  const offer=jobOffer(j),until=deadline(offer,plan.now);
  for(const d of w.destinations){if(!accepts(d.config,offer))continue;const slot=forecastOpportunity(d,offer,plan.now);if(slot&&slot.at<until)reserve(d,{...slot,until});}
 }
}
function regulateWithoutSql({jobs=[],candidatePool=[],originModes={},fallbackContext,plan}={}){
 // Missing pressure never becomes empty stock. Independently known live
 // destination settings may still prove that no valid send window exists.
 // A missing context, source setting, category or capture time keeps baseline.
 const contexts=new Map(),now=Number.isFinite(plan?.now)?plan.now:Date.now();
 const keep=j=>{
  if(originModes[originOf(j)]!==true||j.lane_vazao_pre_importer==='expirada')return true;
  try{
   const freshness=avaliarFrescorPreImporter(j,{agoraMs:now});if(freshness.manualV2||freshness.expirada)return true;
   const offer=jobOffer(j);if(!offer.categoria||!offer.marketplace||!Number.isFinite(time(j.evento_capturado_em)))return true;
   const id=String(j.cliente_id);if(!contexts.has(id))contexts.set(id,fallbackContext?.getWorkspace?.(id));
   const ctx=contexts.get(id);if(!ctx||typeof ctx.operational!=='boolean'||!Array.isArray(ctx.destinations))return true;
   const until=deadline(offer,now);
   return ctx.destinations.some(config=>{
    if(!accepts(config,offer))return false;
    let at=now;if(!withinWindow({config},at))at=Number(destinos.proximoInstanteDentroHorario(config,at));
    return Number.isFinite(at)&&at<until;
   });
  }catch(_){return true;}
 };
 const selected=list(jobs).filter(keep),pool=list(candidatePool).filter(keep);
 if(selected.length===jobs.length&&pool.length===candidatePool.length)return {jobs,candidatePool,applied:false,reason:'sql_unknown'};
 return {jobs:selected,candidatePool:pool,applied:true,reason:'sql_unknown_static_no_opportunity',deferred:jobs.filter(j=>!selected.includes(j)).map(j=>String(j.id))};
}
function regulateSelection({jobs=[],candidatePool=[],marketplace='',limit=jobs.length,plan,scheduler,originModes={},manualPlan,fallbackContext}={}){
 if(!plan?.ok)return regulateWithoutSql({jobs,candidatePool,originModes,fallbackContext,plan});
 const original=list(jobs),all=[...new Map([...original,...list(candidatePool)].map(j=>[String(j.id),j])).values()];
 const wsMap=new Map(plan.workspaces.map(w=>[w.workspaceId,w]));
 const regulated=j=>originModes[originOf(j)]===true&&j.lane_vazao_pre_importer!=='expirada';
 if(!original.some(regulated)&&!manualPlan)return {jobs,candidatePool,applied:false,reason:'manual_or_unknown_origin'};
 const sourceUnknown=j=>['radar','teleradar'].includes(originOf(j))&&originModes[originOf(j)]==null;
 const manual=list(original.filter(j=>!regulated(j)&&!sourceUnknown(j)));
 const manualAllowed=manualPlan ? new Set(manual.slice(0,manualPlan.executar?manualPlan.limite:0).map(j=>String(j.id))) : new Set(manual.map(j=>String(j.id)));
 for(const j of original.filter(sourceUnknown))manualAllowed.add(String(j.id));
 const fixed=original.filter(j=>(!regulated(j)&&manualAllowed.has(String(j.id))) || (regulated(j)&&eligible(j,wsMap.get(String(j.cliente_id)),plan)===null));
 const fixedIds=new Set(fixed.map(j=>String(j.id))),budget=new Map();
 for(const j of original.filter(j=>regulated(j)&&!fixedIds.has(String(j.id))))budget.set(j.lane_vazao_pre_importer,(budget.get(j.lane_vazao_pre_importer)||0)+1);
 const groups=new Map();for(const j of all.filter(regulated)){const id=String(j.cliente_id||'');if(!groups.has(id))groups.set(id,[]);groups.get(id).push(j);}
 const order=scheduler?.ordenarWorkspaces?scheduler.ordenarWorkspaces([...groups.keys()],{contextKey:'importer_'+marketplace,universal:true}):[...groups.keys()];
 for(const [id,values] of groups){
   const sources=[...new Set(values.map(originOf))];
   const originOrder=scheduler?.ordenarWorkspaces?scheduler.ordenarWorkspaces(sources,{contextKey:'origin_'+marketplace+'_'+id,universal:true}):sources;
   const ordered=values.slice().sort((a,b)=>{
     if(a.lane_vazao_pre_importer!==b.lane_vazao_pre_importer)return 0;
     if(a.lane_vazao_pre_importer==='fresca_em_risco')return 0;
     return Number(b.prioridade||0)-Number(a.prioridade||0) ||
       (time(b.evento_capturado_em)||0)-(time(a.evento_capturado_em)||0);
   });
   const queues=new Map(sources.map(o=>[o,ordered.filter(j=>originOf(j)===o)]));const mixed=[];
   while(mixed.length<values.length)for(const source of originOrder){const next=queues.get(source).shift();if(next)mixed.push(next);}
   groups.set(id,mixed);
 }
 const admitted=[...fixed],seen=new Set(fixedIds),allowedPool=new Set(fixedIds);
 for(const j of all){if(!regulated(j)){if(manualAllowed.has(String(j.id)))allowedPool.add(String(j.id));continue;}const targets=eligible(j,wsMap.get(String(j.cliente_id)),plan);if(targets===null||targets.length)allowedPool.add(String(j.id));}
 for(let pass=0;pass<all.length&&admitted.length<Math.min(limit,original.length);pass++){
  let progress=false;
  for(const id of order){const next=groups.get(id).find(j=>!seen.has(String(j.id))&&(budget.get(j.lane_vazao_pre_importer)||0)>0&&eligible(j,wsMap.get(id),plan)?.length);
   if(!next)continue;const targets=eligible(next,wsMap.get(id),plan);for(const {dest,slot} of targets)reserve(dest,slot);
   admitted.push(next);seen.add(String(next.id));budget.set(next.lane_vazao_pre_importer,budget.get(next.lane_vazao_pre_importer)-1);progress=true;
   if(admitted.length>=Math.min(limit,original.length))break;}
  if(!progress)break;
 }
 const auto=admitted.filter(j=>!fixedIds.has(String(j.id)));let offset=0;
 const selected=original.flatMap(j=>fixedIds.has(String(j.id))?[j]:(auto[offset]?[auto[offset++]]:[]));
 const groupKeys=new Set(selected.map(j=>j.cliente_id+'|'+j.lane_vazao_pre_importer));
 return {jobs:selected,candidatePool:list(candidatePool).filter(j=>allowedPool.has(String(j.id))&&groupKeys.has(j.cliente_id+'|'+j.lane_vazao_pre_importer)),
  applied:true,deferred:original.filter(j=>!seen.has(String(j.id))).map(j=>String(j.id))};
}
module.exports={originOf,readOriginModes,planUniversalDemand,regulateSelection,nextOpportunity,reserveAdmissions};
