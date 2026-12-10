const express = require("express");
const { resolverBotAdminGerente } = require("./gerente-identidade");

const {
  otimizarBase64
} = require("./imagem");

function criarRotasMensageiro(deps = {}) {
  const router = express.Router();

const {
  getClienteId,
  getPlanoUsuario,
  usuarioTemRecurso,
  getMensageiroCliente,
  setMensageiroCliente,
  getAtendimentoConfigCliente, getHistoricoAtendimentoCliente,
  setAtendimentoConfigCliente,
  getAtendimentoConfigPerfilCliente,
  setAtendimentoConfigPerfilCliente,
  listarVinculosContatoPerfilCliente,
  salvarVinculoContatoPerfilCliente,
  removerVinculoContatoPerfilCliente,
  sessaoPertenceAoCliente,
  controlarHumanoAtendimento, listarConversasAtendimento,
  encontrarGatilhoAtendimento,
  listarUltimosMotivosGerenteCliente, referenciaGrupoGerente,
  listarSessoesMensageiro, listarGruposSessaoMensageiro, getSockMensageiro
} = deps;

function normalizarAtendimentoMensageiro(dados = {}) {
  const atendimento = dados && typeof dados === "object" ? dados : {};
  const respostasRapidas = Array.isArray(atendimento.respostasRapidas)
    ? atendimento.respostasRapidas
    : [];

  return {
    ativo: atendimento.ativo === true || atendimento.atendimentoAtivo === true,
    atendimentoAtivo: atendimento.ativo === true || atendimento.atendimentoAtivo === true,
    sessaoId: String(atendimento.sessaoAtendimentoId || atendimento.sessaoId || ""),
    sessaoAtendimentoId: String(atendimento.sessaoAtendimentoId || atendimento.sessaoId || ""),
    delaySegundos: Math.max(0, Number(atendimento.delaySegundos || 2) || 0),
    escopo: "privado",
    gatilhos: Array.isArray(atendimento.gatilhos) ? atendimento.gatilhos : [],
    respostasRapidas: respostasRapidas.map((item, index) => {
      const nome = String(
        item.nome ||
        item.resposta?.nome ||
        item.titulo ||
        ""
      ).trim();
      const respostaTipo = item.resposta?.tipo || item.tipo || "texto";
      const respostaConteudo =
        item.resposta?.conteudo ??
        item.resposta?.mensagem ??
        item.mensagem ??
        item.conteudo ??
        "";

      return {
        id: item.id || `resposta_${Date.now()}_${index}`,
        nome,
        ativo: item.ativo !== false,
        gatilhos: Array.isArray(item.gatilhos)
          ? item.gatilhos.map(g => String(g || "").trim()).filter(Boolean)
          : [],
        tipoCorrespondencia: item.tipoCorrespondencia || "contem",
        resposta: {
          tipo: respostaTipo,
          conteudo: String(respostaConteudo || ""),
          nome
        }
      };
    }).filter(item => item.gatilhos.length && item.resposta.conteudo)
  };
}

function mensageiroPermitido(req, clienteId) {
  return (
    clienteId === "admin" ||
    usuarioTemRecurso(req, "mensageiro")
  );
}

function normalizarTextoCurto(valor = "", limite = 120) {
  return String(valor || "").replace(/\s+/g, " ").trim().slice(0, limite);
}

function normalizarGrupoStatusGerente(grupo = {}) {
  const raw = grupo && typeof grupo === "object" ? grupo : {};
  const grupoId = String(raw.grupoId || raw.id || raw.jid || raw.remoteJid || raw.value || "").trim();
  return {
    grupoId,
    grupoRef: typeof referenciaGrupoGerente === "function" ? referenciaGrupoGerente(grupoId) : grupoId,
    nome: normalizarTextoCurto(raw.nome || raw.name || raw.subject || raw.titulo || raw.label || "Grupo sem nome")
  };
}

async function resolverPermissaoAdminGerente({ clienteId, sessaoId, grupoId }) {
  if (typeof getSockMensageiro !== "function") {
    return { estado: "metadata_indisponivel", permissao: "nao_verificado", metadataObtida: false };
  }
  const sessao = getSockMensageiro(clienteId, sessaoId);
  const sock = sessao?.sock || sessao;
  if (!sock || typeof sock.groupMetadata !== "function") {
    return { estado: "metadata_indisponivel", permissao: "nao_verificado", metadataObtida: false };
  }
  try {
    const metadata = await sock.groupMetadata(grupoId);
    const bot = resolverBotAdminGerente(sock, metadata);
    return bot.botAdmin
      ? {
        estado: "bot_admin",
        permissao: "administrador",
        metadataObtida: true,
        botEncontrado: bot.botEncontrado,
        botAdmin: bot.botAdmin,
        tipoAliasMatch: bot.tipoAliasMatch
      }
      : {
        estado: "bot_sem_admin",
        permissao: "sem_permissao",
        metadataObtida: true,
        botEncontrado: bot.botEncontrado,
        botAdmin: false,
        tipoAliasMatch: bot.tipoAliasMatch
      };
  } catch {
    return { estado: "metadata_indisponivel", permissao: "nao_verificado", metadataObtida: false };
  }
}

async function montarStatusGerentePerfil({ clienteId, perfil = {}, sessoesValidas = [], ultimosMotivos = [] } = {}) {
  const gerente = perfil?.modulos?.gerente || {};
  const configuracao = gerente.configuracao || {};
  const regras = Array.isArray(configuracao.regras) ? configuracao.regras : [];
  const regrasAtivas = regras.filter(regra => regra?.ativo === true).length;
  const sessaoId = String(perfil?.sessaoId || perfil?.sessaoWhatsappId || perfil?.sessaoGruposId || "").trim();
  const sessaoExiste = !Array.isArray(sessoesValidas) || !sessoesValidas.length
    ? Boolean(sessaoId)
    : sessoesValidas.some(sessao => String(sessao?.id || sessao?.sessaoId || "") === sessaoId);
  const gruposCatalogo = typeof listarGruposSessaoMensageiro === "function"
    ? listarGruposSessaoMensageiro(clienteId, sessaoId)
    : [];
  const gruposPorId = new Map(
    (Array.isArray(gruposCatalogo) ? gruposCatalogo : [])
      .map(normalizarGrupoStatusGerente)
      .filter(grupo => grupo.grupoId)
      .map(grupo => [grupo.grupoId, grupo])
  );
  const gerenteTemAlcanceProprio = typeof moduloPossuiAlcanceProprio === "function"
    ? moduloPossuiAlcanceProprio(gerente)
    : gerente?.gruposConfigurados === true;
  const gruposAlcance = typeof gruposAlcanceModuloPerfil === "function"
    ? gruposAlcanceModuloPerfil(perfil, "gerente")
    : gerenteTemAlcanceProprio
      ? (Array.isArray(gerente?.grupos) ? gerente.grupos : [])
      : (Array.isArray(perfil?.grupos) ? perfil.grupos : []);
  const gruposPerfil = Array.isArray(gruposAlcance) ? gruposAlcance.map(item => String(item || "").trim()).filter(Boolean) : [];
  const motivosPorGrupo = new Map(
    ultimosMotivos
      .filter(item => item?.perfilId === perfil?.id)
      .map(item => [String(item.grupoId || ""), item])
  );

  const grupos = [];
  for (const grupoId of gruposPerfil) {
    const catalogo = gruposPorId.get(grupoId) || normalizarGrupoStatusGerente({ id: grupoId, nome: "Grupo selecionado" });
    const estados = [];
    let estado = "pronto_para_moderar";
    let permissao = "nao_verificado";
    let admin = false;
    let metadataObtida = false;
    let botEncontrado = false;
    let botAdmin = false;
    let tipoAliasMatch = "";

    if (perfil?.ativo !== true) {
      estado = "perfil_inativo";
      estados.push("perfil_inativo");
    } else if (!sessaoExiste) {
      estado = "sessao_divergente";
      estados.push("sessao_divergente");
    } else if (!gruposPerfil.includes(grupoId)) {
      estado = "grupo_fora_do_perfil";
      estados.push("grupo_fora_do_perfil");
    } else if (gerente.ativo !== true) {
      estado = "gerente_inativo";
      estados.push("gerente_inativo");
    } else if (!regrasAtivas) {
      estado = "sem_regras_ativas";
      estados.push("gerente_ativo", "sem_regras_ativas");
    } else {
      estados.push("gerente_ativo");
      const permissaoAdmin = await resolverPermissaoAdminGerente({ clienteId, sessaoId, grupoId });
      permissao = permissaoAdmin.permissao;
      admin = permissaoAdmin.estado === "bot_admin";
      metadataObtida = permissaoAdmin.metadataObtida === true;
      botEncontrado = permissaoAdmin.botEncontrado === true;
      botAdmin = permissaoAdmin.botAdmin === true;
      tipoAliasMatch = permissaoAdmin.tipoAliasMatch || "";
      estados.push(permissaoAdmin.estado);
      estado = admin ? "pronto_para_moderar" : permissaoAdmin.estado;
      if (admin) estados.push("pronto_para_moderar");
    }

    const ultimo = motivosPorGrupo.get(catalogo.grupoRef) || null;
    grupos.push({
      grupoRef: catalogo.grupoRef,
      nome: catalogo.nome,
      sessaoId,
      gerenteAtivo: gerente.ativo === true,
      regrasAtivas,
      permissao,
      admin,
      metadataObtida,
      botEncontrado,
      botAdmin,
      tipoAliasMatch,
      estado,
      estados: [...new Set(estados)],
      ultimoMotivo: ultimo?.codigo || "",
      ultimoMotivoEm: ultimo?.timestamp || ""
    });
  }

  const semPermissao = grupos.filter(grupo => grupo.estado === "bot_sem_admin").length;
  const naoVerificados = grupos.filter(grupo => grupo.estado === "metadata_indisponivel").length;
  const prontos = grupos.filter(grupo => grupo.estado === "pronto_para_moderar").length;
  const estadoResumo = gerente.ativo !== true
    ? "gerente_inativo"
    : perfil?.ativo !== true
      ? "perfil_inativo"
      : !regrasAtivas
        ? "sem_regras_ativas"
        : semPermissao
          ? "bot_sem_admin"
          : naoVerificados
            ? "metadata_indisponivel"
            : prontos
              ? "pronto_para_moderar"
              : "grupo_fora_do_perfil";

  return {
    perfilId: String(perfil?.id || ""),
    perfilNome: normalizarTextoCurto(perfil?.nome || "Perfil"),
    gerenteAtivo: gerente.ativo === true,
    perfilAtivo: perfil?.ativo === true,
    sessaoId,
    regrasAtivas,
    gruposSelecionados: gruposPerfil.length,
    estado: estadoResumo,
    permissaoResumo: semPermissao
      ? "sem_permissao"
      : naoVerificados
        ? "nao_verificado"
        : prontos
          ? "administrador"
          : "nao_verificado",
    grupos
  };
}

router.get("/gerente/status", async (req, res) => {
  const clienteId = getClienteId(req);

  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({
      ok: false,
      erro: "Mensageiro não disponível no seu plano"
    });
  }

  const config = getMensageiroCliente(clienteId);
  const perfilId = String(req.query?.perfilId || "");
  const perfis = Array.isArray(config?.perfis) ? config.perfis.filter(perfil => !perfil?.removidoEm) : [];
  const perfisAlvo = perfilId
    ? perfis.filter(perfil => String(perfil?.id || "") === perfilId)
    : perfis;
  const sessoesValidas = typeof listarSessoesMensageiro === "function"
    ? listarSessoesMensageiro(clienteId)
    : [];
  const ultimosMotivos = typeof listarUltimosMotivosGerenteCliente === "function"
    ? listarUltimosMotivosGerenteCliente(clienteId, perfilId ? { perfilId } : {})
    : [];

  if (perfilId && !perfisAlvo.length) {
    return res.json({
      ok: true,
      clienteId,
      estado: "perfil_nao_encontrado",
      resumo: {
        gerenteAtivo: false,
        regrasAtivas: 0,
        gruposSelecionados: 0,
        permissaoResumo: "nao_verificado"
      },
      perfis: []
    });
  }

  const statusPerfis = [];
  for (const perfil of perfisAlvo) {
    statusPerfis.push(await montarStatusGerentePerfil({
      clienteId,
      perfil,
      sessoesValidas,
      ultimosMotivos
    }));
  }

  const resumoBase = statusPerfis.find(item => item.perfilId === perfilId) || statusPerfis[0] || null;
  return res.json({
    ok: true,
    clienteId,
    estado: resumoBase?.estado || "perfil_nao_encontrado",
    resumo: resumoBase
      ? {
        gerenteAtivo: resumoBase.gerenteAtivo,
        regrasAtivas: resumoBase.regrasAtivas,
        gruposSelecionados: resumoBase.gruposSelecionados,
        permissaoResumo: resumoBase.permissaoResumo
      }
      : {
        gerenteAtivo: false,
        regrasAtivas: 0,
        gruposSelecionados: 0,
        permissaoResumo: "nao_verificado"
      },
    perfis: statusPerfis
  });
});

