"use strict";
const {test}=require("node:test");
const a=require("node:assert/strict");
const {Client}=require("pg");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"g76-privado-"));
process.env.DATA_DIR=tmp;
process.env.IDENTIDADE_VISUAL_STORAGE_DIR=path.join(tmp,"arte");
const comercial=require("../modules/mensageiro/comercial-local");
const visual=require("../modules/identidade-visual-ofertas/storage");
const w="ws_controle",url="https://meli.la/fixture76";
const inicio="2026-12-14T00:58:38Z",consulta="2026-12-14T01:58:02Z",fim="2026-12-14T01:28:38Z";
const titulo="Vara Molinete Saint Snook Pro 631SP 1,91m 5 - 12lb Inteiriça Cinza";
const cacheKey="b".repeat(64),arte=visual.caminhoRenderizado(w,cacheKey);
const fatos={adapter:"mercadolivre",clienteId:w,jobId:4,eventoId:5,fallbackMercadoLivreClonador:true};
const u={workspaceId:w,jobId:4,eventoId:5,ofertaId:1,marketplace:"mercadolivre",
 produto:{idExterno:"MLB9999000",titulo,categoriaNormalizada:"Pesca e Camping",urlOriginal:"https://mercadolivre.com.br/fixture"},
 afiliacao:{statusConversao:"convertida",urlAfiliada:url},comercial:{precoAtual:602.89,precoAnterior:819.90,moeda:"BRL"},
 midia:{imagemPrincipal:"https://http2.mlstatic.com/fixture.jpg"}};
const m={...fatos,ofertaUniversal:u,ofertaUniversalValidacao:{ok:true}};
const p={clienteId:w,linkAfiliado:url,imagem:arte.url,expiraEm:fim,metadata:{...fatos,
 flowOperacional:{expiraEm:fim},identidadeVisual:{cacheKey,final:arte.url}}};
