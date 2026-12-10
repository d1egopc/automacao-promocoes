const eventosMensageiroRecentes = new Map();
const atendimentosPrivadosEmExecucao = new Map();
const eventosPrivadosRespondidos = new Map();
const comandosRecentes = new Map();
const DEDUPE_EVENTO_PRIVADO_MS = 24 * 60 * 60 * 1000;
const MAX_EVENTOS_PRIVADOS_RESPONDIDOS = 5000;

function eventoPrivadoJaRespondido(chave) {
  if (!chave) return false;
  const instante = eventosPrivadosRespondidos.get(chave);
  if (!instante) return false;
  if (Date.now() - instante < DEDUPE_EVENTO_PRIVADO_MS) return true;
  eventosPrivadosRespondidos.delete(chave);
  return false;
}

function registrarEventoPrivadoRespondido(chave) {
  if (!chave) return;
  eventosPrivadosRespondidos.set(chave, Date.now());
  if (eventosPrivadosRespondidos.size > MAX_EVENTOS_PRIVADOS_RESPONDIDOS) {
    eventosPrivadosRespondidos.delete(eventosPrivadosRespondidos.keys().next().value);
  }
}

async function executarAtendimentoPrivadoExclusivo(chave, executar) {
  const anterior = atendimentosPrivadosEmExecucao.get(chave);
  let liberar;
  const atual = new Promise(resolve => { liberar = resolve; });
  atendimentosPrivadosEmExecucao.set(chave, atual);
  if (anterior) await anterior;
  try {
    return await executar();
  } finally {
    if (atendimentosPrivadosEmExecucao.get(chave) === atual) {
      atendimentosPrivadosEmExecucao.delete(chave);
    }
    liberar();
  }
}

const {
  getMensageiroCliente,
  setMensageiroCliente,
  getAtendimentoConfigCliente,
  listarAtendimentosPerfilCliente,
  listarVinculosContatoPerfilCliente,
  registrarHistoricoAtendimento
} = require("./storage");

const COOLDOWN_ATENDIMENTO_MS = 10 * 60 * 1000;

function mensageiroAtivo(clienteId) {
  const config = getMensageiroCliente(clienteId);

  return config?.ativo === true;
}

function boasVindasAtivo(clienteId) {
  const config = getMensageiroCliente(clienteId);

  return (
    config?.ativo === true &&
    config?.boasVindasAtivo === true
  );
}

function despedidaAtivo(clienteId) {
  const config = getMensageiroCliente(clienteId);

  return (
    config?.ativo === true &&
    config?.despedidaAtivo === true
  );
}

function grupoPermitido(clienteId, grupoId) {
  const config = getMensageiroCliente(clienteId);

  if (!config?.grupos?.length) {
    return true;
  }

  return config.grupos.includes(grupoId);
}

function obterMensagemBoasVindas(clienteId) {
  return (
    getMensageiroCliente(clienteId)
      ?.mensagemBoasVindas ||
    "👋 Seja bem-vindo!"
  );
}

function obterMensagemDespedida(clienteId) {
  return (
    getMensageiroCliente(clienteId)
      ?.mensagemDespedida ||
    "😢 Obrigado por participar."
  );
}
function normalizarTextoMensagem(texto = "") {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function extrairTextoMensagemAtendimento(mensagem = {}) {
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

function encontrarRespostaRapida(texto = "", respostasRapidas = []) {
  const textoNormalizado = normalizarTextoMensagem(texto);

  if (!textoNormalizado) return null;
  if (!Array.isArray(respostasRapidas) || !respostasRapidas.length) return null;

  for (const respostaRapida of respostasRapidas) {
    if (!respostaRapida?.ativo) continue;
    if (!Array.isArray(respostaRapida.gatilhos) || !respostaRapida.gatilhos.length) continue;

    const tipoCorrespondencia = String(
      respostaRapida.tipoCorrespondencia || "exato"
    ).toLowerCase();

    for (const gatilho of respostaRapida.gatilhos) {
      const gatilhoNormalizado = normalizarTextoMensagem(gatilho);
      if (!gatilhoNormalizado) continue;

      const encontrou =
        tipoCorrespondencia === "exato"
          ? textoNormalizado === gatilhoNormalizado
          : tipoCorrespondencia === "inicia"
            ? textoNormalizado.startsWith(gatilhoNormalizado)
            : textoNormalizado.includes(gatilhoNormalizado);

      if (encontrou) return respostaRapida;
    }
  }

  return null;
}

function encontrarGatilhoAtendimento(texto = "", gatilhos = []) {
  const textoNormalizado = normalizarTextoMensagem(texto);

  if (!textoNormalizado) return null;
  if (!Array.isArray(gatilhos) || !gatilhos.length) return null;

  for (const gatilho of gatilhos) {
    if (!gatilho?.ativo) continue;

    const obrigatorias = Array.isArray(gatilho.palavrasObrigatorias)
      ? gatilho.palavrasObrigatorias
      : [];
    const opcionais = Array.isArray(gatilho.palavrasOpcionais)
      ? gatilho.palavrasOpcionais
      : [];

    if (!obrigatorias.length) continue;

    const modo = String(gatilho.modo || "todas").toLowerCase();
    const tipoCorrespondencia = String(
      gatilho.tipoCorrespondencia ||
      gatilho.correspondencia ||
      gatilho.match ||
      "exato"
    ).toLowerCase();
    const compararPalavra = palavra => {
      const palavraNormalizada = normalizarTextoMensagem(palavra);
      if (!palavraNormalizada) return false;

      if (tipoCorrespondencia === "contem" || tipoCorrespondencia === "contém") {
        return textoNormalizado.includes(palavraNormalizada);
      }

      if (tipoCorrespondencia === "inicia") {
        return textoNormalizado.startsWith(palavraNormalizada);
      }

      return textoNormalizado === palavraNormalizada;
    };

    const encontrou =
      modo === "qualquer"
        ? [...obrigatorias, ...opcionais].some(compararPalavra)
        : obrigatorias.every(compararPalavra);

    if (encontrou) return gatilho;
  }

  return null;
}

function aplicarDelayAtendimento(delaySegundos = 0) {
  const segundos = Math.max(0, Number(delaySegundos || 0) || 0);
  const ms = Math.min(segundos, 60) * 1000;

  if (!ms) return Promise.resolve();

  return new Promise(resolve => setTimeout(resolve, ms));
}

function logMensageiroJson(tag, dados = {}) {
  console.log(`${tag} ${JSON.stringify(dados)}`);
}

function normalizarJidMensageiro(valor = "") {
  return String(valor || "").trim();
}

function jidPrivadoWhatsappValido(jid = "") {
  return normalizarJidMensageiro(jid).endsWith("@s.whatsapp.net");
}

function jidGrupoWhatsapp(jid = "") {
  return normalizarJidMensageiro(jid).endsWith("@g.us");
}

function jidLidWhatsapp(jid = "") {
  return normalizarJidMensageiro(jid).endsWith("@lid");
}

function motivoJidAtendimentoIgnorado(jid = "") {
  const jidNormalizado = normalizarJidMensageiro(jid);

  if (!jidNormalizado) return "jid_vazio";
  if (jidNormalizado === "status@broadcast") return "status_broadcast";
  if (jidNormalizado.endsWith("@g.us")) return "grupo";
  if (jidNormalizado.endsWith("@newsletter")) return "newsletter";
  if (jidLidWhatsapp(jidNormalizado)) return "";
  if (!jidPrivadoWhatsappValido(jidNormalizado)) return "jid_nao_privado";

  return "";
}

function logAtendimentoJidIgnorado({ clienteId = "", sessaoId = "", jid = "", motivo = "" } = {}) {
  logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-JID-IGNORADO]", {
    clienteId,
    sessaoId,
    jid,
    motivo
  });
}

