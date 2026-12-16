"use strict";
// Famílias funcionais, nunca títulos completos, marcas, lojas ou grupos.
const normalizar = value => typeof value === "string" || typeof value === "number"
  ? String(value).slice(0, 2400).replace(/([a-zà-ÿ])([A-ZÀ-Ý])/g,"$1 $2").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g," ").replace(/\s+/g," ").trim() : "";
const CAMPOS = new Set(["tipo", "tipo produto", "tipoproduto", "funcao", "finalidade", "material", "uso", "publico", "publico alvo", "genero", "conectividade", "padrao wifi", "padraowifi", "padrao wireless", "protocolo", "frequencia", "potencia rms", "potenciarms", "potencia", "portas", "tecnologia", "aplicacao"]);

function camposClassificacaoProduto(produto = {}) {
  const resultado = {};
  for (const campo of ["marca","modelo","tipoProduto","descricao"]) {
    if (typeof produto[campo] === "string" && produto[campo].trim()) {
      resultado[campo] = produto[campo].trim().slice(0,campo==="descricao"?2400:240);
    }
  }
  const entrada = produto.atributos || produto.attributes;
  const itens = Array.isArray(entrada)
    ? entrada.slice(0,32).map(item=>[item?.nome || item?.name || item?.id,item?.valor ?? item?.value_name ?? item?.value]) : [];
  if (!Array.isArray(entrada) && entrada && typeof entrada==="object") {
    for (const key in entrada) {
      if (!Object.hasOwn(entrada,key)) continue;
      itens.push([key,entrada[key]]);
      if (itens.length>=32) break;
    }
  }
  const atributos = itens.filter(([nome,valor])=>CAMPOS.has(normalizar(nome)) &&
    (typeof valor==="string" || typeof valor==="number")).map(([nome,valor])=>({
      nome:String(nome).slice(0,80),valor:String(valor).slice(0,240)
    }));
  if (atributos.length) resultado.atributos=atributos;
  return resultado;
}

