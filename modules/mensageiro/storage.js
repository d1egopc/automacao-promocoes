const fs = require("fs");
const crypto = require("crypto");
const { normalizarInteligencia } = require("./atendimento-local");
const INFRACOES_GERENTE_FILE = "mensageiro-gerente-infracoes.json";
const OPERACIONAL_GERENTE_FILE = "mensageiro-gerente-operacional.json";
const path = require("path");
const {
  getClienteJsonPath,
  readClienteJson,
  writeClienteJson,
  readGlobalJson,
  writeGlobalJson
} = require("../../utils/storage");

const DATA_DIR = process.env.DATA_DIR || "/data";
const MENSAGEIRO_FILE = path.join(DATA_DIR, "mensageiro.json");
const HISTORICO_ATENDIMENTO_MAX = 200;
const TIPOS_RESPOSTA_ATENDIMENTO = new Set(["texto", "imagemUrl", "videoUrl", "arquivoUrl", "link"]);
const ESCOPOS_ATENDIMENTO = new Set(["privado", "grupo", "ambos"]);
const MODOS_GATILHO_ATENDIMENTO = new Set(["todas", "qualquer"]);

let mensageiroPorCliente = {};

function garantirDiretorio(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
}

function clienteIdSeguro(clienteId) {
  return String(clienteId || "admin").replace(/[^a-zA-Z0-9_-]/g, "_");
}

function getDiretorioCliente(clienteId) {
  return path.join(DATA_DIR, "clientes", clienteIdSeguro(clienteId));
}

function getMensageiroConfigFile(clienteId) {
  return getClienteJsonPath(clienteId, "mensageiro-config.json");
}

function criarAtendimentoPadraoMensageiro() {
  return {
    ativo: false,
    delaySegundos: 2,
    escopo: "privado",
    respostasRapidas: []
  };
}

function normalizarConfigMensageiro(clienteId, config = {}) {
  const padrao = criarConfigPadraoMensageiro(clienteId);
  const atendimentoAtual =
    config.atendimento && typeof config.atendimento === "object"
      ? config.atendimento
      : {};
  const sessaoGruposId = String(
    config.sessaoGruposId ||
    config.sessaoWhatsappId ||
    config.sessaoId ||
    ""
  );

  const programacoes = Array.isArray(config.programacoes) ? config.programacoes.map(item => ({
    ...item,
    intervaloMinutos: Math.max(10, Number(item?.intervaloMinutos || 30) || 30),
    grupos: Array.isArray(item?.grupos) ? item.grupos : []
  })) : [];

  return {
    ...padrao,
    ...config,
    perfis: Array.isArray(config.perfis) ? config.perfis : [],
    programacoes,
    clienteId,
    sessaoId: sessaoGruposId,
    sessaoWhatsappId: sessaoGruposId,
    sessaoGruposId,
    atendimento: {
      ...criarAtendimentoPadraoMensageiro(),
      ...atendimentoAtual,
      escopo: "privado",
      respostasRapidas: Array.isArray(atendimentoAtual.respostasRapidas)
        ? atendimentoAtual.respostasRapidas
        : []
    }
  };
}

function carregarMensageiro() {
  try {
    mensageiroPorCliente = readGlobalJson("mensageiro.json", {});

    console.log(
      "✅ Mensageiro carregado:",
      Object.keys(mensageiroPorCliente).length
    );
  } catch (e) {
    console.log("[ERRO] [MENSAGEIRO] Erro ao carregar mensageiro:", e.message);
    mensageiroPorCliente = {};
  }
}

function salvarMensageiro() {
  try {
    writeGlobalJson("mensageiro.json", mensageiroPorCliente);
  } catch (e) {
    console.log("[ERRO] [MENSAGEIRO] Erro ao salvar mensageiro:", e.message);
  }
}

function criarConfigPadraoMensageiro(clienteId) {
  return {
    clienteId,
    ativo: false,

    sessaoId: "",
    sessaoWhatsappId: "",
    sessaoGruposId: "",

    boasVindasAtivo: false,
    despedidaAtivo: false,

    mensagemBoasVindas:
      "👋 Seja bem-vindo ao grupo!\n\nAproveite as ofertas e promoções.",
    mensagemDespedida:
      "😢 Obrigado por ter participado do grupo.\n\nVolte quando quiser!",

    imagemBoasVindas: "",
    imagemDespedida: "",

    grupos: [],
    comandos: [],
    programacoes: [],

    atendimento: criarAtendimentoPadraoMensageiro(),

    criadoEm: new Date().toISOString(),
    atualizadoEm: new Date().toISOString()
  };
}

function erroContratoMensageiro(code, message, extra = {}) {
  const erro = new Error(message || code);
  erro.code = code;
  erro.statusCode = 400;
  Object.assign(erro, extra);
  return erro;
}

function criarConfigAtendimentoPadrao(clienteId) {
  return {
    clienteId,
    atendimentoAtivo: false,
    sessaoId: "",
    sessaoAtendimentoId: "",
    escopo: "privado",
    cooldownMinutos: 10,
    gatilhos: [],
    historico: [],
    criadoEm: new Date().toISOString(),
    atualizadoEm: new Date().toISOString()
  };
}

function normalizarListaPalavras(lista = []) {
  if (!Array.isArray(lista)) return [];

  const vistas = new Set();
  return lista
    .map(item => String(item || "").trim())
    .filter(Boolean)
    .filter(item => {
      const chave = item.toLowerCase();
      if (vistas.has(chave)) return false;
      vistas.add(chave);
      return true;
    });
}

function normalizarRespostaAtendimento(resposta = {}, index = 0) {
  const tipo = TIPOS_RESPOSTA_ATENDIMENTO.has(resposta?.tipo)
    ? resposta.tipo
    : "texto";

  return {
    id: String(resposta?.id || `resposta_${Date.now()}_${index}`),
    tipo,
    conteudo: String(resposta?.conteudo || "").trim(),
    aguardarResposta: resposta?.aguardarResposta === true,
    palavrasEsperadas: normalizarListaPalavras(resposta?.palavrasEsperadas).slice(0,20),
    delaySegundos: Math.max(0, Math.min(60, Number(resposta?.delaySegundos || 0) || 0))
  };
}