function contarGatilhosAtendimento(gatilhos = []) {
  if (!Array.isArray(gatilhos)) return 0;

  return gatilhos.filter(gatilho =>
    gatilho?.ativo !== false &&
    Array.isArray(gatilho.palavrasObrigatorias) &&
    gatilho.palavrasObrigatorias.length
  ).length;
}

function contarRespostasRapidas(respostasRapidas = []) {
  if (!Array.isArray(respostasRapidas)) return 0;

  return respostasRapidas.filter(item =>
    item?.ativo !== false &&
    Array.isArray(item.gatilhos) &&
    item.gatilhos.length
  ).length;
}

function logGatilhoNaoCorresponde({ clienteId = "", sessaoId = "", jid = "", mensagem = "", gatilhosVerificados = 0 } = {}) {
  logMensageiroJson("[MENSAGEIRO-GATILHO-NAO-CORRESPONDE]", {
    clienteId,
    sessaoId,
    jid,
    mensagem: String(mensagem || "").slice(0, 120),
    gatilhosVerificados
  });
}

function coletarPossiveisContatosMensageiro(sock) {
  const fontes = [
    sock?.__mensageiroLidMap,
    sock?.contacts,
    sock?.store?.contacts,
    sock?.ev?.store?.contacts,
    sock?.waUploadToServer?.store?.contacts
  ];
  const contatos = [];

  for (const fonte of fontes) {
    if (!fonte) continue;

    if (fonte instanceof Map) {
      for (const [id, contato] of fonte.entries()) {
        contatos.push({ chave: id, id, ...(contato || {}) });
      }
      continue;
    }

    if (Array.isArray(fonte)) {
      contatos.push(...fonte);
      continue;
    }

    if (typeof fonte === "object") {
      for (const [id, contato] of Object.entries(fonte)) {
        contatos.push({ chave: id, id, ...(contato || {}) });
      }
    }
  }

  return contatos;
}

function registrarMapeamentoLidMensageiro(sock, lid = "", jid = "") {
  const lidNormalizado = normalizarJidMensageiro(lid);
  const jidTexto = normalizarJidMensageiro(jid);
  const jidNormalizado = /^\d+$/.test(jidTexto) ? `${jidTexto}@s.whatsapp.net` : jidTexto;

  if (!sock || !jidLidWhatsapp(lidNormalizado) || !jidPrivadoWhatsappValido(jidNormalizado)) return;

  sock.__mensageiroLidMap = sock.__mensageiroLidMap || {};
  sock.__mensageiroLidMap[lidNormalizado] = {
    id: jidNormalizado,
    lid: lidNormalizado,
    jid: jidNormalizado
  };
}

function extrairJidWhatsappDeContato(contato = {}, jidOriginal = "") {
  const lidOriginal = normalizarJidMensageiro(jidOriginal);
  const usuarioLidOriginal = lidOriginal.split("@")[0];
  const normalizarCampoJid = valor => {
    const texto = normalizarJidMensageiro(valor);
    return /^\d+$/.test(texto) ? `${texto}@s.whatsapp.net` : texto;
  };
  const camposLid = [
    contato.chave,
    contato.id,
    contato.lid,
    contato.lidJid,
    contato.lidPn,
    contato.jid,
    contato.remoteJid,
    contato.notify
  ].map(normalizarJidMensageiro);

  if (!camposLid.includes(lidOriginal) && !camposLid.includes(usuarioLidOriginal)) return "";

  const camposJid = [
    contato.jid,
    contato.id,
    contato.pn,
    contato.phoneNumber,
    contato.phoneNumberJid,
    contato.wid,
    contato.remoteJid
  ].map(normalizarCampoJid);

  return camposJid.find(jidPrivadoWhatsappValido) || "";
}