const perfilAtendimentoDaWorkspace = (clienteId, perfilId) =>
  (getMensageiroCliente(clienteId)?.perfis || [])
    .find(perfil => perfil?.id === perfilId && !perfil?.removidoEm);

router.get("/perfis/:perfilId/atendimento", (req, res) => {
  const clienteId = getClienteId(req);
  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({ ok: false, codigo: "acesso_negado" });
  }
  const perfilId = String(req.params.perfilId || "");
  if (!perfilAtendimentoDaWorkspace(clienteId, perfilId)) {
    return res.status(404).json({ ok: false, codigo: "perfil_nao_encontrado" });
  }
  return res.json({
    ok: true,
    clienteId,
    perfilId,
    config: getAtendimentoConfigPerfilCliente(clienteId, perfilId)
  });
});

router.post("/perfis/:perfilId/atendimento", (req, res) => {
  const clienteId = getClienteId(req);
  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({ ok: false, codigo: "acesso_negado" });
  }
  const perfilId = String(req.params.perfilId || "");
  const perfil = perfilAtendimentoDaWorkspace(clienteId, perfilId);
  if (!perfil) {
    return res.status(404).json({ ok: false, codigo: "perfil_nao_encontrado" });
  }
  const dados = req.body?.config && typeof req.body.config === "object"
    ? req.body.config
    : req.body || {};
  const sessaoInformada = String(dados.sessaoAtendimentoId || dados.sessaoId || "");
  if (sessaoInformada && (typeof sessaoPertenceAoCliente === "function"
    ? sessaoPertenceAoCliente(clienteId, sessaoInformada) !== true : sessaoInformada !== perfil.sessaoId)) {
    return res.status(400).json({ ok: false, codigo: "sessao_divergente" });
  }
  try {
    const config = setAtendimentoConfigPerfilCliente(clienteId, perfilId, dados);
    return res.json({ ok: true, clienteId, perfilId, config });
  } catch (erro) {
    return res.status(erro.statusCode || 500).json({
      ok: false,
      codigo: erro.code || "erro_atendimento_perfil"
    });
  }
});

