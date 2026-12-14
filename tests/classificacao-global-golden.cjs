"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {createHash} = require("node:crypto");
const {performance} = require("node:perf_hooks");
const {classificarCategoriaOferta} = require("../marketplaces/inteligencia/classificador-categorias");
const corpus = require("./fixtures/classificacao-global-corpus.json");
const labels = [...require("./fixtures/classificacao-global-op-geral.json"), ...require("./fixtures/classificacao-global-evaluation.json")];
const normalize = text => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const id = row => createHash("sha256").update(row.market+"|"+normalize(row.title)).digest("hex");
const predictions = new Map();
const transitions = {};
const latencies = [];
const oldLog = console.log;
const cpuStart=process.cpuUsage(), rssStart=process.memoryUsage().rss;
let baselineDiversos=0, initialDiversos=0, candidateDiversos=0;
try {
  console.log=()=>{};
  for(const row of corpus.publications) {
    const key=id(row);
    if(!predictions.has(key)) {
      const start=performance.now();
      predictions.set(key,classificarCategoriaOferta({titulo:row.title,marketplace:row.market}));
      latencies.push(performance.now()-start);
    }
    const candidate=predictions.get(key);
    baselineDiversos+=Number(row.baselineCategory==="Diversos");
    initialDiversos+=Number(row.initialCategory==="Diversos");
    candidateDiversos+=Number(candidate==="Diversos");
    const transition=(row.historicalCategory==="Diversos"?"diversos":row.historicalCategory?"especifica":"ausente")+
      " → "+(row.baselineCategory==="Diversos"?"diversos":"especifica");
    transitions[transition]=(transitions[transition]||0)+1;
  }
} finally {console.log=oldLog;}
const cpu=process.cpuUsage(cpuStart);
let baselineCorrect=0,candidateCorrect=0;
const regressions=[];
const scores={};
for(const row of labels) {
  const source=corpus.publications.find(item=>id(item)===row.id);
  assert.ok(source);
  const candidate=predictions.get(row.id);
  const score=scores[row.split] ||= {n:0,baselineCorrect:0,candidateCorrect:0};
  score.n++; score.baselineCorrect+=Number(source.baselineCategory===row.expected); score.candidateCorrect+=Number(candidate===row.expected);
  baselineCorrect+=Number(source.baselineCategory===row.expected);
  candidateCorrect+=Number(candidate===row.expected);
  if(source.baselineCategory===row.expected && candidate!==row.expected) regressions.push(row.id);
}
assert.equal(corpus.publications.length,2626);
assert.equal(baselineDiversos,411);
assert.equal(initialDiversos,325);
assert.deepEqual(regressions,[]);
assert.ok(candidateCorrect>=baselineCorrect);
assert.ok(candidateDiversos<initialDiversos);
latencies.sort((a,b)=>a-b);
const result={base:corpus.base,checksum:corpus.sampleHash,publications:2626,
  grouping:"marketplace e título normalizado; não comprova SKU único",
  uniqueTitleMarketplace:predictions.size,baselineDiversos,initialDiversos,candidateDiversos,transitions,
  reviewed:{n:labels.length,baselineCorrect,candidateCorrect,regressions,scores,
    basis:"Curadoria de desenvolvimento por título. Sem revisão independente e sem estimativa populacional."},
  performance:{p95Ms:latencies[Math.floor(latencies.length*.95)],cpuMs:(cpu.user+cpu.system)/1000,
    rssStartMiB:rssStart/1048576,rssEndMiB:process.memoryUsage().rss/1048576}};
if(process.argv.includes("--out"))fs.writeFileSync(process.argv[process.argv.indexOf("--out")+1],JSON.stringify(result,null,2)+"\n");
console.log(JSON.stringify(result,null,2));
