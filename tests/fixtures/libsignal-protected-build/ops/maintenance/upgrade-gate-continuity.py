#!/usr/bin/python3
"""One-time focal upgrade of the existing gate extension; no service changes."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
BASE = Path('/opt/optimus-maintenance')
ETC = Path('/etc/optimus-maintenance')
VAR = Path('/var/lib/optimus-maintenance')
GATE_ROOT = Path('/root/optimus-universal-gates-g47-c84e1a5')
spec = importlib.util.spec_from_file_location('existing_gate_installer', GATE_ROOT/'ops/maintenance/install-universal-gates.py')
existing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(existing)
require, trusted, atomic, sha = existing.require, existing.trusted, existing.atomic, existing.sha
FILES = {'ops/maintenance/deployment.cjs'}
EXTERNAL_TARGETS = {
 'submitter': (Path('/usr/local/sbin/optimus-release-submit'), 'optimus-release-submit.cjs'),
 'guardian': (Path('/usr/local/lib/optimus-release-builder/scripts/guardian-v1.cjs'), 'ci-builder/scripts/guardian-v1.cjs'),
 'builder': (Path('/usr/local/lib/optimus-release-builder/scripts/deploy-backend-vps-manual.sh'), 'ci-builder/scripts/deploy-backend-vps-manual.sh'),
 'signer': (Path('/usr/local/lib/optimus-release-builder/scripts/maintenance-ci-sign.cjs'), 'ci-builder/scripts/maintenance-ci-sign.cjs'),
 'ciPolicy': (Path('/etc/optimus-maintenance/ci-signing-policy.json'), 'ci-signing-policy.json')
}
PROFILE_HASH = '7a3298ec217ef464c3b8eaa30f74f9936f1a052e3531bb84859d0de6c260f624'

def read_state(baseline=None):
    if baseline and baseline.get('kind') == 'observed-image-reconciliation':
        code = r'''
const fs=require('node:fs'),cp=require('node:child_process');
const root=process.argv[1],expected=JSON.parse(process.argv[2]),cfg=JSON.parse(fs.readFileSync('/etc/optimus-maintenance/deploy.json'));
const current=JSON.parse(fs.readFileSync('/var/lib/optimus-maintenance/current.json'));
if(current.generation!==expected.generation||current.target!==expected.recordedImage)throw Error('authority_changed');
const app=JSON.parse(cp.execFileSync('/usr/bin/docker',['inspect',cfg.host.backend,'--format','{{json .}}'],{encoding:'utf8',timeout:15000}));
if(app.Image!==expected.image)throw Error('observed_image_changed');
const ref=expected.image;
const host=require(root+'/ops/maintenance/docker-host.cjs').createDockerHost(cfg.host);
const observation=require(root+'/ops/maintenance/gate-image-continuity.cjs').createImageContinuity({config:cfg,baseHost:host}).observe(current,{digest:expected.image,imageId:expected.image,ref},{integrityOnly:true});
console.log(JSON.stringify({ok:true,readOnly:true,productionWrites:false,image:expected.image,generation:current.generation,epoch:current.epoch,phase:current.phase,gates:observation.before.flags,envFile:observation.before.envFile}));
'''
        result=json.loads(subprocess.check_output(['/usr/local/bin/node','-e',code,str(BASE),json.dumps(baseline)],timeout=120))
        require(result['ok'] and result['readOnly'] and not result['productionWrites'] and result['phase']=='open' and result['epoch']=='2026-10-11T15:46:51.460Z','observed_authority_not_verified')
        return result
    baseline = baseline or {"generation":49,"image":"sha256:7f00f2de8e7ad3a02df0fd43f624ed6771a4179f8ecc4eaf156f350caef52da5"}
    tool = GATE_ROOT/'ops/maintenance/gate-tools.cjs'
    result = json.loads(subprocess.check_output(['/usr/local/bin/node', str(tool), 'read'], timeout=120))
    require(result['ok'] and result['readOnly'] and not result['productionWrites'], 'gate_read_failed')
    require(result['generation'] == baseline['generation'] and result['phase'] == 'open', 'generation_changed')
    require(result['image'] == baseline['image'], 'image_changed')
    require(result['epoch'] == '2026-10-11T15:46:51.460Z', 'epoch_changed')
    require(result['gates'] == {'UNIVERSAL_PRESSURE_MODE':'active', 'SOLENOID_UNIVERSAL_MODE':'active', 'DEMAND_SCHEDULER_UNIVERSAL_MODE':None}, 'gates_changed')
    require(result['originAuto'] == {'radar':True, 'teleradar':False}, 'origin_auto_changed')
    return result

def install(pin, apply=False):
    require(os.geteuid() == 0, 'root_required')
    trusted(ROOT)
    raw = (ROOT/'compatibility-plan.json').read_bytes()
    require(sha(raw) == pin, 'plan_hash_mismatch')
    plan = json.loads(raw)
    require(plan.get('scope') == 'libsignal-closed-build-profile', 'upgrade_scope_invalid')
    selected_files = FILES
    require(set(plan['files']) == selected_files, 'upgrade_scope_invalid')
    baseline = plan.get('baseline')
    if plan.get('scope') == 'auto-clean-signed-configuration':
        require(isinstance(baseline, dict) and baseline.get('generation') == 52 and
                baseline.get('image') == 'sha256:0d14ad8247bd4619564c7edce3bc300dd8614568499c8d64f4c77263d719818a',
                'auto_clean_baseline_invalid')
    read_current = (lambda: read_state(baseline)) if baseline else read_state
    cfg = json.loads((ETC/'deploy.json').read_bytes())
    with open(Path(cfg['host']['directory'])/'backend-release.lock', 'r+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        marker_path = ETC/'universal-gates-install.json'
        trusted(marker_path)
        marker = json.loads(marker_path.read_bytes())
        gate_manifest_path = GATE_ROOT/'gate-package.json'
        gate_raw = gate_manifest_path.read_bytes()
        require(sha(gate_raw) == marker['manifestSha256'], 'existing_gate_manifest_changed')
        gate_manifest = json.loads(gate_raw)
        for rel, digest in gate_manifest['files'].items():
            trusted(GATE_ROOT/rel)
            require(sha((GATE_ROOT/rel).read_bytes()) == digest, 'root_package_changed')
        targets = {}
        for rel, pins in plan['files'].items():
            source = ROOT/rel
            trusted(source)
            require(sha(source.read_bytes()) == pins['after'], 'candidate_pin_invalid')
            destinations = [GATE_ROOT/rel]
            if not rel.endswith('gate-tools.cjs'):
                destinations.append(BASE/rel)
            for dest in destinations:
                if pins['before'] is None:
                    require(not dest.exists(), 'new_module_already_exists')
                else:
                    trusted(dest)
                    require(sha(dest.read_bytes()) == pins['before'], 'installed_baseline_changed')
                targets[dest] = source.read_bytes()
        require(set(plan.get('externalFiles', {})) == set(EXTERNAL_TARGETS), 'external_upgrade_scope_invalid')
        for name, (dest, rel) in EXTERNAL_TARGETS.items():
            pins = plan['externalFiles'][name]
            source = ROOT/rel
            trusted(source); trusted(dest)
            require(sha(source.read_bytes()) == pins['after'] and sha(dest.read_bytes()) == pins['before'], 'external_pin_changed_'+name)
            targets[dest] = source.read_bytes()
        old_policy = json.loads(EXTERNAL_TARGETS['ciPolicy'][0].read_bytes())
        new_policy = json.loads((ROOT/'ci-signing-policy.json').read_bytes())
        require('libsignalLogAggregation' not in old_policy and
                {k:v for k,v in new_policy.items() if k != 'libsignalLogAggregation'} == old_policy, 'ci_policy_scope_changed')
        require(sha(json.dumps(new_policy['libsignalLogAggregation'], separators=(',', ':')).encode()) == PROFILE_HASH, 'closed_profile_changed')
        for rel in ['optimus-release-submit.cjs', 'ci-builder/scripts/guardian-v1.cjs', 'ci-builder/scripts/maintenance-ci-sign.cjs', 'ops/maintenance/deployment.cjs']:
            subprocess.run(['/usr/local/bin/node', '--check', str(ROOT/rel)], check=True, capture_output=True, timeout=30)
        subprocess.run(['/usr/bin/bash', '-n', str(ROOT/'ci-builder/scripts/deploy-backend-vps-manual.sh')], check=True, capture_output=True, timeout=30)
        before = read_current()
        protected = existing.protected_files(cfg) + [Path(before['envFile'])]
        protected_before = existing.snapshot(protected)
        current = json.loads((VAR/'current.json').read_bytes())
        require((current.get('kind') == 'universal-gates' or current.get('gateContinuation')) and current.get('gateRoot'), 'original_root_missing')
        # Do not rewrite original approvals, gate snapshots, .env, current, policy or keys.
        for name in ['snapshot.json','original.env','next.env']:
            protected.append(VAR/('gates-'+current['gateRoot']['operationId'])/name)
        protected.append(ETC/'releases'/(current['gateRoot']['requestId']+'.gates.json'))
        if current.get('gateContinuation'):
            ref = current['gateContinuation']['operationId']
            require(isinstance(ref, str) and len(ref) == 36 and all(c in '0123456789abcdef-' for c in ref), 'invalid_continuation_reference')
            protected.append(VAR/('gates-'+current['gateRoot']['operationId'])/('image-'+ref+'.json'))
        protected_before = existing.snapshot(protected)
        manifest_path = BASE/'ops/maintenance/bootstrap/payload-manifest.json'
        state_path = VAR/'bootstrap-v1.json'
        manifest = json.loads(manifest_path.read_bytes())
        state = json.loads(state_path.read_bytes())
        require(sha(manifest_path.read_bytes()) == state['payloadManifestSha256'], 'bootstrap_manifest_pin_changed')
        expected = {x['path']:x['sha256'] for x in manifest['files']}
        actual = {}
        for p in BASE.rglob('*'):
            require(not p.is_symlink(), 'installed_symlink_denied')
            if p.is_file() and p != manifest_path:
                actual[p.relative_to(BASE).as_posix()] = sha(p.read_bytes())
        # Account only for the already homologated gate extension when its first
        # installer did not add those pins to the older bootstrap manifest.
        for rel in set(actual) | set(expected):
            if actual.get(rel) != expected.get(rel):
                require(rel in gate_manifest['installFiles'] and actual.get(rel) == gate_manifest['installFiles'][rel], 'unrelated_installed_drift')
        for rel in selected_files:
            gate_manifest['files'][rel] = plan['files'][rel]['after']
            if not rel.endswith('gate-tools.cjs'):
                gate_manifest['installFiles'][rel] = plan['files'][rel]['after']
                actual[rel] = plan['files'][rel]['after']
        gate_manifest['continuityOverlay'] = {'sourceSha':plan['sourceSha'], 'planSha256':pin}
        new_gate_raw = json.dumps(gate_manifest, sort_keys=True, indent=2).encode()+b'\n'
        marker['manifestSha256'] = sha(new_gate_raw)
        marker['files'] = gate_manifest['installFiles']
        manifest['files'] = [{'path':rel, 'sha256':digest} for rel,digest in sorted(actual.items())]
        new_manifest = json.dumps(manifest, sort_keys=True, indent=2).encode()+b'\n'
        state['payloadManifestSha256'] = sha(new_manifest)
        state['gateContinuitySourceSha'] = plan['sourceSha']
        targets.update({gate_manifest_path:new_gate_raw, marker_path:json.dumps(marker).encode(),
                        manifest_path:new_manifest, state_path:json.dumps(state).encode()})
        if not apply:
            return {'ok':True,'action':'GATE_CONTINUITY_UPGRADE_PREFLIGHT','productionWrites':False,'generation':before.get('generation',49),'managedFiles':len(targets),'gatesUnchanged':True}
        # Only small control-file rollback copies; no images or data are backed up.
        backup = VAR/('gate-continuity-backup-'+time.strftime('%Y%m%dT%H%M%SZ'))
        backup.mkdir(mode=0o700)
        originals = {}
        for i,p in enumerate(targets):
            originals[p] = (p.read_bytes(),p.stat().st_mode & 0o777) if p.exists() else None
            if originals[p]:
                atomic(backup/str(i), originals[p][0], 0o600)
        atomic(backup/'paths.json', json.dumps({str(p):i for i,p in enumerate(targets)}).encode(), 0o600)
        try:
            for p,data in targets.items():
                atomic(p,data, originals[p][1] if originals[p] else 0o644)
            require(existing.snapshot(protected) == protected_before, 'protected_state_changed')
            after = read_current()
            require(after == before, 'runtime_status_changed')
        except BaseException:
            for p,old in reversed(list(originals.items())):
                if old:
                    atomic(p,*old)
                elif p.exists():
                    p.unlink()
            require(existing.snapshot(protected) == protected_before, 'protected_state_changed_during_restore')
            raise
        subprocess.run(['/usr/bin/logger','--tag','optimus-maintenance-v1','--',json.dumps({'action':'gate_continuity_upgraded','sourceSha':plan['sourceSha'],'generation':before.get('generation',49),'backup':str(backup)})],check=True)
        return {'ok':True,'action':'GATE_CONTINUITY_UPGRADED','backupControlFilesOnly':str(backup),'generation':before.get('generation',49),'imageUnchanged':True,'gatesUnchanged':True,'epochUnchanged':True,'essentialPolicyUnchanged':True,'closedBuildProfileInstalled':True}

if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--plan-sha256',required=True)
    parser.add_argument('--apply',action='store_true')
    args=parser.parse_args()
    try:
        print(json.dumps(install(args.plan_sha256,args.apply),separators=(',',':')))
    except Exception as error:
        print(json.dumps({'ok':False,'action':'GATE_CONTINUITY_UPGRADE_STOP','reason':str(error) if isinstance(error,(AssertionError,RuntimeError)) else 'upgrade_failed_check_state'}))
        raise SystemExit(1)
