const assert = require("assert");

const chamadas = [];
let respostas = [];

global.fetch = async function fetchMock(url, opcoes = {}) {
  const body = opcoes.body instanceof URLSearchParams
    ? opcoes.body
    : new URLSearchParams(opcoes.body || "");
  const method = body.get("method");

  chamadas.push({
    url,
    method,
    params: Object.fromEntries(body.entries())
  });

  const proxima = respostas.shift();
  if (!proxima) {
    throw new Error(`Resposta mock ausente para ${method}`);
  }
  if (proxima.throw) {
    throw proxima.throw;
  }

  return {
    ok: proxima.ok !== false,
    status: proxima.status || 200,
    url: proxima.url || url,
    headers: {
      get: (nome) => String(nome || "").toLowerCase() === "location" ? (proxima.location || "") : ""
    },
    json: async () => proxima.data,
    text: async () => proxima.text || ""
  };
};

const {
  importarAliExpress,
  extrairProductIdAliExpressManual,
  expandirShortlinkAliExpressSeguro
} = require("../marketplaces/aliexpress/importar");
const { importarAliExpressEngine } = require("../modules/engine/importer/adapters/aliexpress.adapter");
const { normalizarOfertaImportada } = require("../modules/engine/importer/importer.service");
const { montarOfertaUniversalEngine } = require("../modules/engine/oferta-universal.contract");
const {
  importarProdutoManual
} = require("../marketplaces/manual/importar-produto");

function credenciais() {
  return {
    appKey: "app_key_teste",
    secret: "secret_teste",
    trackingId: "tracking_teste"
  };
}

function resetar(respostasMock = []) {
  chamadas.length = 0;
  respostas = [...respostasMock];
}

function respostaDetalhe(produto) {
  return {
    data: {
      aliexpress_affiliate_productdetail_get_response: {
        resp_result: {
          resp_code: "200",
          result: {
            products: {
              product: produto
            }
          }
        }
      }
    }
  };
}

function respostaQuery(produtos) {
  return {
    data: {
      aliexpress_affiliate_product_query_response: {
        resp_result: {
          result: {
            products: {
              product: produtos
            }
          }
        }
      }
    }
  };
}

function respostaLink(link) {
  return {
    data: {
      aliexpress_affiliate_link_generate_response: {
        resp_result: {
          result: {
            promotion_links: {
              promotion_link: [
                {
                  promotion_link: link
                }
              ]
            }
          }
        }
      }
    }
  };
}

function respostaRedirectFinal(urlFinal) {
  return {
    status: 200,
    url: urlFinal,
    data: {}
  };
}

function respostaRedirectLocation(location) {
  return {
    status: 302,
    location,
    data: {}
  };
}

function respostaHtml(urlFinal, html = "") {
  return {
    status: 200,
    url: urlFinal,
    text: html,
    data: {}
  };
}

function produtoAli(id, extras = {}) {
  return {
    product_id: id,
    product_title: `Produto Ali ${id}`,
    target_sale_price: "123.45",
    target_original_price: "199.90",
    product_main_image_url: "//ae01.alicdn.com/produto.jpg",
    promotion_link: `https://s.click.aliexpress.com/e/_${id}`,
    product_detail_url: `https://www.aliexpress.com/item/${id}.html`,
    first_level_category_name: "Eletronicos",
    ...extras
  };
}

function config(extra = {}) {
  return {
    clienteId: "cliente_ali",
    credenciais: credenciais(),
    gerarLinkOptimus: (link) => `https://go.optimus.test/r/${encodeURIComponent(link)}`,
    ...extra
  };
}

