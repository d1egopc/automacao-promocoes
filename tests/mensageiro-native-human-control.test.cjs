"use strict";
const test=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),vm=require("node:vm"),{spawnSync}=require("node:child_process");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"messenger-native-human-"));process.env.DATA_DIR=dir;
const storage=require("../modules/mensageiro/storage"),service=require("../modules/mensageiro/service"),{writeGlobalJson}=require("../utils/storage");
const w="workspace",p="profile",session="session",contact="5511988887777@s.whatsapp.net",legacy=path.join(dir,"old-state.json");
writeGlobalJson("usuarios.json",[{id:w,ativo:true},{id:"other",ativo:true}]);
storage.setMensageiroCliente(w,{ativo:true,perfis:[{id:p,ativo:true,sessaoId:session,grupos:[]},{id:"second",ativo:true,sessaoId:"second-session",grupos:[]}]});
storage.setAtendimentoConfigPerfilCliente(w,p,{ativo:true,configurado:true,delaySegundos:0.08,humano:{inatividadeMinutos:0},inteligencia:{nomeEmpresa:"Preservada"},gatilhos:[{id:"oi",categoria:"atendimento",palavrasObrigatorias:["oi"],respostas:[{tipo:"texto",conteudo:"Olá"}]}]});
const configFile=path.join(dir,"clientes",w,"mensageiro-config.json"),hash=b=>require("node:crypto").createHash("sha256").update(b).digest("hex");
const oldRow={original:true,profileId:p,sessionId:session,contactId:contact,sourceJid:contact,turn:2,at:Date.now(),seen:[],humanPaused:true,humanUntil:0};
fs.writeFileSync(legacy,JSON.stringify({workspaces:{[w]:{messengerRuntime:{old:oldRow},claims:{auto:{card:"v4_outbound",sessionId:session,messageId:"AUTO"}}},other:{messengerRuntime:{foreign:{...oldRow,sessionId:"foreign"}}}}}));
const legacyHash=hash(fs.readFileSync(legacy));let workerCalls=0;
const control=x=>storage.controlarConversaAtendimento({...x,arquivoLegado:legacy});
const args=(action,patch={})=>({workspaceId:w,profileId:p,sessionId:session,contactId:contact,groupId:contact,originalContext:{card:"attendance",sourceJid:contact},action,...patch});
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test("leitura original preserva a pausa antiga sem worker nem escrita financeira",async()=>{const before=hash(fs.readFileSync(configFile));const rows=await control(args("list"));a.equal(rows.length,1);a.equal(rows[0].humanPaused,true);a.equal(hash(fs.readFileSync(configFile)),before);a.equal(await storage.mensagemAutomaticaAtendimento({workspaceId:w,sessionId:session,messageId:"AUTO",arquivoLegado:legacy}),true);a.equal(await storage.mensagemAutomaticaAtendimento({workspaceId:w,sessionId:session,messageId:"HUMAN",arquivoLegado:legacy}),false);});
test("GET, pausa e retomada HTTP funcionam com o repositório V4 indisponível",async()=>{const express=require("express"),app=express();app.use(express.json());const source=fs.readFileSync(path.join(__dirname,"..","index.js"),"utf8"),start=source.indexOf('app.use("/mensageiro", criarRotasMensageiro({'),end=source.indexOf('\n}));',start)+5;
 vm.runInNewContext(source.slice(start,end),{app,criarRotasMensageiro:require("../modules/mensageiro/routes"),getClienteId:req=>req.headers["x-fixture-workspace"]||w,usuarioTemRecurso:()=>true,mensageiro:require("../modules/mensageiro"),mensageiroV4Repository:{call(){workerCalls++;throw new Error("v4_worker_indisponivel")}},mensageiroV3Routes:{store:{filePath:legacy,state:JSON.parse(fs.readFileSync(legacy))}},sessoesMeta:{},canalPertenceAoWorkspace:()=>false,usuarios:[],listarSessoesWhatsappCliente:()=>[],mensageiroV4OwnsSession:()=>false,gruposPorSessao:{},sessoes:{}});
 const server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));const root=`http://127.0.0.1:${server.address().port}/mensageiro/perfis/${p}/contatos`;
 try{let r=await fetch(root);a.equal(r.status,200);a.equal((await r.json()).conversas[0].humanPaused,true);for(const acao of ["liberar","assumir"]){r=await fetch(root,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({acao,contatoId:contact})});a.equal(r.status,200);}r=await fetch(root);a.equal((await r.json()).conversas[0].humanPaused,true);r=await fetch(root,{headers:{"x-fixture-workspace":"other"}});a.equal(r.status,404);a.equal(workerCalls,0);}finally{await new Promise(r=>server.close(r));}
 const saved=JSON.parse(fs.readFileSync(configFile));a.equal(saved.conversasAtendimento.old.humanPaused,true);a.equal(Object.keys(saved.conversasAtendimento).length,1);a.equal(saved.atendimentosPorPerfil[p].inteligencia.nomeEmpresa,"Preservada");a.equal(hash(fs.readFileSync(legacy)),legacyHash);
});
test("intervenção humana cancela resposta pendente; eco automático não pausa; liberação retoma",async()=>{await service.controlarHumanoAtendimento({clienteId:w,perfilId:p,contatoId:contact,pausado:false,controleConversa:control});const sent=[],sock={async sendMessage(jid,payload){sent.push(payload);return {key:{id:"SENT"}}}};
 const send=id=>service.tratarMensagemPrivadaAtendimento({clienteId:w,sessaoId:session,sock,planoLiberado:true,controleConversa:control,mensagem:{key:{id,remoteJid:contact,fromMe:false},message:{conversation:"oi"}}});
 const observe=id=>service.observarSaidaHumanaAtendimento({clienteId:w,sessaoId:session,sock,tipo:"notify",mensagem:{key:{id,remoteJid:contact,fromMe:true},message:{conversation:"Eu assumo"}},controleConversa:control,isAutomated:messageId=>storage.mensagemAutomaticaAtendimento({workspaceId:w,sessionId:session,messageId,arquivoLegado:legacy})});
 await observe("AUTO");a.equal((await control(args("get"))).humanPaused,false);
 const pending=send("PENDING");for(let i=0;i<25;i++){if((await control(args("get"))).seen.length)break;await new Promise(r=>setTimeout(r,2));}
 await observe("HUMAN");await pending;a.equal(sent.length,0);a.equal((await control(args("get"))).humanPaused,true);
 await service.controlarHumanoAtendimento({clienteId:w,perfilId:p,contatoId:contact,pausado:false,controleConversa:control});await send("AFTER_RESUME");a.equal(sent.length,1);a.equal(sent[0].text,"Olá");a.equal(hash(fs.readFileSync(legacy)),legacyHash);
});
test("estado persiste em outro processo sem carregar worker; sessão e workspace permanecem isolados",async()=>{await control(args("human",{paused:true,minutes:0}));const script=`const s=require(${JSON.stringify(path.join(__dirname,"..","modules","mensageiro","storage"))});s.carregarMensageiro();s.controlarConversaAtendimento(${JSON.stringify({...args("list"),arquivoLegado:legacy})}).then(r=>console.log('RESULT='+JSON.stringify(r)))`;
 const r=spawnSync(process.execPath,["-e",script],{encoding:"utf8",env:{...process.env,DATA_DIR:dir}});a.equal(r.status,0,r.stderr);const result=JSON.parse(r.stdout.split("RESULT=")[1]);a.equal(result[0].humanPaused,true);await a.rejects(()=>control({...args("get"),workspaceId:"other"}));await a.rejects(()=>control({...args("get"),sessionId:"other-session"}));});
