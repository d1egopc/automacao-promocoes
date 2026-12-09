const fs = require("fs");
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
      tipo: String(evento?.tipo || ""),
      origem: String(evento?.origem || ""),
      contato: String(evento?.contato || evento?.jid || ""),
      grupo: String(evento?.grupo || ""),
      mensagemRecebida: String(evento?.mensagemRecebida || evento?.mensagem || "").slice(0, 500),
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
  normalizarConfigAtendimentoCliente
};