async function tentarResolverLidViaOnWhatsApp(sock, jidOriginal = "") {
  if (typeof sock?.onWhatsApp !== "function") return "";

  const usuario = normalizarJidMensageiro(jidOriginal).split("@")[0];
  const candidatos = [
    normalizarJidMensageiro(jidOriginal),
    `${usuario}@s.whatsapp.net`,
    usuario
  ];

  for (const candidato of candidatos) {
    try {
      const resultado = await sock.onWhatsApp(candidato);
      const lista = Array.isArray(resultado) ? resultado : [resultado];
      const encontrado = lista.find(item => item?.exists && jidPrivadoWhatsappValido(item?.jid));
      if (encontrado?.jid) return normalizarJidMensageiro(encontrado.jid);
    } catch {}
  }

  return "";
}

async function resolverJidPrivadoMensageiro(sock, jid, contexto = {}) {
  const jidOriginal = normalizarJidMensageiro(jid);

  if (!jidOriginal) return "";
  if (jidGrupoWhatsapp(jidOriginal)) return jidOriginal;
  if (jidPrivadoWhatsappValido(jidOriginal)) return jidOriginal;
  if (!jidLidWhatsapp(jidOriginal)) return jidOriginal;

  for (const contato of coletarPossiveisContatosMensageiro(sock)) {
    const jidResolvido = extrairJidWhatsappDeContato(contato, jidOriginal);
    if (jidResolvido) {
      registrarMapeamentoLidMensageiro(sock, jidOriginal, jidResolvido);
      return jidResolvido;
    }
  }

  const jidOnWhatsApp = await tentarResolverLidViaOnWhatsApp(sock, jidOriginal);
  if (jidOnWhatsApp) return jidOnWhatsApp;

  logMensageiroJson("[MENSAGEIRO-JID-LID-NAO-RESOLVIDO]", {
    clienteId: contexto.clienteId || "",
    sessaoId: contexto.sessaoId || "",
    jidOriginal
  });

  return "";
}

async function executarRespostaRapida({ sock, jid, resposta, delaySegundos = 0, clienteId = "", sessaoId = "", jidOriginalLog = "" } = {}) {
  const conteudo = String(resposta?.conteudo || "").trim();
  const tipo = String(resposta?.tipo || "texto").toLowerCase();

  if (!sock || !jid || !conteudo) return false;
  if (tipo !== "texto") return false;

  const jidOriginal = normalizarJidMensageiro(jidOriginalLog || jid);
  const jidFinal = await resolverJidPrivadoMensageiro(sock, jid, { clienteId, sessaoId });
  if (!jidFinal) return false;

  try {
    await sock.sendPresenceUpdate?.("composing", jidFinal);
  } catch (e) {
    console.log("[MENSAGEIRO-FLUXO] digitando indisponivel:", e.message);
  }

  await aplicarDelayAtendimento(delaySegundos);

  try {
    await sock.sendPresenceUpdate?.("paused", jidFinal);
  } catch {}

  logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ENVIO-TENTANDO]", {
    clienteId,
    sessaoId,
    jidOriginal,
    jidFinal,
    tipo: "texto",
    conteudoPreview: conteudo.slice(0, 120)
  });
  await sock.sendMessage(jidFinal, { text: conteudo });
  return true;
}

async function executarRespostaAtendimento({ sock, jid, resposta, clienteId = "", sessaoId = "", jidOriginalLog = "" } = {}) {
  const conteudo = String(resposta?.conteudo || "").trim();
  const tipo = String(resposta?.tipo || "texto");

  if (!sock || !jid || !conteudo) return false;

  const jidOriginal = normalizarJidMensageiro(jidOriginalLog || jid);
  const jidFinal = await resolverJidPrivadoMensageiro(sock, jid, { clienteId, sessaoId });
  if (!jidFinal) return false;

  try {
    await sock.sendPresenceUpdate?.("composing", jidFinal);
  } catch (e) {
    console.log("[MENSAGEIRO-FLUXO] digitando indisponivel:", e.message);
  }

  await aplicarDelayAtendimento(resposta?.delaySegundos || 0);

  try {
    await sock.sendPresenceUpdate?.("paused", jidFinal);
  } catch {}

  if (tipo === "imagem_texto" && resposta?.imagem) {
    const imagem = String(resposta.imagem);
    const image = imagem.startsWith("data:image/") ? Buffer.from(imagem.split(",")[1] || "", "base64") : { url: imagem };
    await sock.sendMessage(jidFinal, { image, caption: conteudo });
    return true;
  }

  if (tipo === "imagemUrl") {
    logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ENVIO-TENTANDO]", {
      clienteId,
      sessaoId,
      jidOriginal,
      jidFinal,
      tipo,
      conteudoPreview: conteudo.slice(0, 120)
    });
    await sock.sendMessage(jidFinal, {
      image: { url: conteudo }
    });
    return true;
  }

  if (tipo === "videoUrl") {
    logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ENVIO-TENTANDO]", {
      clienteId,
      sessaoId,
      jidOriginal,
      jidFinal,
      tipo,
      conteudoPreview: conteudo.slice(0, 120)
    });
    await sock.sendMessage(jidFinal, {
      video: { url: conteudo }
    });
    return true;
  }

  if (tipo === "arquivoUrl") {
    const nomeArquivo = conteudo.split("/").pop()?.split("?")[0] || "arquivo";
    logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ENVIO-TENTANDO]", {
      clienteId,
      sessaoId,
      jidOriginal,
      jidFinal,
      tipo,
      conteudoPreview: conteudo.slice(0, 120)
    });
    await sock.sendMessage(jidFinal, {
      document: { url: conteudo },
      fileName: nomeArquivo
    });
    return true;
  }

  if (tipo === "link") {
    logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ENVIO-TENTANDO]", {
      clienteId,
      sessaoId,
      jidOriginal,
      jidFinal,
      tipo: "texto",
      conteudoPreview: conteudo.slice(0, 120)
    });
    await sock.sendMessage(jidFinal, { text: conteudo });
    return true;
  }

  logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ENVIO-TENTANDO]", {
    clienteId,
    sessaoId,
    jidOriginal,
    jidFinal,
    tipo: "texto",
    conteudoPreview: conteudo.slice(0, 120)
  });
  await sock.sendMessage(jidFinal, { text: conteudo });
  return true;
}