function normalizarGatilhoAtendimento(gatilho = {}, index = 0) {
  const respostas = Array.isArray(gatilho?.respostas)
    ? gatilho.respostas
    : gatilho?.resposta
      ? [gatilho.resposta]
      : [];

  return {
    id: String(gatilho?.id || `gatilho_${Date.now()}_${index}`),
    categoria: ["atendimento", "faq", "fluxos"].includes(gatilho?.categoria)
      ? gatilho.categoria
      : "atendimento",
    ativo: gatilho?.ativo !== false,
    nome: String(gatilho?.nome || `Gatilho ${index + 1}`).trim(),
    modo: MODOS_GATILHO_ATENDIMENTO.has(gatilho?.modo) ? gatilho.modo : "todas",
    tipoCorrespondencia: String(
      gatilho?.tipoCorrespondencia ||
      gatilho?.correspondencia ||
      gatilho?.match ||
      "exato"
    ).toLowerCase(),
    palavrasObrigatorias: normalizarListaPalavras(gatilho?.palavrasObrigatorias),
    palavrasOpcionais: normalizarListaPalavras(gatilho?.palavrasOpcionais),
    respostas: respostas
      .map(normalizarRespostaAtendimento)
      .filter(resposta => resposta.conteudo)
  };
}

function normalizarHistoricoAtendimento(historico = []) {
  if (!Array.isArray(historico)) return [];

  return historico
    .slice(-HISTORICO_ATENDIMENTO_MAX)
    .map((evento, index) => ({
      id: String(evento?.id || `hist_${Date.now()}_${index}`),
      data: evento?.data || new Date().toISOString(),
      tipo: String(evento?.tipo || "atendimento"),
      perfilId: String(evento?.perfilId || ""),
      sessaoId: String(evento?.sessaoId || ""),
      direcao: String(evento?.direcao || ""),
      origem: String(evento?.origem || ""),
      contato: String(evento?.contato || evento?.jid || ""),
      grupo: String(evento?.grupo || ""),
      mensagemRecebida: String(evento?.mensagemRecebida || evento?.mensagem || "").slice(0, 500),
      resumo: String(evento?.resumo || "").slice(0,500),
      ...(evento?.resultado?{resultado:String(evento.resultado).slice(0,100)}:{}),
      ...(evento?.detalhe?{detalhe:String(evento.detalhe).slice(0,500)}:{}),
      ...(evento?.acao?{acao:String(evento.acao).slice(0,80)}:{}),
      ...(Number.isFinite(evento?.contador)?{contador:evento.contador}:{}),
      ...(Number.isFinite(evento?.limite)?{limite:evento.limite}:{}),
      gatilhoId: String(evento?.gatilhoId || ""),
      gatilhoNome: String(evento?.gatilhoNome || evento?.gatilhoAcionado || ""),
      respostaEnviada: Array.isArray(evento?.respostaEnviada)
        ? evento.respostaEnviada.map(item => String(item || "")).filter(Boolean)
        : String(evento?.respostaEnviada || "").trim()
          ? [String(evento.respostaEnviada)]
          : [],
      status: String(evento?.status || "registrado"),
      erro: String(evento?.erro || "")
    }));
}

function normalizarConfigAtendimentoCliente(clienteId, config = {}) {
  const padrao = criarConfigAtendimentoPadrao(clienteId);
  const raw = config && typeof config === "object" ? config : {};
  const nested = raw.atendimento && typeof raw.atendimento === "object" ? raw.atendimento : {};
  const fonte = Object.keys(nested).length ? nested : raw;
  const escopo = ESCOPOS_ATENDIMENTO.has(fonte.escopo) ? fonte.escopo : "privado";
  const podeUsarSessaoIdLegado = !raw.sessaoWhatsappId && !raw.sessaoGruposId && !raw.grupos && !raw.gruposIds;
  const sessaoId = String(
    fonte.sessaoAtendimentoId ||
    raw.sessaoAtendimentoId ||
    fonte.atendimentoSessaoId ||
    raw.atendimentoSessaoId ||
    fonte.sessionId ||
    fonte.whatsappSessionId ||
    (podeUsarSessaoIdLegado ? (fonte.sessaoId || raw.sessaoId || "") : "")
  );

  return {
    ...padrao,
    ...fonte,
    inteligencia: normalizarInteligencia(fonte.inteligencia),
    humano: { inatividadeMinutos: Math.max(0,Math.min(1440,Number(fonte.humano?.inatividadeMinutos ?? 60)||0)) },
    clienteId,
    atendimentoAtivo: fonte.atendimentoAtivo === true || fonte.ativo === true || raw.atendimentoAtivo === true,
    sessaoId,
    sessaoAtendimentoId: sessaoId,
    escopo,
    cooldownMinutos: Math.max(1, Math.min(120, Number(fonte.cooldownMinutos || raw.cooldownMinutos || 10) || 10)),
    gatilhos: Array.isArray(fonte.gatilhos)
      ? fonte.gatilhos
        .map(normalizarGatilhoAtendimento)
        .filter(gatilho => gatilho.palavrasObrigatorias.length && gatilho.respostas.length)
      : [],
    historico: normalizarHistoricoAtendimento(fonte.historico || raw.historico),
    atualizadoEm: fonte.atualizadoEm || raw.atualizadoEm || new Date().toISOString()
  };
}

function getAtendimentoConfigCliente(clienteId) {
  let config = criarConfigAtendimentoPadrao(clienteId);

  try {
    config = readClienteJson(clienteId, "mensageiro-config.json", config);
  } catch (e) {
    console.log("[ERRO] [MENSAGEIRO] Erro ao ler atendimento:", e.message);
  }

  return normalizarConfigAtendimentoCliente(clienteId, config);
}