function extrairFatosFuncionais(oferta = {}, tituloNormalizado) {
  const produto = oferta.metadata?.produto || oferta.raw?.metadata?.produto || {};
  const titulo = normalizar(oferta.titulo || oferta.nome || oferta.raw?.titulo || tituloNormalizado || "").slice(0,1200);
  const descricao = normalizar(oferta.descricao || oferta.raw?.descricao || produto.descricao || "");
  const atributos = [];
  const raw = oferta.atributos || oferta.raw?.atributos || produto.atributos;
  if (Array.isArray(raw)) {
    for (const item of raw.slice(0,16)) {
      if (item && CAMPOS.has(normalizar(item.nome || item.name))) atributos.push(normalizar(item.valor ?? item.value));
    }
  } else if (raw && typeof raw === "object") {
    let inspected=0;
    for (const key in raw) {
      if (++inspected>32)break;
      if (Object.hasOwn(raw,key) && CAMPOS.has(normalizar(key))) atributos.push(normalizar(raw[key]));
      if (atributos.length>=16)break;
    }
  }
  const detalhes = `${descricao} ${atributos.join(" ")}`.slice(0,3000);
  return {titulo,detalhes,texto:`${titulo} ${detalhes}`.slice(0,4200),fontes:[...(titulo?["titulo"]:[]),...(descricao?["descricao"]:[]),...(atributos.length?["atributos"]:[])]};
}
// O título é normalizado pelo chamador. A finalidade só vale para o objeto
// qualificado; "capa para Galaxy Watch" não herda a natureza do relógio.
const FAMILIAS_CONTEXTUAIS = [
  ["Ferramentas", "ferramentas_manuais", "ferramenta_de_aperto_tubos", /\bchaves? para tubos?\b/],
  ["Ferramentas", "ferramentas_manuais", "ponta_de_aperto_identificada", /\bbits? phillips\b.*\b(?:encaixe|ponta|ph[0-9])\b/],
  ["Perfumaria, Farmácia e Beleza", "cuidados_pessoais", "aparador_higiene_pessoal", /\baparador(?:es)? de (?:pelos|barba)\b/],
  ["Casa, Móveis e Decoração", "cama_mesa_e_banho", "toalhas_de_banho", /^(?:(?:kit|jogo|conjunto) (?:de )?\d*\s*)?toalhas? de banho\b/],
  ["Eletroportáteis", "preparo_alimentos", "panela_eletrica", /^panela (?:de )?(?:pressao )?eletrica\b/],
  ["Casa, Móveis e Decoração", "organizacao_e_mobiliario", "armazenamento_domestico", /\b(?:sacos a vacuo|conjunto \d+ cadeiras)\b/],
  ["Casa, Móveis e Decoração", "decoracao", "decoracao_natalina", /\barvore (?:de )?natal nevada\b/],
  ["Casa, Móveis e Decoração", "banheiro", "chuveiro_sem_evidencia_eletrica", /^chuveiro\b.*\bcromado\b/],
  ["Ferramentas", "ferramentas_manuais", "martelo_profissional_prego", /\bmartelo de prego\b/],
  ["Ferramentas", "medicao_e_marcenaria", "ferramenta_de_marcenaria", /\b(?:compasso com suporte|guia .*perfuracao|suporte de painel .*ferramentas.*marcenaria|puxador de unhas .*aco|tesoura de alta alavancagem|serra manual .*lamina)\b/],
  ["Ferramentas", "pintura", "tinta_para_pintura", /^tinta\b.*\bacrilico\b/],
  ["Perfumaria, Farmácia e Beleza", "cuidados_pessoais", "cuidado_pessoal_explicito", /\b(?:compressas refrescantes para alivio da febre|body splash)\b/],
  ["Alimentos e Mercearia", "doces_e_chocolates", "chiclete_alimento", /^chiclete\b/],
  ["Esporte e Suplementos", "suplementos", "composicao_suplementar", /\b(?:biotina \d+mcg|silicio organico\d+mg|precursor da testosterona .*caps)\b/],
  ["Eletrônicos", "comunicacao_e_seguranca", "comunicador_radio", /^kit \d+ radios\b/],
  ["Periféricos", "impressao", "impressora_3d_identificada", /^impressora 3d\b/],
  ["Esporte e Suplementos", "esportes_aquaticos", "colete_esporte_nautico", /^colete jetski\b.*\bhomologado\b/],

  ["Ferramentas", "ferramentas_manuais", "utensilio_mecanico", /\b(?:martelo|cinzel|desencapador|alicate|chave (?:impacto|de impacto)|chaves de precisao|parafusos com cabeca|bracadeira (?:de (?:barra|alca|gatilho)|c \w+)|lixas de agulha|esp[áa]tula ferramenta manual de jardinagem|bolsa ferramentas)\b/],
  ["Casa, Móveis e Decoração", "cozinha_e_utensilios", "utensilio_para_refeicao", /\b(?:facas e tesoura com tabua|mini adega aramada|jogo \d+ panelas antiaderente)\b/],
  ["Bebês e Acessórios", "fraldas", "fralda_identificada", /\bfralda calca\b/],
  ["Alimentos e Mercearia", "condimentos", "tempero_identificado", /^alho em po\b/],
  ["Perfumaria, Farmácia e Beleza", "cuidados_pessoais", "cuidado_pessoal_identificado", /\b(?:blush stick|creme para gluteos|gel higienizante 70|oleo reparador .*\blola cosmetics)\b/],
  ["Brinquedos e Artigos Infantis", "blocos_de_montar", "brinquedo_de_construcao", /\bbloco de montar\b/],
  ["Eletrônicos", "comunicacao_e_seguranca", "equipamento_comunicacao", /\b(?:porteiro residencial|kit \d+ radios .*\bbf \d+|galaxy smarttag\d*)\b/],
  ["Casa, Móveis e Decoração", "seguranca_residencial", "fechadura_identificada", /^fechadura\b.*\bintelbras\b/],

  ["Ferramentas", "ferramentas_manuais", "tipo_ferramenta_manual", /\b(?:alicates? (?:de (?:trava|lingua|corte|bico)|curvo|industriais)|conjunto de alicates|chaves? (?:de precisao|de combinacao|biela|de demolicao)|jogo chaves hexagonais|kit chave fenda|conjunto de (?:microdrivers|brocas|serra dobravel)|mini martelo|martelo de (?:garra|borracha)|barra de (?:cabra|demolicao)|grampeador tapeceiro|ponteiro para concreto|grampo sargento|tesoura para corte de metal)\b/],
  ["Ferramentas", "medicao_e_marcenaria", "instrumento_de_oficina", /\b(?:nivel (?:de |a )?(?:aluminio|laser)|niveis \d|fita (?:de medicao para construcao|metrica)|guia de perfuracao|gabarito mestre para cavilhas|misturador eletrico de argamassa|coleta de poeira para mesas de roteador)\b/],
  ["Limpeza", "limpeza_domestica", "higiene_do_ambiente", /\b(?:repelente eletrico liquido|desodorizador sanitario|limpador(?:es)? (?:especialista|perfumados)|pano (?:reutilizavel|para limpeza))\b/],
  ["Casa, Móveis e Decoração", "cozinha_e_utensilios", "recipiente_domestico", /\b(?:formas? de gelo|aparelho de jantar|jogo \d+ tacas|petisqueiras de ceramica|conjunto \d+ pecas bowl|chaleira com apito|garrafas? galao de agua)\b/],
  ["Casa, Móveis e Decoração", "organizacao_e_mobiliario", "mobiliario_e_organizacao", /\b(?:cesto de roupa|jogo de banho|passadeira corredor|estantes industriais|buffet .*\bporta|guarda chuva|filtro adesivo para ralo)\b/],
  ["Pet Shop e Fazendinha", "higiene_pet", "higiene_animal_explicita", /\b(?:eliminador de odores .*para pets|areia higienica .*para gatos|sache .*\bcaes adultos)\b/],
  ["Perfumaria, Farmácia e Beleza", "cuidados_capilares", "tratamento_capilar_explicito", /\b(?:acidificante capilar|leave in|escova (?:de cabelo|raquete)|mascara (?:intensificadora|de hidratacao)|creme para pentear|mascara .*lola cosmetics|secador (?:de cabelos|taiff))\b/],
  ["Perfumaria, Farmácia e Beleza", "cuidados_pessoais", "higiene_pessoal_identificada", /\b(?:carga para aparelho de (?:barbear|depilar)|aparelho de barbear|laminas de reposicao|enxaguante bucal|escova de dente|antitranspirante|demaquilante|lip oil labial|creme (?:clareador|anti idade|reparador protetor)|adesivos secativos para espinhas)\b/],
  ["Esporte e Suplementos", "suplementos", "suplemento_com_composicao", /\b(?:vitamina b12|complexo b|biotina \d|coenzima q10|bisglicinato de zinco|arginina em po|omega .*\bcapsulas|silicio organico|mineral vitamina)\b/],
  ["Esporte e Suplementos", "equipamentos_treino", "equipamento_de_treino", /\b(?:balanca digital bioimpedancia|kit halteres)\b/],
  ["Papelaria e Livros", "livros", "livro_com_identidade", /^livro\b/],
  ["Papelaria e Livros", "material_artistico", "material_artistico_identificado", /\b(?:papel sulfite|lapis de cor|marcadores .*canetas|aquarela .*\bcores)\b/],
  ["Automotivo", "manutencao_veicular", "aplicacao_veicular_explicita", /\b(?:pulverizador eletrico automotivo|aditivo de arrefecimento|medidor universal obd2|desincrustante .*lava autos|oleo \d+w\d+)\b/],
  ["Eletrodomésticos", "lavanderia", "lavadora_lava_e_seca", /^lava (?:e )?seca \d/],
  ["Eletroportáteis", "limpeza_domestica", "extratora_domestica", /^extratora de sujeira .*\b(?:spot cleaner|borrifa esfrega e extrai)\b/],
  ["Eletroportáteis", "preparo_alimentos", "eletroportatil_de_cozinha", /^(?:espremedor .*\b\d+w|fritadeira .*\b(?:\d+l|eletrica))\b/],
  ["Games e Console", "jogos", "jogo_com_identidade", /\b(?:grand theft auto \d|mini game brick game)\b/],
  ["Brinquedos e Artigos Infantis", "jogos_de_mesa", "jogo_de_mesa_explicito", /\b(?:jogo de tabuleiro|jogo de cartas)\b/],
  ["Iluminação e Elétrica", "iluminacao_decorativa", "iluminacao_decorativa", /\b(?:cascata .*\bleds)\b/],
  ["Periféricos", "rede", "cabo_de_rede", /^cabo de rede\b.*\b(?:cat6|rj45)\b/],
  ["Pesca e Camping", "acessorios_pesca", "ferramenta_pesqueira", /^alicate .*\b(?:trocador de garateia|de pesca)\b/],

  ["Ferramentas", "ferramentas_manuais", "implemento_de_oficina", /\b(?:chaves? (?:de )?(?:boca e estrela|combinada|torque)|micro brocas|kit de brocas|serra (?:de arco|copo)|martelo (?:de grafite|de madeira|de unha|de face plana)|bolsa (?:organizadora )?para ferramentas|caixa (?:sanfonada )?(?:de |para )?ferramentas)\b/],
  ["Limpeza", "limpeza_domestica", "produto_de_limpeza_identificado", /^(?:limpador perfumado|saponaceo cremoso|esponja (?:scotch brite|de limpeza)|papel toalha)\b/],
  ["Eletroportáteis", "preparo_alimentos", "aparelho_preparo_alimentos", /^(?:philips walita )?multiprocessador\b/],
  ["Ferramentas", "pintura", "pistola_para_pintura", /^(?:pistola de pintura|pulverizador de tinta)\b/],
  ["Automotivo", "manutencao_veicular", "fluido_de_motor", /^(?:kit \d+ )?(?:oleo (?:de |para )motor|aditivo (?:de |para )?combustivel)\b/],
  ["Bebidas", "destilados", "bebida_destilada", /^(?:gin (?:tanqueray|london dry)|conhaque \w+|jack daniel s tennessee|whisk(?:e)?y \w+)\b/],
  ["Alimentos e Mercearia", "condimentos", "condimento_culinario", /^(?:heinz mostarda|molho (?:de tomate|para chuchar)|ketchup \w+)\b/],
  ["Casa, Móveis e Decoração", "cozinha_e_utensilios", "recipiente_culinario", /^(?:(?:kit|jogo|conjunto) (?:com |de )?(?:\d+ )?)?(?:potes? (?:de )?vidro|faqueiro|panelas? (?:antiaderentes?|tramontina))\b/],
  ["Esporte e Suplementos", "acessorios_treino", "equipamento_esportivo_identificado", /^(?:kit para ping pong|protetor bucal .*\b(?:venum|boxe)|protetor bucal venum)\b/],
  ["Perfumaria, Farmácia e Beleza", "cuidados_pessoais", "produto_de_cuidado_pessoal", /^(?:blush em (?:po|bastao)|protetor termico capilar|creme para pentear|absorvente (?:noturno|com abas)|aparelho de depilacao|laminas de reposicao .*oneblade)\b/],
  ["Computadores e Notebook", "computadores", "computador_identificado", /^(?:apple mac mini|(?:samsung )?galaxy tab [as]\d+)\b/],
  ["Iluminação e Elétrica", "instalacao_eletrica", "extensao_eletrica", /^extensao eletrica\b.*\b(?:metros|tomadas?|bivolt)\b/],
  ["Limpeza", "lavanderia", "produto_para_lavar_roupas", /^(?:brilhante |omo |sabao (?:liquido |em po )?)?lava roupas?\b/],
  ["Ferramentas", "ferramentas_manuais", "ferramenta_manual_identificada", /\b(?:alicates? (?:knipex|de (?:junta|corte diagonal|pressao|bico meia cana))|desencapador(?:es)? (?:de fios|felo)|cinzel (?:vanquish|a frio)|chaves? (?:de (?:fenda|torque)|combinadas?)|martelo de (?:ferreiro|prego|perfuracao)|esquadro de carpinteiro|serra japonesa|arranca pregos)\b/],
  ["Gamer e Hardware", "cabos_internos", "extensao_interna_pcie_atx", /^cabo (?:extensor )?strimer\b.*\b(?:lian li|pinos|pcie|atx)\b/],
  ["Celulares e Smartphones", "smartphones", "telefone_e_relogio_no_combo", /^(?:combo )?(?:samsung )?(?:galaxy |samsung )[as]\d{2}\b.*\b(?:galaxy )?watch\d*\b/, "Eletrônicos"],
  ["Celulares e Smartphones", "smartphones", "telefone_modelo_galaxy", /^(?:samsung )?galaxy [as]\d{2}\b.*\b(?:5g|\d+gb)\b/],
  ["Eletrônicos", "relogios_inteligentes", "relogio_inteligente_identificado", /^(?:samsung )?galaxy watch\d*\b/],
  ["Pesca e Camping", "equipamentos_camping", "mochila_para_atividade_outdoor", /^mochila(?:s)? (?:tatica (?:impermeavel )?militar|militar tatica|(?:de |para )?(?:camping|trilha|acampamento))\b/],
  ["Esporte e Suplementos", "acessorios_treino", "mochila_para_treino", /^mochilas? (?:esportivas?|(?:de |para )?(?:musculacao|academia|treino))\b/],
  ["Computadores e Notebook", "acessorios_notebook", "mochila_para_notebook", /^mochilas? (?:de |para )?(?:notebook|laptop)\b/],
  ["Automotivo", "estetica_automotiva", "kit_de_limpeza_veicular", /^kit (?:de |para )?(?:lavagem|limpeza) (?:automotiva|de carros?)\b/],
  ["Alimentos e Mercearia", "doces_e_chocolates", "pasta_cremosa_alimenticia", /^(?:nestle )?(?:galak pasta cremosa|pasta cremosa (?:de (?:chocolate|amendoim|avela)|galak))\b/],
  ["Pesca e Camping", "equipamentos_camping", "mobiliario_com_finalidade_camping", /^(?:mesas?|colch(?:ao|oes)) (?:inflave(?:l|is) |dobrave(?:l|is) )?(?:para |de )?(?:camping|acampamento)\b/, "Casa, Móveis e Decoração"],
  ["Pesca e Camping", "iluminacao_outdoor", "iluminacao_com_finalidade_outdoor", /^(?:lanternas?|faroletes?) (?:led )?(?:tatic[ao]s?|(?:de |para )?(?:camping|acampamento|trilha))\b/, "Iluminação e Elétrica"],
  ["Casa, Móveis e Decoração", "cozinha_e_utensilios", "utensilio_de_cozinha", /^(?:(?:(?:kit|jogo|conjunto) (?:de )?(?:\d+ )?)?(?:faqueiros?|assadeiras?|frigideiras?|panelas?|petisqueiras?)|(?:faca|colher|espatula) (?:de |para )(?:cozinha|chef))\b/],
];

