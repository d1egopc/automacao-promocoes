"use strict";
// Consulta privada. A cadência e a expiração da distribuição permanecem no RIO.
const DIA = 24 * 60 * 60 * 1000;
const PAGINA = 160;
const { normalizarFrase, interpretar } = require("./atendimento-local");
const STOP = new Set("achei qualquer tanto faz oi ola opa bom boa dia tarde noite a o as os um uma de da do das dos para por com em no na e quero queria gostaria procura procurando buscar busca encontrar preciso tem tems promocao promocoes oferta ofertas produto produtos favor porfavor gostaria saber qual quais preco valor custa ate no maximo reais real rs tamanho polegadas polegada pol por ate mil milhao link manda mostra me voce voces vc vcs estou esse essa isto isso algo algum alguma umaa sobre mais menor melhor barata barato disponivel desconto meu minha minha umuma".split(" "));
const ALIASES = {tv:"televisao",tvs:"televisao",televisor:"televisao",televisores:"televisao",tela:"televisao",geladeira:"refrigerador"};
const PEDIDO=/^(?:conseg(?:ue|ues|uem|uir|u[ie]|uindo)|poderia|pode(?:m|s)?|poder(?:ia|iam)|encontr(?:a|e|ar|ou)|arrum(?:a|e|ar)|quer(?:o|ia)|teria|teriam|gostaria|precis(?:o|ava))$/;
function tokens(s){return normalizarFrase(s).split(" ").filter(Boolean).map(x=>ALIASES[x]||x).filter(x=>x.length>1&&!STOP.has(x)&&!PEDIDO.test(x));}
function pequeno(a,b){if(a===b)return true;if(a.length<5||b.length<5||Math.abs(a.length-b.length)>1)return false;let i=0,j=0,n=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;}else{if(++n>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++;}}return n+(i<a.length||j<b.length?1:0)<=1;}
const PADRAO_ORCAMENTO=/\b(?:ate|no maximo|no valor de)\s*(?:r\$\s*|rs\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(mil)?\b/i;
function textoOrcamento(t){return String(t||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"");}
function orcamento(t){const m=textoOrcamento(t).match(PADRAO_ORCAMENTO);if(!m)return null;const n=Number(m[1].replace(/\./g,"")+"."+(m[2]||"0"))*(m[3]?1000:1);return Number.isFinite(n)&&n>0&&n<1e8?n:null;}
function analisar(texto,contexto={}){
 const intent=interpretar(texto,contexto).intencao;
 const pedido=normalizarFrase(texto).split(" ").some(t=>PEDIDO.test(t));
 const saudacaoComPedido=intent==="saudacao"&&/\b(?:quero|procuro|procurando|comprar|preciso|busco|tem)\b/.test(normalizarFrase(texto));
 if(["humano","agradecimento","despedida","pagamento","entrega","localizacao","negativa"].includes(intent)||(intent==="saudacao"&&!saudacaoComPedido))return null;
 const pending=["busca_comercial","produto"].includes(contexto.pendencia?.tipo)?contexto.pendencia:null;
 if(intent==="desconhecida"&&!pending&&!pedido&&orcamento(texto)===null&&!/\b(?:quero|procuro|procurando|comprar|preciso|busco|buscar|tem)\b/.test(normalizarFrase(texto))) {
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
function selecionar({texto,contexto={},itens=[],limite=3}){
 const busca=analisar(texto,contexto);if(!busca)return {busca:null,resultados:[]};
 const resultados=[];
 for(const item of itens.slice(0,300)){
  if(!item || !item.urlProduto || !item.titulo || !Number.isFinite(Number(item.precoAtual)) || Number(item.precoAtual)<=0)continue;
  if(busca.max!==null && Number(item.precoAtual)>busca.max)continue;
  const palavras=tokens(item.titulo+" "+(item.categoria||""));
  const relevantes=busca.termos.filter(t=>!/^\d/.test(t));
  const singular=t=>t.length>4&&t.endsWith("s")&&!t.endsWith("ss")&&!/\d/.test(t)?t.slice(0,-1):t;
  // Every product constraint must match. Progress from exact wording to flexion
  // and then a bounded typo, keeping model numbers and budget mandatory.
  const nivel=t=>{
    if(palavras.includes(t))return 3;
    if(palavras.some(p=>singular(t)===singular(p)))return 2;
    if(/\d/.test(t))return 0;
    return palavras.some(p=>! /\d/.test(p) && (pequeno(t,p) ||
      (t.length>=5&&p.length>t.length&&p.length-t.length<=2&&p.startsWith(t)&&
        relevantes.some(outro=>outro!==t&&palavras.includes(outro)))))?1:0;
  };
  if(!relevantes.length || relevantes.some(t=>!nivel(t)))continue;
  const numeros=busca.termos.filter(t=>/^\d/.test(t));
  if(numeros.some(t=>!palavras.includes(t)))continue;
  resultados.push({item,pontos:relevantes.reduce((n,t)=>n+nivel(t),0)});
 }
 return {busca,resultados:resultados.sort((a,b)=>b.pontos-a.pontos).slice(0,limite).map(x=>x.item)};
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
 const imagem=resultados[0].imagemPrivada;
 const oficial=resultados[0].mensagemPrivada;
 if(oficial)return {intencao:"busca_comercial",assunto:"produto",produtoId:"",pendencia,respostas:[{...(imagem?{tipo:"imagem_texto",imagem}:{tipo:"texto"}),conteudo:oficial,delaySegundos:0}]};
 const lines=(imagem ? resultados.slice(0,1) : resultados).map(item=>`• ${item.titulo}\nR$ ${Number(item.precoAtual).toFixed(2).replace(".",",")}${item.cupomConfirmado?`\nCupom: ${item.cupomConfirmado}`:""}\n${item.urlProduto}`);
 return {intencao:"busca_comercial",assunto:"produto",produtoId:"",pendencia,respostas:[{...(imagem?{tipo:"imagem_texto",imagem}:{tipo:"texto"}),conteudo:`Encontrei para você. Confira preço e disponibilidade no link:\n${lines.join("\n\n")}`,delaySegundos:0}]};
}
function buscarAchados(clienteId, getIntegracaoCliente, deps={}, busca=null){
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(clienteId||"")))throw Error("workspace_invalido");
 const fs=deps.fs||require("node:fs"),storage=deps.storage||require("../../utils/storage");
 const achados=deps.achados||require("../manual-v2/ofertas-v2-achados");
 const listas=deps.listas||require("../manual-v2/ofertas-v2-listas");
 const frescor=deps.frescor||require("../engine/flow-manager/flow-manager.service").avaliarFrescorComercialOferta;
 const path=storage.getClienteJsonPath(clienteId,achados.ARQUIVO_ACHADOS);
 let st;try{st=fs.statSync(path);}catch(e){if(e.code==="ENOENT")return [];throw e;}
 if(!st.isFile()||st.size>524288)return [];
 const now=Date.now();let n=0,provas=0;
 return achados.listarAchados(clienteId,{nowMs:now,resolverLinkProduto:item=>{
   if(++n>300||item.clienteId!==clienteId)return null;
   const data=Date.parse(item.capturadoEm||"");
   if(!Number.isFinite(data)||data>now)return null;
   const f=frescor({oferta:item},{agoraMs:now,ttlMs:DIA});
   if(f.expirada||f.origemComercialCampo==="fallback_agora")return null;
   const identidade=item.identidadeProdutoVerificada;
   if(!identidade||!item.produtoId||String(identidade.id)!==String(item.produtoId)||identidade.marketplace!==item.marketplace)return null;
   if(busca && !selecionar({...busca,itens:[{...item,urlProduto:"prevalidacao"}]}).resultados.length)return null;
   if(++provas>10)return null;
   return listas.linkAfiliadoAchado(item,clienteId,{getIntegracaoCliente});
 }}).filter(x=>x.urlProduto);
}
// Prazo de campanha e de cupom têm autoridades independentes. Só a cópia exata
// do relógio de flowOperacional pode ser desconsiderada no atendimento privado.
function prazo(fontes, campos) {
  let fim = Infinity;
  for (const fonte of fontes) for (const key of campos) {
    const v = fonte?.[key];
    if (v == null || v === "") continue;
    const ms = typeof v === "number" ? v : Date.parse(v);
    if (!Number.isFinite(ms)) return 0;
    fim = Math.min(fim, ms);
  }
  return fim;
}
function vigencia(row, agora) {
  const captura = new Date(row.capturado_em ?? NaN).getTime();
  if (!Number.isFinite(captura) || captura > agora) return null;
  const u = row.universal, fontes = [u, u?.comercial, row.prazos, row.prazos_fila, row.prazos_item];
  const fim = Math.min(captura + DIA, prazo(fontes, ["expiraEm","expiraEmComercial",
    "ofertaExpiraEm","validadeOferta","validoAte","validUntil","expiresAt","validade"]),
    prazo([row], ["expira_em"]));
  if (fim <= agora) return null;
  const cupom = String(row.cupom || "").trim();
 if(row.preparada && !cupom && (row.cupom_fila || u?.comercial?.cupom || row.preparada.cupom))return null;
  const validade = prazo([...fontes,{cupomExpiraEm:row.cupom_expira_em}],
    ["cupomExpiraEm","validadeCupom","cupomValidoAte","couponExpiresAt"]);
  const semantica=require("../radar/cupom-semantico").normalizarCuponsSemanticos;
 const mirror=row.preparada?.metadata?.radarMirror;
 const oficiais=mirror?require("../radar/comercial-precedencia").resolverCupom({radarMirror:mirror}).cupomPublicacao:"";
 const mesmos=(a,b)=>JSON.stringify(semantica(a).slice().sort())===JSON.stringify(semantica(b).slice().sort());
 const provaRadar=!!row.universal && row.validacao===true && !!mirror && !!oficiais &&
   mesmos(cupom,oficiais) && mesmos(cupom,row.cupom_fila) && mesmos(cupom,u.comercial?.cupom);
 const provaPrazo=!!u && row.validacao===true && cupom && mesmos(cupom,row.cupom_fila) && mesmos(cupom,u.comercial?.cupom) && Number.isFinite(validade) && validade>agora;
 if(row.preparada && cupom && ((!provaRadar&&!provaPrazo) || validade<=agora))return null;
 const confirmado = (provaRadar || provaPrazo) && validade>agora || /^[A-Za-z0-9_-]{2,40}$/.test(cupom) && cupom === row.cupom_fila &&
    (!u || cupom === u.comercial?.cupom) && Number.isFinite(validade) && validade > agora;
  if (!confirmado && row.condicionado) return null;
  return {cupomConfirmado: confirmado ? cupom : "", fim: confirmado ? Math.min(fim,validade) : fim};
}

function mesmoId(a,b) {return !!a && !!b && String(a)===String(b);}
function confirmaML(m, row, workspace, url) {
  if (m?.adapter!=="mercadolivre" || m.clienteId!==workspace ||
      !mesmoId(m.jobId,row.job_id) || !mesmoId(m.eventoId,row.evento_id)) return false;
  const transporte=m.transporteTecnicoMl?.linkAfiliadoWorkspace;
  if (transporte) return transporte===url;
  // montarFallbackClonadorMercadoLivre e montarFallbackRadarMercadoLivre
  // só retornam sucesso com o resultado do conversor da integração do job.
  return m.fallbackMercadoLivreClonador===true || m.fallbackMercadoLivreRadar===true;
}

function imagemPrivada(row, workspace) {
  const arte=row.arte;
  if (arte?.cacheKey && /^[a-f0-9]{32,64}$/.test(arte.cacheKey)) {
    const storage=require("../identidade-visual-ofertas/storage");
    const destino=storage.caminhoRenderizado(workspace,arte.cacheKey);
    if (destino.url===arte.final && destino.url===row.imagem && destino.url.startsWith("https://") &&
        storage.existeArquivo(destino.path)) return destino.url;
  }
  const original=row.universal.midia?.imagemPrincipal;
  if (typeof original!=="string" || original.length>2048) return "";
  try {
    const url=new URL(original);
    const cdns={mercadolivre:["mlstatic.com"],amazon:["media-amazon.com","ssl-images-amazon.com"],
      shopee:["susercontent.com"],aliexpress:["alicdn.com"],magalu:["magazineluiza.com.br"],kabum:["kabum.com.br"]};
    if (url.protocol==="https:" && !url.port && !url.username && !url.password &&
        cdns[row.marketplace]?.some(h=>url.hostname===h || url.hostname.endsWith("."+h))) return original;
  } catch {}
  return "";
}

function validarRio(row, workspace, getIntegracaoCliente, achado, agora) {
  const u=row.universal, produto=u?.produto, valor=Number(row.preco);
  if(Object.hasOwn(row,"preparada") && !row.preparada)return null;
  if (row.validacao!==true || !produto?.idExterno || !produto.titulo ||
      u.workspaceId!==workspace || row.cliente_fila!==workspace || u.marketplace!==row.marketplace ||
      !mesmoId(u.ofertaId,row.id) || !mesmoId(u.jobId,row.job_id) || !mesmoId(u.eventoId,row.evento_id) ||
      u.afiliacao?.statusConversao!=="convertida" || !Number.isFinite(valor) || valor<=0 ||
      Number(u.comercial?.precoAtual)!==valor || (u.comercial.moeda && u.comercial.moeda!=="BRL")) return null;
  const validade=vigencia(row,agora);
  if (!validade) return null;
  const url=u.afiliacao.urlAfiliada;
  if (!url || url!==row.link_afiliado || url!==row.link_fila || /[\s<>]/.test(url)) return null;
  try {const x=new URL(url); if(x.protocol!=="https:" || x.username || x.password || x.port)return null;} catch {return null;}
  const item={id:row.id,clienteId:workspace,marketplace:u.marketplace,produtoId:String(produto.idExterno),
    titulo:produto.titulo,categoria:produto.categoriaNormalizada,precoAtual:valor,
    urlOriginal:produto.urlCanonica||produto.urlOriginal,urlAfiliada:url,afiliacaoWorkspace:row.prova,
    linksComerciais:row.links,identidadeProdutoVerificada:{origem:"engine_importer",marketplace:u.marketplace,id:String(produto.idExterno)}};
  const {avaliarSegurancaPublicacao}=require("../inteligencia-universal/foundation-v1.service");
  if (!avaliarSegurancaPublicacao(item,u).ok || /https?:\/\/|www\.|[\r\n]/i.test(item.titulo)) return null;
  if (row.prova && Object.keys(row.prova).length &&
      (row.prova.workspaceId!==workspace || row.prova.urlAfiliadaWorkspace!==url ||
       (row.prova.conversaoStatus && row.prova.conversaoStatus!=="convertida"))) return null;
  if (u.marketplace==="mercadolivre") {
    if (row.importador?.fallbackMercadoLivreClonador!==row.origem_fila?.fallbackMercadoLivreClonador ||
        row.importador?.fallbackMercadoLivreRadar!==row.origem_fila?.fallbackMercadoLivreRadar) return null;
    if (!/^https:\/\/(?:meli\.la\/[A-Za-z0-9_-]+|(?:[a-z0-9-]+\.)*mercadolivre\.com(?:\.br)?\/.+)$/i.test(url) ||
        !confirmaML(row.importador,row,workspace,url) || !confirmaML(row.origem_fila,row,workspace,url) ||
        url===produto.urlOriginal || url===produto.urlCanonica) return null;
  }
  const listas=require("../manual-v2/ofertas-v2-listas");
  const prova=listas.linkAfiliadoAchado(item,workspace,{getIntegracaoCliente});
  if (prova?.urlAfiliada!==url && !(u.marketplace!=="mercadolivre" && !row.prova &&
      achado?.clienteId===workspace && achado.marketplace===item.marketplace &&
      achado.produtoId===item.produtoId && achado.urlProduto===url && Number(achado.precoAtual)===valor)) return null;
  const mensagemPrivada=row.preparada?renderizarPrivado(row,workspace,item,validade):"";
  if(row.preparada && !mensagemPrivada)return null;
  return {mensagemPrivada,id:item.id,produtoId:item.produtoId,marketplace:item.marketplace,titulo:item.titulo,
    categoria:item.categoria,precoAtual:valor,urlProduto:url,imagemPrivada:imagemPrivada(row,workspace),...validade};
}

function renderizarPrivado(row,workspace,item,validade) {
  const p=row.preparada,u=row.universal;
  if(!p || typeof p!=="object" || JSON.stringify(p).length>131072 ||
      p.clienteId!==workspace || p.linkAfiliado!==item.urlAfiliada) return "";
  const oferta={...p,clienteId:workspace,workspaceId:workspace,
    titulo:item.titulo,marketplace:item.marketplace,categoria:item.categoria,
    preco:item.precoAtual,precoAtual:item.precoAtual,
    linkAfiliado:item.urlAfiliada,cupom:validade.cupomConfirmado,
    codigosCupom:require("../radar/cupom-semantico").normalizarCuponsSemanticos(validade.cupomConfirmado),
    metadata:{...p.metadata,ofertaUniversal:u}};
  // The existing renderer owns commercial precedence, instructions, links,
  // benefits and the customer's saved template. Never reconstruct the card.
  try {
    const mensagem=require("../../utils/mensagens-ofertas").montarMensagemOferta(oferta,{
      clienteId:workspace,canal:"whatsapp",destino:{templateId:p.templateId||p.metadata?.templateId}});
    if(typeof mensagem!=="string" || mensagem.length>60000 || !mensagem.includes(item.urlAfiliada))return "";
    const codigos=require("../radar/cupom-semantico").normalizarCuponsSemanticos(validade.cupomConfirmado);
    if(codigos.some(c=>!mensagem.includes(c)))return "";
    return mensagem;
  } catch {return "";}
}

const GATES = `
  FROM engine_ofertas o
  JOIN engine_universal_queue_items q ON q.oferta_id=o.id AND q.workspace_id=$2
  JOIN engine_operation_state s ON s.id=1 AND s.mode='UNIVERSAL'
    AND s.operation_epoch_started_at=q.operation_epoch_started_at
  JOIN engine_jobs_cliente j ON j.id=q.job_id AND j.oferta_id=o.id
    AND j.cliente_id=$2 AND j.status='oferta_criada'
  WHERE o.status IN ('importada','oferta_criada','fila')`;
const ACK = ` AND ((q.terminal_at IS NULL AND q.status='pending')
    OR (q.status IN ('sent','partial') AND EXISTS (
      SELECT 1 FROM engine_universal_queue_destinations d
      WHERE d.queue_item_id=q.id AND d.workspace_id=q.workspace_id
        AND d.operation_epoch_started_at=q.operation_epoch_started_at
        AND d.status='sent' AND d.confirmed_at IS NOT NULL
        AND NULLIF(btrim(d.provider_message_id),'') IS NOT NULL
        AND NULLIF(btrim(d.confirmation_key),'') IS NOT NULL)))`;
const JANELA = ` AND o.evento_id=q.evento_id AND j.evento_id=q.evento_id
    AND o.capturada_em=q.capturado_em AND o.capturada_em>$3::timestamptz - interval '24 hours'
    AND o.capturada_em<=$3::timestamptz`;
// Cursor com precisão PostgreSQL. Não carrega documentos, fotos ou links para pesquisar títulos.
const CATALOGO = `SELECT o.id::text AS id,o.titulo,o.categoria,o.marketplace,o.preco,o.capturada_em::text AS cursor
  ${GATES} ${JANELA}
  AND (o.capturada_em,o.id)<($4::timestamptz,$1::bigint)
  ORDER BY o.capturada_em DESC,o.id DESC LIMIT ${PAGINA}`;

const PRAZOS=["expiraEmComercial","ofertaExpiraEm","validadeOferta","validoAte","validUntil","expiresAt",
  "validade","cupomExpiraEm","validadeCupom","cupomValidoAte","couponExpiresAt"];
function campos(fonte, nomes) {
  return "jsonb_build_object("+nomes.map(k=>`'${k}',${fonte}->'${k}'`).join(",")+")";
}
const ORIGEM=["adapter","clienteId","jobId","eventoId","fallbackMercadoLivreClonador","fallbackMercadoLivreRadar"];
function origem(fonte){
  return `${campos(fonte,ORIGEM)} || jsonb_build_object('transporteTecnicoMl',
    jsonb_build_object('linkAfiliadoWorkspace',${fonte}#>>'{transporteTecnicoMl,linkAfiliadoWorkspace}'))`;
}
const DETALHE = `, o.marketplace,o.link_afiliado,q.evento_id,q.job_id,
  o.metadata->'ofertaUniversal' AS universal,
  o.metadata#>'{ofertaUniversalValidacao,ok}' AS validacao,
  o.metadata->'afiliacaoWorkspace' AS prova, o.metadata->'linksComerciais' AS links,
  ${origem("o.metadata")} AS importador, ${origem("(q.item_payload->'metadata')")} AS origem_fila,
  CASE WHEN octet_length(q.item_payload::text)<=131072 THEN q.item_payload END AS preparada,
  q.item_payload->>'clienteId' AS cliente_fila, q.item_payload->>'linkAfiliado' AS link_fila,
  q.item_payload->>'imagem' AS imagem,q.item_payload#>'{metadata,identidadeVisual}' AS arte,
  ${campos("o.metadata",[...PRAZOS,"expiraEm"])} AS prazos,
  ${campos("q.item_payload",PRAZOS)} AS prazos_item,
  ${campos("(q.item_payload->'metadata')",[...PRAZOS,"expiraEm"])} AS prazos_fila,
  (o.metadata->>'cupomEssencial'='true' OR q.item_payload->>'cupomEssencial'='true'
   OR o.metadata->>'precoComCupom' IS NOT NULL
   OR o.metadata#>>'{ofcV24,cupomEssencial}'='true') AS condicionado`;
const CONFIRMACAO = `SELECT o.id::text AS id,o.preco,o.cupom,q.capturado_em,
   q.item_payload->>'cupom' AS cupom_fila,
   COALESCE(NULLIF(q.item_payload->>'cupomExpiraEm',''),NULLIF(q.item_payload->>'validadeCupom','')) AS cupom_expira_em,
   CASE WHEN q.item_payload->>'expiraEm' IS DISTINCT FROM q.item_payload#>>'{metadata,flowOperacional,expiraEm}'
     THEN NULLIF(q.item_payload->>'expiraEm','') END AS expira_em`;
async function consultar(query,sql,params) {
  const r=await query(sql,params);
  if (!r?.ok || !Array.isArray(r.resultado?.rows)) throw Error("consulta_comercial_indisponivel");
  return r.resultado.rows;
}
async function confirmarOfertas(workspaceId,itens,deps={}) {
  const query=deps.query||require("../engine/database").queryEngine;
  const rio=!!deps.busca;
  const candidatos=itens.filter(x=>/^[1-9][0-9]{0,15}$/.test(String(x.ofertaIdAtual||x.id||""))).slice(0,12);
  if (!candidatos.length) return [];
  const ids=candidatos.map(x=>String(x.ofertaIdAtual||x.id));
  const sql=CONFIRMACAO+(rio?DETALHE:"")+GATES+ACK+" AND o.id=ANY($1::bigint[])"+(rio?JANELA:"");
  const rows=await consultar(query,sql,rio?[ids,workspaceId,deps.agora]:[ids,workspaceId]);
  const porId=new Map(rows.map(r=>[String(r.id),r]));
  const saida=[];
  for (const [i,id] of ids.entries()) {
    const row=porId.get(id), item=candidatos[i];
    if (!row || Number(row.preco)!==Number(item.precoAtual)) continue;
    if (rio) {
      const validado=validarRio(row,workspaceId,deps.getIntegracaoCliente,deps.achados.get(id),Date.now());
      if (validado && selecionar({...deps.busca,itens:[validado]}).resultados.length) saida.push(validado);
    } else {
      const validade=vigencia(row,Date.now());
      if (validade) saida.push({...item,cupomConfirmado:item.cupom===validade.cupomConfirmado?item.cupom:""});
    }
  }
  return saida;
}

async function buscarOfertas(workspace,getIntegracaoCliente,busca,deps={}) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(workspace) || typeof getIntegracaoCliente!=="function") throw Error("workspace_invalido");
  const inicio=performance.now(), agora=new Date(Date.now()).toISOString();
  if (deps.query) return percorrerRio(workspace,getIntegracaoCliente,busca,deps,inicio,agora);
  const pool=deps.pool||require("../engine/database").getEnginePool();
  const client=await pool.connect();
  let erro;
  try {
    await client.query("BEGIN READ ONLY");
    // Não elevar um teto menor já definido pelo operador.
    await client.query(`SELECT set_config('statement_timeout',
      LEAST(600,COALESCE(NULLIF(setting::int,0),600))::text,true)
      FROM pg_settings WHERE name='statement_timeout'`);
    const query=async(sql,params)=>({ok:true,resultado:await client.query(sql,params)});
    return await percorrerRio(workspace,getIntegracaoCliente,busca,{...deps,query},inicio,agora);
  } finally {
    try {await client.query("ROLLBACK");} catch(e) {erro=e;}
    client.release(erro);
    if (erro) throw erro;
  }
}
async function percorrerRio(workspace,getIntegracaoCliente,busca,deps,inicio,agora) {
  const {query}=deps;
  const achados=new Map();
  // Achados só complementa a prova de uma oferta específica. Sua retenção nunca corta o RIO.
  const encontrados=[],vistos=new Set();
  let cursor=agora,id="9223372036854775807",lidos=false;
  function verificarTempo() {
    if (performance.now()-inicio>=2000) throw Error("consulta_comercial_incompleta");
  }
  do {
    verificarTempo();
    const pagina=await consultar(query,CATALOGO,[id,workspace,agora,cursor]);
    verificarTempo();
    const candidatos=selecionar({...busca,limite:PAGINA,itens:pagina.map(r=>({
      id:r.id,marketplace:r.marketplace,titulo:r.titulo,categoria:r.categoria,precoAtual:r.preco,urlProduto:"prevalidacao"
    }))}).resultados;
    for (let i=0;i<candidatos.length;i+=12) {
      verificarTempo();
      if(!lidos && candidatos.slice(i,i+12).some(x=>x.marketplace!=="mercadolivre")) {
        for(const x of buscarAchados(workspace,getIntegracaoCliente,deps,busca))
          achados.set(String(x.ofertaIdAtual||x.id),x);
        lidos=true;
      }
      const itens=await confirmarOfertas(workspace,candidatos.slice(i,i+12),
        {query,agora,busca,getIntegracaoCliente,achados});
      verificarTempo();
      for (const item of itens) {
        const key=JSON.stringify([item.marketplace,item.produtoId]);
        if (vistos.has(key)) continue;
        vistos.add(key);
        encontrados.push(item);
        if (encontrados.length===3 || encontrados[0].imagemPrivada) return encontrados;
      }
    }
    if (pagina.length<PAGINA) return encontrados;
    ({cursor,id}=pagina.at(-1));
  } while(true);
}
module.exports={analisar,selecionar,criarResposta,buscarAchados,confirmarOfertas,buscarOfertas};
