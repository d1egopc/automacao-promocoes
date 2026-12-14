#!/usr/bin/env python3
"""Transição restrita do sanitizador do Audit existente, sem mudança de grants."""
import argparse, datetime, fcntl, hashlib, json, os, pwd, stat, subprocess, tempfile
from pathlib import Path

BASE=Path('/opt/optimus-maintenance')
TARGET=BASE/'ops/maintenance/audit-host.cjs'
MANIFEST=BASE/'ops/maintenance/bootstrap/payload-manifest.json'
LOCK=Path('/opt/optimus/infra/backend-release.lock')
CURRENT=Path('/var/lib/optimus-maintenance/current.json')
BOOTSTATE=Path('/var/lib/optimus-maintenance/bootstrap-v1.json')
BACKUPS=Path('/var/lib/optimus-maintenance')
SOURCE=Path(__file__).resolve().parent/'audit-host.cjs'
OLD='6501b43031ef05bd598bde37946dd5f63502eba4c42a7d0957840f533873ad8d'
NEW='dd47a4707a713902739b08077db235d4ad8fda849e75874d2956f3e12aff6767'
def require(x,why):
    if not x: raise RuntimeError(why)
def digest(b): return hashlib.sha256(b).hexdigest()
def trusted(p):
    for x in [p,*p.parents]:
        s=x.lstat()
        require(not stat.S_ISLNK(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'caminho_nao_confiavel')
def replace(p,data,mode,uid,gid):
    fd,tmp=tempfile.mkstemp(prefix='.audit-',dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(data);f.flush();os.fsync(f.fileno())
        os.chown(tmp,uid,gid);os.chmod(tmp,mode);os.replace(tmp,p)
        d=os.open(p.parent,os.O_DIRECTORY)
        try: os.fsync(d)
        finally: os.close(d)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('--apply',action='store_true');args=ap.parse_args()
    require(os.geteuid()==0,'root_necessario')
    for p in (TARGET,MANIFEST,LOCK.parent,CURRENT,BOOTSTATE,SOURCE,BACKUPS):trusted(p)
    original=TARGET.read_bytes();candidate=SOURCE.read_bytes();raw=MANIFEST.read_bytes();bootraw=BOOTSTATE.read_bytes()
    require(digest(original)==OLD and digest(candidate)==NEW,'hash_divergiu')
    result=subprocess.run(['/usr/local/bin/node','--check',str(SOURCE)],capture_output=True,timeout=10)
    require(result.returncode==0,'sintaxe_invalida')
    expected_uid=pwd.getpwnam('optimus').pw_uid
    locked=os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(locked,'rb') as lock:
        ls=LOCK.lstat();opened=os.fstat(lock.fileno())
        require(stat.S_ISREG(ls.st_mode) and ls.st_uid==expected_uid and stat.S_IMODE(ls.st_mode)==0o600
                and ls.st_nlink==1 and (ls.st_dev,ls.st_ino)==(opened.st_dev,opened.st_ino),'lock_nao_confiavel')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        ls=LOCK.lstat()
        require((ls.st_dev,ls.st_ino)==(opened.st_dev,opened.st_ino),'lock_alterado')
        state=json.loads(CURRENT.read_text())
        require(state.get('phase')=='open' and state.get('generation')==72 and state.get('target')=='sha256:3d19632930e3be65bee1a7e007232c970723d7f2dbc1033246dba730aa7051ed','geracao_ou_imagem_divergiu')
        require(TARGET.read_bytes()==original and MANIFEST.read_bytes()==raw and BOOTSTATE.read_bytes()==bootraw,'estado_alterado')
        boot=json.loads(bootraw);require(boot.get('payloadManifestSha256')==digest(raw),'vinculo_manifesto_divergiu')
        manifest=json.loads(raw)
        entries=[x for x in manifest['files'] if x.get('path')=='ops/maintenance/audit-host.cjs']
        require(len(entries)==1 and entries[0].get('sha256')==OLD,'manifesto_divergiu')
        entries[0]['sha256']=NEW
        updated=(json.dumps(manifest,ensure_ascii=False)+'\n').encode()
        boot['payloadManifestSha256']=digest(updated)
        updated_boot=(json.dumps(boot,ensure_ascii=False)+'\n').encode()
        if not args.apply:
            print(json.dumps({'ok':True,'acao':'PREFLIGHT_AUDIT','geracao':72,'escrita':False}));return
        backup=BACKUPS/('audit-sanitizador-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
        backup.mkdir(mode=0o700)
        (backup/'audit-host.cjs').write_bytes(original)
        (backup/'payload-manifest.json').write_bytes(raw)
        (backup/'bootstrap-v1.json').write_bytes(bootraw)
        os.chmod(backup/'audit-host.cjs',0o600);os.chmod(backup/'payload-manifest.json',0o600)
        os.chmod(backup/'bootstrap-v1.json',0o600)
        for f in (backup/'audit-host.cjs',backup/'payload-manifest.json',backup/'bootstrap-v1.json'):
            with f.open('rb') as h:os.fsync(h.fileno())
        before=TARGET.stat();meta=MANIFEST.stat();bootmeta=BOOTSTATE.stat()
        try:
            replace(TARGET,candidate,stat.S_IMODE(before.st_mode),before.st_uid,before.st_gid)
            replace(MANIFEST,updated,stat.S_IMODE(meta.st_mode),meta.st_uid,meta.st_gid)
            replace(BOOTSTATE,updated_boot,stat.S_IMODE(bootmeta.st_mode),bootmeta.st_uid,bootmeta.st_gid)
            require(digest(TARGET.read_bytes())==NEW and json.loads(MANIFEST.read_bytes())==manifest and json.loads(BOOTSTATE.read_bytes())==boot,'verificacao_falhou')
        except BaseException:
            replace(TARGET,original,stat.S_IMODE(before.st_mode),before.st_uid,before.st_gid)
            replace(MANIFEST,raw,stat.S_IMODE(meta.st_mode),meta.st_uid,meta.st_gid)
            replace(BOOTSTATE,bootraw,stat.S_IMODE(bootmeta.st_mode),bootmeta.st_uid,bootmeta.st_gid)
            raise
        print(json.dumps({'ok':True,'acao':'AUDIT_ATUALIZADO','geracao':72,'backup':str(backup),'permissoesAlteradas':False,'backendReiniciado':False}))
if __name__=='__main__':
    try:main()
    except Exception as e:
        print(json.dumps({'ok':False,'erro':str(e) if type(e) is RuntimeError else type(e).__name__}))
        raise SystemExit(1)
