#!/usr/bin/env python3
"""Apply the owner's exact one-release test approval to the existing broker."""
import os,stat,pathlib,json,hashlib,subprocess,tempfile,fcntl,sys
P=pathlib.Path(__file__).resolve().parent
H=lambda b:hashlib.sha256(b).hexdigest()
HELPER=pathlib.Path('/usr/local/lib/optimus-release-builder/.github/workflows/deploy-backend-vps.yml')
LOCK=pathlib.Path('/opt/optimus/infra/backend-release.lock')
STORE=pathlib.Path('/var/lib/optimus-maintenance')
def require(ok,reason):
 if not ok:raise RuntimeError(reason)
def trusted(p):
 p=pathlib.Path(p)
 for item in [*reversed(p.parents),p]:
  s=item.lstat();require(not stat.S_ISLNK(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'untrusted_control_path')
 require(p.is_file(),'control_not_file')
 return p.read_bytes()
def run(args):
 r=subprocess.run(args,capture_output=True,text=True,timeout=30)
 require(r.returncode==0,'control_read_failed')
 return json.loads(r.stdout)
def baseline():return run(['/usr/local/sbin/optimus-release-submit','--root-baseline'])
def state():
 code=r'''const fs=require('node:fs');const b='/opt/optimus-maintenance/ops/maintenance/',cfg=JSON.parse(fs.readFileSync('/etc/optimus-maintenance/deploy.json')),cur=JSON.parse(fs.readFileSync('/var/lib/optimus-maintenance/current.json'));const image='sha256:2358b30d9b123dcc1c7ffd628a316bdc52f55f06eb89aafedf5b0ec17ed3df6a';if(cur.generation!==67||cur.target!==image||cur.phase!=='open'||cur.epoch!=='2026-10-11T15:46:51.460Z')throw Error('authority_changed');const host=require(b+'docker-host.cjs').createDockerHost(cfg.host),obs=require(b+'gate-image-continuity.cjs').createImageContinuity({config:cfg,baseHost:host}).observe(cur,{digest:image,imageId:image,ref:image},{integrityOnly:true});console.log(JSON.stringify({ok:true,readOnly:true,generation:cur.generation,image,epoch:cur.epoch,phase:cur.phase,gates:obs.before.flags}));'''
 v=run(['/usr/local/bin/node','-e',code])
 require(v.get('ok') is True and v.get('readOnly') is True,'gate_read_failed')
 return {k:v.get(k) for k in ['generation','image','epoch','phase','gates']}
def atomic(p,data,mode):
 fd,tmp=tempfile.mkstemp(prefix='.'+p.name+'.',dir=p.parent)
 try:
  os.fchmod(fd,mode)
  with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
  os.replace(tmp,p)
  d=os.open(p.parent,os.O_DIRECTORY)
  try:os.fsync(d)
  finally:os.close(d)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
def main():
 require(os.geteuid()==0,'root_required')
 m=json.loads(trusted(P/'manifest.json'));new=trusted(P/'deploy-backend-vps.yml')
 require(H(new)==m['helperAfter'],'approved_helper_hash_mismatch')
 old=trusted(HELPER)
 if H(old)==m['helperAfter']:
  print(json.dumps({'ok':True,'action':'CLOSED_BUILD_WORKFLOW_ALREADY_APPLIED','productionDeployExecuted':False,'closedProfileBuildOnly':True}));return
 require(H(old)==m['helperBefore'],'installed_helper_changed')
 require(b'# BEGIN closed libsignal build-only publication guard' in new and
         new.index(b'publication=NOT_EXECUTED') < new.index(b'optimus-release-submit \"$release_id\" <'), 'build_only_guard_missing')
 fd=os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW)
 try:
  fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
  require(baseline()=={'baseSha':m['baseSha'],'baseImage':m['baseImage']},'live_baseline_changed')
  before=state();require(before['phase']=='open' and before['image']==m['baseImage'],'live_release_changed')
  require(before['gates'].get('UNIVERSAL_PRESSURE_MODE')=='active' and before['gates'].get('SOLENOID_UNIVERSAL_MODE')=='active','protected_gates_changed')
  require(trusted(HELPER)==old,'helper_changed_during_preflight')
  backup=pathlib.Path(tempfile.mkdtemp(prefix='closed-build-workflow-',dir=STORE));os.chmod(backup,0o700)
  atomic(backup/'workflow-before.yml',old,0o600)
  atomic(backup/'owner-approval.json',json.dumps(m,indent=2).encode()+b'\n',0o600)
  original_mode=stat.S_IMODE(HELPER.stat().st_mode)
  try:
   atomic(HELPER,new,original_mode)
   require(state()==before,'protected_state_changed')
   require(baseline()=={'baseSha':m['baseSha'],'baseImage':m['baseImage']},'baseline_changed')
  except BaseException:
   atomic(HELPER,old,original_mode);raise
  print(json.dumps({'ok':True,'action':'CLOSED_BUILD_WORKFLOW_UPDATED','runId':m['runId'],'candidateSha':m['candidateSha'],'generation':before['generation'],'gatesUnchanged':True,'epochUnchanged':True,'imageUnchanged':True,'policyChanged':False,'permissionsChanged':False,'rollbackControl':str(backup),'productionDeployExecuted':False,'closedProfileBuildOnly':True}))
 finally:os.close(fd)
try:main()
except Exception as e:
 print(json.dumps({'ok':False,'action':'CLOSED_BUILD_WORKFLOW_STOP','reason':str(e) if isinstance(e,RuntimeError) else type(e).__name__}),file=sys.stderr);sys.exit(1)
