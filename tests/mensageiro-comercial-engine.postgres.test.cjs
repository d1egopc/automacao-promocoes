"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),{Client}=require("pg");
const {confirmarOfertas}=require("../modules/mensageiro/comercial-local");
test("Engine confirma estado, preço e workspace com PostgreSQL descartável",async()=>{
 if(process.env.CI_FIXTURE_PG!=="1")throw Error("fixture PostgreSQL obrigatoria");
 const db=new Client({host:"127.0.0.1",port:55440,user:"postgres",database:"mensageiro_fixture"});await db.connect();
 try{
  await db.query("CREATE TEMP TABLE engine_ofertas (id bigint PRIMARY KEY, preco numeric, status text); CREATE TEMP TABLE engine_jobs_cliente (oferta_id bigint, cliente_id text, status text)");
  await db.query("INSERT INTO engine_ofertas VALUES (1,100,'importada'),(2,200,'expirada'),(3,300,'oferta_criada'),(4,400,'importada'); INSERT INTO engine_jobs_cliente VALUES (1,'a','oferta_criada'),(2,'a','oferta_criada'),(3,'b','oferta_criada'),(4,'a','oferta_criada')");
  const q=async(sql,params)=>({ok:true,resultado:await db.query(sql,params)});
  const result=await confirmarOfertas("a",[{id:"1",precoAtual:100},{id:"2",precoAtual:200},{id:"3",precoAtual:300}],{query:q});a.deepEqual(result,[{id:"1",precoAtual:100}]);
  a.deepEqual(await confirmarOfertas("a",[{id:"4",precoAtual:399}],{query:q}),[]);
 } finally {await db.end();}
});