const nomesSubcategorias = {
  cama_mesa_e_banho: "Cama, mesa e banho",
  decoracao: "Decoração", banheiro: "Banheiro", impressao: "Impressão", esportes_aquaticos: "Esportes aquáticos",
  fraldas: "Fraldas", blocos_de_montar: "Blocos de montar", comunicacao_e_seguranca: "Comunicação e segurança", seguranca_residencial: "Segurança residencial",
  medicao_e_marcenaria: "Medição e marcenaria", organizacao_e_mobiliario: "Organização e mobiliário", higiene_pet: "Higiene animal", cuidados_capilares: "Cuidados capilares", suplementos: "Suplementos", equipamentos_treino: "Equipamentos de treino", livros: "Livros", material_artistico: "Material artístico", jogos: "Jogos", jogos_de_mesa: "Jogos de mesa", iluminacao_decorativa: "Iluminação decorativa", rede: "Rede", acessorios_pesca: "Acessórios de pesca",
  lavanderia: "Lavanderia", ferramentas_manuais: "Ferramentas manuais",
  cabos_internos: "Cabos internos", smartphones: "Smartphones",
  relogios_inteligentes: "Relógios inteligentes", equipamentos_camping: "Equipamentos de camping",
  acessorios_treino: "Acessórios de treino", acessorios_notebook: "Acessórios de notebook",
  estetica_automotiva: "Estética automotiva", doces_e_chocolates: "Doces e chocolates",
  iluminacao_outdoor: "Iluminação para camping", cozinha_e_utensilios: "Cozinha e Utensílios",
  limpeza_domestica: "Limpeza doméstica", preparo_alimentos: "Preparo de alimentos",
  pintura: "Pintura", manutencao_veicular: "Manutenção veicular", destilados: "Destilados",
  condimentos: "Condimentos", cuidados_pessoais: "Cuidados pessoais", computadores: "Computadores",
  instalacao_eletrica: "Instalação elétrica"
};
function idSubcategoria(categoria, id) {
  return normalizar(categoria).replace(/ /g, "_") + "/" + id;
}
const taxonomiaContextual = {};
for (const [categoria, id] of FAMILIAS_CONTEXTUAIS) {
  const filhos = taxonomiaContextual[categoria] ||= [];
  if (!filhos.some(filho => filho.id === idSubcategoria(categoria, id))) filhos.push({ id: idSubcategoria(categoria, id), label: nomesSubcategorias[id] });
}
// Expand the existing catalog without removing any published IDs.
for(const [categoria,filhos] of Object.entries(require('./segmentos-contextuais').taxonomia())){
  const atuais=taxonomiaContextual[categoria] ||= [];
  for(const filho of filhos){const existente=atuais.find(x=>x.id===filho.id);if(existente)Object.assign(existente,filho);else atuais.push(filho);}
}
for(const categoria of require('./categorias-globais').CATEGORIAS_OPTIMUS)taxonomiaContextual[categoria] ||= [];

