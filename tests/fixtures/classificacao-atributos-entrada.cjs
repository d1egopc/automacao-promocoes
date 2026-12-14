"use strict";
const {montarProvaTituloTecnico}=require("../../modules/engine/importer/adapters/prova-identidade-tecnica");
const {criarEvidenciaCategoriaMarketplace}=require("../../marketplaces/inteligencia/classificador-categorias");
function entrada({prova=true,divergente=false}={}){
 const job={id:"job-fixture",evento_id:"evento-fixture",cliente_id:"workspace-fixture",marketplace:"amazon"};
 const url="https://www.amazon.com.br/dp/B000000911",link={id:"produto-fixture",url_original:url};
 const titulo="Produto Factual Modelo XY300";
 const produto={titulo,produtoId:"B000000911",asin:"B000000911"};
 const metadata={adapter:"amazon",jobId:job.id,eventoId:job.evento_id,clienteId:job.cliente_id,produto,linkOriginalEngine:url,diagnosticoAmazon:{tituloOrigem:"amazon_importer"},linksComerciais:[{id:link.id,urlOriginal:url,papelLink:"produto"}]};
 if(prova)metadata.provaTituloTecnico=montarProvaTituloTecnico({marketplace:"amazon",job,workspaceId:job.cliente_id,
  links:[link],linkEscolhido:{link},urlOriginal:url,urlCanonica:url,produtoId:produto.produtoId,titulo,fonteTitulo:"amazon_importer"});
 if(divergente)metadata.provaTituloTecnico.workspaceId="workspace-estranho";
 return {job,raw:{marketplace:"amazon",titulo,produtoIdDetectado:produto.produtoId,linkOriginal:url,linkExpandido:url,
  linkAfiliado:url+"?tag=fixture-20",preco:42,cupom:"TESTE",imagem:"https://cdn.example.invalid/imagem.jpg",
  categoria:"Diversos",marca:"Marca fixture",modelo:"QX",tipoProduto:"Mochila",attributes:[{name:"Finalidade",value_name:"notebook"}],
  metadata,categoriaMarketplace:criarEvidenciaCategoriaMarketplace({marketplace:"amazon",fonte:"amazon_product_api",
  produtoId:produto.produtoId,hierarquia:["Backpacks"]})}};
}

module.exports={entrada};