async function testarDetalheFuncionando() {
  const id = "1005001111111111";
  resetar([
    respostaDetalhe(produtoAli(id)),
    respostaLink("https://s.click.aliexpress.com/e/_SHORT111")
  ]);

  const produto = await importarAliExpress(`https://www.aliexpress.com/item/${id}.html`, config());

  assert.strictEqual(produto.titulo, `Produto Ali ${id}`);
  assert.strictEqual(produto.precoAtual, "123,45");
  assert.strictEqual(produto.precoAntigo, "199,90");
  assert.strictEqual(produto.imagem, "https://ae01.alicdn.com/produto.jpg");
  assert.ok(produto.linkAfiliado.startsWith("https://go.optimus.test/r/"));
  assert.strictEqual(chamadas[0].method, "aliexpress.affiliate.productdetail.get");
  assert.ok(chamadas[0].params.fields.split(",").includes("product_id"), "API deve retornar a identidade exigida pela selecao factual");
  assert.strictEqual(chamadas[1].method, "aliexpress.affiliate.link.generate");
  assert.strictEqual(chamadas[1].params.source_values, "https://s.click.aliexpress.com/e/_1005001111111111");
}

async function testarProvaApiChegaAoImportadorUniversal() {
  const id = "1005001111111111";
  const titulo = "Barraca de Camping Nautika 4 pessoas";
  const url = "https://www.aliexpress.com/item/" + id + ".html";
  const job = { id: 9001, evento_id: 9002, cliente_id: "cliente_ali", marketplace: "aliexpress" };
  resetar([
    respostaDetalhe(produtoAli(id, { product_title: titulo })),
    respostaLink("https://s.click.aliexpress.com/e/_CI111")
  ]);
  const resultado = await importarAliExpressEngine({
    job, evento: { texto_original: "De R$ 199,90 por R$ 89,90\n" + url },
    links: [{ id: 9003, url_original: url, url_normalizada: url }],
    deps: { getIntegracaoCliente: () => ({ credenciais: credenciais() }) }
  });
  assert.strictEqual(resultado.ok, true, resultado.motivo);
  const oferta = normalizarOfertaImportada(resultado, job);
  assert.strictEqual(oferta.metadata.provaTituloTecnicoValidada?.titulo.valor, titulo);
  assert.strictEqual(oferta.metadata.provaTituloTecnicoValidada?.ocorrenciaLink.id, "9003");
  assert.strictEqual(oferta.categoria, "Pesca e Camping");
  assert.strictEqual(chamadas.filter(c => c.method === "aliexpress.affiliate.productdetail.get").length, 1);
}

async function testarFallbackQueryComMesmoProductId() {
  const id = "1005002222222222";
  resetar([
    respostaDetalhe({ product_id: id }),
    respostaQuery([
      produtoAli("1005000000000000"),
      produtoAli(id, {
        product_title: "Produto recuperado pela query",
        promotion_link_short: "https://s.click.aliexpress.com/e/_MATCH222"
      })
    ]),
    respostaLink("https://s.click.aliexpress.com/e/_SHORT222")
  ]);

  const produto = await importarAliExpress(`https://www.aliexpress.com/item/${id}.html`, config());

  assert.strictEqual(produto.titulo, "Produto recuperado pela query");
  assert.strictEqual(produto.precoAtual, "123,45");
  assert.strictEqual(produto.imagem, "https://ae01.alicdn.com/produto.jpg");
  assert.strictEqual(chamadas[1].method, "aliexpress.affiliate.product.query");
  assert.strictEqual(chamadas[1].params.keywords, id);
  assert.strictEqual(chamadas[2].params.source_values, "https://s.click.aliexpress.com/e/_MATCH222");
}

async function testarQueryRejeitaProdutoDiferente() {
  const id = "1005003333333333";
  resetar([
    respostaDetalhe({}),
    respostaQuery([
      produtoAli("1005004444444444")
    ])
  ]);

  const produto = await importarAliExpress(`https://www.aliexpress.com/item/${id}.html`, config());

  assert.strictEqual(produto.titulo, "Produto AliExpress");
  assert.strictEqual(produto.precoAtual, "");
  assert.strictEqual(produto.imagem, "");
  assert.strictEqual(chamadas.length, 2);
}

