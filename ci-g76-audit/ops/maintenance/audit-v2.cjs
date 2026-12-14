"use strict";
const crypto = require('node:crypto');
const { requireOk } = require('./deployment.cjs');
const ACTIONS = new Set(['captures','events','jobs','reasons','imports','offers','work','queue','acks','trace','health','stats','service-logs','releases','config','operation-result']);
const HOST = new Set(['health','stats','service-logs','releases','config','operation-result']);
const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
const ID = /^[1-9][0-9]{0,18}$/;
function label(value){
  if(typeof value!=='string'||/secret|token|senha|password|cookie|bearer|https?:|@|eyJ/i.test(value))return null;
  return value.normalize('NFKC').replace(/\d{7,}/g,'[id]').replace(/[^\p{L}\p{N}\s.,()&/\[\]_-]/gu,'').slice(0,120);
}
function parse(args, now = Date.now()) {
  const [action,workspace,from,to,limit,cursor] = args;
  requireOk([5,6].includes(args.length) && ACTIONS.has(action) && NAME.test(workspace || ''), 'audit_v2_command_denied');
  const date = x => typeof x === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x) && Number.isFinite(Date.parse(x));
  requireOk(date(from) && date(to) && Date.parse(from) < Date.parse(to) && Date.parse(to) <= now + 5000 &&
    Date.parse(to)-Date.parse(from) <= 86400000 && Date.parse(from) >= now-7*86400000, 'audit_v2_window_denied');
  requireOk(/^[1-9][0-9]{0,2}$/.test(limit || '') && Number(limit) <= 200 && (!cursor || ID.test(cursor)), 'audit_v2_bounds_denied');
  requireOk(action !== 'trace' || cursor, 'audit_v2_trace_id_required');
  return { version:2,action,workspace,from,to,limit:Number(limit),cursor:cursor || null };
}
const origin = `CASE WHEN lower(concat_ws(' ',e.origem_tipo,e.origem)) ~ 'telegram|teleradar' THEN 'telegram'
 WHEN lower(concat_ws(' ',e.origem_tipo,e.origem)) ~ 'clonador' THEN 'clonador'
 WHEN lower(concat_ws(' ',e.origem_tipo,e.origem)) ~ 'radar|whatsapp' THEN 'whatsapp' ELSE 'unclassified' END`;
const scopedEvents = `WITH events AS MATERIALIZED (
 SELECT e.id,e.grupo_id,e.grupo_nome,e.capturado_em,e.marketplace_detectado,${origin} AS origin
 FROM public.engine_eventos_brutos e WHERE e.capturado_em >= $2::timestamptz AND e.capturado_em < $3::timestamptz
 AND ($1::text IS NULL OR EXISTS (SELECT 1 FROM public.engine_jobs_cliente scope_job WHERE scope_job.evento_id=e.id AND scope_job.cliente_id=$1)))`;
const jobs = `WITH jobs AS MATERIALIZED (SELECT j.id,j.evento_id,j.oferta_id,j.cliente_id,j.marketplace,j.status,j.motivo_final,j.criado_em
 FROM public.engine_jobs_cliente j WHERE j.cliente_id=$1 AND j.criado_em >= $2::timestamptz AND j.criado_em < $3::timestamptz)`;