function perfilAtendimentoCliente(clienteId, perfilId) {
  const id = String(perfilId || "").trim();
  const perfil = (getMensageiroCliente(clienteId)?.perfis || [])
    .find(item => item?.id === id && !item?.removidoEm);
  if (!perfil) throw erroContratoMensageiro("perfil_invalido", "Perfil nao pertence ao workspace.");
  return perfil;
}

function normalizarRespostaRapidaPerfil(item = {}, index = 0) {
  const raw = item && typeof item === "object" ? item : {};
  const resposta = raw.resposta && typeof raw.resposta === "object" ? raw.resposta : {};
  return {
    id: String(raw.id || `resposta_${index}`),
    nome: String(raw.nome || "").slice(0, 100),
    ativo: raw.ativo !== false,
    gatilhos: normalizarListaPalavras(raw.gatilhos),
    tipoCorrespondencia: String(raw.tipoCorrespondencia || "contem"),
    resposta: {
      tipo: String(resposta.tipo || "texto"),
      conteudo: String(resposta.conteudo || ""),
      nome: String(resposta.nome || "")
    }
  };
}

function normalizarAtendimentoPerfil(perfil, dados = {}) {
  const raw = dados && typeof dados === "object" ? dados : {};
  return {
    perfilId: perfil.id,
    configurado: raw.configurado === true,
    ativo: raw.ativo === true,
    faqAtivo: raw.faqAtivo === true,
    fluxosAtivo: raw.fluxosAtivo === true,
    respostasRapidasAtivo: raw.respostasRapidasAtivo === true,
    inteligencia: normalizarInteligencia(raw.inteligencia),
    humano: { inatividadeMinutos: Math.max(0,Math.min(1440,Number(raw.humano?.inatividadeMinutos ?? 60)||0)) },
    sessaoId: String(raw.sessaoIndependente === true ? raw.sessaoAtendimentoId || raw.sessaoId || "" : perfil.sessaoId || ""),
    sessaoAtendimentoId: String(raw.sessaoIndependente === true ? raw.sessaoAtendimentoId || raw.sessaoId || "" : perfil.sessaoId || ""),
    sessaoIndependente: raw.sessaoIndependente === true,
    escopo: "privado",
    delaySegundos: Math.max(0, Math.min(60, Number(raw.delaySegundos ?? 2) || 0)),
    cooldownMinutos: Math.max(1, Math.min(120, Number(raw.cooldownMinutos ?? 10) || 10)),
    gatilhos: Array.isArray(raw.gatilhos)
      ? raw.gatilhos.map(normalizarGatilhoAtendimento)
        .filter(item => item.palavrasObrigatorias.length && item.respostas.length)
      : [],
    respostasRapidas: Array.isArray(raw.respostasRapidas)
      ? raw.respostasRapidas.map(normalizarRespostaRapidaPerfil)
        .filter(item => item.gatilhos.length && item.resposta.conteudo)
      : []
  };
}

function getAtendimentoConfigPerfilCliente(clienteId, perfilId) {
  const perfil = perfilAtendimentoCliente(clienteId, perfilId);
  const arquivo = readClienteJson(clienteId, "mensageiro-config.json", {});
  const porPerfil = arquivo?.atendimentosPorPerfil && typeof arquivo.atendimentosPorPerfil === "object"
    ? arquivo.atendimentosPorPerfil
    : {};
  return normalizarAtendimentoPerfil(perfil, porPerfil[perfil.id]);
}

function lerArquivoAtendimentoClienteEstrito(clienteId) {
  try {
    const arquivo = JSON.parse(fs.readFileSync(getMensageiroConfigFile(clienteId), "utf8"));
    if (!arquivo || typeof arquivo !== "object" || Array.isArray(arquivo)) throw new Error("formato_invalido");
    return arquivo;
  } catch (erro) {
    if (erro?.code === "ENOENT") return {};
    throw erroContratoMensageiro("atendimento_indisponivel", "Consulta de atendimento indisponivel.");
  }
}

function listarAtendimentosPerfilCliente(clienteId, sessaoId, { estrito = false } = {}) {
  const perfis = (getMensageiroCliente(clienteId).perfis || []).filter(perfil =>
    perfil?.ativo !== false && !perfil?.removidoEm
  );
  if (!perfis.length) return [];
  const arquivo = estrito
    ? lerArquivoAtendimentoClienteEstrito(clienteId)
    : readClienteJson(clienteId, "mensageiro-config.json", {});
  if (estrito && arquivo.atendimentosPorPerfil !== undefined &&
      (!arquivo.atendimentosPorPerfil || typeof arquivo.atendimentosPorPerfil !== "object" ||
        Array.isArray(arquivo.atendimentosPorPerfil))) {
    throw erroContratoMensageiro("atendimento_indisponivel", "Consulta de atendimento indisponivel.");
  }
  const porPerfil = arquivo?.atendimentosPorPerfil && typeof arquivo.atendimentosPorPerfil === "object"
    ? arquivo.atendimentosPorPerfil
    : {};
  return perfis.map(perfil => ({
    perfil,
    atendimento: normalizarAtendimentoPerfil(perfil, porPerfil[perfil.id])
  })).filter(item => item.atendimento.sessaoId === sessaoId);
}

function setAtendimentoConfigPerfilCliente(clienteId, perfilId, dados = {}) {
  const perfil = perfilAtendimentoCliente(clienteId, perfilId);
  const arquivo = readClienteJson(clienteId, "mensageiro-config.json", {});
  const porPerfil = arquivo?.atendimentosPorPerfil && typeof arquivo.atendimentosPorPerfil === "object"
    ? arquivo.atendimentosPorPerfil
    : {};
  const atual = normalizarAtendimentoPerfil(perfil, porPerfil[perfil.id]);
  const escolha = String(dados?.sessaoAtendimentoId ?? dados?.sessaoId ?? atual.sessaoAtendimentoId ?? perfil.sessaoId ?? "");
  const atualizado = normalizarAtendimentoPerfil(perfil, {
    ...atual,
    ...(dados && typeof dados === "object" ? dados : {}),
    sessaoId: escolha, sessaoAtendimentoId: escolha,
    sessaoIndependente: Boolean(escolha && escolha !== perfil.sessaoId),
    configurado: true
  });
  writeClienteJson(clienteId, "mensageiro-config.json", {
    ...arquivo,
    atendimentosPorPerfil: { ...porPerfil, [perfil.id]: atualizado }
  });
  return atualizado;
}

