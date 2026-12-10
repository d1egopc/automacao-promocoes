"use strict";
const test=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"manager-limit-"));process.env.DATA_DIR=dir;
const {writeGlobalJson}=require("../utils/storage"),storage=require("../modules/mensageiro/storage"),manager=require("../modules/mensageiro/gerente.service");
writeGlobalJson("usuarios.json",[{id:"ws",ativo:true},{id:"other",ativo:true}]);
const W="ws",P="p",S="session",G="limit@g.us",PN="5511999999999@s.whatsapp.net",LID="999000111222@lid",B="5511000000000@s.whatsapp.net",ACTION="avisar_apagar_remover_limite";let serial=0;
function setup(action=ACTION,limit=4,patch={}){const r={id:"r"+(++serial),nome:"Palavras proibidas",tipo:"palavras_proibidas",ativo:true,acao:action,limiteInfracoes:limit,avisoTexto:"{nome}: {infracao}. Aviso {contador}/{limite}",parametros:{palavras:["teste"]},temporizarAviso:false};storage.setMensageiroCliente(W,{ativo:true,perfis:[{id:P,ativo:true,sessaoId:S,grupos:[G],modulos:{gerente:{ativo:true,configuracao:{isentarAdmins:true,isentarDono:true,avisoTemporario:false,regras:[r],...patch}}}}]});return r;}
function message(id="EVENT"+(++serial),actor=LID){return {key:{id,remoteJid:G,participant:actor,fromMe:false},pushName:"Maria",message:{conversation:"teste"}};}
function socket(options={}){return {user:{id:B},calls:[],async groupMetadata(){return {owner:options.owner?PN:undefined,participants:[{id:B,admin:options.botAdmin===false?null:"admin"},{id:LID,phoneNumber:PN,admin:options.admin||null}]};},async sendMessage(g,payload){a.equal(g,G);if(!payload.delete)throw Error("warning_must_be_authorized");this.calls.push({type:"delete",id:payload.delete.id});if(options.deleteError)throw Error("delete_failed");return {key:{id:"DELETE"+(++serial)}};},async groupParticipantsUpdate(g,members,action){a.equal(action,"remove");this.calls.push({type:"remove",members});return [{jid:LID,status:options.removeStatus||"200"}];}};}
async function run(sock,msg,patch={}){return manager.tratarMensagemGrupoGerente({clienteId:W,sessaoId:S,sock,mensagem:msg,planoLiberado:true,exigirTransporteAutorizado:true,autorizarAcao:async x=>{a.equal(x.perfilId,P);a.equal(x.grupoId,G);return true;},enviarAutorizado:async({payload,grupoId,perfilId})=>{a.equal(grupoId,G);a.equal(perfilId,P);sock.calls.push({type:"warn",text:payload.text});return {key:{id:"WARNING"+(++serial)}};},...patch});}
const count=r=>storage.listarInfracoesGerenteCliente(W,{regraId:r.id});
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test("quatro ações existentes mantêm ordem, contador e aviso final antigos",async()=>{
 for(const [action,expected,limit] of [["apagar",["delete"],3],["apagar_avisar",["delete","warn"],3],["remover_imediato",["delete","remove"],3],["avisos_depois_remover",["delete","warn","delete","remove"],2]]){const r=setup(action,limit),sock=socket();await run(sock,message());if(action==="avisos_depois_remover")await run(sock,message());a.deepEqual(sock.calls.map(x=>x.type),expected,action);a.equal(count(r).length,action==="apagar"?0:1);}
});
for(const limit of [1,2,3,4])test(`nova ação avisa e apaga cada infração; remove exatamente na ${limit}ª`,async()=>{const r=setup(ACTION,limit),sock=socket();for(let i=1;i<=limit;i++){const result=await run(sock,message());const warnings=sock.calls.filter(x=>x.type==="warn");a.equal(warnings.length,i);a.match(warnings.at(-1).text,new RegExp(`Maria:.*Aviso ${i}/${limit}`));a.equal(sock.calls.filter(x=>x.type==="delete").length,i);a.equal(sock.calls.filter(x=>x.type==="remove").length,i===limit?1:0);a.equal(count(r)[0].contador,i);a.equal(result.codigo,i===limit?"participante_removido":"mensagem_removida");}a.deepEqual(sock.calls.map(x=>x.type),Array.from({length:limit},()=>["warn","delete"]).flat().concat("remove"));a.equal(count(r)[0].status,"removido");const hist=storage.getAtendimentoConfigCliente(W).historico.filter(x=>x.gatilhoId===r.id);a.equal(hist.filter(x=>x.resultado==="aviso_aceito").length,limit);a.equal(hist.filter(x=>x.resultado==="delete_aceito").length,limit);a.equal(hist.filter(x=>x.resultado==="remocao_aceita").length,1);a.equal(hist.at(-1).contador,limit);});
test("duplicatas simultâneas e após perda do cache não contam nem punem novamente",async()=>{const r=setup(),sock=socket(),first=message();await Promise.all([run(sock,first),run(sock,first),run(sock,first)]);a.equal(count(r)[0].contador,1);a.deepEqual(sock.calls.map(x=>x.type),["warn","delete"]);await run(sock,message(undefined,PN));a.equal(count(r)[0].contador,2);a.equal(count(r)[0].participante,PN);manager._internals.resultadosMensagemGerente.clear();const n=sock.calls.length;const result=await run(sock,first);a.equal(result.codigo,"evento_duplicado");a.equal(count(r)[0].contador,2);a.equal(sock.calls.length,n);});
test("todos os admins e dono PN/LID ficam isentos antes de contagem e punição",async()=>{for(const settings of [{admin:"admin"},{admin:"superadmin"},{owner:true}])for(const actor of [PN,LID]){const r=setup(ACTION,1,{isentarAdmins:false,isentarDono:false}),sock=socket(settings);const result=await run(sock,message(undefined,actor));a.ok(["isento_admin","isento_dono"].includes(result.codigo));a.equal(sock.calls.length,0);a.equal(count(r).length,0);}});
test("bot sem admin, contexto não autorizado e alias ambíguo falham antes de contar",async()=>{for(const kind of ["not-admin","unauthorized","ambiguous"]){const r=setup(),sock=socket({botAdmin:kind!=="not-admin"});if(kind==="ambiguous")sock.groupMetadata=async()=>({participants:[{id:B,admin:"admin"},{id:LID},{id:PN,admin:"admin"}]});const msg=message();if(kind==="ambiguous")msg.key.senderPn=PN;await run(sock,msg,kind==="unauthorized"?{autorizarAcao:async()=>false}:{});a.equal(count(r).length,0);a.equal(sock.calls.length,0);}});
test("falhas de aviso, exclusão e remoção não são registradas como sucesso",async()=>{for(const kind of ["warn","delete","remove"]){const r=setup(ACTION,1),sock=socket({deleteError:kind==="delete",removeStatus:kind==="remove"?"403":"200"});const result=await run(sock,message(),kind==="warn"?{enviarAutorizado:async()=>{throw Error("credit_blocked")}}:{});a.equal(result.codigo,kind==="warn"?"aviso_falhou":kind==="delete"?"delete_falhou":"remocao_falhou");a.notEqual(count(r)[0].status,"removido");const h=storage.getAtendimentoConfigCliente(W).historico.filter(x=>x.gatilhoId===r.id);a.ok(h.some(x=>x.status==="erro"));a.equal(h.some(x=>x.resultado==="remocao_aceita"),false);if(kind==="warn")a.equal(sock.calls.length,0);if(kind==="delete")a.equal(sock.calls.filter(x=>x.type==="remove").length,0);}});
test("promoção a administrador durante o aviso impede as punições seguintes",async()=>{const r=setup(ACTION,1),sock=socket();await run(sock,message(),{enviarAutorizado:async()=>{sock.calls.push({type:"warn"});sock.groupMetadata=async()=>({participants:[{id:B,admin:"admin"},{id:LID,phoneNumber:PN,admin:"admin"}]});return {key:{id:"WARN"}};}});a.deepEqual(sock.calls.map(x=>x.type),["warn"]);a.notEqual(count(r)[0].status,"removido");});
const oldFinancial=require('../modules/manual-v2/manual-universal-credit');
test("quinta ação usa reserva e ACK oficiais, sem cobrança duplicada",async()=>{
 const {Credits}=require('../modules/mensageiro-v4/credits'),{V4Repository}=require('../modules/mensageiro-v4/repository'),vm=require('node:vm'),crypto=require('node:crypto');
 const original={...oldFinancial},r=setup(ACTION,2),repo=new V4Repository({filePath:path.join(dir,'financial.json')}),holds=new Set();let balance=2,reserves=0,settled=0;
 try{
 oldFinancial.reservarCreditoManualUniversal=async x=>{a.equal(x.origin,'mensageiro_original');reserves++;if(balance-holds.size<1)return {ok:false,reason:'sem_creditos'};holds.add(x.operationId);return {ok:true};};
 oldFinancial.confirmarCreditoManualUniversal=async({reserva})=>{if(holds.delete(reserva.operationId)){balance--;settled++;}};
 oldFinancial.liberarCreditoManualUniversal=async({reserva})=>holds.delete(reserva.operationId);
 const credits=new Credits({repository:repo,getPool:()=>null,scope:{targets:[]},allowed:()=>true,origin:'mensageiro_original',authorizeOriginal:x=>repo.call('authorize_original',x),makeMessageId:()=>"WARN_CREDIT_"+(++serial)});
 credits.registrarAutomacao=storage.registrarMensagemAutomaticaAtendimento;
 const source=fs.readFileSync(path.join(__dirname,'..','index.js'),'utf8'),start=source.indexOf('function protegerTransporteMensageiroOriginal('),end=source.indexOf('// One bounded worker read',start);
 const ctx={crypto,require:n=>n==='./modules/mensageiro-v3/operational-gates'?require('../modules/mensageiro-v3/operational-gates'):require(n),sessoes:{},gruposPorSessao:{[S]:[{id:G}]},socketEhAtual:()=>true,mensageiroV4OwnsSession:()=>true,usuarioAtivoOperacional:()=>true,clienteTemRecursoMensageiro:()=>true,recuperarCreditosMensageiroOriginal:async()=>{},mensageiroV4Repository:repo,mensageiroOriginalCredits:credits};
 vm.runInNewContext(source.slice(start,end)+'\nthis.wrap=protegerTransporteMensageiroOriginal;',ctx);
 const sock=socket();sock.sendMessage=async function(g,payload,options){this.calls.push({type:payload.delete?'delete':'warn',options});return {key:{id:options?.messageId||'DELETE'}};};
 for(let i=0;i<2;i++){
  const msg=message();const secured=ctx.wrap({clienteId:W,sessaoId:S,perfilId:P,card:'groupManager',ruleId:r.id,mensagem:msg,sock});
  const patch={enviarAutorizado:({grupoId,payload})=>secured.sendMessage(grupoId,payload),autorizarAcao:()=>repo.call('authorize_original',{workspaceId:W,profileId:P,sessionId:S,groupId:G,originalContext:{card:'groupManager',sourceGroup:G,ruleId:r.id}})};
  await run(sock,msg,patch);await run(sock,msg,patch);a.equal(reserves,i+1);
  const warning=sock.calls.filter(x=>x.type==='warn').at(-1);a.match(warning.options.messageId,/^WARN_CREDIT_/);
  a.equal(await storage.mensagemAutomaticaAtendimento({workspaceId:W,sessionId:S,messageId:warning.options.messageId,estadoLegado:{}}),true);
  const ack={sessionId:S,updates:[{key:{id:warning.options.messageId,remoteJid:G,fromMe:true},update:{status:3}}]};await credits.observe(ack);await credits.observe(ack);
 }
 a.equal(settled,2);a.equal(balance,0);a.equal(reserves,2);a.equal(count(r)[0].contador,2);
 }finally{Object.assign(oldFinancial,original);await repo.close();}
});

