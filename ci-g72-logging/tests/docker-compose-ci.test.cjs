const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const gates=require('../ops/maintenance/universal-gates.cjs');
function protectedShape(app){
 const c=structuredClone(app.Config);delete c.Hostname;delete c.Image;
 c.Env=gates.envMap(c.Env);for(const k of gates.KEYS)delete c.Env[k];
 for(const k of ['com.docker.compose.config-hash','com.docker.compose.image','org.opencontainers.image.revision','org.opencontainers.image.base.digest','org.opencontainers.image.base.name'])delete c.Labels?.[k];
 return {config:c,host:app.HostConfig,mounts:[...app.Mounts].sort((a,b)=>a.Destination.localeCompare(b.Destination))};
}
function diffPaths(a,b,prefix=''){
 if(JSON.stringify(a)===JSON.stringify(b))return [];
 if(a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b)){
  return [...new Set([...Object.keys(a),...Object.keys(b)])].sort().flatMap(k=>diffPaths(a[k],b[k],prefix?prefix+'.'+k:k));
 }
 return [prefix];
}

test('Docker Compose aplica e preserva a rotacao em recriacao e retorno',
 {skip:process.env.CI_ONLY_DOCKER_FIXTURE!=='1'},()=>{
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'optimus-logging-ci-'));
 const project='ci-logging-'+crypto.randomBytes(6).toString('hex'),file=path.join(dir,'compose.yml');
 const customName=project+'-fixed-backend';
 const run=(...args)=>{const r=spawnSync('docker',args,{encoding:'utf8',timeout:120000});assert.equal(r.status,0,`${args.join(' ')}: ${r.stderr}`);return r.stdout.trim()};
 const compose=(...args)=>run('compose','--project-directory',dir,'-p',project,'-f',file,...args);
 const yaml=(enabled,revision)=>`services:\n  backend:\n    container_name: "${customName}"\n    image: alpine:3.20\n    command: ["sleep", "300"]\n    network_mode: none\n    environment:\n      CI_REV: "${revision}"\n`+(enabled?'    logging:\n      driver: json-file\n      options:\n        max-size: "128m"\n        max-file: "32"\n':'');
 const inspect=()=>{const id=compose('ps','-q','backend');assert.ok(id);return JSON.parse(run('inspect',id))[0]};
 try{
  fs.writeFileSync(file,yaml(false,'base'));compose('up','-d','--no-build');
  compose('up','-d','--no-build','--force-recreate');const old=inspect();
  assert.equal(old.Name,'/'+customName);assert.equal(old.Config.Labels['com.docker.compose.replace'],customName);
  fs.writeFileSync(file,yaml(true,'base'));const resolved=JSON.parse(compose('config','--format','json'));
  assert.deepEqual(resolved.services.backend.logging,{driver:'json-file',options:{'max-file':'32','max-size':'128m'}});
  compose('up','-d','--no-build');const next=inspect();assert.notEqual(old.Id,next.Id);
  assert.deepEqual(next.HostConfig.LogConfig,{Type:'json-file',Config:{'max-file':'32','max-size':'128m'}});
  const predicted=structuredClone(old);predicted.HostConfig.LogConfig=structuredClone(next.HostConfig.LogConfig);
  console.log('CAMINHOS_DIVERGENTES',JSON.stringify(diffPaths(protectedShape(predicted),protectedShape(next))));
  assert.equal(gates.protectedApp(predicted,true),gates.protectedApp(next,true),'Docker alterou outro campo protegido');
  compose('up','-d','--no-build','--force-recreate');const rollback=inspect();
  assert.notEqual(next.Id,rollback.Id);assert.deepEqual(rollback.HostConfig.LogConfig,next.HostConfig.LogConfig);
  assert.equal(gates.protectedApp(predicted,true),gates.protectedApp(rollback,true),'retorno alterou outro campo protegido');
 }finally{
  try{compose('down','--remove-orphans')}finally{fs.rmSync(dir,{recursive:true,force:true})}
 }
});