router.get("/perfis/:perfilId/contatos", async (req, res) => {
  const clienteId = getClienteId(req);
  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({ ok: false, codigo: "acesso_negado" });
  }
  const perfil = perfilAtendimentoDaWorkspace(clienteId, String(req.params.perfilId || ""));
  if (!perfil) {
    return res.status(404).json({ ok: false, codigo: "perfil_nao_encontrado" });
  }
  let stage="configuracao";
  try {
    const config=getAtendimentoConfigPerfilCliente(clienteId,perfil.id);
    const vinculos = listarVinculosContatoPerfilCliente(clienteId,config.sessaoId).filter(item=>item.perfilId===perfil.id);
    stage="conversas";
    const conversas=typeof listarConversasAtendimento === "function"
      ? await listarConversasAtendimento(clienteId,perfil.id,config.sessaoId):[];
    return res.json({ ok: true, perfilId: perfil.id, vinculos, conversas });
  } catch (erro) {
    const motivo=["scope_invalid","v4_worker_indisponivel","v4_backpressure","v4_operacao_incerta_sem_retry"].includes(erro?.code||erro?.message) ? erro.code||erro.message : "consulta_conversas_falhou";
    console.warn("[MENSAGEIRO-ERRO] consulta_conversas",stage,motivo);
    return res.status(503).json({ok:false,codigo:"atendimento_indisponivel",motivo,stage});
  }
});