function familiaContextual(titulo) {
  titulo = titulo.replace(/[\u00ad\u200b]/g, "");
  if (/^livro (?:[a-z]+ ){1,}/.test(titulo)) return { categoria: "Papelaria e Livros", subcategoria: "livros", motivo: "livro_com_titulo", fontes: ["titulo"], categoriasSecundarias: [] };
  if (/^(?:(?:kit|jogo|conjunto) (?:de )?)?(?:manual|livro|curso|capa|estojo|suporte|brinquedo|miniatura|adesivo|pulseira|organizador)\b/.test(titulo)) return null;
  if (/\b(?:brinquedo|miniatura|bonecas?)\b/.test(titulo) || /\b(?:panelas?|frigideiras?|facas?) eletric[ao]s?\b/.test(titulo)) return null;
  const candidatas = [];
  for (const [categoria, subcategoria, motivo, expressao, secundaria] of FAMILIAS_CONTEXTUAIS) {
    if (["aparador_higiene_pessoal","toalhas_de_banho"].includes(motivo) && /\b(?:pets?|cachorros?|gatos?|canino|felino|veterinario)\b/.test(titulo)) continue;
    if (motivo === "chuveiro_sem_evidencia_eletrica" && /\b(?:eletronic[oa]|eletric[oa]|\d+\s*w)\b/.test(titulo)) continue;
    if (categoria === "Casa, Móveis e Decoração" && /^panela (?:de )?(?:pressao )?eletrica\b/.test(titulo)) continue;
    if (categoria === "Ferramentas" && /\b(?:cuticula|manicure|pedicure|garateia|pesca|culinaria|cozinha|perfume|shampoo|creme|camisa|camiseta|bermuda|calca)\b/.test(titulo)) continue;
    if (expressao.test(titulo)) {
      candidatas.push({ categoria, subcategoria, motivo, fontes: ["titulo"],
        categoriasSecundarias: secundaria ? [{ categoria: secundaria, motivo }] : [] });
    }
  }
  if (new Set(candidatas.map(item => item.categoria)).size > 1) return {
    categoria: "Diversos", motivo: "tipos_contextuais_conflitantes", fontes: ["titulo"], categoriasSecundarias: []
  };
  return candidatas[0] || null;
}


