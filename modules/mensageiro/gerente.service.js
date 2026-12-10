const {
  getMensageiroCliente,
  resolverPerfilMensageiro,
  registrarHistoricoAtendimento,
  registrarInfracaoGerente,
  atualizarInfracaoGerenteCliente,
  registrarUltimoMotivoGerente,
  referenciaGrupoGerente
} = require("./storage");
const {
  usuarioAtivo,
  logUsuarioInativoIgnorado
} = require("../../utils/usuarios-atividade");
const { agendarExclusaoMensagemTemporaria } = require("./service");
const { resolverBotAdminGerente, aliasesParticipanteGerente, coletarAliasesJidGerente, normalizarAliasJidGerente, participanteAdminGerente } = require("./gerente-identidade");
const { appendTrace, traceEnabled } = require("./gerente-trace");
const { readClienteJson, writeClienteJson } = require("../../utils/storage");

const JANELAS_GERENTE_MS = 10 * 60 * 1000;
const resultadosMensagemGerente = new Map();
const janelasGerente = new Map();

function limparMapRecente(map, ttlMs = JANELAS_GERENTE_MS) {
  const agora = Date.now();
  for (const [chave, item] of map.entries()) {
    const ts = Array.isArray(item)
      ? Math.max(0, ...item.map(registro => Number(registro?.ts || 0) || 0))
      : typeof item === "number"
        ? item
        : Number(item?.ts || item?.ultima || 0) || 0;
    if (agora - ts > ttlMs) map.delete(chave);
  }
}

function normalizarJid(valor = "") {
  return String(valor || "").trim();
}

function jidGrupo(valor = "") {
  return normalizarJid(valor).endsWith("@g.us");
}

function principalJid(valor = "") {
  const jid = normalizarJid(valor);
  const [usuario, sufixo = ""] = jid.split("@");
  const principal = usuario.split(":")[0];
  return sufixo ? `${principal}@${sufixo}` : principal;
}

function jidEquivalente(a = "", b = "") {
  const jidA = normalizarJid(a);
  const jidB = normalizarJid(b);
  return Boolean(jidA && jidB && (jidA === jidB || principalJid(jidA) === principalJid(jidB)));
}