test("G76 | reconstituição sanitizada da vara, 13/12 22:58:02 BRT",async t=>{
 a.equal(process.env.CI_FIXTURE_PG,"1");
 const db=new Client({host:"127.0.0.1",port:55440,user:"postgres",database:"mensageiro_fixture"});
 await db.connect();
 const old=Date.now;
 let agora=Date.parse(consulta);
 Date.now=()=>agora;
 t.after(async()=>{Date.now=old;await db.end();fs.rmSync(tmp,{recursive:true,force:true});});
 fs.mkdirSync(path.dirname(arte.path),{recursive:true});fs.writeFileSync(arte.path,"fixture");
 await db.query(`
 CREATE TEMP TABLE engine_ofertas(id bigint PRIMARY KEY,evento_id bigint,preco numeric,cupom text,status text,titulo text,categoria text,marketplace text,capturada_em timestamptz,link_afiliado text,metadata jsonb);
 CREATE INDEX idx_engine_ofertas_capturada_em ON engine_ofertas(capturada_em);
 CREATE TEMP TABLE engine_jobs_cliente(id bigint PRIMARY KEY,oferta_id bigint,evento_id bigint,cliente_id text,status text);
 CREATE TEMP TABLE engine_operation_state(id int PRIMARY KEY,mode text,operation_epoch_started_at timestamptz);
 CREATE TEMP TABLE engine_universal_queue_items(id bigint PRIMARY KEY,job_id bigint,evento_id bigint,oferta_id bigint,workspace_id text,operation_epoch_started_at timestamptz,status text,terminal_at timestamptz,capturado_em timestamptz,item_payload jsonb,UNIQUE(operation_epoch_started_at,workspace_id,oferta_id));
 CREATE TEMP TABLE engine_universal_queue_destinations(queue_item_id bigint,workspace_id text,operation_epoch_started_at timestamptz,status text,confirmed_at timestamptz,provider_message_id text,confirmation_key text);
 INSERT INTO engine_operation_state VALUES(1,'UNIVERSAL','2026-10-11T00:00:00Z');
 INSERT INTO engine_jobs_cliente VALUES(4,1,5,'ws_controle','oferta_criada');
 INSERT INTO engine_universal_queue_destinations VALUES(6,'ws_controle','2026-10-11T00:00:00Z','sent','2026-12-14T01:04:08Z','factual','key');`);
 await db.query("INSERT INTO engine_ofertas VALUES(1,5,602.89,NULL,'fila',$1,'Pesca e Camping','mercadolivre',$2,$3,$4)",[titulo,inicio,url,m]);
 await db.query("INSERT INTO engine_universal_queue_items VALUES(6,4,5,1,$1,'2026-10-11T00:00:00Z','partial',$2,$3,$4)",[w,fim,inicio,p]);
 // Mais de duas páginas recentes. As primeiras 16 correspondem, mas não têm prova.
 await db.query(`INSERT INTO engine_ofertas
 SELECT n,n,602.89,NULL,'fila',CASE WHEN n<30 THEN 'Vara Molinete' ELSE 'Lanterna' END,
 'Camping','mercadolivre','2026-12-14T01:20:00Z',NULL,'{}'::jsonb FROM generate_series(10,380)n;
 INSERT INTO engine_jobs_cliente SELECT id,id,id,'ws_controle','oferta_criada' FROM engine_ofertas WHERE id>=10;
 INSERT INTO engine_universal_queue_items SELECT id,id,id,id,'ws_controle','2026-10-11T00:00:00Z','pending',NULL,capturada_em,'{}'::jsonb FROM engine_ofertas WHERE id>=10;`);
 let paginas=0;
 const query=async(sql,params)=>{a.match(sql,/^SELECT /);if(sql.includes(' AS cursor'))paginas++;return {ok:true,resultado:await db.query(sql,params)};};
 const busca={texto:"Vara de molinete",contexto:{pendencia:{tipo:"produto",intencao:"interesse"}}};
 const buscar=async(workspace=w)=>comercial.buscarOfertas(workspace,()=>({}),busca,{query});
 await t.test("transação somente leitura, tempo limitado e conexão devolvida",async()=>{
   const anterior=(await db.query("SHOW statement_timeout")).rows[0].statement_timeout;
   let liberado=false,confirmado=false;
   const pool={connect:async()=>({
     query:async(sql,params)=>{
       if(sql.includes(" AS cursor")) {
         a.equal((await db.query("SHOW transaction_read_only")).rows[0].transaction_read_only,"on");
         a.equal((await db.query("SHOW statement_timeout")).rows[0].statement_timeout,"600ms");
         confirmado=true;
       }
       return db.query(sql,params);
     },
     release:err=>{a.ifError(err);liberado=true;}
   })};
   const lista=await comercial.buscarOfertas(w,()=>({}),busca,{pool});
   a.equal(lista[0].urlProduto,url);a.ok(confirmado && liberado);
   a.equal((await db.query("SHOW statement_timeout")).rows[0].statement_timeout,anterior);
 });
 const itens=await buscar();a.equal(paginas,3);a.equal(itens.length,1);a.equal(itens[0].urlProduto,url);
 const r=comercial.criarResposta({...busca,itens}).respostas;
 a.equal(r.length,1);a.equal(r[0].tipo,"imagem_texto");a.equal(r[0].imagem,arte.url);
 a.match(r[0].conteudo,/Saint Snook/);a.match(r[0].conteudo,/602,89/);a.ok(r[0].conteudo.includes(url));
 a.deepEqual(await buscar("ws_b"),[]);
 await db.query("DELETE FROM engine_ofertas WHERE id>=10");
 for(const [nome,sql] of [
  ["sem ACK","UPDATE engine_universal_queue_destinations SET provider_message_id=''"],
  ["ACK de terceiro","UPDATE engine_universal_queue_destinations SET workspace_id='ws_b'"],
  ["outra época","UPDATE engine_operation_state SET operation_epoch_started_at=now()"],
  ["outro job","UPDATE engine_jobs_cliente SET cliente_id='ws_b'"],
  ["cancelada","UPDATE engine_ofertas SET status='cancelada'"],
  ["sem prova, mesmas URLs","UPDATE engine_ofertas SET metadata=metadata-'fallbackMercadoLivreClonador'"],
  ["origem de outro workspace","UPDATE engine_ofertas SET metadata=metadata||'{\"clienteId\":\"ws_b\"}'"],
  ["prova conflitante","UPDATE engine_ofertas SET metadata=metadata||'{\"afiliacaoWorkspace\":{\"workspaceId\":\"ws_b\"}}'"],
  ["preço divergente","UPDATE engine_ofertas SET preco=600"],
  ["prazo comercial menor","UPDATE engine_ofertas SET metadata=metadata||'{\"validadeOferta\":\"2026-12-14T01:50:00Z\"}'"],
  ["prazo isolado","UPDATE engine_universal_queue_items SET item_payload=item_payload #- '{metadata,flowOperacional}'"],
  ["preço condicionado","UPDATE engine_ofertas SET metadata=metadata||'{\"cupomEssencial\":true}'"],
  ["fila sem procedência","UPDATE engine_universal_queue_items SET item_payload=item_payload #- '{metadata,jobId}'"]
 ]) await t.test(nome,async()=>{await db.query("BEGIN");try{await db.query(sql);a.deepEqual(await buscar(),[]);}finally{await db.query("ROLLBACK");}});
 agora=Date.parse(inicio)+86400000;a.deepEqual(await buscar(),[]);
 agora=Date.parse(consulta);
 await db.query("UPDATE engine_ofertas SET cupom='PESCA',metadata=jsonb_set(metadata,'{ofertaUniversal,comercial,cupom}',to_jsonb('PESCA'::text))");
 await db.query("UPDATE engine_universal_queue_items SET item_payload=item_payload||$1::jsonb",[JSON.stringify({cupom:"PESCA",cupomExpiraEm:"2026-12-14T02:00:00Z"})]);
 a.equal((await buscar())[0].cupomConfirmado,"PESCA");agora+=180000;a.deepEqual(await buscar(),[]); // Cupom vencido não pode virar preço incondicional.
});
