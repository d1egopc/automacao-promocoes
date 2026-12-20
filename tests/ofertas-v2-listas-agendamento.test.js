const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "lista-agendada-"));
const storage = require("../modules/manual-v2/manual-offers.storage");
const listas = require("../modules/manual-v2/ofertas-v2-listas");
const { rodarCicloManualV2Scheduler } = require("../modules/manual-v2/manual-scheduler.runner");
const workspace = "user_agendamento_teste";
let now = Date.parse("2027-01-01T10:00:00Z");
let sends = 0;
const deps = {
  now: () => now, intervalMs: 60000,
  listarDestinosManuaisV2Async: async () => [{id:"destino",utilizavel:true}],
  listarEnviosRecentesAutomaticos: () => [],
  autorizarProximoDespachoAutomaticoCliente: async () => ({}),
  listarOfertasManuaisV2: () => [],
  enviarOfertaManualV2: async ({destinosIds}) => {
    sends++;
    return {resultados:destinosIds.map(destinoId=>({destinoId,status:"enviado"})),enviados:destinosIds.length};
  }
};
let seq = 0;
async function criar(clienteId=workspace) {
  const id = "TEST"+(++seq);
  const offer = storage.criarOfertaManualV2(clienteId,{
    marketplace:"amazon",produtoId:id,titulo:"Produto "+id,precoAtual:"100,00",
    urlOriginal:"https://www.amazon.com.br/dp/"+id,urlAfiliada:"https://amzn.to/"+id
  });
  const l=listas.criarLista(clienteId,id,deps);
  await listas.adicionarItem(clienteId,l.id,{origem:"ofertas",ofertaId:offer.id},deps);
  return l.id;
}
const get = id => listas.listarListas(workspace).find(x=>x.id===id);
const schedule = (id,offset=60000) => listas.agendarLista(workspace,id,["destino"],150000,new Date(now+offset).toISOString(),deps);
async function main(){
  const id=await criar();
  await assert.rejects(()=>schedule(id,-1),/agendamento_data_invalida/);
  const scheduled=await schedule(id);
  assert.equal(scheduled.status,"parada");
  assert.equal(scheduled.agendamento.estado,"agendada");
  await assert.rejects(()=>listas.reservarDestinos(workspace,id,["destino"],150000,deps),/lista_agendada_requer_confirmacao/);
  const copy=listas.duplicarLista(workspace,id,deps);
  assert.equal(copy.agendamento,undefined);assert.deepEqual(copy.destinosIds,[]);
  assert.throws(()=>listas.cancelarAgendamento("user_outro",id,scheduled.agendamento.id),/lista_nao_encontrada/);
  await listas.processarListasCliente(workspace,deps);assert.equal(sends,0);
  now+=119000;
  await rodarCicloManualV2Scheduler({...deps,clientes:[workspace]});
  assert.equal(sends,1);assert.equal(get(id).status,"concluida");assert.equal(get(id).agendamento,undefined);
  await listas.processarListasCliente(workspace,deps);assert.equal(sends,1);
  const cancel=await schedule(copy.id);
  listas.cancelarAgendamento(workspace,copy.id,cancel.agendamento.id);
  now+=60000;await listas.processarListasCliente(workspace,deps);assert.equal(sends,1);
  const expired=await criar();await schedule(expired);
  now+=181000;await listas.processarListasCliente(workspace,deps);
  assert.equal(get(expired).agendamento.estado,"pendente_confirmacao");assert.equal(sends,1);
  await assert.rejects(()=>listas.reservarDestinos(workspace,expired,["destino"],150000,deps),/lista_agendada_requer_confirmacao/);
  await listas.reservarDestinos(workspace,expired,["destino"],150000,deps,{cancelarAgendamentoId:get(expired).agendamento.id});
  assert.equal(get(expired).agendamento,undefined);assert.equal(get(expired).status,"enviando");
  await listas.processarListasCliente(workspace,deps);assert.equal(sends,2);
  const empty=await criar();await schedule(empty);listas.esvaziarLista(workspace,empty);assert.equal(get(empty).agendamento,undefined);
  const race=await criar();const racing=await schedule(race);now+=60000;
  let release;
  const blocked={...deps,listarDestinosManuaisV2Async:()=>new Promise(resolve=>{release=resolve})};
  const task=listas.processarListasCliente(workspace,blocked);
  while (!release) await new Promise(resolve=>setImmediate(resolve));
  listas.cancelarAgendamento(workspace,race,racing.agendamento.id);
  release([{id:"destino",utilizavel:true}]);await task;assert.equal(sends,2);
  await schedule(race);listas.excluirLista(workspace,race);now+=60000;await listas.processarListasCliente(workspace,deps);assert.equal(sends,2);
  const restart=await criar();const saved=await schedule(restart);
  delete require.cache[require.resolve("../modules/manual-v2/ofertas-v2-listas")];
  const restarted=require("../modules/manual-v2/ofertas-v2-listas");
  assert.equal(restarted.listarListas(workspace).find(x=>x.id===restart).agendamento.id,saved.agendamento.id);
  now+=60000;await restarted.processarListasCliente(workspace,deps);assert.equal(sends,3);
  await restarted.processarListasCliente(workspace,deps);assert.equal(sends,3);
  listas.excluirLista(workspace,restart);
  const reserve=await criar();const planned=await schedule(reserve);now+=60000;
  const concurrent=await Promise.allSettled([
    listas.reservarDestinos(workspace,reserve,["destino"],150000,deps,{agendamentoId:planned.agendamento.id}),
    listas.reservarDestinos(workspace,reserve,["destino"],150000,deps,{cancelarAgendamentoId:planned.agendamento.id})
  ]);
  assert.equal(concurrent.filter(x=>x.status==="fulfilled").length,1);
  await listas.processarListasCliente(workspace,deps);assert.equal(sends,4);
  console.log("agendamento: persistência, ciclo real, tolerância, expiração, cancelamento concorrente, cópia e isolamento PASS");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