// Closed SQL templates only. Aggregates cover the entire bounded interval, never
// a preliminary LIMIT of jobs. Listed rows use an immutable ID cursor.
const sql = Object.freeze({
  captures: scopedEvents + ` SELECT origin,grupo_id AS group_id,grupo_nome AS group_name,count(*)::int AS events,
   min(capturado_em) AS first_at,max(capturado_em) AS last_at,count(*) OVER()::int AS result_groups
   FROM events GROUP BY origin,grupo_id,grupo_nome ORDER BY origin,grupo_id LIMIT $4`,
  events: scopedEvents + ` SELECT id AS event_id,origin,grupo_id AS group_id,grupo_nome AS group_name,marketplace_detectado AS marketplace,capturado_em
   FROM events WHERE ($5::bigint IS NULL OR id<$5) ORDER BY id DESC LIMIT $4`,
  jobs: jobs + ` SELECT id AS job_id,evento_id AS event_id,oferta_id AS offer_id,cliente_id AS workspace_id,marketplace,status,motivo_final AS reason,criado_em
   FROM jobs WHERE ($5::bigint IS NULL OR id<$5) ORDER BY id DESC LIMIT $4`,
  reasons: jobs + ` SELECT ${origin} AS origin,j.marketplace,j.status,j.motivo_final AS reason,count(*)::int AS jobs,count(*) OVER()::int AS result_groups
   FROM jobs j JOIN public.engine_eventos_brutos e ON e.id=j.evento_id GROUP BY ${origin},j.marketplace,j.status,j.motivo_final ORDER BY jobs DESC,origin,j.marketplace,j.status,j.motivo_final LIMIT $4`,
  imports: jobs + ` SELECT j.marketplace,p.etapa AS stage,p.status,p.motivo AS reason,count(*)::int AS processings,count(*) OVER()::int AS result_groups
   FROM jobs j JOIN public.engine_processamentos p ON p.job_id=j.id
   GROUP BY j.marketplace,p.etapa,p.status,p.motivo ORDER BY processings DESC,j.marketplace,p.etapa,p.status,p.motivo LIMIT $4`,
  offers: jobs + ` SELECT j.id AS job_id,j.evento_id AS event_id,o.id AS offer_id,j.cliente_id AS workspace_id,o.marketplace,o.categoria AS category,
   o.status,o.motivo_status AS reason,o.preco AS price,o.imagem IS NOT NULL AND btrim(o.imagem)<>'' AS image_recorded,
   o.metadata->>'imagemFonte' AS image_source,o.metadata->>'identidadeConfirmada' AS identity_confirmed
   FROM jobs j JOIN public.engine_ofertas o ON o.id=j.oferta_id AND o.evento_id=j.evento_id
   WHERE ($5::bigint IS NULL OR j.id<$5) ORDER BY j.id DESC LIMIT $4`,
  work: jobs + ` SELECT t.id AS task_id,t.marketplace,t.capability,t.status,t.attempts,t.updated_at
   FROM public.local_worker_tasks t
   WHERE ($5::bigint IS NULL OR t.id<$5) AND t.updated_at >= $2::timestamptz AND t.updated_at < $3::timestamptz
   AND EXISTS (SELECT 1 FROM jobs j JOIN public.engine_links l ON l.evento_id=j.evento_id
    WHERE t.marketplace=j.marketplace AND t.source_url IN (l.url_original,l.url_normalizada,l.url_expandida))
   ORDER BY t.id DESC LIMIT $4`,
  queue: jobs + ` SELECT q.id AS queue_id,j.id AS job_id,j.evento_id AS event_id,j.oferta_id AS offer_id,q.workspace_id,q.origem_fluxo AS origin,q.status,q.created_at,q.terminal_at
   FROM jobs j JOIN public.engine_universal_queue_items q ON q.job_id=j.id AND q.workspace_id=j.cliente_id AND q.evento_id=j.evento_id AND q.oferta_id=j.oferta_id
   WHERE ($5::bigint IS NULL OR q.id<$5) ORDER BY q.id DESC LIMIT $4`,
  acks: jobs + ` SELECT d.id AS destination_row_id,q.id AS queue_id,j.id AS job_id,j.evento_id AS event_id,q.workspace_id,d.destination_id,d.channel,d.status,
   d.terminal_reason AS reason,d.confirmed_at,d.status='sent' AND d.confirmed_at IS NOT NULL AND nullif(btrim(d.provider_message_id),'') IS NOT NULL
   AND nullif(btrim(d.confirmation_key),'') IS NOT NULL AS factual_ack
   FROM jobs j JOIN public.engine_universal_queue_items q ON q.job_id=j.id AND q.workspace_id=j.cliente_id AND q.evento_id=j.evento_id AND q.oferta_id=j.oferta_id
   JOIN public.engine_universal_queue_destinations d ON d.queue_item_id=q.id AND d.workspace_id=q.workspace_id AND d.operation_epoch_started_at=q.operation_epoch_started_at
   WHERE ($5::bigint IS NULL OR d.id<$5) ORDER BY d.id DESC LIMIT $4`,
  trace: jobs + ` SELECT p.id AS processing_id,j.id AS job_id,j.evento_id AS event_id,j.oferta_id AS offer_id,j.cliente_id AS workspace_id,j.marketplace,
   p.etapa AS stage,p.status,p.motivo AS reason,p.criado_em FROM jobs j JOIN public.engine_processamentos p ON p.job_id=j.id
   WHERE j.evento_id=$5::bigint ORDER BY p.id DESC LIMIT $4`,
});
function project(row, salt) {
  const ref = value => crypto.createHmac('sha256',salt).update(String(value)).digest('hex').slice(0,20);
  const out = {};
  for (const [key,value] of Object.entries(row)) {
    if (value == null || typeof value === 'boolean') {out[key]=value;continue;}
    if (value instanceof Date) {out[key]=value.toISOString();continue;}
    if (typeof value === 'number' && Number.isFinite(value)) {out[key]=value;continue;}
    if (['workspace_id','group_id','group_name','destination_id'].includes(key)) {out[key.replace(/_name$/,'_name_ref')]=ref(value);if(key==='group_name')out.group_label=label(value);continue;}
    if(key==='category'){out[key]=label(value);continue;}
    if (/(?:^|_)id$/.test(key) && ID.test(String(value))) {out[key]=String(value);continue;}
    if (key==='price' && /^\d{1,12}(?:\.\d{1,2})?$/.test(String(value))) {out[key]=String(value);continue;}
    if (/^[a-zA-Z][a-zA-Z0-9_.:-]{0,119}$/.test(String(value)) && !/secret|token|password|cookie|bearer|tel_|eyJ/i.test(String(value))) {
      out[key]=String(value);
    } else {out[key]=null;out[key+'_ref']=ref(value);}
  }
  return out;
}
async function run({ pool,cfg,parsed,invokeHost }) {
  requireOk(cfg.enabled !== false && Array.isArray(cfg.workspaces),'invalid_audit_profile');
  requireOk(parsed.workspace==='platform' ? (['captures','events',...HOST].includes(parsed.action) && cfg.platformRead===true) : cfg.workspaces.includes(parsed.workspace),'workspace_denied');
  if (parsed.action === 'operation-result') requireOk(parsed.workspace === 'platform' && cfg.operationRead === true, 'audit_operation_scope_denied');
  if (HOST.has(parsed.action)) {
    requireOk(cfg.hostRead===true && typeof invokeHost==='function','audit_host_read_denied');
    return invokeHost(parsed);
  }
  const client=await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='2000ms'");
    const values=[parsed.workspace==='platform'?null:parsed.workspace,parsed.from,parsed.to,parsed.limit+1];
    if (!['captures','reasons','imports'].includes(parsed.action)) values.push(parsed.cursor);
    const result=await client.query(sql[parsed.action],values);
    await client.query('COMMIT');
    const truncated=result.rows.length>parsed.limit;
    const rows=result.rows.slice(0,parsed.limit).map(r=>project(r,cfg.salt));
    const cursorKey={events:'event_id',jobs:'job_id',offers:'job_id',work:'task_id',queue:'queue_id',acks:'destination_row_id'}[parsed.action];
    return {ok:true,readOnly:true,action:parsed.action,from:parsed.from,to:parsed.to,limit:parsed.limit,truncated,
      nextCursor:truncated&&cursorKey?String(rows.at(-1)[cursorKey]):null,rows,observedAt:new Date().toISOString(),
      semantics:parsed.action==='work'?'same-origin-link evidence; task is shared evidence, not exclusive workspace ownership':
        ['captures','reasons','imports'].includes(parsed.action)?'whole-interval cohort aggregates, outcomes as observedAt; result groups may be truncated':'listed cohort records; not whole-interval totals'};
  } catch(e) {
    await client.query('ROLLBACK').catch(()=>{});
    throw Object.assign(new Error('audit_query_unavailable'),{maintenanceReason:e.code==='57014'?'audit_query_timeout':e.code==='42703'?'audit_schema_incompatible':'audit_query_unavailable'});
  } finally {client.release();}
}
module.exports={parse,run,project,sql,HOST,label};
