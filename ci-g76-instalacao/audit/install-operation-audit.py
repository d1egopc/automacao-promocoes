#!/usr/bin/env python3
"""Transição específica da leitura tipada de operação, sem acesso geral a logs."""
import argparse, datetime, fcntl, importlib.util, json, os, pwd, stat, subprocess
from pathlib import Path
P=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('audit_instalador_base',P/'install-base-reference.py')
base=importlib.util.module_from_spec(spec);spec.loader.exec_module(base)
BASE=Path('/opt/optimus-maintenance');ETC=Path('/etc/optimus-maintenance');VAR=Path('/var/lib/optimus-maintenance')
LOCK=Path('/opt/optimus/infra/backend-release.lock');MANIFEST=BASE/'ops/maintenance/bootstrap/payload-manifest.json';BOOT=VAR/'bootstrap-v1.json'
PROFILE=ETC/'audit/optimus-audit.json';POLICY=ETC/'audit-host.json';CURRENT=VAR/'current.json'
FILES={'audit-host.cjs':('dd47a4707a713902739b08077db235d4ad8fda849e75874d2956f3e12aff6767','83dcbdf7be2b8e78d097dda18978c8a1f8629bc6bb2a9eb42a114a3cd1b3d89d'),'audit-v2.cjs':('9d11c801a4401232852531764b26266df4c49aa3dca44375a6a971fe874cd63f','cf0fa671a3c9b3335fa77908ce306cb20695c957addb586b8dcf4b2832d1e0f6')}
H=base.digest;require=base.require;trusted=base.trusted;replace=base.replace
IMG='sha256:5e39d0e62ded8e9944259bc50921ea3377d26d3badd4aa8fc74c8e3522ed277b'
def install(apply=False):
 require(os.geteuid()==0,'root_necessario')
 targets={BASE/'ops/maintenance'/n:P/n for n in FILES}
 for p in [*targets,*targets.values(),MANIFEST,BOOT,PROFILE,POLICY,CURRENT,LOCK.parent,VAR]:trusted(p)
 originals={p:p.read_bytes() for p in [*targets,MANIFEST,BOOT,PROFILE,POLICY]}
 for dst,src in targets.items():
  old,new=FILES[dst.name];require(H(originals[dst])==old and H(src.read_bytes())==new,'hash_divergiu')
  require(subprocess.run(['/usr/local/bin/node','--check',str(src)],capture_output=True,timeout=10).returncode==0,'sintaxe_invalida')
 uid=pwd.getpwnam('optimus').pw_uid;fd=os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW)
 with os.fdopen(fd,'rb') as lock:
  ls=LOCK.lstat();opened=os.fstat(lock.fileno())
  require(stat.S_ISREG(ls.st_mode) and ls.st_uid==uid and stat.S_IMODE(ls.st_mode)==0o600 and ls.st_nlink==1 and (ls.st_dev,ls.st_ino)==(opened.st_dev,opened.st_ino),'lock_nao_confiavel')
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);ls=LOCK.lstat();require((ls.st_dev,ls.st_ino)==(opened.st_dev,opened.st_ino),'lock_alterado')
  state_raw=CURRENT.read_bytes();state=json.loads(state_raw);require(state.get('phase')=='open' and state.get('generation')==76 and state.get('target')==IMG,'geracao_ou_imagem_divergiu')
  for path,data in originals.items():require(path.read_bytes()==data,'estado_alterado')
  manifest=json.loads(originals[MANIFEST]);boot=json.loads(originals[BOOT]);profile=json.loads(originals[PROFILE]);policy=json.loads(originals[POLICY])
  require(boot.get('payloadManifestSha256')==H(originals[MANIFEST]),'vinculo_manifesto_divergiu')
  require(profile.get('principal')=='optimus-audit' and profile.get('enabled') is not False and profile.get('platformRead') is True and profile.get('hostRead') is True,'perfil_divergiu')
  require(policy.get('enabled') is True and (profile.get('operationRead') is None or profile.get('operationRead') is False) and (policy.get('operationRead') is None or policy.get('operationRead') is False),'permissao_divergiu')
  for dst in targets:
   rel=dst.relative_to(BASE).as_posix();items=[x for x in manifest['files'] if x.get('path')==rel]
   require(len(items)==1 and items[0].get('sha256')==FILES[dst.name][0],'manifesto_divergiu');items[0]['sha256']=FILES[dst.name][1]
  profile['operationRead']=True;policy['operationRead']=True
  encode=lambda v:(json.dumps(v,ensure_ascii=False)+'\n').encode()
  manifest_new=encode(manifest);boot['payloadManifestSha256']=H(manifest_new)
  updates={**{d:s.read_bytes() for d,s in targets.items()},MANIFEST:manifest_new,BOOT:encode(boot),PROFILE:encode(profile),POLICY:encode(policy)}
  if not apply:return {'ok':True,'acao':'PREFLIGHT_AUDIT_OPERACAO','geracao':76,'escrita':False}
  backup=VAR/('audit-operacao-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'));backup.mkdir(mode=0o700)
  for i,(path,data) in enumerate(originals.items()):
   dest=backup/str(i);dest.write_bytes(data);os.chmod(dest,0o600)
   with dest.open('rb') as f:os.fsync(f.fileno())
  mapping=backup/'paths.json';mapping.write_text(json.dumps({str(p):i for i,p in enumerate(originals)}));os.chmod(mapping,0o600)
  with mapping.open('rb') as f:os.fsync(f.fileno())
  metadata={p:(stat.S_IMODE(p.stat().st_mode),p.stat().st_uid,p.stat().st_gid) for p in originals}
  try:
   for path,data in updates.items():replace(path,data,*metadata[path])
   require(all(p.read_bytes()==v for p,v in updates.items()) and CURRENT.read_bytes()==state_raw,'verificacao_falhou')
  except BaseException:
   for path,data in reversed(list(originals.items())):replace(path,data,*metadata[path])
   raise
  return {'ok':True,'acao':'AUDIT_OPERACAO_ATUALIZADO','geracao':76,'backup':str(backup),'permissao':'operation-result','backendReiniciado':False}
if __name__=='__main__':
 try:
  ap=argparse.ArgumentParser();ap.add_argument('--apply',action='store_true');print(json.dumps(install(ap.parse_args().apply)))
 except Exception as e:
  print(json.dumps({'ok':False,'erro':str(e) if type(e) is RuntimeError else type(e).__name__}));raise SystemExit(1)
