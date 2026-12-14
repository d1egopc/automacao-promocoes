"use strict";
// Read only, bounded search over the existing workspace Achados projection.
const { normalizarFrase, interpretar } = require("./atendimento-local");
const STOP = new Set("achei qualquer tanto faz oi ola opa bom boa dia tarde noite a o as os um uma de da do das dos para por com em no na e quero queria gostaria procura procurando buscar busca encontrar preciso tem tems promocao promocoes oferta ofertas produto produtos favor porfavor gostaria saber qual quais preco valor custa ate no maximo reais real rs tamanho polegadas polegada pol por ate mil milhao link manda mostra me voce voces vc vcs estou esse essa isto isso algo algum alguma umaa sobre mais menor melhor barata barato disponivel desconto meu minha minha umuma".split(" "));
const ALIASES = {tv:"televisao",tvs:"televisao",televisor:"televisao",televisores:"televisao",tela:"televisao",geladeira:"refrigerador"};
function tokens(s){return normalizarFrase(s).split(" ").filter(Boolean).map(x=>ALIASES[x]||x).filter(x=>x.length>1&&!STOP.has(x));}
function pequeno(a,b){if(a===b)return true;if(a.length<5||b.length<5||Math.abs(a.length-b.length)>1)return false;let i=0,j=0,n=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;}else{if(++n>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++;}}return n+(i<a.length||j<b.length?1:0)<=1;}
const PADRAO_ORCAMENTO=/\b(?:ate|no maximo|no valor de)\s*(?:r\$\s*|rs\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(mil)?\b/i;
function textoOrcamento(t){return String(t||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"");}
function orcamento(t){const m=textoOrcamento(t).match(PADRAO_ORCAMENTO);if(!m)return null;const n=Number(m[1].replace(/\./g,"")+"."+(m[2]||"0"))*(m[3]?1000:1);return Number.isFinite(n)&&n>0&&n<1e8?n:null;}
function analisar(texto,contexto={}){
 const intent=interpretar(texto,contexto).intencao;
 const saudacaoComPedido=intent==="saudacao"&&/\b(?:quero|procuro|procurando|comprar|preciso|busco|tem)\b/.test(normalizarFrase(texto));
 if(["humano","agradecimento","despedida","pagamento","entrega","localizacao","negativa"].includes(intent)||(intent==="saudacao"&&!saudacaoComPedido))return null;
 const pending=["busca_comercial","produto"].includes(contexto.pendencia?.tipo)?contexto.pendencia:null;
 if(intent==="desconhecida"&&!pending&&orcamento(texto)===null&&!/\b(?:quero|procuro|procurando|comprar|preciso|busco|buscar|tem)\b/.test(normalizarFrase(texto))) {
   const palavras=tokens(texto);
   if(!palavras.length||palavras.length>4||/\b(?:como|porque|quando|onde|qual|pedido|problema|erro|entrega|pagamento)\b/.test(normalizarFrase(texto)))return null;
 }
 const max=orcamento(texto);
 const semOrcamento=max===null?texto:textoOrcamento(texto).replace(PADRAO_ORCAMENTO," ");
 const ts=tokens(semOrcamento).slice(0,10);
 const detalhes=!!pending && (max!==null || /^\s*\d/.test(normalizarFrase(texto)));
 let termos=detalhes?[...new Set([...(pending.termos||[]),...ts.filter(x=>!/^(mil|reais)$/.test(x))])]:ts;
 if(!termos.length && pending)termos=pending.termos||[];
 if(!termos.length || (intent==="desconhecida"&&!pending&&termos.length>7))return null;
 return {termos:termos.slice(0,10),max:max??(detalhes?pending.max:null)};
}
function selecionar({texto,contexto={},itens=[]}){
 const busca=analisar(texto,contexto);if(!busca)return {busca:null,resultados:[]};
 const resultados=[];
 for(const item of itens.slice(0,300)){
  if(!item || !item.urlProduto || !item.titulo || !Number.isFinite(Number(item.precoAtual)) || Number(item.precoAtual)<=0)continue;
  if(busca.max!==null && Number(item.precoAtual)>busca.max)continue;
  const palavras=tokens(item.titulo+" "+(item.categoria||""));
  const relevantes=busca.termos.filter(t=>!/^\d/.test(t));
  const termoCompativel=t=>palavras.some(p=>pequeno(t,p) ||
    (t.length>=5 && p.length>t.length && p.length-t.length<=2 && p.startsWith(t) &&
      relevantes.some(outro=>outro!==t && palavras.includes(outro))));
  if(!relevantes.length || !relevantes.every(termoCompativel))continue;
  const numeros=busca.termos.filter(t=>/^\d/.test(t));
  if(numeros.some(t=>!palavras.includes(t)))continue;
  resultados.push(item);if(resultados.length===3)break;
 }
 return {busca,resultados};
}
function criarResposta({texto,contexto={},itens=[]}){
 const {busca,resultados}=selecionar({texto,contexto,itens});if(!busca)return null;
 const anterior=contexto.pendencia?.tipo==="busca_comercial"?Number(contexto.pendencia.tentativas)||0:0;
 const tentativas=Math.min(3,anterior+1);
 const pendencia={tipo:"busca_comercial",termos:busca.termos,max:busca.max,tentativas};
 if(!resultados.length){
  const mensagens=["Ainda não encontrei uma oferta confirmada para essa busca. Quer tentar outra marca, modelo ou faixa de preço?",
   "Ainda não encontrei uma oferta confirmada desse item. Se quiser, posso procurar outra opção.",
   "Entendi que pode ser qualquer opção. Ainda não tenho uma oferta confirmada; posso ajudar a procurar outro produto."];
  const semPreferencia=/\b(?:qualquer|tanto faz|sem preferencia)\b/.test(normalizarFrase(texto));
  const escolha=semPreferencia?2:Math.min(tentativas-1,1);
  return {intencao:"busca_comercial",assunto:"produto",produtoId:"",pendencia,respostas:[{tipo:"texto",conteudo:mensagens[escolha],delaySegundos:0}]};
 }
 const lines=resultados.map(item=>`• ${item.titulo}\nR$ ${Number(item.precoAtual).toFixed(2).replace(".",",")}${item.cupomConfirmado?`\nCupom: ${item.cupomConfirmado}`:""}\n${item.urlProduto}`);
 return {intencao:"busca_comercial",assunto:"produto",produtoId:"",pendencia,respostas:[{tipo:"texto",conteudo:`Encontrei estas ofertas recentes. Confira preço e disponibilidade no link:\n${lines.join("\n\n")}`,delaySegundos:0}]};
}
function buscarAchados(clienteId, getIntegracaoCliente, deps={}, busca=null){
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(clienteId||"")))throw Error("workspace_invalido");
 const fs=deps.fs||require("node:fs"),storage=deps.storage||require("../../utils/storage");
 const achados=deps.achados||require("../manual-v2/ofertas-v2-achados");
 const listas=deps.listas||require("../manual-v2/ofertas-v2-listas");
 const frescor=deps.frescor||require("../engine/flow-manager/flow-manager.service").avaliarFrescorComercialOferta;
 const path=storage.getClienteJsonPath(clienteId,achados.ARQUIVO_ACHADOS);
 let st;try{st=fs.statSync(path);}catch(e){if(e.code==="ENOENT")return [];throw e;}
 if(!st.isFile()||st.size>524288)throw Error("estoque_indisponivel");
 const now=Date.now();let n=0,provas=0;
 return achados.listarAchados(clienteId,{nowMs:now,resolverLinkProduto:item=>{
   if(++n>300||item.clienteId!==clienteId)return null;
   const data=Date.parse(item.capturadoEm||"");
   if(!Number.isFinite(data)||data>now)return null;
   const f=frescor({oferta:item},{agoraMs:now,ttlMs:600000});
   if(f.expirada||f.origemComercialCampo==="fallback_agora")return null;
   const identidade=item.identidadeProdutoVerificada;
   if(!identidade||!item.produtoId||String(identidade.id)!==String(item.produtoId)||identidade.marketplace!==item.marketplace)return null;
   if(busca && !selecionar({...busca,itens:[{...item,urlProduto:"prevalidacao"}]}).resultados.length)return null;
   if(++provas>10)return null;
   return listas.linkAfiliadoAchado(item,clienteId,{getIntegracaoCliente});
 }}).filter(x=>x.urlProduto);
}
async function confirmarOfertas(workspaceId,itens,deps={}) {
 const candidatos=itens.filter(x=>/^[1-9][0-9]{0,15}$/.test(String(x.ofertaIdAtual||x.id||""))).slice(0,3);
 if(!candidatos.length)return [];
 const query=deps.query||require("../engine/database").queryEngine;
 const ids=candidatos.map(x=>String(x.ofertaIdAtual||x.id));
 const r=await query(`SELECT o.id::text AS id, o.preco, o.cupom, q.capturado_em,
   q.item_payload->>'cupom' AS cupom_fila,
   COALESCE(NULLIF(q.item_payload->>'cupomExpiraEm',''),NULLIF(q.item_payload->>'validadeCupom','')) AS cupom_expira_em,
   COALESCE(NULLIF(q.item_payload->>'expiraEm',''),NULLIF(q.item_payload->'metadata'->'flowOperacional'->>'expiraEm','')) AS expira_em
   FROM engine_ofertas o
   JOIN engine_universal_queue_items q ON q.oferta_id=o.id AND q.workspace_id=$2
     AND (q.terminal_at IS NULL OR (q.status='sent' AND EXISTS (
       SELECT 1 FROM engine_universal_queue_destinations d
       WHERE d.queue_item_id=q.id AND d.workspace_id=q.workspace_id
         AND d.operation_epoch_started_at=q.operation_epoch_started_at
         AND d.status='sent' AND d.confirmed_at IS NOT NULL
         AND NULLIF(btrim(d.provider_message_id),'') IS NOT NULL
         AND NULLIF(btrim(d.confirmation_key),'') IS NOT NULL)))
   JOIN engine_operation_state s ON s.id=1 AND s.mode='UNIVERSAL' AND s.operation_epoch_started_at=q.operation_epoch_started_at
   WHERE o.id=ANY($1::bigint[]) AND o.status IN ('importada','oferta_criada','fila')
   AND EXISTS (SELECT 1 FROM engine_jobs_cliente j WHERE j.id=q.job_id AND j.oferta_id=o.id
     AND j.cliente_id=$2 AND j.status='oferta_criada')`,[ids,workspaceId]);
 if(!r?.ok || !Array.isArray(r.resultado?.rows))throw Error("consulta_comercial_indisponivel");
 const agora=Date.now(), validos=new Map();
 for(const row of r.resultado.rows){
  const capturado=Date.parse(row.capturado_em||""),expira=row.expira_em?Date.parse(row.expira_em):null;
  if(!Number.isFinite(capturado)||capturado>agora||agora-capturado>=600000||expira!==null&&(!Number.isFinite(expira)||expira<=agora))continue;
  validos.set(String(row.id),row);
 }
 return candidatos.filter(x=>validos.has(String(x.ofertaIdAtual||x.id))&&Number(validos.get(String(x.ofertaIdAtual||x.id)).preco)===Number(x.precoAtual)).map(x=>{
  const row=validos.get(String(x.ofertaIdAtual||x.id)),cupom=String(x.cupom||"").trim(),validade=Date.parse(row.cupom_expira_em||"");
  const cupomConfirmado=/^[A-Za-z0-9_-]{2,40}$/.test(cupom)&&cupom===row.cupom&&cupom===row.cupom_fila&&Number.isFinite(validade)&&validade>agora?cupom:"";
  return {...x,cupomConfirmado};
 });
}
module.exports={analisar,selecionar,criarResposta,buscarAchados,confirmarOfertas};
