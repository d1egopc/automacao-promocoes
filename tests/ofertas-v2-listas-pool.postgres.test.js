const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const url=process.env.LISTAS_TEST_DATABASE_URL;
assert.ok(url && /^postgresql:\/\/lista_fixture@127\.0\.0\.1:55487\/postgres$/.test(url),"isolated fixture only");
process.env.DATABASE_URL=url;process.env.PGSSLMODE="disable";
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),"list-pool-"));
const db=require("../modules/engine/database"),repo=require("../modules/fila/fila-claims.repository");
const listas=require("../modules/manual-v2/ofertas-v2-listas"),storage=require("../modules/manual-v2/manual-offers.storage");
const {rodarCicloManualV2Scheduler}=require("../modules/manual-v2/manual-scheduler.runner");
const {criarCatracaAdvisoryFuncionalFila}=require("../modules/fila/fila-advisory-functional.service");
const {criarCoordenadorEnvioProdutoDestino}=require("../modules/manual-v2/ofertas-v2-envio-claim");
const pool=db.getEnginePool(),now=Date.parse("2027-01-01T12:00:00Z");
const max=pool.options.max, count=Number(process.env.LISTAS_TEST_WORKSPACES||max);
const perWorkspace=Number(process.env.LISTAS_TEST_LISTS||1);
const prefix=require("node:crypto").randomUUID().replace(/-/g,"");
const ws=Array.from({length:count},(_,i)=>"user_pool_"+prefix+"_"+i);
const metrics={max,workspaces:count,listsPerWorkspace:perWorkspace,peakUsed:0,peakWaiting:0,maxConnectMs:0,transports:0,failed:0};
const originalConnect=pool.connect.bind(pool);
pool.connect=async(...args)=>{const t=Date.now();try{return await originalConnect(...args);}finally{metrics.maxConnectMs=Math.max(metrics.maxConnectMs,Date.now()-t);}};
const timer=setInterval(()=>{metrics.peakUsed=Math.max(metrics.peakUsed,pool.totalCount-pool.idleCount);metrics.peakWaiting=Math.max(metrics.peakWaiting,pool.waitingCount);},5);
const coordinator=criarCoordenadorEnvioProdutoDestino({advisory:criarCatracaAdvisoryFuncionalFila({repository:repo,logger:{log(){}}})});
const deps={now:()=>now,intervalMs:60000,listarDestinosManuaisV2Async:async()=>Array.from({length:perWorkspace},(_,i)=>({id:"d"+i,utilizavel:true})),listarEnviosRecentesAutomaticos:()=>[],autorizarProximoDespachoAutomaticoCliente:async()=>({}),listarOfertasManuaisV2:()=>[],logger:{log(){}},enviarOfertaManualV2:async({clienteId,ofertaId,destinosIds})=>{
 const oferta=storage.buscarOfertaManualV2(clienteId,ofertaId);
 const claim=await coordinator.adquirir({clienteId,oferta,destinoId:destinosIds[0]});
 if(claim.resultado!=="adquirido"||!await coordinator.prepararTransporte(claim))throw Error("claim unavailable");
 try{metrics.transports++;await new Promise(r=>setTimeout(r,200));if(clienteId===ws[0]&&destinosIds[0]==="d0"){metrics.failed++;throw Error("controlled transport failure");}return {resultados:[{destinoId:destinosIds[0],status:"enviado"}],enviados:1};}
 finally{await coordinator.finalizar(claim,{statusFinal:"fixture"});}
}};
(async()=>{try{
 await pool.query(repo.SQL_SCHEMA_FILA_CLAIMS);
 for(const clienteId of ws)for(let i=0;i<perWorkspace;i++){const offer=storage.criarOfertaManualV2(clienteId,{marketplace:"amazon",produtoId:"PGPOOL"+clienteId+i,titulo:"Produto teste",precoAtual:"100,00",urlOriginal:"https://www.amazon.com.br/dp/PGPOOL"+clienteId,urlAfiliada:"https://amzn.to/PGPOOL"+clienteId});const l=listas.criarLista(clienteId,"Lista",deps);await listas.adicionarItem(clienteId,l.id,{origem:"ofertas",ofertaId:offer.id},deps);await listas.agendarLista(clienteId,l.id,["d"+i],150000,new Date(now-1000).toISOString(),{...deps,now:()=>now-2000});}
 metrics.maxConnectMs=0;const start=Date.now();
 const r=await rodarCicloManualV2Scheduler({...deps,clientes:ws});metrics.durationMs=Date.now()-start;metrics.cycleErrors=r.resultadosListas?.filter(x=>x.erro).length;
 metrics.usedAfter=pool.totalCount-pool.idleCount;metrics.waitingAfter=pool.waitingCount;
 console.log("POOL_RESULT "+JSON.stringify(metrics));assert.equal(metrics.transports,count*perWorkspace);assert.equal(metrics.failed,1);assert.equal(metrics.cycleErrors,0);assert.equal(metrics.usedAfter,0);assert.equal(metrics.waitingAfter,0);
}catch(e){console.error(e.message);process.exitCode=1;}finally{clearInterval(timer);await pool.end();}})();
