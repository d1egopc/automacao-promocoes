const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');

test('Docker Compose aplica e preserva a rotacao em recriacao e retorno',
 {skip:process.env.CI_ONLY_DOCKER_FIXTURE!=='1'},()=>{
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'optimus-logging-ci-'));
 const project='ci-logging-'+crypto.randomBytes(6).toString('hex'),file=path.join(dir,'compose.yml');
 const run=(...args)=>{const r=spawnSync('docker',args,{encoding:'utf8',timeout:120000});assert.equal(r.status,0,`${args.join(' ')}: ${r.stderr}`);return r.stdout.trim()};
 const compose=(...args)=>run('compose','--project-directory',dir,'-p',project,'-f',file,...args);
 const yaml=(enabled,revision)=>`services:\n  backend:\n    image: alpine:3.20\n    command: ["sleep", "300"]\n    network_mode: none\n    environment:\n      CI_REV: "${revision}"\n`+(enabled?'    logging:\n      driver: json-file\n      options:\n        max-size: "128m"\n        max-file: "32"\n':'');
 const inspect=()=>{const id=compose('ps','-q','backend');assert.ok(id);return JSON.parse(run('inspect',id))[0]};
 try{
  fs.writeFileSync(file,yaml(false,'base'));compose('up','-d','--no-build');const old=inspect();
  fs.writeFileSync(file,yaml(true,'candidate'));const resolved=JSON.parse(compose('config','--format','json'));
  assert.deepEqual(resolved.services.backend.logging,{driver:'json-file',options:{'max-file':'32','max-size':'128m'}});
  compose('up','-d','--no-build');const next=inspect();assert.notEqual(old.Id,next.Id);
  assert.deepEqual(next.HostConfig.LogConfig,{Type:'json-file',Config:{'max-file':'32','max-size':'128m'}});
  fs.writeFileSync(file,yaml(true,'rollback'));compose('up','-d','--no-build');const rollback=inspect();
  assert.notEqual(next.Id,rollback.Id);assert.deepEqual(rollback.HostConfig.LogConfig,next.HostConfig.LogConfig);
 }finally{
  try{compose('down','--remove-orphans')}finally{fs.rmSync(dir,{recursive:true,force:true})}
 }
});