test("contador anterior em LID é reaproveitado pelo PN confirmado, sem reiniciar a contagem",async()=>{
 const r=setup(ACTION,4),sock=socket();let old;
 for(let i=1;i<=3;i++)old=storage.registrarInfracaoGerente(W,{perfilId:P,sessaoId:S,grupoId:G,participante:LID,regraId:r.id,ultimaMensagemId:"OLD"+i});
 await run(sock,message());const rows=count(r);a.equal(rows.length,1);a.equal(rows[0].id,old.id);a.equal(rows[0].contador,4);a.equal(rows[0].status,"removido");a.match(sock.calls[0].text,/Aviso 4\/4/);
});
test("contadores PN/LID conflitantes não são somados para antecipar punição",async()=>{
 const r=setup(),sock=socket();for(const participante of [PN,LID])storage.registrarInfracaoGerente(W,{perfilId:P,sessaoId:S,grupoId:G,participante,regraId:r.id,ultimaMensagemId:participante});
 const result=await run(sock,message());a.equal(result.codigo,"infracao_registro_falhou");a.equal(sock.calls.length,0);a.ok(count(r).every(x=>x.contador===1));
});

test("promoção a admin durante autorização ocorre antes da decisão de contar",async()=>{
 const r=setup(ACTION,1),sock=socket();await run(sock,message(),{autorizarAcao:async()=>{sock.groupMetadata=async()=>({participants:[{id:B,admin:"admin"},{id:LID,phoneNumber:PN,admin:"admin"}]});return true;}});a.equal(count(r).length,0);a.equal(sock.calls.length,0);
});