function atendimentoEscopoPermitido({ clienteId, jid, escopo, configOverride = null }) {
  const isGrupo = String(jid || "").endsWith("@g.us");
  const escopoFinal = String(escopo || "privado");

  if (jid === "status@broadcast") return false;
  if (escopoFinal === "privado" && isGrupo) return false;
  if (escopoFinal === "grupo" && !isGrupo) return false;
  if (isGrupo) {
    if (configOverride?.__v3 === true) {
      const gruposV3 = Array.isArray(configOverride.grupos)
        ? configOverride.grupos.map(item => String(item || "").trim()).filter(Boolean)
        : [];
      if (!gruposV3.includes(String(jid))) return false;
    } else if (!grupoPermitido(clienteId, jid)) {
      return false;
    }
  }

  return true;
}

function registrarHistoricoSeguro(clienteId, evento) {
  try {
    registrarHistoricoAtendimento(clienteId, evento);
  } catch (e) {
    console.log("[MENSAGEIRO-ERRO] historico atendimento:", e.message);
  }
}

async function tratarMensagemAtendimentoV1({
  clienteId,
  sessaoId,
  sock,
  mensagem,
  texto,
  jid,
  configAtendimento = null,
  perfilId = "",
  chaveEvento = "",
  configOverride = null
} = {}) {
  configAtendimento = configAtendimento || (configOverride?.atendimento || getAtendimentoConfigCliente(clienteId));

  const quickRepliesOnlyV3 = configOverride?.__v3 === true && configAtendimento?.respostasRapidasAtivo === true;
  if (configAtendimento?.atendimentoAtivo !== true && configAtendimento?.ativo !== true &&
      configAtendimento?.faqAtivo !== true && configAtendimento?.fluxosAtivo !== true &&
      !quickRepliesOnlyV3) return false;
  if (configAtendimento.sessaoId && configAtendimento.sessaoId !== sessaoId) return false;
  if (!atendimentoEscopoPermitido({
    clienteId,
    jid,
    escopo: configAtendimento.escopo,
    configOverride
  })) return false;

  const gatilhosElegiveis = perfilId
    ? configAtendimento.gatilhos.filter(item =>
      (item.categoria === "faq" && configAtendimento.faqAtivo === true) ||
      (item.categoria === "fluxos" && configAtendimento.fluxosAtivo === true) ||
      (item.categoria === "atendimento" && configAtendimento.ativo === true))
    : configAtendimento.gatilhos;
  const gatilho = encontrarGatilhoAtendimento(texto, gatilhosElegiveis);
  if (!gatilho) {
    if (texto) {
      logGatilhoNaoCorresponde({
        clienteId,
        sessaoId,
        jid,
        mensagem: texto,
        gatilhosVerificados: contarGatilhosAtendimento(gatilhosElegiveis)
      });
    }
    return false;
  }

  const chaveCooldown = `${clienteId}:${perfilId || "legado"}:${sessaoId}:${jid}:${gatilho.id}`;
  const agora = Date.now();
  const ultimo = eventosMensageiroRecentes.get(chaveCooldown) || 0;
  const cooldownMs = Math.max(1, Number(configAtendimento.cooldownMinutos || 10) || 10) * 60 * 1000;

  if (agora - ultimo < cooldownMs) {
    registrarHistoricoSeguro(clienteId, {
      perfilId,
      origem: jid.endsWith("@g.us") ? "grupo" : "privado",
      contato: jid,
      grupo: jid.endsWith("@g.us") ? jid : "",
      mensagemRecebida: texto,
      gatilhoId: gatilho.id,
      gatilhoNome: gatilho.nome,
      respostaEnviada: [],
      status: "cooldown"
    });
    return true;
  }

  const respostasEnviadas = [];
  const jidOriginalAtendimento = normalizarJidMensageiro(jid);
  const jidFinalAtendimento = await resolverJidPrivadoMensageiro(sock, jidOriginalAtendimento, { clienteId, sessaoId });

  if (!jidFinalAtendimento) {
    registrarHistoricoSeguro(clienteId, {
      perfilId,
      origem: jid.endsWith("@g.us") ? "grupo" : "privado",
      contato: jid,
      grupo: jid.endsWith("@g.us") ? jid : "",
      mensagemRecebida: texto,
      gatilhoId: gatilho.id,
      gatilhoNome: gatilho.nome,
      respostaEnviada: [],
      status: "sem_resposta"
    });
    return true;
  }

  eventosMensageiroRecentes.set(chaveCooldown, agora);

  try {
    for (const resposta of gatilho.respostas || []) {
      const enviada = await executarRespostaAtendimento({
        sock,
        jid: jidFinalAtendimento,
        resposta,
        clienteId,
        sessaoId,
        jidOriginalLog: jidOriginalAtendimento
      });
      if (enviada) {
        respostasEnviadas.push(`${resposta.tipo}:${String(resposta.conteudo || "").slice(0, 80)}`);
        if (chaveEvento) registrarEventoPrivadoRespondido(chaveEvento);
      }
    }

    registrarHistoricoSeguro(clienteId, {
      perfilId,
      origem: jid.endsWith("@g.us") ? "grupo" : "privado",
      contato: jid,
      grupo: jid.endsWith("@g.us") ? jid : "",
      mensagemRecebida: texto,
      gatilhoId: gatilho.id,
      gatilhoNome: gatilho.nome,
      respostaEnviada: respostasEnviadas,
      status: respostasEnviadas.length ? "enviado" : "sem_resposta"
    });

    if (respostasEnviadas.length) {
      logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ENVIADO]", {
        clienteId,
        sessaoId,
        jidOriginal: jidOriginalAtendimento,
        jidFinal: jidFinalAtendimento,
        gatilhoId: gatilho.id,
        gatilhoNome: gatilho.nome,
        respostas: respostasEnviadas.length
      });
    }

    return true;
  } catch (e) {
    if (!respostasEnviadas.length) eventosMensageiroRecentes.delete(chaveCooldown);
    logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-ERRO]", {
      clienteId,
      sessaoId,
      jidOriginal: jidOriginalAtendimento,
      jidFinal: jidFinalAtendimento,
      erro: e.message
    });

    registrarHistoricoSeguro(clienteId, {
      perfilId,
      origem: jid.endsWith("@g.us") ? "grupo" : "privado",
      contato: jid,
      grupo: jid.endsWith("@g.us") ? jid : "",
      mensagemRecebida: texto,
      gatilhoId: gatilho.id,
      gatilhoNome: gatilho.nome,
      respostaEnviada: respostasEnviadas,
      status: "erro",
      erro: e.message
    });
    throw e;
  }
}