router.post("/perfis/:perfilId/contatos", async (req, res) => {
  const clienteId = getClienteId(req);
  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({ ok: false, codigo: "acesso_negado" });
  }
  const perfil = perfilAtendimentoDaWorkspace(clienteId, String(req.params.perfilId || ""));
  if (!perfil) {
    return res.status(404).json({ ok: false, codigo: "perfil_nao_encontrado" });
  }
  try {
    if (["assumir","liberar"].includes(req.body?.acao)) {
      if(typeof controlarHumanoAtendimento !== "function")return res.status(503).json({ok:false,codigo:"atendimento_indisponivel"});
      const contatoId=String(req.body?.contatoId||"");
      if(!/^[0-9]{5,20}@(s\.whatsapp\.net|lid)$/.test(contatoId))return res.status(400).json({ok:false,codigo:"contato_invalido"});
      await controlarHumanoAtendimento({clienteId,perfilId:perfil.id,contatoId,pausado:req.body.acao==="assumir"});
      return res.json({ok:true,perfilId:perfil.id,contatoId,humano:req.body.acao==="assumir"});
    }
    const vinculo = salvarVinculoContatoPerfilCliente(clienteId, perfil.id, req.body?.contatoId);
    return res.json({ ok: true, vinculo });
  } catch (erro) {
    return res.status(erro.statusCode || 500).json({
      ok: false,
      codigo: erro.code || "erro_vinculo_contato"
    });
  }
});

