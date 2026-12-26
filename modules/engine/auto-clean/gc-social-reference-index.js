"use strict";

const { queryEngine, queryEngineShadow } = require("../database");

const TERMINAL = [
  "enviado", "enviada", "historico", "terminal", "expirada", "expirado",
  "expirada_operacional", "expirado_operacional", "erro_final", "erro_permanente",
  "falha_final", "cancelada", "cancelado", "descartada", "descartado", "duplicada", "duplicado"
];
const EXT = "(?:jpg|jpeg|png|webp|mp4|mov|webm)";

function bucketSeguro(value = "") {
  const bucket = String(value || "");
  if (!/^(?:engine|[a-zA-Z0-9_-]+)$/.test(bucket)) throw new Error("GC_SOCIAL_BUCKET_INVALID");
  return bucket;
}

async function referenciasSocialPostgres({ bucket, query = queryEngine } = {}) {
  const safeBucket = bucketSeguro(bucket);
  const escaped = safeBucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = `/social/midia/publica/${escaped}/([^[:space:]\"'?#/]+\\.${EXT})`;
  const sql = `SELECT DISTINCT m[1] AS nome FROM (
      SELECT regexp_matches(coalesce(imagem,'')||' '||coalesce(metadata::text,''),$2,'g') m
        FROM engine_ofertas WHERE atualizada_em >= clock_timestamp()-make_interval(days=>8)
          OR lower(coalesce(status,'')) <> ALL($1::text[])
      UNION ALL
      SELECT regexp_matches(coalesce(metadata::text,''),$2,'g') m
        FROM engine_jobs_cliente WHERE atualizado_em >= clock_timestamp()-make_interval(days=>8)
          OR lower(coalesce(status,'')) <> ALL($1::text[])
      UNION ALL
      SELECT regexp_matches(coalesce(e.metadata::text,''),$2,'g') m
        FROM engine_eventos_brutos e WHERE e.capturado_em >= clock_timestamp()-make_interval(days=>8)
          OR EXISTS (SELECT 1 FROM engine_jobs_cliente j WHERE j.evento_id=e.id
            AND lower(coalesce(j.status,'')) <> ALL($1::text[]))
      UNION ALL
      SELECT regexp_matches(coalesce(q.item_payload::text,''),$2,'g') m
        FROM engine_universal_queue_items q WHERE q.terminal_at IS NULL
          OR q.status IN ('pending','partial') OR q.terminal_at >= clock_timestamp()-make_interval(days=>8)
      UNION ALL
      SELECT regexp_matches(coalesce(h.thumbnail_url,''),$2,'g') m
        FROM engine_history_items h WHERE h.finalized_at >= clock_timestamp()-make_interval(days=>8)
    ) refs`;
  const result = await query(sql, [TERMINAL, pattern], { timeoutSqlMs: 45000 });
  if (!result?.ok || !Array.isArray(result.resultado?.rows)) {
    return { complete: false, refs: new Set(), reasonCode: result?.motivo || "GC_SOCIAL_DB_UNAVAILABLE" };
  }
  return { complete: true,
    refs: new Set(result.resultado.rows.map(row => `social:${safeBucket}/${String(row.nome || "")}`)),
    reasonCode: "" };
}

async function referenciasRenderPostgres({ workspaceId, query = queryEngineShadow }) {
  if (!/^[A-Za-z0-9_-]+$/.test(workspaceId)) throw new Error("GC_RENDER_WORKSPACE_INVALID");
  // Keep references from retained rows regardless of status or workspace.
  // A partial or timed-out result never authorizes a move or unlink.
  const pattern = `/clientes/${workspaceId}/(?:renderizados|worker-fontes)/([a-f0-9]{32,64})[.]png`;
  const sql = `SELECT DISTINCT lower(m[1]) AS hash FROM (
    SELECT regexp_matches(coalesce(imagem, '') || ' ' || coalesce(metadata::text, ''), $1, 'gi') m FROM engine_ofertas
    UNION ALL SELECT regexp_matches(coalesce(metadata::text, ''), $1, 'gi') FROM engine_jobs_cliente
    UNION ALL SELECT regexp_matches(coalesce(metadata::text, ''), $1, 'gi') FROM engine_eventos_brutos
    UNION ALL SELECT regexp_matches(coalesce(metadata::text, ''), $1, 'gi') FROM engine_eventos_comerciais
    UNION ALL SELECT regexp_matches(coalesce(item_payload::text, ''), $1, 'gi') FROM engine_universal_queue_items
    UNION ALL SELECT regexp_matches(coalesce(thumbnail_url, ''), $1, 'gi') FROM engine_history_items
  ) refs LIMIT 16385`;
  const result = await query(sql, [pattern], { timeoutSqlMs: 8000 });
  const rows = result?.resultado?.rows;
  if (!result?.ok || !Array.isArray(rows) || rows.length > 16384 || rows.some(row => !/^[a-f0-9]{32,64}$/.test(row.hash))) {
    return { complete: false, refs: new Set(), reasonCode: "GC_RENDER_DB_REFERENCE_INCOMPLETE" };
  }
  return { complete: true, refs: new Set(rows.map(row => row.hash)) };
}

