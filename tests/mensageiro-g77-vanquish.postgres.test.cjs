
const {test}=require("node:test"),a=require("node:assert/strict"),{Client}=require("pg");
const {fixture,w,url,titulo}=require("./mensageiro-g77-vanquish.test.cjs");
const comercial=require("../modules/mensageiro/comercial-local");
test("Vanquish PostgreSQL com ACK e TTL operacional vencido",async()=>{
 a.equal(process.env.CI_FIXTURE_PG,"1");
 const db=new Client({host:"127.0.0.1",port:55440,user:"postgres",database:"mensageiro_fixture"});await db.connect();
 try{
 await db.query(` CREATE TEMP TABLE engine_ofertas(id bigint PRIMARY KEY,evento_id bigint,preco numeric,cupom text,status text,titulo text,categoria text,marketplace text,capturada_em timestamptz,link_afiliado text,metadata jsonb);
 CREATE INDEX idx_engine_ofertas_capturada_em ON engine_ofertas(capturada_em);
 CREATE TEMP TABLE engine_jobs_cliente(id bigint PRIMARY KEY,oferta_id bigint,evento_id bigint,cliente_id text,status text);
 CREATE TEMP TABLE engine_operation_state(id int PRIMARY KEY,mode text,operation_epoch_started_at timestamptz);
 CREATE TEMP TABLE engine_universal_queue_items(id bigint PRIMARY KEY,job_id bigint,evento_id bigint,oferta_id bigint,workspace_id text,operation_epoch_started_at timestamptz,status text,terminal_at timestamptz,capturado_em timestamptz,item_payload jsonb,UNIQUE(operation_epoch_started_at,workspace_id,oferta_id));
 CREATE TEMP TABLE engine_universal_queue_destinations(queue_item_id bigint,workspace_id text,operation_epoch_started_at timestamptz,status text,confirmed_at timestamptz,provider_message_id text,confirmation_key text);
`);
 const row=fixture(),captura=row.capturado_em,m={ofertaUniversal:row.universal,ofertaUniversalValidacao:{ok:true}};
 const p=row.preparada;p.expiraEm=new Date(Date.now()-60000).toISOString();p.metadata.flowOperacional={expiraEm:p.expiraEm};
 await db.query("INSERT INTO engine_operation_state VALUES(1,'UNIVERSAL','2026-10-11T00:00:00Z');INSERT INTO engine_jobs_cliente VALUES(3,1,2,'workspace_fixture','oferta_criada');");
 await db.query("INSERT INTO engine_ofertas VALUES(1,2,212.65,$1,'fila',$2,'Ferramentas','amazon',$3,$4,$5)",[row.cupom,titulo,captura,url,m]);
 await db.query("INSERT INTO engine_universal_queue_items VALUES(4,3,2,1,$1,'2026-10-11T00:00:00Z','partial',$2,$3,$4)",[w,p.expiraEm,captura,p]);
 await db.query("INSERT INTO engine_universal_queue_destinations VALUES(4,$1,'2026-10-11T00:00:00Z','sent',now(),'factual','confirmation')",[w]);
 const query=async(sql,params)=>({ok:true,resultado:await db.query(sql,params)});
 const buscar=texto=>comercial.buscarOfertas(w,()=>({credenciais:{trackingId:"fixture-20"}}),{texto},{query,fs:{statSync:()=>{throw Object.assign(Error(),{code:"ENOENT"})}}});
 for(const texto of ["Me consegue um kit de ferramentas?","Ferramentas","kit ferramentas Vanquish 8001 até 250"]){
  const xs=await buscar(texto);a.equal(xs.length,1);const msg=comercial.criarResposta({texto,itens:xs}).respostas[0].conteudo;
  a.match(msg,/212,65/);a.match(msg,/R116 ou ACELERA45/);a.match(msg,/Utilize o código: ACELERA45/);a.ok(msg.includes(url));
 }
 a.deepEqual(await buscar("Vanquish 8002"),[]);
 await db.query("UPDATE engine_universal_queue_items SET item_payload=jsonb_set(item_payload,'{cupomExpiraEm}',to_jsonb((now()-interval '1 minute')::text))");
 a.deepEqual(await buscar("Ferramentas"),[]);
 }finally{await db.end()}
});