async function testarRedirectRegionalVinculadoAoMesmoProduto() {
  // VPS observed: a.aliexpress.com -> aliexpress.com -> www.aliexpress.com -> www.aliexpress.us.
  // Product/credentials are synthetic; no live API or affiliate conversion.
  const id = "1005001234567890";
  const original = "https://a.aliexpress.com/_pcRegionalFixture";
  const com = `https://www.aliexpress.com/item/${id}.html`;
  const regional = `https://www.aliexpress.us/item/${id}.html`;
  resetar([
    respostaRedirectLocation(`https://aliexpress.com/item/${id}.html`),
    { ...respostaRedirectLocation(com), status: 301 },
    respostaRedirectLocation(regional), respostaRedirectFinal(regional),
    respostaDetalhe(produtoAli(id)), respostaLink("https://s.click.aliexpress.com/e/_regionalWorkspace")
  ]);
  const product = await importarAliExpress(original, config({ contextoEngine: {
    conversaoLinkAlternativo: true, papelLink: "link_pc"
  } }));
  assert.notStrictEqual(product.titulo, "Produto AliExpress");
  assert.strictEqual(product.produtoId, id);
  assert.strictEqual(product.metadata.afiliacaoWorkspace.conversaoStatus, "convertida");
  const api = chamadas.find(c => c.method === "aliexpress.affiliate.productdetail.get");
  assert(api, "regional transport must reach the existing identity API");
  assert.strictEqual(api.params.product_ids, id);
  assert.strictEqual(api.params.ship_to_country, "BR");
  assert.strictEqual(api.params.target_currency, "BRL");
  assert.strictEqual(chamadas.find(c => c.method === "aliexpress.affiliate.link.generate").params.source_values, original,
    "conversion must preserve the original workspace occurrence, not the regional URL");

  const remapped = "https://www.aliexpress.us/item/3256809999999999.html";
  resetar([
    respostaRedirectLocation(com), respostaRedirectLocation(remapped),
    respostaDetalhe(produtoAli(id)), respostaLink("https://s.click.aliexpress.com/e/_workspaceComConfirmed")
  ]);
  const confirmed = await importarAliExpress(original, config({ contextoEngine: {
    conversaoLinkAlternativo: true, papelLink: "link_pc"
  } }));
  assert.strictEqual(confirmed.produtoId,id,"regional ID must not replace the official .com identity");
  assert.strictEqual(chamadas.find(c=>c.method==="aliexpress.affiliate.productdetail.get").params.product_ids,id);
  assert.ok(!chamadas.some(c=>c.url===remapped),"must not follow an unproven regional identity");
  assert.strictEqual(chamadas.find(c=>c.method==="aliexpress.affiliate.link.generate").params.source_values,original);
  resetar([
    respostaRedirectLocation(com), respostaRedirectLocation(remapped),
    respostaDetalhe(produtoAli("1005009999999999")), respostaQuery([produtoAli("1005009999999999")])
  ]);
  const rejected = await importarAliExpress(original,config());
  assert.strictEqual(rejected.titulo,"Produto AliExpress");
  assert.ok(!chamadas.some(c=>c.method==="aliexpress.affiliate.link.generate"),"wrong API identity must never reach conversion");

  for (const destination of [
    `https://www.aliexpress.us.evil.test/item/${id}.html`,
    `http://www.aliexpress.us/item/${id}.html`,
    `https://user:pass@www.aliexpress.us/item/${id}.html`,
    `https://www.aliexpress.us:8443/item/${id}.html`,
    `https://www.aliexpress.us/login?productId=${id}`
  ]) {
    const visited = [];
    const responses = [respostaRedirectLocation(com), respostaRedirectLocation(destination)];
    const result = await expandirShortlinkAliExpressSeguro(original, { fetch: async url => {
      visited.push(url); const r=responses.shift();
      if (!r) throw new Error("forbidden_regional_request");
      return { ...r, url, headers: { get: name => name === "location" ? r.location : null } };
    } });
    assert.strictEqual(result.ok, false, "unsafe or different regional products must stay rejected");
    assert.strictEqual(visited.length, 2, "must reject before requesting an unapproved destination");
  }
  const direct = await expandirShortlinkAliExpressSeguro(original, { fetch: async url => ({
    status: 302, url, headers: { get: () => regional }
  }) });
  assert.strictEqual(direct.ok, false, "regional entry needs a prior .com product identity");
}