function avaliarContextoFuncional(oferta = {}, titulo = "") {
  const partes = String(oferta.titulo || oferta.raw?.titulo || "").slice(0,1200).split(/\s+\+\s+/).slice(0,4);
  const familias = partes.length > 1 ? partes.map(x=>familiaContextual(normalizar(x))).filter(Boolean) : [];
  const direta = familiaContextual(titulo);
  if (new Set(familias.map(x=>x.categoria)).size > 1 && direta?.motivo !== "telefone_e_relogio_no_combo") return {
    categoria:"Diversos",motivo:"kit_de_tipos_contextuais_distintos",fontes:["titulo"],categoriasSecundarias:[]
  };
  if (direta) return direta;
  const raw = oferta.raw || {};
  const produto = oferta.metadata?.produto || raw.metadata?.produto || {};
  // Campos de tipo/finalidade complementam títulos genéricos. Textos de
  // campanha e descrições livres não viram identidade por simples ocorrência.
  const tipos = [produto.tipoProduto, produto.productType];
  const usos = [];
  const atributos = oferta.atributos || raw.atributos || produto.atributos;
  const campos = Array.isArray(atributos) ? atributos.slice(0,16).map(x => [x?.nome || x?.name, x?.valor ?? x?.value])
    : atributos && typeof atributos === "object" ? Object.entries(atributos).slice(0,32) : [];
  for (const [key,value] of campos) {
    const nome = normalizar(key);
    if (["tipo", "tipo produto", "tipoproduto"].includes(nome)) tipos.push(value);
    if (["uso", "finalidade", "aplicacao"].includes(nome)) usos.push(value);
  }
  if (!/^(?:produto|equipamento|modelo|item)(?: [a-z0-9]+){0,3}$/.test(titulo)) return null;
  const contextoEstruturado = normalizar([...tipos.slice(0,4),...usos.slice(0,3)].filter(x=>typeof x==="string").join(" "));
  const seguranca = require("../../modules/inteligencia-universal/foundation-v1.service").avaliarSegurancaPublicacao({titulo:contextoEstruturado});
  if (!seguranca.ok) return {categoria:"Diversos",motivo:seguranca.motivo,fontes:["atributos"],categoriasSecundarias:[]};
  const resultados = tipos.filter(x=>typeof x==="string").slice(0,4)
    .map(tipo => familiaContextual(normalizar([tipo,...usos.slice(0,3)].join(" "))))
    .filter(Boolean);
  if (!resultados.length) return null;
  if (new Set(resultados.map(x=>x.categoria)).size > 1) return {
    categoria:"Diversos",motivo:"tipos_estruturados_conflitantes",fontes:["atributos"],categoriasSecundarias:[]
  };
  return {...resultados[0],fontes:["atributos"],motivo:"tipo_e_finalidade_estruturados"};
}

