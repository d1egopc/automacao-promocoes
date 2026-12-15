const { avaliarSegurancaPublicacao } = require("../modules/inteligencia-universal/foundation-v1.service");
const { resolverOrigemFluxoExplicita } = require("./origem-fluxo");

const FORMATADOR_HORARIO_SAO_PAULO = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});

const ALIASES_CATEGORIA_DESTINO = {
  bebes: "bebeseacessorios",
  bebe: "bebeseacessorios",
  mercearia: "alimentosemercearia",
  alimentos: "alimentosemercearia",
  casa: "casamoveisedecoracao",
  hardware: "gamerehardware",
  gamerhardware: "gamerehardware",
  eletronico: "eletronicos",
  eletroportados: "eletroportateis",
  celularesmartphones: "celularesesmartphones",
  celularsmartphones: "celularesesmartphones",
  jogosconsole: "gameseconsole",
  jogos: "gameseconsole",
  pesca: "pescaepescaria",
  farmacia: "perfumariafarmaciaebeleza",
  farmaciabeleza: "perfumariafarmaciaebeleza",
  beleza: "perfumariafarmaciaebeleza",
  perfumaria: "perfumariafarmaciaebeleza",
  moda: "roupasemodamasculina",
  roupas: "roupasemodamasculina",
  roupamasculina: "roupasemodamasculina",
  roupasmasculinas: "roupasemodamasculina",
  modamasculina: "roupasemodamasculina",
  roupafeminina: "roupasemodafeminina",
  roupasfemininas: "roupasemodafeminina",
  modafeminina: "roupasemodafeminina",
  tenis: "tenisechinelos",
  calcados: "tenisechinelos",
  chinelos: "tenisechinelos",
  outros: "diversos",
  outro: "diversos",
  diverso: "diversos",
  diversos: "diversos"
};

const ALIASES_MARKETPLACE_DESTINO = {
  awin: ["awin", "kabum"],
  kabum: ["kabum", "awin"],
  awinkabum: ["awin", "kabum"],
  kabumawin: ["kabum", "awin"],
  feedawin: ["awin", "kabum"],
  feedkabum: ["kabum", "awin"],
  magalu: ["magalu"],
  magazineluiza: ["magalu"],
  magazinevoce: ["magalu"]
};

let categoriasOficiaisDestinoCache = null;

const ROTULOS_DESTINO_GERAL = new Set([
  "geral",
  "todos",
  "todas",
  "qualquer",
  "qualquercategoria",
  "qualquercategorias",
  "todacategoria",
  "todascategorias",
  "todosascategorias",
  "todasascategorias",
  "geraltodascategorias",
  "geraltodosascategorias",
  "semfiltro",
  "semfiltros",
  "semrestricao",
  "semrestricoes",
  "semrestricaocategoria",
  "semrestricoesdecategoria",
  "all",
  "allcategories"
]);

const CAMPOS_FLAG_TODAS_CATEGORIAS = [
  "todasCategorias",
  "categoriasTodas",
  "aceitarTodasCategorias",
  "aceitaTodasCategorias",
  "todasAsCategorias",
  "allCategories"
];

const CAMPOS_MODO_CATEGORIA = [
  "modoCategoria",
  "modoCategorias",
  "categoriaModo",
  "categoriasModo",
  "tipoCategoria",
  "tipoCategorias"
];

