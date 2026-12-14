"use strict";
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const {execFileSync}=require("node:child_process"),{createHash}=require("node:crypto");
const assert=require("node:assert/strict");
const base="52cbf97088484354f851a0152ae6abed2d6891ec";
function baseline(file,overrides={}){
 const name=path.resolve(file),m=new Module(name,module);m.filename=name;m.paths=Module._nodeModulePaths(path.dirname(name));
 const native=m.require.bind(m);m.require=id=>overrides[id]||native(id);
 m._compile(execFileSync("git",["show",base+":"+file],{encoding:"utf8",windowsHide:true}),name);return m.exports;
}
const oldFunctional=baseline("marketplaces/inteligencia/evidencia-funcional.js");
const old=baseline("marketplaces/inteligencia/classificador-categorias.js",{"./evidencia-funcional":oldFunctional});
const candidate=require("../marketplaces/inteligencia/classificador-categorias");
const sample=require("./fixtures/classificacao-global-g78-producao.json");
const oldLog=console.log,rows=[];
try{
 console.log=()=>{};
 for(const r of sample.rows){
  const modes={
   persistido_disponivel:{titulo:r.title||"",marketplace:r.marketplace,categoria:r.storedCategory,
    produtoId:r.universal?.idExterno,metadata:{produto:r.importer||{}}},
   somente_titulo:{titulo:r.title||"",marketplace:r.marketplace},
   importador_diagnostico:{titulo:r.importer?.titulo||"",marketplace:r.marketplace}
  };
  const results={};
  for(const [mode,input] of Object.entries(modes)){
   const serialize=()=>JSON.parse(JSON.stringify(input)),before=JSON.stringify(input);
   const b=old.classificarCategoriaOferta(serialize()),v=candidate.classificarCategoriaOferta(serialize());
   assert.equal(JSON.stringify(input),before);
   results[mode]={inputSha256:createHash("sha256").update(before).digest("hex"),g78:b,v2:v};
  }
  rows.push({offer:r.offer,marketplace:r.marketplace,title:r.title||null,importerTitle:r.importer?.titulo||null,
   inputCompleteness:r.title?"titulo_persistido":"titulo_persistido_ausente",
   observed:r.observed,results});
 }
}finally{console.log=oldLog}
const modes=Object.keys(rows[0].results),counts=Object.fromEntries(modes.map(mode=>[mode,{
 g78Diversos:rows.filter(r=>r.results[mode].g78==="Diversos").length,
 v2Diversos:rows.filter(r=>r.results[mode].v2==="Diversos").length,
 changes:rows.filter(r=>r.results[mode].g78!==r.results[mode].v2).length
}]));
const {entrada}=require("./fixtures/classificacao-atributos-entrada.cjs");
const source=entrada();
const oldImporter=baseline("modules/engine/importer/importer.service.js",{"../../../marketplaces/inteligencia/classificador-categorias":old});
const a=oldImporter.normalizarOfertaImportada(source.raw,source.job);
const b=require("../modules/engine/importer/importer.service").normalizarOfertaImportada(source.raw,source.job);
assert.equal(a.metadata.produto.tipoProduto,undefined);
assert.equal(b.metadata.produto.tipoProduto,"Mochila");
assert.deepEqual(b.metadata.produto.atributos,[{nome:"Finalidade",valor:"notebook"}]);
const normalization={input:"fixture sintética vinculada a workspace/job/produto/ocorrência, não um payload produtivo",g78PreservedType:Boolean(a.metadata.produto.tipoProduto),v2PreservedType:Boolean(b.metadata.produto.tipoProduto),g78Category:a.categoria,v2Category:b.categoria};
const result={base,records:25,normalization,marketplaceIds:[...new Set(rows.map(r=>r.marketplace))],
 assertions:{sameInputs:true,noProductionMutation:true,noUntrustedCategorySeal:true},
 limitations:[
 "Amostra limitada aos caminhos exportados, não atributos completos nem estimativa de precisão populacional.",
 "Campos oficiais null no caminho consultado não demonstram ausência em metadata.produto ou no importador completo.",
 "Modo importador_diagnostico não valida identidade, elegibilidade ou distribuição.",
 "Estados posteriores por Audit não reconstituem o estado no horário original e fila não comprova ACK.",
 "AWIN e KaBuM não são seis contratos independentes; não houve registro Magalu na amostra."
 ],counts,rows};
if(process.argv.includes("--out"))fs.writeFileSync(process.argv[process.argv.indexOf("--out")+1],JSON.stringify(result,null,2)+"\n");
console.log(JSON.stringify({base,records:25,normalization,counts},null,2));