async function resolverAtendimentoPrivadoPerfil({
  clienteId,
  sessaoId,
  sock,
  mensagem,
  jid,
  configOverride = null
} = {}) {
  const configurados = configOverride?.__v3
    ? (Array.isArray(configOverride.perfis) ? configOverride.perfis : [])
      .filter(perfil => perfil?.ativo !== false && !perfil?.removidoEm && perfil?.sessaoId === sessaoId)
      .map(perfil => ({ perfil, atendimento: perfil.atendimento || perfil.modulos?.atendimento || {} }))
    : listarAtendimentosPerfilCliente(clienteId, sessaoId, { estrito: true })
      .filter(item => item.atendimento.configurado === true);
  const elegiveis = configurados.filter(item => item.atendimento.ativo === true ||
    item.atendimento.faqAtivo === true || item.atendimento.fluxosAtivo === true ||
    item.atendimento.respostasRapidasAtivo === true);

  const senderPn = String(mensagem?.key?.senderPn || mensagem?.senderPn || "").trim();
  const pn = /^\d{5,20}(@s\.whatsapp\.net)?$/.test(senderPn)
    ? (senderPn.includes("@") ? senderPn : `${senderPn}@s.whatsapp.net`)
    : "";
  const contatoId = pn || (jidPrivadoWhatsappValido(jid)
    ? jid
    : await resolverJidPrivadoMensageiro(sock, jid, { clienteId, sessaoId }) || jid);
  const vinculos = configOverride?.__v3
    ? []
    : listarVinculosContatoPerfilCliente(clienteId, sessaoId, { incluirInvalidos: true })
      .filter(item => item.contatoId === contatoId);

  if (vinculos.length) {
    if (vinculos.length !== 1) return { modo: "bloqueado", motivo: "vinculo_invalido" };
    const escolhido = elegiveis.find(item => item.perfil.id === vinculos[0].perfilId);
    return escolhido
      ? { modo: "perfil", ...escolhido }
      : { modo: "bloqueado", motivo: "vinculo_invalido" };
  }
  if (!configurados.length) return { modo: "legado" };
  if (elegiveis.length === 1) return { modo: "perfil", ...elegiveis[0] };
  return {
    modo: "bloqueado",
    motivo: elegiveis.length ? "contato_ambiguo" : "perfil_desativado"
  };
}

async function processarMensagemPrivadaAtendimento({
  clienteId,
  sessaoId,
  sock,
  mensagem,
  planoLiberado = false,
  configOverride = null,
  protegerTransporte = null,
  exigirTransporteAutorizado = false
} = {}) {
  try {
    if (planoLiberado !== true) return;

    const jid = mensagem?.key?.remoteJid || "";
    const motivoJidIgnorado = motivoJidAtendimentoIgnorado(jid);

    if (motivoJidIgnorado) {
      logAtendimentoJidIgnorado({
        clienteId,
        sessaoId,
        jid,
        motivo: motivoJidIgnorado
      });
      return;
    }
    if (mensagem?.key?.fromMe) return;

    registrarMapeamentoLidMensageiro(
      sock,
      mensagem?.key?.remoteJid,
      mensagem?.key?.senderPn || mensagem?.senderPn
    );

    const texto = extrairTextoMensagemAtendimento(mensagem);

    const roteamento = await resolverAtendimentoPrivadoPerfil({
      clienteId,
      sessaoId,
      sock,
      mensagem,
      jid,
      configOverride
    });
    if (roteamento.modo === "bloqueado") return;
    const perfilId = roteamento.modo === "perfil" ? roteamento.perfil.id : "";
    const mensagemId = String(mensagem?.key?.id || "").trim();
    if (exigirTransporteAutorizado && (typeof protegerTransporte !== "function" || !mensagemId)) return;
    const sockAtendimento = typeof protegerTransporte === "function"
      ? protegerTransporte({ perfilId: perfilId || "__legacy__", virtual: !perfilId, card: "attendance", mensagem, sock })
      : sock;
    if (!sockAtendimento) return;
    const chaveEvento = mensagemId
      ? JSON.stringify([clienteId, sessaoId, jid, mensagemId])
      : "";
    if (eventoPrivadoJaRespondido(chaveEvento)) return;

    const processouV1 = await tratarMensagemAtendimentoV1({
      clienteId,
      sessaoId,
      sock: sockAtendimento,
      mensagem,
      texto,
      jid,
      perfilId,
      chaveEvento,
      configAtendimento: roteamento.modo === "perfil" ? roteamento.atendimento : null,
      configOverride
    });

    if (processouV1) return;

    const config = configOverride || getMensageiroCliente(clienteId);
    const atendimento = perfilId ? roteamento.atendimento : config?.atendimento || {};

    if (!perfilId && config?.ativo !== true) return;
    if (perfilId ? atendimento.respostasRapidasAtivo !== true : atendimento.ativo !== true) return;
    if (String(atendimento.escopo || "privado") !== "privado") return;
    const sessaoAtendimentoLegado = String(atendimento.sessaoAtendimentoId || atendimento.sessaoId || "");
    if (sessaoAtendimentoLegado && sessaoAtendimentoLegado !== sessaoId) return;
    if (!sessaoAtendimentoLegado && config.sessaoId && config.sessaoId !== sessaoId) return;

    const respostaRapida = encontrarRespostaRapida(
      texto,
      atendimento.respostasRapidas
    );

    if (!respostaRapida) {
      if (texto) {
        logGatilhoNaoCorresponde({
          clienteId,
          sessaoId,
          jid,
          mensagem: texto,
          gatilhosVerificados: contarRespostasRapidas(atendimento.respostasRapidas)
        });
      }
      return;
    }

    const chaveResposta = perfilId
      ? `${clienteId}:${perfilId}:${sessaoId}:${jid}:rapida:${respostaRapida.id}`
      : "";
    if (chaveResposta) {
      const agora = Date.now();
      const ultimo = eventosMensageiroRecentes.get(chaveResposta) || 0;
      if (agora - ultimo < atendimento.cooldownMinutos * 60 * 1000) return;
    }

    const jidOriginalRespostaRapida = normalizarJidMensageiro(jid);
    const jidFinalRespostaRapida = await resolverJidPrivadoMensageiro(sock, jidOriginalRespostaRapida, { clienteId, sessaoId });
    if (!jidFinalRespostaRapida) return;

    const enviado = await executarRespostaRapida({
      sock: sockAtendimento,
      jid: jidFinalRespostaRapida,
      resposta: respostaRapida.resposta,
      delaySegundos: atendimento.delaySegundos,
      clienteId,
      sessaoId,
      jidOriginalLog: jidOriginalRespostaRapida
    });

    if (enviado) {
      registrarEventoPrivadoRespondido(chaveEvento);
      if (chaveResposta) eventosMensageiroRecentes.set(chaveResposta, Date.now());
      if (perfilId) registrarHistoricoSeguro(clienteId, {
        perfilId,
        origem: "privado",
        contato: jid,
        mensagemRecebida: texto,
        gatilhoId: respostaRapida.id,
        respostaEnviada: ["resposta_rapida"],
        status: "enviado"
      });
      logMensageiroJson("[MENSAGEIRO-ATENDIMENTO-RESPOSTA-RAPIDA-ENVIADA]", {
        clienteId,
        sessaoId,
        jidOriginal: jidOriginalRespostaRapida,
        jidFinal: jidFinalRespostaRapida,
        respostaId: respostaRapida.id || ""
      });
    }
  } catch (e) {
    console.log("[MENSAGEIRO-ERRO] atendimento privado:", e.message);
  }
}

