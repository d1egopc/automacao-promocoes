const express = require("express");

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
  getAtendimentoConfigCliente,
  setAtendimentoConfigCliente,
  getAtendimentoConfigPerfilCliente,
  setAtendimentoConfigPerfilCliente,
  listarVinculosContatoPerfilCliente,
  salvarVinculoContatoPerfilCliente,
  removerVinculoContatoPerfilCliente,
  sessaoPertenceAoCliente,
  encontrarGatilhoAtendimento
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

router.get("/perfis/:perfilId/contatos", (req, res) => {
  const clienteId = getClienteId(req);
  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({ ok: false, codigo: "acesso_negado" });
  }
  const perfil = perfilAtendimentoDaWorkspace(clienteId, String(req.params.perfilId || ""));
  if (!perfil) {
    return res.status(404).json({ ok: false, codigo: "perfil_nao_encontrado" });
  }
  const vinculos = listarVinculosContatoPerfilCliente(clienteId, getAtendimentoConfigPerfilCliente(clienteId, perfil.id).sessaoId)
    .filter(item => item.perfilId === perfil.id);
  return res.json({ ok: true, perfilId: perfil.id, vinculos });
});

router.post("/perfis/:perfilId/contatos", (req, res) => {
  const clienteId = getClienteId(req);
  if (!mensageiroPermitido(req, clienteId)) {
    return res.status(403).json({ ok: false, codigo: "acesso_negado" });
  }
  const perfil = perfilAtendimentoDaWorkspace(clienteId, String(req.params.perfilId || ""));
  if (!perfil) {
    return res.status(404).json({ ok: false, codigo: "perfil_nao_encontrado" });
  }
  try {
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

  const config = getAtendimentoConfigCliente(clienteId);
  const limite = Math.max(1, Math.min(200, Number(req.query?.limit || 50) || 50));

  return res.json({
    ok: true,
    clienteId,
    historico: Array.isArray(config.historico)
      ? config.historico.slice(-limite).reverse()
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