function normalizarTexto(texto = "") {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function extrairTextoMensagem(mensagem = {}) {
  const conteudo = mensagem.message || {};
  return (
    conteudo.conversation ||
    conteudo.extendedTextMessage?.text ||
    conteudo.imageMessage?.caption ||
    conteudo.videoMessage?.caption ||
    conteudo.buttonsResponseMessage?.selectedDisplayText ||
    conteudo.listResponseMessage?.title ||
    ""
  );
}

function extrairTipoMidia(mensagem = {}) {
  const conteudo = mensagem.message || {};
  if (conteudo.imageMessage) return "imagem";
  if (conteudo.videoMessage) return "video";
  if (conteudo.audioMessage) return "audio";
  if (conteudo.documentMessage) return "documento";
  if (conteudo.stickerMessage) return "sticker";
  return "";
}

function extrairParticipante(mensagem = {}) {
  return normalizarJid(
    mensagem?.key?.participant ||
    mensagem?.participant ||
    mensagem?.key?.senderPn ||
    mensagem?.senderPn ||
    ""
  );
}

function nomeParticipante(participante = "", mensagem = {}) {
  const nome = String(mensagem?.pushName || mensagem?.verifiedBizName || "").trim();
  return nome || String(participante || "").split("@")[0] || "Participante";
}

function extrairUrls(texto = "") {
  const fonte = String(texto || "");
  const matches = fonte.match(/https?:\/\/[^\s<>"']+|www\.[a-z0-9.-]+\.[a-z]{2,}[^\s<>"']*/gi) || [];
  return matches.map(url => url.replace(/[),.;]+$/g, ""));
}

function extrairConvitesWhatsapp(texto = "") {
  const fonte = String(texto || "");
  const matches = fonte.match(/(?:https?:\/\/)?(?:chat\.whatsapp\.com|wa\.me\/(?:invite|join)|whatsapp\.com\/channel)\/[a-z0-9_-]+/gi) || [];
  return matches.map(url => url.replace(/[),.;]+$/g, ""));
}

function dominioUrl(url = "") {
  try {
    const urlFinal = String(url || "").startsWith("http")
      ? String(url)
      : `https://${String(url || "")}`;
    return new URL(urlFinal).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function dominioPermitido(dominio = "", permitidos = []) {
  if (!dominio) return false;
  return (Array.isArray(permitidos) ? permitidos : []).some(item => {
    const permitido = String(item || "").replace(/^www\./, "").toLowerCase();
    return permitido && (dominio === permitido || dominio.endsWith(`.${permitido}`));
  });
}

function contemPalavraDeterministica(textoNormalizado = "", palavras = []) {
  if (!textoNormalizado || !Array.isArray(palavras) || !palavras.length) return "";
  for (const palavra of palavras) {
    const termo = normalizarTexto(palavra);
    if (!termo) continue;
    if (termo.includes(" ")) {
      if (textoNormalizado.includes(termo)) return palavra;
      continue;
    }
    const seguro = termo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^a-z0-9_])${seguro}([^a-z0-9_]|$)`, "i");
    if (re.test(textoNormalizado)) return palavra;
  }
  return "";
}

function chaveJanela({ clienteId, perfilId, sessaoId, grupoId, participante, regraId, escopo }) {
  return `gerente:${escopo}:${clienteId}:${perfilId}:${sessaoId}:${grupoId}:${participante}:${regraId}`;
}

function registrarJanela(chave, item, janelaMs) {
  const agora = Date.now();
  const atual = janelasGerente.get(chave) || [];
  const limpa = atual.filter(registro => agora - registro.ts <= janelaMs);
  limpa.push({ ...item, ts: agora });
  janelasGerente.set(chave, limpa);
  return limpa;
}

function regraAtiva(regra = {}) {
  return regra?.ativo === true && regra?.tipo && regra?.id;
}

function avaliarRegraDeterministica({ regra, texto, textoNormalizado, tipoMidia, contexto }) {
  const parametros = regra.parametros || {};

  if (regra.tipo === "palavras_proibidas" || regra.tipo === "palavroes") {
    const termo = contemPalavraDeterministica(textoNormalizado, parametros.palavras);
    return termo
      ? { violada: true, motivo: regra.tipo === "palavroes" ? "palavra personalizada nao permitida" : "palavra proibida", evidencia: String(termo).slice(0, 80) }
      : { violada: false };
  }

  if (regra.tipo === "convite_whatsapp") {
    const convites = extrairConvitesWhatsapp(texto);
    return convites.length
      ? { violada: true, motivo: "convite de grupo WhatsApp nao permitido", evidencia: convites[0] }
      : { violada: false };
  }

  if (regra.tipo === "links_externos") {
    const urls = extrairUrls(texto);
    const externo = urls.find(url => !dominioPermitido(dominioUrl(url), parametros.dominiosPermitidos));
    return externo
      ? { violada: true, motivo: "link externo nao permitido", evidencia: externo }
      : { violada: false };
  }

  if (regra.tipo === "divulgacao") {
    const termo = contemPalavraDeterministica(textoNormalizado, parametros.palavras);
    const convites = extrairConvitesWhatsapp(texto);
    const urls = extrairUrls(texto).filter(url => !dominioPermitido(dominioUrl(url), parametros.dominiosPermitidos));
    if (termo) return { violada: true, motivo: "divulgacao nao permitida", evidencia: String(termo).slice(0, 80) };
    if (convites.length) return { violada: true, motivo: "divulgacao de grupo nao permitida", evidencia: convites[0] };
    if (urls.length) return { violada: true, motivo: "divulgacao por link nao permitida", evidencia: urls[0] };
    return { violada: false };
  }

  if (regra.tipo === "midia_bloqueada") {
    const tipos = Array.isArray(parametros.tiposMidia) ? parametros.tiposMidia : [];
    return tipoMidia && tipos.includes(tipoMidia)
      ? { violada: true, motivo: `${tipoMidia} nao permitida`, evidencia: tipoMidia }
      : { violada: false };
  }

  if (regra.tipo === "flood" || regra.tipo === "excesso_mensagens") {
    const janelaMs = Math.max(3, Number(parametros.janelaSegundos || 10) || 10) * 1000;
    const limite = Math.max(2, Number(parametros.maxMensagens || 5) || 5);
    const chave = chaveJanela({ ...contexto, regraId: regra.id, escopo: "flood" });
    const janela = registrarJanela(chave, { messageId: contexto.messageId }, janelaMs);
    return janela.length > limite
      ? { violada: true, motivo: "excesso de mensagens em curto periodo", evidencia: `${janela.length}/${limite}` }
      : { violada: false };
  }

  if (regra.tipo === "repeticao") {
    if (!textoNormalizado || textoNormalizado.length < Math.max(1, Number(parametros.minCaracteres || 8) || 8)) {
      return { violada: false };
    }
    const janelaMs = Math.max(3, Number(parametros.janelaSegundos || 30) || 30) * 1000;
    const limite = Math.max(2, Number(parametros.repeticoes || 3) || 3);
    const chave = chaveJanela({ ...contexto, regraId: regra.id, escopo: `repeticao:${textoNormalizado}` });
    const janela = registrarJanela(chave, { messageId: contexto.messageId }, janelaMs);
    return janela.length >= limite
      ? { violada: true, motivo: "mensagem repetida", evidencia: `${janela.length}/${limite}` }
      : { violada: false };
  }

  return { violada: false };
}

function encontrarViolacaoDeterministica({ regras, texto, tipoMidia, contexto }) {
  const textoNormalizado = normalizarTexto(texto);
  for (const regra of regras) {
    if (!regraAtiva(regra)) continue;
    const resultado = avaliarRegraDeterministica({
      regra,
      texto,
      textoNormalizado,
      tipoMidia,
      contexto
    });
    if (resultado?.violada === true) {
      return { regra, ...resultado };
    }
  }
  return null;
}

async function obterPermissoesGrupo({ sock, grupoId, participante, mensagem={} }) {
  if (!sock || typeof sock.groupMetadata !== "function") {
    return { ok: false, codigo: "metadata_indisponivel" };
  }

  const metadata = await sock.groupMetadata(grupoId);
  const participantes = Array.isArray(metadata?.participants) ? metadata.participants : [];
  const bot = resolverBotAdminGerente(sock, metadata);
  const pn=String(mensagem?.key?.senderPn||mensagem?.senderPn||"");
  const aliases=coletarAliasesJidGerente(participante,/^\d+$/.test(pn)?`${pn}@s.whatsapp.net`:pn);
  const matches=participantes.filter(item=>aliasesParticipanteGerente(item).some(id=>aliases.includes(id)));
  if(matches.length>1)return {ok:false,codigo:"participante_ambiguo"};
  const alvo = matches[0];

  if (!bot.botEncontrado || !alvo) return { ok: false, codigo: "participante_nao_confirmado" };

  return {
    ok: true,
    botAdmin: bot.botAdmin,
    alvoAdmin: participanteAdminGerente(alvo),
    alvoDono: String(alvo.admin||"").toLowerCase()==="superadmin" || aliasesParticipanteGerente(alvo).some(id=>coletarAliasesJidGerente(metadata.owner,metadata.ownerPn).includes(id)),
    alvoAliases: aliasesParticipanteGerente(alvo),
    participanteId: aliasesParticipanteGerente(alvo).find(id=>id.endsWith("@s.whatsapp.net")) || normalizarAliasJidGerente(alvo.id||alvo.lid||participante),
    participanteNativo: normalizarAliasJidGerente(alvo.id||alvo.lid||alvo.jid||participante),
    botAdminTipo: bot.adminTipo || "",
    alvoAdminTipo: alvo.admin || ""
  };
}

function participanteNaLista(participante = "", lista = []) {
  return (Array.isArray(lista) ? lista : []).some(item =>
    jidEquivalente(item, participante) ||
    String(item || "") === String(participante || "").split("@")[0]
  );
}

function participanteIsento({ participante, permissao, configuracao }) {
  if (configuracao.isentarDono !== false && permissao.alvoDono) return "dono";
  if (configuracao.isentarAdmins !== false && permissao.alvoAdmin) return "admin";
  if ([participante,...(permissao.alvoAliases||[])].some(id=>participanteNaLista(id,configuracao.autorizados))) return "autorizado";
  if ([participante,...(permissao.alvoAliases||[])].some(id=>participanteNaLista(id,configuracao.moderadores))) return "moderador";
  return "";
}

function formatarAviso({ regra, participante, nome, motivo, contador = 1, limite = 1 }) {
  const numero = String(participante || "").split("@")[0];
  const textoCustom = String(regra.avisoTexto || "").trim();
  const base = textoCustom || "⚠️ @{numero}, sua mensagem foi removida.\nMotivo: {motivo}.\nAviso {contador} de {limite}.";
  return base
    .replaceAll("{numero}", numero)
    .replaceAll("{participante}", nome || numero)
    .replaceAll("{nome}", nome || numero)
    .replaceAll("{infracao}", motivo)
    .replaceAll("{motivo}", motivo)
    .replaceAll("{contador}", String(contador))
    .replaceAll("{limite}", String(limite));
}

function payloadAvisoGrupo({ texto, participante }) {
  const mencaoSegura = participante.endsWith("@s.whatsapp.net") || participante.endsWith("@lid");
  const payload = { text: texto };
  if (mencaoSegura && texto.includes("@")) payload.mentions = [participante];
  return payload;
}

function registrarHistoricoGerente(clienteId, evento = {}) {
  try {
    registrarHistoricoAtendimento(clienteId, {
      tipo: "moderacao",
      origem: "grupo",
      ...evento
    });
  } catch (e) {
    console.log("[MENSAGEIRO-GERENTE-HISTORICO-ERRO]", e?.message || e);
  }
}

function logGerenteOperacional(tag, dados = {}) {
  try {
    console.log(tag, JSON.stringify({
      clienteId: String(dados.clienteId || ""),
      sessaoId: String(dados.sessaoId || ""),
      grupoRef: referenciaGrupoGerente(dados.grupoId || ""),
      perfilId: String(dados.perfilId || ""),
      regraId: String(dados.regraId || ""),
      tipoRegra: String(dados.tipoRegra || ""),
      acao: String(dados.acao || ""),
      codigo: String(dados.codigo || ""),
      erro: dados.erro ? String(dados.erro).slice(0, 180) : ""
    }));
  } catch {}
}

function registrarMotivoOperacionalGerente(clienteId, evento = {}, tag = "[GERENTE-GATE]") {
  if (!eventoTemGrupo(evento)) return;
  try {
    registrarUltimoMotivoGerente(clienteId, evento);
  } catch (e) {
    logGerenteOperacional("[GERENTE-DIAGNOSTICO-ERRO]", {
      ...evento,
      clienteId,
      erro: e?.message || "erro_diagnostico"
    });
  }
  logGerenteOperacional(tag, { ...evento, clienteId });
}

function eventoTemGrupo(evento = {}) {
  return Boolean(String(evento.grupoId || "").trim());
}

function resultadoGerente(patch = {}) {
  return {
    processada: false,
    bloqueada: false,
    regraId: "",
    acao: "",
    codigo: "permitida",
    ...patch
  };
}

async function enviarAvisoGerente({ sock, grupoId, participante, texto, clienteId, sessaoId, regra, configuracao, perfilId, enviarAutorizado, exigirTransporteAutorizado }) {
  if (!texto || !sock || typeof sock.sendMessage !== "function") return false;
  const payload = payloadAvisoGrupo({ texto, participante });
  if (exigirTransporteAutorizado && typeof enviarAutorizado !== "function") throw new Error("scope_unauthorized");
  const enviada = typeof enviarAutorizado === "function"
    ? await enviarAutorizado({ perfilId, regraId:regra.id, grupoId, payload })
    : await sock.sendMessage(grupoId, payload);
  const temporario = regra.temporizarAviso === undefined
    ? configuracao.avisoTemporario === true
    : regra.temporizarAviso === true;
  if (temporario && enviada?.key) {
    agendarExclusaoMensagemTemporaria({
      sock,
      grupoId,
      mensagemKey: enviada.key,
      segundos: regra.apagarAvisoAposSegundos || configuracao.apagarAvisoAposSegundos,
      clienteId,
      sessaoId,
      acao: "gerente_aviso",
      participante
    });
  }
  return true;
}

async function executarAvisarApagarRemoverLimite({clienteId,sessaoId,sock,mensagem,grupoId,participante,perfil,regra,violacao,configuracao,permissao,enviarAutorizado,autorizarAcao,exigirTransporteAutorizado}) {
  const limite=Math.max(1,Math.min(4,Number(regra.limiteInfracoes||3)||3)),acao=regra.acao;
  let contador=0;
  const erro=code=>Object.assign(new Error(code),{code});
  const codigo=e=>/^[a-zA-Z0-9_:-]{1,100}$/.test(e?.code||e?.message||"")?e.code||e.message:"acao_falhou";
  const historico=(resultado,status,resumo,code="")=>registrarHistoricoGerente(clienteId,{perfilId:perfil.id,sessaoId,grupo:grupoId,contato:participante,
    gatilhoId:regra.id,gatilhoNome:regra.nome,acao,contador,limite,resultado,status,resumo,erro:code});
  const autorizado=async()=>{
    if(exigirTransporteAutorizado && (typeof autorizarAcao!=="function" || !(await autorizarAcao({perfilId:perfil.id,regraId:regra.id,grupoId}))))throw erro("scope_unauthorized");
  };
  const revalidar=async()=>{
    await autorizado();
    const pm=await obterPermissoesGrupo({sock,grupoId,participante,mensagem});
    if(!pm.ok||!pm.botAdmin)throw erro(pm.codigo||"bot_sem_admin");
    if(pm.alvoDono||pm.alvoAdmin)throw erro(pm.alvoDono?"isento_dono":"isento_admin");
    return pm;
  };
  let infracao;
  try {
    if(!/^[0-9]{1,20}@(s\.whatsapp\.net|lid)$/.test(permissao.participanteId||""))throw erro("participante_nao_confirmado");
    infracao=registrarInfracaoGerente(clienteId,{perfilId:perfil.id,perfilNome:perfil.nome,sessaoId,grupoId,grupoNome:grupoId,
      participante:permissao.participanteId,participanteNome:nomeParticipante(participante,mensagem),regraId:regra.id,regraNome:regra.nome,
      tipoRegra:regra.tipo,ultimoMotivo:violacao.motivo,ultimaMensagemId:String(mensagem.key.id)},
      {resetInfracoesDias:configuracao.resetInfracoesDias,deduplicarEvento:true,participantesEquivalentes:permissao.alvoAliases});
    contador=infracao.contador;
    if(infracao.duplicada)return resultadoGerente({processada:true,bloqueada:true,regraId:regra.id,acao,codigo:"evento_duplicado"});
  }catch(e){historico("infracao_registro_falhou","erro","Não foi possível registrar a infração",codigo(e));return resultadoGerente({processada:true,regraId:regra.id,acao,codigo:"infracao_registro_falhou"});}
  try {
    const texto=formatarAviso({regra,participante,nome:nomeParticipante(participante,mensagem),motivo:violacao.motivo,contador,limite});
    const sent=await enviarAvisoGerente({sock,grupoId,participante,texto,clienteId,sessaoId,regra,configuracao,perfilId:perfil.id,enviarAutorizado,exigirTransporteAutorizado});
    if(!sent)throw erro("aviso_nao_enviado");
    historico("aviso_aceito","enviado",`Advertência ${contador}/${limite} aceita pelo transporte`);
  }catch(e){historico("aviso_falhou","erro",`Falha na advertência ${contador}/${limite}`,codigo(e));return resultadoGerente({processada:true,regraId:regra.id,acao,codigo:"aviso_falhou"});}
  try {
    await revalidar();
    const deleted=await sock.sendMessage(grupoId,{delete:mensagem.key});
    if(!deleted?.key?.id)throw erro("delete_indeterminado");
    historico("delete_aceito","enviado","Exclusão da infração aceita pelo transporte");
  }catch(e){historico("delete_falhou","erro","Falha ao excluir a infração",codigo(e));return resultadoGerente({processada:true,regraId:regra.id,acao,codigo:"delete_falhou"});}
  if(contador<limite)return resultadoGerente({processada:true,bloqueada:true,regraId:regra.id,acao,codigo:"mensagem_removida"});
  try {
    const pm=await revalidar();
    const removed=await sock.groupParticipantsUpdate(grupoId,[pm.participanteNativo],"remove");
    const confirmado=Array.isArray(removed)&&removed.some(r=>String(r?.status)==="200" && pm.alvoAliases.includes(normalizarAliasJidGerente(r?.jid)));
    if(!confirmado)throw erro("remocao_nao_confirmada");
    atualizarInfracaoGerenteCliente(clienteId,{id:infracao.id},{status:"removido",removidoEm:new Date().toISOString()});
    historico("remocao_aceita","removido",`Remoção aceita pelo WhatsApp no limite ${contador}/${limite}`);
    return resultadoGerente({processada:true,bloqueada:true,regraId:regra.id,acao,codigo:"participante_removido"});
  }catch(e){historico("remocao_falhou","erro","Remoção não confirmada pelo WhatsApp",codigo(e));return resultadoGerente({processada:true,bloqueada:true,regraId:regra.id,acao,codigo:"remocao_falhou"});}
}

async function processarMensagemGrupoGerente({
  clienteId,
  sessaoId,
  sock,
  mensagem,
  planoLiberado = false,
  configOverride = null,
  diagnosticV2 = null,
  enviarAutorizado,
  autorizarAcao,
  exigirTransporteAutorizado = false
} = {}) {
  try {
    limparMapRecente(resultadosMensagemGerente);
    limparMapRecente(janelasGerente);

    const grupoTrace = normalizarJid(mensagem?.key?.remoteJid || "");
    const traceAtivo = traceEnabled();
    const mensagemTrace = traceAtivo ? String(mensagem?.key?.id || "") : "";
    const configTrace = traceAtivo ? (configOverride || getMensageiroCliente(clienteId)) : null;
    const trace = traceAtivo
      ? (codigo, patch = {}) => appendTrace({
        clienteId,
        sessaoId,
        grupoId: patch.grupoId || grupoTrace,
        perfilId: patch.perfilId || "",
        regraId: patch.regraId || "",
        mensagemId: mensagemTrace,
        etapa: patch.etapa || "gerente",
        codigo,
        config: configTrace || patch.config,
        readClienteJson,
        writeClienteJson
      })
      : () => false;
    const traceV2 = typeof diagnosticV2 === "function"
      ? (stage, code, details = {}) => {
        try { diagnosticV2(stage, code, details); }
        catch { /* Observability must not affect moderation decisions. */ }
      }
      : null;
    trace("handler_called");
    traceV2?.("handler_result", "handler_called", { result: "ok" });

    if (!usuarioAtivo(clienteId)) {
      trace("usuario_inativo");
      traceV2?.("handler_result", "user_inactive", { result: "blocked" });
      logUsuarioInativoIgnorado({ clienteId, fluxo: "mensageiro_gerente_grupo" });
      return resultadoGerente({ codigo: "usuario_inativo" });
    }
    if (planoLiberado !== true) {
      trace("plano_nao_liberado");
      traceV2?.("card_scope", "plan_blocked", { result: "blocked" });
      return resultadoGerente({ codigo: "plano_sem_mensageiro" });
    }
    if (mensagem?.key?.fromMe) {
      trace("from_me");
      traceV2?.("handler_result", "from_me", { result: "blocked" });
      return resultadoGerente({ codigo: "from_me" });
    }

    const grupoId = grupoTrace;
    if (!jidGrupo(grupoId)) return resultadoGerente({ codigo: "nao_grupo" });
    const registrarOperacional = (codigo, extras = {}, tag = "[GERENTE-GATE]") => {
      registrarMotivoOperacionalGerente(clienteId, {
        sessaoId,
        grupoId,
        codigo,
        ...extras
      }, tag);
    };
    const retornarOperacional = (codigo, patch = {}, extras = {}, tag = "[GERENTE-GATE]") => {
      registrarOperacional(codigo, extras, tag);
      return resultadoGerente({ codigo, ...patch });
    };

    const messageId = String(mensagem?.key?.id || "");
    const chaveResultado = messageId ? `gerente:msg:${clienteId}:${sessaoId}:${grupoId}:${messageId}` : "";
    const resultadoAnterior = chaveResultado ? resultadosMensagemGerente.get(chaveResultado) : null;
    if (resultadoAnterior) return resultadoAnterior.resultado;

    const participante = extrairParticipante(mensagem);
    if (!participante) {
      trace("participante_nao_resolvido");
      traceV2?.("handler_result", "unknown", { result: "blocked" });
      return retornarOperacional("participante_nao_resolvido");
    }
    if (!mensagem?.key || !mensagem.key.id || !mensagem.key.remoteJid) {
      trace("key_incompleta");
      traceV2?.("handler_result", "message_key_incomplete", { result: "blocked" });
      return retornarOperacional("key_incompleta");
    }

    const config = configOverride || getMensageiroCliente(clienteId);
    if (config?.ativo !== true) return retornarOperacional("mensageiro_inativo");

    const resolucao = resolverPerfilMensageiro({
      clienteId,
      sessaoId,
      grupoId,
      modulo: "gerente",
      config
    });
    if (!resolucao?.ok || resolucao.legado === true) {
      trace("profile_not_resolved");
      traceV2?.("profile_selection", "profile_not_resolved", { result: "blocked" });
      return retornarOperacional(resolucao?.codigo || "perfil_nao_resolvido");
    }

    const perfil = resolucao.perfil || {};
    const gerente = perfil.modulos?.gerente || {};
    trace("profile_resolved", { perfilId: perfil.id });
    traceV2?.("profile_selection", "profile_selected", { profileId: perfil.id, result: "ok" });
    if (gerente.ativo !== true) {
      trace("manager_inactive", { perfilId: perfil.id });
      traceV2?.("card_scope", "manager_inactive", { profileId: perfil.id, result: "blocked" });
      return retornarOperacional("gerente_inativo", {}, { perfilId: perfil.id });
    }
    registrarOperacional("gerente_ativo", { perfilId: perfil.id });

    const configuracao = gerente.configuracao || {};
    const regrasAtivas = Array.isArray(configuracao.regras)
      ? configuracao.regras.filter(regraAtiva)
      : [];
    if (!regrasAtivas.length) {
      trace("rules_empty", { perfilId: perfil.id });
      traceV2?.("rule_evaluation", "rules_empty", { profileId: perfil.id, result: "blocked" });
      return retornarOperacional("sem_regras_ativas", {}, { perfilId: perfil.id });
    }

    const texto = extrairTextoMensagem(mensagem);
    const tipoMidia = extrairTipoMidia(mensagem);
    const contexto = { clienteId, perfilId: perfil.id, sessaoId, grupoId, participante, messageId };
    const violacao = encontrarViolacaoDeterministica({
      regras: regrasAtivas,
      texto,
      tipoMidia,
      contexto
    });
    if (!violacao) {
      traceV2?.("rule_evaluation", "no_rule_match", { profileId: perfil.id, result: "ok" });
      return retornarOperacional("sem_violacao", { processada: true }, { perfilId: perfil.id });
    }

    const regra = violacao.regra;
    trace("rule_match", { perfilId: perfil.id, regraId: regra.id });
    traceV2?.("rule_evaluation", "rule_match", { profileId: perfil.id, ruleId: regra.id, result: "ok" });
    registrarOperacional("violacao_detectada", {
      perfilId: perfil.id,
      regraId: regra.id,
      tipoRegra: regra.tipo,
      acao: regra.acao
    }, "[GERENTE-REGRA-MATCH]");
    // For the fifth action, authorization is resolved before the final role
    // snapshot used to exempt/count. No await can promote a member between
    // that snapshot and the synchronous counter update.
    if(regra.acao==="avisar_apagar_remover_limite" && exigirTransporteAutorizado &&
      (typeof autorizarAcao!=="function" || !(await autorizarAcao({perfilId:perfil.id,regraId:regra.id,grupoId}))))
      return retornarOperacional("scope_unauthorized",{processada:true},{perfilId:perfil.id});
    const metadataStartedAt = typeof diagnosticV2 === "function" ? Date.now() : 0;
    const permissao = await obterPermissoesGrupo({ sock, grupoId, participante, mensagem });
    if (!permissao.ok) {
      traceV2?.("bot_admin", "metadata_unavailable", { profileId: perfil.id, ruleId: regra.id, result: "unknown", durationMs: Date.now() - metadataStartedAt });
      return retornarOperacional(permissao.codigo || "metadata_indisponivel", { processada: true }, { perfilId: perfil.id });
    }

    const isencao = participanteIsento({ participante, permissao, configuracao }) || (regra.acao==="avisar_apagar_remover_limite" ? permissao.alvoDono?"dono":permissao.alvoAdmin?"admin":"" : "");
    traceV2?.("exemption", isencao ? "sender_exempt" : "sender_not_exempt", {
      profileId: perfil.id, ruleId: regra.id, result: isencao ? "blocked" : "ok"
    });
    if (isencao) {
      trace("isento", { perfilId: perfil.id, regraId: regra.id });
      registrarHistoricoGerente(clienteId, {
        contato: participante,
        contatoNome: nomeParticipante(participante, mensagem),
        grupo: grupoId,
        grupoNome: grupoId,
        perfilId: perfil.id,
        perfilNome: perfil.nome,
        gatilhoId: regra.id,
        gatilhoNome: regra.nome,
        status: "ignorado",
        resultado: "isento",
        resumo: `🛡️ ${nomeParticipante(participante, mensagem)} • isento`,
        detalhe: `Regra ignorada por isencao: ${isencao}`
      });
      return retornarOperacional(`isento_${isencao}`, { processada: true }, { perfilId: perfil.id });
    }

    if (!permissao.botAdmin) {
      trace("bot_sem_admin", { perfilId: perfil.id, regraId: regra.id });
      traceV2?.("bot_admin", "bot_not_admin", { profileId: perfil.id, ruleId: regra.id, result: "blocked", durationMs: Date.now() - metadataStartedAt });
      registrarOperacional("bot_sem_admin", { perfilId: perfil.id }, "[GERENTE-SEM-ADMIN]");
      registrarHistoricoGerente(clienteId, {
        contato: participante,
        contatoNome: nomeParticipante(participante, mensagem),
        grupo: grupoId,
        grupoNome: grupoId,
        perfilId: perfil.id,
        perfilNome: perfil.nome,
        gatilhoId: regra.id,
        gatilhoNome: regra.nome,
        status: "sem_permissao",
        resultado: "sem_permissao_admin",
        resumo: "❌ Agente sem permissao de administrador",
        detalhe: "Optimus precisa ser administrador para apagar mensagens ou remover participantes"
      });
      return resultadoGerente({ processada: true, codigo: "bot_sem_admin" });
    }
    traceV2?.("bot_admin", "bot_admin", { profileId: perfil.id, ruleId: regra.id, result: "ok", durationMs: Date.now() - metadataStartedAt });
    registrarOperacional("bot_admin", { perfilId: perfil.id });

    if(regra.acao==="avisar_apagar_remover_limite"){
      const result=await executarAvisarApagarRemoverLimite({clienteId,sessaoId,sock,mensagem,grupoId,participante,perfil,regra,violacao,configuracao,permissao,enviarAutorizado,autorizarAcao,exigirTransporteAutorizado});
      if(chaveResultado)resultadosMensagemGerente.set(chaveResultado,{ts:Date.now(),resultado:result});
      return result;
    }

    try {
      traceV2?.("delete_attempt", "delete_started", { profileId: perfil.id, ruleId: regra.id, result: "unknown" });
      if (exigirTransporteAutorizado && (typeof autorizarAcao !== "function" ||
          !(await autorizarAcao({ perfilId:perfil.id, regraId:regra.id, grupoId })))) throw new Error("scope_unauthorized");
      await sock.sendMessage(grupoId, { delete: mensagem.key });
      trace("delete_ok", { perfilId: perfil.id, regraId: regra.id });
      traceV2?.("delete_result", "delete_succeeded", { profileId: perfil.id, ruleId: regra.id, result: "ok" });
      registrarOperacional("delete_ok", {
        perfilId: perfil.id,
        regraId: regra.id,
        tipoRegra: regra.tipo,
        acao: regra.acao
      }, "[GERENTE-DELETE-OK]");
    } catch (e) {
      trace("delete_erro", { perfilId: perfil.id, regraId: regra.id });
      traceV2?.("delete_result", "delete_failed", { profileId: perfil.id, ruleId: regra.id, result: "blocked" });
      registrarOperacional("delete_falhou", {
        perfilId: perfil.id,
        regraId: regra.id,
        tipoRegra: regra.tipo,
        acao: regra.acao,
        erro: e?.message || "delete_falhou"
      }, "[GERENTE-DELETE-ERRO]");
      registrarHistoricoGerente(clienteId, {
        contato: participante,
        contatoNome: nomeParticipante(participante, mensagem),
        grupo: grupoId,
        grupoNome: grupoId,
        perfilId: perfil.id,
        perfilNome: perfil.nome,
        gatilhoId: regra.id,
        gatilhoNome: regra.nome,
        status: "erro",
        resultado: "delete_falhou",
        resumo: "❌ Agente nao conseguiu apagar",
        detalhe: e?.message || "Falha ao apagar mensagem original"
      });
      return resultadoGerente({ processada: true, codigo: "delete_falhou" });
    }

    const deveContar = regra.acao !== "apagar";
    const limite = Math.max(1, Math.min(4, Number(regra.limiteInfracoes || 3) || 3));
    const infracao = deveContar
      ? registrarInfracaoGerente(clienteId, {
        perfilId: perfil.id,
        perfilNome: perfil.nome,
        sessaoId,
        grupoId,
        grupoNome: grupoId,
        participante,
        participanteNome: nomeParticipante(participante, mensagem),
        regraId: regra.id,
        regraNome: regra.nome,
        tipoRegra: regra.tipo,
        ultimoMotivo: violacao.motivo,
        ultimaMensagemId: messageId
      }, { resetInfracoesDias: configuracao.resetInfracoesDias })
      : null;
    if (deveContar) {
      registrarOperacional("infracao_registrada", {
        perfilId: perfil.id,
        regraId: regra.id,
        tipoRegra: regra.tipo,
        acao: regra.acao
      }, "[GERENTE-INFRACAO]");
    }
    const contador = infracao?.contador || 1;
    const deveRemover =
      regra.acao === "remover_imediato" ||
      (regra.acao === "avisos_depois_remover" && contador >= limite);
    const deveAvisar =
      regra.acao === "apagar_avisar" ||
      (regra.acao === "avisos_depois_remover" && !deveRemover);

    if (deveAvisar) {
      const textoAviso = formatarAviso({
        regra,
        participante,
        nome: nomeParticipante(participante, mensagem),
        motivo: violacao.motivo,
        contador,
        limite
      });
      try {
        await enviarAvisoGerente({ sock, grupoId, participante, texto: textoAviso, clienteId, sessaoId, regra, configuracao,
          perfilId:perfil.id, enviarAutorizado, exigirTransporteAutorizado });
        trace("aviso_ok", { perfilId: perfil.id, regraId: regra.id });
        registrarOperacional("aviso_ok", {
          perfilId: perfil.id,
          regraId: regra.id,
          tipoRegra: regra.tipo,
          acao: regra.acao
        }, "[GERENTE-AVISO-OK]");
      } catch (e) {
        trace("aviso_erro", { perfilId: perfil.id, regraId: regra.id });
        registrarOperacional("aviso_falhou", {
          perfilId: perfil.id,
          regraId: regra.id,
          tipoRegra: regra.tipo,
          acao: regra.acao,
          erro: e?.message || "aviso_falhou"
        }, "[GERENTE-AVISO-ERRO]");
        registrarHistoricoGerente(clienteId, {
          contato: participante,
          contatoNome: nomeParticipante(participante, mensagem),
          grupo: grupoId,
          grupoNome: grupoId,
          perfilId: perfil.id,
          perfilNome: perfil.nome,
          gatilhoId: regra.id,
          gatilhoNome: regra.nome,
          status: "erro",
          resultado: "aviso_falhou",
          resumo: "❌ Agente nao conseguiu avisar",
          detalhe: e?.message || "Falha ao enviar aviso"
        });
      }
    }

    let removeu = false;
    if (deveRemover) {
      try {
        if (exigirTransporteAutorizado && (typeof autorizarAcao !== "function" ||
            !(await autorizarAcao({ perfilId:perfil.id, regraId:regra.id, grupoId })))) throw new Error("scope_unauthorized");
        await sock.groupParticipantsUpdate(grupoId, [participante], "remove");
        removeu = true;
        registrarOperacional("remocao_ok", {
          perfilId: perfil.id,
          regraId: regra.id,
          tipoRegra: regra.tipo,
          acao: regra.acao
        });
        if (infracao?.id) {
          atualizarInfracaoGerenteCliente(clienteId, { id: infracao.id }, {
            status: "removido",
            removidoEm: new Date().toISOString()
          });
        }
      } catch (e) {
        registrarOperacional("remocao_falhou", {
          perfilId: perfil.id,
          regraId: regra.id,
          tipoRegra: regra.tipo,
          acao: regra.acao,
          erro: e?.message || "remocao_falhou"
        });
        registrarHistoricoGerente(clienteId, {
          contato: participante,
          contatoNome: nomeParticipante(participante, mensagem),
          grupo: grupoId,
          grupoNome: grupoId,
          perfilId: perfil.id,
          perfilNome: perfil.nome,
          gatilhoId: regra.id,
          gatilhoNome: regra.nome,
          status: "erro",
          resultado: "remocao_falhou",
          resumo: "❌ Agente nao conseguiu remover",
          detalhe: e?.message || "Falha ao remover participante"
        });
      }
    }

    const resumo = removeu
      ? `🚫 ${nomeParticipante(participante, mensagem)} removido do grupo`
      : `🛡️ ${nomeParticipante(participante, mensagem)} • mensagem removida`;
    const detalhe = deveContar
      ? `${violacao.motivo} • Aviso ${contador}/${limite}`
      : violacao.motivo;

    registrarHistoricoGerente(clienteId, {
      contato: participante,
      contatoNome: nomeParticipante(participante, mensagem),
      grupo: grupoId,
      grupoNome: grupoId,
      perfilId: perfil.id,
      perfilNome: perfil.nome,
      gatilhoId: regra.id,
      gatilhoNome: regra.nome,
      mensagemRecebida: String(texto || tipoMidia || "").slice(0, 500),
      status: removeu ? "removido" : "removida",
      resultado: removeu ? "participante_removido" : "mensagem_removida",
      resumo,
      detalhe
    });

    const resultadoFinal = resultadoGerente({
      processada: true,
      bloqueada: true,
      regraId: regra.id,
      acao: regra.acao,
      codigo: removeu ? "participante_removido" : "mensagem_removida"
    });
    if (chaveResultado) {
      resultadosMensagemGerente.set(chaveResultado, { ts: Date.now(), resultado: resultadoFinal });
    }
    registrarOperacional(resultadoFinal.codigo, {
      perfilId: perfil.id,
      regraId: regra.id,
      tipoRegra: regra.tipo,
      acao: regra.acao
    });
    return resultadoFinal;
  } catch (e) {
    console.log("[MENSAGEIRO-GERENTE-ERRO]", JSON.stringify({
      clienteId,
      sessaoId,
      grupoRef: referenciaGrupoGerente(mensagem?.key?.remoteJid || ""),
      erro: e?.message || String(e || "erro_desconhecido")
    }));
    return resultadoGerente({ codigo: "erro_interno" });
  }
}

async function tratarMensagemGrupoGerente(args={}) {
  const m=args.mensagem?.key||{},key=m.id?`gerente:msg:${args.clienteId}:${args.sessaoId}:${m.remoteJid}:${m.id}`:"";
  const old=key?resultadosMensagemGerente.get(key):null;
  if(old && Date.now()-old.ts<=JANELAS_GERENTE_MS){if(old.promise)return old.promise;if(old.resultado)return old.resultado;}
  const promise=processarMensagemGrupoGerente(args);
  if(key)resultadosMensagemGerente.set(key,{ts:Date.now(),promise});
  try{return await promise;}finally{if(key && resultadosMensagemGerente.get(key)?.promise===promise)resultadosMensagemGerente.delete(key);}
}

module.exports = {
  tratarMensagemGrupoGerente,
  _internals: {
    encontrarViolacaoDeterministica,
    extrairUrls,
    extrairConvitesWhatsapp,
    normalizarTexto,
    resolverBotAdminGerente,
    resultadosMensagemGerente,
    janelasGerente
  }
};
