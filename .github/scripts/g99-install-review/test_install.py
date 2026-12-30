import importlib.util, json, os, tempfile, unittest, hashlib, pwd
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

SPEC=importlib.util.spec_from_file_location('install',Path(__file__).with_name('install.py'))
m=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(m)
class Tests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.r=Path(self.temp.name);self.pkg=self.r/'package';self.pkg.mkdir();self.var=self.r/'backups';self.var.mkdir()
        self.targets={k:self.r/k for k in ('builder.sh','submitter.cjs')}
        for k,p in self.targets.items():p.write_bytes(('before-'+k).encode());p.chmod(0o755);(self.pkg/k).write_bytes(('after-'+k).encode())
        self.lock=self.r/'lock';self.lock.touch();self.lock.chmod(0o600)
        self.plan={'scope':'g99-diversos-exact-runtime-reconciliation','sourceSha':'04e79edd82f91f6492ae5a384dcacdec061ddf57','baseSha':'base','baseImage':'image','packageFiles':{},'before':{k:m.sha(p.read_bytes()) for k,p in self.targets.items()},'after':{k:m.sha((self.pkg/k).read_bytes()) for k in self.targets},'unchanged':[]}
        (self.pkg/'plan.json').write_text(json.dumps(self.plan));self.h=m.sha((self.pkg/'plan.json').read_bytes())
        self.patches=[patch.object(m,'ROOT',self.pkg),patch.object(m,'VAR',self.var),patch.object(m,'LOCK',self.lock),patch.object(m,'TARGETS',self.targets),patch.object(m,'read',lambda p:Path(p).read_bytes()),patch.object(m,'command',lambda a:b'{}'),patch.object(m,'live',lambda p:{'same':True}),patch.object(m,'unchanged',lambda p:{}),patch.object(os,'geteuid',lambda:0),patch.object(pwd,'getpwnam',lambda x:SimpleNamespace(pw_uid=os.getuid()))]
        for p in self.patches:p.start()
    def tearDown(self):
        for p in reversed(self.patches):p.stop()
        self.temp.cleanup()
    def before(self):self.assertEqual({k:m.sha(p.read_bytes()) for k,p in self.targets.items()},self.plan['before'])
    def test_preflight_no_target_write(self):
        self.assertEqual(m.install(self.h)['action'],'G99_CONTROLS_PREFLIGHT');self.before();self.assertEqual(list(self.var.iterdir()),[])
    def test_exact_two_file_install_and_backup(self):
        r=m.install(self.h,True);self.assertEqual(r['managedFiles'],2);self.assertFalse(r['runtimeChanged']);self.assertFalse(r['published'])
        for k,p in self.targets.items():self.assertEqual(m.sha(p.read_bytes()),self.plan['after'][k]);self.assertEqual(m.sha((Path(r['backup'])/(k+'.before')).read_bytes()),self.plan['before'][k])
    def test_second_target_write_failure_restores_both(self):
        atomic=m.atomic;hit=[False]
        def fail(p,b,mode):
            if p==self.targets['submitter.cjs'] and b.startswith(b'after') and not hit[0]:hit[0]=True;raise RuntimeError('injected_write_failure')
            return atomic(p,b,mode)
        with patch.object(m,'atomic',fail):
            with self.assertRaisesRegex(RuntimeError,'injected_write_failure'):m.install(self.h,True)
        self.before()
    def test_live_drift_after_write_restores_both(self):
        n=[0]
        def live(p):n[0]+=1;return {'generation':1 if n[0]<3 else 2}
        with patch.object(m,'live',live):
            with self.assertRaisesRegex(RuntimeError,'live_changed_after_write'):m.install(self.h,True)
        self.before()
    def test_control_drift_before_write_stops(self):
        self.targets['builder.sh'].write_bytes(b'other')
        with self.assertRaisesRegex(RuntimeError,'installed_controls_changed'):m.install(self.h,True)
        self.assertEqual(list(self.var.iterdir()),[])
    def test_plan_tamper_denied(self):
        with self.assertRaisesRegex(RuntimeError,'plan_hash_mismatch'):m.install('0'*64,True)
        self.before()
    def test_scope_tamper_denied(self):
        p=dict(self.plan,sourceSha='unapproved');(self.pkg/'plan.json').write_text(json.dumps(p))
        with self.assertRaisesRegex(RuntimeError,'scope_changed'):m.install(m.sha((self.pkg/'plan.json').read_bytes()),True)
        self.before()
    def test_explicit_rollback(self):
        r=m.install(self.h,True);x=m.install(self.h,rollback=r['backup']);self.assertEqual(x['action'],'G99_CONTROLS_RESTORED');self.before()
    def test_corrupt_backup_denied(self):
        r=m.install(self.h,True);(Path(r['backup'])/'builder.sh.before').write_bytes(b'corrupt')
        with self.assertRaisesRegex(RuntimeError,'rollback_backup_invalid'):m.install(self.h,rollback=r['backup'])
    def test_duplicate_apply_is_noop(self):
        m.install(self.h,True);self.assertEqual(m.install(self.h,True)['action'],'G99_CONTROLS_ALREADY_INSTALLED');self.assertEqual(len(list(self.var.iterdir())),1)
    def test_installation_interrupted_restores(self):
        atomic=m.atomic;hit=[False]
        def stop(p,b,mode):
            if p==self.targets['submitter.cjs'] and not hit[0]:hit[0]=True;m.interrupted(15,None)
            return atomic(p,b,mode)
        with patch.object(m,'atomic',stop):
            with self.assertRaisesRegex(RuntimeError,'installation_interrupted'):m.install(self.h,True)
        self.before()
    def test_lock_collision_denied(self):
        with self.lock.open('rb') as f:
            m.fcntl.flock(f,m.fcntl.LOCK_EX|m.fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):m.install(self.h,True)
        self.before()
if __name__=='__main__':unittest.main(verbosity=2)
