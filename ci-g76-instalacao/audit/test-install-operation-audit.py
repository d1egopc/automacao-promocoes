import importlib.util,json,os,stat,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
P=Path(__file__).resolve().parent/'install-operation-audit.py';spec=importlib.util.spec_from_file_location('audit_upgrade',P);u=importlib.util.module_from_spec(spec);spec.loader.exec_module(u)
class InstallTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);r=Path(self.temp.name)
  for k,rel in [('BASE','base'),('ETC','etc'),('VAR','var'),('P','pkg')]:
   p=r/rel;p.mkdir();self.enterContext(patch.object(u,k,p))
  pairs={'LOCK':r/'infra/backend-release.lock','MANIFEST':u.BASE/'ops/maintenance/bootstrap/payload-manifest.json','BOOT':u.VAR/'bootstrap-v1.json','PROFILE':u.ETC/'audit/optimus-audit.json','POLICY':u.ETC/'audit-host.json','CURRENT':u.VAR/'current.json'}
  for k,p in pairs.items():p.parent.mkdir(parents=True,exist_ok=True);self.enterContext(patch.object(u,k,p))
  u.LOCK.write_bytes(b'');os.chmod(u.LOCK,0o600)
  def put(p,data):p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data);os.chmod(p,0o600)
  files={}
  for n in ['audit-host.cjs','audit-v2.cjs']:
   old=('old-'+n).encode();new=('new-'+n).encode();put(u.BASE/'ops/maintenance'/n,old);put(u.P/n,new);files[n]=(u.H(old),u.H(new))
  self.enterContext(patch.object(u,'FILES',files));self.enterContext(patch.object(u,'trusted',lambda p:None));self.enterContext(patch.object(u.os,'geteuid',return_value=0));self.enterContext(patch.object(u.pwd,'getpwnam',return_value=type('P',(),{'pw_uid':os.getuid()})()));self.enterContext(patch.object(u.subprocess,'run',return_value=type('R',(),{'returncode':0})()))
  raw=json.dumps({'files':[{'path':'ops/maintenance/'+n,'sha256':pair[0]} for n,pair in files.items()]}).encode();put(u.MANIFEST,raw)
  put(u.BOOT,json.dumps({'payloadManifestSha256':u.H(raw)}).encode());put(u.PROFILE,json.dumps({'principal':'optimus-audit','platformRead':True,'hostRead':True,'secret':'not-output'}).encode());put(u.POLICY,json.dumps({'enabled':True,'containers':['optimus-backend']}).encode());put(u.CURRENT,json.dumps({'phase':'open','generation':76,'target':u.IMG}).encode())
 def snapshot(self):return {str(p):p.read_bytes() for root in [u.BASE,u.ETC,u.VAR] for p in root.rglob('*') if p.is_file()}
 def test_preflight_no_writes(self):
  before=self.snapshot();self.assertTrue(u.install()['ok']);self.assertEqual(before,self.snapshot())
 def test_only_scoped_flag_and_manifest(self):
  self.assertTrue(u.install(True)['ok']);p=json.loads(u.PROFILE.read_bytes());q=json.loads(u.POLICY.read_bytes());self.assertTrue(p.pop('operationRead'));self.assertEqual(p['secret'],'not-output');self.assertTrue(q.pop('operationRead'));self.assertEqual(q['containers'],['optimus-backend']);self.assertEqual(json.loads(u.BOOT.read_bytes())['payloadManifestSha256'],u.H(u.MANIFEST.read_bytes()))
 def test_changed_source_denied_before_writes(self):
  (u.BASE/'ops/maintenance/audit-v2.cjs').write_bytes(b'drift');before=self.snapshot()
  with self.assertRaisesRegex(RuntimeError,'hash_divergiu'):u.install(True)
  self.assertEqual(before,self.snapshot())
 def test_failure_restores_all_changed_files(self):
  before=self.snapshot();real=u.replace;n=0
  def failing(*args):
   nonlocal n;n+=1
   if n==3:raise RuntimeError('injected')
   return real(*args)
  with patch.object(u,'replace',side_effect=failing):
   with self.assertRaisesRegex(RuntimeError,'injected'):u.install(True)
  for p,data in before.items():self.assertEqual(Path(p).read_bytes(),data)
if __name__=='__main__':unittest.main()
