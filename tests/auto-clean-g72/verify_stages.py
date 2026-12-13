"""Disposable GitHub-hosted PG17 only. All measurements in milliseconds."""
import json
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path

import psycopg2
from psycopg2 import errors

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DSN = "host=127.0.0.1 port=55443 dbname=auto_clean_fixture user=postgres password=disposable-ci-only"
db = psycopg2.connect(DSN)
db.autocommit = True
c = db.cursor()
c.execute("SELECT current_database(),current_setting('server_version_num')::int/10000")
assert c.fetchone() == ("auto_clean_fixture", 17)
c.execute("SELECT to_regclass('engine_ofertas')")
assert c.fetchone()[0] is None
native = json.loads(subprocess.check_output(["node", HERE / "native.cjs"], cwd=ROOT))
assert native["coreSha256"] == "4114fb1837a5566a7337a59f356a00bbb36d6dc50e4a82c441f587f9a1c2b220"
assert native["params"][::2] == [168, 32]
full = native["sql"].replace("$1", "168").replace("$2", c.mogrify("%s", (native["params"][1],)).decode())
select = full.split("WITH candidatos AS (", 1)[1].split("), ofertas_removidas AS (", 1)[0].strip()
terminal = select.split("WHERE ", 1)[1].split("AND COALESCE(o.atualizada_em", 1)[0].strip()
jobs = re.compile(r"NOT EXISTS \(\s*SELECT 1\s+FROM engine_jobs_cliente j\s+WHERE \(j.oferta_id = o.id OR j.evento_id = o.evento_id\)\s+AND j.status = (ANY\(.*?::text\[\]\))\s*\)", re.S)
def split_jobs(sql):
    def replace(m):
        return " AND ".join("NOT EXISTS (SELECT 1 FROM engine_jobs_cliente j WHERE " + key +
                            " AND j.status = " + m[1] + ")" for key in ["j.oferta_id=o.id", "j.evento_id=o.evento_id"])
    new, count = jobs.subn(replace, sql)
    assert count == (2 if sql.startswith("WITH") else 1)
    return new

c.execute((ROOT / "modules/engine/schema.sql").read_text())
queue = (ROOT / "modules/engine/universal-queue.additive.sql").read_text()
c.execute(queue.split("CREATE TABLE IF NOT EXISTS engine_universal_fanout_owners")[0])
c.execute("CREATE EXTENSION pg_trgm")
catalog = (HERE / "catalog.sql").read_text()
c.execute(re.sub(r"CREATE (UNIQUE )?INDEX ", lambda m: m[0] + "IF NOT EXISTS ", catalog))
for table in ("engine_ofertas", "engine_universal_queue_items"):
    c.execute("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename=%s", (table,))
    expected = re.findall(r'INDEX (\w+) ON public\.' + table + r' ', catalog)
    assert {r[0] for r in c.fetchall()} == set(expected)
seed = (HERE / "seed.sql").read_text()
seed = seed.replace("(ARRAY['erro'", "CASE WHEN i<=151664 AND i%2=0 THEN 'erro' ELSE (ARRAY['erro'")
seed = seed.replace("[1+i%8],", "[1+i%8] END,")
seed = seed.replace("CASE WHEN i%11<>0", "CASE WHEN i<=151664 AND i%2=0 THEN now()-interval '60 days' WHEN i%11<>0")
c.execute(seed)
c.execute("""INSERT INTO engine_links(id,evento_id,url_original,criado_em)
    SELECT i,1+(i-1)%166896,'https://fixture.invalid/link/'||i,now()-(i%719)*interval '1 hour'
    FROM generate_series(1,328385) i""")
c.execute("ANALYZE engine_links")

import base64
directory=ROOT/'ops/auto-clean/g72'
c.execute("SELECT oid::text, 'idx_auto_clean_uq_oferta_id_v1'::regclass::oid::text FROM pg_database WHERE datname=current_database()")
dbid,qid=c.fetchone()
data=dict(fixtureDb=dbid, fixtureQueue=qid, freeBytes=60000000000,
          install=(directory/'install-index.sql').read_text(),revert=(directory/'revert-index.sql').read_text(),
          up=(directory/'links-up.sql').read_text(),down=(directory/'links-down.sql').read_text(),
          native=native,links=json.loads((HERE/'links.json').read_text()))
result={}
for stage in ['ofertas','links']:
    data.update(stage=stage,receipt=[])
    for mode in ['apply','check','revert']:
        data.update(mode=mode)
        r=subprocess.run(['node', HERE/'verify-fixture.cjs',base64.b64encode(json.dumps(data).encode()).decode()],stdout=subprocess.PIPE,text=True,timeout=75)
        print(r.stdout)
        r.check_returncode()
        lines=[json.loads(l[8:]) for l in r.stdout.splitlines() if l.startswith('G72_SQL ')]
        if mode=='apply':
            data['receipt']=[e for e in lines if e['phase']=='criado']
            assert len(data['receipt'])==(2 if stage=='links' else 1)
        if mode=='revert':
            assert [e['oid'] for e in lines if e['phase']=='revertido']==[e['oid'] for e in reversed(data['receipt'])]
        else:
            assert lines[-1]['phase']=='validado'
            assert [s['elegiveis'] for s in lines[-1]['selecao']]==[1,32]
        result[stage+'_'+mode]=lines[-1]
c.execute("SELECT (SELECT count(*) FROM engine_ofertas),(SELECT count(*) FROM engine_links),(SELECT count(*) FROM engine_universal_queue_items)")
assert c.fetchone()==(333792,328385,75832)
Path('bench-results.json').write_text(json.dumps(result,indent=2))
