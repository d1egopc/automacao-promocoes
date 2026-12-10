const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {V4Repository}=require('../modules/mensageiro-v4/repository');
test('PV usa o LID recebido em autorizacao, reserva e transporte; alias nao comprovado e recusado',async()=>{
 const text=fs.readFileSync(path.join(__dirname,'../index.js'),'utf8');const at=text.indexOf('function protegerTransporteMensageiroOriginal('),end=text.indexOf('// One bounded worker read',at);
 const lid='1234567890@lid',pn='5511000000000@s.whatsapp.net',sent=[];let creditArgs;
 const sock={__mensageiroLidMap:{[lid]:{jid:pn}},sendMessage:async(d)=>{sent.push(d);return {key:{id:'FIXTURE123'}}}};
 const context={crypto,require:n=>n==='./modules/mensageiro-v3/operational-gates'?{eventIdentity:()=> 'event_fixture'}:require(n),sessoes:{},gruposPorSessao:{},socketEhAtual:()=>true,mensageiroV4OwnsSession:()=>true,usuarioAtivoOperacional:()=>true,clienteTemRecursoMensageiro:()=>true,recuperarCreditosMensageiroOriginal:async()=>{},mensageiroV4Repository:{call:async()=>true},mensageiroOriginalCredits:{send:async x=>{creditArgs=x;await x.revalidate();return x.transport(x.content,x.options)}}};
 vm.runInNewContext(text.slice(at,end)+'\nthis.wrap=protegerTransporteMensageiroOriginal;',context);
 const wrapper=context.wrap({clienteId:'ws',sessaoId:'session',perfilId:'profile',card:'attendance',mensagem:{key:{remoteJid:lid,id:'EVENT1'}},sock});
 await wrapper.sendMessage(pn,{text:'fixture'});a.equal(creditArgs.groupId,lid);a.equal(creditArgs.originalContext.sourceJid,lid);a.deepEqual(sent,[lid]);
 await a.rejects(()=>wrapper.sendMessage('5511999999999@s.whatsapp.net',{text:'fixture'}),/scope_unauthorized/);a.equal(sent.length,1);
});
test('worker admite LID somente vinculado ao ingresso e preserva workspace perfil e sessao',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'original-lid-')),prior=process.env.DATA_DIR;process.env.DATA_DIR=dir;const W='ws',P='profile',S='session',L='1234567890@lid';let repo;
 try{
  fs.writeFileSync(path.join(dir,'mensageiro.json'),JSON.stringify({[W]:{ativo:true,perfis:[{id:P,ativo:true,sessaoId:S}]}}));
  const c=path.join(dir,'clientes',W);fs.mkdirSync(c,{recursive:true});fs.writeFileSync(path.join(c,'mensageiro-config.json'),JSON.stringify({atendimentosPorPerfil:{[P]:{configurado:true,ativo:true,sessaoId:S}}}));
  repo=new V4Repository({filePath:path.join(dir,'state.json')});const x={workspaceId:W,profileId:P,sessionId:S,groupId:L,originalContext:{card:'attendance',sourceJid:L}};
  a.equal(await repo.call('authorize_original',x),true);
  for(const delta of [{workspaceId:'other'},{profileId:'other'},{sessionId:'other'},{originalContext:{card:'attendance'}},{originalContext:{card:'attendance',sourceJid:'999999@lid'}},{groupId:'other@g.us'}])a.equal(await repo.call('authorize_original',{...x,...delta}),false);
 }finally{await repo?.close();if(prior===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prior;fs.rmSync(dir,{recursive:true,force:true});}
});
