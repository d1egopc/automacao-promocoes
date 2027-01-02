(function iniciarPainel(global) {
  const auth = global.OptimusCaptureAuth;
  const api = global.OptimusCaptureApi;
  const contrato = global.OptimusCaptureContract;
  const detector = global.OptimusCaptureDetector;
  const bulkListRunner = global.OptimusCaptureBulkListRunner;
  const oportunidades = global.OptimusCaptureOportunidades;
  const oportunidadesVistas = global.OptimusCaptureOportunidadesVistas;

  const el = (id) => document.getElementById(id);
  const state = {
    auth: null,
    produto: null,
    enviandoPreview: false,
    previewPendente: false,
    conectando: false,
    capturaInicialExecutada: false,
    capturando: false,
    capturaPendente: false,
    capturaTimer: null,
    capturaExecucaoId: 0,
    captureFlowId: "",
    captureFlowUrl: "",
    shortlinkPendente: null,
    camposEditados: new Set(),
    eventosAbasRegistrados: false,
    ultimaUrlCapturada: "",
    observacaoManualUrl: "",
    observacaoManualValor: "",
    ultimoPreviewKey: "",
    previewOferta: null,
    previewKey: "",
    previewDesatualizado: false,
    previewImagemFonte: "",
    previewTimer: null,
    salvandoOferta: false,
    ofertaSalvaId: "",
    previewSalvoKey: "",
    saveIdempotencyKey: "",
    destinos: [],
    destinosSelecionados: new Set(),
    carregandoDestinos: false,
    enviandoAgora: false,
    previewEnviadoKey: "",
    envioIdempotencyKey: "",
    envioIdempotencyDestinosKey: "",
    listas: [],
    listaSelecionadaId: "",
    carregandoListas: false,
    adicionandoLista: false,
    selectionBatch: null,
    selectionProcessing: false,
    selectionRestoring: false,
    selectionStorageListenerRegistered: false,
    oportunidadesCliente: null,
    oportunidadesVistas: null,
    oportunidades: [],
    assinaturasOportunidadesNovas: []
  };
  const AMAZON_RETRY_DELAYS_MS = Object.freeze([500, 1000, 1600]);
  const PREVIEW_DEBOUNCE_MS = 450;
  const CAMPOS_MANUAIS = Object.freeze([
    "campoTitulo", "campoPrecoAtual", "campoPrecoAnterior", "campoDesconto", "campoCupom", "campoObservacoes",
    "campoPrecoPix", "campoPrecoMin", "campoPrecoMax", "campoParcelamento"
  ]);

  function setTexto(id, valor) {
    const node = el(id);
    if (node) node.textContent = String(valor || "");
  }

  function setHidden(id, hidden) {
    const node = el(id);
    if (node) node.hidden = hidden;
  }

  function atualizarResumoParcelamento() {
    const texto = String(el("campoParcelamento")?.value || "").trim();
    setTexto("resumoParcelamento", texto);
    setHidden("resumoParcelamento", !texto);
  }

  function urlOportunidadeSegura(valor = "") {
    try {
      const url = new URL(String(valor || ""));
      return url.protocol === "https:" && !url.username && !url.password ? url.toString() : "";
    } catch {
      return "";
    }
  }

  function escopoOportunidades() {
    const usuario = state.auth?.usuario || {};
    return usuario.id || usuario.email || "anon";
  }

  function assinaturaOportunidade(oportunidade) {
    if (typeof oportunidadesVistas?.assinaturaOportunidade === "function") return oportunidadesVistas.assinaturaOportunidade(oportunidade);
    return JSON.stringify([oportunidade?.marketplace, oportunidade?.quantidade, oportunidade?.titulo, oportunidade?.mensagem, oportunidade?.urlDestino]);
  }

  function atualizarEstadoNovidades() {
    const novas = new Set(state.assinaturasOportunidadesNovas);
    const total = state.oportunidades.reduce((soma, item) => novas.has(assinaturaOportunidade(item)) ? soma + Number(item.quantidade || 0) : soma, 0);
    const botao = el("botaoOportunidades");
    const badge = el("badgeOportunidades");
    if (botao?.dataset) botao.dataset.temNovidades = total > 0 ? "true" : "false";
    if (badge) {
      badge.hidden = total <= 0;
      badge.textContent = total > 99 ? "99+" : String(total || "");
    }
  }

  function renderOportunidades(lista = []) {
    state.oportunidades = Array.isArray(lista) ? lista.filter((item) => Number(item?.quantidade || 0) > 0) : [];
    const container = el("listaOportunidades");
    atualizarEstadoNovidades();
    if (!container) return;
    container.innerHTML = "";
    if (!state.oportunidades.length) {
      const vazio = document.createElement("p");
      vazio.className = "estado-oportunidades";
      vazio.textContent = "Nenhuma oportunidade disponível agora.";
      container.append(vazio);
      return;
    }

    for (const oportunidade of state.oportunidades) {
      const urlDestino = urlOportunidadeSegura(oportunidade.urlDestino);
      if (!urlDestino) continue;
      const item = document.createElement("button");
      const titulo = document.createElement("strong");
      const mensagem = document.createElement("span");
      const abrir = document.createElement("em");
      item.type = "button";
      item.className = "item-oportunidade";
      titulo.textContent = `${String(oportunidade.titulo || oportunidade.marketplace || "Oportunidades")} · ${Number(oportunidade.quantidade)}`;
      mensagem.textContent = String(oportunidade.mensagem || "Oportunidades disponíveis agora");
      abrir.textContent = "Abrir";
      item.append(titulo, mensagem, abrir);
      item.addEventListener("click", () => void abrirOportunidade(urlDestino));
      container.append(item);
    }
  }

  async function abrirOportunidade(urlDestino) {
    if (typeof oportunidades?.abrirUrlOportunidade === "function") {
      await oportunidades.abrirUrlOportunidade(global.chrome?.tabs, urlDestino);
      return;
    }
    const url = urlOportunidadeSegura(urlDestino);
    if (!url || !global.chrome?.tabs?.create) return;
    await global.chrome.tabs.create({ url, active: true });
  }

  function fecharPopoverOportunidades() {
    const popover = el("popoverOportunidades");
    const botao = el("botaoOportunidades");
    if (!popover) return;
    popover.hidden = true;
    botao?.setAttribute?.("aria-expanded", "false");
  }

  async function abrirPopoverOportunidades() {
    const popover = el("popoverOportunidades");
    const botao = el("botaoOportunidades");
    if (!popover) return;
    popover.hidden = false;
    botao?.setAttribute?.("aria-expanded", "true");
    if (state.oportunidadesVistas) await state.oportunidadesVistas.marcarComoVistas(escopoOportunidades(), state.oportunidades);
    state.assinaturasOportunidadesNovas = [];
    atualizarEstadoNovidades();
  }

  function alternarPopoverOportunidades() {
    if (el("popoverOportunidades")?.hidden) return void abrirPopoverOportunidades();
    fecharPopoverOportunidades();
  }

  async function carregarOportunidades() {
    if (!state.auth?.token || !state.oportunidadesCliente) return;
    try {
      const resposta = await state.oportunidadesCliente.carregar(state.auth.token);
      const lista = resposta?.sessaoExpirada ? [] : resposta?.oportunidades;
      state.assinaturasOportunidadesNovas = state.oportunidadesVistas
        ? await state.oportunidadesVistas.calcularNovas(escopoOportunidades(), lista)
        : [];
      renderOportunidades(lista);
    } catch {
      state.assinaturasOportunidadesNovas = [];
      renderOportunidades([]);
    }
  }

  function setBodyState(valor) {
    if (document.body?.dataset) document.body.dataset.estado = valor;
  }

  function valor(id) {
    return el(id)?.value || "";
  }

  function agoraMs() {
    if (global.performance && typeof global.performance.now === "function") {
      return global.performance.now();
    }
    return Date.now();
  }

  function duracaoMs(inicioMs) {
    return Math.max(0, Math.round(agoraMs() - inicioMs));
  }

  function asinSeguro(valor = "") {
    try {
      const url = new URL(String(valor || ""));
      if (typeof detector.asinProdutoAmazon === "function") {
        return detector.asinProdutoAmazon(url);
      }
    } catch {
      return "";
    }
    return "";
  }

  function logTiming(evento, dados = {}) {
    try {
      const seguro = {
        evento: String(evento || ""),
        marketplace: dados.marketplace || "",
        flowId: dados.flowId || state.captureFlowId || "",
        host: dados.host || "",
        url: dados.url || "",
        asin: dados.asin || "",
        tentativa: dados.tentativa,
        motivo: dados.motivo || "",
        duracaoMs: dados.duracaoMs,
        duracaoTotalMs: dados.duracaoTotalMs
      };
      Object.keys(seguro).forEach((chave) => seguro[chave] === undefined && delete seguro[chave]);
      console.log("[OPTIMUS-CAPTURE-TIMING]", seguro);
    } catch {
      // Telemetria local nunca interfere na captura.
    }
  }

  function urlTraceSegura(valor = "") {
    try {
      const url = new URL(String(valor || ""));
      return url.protocol === "https:" ? `${url.protocol}//${url.hostname}${url.pathname}` : "";
    } catch {
      return "";
    }
  }

  function hostUrl(valor = "") {
    try { return new URL(String(valor || "")).hostname.toLowerCase(); } catch { return ""; }
  }

  function registrarSaidaPrePreview(motivo, deteccao = {}, url = "") {
    logTiming("pre_preview_saida", {
      marketplace: deteccao.marketplace || "",
      host: hostUrl(url || deteccao.url),
      url: urlTraceSegura(url || deteccao.url),
      motivo,
      flowId: state.captureFlowId
    });
  }

  function marcarCampoEditado(id) {
    if (CAMPOS_MANUAIS.includes(id)) state.camposEditados.add(id);
  }

  function manterCampoManual(id, valorAutofill, preservar) {
    return preservar && state.camposEditados.has(id) ? valor(id) : valorAutofill;
  }

  function valorOpcionalEditado(id, valorAutofill = "") {
    return state.camposEditados.has(id) ? valor(id) : (valorAutofill || "");
  }

  const formatadorMoedaPtBr = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  });

  function formatarMoeda(valorBruto) {
    const numero = contrato.precoNumero(valorBruto);
    if (!numero) return "";
    return formatadorMoedaPtBr.format(numero).replace(/[\u00a0\u202f]/g, " ");
  }

  function textoPrecoProduto(produto = {}) {
    if (produto.temVariacaoPreco && produto.precoMin) {
      const minimo = formatarMoeda(produto.precoMin);
      return minimo ? `A partir de ${minimo}` : "";
    }
    return formatarMoeda(produto.precoAtual);
  }

  function renderizarPreviewVisual() {
    if (!state.produto) return;
    const produto = produtoEditado();
    setHidden("previewMedia", !state.produto.imagem);
    atualizarImagemPreview();
    setTexto("previewMarketplace", marketplaceLabel(produto.marketplace));
    setTexto("previewTitulo", produto.titulo);
    const avaliacao = String(produto.avaliacao ?? "").trim();
    setTexto("previewAvaliacao", avaliacao ? `Avaliação: ${avaliacao}` : "");
    setHidden("previewAvaliacao", !avaliacao);
    const precoAnterior = formatarMoeda(produto.precoAnterior);
    setTexto("previewPrecoAnterior", precoAnterior ? `De ${precoAnterior}` : "");
    setHidden("previewPrecoAnterior", !precoAnterior);
    const precoAtual = textoPrecoProduto(produto);
    setTexto("previewPrecoAtual", precoAtual);
    setHidden("previewPrecoLinha", !precoAtual);
    const desconto = produto.descontoPercentual ? `${produto.descontoPercentual}% OFF` : "";
    setTexto("previewDesconto", desconto);
    setHidden("previewDesconto", !desconto);
    setTexto("previewCupom", produto.cupom ? `Cupom: ${produto.cupom}` : "");
    setHidden("previewCupom", !produto.cupom);
    setTexto("previewParcelamento", produto.parcelamento);
    setHidden("previewParcelamento", !produto.parcelamento);
    const taxa = produto.marketplace === "aliexpress" && produto.taxa
      ? (formatarMoeda(produto.taxa) || String(produto.taxa).trim()) : "";
    setTexto("previewTaxa", taxa ? `Imposto/taxas: ${taxa}` : "");
    setHidden("previewTaxa", !taxa);
    setTexto("previewObservacoes", produto.observacoes);
    setHidden("previewObservacoes", !produto.observacoes);
    const link = el("previewLink");
    const url = !state.previewDesatualizado && state.previewKey === chavePreview(produto)
      ? urlOportunidadeSegura(state.previewOferta?.urlAfiliada) : "";
    if (link) link.href = url;
    setHidden("previewLinkLinha", !url);
  }

  function atualizarImagemPreview() {
    if (!state.produto || (state.previewImagemFonte && state.previewImagemFonte === state.produto.imagem)) return;
    const origem = el("produtoImagem");
    const canvas = el("previewImagem");
    const contexto = canvas?.getContext?.("2d");
    if (!contexto) return;
    contexto.clearRect(0, 0, canvas.width, canvas.height);
    state.previewImagemFonte = "";
    if (!state.produto.imagem || !origem?.complete || !origem.naturalWidth || !origem.naturalHeight) return;
    const escala = Math.min(canvas.width / origem.naturalWidth, canvas.height / origem.naturalHeight);
    const largura = origem.naturalWidth * escala;
    const altura = origem.naturalHeight * escala;
    contexto.drawImage(origem, (canvas.width - largura) / 2, (canvas.height - altura) / 2, largura, altura);
    state.previewImagemFonte = state.produto.imagem;
  }

  function chavePreview(produto = {}) {
    return [
      produto.urlOriginal || "",
      produto.titulo || "",
      produto.precoAtual || "",
      produto.precoAnterior || "",
      produto.descontoPercentual || "",
      produto.descontoPercentualOrigem || "",
      produto.precoMin || "",
      produto.precoMax || "",
      produto.temVariacaoPreco === true ? "variacao" : "",
      produto.precoPix || "",
      produto.parcelamento || "",
      produto.imagem || "",
      produto.cupom || "",
      produto.observacoes || ""
    ].join("|");
  }

  function previewSalvoAtual() {
    return Boolean(state.previewKey && state.previewSalvoKey === state.previewKey);
  }

  function previewCorrespondeAoFormulario() {
    return Boolean(
      state.previewOferta &&
      state.previewKey &&
      !state.previewDesatualizado &&
      state.previewKey === chavePreview(produtoEditado())
    );
  }

  function previewEnviadoAtual() {
    return Boolean(state.previewKey && state.previewEnviadoKey === state.previewKey);
  }

  function atualizarBotaoInstagram() {
    const botao = el("botaoInstagram");
    if (!botao) return;
    botao.hidden = !state.auth?.usuario?.recursos?.social;
    botao.disabled = state.salvandoOferta || !previewCorrespondeAoFormulario();
  }

  async function abrirInstagram() {
    if (!state.auth?.usuario?.recursos?.social) return;
    try {
      // Refresh plan permissions before saving/opening. No token in the URL.
      state.auth = await auth.restaurarSessao();
      atualizarBotaoInstagram();
      if (!state.auth?.usuario?.recursos?.social) return;
      if (!previewCorrespondeAoFormulario()) await gerarPreview();
      if (!previewCorrespondeAoFormulario()) return;
      const ofertaId = await salvarPreviewAtual();
      if (!ofertaId) return;
      const url = new URL("/social", api.APP_BASE);
      url.searchParams.set("captureOfertaId", ofertaId);
      url.searchParams.set("workspace", state.auth.usuario.id);
      await chrome.windows.create({ url: url.toString(), type: "popup", width: 640, height: 900 });
    } catch (erro) {
      setTexto("statusLink", `Nao foi possivel abrir o Instagram: ${String(erro?.message || "social_indisponivel").slice(0, 80)}`);
    }
  }

  function atualizarBotaoSalvar() {
    atualizarBotaoInstagram();
    const botao = el("botaoSalvar");
    if (!botao) return;
    const temPreview = previewCorrespondeAoFormulario();
    const salvo = previewSalvoAtual();
    botao.disabled = state.salvandoOferta || !temPreview || salvo;
    botao.dataset.estado = salvo ? "salvo" : (state.salvandoOferta ? "salvando" : "");
    botao.title = salvo ? "Oferta ja salva na Galeria do Optimus" : "";
    botao.textContent = state.salvandoOferta
      ? "Salvando..."
      : (salvo ? "Salvo no Optimus" : "Salvar no Optimus");
  }

  function atualizarBotaoEnviar() {
    const botao = el("botaoEnviar");
    if (!botao) return;
    const temPreview = previewCorrespondeAoFormulario();
    const enviado = previewEnviadoAtual();
    const destinosView = el("destinosView");
    const seletorAberto = Boolean(destinosView && !destinosView.hidden);
    const idsUtilizaveis = new Set(destinosUtilizaveis().map((destino) => destino.id));
    const temDestinoSelecionado = Array.from(state.destinosSelecionados).some((id) => idsUtilizaveis.has(id));
    botao.disabled = !temPreview ||
      state.enviandoAgora ||
      state.carregandoDestinos ||
      enviado ||
      (seletorAberto && !temDestinoSelecionado);
    botao.dataset.estado = enviado ? "salvo" : (state.enviandoAgora ? "salvando" : "");
    botao.textContent = state.enviandoAgora
      ? "Enviando..."
      : (state.carregandoDestinos ? "Carregando..." : (enviado ? "Enviado" : "Enviar agora"));
    botao.title = enviado ? "Oferta ja enviada para o preview atual" : "";
  }

  const MENSAGEM_IDENTIDADE_LISTA_ML = "Não foi possível identificar este produto do Mercado Livre para adicionar à lista.";

  function listaBloqueadaPorIdentidade() {
    return state.previewOferta?.marketplace === "mercadolivre" &&
      state.previewOferta?.listaCaptura?.elegivel === false;
  }

  function atualizarBotaoLista() {
    const botao = el("botaoLista");
    if (!botao) return;
    const temPreview = previewCorrespondeAoFormulario();
    botao.hidden = !temPreview;
    botao.disabled = !temPreview || state.carregandoListas || state.adicionandoLista || listaBloqueadaPorIdentidade();
    botao.title = listaBloqueadaPorIdentidade() ? MENSAGEM_IDENTIDADE_LISTA_ML : "";
  }

  function ocultarDestinos() {
    setHidden("destinosView", true);
    const lista = el("destinosLista");
    if (lista) lista.innerHTML = "";
    state.destinosSelecionados = new Set();
    atualizarBotaoEnviar();
  }

  function limparPreviewAtual() {
    if (state.previewTimer) clearTimeout(state.previewTimer);
    fecharListaModal();
    state.previewTimer = null;
    state.previewOferta = null;
    state.previewKey = "";
    state.previewDesatualizado = false;
    state.salvandoOferta = false;
    state.ofertaSalvaId = "";
    state.saveIdempotencyKey = "";
    state.enviandoAgora = false;
    state.carregandoDestinos = false;
    state.destinos = [];
    state.previewEnviadoKey = "";
    state.envioIdempotencyKey = "";
    state.envioIdempotencyDestinosKey = "";
    ocultarDestinos();
    atualizarBotaoSalvar();
    atualizarBotaoEnviar();
    atualizarBotaoLista();
  }

  function agendarAtualizacaoPreview() {
    if (state.previewTimer) clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(() => {
      state.previewTimer = null;
      if (!state.previewDesatualizado || !state.auth?.token) return;
      void gerarPreview({ automatico: true });
    }, PREVIEW_DEBOUNCE_MS);
  }

  function limparSaveCompleto() {
    limparPreviewAtual();
    state.previewSalvoKey = "";
  }

  function ofertaPreviewParaSalvar(oferta = {}) {
    const {
      id: _id,
      clienteId: _clienteId,
      status: _status,
      criadoEm: _criadoEm,
      atualizadoEm: _atualizadoEm,
      ...campos
    } = oferta && typeof oferta === "object" ? oferta : {};
    return campos;
  }

  function novaChaveIdempotencia(prefixo = "capture") {
    const uuid = global.crypto?.randomUUID?.();
    if (uuid) return `${prefixo}-${uuid}`;
    return `${prefixo}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
  }

  function erroRedeAmbiguo(erro) {
    const status = Number(erro?.status || 0);
    return !status || status === 408;
  }

  function destinoSeguro(destino = {}) {
    const tipo = String(destino.tipo || "").toLowerCase();
    return {
      id: String(destino.id || "").trim(),
      nome: String(destino.nome || destino.identificacaoVisual || destino.id || "").trim(),
      tipo: ["telegram", "discord"].includes(tipo) ? tipo : "whatsapp",
      ativo: destino.ativo !== false,
      utilizavel: destino.utilizavel === true,
      motivoIndisponivel: String(destino.motivoIndisponivel || "").trim(),
      identificacaoVisual: String(destino.identificacaoVisual || "").trim()
    };
  }

  function tipoDestinoLabel(tipo = "") {
    if (tipo === "telegram") return "Telegram";
    if (tipo === "discord") return "Discord";
    return "WhatsApp";
  }

  function destinosUtilizaveis() {
    return state.destinos.filter((destino) => destino.id && destino.ativo && destino.utilizavel);
  }

  function marketplaceLabel(marketplace = "") {
    const valor = String(marketplace || "").toLowerCase();
    if (valor === "shopee") return "Shopee";
    if (valor === "amazon") return "Amazon";
    if (valor === "aliexpress") return "AliExpress";
    if (valor === "kabum") return "KaBuM";
    if (valor === "mercadolivre") return "Mercado Livre";
    if (valor === "magalu") return "Magalu";
    return "Marketplace";
  }

  function capturaUtilizavel(produto = {}) {
    const normalizado = produto.completo === true && !produto.requerConferencia;
    return normalizado && Boolean(produto.titulo && (produto.precoAtual || produto.precoMin) && produto.urlOriginal);
  }

  function motivoAmazonIncompleta(produto = {}, deteccao = {}) {
    if (String(produto.marketplace || "").toLowerCase() !== "amazon") return "";
    if (!produto.urlOriginal) return "url_ausente";
    const asin = deteccao.asin || asinSeguro(produto.urlOriginal);
    if (!asin) return "asin_ausente";
    if (!produto.titulo) return "titulo_ausente";
    if (!produto.precoAtual) return "preco_atual_ausente";
    if (!capturaUtilizavel(produto)) return "captura_incompleta";
    return "";
  }

  function renderizarDestinos() {
    const lista = el("destinosLista");
    if (!lista) return;
    lista.innerHTML = "";

    if (state.carregandoDestinos) {
      const vazio = document.createElement("p");
      vazio.className = "destino-vazio";
      vazio.textContent = "Carregando destinos...";
      lista.append(vazio);
      atualizarBotaoEnviar();
      return;
    }

    if (!state.destinos.length) {
      const vazio = document.createElement("p");
      vazio.className = "destino-vazio";
      vazio.textContent = "Nenhum destino disponivel.";
      lista.append(vazio);
      atualizarBotaoEnviar();
      return;
    }

    for (const destino of state.destinos) {
      const utilizavel = destino.id && destino.ativo && destino.utilizavel;
      const label = document.createElement("label");
      label.className = utilizavel ? "destino-opcao" : "destino-opcao indisponivel";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = destino.id;
      checkbox.disabled = !utilizavel;
      checkbox.checked = state.destinosSelecionados.has(destino.id);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          state.destinosSelecionados.add(destino.id);
        } else {
          state.destinosSelecionados.delete(destino.id);
        }
        atualizarBotaoEnviar();
      });

      const textoDestino = document.createElement("span");
      textoDestino.textContent = destino.nome || destino.identificacaoVisual || destino.id;
      const meta = document.createElement("span");
      meta.className = "destino-tipo";
      meta.textContent = utilizavel
        ? tipoDestinoLabel(destino.tipo)
        : `${tipoDestinoLabel(destino.tipo)} - ${destino.motivoIndisponivel || "indisponivel"}`;
      const corpo = document.createElement("span");
      corpo.append(textoDestino, meta);
      label.append(checkbox, corpo);
      lista.append(label);
    }

    atualizarBotaoEnviar();
  }

  function limparCapturaAgendada() {
    if (state.capturaTimer) {
      clearTimeout(state.capturaTimer);
      state.capturaTimer = null;
    }
  }

  function esperar(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function agendarCapturaAutomatica(delayMs = 700) {
    if (!state.auth?.token) return;
    limparCapturaAgendada();
    state.capturaTimer = setTimeout(() => {
      state.capturaTimer = null;
      void capturar({ automatico: true });
    }, delayMs);
  }

  function erroCanalMensagem(erro) {
    const mensagem = String(erro?.message || erro || "").toLowerCase();
    return mensagem.includes("receiving end does not exist") ||
      mensagem.includes("message channel closed") ||
      mensagem.includes("could not establish connection") ||
      mensagem.includes("extension context invalidated");
  }

  async function enviarTentativaCaptura(abaId, contexto = {}) {
    const inicio = agoraMs();
    const resposta = await chrome.tabs.sendMessage(abaId, { type: "OPTIMUS_CAPTURE_PAGE" });
    const produto = contrato.normalizarProdutoCapturado(resposta?.produto || {});
    logTiming("adapter_concluido", {
      marketplace: contexto.marketplace,
      asin: contexto.asin || asinSeguro(produto.urlOriginal),
      tentativa: contexto.tentativa,
      motivo: resposta?.motivo || motivoAmazonIncompleta(produto, contexto.deteccao),
      duracaoMs: duracaoMs(inicio),
      duracaoTotalMs: contexto.inicioCapturaMs ? duracaoMs(contexto.inicioCapturaMs) : undefined
    });
    return resposta;
  }

  async function enviarMensagemCapturaComRecuperacao(abaId, contexto = {}) {
    const amazon = contexto.marketplace === "amazon";
    try {
      const resposta = await enviarTentativaCaptura(abaId, { ...contexto, tentativa: 1 });
      const produto = contrato.normalizarProdutoCapturado(resposta?.produto || {});
      if (amazon) {
        const motivo = motivoAmazonIncompleta(produto, contexto.deteccao);
        if (!motivo) return resposta;
        logTiming("captura_incompleta", {
          marketplace: "amazon",
          asin: contexto.asin || asinSeguro(produto.urlOriginal),
          tentativa: 1,
          motivo,
          duracaoTotalMs: contexto.inicioCapturaMs ? duracaoMs(contexto.inicioCapturaMs) : undefined
        });
        for (let indice = 0; indice < AMAZON_RETRY_DELAYS_MS.length; indice += 1) {
          const delayMs = AMAZON_RETRY_DELAYS_MS[indice];
          logTiming("retry_amazon", {
            marketplace: "amazon",
            asin: contexto.asin || asinSeguro(produto.urlOriginal),
            tentativa: indice + 2,
            motivo,
            duracaoMs: delayMs,
            duracaoTotalMs: contexto.inicioCapturaMs ? duracaoMs(contexto.inicioCapturaMs) : undefined
          });
          await esperar(delayMs);
          if (typeof contexto.continua === "function" && !await contexto.continua()) {
            throw new Error("captura_cancelada_por_url");
          }
          const tentativa = await enviarTentativaCaptura(abaId, { ...contexto, tentativa: indice + 2 });
          const produtoTentativa = contrato.normalizarProdutoCapturado(tentativa?.produto || {});
          const motivoTentativa = motivoAmazonIncompleta(produtoTentativa, contexto.deteccao);
          if (!motivoTentativa) return tentativa;
          if (indice === AMAZON_RETRY_DELAYS_MS.length - 1) return tentativa;
        }
        return resposta;
      }
      if (resposta?.ok === false || !capturaUtilizavel(produto)) {
        await esperar(900);
        return enviarTentativaCaptura(abaId, { ...contexto, tentativa: 2 });
      }
      return resposta;
    } catch (erro) {
      if (!erroCanalMensagem(erro)) throw erro;
      await esperar(900);
      return enviarTentativaCaptura(abaId, { ...contexto, tentativa: 2 });
    }
  }

  async function abaPermaneceNaCaptura(abaId, urlCaptura) {
    const abaAtual = await abaAtiva();
    const deteccaoAtual = detector.detectarMarketplacePorUrl(abaAtual?.url || "");
    const urlAtual = deteccaoAtual.url || abaAtual?.url || "";
    return Boolean(abaAtual?.id === abaId && deteccaoAtual.suportado && urlAtual === urlCaptura);
  }

  function iniciarFlowCaptura(deteccao = {}, url = "") {
    const pendente = state.shortlinkPendente;
    if (pendente && pendente.marketplace === deteccao.marketplace) return pendente.flowId;
    if (state.captureFlowId && state.captureFlowUrl === url) return state.captureFlowId;
    state.captureFlowId = novaChaveIdempotencia("capture-flow");
    state.captureFlowUrl = url;
    return state.captureFlowId;
  }

  function aguardarUrlCanonica(abaId, deteccao, urlShortlink) {
    const flowId = state.captureFlowId;
    state.shortlinkPendente = { marketplace: deteccao.marketplace, flowId, url: urlShortlink };
    setTexto("estadoPagina", "Resolvendo página do produto...");
    setHidden("estadoPagina", false);
    registrarSaidaPrePreview("shortlink_aguardando_canonica", deteccao, urlShortlink);
    setTimeout(async () => {
      if (state.shortlinkPendente?.flowId !== flowId) return;
      const aba = await abaAtiva();
      if (!aba || aba.id !== abaId) return;
      const final = detector.detectarMarketplacePorUrl(aba.url || "");
      if (final.suportado && final.marketplace === deteccao.marketplace) {
        state.shortlinkPendente = null;
        void capturar({ forcar: true, preservarFormulario: true });
        return;
      }
      state.shortlinkPendente = null;
      registrarSaidaPrePreview("shortlink_sem_pdp_final", {
        marketplace: deteccao.marketplace,
        url: aba.url || ""
      }, aba.url || urlShortlink);
      setTexto("estadoPagina", "Não foi possível chegar à página do produto.");
      setTexto("statusLink", "shortlink_sem_pdp_final");
      setHidden("estadoPagina", false);
    }, 5000);
  }

  function prepararFichaVazia(opcoes = {}) {
    const preservarFormulario = opcoes.preservarFormulario === true;
    state.produto = null;
    if (preservarFormulario) {
      state.previewOferta = null;
      state.previewKey = "";
      state.previewDesatualizado = false;
      state.ofertaSalvaId = "";
      state.previewSalvoKey = "";
      state.saveIdempotencyKey = "";
      state.previewEnviadoKey = "";
      state.envioIdempotencyKey = "";
      state.envioIdempotencyDestinosKey = "";
      setHidden("previewView", true);
    } else {
      state.camposEditados.clear();
      limparPreviewAtual();
    }
    setHidden("emptyView", true);
    setHidden("estadoPagina", false);
    setHidden("produtoView", false);
    el("produtoImagem").src = "";
    el("produtoImagem").hidden = true;
    if (!preservarFormulario) {
      el("campoTitulo").value = "";
      el("campoPrecoAtual").value = "";
      el("campoPrecoAnterior").value = "";
      el("campoCupom").value = "";
      el("campoPrecoPix").value = "";
      el("campoPrecoMin").value = "";
      el("campoPrecoMax").value = "";
      el("campoParcelamento").value = "";
      el("campoObservacoes").value = "";
    }
    setHidden("camposMagaluOpcionais", true);
    atualizarResumoParcelamento();
    el("campoDesconto").value = "";
    setTexto("produtoMarketplace", "Marketplace");
    setTexto("statusProduto", "Produto ainda nao carregado");
    setTexto("statusLink", "Aguardando captura");
  }

  function preencherProduto(produto, opcoes = {}) {
    const preservarFormulario = opcoes.preservarFormulario === true;
    state.produto = contrato.normalizarProdutoCapturado(produto);
    const preservarObservacaoManual = Boolean(
      state.observacaoManualUrl &&
      state.observacaoManualUrl === state.produto.urlOriginal
    );
    if (!preservarObservacaoManual) {
      state.observacaoManualUrl = "";
      state.observacaoManualValor = "";
    }
    setHidden("emptyView", true);
    setHidden("estadoPagina", false);
    setHidden("produtoView", false);
    el("produtoImagem").src = state.produto.imagem || "";
    el("produtoImagem").hidden = !state.produto.imagem;
    el("campoTitulo").value = manterCampoManual("campoTitulo", state.produto.titulo || "", preservarFormulario);
    el("campoPrecoAtual").value = manterCampoManual("campoPrecoAtual", textoPrecoProduto(state.produto), preservarFormulario);
    el("campoPrecoAnterior").value = manterCampoManual("campoPrecoAnterior", formatarMoeda(state.produto.precoAnterior), preservarFormulario);
    el("campoCupom").value = manterCampoManual("campoCupom", state.produto.cupom || "", preservarFormulario);
    el("campoPrecoPix").value = manterCampoManual("campoPrecoPix", formatarMoeda(state.produto.precoPix), preservarFormulario);
    el("campoPrecoMin").value = manterCampoManual("campoPrecoMin", formatarMoeda(state.produto.precoMin), preservarFormulario);
    el("campoPrecoMax").value = manterCampoManual("campoPrecoMax", formatarMoeda(state.produto.precoMax), preservarFormulario);
    el("campoParcelamento").value = manterCampoManual("campoParcelamento", state.produto.parcelamento || "", preservarFormulario);
    atualizarResumoParcelamento();
    setHidden("camposMagaluOpcionais", state.produto.marketplace !== "magalu");
    setHidden("camposFaixaPreco", state.produto.marketplace !== "magalu");
    el("campoObservacoes").value = manterCampoManual("campoObservacoes", preservarObservacaoManual
      ? state.observacaoManualValor
      : (state.produto.observacoes || ""), preservarFormulario);
    el("campoDesconto").value = manterCampoManual("campoDesconto", state.produto.descontoPercentual ? `${state.produto.descontoPercentual}%` : "", preservarFormulario);
    setTexto("produtoMarketplace", marketplaceLabel(state.produto.marketplace));
    setTexto("statusProduto", capturaUtilizavel(state.produto) ? "Produto capturado" : "Captura incompleta");
    setTexto("statusLink", capturaUtilizavel(state.produto) ? "Preparando oferta..." : "Nao foi possivel preparar a oferta");
    return state.produto;
  }

  async function abaAtiva() {
    const abas = await chrome.tabs.query({ active: true, currentWindow: true });
    return abas?.[0] || null;
  }

  function mostrarEstadoVazio() {
    state.produto = null;
    limparSaveCompleto();
    setHidden("produtoView", true);
    setHidden("previewView", true);
    setHidden("estadoPagina", true);
    setHidden("emptyView", false);
  }

  async function capturar(opcoes = {}) {
    const automatico = opcoes.automatico === true;
    const forcar = opcoes.forcar === true;
    if (state.capturando && !forcar) {
      state.capturaPendente = true;
      return;
    }
    const inicioCapturaMs = agoraMs();
    const capturaExecucaoId = state.capturaExecucaoId + 1;
    state.capturaExecucaoId = capturaExecucaoId;
    state.capturando = true;
    state.capturaPendente = false;
    setHidden("previewView", true);
    setTexto("estadoPagina", "Identificando oferta...");
    setHidden("estadoPagina", false);
    setHidden("emptyView", true);

    try {
      const aba = await abaAtiva();
      if (!aba?.id || !aba.url) {
        registrarSaidaPrePreview("marketplace_nao_detectado", {}, "");
        mostrarEstadoVazio();
        return;
      }

      const deteccao = detector.detectarMarketplacePorUrl(aba.url);
      const veioDeShortlink = Boolean(state.shortlinkPendente?.marketplace === deteccao.marketplace);
      iniciarFlowCaptura(deteccao, aba.url);
      logTiming("captura_inicio", {
        marketplace: deteccao.marketplace || "",
        asin: deteccao.asin || asinSeguro(aba.url),
        tentativa: 1
      });
      if (!deteccao.suportado) {
        if (deteccao.reconhecido === true && deteccao.requerUrlCanonica === true) {
          aguardarUrlCanonica(aba.id, deteccao, aba.url);
          return;
        }
        registrarSaidaPrePreview(deteccao.marketplace ? "url_nao_suportada" : "marketplace_nao_detectado", deteccao, aba.url);
        state.ultimaUrlCapturada = "";
        state.ultimoPreviewKey = "";
        mostrarEstadoVazio();
        return;
      }

      const urlCaptura = deteccao.url || aba.url;
      if (veioDeShortlink) {
        state.shortlinkPendente = null;
        state.captureFlowUrl = urlCaptura;
      }
      if (automatico && !forcar && state.ultimaUrlCapturada === urlCaptura && state.produto?.urlOriginal === urlCaptura) {
        if (capturaUtilizavel(state.produto)) {
          renderizarPreviewVisual();
          setHidden("previewView", false);
          const previewKeyAtual = chavePreview(produtoEditado());
          if (!previewCorrespondeAoFormulario() || state.ultimoPreviewKey !== previewKeyAtual) {
            setTexto("estadoPagina", "Preparando oferta...");
            await gerarPreview({ automatico: true });
          } else {
            setTexto("estadoPagina", "Oferta pronta");
          }
        } else {
          setTexto("estadoPagina", "Nao foi possivel capturar este produto.");
        }
        return;
      }
      const preservarFormulario = opcoes.preservarFormulario === true || veioDeShortlink;
      prepararFichaVazia({ preservarFormulario });
      const resposta = await enviarMensagemCapturaComRecuperacao(aba.id, {
        marketplace: deteccao.marketplace,
        asin: deteccao.asin || asinSeguro(urlCaptura),
        deteccao,
        inicioCapturaMs,
        continua: async () => state.capturaExecucaoId === capturaExecucaoId && await abaPermaneceNaCaptura(aba.id, urlCaptura)
      });
      if (!await abaPermaneceNaCaptura(aba.id, urlCaptura)) {
        registrarSaidaPrePreview("url_nao_suportada", deteccao, urlCaptura);
        state.capturaPendente = true;
        return;
      }
      if (!resposta?.produto) {
        registrarSaidaPrePreview("content_script_indisponivel", deteccao, urlCaptura);
        setTexto("estadoPagina", "Nao foi possivel capturar este produto.");
        return;
      }
      const produtoNormalizado = contrato.normalizarProdutoCapturado(resposta.produto);
      const motivoAmazon = deteccao.marketplace === "amazon"
        ? motivoAmazonIncompleta(produtoNormalizado, deteccao)
        : "";
      if (motivoAmazon) {
        registrarSaidaPrePreview("captura_incompleta", deteccao, urlCaptura);
        state.ultimaUrlCapturada = "";
        setTexto("estadoPagina", "Nao foi possivel capturar este produto.");
        setTexto("statusProduto", "Captura incompleta");
        setTexto("statusLink", "Aguardando dados da Amazon");
        logTiming("captura_incompleta", {
          marketplace: "amazon",
          asin: deteccao.asin || asinSeguro(produtoNormalizado.urlOriginal),
          motivo: motivoAmazon,
          duracaoTotalMs: duracaoMs(inicioCapturaMs)
        });
        return;
      }
      const produto = preencherProduto(resposta.produto, { preservarFormulario });
      if (!await abaPermaneceNaCaptura(aba.id, urlCaptura)) {
        registrarSaidaPrePreview("url_nao_suportada", deteccao, urlCaptura);
        state.capturaPendente = true;
        return;
      }
      if (!capturaUtilizavel(produto)) {
        registrarSaidaPrePreview("captura_incompleta", deteccao, urlCaptura);
        state.ultimaUrlCapturada = "";
        setTexto("estadoPagina", "Nao foi possivel capturar este produto.");
        return;
      }
      renderizarPreviewVisual();
      setHidden("previewView", false);
      atualizarBotaoSalvar();
      atualizarBotaoEnviar();
      atualizarBotaoLista();
      state.ultimaUrlCapturada = produto.urlOriginal || urlCaptura;
      logTiming("captura_local_valida", {
        marketplace: produto.marketplace,
        asin: deteccao.asin || asinSeguro(produto.urlOriginal),
        duracaoTotalMs: duracaoMs(inicioCapturaMs)
      });
      setTexto("estadoPagina", "Preparando oferta...");
      await gerarPreview({ automatico: true, inicioCapturaMs, preservarDestinos: preservarFormulario });
    } catch (erro) {
      registrarSaidaPrePreview("excecao_pre_preview", {}, "");
      logTiming("excecao_pre_preview", { motivo: String(erro?.message || "erro").slice(0, 120), flowId: state.captureFlowId });
      setTexto("estadoPagina", "Nao foi possivel capturar este produto.");
    } finally {
      state.capturando = false;
      if (state.capturaPendente && state.auth?.token) {
        state.capturaPendente = false;
        agendarCapturaAutomatica(120);
      }
    }
  }

  function produtoEditado() {
    const descontoEditado = state.camposEditados.has("campoDesconto");
    return contrato.normalizarProdutoCapturado({
      ...(state.produto || {}),
      titulo: valor("campoTitulo"),
      precoAtual: valor("campoPrecoAtual"),
      precoAnterior: valor("campoPrecoAnterior"),
      descontoPercentual: valor("campoDesconto"),
      descontoPercentualOrigem: descontoEditado ? "manual" : state.produto?.descontoPercentualOrigem,
      precoPix: valorOpcionalEditado("campoPrecoPix", state.produto?.precoPix),
      precoMin: valorOpcionalEditado("campoPrecoMin", state.produto?.precoMin),
      precoMax: valorOpcionalEditado("campoPrecoMax", state.produto?.precoMax),
      temVariacaoPreco: state.produto?.temVariacaoPreco === true || Boolean(
        valorOpcionalEditado("campoPrecoMin", state.produto?.precoMin) &&
        valorOpcionalEditado("campoPrecoMax", state.produto?.precoMax)
      ),
      parcelamento: valorOpcionalEditado("campoParcelamento", state.produto?.parcelamento),
      cupom: valor("campoCupom"),
      observacoes: valor("campoObservacoes")
    });
  }

  function invalidarPreviewPorEdicao() {
    state.previewDesatualizado = true;
    renderizarPreviewVisual();
    setTexto("estadoPagina", "Preview desatualizado");
    setTexto("statusLink", "Preview desatualizado");
    setHidden("botaoPreview", false);
    atualizarBotaoSalvar();
    atualizarBotaoEnviar();
    atualizarBotaoLista();
    agendarAtualizacaoPreview();
  }

  function mostrarFeedbackLista(mensagem = "", tipo = "") {
    const feedback = el("listaModalFeedback");
    if (!feedback) return;
    feedback.hidden = !mensagem;
    feedback.textContent = mensagem;
    feedback.dataset.tipo = tipo;
  }

  async function notificarSelecao(payload = {}) {
    const batch = state.selectionBatch;
    if (!batch?.sourceTabId || !batch?.requestId) return;
    try {
      await chrome.tabs.sendMessage(batch.sourceTabId, {
        type: "OPTIMUS_SELECTION_PROGRESS",
        requestId: batch.requestId,
        ...payload
      });
    } catch {
      // A aba de origem pode ter sido fechada; o processamento continua no painel.
    }
  }

  function esperarAbaCompleta(tabId, timeoutMs = 25000) {
    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error, tab) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        chrome.tabs.onUpdated?.removeListener?.(onUpdated);
        error ? reject(error) : resolve(tab);
      };
      const onUpdated = (updatedId, changeInfo, tab) => {
        if (updatedId === tabId && changeInfo?.status === "complete") finish(null, tab);
      };
      const timeout = setTimeout(() => finish(new Error("selection_tab_timeout")), timeoutMs);
      chrome.tabs.onUpdated?.addListener?.(onUpdated);
      Promise.resolve(chrome.tabs.get(tabId)).then((tab) => {
        if (tab?.status === "complete") finish(null, tab);
      }).catch((error) => finish(error));
    });
  }

  async function processarItemSelecionado(item, listaId, itemIndex = -1) {
    let tab = null;
    let abaOriginalId = null;
    try {
      const shopee = item.marketplace === "shopee";
      if (shopee) abaOriginalId = (await abaAtiva())?.id || null;
      tab = await chrome.tabs.create({ url: item.url, active: shopee });
      await esperarAbaCompleta(tab.id);
      tab = await chrome.tabs.get(tab.id);
      const deteccao = detector.detectarMarketplacePorUrl(tab?.url || item.url);
      if (!deteccao.suportado || deteccao.marketplace !== item.marketplace) throw new Error("selection_product_url_invalid");
      const contextoCaptura = {
        marketplace: deteccao.marketplace,
        asin: deteccao.asin || asinSeguro(deteccao.url),
        deteccao,
        inicioCapturaMs: agoraMs(),
        continua: async () => {
          try {
            const atual = await chrome.tabs.get(tab.id);
            const vigente = detector.detectarMarketplacePorUrl(atual?.url || "");
            return vigente.suportado && vigente.marketplace === item.marketplace;
          } catch { return false; }
        }
      };
      if (shopee) {
        try {
          await chrome.tabs.sendMessage(tab.id, {
            type: "OPTIMUS_SHOPEE_SELECTION_READINESS_WAIT",
            timeoutMs: 3500,
            intervalMs: 250
          });
        } catch {
          // Se a aba perder o content script, mantém o Capture oficial como fallback.
        }
      }
      const resposta = await enviarMensagemCapturaComRecuperacao(tab.id, contextoCaptura);
      const produto = contrato.normalizarProdutoCapturado(resposta?.produto || {});
      if (!capturaUtilizavel(produto) || motivoAmazonIncompleta(produto, deteccao)) throw new Error("selection_capture_incomplete");
      const flowId = novaChaveIdempotencia("selection-flow");
      const preview = await api.gerarPreviewCapture(state.auth.token, contrato.payloadPreview(produto), flowId);
      const oferta = ofertaPreviewParaSalvar(preview?.oferta || {});
      if (!oferta?.titulo || oferta?.listaCaptura?.elegivel === false) throw new Error("selection_offer_not_list_eligible");
      await api.adicionarCapturaListaManualV2(state.auth.token, listaId, oferta);
      return "added";
    } catch (erro) {
      const duplicate = erro?.status === 409 && String(erro?.message || erro?.body?.motivo || "") === "item_ja_na_lista";
      return duplicate ? "existing" : "error";
    } finally {
      if (tab?.id) {
        try { await chrome.tabs.remove(tab.id); } catch { /* aba já fechada */ }
      }
      if (abaOriginalId) {
        try { await chrome.tabs.update(abaOriginalId, { active: true }); } catch { /* aba original pode ter sido fechada */ }
      }
    }
  }

  async function processarSelecaoEmLista(lista) {
    if (!state.selectionBatch || state.selectionProcessing || !bulkListRunner) return;
    const batch = state.selectionBatch;
    state.selectionProcessing = true;
    state.adicionandoLista = true;
    el("adicionarListaExistente").disabled = true;
    mostrarFeedbackLista(`Adicionando... 0/${batch.items.length}`, "");
    try {
      let shopeeLane = Promise.resolve();
      const processItem = (item, itemIndex) => {
        if (item.marketplace !== "shopee") return processarItemSelecionado(item, lista.id, itemIndex);
        const current = shopeeLane.catch(() => {}).then(() => processarItemSelecionado(item, lista.id, itemIndex));
        shopeeLane = current.catch(() => {});
        return current;
      };
      const summary = await bulkListRunner.run({
        items: batch.items,
        concurrency: 2,
        processItem,
        onProgress: async (progress) => {
          mostrarFeedbackLista(`Adicionando... ${progress.completed}/${progress.total}`, "");
          await notificarSelecao({ completed: progress.completed, total: progress.total });
        }
      });
      mostrarFeedbackLista(`Adicionados ${summary.added} | Já existentes ${summary.existing} | Erro ${summary.errors}`,
        summary.errors ? "erro" : "sucesso");
      await notificarSelecao({ done: true, summary });
      state.selectionBatch = null;
      try { await chrome.storage.session.remove(bulkListRunner.SESSION_KEY); } catch { /* resultado já terminal no painel */ }
      setTexto("listaModalTitulo", "Adicionar à lista");
      setHidden("abrirCriarLista", false);
    } finally {
      state.selectionProcessing = false;
      state.adicionandoLista = false;
      el("adicionarListaExistente").disabled = !state.listaSelecionadaId;
    }
  }

  async function restaurarSelecaoPendente() {
    if (!bulkListRunner || !state.auth?.token || state.selectionProcessing || state.selectionRestoring) return;
    state.selectionRestoring = true;
    try {
      const stored = await chrome.storage.session.get(bulkListRunner.SESSION_KEY);
      const batch = stored?.[bulkListRunner.SESSION_KEY];
      if (!batch?.requestId || !Array.isArray(batch.items) || !batch.items.length || batch.items.length > 30) return;
      state.selectionBatch = batch;
      await abrirListaModal({ selection: true, createList: batch.createList === true });
    } finally {
      state.selectionRestoring = false;
    }
  }

  function registrarSelecaoStorage() {
    if (state.selectionStorageListenerRegistered || !chrome.storage?.onChanged) return;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "session" && changes[bulkListRunner?.SESSION_KEY]?.newValue) void restaurarSelecaoPendente();
    });
    state.selectionStorageListenerRegistered = true;
  }

  function renderizarListas() {
    const container = el("listasDisponiveis");
    if (!container) return;
    container.innerHTML = "";
    if (state.carregandoListas) {
      const carregando = document.createElement("p");
      carregando.textContent = "Carregando listas...";
      container.append(carregando);
      return;
    }
    if (!state.listas.length) {
      const vazio = document.createElement("p");
      vazio.textContent = "Nenhuma lista criada.";
      container.append(vazio);
      return;
    }
    for (const lista of state.listas) {
      const opcao = document.createElement("label");
      const radio = document.createElement("input");
      const nome = document.createElement("span");
      opcao.className = "lista-opcao";
      radio.type = "radio";
      radio.name = "listaDestino";
      radio.value = String(lista.id || "");
      radio.checked = radio.value === state.listaSelecionadaId;
      radio.addEventListener("change", () => {
        state.listaSelecionadaId = radio.value;
        el("adicionarListaExistente").disabled = !state.listaSelecionadaId || state.adicionandoLista;
      });
      nome.textContent = String(lista.nome || "Lista");
      opcao.append(radio, nome);
      container.append(opcao);
    }
    el("adicionarListaExistente").disabled = !state.listaSelecionadaId || state.adicionandoLista;
  }

  function fecharListaModal() {
    if (state.selectionProcessing) return;
    if (state.selectionBatch && bulkListRunner) {
      void notificarSelecao({ done: true, summary: { added: 0, existing: 0, errors: 0 }, cancelled: true });
      void chrome.storage.session.remove(bulkListRunner.SESSION_KEY);
      state.selectionBatch = null;
    }
    setHidden("listaModal", true);
    setTexto("listaModalTitulo", "Adicionar à lista");
    setHidden("abrirCriarLista", false);
    state.listaSelecionadaId = "";
    state.carregandoListas = false;
    mostrarFeedbackLista();
    atualizarBotaoLista();
  }

  function mostrarCriacaoLista(criar = true) {
    setHidden("listaExistenteView", criar);
    setHidden("criarListaView", !criar);
    mostrarFeedbackLista();
    if (criar) el("nomeNovaLista")?.focus?.();
  }

  async function abrirListaModal(opcoes = {}) {
    const selection = opcoes.selection === true && Boolean(state.selectionBatch);
    if (!state.auth?.token || (!selection && !previewCorrespondeAoFormulario()) || state.carregandoListas) return;
    if (!selection && listaBloqueadaPorIdentidade()) return;
    setTexto("listaModalTitulo", selection ? `Adicionar ${state.selectionBatch.items.length} produtos à lista` : "Adicionar à lista");
    setHidden("abrirCriarLista", selection);
    setHidden("listaModal", false);
    mostrarCriacaoLista(selection && opcoes.createList === true);
    state.listas = [];
    state.listaSelecionadaId = "";
    state.carregandoListas = true;
    mostrarFeedbackLista();
    renderizarListas();
    atualizarBotaoLista();
    try {
      const resposta = await api.listarListasManualV2(state.auth.token);
      state.listas = Array.isArray(resposta?.listas) ? resposta.listas : [];
    } catch (erro) {
      if (erro?.status === 401) {
        fecharListaModal();
        await auth.sair();
        state.auth = null;
        renderAuth();
        return;
      }
      mostrarFeedbackLista("Nao foi possivel carregar suas listas.", "erro");
    } finally {
      state.carregandoListas = false;
      renderizarListas();
      atualizarBotaoLista();
    }
  }

  async function adicionarOfertaNaLista(listaId, nomeLista) {
    if (!state.auth?.token || !previewCorrespondeAoFormulario() || state.adicionandoLista) return false;
    if (listaBloqueadaPorIdentidade()) {
      mostrarFeedbackLista(MENSAGEM_IDENTIDADE_LISTA_ML, "erro");
      return false;
    }
    const previewKey = state.previewKey;
    state.adicionandoLista = true;
    el("adicionarListaExistente").disabled = true;
    el("criarEAdicionarLista").disabled = true;
    atualizarBotaoLista();
    mostrarFeedbackLista("Adicionando...", "");
    try {
      const oferta = ofertaPreviewParaSalvar(state.previewOferta);
      if (state.previewKey !== previewKey) throw new Error("preview_alterado");
      await api.adicionarCapturaListaManualV2(state.auth.token, listaId, oferta);
      if (state.previewKey !== previewKey) throw new Error("preview_alterado");
      mostrarFeedbackLista(`Adicionado à ${String(nomeLista || "lista")}`, "sucesso");
      return true;
    } catch (erro) {
      if (erro?.status === 401) {
        fecharListaModal();
        await auth.sair();
        state.auth = null;
        renderAuth();
        return false;
      }
      const jaExiste = erro?.status === 409 && String(erro?.message || erro?.body?.motivo || "") === "item_ja_na_lista";
      const semIdentidade = String(erro?.body?.motivo || erro?.message || "") === "produto_sem_identidade_operacional";
      if (semIdentidade && state.previewOferta?.marketplace === "mercadolivre") {
        mostrarFeedbackLista(MENSAGEM_IDENTIDADE_LISTA_ML, "erro");
        return false;
      }
      mostrarFeedbackLista(jaExiste ? "Esta oferta ja esta nesta lista" : "Nao foi possivel adicionar a oferta.", jaExiste ? "" : "erro");
      return false;
    } finally {
      state.adicionandoLista = false;
      el("criarEAdicionarLista").disabled = false;
      el("adicionarListaExistente").disabled = !state.listaSelecionadaId;
      atualizarBotaoLista();
    }
  }

  async function adicionarListaExistente() {
    const lista = state.listas.find((item) => String(item?.id || "") === state.listaSelecionadaId);
    if (!lista) return;
    if (state.selectionBatch) {
      await processarSelecaoEmLista(lista);
      return;
    }
    await adicionarOfertaNaLista(lista.id, lista.nome);
  }

  async function criarEAdicionarLista() {
    const nome = valor("nomeNovaLista").trim();
    if (!nome || state.adicionandoLista) {
      mostrarFeedbackLista("Informe o nome da lista.", "erro");
      return;
    }
    state.adicionandoLista = true;
    el("criarEAdicionarLista").disabled = true;
    atualizarBotaoLista();
    mostrarFeedbackLista("Criando lista...", "");
    let lista;
    try {
      const resposta = await api.criarListaManualV2(state.auth.token, nome);
      lista = resposta?.lista;
      if (!lista?.id) throw new Error("lista_criada_sem_id");
    } catch (erro) {
      state.adicionandoLista = false;
      el("criarEAdicionarLista").disabled = false;
      atualizarBotaoLista();
      mostrarFeedbackLista("Nao foi possivel criar a lista.", "erro");
      return;
    }
    state.adicionandoLista = false;
    state.listas = [...state.listas, lista];
    state.listaSelecionadaId = String(lista.id);
    renderizarListas();
    if (state.selectionBatch) {
      await processarSelecaoEmLista(lista);
      return;
    }
    const adicionou = await adicionarOfertaNaLista(lista.id, lista.nome || nome);
    if (adicionou) {
      mostrarFeedbackLista(`Lista "${String(lista.nome || nome)}" criada e oferta adicionada`, "sucesso");
    } else {
      mostrarFeedbackLista(`Lista "${String(lista.nome || nome)}" criada, mas a oferta nao foi adicionada.`, "erro");
    }
  }

  function invalidarPreviewPorObservacaoManual() {
    state.observacaoManualUrl = String(state.produto?.urlOriginal || "").trim();
    state.observacaoManualValor = valor("campoObservacoes");
    invalidarPreviewPorEdicao();
  }

  async function gerarPreview(opcoes = {}) {
    const automatico = opcoes.automatico === true;
    if (!state.auth?.token) return;
    if (state.shortlinkPendente) {
      registrarSaidaPrePreview("shortlink_aguardando_canonica", {
        marketplace: state.shortlinkPendente.marketplace,
        url: state.shortlinkPendente.url
      }, state.shortlinkPendente.url);
      setTexto("statusLink", "Resolvendo página do produto...");
      return;
    }
    if (state.enviandoPreview) {
      if (automatico) state.previewPendente = true;
      return;
    }
    const produto = produtoEditado();
    if (!produto.precoAtual && !produto.precoMin) {
      registrarSaidaPrePreview("captura_incompleta", { marketplace: produto.marketplace }, produto.urlOriginal);
      setTexto("statusProduto", "Captura incompleta");
      setTexto("statusLink", automatico ? "Nao foi possivel preparar a oferta" : "Preco precisa de conferencia.");
      return;
    }
    const previewKey = chavePreview(produto);
    if (automatico && state.ultimoPreviewKey === previewKey && previewCorrespondeAoFormulario()) {
      return;
    }
    state.enviandoPreview = true;
    el("botaoPreview").disabled = true;
    setTexto("estadoPagina", "Preparando oferta...");
    setTexto("statusLink", "Preparando oferta...");
    try {
      const inicioPostMs = agoraMs();
      logTiming("preview_post_inicio", {
        marketplace: produto.marketplace,
        asin: asinSeguro(produto.urlOriginal),
        duracaoTotalMs: opcoes.inicioCapturaMs ? duracaoMs(opcoes.inicioCapturaMs) : undefined
      });
      const resposta = await api.gerarPreviewCapture(state.auth.token, contrato.payloadPreview(produto), state.captureFlowId);
      logTiming("preview_post_fim", {
        marketplace: produto.marketplace,
        asin: asinSeguro(produto.urlOriginal),
        duracaoMs: duracaoMs(inicioPostMs),
        duracaoTotalMs: opcoes.inicioCapturaMs ? duracaoMs(opcoes.inicioCapturaMs) : undefined
      });
      if (chavePreview(produtoEditado()) !== previewKey) {
        state.previewPendente = true;
        return;
      }
      const oferta = resposta?.oferta || {};
      state.ultimoPreviewKey = previewKey;
      state.previewOferta = ofertaPreviewParaSalvar(oferta);
      if (state.previewKey !== previewKey) {
        state.saveIdempotencyKey = novaChaveIdempotencia("save");
        state.envioIdempotencyKey = "";
        state.envioIdempotencyDestinosKey = "";
      }
      state.previewKey = previewKey;
      state.previewDesatualizado = false;
      renderizarPreviewVisual();
      setHidden("previewView", false);
      setHidden("botaoPreview", true);
      if (state.previewSalvoKey !== previewKey) {
        state.ofertaSalvaId = "";
      }
      if (state.previewEnviadoKey !== previewKey) {
        state.previewEnviadoKey = "";
      }
      if (opcoes.preservarDestinos !== true) ocultarDestinos();
      atualizarBotaoSalvar();
      atualizarBotaoEnviar();
      atualizarBotaoLista();
      setTexto("estadoPagina", listaBloqueadaPorIdentidade() ? "Oferta pronta para salvar; indisponível para Lista" : "Oferta pronta");
      setTexto("statusLink", listaBloqueadaPorIdentidade() ? MENSAGEM_IDENTIDADE_LISTA_ML : "Oferta pronta");
      logTiming("preview_pronto", {
        marketplace: produto.marketplace,
        asin: asinSeguro(produto.urlOriginal),
        duracaoTotalMs: opcoes.inicioCapturaMs ? duracaoMs(opcoes.inicioCapturaMs) : undefined
      });
    } catch (erro) {
      if (erro?.status === 401) {
        await auth.sair();
        state.auth = null;
        renderAuth();
        return;
      }
      setTexto("estadoPagina", "Nao foi possivel preparar a oferta.");
      setTexto("statusLink", automatico
        ? "Nao foi possivel atualizar o preview"
        : `Erro: ${String(erro?.message || "preview_falhou").slice(0, 90)}`);
      setHidden("botaoPreview", false);
    } finally {
      state.enviandoPreview = false;
      el("botaoPreview").disabled = false;
      if (state.previewPendente && state.auth?.token) {
        state.previewPendente = false;
        void gerarPreview({ automatico: true });
      }
    }
  }

  async function salvarPreviewAtual() {
    if (!state.auth?.token || !previewCorrespondeAoFormulario()) return "";
    if (state.ofertaSalvaId && previewSalvoAtual()) return state.ofertaSalvaId;
    if (state.salvandoOferta) throw new Error("salvamento_em_andamento");
    const previewKey = state.previewKey;
    const oferta = ofertaPreviewParaSalvar(state.previewOferta);
    const chaveIdempotencia = state.saveIdempotencyKey || novaChaveIdempotencia("save");
    state.saveIdempotencyKey = chaveIdempotencia;
    state.salvandoOferta = true;
    atualizarBotaoSalvar();
    atualizarBotaoEnviar();

    try {
      let resposta;
      try {
        resposta = await api.salvarOfertaManualV2(state.auth.token, oferta, chaveIdempotencia, state.captureFlowId);
      } catch (erro) {
        if (!erroRedeAmbiguo(erro)) throw erro;
        setTexto("statusLink", "Nao foi possivel confirmar o salvamento. Verificando...");
        resposta = await api.salvarOfertaManualV2(state.auth.token, oferta, chaveIdempotencia, state.captureFlowId);
      }
      if (state.previewKey !== previewKey) throw new Error("preview_alterado");
      const ofertaId = String(resposta?.oferta?.id || "");
      if (!ofertaId) throw new Error("oferta_salva_sem_id");
      state.ofertaSalvaId = ofertaId;
      state.previewSalvoKey = previewKey;
      return ofertaId;
    } finally {
      state.salvandoOferta = false;
      atualizarBotaoSalvar();
      atualizarBotaoEnviar();
    }
  }

  async function salvarNoOptimus() {
    if (!state.auth?.token || state.salvandoOferta) return;
    if (!previewCorrespondeAoFormulario() || previewSalvoAtual()) {
      atualizarBotaoSalvar();
      return;
    }

    setTexto("statusLink", "Salvando...");

    try {
      await salvarPreviewAtual();
      setTexto("statusLink", "Salvo na Galeria do Optimus");
    } catch (erro) {
      if (erro?.status === 401) {
        await auth.sair();
        state.auth = null;
        renderAuth();
        return;
      }
      if (erro?.body?.erro === "idempotency_conflict") {
        setTexto("statusLink", "Os dados da oferta mudaram durante o salvamento. Atualize a captura e tente novamente.");
      } else {
        setTexto("statusLink", "Nao foi possivel salvar. Tente novamente.");
      }
    } finally {
      atualizarBotaoSalvar();
      atualizarBotaoEnviar();
    }
  }

  async function abrirSeletorEnvio() {
    if (!state.auth?.token || !previewCorrespondeAoFormulario() || state.enviandoAgora || previewEnviadoAtual()) {
      atualizarBotaoEnviar();
      return;
    }

    setHidden("destinosView", false);
    state.carregandoDestinos = true;
    state.destinos = [];
    state.destinosSelecionados = new Set();
    setTexto("statusLink", "Carregando destinos...");
    renderizarDestinos();
    atualizarBotaoEnviar();

    try {
      const resposta = await api.listarDestinosManualV2(state.auth.token);
      state.destinos = Array.isArray(resposta?.destinos)
        ? resposta.destinos.map(destinoSeguro).filter((destino) => destino.id)
        : [];
      setTexto("statusLink", destinosUtilizaveis().length
        ? "Selecione os destinos para enviar."
        : "Nenhum destino disponivel.");
    } catch (erro) {
      if (erro?.status === 401) {
        await auth.sair();
        state.auth = null;
        renderAuth();
        return;
      }
      setTexto("statusLink", "Nao foi possivel carregar destinos.");
    } finally {
      state.carregandoDestinos = false;
      renderizarDestinos();
      atualizarBotaoEnviar();
    }
  }

  async function confirmarEnviarAgora() {
    if (!state.auth?.token || !previewCorrespondeAoFormulario() || state.enviandoAgora || previewEnviadoAtual()) return;
    const idsUtilizaveis = new Set(destinosUtilizaveis().map((destino) => destino.id));
    const destinosIds = Array.from(state.destinosSelecionados).filter((id) => idsUtilizaveis.has(id));
    if (!destinosIds.length) {
      setTexto("statusLink", "Selecione ao menos um destino.");
      atualizarBotaoEnviar();
      return;
    }

    const previewKey = state.previewKey;
    const destinosAssinatura = destinosIds.slice().sort().join(",");
    if (!state.envioIdempotencyKey || state.envioIdempotencyDestinosKey !== destinosAssinatura) {
      state.envioIdempotencyKey = novaChaveIdempotencia("send");
      state.envioIdempotencyDestinosKey = destinosAssinatura;
    }
    const chaveEnvio = state.envioIdempotencyKey;
    state.enviandoAgora = true;
    setTexto("statusLink", "Enviando...");
    atualizarBotaoEnviar();
    atualizarBotaoSalvar();

    try {
      const ofertaId = await salvarPreviewAtual();
      if (!ofertaId) throw new Error("oferta_nao_salva");
      if (state.previewKey !== previewKey) throw new Error("preview_alterado");
      let resposta;
      try {
        resposta = await api.enviarAgoraManualV2(state.auth.token, ofertaId, destinosIds, chaveEnvio, state.captureFlowId);
      } catch (erro) {
        if (!erroRedeAmbiguo(erro)) throw erro;
        setTexto("statusLink", "Nao foi possivel confirmar o envio. Verificando...");
        resposta = await api.enviarAgoraManualV2(state.auth.token, ofertaId, destinosIds, chaveEnvio, state.captureFlowId);
      }
      if (state.previewKey !== previewKey) return;
      const envio = resposta?.envio || {};
      const enviados = Number(envio.enviados || 0);
      const erros = Number(envio.erros || 0);
      if (resposta?.envioSolicitado === true) {
        state.previewEnviadoKey = previewKey;
        ocultarDestinos();
        setTexto("statusLink", "Envio ja solicitado. Acompanhe no Historico.");
        return;
      }
      if (enviados > 0) {
        state.previewEnviadoKey = previewKey;
        ocultarDestinos();
      }
      setTexto("statusLink", erros > 0
        ? `Enviado: ${enviados} • Erros: ${erros}`
        : `Enviado para ${enviados} destino(s)`);
    } catch (erro) {
      if (erro?.status === 401) {
        await auth.sair();
        state.auth = null;
        renderAuth();
        return;
      }
      if (erro?.body?.erro === "manual_v2_envio_resultado_indeterminado") {
        setTexto("statusLink", "Envio pendente de confirmacao. Verifique o Historico antes de tentar novamente.");
      } else {
        setTexto("statusLink", `Nao foi possivel enviar: ${String(erro?.message || "envio_falhou").slice(0, 80)}`);
      }
    } finally {
      state.enviandoAgora = false;
      atualizarBotaoEnviar();
      atualizarBotaoSalvar();
    }
  }

  async function acionarEnviarAgora() {
    if (!state.auth?.token || !previewCorrespondeAoFormulario() || state.enviandoAgora || previewEnviadoAtual()) {
      atualizarBotaoEnviar();
      return;
    }
    const destinosView = el("destinosView");
    if (!destinosView || destinosView.hidden) {
      await abrirSeletorEnvio();
      return;
    }
    await confirmarEnviarAgora();
  }

  function renderAuth() {
    atualizarBotaoInstagram();
    const autenticado = Boolean(state.auth?.token);
    setBodyState(autenticado ? "autenticado" : "desconectado");
    setHidden("topo", !autenticado);
    setHidden("loginView", autenticado);
    setHidden("captureView", !autenticado);
    setHidden("botaoSair", !autenticado);
    if (autenticado) {
      const usuario = state.auth.usuario || {};
      const nome = usuario.nome || usuario.email || usuario.id || "Workspace conectado";
      setTexto("statusConexao", `Conectado - ${nome}`);
      setTexto("usuarioResumo", "Produto atual");
      if (!state.capturaInicialExecutada) {
        state.capturaInicialExecutada = true;
        void capturar();
      }
      void carregarOportunidades();
    } else {
      state.capturaInicialExecutada = false;
      setTexto("statusConexao", "Desconectado");
      setHidden("emptyView", true);
      setHidden("produtoView", true);
      setHidden("previewView", true);
      fecharPopoverOportunidades();
    }
  }

  async function conectarComOptimus() {
    if (state.conectando) return;
    setHidden("loginErro", true);
    setHidden("handoffStatus", false);
    state.conectando = true;
    el("botaoConectar").disabled = true;
    try {
      state.auth = await auth.conectarComOptimus({
        onStatus: (mensagem) => setTexto("handoffStatus", mensagem)
      });
      setTexto("handoffStatus", "Conectado ao Optimus.");
      renderAuth();
    } catch (erro) {
      setTexto("loginErro", `Nao foi possivel conectar: ${String(erro?.message || "handoff_falhou").slice(0, 80)}`);
      setHidden("loginErro", false);
    } finally {
      state.conectando = false;
      el("botaoConectar").disabled = false;
    }
  }


  async function entrar() {
    setHidden("loginErro", true);
    el("botaoLogin").disabled = true;
    try {
      state.auth = await auth.autenticar(valor("loginUser"), valor("loginPass"));
      el("loginPass").value = "";
      renderAuth();
    } catch {
      setTexto("loginErro", "Nao foi possivel autenticar.");
      setHidden("loginErro", false);
    } finally {
      el("botaoLogin").disabled = false;
    }
  }

  async function sair() {
    limparCapturaAgendada();
    await auth.sair();
    state.auth = null;
    state.produto = null;
    limparSaveCompleto();
    state.capturaInicialExecutada = false;
    state.ultimaUrlCapturada = "";
    state.ultimoPreviewKey = "";
    renderAuth();
  }

  function registrarEventosAbas() {
    const tabs = global.chrome?.tabs;
    if (state.eventosAbasRegistrados || !tabs) return;
    if (tabs.onActivated?.addListener) {
      tabs.onActivated.addListener(() => agendarCapturaAutomatica());
    }
    if (tabs.onUpdated?.addListener) {
      tabs.onUpdated.addListener((_tabId, changeInfo = {}) => {
        if (changeInfo.url || changeInfo.status === "complete") agendarCapturaAutomatica();
      });
    }
    state.eventosAbasRegistrados = true;
  }

  async function init() {
    state.oportunidadesCliente = oportunidades?.criarClienteOportunidades?.({ api }) || null;
    state.oportunidadesVistas = oportunidadesVistas?.criarRegistroVistas?.() || null;
    registrarSelecaoStorage();
    registrarEventosAbas();
    el("botaoConectar").addEventListener("click", conectarComOptimus);
    el("botaoLogin").addEventListener("click", entrar);
    el("botaoSair").addEventListener("click", sair);
    el("botaoPreview").addEventListener("click", gerarPreview);
    el("botaoInstagram").addEventListener("click", abrirInstagram);
    el("botaoSalvar").addEventListener("click", salvarNoOptimus);
    el("botaoEnviar").addEventListener("click", acionarEnviarAgora);
    el("botaoLista").addEventListener("click", abrirListaModal);
    el("fecharListaModal").addEventListener("click", fecharListaModal);
    el("adicionarListaExistente").addEventListener("click", adicionarListaExistente);
    el("abrirCriarLista").addEventListener("click", () => mostrarCriacaoLista(true));
    el("voltarListas").addEventListener("click", () => mostrarCriacaoLista(false));
    el("criarEAdicionarLista").addEventListener("click", criarEAdicionarLista);
    el("botaoCancelarEnvio").addEventListener("click", ocultarDestinos);
    el("botaoOportunidades").addEventListener("click", alternarPopoverOportunidades);
    el("produtoImagem").addEventListener("load", atualizarImagemPreview);
    el("fecharOportunidades")?.addEventListener("click", fecharPopoverOportunidades);
    el("campoTitulo").addEventListener("input", () => { marcarCampoEditado("campoTitulo"); invalidarPreviewPorEdicao(); });
    el("campoPrecoAtual").addEventListener("input", () => { marcarCampoEditado("campoPrecoAtual"); invalidarPreviewPorEdicao(); });
    el("campoPrecoAnterior").addEventListener("input", () => { marcarCampoEditado("campoPrecoAnterior"); invalidarPreviewPorEdicao(); });
    el("campoDesconto").addEventListener("input", () => { marcarCampoEditado("campoDesconto"); invalidarPreviewPorEdicao(); });
    el("campoCupom").addEventListener("input", () => { marcarCampoEditado("campoCupom"); invalidarPreviewPorEdicao(); });
    el("campoObservacoes").addEventListener("input", () => { marcarCampoEditado("campoObservacoes"); invalidarPreviewPorObservacaoManual(); });
    ["campoPrecoPix", "campoPrecoMin", "campoPrecoMax", "campoParcelamento"].forEach((id) => {
      el(id).addEventListener("input", () => {
        marcarCampoEditado(id);
        if (id === "campoParcelamento") atualizarResumoParcelamento();
        invalidarPreviewPorEdicao();
      });
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void carregarOportunidades();
    });
    document.addEventListener("click", (evento) => {
      const popover = el("popoverOportunidades");
      const botao = el("botaoOportunidades");
      if (!popover?.hidden && !popover.contains?.(evento.target) && !botao?.contains?.(evento.target)) fecharPopoverOportunidades();
    });
    document.addEventListener("keydown", (evento) => {
      if (evento.key === "Escape") {
        fecharPopoverOportunidades();
        fecharListaModal();
      }
    });
    try {
      state.auth = await auth.restaurarSessao();
    } catch {
      state.auth = await global.OptimusCaptureStorage.lerAuth();
    }
    renderAuth();
    void restaurarSelecaoPendente();
  }

  document.addEventListener("DOMContentLoaded", init);
})(typeof globalThis !== "undefined" ? globalThis : window);
