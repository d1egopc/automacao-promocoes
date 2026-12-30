import argparse, fcntl, hashlib, json, os, signal, stat, subprocess, tempfile
from pathlib import Path

ROOT=Path(__file__).resolve().parent
VAR=Path('/var/lib/optimus-maintenance')
TARGETS={'builder.sh':Path('/usr/local/lib/optimus-release-builder/scripts/deploy-backend-vps-manual.sh'),
         'submitter.cjs':Path('/usr/local/sbin/optimus-release-submit')}
LOCK=Path('/opt/optimus/infra/backend-release.lock')
def need(v,r):
    if not v: raise RuntimeError(r)
def sha(b): return hashlib.sha256(b).hexdigest()
def read(p):
    p=Path(p)
    for d in [p.parent,*p.parent.parents]:
        s=d.lstat();need(stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'untrusted_parent')
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:
        s=os.fstat(f.fileno());n=p.lstat()
        need(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==0 and s.st_nlink==1 and not s.st_mode&0o022 and s.st_size<=4194304 and (s.st_dev,s.st_ino)==(n.st_dev,n.st_ino),'untrusted_file')
        return f.read(4194305)
def atomic(p,b,mode):
    fd,name=tempfile.mkstemp(prefix='.g99-control-',dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            os.fchmod(f.fileno(),mode);f.write(b);f.flush();os.fsync(f.fileno())
        os.replace(name,p)
        d=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(d)
        finally:os.close(d)
    finally:
        if os.path.exists(name):os.unlink(name)
def command(a):
    r=subprocess.run(a,capture_output=True,timeout=90)
    need(r.returncode==0,'preflight_command_failed:'+Path(a[0]).name)
    return r.stdout
def live(plan):
    a=json.loads(command(['/usr/local/sbin/optimus-release-submit','--root-baseline']))
    need(a=={'baseSha':plan['baseSha'],'baseImage':plan['baseImage']},'baseline_changed')
    result=json.loads(command(['/usr/local/bin/node',str(ROOT/'verify-live.cjs'),str(ROOT/'plan.json')]))
    return result
def unchanged(plan):return {p:sha(read(p)) for p in plan['unchanged']}
def install(plan_hash,apply=False,rollback=None):
    need(os.geteuid()==0,'root_required')
    raw=read(ROOT/'plan.json');need(sha(raw)==plan_hash,'plan_hash_mismatch');p=json.loads(raw)
    need(p['scope']=='g99-diversos-exact-runtime-reconciliation' and p['sourceSha']=='04e79edd82f91f6492ae5a384dcacdec061ddf57','scope_changed')
    for name,h in p['packageFiles'].items():
        need('/' not in name and name in ['install.py','verify-live.cjs','builder.sh','submitter.cjs'],'package_path_denied')
        need(sha(read(ROOT/name))==h,'package_hash_mismatch')
    command(['/usr/bin/bash','-n',str(ROOT/'builder.sh')]);command(['/usr/local/bin/node','--check',str(ROOT/'submitter.cjs')])
    lock=os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(lock);n=LOCK.lstat()
        import pwd
        need(stat.S_ISREG(s.st_mode) and s.st_uid==pwd.getpwnam('optimus').pw_uid and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and (s.st_dev,s.st_ino)==(n.st_dev,n.st_ino),'lock_invalid')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        observed=live(p);fixed=unchanged(p)
        current={k:read(v) for k,v in TARGETS.items()}
        modes={k:stat.S_IMODE(v.stat().st_mode) for k,v in TARGETS.items()}
        before={k:p['before'][k] for k in TARGETS};after={k:p['after'][k] for k in TARGETS}
        hashes={k:sha(v) for k,v in current.items()}
        if rollback:
            b=Path(rollback);need(b.is_absolute() and b.parent==VAR and b.name.startswith('g99-runtime-controls-'),'backup_path_denied')
            receipt=json.loads(read(b/'receipt.json'));need(receipt['planSha256']==plan_hash,'rollback_plan_mismatch')
            need(all(hashes[k] in (before[k],after[k]) for k in TARGETS),'rollback_control_changed')
            original={k:read(b/(k+'.before')) for k in TARGETS}
            need({k:sha(v) for k,v in original.items()}==before,'rollback_backup_invalid')
            for k,t in TARGETS.items():atomic(t,original[k],receipt['modes'][k])
            need({k:sha(read(t)) for k,t in TARGETS.items()}==before,'rollback_readback_failed')
            need(live(p)==observed and unchanged(p)==fixed,'rollback_live_changed')
            return {'ok':True,'action':'G99_CONTROLS_RESTORED','runtimeChanged':False}
        if hashes==after:return {'ok':True,'action':'G99_CONTROLS_ALREADY_INSTALLED','sourceSha':p['sourceSha'],'runtimeChanged':False}
        need(hashes==before,'installed_controls_changed')
        if not apply:return {'ok':True,'action':'G99_CONTROLS_PREFLIGHT','productionWrites':False,'sourceSha':p['sourceSha']}
        backup=Path(tempfile.mkdtemp(prefix='g99-runtime-controls-',dir=VAR))
        for k in TARGETS:atomic(backup/(k+'.before'),current[k],0o600)
        atomic(backup/'receipt.json',json.dumps({'planSha256':plan_hash,'before':before,'after':after,'modes':modes}).encode(),0o600)
        need(all(read(backup/(k+'.before'))==current[k] for k in TARGETS),'backup_verification_failed')
        print(json.dumps({'action':'CONTROL_BACKUP_VERIFIED','backup':str(backup)}),flush=True)
        need(live(p)==observed and unchanged(p)==fixed,'live_changed_before_write')
        try:
            for k,t in TARGETS.items():
                need(read(t)==current[k],'control_changed_before_write')
                atomic(t,read(ROOT/k),modes[k])
            need({k:sha(read(t)) for k,t in TARGETS.items()}==after,'installed_readback_failed')
            need(live(p)==observed and unchanged(p)==fixed,'live_changed_after_write')
        except BaseException:
            errors=[]
            for k,t in TARGETS.items():
                try:atomic(t,current[k],modes[k]);need(read(t)==current[k],'restore_readback')
                except BaseException as e:errors.append(type(e).__name__+':'+k)
            print(json.dumps({'action':'G99_CONTROL_RESTORE','ok':not errors,'backup':str(backup),'errors':errors}),flush=True)
            need(not errors,'automatic_restore_failed_keep_backup');raise
        return {'ok':True,'action':'G99_CONTROLS_INSTALLED','backup':str(backup),'managedFiles':2,'sourceSha':p['sourceSha'],'runtimeChanged':False,'published':False,'hashes':after}
    finally:os.close(lock)
def interrupted(signum,frame):raise RuntimeError('installation_interrupted')
if __name__=='__main__':
    signal.signal(signal.SIGTERM,interrupted);signal.signal(signal.SIGINT,interrupted)
    a=argparse.ArgumentParser();a.add_argument('--plan-sha256',required=True);g=a.add_mutually_exclusive_group();g.add_argument('--apply',action='store_true');g.add_argument('--rollback');v=a.parse_args()
    try:print(json.dumps(install(v.plan_sha256,v.apply,v.rollback)))
    except Exception as e:print(json.dumps({'ok':False,'action':'G99_CONTROLS_STOP','reason':str(e) if isinstance(e,RuntimeError) else type(e).__name__}));raise SystemExit(1)