async function testarShortlinkExpandeExtraiProductIdEImagemChegaOfertaUniversal() {
  const id = "1005011559438577";
  const urlCanonica = `https://star.aliexpress.com/share/share.htm?productId=${id}`;
  resetar([
    respostaRedirectFinal(urlCanonica),
    respostaDetalhe(produtoAli(id, {
      product_main_image_url: "//ae01.alicdn.com/canonica.jpg",
      product_small_image_urls: {
        string: [
          "//ae01.alicdn.com/canonica.jpg",
          "//ae01.alicdn.com/secundaria.jpg"
        ]
      },
      product_title: "Controle 8BitDo Ultimate 2",
      target_sale_price: "299.90"
    })),
    respostaLink("https://s.click.aliexpress.com/e/_SHORTIMG")
  ]);

  const produto = await importarAliExpress("https://a.aliexpress.com/_c3yudse3", config());
  const ofertaUniversal = montarOfertaUniversalEngine({
    oferta: {
      id: 1,
      marketplace: "aliexpress",
      titulo: produto.titulo,
      preco: 299.9,
      imagem: produto.imagem,
      imagemOrigem: "aliexpress_produto_canonico_pc",
      linkOriginal: produto.linkOriginal,
      linkAfiliado: produto.linkAfiliado
    },
    job: {
      id: 2,
      evento_id: 3,
      cliente_id: "cliente_ali",
      marketplace: "aliexpress"
    },
    metadata: {
      adapter: "aliexpress",
      produto
    }
  });

  assert.strictEqual(produto.linkOriginal, urlCanonica);
  assert.strictEqual(produto.imagem, "https://ae01.alicdn.com/canonica.jpg");
  assert.strictEqual(ofertaUniversal.midia.imagemPrincipal, "https://ae01.alicdn.com/canonica.jpg");
  assert.strictEqual(chamadas[0].method, null);
  assert.strictEqual(chamadas[0].url, "https://a.aliexpress.com/_c3yudse3");
  assert.strictEqual(chamadas[1].method, "aliexpress.affiliate.productdetail.get");
  assert.strictEqual(chamadas[1].params.product_ids, id);
}

async function testarSClickExpandeExtraiProductIdEImagem() {
  const id = "1005011559438666";
  const urlCanonica = `https://www.aliexpress.com/item/${id}.html?spm=a2g0o`;
  resetar([
    respostaRedirectFinal(urlCanonica),
    respostaDetalhe(produtoAli(id, {
      product_main_image_url: "//ae01.alicdn.com/sclick.jpg"
    })),
    respostaLink("https://s.click.aliexpress.com/e/_SHORTSCLICK")
  ]);

  const produto = await importarAliExpress("https://s.click.aliexpress.com/e/_abc123", config());

  assert.strictEqual(produto.linkOriginal, urlCanonica);
  assert.strictEqual(produto.imagem, "https://ae01.alicdn.com/sclick.jpg");
  assert.strictEqual(chamadas[0].method, null);
  assert.strictEqual(chamadas[0].url, "https://s.click.aliexpress.com/e/_abc123");
  assert.strictEqual(chamadas[1].method, "aliexpress.affiliate.productdetail.get");
  assert.strictEqual(chamadas[1].params.product_ids, id);
}

async function testarFallbackMetadataHtmlSemProductId() {
  resetar([
    respostaRedirectFinal("https://a.aliexpress.com/_semProductId"),
    respostaHtml(
      "https://a.aliexpress.com/_semProductId",
      '<html><head><meta property="og:image" content="https://ae01.alicdn.com/k/fallback.jpg"></head></html>'
    )
  ]);

  const produto = await importarAliExpress("https://a.aliexpress.com/_semProductId", config());

  assert.strictEqual(produto.titulo, "Produto AliExpress");
  assert.strictEqual(produto.imagem, "https://ae01.alicdn.com/k/fallback.jpg");
  assert.strictEqual(produto.imagemOrigem, "aliexpress_html_metadata");
  assert.strictEqual(produto.metadata.imagemFallbackConservador, true);
  assert.strictEqual(produto.metadata.imagemFallbackMotivo, "metadata_imagem_oficial");
  assert.strictEqual(chamadas.length, 2);
  assert.strictEqual(chamadas[1].method, null);
}

