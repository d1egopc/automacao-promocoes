// Disposable PG17 only. Fixture database, catalog identifiers and local source hash.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const data = JSON.parse(Buffer.from(process.argv[2], 'base64').toString());
const index = 'idx_auto_clean_ofertas_terminal_age_id_v1';
const queue = 'idx_auto_clean_uq_oferta_id_v1';
const priorHash='0c712e4d599e74ad6418b6a07689274b210c95e0722b4f0ea18d89fe38f2efb2';
const out = value => console.log('G72_SQL '+JSON.stringify(value));
const check = (value, reason) => { if (!value) throw new Error(reason); };


const linkStage=data.stage==='links';
check(linkStage || data.stage==='ofertas','etapa_invalida');
const targets=linkStage?[
  {name:'idx_auto_clean_links_age_id_v1',table:'engine_links',keys:['criado_em','id']},
  {name:'idx_auto_clean_uq_evento_id_v1',table:'engine_universal_queue_items',keys:['evento_id']}
]:[{name:index,table:'engine_ofertas',expected:priorHash}];
let step='preflight',batch=null,active;
function announce(phase,fields={}) {
  out({phase,etapa:step,lote:batch,indice:active,...fields});
}
function planSummary(plan) {
  const indices=new Set(), scans=[];
  function visit(n) {
    if(n['Index Name']) indices.add(n['Index Name']);
    if(['Sort','Seq Scan'].includes(n['Node Type'])) scans.push({tipo:n['Node Type'],tabela:n['Relation Name'],linhas:n['Plan Rows']});
    for(const child of n.Plans||[])visit(child);
  }
  visit(plan);
  return {indices:[...indices],scans};
}
async function validate(c) {
  const source=linkStage?data.links:data.native;
  const match=source.sql.match(/^\s*WITH candidatos AS \(\s*(SELECT [ol]\.id[\s\S]+?)\s+FOR UPDATE SKIP LOCKED\s+LIMIT \$3\s*\), (?:ofertas_removidas|links_removidos) AS \(/);
  check(match && source.params[0]===168 && !/DELETE|FOR UPDATE|;/.test(match[1]),'consulta_nativa_divergiu');
  const selection=match[1]+' LIMIT $3';
  const times=[];
  active=undefined;
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await c.query("SET LOCAL lock_timeout='100ms'");
  for(const limit of [1,32]) {
    batch=limit;
    const args=[168,source.params[1],limit];
    await c.query("SET LOCAL statement_timeout='1000ms'");
    for(const [label,sql] of [['plano_nativo',source.sql],['plano_ids',selection]]) {
      step=label;
      announce('inicio');
      const plan=(await c.query('EXPLAIN (FORMAT JSON) '+sql,args)).rows[0]['QUERY PLAN'][0].Plan;
      const summary=planSummary(plan);
      announce('plano',summary);
      if(label==='plano_nativo')check(targets.every(t=>summary.indices.includes(t.name)),'plano_sem_indice_aprovado');
    }
    step='ids';
    announce('inicio');
    const start=performance.now();
    const ids=(await c.query(selection,args)).rows.map(r=>r.id);
    const middle=performance.now();
    check(ids.length<=limit && new Set(ids).size===ids.length && ids.every(id=>/^\d+$/.test(String(id))),'ids_invalidos');
    step='bytes';
    announce('inicio',{qtd:ids.length,idsMs:Math.round(middle-start)});
    const left=Math.floor(1000-(performance.now()-start));
    check(left>0,'orcamento_ids_esgotado');
    await c.query("SET LOCAL statement_timeout='"+left+"ms'");
    const result=(await c.query('SELECT count(*)::int AS qtd,coalesce(sum(pg_column_size(t.*)),0)::bigint AS bytes FROM public.'+
      targets[0].table+' t WHERE id=ANY($1::bigint[])',[ids])).rows[0];
    const end=performance.now();
    check(result.qtd===ids.length && (ids.length===0 || Number(result.bytes)>0),'contagem_divergiu');
    const measurement={limite:limit,elegiveis:result.qtd,bytesLogicos:Number(result.bytes),idsMs:Math.round(middle-start),
      bytesMs:Math.round(end-middle),ms:Math.ceil(end-start)};
    announce('medido',measurement);
    check(end-start<1000,'orcamento_total_esgotado');
    times.push(measurement);
  }
  await c.query('ROLLBACK');
  return times;
}
async function build(watch,c,progress,t) {
  let finished=false;
  let failure;
  let lastChange=performance.now();
  let lastReport=0;
  let lastSignature;
  const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  async function cancelOwnBuild(reason) {
    const cancelled=await watch.query(`SELECT pg_cancel_backend(pid) AS ok FROM pg_stat_activity
      WHERE pid=$1 AND datname=current_database() AND usename=current_user AND state='active'
      AND query=left($2::text,length(query)) AND length(query)>70`,[pid,t.up]);
    if(cancelled.rows[0]?.ok) out({phase:'ddl_interrompido',motivo:reason});
    return cancelled.rows[0]?.ok;
  }
  // Migration only. The application and validation query budgets are independent.
  await c.query("SET statement_timeout='360s'");
  const work=c.query(t.up).catch(e=>{failure=e;}).finally(()=>{finished=true;});
  while (!finished) {
    await Promise.race([work,new Promise(done=>setTimeout(done,5000).unref())]);
    if (finished) break;
    try {
      const result=await watch.query(`SELECT phase,blocks_done,blocks_total,tuples_done,lockers_done,
          index_relid::text AS oid, EXISTS(SELECT FROM pg_stat_activity a
            WHERE a.datid=p.datid AND a.wait_event_type='Lock' AND p.pid=ANY(pg_blocking_pids(a.pid))
            AND a.query_start<now()-interval '3 seconds') AS bloqueio
          FROM pg_stat_progress_create_index p
          WHERE pid=$1 AND relid=$2::regclass AND command='CREATE INDEX CONCURRENTLY'`,[pid,'public.'+t.table]);
      const row=result.rows[0];
      if (row?.oid && row.oid!=='0') progress.oid=row.oid;
      const signature=JSON.stringify(row);
      const now=performance.now();
      if(row && signature!==lastSignature) {
        lastChange=now;
        lastSignature=signature;
      }
      if(row && now-lastReport>=30000) {
        out({...row,etapa:row.phase,phase:'progresso_ddl'});
        lastReport=now;
      }
      if(row?.bloqueio || now-lastChange>=60000) {
        if(await cancelOwnBuild(row?.bloqueio?'bloqueio':'sem_progresso')) break;
      }
    } catch(err) {
      out({phase:'monitor_indisponivel',codigo:err.code});
      await cancelOwnBuild('monitor_indisponivel').catch(()=>{});
      break;
    }
  }
  await work;
  if(failure) throw failure;
}

async function main() {
  assert.equal(hash(data.install), '5b1b82fcf1854dc9d17e9cca9327213e6faff4bcaf8a19d82cbc5a264caf5174');
  assert.equal(hash(data.revert), '58fee8c2eb4a058a64826c10b29322ea07ee641f93e2bf56bc1a43210aeae849');
  assert.equal(hash(JSON.stringify(data.native)), '165279bf8e08ace101f208f5d875147c1f789d1dc15d15ceaa5533b3dcdf608f');
  assert.equal(hash(JSON.stringify(data.links)), '003923f42b02568712eb5c1e769a614af6035e32d34309c8bcd5a7751f3e1404');
  assert.equal(data.native.coreSha256,
    '4114fb1837a5566a7337a59f356a00bbb36d6dc50e4a82c441f587f9a1c2b220');

  assert.equal(hash(data.up),'7ec2ef2f687342f4c7a1a88917681219d1fb272fad3106ad86df63655a6c2b3e');
  assert.equal(hash(data.down),'f8cf97b61517d81ec0002bf3560ec9f459ffff24249a04340d43e82581d52c91');
  targets.forEach((t,i)=>{
    t.up=linkStage?data.up.trim().split('\n')[i]:data.install;
    t.down=linkStage?data.down.trim().split('\n')[1-i]:data.revert;
    if(t.keys)t.expected=hash('CREATE INDEX '+t.name+' ON public.'+t.table+' USING btree ('+t.keys.join(', ')+')');
  });
  check(['apply','revert','check'].includes(data.mode),'modo_invalido');
  const pool = new (require('pg').Pool)({host:'127.0.0.1',port:55443,database:'auto_clean_fixture',user:'postgres',password:'disposable-ci-only'});
  const c = await pool.connect();
  const first = async (sql, args) => (await c.query(sql,args)).rows[0];
  async function lookup(name) {
    return first(`SELECT i.indexrelid::text AS oid, i.indisvalid AND i.indisready AND i.indislive AS ok,
      i.indisvalid AS valid,i.indisready AS ready,i.indislive AS live,i.indisunique AS unique_key,
      pg_get_indexdef(i.indexrelid) AS def,
      i.indrelid='public.engine_ofertas'::regclass AS offers,
      i.indrelid='public.engine_universal_queue_items'::regclass AND i.indpred IS NULL
      AND i.indnkeyatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='oferta_id' AND a.amname='btree' AS queue_key
      FROM pg_index i JOIN pg_class t ON i.indexrelid=t.oid JOIN pg_am a ON a.oid=t.relam
      WHERE i.indexrelid=to_regclass($1)`, ['public.'+name]);
  }

  const own=[];
  let watch;
  async function revert(identity) {
    const target=targets.find(t=>t.name===identity.name);
    check(target && identity.defHash===target.expected,'definicao_reversao_divergiu');
    const found=await lookup(target.name);
    check(found && !found.unique_key && found.oid===identity.oid && hash(found.def)===identity.defHash,'identidade_reversao_divergiu');
    if(identity.valido===false)check(!found.valid && found.live,'indice_mudou');
    await c.query("SET statement_timeout='120s'");
    await c.query("SET lock_timeout='1s'");
    await c.query(target.down);
    check(!await lookup(target.name),'indice_persistiu');
    out({phase:'revertido',name:target.name,oid:identity.oid});
  }
  try {
    await c.query("SET search_path=pg_catalog,public");
    await c.query("SET statement_timeout='1000ms'");
    await c.query("SET lock_timeout='100ms'");
    check((await first("SELECT pg_try_advisory_lock(716721,72) AS ok")).ok,'migracao_ocupada');
    const meta=await first(`SELECT current_database() AS db,
      (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS db_oid,
      current_setting('server_version_num')::int/10000 AS major,
      pg_is_in_recovery() AS replica, current_setting('default_tablespace') AS default_space,
      (SELECT dattablespace=1663 FROM pg_database WHERE datname=current_database()) AS default_db_space,
      (SELECT reltablespace=0 FROM pg_class WHERE oid='public.engine_ofertas'::regclass) AS default_table_space,
      pg_total_relation_size('public.engine_ofertas')::text AS bytes`);
    check(meta.major===17 && !meta.replica && meta.default_space==='' && meta.default_db_space && meta.default_table_space,'banco_ou_tablespace_divergiu');

    const dbHash=hash(meta.db),dbOid=meta.db_oid;
    check(meta.db==='auto_clean_fixture' && dbOid===data.fixtureDb,'banco_divergiu');
    const receipts=data.receipt;
    check(Array.isArray(receipts),'recibo_invalido');
    for(const r of receipts) {
      const t=targets.find(t=>t.name===r.name);
      check(t && r.dbHash===dbHash && r.dbOid===dbOid && r.defHash===t.expected,'recibo_divergiu');
      const found=await lookup(r.name);
      check(found && found.oid===r.oid && hash(found.def)===r.defHash && !found.unique_key,'indice_existente_sem_recibo_compativel');
      if(data.mode!=='revert')check(found.ok,'indice_invalido');
    }
    if(data.mode==='revert') {
      check(receipts.length,'sem_recibo');
      for(const item of [...receipts].reverse())await revert(item);
      return;
    }
    const qi=await lookup(queue);
    check(qi?.ok && qi.queue_key && qi.oid===data.fixtureQueue,'indice_fila_invalido');
    out({phase:'fila_validada',oid:qi.oid,valido:true,pronto:true,ativo:true});
    if(data.mode==='check') {
      check(targets.every(t=>receipts.some(r=>r.name===t.name)),'recibo_incompleto');
    } else {
      check(receipts.length===0,'aplicacao_repetida');
      let bytes=0;
      for(const t of targets) {
        active=t.name;
        const info=await first(`SELECT to_regclass($1) IS NULL AS absent, reltablespace=0 AS space_ok,
          pg_total_relation_size(oid)::text AS bytes FROM pg_class WHERE oid=$2::regclass`,['public.'+t.name,'public.'+t.table]);
        check(info?.absent && info.space_ok,'existe_ou_tablespace_divergiu');
        bytes+=Number(info.bytes);
        if(t.keys) {
          const other=await first(`SELECT EXISTS(SELECT FROM pg_index i JOIN pg_class k ON k.oid=i.indexrelid JOIN pg_am a ON a.oid=k.relam
            WHERE i.indrelid=$1::regclass AND i.indpred IS NULL AND a.amname='btree'
            AND i.indnkeyatts>=cardinality($2::text[]) AND ARRAY(SELECT pg_get_indexdef(i.indexrelid,n,true)
            FROM generate_series(1,cardinality($2::text[])) AS s(n))=$2::text[]) AS duplicate`,['public.'+t.table,t.keys]);
          check(!other.duplicate,'indice_equivalente');
        }
      }
      check(data.freeBytes>1.25*bytes,'espaco_insuficiente');
      watch=await pool.connect();
      await watch.query("SET statement_timeout='1000ms'");
      await watch.query('SELECT phase,blocks_done,blocks_total,tuples_done,lockers_done,index_relid FROM pg_stat_progress_create_index LIMIT 0');
      await c.query("SET maintenance_work_mem='32MB'");
      await c.query("SET max_parallel_maintenance_workers=0");
      for(const t of targets) {
        active=t.name;
        step='criacao';
        const load=await first(`SELECT EXISTS(SELECT FROM pg_stat_progress_create_index WHERE datid=(SELECT oid FROM pg_database
          WHERE datname=current_database())) AS building, EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database()
          AND pid<>pg_backend_pid() AND xact_start < now()-interval '60 seconds') AS old_xact`);
        check(!load.building && !load.old_xact && !await lookup(t.name),'pressao_ou_indice_ja_existe');
        announce('criacao_iniciada',{dbHash,dbOid});
        const progress={};
        try {
          await build(watch,c,progress,t);
        } catch(error) {
          const partial=await lookup(t.name).catch(()=>undefined);
          if(partial && !partial.valid && partial.live && partial.oid===progress.oid && hash(partial.def)===t.expected) {
            await revert({name:t.name,oid:partial.oid,defHash:t.expected,valido:false});
          } else if(partial) announce('inspecao_necessaria',{oid:partial.oid,defHash:hash(partial.def),valido:partial.ok});
          throw error;
        }
        await c.query("SET statement_timeout='1000ms'");
        const fresh=await lookup(t.name);
        check(fresh && !fresh.unique_key && hash(fresh.def)===t.expected &&
          (!progress.oid || progress.oid===fresh.oid),'indice_criado_nao_identificado');
        const entry={name:t.name,oid:fresh.oid,defHash:t.expected,dbHash,dbOid};
        own.push(entry);
        out({phase:'criado',...entry});
        check(fresh.ok,'indice_criado_invalido');
      }
    }
    const times=await validate(c);
    out({phase:'validado',selecao:times});
  } catch(e) {
    announce('interrupcao',{codigo:e.code||'validacao'});
    await c.query('ROLLBACK').catch(()=>{});
    for(const entry of own.reverse())await revert(entry);
    throw e;
  } finally {
    if(watch) watch.release(true);
    c.release(true);
    await pool.end();
  }
}
main().catch(e=>{
  out({phase:'falha',motivo:/^[a-z][a-z_]+$/.test(e.message)?e.message:(e.code||'preflight_ou_sql')});
  process.exitCode=1;
});
