"use strict";
const test = require("node:test"), a = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), vm = require("node:vm"), crypto = require("node:crypto");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "original-gerente-"));
process.env.DATA_DIR = data;
const { writeGlobalJson } = require("../utils/storage");
writeGlobalJson("usuarios.json", [{id:"ws",ativo:true},{id:"other",ativo:true}]);
const storage = require("../modules/mensageiro/storage");
const messenger = require("../modules/mensageiro");
const { V4Repository } = require("../modules/mensageiro-v4/repository");
const official = require("../modules/manual-v2/manual-universal-credit");
const { Credits } = require("../modules/mensageiro-v4/credits");
const savedOfficial = {...official};
const G = "fixture@g.us", S = "session", P = "profile", R = "rule", U = "5511999999999@s.whatsapp.net", B = "5511000000000@s.whatsapp.net";
let serial = 0;
function profile() { return {id:P,ativo:true,sessaoId:S,grupos:[],modulos:{gerente:{ativo:true,gruposConfigurados:true,grupos:[G],configuracao:{
  isentarAdmins:true,isentarDono:true,avisoTemporario:false,regras:[{id:R,ativo:true,tipo:"palavras_proibidas",parametros:{palavras:["lula","teste"]},acao:"apagar_avisar"}]
}}}}; }
function config(profiles=[profile()]) { return storage.setMensageiroCliente("ws",{ativo:true,perfis:profiles}); }
function message() { return {key:{remoteJid:G,participant:U,fromMe:false,id:"EVENT"+(++serial)},message:{conversation:"teste"}}; }
function socket({botAdmin=true,admin=false,owner=false}={}) {
  return {user:{id:B},deletes:[],warnings:[],
    async groupMetadata(){return {participants:[{id:B,admin:botAdmin?"admin":null},{id:U,admin:owner?"superadmin":admin?"admin":null}]};},
    async sendMessage(jid,content,options){a.equal(jid,G);if(content.delete)this.deletes.push(content.delete.id);else this.warnings.push({content,options});return {key:{id:options?.messageId||"deleted",remoteJid:G,fromMe:true}};}
  };
}
function wrapFactory(credits, repo, current=()=>true) {
  const text=fs.readFileSync(path.join(__dirname,"../index.js"),"utf8"),start=text.indexOf("function protegerTransporteMensageiroOriginal("),end=text.indexOf("// One bounded worker read",start);
  const c={crypto,require:n=>n==="./modules/mensageiro-v3/operational-gates"?require("../modules/mensageiro-v3/operational-gates"):require(n),sessoes:{},gruposPorSessao:{[S]:[{id:G}]},socketEhAtual:current,mensageiroV4OwnsSession:()=>true,usuarioAtivoOperacional:()=>true,clienteTemRecursoMensageiro:()=>true,recuperarCreditosMensageiroOriginal:async()=>{},mensageiroV4Repository:repo,mensageiroOriginalCredits:credits};
  vm.runInNewContext(text.slice(start,end)+"\nthis.wrap=protegerTransporteMensageiroOriginal;",c);
  return c.wrap;
}
test.after(()=>{Object.assign(official,savedOfficial);fs.rmSync(data,{recursive:true,force:true});});