async function testarFallbackMetadataNaoAceitaImagemExterna() {
  resetar([
    respostaRedirectFinal("https://a.aliexpress.com/_semProductId"),
    respostaHtml(
      "https://a.aliexpress.com/_semProductId",
      '<html><head><meta name="twitter:image" content="https://example.com/falsa.jpg"></head></html>'
    )
  ]);

  const produto = await importarAliExpress("https://a.aliexpress.com/_semProductId", config());

  assert.strictEqual(produto.titulo, "Produto AliExpress");
  assert.strictEqual(produto.imagem, "");
  assert.strictEqual(produto.metadata.imagemFallbackConservador, undefined);
  assert.strictEqual(chamadas.length, 2);
}

async function testarProductSmallImageUrlsComoSecundaria() {
  const id = "1005011559438000";
  resetar([
    respostaDetalhe(produtoAli(id, {
      product_main_image_url: "",
      product_small_image_urls: {
        string: [
          "//ae01.alicdn.com/secundaria-principal.jpg",
          "//ae01.alicdn.com/secundaria-dois.jpg"
        ]
      }
    })),
    respostaLink("https://s.click.aliexpress.com/e/_SHORTSEC")
  ]);

  const produto = await importarAliExpress(`https://www.aliexpress.com/item/${id}.html`, config());

  assert.strictEqual(produto.imagem, "https://ae01.alicdn.com/secundaria-principal.jpg");
  assert.strictEqual(chamadas[0].params.product_ids, id);
}

async function testarProdutoSemImagemContinuaValido() {
  const id = "1005011559438111";
  resetar([
    respostaDetalhe(produtoAli(id, {
      product_main_image_url: "",
      product_small_image_urls: "",
      image_url: ""
    })),
    respostaLink("https://s.click.aliexpress.com/e/_SHORTTXT")
  ]);

  const produto = await importarAliExpress(`https://www.aliexpress.com/item/${id}.html`, config());

  assert.strictEqual(produto.titulo, `Produto Ali ${id}`);
  assert.strictEqual(produto.precoAtual, "123,45");
  assert.strictEqual(produto.imagem, "");
  assert.strictEqual(produto.aviso, "Dados parciais retornados pela API AliExpress.");
  assert.strictEqual(chamadas.length, 2, "produto sem imagem nao deve cair para query/fallback generico");
  assert.strictEqual(chamadas[1].method, "aliexpress.affiliate.link.generate");
}

async function testarLandingMoedasSemProductIdConverteComoAlternativo() {
  const landing = "https://sale.aliexpress.com/coins-land.htm";
  resetar([
    respostaRedirectFinal(landing),
    respostaHtml(landing),
    respostaLink("https://s.click.aliexpress.com/e/_COINSLANDING")
  ]);

  const produto = await importarAliExpress("https://a.aliexpress.com/_coinsLanding", config({
    gerarLinkOptimus: link => link,
    contextoEngine: {
      conversaoLinkAlternativo: true,
      papelLink: "link_moedas"
    }
  }));

  assert.strictEqual(produto.linkOriginal, landing);
  assert.strictEqual(produto.linkAfiliado, "https://s.click.aliexpress.com/e/_COINSLANDING");
  assert.strictEqual(produto.papelLink, "link_moedas");
  assert.strictEqual(produto.metadata.conversaoLinkAlternativo, true);
  assert.strictEqual(chamadas[2].method, "aliexpress.affiliate.link.generate");
  assert.strictEqual(chamadas[2].params.source_values, "https://a.aliexpress.com/_coinsLanding");
}

