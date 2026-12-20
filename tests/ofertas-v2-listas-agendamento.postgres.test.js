const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),cp=require("node:child_process");
const role=process.argv[2];
const url=process.env.LISTAS_TEST_DATABASE_URL;
assert.ok(url && /^postgresql:\/\/lista_fixture@127\.0\.0\.1:55487\/postgres$/.test(url),"isolated fixture only");
process.env.DATABASE_URL=url;process.env.PGSSLMODE="disable";
if(!role)process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),"listas-pg-"));
const listas=require("../modules/manual-v2/ofertas-v2-listas");
const db=require("../modules/engine/database");
const storage=require("../modules/manual-v2/manual-offers.storage");
const ws="user_schedule_pg_test", now=Date.parse("2027-01-01T12:00:00Z");
const log=path.join(process.env.DATA_DIR,"transport.log");
const deps={now:()=>now,intervalMs:60000,listarDestinosManuaisV2Async:async()=>[{id:"d",utilizavel:true}],listarEnviosRecentesAutomaticos:()=>[],enviarOfertaManualV2:async({destinosIds})=>{fs.appendFileSync(log,"sent\n");if(role==="crash"){process.send("inflight");await new Promise(()=>{});}await new Promise(r=>setTimeout(r,300));return{resultados:destinosIds.map(destinoId=>({destinoId,status:"enviado"})),enviados:destinosIds.length};}};
async function child(){
 const id=process.argv[3],token=process.argv[4];
 if(role==="start"||role==="transition"){await listas.reservarDestinos(ws,id,["d"],150000,deps,{agendamentoId:token});if(role==="transition"){process.send("transition");await new Promise(()=>{});}}
 else if(role==="cancel-race"){await listas.reservarDestinos(ws,id,["d"],150000,{...deps,listarDestinosManuaisV2Async:async()=>{process.send("validating");await new Promise(r=>setTimeout(r,600));return [{id:"d",utilizavel:true}];}},{agendamentoId:token});}
 else if(role==="cancel")await listas.comMutacaoListas(ws,()=>listas.cancelarAgendamento(ws,id,token));
 else await listas.processarListasCliente(ws,deps);
}
const launch=(mode,id,token)=>cp.fork(__filename,[mode,id,token||""],{env:process.env,stdio:["ignore","ignore","inherit","ipc"]});
const exit=c=>new Promise(r=>c.once("exit",(code,signal)=>r({code,signal})));
const ready=(c,msg)=>new Promise((r,j)=>{c.on("message",m=>{if(m===msg)r()});c.once("exit",()=>j(Error("child stopped before "+msg)));});
const count=()=>fs.existsSync(log)?fs.readFileSync(log,"utf8").trim().split("\n").length:0;
let seq=0;
async function setup(){
 const product="PG"+(++seq);
 const offer=storage.criarOfertaManualV2(ws,{marketplace:"amazon",produtoId:product,titulo:product,precoAtual:"100,00",urlOriginal:"https://www.amazon.com.br/dp/"+product,urlAfiliada:"https://amzn.to/"+product});
 const l=listas.criarLista(ws,product,deps);
 await listas.adicionarItem(ws,l.id,{origem:"ofertas",ofertaId:offer.id},deps);
 const row=await listas.agendarLista(ws,l.id,["d"],150000,new Date(now-1000).toISOString(),{...deps,now:()=>now-2000});return row;
}
async function main(){
 const l=await setup();const a=launch("start",l.id,l.agendamento.id),b=launch("start",l.id,l.agendamento.id);
 const results=await Promise.all([exit(a),exit(b)]);assert.equal(results.filter(x=>x.code===0).length,1);
 const p=launch("cycle",l.id),q=launch("cycle",l.id);await Promise.all([exit(p),exit(q)]);assert.equal(count(),1);
 const c=await setup();const attempting=launch("cancel-race",c.id,c.agendamento.id);const attemptedExit=exit(attempting);await ready(attempting,"validating");const cancel=launch("cancel",c.id,c.agendamento.id);assert.equal((await exit(cancel)).code,0);assert.notEqual((await attemptedExit).code,0);assert.equal((await exit(launch("cycle",c.id))).code,0);assert.equal(count(),1);
 const t=await setup();const trans=launch("transition",t.id,t.agendamento.id);await ready(trans,"transition");const te=exit(trans);trans.kill();await te;
 assert.equal((await exit(launch("cycle",t.id))).code,0);assert.equal(count(),2);
 const x=await setup();const crash=launch("crash",x.id);await ready(crash,"inflight");const ce=exit(crash);const rival=launch("cycle",x.id);await exit(rival);assert.equal(count(),3);crash.kill();await ce;
 assert.equal((await exit(launch("cycle",x.id))).code,0);assert.equal(count(),3);
 const recovered=listas.listarListas(ws).find(y=>y.id===x.id);assert.equal(recovered.status,"pausada");assert.equal(recovered.itens[0].motivo,"resultado_indeterminado_apos_restart");
 console.log("PASS PostgreSQL real: 2 processos, cancelamento, transição interrompida, transporte interrompido, recuperação sem duplicidade");
}
(async()=>{try{await(role?child():main());}catch(e){console.error(e.codigo||e.message);process.exitCode=1;}finally{await db.getEnginePool().end();}})();
