"use strict";
const { parentPort, workerData } = require("node:worker_threads");
const { V3Store } = require("../mensageiro-v3/src/v3/store");
const { selectProfile, cardActive } = require("../mensageiro-v3/operational-gates");
const { scheduleInput } = require("../mensageiro-v3/legacy-compat");
const {normalizeSchedule}=require("./schedule-options");
const {
  CARDS,
  lightProfile,
  normalizeIntelligence,
  normalizeModeration,
  text,
  list,
  fail,
  validateImages,
} = require("./model");
const store = new V3Store({ filePath: workerData.filePath });
let timerCursor=0;
const { normalizeModule, MODULES } = require("./module-contract");
const { template } = require("./templates");
const fs = require("node:fs"), path = require("node:path");
function originalAuthorized(w, a) {
  const context = a.originalContext;
  if (!context || !["commands", "welcome", "farewell", "attendance", "scheduled", "groupManager"].includes(context.card) ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(w) || !a.profileId || !a.sessionId || !a.groupId) return false;
  try {
    const root = process.env.DATA_DIR || "/data";
    const all = JSON.parse(fs.readFileSync(path.join(root, "mensageiro.json"), "utf8"));
    const config = all?.[w], profiles = Array.isArray(config?.perfis) ? config.perfis : [];
    const virtual = a.profileId === "__legacy__" && context.virtual === true && profiles.length === 0 && config?.ativo === true;
    const matches = virtual ? [{ id:"__legacy__", ativo:true, sessaoId:a.sessionId, grupos:config.grupos || [],
      modulos:{ comandos:{ativo:true}, boasVindas:{ativo:config.boasVindasAtivo === true},
        despedida:{ativo:config.despedidaAtivo === true}, programacoes:{ativo:true} } }] :
      profiles.filter(p => p?.id === a.profileId && p.ativo === true && !p.removidoEm &&
        (context.card === "attendance" || p.sessaoId === a.sessionId));
    if (matches.length !== 1) return false;
    const p = matches[0], card = context.card;
    if (card === "attendance") {
      const nativeLid = /^[0-9]{5,20}@lid$/.test(a.groupId) && context.sourceJid === a.groupId;
      if (!/^[0-9]{5,20}@s\.whatsapp\.net$/.test(a.groupId) && !nativeLid) return false;
      const file = path.join(root, "clientes", w, "mensageiro-config.json");
      let saved;
      try { saved = JSON.parse(fs.readFileSync(file, "utf8")); }
      catch (error) { if (error?.code !== "ENOENT" || !virtual) throw error; saved = {}; }
      const pv = virtual ? (saved?.atendimento || config?.atendimento || saved) : saved?.atendimentosPorPerfil?.[p.id];
      const session = virtual ? pv?.sessaoAtendimentoId || pv?.sessaoId || config?.sessaoId :
        pv?.sessaoIndependente === true ? pv?.sessaoAtendimentoId || pv?.sessaoId : p.sessaoId;
      return Boolean(pv && (virtual || pv.configurado === true) && session === a.sessionId &&
        [pv.ativo, pv.atendimentoAtivo, pv.faqAtivo, pv.fluxosAtivo, pv.respostasRapidasAtivo].some(x => x === true));
    }
    if (config.ativo !== true || !/^[A-Za-z0-9_:-]+@g\.us$/.test(context.sourceGroup || "")) return false;
    const moduleName = {commands:"comandos",welcome:"boasVindas",farewell:"despedida",scheduled:"programacoes",groupManager:"gerente"}[card];
    const module = p.modulos?.[moduleName];
    if (!module || module.ativo !== true) return false;
    const globalSession = config.sessaoGruposId || config.sessaoWhatsappId || config.sessaoId;
    if (virtual && globalSession && globalSession !== a.sessionId) return false;
    if (card === "scheduled") {
      if (a.groupId !== context.sourceGroup || !context.scheduleId) return false;
      const { gruposValidosProgramacao, sessaoDaProgramacao, perfilExcluidoBloqueia } = require("../mensageiro/programacoes.scheduler");
      const schedule = Array.isArray(config.programacoes) && config.programacoes.find(s => s?.id === context.scheduleId &&
        (virtual ? !s.perfilId : s.perfilId === p.id) && s.ativo === true);
      return Boolean(schedule && sessaoDaProgramacao(config, schedule) === a.sessionId &&
        gruposValidosProgramacao(config, schedule).includes(context.sourceGroup) &&
        (!virtual || perfilExcluidoBloqueia({config, sessaoId:a.sessionId, grupoId:context.sourceGroup}).ok));
    }
    if (card === "commands") {
      const commands = Array.isArray(module.comandos) ? module.comandos :
        (Array.isArray(config.comandos) ? config.comandos.filter(item => !item.perfilId || item.perfilId === p.id) : []);
      return a.groupId === context.sourceGroup && Boolean(context.commandId) && commands.some(command =>
        command?.id === context.commandId && command.ativo !== false && (() => {
          const groups = command.gruposConfigurados === true ? command.grupos : module.gruposConfigurados === true ? module.grupos : p.grupos;
          return Array.isArray(groups) && (groups.length ? groups.includes(context.sourceGroup) :
            virtual && command.gruposConfigurados !== true && module.gruposConfigurados !== true);
        })());
    }
    const groups = module.gruposConfigurados === true ? module.grupos : p.grupos;
    if (!Array.isArray(groups) || (!virtual || groups.length) && !groups.includes(context.sourceGroup)) return false;
    if (card === "groupManager") return !virtual && a.groupId === context.sourceGroup &&
      Boolean(context.ruleId) && Array.isArray(module.configuracao?.regras) &&
      module.configuracao.regras.some(rule => rule?.id === context.ruleId && rule.ativo === true);
    return a.groupId === context.sourceGroup ||
      (/^[0-9]{5,20}@s\.whatsapp\.net$/.test(a.groupId) && a.groupId === context.participant);
  } catch { return false; }
}
const {profileSession}=require("../mensageiro-v3/profile-session");
const {sanitizeSendDiagnostic}=require("./credits");
const profile = (w, id) => {
  const p = store.state.workspaces[w] ? store.getProfile(w, id) : null;
  if (!p || p.id !== id || p.workspaceId !== w) fail("perfil_nao_encontrado");
  return p;
};
function conflict(w, p, identities = {}) {
  const account=(p,card)=>identities[profileSession(p,card)] || (card==="attendance"?p.attendanceAccountRef:p.sessionAccountRef) || profileSession(p,card);
  if (!p.active) return;
  for (const other of Object.values(store.state.workspaces).flatMap(ws=>Object.values(ws.profiles||{}))) {
    if (other.id === p.id && other.workspaceId===w || !other.active)
      continue;
    const privateCards = ["attendance", "faq", "flows", "quickReplies"];
    if (cardActive(p,"attendance") && cardActive(other,"attendance") &&
        account(p,"attendance") === account(other,"attendance"))
      fail("perfis_conflitantes");
    if(other.workspaceId!==w && account(p,"groupManager")!==account(other,"groupManager"))continue;
    for (const card of CARDS.filter((c) => c !== "scheduled" && !privateCards.includes(c))) {
      if (!p.cards[card]?.active || !other.cards[card]?.active) continue;
      const groups = (value) =>
        value.cards[card].configuration?.gruposConfigurados === true ||
        value.cards[card].configuration?.grupos?.length
          ? value.cards[card].configuration.grupos || []
          : value.destinations || [];
      if (
        ["attendance", "faq", "flows", "quickReplies"].includes(card) ||
        groups(p).some((g) => groups(other).includes(g))
      )
        fail("perfis_conflitantes");
    }
  }
}
function saveSettings(w, p, input) {
  const attendance = p.cards.attendance;
  const manager = p.cards.groupManager;
  const exceptions = {};
  if (input.exemptions) {
    for (const key of ["isentarAdmins", "isentarDono"])
      if (typeof input.exemptions[key] === "boolean")
        exceptions[key] = input.exemptions[key];
  }
  store.saveCard(w, p.id, "attendance", {
    configuration: {
      ...attendance.configuration,
      v4: normalizeIntelligence(
        input.intelligence || attendance.configuration?.v4,
      ),
    },
  });
  const nested = manager.configuration?.configuracao;
  store.saveCard(w, p.id, "groupManager", {
    configuration: {
      ...manager.configuration,
      ...exceptions,
      ...(nested ? { configuracao: { ...nested, ...exceptions } } : {}),
      v4: {
        ...normalizeModeration(input.moderation || manager.configuration?.v4),
        migrationVersion: 4,
        sourceRevision: manager.configuration?.v4?.sourceRevision || p.revision,
      },
    },
  });
}
function execute(operation, a) {
  if (operation === "timer_list") {
    store.reload();const first=[];let nextAt=null;
    for(const [workspaceId,ws] of Object.entries(store.state.workspaces)) {
      const pending=Object.values(ws.messengerTasks||{}).filter(t=>t.status==="pending").sort((a,b)=>a.dueAt-b.dueAt);
      if(pending.length)nextAt=nextAt===null?pending[0].dueAt:Math.min(nextAt,pending[0].dueAt);
      if(pending[0]?.dueAt<=Date.now())first.push({...pending[0],workspaceId});
    }
    const start=first.length?timerCursor%first.length:0;
    const ordered=first.slice(start).concat(first.slice(0,start));
    if(a.take&&first.length)timerCursor=(start+16)%first.length;
    return {tasks:ordered.slice(0,16),nextAt};
  }
  if (operation === "universal_sessions") {
    store.reload();
    const sessions = new Map();
    for (const [workspaceId, ws] of Object.entries(store.state.workspaces))
      for (const p of Object.values(ws.profiles || {}))
        if (p.workspaceId === workspaceId && p.execution?.version === 4) {
          sessions.set(JSON.stringify([workspaceId, p.sessionId]), { workspaceId, sessionId: p.sessionId });
          sessions.set(JSON.stringify([workspaceId, profileSession(p,"attendance")]), {workspaceId,sessionId:profileSession(p,"attendance")});
          if (sessions.size > 10000) fail("v4_scope_invalid");
        }
    return [...sessions.values()];
  }
  if (operation === "outbound_targets") {
    // Read-only, bounded result in the existing worker. No runtime activation,
    // replay, refund or new financial authority after a process restart.
    store.reload();
    const targets = new Map();
    for (const [workspaceId, ws] of Object.entries(store.state.workspaces))
      for (const row of Object.values(ws.claims || {})) {
        if (row.card !== "v4_outbound" || ["settled", "not_sent"].includes(row.stage) ||
            row.identity?.workspaceId !== workspaceId || !["mensageiro_v4", "mensageiro_original"].includes(row.identity?.origin) ||
            row.identity?.destinationId !== row.groupId || !row.messageId) continue;
        const t = { workspaceId, profileId: row.profileId, sessionId: row.sessionId, groupId: row.groupId };
        targets.set(JSON.stringify(t), t);
        if (targets.size > 4096) fail("v4_ack_backpressure");
      }
    return [...targets.values()];
  }
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(a.workspaceId || ""))
    fail("workspace_invalido");
  const w = a.workspaceId;
  store.reload();
  if (operation === "authorize_original") return originalAuthorized(w, a);
  // The original controller reuses the bounded, durable conversation store.
  // No V4 engine/profile activation and no financial or transport operation here.
  if (operation === "original_conversation") {
    const all = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR || "/data", "mensageiro.json"), "utf8"));
    const config = all[w], profiles = Array.isArray(config?.perfis) ? config.perfis : [];
    const p = profiles.find(p => p?.id === a.profileId && !p.removidoEm);
    const virtual = a.profileId === "__legacy__" && !profiles.length;
    if (!config || !a.sessionId || (!p && !virtual)) fail("scope_invalid");
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR || "/data", "clientes", w, "mensageiro-config.json"), "utf8")); }
    catch(e) { if(e.code !== "ENOENT") throw e; }
    const pv = virtual ? saved.atendimento || saved : saved.atendimentosPorPerfil?.[p.id];
    const session = virtual ? pv?.sessaoAtendimentoId || pv?.sessaoId || config?.sessaoId :
      pv?.sessaoIndependente === true ? pv.sessaoAtendimentoId || pv.sessaoId : p.sessaoId;
    if (!pv && p && a.action === "list" && p.sessaoId === a.sessionId) return [];
    if (!pv || session !== a.sessionId || !["get","begin","check","finish","human","list"].includes(a.action)) fail("scope_invalid");
    const rows = store.state.workspaces[w]?.messengerRuntime || {};
    const scope = row => row?.original === true && row.profileId === a.profileId && row.sessionId === a.sessionId;
    if(a.action === "list") return Object.values(rows).filter(scope).sort((x,y)=>y.at-x.at).slice(0,100)
      .map(row=>({contactId:row.contactId,sourceJid:row.sourceJid,humanPaused:row.humanPaused===true&&(!row.humanUntil||row.humanUntil>Date.now()),humanUntil:row.humanUntil||0,at:row.at}));
    if (!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(a.contactId || "")) fail("contato_invalido");
    const key = Object.keys(rows).find(key=>scope(rows[key]) &&
      (rows[key].contactId === a.contactId || rows[key].sourceJid === a.groupId)) ||
      require("node:crypto").createHash("sha256").update(JSON.stringify(["original",w,a.profileId,a.sessionId,a.contactId])).digest("hex");
    const row = rows[key];
    const paused = x => x?.humanPaused === true && (!x.humanUntil || x.humanUntil > Date.now());
    if(a.action === "get") return row || {};
    if(a.action === "check") return {allowed:!paused(row) && (!a.turn || row?.turn === a.turn),turn:row?.turn||0};
    if(a.action !== "human" && !originalAuthorized(w,a)) fail("scope_invalid");
    return store.transaction(()=>{
      const ws = store._workspace(w,true), now=Date.now();ws.messengerRuntime ||= {};
      for(const [id,item] of Object.entries(ws.messengerRuntime))
        if(item.original === true && now-(item.at||0)>86400000 && !paused(item)) delete ws.messengerRuntime[id];
      if(Object.keys(ws.messengerRuntime).length>=1000 && !ws.messengerRuntime[key]) fail("runtime_limit");
      const item=ws.messengerRuntime[key] ||= {original:true,profileId:a.profileId,sessionId:a.sessionId,
        contactId:a.contactId,sourceJid:a.groupId,turn:0,at:now,seen:[]};
      if(!scope(item))fail("scope_invalid");
      let resumed=false;
      if(a.action === "begin") {
        if(!/^[A-Za-z0-9_-]{1,120}$/.test(a.messageId || ""))fail("scope_invalid");
        const id=require("node:crypto").createHash("sha256").update(a.messageId).digest("hex");
        if(item.seen.includes(id))return {...item,duplicate:true};
        if(now-(item.at||0)>30*60000&&!paused(item)){item.assunto="";item.produtoId="";item.flow=null;}
        if(item.humanPaused && item.humanUntil && item.humanUntil<=now){item.humanPaused=false;item.humanUntil=0;resumed=true;}
        item.seen=[...item.seen,id].slice(-64);item.turn++;
        if(paused(item) && item.humanUntil && item.resumeMinutes>0) item.humanUntil=now+item.resumeMinutes*60000;
      } else if(a.action === "human") {
        item.turn++;item.flow=null;item.humanPaused=a.paused===true;
        item.resumeMinutes=Math.max(0,Math.min(1440,Number(a.minutes)||0));
        item.humanUntil=item.humanPaused&&item.resumeMinutes?now+item.resumeMinutes*60000:0;
      } else {
        if(paused(item) || item.turn!==a.turn)return {allowed:false};
        const patch=a.patch || {};
        for(const k of ["assunto","produtoId","lastResponseHash","lastResponseAt","flow"])
          if(Object.hasOwn(patch,k)) item[k]=patch[k];
        if(patch.humanPaused===true){item.humanPaused=true;item.resumeMinutes=Math.max(0,Math.min(1440,Number(a.minutes)||0));item.humanUntil=item.resumeMinutes?now+item.resumeMinutes*60000:0;item.flow=null;}
      }
      item.at=now;
      store._touch(ws,"original_conversation",{profileId:a.profileId,operation:a.action});
      return {...item,allowed:!paused(item),resumed};
    });
  }

  if(operation === "delete_profile") return store.transaction(()=>{
    if(a.confirmDelete!==true)fail("profile_delete_confirmation_required");
    const ws=store.state.workspaces[w],deleted=store.state.deletedIds?.profiles?.[a.profileId];
    if(!ws?.profiles?.[a.profileId]&&deleted?.workspaceId===w)return {deleted:false,alreadyDeleted:true,profileId:a.profileId};
    const p=profile(w,a.profileId);
    if(!Number.isInteger(a.expectedRevision)||a.expectedRevision!==p.revision)fail("conflito_revisao");
    // Never erase or strand an in-flight send or its financial correlation.
    if(Object.values(ws.messengerTasks||{}).some(t=>t.profileId===p.id&&t.status==="started")||Object.values(ws.claims||{}).some(c=>c.profileId===p.id&&
      (c.status==="claimed"||c.card==="v4_outbound"&&!["settled","not_sent"].includes(c.stage))))
      fail("profile_execution_busy");
    let cancelledTasks=0;
    for(const task of Object.values(ws.messengerTasks||{}))if(task.profileId===p.id&&task.status==="pending"){
      task.status="cancelled";task.finishedAt=Date.now();cancelledTasks++;
    }
    const result=store.deleteProfile(w,p.id,{expectedRevision:p.revision});
    store._touch(ws,"messenger_profile_tasks_cancelled",{profileId:p.id,count:cancelledTasks});
    return {...result,cancelledTasks};
  });
  if(operation === "is_automated") return Object.values(store.state.workspaces[w]?.claims||{}).some(c=>
    c.card==="v4_outbound" && c.sessionId===a.sessionId && (!a.profileId || c.profileId===a.profileId) && c.messageId===a.messageId);
  if(["timer_add","timer_claim","timer_finish"].includes(operation))return store.transaction(()=>{
    const p=profile(w,a.profileId),ws=store.state.workspaces[w],now=Date.now();ws.messengerTasks||={};
    if(operation==="timer_finish"){
      const task=ws.messengerTasks[a.id];if(!task||task.profileId!==p.id||task.status!=="started")fail("scope_invalid");
      task.status=["done","blocked"].includes(a.status)?a.status:"ambiguous";task.finishedAt=now;
      store._touch(ws,"messenger_timer_finished",{profileId:p.id,status:task.status});return true;
    }
    const task=operation==="timer_claim"?ws.messengerTasks[a.id]:null;
    if(operation==="timer_claim"&&(!task||task.profileId!==p.id||task.status!=="pending"||task.dueAt>now))return null;
    const sessionId=task?.sessionId||a.sessionId,revision=task?.revision||a.expectedRevision,ref=task?.contactRef||a.contactRef;
    const row=ws.messengerRuntime?.[ref];
    const valid=p.active&&p.execution?.version===4&&p.execution.activatedAt&&cardActive(p,"attendance")&&
      p.revision===revision&&profileSession(p,"attendance")===sessionId&&row?.profileId===p.id&&row.sessionId===sessionId&&!(row.humanUntil>now)&&(!task||task.turn===row.turn);
    if(operation==="timer_claim"){
      if(!valid||now-task.dueAt>90000){task.status=valid?"expired":"cancelled";store._touch(ws,"messenger_timer_cancelled",{profileId:p.id,status:task.status});return null;}
      task.status="started";task.startedAt=now;return {...task,workspaceId:w};
    }
    if(!valid)fail("context_changed");
    if(!Array.isArray(a.tasks)||a.tasks.length>8||!/^[a-f0-9]{64}$/.test(ref||""))fail("fluxo_invalido");
    const tasks=ws.messengerTasks;
    for(const [id,t] of Object.entries(tasks))if(!["pending","started"].includes(t.status)&&now-(t.finishedAt||t.dueAt)>86400000)delete tasks[id];
    if(Object.values(tasks).filter(t=>["pending","started"].includes(t.status)).length+a.tasks.length>512)fail("runtime_limit");
    for(const task of a.tasks){
      if(!/^[a-f0-9]{64}$/.test(task.id||"")||!Number.isFinite(task.dueAt)||task.dueAt<now-90000||task.dueAt>now+86400000||
         !/^[A-Za-z0-9_:-]+@(?:s\.whatsapp\.net|lid)$/.test(task.contactId||""))fail("fluxo_invalido");
      if(!tasks[task.id])tasks[task.id]={...task,profileId:p.id,revision:p.revision,sessionId,contactRef:ref,turn:row.turn,status:"pending"};
    }
    store._touch(ws,"messenger_timers_queued",{profileId:p.id,count:a.tasks.length});return true;
  });
  if (operation === "module" || operation === "apply_template") return store.transaction(() => {
    const p = profile(w,a.profileId);
    if(a.expectedRevision !== p.revision) fail("conflito_revisao");
    if(operation === "apply_template") {
      if(p.active) fail("desative_perfil_para_modelo");
      const model = template(a.templateId,p.destinations);
      for(const [name,configuration] of Object.entries(model.modules)) store.saveCard(w,p.id,name,{active:false,
        configuration:{universal:configuration,...(name==="groupManager"?{v4:{migrationVersion:4,rules:[]}}:{})}});
      for(const name of ["faq","flows","quickReplies"]) store.saveCard(w,p.id,name,{active:false,configuration:p.cards[name].configuration||{}});
      const current=store.state.workspaces[w].profiles[p.id];
      current.niche=model.niche; current.template={id:model.id,version:model.version};
      return lightProfile(profile(w,p.id));
    }
    if(!MODULES.includes(a.card)) fail("card_invalido");
    const current=p.cards[a.card], previous=current.configuration?.universal;
    const config=normalizeModule(a.card,a.configuration === undefined ? previous || {} : a.configuration,p.destinations);
    const active=a.active===undefined?current.active:a.active===true;
    store.saveCard(w,p.id,a.card,{active,configuration:{...current.configuration,universal:config,
      ...(config.groups===undefined?{grupos:[],gruposConfigurados:false}:{grupos:config.groups,gruposConfigurados:true})}});
    // Existing manual FAQ/flows/quick replies remain configured and active.
    conflict(w,profile(w,p.id),a.sessionIdentities);
    return lightProfile(profile(w,p.id));
  });
  if (["conversation","interaction","human","strike"].includes(operation)) {
    const p=profile(w,a.profileId);
    if(!/^[a-f0-9]{64}$/.test(a.contactRef||"")) fail("contato_invalido");
    if(operation === "conversation") {
      const row=store.state.workspaces[w].messengerRuntime?.[a.contactRef];
      if(row&&row.profileId!==p.id)fail("scope_invalid");return row||{};
    }
    return store.transaction(()=> {
      const current=profile(w,a.profileId);
      const expectedSession=profileSession(current,operation==="strike"?"groupManager":a.card||"attendance");
      if(current.revision!==a.expectedRevision || expectedSession!==a.sessionId) fail("conflito_revisao");
      if(operation!=="human" && (!current.active || current.execution?.version!==4)) fail("activation_confirmation_required");
      const ws=store.state.workspaces[w], now=Date.now();
      ws.messengerRuntime ||= {};
      for(const [key,row] of Object.entries(ws.messengerRuntime)) if(now-(row.at||0)>86400000 && !(row.humanUntil>now)) delete ws.messengerRuntime[key];
      if(Object.keys(ws.messengerRuntime).length>=1000 && !ws.messengerRuntime[a.contactRef]) fail("runtime_limit");
      const row=ws.messengerRuntime[a.contactRef] ||= {profileId:p.id,sessionId:a.sessionId,at:now,cooldowns:{}};
      if(row.profileId!==p.id || row.sessionId!==a.sessionId) fail("scope_invalid");
      if(operation === "human") {
        row.humanUntil=a.paused===true?now+Math.max(1,Math.min(1440,Number(a.minutes)||60))*60000:0;
        row.node=null;
        for(const task of Object.values(ws.messengerTasks||{}))if(task.contactRef===a.contactRef&&task.status==="pending")task.status="cancelled";
      } else if(operation === "strike") {
        row.strikes ||= {};
        const strikeKey="rule:"+a.ruleId;
        if(Object.keys(row.strikes).length>=30&&!row.strikes[strikeKey]) fail("runtime_limit");
        const entries=(row.strikes[strikeKey]||[]).filter(e=>now-e.at<a.windowMinutes*60000);
        if(!entries.some(e=>e.id===a.eventRef)) entries.push({id:a.eventRef,at:now});
        row.strikes[strikeKey]=entries.slice(-4); row.at=now;
        store._touch(ws,"messenger_strike",{profileId:p.id,ruleId:a.ruleId,count:entries.length});
        return {count:entries.length};
      } else {
        if(row.humanUntil>now) return {allowed:false,reason:"human_paused"};
        if((row.cooldowns[a.slot]||0)>now) return {allowed:false,reason:"cooldown"};
        if(Object.keys(row.cooldowns).length>=60 && !Object.hasOwn(row.cooldowns,a.slot)) fail("runtime_limit");
        row.cooldowns[a.slot]=now+(Number(a.cooldownSeconds)||0)*1000;
        if(a.slot==="attendance")row.turn=(row.turn||0)+1;
        if(a.humanPauseMinutes) {row.humanUntil=now+a.humanPauseMinutes*60000;row.node=null;
          for(const task of Object.values(ws.messengerTasks||{}))if(task.contactRef===a.contactRef&&task.status==="pending")task.status="cancelled";}
        if(a.variables){const allowed=current.cards.attendance.configuration?.universal?.variableNames||[];
          if(Object.keys(a.variables).some(k=>!allowed.includes(k)||typeof a.variables[k]!=="string"||a.variables[k].length>500))fail("fluxo_invalido");row.variables={...a.variables};}
        if(a.lastIntent)row.lastIntent=String(a.lastIntent).slice(0,100);
        if(Object.hasOwn(a,"node")) row.node=a.node;
      }
      row.at=now; store._touch(ws,"messenger_conversation",{profileId:p.id,operation});
      return {allowed:true,humanUntil:row.humanUntil||0,node:row.node||null,turn:row.turn||0};
    });
  }
  if(operation === "history") {
    profile(w,a.profileId);
    const ws=store.state.workspaces[w];
    return (ws.audit || []).slice(-500).map(e=>({event:e,claim:e.key?ws.claims[e.key]:null}))
      .filter(({event:e,claim:c})=>e.profileId===a.profileId||c?.profileId===a.profileId)
      .slice(-Math.min(100,Math.max(1,Number(a.limit)||30)))
      .map(({event:e,claim:c})=>({at:e.at,event:e.event,profileId:a.profileId,ruleId:e.ruleId,count:e.count,
        executionRef:e.key?require("node:crypto").createHash("sha256").update(e.key).digest("hex"):undefined,
        card:c?.card,status:c?.status,stage:c?.stage,ack:c?.ack,ackAt:c?.ackAt,result:c?.result}));
  }
  if (operation === "state") {
    const workspace = store.state.workspaces[w];
    return {
      profiles: Object.values(workspace?.profiles || {})
        .filter((p) => p.workspaceId === w)
        .map(lightProfile),
      schedules: Object.values(workspace?.schedules || {})
        .filter(
          (s) =>
            s.workspaceId === w &&
            workspace.profiles[s.profileId]?.workspaceId === w,
        )
        .map((s) => ({
          id: s.id,
          profileId: s.profileId,
          revision: s.revision,
          name: s.name,
          active: s.active,
          nextRunAt: s.nextRunAt,
          destinations: s.destinations,
          timezone: s.timezone,
        })),
    };
  }
  if (operation === "profile") return profile(w, a.profileId);
  if (operation === "authorize" || operation === "scheduled_authorize") {
    const p = store.state.workspaces[w]?.profiles[a.profileId];
    if (!p || p.workspaceId !== w || !p.active || profileSession(p,a.card) !== a.sessionId ||
        p.revision !== a.expectedRevision || p.execution?.version !== 4 || !p.execution.activatedAt ||
        !cardActive(p, a.card)) return false;
    if (operation === "scheduled_authorize") {
      const s = store.getSchedule(w, a.scheduleId);
      const module=p.cards.scheduled.configuration?.universal;
      if(module && (!p.destinations.includes(a.destination)||module.groups&&!module.groups.includes(a.destination))) return false;
      return !!(s && s.profileId === p.id && s.active && s.revision === a.scheduleRevision && s.destinations.includes(a.destination));
    }
    return true;
  }
  if (operation === "schedules") {
    profile(w,a.profileId);
    return store
      .listSchedules(w, { includeInactive: true })
      .filter((s) => s.profileId === a.profileId);
  }
  if (operation === "schedule")
    return store.transaction(() => {
      const p = profile(w, a.profileId);
      if (!a.remove)
        validateImages(
          a.input,
          a.scheduleId ? store.getSchedule(w, a.scheduleId)?.content : null,
        );
      if (a.scheduleId) {
        const s = store.getSchedule(w, a.scheduleId);
        if (!s || s.profileId !== p.id) fail("programacao_nao_encontrada");
        if (a.expectedRevision !== s.revision) fail("conflito_revisao");
        if (a.remove)
          return store.deleteSchedule(w, s.id, {
            expectedRevision: s.revision,
          });
        return store.updateSchedule(
          w,
          s.id,
          {
            ...normalizeSchedule(a.input, s),
            active:
              a.input.ativo === undefined ? s.active : a.input.ativo === true,
          },
          { expectedRevision: s.revision },
        );
      }
      const input = { ...a.input };
      delete input.nextRunAt;
      if (!input.recurrence && !["horario", "intervalo"].includes(input.tipo))
        fail("programacao_invalida");
      const normalized = normalizeSchedule(input);
      if (
        !normalized.nextRunAt ||
        Date.parse(normalized.nextRunAt) <= Date.now()
      )
        fail("programacao_passada");
      const s = store.createSchedule(w, p.id, {
        ...normalized,
        allowInactive: true,
      });
      return store.updateSchedule(
        w,
        s.id,
        { active: a.input.ativo === true },
        { expectedRevision: s.revision },
      );
    });
  if (operation === "save")
    return store.transaction(() => {
      const body = a.input;
      let p;
      if (a.universal === true && a.profileId && body.active === true &&
          profile(w, a.profileId).execution?.version !== 4 && body.confirmLegacyReview !== true)
        fail("legacy_review_required");
      if (a.profileId) {
        p = profile(w, a.profileId);
        if (body.expectedRevision !== p.revision) fail("conflito_revisao");
        p = store.updateProfile(w, p.id, {
          name: text(body.name, 100),
          sessionId: text(body.sessionId, 150),
          ...(body.attendanceSessionId!==undefined?{attendanceSessionId:text(body.attendanceSessionId,150)}:{}),
          active: body.active === true,
          destinations: list(body.destinations || [], 100),
        });
      } else {
        p = store.createProfile({
          workspaceId: w,
          sessionId: text(body.sessionId, 150),
          name: text(body.name, 100),
        });
        p = store.updateProfile(w, p.id, {
          destinations: list(body.destinations || [], 100),
          active: false,
        });
      }
      if (!p.name) fail("nome_obrigatorio");
      if(!a.profileId && body.attendanceSessionId!==undefined) store.updateProfile(w,p.id,{attendanceSessionId:text(body.attendanceSessionId,150)});
      if(a.sessionAccountRef) store.state.workspaces[w].profiles[p.id].sessionAccountRef=a.sessionAccountRef;
      if(a.attendanceAccountRef) store.state.workspaces[w].profiles[p.id].attendanceAccountRef=a.attendanceAccountRef;
      if(body.niche!==undefined) store.state.workspaces[w].profiles[p.id].niche=text(body.niche,100);
      for(const [name,current] of Object.entries(p.cards)) if(current.configuration?.universal) normalizeModule(name,current.configuration.universal,p.destinations);
      for(const schedule of store.listSchedules(w,{includeInactive:true}).filter(s=>s.profileId===p.id)) require("./schedule-options").assertSchedule(p,schedule);
      saveSettings(w, p, body);
      if (a.universal === true) {
        const current = profile(w, p.id);
        const previous = current.execution;
        if (body.active === true && body.confirmActivation !== true) fail("activation_confirmation_required");
        if (body.active === true && !Object.values(current.cards).some(c => c.active)) fail("active_card_required");
        // This field is not accepted by V3 profile/card payloads. Only this
        // authenticated adoption transaction can create the send authority.
        store.state.workspaces[w].profiles[p.id].execution = { version: 4,
          activatedAt: body.active === true ? previous?.activatedAt || new Date().toISOString() : null };
      }
      conflict(w, profile(w, p.id),a.sessionIdentities);
      return lightProfile(profile(w, p.id));
    });
  if (operation === "migrate")
    return store.transaction(() => {
      const p = profile(w, a.profileId);
      if (a.strictRevision === true && a.expectedRevision !== p.revision) fail("conflito_revisao");
      if (p.cards.groupManager.configuration?.v4?.migrationVersion === 4)
        return { alreadyMigrated: true, profile: lightProfile(p) };
      if (a.expectedRevision !== p.revision) fail("conflito_revisao");
      saveSettings(w, p, {});
      return {
        alreadyMigrated: false,
        profile: lightProfile(profile(w, p.id)),
      };
    });
  if (operation === "duplicate")
    return store.transaction(() => {
      const original = profile(w, a.profileId);
      const p = store.createProfile({
        workspaceId: w,
        sessionId: original.sessionId,
        name: original.name + " â€” cÃ³pia",
      });
      store.updateProfile(w, p.id, {
        destinations: original.destinations,
        active: false,
      });
      store.state.workspaces[w].profiles[p.id].niche=original.niche||"";
      if(original.attendanceSessionId) store.state.workspaces[w].profiles[p.id].attendanceSessionId=original.attendanceSessionId;
      if (a.universal === true) store.state.workspaces[w].profiles[p.id].execution = { version: 4, activatedAt: null };
      for (const card of CARDS) {
        const copy = JSON.parse(JSON.stringify(original.cards[card]));
        if (card === "commands" && copy.configuration?.comandos)
          copy.configuration.comandos = copy.configuration.comandos.map(
            (c) => ({ ...c, perfilId: p.id }),
          );
        store.saveCard(w, p.id, card, { ...copy, active: false });
      }
      // Schedules/claims/ACKs are intentionally never cloned or replayed.
      return lightProfile(profile(w, p.id));
    });
  if (operation === "card")
    return store.transaction(() => {
      const p = profile(w, a.profileId);
      if (p.revision !== a.expectedRevision) fail("conflito_revisao");
      if (!CARDS.includes(a.card)) fail("card_invalido");
      const current = p.cards[a.card];
      validateImages(a.configuration, current.configuration);
      const configuration = { ...current.configuration, ...a.configuration };
      // V4 migration metadata is only writable through the validated settings path.
      if (current.configuration?.v4)
        configuration.v4 = current.configuration.v4;
      else delete configuration.v4;
      store.saveCard(w, p.id, a.card, {
        active: a.active === true,
        configuration,
      });
      conflict(w, profile(w, p.id),a.sessionIdentities);
      return lightProfile(profile(w, p.id));
    });
  if (operation === "select") {
    const selected = selectProfile(store, {
      workspaceId: w,
      sessionId: a.sessionId,
      card: a.card,
      groupId: a.groupId,
    });
    const selectedProfile=selected.profileId ? profile(w, selected.profileId) : null;
    if(selectedProfile?.cards[a.card]?.configuration?.universal) {
      for(const [name,card] of Object.entries(selectedProfile.cards)) if(name!==a.card && !(a.card==="attendance"&&["faq","flows","quickReplies"].includes(name))) card.configuration=name==="groupManager"
        ? {v4:{migrationVersion:card.configuration?.v4?.migrationVersion}} : {};
      const prepare=value=> {
        if(!value||typeof value!=="object") return;
        if(value.media?.dataUri) {const m=value.media; value.media={type:m.type,mime:m.mime,bytes:m.bytes,prepared:Buffer.from(m.dataUri.split(",")[1],"base64")};}
        for(const [key,item] of Object.entries(value)) if(key!=="media") {
          if(Array.isArray(item)) item.forEach(prepare); else if(item&&typeof item==="object") prepare(item);
        }
      };
      prepare(selectedProfile.cards[a.card].configuration.universal);
    }
    return {
      ...selected,
      profile: selectedProfile,
    };
  }
  if (operation === "outbound_create")
    return store.transaction(() => {
      if (a.identity?.origin === "mensageiro_original") {
        if (!originalAuthorized(w, a) || a.identity.workspaceId !== w ||
            a.identity.operationId !== a.key || a.identity.destinationId !== a.groupId ||
            !/^original:[a-f0-9]{64}$/.test(a.parentKey || "") ||
            !/^original:[a-f0-9]{64}$/.test(a.key || "") ||
            !/^[A-Za-z0-9_-]{8,100}$/.test(a.messageId || "")) fail("outbound_scope_invalid");
        const parent = store.state.workspaces[w]?.claims[a.parentKey];
        if (parent && (parent.card !== "original_parent" || parent.profileId !== a.profileId ||
            parent.sessionId !== a.sessionId || parent.originalCard !== a.originalContext.card ||
            parent.sourceGroup !== (a.originalContext.sourceGroup || "") || parent.status !== "claimed")) fail("outbound_scope_invalid");
        if (!parent) {
          store._workspace(w, true);
          store.claimExecution(w, a.parentKey, { profileId: a.profileId,
            sessionId: a.sessionId, card: "original_parent", originalCard: a.originalContext.card,
            sourceGroup: a.originalContext.sourceGroup || "" });
        }
        return store.claimExecution(w, a.key, { profileId: a.profileId, card: "v4_outbound",
          parentKey: a.parentKey, sessionId: a.sessionId, groupId: a.groupId,
          identity: a.identity, messageId: a.messageId, stage: "prepared" });
      }
      const p = profile(w, a.profileId);
      const parent = store.state.workspaces[w]?.claims[a.parentKey];
      if (!parent || parent.profileId !== p.id || parent.status !== "claimed" ||
          profileSession(p,parent.card) !== a.sessionId || !p.active ||
          a.identity?.workspaceId !== w || a.identity?.operationId !== a.key ||
          a.identity?.destinationId !== a.groupId || a.identity?.origin !== "mensageiro_v4")
        fail("outbound_scope_invalid");
      return store.claimExecution(w, a.key, { profileId: p.id, card: "v4_outbound",
        parentKey: a.parentKey, sessionId: a.sessionId, groupId: a.groupId,
        identity: a.identity, messageId: a.messageId, stage: "prepared" });
    });
  if (operation === "outbound_patch")
    return store.transaction(() => {
      const ws = store.state.workspaces[w], row = ws?.claims[a.key];
      if (!row || row.card !== "v4_outbound") fail("outbound_missing");
      const transitions = { prepared: ["send_started", "not_sent"],
        send_started: ["local_resolved", "ambiguous", "not_sent", "settled"], local_resolved: ["settled", "ambiguous"],
        ambiguous: ["settled"], settled: [], not_sent: [] };
      if (row.stage === a.stage || row.stage === "settled") return true;
      if (!transitions[row.stage]?.includes(a.stage)) fail("outbound_transition_invalid");
      if (a.messageId) {
        if (row.messageId && row.messageId !== a.messageId) fail("outbound_identity_changed");
        row.messageId = a.messageId;
      }
      if (a.stage === "settled" && !["delivery_ack", "read", "played"].includes(row.ack))
        fail("outbound_ack_required");
      row.stage = a.stage;
      const diagnostic = sanitizeSendDiagnostic(a);
      Object.assign(row, diagnostic);
      // Preserve uncertain holds/claims from terminal-claim compaction.
      if (a.stage === "settled") { row.status = "confirmed"; row.completedAt = new Date().toISOString(); }
      if (a.stage === "not_sent") { row.status = "blocked"; row.completedAt = new Date().toISOString(); }
      store._touch(ws, "v4_outbound_state", { key: a.key, stage: a.stage, ...diagnostic });
      return true;
    });
  if (operation === "outbound_recover") {
    return Object.entries(store.state.workspaces[w]?.claims || {}).filter(([, row]) =>
      row.card === "v4_outbound" && row.profileId === a.profileId && row.sessionId === a.sessionId &&
      row.groupId === a.groupId && ["delivery_ack", "read", "played"].includes(row.ack) &&
      row.stage !== "settled").slice(0, 16).map(([key, row]) => ({ key, identity: row.identity }));
  }
  if (operation === "outbound_ack")
    return store.transaction(() => {
      if (!["delivery_ack", "read", "played"].includes(a.ack)) fail("outbound_ack_invalid");
      const ws = store.state.workspaces[w];
      const rows = Object.entries(ws?.claims || {}).filter(([, row]) =>
        row.card === "v4_outbound" && row.sessionId === a.sessionId &&
        row.profileId === a.profileId && row.groupId === a.groupId &&
        row.messageId === a.messageId && ["send_started", "local_resolved", "ambiguous"].includes(row.stage));
      if (rows.length > 1) fail("outbound_ack_ambiguous");
      return rows.map(([key, row]) => {
        if (!row.ack) {
          row.ack = a.ack; row.ackAt = new Date().toISOString();
          store._touch(ws, "v4_outbound_ack", { key, ack: a.ack });
        }
        return { key, identity: row.identity };
      });
    });
  if (operation === "claim")
    return store.transaction(() => {
      const p = profile(w, a.profileId);
      if (p.revision !== a.expectedRevision || !p.active) return false;
      return store.claimExecution(w, a.key, { profileId: p.id, card: a.card });
    });
  if (operation === "complete")
    return store.completeExecution(w, a.key, { status: a.status,
      ...(a.result?{result:Object.fromEntries(Object.entries(a.result).filter(([key,value])=>
        ["ruleId","reason","deleteAttempted","deleteResult","banAttempted","banResult","noticeResult","transportAccepted","deliveryConfirmed"].includes(key)&&
        (typeof value==="boolean"||typeof value==="string"&&value.length<=100)).concat(Object.entries(sanitizeSendDiagnostic(a.result))))}:{}) });
  fail("operacao_invalida");
}
parentPort.on("message", ({ id, operation, args }) => {
  try {
    parentPort.postMessage({ id, value: execute(operation, args) });
  } catch (error) {
    const code = String(error.code || error.message);
    parentPort.postMessage({
      id,
      error: /^[a-zA-Z0-9_:-]{1,100}$/.test(code)
        ? code
        : "v4_storage_indisponivel",
    });
  }
});
