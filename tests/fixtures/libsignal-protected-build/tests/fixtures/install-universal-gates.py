#!/usr/bin/python3
"""Focal root installer. No containers, config, identities or policies are changed."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import uuid

BASE = Path('/opt/optimus-maintenance')
ETC = Path('/etc/optimus-maintenance')
STATE = Path('/var/lib/optimus-maintenance')

def require(condition, reason='validation_failed'):
    if not condition:
        raise AssertionError(reason)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def trusted(p):
    for q in (p, *p.parents):
        s = q.lstat()
        require(not q.is_symlink() and s.st_uid == 0 and not s.st_mode & 0o022, 'untrusted_package')

def atomic(p, data, mode=0o644):
    fd, name = tempfile.mkstemp(prefix='.gate-', dir=p.parent)
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
            f.flush()
            os.fchmod(f.fileno(), mode)
            os.fsync(f.fileno())
        os.replace(name, p)
        d = os.open(p.parent, os.O_RDONLY)
        try:
            os.fsync(d)
        finally:
            os.close(d)
    finally:
        if os.path.exists(name):
            os.unlink(name)

def load_package(root, pin):
    trusted(root)
    raw = (root / 'gate-package.json').read_bytes()
    require(sha(raw) == pin, 'manifest_hash_mismatch')
    m = json.loads(raw)
    require(set(m['installFiles']) == {'ops/maintenance/entry.cjs', 'ops/maintenance/broker.cjs', 'ops/maintenance/universal-gates.cjs'}, 'install_scope_invalid')
    for name, digest in m['files'].items():
        require(not Path(name).is_absolute() and '..' not in Path(name).parts)
        p = root / name
        trusted(p)
        require(sha(p.read_bytes()) == digest, 'package_file_mismatch')
    for name, digest in m['installFiles'].items():
        require(m['files'][name] == digest)
    return m

def protected_files(cfg):
    host = Path(cfg['host']['directory'])
    paths = [ETC/'deploy.json', ETC/'release-approval.pub.pem', STATE/'current.json',
             Path('/etc/ssh/sshd_config.d/90-optimus-maintenance-v1.conf'),
             Path('/etc/sudoers.d/90-optimus-maintenance-v1'),
             host/'compose.yml', host/'backend-release.yml']
    for folder in (ETC/'keys', ETC/'authorized_keys', ETC/'ssh'):
        if folder.is_dir():
            paths.extend(p for p in folder.rglob('*') if p.is_file())
    return paths

def snapshot(paths):
    return {str(p): (sha(p.read_bytes()), p.stat().st_uid, p.stat().st_gid, p.stat().st_mode) for p in paths}

def install(root, pin, apply=False, fault=None, read=None):
    m = load_package(root, pin)
    cfg = json.loads((ETC/'deploy.json').read_bytes())
    with open(Path(cfg['host']['directory'])/'backend-release.lock', 'r+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        marker = ETC/'universal-gates-install.json'
        require(not marker.exists(), 'already_installed_stop')
        for name, digest in m['beforeFiles'].items():
            trusted(BASE/name)
            require(sha((BASE/name).read_bytes()) == digest, 'installed_baseline_changed')
        new = BASE/'ops/maintenance/universal-gates.cjs'
        require(not new.exists(), 'unregistered_gate_module')
        status = read() if read else json.loads(subprocess.check_output([
            '/usr/local/bin/node', str(root/'ops/maintenance/gate-tools.cjs'), 'read', '--manifest', pin], timeout=90))
        require(status['ok'] and status['phase'] == 'open' and status['generation'] == 47)
        require(status['image'] == m['image'] and status['epoch'] == m['epoch'])
        require(status['supportedExistingEnvFile'] and all(v in (None, '', 'off') for v in status['gates'].values()))
        guards = protected_files(cfg) + [Path(status['envFile'])]
        before = snapshot(guards)
        if not apply:
            return {'ok': True, 'readOnly': True, 'phase': 'INSTALL_PREFLIGHT_OK', 'productionWrites': False, 'status': status}
        backup = STATE/('universal-gates-install-backup-'+time.strftime('%Y%m%dT%H%M%SZ')+'-'+uuid.uuid4().hex[:8])
        backup.mkdir(mode=0o700)
        originals = {}
        for name in m['installFiles']:
            p = BASE/name
            originals[name] = (p.read_bytes(), p.stat().st_mode & 0o777) if p.exists() else None
            if p.exists():
                atomic(backup/Path(name).name, p.read_bytes(), 0o600)
        atomic(backup/'record.json', json.dumps({'manifestSha256': pin, 'protectedHashes': before}).encode(), 0o600)
        try:
            for index, name in enumerate(['ops/maintenance/universal-gates.cjs', 'ops/maintenance/broker.cjs', 'ops/maintenance/entry.cjs']):
                atomic(BASE/name, (root/name).read_bytes())
                if fault:
                    fault(index)
            require(snapshot(guards) == before, 'protected_file_changed')
            for name, digest in m['installFiles'].items():
                require(sha((BASE/name).read_bytes()) == digest)
            atomic(marker, json.dumps({'manifestSha256': pin, 'files': m['installFiles'], 'backup': str(backup)}).encode(), 0o600)
        except BaseException:
            for name, original in originals.items():
                if original:
                    atomic(BASE/name, *original)
                elif (BASE/name).exists():
                    (BASE/name).unlink()
            if marker.exists():
                marker.unlink()
            require(snapshot(guards) == before, 'protected_file_changed_during_recovery')
            raise
        return {'ok': True, 'phase': 'GATE_EXTENSION_INSTALLED', 'runtimeFiles': 3, 'backup': str(backup), 'imageUnchanged': True, 'gatesUnchanged': True, 'configurationWrites': False}

if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('--manifest', required=True)
    args.add_argument('--apply', action='store_true')
    opt = args.parse_args()
    try:
        require(os.geteuid() == 0, 'root_required')
        result = install(Path(__file__).resolve().parents[2], opt.manifest, opt.apply)
        print(json.dumps(result, separators=(',', ':')))
    except Exception as e:
        print(json.dumps({'ok': False, 'reason': str(e) if isinstance(e, AssertionError) else 'INSTALL_FAILED_STOP', 'productionActivationExecuted': False}))
        raise SystemExit(1)