async function tratarMensagemPrivadaAtendimento(dados = {}) {
  const jid = dados.mensagem?.key?.remoteJid || "";
  const senderPn = String(dados.mensagem?.key?.senderPn || dados.mensagem?.senderPn || "").trim();
  const contato = /^\d{5,20}(@s\.whatsapp\.net)?$/.test(senderPn)
    ? (senderPn.includes("@") ? senderPn : `${senderPn}@s.whatsapp.net`)
    : normalizarJidMensageiro(jid) || jid;
  const chave = JSON.stringify([dados.clienteId, dados.sessaoId, contato]);
  return executarAtendimentoPrivadoExclusivo(chave, () => processarMensagemPrivadaAtendimento(dados));
}

async function tratarMensagemGrupoComando({ clienteId, sessaoId, mensagem, planoLiberado = false,
  enviarAutorizado, configOverride = null } = {}) {
  const grupoId = String(mensagem?.key?.remoteJid || ""), messageId = String(mensagem?.key?.id || "");
  if (!clienteId || !sessaoId || !grupoId.endsWith("@g.us") || !messageId || mensagem?.key?.fromMe ||
      planoLiberado !== true || typeof enviarAutorizado !== "function") return false;
  const config = configOverride || getMensageiroCliente(clienteId);
  if (config?.ativo !== true) return false;
  const perfis = Array.isArray(config.perfis) ? config.perfis : [];
  const virtuais = perfis.length ? perfis : [{ id:"__legacy__", ativo:true, sessaoId: config.sessaoGruposId || config.sessaoWhatsappId || config.sessaoId,
    grupos:config.grupos || [], modulos:{ comandos:{ativo:true} } }];
  const texto = normalizarTextoMensagem(extrairTextoMensagemAtendimento(mensagem));
  const elegiveis = [];
  for (const perfil of virtuais) {
    if (!perfil || perfil.ativo !== true || perfil.removidoEm || perfil.sessaoId !== sessaoId) continue;
    const modulo = perfil.modulos?.comandos;
    if (!modulo || modulo.ativo !== true) continue;
    const comandos = Array.isArray(modulo.comandos) ? modulo.comandos :
      (Array.isArray(config.comandos) ? config.comandos.filter(item => !item.perfilId || item.perfilId === perfil.id) : []);
    const comando = comandos.find(item => {
      if (!item?.id || item.ativo === false) return false;
      const grupos = item.gruposConfigurados === true ? item.grupos :
        modulo.gruposConfigurados === true ? modulo.grupos : perfil.grupos;
      if (!Array.isArray(grupos) || (grupos.length ? !grupos.includes(grupoId) : item.gruposConfigurados === true || modulo.gruposConfigurados === true || perfil.id !== "__legacy__")) return false;
      return Array.isArray(item.gatilhos) && item.gatilhos.some(valor => {
        const gatilho = normalizarTextoMensagem(valor);
        return gatilho && (item.correspondencia === "inicia" ? texto === gatilho || texto.startsWith(gatilho + " ") : texto === gatilho);
      });
    });
    if (comando) elegiveis.push({perfil, comando});
  }
  if (elegiveis.length !== 1) return false;
  const { perfil, comando } = elegiveis[0];
  const resposta = comando.resposta || {}, textoResposta = String(resposta.texto || "").trim(), imagem = String(resposta.imagem || "");
  if (!textoResposta && !imagem) return false;
  const participante = String(mensagem?.key?.participant || mensagem?.participant || "");
  const chave = JSON.stringify(["comando", clienteId, sessaoId, perfil.id, grupoId, messageId]);
  const chaveGrupo = JSON.stringify(["cooldown_grupo", clienteId, sessaoId, perfil.id, grupoId, comando.id]);
  const chavePessoa = JSON.stringify(["cooldown_pessoa", clienteId, sessaoId, perfil.id, participante, comando.id]);
  const agora = Date.now();
  for (const [key, time] of comandosRecentes) if (agora - time > 24 * 60 * 60 * 1000) comandosRecentes.delete(key);
  if (comandosRecentes.has(chave) || comandosRecentes.size >= MAX_EVENTOS_PRIVADOS_RESPONDIDOS ||
      agora - (comandosRecentes.get(chaveGrupo) || 0) < Math.max(1000, Number(comando.cooldownSegundos || 30)*1000) ||
      agora - (comandosRecentes.get(chavePessoa) || 0) < Math.max(1000, Number(comando.cooldownParticipanteSegundos || 60)*1000)) return false;
  comandosRecentes.set(chave, agora);
  const mention = comando.mencionarAutor === true && /^\d+@s\.whatsapp\.net$/.test(participante) ? participante : "";
  const textoFinal = (mention ? `@${mention.split("@")[0]} ` : "") + textoResposta;
  const payload = imagem && resposta.tipo !== "texto"
    ? { image: imagem.startsWith("data:image") ? Buffer.from(imagem.split(",")[1] || "", "base64") : { url: imagem } }
    : { text: textoFinal };
  if (payload.image && resposta.tipo === "imagem_texto" && textoFinal) payload.caption = textoFinal;
  if (mention) payload.mentions = [mention];
  try {
    await enviarAutorizado({ perfilId: perfil.id, virtual:perfil.id === "__legacy__", comandoId: comando.id, grupoId, messageId, payload });
    comandosRecentes.set(chaveGrupo, agora); comandosRecentes.set(chavePessoa, agora);
    try { registrarHistoricoAtendimento(clienteId, { tipo:"comando", origem:"grupo", grupo:grupoId,
      comandoId:comando.id, comandoNome:comando.nome, status:"enviado", resultado:"enviado" }); } catch {}
  } catch {
    // An exception after transport starts can be ambiguous; never resend here.
    try { registrarHistoricoAtendimento(clienteId, { tipo:"comando", origem:"grupo", grupo:grupoId,
      comandoId:comando.id, comandoNome:comando.nome, status:"erro", resultado:"erro" }); } catch {}
    return false;
  }
  return true;
}

