const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../ops/maintenance/broker.cjs'),'utf8');
const fragment=source.slice(source.indexOf('const autoCleanRollback ='),source.indexOf('\n\nasync function main()'));
const {pin,bind}=vm.runInNewContext(fragment+';({pin:humanResumeG75Rollback,bind:bindMensageiroRollback})');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
function fixture(){
 const runtimeFiles=Object.keys(pin.runtimeHashes),candidate='sha256:'+'c'.repeat(64);
 const release={id:'ci-fixture',approvalSigner:'ci',sourceSha:'c'.repeat(40),baseSha:pin.sourceSha,
  base:{imageId:pin.image,digest:pin.image},candidate:{imageId:candidate,digest:candidate},runtimeFiles,ci:{}};
 const current={id:pin.operationId,generation:pin.generation,phase:'open',epoch:pin.epoch,target:pin.image,sourceSha:pin.sourceSha};
 const build={id:release.id,sourceSha:release.sourceSha,baseSha:pin.sourceSha,baseImage:pin.image,candidateImage:candidate,runtimeFiles,runtimeHashes:{...pin.runtimeHashes}};
 const config={policy:'fixture'},targets=[],writes=[];
 const bytes=()=>Buffer.from(JSON.stringify(build));release.ci.imageEvidenceSha256=hash(bytes());
 const fakefs={lstatSync(file){return {uid:0,mode:0o600,size:100,isFile:()=>file.endsWith('.json'),isDirectory:()=>!file.endsWith('.json')}},
  readFileSync(file){return file==='/etc/optimus-maintenance/deploy.json'?JSON.stringify(config):bytes()}};
 return {release,current,build,config,targets,writes,seal(){release.ci.imageEvidenceSha256=hash(bytes())},
  args:{pin,release,current,config,targets,configFile:'/etc/optimus-maintenance/deploy.json',fs:fakefs,hash,requireOk:need,atomicWrite(_file,raw){writes.push(JSON.parse(raw))}}};
}
test('vincula G75 ao digest produzido pelo CI e ao runtime exato',()=>{
 const f=fixture(),r=bind(f.args);assert.equal(r.image,pin.image);assert.equal(r.rejectedImage,f.release.candidate.imageId);
 assert.equal(f.writes.length,1);assert.equal(bind(f.args).rejectedImage,r.rejectedImage);assert.equal(f.writes.length,1);
});
test('recusa runtime divergente mesmo quando a evidencia tem hash valido',()=>{
 const f=fixture();f.build.runtimeHashes[f.release.runtimeFiles[0]]='f'.repeat(64);f.seal();
 assert.throws(()=>bind(f.args),/runtime_hash_mismatch/);assert.equal(f.writes.length,0);
});
test('recusa alteracao de evidencia, autoridade ou assinatura',()=>{
 for(const mutate of [f=>f.build.candidateImage='sha256:'+'e'.repeat(64),f=>f.current.generation++,f=>f.release.approvalSigner='owner']){
  const f=fixture();mutate(f);assert.throws(()=>bind(f.args));assert.equal(f.writes.length,0);
 }
});
test('outra base ou conjunto de arquivos nao recebe qualificacao',()=>{
 const f=fixture();f.release.runtimeFiles=['modules/outro.js'];assert.equal(bind(f.args),null);assert.equal(f.writes.length,0);
});
