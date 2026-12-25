"use strict";
const {createHash} = require("node:crypto");
const {performance}=require("node:perf_hooks");
const {operationalRef} = require("../telemetria/operational-ref");
const LIMITS = Object.freeze({recent: 96, previous: 16, wireRecent: 256, wirePrevious: 16, links: 4, text: 16384, lifecycle:64, journalPerMinute:60, processing:32});
// Read-only tap on the EXISTING socket. No parser, resolver, persistence, send,
// history decision or call to the commercial ingress exists in this module.
function createNativeReceiverObservation({socket, workspaceId, sessionId, groups, isCurrent,
  allowEmpty=false, generation=1, journal, onClose, runtime = {}, now = Date.now, monotonic=()=>performance.now(), reference = operationalRef} = {}) {
  if (!socket?.ev?.on || !socket?.ws?.on || typeof isCurrent !== "function" || !(Array.isArray(groups)||typeof groups==="function") ||
      !/^[\w-]{1,100}$/.test(workspaceId||"") || !/^[^\u0000-\u001f\u007f]{1,150}$/.test(sessionId||"")) return null;
  let scope = new Map(), scopeAt=-Infinity, stopped=false;
  const lifecycle=[], bootstrapCounts={}, milestones={}, lastPersisted=new Map();
  let initialBufferReleaseAt=null,api=null,notified=false;
  const consumers={},groupActivity=new Map();
  const persistedStages=new WeakMap();
  let journalWindow=now(),journalWrites=0,journalSampledOut=0;
  const bindingRef=reference("binding",workspaceId,sessionId,String(generation),String(now()));
  function record(kind, fields={}) {
    const row={at:now(),kind,...fields};lifecycle.push(row);
    if(lifecycle.length>LIMITS.lifecycle)lifecycle.shift();
    const previous=milestones[kind];
    milestones[kind]={firstAt:previous?.firstAt||row.at,lastAt:row.at,
      occurrences:(previous?.occurrences||0)+1,firstFields:previous?.firstFields||{...fields},lastFields:{...fields}};
    const signature=JSON.stringify(fields);
    if(lastPersisted.get(kind)===signature)return;
    lastPersisted.set(kind,signature);
    // Reuse the existing bounded journal schema, never a new file or collector.
    // Counter snapshot count=HTTP/stream code for failure, configured groups for
    // scope change; the detailed sanitized kind remains in the live ring.
    try{journal?.append({kind:"counter",stage:"counter_snapshot",at:row.at,
      workspaceRef:reference("workspace",workspaceId),sessionRef:reference("session",workspaceId,sessionId),
      eventRef:bindingRef,generation,operation:kind==="close"||kind==="stream_error"?"connection_failure":
        kind==="open"?"socket_current":kind==="attached"?"listener_registered":"completed",
      count:fields.code||fields.groups||0,decision:kind==="close"||kind==="stream_error"?"error":"received"});}catch{}
  }
  function refreshScope(force=false){
    if(!force&&now()-scopeAt<2000)return;
    scopeAt=now();const next=new Map();
    let configured=[];try{configured=typeof groups==="function"?groups():groups;}catch{}
    for (const g of Array.isArray(configured)?configured:[]) {
    const id = String(g?.remoteJid || g?.grupoId || g?.id || g?.jid || "");
    if (g?.ativo === false || !/^\d+(?:-\d+)?@g\.us$/.test(id)) continue;
    const name = String(g.nome || g.title || "");
    next.set(id, /https?:|@|\d{7}/i.test(name) ? null : name.replace(/[\u0000-\u001f\u007f]/g, "").slice(0,120));
    }
    if(next.size>128)next.clear();
    const changed=JSON.stringify([...next])!==JSON.stringify([...scope]);scope=next;
    if(changed)record("groups_selected",{groups:scope.size});
  }
  refreshScope(true);
  if (!allowEmpty&&!scope.size) return null;
  const attachedAt = now(), recent = new Map(), previous = new Map(), wireRecent = new Map(), wirePrevious = new Map();
  const runtimeSafe={baileysVersion:/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(runtime.baileysVersion||"")?runtime.baileysVersion:null,
    signalVersion:/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(runtime.signalVersion||"")?runtime.signalVersion:null,
    protocolVersion:Array.isArray(runtime.protocolVersion)&&runtime.protocolVersion.length===3&&runtime.protocolVersion.every(Number.isSafeInteger)?runtime.protocolVersion.slice():null,
    protocolSource:/^[a-z_]{1,40}$/.test(runtime.protocolSource||"")?runtime.protocolSource:null};
  const counts = {packets:0, items:0, scopedItems:0, ignoredItems:0, malformedItems:0,
    rawFrames:0, beforeBufferItems:0, callbackItems:0, decisions:0, allowed:0, suppressed:0,
    classificationItems:0, guardNotApplied:0, allFrames:0,messageFrames:0,controlFrames:0,callbackPackets:0,callbackArrayItems:0,
    maxBatchSize:0, rowsEvicted:0, textTruncated:0, maxWireTimestamp:null, maxNativeTimestamp:null};
  const safe = (f,count=true) => { try { return f(); } catch { if(count)counts.malformedItems++; } };
  const current = () => !stopped && isCurrent(socket.ev) === true;
  const restorers=[],processingRows=[];
  const processingCounts={queued:0,started:0,completed:0,failed:0,pending:0,maxPending:0,maxWaitMs:0,maxHeldMs:0};
  const signalCounts={started:0,completed:0,failed:0,maxDurationMs:0};
  const timingCoverage={mutex:false,signalMethods:0,priorQueue:"not_observable_before_attachment"};
  let activeProcessing=null,processingSequence=0;
  const observing=()=>{try{return current();}catch{return false;}};
  function instrument(owner,name,intercept){
    try{
      const original=owner?.[name];if(typeof original!=="function")return false;
      function measured(...args){return intercept(original,this,args);}
      owner[name]=measured;if(owner[name]!==measured)return false;
      restorers.push(()=>{if(owner[name]===measured)owner[name]=original;});return true;
    }catch{return false;}
  }
  // Observe the existing PUBLIC objects captured by Baileys itself. Never
  // inspect a closure, key, ciphertext, task argument or callback result.
  // Original mutex owns scheduling and its returned promise is preserved.
  timingCoverage.mutex=instrument(socket.processingMutex,"mutex",(original,receiver,args)=>{
    if(!observing()||typeof args[0]!=="function")return original.apply(receiver,args);
    let operation;
    safe(()=>{
      operation={id:++processingSequence,queuedAt:now(),queuedTick:monotonic(),signals:[]};
      processingCounts.queued++;processingCounts.pending++;
      processingCounts.maxPending=Math.max(processingCounts.maxPending,processingCounts.pending);
    },false);
    if(!operation)return original.apply(receiver,args);
    const work=args[0];
    function observedWork(...workArgs){
      if(!observing())return work.apply(this,workArgs);
      safe(()=>{operation.startedAt=now();operation.startedTick=monotonic();operation.waitMs=Math.max(0,operation.startedTick-operation.queuedTick);
        delete operation.queuedTick;processingCounts.pending--;processingCounts.started++;
        processingCounts.maxWaitMs=Math.max(processingCounts.maxWaitMs,operation.waitMs);activeProcessing=operation;},false);
      function finish(failed){if(!observing())return;safe(()=>{
        operation.finishedAt=now();operation.heldMs=Math.max(0,monotonic()-operation.startedTick);delete operation.startedTick;
        operation.outcome=failed?"error":"completed";processingCounts[failed?"failed":"completed"]++;
        processingCounts.maxHeldMs=Math.max(processingCounts.maxHeldMs,operation.heldMs);
        if(activeProcessing===operation)activeProcessing=null;
        processingRows.push(operation);if(processingRows.length>LIMITS.processing)processingRows.shift();
      },false);}
      let result;try{result=work.apply(this,workArgs);}catch(error){finish(true);throw error;}
      return Promise.resolve(result).then(value=>{finish(false);return value;},error=>{finish(true);throw error;});
    }
    return original.apply(receiver,[observedWork,...args.slice(1)]);
  });
  for(const method of ["decryptMessage","decryptGroupMessage"]){
    if(instrument(socket.signalRepository,method,(original,receiver,args)=>{
      if(!observing())return original.apply(receiver,args);
      let sample,tick;safe(()=>{sample={method,startedAt:now()};tick=monotonic();signalCounts.started++;
        if(activeProcessing&&activeProcessing.signals.length<4)activeProcessing.signals.push(sample);},false);
      function finish(failed){if(!sample||!observing())return;safe(()=>{sample.finishedAt=now();sample.durationMs=Math.max(0,monotonic()-tick);
        sample.outcome=failed?"error":"completed";signalCounts[failed?"failed":"completed"]++;
        signalCounts.maxDurationMs=Math.max(signalCounts.maxDurationMs,sample.durationMs);},false);}
      let result;try{result=original.apply(receiver,args);}catch(error){finish(true);throw error;}
      return Promise.resolve(result).then(value=>{finish(false);return value;},error=>{finish(true);throw error;});
    }))timingCoverage.signalMethods++;
  }
  const timestamp = v => {const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null;};
  const keyFor = (id, group) => reference("message", workspaceId,sessionId,group,id);
  function persistMessage(row,stage,fields={}){
    if(!journal?.append)return;
    // Only recent scoped metadata is journaled. Live counters still inspect all
    // items; the existing disk ring is sampled and never receives private text.
    const stamp=row.wireTimestamp||row.beforeBufferTimestamp||row.nativeTimestamp;
    if(!Number.isSafeInteger(stamp)||stamp<Math.floor(attachedAt/1000))return;
    const seen=persistedStages.get(row)||new Set();if(seen.has(stage))return;
    seen.add(stage);persistedStages.set(row,seen);
    if(now()-journalWindow>=60000){journalWindow=now();journalWrites=0;}
    if(journalWrites>=LIMITS.journalPerMinute){journalSampledOut++;return;}
    journalWrites++;
    try{journal.append({kind:"stage",stage,at:now(),generation,
      workspaceRef:reference("workspace",workspaceId),sessionRef:reference("session",workspaceId,sessionId),
      eventRef:row.messageRef,groupRef:row.groupRef,upsertType:row.type,fromMe:row.fromMe,...fields});}catch{}
  }
  function identify(message) {
    refreshScope();
    const key = message?.key, group = key?.remoteJid, id = key?.id;
    if (!scope.has(group) || typeof id!=="string" || !id || id.length>200) return null;
    return {key:keyFor(id,group),group,fromMe:typeof key.fromMe==="boolean"?key.fromMe:null};
  }
  function keep(map, key, value, limit) {
    map.delete(key); map.set(key,value);
    if (map.size>limit) {map.delete(map.keys().next().value); counts.rowsEvicted++;}
  }
  function rowFor(identity, stamp) {
    const old = recent.get(identity.key) || previous.get(identity.key);
    if (old) return old;
    const wireData=wireRecent.get(identity.key)||wirePrevious.get(identity.key);
    const lane = stamp!==null && stamp>=Math.floor(attachedAt/1000) ||
      wireData?.wireTimestamp>=Math.floor(attachedAt/1000) ? recent : previous;
    const row = {messageRef:identity.key,groupRef:reference("group",workspaceId,sessionId,identity.group),
      groupLabel:scope.get(identity.group),fromMe:identity.fromMe,...(wireData||{})};
    keep(lane,identity.key,row,lane===recent?LIMITS.recent:LIMITS.previous);
    return row;
  }
  function anchors(message) {
    let body=message?.message;
    for(let depth=0;body&&depth<6;depth++) {
      const nested=body.ephemeralMessage?.message||body.viewOnceMessage?.message||body.viewOnceMessageV2?.message;
      if(!nested)break;body=nested;
    }
    const parts=[body?.conversation,body?.extendedTextMessage?.text,body?.imageMessage?.caption,body?.videoMessage?.caption]
      .filter(x=>typeof x==="string");
    if(parts.reduce((n,x)=>n+x.length,0)>LIMITS.text)counts.textTruncated++;
    const text=parts.map(x=>x.slice(0,LIMITS.text)).join("\n").slice(0,LIMITS.text);
    const found=new Map();
    for(const match of text.matchAll(/https?:\/\/[^\s<>"'\u200b]+/gi)) {
      if(found.size>=LIMITS.links)break;
      safe(()=>{const u=new URL(match[0].replace(/[),.;!?]+$/g,""));
        if(u.username||u.password)return;
        // Never retain queries, fragments, tokens, affiliate identifiers or text.
        const canonical=u.origin+u.pathname;
        const digest=createHash("sha256").update(`${workspaceId}\0${sessionId}\0${canonical}`).digest("hex");
        found.set(digest,{host:u.hostname,anchorDigest:digest});});
    }
    return [...found.values()];
  }
  function observePacket(packet, stage) {
    if(!["native","before_buffer","callback"].includes(stage)||!current()||!Array.isArray(packet?.messages))return;
    if(stage==="native") {counts.packets++;counts.maxBatchSize=Math.max(counts.maxBatchSize,packet.messages.length);}
    // ALL array positions are examined; retained rows, not examined positions,
    // are bounded. History cannot exhaust the separate recent-message ring.
    for(let index=0;index<packet.messages.length;index++)safe(()=>{
      const message=packet.messages[index];
      if(stage==="native")counts.items++;
      const identity=identify(message);
      if(!identity){if(stage==="native")counts.ignoredItems++;return;}
      const stamp=timestamp(message.messageTimestamp),row=rowFor(identity,stamp),at=now();
      const groupRef=row.groupRef,activity=groupActivity.get(groupRef)||{groupRef,native:0,callback:0,lastAt:0};
      if(stage==="native"||stage==="callback"){activity[stage]++;activity.lastAt=at;groupActivity.set(groupRef,activity);if(groupActivity.size>128)groupActivity.delete(groupActivity.keys().next().value);}
      if(stage==="native") {
        counts.scopedItems++;if(row.nativeAt===undefined){row.nativeAt=at;row.nativeTimestamp=stamp;}
        row.lastNativeAt=at;row.lastNativeTimestamp=stamp;row.index=index;row.batchSize=packet.messages.length;
        row.type=["notify","append","replace"].includes(packet.type)?packet.type:"other";
        row.anchors=anchors(message);
        persistMessage(row,"emit_completed",{decision:"received"});
        if(stamp!==null)counts.maxNativeTimestamp=Math.max(counts.maxNativeTimestamp||0,stamp);
      } else if(stage==="before_buffer") {counts.beforeBufferItems++;if(row.beforeBufferAt===undefined){row.beforeBufferAt=at;row.beforeBufferTimestamp=stamp;}
        if(activeProcessing&&!row.processingOperation)row.processingOperation=activeProcessing;}
      else if(stage==="callback") {counts.callbackItems++;if(row.callbackAt===undefined){row.callbackAt=at;row.callbackTimestamp=stamp;}
        row.lastCallbackAt=at;persistMessage(row,"callback",{decision:"received"});}
    },stage==="native");
  }
  function observeFrame(frame) {
    if(!current())return;
    counts.allFrames++;if(frame?.tag==="message")counts.messageFrames++;else counts.controlFrames++;
    if(frame?.tag==="stream:error"){
      const n=Number(frame.attrs?.code);record("stream_error",{code:Number.isSafeInteger(n)&&n>=100&&n<=999?n:null});return;
    }
    if(frame?.tag!=="message")return;
    const attrs=frame.attrs||{},identity=identify({key:{remoteJid:attrs.from,id:attrs.id}});
    if(!identity)return;
    counts.rawFrames++;const stamp=timestamp(attrs.t);
    const prior=wireRecent.get(identity.key)||wirePrevious.get(identity.key);
    const meta={messageRef:identity.key,groupRef:reference("group",workspaceId,sessionId,identity.group),groupLabel:scope.get(identity.group),
      wireAt:prior?.wireAt??now(),wireTimestamp:prior?.wireTimestamp??stamp,lastWireAt:now(),lastWireTimestamp:stamp,offlineAttribute:Object.hasOwn(attrs,"offline")
      ? attrs.offline==="0"?"0":attrs.offline==="1"?"1":"other":"absent"};
    const lane=stamp!==null&&stamp>=Math.floor(attachedAt/1000)?wireRecent:wirePrevious;
    keep(lane,identity.key,meta,lane===wireRecent?LIMITS.wireRecent:LIMITS.wirePrevious);
    if(stamp!==null)counts.maxWireTimestamp=Math.max(counts.maxWireTimestamp||0,stamp);
    const row=recent.get(identity.key)||previous.get(identity.key);if(row)Object.assign(row,meta);
  }
  const native=packet=>safe(()=>observePacket(packet,"native"));
  const raw=frame=>safe(()=>observeFrame(frame));
  const connection=update=>safe(()=>{
    if(!current())return;
    if(typeof update?.qr==="string")record("qr_available",{available:true});
    if(update?.receivedPendingNotifications===true)record("pending_notifications",{received:true});
    if(["connecting","open","close"].includes(update?.connection)){
      const n=Number(update?.lastDisconnect?.error?.output?.statusCode);
      record(update.connection,{code:Number.isSafeInteger(n)&&n>=100&&n<=999?n:null});
      if(update.connection==="close")stop();
    }
  });
  const credentials=()=>safe(()=>{if(current())record("auth_update");});
  const close=()=>{if(!stopped)record("transport_close");};
  const stop=()=>{if(stopped)return;stopped=true;
    for(const restore of restorers.splice(0))try{restore();}catch{}
    try{socket.ev.off("messages.upsert",native);}catch{}
    try{socket.ev.off("connection.update",connection);socket.ev.off("creds.update",credentials);}catch{}
    try{socket.ws.off("frame",raw);socket.ws.off("close",close);}catch{}
    if(socket.ev.emit===publicEmit)socket.ev.emit=originalEmit;
    if(api&&!notified){notified=true;try{onClose?.(api.snapshot());}catch{}}
    // Retain the bounded final snapshot across a close; it contains no auth data.
  };
  const originalEmit=socket.ev.emit;
  function publicEmit(event,packet){if(event==="messages.upsert")safe(()=>observePacket(packet,"before_buffer"));return originalEmit.apply(this,arguments);}
  try {socket.ev.emit=publicEmit;socket.ev.on("messages.upsert",native);socket.ev.on("connection.update",connection);socket.ev.on("creds.update",credentials);
    socket.ws.on("frame",raw);socket.ws.on("close",close);record("attached");}
  catch {stop();return null;}
  return api={stop,
    bootstrap(method,...args){safe(()=>{
      if(!current())return;
      if(!["offlineBatch","offlineAttribute","offlineTask","syncState","recordBufferObservation"].includes(method))return;
      bootstrapCounts[method]=(bootstrapCounts[method]||0)+1;
      if(method==="recordBufferObservation"){
        const e=args[0]||{};
        if(initialBufferReleaseAt===null&&e.buffering===false&&e.explicitHold===false)initialBufferReleaseAt=now();
        if(["buffer_requested","flush_requested","flush_completed"].includes(e.kind))record(e.kind,{
          buffering:typeof e.buffering==="boolean"?e.buffering:null,explicitHold:typeof e.explicitHold==="boolean"?e.explicitHold:null,
          pendingWorks:Number.isSafeInteger(e.pendingWorks)?Math.max(0,Math.min(e.pendingWorks,1000000)):null});
      }else if(method==="syncState"&&["Connecting","AwaitingInitialSync","Syncing","Online"].includes(args[0]))record("sync_state",{state:args[0]});
      else if(method==="offlineBatch"&&["preview_received","request_started","request_sent","request_send_failed","completion_signal","connection_failure"].includes(args[0]))record("offline_batch",{operation:args[0]});
    });},
    engineResult(message,result){safe(()=>{
      if(!current())return;
      const id=identify(message);if(!id)return;
      const row=rowFor(id,timestamp(message.messageTimestamp));Object.assign(row,{engineResultAt:now(),
        engineOutcome:result?.ok===true?result.duplicado===true?"duplicate":"accepted":"failed",
        eventId:result?.ok===true&&/^\d{1,20}$/.test(String(result.id||""))?String(result.id):null});
      persistMessage(row,"engine",{decision:result?.ok===true?"accepted":"error"});
    });},
    packet:(packet,stage)=>safe(()=>{if(stage==="callback"&&current()&&Array.isArray(packet?.messages)){counts.callbackPackets++;counts.callbackArrayItems+=packet.messages.length;}observePacket(packet,stage);}),
    stage(kind,message,{decision,reason}={}){safe(()=>{
      if(!current()||!["listener","early","radar","result","clonador_result","mensageiro_gerente","mensageiro_comando","mensageiro_atendimento"].includes(kind))return;
      const id=identify(message);if(!id)return;
      const safeDecision=["received","accepted","ignored","rejected","error","unknown"].includes(decision)?decision:"unknown";
      const safeReason=typeof reason==="string"&&/^[a-zA-Z][a-zA-Z0-9_:-]{0,79}$/.test(reason)&&!/token|cookie|password|secret/i.test(reason)?reason:null;
      consumers[kind]=(consumers[kind]||0)+1;
      const row=rowFor(id,timestamp(message.messageTimestamp));
      row.consumers||={};row.consumers[kind]={at:now(),decision:safeDecision,reason:safeReason};
      const stage={listener:"listener",early:"listener_gate",radar:"radar",result:"radar_result",
        mensageiro_gerente:"mensageiro_gerente",mensageiro_comando:"mensageiro_comando",mensageiro_atendimento:"mensageiro_atendimento"}[kind];
      if(stage)persistMessage(row,stage,{decision:safeDecision,reason:safeReason});
    });},
    classification(message,type,state) {safe(()=>{if(!current())return;const id=identify(message);if(!id)return;
      counts.classificationItems++;const row=rowFor(id,timestamp(message.messageTimestamp));
      if(!row.firstClassification)row.firstClassification={at:now(),timestamp:timestamp(message.messageTimestamp),type:["notify","append","replace"].includes(type)?type:"other",
        pending:state.pending,closed:state.closed,cutoff:state.cutoff,historicalBefore:state.historical};});},
    decision(message,suppressed,state) {safe(()=>{if(!current())return;const id=identify(message);if(!id)return;
      const guardApplied=state.guardEnabled!==false;
      if(guardApplied){counts.decisions++;counts[suppressed?"suppressed":"allowed"]++;}else counts.guardNotApplied++;
      Object.assign(rowFor(id,timestamp(message.messageTimestamp)),{guardAt:now(),guardTimestamp:timestamp(message.messageTimestamp),
        guardApplied,guardSuppressed:suppressed,
        guardReason:["allowed","historical","invalid_message","closed","pending","invalid_timestamp","at_or_before_cutoff","future_timestamp","not_applied","unobserved"].includes(state.reason)?state.reason:null,
        pending:state.pending,closed:state.closed,cutoff:state.cutoff,historical:state.historical});});},
    snapshot:()=>{refreshScope();return {readOnly:true,attachedAt,active:!stopped,bindingRef,generation,groupCount:scope.size,
      processing:JSON.parse(JSON.stringify({coverage:timingCoverage,counts:processingCounts,signal:signalCounts,active:activeProcessing,recent:processingRows})),
      initialBufferReleaseAt,milestones:JSON.parse(JSON.stringify(milestones)),
      consumers:{...consumers},groupActivity:[...groupActivity.values()].map(r=>({...r})),
      journalCoverage:{mode:"sampled_recent_metadata",perMinuteLimit:LIMITS.journalPerMinute,sampledOut:journalSampledOut},
      lifecycle:lifecycle.map(r=>({...r})),bootstrapCounts:{...bootstrapCounts},limits:{...LIMITS},runtime:JSON.parse(JSON.stringify(runtimeSafe)),counts:{...counts},
      stages:{wire:"decoded frame before application",beforeBuffer:"public emit before native buffer mutation",native:"first native upsert subscriber before business wrapper",engineResult:"existing persistence promise resolved; not an INSERT timestamp on duplicate"},
      anchorDigestContract:"sha256(workspaceId NUL sessionId NUL URL.origin+URL.pathname); no query/fragment",wireRecent:[...wireRecent.values()].map(r=>({...r})),wirePrevious:[...wirePrevious.values()].map(r=>({...r})),recent:[...recent.values()].map(r=>JSON.parse(JSON.stringify(r))),previous:[...previous.values()].map(r=>JSON.parse(JSON.stringify(r)))}}};
}
function forkBootstrapObserver(base,getObserver){
  const out={},pending=[];
  out.attach=()=>{const observer=getObserver();if(observer)for(const [method,args] of pending.splice(0))observer.bootstrap(method,...args);};
  for(const method of ["offlineBatch","offlineAttribute","offlineTask","syncState","recordBufferObservation"]){
    out[method]=(...args)=>{let result;try{result=base?.[method]?.(...args);}finally{try{
      const observer=getObserver();
      if(observer){out.attach();observer.bootstrap(method,...args);}
      else if(pending.length<64){
        const a=method==="recordBufferObservation"?{kind:args[0]?.kind,buffering:args[0]?.buffering,explicitHold:args[0]?.explicitHold,pendingWorks:args[0]?.pendingWorks}:typeof args[0]==="string"?args[0].slice(0,40):null;
        pending.push([method,[a]]);
      }
    }catch{}}return result;};
  }
  return out;
}
module.exports={createNativeReceiverObservation,forkBootstrapObserver,LIMITS};