function agendarExclusaoMensagemTemporaria({ sock, grupoId, mensagemKey, segundos } = {}) {
  if (!sock || !grupoId || !mensagemKey?.id || mensagemKey.remoteJid !== grupoId || mensagemKey.fromMe !== true) return;
  const atraso = Math.max(1, Math.min(3600, Number(segundos) || 20)) * 1000;
  const timer = setTimeout(() => {
    Promise.resolve().then(() => sock.sendMessage(grupoId, { delete: mensagemKey }))
      .catch(() => console.warn("[MENSAGEIRO] falha_exclusao_temporaria"));
  }, atraso);
  timer.unref?.();
}

function selecionarEventoGrupo(config, sessaoId, grupoId, acao) {
  const modulo = acao === "add" ? "boasVindas" :
    ["remove", "leave"].includes(acao) ? "despedida" : "";
  if (!modulo || !config?.ativo || !grupoId) return null;
  const perfis = Array.isArray(config.perfis) ? config.perfis : [];
  if (!perfis.length) {
    if (config.sessaoId && config.sessaoId !== sessaoId) return null;
    if (Array.isArray(config.grupos) && config.grupos.length && !config.grupos.includes(grupoId)) return null;
    if (config[modulo + "Ativo"] !== true) return null;
    return { perfilId: "", mensagem: config["mensagem" + (modulo === "boasVindas" ? "BoasVindas" : "Despedida")],
      imagem: config["imagem" + (modulo === "boasVindas" ? "BoasVindas" : "Despedida")],
      envio: config[modulo + "Envio"] || {} };
  }
  const elegiveis = perfis.filter(perfil => {
    if (!perfil || perfil.ativo !== true || perfil.removidoEm || perfil.sessaoId !== sessaoId) return false;
    const m = perfil.modulos?.[modulo];
    if (!m || m.ativo !== true) return false;
    const grupos = m.gruposConfigurados === true ? m.grupos : perfil.grupos;
    return Array.isArray(grupos) && grupos.includes(grupoId);
  });
  if (elegiveis.length !== 1) return null;
  const perfil = elegiveis[0], moduloConfig = perfil.modulos[modulo];
  const dados = moduloConfig.configuracao || {}, envioPerfil = dados.envio || {};
  const envioConfigurado = moduloConfig.conteudoConfigurado === true || envioPerfil.destino === "grupo" ||
    (envioPerfil.modoGrupo && envioPerfil.modoGrupo !== "imagem_texto") ||
    envioPerfil.mensagemTemporaria === true || Number(envioPerfil.apagarAposSegundos || 20) !== 20;
  const envioGlobal = config[modulo + "Envio"] || {};
  const prefixo = modulo === "boasVindas" ? "BoasVindas" : "Despedida";
  const explicito = moduloConfig.conteudoConfigurado === true;
  return { perfilId: perfil.id,
    mensagem: dados.mensagem || (explicito ? "" : config["mensagem" + prefixo]),
    imagem: dados.imagem || (explicito ? "" : config["imagem" + prefixo]),
    envio: envioConfigurado ? envioPerfil : envioGlobal };
}

