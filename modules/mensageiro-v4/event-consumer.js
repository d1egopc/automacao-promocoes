"use strict";
// Consumer of already admitted native events. No socket/listener ownership,
// capture decisions, reconnects, timers or transport implementation here.
function createMessengerConsumer({ dispatch, human = async()=>{}, current, active, planAllowed,
  maxConcurrent = 4, maxPending = 128, maxPerWorkspace = 32, onResult = () => {} }) {
  const lanes = new Map(), running = new Set(), idle = [];
  let pending = 0, inFlight = 0, closed = false, scheduled = false;
  const report = result => { try { onResult(result); } catch {} };
  function settle() { if (!pending && !inFlight) while (idle.length) idle.shift()(); }
  function pump() {
    scheduled = false;
    for (const [key, lane] of lanes) {
      if (inFlight >= maxConcurrent) break;
      if (running.has(key) || !lane.length) continue;
      const task = lane.shift(); pending--; inFlight++; running.add(key);
      // Move served conversations to the back; no busy wait or unbounded chain.
      lanes.delete(key); if (lane.length) lanes.set(key, lane);
      Promise.resolve().then(async () => {
        const a = task.args;
        if (!current(a) || !active(a.workspaceId)) return { blocked: true, reason: "stale_context" };
        const base = { clienteId:a.workspaceId, sessaoId:a.sessionId, sock:a.sock,
          planoLiberado:planAllowed(a.workspaceId), upsertType:a.type };
        if (task.kind === "participants") return dispatch({ ...base, evento:a.event,
          card:a.event.action === "add" ? "welcome" : "farewell" });
        const group = a.message.key.remoteJid.endsWith("@g.us");
        if(!group&&a.message.key.fromMe)return human(a);
        if (!group) return dispatch({ ...base, mensagem:a.message, card:"attendance" });
        const result = await dispatch({ ...base, mensagem:a.message, card:"groupManager", diagnosticV2:a.diagnostic });
        if (result?.bloqueada === true || result?.result?.bloqueada === true) return result;
        return dispatch({ ...base, mensagem:a.message, card:"commands" });
      }).then(result => report({kind:task.kind,result}), () => report({kind:task.kind,reason:"consumer_error"}))
        .finally(() => { inFlight--; running.delete(key); schedule(); settle(); });
    }
    settle();
  }
  function schedule() { if (!scheduled) { scheduled = true; queueMicrotask(pump); } }
  function enqueue(kind, args) {
    args={...args,emitter:args.emitter??args.sock?.ev,onlineSince:args.sock?.__optimusMessengerOnlineSince};
    if (closed || !args.workspaceId || !args.sessionId || !current(args) ||
        !active(args.workspaceId) || args.sock?.__optimusMessengerLiveReady !== true)
      return {accepted:false,reason:"context_or_offline"};
    const group = args.message?.key?.remoteJid || args.event?.id;
    if (!group || group === "status@broadcast") return {accepted:false,reason:"destination_invalid"};
    if (kind === "message" && (args.type !== "notify" || !args.message?.key?.id || args.message.key.fromMe&&group.endsWith("@g.us")))
      return {accepted:false,reason:"not_live_incoming"};
    if (kind === "participants" && (!["add","remove","leave"].includes(args.event?.action) || !group.endsWith("@g.us")))
      return {accepted:false,reason:"participant_action_ignored"};
    let workspacePending = 0;
    for (const list of lanes.values()) workspacePending += list.filter(t => t.args.workspaceId === args.workspaceId).length;
    if (pending >= maxPending || workspacePending >= maxPerWorkspace) {
      report({kind,reason:"consumer_backpressure"}); return {accepted:false,reason:"consumer_backpressure"};
    }
    const key = JSON.stringify([args.workspaceId,args.sessionId,group]);
    const lane = lanes.get(key) || []; lane.push({kind,args}); lanes.set(key,lane); pending++; schedule();
    return {accepted:true};
  }
  const safe=(kind,args)=>{try{return enqueue(kind,args);}catch{report({kind,reason:"consumer_admission_error"});return {accepted:false,reason:"consumer_admission_error"};}};
  return { message:args=>safe("message",args), participants:args=>{
      if(!Array.isArray(args.event?.participants))return {accepted:false,reason:"participants_missing"};
      const participants=[...new Set((args.event?.participants||[]).map(v=>typeof v==="string"?v:v?.id||v?.lid).filter(Boolean))];
      if(!participants.length)return {accepted:false,reason:"participants_missing"};
      const results=participants.map(participant=>safe("participants",{...args,event:{...args.event,participants:[participant]}}));
      return {accepted:results.every(r=>r.accepted),acceptedCount:results.filter(r=>r.accepted).length,reason:results.find(r=>!r.accepted)?.reason};
    },
    stats:()=>({pending,inFlight,lanes:lanes.size}),
    drain:()=>!pending&&!inFlight?Promise.resolve():new Promise(resolve=>idle.push(resolve)),
    close:()=>{closed=true;} };
}
module.exports={createMessengerConsumer};
