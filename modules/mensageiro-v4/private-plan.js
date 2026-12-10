"use strict";
const {normalize}=require('./intelligence'),local=require('./local-knowledge');
function matches(value,terms,mode='exact'){
 const n=normalize(value),words=' '+n.replace(/[^\p{L}\p{N}]+/gu,' ')+' ';
 return (terms||[]).some(t=>mode==='contains'?words.includes(' '+normalize(t)+' '):mode==='starts'?n.startsWith(normalize(t)):n===normalize(t));
}
function resolveSource(c,source){
 if(source.kind==='auto')return {responses:local.responses(source.id,c.segment),sequence:[]};
 if(source.kind==='greeting'||source.kind==='fallback')return {responses:c[source.kind]||[],sequence:[]};
 return (c[source.kind==='rule'?'rules':source.kind==='node'?'nodes':'knowledge']||[]).find(x=>x.id===source.id)||null;
}
function planPrivate(c,value,state={}){
 const variables={...(state.variables||{})},node=c.nodes.find(n=>n.id===state.node);
 if(node?.capture)variables[node.capture]=String(value).slice(0,500);
 const eligible=r=>(r.conditions||[]).every(v=>String(variables[v.variable]||'')===v.equals);
 let selected=(node&&eligible(node)?node:null)?.options.find(o=>matches(value,o.terms)),source;
 if(selected)source={kind:'node',id:node.id};
 if(!selected){selected=[...c.rules].sort((a,b)=>b.priority-a.priority).find(r=>eligible(r)&&matches(value,r.terms,r.match));if(selected)source={kind:'rule',id:selected.id};}
 const explicit=!!selected,recognized=local.recognize(value,state);
 if(!selected&&c.mode!=='manual'){
   selected=c.rules.find(r=>eligible(r)&&r.intent&&r.intent===recognized);
   if(selected)source={kind:'rule',id:selected.id};
   if(!selected){selected=(c.knowledge||[]).find(r=>matches(value,r.terms,'contains')||r.intent&&r.intent===recognized);if(selected)source={kind:'knowledge',id:selected.id};}
 }
 const human=selected?.human===true||(!explicit&&(matches(value,c.humanTerms,'contains')||c.mode!=='manual'&&recognized==='human'));
 if(human)return {human:true,variables,intent:'human'};
 if(selected?.next)source={kind:'node',id:selected.next};
 if(!source&&/^(oi|ola|bom dia|boa tarde|boa noite)[!.\s]*$/.test(normalize(value))&&c.greeting.length)source={kind:'greeting'};
 if(!source&&c.mode!=='manual'&&recognized&&local.responses(recognized,c.segment).length)source={kind:'auto',id:recognized};
 if(!source&&c.fallback.length)source={kind:'fallback'};
 if(source?.kind==='node'&&!eligible(resolveSource(c,source)))return {source:null,output:null,variables,intent:recognized,explicit};
 return {source,output:source?resolveSource(c,source):null,node:source?.kind==='node'?source.id:selected?null:state.node,
   variables,intent:recognized||state.lastIntent||null,explicit};
}
module.exports={matches,resolveSource,planPrivate};