function normalizarContatoVinculado(valor = "") {
  const contatoId = String(valor || "").trim();
  if (!/^\d{5,20}@(s\.whatsapp\.net|lid)$/.test(contatoId)) {
    throw erroContratoMensageiro("contato_invalido", "Informe um contato WhatsApp valido.");
  }
  return contatoId;
}

function listarVinculosContatoPerfilCliente(clienteId, sessaoId = "", { incluirInvalidos = false } = {}) {
  const arquivo = incluirInvalidos
    ? lerArquivoAtendimentoClienteEstrito(clienteId)
    : readClienteJson(clienteId, "mensageiro-config.json", {});
  if (incluirInvalidos && arquivo.vinculosContatoPerfil !== undefined &&
      !Array.isArray(arquivo.vinculosContatoPerfil)) {
    throw erroContratoMensageiro("vinculos_indisponiveis", "Consulta de vinculos indisponivel.");
  }
  const lista = Array.isArray(arquivo?.vinculosContatoPerfil) ? arquivo.vinculosContatoPerfil : [];
  const perfis = getMensageiroCliente(clienteId).perfis || [];
  return lista
    .filter(item => item && item.sessaoId === sessaoId &&
      (incluirInvalidos || perfis.some(perfil =>
        perfil.id === item.perfilId && !perfil.removidoEm &&
        normalizarAtendimentoPerfil(perfil, arquivo.atendimentosPorPerfil?.[perfil.id]).sessaoId === sessaoId)) &&
      /^\d{5,20}@(s\.whatsapp\.net|lid)$/.test(item.contatoId || ""))
    .map(item => ({ sessaoId: item.sessaoId, contatoId: item.contatoId, perfilId: item.perfilId }));
}

function salvarVinculoContatoPerfilCliente(clienteId, perfilId, contato) {
  const perfil = perfilAtendimentoCliente(clienteId, perfilId);
  const sessaoId = getAtendimentoConfigPerfilCliente(clienteId, perfilId).sessaoId;
  if (!sessaoId) throw erroContratoMensageiro("sessao_invalida", "Perfil sem sessao WhatsApp.");
  const contatoId = normalizarContatoVinculado(contato);
  const arquivo = readClienteJson(clienteId, "mensageiro-config.json", {});
  const anteriores = Array.isArray(arquivo?.vinculosContatoPerfil) ? arquivo.vinculosContatoPerfil : [];
  const vinculo = { sessaoId, contatoId, perfilId: perfil.id };
  writeClienteJson(clienteId, "mensageiro-config.json", {
    ...arquivo,
    vinculosContatoPerfil: [
      ...anteriores.filter(item => item?.sessaoId !== sessaoId || item?.contatoId !== contatoId),
      vinculo
    ]
  });
  return vinculo;
}

function removerVinculoContatoPerfilCliente(clienteId, perfilId, contato) {
  const perfil = perfilAtendimentoCliente(clienteId, perfilId);
  const sessaoId = getAtendimentoConfigPerfilCliente(clienteId, perfilId).sessaoId;
  const contatoId = normalizarContatoVinculado(contato);
  const arquivo = readClienteJson(clienteId, "mensageiro-config.json", {});
  const anteriores = Array.isArray(arquivo?.vinculosContatoPerfil) ? arquivo.vinculosContatoPerfil : [];
  const existe = anteriores.some(item => item?.sessaoId === sessaoId &&
    item?.contatoId === contatoId && item?.perfilId === perfil.id);
  if (!existe) return false;
  writeClienteJson(clienteId, "mensageiro-config.json", {
    ...arquivo,
    vinculosContatoPerfil: anteriores.filter(item =>
      item?.sessaoId !== sessaoId || item?.contatoId !== contatoId)
  });
  return true;
}

function setAtendimentoConfigCliente(clienteId, dados = {}) {
  const arquivoAtual = readClienteJson(clienteId, "mensageiro-config.json", criarConfigPadraoMensageiro(clienteId));
  const atual = normalizarConfigAtendimentoCliente(clienteId, arquivoAtual);
  const payload = dados && typeof dados === "object" ? dados : {};
  const atualizado = normalizarConfigAtendimentoCliente(clienteId, {
    ...atual,
    ...payload,
    historico: payload.historico === undefined ? atual.historico : payload.historico,
    atualizadoEm: new Date().toISOString()
  });

  try {
    writeClienteJson(clienteId, "mensageiro-config.json", {
      ...arquivoAtual,
      atendimento: {
        ...(arquivoAtual.atendimento && typeof arquivoAtual.atendimento === "object" ? arquivoAtual.atendimento : {}),
        ...atualizado,
        sessaoId: atualizado.sessaoAtendimentoId,
        sessaoAtendimentoId: atualizado.sessaoAtendimentoId
      },
      atendimentoAtivo: atualizado.atendimentoAtivo,
      sessaoAtendimentoId: atualizado.sessaoAtendimentoId,
      atualizadoEm: new Date().toISOString()
    });
  } catch (e) {
    console.log("[ERRO] [MENSAGEIRO] Erro ao persistir atendimento:", e.message);
  }

  return atualizado;
}

