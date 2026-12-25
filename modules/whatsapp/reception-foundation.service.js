"use strict";
const {createBufferRecovery}=require("./baileys-buffer-recovery.service");
const {createNativeReceiverObservation,forkBootstrapObserver}=require("./native-receiver-observation");

// Composes the existing transport recovery and passive receiver on ONE socket.
// It never parses/imports an offer, sends a commercial message or creates sockets.
function createReceptionFoundation({isOwned,isCurrent,getScope,getGroups,journal,now=Date.now}={}){
  if([isOwned,isCurrent,getScope,getGroups].some(f=>typeof f!=="function"))throw Error("foundation_dependencies_required");
  const bindings=new WeakMap(),history=new Map();
  const key=(workspaceId,sessionId)=>JSON.stringify([workspaceId,sessionId]);
  const owned=(w,s)=>{try{return isOwned(w,s)===true;}catch{return false;}};
  const scope=(w,s)=>{try{return getScope(w,s);}catch{return null;}};
  function authorizedGroups(w,s){
    if(!owned(w,s)||!scope(w,s))return [];
    try{return getGroups(w,s)||[];}catch{return [];}
  }
  function ensure({workspaceId,sessionId,socket,generation,runtime={},birth=false}={}){
    if(!owned(workspaceId,sessionId))return {ok:false,reason:"session_owner_unverified"};
    if(!Number.isSafeInteger(generation)||generation<1)return {ok:false,reason:"socket_generation_invalid"};
    if(!socket?.ev||!isCurrent(workspaceId,sessionId,socket))return {ok:false,reason:"socket_not_current"};
    if(!birth&&!scope(workspaceId,sessionId))return {ok:false,reason:"observation_not_authorized"};
    const prior=bindings.get(socket)||socket.__optimusNativeReceiver;
    if(prior?.snapshot?.().active){bindings.set(socket,prior);return {ok:true,alreadyAttached:true,observer:prior};}
    const descriptor=Object.getOwnPropertyDescriptor(socket,"__optimusNativeReceiver");
    if(descriptor&&!descriptor.configurable)return {ok:false,reason:"observer_property_not_replaceable"};
    const observer=createNativeReceiverObservation({socket,workspaceId,sessionId,generation,runtime,now,journal,
      allowEmpty:true,groups:()=>authorizedGroups(workspaceId,sessionId),
      isCurrent:em=>owned(workspaceId,sessionId)&&isCurrent(workspaceId,sessionId,socket)&&socket.ev===em,
      onClose:snapshot=>{
        // Keep only bounded lifecycle/counter metadata for prior generations.
        // Never retain their message bodies, anchor arrays or credentials.
        const k=key(workspaceId,sessionId),rows=history.get(k)||[];
        rows.push({generation:snapshot.generation,bindingRef:snapshot.bindingRef,attachedAt:snapshot.attachedAt,
          lifecycle:snapshot.lifecycle,milestones:snapshot.milestones,counts:snapshot.counts,processing:snapshot.processing});
        history.delete(k);history.set(k,rows.slice(-4));
        if(history.size>128)history.delete(history.keys().next().value);
      }});
    if(!observer)return {ok:false,reason:"native_attachment_failed"};
    Object.defineProperty(socket,"__optimusNativeReceiver",{value:observer,configurable:true});
    bindings.set(socket,observer);
    socket.__optimusBufferRecovery?.attachNativeReceiver?.(socket,runtime);
    return {ok:true,alreadyAttached:false,observer};
  }
  function prepare({workspaceId,sessionId,generation,radarScope,bootstrapObserver,suppressionDiagnostics=false,report}={}){
    const verified=owned(workspaceId,sessionId);
    let currentSocket=null,observer=null;
    const recovery=createBufferRecovery({workspaceId,sessionId,radarScope,socketGeneration:generation,
      ownedSession:{verified,workspaceId,sessionId,channelType:"whatsapp"},
      suppressionDiagnostics,report,now,
      isCurrent:em=>Boolean(currentSocket&&isCurrent(workspaceId,sessionId,currentSocket)&&currentSocket.ev===em)});
    // The actual emitter identity is supplied at bind; no socket or auth is cloned.
    const bootstrap=verified?forkBootstrapObserver(bootstrapObserver,()=>observer):bootstrapObserver;
    return {recovery,bootstrapObserver:bootstrap,
      bind(socket,runtime){
        currentSocket=socket;
        const result=ensure({workspaceId,sessionId,socket,generation,runtime,birth:true});
        observer=result.observer||null;
        bootstrap?.attach?.();
        recovery?.attachNativeReceiver?.(socket,runtime);
        return result;
      }};
  }
  return {ensure,prepare,history:(w,s)=>owned(w,s)&&scope(w,s)?JSON.parse(JSON.stringify(history.get(key(w,s))||[])):[]};
}
module.exports={createReceptionFoundation};