async function testarConversaoOcorrenciaUsaUrlOriginalComoSourceValues() {
  const id = "1005011981610735";
  const shortlinkOriginal = "https://a.aliexpress.com/_c4a74LPv";
  const urlExpandida = `https://www.aliexpress.com/item/${id}.html?via=pc`;
  resetar([
    respostaRedirectFinal(urlExpandida),
    respostaDetalhe(produtoAli(id, {
      promotion_link_short: "https://s.click.aliexpress.com/e/_PROMOAPI",
      product_detail_url: urlExpandida
    })),
    respostaLink("https://s.click.aliexpress.com/e/_PCWORKSPACE")
  ]);

  const produto = await importarAliExpress(shortlinkOriginal, config({
    gerarLinkOptimus: link => link,
    contextoEngine: {
      conversaoLinkAlternativo: true,
      papelLink: "link_pc"
    }
  }));

  assert.strictEqual(produto.linkAfiliado, "https://s.click.aliexpress.com/e/_PCWORKSPACE");
  assert.strictEqual(produto.metadata.sourceValuesUsado, shortlinkOriginal);
  assert.strictEqual(produto.metadata.linkAfiliadoBaseProduto, "https://s.click.aliexpress.com/e/_PROMOAPI");
  assert.strictEqual(chamadas[2].method, "aliexpress.affiliate.link.generate");
  assert.strictEqual(chamadas[2].params.source_values, shortlinkOriginal);
}

async function testarRedirectExternoInseguroRejeitado() {
  resetar([
    respostaRedirectLocation("https://example.com/item/1005011559438577.html")
  ]);

  const produto = await importarAliExpress("https://a.aliexpress.com/_externo", config());

  assert.strictEqual(produto.titulo, "Produto AliExpress");
  assert.strictEqual(produto.imagem, "");
  assert.strictEqual(produto.motivoErroAliExpress, "redirect_destino_inseguro");
  assert.strictEqual(chamadas.length, 1);
}

async function testarTimeoutMantemOfertaTextual() {
  const erro = new Error("tempo esgotado");
  erro.name = "AbortError";
  resetar([
    { throw: erro }
  ]);

  const produto = await importarAliExpress("https://a.aliexpress.com/_timeout", config());

  assert.strictEqual(produto.titulo, "Produto AliExpress");
  assert.strictEqual(produto.imagem, "");
  assert.strictEqual(produto.motivoErroAliExpress, "timeout_expansao_shortlink");
  assert.strictEqual(chamadas.length, 1);
}

async function testarExpansaoRejeitaHostPrivado() {
  const resultado = await expandirShortlinkAliExpressSeguro("https://a.aliexpress.com/_privado", {
    fetch: async () => ({
      status: 302,
      url: "https://a.aliexpress.com/_privado",
      headers: {
        get: () => "http://127.0.0.1/item/1005011559438577.html"
      }
    })
  });

  assert.strictEqual(resultado.ok, false);
  assert.strictEqual(resultado.motivo, "redirect_destino_inseguro");
}

function testarExtracaoId() {
  assert.strictEqual(
    extrairProductIdAliExpressManual("https://www.aliexpress.com/item/1005005555555555.html"),
    "1005005555555555"
  );
  assert.strictEqual(
    extrairProductIdAliExpressManual("https://www.aliexpress.com/item/x.html?product_id=1005006666666666"),
    "1005006666666666"
  );
  assert.strictEqual(
    extrairProductIdAliExpressManual("https://www.aliexpress.com/item/x.html?itemId=1005007777777777"),
    "1005007777777777"
  );
  assert.strictEqual(
    extrairProductIdAliExpressManual("https://redirect.test/?url=https%3A%2F%2Fwww.aliexpress.com%2Fitem%2F1005008888888888.html"),
    "1005008888888888"
  );
}

