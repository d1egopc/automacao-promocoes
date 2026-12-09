"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mensageiro-original-outbox-"));
process.env.DATA_DIR=dir;
const {V4Repository}=require("../modules/mensageiro-v4/repository");
const file=path.join(dir,"worker-state.json"),config=path.join(dir,"mensageiro.json");
const G="fixture@g.us",W="workspace_a",S="sessao_a",P="perfil_a";
const contexts={commands:{card:"commands",sourceGroup:G,commandId:"cmd"}};
function save(active=true){fs.writeFileSync(config,JSON.stringify({[W]:{ativo:true,perfis:[{id:P,ativo:active,sessaoId:S,grupos:[G],modulos:{comandos:{ativo:true,comandos:[{id:"cmd",ativo:true}]}}}]}}));}
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test("outbox original mantém escopo, idempotência e ACK após desligamento/reinício",async()=>{
 save();let repo=new V4Repository({filePath:file});
 const context={workspaceId:W,sessionId:S,profileId:P,groupId:G,originalContext:contexts.commands};
 const parentKey="original:"+"a".repeat(64),key="original:"+"b".repeat(64);
 const input={...context,parentKey,key,messageId:"FIXTURE123456",identity:{origin:"mensageiro_original",workspaceId:W,operationId:key,destinationId:G}};
 try{
  assert.equal(await repo.call("authorize_original",context),true);
  for(const invalid of [{workspaceId:"outra"},{sessionId:"outra"},{profileId:"outra"},{groupId:"outro@g.us"},
    {originalContext:{card:"commands",sourceGroup:"outro@g.us"}}])
    assert.equal(await repo.call("authorize_original",{...context,...invalid}),false);
  const results=await Promise.allSettled([repo.call("outbound_create",input),repo.call("outbound_create",input)]);
  const errors=results.filter(x=>x.status==="rejected");assert.deepEqual(errors.map(x=>x.reason?.message),[]);
  assert.equal(results.filter(x=>x.status==="fulfilled"&&x.value===true).length,1);
  await repo.call("outbound_patch",{workspaceId:W,key,stage:"send_started"});
  assert.deepEqual(await repo.call("outbound_ack",{...context,groupId:"outro@g.us",messageId:input.messageId,ack:"delivery_ack"}),[]);
  save(false);assert.equal(await repo.call("authorize_original",context),false);
  assert.equal((await repo.call("outbound_ack",{...context,messageId:input.messageId,ack:"delivery_ack"})).length,1);
  await repo.close();repo=new V4Repository({filePath:file});
  const targets=await repo.call("outbound_targets");assert.ok(targets.some(x=>x.workspaceId===W&&x.profileId===P&&x.groupId===G));
  const pending=await repo.call("outbound_recover",context);assert.equal(pending.length,1);assert.equal(pending[0].identity.origin,"mensageiro_original");
  await repo.call("outbound_patch",{workspaceId:W,key,stage:"settled"});
  assert.deepEqual(await repo.call("outbound_recover",context),[]);
 }finally{await repo.close();}
});
test("autorização rejeita destino, sessão e configuração privada divergentes",async()=>{
 const profile={id:P,ativo:true,sessaoId:S,grupos:[G],modulos:{boasVindas:{ativo:true},programacoes:{ativo:true}}};
 fs.writeFileSync(config,JSON.stringify({[W]:{ativo:true,perfis:[profile],programacoes:[{id:"agenda",perfilId:P,ativo:true,grupos:[G]}]}}));
 const client=path.join(dir,"clientes",W);fs.mkdirSync(client,{recursive:true});
 fs.writeFileSync(path.join(client,"mensageiro-config.json"),JSON.stringify({atendimentosPorPerfil:{[P]:{configurado:true,ativo:true,sessaoId:S}}}));
 const repo=new V4Repository({filePath:file});
 try{
  const base={workspaceId:W,sessionId:S,profileId:P};
  const group={...base,groupId:G,originalContext:{card:"welcome",sourceGroup:G}};
  assert.equal(await repo.call("authorize_original",group),true);
  assert.equal(await repo.call("authorize_original",{...group,groupId:"other@g.us"}),false);
  const scheduled={...base,groupId:G,originalContext:{card:"scheduled",sourceGroup:G,scheduleId:"agenda"}};
  assert.equal(await repo.call("authorize_original",scheduled),true);
  assert.equal(await repo.call("authorize_original",{...scheduled,originalContext:{...scheduled.originalContext,scheduleId:"outra"}}),false);
  const pv={...base,groupId:"5511888888888@s.whatsapp.net",originalContext:{card:"attendance"}};
  assert.equal(await repo.call("authorize_original",pv),true);
  assert.equal(await repo.call("authorize_original",{...pv,sessionId:"outra"}),false);
  fs.writeFileSync(path.join(client,"mensageiro-config.json"),JSON.stringify({atendimentosPorPerfil:{[P]:{configurado:true,ativo:true,sessaoIndependente:true,sessaoAtendimentoId:"sessao_pv"}}}));
  assert.equal(await repo.call("authorize_original",{...pv,sessionId:"sessao_pv"}),true);
  assert.equal(await repo.call("authorize_original",pv),false);
  fs.writeFileSync(path.join(client,"mensageiro-config.json"),JSON.stringify({atendimentosPorPerfil:{[P]:{configurado:true,ativo:false}}}));
  assert.equal(await repo.call("authorize_original",pv),false);
 }finally{await repo.close();}
});
test("perfil virtual legado não assume perfis reais nem outra sessão",async()=>{
 fs.writeFileSync(config,JSON.stringify({[W]:{ativo:true,sessaoId:S,grupos:[G],boasVindasAtivo:true,perfis:[]}}));
 const repo=new V4Repository({filePath:file});
 try{
  const input={workspaceId:W,sessionId:S,profileId:"__legacy__",groupId:G,
    originalContext:{card:"welcome",sourceGroup:G,virtual:true}};
  assert.equal(await repo.call("authorize_original",input),true);
  assert.equal(await repo.call("authorize_original",{...input,sessionId:"outra"}),false);
  assert.equal(await repo.call("authorize_original",{...input,originalContext:{...input.originalContext,virtual:false}}),false);
  fs.writeFileSync(config,JSON.stringify({[W]:{ativo:true,sessaoId:S,grupos:[G],boasVindasAtivo:true,
    perfis:[{id:P,ativo:true,sessaoId:S,grupos:[G]}]}}));
  assert.equal(await repo.call("authorize_original",input),false);
 }finally{await repo.close();}
});

