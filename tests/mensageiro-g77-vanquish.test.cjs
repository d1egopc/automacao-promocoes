const {test}=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"vanquish-"));
process.env.DATA_DIR=dir;
const c=require("../modules/mensageiro/comercial-local");
const w="workspace_fixture",url="https://www.amazon.com.br/dp/B01M1BHLSH?tag=fixture-20";
const titulo="KIT DE FERRAMENTAS MANUAIS DOMÉSTICAS VANQUISH 8001, 38 PEÇAS";
const original=titulo+"\nPor: R$ 212,65 com cupom\nCupom: R116 ou ACELERA45\nUtilize o código: ACELERA45";
function fixture(){
 const u={workspaceId:w,jobId:3,eventoId:2,ofertaId:1,marketplace:"amazon",produto:{idExterno:"B01M1BHLSH",titulo,categoriaNormalizada:"Ferramentas",urlOriginal:"https://www.amazon.com.br/dp/B01M1BHLSH"},
 afiliacao:{statusConversao:"convertida",urlAfiliada:url},comercial:{precoAtual:212.65,moeda:"BRL",cupom:"R116 ou ACELERA45"},midia:{}};
 const mirror={texto:{original},produto:{tituloCapturado:titulo},preco:{atualCapturado:212.65,confianca:"alta",condicaoTexto:"Com Cupom"},
 cupom:{codigoCapturado:"R116",codigosCapturados:["R116","ACELERA45"],condicaoCapturada:"Com Cupom",confianca:"alta"},
 comercial:{cupom:{codigo:"R116",codigos:["R116","ACELERA45"],instrucao:"Utilize o código: ACELERA45"}}};
 return {id:"1",preco:212.65,capturado_em:new Date(Date.now()-600000).toISOString(),cupom:"R116 ou ACELERA45",cupom_fila:"R116 ou ACELERA45",cupom_expira_em:null,
 universal:u,validacao:true,marketplace:"amazon",job_id:"3",evento_id:"2",cliente_fila:w,link_afiliado:url,link_fila:url,prova:null,
 preparada:{clienteId:w,titulo,preco:212.65,precoAtual:212.65,cupom:"R116 ou ACELERA45",instrucaoCupom:"Utilize o código: ACELERA45",linkAfiliado:url,marketplace:"amazon",fonteComercial:"radar_mirror",
 textoComercialOriginal:original,metadata:{radarMirror:mirror,ofertaUniversal:u}}};
}
const itens=[{titulo,precoAtual:212.65,urlProduto:url}];
for(const texto of ["Me consegue um kit de ferramentas?","Você poderia encontrar um kit de ferramenta?","Queria ferramentas Vanquish 8001 até R$ 250,00","Ferramentas"]){
 test("consulta natural "+texto,()=>a.equal(c.selecionar({texto,itens}).resultados.length,1));
}
for(const texto of ["ferramentas Bosch 8001","kit ferramentas Vanquish 8002","kit ferramentas Vanquish até 200","kit ferramentas elétricas"]){
 test("restrição preservada "+texto,()=>a.equal(c.selecionar({texto,itens}).resultados.length,0));
}
test("relevância exata precede flexão e typo",()=>{
 const text="kit ferramenta";const x=[{...itens[0],titulo:"kit ferramanta",id:1},{...itens[0],titulo:"kit ferramenta",id:2}];
 a.equal(c.selecionar({texto:text,itens:x}).resultados[0].id,2);
});
async function buscar(row=fixture()){
 return c.buscarOfertas(w,()=>({credenciais:{trackingId:"fixture-20"}}),{texto:"Me consegue um kit de ferramentas?"},{
 fs:{statSync:()=>{throw Object.assign(Error(),{code:"ENOENT"})}},
 query:async sql=>({ok:true,resultado:{rows:sql.includes(" AS cursor")?[{id:row.id,preco:row.preco,titulo,categoria:"Ferramentas",marketplace:"amazon",cursor:row.capturado_em}]:[row]}})});
}
test("oferta real sanitizada passa por autoridade, renderer e resposta privada",async()=>{
 const xs=await buscar();a.equal(xs.length,1);
 const msg=c.criarResposta({texto:"Me consegue um kit de ferramentas?",itens:xs}).respostas[0].conteudo;
 a.ok(msg.includes(url));a.match(msg,/212,65/);a.match(msg,/R116/);a.match(msg,/ACELERA45/);
 a.match(msg,/Utilize o código: ACELERA45/i);a.doesNotMatch(msg,/undefined|NaN/);
});
test("cupons expirados ou conflitantes não viram preço incondicional",async()=>{
 for(const edit of [r=>r.cupom_expira_em=new Date(Date.now()-1).toISOString(),r=>r.cupom_fila="OUTRO",r=>r.universal.comercial.cupom="OUTRO"]){
 const row=fixture();edit(row);a.deepEqual(await buscar(row),[]);
 }
});

test("template salvo do workspace preserva cupons e instrução",async()=>{
 const {criarTemplate}=require("../modules/templates-clientes/service");
 const template=criarTemplate(w,{nome:"Privado oficial",canais:["whatsapp"],blocos:
 ["titulo","marketplace","preco_por","cupom","frase_cupom","link","aviso_final"].map((tipo,i)=>({tipo,ativo:true,ordem:i*10}))}).template;
 const row=fixture();row.preparada.templateId=template.id;
 const xs=await buscar(row);a.equal(xs.length,1);a.match(xs[0].mensagemPrivada,/R116 ou ACELERA45/);
 a.match(xs[0].mensagemPrivada,/ACELERA45/);a.ok(xs[0].mensagemPrivada.includes(url));
});
module.exports={fixture,w,url,titulo,buscar};
