import contextlib,importlib.util,io,json,os,sys,tempfile,types,unittest
from pathlib import Path
from unittest.mock import patch
sys.modules.setdefault('fcntl',types.SimpleNamespace(flock=lambda *_:None,LOCK_EX=1,LOCK_NB=2))
here=Path(__file__).resolve().parent
code=(here/'APPLY-SUBMIT.py').read_text();code=code[:code.rindex('try:main()')]
m=types.ModuleType('installer');m.__file__=str(here/'APPLY-SUBMIT.py');exec(compile(code,m.__file__,'exec'),m.__dict__)
original_state=m.state
class Tests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.p=Path(self.tmp.name);m.P=self.p;m.HELPER=self.p/'installed';m.LOCK=self.p/'lock';m.STORE=self.p/'store';m.STORE.mkdir();m.LOCK.touch();m.HELPER.write_bytes(b'old');(self.p/'submitter.cjs').write_bytes(b'new')
  mfest={'helperBefore':m.H(b'old'),'helperAfter':m.H(b'new'),'baseSha':'a'*40,'baseImage':'sha256:'+'b'*64,'candidateSha':'c'*40,'runId':'1'}
  (self.p/'manifest.json').write_text(json.dumps(mfest));self.mfest=mfest
  self.before={'phase':'open','generation':73,'image':mfest['baseImage'],'epoch':'fixture','gates':{'UNIVERSAL_PRESSURE_MODE':'active','SOLENOID_UNIVERSAL_MODE':'active'}}
  self.stack=contextlib.ExitStack();self.stack.enter_context(patch.object(m.os,'geteuid',lambda:0,create=True));self.stack.enter_context(patch.object(m.os,'O_NOFOLLOW',0,create=True));self.stack.enter_context(patch.object(m,'trusted',lambda p:(here/'builder-reconciliado.sh').read_bytes() if str(p)=='/usr/local/lib/optimus-release-builder/scripts/deploy-backend-vps-manual.sh' else Path(p).read_bytes()));self.stack.enter_context(patch.object(m,'baseline',lambda:{'baseSha':mfest['baseSha'],'baseImage':mfest['baseImage']}));self.stack.enter_context(patch.object(m,'state',lambda:self.before));self.stack.enter_context(patch.object(m.subprocess,'run',return_value=types.SimpleNamespace(returncode=0)));self.stack.enter_context(patch.object(m,'atomic',lambda p,b,mode:Path(p).write_bytes(b)));self.stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
 def tearDown(self):self.stack.close();self.tmp.cleanup()
 def test_state_pins_g73(self):
  captured=[]
  def capture(args):
   captured.append(args[-1]);return {'ok':True,'readOnly':True}
  with patch.object(m,'run',side_effect=capture):original_state()
  self.assertIn('cur.generation!==74',captured[0])
  self.assertIn('sha256:421c392cc1f43b567cacf50d1b0b9bee221f02e6c2aa226686e680e6913bed86',captured[0])
  self.assertNotIn('cur.generation!==72',captured[0])
 def test_install_pinned(self):m.main();self.assertEqual(m.HELPER.read_bytes(),b'new')
 def test_changed_source_denied(self):
  (self.p/'submitter.cjs').write_bytes(b'bad')
  with self.assertRaisesRegex(RuntimeError,'approved_helper_hash_mismatch'):m.main()
  self.assertEqual(m.HELPER.read_bytes(),b'old')
 def test_changed_installed_denied(self):
  m.HELPER.write_bytes(b'bad')
  with self.assertRaisesRegex(RuntimeError,'installed_helper_changed'):m.main()
 def test_state_failure_restores(self):
  with patch.object(m,'state',side_effect=[self.before,{**self.before,'generation':74}]):
   with self.assertRaisesRegex(RuntimeError,'protected_state_changed'):m.main()
  self.assertEqual(m.HELPER.read_bytes(),b'old')
if __name__=='__main__':unittest.main()