test("grupos especificos e atendimento legado respeitam a sessao sem perfil duplicado",async()=>{
 const O="outro@g.us";
 fs.writeFileSync(config,JSON.stringify({[W]:{ativo:true,perfis:[{id:P,ativo:true,sessaoId:S,grupos:[G],modulos:{comandos:{ativo:true,comandos:[{id:"especifico",ativo:true,gruposConfigurados:true,grupos:[O]}]}}}]}}));
 const repo=new V4Repository({filePath:file});
 try {
  const input={workspaceId:W,sessionId:S,profileId:P,groupId:O,originalContext:{card:"commands",sourceGroup:O,commandId:"especifico"}};
  assert.equal(await repo.call("authorize_original",input),true);
  assert.equal(await repo.call("authorize_original",{...input,groupId:G,originalContext:{...input.originalContext,sourceGroup:G}}),false);
  const saved=path.join(dir,"clientes",W,"mensageiro-config.json");fs.rmSync(saved,{force:true});
  fs.writeFileSync(config,JSON.stringify({[W]:{ativo:true,sessaoId:S,perfis:[],atendimento:{ativo:true,sessaoId:S}}}));
  assert.equal(await repo.call("authorize_original",{workspaceId:W,sessionId:S,profileId:"__legacy__",groupId:"5511888888888@s.whatsapp.net",originalContext:{card:"attendance",virtual:true}}),true);
 } finally {await repo.close();}
});