router.delete("/perfis/:perfilId/contatos/:contatoId", (req, res) => {
  const clienteId = getClienteId(req);
  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({ ok: false, codigo: "acesso_negado" });
  }
  const perfil = perfilAtendimentoDaWorkspace(clienteId, String(req.params.perfilId || ""));
  if (!perfil) {
    return res.status(404).json({ ok: false, codigo: "perfil_nao_encontrado" });
  }
  try {
    const removido = removerVinculoContatoPerfilCliente(clienteId, perfil.id, req.params.contatoId);
    return res.json({ ok: true, removido });
  } catch (erro) {
    return res.status(erro.statusCode || 500).json({
      ok: false,
      codigo: erro.code || "erro_vinculo_contato"
    });
  }
});

router.get("/config", (req, res) => {
  const clienteId = getClienteId(req);

  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({
      ok: false,
      erro: "Mensageiro não disponível no seu plano"
    });
  }

  const config = getAtendimentoConfigCliente(clienteId);

  return res.json({
    ok: true,
    clienteId,
    config
  });
});

router.post("/config", (req, res) => {
  const clienteId = getClienteId(req);

  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({
      ok: false,
      erro: "Mensageiro não disponível no seu plano"
    });
  }

  const dados = req.body?.config && typeof req.body.config === "object"
    ? req.body.config
    : req.body || {};

  const config = setAtendimentoConfigCliente(clienteId, dados);

  return res.json({
    ok: true,
    clienteId,
    config
  });
});

router.get("/historico", (req, res) => {
  const clienteId = getClienteId(req);

  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({
      ok: false,
      erro: "Mensageiro não disponível no seu plano"
    });
  }

  const perfilId = String(req.query?.perfilId || "");
  if (perfilId && !perfilAtendimentoDaWorkspace(clienteId,perfilId))
    return res.status(404).json({ok:false,codigo:"perfil_nao_encontrado"});
  const config = (getHistoricoAtendimentoCliente || getAtendimentoConfigCliente)(clienteId);
  const limite = Math.max(1, Math.min(200, Number(req.query?.limit || 200) || 200));

  return res.json({
    ok: true,
    clienteId,
    historico: Array.isArray(config.historico)
      ? config.historico.filter(item => perfilId ? item.perfilId === perfilId : !item.perfilId).slice(-limite).reverse()
      : []
  });
});

router.post("/testar-gatilho", (req, res) => {
  const clienteId = getClienteId(req);

  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({
      ok: false,
      erro: "Mensageiro não disponível no seu plano"
    });
  }

  const texto = String(req.body?.texto || req.body?.mensagem || "").trim();
  const configBase = getAtendimentoConfigCliente(clienteId);

  const gatilho = typeof encontrarGatilhoAtendimento === "function"
    ? encontrarGatilhoAtendimento(texto, configBase.gatilhos)
    : null;

  return res.json({
    ok: true,
    clienteId,
    texto,
    encontrou: Boolean(gatilho),
    gatilho: gatilho
      ? {
        id: gatilho.id,
        nome: gatilho.nome,
        modo: gatilho.modo,
        respostas: gatilho.respostas
      }
      : null
  });
});


