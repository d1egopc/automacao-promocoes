const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const cp=require('node:child_process');
const path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'builder-reconciliado.sh'),'utf8');
const start=script.indexOf('validate_runtime_overlay_path() {'),end=script.indexOf('\n# END runtime overlay validation helpers',start);
assert.ok(start>=0&&end>start);
const fn=script.slice(start,end);
const base='7e5ccee3959856297e2941d1d08edf8d1ea54f77dc071062ceb33f6934cdd11d';
const active='12d95999278908fc3c85466be8ba6e6a0123c986bceddbbe0509eaf37f2e5c05';
const candidate='e8ae909a2329d7a53745e0edfbb264446c53333fcc7e7ff4cf05ddd73f9e35a2';
function check(patch={}){
 const vars={BASE_SHA:'a7ff535de79a213877bae52ead10e79ee7fa879d',BASE_IMAGE:'sha256:3d19632930e3be65bee1a7e007232c970723d7f2dbc1033246dba730aa7051ed',SOURCE_SHA:'3bf5db3fb864f3749a2404b2afe77c35c3284a1c',BASE_HASH:base,IMAGE_HASH:active,SOURCE_HASH:candidate,CHECKOUT_HASH:candidate,FILE_STATE:'file',TARGET:'modules/engine/auto-clean/auto-clean.service.js',STATUS:'M',...patch};
 const shell=`set -eu
source_dir=/fixture
git(){ case "$3" in ls-tree) printf '%s\\n' "$TARGET";; show) case "$4" in "$SOURCE_SHA:"*) printf source;; *) printf base;; esac;; esac; }
docker(){ case "$*" in *sha256sum*) printf '%s  fixture\\n' "$IMAGE_HASH";; *) printf '%s' "$FILE_STATE";; esac; }
sha256sum(){ if [ "$#" -gt 0 ]; then printf '%s  fixture\\n' "$CHECKOUT_HASH"; else read -r x || :; case "$x" in source) printf '%s  fixture\\n' "$SOURCE_HASH";; base) printf '%s  fixture\\n' "$BASE_HASH";; *) return 1;; esac; fi; }
${fn}
validate_runtime_overlay_path "$TARGET" "$STATUS"`;
 const result=cp.spawnSync('bash',['-c',shell],{env:{...process.env,...vars},encoding:'utf8'});
 if(result.error)throw result.error;
 return result;
}
test('aceita somente a composicao comprovada',()=>assert.equal(check().status,0));
for(const [name,value] of Object.entries({BASE_SHA:'f'.repeat(40),BASE_IMAGE:'sha256:'+'f'.repeat(64),SOURCE_SHA:'f'.repeat(40),BASE_HASH:'f'.repeat(64),IMAGE_HASH:'f'.repeat(64),SOURCE_HASH:'f'.repeat(64),CHECKOUT_HASH:'f'.repeat(64),FILE_STATE:'symlink',TARGET:'modules/engine/other.js',STATUS:'D'}))
 test('rejeita '+name+' divergente',()=>assert.notEqual(check({[name]:value}).status,0));
test('regra normal continua aceitando hash da imagem igual ao Git',()=>assert.equal(check({BASE_SHA:'f'.repeat(40),IMAGE_HASH:base}).status,0));