function avaliarFamiliaFuncional(oferta = {}, tituloNormalizado) {
  const produto=oferta.metadata?.produto||oferta.raw?.metadata?.produto||{};
  const entrada=tituloNormalizado||oferta.titulo||oferta.nome||oferta.raw?.titulo||"";
  const temDetalhes=oferta.descricao||oferta.atributos||oferta.raw?.descricao||oferta.raw?.atributos||produto.descricao||produto.atributos;
  if (!temDetalhes && (typeof entrada!=="string" || !/\b(?:roteador|router|caixas?|alto|access|switch|tupia|fresadora)\b/i.test(entrada.slice(0,1200))))return null;
  const fatos=extrairFatosFuncionais(oferta,tituloNormalizado), {titulo,texto}=fatos;
  const naturezaMadeira=/\b(?:marcenaria|madeira|fresa|fresadora|tupia)\b/.test(titulo);
  const organizacao=/\b(?:organizadora|organizador|armazenamento|porta objetos|caixa de ferramentas)\b/.test(titulo);
  const acessorio=/^(?:(?:kit|jogo) (?:de )?)?(?:manual|livro|curso|capa|case|suporte|peca|cabo|fonte|carregador|camiseta|adesivo)\b/.test(titulo);
  if (acessorio || organizacao || /^(?:panela|frigideira|camiseta|roupa|oculos|notebook|celular|smartphone|mouse|teclado|cama|armario|escova|shampoo)\b/.test(titulo))return null;
  const rede=/\b(?:roteador|router|access point|ponto de acesso|switch de rede)\b/.test(texto) &&
    /\b(?:wi fi\d*[a-z]?|wifi\d*[a-z]?|802 11[a-z0-9]*|dual band|ethernet|wan|lan|gigabit|internet|rede sem fio)\b/.test(texto) && !naturezaMadeira;
  const audio=/\b(?:caixas? amplificadas?|caixas? acusticas?|caixas? de som|alto falantes?)\b/.test(texto) &&
    /\b(?:rms|audio|som|amplificada|amplificadas|acustica|acusticas|bluetooth)\b/.test(texto) && !organizacao && !naturezaMadeira;
  // Descrição de outro produto ou kit de naturezas incompatíveis exige revisão.
  if ((rede && audio) || ((rede || audio) && /\b(?:perfume|geladeira|furadeira|vestido|racao)\b/.test(titulo)))
    return {categoria:"Diversos",motivo:"familias_funcionais_conflitantes",fontes:fatos.fontes};
  if (naturezaMadeira && /\b(?:roteador|router|tupia|fresadora)\b/.test(titulo))
    return {categoria:"Ferramentas",motivo:"finalidade_marcenaria_explicita",fontes:["titulo"]};
  if (rede)return {categoria:"Periféricos",motivo:"equipamento_rede_funcional",fontes:fatos.fontes};
  if (audio)return {categoria:"Audio TV",motivo:"equipamento_audio_funcional",fontes:fatos.fontes};
  return null;
}
// Natureza primária + finalidade verificável. Nunca utiliza marca, origem,
// workspace, preço ou nome de destino como prova; descrições só complementam
// um tipo no título (ou um título explicitamente genérico).
function avaliarNaturezaFuncional(oferta = {}, tituloNormalizado) {
  const produto=oferta.metadata?.produto||oferta.raw?.metadata?.produto||{};
  if(typeof tituloNormalizado==="string"&&!oferta.descricao&&!oferta.atributos&&!oferta.raw?.descricao&&!oferta.raw?.atributos&&!produto.descricao&&!produto.atributos&&
     !/\b(?:produto|equipamento|modelo|item|kit|impressoras?|tanquinhos?|porta|boias?|facas?|facoes|facao|canivetes?|lanternas?|faroletes?|refletor(?:es)?|fogao|fogareiro|cortador|earpods|ear|terno|t shirt|camisas?|camisetas?|calcas?|pants|sabonetes?|oleos?|mascaras?|nadadeiras?|snorkel|snorkeling|meias?|blocos?|panettones?|panetones?|chocottones?|chocotones?|arvores?|malas?|base|stand|suporte)\b/.test(tituloNormalizado))return null;
  const fatos=extrairFatosFuncionais(oferta,tituloNormalizado),t=fatos.titulo;
  const generico=/^(?:produto|equipamento|modelo|item|kit)(?: [a-z0-9]+){0,2}$/.test(t);
  const tipo=generico?fatos.texto:t;
  const contexto=fatos.texto;
  const prefixo=/^(?:(?:kit|jogo|conjunto|pacote) (?:\d+ )?(?:de )?)?(?:manual|curso|livro|capa|case|peca|refil de tinta|cartucho|toner|tinta|adesivo|miniatura|brinquedo|fantasia)\b/;
  if(prefixo.test(t))return null;
  const categorias=new Map();
  const add=(categoria,motivo)=>categorias.set(categoria,motivo);
  const pesca=/\b(?:pesca|camping|acampamento|trilha)\b/.test(contexto);
  const roupa=/\b(?:camisas?|camisetas?|calcas?|bermudas?|shorts?)\b/.test(tipo);
  const decorativa=/\b(?:estampa|estampada|estampado|desenho|frase|tema|decorativa|decorativo)\b/.test(tipo);
  const infantil=/\b(?:infantil|juvenil|crianca|bebe|boneca)\b/.test(contexto);
  const roupaPesca=roupa&&/\bpesca\b/.test(tipo)&&!decorativa&&!infantil&&
    /\b(?:uv\s*50|uv50|fpu\s*50|upf\s*50|poliamida|capuz|buff|touca|tube|secagem rapida)\b/.test(contexto);
  if(roupaPesca)add("Pesca e Camping","vestuario_tecnico_finalidade_pesca");
  if(/\bporta varas?\b/.test(tipo)&&!(/\b(?:cortina|rosca|aterramento|solda)\b/.test(contexto)))
    add("Pesca e Camping","acessorio_porta_varas");
  if(/\bboias?\b/.test(tipo)&&/\b(?:arremesso|cevadeira|pesca|anzol)\b/.test(tipo)&&!(/\b(?:piscina|natacao|infantil|caixa d agua)\b/.test(tipo)))
    add("Pesca e Camping","boia_finalidade_pesca");
  const faca=/\b(?:facas?|facoes|facao|canivetes?)\b/.test(tipo);
  const cozinha=/\b(?:cozinha|churrasco|churrasqueira|picanheira|desossar|chef|culinaria)\b/.test(contexto);
  if(faca&&cozinha)add("Casa, Móveis e Decoração","utensilio_culinario_explicito");
  if(faca&&pesca&&/\b(?:camping|acampamento|sobrevivencia|filetar peixes|limpar peixes)\b/.test(contexto))
    add("Pesca e Camping","lamina_finalidade_outdoor_explicita");
  const lanterna=/\b(?:lanternas?|faroletes?)\b/.test(tipo);
  if(/\brefletor(?:es)?\b/.test(tipo)&&/\b(?:fotografico|fotografia)\b/.test(tipo)&&/\bpassiv[oa]\b/.test(tipo))
    add("Diversos","refletor_passivo_sem_finalidade_eletrica");
  if(lanterna&&!/\b(?:automotiva|automotivo|traseira|veicular|farol|bicicleta)\b/.test(contexto))
    add(pesca?"Pesca e Camping":"Iluminação e Elétrica",pesca?"lanterna_finalidade_outdoor":"lanterna_iluminacao");
  if(/\brefletor(?:es)?\b/.test(tipo)&&/\b(?:led|bivolt|iluminacao|luz|\d+\s*w)\b/.test(contexto)&&!(/\b(?:automotivo|fotografico|fotografia|passivo|bicicleta)\b/.test(tipo)))
    add("Iluminação e Elétrica","refletor_iluminacao_eletrica");
  if(/\b(?:fogao|fogareiro)\b/.test(tipo)&&pesca&&/\b(?:gas|portatil|arado|camping)\b/.test(tipo)&&
     !/\b(?:forno|embutir|industrial|residencial|[456] bocas)\b/.test(tipo))
    add("Pesca e Camping","fogareiro_finalidade_outdoor");
  if(/\bimpressoras?\b/.test(tipo)&&!(/\b(?:3d|peca|cabecote|cartucho|toner|refil|filamento|linha)\b/.test(tipo)))
    add("Periféricos","equipamento_impressao");
  if(/\btanquinhos?\b/.test(tipo)&&!(/\b(?:peca|motor|correia|tampa|agitador|brinquedo)\b/.test(tipo)))
    add("Eletrodomésticos","lavadora_semiautomatica");
  if(/\bcortador(?:es)? de grama\b/.test(tipo)&&/\b(?:eletrico|eletrica|motor|\d+\s*w)\b/.test(contexto))
    add("Ferramentas","ferramenta_jardinagem");
  if(/\b(?:earpods|ear pods)\b/.test(tipo)&&!(/\b(?:capa|case|adaptador|cabo|estojo|suporte)\b/.test(tipo)))
    add("Audio TV","fone_audio_identidade");
  if(!infantil&&!roupaPesca&&!(/\b(?:pet|cachorro|gato|boneco)\b/.test(tipo))&&
      /\b(?:terno|t shirt|camisetas?|camisas?|calcas?|pants)\b/.test(tipo)){
    const masc=/\b(?:masculin[oa]s?|homem|homens|men s)\b/.test(tipo),fem=/\b(?:feminin[oa]s?|mulher|mulheres|women s)\b/.test(tipo);
    if(masc)add("Roupas e Moda Masculina","vestuario_publico_explicito");
    if(fem)add("Roupas e Moda Feminina","vestuario_publico_explicito");
  }
  const pet=/\b(?:pet|cachorro|gato|veterinario|canino|felino)\b/.test(contexto);
  if(pet&&/\b(?:sabonetes?|shampoo)\b/.test(tipo)&&/\b(?:veterinario|canino|felino|para cachorro|para gato)\b/.test(contexto))
    add("Pet Shop e Fazendinha","higiene_finalidade_veterinaria");
  if(!pet&&(/\bsabonetes? liquidos?\b|\boleos? (?:de |para )?banho\b/.test(tipo)||
     (/\bmascaras?\b/.test(tipo)&&(/\b(?:capilar|cabelos?|tonalizante)\b/.test(contexto)||/\btonaliza\b/.test(contexto)&&/\bhidrata\b/.test(contexto)))))
    add("Perfumaria, Farmácia e Beleza","higiene_cuidado_pessoal_explicito");
  if(/\b(?:nadadeiras?|snorkel|snorkeling|meias? de mergulho)\b/.test(tipo)&&!(/\b(?:brinquedo|aquario|peixe ornamental|adesivo)\b/.test(tipo)))
    add("Esporte e Suplementos","equipamento_esporte_aquatico");
  if(/\bblocos?\b/.test(tipo)&&/\b(?:educacao artistica|desenho|papel|folhas)\b/.test(tipo)&&!(/\b(?:construcao|concreto|motor)\b/.test(tipo)))
    add("Papelaria e Livros","material_artistico_papelaria");
  if(/\b(?:panetones?|panettones?|chocotones?|chocottones?)\b/.test(tipo)&&!(/\b(?:forma|embalagem|caixa vazia|sabonete|essencia|receita|livro)\b/.test(tipo)))
    add("Alimentos e Mercearia","alimento_panificacao");
  if(/\barvores? de natal\b/.test(tipo))add("Casa, Móveis e Decoração","decoracao_natalina");
  if(/\bmalas?\b/.test(tipo)&&/\b(?:viagem|bordo|\d+\s*kg)\b/.test(tipo)&&!(/\b(?:ferramentas|medica|maquiagem|brinquedo)\b/.test(tipo)))
    add("Casa, Móveis e Decoração","bagagem_viagem");
  if(/\b(?:base|stand|suporte)\b/.test(tipo)&&/\b(?:wheels|rodas|rodizios)\b/.test(tipo)&&/\b(?:refrigerator|geladeira|dishwasher|lava loucas)\b/.test(tipo))
    add("Casa, Móveis e Decoração","suporte_movel_domestico");
  if(!categorias.size)return null;
  if(/\+/.test(String(oferta.titulo||oferta.nome||"")) || /\b(?:kit|combo|conjunto)\b/.test(tipo)&&/\b(?:e|com)\b/.test(tipo)){
    if(/\b(?:notebook|laptop)\b/.test(tipo))add("Computadores e Notebook","produto_distinto_no_kit");
    if(/\b(?:smartphone|celular)\b/.test(tipo))add("Celulares e Smartphones","produto_distinto_no_kit");
    if(/\bperfume\b/.test(tipo))add("Perfumaria, Farmácia e Beleza","produto_distinto_no_kit");
    if(/\b(?:furadeira|parafusadeira)\b/.test(tipo))add("Ferramentas","produto_distinto_no_kit");
    if(/\b(?:sabao em po|detergente|desinfetante|limpa pisos)\b/.test(tipo))add("Limpeza","produto_distinto_no_kit");
  }
  // Naturezas incompatíveis no mesmo kit não ganham destino por prioridade.
  if(categorias.size>1)return {categoria:"Diversos",motivo:"naturezas_funcionais_conflitantes",fontes:fatos.fontes};
  const [[categoria,motivo]]=categorias;
  return {categoria,motivo,fontes:fatos.fontes};
}
module.exports={camposClassificacaoProduto,avaliarContextoFuncional,idSubcategoria,taxonomiaContextual,familiaContextual,avaliarFamiliaFuncional,avaliarNaturezaFuncional,extrairFatosFuncionais};
