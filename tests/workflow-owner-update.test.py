import unittest, tempfile, json, pathlib, types, os
from unittest.mock import patch
SOURCE=pathlib.Path(__file__).resolve().parent/'fixtures/libsignal-build-only-owner/APPLY.py'
class OwnerWorkflowTests(unittest.TestCase):
 def fixture(self):
  tmp=tempfile.TemporaryDirectory(prefix='workflow-control-fixture-');self.addCleanup(tmp.cleanup);r=pathlib.Path(tmp.name)
  u=types.ModuleType('owner');u.__file__=str(SOURCE);exec(compile(SOURCE.read_text().rsplit('\ntry:main()',1)[0],str(SOURCE),'exec'),u.__dict__)
  u.P=r/'package';u.P.mkdir();u.HELPER=r/'workflow.yml';u.LOCK=r/'lock';u.LOCK.write_bytes(b'');u.STORE=r/'store';u.STORE.mkdir()
  old=b'old-workflow';new=b'# BEGIN closed libsignal build-only publication guard\npublication=NOT_EXECUTED\noptimus-release-submit "$release_id" <'
  u.HELPER.write_bytes(old);u.HELPER.chmod(0o640);(u.P/'deploy-backend-vps.yml').write_bytes(new)
  m={'helperBefore':u.H(old),'helperAfter':u.H(new),'baseSha':'fixture','baseImage':'image','runId':'1','candidateSha':'candidate'}
  (u.P/'manifest.json').write_text(json.dumps(m));u.trusted=lambda p:pathlib.Path(p).read_bytes()
  for obj,name,value in [(u.os,'geteuid',lambda:0),(u,'baseline',lambda:{'baseSha':'fixture','baseImage':'image'})]:
   p=patch.object(obj,name,value,create=True);p.start();self.addCleanup(p.stop)
  p=patch.object(u,'state',return_value={'phase':'open','image':'image','generation':67,'epoch':'fixture','gates':{'UNIVERSAL_PRESSURE_MODE':'active','SOLENOID_UNIVERSAL_MODE':'active'}});state=p.start();self.addCleanup(p.stop)
  return u,r,old,new,state
 def test_apply_only_changes_workflow_and_preserves_permissions(self):
  u,r,old,new,_=self.fixture();u.main();self.assertEqual(u.HELPER.read_bytes(),new);self.assertEqual(u.HELPER.stat().st_mode&0o777,0o640);self.assertEqual(len(list(u.STORE.iterdir())),1)
 def test_failure_restores_exact_bytes_and_original_mode(self):
  u,r,old,new,state=self.fixture();state.side_effect=[state.return_value,RuntimeError('fixture-state-change')]
  with self.assertRaisesRegex(RuntimeError,'fixture-state-change'):u.main()
  self.assertEqual(u.HELPER.read_bytes(),old);self.assertEqual(u.HELPER.stat().st_mode&0o777,0o640)
 def test_wrong_installed_hash_stops_without_writes(self):
  u,r,old,new,_=self.fixture();u.HELPER.write_bytes(b'unexpected');before={p:p.read_bytes() for p in r.rglob('*') if p.is_file()}
  with self.assertRaisesRegex(RuntimeError,'installed_helper_changed'):u.main()
  self.assertEqual(before,{p:p.read_bytes() for p in r.rglob('*') if p.is_file()})
if __name__=='__main__':unittest.main()
