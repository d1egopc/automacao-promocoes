"use strict";
// Shared local vocabulary; segment libraries ask clarifying questions, never
// supply unregistered prices, stock, diagnoses or business-specific facts.
const {normalize}=require("./intelligence");
const GENERAL=Object.freeze({
 greeting:{terms:["oi","ola","opa","e ai","bom dia","boa tarde","boa noite","bomdia"],responses:[{text:"Olá! Como posso ajudar?"},{text:"Olá! Conte como podemos ajudar."}]},
 support:{terms:["ajuda","suporte","atendimento","duvida","preciso de ajuda"],responses:[{text:"Conte sua dúvida para encaminharmos o atendimento."}]},
 human:{terms:["humano","atendente","falar com uma pessoa","falar com alguem"],responses:[]}
});
const SEGMENTS=Object.freeze({
 informatica:{label:"Informática",terms:["computador","notebook","pc","informatica"],responses:[{text:"Qual é o equipamento e o modelo? Descreva o que precisa."}]},
 assistencia:{label:"Assistência técnica",terms:["assistencia","conserto","reparo","servmaq","servcel"],responses:[{text:"Informe o aparelho, o modelo e sua solicitação para encaminharmos à equipe."}]},
 beleza:{label:"Beleza",terms:["beleza","cosmetico","perfume"],responses:[{text:"Qual produto ou atendimento você procura?"}]},
 pesca:{label:"Pesca",terms:["pesca","pescaria","vara","molinete"],responses:[{text:"Qual equipamento ou modalidade de pesca você procura?"}]}
});
function suggestSegment(name){const n=normalize(name);return Object.entries(SEGMENTS).find(([,v])=>v.terms.some(t=>n.includes(t)))?.[0]||null;}
function recognize(value,context={}){
 const n=normalize(value).replace(/[!?.,]+$/g,"");
 for(const [intent,v] of Object.entries(GENERAL))if(v.terms.some(t=>n===t || intent==="greeting"&&n.startsWith(t+" ") || intent!=="greeting"&&(" "+n+" ").includes(" "+t+" ")))return intent;
 if(/^(sim|isso|pode ser|certo)$/.test(n)&&context.lastIntent)return context.lastIntent;
 return Object.entries(SEGMENTS).find(([,v])=>v.terms.some(t=>(" "+n+" ").includes(" "+t+" ")))?.[0]||null;
}
function responses(intent,segment){return GENERAL[intent]?.responses || (intent===segment?SEGMENTS[segment]?.responses:[]) || [];}
module.exports={GENERAL,SEGMENTS,suggestSegment,recognize,responses};