function normalizarDestino(valor = "") {
  return String(valor || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, "e")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function normalizarOrigemOfertasDestino(valor = "") {
  const origem = normalizarDestino(valor);
  if (origem === "optimus") return "optimus";
  if (origem === "clonador" || origem === "clone") return "clonador";
  return "ambos";
}

function normalizarCategoriaDestino(valor = "") {
  const slug = normalizarDestino(valor);
  return ALIASES_CATEGORIA_DESTINO[slug] || slug;
}

function primeiraListaDestino(...listas) {
  for (const lista of listas) {
    if (Array.isArray(lista) && lista.length) return lista;
  }
  return [];
}

function categoriaDestinoEhGeral(valor = "") {
  return ROTULOS_DESTINO_GERAL.has(normalizarCategoriaDestino(valor));
}

function listaCategoriasDestinoEhGeral(categoriasDestino = []) {
  if (!Array.isArray(categoriasDestino) || !categoriasDestino.length) return false;
  return categoriasDestino.some(categoriaDestinoEhGeral);
}

function categoriasOficiaisDestinoNormalizadas() {
  if (categoriasOficiaisDestinoCache) return categoriasOficiaisDestinoCache;

  try {
    const { CATEGORIAS_DESTINOS } = require("../marketplaces/inteligencia/categorias-destinos");
    categoriasOficiaisDestinoCache = Object.values(CATEGORIAS_DESTINOS || {})
      .map(item => normalizarCategoriaDestino(item?.nome || ""))
      .filter(Boolean);
  } catch (_) {
    categoriasOficiaisDestinoCache = [];
  }

  return categoriasOficiaisDestinoCache;
}

function listaCategoriasEhSnapshotCompleto(categorias = []) {
  const oficiais = categoriasOficiaisDestinoNormalizadas();
  if (!oficiais.length || !Array.isArray(categorias) || !categorias.length) return false;

  const recebidas = new Set(categorias.map(normalizarCategoriaDestino).filter(Boolean));
  if (!recebidas.size) return false;

  return oficiais.every(categoria => recebidas.has(categoria));
}

function destinoTemFlagTodasCategorias(destino = {}) {
  if (!destino || typeof destino !== "object" || Array.isArray(destino)) return false;
  if (CAMPOS_FLAG_TODAS_CATEGORIAS.some(campo => destino[campo] === true)) return true;
  return CAMPOS_MODO_CATEGORIA.some(campo => categoriaDestinoEhGeral(destino[campo]));
}

function destinoAceitaTodasCategorias(destino = {}) {
  if (!destino || typeof destino !== "object" || Array.isArray(destino)) return false;
  if (destinoTemFlagTodasCategorias(destino)) return true;

  const categorias = primeiraListaDestino(destino.categorias, destino.categoriasPermitidas);
  // A lista antiga não continha todos os pais atuais. Só inferir "geral" no formato legado.
  const selecaoExplicita = destino.categoriasExcluidas !== undefined || destino.subcategoriasExcluidas !== undefined;
  return listaCategoriasDestinoEhGeral(categorias) || (!selecaoExplicita && listaCategoriasEhSnapshotCompleto(categorias));
}

function normalizarDestinoContratoCategorias(destino = {}) {
  if (!destino || typeof destino !== "object" || Array.isArray(destino)) return destino;

  const todasCategorias = destinoAceitaTodasCategorias(destino);
  const normalizado = {
    ...destino,
    todasCategorias
  };

  if (!todasCategorias) return normalizado;

  normalizado.modoCategoria = "todas";
  if (Array.isArray(destino.categorias)) normalizado.categorias = ["geral"];
  if (Array.isArray(destino.categoriasPermitidas)) normalizado.categoriasPermitidas = ["geral"];
  if (!Array.isArray(destino.categorias) && !Array.isArray(destino.categoriasPermitidas)) {
    normalizado.categorias = ["geral"];
  }

  return normalizado;
}

function expandirMarketplacesDestino(valores = []) {
  const lista = Array.isArray(valores) ? valores : [valores];
  const expandidos = new Set();

  for (const valor of lista) {
    const slug = normalizarDestino(valor);
    if (!slug) continue;
    expandidos.add(slug);
    for (const alias of ALIASES_MARKETPLACE_DESTINO[slug] || []) {
      expandidos.add(alias);
    }
  }

  return [...expandidos].filter(Boolean);
}

function destinoAceitaOferta(destino, oferta, opcoes = {}) {
  return analisarDestinoOferta(destino, oferta, opcoes).aceita;
}

function destinoPowerAtivo(destino = {}) {
  return Boolean(destino && typeof destino === "object" && destino.ativo === true);
}

function objetoDestinoSeguro(valor = {}) {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
}

function origemOfertaEhClonadorGrupos(oferta = {}) {
  const origemFluxo = resolverOrigemFluxoExplicita(oferta);
  if (origemFluxo) return origemFluxo === "clonador_grupos";
  const metadata = objetoDestinoSeguro(oferta?.metadata);
  const jobMetadata = objetoDestinoSeguro(oferta?.job_metadata);
  const eventoMetadata = objetoDestinoSeguro(oferta?.evento_metadata);
  const metadataEventoJob = objetoDestinoSeguro(jobMetadata.metadataEvento);
  const metadataEventoOferta = objetoDestinoSeguro(metadata.metadataEvento);
  const metadataClonadorGrupos = objetoDestinoSeguro(metadata.clonadorGrupos);
  const possuiRastroEstruturalClonador = Boolean(String(metadataClonadorGrupos.bufferId || "").trim());
  const origens = [
    oferta?.origem,
    oferta?.fonte,
    metadata.origem,
    eventoMetadata.origem,
    metadataEventoJob.origem,
    metadataEventoOferta.origem
  ];
  return (
    origens.some(origem => String(origem || "").trim().toLowerCase() === "clonador_grupos") ||
    possuiRastroEstruturalClonador
  );
}

function destinoAceitaOrigemOferta(destino = {}, oferta = {}) {
  const origemOfertasDestino = normalizarOrigemOfertasDestino(destino?.origemOfertas);
  const origemClonadorGrupos = origemOfertaEhClonadorGrupos(oferta);
  if (origemOfertasDestino === "ambos") return true;
  if (origemOfertasDestino === "clonador") return origemClonadorGrupos;
  return !origemClonadorGrupos;
}

function permiteCategoria(destino, oferta, principal, selecionadas, direta) {
  const { categoriasExcluidas: excluidas = [], subcategoriasExcluidas: bloqueios = [] } = destino;
  if (![excluidas, bloqueios].every(lista => Array.isArray(lista) && lista.length <= 256 &&
      lista.every(id => typeof id === 'string' && id.trim() && id.length <= 160))) return false;
  if (bloqueios.some(id => !/^[a-z0-9_]+\/[a-z0-9_]+$/.test(id))) return false;
  const bloqueada = cat => excluidas.some(id => normalizarCategoriaDestino(id) === cat);
  const restrita = cat => bloqueios.some(id => normalizarCategoriaDestino(id.split('/')[0]) === cat);
  if (bloqueada(principal)) return false;
  const parcial = Array.isArray(destino.subcategorias) && destino.subcategorias.length;
  const restricao = restrita(principal);
  const negativas = bloqueios.length || excluidas.length;
  if (direta && !restricao && !negativas) return true;
  if (!direta && !parcial && destino.aceitarSecundarias !== true) return false;
  if (!principal || !avaliarSegurancaPublicacao(oferta).ok) return false;

  const { avaliarEvidenciaCategoria } = require('../marketplaces/inteligencia/classificador-categorias');
  const { idSubcategoria, taxonomiaContextual } = require('../marketplaces/inteligencia/evidencia-funcional');
  const evidencia = avaliarEvidenciaCategoria(oferta);
  // Um fallback legado de marketplace pode tentar mais de uma categoria.
  // Uma segunda rota não pode contornar uma restrição comprovada.
  if (direta && !restricao) {
    const real = evidencia?.confianca === "alta" && normalizarCategoriaDestino(evidencia.categoria);
    return !real || (!bloqueada(real) && !restrita(real));
  }
  if (evidencia && (evidencia.confianca !== 'alta' || normalizarCategoriaDestino(evidencia.categoria) !== principal)) return false;
  const categoria = evidencia?.categoria || Object.keys(taxonomiaContextual).find(c => normalizarCategoriaDestino(c) === principal);
  if (!categoria) return false;
  const detalhe = evidencia || require('../marketplaces/inteligencia/segmentos-contextuais').segmentar(oferta,categoria);
  const ids = [detalhe?.subcategoria,...(detalhe?.segmentosEspecificos || []),...(detalhe?.segmentosCompativeis || [])]
    .filter(Boolean).map(id => idSubcategoria(categoria,id));
  if (restricao && (!ids.length || ids.some(id => bloqueios.includes(id)))) return false;
  if (direta || (parcial && ids.some(id => destino.subcategorias.includes(id)))) return true;
  return destino.aceitarSecundarias === true && Boolean(evidencia?.categoriasSecundarias?.some(item => {
    const outra = normalizarCategoriaDestino(item.categoria);
    return selecionadas.includes(outra) && !bloqueada(outra) && !restrita(outra);
  }));
}

function analisarDestinoOferta(destino, oferta, opcoes = {}) {
  if (!destinoPowerAtivo(destino)) {
    return {
      aceita: false,
      motivo: "destino_inativo",
      marketplaceOferta: "",
      categoriaOferta: "",
      aceitaMarketplace: false,
      aceitaCategoria: false
    };
  }

  const origemOfertasDestino = normalizarOrigemOfertasDestino(destino?.origemOfertas);
  const origemClonadorGrupos = origemOfertaEhClonadorGrupos(oferta);
  const aceitaOrigem = destinoAceitaOrigemOferta(destino, oferta);
  if (!aceitaOrigem) {
    return {
      aceita: false,
      motivo: "origem_nao_permitida",
      marketplaceOferta: "",
      categoriaOferta: "",
      aceitaMarketplace: false,
      aceitaCategoria: false,
      aceitaOrigem,
      origemOfertasDestino,
      origemOferta: origemClonadorGrupos ? "clonador_grupos" : "optimus"
    };
  }

  const classificarCategoriaOferta =
    opcoes.classificarCategoriaOferta ||
    (() => oferta?.categoria || oferta?.categoriaProduto || "");

  const logger = opcoes.logger || console;

  const marketplaceOfertaBruto = oferta.marketplace || oferta.mercado || oferta.loja || "";
  const marketplaceOferta = normalizarDestino(marketplaceOfertaBruto);
  const marketplacesOferta = expandirMarketplacesDestino([marketplaceOfertaBruto]);

  const categoriaClassificada =
    oferta.categoria ||
    oferta.categoriaProduto ||
    classificarCategoriaOferta(oferta, oferta.termo || "");

  const categoriaOferta = normalizarCategoriaDestino(categoriaClassificada);
  const seguranca = avaliarSegurancaPublicacao(oferta);
  if (!seguranca.ok) return { aceita: false, motivo: seguranca.motivo, marketplaceOferta, categoriaOferta,
    aceitaMarketplace: false, aceitaCategoria: false, aceitaOrigem, origemOfertasDestino };

  const marketplacesDestino = expandirMarketplacesDestino(
    primeiraListaDestino(destino.marketplaces, destino.marketplacesPermitidos)
  );

  const categoriasDestino = (
    primeiraListaDestino(destino.categorias, destino.categoriasPermitidas)
  )
    .map(normalizarCategoriaDestino)
    .filter(Boolean);

  const aceitaMarketplace =
    !marketplacesDestino.length ||
    marketplacesDestino.includes("geral") ||
    marketplacesDestino.includes("todos") ||
    marketplacesDestino.includes("todas") ||
    marketplacesOferta.some(marketplace => marketplacesDestino.includes(marketplace));

  const aceitaCategoria = permiteCategoria(destino, oferta, categoriaOferta, categoriasDestino,
    destinoAceitaTodasCategorias(destino) ||
    (Boolean(categoriaOferta) && categoriasDestino.some(cat =>
      cat === categoriaOferta || cat.includes(categoriaOferta) || categoriaOferta.includes(cat)
    )));

  const motivo = !aceitaMarketplace
    ? "marketplace"
    : !aceitaCategoria
      ? "categoria"
      : "";

  if (String(process.env.DEBUG_LOGS || "").toLowerCase() === "true") {
    logger.log("Check destino:", {
      nome: destino.nome,
      marketplaceOferta,
      aceitaMarketplace,
      categoriaOferta,
      aceitaCategoria
    });
  }

  return {
    aceita: aceitaMarketplace && aceitaCategoria,
    motivo,
    marketplaceOferta,
    marketplacesOferta,
    marketplacesDestino,
    categoriaOferta,
    aceitaMarketplace,
    aceitaCategoria,
    aceitaOrigem,
    origemOfertasDestino,
    origemOferta: origemClonadorGrupos ? "clonador_grupos" : "optimus"
  };
}

function destinoDentroHorario(destino = {}, agoraMs) {
  const agoraBR = new Date(
    (agoraMs === undefined ? new Date() : new Date(agoraMs)).toLocaleString("en-US", {
      timeZone: "America/Sao_Paulo"
    })
  );

  const horaAtual = agoraBR.getHours() * 60 + agoraBR.getMinutes();

  const horaInicio =
    destino.horarioInicio ||
    destino.horaInicio ||
    destino.horaInicial ||
    destino.inicio ||
    destino.horarioInicial ||
    "00:00";
  const horaFim =
    destino.horarioFim ||
    destino.horaFim ||
    destino.horaFinal ||
    destino.fim ||
    destino.horarioFinal ||
    "23:59";

  const [inicioH, inicioM] = String(horaInicio)
    .split(":")
    .map(Number);

  const [fimH, fimM] = String(horaFim)
    .split(":")
    .map(Number);

  const inicio = inicioH * 60 + inicioM;
  const fim = fimH * 60 + fimM;

  if (inicio <= fim) {
    return horaAtual >= inicio && horaAtual <= fim;
  }

  return horaAtual >= inicio || horaAtual <= fim;
}

function partesHorarioSaoPaulo(agoraMs = Date.now()) {
  const partes = Object.fromEntries(
    FORMATADOR_HORARIO_SAO_PAULO.formatToParts(new Date(agoraMs))
      .filter(item => item.type !== "literal")
      .map(item => [item.type, Number(item.value)])
  );
  return partes;
}

function offsetSaoPauloMs(agoraMs) {
  const partes = partesHorarioSaoPaulo(agoraMs);
  const paredeMs = Date.UTC(
    partes.year,
    partes.month - 1,
    partes.day,
    partes.hour,
    partes.minute,
    partes.second
  ) + ((Number(agoraMs) % 1000) + 1000) % 1000;
  return paredeMs - agoraMs;
}

function construirInstanteSaoPaulo(partesBase, minutosDia, diasAdiante = 0, referenciaMs = Date.now()) {
  const dataBaseMs = Date.UTC(partesBase.year, partesBase.month - 1, partesBase.day);
  const dataAlvo = new Date(dataBaseMs + diasAdiante * 24 * 60 * 60 * 1000);
  const hora = Math.floor(minutosDia / 60);
  const minuto = minutosDia % 60;
  const paredeMs = Date.UTC(
    dataAlvo.getUTCFullYear(),
    dataAlvo.getUTCMonth(),
    dataAlvo.getUTCDate(),
    hora,
    minuto,
    0
  );
  const primeiraEstimativa = paredeMs - offsetSaoPauloMs(referenciaMs);
  return paredeMs - offsetSaoPauloMs(primeiraEstimativa);
}

function proximoInstanteDentroHorario(destino = {}, agoraMs = Date.now()) {
  if (destinoDentroHorario(destino, agoraMs)) return agoraMs;

  const partes = partesHorarioSaoPaulo(agoraMs);
  const horaInicio = destino.horarioInicio || destino.horaInicio || destino.horaInicial || destino.inicio || destino.horarioInicial || "00:00";
  const [inicioH, inicioM] = String(horaInicio).split(":").map(Number);
  const inicio = (Number.isFinite(inicioH) ? inicioH : 0) * 60 + (Number.isFinite(inicioM) ? inicioM : 0);
  const minutoAtual = partes.hour * 60 + partes.minute;
  const diasAdiante = minutoAtual < inicio ? 0 : 1;
  return construirInstanteSaoPaulo(partes, inicio, diasAdiante, agoraMs);
}

function categoriaBase(txt = "") {
  return normalizarCategoriaDestino(txt || "geral");
}

function categoriaPermitidaNoDestino(oferta, destino) {
  const categoriaOferta = normalizarCategoriaDestino(
    oferta.categoria || "Diversos"
  );

  const categoriasDestino = (
    primeiraListaDestino(destino.categorias, destino.categoriasPermitidas)
  )
    .map(normalizarCategoriaDestino)
    .filter(Boolean);

  return permiteCategoria(destino, oferta, categoriaOferta, categoriasDestino,
    destinoAceitaTodasCategorias(destino) || categoriasDestino.includes(categoriaOferta));
}

module.exports = {
  normalizarDestino,
  normalizarCategoriaDestino,
  categoriaDestinoEhGeral,
  listaCategoriasDestinoEhGeral,
  categoriasOficiaisDestinoNormalizadas,
  listaCategoriasEhSnapshotCompleto,
  destinoAceitaTodasCategorias,
  normalizarDestinoContratoCategorias,
  normalizarOrigemOfertasDestino,
  origemOfertaEhClonadorGrupos,
  destinoAceitaOrigemOferta,
  expandirMarketplacesDestino,
  destinoPowerAtivo,
  categoriaPermitidaNoDestino,
  analisarDestinoOferta,
  destinoAceitaOferta,
  destinoDentroHorario,
  proximoInstanteDentroHorario,
  categoriaBase,
  ALIASES_CATEGORIA_DESTINO
};
