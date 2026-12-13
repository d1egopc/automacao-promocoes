"use strict";
// Read only, bounded search over the existing workspace Achados projection.
const { normalizarFrase, interpretar } = require("./atendimento-local");
const STOP = new Set("a o as os um uma de da do das dos para por com em no na e quero queria gostaria procura procurando buscar busca encontrar preciso tem tems promocao promocoes oferta ofertas produto produtos favor porfavor gostaria saber qual quais preco valor custa ate no maximo reais real rs tamanho polegadas polegada pol por ate mil milhao link manda mostra me voce voces vc vcs estou esse essa isto isso algo algum alguma umaa sobre mais menor melhor barata barato disponivel desconto meu minha minha umuma".split(" "));
const ALIASES = {tv:"televisao",tvs:"televisao",televisor:"televisao",televisores:"televisao",tela:"televisao",geladeira:"refrigerador"};
function tokens(s){return normalizarFrase(s).split(" ").filter(Boolean).map(x=>ALIASES[x]||x).filter(x=>x.length>1&&!STOP.has(x));}
function pequeno(a,b){if(a===b)return true;if(a.length<5||b.length<5||Math.abs(a.length-b.length)>1)return false;let i=0,j=0,n=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;}else{if(++n>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++;}}return n+(i<a.length||j<b.length?1:0)<=1;}
function orcamento(t){const s=normalizarFrase(t);const m=s.match(/\b(?:ate|no maximo|no valor de)\s*(?:rs\s*)?(\d+(?:[.,]\d+)?)\s*(mil)?\b/);if(!m)return null;const n=Number(m[1].replace(",","."))*(m[2]?1000:1);return Number.isFinite(n)&&n>0&&n<1e8?n:null;}
function analisar(texto,contexto={}){
 const intent=interpretar(texto,contexto).intencao;
 if(["humano","saudacao","agradecimento","despedida","pagamento","entrega","localizacao","negativa"].includes(intent))return null;
 const pending=["busca_comercial","produto"].includes(contexto.pendencia?.tipo)?contexto.pendencia:null;
 if(intent==="desconhecida"&&!pending&&orcamento(texto)===null&&!/\b(?:quero|procuro|procurando|comprar|preciso|busco|buscar|tem)\b/.test(normalizarFrase(texto)))return null;
 const max=orcamento(texto);
 const semOrcamento=max===null?texto:normalizarFrase(texto).replace(/\b(?:ate|no maximo|no valor de)\s*(?:rs\s*)?\d+(?:[.,]\d+)?\s*(?:mil)?\b/, " ");
 const ts=tokens(semOrcamento).slice(0,10);
 const detalhes=!!pending && (max!==null || /^\s*\d/.test(normalizarFrase(texto)));
 let termos=detalhes?[...new Set([...(pending.termos||[]),...ts.filter(x=>!/^(mil|reais)$/.test(x))])]:ts;
 if(!termos.length && pending)termos=pending.termos||[];
 if(!termos.length || (intent==="desconhecida"&&!pending&&termos.length>7))return null;
 return {termos:termos.slice(0,10),max:max??(detalhes?pending.max:null)};
}
function criarResposta({texto,contexto={},itens=[],agora=Date.now()}){
 const busca=analisar(texto,contexto);if(!busca)return null;
 const resultados=[];
 for(const item of itens.slice(0,300)){
  if(!item || !item.urlProduto || !item.titulo || !Number.isFinite(Number(item.precoAtual)) || Number(item.precoAtual)<=0)continue;
  if(busca.max!==null && Number(item.precoAtual)>busca.max)continue;
  const palavras=tokens(item.titulo+" "+(item.categoria||""));
  const relevantes=busca.termos.filter(t=>!/^\d/.test(t));
  if(!relevantes.length || !relevantes.every(t=>palavras.some(p=>pequeno(t,p))))continue;
  const numeros=busca.termos.filter(t=>/^\d/.test(t));
  if(numeros.some(t=>!palavras.includes(t)))continue;
  resultados.push(item);if(resultados.length===3)break;
 }
 const pendencia={tipo:"busca_comercial",termos:busca.termos,max:busca.max,tentativas:1};
 if(!resultados.length)return {intencao:"busca_comercial",assunto:"produto",produtoId:"",pendencia,respostas:[{tipo:"texto",conteudo:"Ainda não encontrei uma oferta confirmada para essa busca. Quer tentar outra marca, modelo ou faixa de preço?",delaySegundos:0}]};
 const lines=resultados.map(item=>`• ${item.titulo}\nR$ ${Number(item.precoAtual).toFixed(2).replace(".",",")}\n${item.urlProduto}`);
 return {intencao:"busca_comercial",assunto:"produto",produtoId:"",pendencia,respostas:[{tipo:"texto",conteudo:`Encontrei estas ofertas recentes. Confira preço e disponibilidade no link:\n${lines.join("\n\n")}`,delaySegundos:0}]};
}
function buscarAchados(clienteId, getIntegracaoCliente, deps={}){
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(clienteId||"")))throw Error("workspace_invalido");
 const fs=deps.fs||require("node:fs"),storage=deps.storage||require("../../utils/storage");
 const achados=deps.achados||require("../manual-v2/ofertas-v2-achados");
 const listas=deps.listas||require("../manual-v2/ofertas-v2-listas");
 const frescor=deps.frescor||require("../engine/flow-manager/flow-manager.service").avaliarFrescorComercialOferta;
 const path=storage.getClienteJsonPath(clienteId,achados.ARQUIVO_ACHADOS);
 let st;try{st=fs.statSync(path);}catch(e){if(e.code==="ENOENT")return [];throw e;}
 if(!st.isFile()||st.size>524288)throw Error("estoque_indisponivel");
 const now=Date.now();let n=0;
 return achados.listarAchados(clienteId,{nowMs:now,resolverLinkProduto:item=>{
   if(++n>300||item.clienteId!==clienteId)return null;
   const data=Date.parse(item.capturadoEm||"");
   if(!Number.isFinite(data)||data>now)return null;
   const f=frescor({oferta:item},{agoraMs:now,ttlMs:600000});
   if(f.expirada||f.origemComercialCampo==="fallback_agora")return null;
   const identidade=item.identidadeProdutoVerificada;
   if(!identidade||!item.produtoId||String(identidade.id)!==String(item.produtoId)||identidade.marketplace!==item.marketplace)return null;
   return listas.linkAfiliadoAchado(item,clienteId,{getIntegracaoCliente});
 }}).filter(x=>x.urlProduto);
}
module.exports={analisar,criarResposta,buscarAchados};
