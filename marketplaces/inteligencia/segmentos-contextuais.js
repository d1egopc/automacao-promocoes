"use strict";
// Product families, not brands or campaign phrases. Pattern + qualified use;
// every family belongs to an existing main category. No I/O or free-text AI.
const normalizar = (s) =>
  String(s || "")
    .slice(0, 4200)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const slug = (s) => normalizar(s).replace(/ /g, "_");
const catalogo = [];
const add = (categoria, id, label, tipo, contexto = null, excluir = null, pai = null) =>
  catalogo.push({ categoria, id, label, tipo, contexto, excluir, pai });
const C = "Pesca e Camping",
  out = /\b(?:camping|acampamento|outdoor|trilhas?|aventura|tatic[oa]|sobrevivencia|pescaria|pesca)\b/;
add(
  C,
  "varas_pesca",
  "Varas de pesca",
  /\bvaras?\b/,
  /\b(?:pesca|molinete|carretilha|lbs?|lb|carbono|fibra de vidro)\b/,
  /\b(?:cortina|solda|brinquedo|capa|porta varas|suporte|resina|reparo|reparos|cola|passadores|ponteira)\b/,
);
add(
  C,
  "molinetes_carretilhas",
  "Molinetes e carretilhas",
  /\b(?:molinetes?|carretilhas?)\b/,
  null,
  /\b(?:brinquedo|capa|bolsa|oleo|graxa|lubrificante|manivela|peca|carretel avulso|reparo|resina|suporte|engrenagem)\b/,
);
add(
  C,
  "iscas",
  "Iscas de pesca",
  /\biscas?\b/,
  /\b(?:pesca|artificial|artificiais|garateia|meia agua|superficie|trolling)\b/,
  /\b(?:rato|raticida|formiga|veneno|inseticida|culinaria)\b/,
  "acessorios_pesca",
);
add(
  C,
  "linhas_terminais",
  "Linhas, anzóis e terminais",
  /\b(?:anzol|anzois|garateias?|giradores?|snap|linha(?:s)? (?:de pesca|multifilamento|monofilamento|fluorocarbono))\b/,
  null,
  /\b(?:costura|impressora|3d|brinquedo|alicate|trocador)\b/,
  "acessorios_pesca",
);
add(
  C,
  "barracas_tendas",
  "Barracas, gazebos e tendas",
  /\b(?:barracas?|gazebos?|tendas?)\b/,
  out,
  /\b(?:brinquedo|boneca|capa|lona de reposicao)\b/,
  "equipamentos_camping",
);
add(
  C,
  "mobiliario_camping",
  "Mesas e cadeiras de camping",
  /\b(?:mesas?|cadeiras?|banquetas?)\b/,
  out,
  /\b(?:brinquedo|escritorio)\b/,
  "equipamentos_camping",
);
add(
  C,
  "descanso_camping",
  "Colchões, isolantes e sacos de dormir",
  /\b(?:colchao|colchoes|isolante termico|sacos? de dormir)\b/,
  /\b(?:camping|acampamento|trilha|outdoor|sacos? de dormir)\b/,
  null,
  "equipamentos_camping",
);
add(
  C,
  "cozinha_outdoor",
  "Fogareiros e utensílios outdoor",
  /\b(?:fogareiros?|fogao portatil|panelas?|utensilios?|talheres?|chaleiras?)\b/,
  out,
  /\b(?:peca|mangueira|adaptador)\b/,
  "equipamentos_camping",
);
add(
  C,
  "combustiveis_camping",
  "Gás e combustível para camping",
  /\b(?:refil|lata|cartucho|botijao)\b/,
  /\b(?:gas|combustivel)\b.*\b(?:camping|fogareiro|campgas)\b/,
  null,
  "equipamentos_camping",
);
add(
  C,
  "refrigeracao_portatil",
  "Coolers e geladeiras portáteis",
  /\b(?:cooler|caixa termica|geladeira portatil|refrigerador portatil)\b/,
  out,
  /\b(?:processador|pc|cpu|water cooler|notebook)\b/,
  "equipamentos_camping",
);
add(
  C,
  "iluminacao_outdoor",
  "Iluminação para camping",
  /\b(?:lanternas?|faroletes?|refletor(?:es)?|holofotes?)\b/,
  out,
  /\b(?:automotivo|automotiva|veicular|traseira|fotografico|passivo)\b/,
);
add(
  C,
  "iluminacao_cabeca",
  "Lanternas de cabeça e iluminação tática",
  /\blanternas?\b/,
  /\b(?:cabeca|headlamp)\b/,
  /\b(?:automotiva|traseira)\b/,
  "iluminacao_outdoor",
);
add(
  C,
  "laminas_camping",
  "Facas e canivetes de camping",
  /\b(?:facas?|canivetes?|facoes|facao)\b/,
  /\b(?:camping|acampamento|trilhas?|pesca|pescaria|outdoor)\b/,
  /\b(?:cozinha|chef|picanheira|culinaria|brinquedo|bainha avulsa)\b/,
  "equipamentos_camping",
);
add(
  C,
  "mochilas_aventura",
  "Mochilas de camping e aventura",
  /\bmochilas?\b/,
  out,
  /\b(?:notebook|laptop|escolar|brinquedo|pesca|pescaria)\b/,
  "equipamentos_camping",
);
add(
  C,
  "bolsas_pesca",
  "Bolsas e pochetes de pesca",
  /\b(?:bolsas?|pochetes?|mochilas?)\b/,
  /\b(?:pesca|pescaria)\b/,
  /\b(?:notebook|escolar)\b/,
  "acessorios_pesca",
);
add(
  C,
  "vestuario_outdoor",
  "Vestuário técnico e proteção UV",
  /\b(?:camisas?|camisetas?|calcas?|bermudas?|jaquetas?|buff|luvas?)\b/,
  /\b(?:pesca|trilha|camping|outdoor)\b.*\b(?:uv(?:\d+)?|fpu(?:\d+)?|upf(?:\d+)?|ripstop|poliamida|impermeavel|secagem rapida)\b|\b(?:uv(?:\d+)?|fpu(?:\d+)?|upf(?:\d+)?|ripstop|poliamida|impermeavel)\b.*\b(?:pesca|trilha|camping|outdoor)\b/,
  /\b(?:estampa|tema|brinquedo|infantil|juvenil|crianca)\b/,
);
add(
  C,
  "calcados_trilha",
  "Calçados para trilhas",
  /\b(?:botas?|tenis|calcados?)\b/,
  /\b(?:trilha|trekking|hiking|montanhismo)\b/,
  /\b(?:estampa|brinquedo)\b/,
);
add(
  C,
  "multifuncionais_outdoor",
  "Equipamentos multifuncionais outdoor",
  /\b(?:multiferramenta|ferramenta multifuncional|alicate multifuncional)\b/,
  out,
  null,
  "equipamentos_camping",
);
// The remaining categories use coherent type families. A category-only hint,
// brand, model, destination name or price is never sufficient evidence.
const grupos = {
  "Gamer e Hardware": [
    ["processadores", "Processadores", /\b(?:processador|cpu)\b/, /\b(?:ryzen|intel|amd|cores?|ghz|socket)\b/],
    ["placas_video", "Placas de vídeo", /\bplaca (?:de )?video\b/],
    ["placas_mae", "Placas-mãe", /\bplaca mae\b/],
    ["memoria_ram", "Memória RAM", /\b(?:memoria ram|memoria ddr[345])\b/],
    ["armazenamento", "SSDs e armazenamento", /\b(?:ssd|disco rigido|hd externo|nvme)\b/],
    [
      "refrigeracao",
      "Refrigeração de computadores",
      /\b(?:water cooler|air cooler|cooler (?:para |de )?(?:processador|cpu)|ventoinha)\b/,
    ],
    [
      "gabinetes_fontes",
      "Gabinetes e fontes para PC",
      /\b(?:gabinete (?:gamer|atx)|fonte (?:atx|para pc)|fonte.*80 plus)\b/,
    ],
    ["cabos_internos", "Cabos e conexões internas", /\b(?:cabo|extensor)\b/, /\b(?:pcie|atx|sata|strimer)\b/],
  ],
  Ferramentas: [
    [
      "ferramentas_manuais",
      "Ferramentas manuais",
      /\b(?:alicates?|martelos?|chaves? (?:de fenda|philips|phillips|para tubos|combinadas?)|soquetes?|catracas?)\b/,
    ],
    [
      "ferramentas_eletricas",
      "Ferramentas elétricas e a bateria",
      /\b(?:furadeiras?|parafusadeiras?|esmerilhadeiras?|serra (?:circular|tico tico)|marteletes?)\b/,
    ],
    ["soldagem", "Soldagem e acessórios", /\b(?:inversora de solda|maquina (?:de )?solda|eletrodo)\b/],
    [
      "medicao_e_marcenaria",
      "Medição e marcenaria",
      /\b(?:trena|paquimetro|nivel laser|esquadro|gabarito|tupia|fresadora)\b/,
    ],
    ["pintura", "Pintura e acabamento", /\b(?:pistola de pintura|rolo de pintura|tinta acrilica|lixadeira)\b/],
    ["jardinagem", "Jardinagem e máquinas", /\b(?:cortador de grama|rocadeira|motosserra)\b/],
    ["lavadoras_pressao", "Lavadoras de alta pressão", /\blavadora (?:de )?alta pressao\b/],
  ],
  Automotivo: [
    [
      "manutencao_veicular",
      "Manutenção veicular",
      /\b(?:macaco hidraulico|oleo (?:de )?motor|filtro de oleo|pastilha de freio|compressor (?:de ar )?automotivo)\b/,
    ],
    [
      "estetica_automotiva",
      "Limpeza e estética automotiva",
      /\b(?:cera automotiva|shampoo automotivo|limpeza automotiva|lavagem automotiva)\b/,
    ],
    [
      "acessorios_veiculares",
      "Acessórios veiculares",
      /\b(?:suporte veicular|carregador veicular|tapete automotivo|capa de banco automotivo)\b/,
    ],
    ["pneus_rodas", "Pneus e rodas", /\b(?:pneus?|rodas? automotivas?)\b/],
    ["iluminacao_veicular", "Iluminação veicular", /\b(?:lampada automotiva|farol automotivo|lanterna traseira)\b/],
  ],
  "Perfumaria, Farmácia e Beleza": [
    [
      "perfumaria",
      "Perfumes e fragrâncias",
      /\b(?:perfumes?|eau de parfum|eau de toilette|body splash)\b|\b(?:edp|edt)\b.*\b\d+\s*ml\b/,
    ],
    [
      "cuidados_capilares",
      "Cuidados capilares",
      /\b(?:shampoo|condicionador|mascara capilar|creme para pentear|protetor termico)\b/,
    ],
    [
      "cuidados_pessoais",
      "Higiene e cuidados pessoais",
      /\b(?:sabonete|desodorante|escova de dentes|creme dental|aparador de pelos|absorventes?|cotonetes?)\b/,
    ],
    [
      "cuidados_pele",
      "Cuidados com a pele",
      /\b(?:protetor solar|serum facial|creme facial|hidratante corporal|limpeza facial)\b/,
    ],
    ["maquiagem", "Maquiagem", /\b(?:batom|blush|base facial|corretivo facial|mascara de cilios|paleta de sombras)\b/],
    ["barbear_depilacao", "Barbear e depilação", /\b(?:barbeador|lamina de barbear|depilador|aparador de barba)\b/],
    [
      "saude_bem_estar",
      "Saúde e bem-estar",
      /\b(?:termometro clinico|medidor de pressao|oximetro|compressa termica)\b/,
    ],
  ],
  "Alimentos e Mercearia": [
    [
      "cafes_chas",
      "Cafés e chás",
      /\b(?:cafe (?:em graos|moido|soluvel|especial)|capsulas? de cafe|cha (?:verde|preto|mate))\b/,
    ],
    ["doces_e_chocolates", "Doces e chocolates", /\b(?:chocolate|bombom|chiclete|pasta cremosa|pasta de amendoim)\b/],
    ["graos_massas", "Grãos, cereais e massas", /\b(?:arroz|feijao|aveia|macarrao|granola)\b/],
    [
      "condimentos",
      "Temperos, molhos e condimentos",
      /\b(?:ketchup|mostarda|maionese|azeite|alho em po|pimenta do reino)\b/,
    ],
    ["panificacao", "Panificação e biscoitos", /\b(?:panetone|panettone|chocotone|biscoito|bolacha|pao integral)\b/],
  ],
  "Pet Shop e Fazendinha": [
    [
      "alimentacao_pet",
      "Rações e alimentação animal",
      /\b(?:racao|petisco|sache)\b/,
      /\b(?:caes|cao|cachorro|gatos?|canino|felino|aves|peixes ornamentais)\b/,
    ],
    [
      "higiene_pet",
      "Higiene animal",
      /\b(?:shampoo|sabonete|areia sanitaria|tapete higienico)\b/,
      /\b(?:pet|canino|felino|cachorro|gato|veterinario)\b/,
    ],
    [
      "acessorios_pet",
      "Coleiras, camas e acessórios",
      /\b(?:coleira|guia peitoral|cama pet|arranhador|comedouro|bebedouro pet)\b/,
    ],
    ["saude_animal", "Saúde animal", /\b(?:antipulgas|vermifugo|suplemento veterinario)\b/],
  ],
  "Esporte e Suplementos": [
    ["suplementos", "Suplementos", /\b(?:creatina|whey|proteina|pre treino|multivitaminico)\b/],
    [
      "equipamentos_treino",
      "Equipamentos de treino",
      /\b(?:halter|anilha|barra musculacao|banco supino|esteira ergometrica|bicicleta ergometrica)\b/,
    ],
    [
      "acessorios_treino",
      "Acessórios de treino",
      /\b(?:coqueteleira|shaker|luva musculacao|corda de pular|mochila esportiva|mochila (?:de |para )?(?:treino|academia))\b/,
    ],
    ["esportes_aquaticos", "Esportes aquáticos", /\b(?:snorkel|nadadeira|prancha de surf|colete jetski)\b/],
    ["ciclismo", "Ciclismo", /\b(?:bicicleta|capacete ciclismo|luva ciclismo)\b/],
    [
      "esportes_coletivos",
      "Esportes coletivos e raquetes",
      /\b(?:bola de futebol|bola de volei|bola de basquete|raquete|ping pong)\b/,
    ],
  ],
  "Audio TV": [
    ["televisores", "Televisores", /\b(?:smart tv|televisor|tv (?:led|qled|oled|4k))\b/],
    ["fones_audio", "Fones e headsets", /\b(?:fone de ouvido|fones de ouvido|headset|earbuds|earpods)\b/],
    [
      "caixas_som",
      "Caixas de som e soundbars",
      /\b(?:caixa de som|caixas de som|soundbar|alto falante|caixa amplificada)\b/,
    ],
    ["projecao", "Projetores", /\bprojetor\b/, /\b(?:video|lumens|full hd|4k|led)\b/],
  ],
  Eletrônicos: [
    [
      "relogios_inteligentes",
      "Relógios e pulseiras inteligentes",
      /\b(?:smart ?watch|smart ?band|galaxy watch|apple watch|relogios? inteligentes?|pulseiras? inteligentes?)\b/,
    ],
    [
      "comunicacao_e_seguranca",
      "Câmeras e comunicação",
      /\b(?:camera de seguranca|camera wifi|camera wi fi|porteiro|radio comunicador|walkie talkie)\b/,
    ],
    ["cameras", "Câmeras e fotografia", /\b(?:camera fotografica|camera digital|camera de acao|webcam)\b/],
    [
      "automacao",
      "Automação residencial",
      /\b(?:sensor inteligente|tomada inteligente|interruptor inteligente|hub de automacao)\b/,
    ],
  ],
  "Computadores e Notebook": [
    ["computadores", "Computadores e notebooks", /\b(?:notebook|laptop|macbook|mini pc|computador desktop)\b/],
    [
      "acessorios_notebook",
      "Acessórios de notebook",
      /\b(?:mochila|suporte|base|carregador|case)\b/,
      /\b(?:notebook|laptop)\b/,
    ],
    ["tablets", "Tablets", /\b(?:tablet|galaxy tab|ipad)\b/],
    ["monitores", "Monitores", /\bmonitor\b/, /\b(?:hz|ips|hd|4k|displayport|gamer)\b/],
  ],
  Periféricos: [
    ["teclados_mouses", "Teclados, mouses e controles de PC", /\b(?:teclado|mouse|trackball)\b/],
    ["monitores", "Monitores", /\bmonitor\b/, /\b(?:hz|ips|hd|4k|gamer)\b/],
    ["impressao", "Impressoras e suprimentos", /\b(?:impressora|cartucho|toner|filamento (?:para )?impressora)\b/],
    ["rede", "Redes e conectividade", /\b(?:roteador|router|switch de rede|access point|adaptador wi fi)\b/],
    ["cabos_adaptadores", "Cabos e adaptadores de informática", /\b(?:cabo hdmi|cabo usb|adaptador usb|hub usb)\b/],
  ],
  "Celulares e Smartphones": [
    ["smartphones", "Smartphones", /\b(?:smartphone|celular|iphone)\b/],
    [
      "acessorios_celular",
      "Capas e acessórios de celular",
      /\b(?:capa|pelicula|carregador|suporte)\b/,
      /\b(?:celular|smartphone|iphone|galaxy)\b/,
    ],
    ["energia_portatil", "Baterias e carregadores portáteis", /\b(?:power bank|powerbank|carregador portatil)\b/],
  ],
  "Casa, Móveis e Decoração": [
    [
      "cozinha_e_utensilios",
      "Cozinha e utensílios",
      /\b(?:panela|frigideira|faqueiro|tabua de corte|pote|porta condimento|faca de cozinha|faca chef)\b/,
    ],
    [
      "organizacao_e_mobiliario",
      "Organização e mobiliário",
      /\b(?:guarda roupa|armario|comoda|estante|prateleira|organizador|cadeira|mesa)\b/,
    ],
    ["cama_mesa_e_banho", "Cama, mesa e banho", /\b(?:toalha de banho|jogo de cama|lencol|edredom|travesseiro)\b/],
    ["decoracao", "Decoração", /\b(?:arvore de natal|vaso decorativo|quadro decorativo|cortina)\b/],
    ["banheiro", "Banheiro", /\b(?:chuveiro|ducha|torneira|assento sanitario)\b/],
    ["seguranca_residencial", "Segurança residencial", /\b(?:fechadura|cofre residencial|cadeado)\b/],
    ["viagem", "Malas e organização para viagens", /\b(?:mala de viagem|mala de bordo|bolsa de viagem)\b/],
  ],
  Eletrodomésticos: [
    ["refrigeracao", "Geladeiras e freezers", /\b(?:geladeira|refrigerador|freezer)\b/],
    [
      "lavanderia",
      "Lavadoras, secadoras e lava-louças",
      /\b(?:lavadora de roupas|maquina de lavar|lava e seca|tanquinho|secadora de roupas|lava loucas)\b/,
    ],
    [
      "cozinha_eletrodomesticos",
      "Fogões, fornos e micro-ondas",
      /\b(?:cooktop|fogao|forno eletrico|microondas|micro ondas)\b/,
    ],
  ],
  Eletroportáteis: [
    [
      "preparo_alimentos",
      "Preparo de alimentos",
      /\b(?:liquidificador|batedeira|mixer|panela eletrica|air fryer|fritadeira eletrica|grill|cafeteira|cozedor de ovos)\b/,
    ],
    ["limpeza_domestica", "Aspiradores e limpeza elétrica", /\b(?:aspirador|robo aspirador|limpador a vapor)\b/],
    [
      "cuidados_roupas",
      "Cuidados elétricos com roupas",
      /\b(?:ferro de passar|vaporizador de roupas|passadeira a vapor)\b/,
    ],
  ],
  Limpeza: [
    ["lavanderia", "Produtos para lavar roupas", /\b(?:sabao (?:em po|liquido)|lava roupas|amaciante|tira manchas)\b/],
    [
      "limpeza_domestica",
      "Produtos de limpeza doméstica",
      /\b(?:detergente|sabao para lava loucas|limpa maquina|desinfetante|limpa pisos|limpador|agua sanitaria)\b/,
    ],
    ["utensilios_limpeza", "Mops, panos e utensílios de limpeza", /\b(?:mop|vassoura|rodo|pano de limpeza|balde)\b/],
  ],
  "Iluminação e Elétrica": [
    [
      "chuveiros_eletricos",
      "Chuveiros e duchas elétricas",
      /\b(?:chuveiro|ducha)\b/,
      /\b(?:eletric[oa]|eletronic[oa]|\d+w)\b/,
    ],
    ["lampadas_luminarias", "Lâmpadas e luminárias", /\b(?:lampada|luminaria|refletor led|holofote led)\b/],
    [
      "instalacao_eletrica",
      "Instalação elétrica",
      /\b(?:filtro de linha|regua de tomadas|extensao eletrica|contator|disjuntor|tomada|interruptor)\b/,
    ],
    ["iluminacao_decorativa", "Iluminação decorativa", /\b(?:fita led|cordao de luz|pisca pisca)\b/],
    ["lanternas", "Lanternas de uso geral", /\b(?:lanterna|farolete)\b/],
  ],
  "Climatização e Ventilação": [
    ["ar_condicionado", "Ar-condicionado", /\bar condicionado\b/],
    ["ventiladores", "Ventiladores e circuladores", /\b(?:ventilador|circulador de ar)\b/],
    ["climatizadores", "Climatizadores e umidificadores", /\b(?:climatizador|umidificador)\b/],
    ["aquecedores", "Aquecedores", /\baquecedor\b/, /\b(?:ambiente|portatil|eletrico)\b/],
  ],
  Bebidas: [
    ["destilados", "Destilados", /\b(?:vodka|whisky|whiskey|gin|cachaca|rum)\b/],
    ["cervejas_vinhos", "Cervejas e vinhos", /\b(?:cerveja|vinho|espumante)\b/],
    ["nao_alcoolicas", "Bebidas não alcoólicas", /\b(?:refrigerante|suco|energetico|energy drink|agua mineral)\b/],
  ],
  "Bebês e Acessórios": [
    ["fraldas", "Fraldas", /\bfralda\b/],
    [
      "higiene_bebe",
      "Higiene do bebê",
      /\b(?:toalha umedecida|lenco umedecido|pomada|sabonete)\b/,
      /\b(?:bebe|baby|infantil)\b/,
    ],
    ["alimentacao_bebe", "Alimentação do bebê", /\b(?:mamadeira|chupeta|copo de transicao|cadeira de alimentacao)\b/],
    ["passeio_bebe", "Passeio e segurança do bebê", /\b(?:carrinho de bebe|bebe conforto|cadeirinha de carro)\b/],
  ],
  "Brinquedos e Artigos Infantis": [
    ["blocos_de_montar", "Blocos de montar", /\b(?:bloco de montar|blocos de montar)\b/],
    ["jogos_de_mesa", "Jogos de mesa", /\bjogo (?:de cartas|de tabuleiro)\b/],
    ["bonecos", "Bonecos e faz de conta", /\b(?:boneca|boneco|mercadinho infantil|cozinha de brinquedo)\b/],
    ["brinquedos_movimento", "Brinquedos de movimento", /\b(?:patinete infantil|triciclo infantil|motoca)\b/],
  ],
  "Games e Console": [
    ["consoles", "Consoles", /\b(?:console|playstation [345]|xbox series|nintendo switch)\b/],
    ["controles", "Controles para jogos", /\b(?:controle|joystick|gamepad|dualsense)\b/],
    ["jogos", "Jogos", /\b(?:jogo|game|ea sports|fc 2[0-9])\b/],
    ["acessorios_console", "Acessórios de console", /\b(?:base de carregamento|headset|fone|capa|suporte)\b/],
  ],
  "Papelaria e Livros": [
    ["livros", "Livros", /\blivro\b/],
    [
      "material_artistico",
      "Material artístico",
      /\b(?:bloco de desenho|tinta aquarela|lapis de cor|caneta artistica)\b/,
    ],
    [
      "escolar_escritorio",
      "Material escolar e de escritório",
      /\b(?:caderno|caneta|lapis|borracha|grampeador|agenda|mochilas? escolar(?:es)?|bolsas? escolar(?:es)?)\b/,
    ],
  ],
  "Tênis e Chinelos": [
    ["tenis", "Tênis", /\btenis\b/],
    ["chinelos_sandalias", "Chinelos e sandálias", /\b(?:chinelo|sandalia)\b/],
    ["botas", "Botas", /\bbota\b/],
  ],
};
for (const cat of ["Roupas e Moda Feminina", "Roupas e Moda Masculina", "Roupas e Calçados Infantil"])
  grupos[cat] = [
    ["parte_superior", "Camisas, camisetas e blusas", /\b(?:camisa|camiseta|blusa|moletom|jaqueta)\b/],
    ["parte_inferior", "Calças, shorts e bermudas", /\b(?:calca|shorts|bermuda|saia)\b/],
    ["conjuntos_vestidos", "Vestidos, conjuntos e macacões", /\b(?:vestido|conjunto|macacao|terno)\b/],
    ["moda_intima", "Moda íntima", /\b(?:cueca|calcinha|sutia|lingerie|pijama)\b/],
    ["acessorios_moda", "Acessórios de moda", /\b(?:cinto|carteira|bolsa|bone|oculos de sol|relogios?)\b/],
  ];