test("moderação do motor ativo: apagar grátis, aviso com reserva/ACK único, sem replay e sem saldo",async()=>{
  config();let repo;
  try {
    repo=new V4Repository({filePath:path.join(data,"financial-state.json")});
    let balance=1,reserves=0,settled=0;const holds=new Set();
    official.reservarCreditoManualUniversal=async x=>{a.equal(x.origin,"mensageiro_original");reserves++;if(balance-holds.size<1)return {ok:false,reason:"sem_creditos"};holds.add(x.operationId);return {ok:true};};
    official.confirmarCreditoManualUniversal=async({reserva})=>{if(holds.delete(reserva.operationId)){balance--;settled++;}};
    official.liberarCreditoManualUniversal=async({reserva})=>holds.delete(reserva.operationId);
    const credits=new Credits({repository:repo,getPool:()=>null,scope:{targets:[]},allowed:()=>true,origin:"mensageiro_original",authorizeOriginal:x=>repo.call("authorize_original",x),makeMessageId:()=>"FIXTURECREDIT"+(++serial)});
    const wrap=wrapFactory(credits,repo),sock=socket();
    async function run(m) {
      const secured=wrap({clienteId:"ws",sessaoId:S,perfilId:P,card:"groupManager",ruleId:R,mensagem:m,sock});
      return messenger.tratarMensagemGrupoGerente({clienteId:"ws",sessaoId:S,sock,mensagem:m,planoLiberado:true,exigirTransporteAutorizado:true,
        autorizarAcao:({perfilId,regraId,grupoId})=>repo.call("authorize_original",{workspaceId:"ws",profileId:perfilId,sessionId:S,groupId:grupoId,originalContext:{card:"groupManager",ruleId:regraId,sourceGroup:grupoId}}),
        enviarAutorizado:({payload,grupoId})=>secured.sendMessage(grupoId,payload)});
    }
    const m=message();a.equal((await run(m)).bloqueada,true);a.equal(sock.deletes.length,1);a.equal(sock.warnings.length,1);a.equal(reserves,1);a.equal(balance,1);
    await run(m);a.equal(sock.deletes.length,1);a.equal(sock.warnings.length,1);a.equal(reserves,1);
    const update={sessionId:S,updates:[{key:{id:sock.warnings[0].options.messageId,remoteJid:G,fromMe:true},update:{status:3}}]};
    await credits.observe(update);await credits.observe(update);a.equal(balance,0);a.equal(settled,1);
    await run(message());a.equal(sock.deletes.length,2);a.equal(sock.warnings.length,1);a.equal(balance,0);a.equal(reserves,2);
    a.equal(storage.listarInfracoesGerenteCliente("ws").length,1);a.equal(storage.listarInfracoesGerenteCliente("other").length,0);
  } finally {await repo?.close();}
});

test("worker exige workspace, perfil, sessão, grupo, regra ativa e ativação explícita",async()=>{
  config();const repo=new V4Repository({filePath:path.join(data,"authorization.json")});
  const x={workspaceId:"ws",profileId:P,sessionId:S,groupId:G,originalContext:{card:"groupManager",sourceGroup:G,ruleId:R}};
  try {
    a.equal(await repo.call("authorize_original",x),true);
    for(const delta of [{workspaceId:"other"},{profileId:"other"},{sessionId:"other"},{groupId:"other@g.us"},{originalContext:{...x.originalContext,ruleId:"other"}}])a.equal(await repo.call("authorize_original",{...x,...delta}),false);
    for(const mutate of [p=>p.ativo=false,p=>p.modulos.gerente.ativo=false,p=>p.modulos.gerente.grupos=[],p=>p.modulos.gerente.configuracao.regras[0].ativo=false]) {
      const p=profile();mutate(p);config([p]);a.equal(await repo.call("authorize_original",x),false);
    }
  } finally {await repo.close();}
});

test("isenções, falta de admin, outro grupo/sessão/workspace e contexto revogado impedem moderação",async()=>{
  config();
  async function run(sock,patch={}){return messenger.tratarMensagemGrupoGerente({clienteId:"ws",sessaoId:S,planoLiberado:true,mensagem:message(),sock,exigirTransporteAutorizado:true,autorizarAcao:async()=>true,enviarAutorizado:async()=>{throw Error("must_not_warn");},...patch});}
  for(const [settings,expected] of [[{admin:true},"isento_admin"],[{owner:true},"isento_dono"],[{botAdmin:false},"bot_sem_admin"]]) {
    const sock=socket(settings);const r=await run(sock);a.equal(r.codigo,expected);a.equal(sock.deletes.length,0);a.equal(sock.warnings.length,0);
  }
  for(const patch of [{sessaoId:"other"},{clienteId:"other"},{mensagem:{...message(),key:{...message().key,remoteJid:"other@g.us"}}},{autorizarAcao:async()=>false}]) {
    const sock=socket();a.equal((await run(sock,patch)).bloqueada,false);a.equal(sock.deletes.length,0);
  }
  config([profile(),{...profile(),id:"ambiguous"}]);const sock=socket();a.equal((await run(sock)).codigo,"grupo_duplicado_em_perfis");a.equal(sock.deletes.length,0);
});

test("wiring ativo mantém um único Gerente e o caminho original de !pix após os guards nativos",()=>{
  const text=fs.readFileSync(path.join(__dirname,"../index.js"),"utf8");
  const at=text.indexOf("// Independent consumer: enqueue after the unchanged native guards"),end=text.indexOf("const execucaoRadar",at),block=text.slice(at,end);
  a.equal((block.match(/mensageiro\.tratarMensagemGrupoGerente\(/g)||[]).length,1);
  a.equal((block.match(/mensageiro\.tratarMensagemGrupoComando\(/g)||[]).length,1);
  a.match(block,/upsertTypeMensagem === "notify"/);a.match(block,/exigirTransporteAutorizado:true/);
});
