"""Execute the real hash gate in a disposable shell with fake Git/Docker IO."""
import os,re,subprocess,tempfile,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
source=(ROOT/'scripts/deploy-backend-vps-manual.sh').read_text()
fragment=source[source.index('# BEGIN exact G78 runtime reconciliation'):source.index('# END runtime overlay validation helpers')]
files='index.js,marketplaces/inteligencia/classificador-categorias.js,marketplaces/inteligencia/evidencia-funcional.js,marketplaces/inteligencia/index.js,marketplaces/kabum/index.js,modules/engine/importer/importer.service.js,modules/inteligencia-universal/classification-v1.service.js,modules/inteligencia-universal/foundation-v1.service.js,utils/destinos.js'
hashes={'marketplaces/inteligencia/classificador-categorias.js':'1fd58da388e59329d9e6bdf9aae3426635ad9b68eb87aa97d95c7d7de781b00a','modules/engine/importer/importer.service.js':'e4d9d8fd6bfde76942c58902058cd260492fd3a09bc4f7b2af75e64c5cd827e3'}
class Tests(unittest.TestCase):
 def run_gate(self,file,mutate='',immutable_bad=False,image_bad=False):
  sh='''set -euo pipefail
BASE_SHA=52cbf97088484354f851a0152ae6abed2d6891ec
BASE_IMAGE=sha256:266312628543c0b07632fe5acb71a242c85b711e545442d8fa2fc21e034d501d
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
  observed=hashes.get(file,'f'*64)
  sh+='''docker() {
 if [[ "$1" == exec && "$3" == sh ]]; then printf file;
 elif [[ "$1" == exec ]]; then printf '%s  file\\n' "'''+('e'*64 if image_bad else observed)+'''";
 elif [[ "$1" == run ]]; then printf '%s  file\\n' "'''+('d'*64 if immutable_bad else observed)+'''";
 else return 97; fi
}
'''+fragment+'\n'+mutate+'\nvalidate_runtime_overlay_path "'+file+'" M\n'
  env={**os.environ,'TEST_ROOT':str(ROOT)}
  return subprocess.run(['bash','-c',sh],env=env,cwd=ROOT,capture_output=True,text=True)
 def test_two_proven_paths(self):
  for f in hashes:
   r=self.run_gate(f);self.assertEqual(r.returncode,0,r.stderr);self.assertIn('runtime_base_reconciled',r.stdout)
 def test_changed_image_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),image_bad=True).returncode,0)
 def test_container_differs_from_immutable_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),immutable_bad=True).returncode,0)
 def test_another_file_denied(self):self.assertNotEqual(self.run_gate('utils/destinos.js').returncode,0)
 def test_base_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'BASE_SHA=other').returncode,0)
 def test_image_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'BASE_IMAGE=other').returncode,0)
 def test_scope_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'guardian_runtime=utils/destinos.js').returncode,0)
 def test_candidate_bytes_changed_denied(self):self.assertNotEqual(self.run_gate(next(iter(hashes)),'source_dir=/tmp/not-the-reviewed-source').returncode,0)
if __name__=='__main__':unittest.main()