async function testarRadarUsaImportadorModularComCredenciaisDoCliente() {
  const id = "1005009999999999";
  let importadorModularChamado = false;
  let clienteIdRecebido = "";
  let trackingRecebido = "";

  resetar([
    respostaDetalhe(produtoAli(id)),
    respostaLink("https://s.click.aliexpress.com/e/_RADAR999")
  ]);

  const resultado = await importarProdutoManual({
    clienteId: "cliente_radar",
    body: {
      url: `https://www.aliexpress.com/item/${id}.html`,
      marketplace: "aliexpress"
    }
  }, {
    getClienteId: req => req.clienteId,
    getIntegracaoCliente: (clienteId, marketplace) => {
      assert.strictEqual(clienteId, "cliente_radar");
      assert.strictEqual(marketplace, "aliexpress");
      return {
        clienteId,
        credenciais: {
          appKey: "app_key_radar",
          secret: "secret_radar",
          trackingId: "tracking_radar"
        }
      };
    },
    importarAliExpress: (url, configAli = {}) => {
      importadorModularChamado = true;
      clienteIdRecebido = configAli.clienteId;
      trackingRecebido = configAli.credenciais?.trackingId || "";
      return importarAliExpress(url, {
        ...configAli,
        gerarLinkOptimus: (link, marketplace, contexto = {}) =>
          `https://go.optimus.test/${contexto.clienteId}/${marketplace}/${encodeURIComponent(link)}`
      });
    }
  });

  assert.strictEqual(resultado.status, 200);
  assert.strictEqual(resultado.body.titulo, `Produto Ali ${id}`);
  assert.strictEqual(importadorModularChamado, true);
  assert.strictEqual(clienteIdRecebido, "cliente_radar");
  assert.strictEqual(trackingRecebido, "tracking_radar");
  assert.ok(resultado.body.linkAfiliado.includes("/cliente_radar/aliexpress/"));
  assert.strictEqual(chamadas[0].method, "aliexpress.affiliate.productdetail.get");
  assert.strictEqual(chamadas[1].method, "aliexpress.affiliate.link.generate");
  assert.strictEqual(chamadas[1].params.tracking_id, "tracking_radar");
}

async function testarClienteSemIntegracaoNaoContaminaOutroCliente() {
  resetar([]);

  const resultado = await importarProdutoManual({
    clienteId: "cliente_sem_ali",
    body: {
      url: "https://www.aliexpress.com/item/1005001234567890.html",
      marketplace: "aliexpress"
    }
  }, {
    getClienteId: req => req.clienteId,
    getIntegracaoCliente: (clienteId, marketplace) => {
      if (clienteId === "cliente_com_ali" && marketplace === "aliexpress") {
        return {
          clienteId,
          credenciais: credenciais()
        };
      }
      return null;
    },
    importarAliExpress: () => {
      throw new Error("importador nao deveria ser chamado sem integracao do cliente");
    }
  });

  assert.strictEqual(resultado.status, 400);
  assert.strictEqual(resultado.body.ok, false);
  assert.match(resultado.body.erro, /Integra/i);
  assert.strictEqual(chamadas.length, 0);
}

(async () => {
  await testarRedirectRegionalVinculadoAoMesmoProduto();
  await testarDetalheFuncionando();
  await testarProvaApiChegaAoImportadorUniversal();
  await testarFallbackQueryComMesmoProductId();
  await testarQueryRejeitaProdutoDiferente();
  await testarShortlinkExpandeExtraiProductIdEImagemChegaOfertaUniversal();
  await testarSClickExpandeExtraiProductIdEImagem();
  await testarFallbackMetadataHtmlSemProductId();
  await testarFallbackMetadataNaoAceitaImagemExterna();
  await testarProductSmallImageUrlsComoSecundaria();
  await testarProdutoSemImagemContinuaValido();
  await testarLandingMoedasSemProductIdConverteComoAlternativo();
  await testarConversaoOcorrenciaUsaUrlOriginalComoSourceValues();
  await testarRedirectExternoInseguroRejeitado();
  await testarTimeoutMantemOfertaTextual();
  await testarExpansaoRejeitaHostPrivado();
  testarExtracaoId();
  await testarRadarUsaImportadorModularComCredenciaisDoCliente();
  await testarClienteSemIntegracaoNaoContaminaOutroCliente();
  console.log("aliexpress-manual-importador.test.js ok");
})().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