router.get("/", (req, res) => {
  const clienteId = getClienteId(req);

  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({
      ok: false,
      erro: "Mensageiro não disponível no seu plano"
    });
  }

  const config = getMensageiroCliente(clienteId);

  return res.json({
    ok: true,
    clienteId,
    mensageiro: config
  });
});


router.post("/", async (req, res) => {

  const clienteId = getClienteId(req);

  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({
      ok: false,
      erro: "Mensageiro não disponível no seu plano"
    });
  }

 const dados = req.body || {};
const configAtualMensageiro = getMensageiroCliente(clienteId);
const atendimentoPayload =
  dados.atendimento !== undefined
    ? dados.atendimento
    : dados.mensageiro?.atendimento;

const imagemBoasVindas =
  dados.imagemBoasVindas === undefined
    ? configAtualMensageiro.imagemBoasVindas
    : await otimizarBase64(dados.imagemBoasVindas);

const imagemDespedida =
  dados.imagemDespedida === undefined
    ? configAtualMensageiro.imagemDespedida
    : await otimizarBase64(dados.imagemDespedida);

const sessaoGruposId = dados.sessaoGruposId === undefined && dados.sessaoWhatsappId === undefined && dados.sessaoId === undefined
  ? (configAtualMensageiro.sessaoGruposId || configAtualMensageiro.sessaoWhatsappId || configAtualMensageiro.sessaoId || "")
  : (dados.sessaoGruposId || dados.sessaoWhatsappId || dados.sessaoId || "");

const atendimentoNormalizado = atendimentoPayload === undefined
  ? configAtualMensageiro.atendimento
  : normalizarAtendimentoMensageiro(atendimentoPayload);

const atualizado = setMensageiroCliente(clienteId, {
  ativo: dados.ativo === undefined
    ? configAtualMensageiro.ativo
    : Boolean(dados.ativo),
  sessaoId: sessaoGruposId,
  sessaoWhatsappId: sessaoGruposId,
  sessaoGruposId,

  boasVindasAtivo: dados.boasVindasAtivo === undefined
    ? configAtualMensageiro.boasVindasAtivo
    : Boolean(dados.boasVindasAtivo),
  despedidaAtivo: dados.despedidaAtivo === undefined
    ? configAtualMensageiro.despedidaAtivo
    : Boolean(dados.despedidaAtivo),

  mensagemBoasVindas: dados.mensagemBoasVindas === undefined
    ? configAtualMensageiro.mensagemBoasVindas
    : dados.mensagemBoasVindas || "",
  mensagemDespedida: dados.mensagemDespedida === undefined
    ? configAtualMensageiro.mensagemDespedida
    : dados.mensagemDespedida || "",

  imagemBoasVindas: imagemBoasVindas || "",
  imagemDespedida: imagemDespedida || "",

  grupos: dados.grupos === undefined
    ? configAtualMensageiro.grupos || []
    : Array.isArray(dados.grupos)
      ? dados.grupos
      : [],

  atendimento: atendimentoNormalizado,

  perfis: dados.perfis === undefined
    ? (Array.isArray(configAtualMensageiro.perfis) ? configAtualMensageiro.perfis : [])
    : (Array.isArray(dados.perfis) ? dados.perfis : []),
  comandos: dados.comandos === undefined
    ? (Array.isArray(configAtualMensageiro.comandos) ? configAtualMensageiro.comandos : [])
    : (Array.isArray(dados.comandos) ? dados.comandos : []),
  programacoes: dados.programacoes === undefined
    ? (Array.isArray(configAtualMensageiro.programacoes) ? configAtualMensageiro.programacoes : [])
    : (Array.isArray(dados.programacoes) ? dados.programacoes : [])
});

if (atendimentoPayload !== undefined) {
  setAtendimentoConfigCliente(clienteId, atendimentoNormalizado);
}


    return res.json({
      ok: true,
      clienteId,
      mensageiro: atualizado
    });
  });

  return router;
}

module.exports = criarRotasMensageiro;
