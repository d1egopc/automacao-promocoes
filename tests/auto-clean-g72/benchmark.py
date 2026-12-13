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
if "--postflight" in sys.argv:
    from postflight import diagnose
    diagnose(c, HERE, ROOT, full, split_jobs)
    sys.exit(0)
c.execute((HERE / "seed.sql").read_text())
c.execute("SELECT (SELECT count(*) FROM engine_ofertas),(SELECT count(*) FROM engine_universal_queue_items)")
assert c.fetchone() == (333792, 75832)
c.execute("SELECT indisvalid,indisready FROM pg_index WHERE indexrelid='idx_auto_clean_uq_oferta_id_v1'::regclass")
assert c.fetchone() == (True, True)
# Independent set-based oracle: either job key and every queue status protect.
active = c.mogrify("%s", (native["params"][1],)).decode()
c.execute(f"""CREATE TEMP TABLE expected AS
  WITH active AS MATERIALIZED (SELECT oferta_id,evento_id FROM engine_jobs_cliente WHERE status=ANY({active})),
  protected AS (SELECT oferta_id AS id FROM active UNION SELECT o.id FROM engine_ofertas o JOIN active a
  ON a.evento_id=o.evento_id UNION SELECT oferta_id FROM engine_universal_queue_items)
  SELECT o.id, coalesce(o.atualizada_em,o.criada_em) AS age FROM engine_ofertas o
  WHERE {terminal} AND coalesce(o.atualizada_em,o.criada_em)<now()-interval '168 hours'
  AND NOT EXISTS(SELECT 1 FROM protected p WHERE p.id=o.id)""")
c.execute("SELECT id FROM expected ORDER BY age,id LIMIT 33")
expected = [r[0] for r in c.fetchall()]
assert len(expected) == 33
report = {"rows": [333792, 75832], "g72_sql_sha256": native["coreSha256"], "runs": {}}
def save():
    Path("bench-results.json").write_text(json.dumps(report, indent=2))

def profile(stmt, budget=True):
    c.execute("BEGIN")
    try:
        if budget:
            c.execute("SET LOCAL statement_timeout='1000ms'")
        c.execute("EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) " + stmt)
        return c.fetchone()[0][0]
    except errors.QueryCanceled:
        return {"timeout_ms": 1000}
    finally:
        c.execute("ROLLBACK")

def summarize(plans):
    times = [p["Execution Time"] for p in plans if "Execution Time" in p]
    return {"ms": times, "median_ms": statistics.median(times) if times else None,
            "timeouts": len(plans)-len(times), "plan": next((p for p in plans if "Plan" in p), plans[0])}

if "--qualify" in sys.argv:
    candidate = ROOT / "ops/auto-clean/g72"
    index = "idx_auto_clean_ofertas_terminal_age_id_v1"
    assert c.connection.autocommit
    c.execute((candidate / "install-index.sql").read_text())
    c.execute("SELECT indisready,indisvalid FROM pg_index WHERE indexrelid=%s::regclass", (index,))
    assert c.fetchone() == (True, True)
    qualification = report["qualification"] = {}
    for limit in (1, 32):
        stmt = full.replace("$3", str(limit))
        result = summarize([profile(stmt) for _ in range(5)])
        assert result["timeouts"] == 0
        index_names = re.findall(r'"Index Name": "([^"]+)"', json.dumps(result["plan"]))
        assert index in index_names and "idx_auto_clean_uq_oferta_id_v1" in index_names
        peer = psycopg2.connect(DSN)
        try:
            peer.cursor().execute("SELECT id FROM engine_ofertas WHERE id=%s FOR UPDATE", (expected[0],))
            c.execute("BEGIN")
            try:
                c.execute("SET LOCAL statement_timeout='1000ms'")
                prefix = stmt[:stmt.index("SELECT\n       (SELECT COUNT")]
                c.execute(prefix+"SELECT id FROM ofertas_removidas ORDER BY id")
                assert [r[0] for r in c.fetchall()] == sorted(expected[1:limit+1])
            finally:
                c.execute("ROLLBACK")
        finally:
            peer.close()
        qualification[str(limit)] = result
        print("qualificado", limit, result["ms"], flush=True)
    c.execute((candidate / "revert-index.sql").read_text())
    c.execute("SELECT to_regclass(%s),count(*) FROM engine_ofertas", (index,))
    assert c.fetchone() == (None,333792)
    c.execute("SELECT count(*) FROM engine_universal_queue_items")
    assert c.fetchone()[0] == 75832
    qualification["rollbackVerified"] = True
    save()
    sys.exit(0)

# DDL experiments are confined to the disposable service.
order = "((COALESCE(atualizada_em,criada_em)),id)"
for label, predicate in [("existing", None), ("order", ""), ("terminal_order", " WHERE "+terminal.replace("o.",""))]:
    if predicate is not None:
        t = time.monotonic()
        c.execute("CREATE INDEX lab_offer_order ON engine_ofertas "+order+predicate)
        build_ms = round(1000*(time.monotonic()-t))
        c.execute("SELECT pg_relation_size('lab_offer_order')")
        dimensions = {"build_ms":build_ms,"bytes":c.fetchone()[0]}
    else:
        dimensions = {}
    out = report["runs"][label] = {"index": dimensions}
    for variant, batch in [("native", full), ("split", split_jobs(full))]:
        sel = select if variant == "native" else split_jobs(select)
        measurements = out[variant] = {}
        for limit in [1,32]:
            stmt = batch.replace("$3", str(limit))
            c.execute("EXPLAIN (FORMAT JSON) "+stmt)
            estimates = c.fetchone()[0][0]
            item = summarize([profile(stmt) for _ in range(3)])
            if item["timeouts"] == 3:
                item["estimated_plan"] = estimates
            measurements[str(limit)] = item
            print(label, variant, limit, item["ms"], "timeouts", item["timeouts"], flush=True)
            # Exact row identities from DELETE/RETURNING checked in an isolated, rolled-back transaction.
            c.execute("BEGIN")
            try:
                check = stmt[:stmt.index("SELECT\n       (SELECT COUNT")]
                c.execute(check+"SELECT id FROM ofertas_removidas ORDER BY id")
                assert [r[0] for r in c.fetchall()] == sorted(expected[:limit])
            finally:
                c.execute("ROLLBACK")
        peer = psycopg2.connect(DSN)
        try:
            peer.cursor().execute("SELECT id FROM engine_ofertas WHERE id=%s FOR UPDATE", (expected[0],))
            c.execute("BEGIN")
            try:
                c.execute(sel.replace("$3","32"))
                assert [r[0] for r in c.fetchall()] == expected[1:33]
            finally:
                c.execute("ROLLBACK")
        finally:
            peer.close()
    for name, stmt in {
        "insert_2000": """INSERT INTO engine_ofertas(id,status,metadata,criada_em)
           SELECT 400000+i,CASE WHEN i%2=0 THEN 'erro' ELSE 'fila' END,'{}',now()
           FROM generate_series(1,2000)i""",
        "update_2000": """UPDATE engine_ofertas SET status=CASE WHEN id%2=0 THEN 'enviada' ELSE 'fila' END
           WHERE id BETWEEN 80001 AND 82000"""
    }.items():
        out[name] = summarize([profile(stmt, False) for _ in range(5)])
    save()
    if predicate is not None:
        c.execute("DROP INDEX lab_offer_order")
print("Comparações de IDs e SKIP LOCKED aprovadas.")
