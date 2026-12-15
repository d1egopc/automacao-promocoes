"""Execute the real hash gate in a disposable shell with fake Git/Docker IO."""
import os,re,subprocess,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
source=(ROOT/'scripts/deploy-backend-vps-manual.sh').read_text()
fragment=source[source.index('# BEGIN exact G78 runtime reconciliation'):source.index('# END runtime overlay validation helpers')]
files='modules/engine/importer/adapters/aliexpress.adapter.js,modules/engine/importer/adapters/shopee.adapter.js'
hashes={'modules/engine/importer/adapters/shopee.adapter.js':'2f1cf02abf5ac42c111db712ae951c78e7607d5e6e4188c8870e034784e4b7bf'}
class Tests(unittest.TestCase):
 def run_gate(self,file,mutate='',immutable_bad=False,image_bad=False,observed_override=None):
  sh='''set -euo pipefail
BASE_SHA=498f000a933e328437fae384b31adc2c20475d6e
BASE_IMAGE=sha256:0810f8da911dc9e0bdfd3497b4abb47e6ae11fbb48b7805aa9f7a552493bea63
SOURCE_SHA=fixture-source
source_dir="$TEST_ROOT"
guardian_runtime='''+files+'''
git() {
 if [[ "$*" == *ls-tree* ]]; then printf '%s\\n' "${@: -1}";
 elif [[ "${@: -1}" == fixture-source:* ]]; then cat "$source_dir/${@: -1:1}" 2>/dev/null || cat "$source_dir/${*: -1}";
 else command git "$@"; fi
}
'''
  # Avoid a synthetic source-commit object while checking the real source bytes.
  sh=sh.replace('cat "$source_dir/${@: -1:1}" 2>/dev/null || cat "$source_dir/${*: -1}"','local ref="${@: -1}"; cat "$source_dir/${ref#fixture-source:}"')
  observed=observed_override or hashes.get(file,'f'*64)
  sh+='''docker() {
 if [[ "$1" == exec && "$3" == sh ]]; then printf file;
 elif [[ "$1" == exec ]]; then printf '%s  file\\n' "'''+('e'*64 if image_bad else observed)+'''";
 elif [[ "$1" == run ]]; then printf '%s  file\\n' "'''+('d'*64 if immutable_bad else observed)+'''";
 else return 97; fi
}
'''+fragment+'\n'+mutate+'\nvalidate_runtime_overlay_path "'+file+'" M\n'
  env={**os.environ,'TEST_ROOT':str(ROOT)}
  return subprocess.run(['bash','-c',sh],env=env,cwd=ROOT,capture_output=True,text=True)
 def test_proven_shopee_anchor_path(self):
  for f in hashes:
   r=self.run_gate(f);self.assertEqual(r.returncode,0,r.stderr);self.assertIn('runtime_base_reconciled',r.stdout)
 def test_changed_image_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),image_bad=True).returncode,0)
 def test_container_differs_from_immutable_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),immutable_bad=True).returncode,0)
 def test_another_file_denied(self):self.assertNotEqual(self.run_gate('utils/destinos.js').returncode,0)
 def test_base_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'BASE_SHA=other').returncode,0)
 def test_image_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'BASE_IMAGE=other').returncode,0)
 def test_scope_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'guardian_runtime=utils/destinos.js').returncode,0)
 def test_candidate_bytes_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'source_dir=/tmp/not-the-reviewed-source').returncode,0)
 def test_aliexpress_unchanged_git_hash_uses_normal_gate(self):
  self.assertEqual(self.run_gate('modules/engine/importer/adapters/aliexpress.adapter.js',observed_override='48f33dad0802b90635a1dc3220cc2acdad595a558156a09bc7767deae492aadc').returncode,0)
if __name__=='__main__':unittest.main()