// Worker images are public technical data shared across tenants. This opt-in
// reader returns hashes only, never workspace IDs, payloads or credentials.
async function referenciasMagaluWorkerPostgres({ pool, timeoutMs = 1500 } = {}) {
  const { chavesFonteMagaluEmValor } = require("./gc-reference-index");
  const refs = new Set();
  let client, timer, expired=false;
  try {
    const db = pool || require("../database").getEnginePool();
    if (!db) throw Error("unavailable");
    const acquiring=db.connect();
    acquiring.then(c=>{if(expired)c.release(true);},()=>{});
    client = await Promise.race([acquiring,new Promise((_,reject)=>{
      timer=setTimeout(()=>{expired=true;reject(Error('acquire_budget'));},100);
    })]);
    clearTimeout(timer);
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SELECT set_config('statement_timeout',$1,true)",[String(Math.min(1500,Math.max(1,Math.floor(timeoutMs))))]);
    await client.query("SET LOCAL lock_timeout='100ms'");
    const result = await client.query(`WITH consumers AS MATERIALIZED (
      SELECT 'offer' AS source, coalesce(imagem,'')||' '||coalesce(metadata::text,'') AS body
        FROM engine_ofertas WHERE lower(marketplace)='magalu' AND lower(coalesce(status,''))<>ALL($1::text[])
      UNION ALL SELECT 'job', coalesce(metadata::text,'') FROM engine_jobs_cliente
        WHERE lower(marketplace)='magalu' AND lower(coalesce(status,''))<>ALL($1::text[])
      UNION ALL SELECT 'queue', q.item_payload::text FROM engine_universal_queue_items q
        JOIN engine_ofertas o ON o.id=q.oferta_id
        WHERE lower(o.marketplace)='magalu' AND (q.terminal_at IS NULL OR q.status IN ('pending','partial'))
      UNION ALL SELECT 'cache', image_url FROM local_worker_image_cache
        WHERE marketplace='magalu' AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)
      UNION ALL SELECT 'task', result_metadata::text FROM local_worker_tasks
        WHERE marketplace='magalu' AND status NOT IN ('completed','failed','expired','cancelled')
      LIMIT 201
    ) SELECT source, octet_length(body)>131072 AS too_large,
      CASE WHEN octet_length(body)<=131072 THEN ARRAY(
        SELECT m[1] FROM regexp_matches(body,$2,'g') m LIMIT 17
      ) ELSE ARRAY[]::text[] END AS urls FROM consumers`, [TERMINAL, 'https://[^[:space:]"<>\\\\]+']);
    if (!Array.isArray(result.rows)) throw Object.assign(Error("coverage"),{code:"GC_MAGALU_SHARED_REFERENCE_INCOMPLETE"});
    if (result.rows.length>200) throw Object.assign(Error("coverage"),{code:"GC_MAGALU_SHARED_REFERENCE_BUDGET"});
    let bytes=0;
    for (const row of result.rows) {
      if (row.too_large || !Array.isArray(row.urls) || row.urls.length>16) throw Error("coverage");
      const keys = row.urls.flatMap(url => {
        bytes += Buffer.byteLength(String(url));
        if (String(url).length>2048 || bytes>1024*1024) throw Error("coverage");
        return chavesFonteMagaluEmValor(url);
      });
      // A live consumer without a provable source cannot authorize collection.
      if (!keys.length) throw Error("coverage");
      for (const key of keys) refs.add(key);
    }
    await client.query("COMMIT");
    return { complete:true, refs, reasonCode:"" };
  } catch (error) {
    return { complete:false, refs:new Set(), reasonCode:error?.code === "GC_MAGALU_SHARED_REFERENCE_BUDGET"
      ? error.code : "GC_MAGALU_SHARED_REFERENCE_INCOMPLETE" };
  } finally {
    clearTimeout(timer);
    if (client) {
      let broken=false;try { await client.query({text:"ROLLBACK",query_timeout:100}); } catch (_) { broken=true; }
      client.release(broken);
    }
  }
}

module.exports = { referenciasSocialPostgres, referenciasRenderPostgres, referenciasMagaluWorkerPostgres, bucketSeguro, TERMINAL };