function registrarHistoricoAtendimento(clienteId, evento = {}) {
  const atual = getAtendimentoConfigCliente(clienteId);
  if (evento.id && atual.historico.some(item => item.id === evento.id)) return atual;
  return setAtendimentoConfigCliente(clienteId, {
    historico: [
      ...atual.historico,
      {
        id: evento.id || `hist_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        data: evento.data || new Date().toISOString(),
        ...evento
      }
    ].slice(-HISTORICO_ATENDIMENTO_MAX)
  });
}

// Conversation state belongs to the original Mensageiro, in its existing
// workspace config. This function never starts a worker or handles credits.
function arquivoCompatibilidadeAtendimento(arquivo) {
  const value=arquivo || process.env.MENSAGEIRO_V3_STATE_PATH || path.join(process.env.MENSAGEIRO_V3_DATA_DIR || path.join(DATA_DIR,"mensageiro-v3"),"state.json");
  if(!path.isAbsolute(value))throw erroContratoMensageiro("conversas_indisponiveis","Consulta de conversas indisponivel.");
  return value;
}
function lerEstadoCompatibilidadeAtendimento(arquivo,estado) {
  if(estado && typeof estado==="object")return estado;
  try { return JSON.parse(fs.readFileSync(arquivoCompatibilidadeAtendimento(arquivo),"utf8")); }
  catch(e){if(e.code==="ENOENT")return {};throw erroContratoMensageiro("conversas_indisponiveis","Consulta de conversas indisponivel.");}
}
function lerConversasOriginais(clienteId,arquivo,arquivoLegado,estadoLegado) {
  if(Object.hasOwn(arquivo,"conversasAtendimento")){
    if(!arquivo.conversasAtendimento || typeof arquivo.conversasAtendimento!=="object" || Array.isArray(arquivo.conversasAtendimento))
      throw erroContratoMensageiro("conversas_indisponiveis","Consulta de conversas indisponivel.");
    return arquivo.conversasAtendimento;
  }
  // Preserve existing pauses, context and replay IDs, without touching the
  // shared financial journal. Read-only until the first original mutation.
  const rows=lerEstadoCompatibilidadeAtendimento(arquivoLegado,estadoLegado).workspaces?.[clienteId]?.messengerRuntime || {};
  return Object.fromEntries(Object.entries(rows).filter(([,row])=>row?.original===true).map(([key,row])=>[key,JSON.parse(JSON.stringify(row))]));
}
const idsAutomaticosAtendimento = new Map();
function registrarMensagemAutomaticaAtendimento({workspaceId,sessionId,messageId}={}) {
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(workspaceId||"") || !sessionId || !/^[A-Za-z0-9_-]{8,100}$/.test(messageId||""))return;
  const now=Date.now();
  if(idsAutomaticosAtendimento.size>=20000){for(const [key,at] of idsAutomaticosAtendimento)if(now-at>86400000)idsAutomaticosAtendimento.delete(key);}
  if(idsAutomaticosAtendimento.size>=20000)idsAutomaticosAtendimento.delete(idsAutomaticosAtendimento.keys().next().value);
  idsAutomaticosAtendimento.set(JSON.stringify([workspaceId,sessionId,messageId]),now);
}
async function mensagemAutomaticaAtendimento({workspaceId,sessaoId,sessionId,messageId,arquivoLegado,estadoLegado}={}) {
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(workspaceId||"") || !messageId)throw erroContratoMensageiro("scope_invalid","Escopo invalido.");
  const at=idsAutomaticosAtendimento.get(JSON.stringify([workspaceId,sessionId||sessaoId,messageId]));
  if(at && Date.now()-at<=86400000)return true;
  // Existing financial IDs loaded at boot + factual IDs marked immediately
  // before transport. Never reload the large shared journal on ingress.
  const journal=lerEstadoCompatibilidadeAtendimento(arquivoLegado,estadoLegado).workspaces?.[workspaceId]?.claims || {};
  return Object.values(journal).some(c=>c.card==="v4_outbound"&&c.sessionId===(sessionId||sessaoId)&&c.messageId===messageId);
}
async function controlarConversaAtendimento(a={}) {
  const w=a.workspaceId;
  const fail=code=>{throw erroContratoMensageiro(code,"Controle de conversa indisponivel.");};
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(w||""))fail("scope_invalid");
  const config=mensageiroPorCliente[w],profiles=Array.isArray(config?.perfis)?config.perfis:[];
  const p=profiles.find(p=>p?.id===a.profileId&&!p.removidoEm),virtual=a.profileId==="__legacy__"&&!profiles.length;
  if(!config||!a.sessionId||(!p&&!virtual))fail("scope_invalid");
  const arquivo=lerArquivoAtendimentoClienteEstrito(w);
  const pv=virtual?arquivo.atendimento||arquivo:arquivo.atendimentosPorPerfil?.[p.id];
  const session=virtual?pv?.sessaoAtendimentoId||pv?.sessaoId||config.sessaoId:
    pv?.sessaoIndependente===true?pv.sessaoAtendimentoId||pv.sessaoId:p.sessaoId;
  if(!pv&&p&&a.action==="list"&&p.sessaoId===a.sessionId)return [];
  if(!pv||session!==a.sessionId||!["list","get","check","begin","human","finish"].includes(a.action))fail("scope_invalid");
  const rows=lerConversasOriginais(w,arquivo,a.arquivoLegado,a.estadoLegado),now=Date.now();
  const scope=row=>row?.original===true&&row.profileId===a.profileId&&row.sessionId===a.sessionId;
  const paused=row=>row?.humanPaused===true&&(!row.humanUntil||row.humanUntil>now);
  if(a.action==="list")return Object.values(rows).filter(scope).sort((x,y)=>y.at-x.at).slice(0,100)
    .map(row=>({contactId:row.contactId,sourceJid:row.sourceJid,humanPaused:paused(row),humanUntil:row.humanUntil||0,at:row.at}));
  if(!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(a.contactId||""))fail("contato_invalido");
  const key=Object.keys(rows).find(key=>scope(rows[key])&&(rows[key].contactId===a.contactId||rows[key].sourceJid===a.groupId)) ||
    crypto.createHash("sha256").update(JSON.stringify(["original",w,a.profileId,a.sessionId,a.contactId])).digest("hex");
  const row=rows[key];
  if(a.action==="get")return row||{};
  if(a.action==="check")return {allowed:!paused(row)&&(!a.turn||row?.turn===a.turn),turn:row?.turn||0};
  if(a.action!=="human"){
    const c=a.originalContext;
    if(!c||c.card!=="attendance" || (virtual?c.virtual!==true||config.ativo!==true:p.ativo!==true||pv.configurado!==true) ||
        ![pv.ativo,pv.atendimentoAtivo,pv.faqAtivo,pv.fluxosAtivo,pv.respostasRapidasAtivo].some(x=>x===true) ||
        !/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(a.groupId||"") ||
        a.groupId.endsWith("@lid")&&c.sourceJid!==a.groupId)fail("scope_invalid");
  }
  // No await between read and atomic write: all original mutations stay on the
  // one existing backend owner; financial workers never write this config.
  for(const [id,item] of Object.entries(rows))if(item.original===true&&now-(item.at||0)>86400000&&!paused(item))delete rows[id];
  if(Object.keys(rows).length>=1000&&!rows[key])fail("runtime_limit");
  const item=rows[key] ||= {original:true,profileId:a.profileId,sessionId:a.sessionId,contactId:a.contactId,sourceJid:a.groupId,turn:0,at:now,seen:[]};
  if(!scope(item))fail("scope_invalid");let resumed=false;
  if(a.action==="begin"){
    if(!/^[A-Za-z0-9_-]{1,120}$/.test(a.messageId||""))fail("scope_invalid");
    const id=crypto.createHash("sha256").update(a.messageId).digest("hex");
    if(item.seen.includes(id))return {...item,duplicate:true};
    if(now-(item.at||0)>30*60000&&!paused(item)){item.assunto="";item.produtoId="";item.flow=null;item.pendencia=null;}
    if(item.humanPaused&&item.humanUntil&&item.humanUntil<=now){item.humanPaused=false;item.humanUntil=0;resumed=true;}
    item.seen=[...item.seen,id].slice(-64);item.turn++;
    if(paused(item)&&item.humanUntil&&item.resumeMinutes>0)item.humanUntil=now+item.resumeMinutes*60000;
  }else if(a.action==="human"){
    item.turn++;item.flow=null;item.pendencia=null;item.humanPaused=a.paused===true;item.resumeMinutes=Math.max(0,Math.min(1440,Number(a.minutes)||0));
    item.humanUntil=item.humanPaused&&item.resumeMinutes?now+item.resumeMinutes*60000:0;
  }else{
    if(paused(item)||item.turn!==a.turn)return {allowed:false};
    const patch=a.patch||{};
    for(const k of ["assunto","produtoId","lastResponseHash","recentLocalInputs","lastResponseAt","flow","pendencia"])if(Object.hasOwn(patch,k))item[k]=patch[k];
    if(patch.humanPaused===true){item.humanPaused=true;item.resumeMinutes=Math.max(0,Math.min(1440,Number(a.minutes)||0));item.humanUntil=item.resumeMinutes?now+item.resumeMinutes*60000:0;item.flow=null;}
  }
  item.at=now;writeClienteJson(w,"mensageiro-config.json",{...arquivo,conversasAtendimento:rows});
  return {...item,allowed:!paused(item),resumed};
}

function referenciaGerenteId(valor = "", prefixo = "id") {
  const texto = String(valor || "").trim();
  if (!texto) return "";
  const hash = crypto.createHash("sha256").update(texto).digest("hex").slice(0, 16);
  return `${prefixo}_${hash}`;
}

function referenciaGrupoGerente(grupoId = "") {
  return referenciaGerenteId(grupoId, "grupo");
}

function resolverPerfilMensageiro({ clienteId, sessaoId, grupoId, modulo, config } = {}) {
  const base = config || getMensageiroCliente(clienteId);
  const perfis = Array.isArray(base.perfis) ? base.perfis : [];
  const elegiveis = perfis.filter(perfil => {
    if (!perfil?.id || perfil.ativo !== true || perfil.removidoEm || perfil.sessaoId !== sessaoId) return false;
    const item = perfil.modulos?.[modulo];
    if (item?.ativo !== true) return false;
    const grupos = item.gruposConfigurados === true ? item.grupos : perfil.grupos;
    return Array.isArray(grupos) && grupos.includes(grupoId);
  });
  if (elegiveis.length !== 1) return { ok:false, codigo:elegiveis.length ? "grupo_duplicado_em_perfis" : "perfil_nao_encontrado" };
  const perfil = elegiveis[0];
  return { ok:true, legado:false, perfil, perfilId:perfil.id, perfilNome:perfil.nome, codigo:"perfil_resolvido" };
}

function criarChaveInfracaoGerente({
  clienteId = "",
  perfilId = "",
  sessaoId = "",
  grupoId = "",
  participante = "",
  regraId = ""
} = {}) {
  return [
    clienteIdSeguro(clienteId),
    String(perfilId || ""),
    String(sessaoId || ""),
    String(grupoId || ""),
    String(participante || ""),
    String(regraId || "")
  ].join(":");
}

function normalizarInfracaoGerente(infracao = {}, index = 0) {
  const raw = infracao && typeof infracao === "object" ? infracao : {};
  const clienteId = String(raw.clienteId || "");
  const perfilId = String(raw.perfilId || "");
  const sessaoId = String(raw.sessaoId || "");
  const grupoId = String(raw.grupoId || "");
  const participante = String(raw.participante || "");
  const regraId = String(raw.regraId || "");

  return {
    id: String(raw.id || criarChaveInfracaoGerente({ clienteId, perfilId, sessaoId, grupoId, participante, regraId }) || `infracao_${index}`),
    clienteId,
    perfilId,
    perfilNome: String(raw.perfilNome || ""),
    sessaoId,
    grupoId,
    grupoNome: String(raw.grupoNome || ""),
    participante,
    participanteNome: String(raw.participanteNome || ""),
    regraId,
    regraNome: String(raw.regraNome || ""),
    tipoRegra: String(raw.tipoRegra || ""),
    contador: Math.max(0, Number(raw.contador || 0) || 0),
    primeiraInfracaoEm: raw.primeiraInfracaoEm ? String(raw.primeiraInfracaoEm) : "",
    ultimaInfracaoEm: raw.ultimaInfracaoEm ? String(raw.ultimaInfracaoEm) : "",
    ultimoMotivo: String(raw.ultimoMotivo || ""),
    ultimaMensagemId: String(raw.ultimaMensagemId || ""),
    ...(Array.isArray(raw.eventosContados)?{eventosContados:raw.eventosContados.filter(id=>/^[a-f0-9]{64}$/.test(id)).slice(0,256)}:{}),
    status: String(raw.status || "ativa"),
    removidoEm: raw.removidoEm ? String(raw.removidoEm) : "",
    resetEm: raw.resetEm ? String(raw.resetEm) : ""
  };
}

function lerArquivoInfracoesGerente(clienteId) {
  const dados = readClienteJson(clienteId, INFRACOES_GERENTE_FILE, { versao: 1, infracoes: [] });
  const infracoes = Array.isArray(dados.infracoes) ? dados.infracoes : [];
  return {
    versao: 1,
    infracoes: infracoes.map(normalizarInfracaoGerente)
  };
}

function salvarArquivoInfracoesGerente(clienteId, dados = {}) {
  const payload = {
    versao: 1,
    infracoes: Array.isArray(dados.infracoes)
      ? dados.infracoes.map(normalizarInfracaoGerente)
      : []
  };
  writeClienteJson(clienteId, INFRACOES_GERENTE_FILE, payload);
  return payload;
}

function listarInfracoesGerenteCliente(clienteId, filtro = {}) {
  const dados = lerArquivoInfracoesGerente(clienteId);
  return dados.infracoes.filter(infracao => {
    if (filtro.perfilId && infracao.perfilId !== filtro.perfilId) return false;
    if (filtro.grupoId && infracao.grupoId !== filtro.grupoId) return false;
    if (filtro.participante && infracao.participante !== filtro.participante) return false;
    if (filtro.regraId && infracao.regraId !== filtro.regraId) return false;
    return true;
  });
}

function registrarInfracaoGerente(clienteId, evento = {}, opcoes = {}) {
  const agora = new Date().toISOString();
  const resetDias = Math.max(1, Number(opcoes.resetInfracoesDias || 30) || 30);
  let chave = criarChaveInfracaoGerente({ clienteId, ...evento });
  const dados = lerArquivoInfracoesGerente(clienteId);
  if(opcoes.deduplicarEvento===true && Array.isArray(opcoes.participantesEquivalentes)){
    const aliases=opcoes.participantesEquivalentes;
    const encontrados=dados.infracoes.filter(i=>i.clienteId===clienteId && i.perfilId===String(evento.perfilId||"") &&
      i.sessaoId===String(evento.sessaoId||"") && i.grupoId===String(evento.grupoId||"") && i.regraId===String(evento.regraId||"") && aliases.includes(i.participante));
    if(encontrados.length>1)throw erroContratoMensageiro("infracao_identidade_ambigua","Contagem com identidade ambigua.");
    if(encontrados.length===1)chave=encontrados[0].id;
  }
  const infracoes = dados.infracoes.filter(item => item.id !== chave);
  const existente = dados.infracoes.find(item => item.id === chave);
  const expirada = existente?.ultimaInfracaoEm
    ? Date.now() - new Date(existente.ultimaInfracaoEm).getTime() > resetDias * 24 * 60 * 60 * 1000
    : false;
  const base = expirada ? null : existente;
  let eventosContados=base?.eventosContados || (base?.ultimaMensagemId?[crypto.createHash("sha256").update(base.ultimaMensagemId).digest("hex")]:[]);
  if(opcoes.deduplicarEvento===true){
    if(!evento.ultimaMensagemId)throw erroContratoMensageiro("evento_invalido","Evento sem identidade.");
    const id=crypto.createHash("sha256").update(String(evento.ultimaMensagemId)).digest("hex");
    if(eventosContados.includes(id))return {...base,duplicada:true};
    if(eventosContados.length>=256)throw erroContratoMensageiro("eventos_limite","Registro de eventos atingiu o limite seguro.");
    eventosContados=[...eventosContados,id];
  }
  const contador = Math.max(0, Number(base?.contador || 0) || 0) + 1;
  const atualizada = normalizarInfracaoGerente({
    ...(base || {}),
    ...evento,
    id: chave,
    clienteId,
    contador,
    ...(opcoes.deduplicarEvento===true?{eventosContados}:{}),
    primeiraInfracaoEm: base?.primeiraInfracaoEm || agora,
    ultimaInfracaoEm: agora,
    status: evento.status || "ativa",
    removidoEm: evento.removidoEm || base?.removidoEm || "",
    resetEm: expirada ? agora : base?.resetEm || ""
  });

  salvarArquivoInfracoesGerente(clienteId, {
    infracoes: [...infracoes, atualizada]
  });

  return atualizada;
}

function zerarInfracaoGerenteCliente(clienteId, filtro = {}) {
  const dados = lerArquivoInfracoesGerente(clienteId);
  const agora = new Date().toISOString();
  let alterou = false;
  const infracoes = dados.infracoes.map(infracao => {
    const corresponde =
      (!filtro.id || infracao.id === filtro.id) &&
      (!filtro.perfilId || infracao.perfilId === filtro.perfilId) &&
      (!filtro.grupoId || infracao.grupoId === filtro.grupoId) &&
      (!filtro.participante || infracao.participante === filtro.participante) &&
      (!filtro.regraId || infracao.regraId === filtro.regraId);
    if (!corresponde) return infracao;
    alterou = true;
    return normalizarInfracaoGerente({
      ...infracao,
      contador: 0,
      status: "zerada",
      resetEm: agora
    });
  });

  if (alterou) salvarArquivoInfracoesGerente(clienteId, { infracoes });
  return listarInfracoesGerenteCliente(clienteId, filtro);
}

function atualizarInfracaoGerenteCliente(clienteId, filtro = {}, patch = {}) {
  const dados = lerArquivoInfracoesGerente(clienteId);
  let alterou = false;
  const infracoes = dados.infracoes.map(infracao => {
    const corresponde =
      (!filtro.id || infracao.id === filtro.id) &&
      (!filtro.perfilId || infracao.perfilId === filtro.perfilId) &&
      (!filtro.grupoId || infracao.grupoId === filtro.grupoId) &&
      (!filtro.participante || infracao.participante === filtro.participante) &&
      (!filtro.regraId || infracao.regraId === filtro.regraId);
    if (!corresponde) return infracao;
    alterou = true;
    return normalizarInfracaoGerente({
      ...infracao,
      ...patch
    });
  });

  if (alterou) salvarArquivoInfracoesGerente(clienteId, { infracoes });
  return listarInfracoesGerenteCliente(clienteId, filtro);
}

function normalizarMotivoOperacionalGerente(motivo = {}, index = 0) {
  const raw = motivo && typeof motivo === "object" ? motivo : {};
  const perfilId = String(raw.perfilId || "");
  const sessaoId = String(raw.sessaoId || "");
  const grupoId = String(raw.grupoId || "");
  const codigo = String(raw.codigo || "indefinido").replace(/[^a-z0-9_:-]/gi, "_").slice(0, 80);
  const timestamp = raw.timestamp ? String(raw.timestamp) : new Date().toISOString();
  const id = String(raw.id || [
    perfilId || "sem_perfil",
    sessaoId || "sem_sessao",
    grupoId || "sem_grupo"
  ].join(":") || `motivo_${index}`);

  return {
    id,
    clienteId: clienteIdSeguro(raw.clienteId || ""),
    perfilId,
    sessaoId,
    grupoId,
    codigo,
    timestamp
  };
}

function lerArquivoOperacionalGerente(clienteId) {
  const dados = readClienteJson(clienteId, OPERACIONAL_GERENTE_FILE, { versao: 1, motivos: [] });
  const motivos = Array.isArray(dados.motivos) ? dados.motivos : [];
  return {
    versao: 1,
    motivos: motivos.map(normalizarMotivoOperacionalGerente)
  };
}

function salvarArquivoOperacionalGerente(clienteId, dados = {}) {
  const motivos = Array.isArray(dados.motivos)
    ? dados.motivos.map(normalizarMotivoOperacionalGerente).slice(-300)
    : [];
  const payload = { versao: 1, motivos };
  writeClienteJson(clienteId, OPERACIONAL_GERENTE_FILE, payload);
  return payload;
}

function listarUltimosMotivosGerenteCliente(clienteId, filtro = {}) {
  const dados = lerArquivoOperacionalGerente(clienteId);
  return dados.motivos.filter(motivo => {
    if (filtro.perfilId && motivo.perfilId !== filtro.perfilId) return false;
    if (filtro.sessaoId && motivo.sessaoId !== filtro.sessaoId) return false;
    if (filtro.grupoId && motivo.grupoId !== filtro.grupoId) return false;
    return true;
  });
}

function registrarUltimoMotivoGerente(clienteId, evento = {}) {
  const perfilId = String(evento.perfilId || "");
  const sessaoId = String(evento.sessaoId || "");
  const grupoId = referenciaGrupoGerente(evento.grupoId || evento.grupoRef || "");
  const motivo = normalizarMotivoOperacionalGerente({
    clienteId,
    perfilId,
    sessaoId,
    grupoId,
    codigo: evento.codigo,
    timestamp: new Date().toISOString()
  });
  const dados = lerArquivoOperacionalGerente(clienteId);
  const motivos = dados.motivos.filter(item => item.id !== motivo.id);
  salvarArquivoOperacionalGerente(clienteId, { motivos: [...motivos, motivo] });
  return motivo;
}

function getMensageiroCliente(clienteId) {
  if (!mensageiroPorCliente[clienteId]) {
    mensageiroPorCliente[clienteId] =
      criarConfigPadraoMensageiro(clienteId);

    salvarMensageiro();
  }

  const normalizado = normalizarConfigMensageiro(
    clienteId,
    mensageiroPorCliente[clienteId]
  );

  const mudou = JSON.stringify(normalizado) !== JSON.stringify(mensageiroPorCliente[clienteId]);
  mensageiroPorCliente[clienteId] = normalizado;

  if (mudou) salvarMensageiro();

  return mensageiroPorCliente[clienteId];
}

function setMensageiroCliente(clienteId, dados = {}) {
  const atual = getMensageiroCliente(clienteId);

  mensageiroPorCliente[clienteId] = normalizarConfigMensageiro(clienteId, {
    ...atual,
    ...dados,
    clienteId,
    atualizadoEm: new Date().toISOString()
  });

  salvarMensageiro();

  return mensageiroPorCliente[clienteId];
}

function listarClientesMensageiro() {
  return Object.keys(mensageiroPorCliente || {});
}

module.exports = {
  controlarConversaAtendimento,
  mensagemAutomaticaAtendimento,
  registrarMensagemAutomaticaAtendimento,
  carregarMensageiro,
  salvarMensageiro,
  getMensageiroCliente,
  setMensageiroCliente,
  listarClientesMensageiro,
  getAtendimentoConfigCliente,
  setAtendimentoConfigCliente,
  getAtendimentoConfigPerfilCliente,
  listarAtendimentosPerfilCliente,
  setAtendimentoConfigPerfilCliente,
  listarVinculosContatoPerfilCliente,
  salvarVinculoContatoPerfilCliente,
  removerVinculoContatoPerfilCliente,
  registrarHistoricoAtendimento,
  normalizarConfigAtendimentoCliente,
  resolverPerfilMensageiro,
  referenciaGrupoGerente,
  listarInfracoesGerenteCliente,
  registrarInfracaoGerente,
  zerarInfracaoGerenteCliente,
  atualizarInfracaoGerenteCliente,
  listarUltimosMotivosGerenteCliente,
  registrarUltimoMotivoGerente
};
