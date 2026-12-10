"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),crypto=require("node:crypto"),Module=require("node:module");
const file=path.resolve(__dirname,"../modules/manual-v2/manual-universal-credit.js");
const source=fs.readFileSync(file,"utf8"),context={module:{exports:{}},require:Module.createRequire(file),Buffer};
vm.runInNewContext(source+"\nmodule.exports.__identity=identidade;",context,{filename:file});
const identity=context.module.exports.__identity,input={workspaceId:"ws_a",operationId:"operation_1",destinationId:"group@g.us"};
test("identidades existentes permanecem byte a byte compatíveis",()=>{
 const digest=crypto.createHash("sha256").update(JSON.stringify([input.workspaceId,input.operationId,input.destinationId])).digest("hex");
 for(const [origin,prefix] of [["manual_v2","manual-universal"],["mensageiro_v4","mensageiro-v4-universal"]]){
  const value=identity({...input,origin});assert.equal(value.idempotencyKey,prefix+":"+digest);
  assert.equal(value.targetId,((BigInt("0x"+digest.slice(0,16))&((1n<<63n)-1n))||1n).toString());
 }
});
test("origem original é determinística, segregada por workspace, destino e origem",()=>{
 const value=identity({...input,origin:"mensageiro_original"});
 assert.equal(value.idempotencyKey,identity({...input,origin:"mensageiro_original"}).idempotencyKey);
 assert.notEqual(value.targetId,identity({...input,origin:"mensageiro_v4"}).targetId);
 assert.notEqual(value.idempotencyKey,identity({...input,workspaceId:"ws_b",origin:"mensageiro_original"}).idempotencyKey);
 assert.notEqual(value.idempotencyKey,identity({...input,destinationId:"other@g.us",origin:"mensageiro_original"}).idempotencyKey);
 assert.throws(()=>identity({...input,origin:"desconhecida"}),/credit_origin_invalid/);
});
