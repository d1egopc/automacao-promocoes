"use strict";
// Optional configuration contract inside the existing V4 dispatch. No listener,
// timer loop, financial ledger or transport of its own.
const crypto = require("node:crypto");
const { body } = require("./moderation");
const { normalize } = require("./intelligence");
const { choose, payload } = require("./module-contract");
const { aplicarDelayAtendimento } = require("../mensageiro/service");
function contactRef(p, sessionId, contact) {
  return crypto.createHash("sha256").update(JSON.stringify([p.workspaceId,p.id,sessionId,contact])).digest("hex");
}
function contactReferences(p,sessionId,contact,sock,message){
  const ids=[contact],validPn=v=>/^[0-9]{5,20}@s\.whatsapp\.net$/.test(v||"");
  if(contact.endsWith("@lid")){
    const mapped=sock?.__mensageiroLidMap?.[contact];
    const rawPn=message?.key?.fromMe!==true?(message?.key?.senderPn||message?.senderPn):null;
    const senderPn=/^[0-9]{5,20}$/.test(rawPn||"")?rawPn+"@s.whatsapp.net":rawPn;
    const alternate=message?.key?.remoteJid===contact?(message.key.remoteJidAlt||senderPn):null;
    const pn=validPn(alternate)?alternate:mapped?.lid===contact&&validPn(mapped.jid)?mapped.jid:null;
    if(pn)ids.unshift(pn);
  }else if(validPn(contact))for(const [lid,pair] of Object.entries(sock?.__mensageiroLidMap||{})){
    if(pair?.lid===lid&&pair.jid===contact&&lid.endsWith("@lid")){ids.push(lid);break;}
  }
  return [...new Set(ids)].map(id=>contactRef(p,sessionId,id));
}
async function conversationState(repository,base,refs){
  const rows=[];for(const ref of refs)rows.push(await repository.call("conversation",{...base,contactRef:ref}));
  const state=rows.find(row=>row.at)||{};
  return {...state,humanUntil:Math.max(0,...rows.map(row=>row.humanUntil||0))};
}
function withinHours(hours, now) {
  if(!hours) return true;
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Sao_Paulo",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
    .formatToParts(now).filter(p=>p.type!=="literal").map(p=>[p.type,p.value]));
  const day=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].indexOf(parts.weekday), current=parts.hour+":"+parts.minute;
  if(hours.start <= hours.end) return hours.days.includes(day)&&current>=hours.start&&current<=hours.end;
  return (hours.days.includes(day)&&current>=hours.start)||(hours.days.includes((day+6)%7)&&current<=hours.end);
}
function matches(value, terms, mode="exact") {
  return terms.some(t=> {const n=normalize(t); return mode==="contains" ? (" "+normalize(value).replace(/[^\p{L}\p{N}]+/gu," ")+" ").includes(" "+n+" ") : mode==="starts" ? normalize(value).startsWith(n) : normalize(value)===n;});
}
async function executeModule({profile:p,card,message,event,sessionId,groupId,send,repository,revalidate,sock,deferredTask,wakeTimers=()=>{},now=Date.now(),delay=aplicarDelayAtendimento}) {
  const c=p.cards[card]?.configuration?.universal;
  if(!c || !["welcome","farewell","commands","attendance"].includes(card)) return null;
  const base={workspaceId:p.workspaceId,profileId:p.id,sessionId,card,expectedRevision:p.revision};
  const eventKey=message?.key?.id || JSON.stringify([event?.id,event?.action,event?.timestamp,event?.participants]);
  const variables={grupo:groupId,negocio:p.name,nome:message?.pushName || "participante",saudacao:"Olá"};
  const transmit=async (destination,values,key,extra={})=> {
    if(c.delaySeconds) await delay(c.delaySeconds);
    await revalidate();
    const result=await send(destination,payload(choose(values,key),{...variables,...extra}));
    return {processada:true,transportAccepted:!!result?.key?.id,deliveryConfirmed:false};
  };
  if(["welcome","farewell"].includes(card)) {
    const action=event?.action;
    if((card==="welcome"&&action!=="add")||(card==="farewell"&&!["remove","leave"].includes(action))) return {blocked:true,reason:"event_mismatch"};
    const participants=[...new Set((event.participants||[]).map(v=>typeof v==="string"?v:v.id||v.lid).filter(v=>/^[A-Za-z0-9_:-]+@(?:s\.whatsapp\.net|lid)$/.test(v||"")))];
    if(participants.length>(c.destination==="both"?4:8)) return {blocked:true,reason:"participant_limit"};
    let result={processada:false};
    for(const participant of participants) {
      const destinations=c.destination==="both"?[groupId,participant]:[c.destination==="private"?participant:groupId];
      for(const destination of destinations) result=await transmit(destination,c.responses,eventKey+participant,
        {nome:"participante",numero:participant.split("@")[0],acao:action});
    }
    return result;
  }
  const contact=message?.key?.participant || groupId;
  const refs=contactReferences(p,sessionId,contact,sock,message),ref=refs[0];
  if(card==="commands") {
    const command=c.commands.find(cmd=>matches(body(message),cmd.triggers)&&(!cmd.groups||cmd.groups.includes(groupId)));
    if(!command) return {processada:false,reason:"no_match"};
    const admitted=await repository.call("interaction",{...base,contactRef:ref,slot:"command:"+command.id,cooldownSeconds:command.cooldownSeconds});
    if(!admitted.allowed) return {blocked:true,reason:admitted.reason};
    return transmit(groupId,command.responses,eventKey);
  }
  if(groupId.endsWith("@g.us")||!withinHours(c.hours,now)) return {blocked:true,reason:"outside_private_hours"};
  const state=await conversationState(repository,base,refs);
  if(state.humanUntil>Date.now()) return {blocked:true,reason:"human_paused"};
  const {planPrivate,resolveSource}=require("./private-plan");
  if(deferredTask){
    const output=resolveSource(c,deferredTask.source);
    const values=deferredTask.step===0?output?.responses:output?.sequence?.[deferredTask.step-1]?.responses;
    if(!values?.length)return {blocked:true,reason:"flow_changed"};
    await revalidate();
    const result=await send(groupId,payload(choose(values,deferredTask.id),{...variables,...deferredTask.variables}));
    return {processada:true,transportAccepted:!!result?.key?.id,deliveryConfirmed:false};
  }
  const decision=planPrivate(c,body(message),state);
  if(!decision.human&&!decision.output?.responses?.length)return {processada:false,reason:"no_match"};
  const admit=await repository.call("interaction",{...base,contactRef:ref,slot:"attendance",cooldownSeconds:decision.human?0:c.cooldownSeconds,
    variables:decision.variables,lastIntent:decision.intent,...(decision.human?{humanPauseMinutes:c.humanPauseMinutes}:{node:decision.node||null})});
  if(!admit.allowed)return {blocked:true,reason:admit.reason};
  if(decision.human)return {processada:true,reason:"human_handoff",robotPaused:true};
  const output=decision.output;
  const steps=[{responses:output.responses,delaySeconds:c.delaySeconds},...(output.sequence||[])];
  const queued=[];let dueAt=now,result={processada:false};
  for(let i=0;i<steps.length;i++){
    dueAt+=steps[i].delaySeconds*1000;
    if(i===0&&dueAt<=now){await revalidate();const sent=await send(groupId,payload(choose(steps[i].responses,eventKey),{...variables,...decision.variables}));result={processada:true,transportAccepted:!!sent?.key?.id,deliveryConfirmed:false};}
    else queued.push({id:crypto.createHash("sha256").update(JSON.stringify([p.workspaceId,p.id,sessionId,eventKey,i])).digest("hex"),
      contactId:groupId,source:decision.source,step:i,dueAt,variables:decision.variables});
  }
  if(queued.length){await repository.call("timer_add",{...base,contactRef:ref,tasks:queued});wakeTimers();}
  return {...result,timersQueued:queued.length,intent:decision.intent,explicitRule:decision.explicit};
}
module.exports={executeModule,contactRef,contactReferences,conversationState,withinHours,matches};
