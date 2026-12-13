"""Exercise the VPS validation projection and the previously untested link stage."""
import hashlib
import json
from pathlib import Path

from psycopg2 import errors


def diagnose(c, here, root, full, split_jobs):
    raw = (here / "links.json").read_text()
    assert hashlib.sha256(raw.encode()).hexdigest() == "003923f42b02568712eb5c1e769a614af6035e32d34309c8bcd5a7751f3e1404"
    links = json.loads(raw)
    sql = links["sql"].replace("$1", "168").replace("$2", c.mogrify("%s", (links["params"][1],)).decode())
    report = {}

    def save():
        Path("bench-results.json").write_text(json.dumps(report, indent=2))

    def measure(key, statement):
        c.execute("BEGIN")
        try:
            c.execute("SET LOCAL statement_timeout='1000ms'")
            c.execute("EXPLAIN (FORMAT JSON) "+statement)
            entry = report[key] = {"plan": c.fetchone()[0][0]["Plan"]}
            c.execute("EXPLAIN (ANALYZE,BUFFERS,TIMING OFF,FORMAT JSON) "+statement)
            measured = c.fetchone()[0][0]
            entry.update(ms=measured["Execution Time"], hits=measured["Plan"]["Shared Hit Blocks"],
                         reads=measured["Plan"]["Shared Read Blocks"])
        except errors.QueryCanceled:
            report[key]["timeout"] = True
        finally:
            c.execute("ROLLBACK")
        print(key, {k: v for k, v in report[key].items() if k != "plan"})
        save()

    # Deliberately cluster 75,832 queue-protected offers ahead of all eligible rows.
    seed = (here / "seed.sql").read_text()
    seed = seed.replace("(ARRAY['erro'", "CASE WHEN i<=151664 AND i%2=0 THEN 'erro' ELSE (ARRAY['erro'")
    seed = seed.replace("[1+i%8],", "[1+i%8] END,")
    seed = seed.replace("CASE WHEN i%11<>0", "CASE WHEN i<=151664 AND i%2=0 THEN now()-interval '60 days' WHEN i%11<>0")
    c.execute(seed)
    c.execute("""INSERT INTO engine_links(id,evento_id,url_original,criado_em)
                 SELECT i,1+(i-1)%166896,'https://fixture.invalid/link/'||i,
                   now() - (i%719)*interval '1 hour' FROM generate_series(1,328385) i""")
    c.execute("ANALYZE engine_links")
    c.execute((root / "ops/auto-clean/g72/install-index.sql").read_text())
    c.execute("SELECT count(*) FROM engine_ofertas WHERE atualizada_em < now()-interval '45 days'")
    assert c.fetchone()[0] == 75832
    for label, batch in [("native",full),("split",split_jobs(full))]:
        candidate = batch.split("WITH candidatos AS (",1)[1].split("FOR UPDATE SKIP LOCKED",1)[0]
        for n in (1,32):
            select = candidate+" LIMIT "+str(n)
            size = select.replace("SELECT o.id", "SELECT pg_column_size(o.*)::bigint AS bytes")
            measure(f"{label}_bytes_{n}", f"SELECT count(*),coalesce(sum(bytes),0) FROM ({size}) sample")
            measure(f"{label}_ids_{n}", select)
            measure(f"{label}_batch_{n}", batch.replace("$3",str(n)))
    # Compare each index independently and the pair. Keep every native protection.
    age = "idx_auto_clean_links_age_id_v1"
    queue = "idx_auto_clean_uq_evento_id_v1"
    ddl = {age: f"CREATE INDEX CONCURRENTLY {age} ON public.engine_links (criado_em,id)",
           queue: f"CREATE INDEX CONCURRENTLY {queue} ON public.engine_universal_queue_items (evento_id)"}
    candidate = sql.split("WITH candidatos AS (",1)[1].split("FOR UPDATE SKIP LOCKED",1)[0]+" LIMIT 32"
    c.execute(candidate)
    expected = [x[0] for x in c.fetchall()]
    assert len(expected) == 32
    c.execute("SELECT count(*) FROM engine_links l JOIN engine_universal_queue_items qi USING(evento_id) WHERE l.id=ANY(%s)", (expected,))
    assert c.fetchone()[0] == 0
    for label, command in [("base",None),("age",ddl[age]),("both",ddl[queue]),("queue","DROP INDEX CONCURRENTLY "+age)]:
        if command:
            c.execute(command)
        for n in (1,32):
            measure(f"links_{label}_{n}",sql.replace("$3",str(n)))
        c.execute("BEGIN")
        try:
            prefix = sql.replace("$3","32").split("SELECT\n       (SELECT COUNT",1)[0]
            c.execute(prefix+"SELECT id FROM links_removidos ORDER BY id")
            assert [x[0] for x in c.fetchall()] == sorted(expected)
        finally:
            c.execute("ROLLBACK")
        measure(f"links_insert_{label}", """INSERT INTO engine_links(id,evento_id,url_original)
            SELECT 400000+i,i,'https://fixture.invalid/write/'||i FROM generate_series(1,2000) i""")
        measure(f"queue_insert_{label}", """INSERT INTO engine_universal_queue_items
            (operation_epoch_started_at,workspace_id,evento_id,job_id,oferta_id,origem_fluxo,capturado_em,item_payload)
            SELECT operation_epoch_started_at,'test-insert',evento_id,job_id,oferta_id,origem_fluxo,capturado_em,item_payload
            FROM engine_universal_queue_items ORDER BY id LIMIT 2000""")
    report["links_equivalent"] = True
    save()
