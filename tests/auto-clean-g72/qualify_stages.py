"""Only the additional postflight checks and reversible link index pair, synthetic PG17."""
import json
from pathlib import Path
from time import monotonic

import psycopg2


def qualify(c, here, root, full, dsn):
    report = {}
    directory = root / "ops/auto-clean/g72"
    ddl = (directory / "links-up.sql").read_text().strip().splitlines()
    undo = (directory / "links-down.sql").read_text().strip().splitlines()
    names = [statement.split()[3] for statement in ddl]
    assert len(ddl) == len(undo) == 2
    seed = (here / "seed.sql").read_text()
    seed = seed.replace("(ARRAY['erro'", "CASE WHEN i<=151664 AND i%2=0 THEN 'erro' ELSE (ARRAY['erro'")
    seed = seed.replace("[1+i%8],", "[1+i%8] END,")
    seed = seed.replace("CASE WHEN i%11<>0", "CASE WHEN i<=151664 AND i%2=0 THEN now()-interval '60 days' WHEN i%11<>0")
    c.execute(seed)
    c.execute("""INSERT INTO engine_links(id,evento_id,url_original,criado_em)
        SELECT i,1+(i-1)%166896,'https://fixture.invalid/link/'||i,now()-(i%719)*interval '1 hour'
        FROM generate_series(1,328385) i""")
    c.execute("ANALYZE engine_links")
    c.execute((directory / "install-index.sql").read_text())
    link = json.loads((here / "links.json").read_text())
    sql = link["sql"].replace("$1","168").replace("$2",c.mogrify("%s",(link["params"][1],)).decode())

    def projection(batch, n):
        ids = batch.split("WITH candidatos AS (",1)[1].split("FOR UPDATE SKIP LOCKED",1)[0]
        return ids + " LIMIT " + str(n)

    def updates(label):
        for name, statement in [
            ("links","UPDATE engine_links SET url_expandida='https://fixture.invalid/update/'||id WHERE id BETWEEN 50001 AND 52000"),
            ("queue","UPDATE engine_universal_queue_items SET revision=revision+1 WHERE id BETWEEN 20001 AND 22000")
        ]:
            results = []
            for _ in range(3):
                c.execute("BEGIN")
                try:
                    c.execute("SET LOCAL statement_timeout='1000ms'")
                    c.execute("EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) "+statement)
                    plan=c.fetchone()[0][0]
                    results.append([plan["Execution Time"],plan["Plan"]["WAL Bytes"]])
                finally:
                    c.execute("ROLLBACK")
            report[label+"_"+name]=results

    c.execute(projection(sql,33))
    original = [r[0] for r in c.fetchall()]
    assert len(original)==33
    updates("before")
    for statement, name in zip(ddl,names):
        c.execute(statement)
        c.execute("SELECT indisready,indisvalid,indislive,pg_relation_size(indexrelid) FROM pg_index WHERE indexrelid=%s::regclass",(name,))
        ready,valid,live,size=c.fetchone()
        assert ready and valid and live
        report[name]=size
    updates("after")
    for key,batch,table in [("offers",full,"engine_ofertas"),("links",sql,"engine_links")]:
        for n in (1,32):
            c.execute("BEGIN READ ONLY")
            try:
                c.execute("SET LOCAL statement_timeout='1000ms'")
                start=monotonic()
                c.execute(projection(batch,n))
                selected=[r[0] for r in c.fetchall()]
                assert len(selected)==n
                middle=monotonic()
                c.execute(f"SELECT count(*),sum(pg_column_size(t.*)) FROM {table} t WHERE id=ANY(%s::bigint[])",(selected,))
                count,size=c.fetchone()
                stop=monotonic()
                assert count==n and size>0 and stop-start<1
                report[f"{key}_{n}"]={"ids_ms":round(1000*(middle-start),3),"bytes_ms":round(1000*(stop-middle),3)}
                if key=="links":
                    assert selected==original[:n]
            finally:
                c.execute("ROLLBACK")
    peer=psycopg2.connect(dsn)
    try:
        peer.cursor().execute("SELECT id FROM engine_links WHERE id=%s FOR UPDATE",(original[0],))
        c.execute("BEGIN")
        try:
            c.execute("SET LOCAL statement_timeout='1000ms'")
            c.execute(sql.replace("$3","32").split("SELECT\n       (SELECT COUNT",1)[0]+"SELECT id FROM links_removidos ORDER BY id")
            assert [r[0] for r in c.fetchall()]==sorted(original[1:])
        finally:
            c.execute("ROLLBACK")
    finally:
        peer.close()
    for statement in undo:
        c.execute(statement)
    for name in names:
        c.execute("SELECT to_regclass(%s)",(name,))
        assert c.fetchone()[0] is None
    c.execute("SELECT (SELECT count(*) FROM engine_links),(SELECT count(*) FROM engine_universal_queue_items)")
    assert c.fetchone()==(328385,75832)
    report.update(rollback=True,locked=True)
    Path("bench-results.json").write_text(json.dumps(report,indent=2))