for (const [cat, rows] of Object.entries(grupos))
  for (const [id, label, tipo, ctx] of rows) add(cat, id, label, tipo, ctx);
const clima = "Climatização e Ventilação";
const pecaClima = /^(?:(?:kit|jogo|conjunto) (?:de )?)?(?:controle remoto|filtros?|helice|capacitor)\b/;
add(
  clima,
  "ar_split",
  "Split e inverter",
  /\bar condicionado\b/,
  /\b(?:split|inverter)\b/,
  /\b(?:portatil|janela)\b/,
  "ar_condicionado",
);
add(clima, "ar_portatil", "Ar-condicionado portátil", /\bar condicionado\b/, /\bportatil\b/, null, "ar_condicionado");
add(clima, "ar_janela", "Ar-condicionado de janela", /\bar condicionado\b/, /\bjanela\b/, null, "ar_condicionado");
add(clima, "ventiladores_teto", "Ventiladores de teto", /\bventilador\b/, /\bteto\b/, null, "ventiladores");
add(
  clima,
  "ventiladores_mesa_coluna",
  "Ventiladores de mesa e coluna",
  /\bventilador\b/,
  /\b(?:mesa|coluna|torre)\b/,
  null,
  "ventiladores",
);
add(clima, "ventiladores_portateis", "Ventiladores portáteis", /\bventilador\b/, /\bportatil\b/, null, "ventiladores");
add(clima, "purificadores_ar", "Purificadores de ar", /\bpurificador de ar\b/);
add(
  clima,
  "acessorios_climatizacao",
  "Peças e acessórios de climatização",
  pecaClima,
  /\b(?:ventilador|ar condicionado|climatizador)\b/,
);
add("Gamer e Hardware", "cadeiras_gamer", "Cadeiras gamer", /\bcadeira gamer\b/);
add(
  "Eletrodomésticos",
  "lava_loucas",
  "Lava-louças",
  /\blava loucas\b/,
  /\b(?:servicos|embutir|inox|127v|220v)\b/,
  /\b(?:sabao|detergente|liquido|tabletes)\b/,
  "lavanderia",
);
const porCategoria = new Map();
for (const item of catalogo) {
  if (!porCategoria.has(item.categoria)) porCategoria.set(item.categoria, []);
  porCategoria.get(item.categoria).push(item);
}
function contextoProduto(oferta) {
  const p = oferta.metadata?.produto || oferta.raw?.metadata?.produto || {};
  const titulo = normalizar(oferta.titulo || oferta.nome || oferta.raw?.titulo);
  const atributos = oferta.atributos || oferta.raw?.atributos || p.atributos;
  const tipos = [p.tipoProduto, p.productType],
    usos = [];
  const campos = Array.isArray(atributos)
    ? atributos.slice(0, 32).map((x) => [x?.nome || x?.name, x?.valor ?? x?.value])
    : atributos && typeof atributos === "object"
      ? Object.entries(atributos).slice(0, 32)
      : [];
  for (const [campo, valor] of campos) {
    if (typeof valor !== "string") continue;
    const chave = normalizar(campo);
    if (["uso", "finalidade", "aplicacao"].includes(chave)) usos.push(valor.slice(0, 240));
    if (["tipo", "tipo produto", "tipoproduto"].includes(chave)) tipos.push(valor);
  }
  const unicos = [
    ...new Set(
      tipos
        .filter((v) => typeof v === "string")
        .map((v) => normalizar(v.slice(0, 240)))
        .filter(Boolean),
    ),
  ];
  const generico = /^(?:produto|equipamento|modelo|item)(?: [a-z0-9]+){0,3}$/.test(titulo);
  // Um tipo estruturado só substitui um título genérico quando é inequívoco.
  const tipo = generico && unicos.length === 1 ? unicos[0] : titulo;
  const texto = normalizar([tipo, ...usos.slice(0, 8)].join(" "));
  return { titulo: tipo, texto, estruturado: tipo !== titulo || texto !== titulo };
}
function finalidadeEspecial(oferta) {
  const { titulo, texto, estruturado } = contextoProduto(oferta);
  if (
    estruturado &&
    !require("../../modules/inteligencia-universal/foundation-v1.service").avaliarSegurancaPublicacao({ titulo: texto })
      .ok
  )
    return null;
  if (
    !titulo ||
    /\b(?:sem (?:contexto|uso|finalidade)|nao (?:indicado|serve) para)\b/.test(texto) ||
    /\s\+\s/.test(oferta.titulo) ||
    /\b(?:miniatura|brinquedo|boneca|manual|livro|adesivo|tutorial|conserto|capa|suporte|instalacao|peca|kit de limpeza)\b/.test(
      titulo,
    )
  )
    return null;
  let categoria,
    motivo,
    secundarias = [];
  if (
    /^(?:kit (?:de )?)?(?:detergente|sabao|tabletes? de detergente|pastilhas? de detergente)\b/.test(titulo) &&
    /\b(?:lava loucas|maquina de lavar loucas)\b/.test(titulo)
  ) {
    categoria = "Limpeza";
    motivo = "insumo_de_limpeza";
  }
  if (
    /\b(?:limpa maquina de lavar|limpador (?:de|para) (?:maquina de lavar|lavadora de roupas)|mop lava e seca)\b/.test(
      titulo,
    )
  ) {
    categoria = "Limpeza";
    motivo = "identidade_utensilio_ou_insumo";
  }
  if (/\bshampoo automotivo\b/.test(titulo)) {
    categoria = "Automotivo";
    motivo = "limpeza_automotiva_explicita";
  }
  if (
    /\b(?:ar condicionado|ventilador|climatizador|circulador de ar|purificador de ar|umidificador de ar|aquecedor de ambiente)\b/.test(
      titulo,
    ) &&
    !/\b(?:automotivo|veicular|carro|radiador|notebook|processador|cpu|pc|gabinete|exaustor|gpu|aquario|freezer|geladeira|aspirador|painel solar|duto|mangueira|higienizador|limpador|limpa ar condicionado)\b/.test(
      titulo,
    )
  ) {
    categoria = clima;
    motivo = "equipamento_climatizacao";
    if (pecaClima.test(titulo)) motivo = "acessorio_climatizacao";
    else if (/\b(?:camping|acampamento)\b/.test(texto)) secundarias.push(C);
    else if (/\bteto\b/.test(titulo) && /\b(?:lampada|lustre|luminaria|iluminacao)\b/.test(titulo))
      secundarias.push("Iluminação e Elétrica");
    else if (/\b(?:ar condicionado|climatizador evaporativo|aquecedor de ambiente)\b/.test(texto))
      secundarias.push("Eletrodomésticos");
  }
  if (!categoria) return finalidadeOutdoor(titulo, texto, estruturado);
  const segmento = segmentar(oferta, categoria);
  if (!segmento) return null;
  return {
    categoria,
    ...segmento,
    motivo,
    fontes: ["titulo"],
    categoriasSecundarias: secundarias.map((categoria) => ({ categoria, motivo })),
  };
}
function finalidadeOutdoor(titulo, texto, estruturado) {
  if (
    /^(?:(?:kit|jogo|conjunto) (?:de )?)?(?:manual|livro|curso|capa|case|peca|suporte|brinquedo|refil de tinta|bateria|carregador|adaptador|bainha|protetor|miniatura|adesivo)\b/.test(
      titulo,
    ) ||
    /\b(?:brinquedo|miniatura|boneca)\b/.test(titulo)
  )
    return null;
  const matches = porCategoria
    .get(C)
    .filter(
      (e) => e.contexto && e.tipo.test(titulo) && e.contexto.test(texto) && (!e.excluir || !e.excluir.test(texto)),
    );
  if (!matches.length) return null;
  const e = matches.find((e) => e.pai) || matches[0];
  if (e.id === "iluminacao_cabeca" && !out.test(texto)) return null;
  if (
    e.id === "vestuario_outdoor" &&
    !/\b(?:uv\d*|fpu\d*|upf\d*|ripstop|poliamida|secagem rapida|para pesca|trilha|camping|outdoor)\b/.test(texto)
  )
    return null;
  const related = [];
  if (["iluminacao_outdoor", "iluminacao_cabeca"].includes(e.id))
    related.push({ categoria: "Iluminação e Elétrica", motivo: "iluminacao_outdoor_funcional" });
  if (e.id === "mobiliario_camping" || (e.id === "descanso_camping" && /\b(?:colchao|colchoes)\b/.test(titulo)))
    related.push({ categoria: "Casa, Móveis e Decoração", motivo: "mobiliario_ou_descanso_funcional" });
  if (e.id === "refrigeracao_portatil" && /\b(?:geladeira|refrigerador)\b/.test(titulo))
    related.push({ categoria: "Eletrodomésticos", motivo: "refrigerador_portatil_identificado" });
  if (
    e.id === "vestuario_outdoor" &&
    /\b(?:masculin[oa]|feminin[oa])\b/.test(titulo) &&
    !/\b(?:unissex|infantil|crianca|juvenil)\b/.test(titulo)
  ) {
    const m = /\bmasculin[oa]\b/.test(titulo),
      f = /\bfeminin[oa]\b/.test(titulo);
    if (m !== f)
      related.push({
        categoria: m ? "Roupas e Moda Masculina" : "Roupas e Moda Feminina",
        motivo: "publico_explicito",
      });
  }
  if (e.id === "mochilas_aventura" && /\b(?:esportes?|esportivas?|treino|trekking|trilhas?)\b/.test(texto))
    related.push({ categoria: "Esporte e Suplementos", motivo: "uso_esportivo_explicito" });
  return {
    categoria: C,
    subcategoria: e.id,
    segmentosCompativeis: e.pai ? [e.pai] : [],
    categoriasSecundarias: related,
    motivo: "tipo_e_finalidade_outdoor",
    fontes: ["titulo", ...(estruturado ? ["atributos"] : [])],
  };
}
function segmentar(oferta, categoria, anterior) {
  const { titulo, texto, estruturado } = contextoProduto(oferta);
  if (categoria === "Eletrônicos" &&
      /^(?:(?:kit|jogo|conjunto) (?:de )?)?(?:pulseiras?|capas?|peliculas?|carregador(?:es)?|cabos?|suportes?|cases?|baterias?|telas?|protetor(?:es)?)\b/.test(titulo) &&
      !/^pulseiras? inteligentes?\b/.test(titulo)) return null;
  // Existing category authority is preserved. Never classify solely by catalog.
  if (
    estruturado &&
    !require("../../modules/inteligencia-universal/foundation-v1.service").avaliarSegurancaPublicacao({ titulo: texto })
      .ok
  )
    return null;
  if (
    !titulo ||
    /\bsem (?:contexto|finalidade|uso)\b/.test(texto) ||
    /^(?:livro sobre|manual|curso|miniatura|adesivo|estampa)\b/.test(titulo)
  )
    return null;
  if (
    /^(?:capa|suporte|pelicula|case|carregador|adaptador|peca|refil|cabo)\b/.test(titulo) &&
    ![
      "Computadores e Notebook",
      "Celulares e Smartphones",
      "Periféricos",
      "Games e Console",
      "Gamer e Hardware",
      "Automotivo",
    ].includes(categoria)
  )
    return null;
  if (
    categoria === "Eletrodomésticos" &&
    /\b(?:potes?|organizadores?|detergente|sabao|tabletes|squeeze|limpa maquina|mop|limpador|filtro|refil)\b/.test(
      titulo,
    )
  )
    return null;
  if (
    categoria === "Computadores e Notebook" &&
    /\b(?:cabe o|adaptador|mesa|memoria|modulo|cabo|teclado|bateria|ssd|cooler|pelicula)\b/.test(titulo) &&
    !/^(?:notebook|laptop|macbook)\b/.test(titulo)
  )
    return null;
  if (categoria === "Gamer e Hardware" && /^(?:notebook|computador|pc gamer|kit (?:gamer|upgrade))\b/.test(titulo))
    return null;
  if (
    categoria === "Celulares e Smartphones" &&
    /\b(?:controle|joystick|gamepad|compativel com|para celular)\b/.test(titulo) &&
    !/\b(?:capa|carregador|pelicula|suporte)\b/.test(titulo)
  )
    return null;
  if (categoria === "Esporte e Suplementos" && /\b(?:bar|bartender|drinks|coquetel)\b/.test(titulo)) return null;
  if (
    categoria === "Perfumaria, Farmácia e Beleza" &&
    /\b(?:automotivo|pet|caes|gatos|veterinario|roupas|detergente)\b/.test(titulo)
  )
    return null;
  // Uma medida de comprimento da haste com resistência em libras e montagem
  // identifica uma vara mesmo quando o título omite o substantivo.
  if (
    categoria === C &&
    /\b(?:carretilha|molinete)\b/.test(titulo) &&
    /\b[1-9] \d{1,2}\s*(?:m|mts|metros)\b/.test(titulo) &&
    /\b\d+\s*lbs?\b/.test(titulo) &&
    !/\b(?:kit|combo|conjunto|linha|carretel|capa|suporte|resina|passador|reparo|graxa|oleo)\b/.test(titulo)
  )
    return { subcategoria: "varas_pesca", segmentosCompativeis: [] };
  const matches = (porCategoria.get(categoria) || []).filter(
    (e) => e.tipo.test(titulo) && (!e.contexto || e.contexto.test(texto)) && (!e.excluir || !e.excluir.test(texto)),
  );
  // Distinct product types in a kit are not resolved by first keyword.
  if (/\s\+\s/.test(String(oferta.titulo || "")) && new Set(matches.map((e) => e.id)).size > 1) return null;
  const acessorio = matches.find((e) =>
    [
      "acessorios_climatizacao",
      "acessorios_notebook",
      "acessorios_celular",
      "controles",
      "acessorios_console",
    ].includes(e.id),
  );
  const e =
    acessorio ||
    matches.find((e) => e.pai) ||
    matches.find((e) => e.id === anterior) ||
    matches.find((e) => e.contexto && e.id.startsWith("acessorios_")) ||
    matches[0];
  if (!e) return null;
  return { subcategoria: e.id, segmentosCompativeis: e.pai ? [e.pai] : [] };
}
function taxonomia() {
  const out = {};
  for (const e of catalogo) {
    (out[e.categoria] ||= []).push({
      id: slug(e.categoria) + "/" + slug(e.id),
      label: e.label,
      ...(e.pai ? { parentId: slug(e.categoria) + "/" + e.pai } : {}),
    });
  }
  return out;
}
module.exports = { segmentar, finalidadeEspecial, taxonomia };
