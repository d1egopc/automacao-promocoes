"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),"opt-comercial-fixture-"));
const {Client}=require("pg"),{registrarAchado}=require("../modules/manual-v2/ofertas-v2-achados");
const {criarProvaAfiliacaoWorkspaceShopee}=require("../modules/marketplaces/shopee/afiliacao-workspace");
const c=require("../modules/mensageiro/comercial-local");
test("Achados e Engine reais isolam workspace, provam afiliacao e entregam preço",async()=>{
 if(process.env.CI_FIXTURE_PG!=="1")throw Error("fixture PostgreSQL obrigatoria");
 const db=new Client({host:"127.0.0.1",port:55440,user:"postgres",database:"mensageiro_fixture"});await db.connect();
 try{
  await db.query("CREATE TEMP TABLE engine_ofertas (id bigint PRIMARY KEY, preco numeric, status text, cupom text); CREATE TEMP TABLE engine_jobs_cliente (oferta_id bigint, cliente_id text, status text, id bigint); CREATE TEMP TABLE engine_operation_state (id int, mode text, operation_epoch_started_at timestamptz); CREATE TEMP TABLE engine_universal_queue_items (oferta_id bigint, workspace_id text, terminal_at timestamptz, operation_epoch_started_at timestamptz, job_id bigint, capturado_em timestamptz, item_payload jsonb, id bigint GENERATED ALWAYS AS IDENTITY, status text DEFAULT 'pending'); CREATE TEMP TABLE engine_universal_queue_destinations (queue_item_id bigint, workspace_id text, operation_epoch_started_at timestamptz, status text, confirmed_at timestamptz, provider_message_id text, confirmation_key text)");
  await db.query("INSERT INTO engine_ofertas (id,preco,status) VALUES (1,59.90,'fila'); INSERT INTO engine_jobs_cliente VALUES (1,'user_fixture_a','oferta_criada',1); INSERT INTO engine_operation_state VALUES (1,'UNIVERSAL',now()); INSERT INTO engine_universal_queue_items (oferta_id,workspace_id,terminal_at,operation_epoch_started_at,job_id,capturado_em,item_payload) VALUES (1,'user_fixture_a',NULL,now(),1,now(),'{}'::jsonb)");
  const w="user_fixture_a",cred={appId:"12345",secret:"segredo_teste"},original="https://shopee.com.br/item",link="https://s.shopee.com.br/fixture_produto";
  const prova=criarProvaAfiliacaoWorkspaceShopee({clienteId:w,credenciais:cred,urlOriginal:original,urlAfiliadaWorkspace:link,urlFinalExpandida:"https://shopee.com.br/item?mmp_pid=an_12345",papel:"produto",motivoConversao:"teste_workspace_api"});
  const tempo=new Date().toISOString(),oferta={ofertaId:"1",workspaceId:w,marketplace:"shopee",produto:{titulo:"Lanterna Portatil Led",idExterno:"P1",categoriaNormalizada:"Casa",urlCanonica:original},comercial:{precoAtual:59.90},afiliacao:{urlAfiliada:link},criadoEm:tempo};
  const r=registrarAchado({clienteId:w,ofertaId:"1",ofertaUniversal:oferta,metadata:{ofertaUniversalValidacao:{ok:true},afiliacaoWorkspace:prova},capturedAt:tempo});a.equal(r.ok,true);
  const texto="quero lanterna portatil",stock=c.buscarAchados(w,()=>({credenciais:cred}),{},{texto,contexto:{}});
  a.equal(stock.length,1);a.equal(c.buscarAchados("user_fixture_b",()=>({credenciais:cred}),{},{texto,contexto:{}}).length,0);
  const selected=c.selecionar({texto,itens:stock}).resultados;
  const valid=await c.confirmarOfertas(w,selected,{query:async(sql,params)=>({ok:true,resultado:await db.query(sql,params)})});
  const msg=c.criarResposta({texto,itens:valid}).respostas[0].conteudo;a.match(msg,/59,90/);a.ok(msg.includes(link));
  await db.query("UPDATE engine_universal_queue_items SET status='sent',terminal_at=now() WHERE oferta_id=1");
  a.deepEqual(await c.confirmarOfertas(w,selected,{query:async(sql,params)=>({ok:true,resultado:await db.query(sql,params)})}),[]);
  await db.query("INSERT INTO engine_universal_queue_destinations SELECT id,workspace_id,operation_epoch_started_at,'sent',now(),'provider','confirmation' FROM engine_universal_queue_items WHERE oferta_id=1");
  const enviada=await c.confirmarOfertas(w,selected,{query:async(sql,params)=>({ok:true,resultado:await db.query(sql,params)})});
  a.equal(enviada.length,1);a.ok(c.criarResposta({texto,itens:enviada}).respostas[0].conteudo.includes(link));
  await db.query("UPDATE engine_universal_queue_items SET item_payload=jsonb_build_object('expiraEm',(now()-interval '1 minute')::text) WHERE oferta_id=1");
  a.deepEqual(await c.confirmarOfertas(w,selected,{query:async(sql,params)=>({ok:true,resultado:await db.query(sql,params)})}),[]);
  await db.query("UPDATE engine_universal_queue_items SET item_payload='{}'::jsonb WHERE oferta_id=1");
  await db.query("UPDATE engine_ofertas SET status='expirada' WHERE id=1");
  a.deepEqual(await c.confirmarOfertas(w,selected,{query:async(sql,params)=>({ok:true,resultado:await db.query(sql,params)})}),[]);
 }finally{await db.end();fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true});}
});