test("inatividade retoma uma vez e IDs persistidos não geram replay",async()=>{const file=JSON.parse(fs.readFileSync(configFile));file.conversasAtendimento.old.humanUntil=Date.now()-1000;fs.writeFileSync(configFile,JSON.stringify(file));const row=await control(args("begin",{messageId:"FRESH"}));a.equal(row.resumed,true);a.equal(row.humanPaused,false);const second=await control(args("begin",{messageId:"FRESH"}));a.equal(second.duplicate,true);a.equal(hash(fs.readFileSync(legacy)),legacyHash);});

test("identidade automática usa snapshot existente e IDs factuais, sem ler o journal no ingresso",async()=>{
 const snapshot={workspaces:{[w]:{claims:{auto:{card:"v4_outbound",sessionId:session,messageId:"AUTO_SNAPSHOT"}}}}};
 const absent=path.join(dir,"must-not-read-invalid.json");fs.writeFileSync(absent,"invalid JSON");
 a.equal(await storage.mensagemAutomaticaAtendimento({workspaceId:w,sessionId:session,messageId:"AUTO_SNAPSHOT",arquivoLegado:absent,estadoLegado:snapshot}),true);
 storage.registrarMensagemAutomaticaAtendimento({workspaceId:w,sessionId:session,messageId:"CURRENT_TRANSPORT"});
 a.equal(await storage.mensagemAutomaticaAtendimento({workspaceId:w,sessionId:session,messageId:"CURRENT_TRANSPORT",arquivoLegado:absent,estadoLegado:{}}),true);
 a.equal(await storage.mensagemAutomaticaAtendimento({workspaceId:"other",sessionId:session,messageId:"CURRENT_TRANSPORT",estadoLegado:{}}),false);
 const source=fs.readFileSync(path.join(__dirname,"..","index.js"),"utf8");a.ok(source.indexOf('mensageiro.registrarMensagemAutomaticaAtendimento({workspaceId:clienteId')<source.indexOf('try { return await target.sendMessage(destination, payload, transportOptions); }'));
});
