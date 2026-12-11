import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1]/'ops/maintenance/upgrade-gate-continuity.py'
spec=importlib.util.spec_from_file_location('upgrade', SOURCE)
u=importlib.util.module_from_spec(spec)
code=SOURCE.read_text().replace("GATE_ROOT/'ops/maintenance/install-universal-gates.py'", "ROOT/'tests/fixtures/install-universal-gates.py'");exec(compile(code,str(SOURCE),'exec'),u.__dict__)

class UpgradeTests(unittest.TestCase):
    def fixture(self):
        temp=tempfile.TemporaryDirectory(prefix='maintenance-upgrade-fixture-')
        self.addCleanup(temp.cleanup)
        r=Path(temp.name)
        dirs={name:r/name for name in ['ROOT','BASE','ETC','VAR','GATE_ROOT']}
        for name,p in dirs.items():
            p.mkdir()
            ctx=patch.object(u,name,p)
            ctx.start();self.addCleanup(ctx.stop)
        def write(p,data):
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_bytes(data)
        current={'kind':'universal-gates','gateRoot':{'operationId':'fixture-root','requestId':'fixture-approval'}}
        write(u.VAR/'current.json',json.dumps(current).encode())
        for name in ['snapshot.json','original.env','next.env']:
            write(u.VAR/'gates-fixture-root'/name,b'original-private-fixture')
        write(u.ETC/'releases/fixture-approval.gates.json',b'original-signed-fixture')
        write(u.ETC/'deploy.json',json.dumps({'host':{'directory':str(r)}}).encode())
        write(r/'backend-release.lock',b'')
        files={}
        external={}
        remapped={}
        profile=json.loads((SOURCE.parents[2]/'profile.json').read_bytes())
        for name, (dest, rel) in u.EXTERNAL_TARGETS.items():
            target=r/'external'/name
            old=b'old:'+name.encode();new=b'new:'+name.encode()
            if name=='ciPolicy':
                old=json.dumps({'unchanged':'fixture'}).encode()
                new=json.dumps({'unchanged':'fixture','libsignalLogAggregation':profile}).encode()
            write(target,old);write(u.ROOT/rel,new)
            remapped[name]=(target,rel)
            external[name]={'before':u.sha(old),'after':u.sha(new)}
        ctx=patch.object(u,'EXTERNAL_TARGETS',remapped)
        ctx.start();self.addCleanup(ctx.stop)
        for rel in u.FILES:
            old=b'old:'+rel.encode()
            new=b'new:'+rel.encode()
            write(u.ROOT/rel,new)
            if old is not None:
                write(u.GATE_ROOT/rel,old)
                if not rel.endswith('gate-tools.cjs'):write(u.BASE/rel,old)
            files[rel]={'before':u.sha(old) if old else None,'after':u.sha(new)}
        manifest={'files':[{'path':p.relative_to(u.BASE).as_posix(),'sha256':u.sha(p.read_bytes())} for p in u.BASE.rglob('*') if p.is_file()]}
        raw=json.dumps(manifest).encode()
        write(u.BASE/'ops/maintenance/bootstrap/payload-manifest.json',raw)
        write(u.VAR/'bootstrap-v1.json',json.dumps({'payloadManifestSha256':u.sha(raw)}).encode())
        g={'files':{rel:pins['before'] for rel,pins in files.items() if pins['before']},'installFiles':{rel:pins['before'] for rel,pins in files.items() if pins['before'] and not rel.endswith('gate-tools.cjs')}}
        raw=json.dumps(g).encode()
        write(u.GATE_ROOT/'gate-package.json',raw)
        write(u.ETC/'universal-gates-install.json',json.dumps({'manifestSha256':u.sha(raw),'files':g['installFiles']}).encode())
        raw=json.dumps({'scope':'libsignal-closed-build-profile','files':files,'externalFiles':external,'sourceSha':'1'*40}).encode()
        write(u.ROOT/'compatibility-plan.json',raw)
        ctx=patch.object(u,'trusted',lambda p:None)
        ctx.start();self.addCleanup(ctx.stop)
        ctx=patch.object(u.existing,'protected_files',lambda cfg:[u.VAR/'current.json',u.ETC/'deploy.json'])
        ctx.start();self.addCleanup(ctx.stop)
        ctx=patch.object(u.os,'geteuid',return_value=0,create=True)
        ctx.start();self.addCleanup(ctx.stop)
        before={'envFile':str(r/'fixture.env')}
        write(r/'fixture.env',b'UNIVERSAL_PRESSURE_MODE=active\nfixture')
        ctx=patch.object(u,'read_state',return_value=before)
        mock_read=ctx.start();self.addCleanup(ctx.stop)
        ctx=patch.object(u.subprocess,'run')
        ctx.start();self.addCleanup(ctx.stop)
        return r,u.sha(raw),mock_read

    def test_preflight_writes_nothing(self):
        r,pin,_=self.fixture()
        before={str(p):p.read_bytes() for p in r.rglob('*') if p.is_file()}
        self.assertTrue(u.install(pin)['ok'])
        self.assertEqual(before,{str(p):p.read_bytes() for p in r.rglob('*') if p.is_file()})

    def test_apply_preserves_epoch_gates_snapshot_and_updates_pins(self):
        r,pin,_=self.fixture()
        protected={p:p.read_bytes() for p in [u.VAR/'current.json',u.ETC/'deploy.json',r/'fixture.env',u.VAR/'gates-fixture-root/original.env']}
        result=u.install(pin,True)
        self.assertEqual(result['action'],'GATE_CONTINUITY_UPGRADED')
        for p,b in protected.items():self.assertEqual(p.read_bytes(),b)
        state=json.loads((u.VAR/'bootstrap-v1.json').read_bytes())
        self.assertEqual(state['payloadManifestSha256'],u.sha((u.BASE/'ops/maintenance/bootstrap/payload-manifest.json').read_bytes()))

    def test_failure_restores_control_files_and_pins(self):
        r,pin,read=self.fixture()
        old={p:p.read_bytes() for d in [u.BASE,u.GATE_ROOT,u.ETC,r/'external'] for p in d.rglob('*') if p.is_file()}
        read.side_effect=[{'envFile':str(r/'fixture.env')},AssertionError('fixture-health-failed')]
        with self.assertRaisesRegex(AssertionError,'fixture-health-failed'):u.install(pin,True)
        for p,b in old.items():self.assertEqual(p.read_bytes(),b)
        self.assertEqual((u.BASE/'ops/maintenance/deployment.cjs').read_bytes(),b'old:ops/maintenance/deployment.cjs')

if __name__=='__main__':unittest.main()
