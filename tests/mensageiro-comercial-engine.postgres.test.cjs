"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),{Client}=require("pg");
const {confirmarOfertas}=require("../modules/mensageiro/comercial-local");
test("Engine confirma estado, preço e workspace com PostgreSQL descartável",async()=>{
 if(process.env.CI_FIXTURE_PG!=="1")throw Error("fixture PostgreSQL obrigatoria");
 const db=new Client({host:"127.0.0.1",port:55440,user:"postgres",database:"mensageiro_fixture"});await db.connect();
 try{
  await db.query("CREATE TEMP TABLE engine_ofertas (id bigint PRIMARY KEY, preco numeric, status text, cupom text); CREATE TEMP TABLE engine_jobs_cliente (oferta_id bigint, cliente_id text, status text, id bigint); CREATE TEMP TABLE engine_operation_state (id int, mode text, operation_epoch_started_at timestamptz); CREATE TEMP TABLE engine_universal_queue_items (oferta_id bigint, workspace_id text, terminal_at timestamptz, operation_epoch_started_at timestamptz, job_id bigint, capturado_em timestamptz, item_payload jsonb, id bigint GENERATED ALWAYS AS IDENTITY, status text DEFAULT 'pending'); CREATE TEMP TABLE engine_universal_queue_destinations (queue_item_id bigint, workspace_id text, operation_epoch_started_at timestamptz, status text, confirmed_at timestamptz, provider_message_id text, confirmation_key text)");
  await db.query("INSERT INTO engine_ofertas (id,preco,status) VALUES (1,100,'importada'),(2,200,'expirada'),(3,300,'oferta_criada'),(4,400,'importada'); INSERT INTO engine_jobs_cliente VALUES (1,'a','oferta_criada',1),(2,'a','oferta_criada',2),(3,'b','oferta_criada',3),(4,'a','oferta_criada',4); INSERT INTO engine_operation_state VALUES (1,'UNIVERSAL',now()); INSERT INTO engine_universal_queue_items (oferta_id,workspace_id,terminal_at,operation_epoch_started_at,job_id,capturado_em,item_payload) SELECT id, CASE WHEN id=3 THEN 'b' ELSE 'a' END, NULL, now(),id,now(),'{}'::jsonb FROM engine_ofertas");
  const q=async(sql,params)=>({ok:true,resultado:await db.query(sql,params)});
  const result=await confirmarOfertas("a",[{id:"1",precoAtual:100},{id:"2",precoAtual:200},{id:"3",precoAtual:300}],{query:q});a.equal(result.length,1);a.equal(result[0].id,"1");a.equal(result[0].cupomConfirmado,"");
  a.deepEqual(await confirmarOfertas("a",[{id:"4",precoAtual:399}],{query:q}),[]);
  await db.query("UPDATE engine_universal_queue_items SET item_payload=jsonb_build_object('expiraEm',(now()-interval '1 minute')::text) WHERE oferta_id=1");
  a.deepEqual(await confirmarOfertas("a",[{id:"1",precoAtual:100}],{query:q}),[]);
  await db.query("UPDATE engine_universal_queue_items SET item_payload='{}'::jsonb, terminal_at=now() WHERE oferta_id=1");
  a.deepEqual(await confirmarOfertas("a",[{id:"1",precoAtual:100}],{query:q}),[]);
 } finally {await db.end();}
});
test("consulta por IDs usa índice da fila em volume sintético",async()=>{
 const db=new Client({host:"127.0.0.1",port:55440,user:"postgres",database:"mensageiro_fixture"});await db.connect();
 try{
  await db.query("CREATE TEMP TABLE engine_ofertas (id bigint PRIMARY KEY, preco numeric, status text, cupom text); CREATE TEMP TABLE engine_jobs_cliente (id bigint PRIMARY KEY, oferta_id bigint, cliente_id text, status text); CREATE TEMP TABLE engine_operation_state (id int PRIMARY KEY, mode text, operation_epoch_started_at timestamptz); CREATE TEMP TABLE engine_universal_queue_items (oferta_id bigint, workspace_id text, terminal_at timestamptz, operation_epoch_started_at timestamptz, job_id bigint, capturado_em timestamptz, item_payload jsonb, id bigint GENERATED ALWAYS AS IDENTITY, status text DEFAULT 'pending'); CREATE TEMP TABLE engine_universal_queue_destinations (queue_item_id bigint, workspace_id text, operation_epoch_started_at timestamptz, status text, confirmed_at timestamptz, provider_message_id text, confirmation_key text); CREATE INDEX idx_fixture_uq_oferta ON engine_universal_queue_items(oferta_id)");
  await db.query("INSERT INTO engine_ofertas SELECT n,100,'fila',NULL FROM generate_series(1,333792) n; INSERT INTO engine_jobs_cliente SELECT n,n,'a','oferta_criada' FROM generate_series(1,75832) n; INSERT INTO engine_operation_state VALUES (1,'UNIVERSAL',now()); INSERT INTO engine_universal_queue_items (oferta_id,workspace_id,terminal_at,operation_epoch_started_at,job_id,capturado_em,item_payload) SELECT n,'a',NULL,(SELECT operation_epoch_started_at FROM engine_operation_state),n,now(),'{}'::jsonb FROM generate_series(1,75832) n; ANALYZE engine_ofertas; ANALYZE engine_jobs_cliente; ANALYZE engine_operation_state; ANALYZE engine_universal_queue_items");
  let plano;const q=async(sql,params)=>{plano=(await db.query('EXPLAIN (ANALYZE,FORMAT JSON) '+sql,params)).rows[0]['QUERY PLAN'][0];return {ok:true,resultado:await db.query(sql,params)};};
  const out=await confirmarOfertas('a',[{id:'75830',precoAtual:100}],{query:q});a.equal(out.length,1);a.match(JSON.stringify(plano.Plan),/idx_fixture_uq_oferta/);a.ok(plano['Execution Time']<1000);
  await db.query("CREATE INDEX idx_fixture_dest_item ON engine_universal_queue_destinations(queue_item_id,workspace_id,operation_epoch_started_at); INSERT INTO engine_universal_queue_destinations SELECT id,workspace_id,operation_epoch_started_at,'sent',now(),'provider','confirmation' FROM engine_universal_queue_items; UPDATE engine_universal_queue_items SET status='sent',terminal_at=now() WHERE oferta_id=75830; ANALYZE engine_universal_queue_items; ANALYZE engine_universal_queue_destinations");
  const sent=await confirmarOfertas('a',[{id:'75830',precoAtual:100}],{query:q});a.equal(sent.length,1);a.match(JSON.stringify(plano.Plan),/idx_fixture_dest_item/);a.ok(plano['Execution Time']<1000);
 }finally{await db.end();}
});
