"use strict";
// Disposable PostgreSQL fixture only; never use production connection strings.
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const sources=require("../modules/engine/universal-credit-sources.repository");
const {Client,Pool}=require("pg"),{SQL_SCHEMA_FINANCEIRO_V1}=require("../modules/financeiro/financeiro.schema"),{prepararModoOperacionalReal}=require("../modules/engine/universal-runtime-bootstrap"),balance=require("../modules/engine/universal-credits.repository"),{V4Repository}=require("../modules/mensageiro-v4/repository"),{Credits}=require("../modules/mensageiro-v4/credits");
const cfg={host:"127.0.0.1",port:55439,user:"postgres",database:"optimus_messenger_v4_fixture",connectionTimeoutMillis:5000},schema="original_credit_"+crypto.randomBytes(6).toString("hex"),epoch="2026-10-25T10:00:00.000Z",G="fixture@g.us";
let admin,pool,root,repo,created=false,previousData;
test.before(async()=>{
 assert.ok(!process.env.DATABASE_URL);admin=new Client(cfg);await admin.connect();
 const id=(await admin.query("SELECT current_database() db, host(inet_server_addr()) host, inet_server_port() port, current_setting('server_version') version")).rows[0];
 const hosted=process.env.GITHUB_ACTIONS==="true"&&process.env.RUNNER_ENVIRONMENT==="github-hosted",host=hosted?process.env.V4_FIXTURE_SERVER_HOST:cfg.host;
 assert.equal(admin.connection.stream.remoteAddress,cfg.host);assert.match(host||"",/^\d{1,3}(?:\.\d{1,3}){3}$/);assert.equal(id.db,cfg.database);assert.equal(id.host,host);assert.equal(id.port,hosted?5432:cfg.port);assert.match(id.version,/^17\./);
 await admin.query(`CREATE SCHEMA ${schema}`);created=true;await admin.query(`SET search_path TO ${schema},public`);await admin.query(fs.readFileSync(path.join(__dirname,"../modules/engine/schema.sql"),"utf8"));for(const sql of SQL_SCHEMA_FINANCEIRO_V1)await admin.query(sql);
 await prepararModoOperacionalReal({pool:admin});await admin.query("UPDATE engine_operation_state SET mode='CUTOVER_PREPARED' WHERE id=1");await admin.query("UPDATE engine_operation_state SET mode='UNIVERSAL',operation_epoch_started_at=$1 WHERE id=1",[epoch]);
 pool=new Pool({...cfg,max:6,options:`-c search_path=${schema},public`});root=fs.mkdtempSync(path.join(os.tmpdir(),"original-credit-pg-"));previousData=process.env.DATA_DIR;process.env.DATA_DIR=root;
 const config={};for(const w of ["fixture_a","fixture_b"])config[w]={ativo:true,perfis:[{id:"perfil",ativo:true,sessaoId:"sessao_"+w,grupos:[G],modulos:{comandos:{ativo:true,comandos:[{id:"cmd",ativo:true}]}}}]};
 fs.writeFileSync(path.join(root,"mensageiro.json"),JSON.stringify(config));repo=new V4Repository({filePath:path.join(root,"state.json")});
 for(const w of Object.keys(config))await balance.openBalance({pool,workspaceId:w,operationEpochStartedAt:epoch,openingBalance:w==="fixture_a"?2:0,sourceHash:"a".repeat(64)});
});
test.after(async()=>{await repo?.close();await pool?.end();if(created)await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin?.end();if(previousData===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previousData;if(root)fs.rmSync(root,{recursive:true,force:true});});
test("origem original usa ledger real: escopo, reserva, ACK, repeticao e reinicio",async()=>{
 let seq=0,sends=0;const mk=()=>new Credits({repository:repo,getPool:()=>pool,scope:{targets:[]},allowed:()=>true,origin:"mensageiro_original",authorizeOriginal:a=>repo.call("authorize_original",a),makeMessageId:()=>`FIXTUREID${++seq}000`});let credits=mk();
 const context={workspaceId:"fixture_a",sessionId:"sessao_fixture_a",profileId:"perfil",groupId:G,originalContext:{card:"commands",sourceGroup:G,commandId:"cmd"}};
 const args={...context,parentKey:"original:"+"a".repeat(64),slot:1,revalidate:async()=>{},content:{text:"fixture"},transport:async(_,o)=>{sends++;return {key:{id:o.messageId}};}};
 await assert.rejects(()=>credits.send({...args,workspaceId:"fixture_b"}),/credit_scope_blocked/);
 const result=await credits.send(args);let b=await balance.readBalance({pool,workspaceId:"fixture_a"});assert.equal(b.balance,2);assert.equal(b.reserved,1);
 const totals=await sources.totalsTx(pool,{epoch,workspaceId:"fixture_a"});assert.equal(totals.held,1);
 await assert.rejects(()=>credits.send(args),/outbound_duplicate_no_replay/);assert.equal(sends,1);
 const ack={sessionId:context.sessionId,updates:[{key:{id:result.key.id,remoteJid:G,fromMe:true},update:{status:3}}]};await credits.observe(ack);await credits.observe(ack);b=await balance.readBalance({pool,workspaceId:"fixture_a"});assert.equal(b.balance,1);assert.equal(b.reserved,0);
 await assert.rejects(()=>credits.send({...args,slot:2,revalidate:async()=>{throw Error("context_changed");}}),/context_changed/);b=await balance.readBalance({pool,workspaceId:"fixture_a"});assert.equal(b.balance,1);assert.equal(b.reserved,0);
 let ambiguousId="";
 await assert.rejects(()=>credits.send({...args,slot:3,transport:async(_,o)=>{ambiguousId=o.messageId;throw Error("connection_lost");}}),/connection_lost/);b=await balance.readBalance({pool,workspaceId:"fixture_a"});assert.equal(b.reserved,1);
 const row=(await repo.call("outbound_targets")).find(x=>x.workspaceId==="fixture_a");assert.ok(row);credits=mk();await credits.recover({discover:true});b=await balance.readBalance({pool,workspaceId:"fixture_a"});assert.equal(b.balance,1);assert.equal(b.reserved,1);
 const recoveredAck={sessionId:context.sessionId,updates:[{key:{id:ambiguousId,remoteJid:G,fromMe:true},update:{status:3}}]};await credits.observe(recoveredAck);await credits.observe(recoveredAck);
 b=await balance.readBalance({pool,workspaceId:"fixture_a"});assert.equal(b.balance,0);assert.equal(b.reserved,0);
 const other=await balance.readBalance({pool,workspaceId:"fixture_b"});assert.equal(other.balance,0);assert.equal(other.reserved,0);
});
