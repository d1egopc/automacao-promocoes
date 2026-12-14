"use strict";
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const {execFileSync}=require("node:child_process");
const {performance}=require("node:perf_hooks");
const BASE="52cbf97088484354f851a0152ae6abed2d6891ec";
function baselineModule(file,overrides={}){
 const filename=path.resolve(file),m=new Module(filename,module);
 m.filename=filename;m.paths=Module._nodeModulePaths(path.dirname(filename));
 const native=m.require.bind(m);m.require=id=>overrides[id]||native(id);
 m._compile(execFileSync("git",["show",BASE+":"+file],{encoding:"utf8",windowsHide:true}),filename);
 return m.exports;
}
const functional=baselineModule("marketplaces/inteligencia/evidencia-funcional.js");
const baseline=baselineModule("marketplaces/inteligencia/classificador-categorias.js",{"./evidencia-funcional":functional});
const candidate=require("../marketplaces/inteligencia/classificador-categorias");
const rows=[...new Map(require("./fixtures/classificacao-global-corpus.json").publications.map(x=>[x.market+"|"+x.title,x])).values()];
const timings={baseline:[],candidate:[]};
const oldLog=console.log;console.log=()=>{};
try{
 for(let round=0;round<6;round++){
  const order=round%2?[["candidate",candidate],["baseline",baseline]]:[["baseline",baseline],["candidate",candidate]];
  for(const [name,api]of order){
   const cpuStart=process.cpuUsage(),latencies=[],start=performance.now();
   for(const row of rows){const begin=performance.now();api.classificarCategoriaOferta({titulo:row.title,marketplace:row.market});latencies.push(performance.now()-begin);}
   const cpu=process.cpuUsage(cpuStart);latencies.sort((a,b)=>a-b);
   if(round>0)timings[name].push({elapsedMs:performance.now()-start,p95Ms:latencies[Math.floor(latencies.length*.95)],cpuMs:(cpu.user+cpu.system)/1000});
  }
 }
}finally{console.log=oldLog}
const median=a=>a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)];
const result={base:BASE,input:"title_marketplace",titles:rows.length,roundsMeasured:5,alternating:true,
 metrics:Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,{elapsedMs:median(v.map(x=>x.elapsedMs)),p95Ms:median(v.map(x=>x.p95Ms)),cpuMs:median(v.map(x=>x.cpuMs))}])),
 processMemory:{rssMiB:process.memoryUsage().rss/1048576,scope:"Processo conjunto com ambas versões carregadas; não estima RAM produtiva por versão."},
 fullPipelineAttributes:{available:false,reason:"As exportações não contêm atributos originais. Testes controlados exercitam normalizador real com atributos sintéticos explicitamente identificados."}};
if(process.argv.includes("--out"))fs.writeFileSync(process.argv[process.argv.indexOf("--out")+1],JSON.stringify(result,null,2)+"\n");
console.log(JSON.stringify(result,null,2));