async function tratarEventoGrupoMensageiro({
  clienteId,
  sessaoId,
  sock,
  evento,
  configOverride = null,
  protegerTransporte = null,
  exigirTransporteAutorizado = false
}) {
  try {
    const config = configOverride || getMensageiroCliente(clienteId);

    const grupoId = evento.id;
    const participantes = evento.participants || [];
    const acao = evento.action;

    const selecionado = selecionarEventoGrupo(config, sessaoId, grupoId, acao);
    if (!selecionado) return;
    const { mensagem, imagem, envio, perfilId } = selecionado;
    if (!String(mensagem || "").trim() && !String(imagem || "").trim()) return;
    if (exigirTransporteAutorizado && typeof protegerTransporte !== "function") return;
    const sockGrupo = typeof protegerTransporte === "function"
      ? protegerTransporte({ perfilId: perfilId || "__legacy__", virtual: !perfilId,
        card: acao === "add" ? "welcome" : "farewell", evento, sock })
      : sock;
    if (!sockGrupo) return;

for (const entrada of participantes) {
  const participante = typeof entrada === "string" ? entrada : String(entrada?.id || entrada?.lid || "");
  if (!participante) continue;

  console.log(
    "📱 PARTICIPANTE:",
    participante
  );

  const numero = String(participante).split("@")[0];
  const jidOriginal = normalizarJidMensageiro(participante);
  const destinoPrivado = envio.destino === "grupo"
    ? jidOriginal
    : await resolverJidPrivadoMensageiro(sockGrupo, jidOriginal, { clienteId, sessaoId });

  if (!destinoPrivado || destinoPrivado === "status@broadcast" || destinoPrivado.endsWith("@newsletter") || destinoPrivado.endsWith("@g.us")) {
    continue;
  }

  const textoFinal = String(mensagem || "")
    .replaceAll("{numero}", numero)
    .replaceAll("{grupo}", grupoId)
    .replaceAll("{acao}", acao);

    // ANTI DUPLICAÇÃO
const chaveEvento =
  `${clienteId}:${perfilId}:${sessaoId}:${grupoId}:${participante}:${acao}`;

const agora = Date.now();
const ultimo =
  eventosMensageiroRecentes.get(chaveEvento) || 0;

if (agora - ultimo < 25 * 1000) {
  console.log("[MENSAGEIRO] Mensageiro ignorado duplicado:", {
    chaveEvento,
    segundosDesdeUltimo: Math.round((agora - ultimo) / 1000)
  });
  continue;
}

eventosMensageiroRecentes.set(
  chaveEvento,
  agora
);

      if (envio.destino === "grupo") {
        const mention = /^(?:\d+@s\.whatsapp\.net|[A-Za-z0-9_-]+@lid)$/.test(destinoPrivado) ? destinoPrivado : "";
        const prefixo = mention ? `@${mention.split("@")[0]} ` : "";
        const textoGrupo = prefixo + textoFinal;
        const mostrarImagem = imagem && envio.modoGrupo !== "texto";
        const payload = mostrarImagem
          ? { image: String(imagem).startsWith("data:image") ? Buffer.from(String(imagem).split(",")[1] || "", "base64") : { url: String(imagem) } }
          : { text: textoGrupo };
        if (mostrarImagem && envio.modoGrupo !== "imagem" && textoGrupo) payload.caption = textoGrupo;
        if (mention) payload.mentions = [mention];
        const enviada = await sockGrupo.sendMessage(grupoId, payload);
        if (envio.mensagemTemporaria === true) {
          agendarExclusaoMensagemTemporaria({ sock: sockGrupo, grupoId, mensagemKey: enviada?.key, segundos: envio.apagarAposSegundos });
        }
      } else if (imagem) {
  const imagemStr = String(imagem);

  if (imagemStr.startsWith("data:image")) {
    const base64 = imagemStr.split(",")[1];
    const buffer = Buffer.from(base64, "base64");

    logMensageiroJson("[MENSAGEIRO-ENVIO-TENTANDO]", {
      clienteId,
      sessaoId,
      jidOriginal,
      jidFinal: destinoPrivado,
      tipo: "imagem",
      conteudoPreview: textoFinal.slice(0, 120)
    });
    await sockGrupo.sendMessage(destinoPrivado, {
      image: buffer,
      caption: textoFinal
    });
  } else {
    logMensageiroJson("[MENSAGEIRO-ENVIO-TENTANDO]", {
      clienteId,
      sessaoId,
      jidOriginal,
      jidFinal: destinoPrivado,
      tipo: "imagem",
      conteudoPreview: textoFinal.slice(0, 120)
    });
    await sockGrupo.sendMessage(destinoPrivado, {
      image: { url: imagemStr },
      caption: textoFinal
    });
  }
} else {
  logMensageiroJson("[MENSAGEIRO-ENVIO-TENTANDO]", {
    clienteId,
    sessaoId,
    jidOriginal,
    jidFinal: destinoPrivado,
    tipo: "texto",
    conteudoPreview: textoFinal.slice(0, 120)
  });
  await sockGrupo.sendMessage(destinoPrivado, {
    text: textoFinal
  });
}

      try { registrarHistoricoAtendimento(clienteId, { tipo: acao === "add" ? "boas_vindas" : "despedida",
        origem:"grupo", grupo:grupoId, status:"enviado", resultado:"enviado" }); } catch {}
      logMensageiroJson("[MENSAGEIRO-ENVIADO]", {
        clienteId,
        sessaoId,
        grupoId,
        participante,
        jidOriginal,
        jidFinal: destinoPrivado,
        acao
      });
    }
  } catch (e) {
    console.log("[ERRO] [MENSAGEIRO] Erro no Mensageiro:", e.message);
  }
}

module.exports = {
  mensageiroAtivo,
  boasVindasAtivo,
  despedidaAtivo,
  grupoPermitido,
  obterMensagemBoasVindas,
  obterMensagemDespedida,
  normalizarTextoMensagem,
  encontrarRespostaRapida,
  encontrarGatilhoAtendimento,
  resolverJidPrivadoMensageiro,
  executarRespostaRapida,
  executarRespostaAtendimento,
  aplicarDelayAtendimento,
  agendarExclusaoMensagemTemporaria,

  tratarEventoGrupoMensageiro,
  tratarMensagemGrupoComando,
  tratarMensagemPrivadaAtendimento,

  getMensageiroCliente,
  setMensageiroCliente
};
