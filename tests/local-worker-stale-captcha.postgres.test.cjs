"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Pool } = require("pg");
const { criarLocalWorkerRepository } = require("../modules/local-worker/local-worker.repository");

const connectionString = String(process.env.LOCAL_WORKER_TEST_DATABASE_URL || process.env.TEST_DATABASE_URL || "").trim();
if (!connectionString) throw new Error("LOCAL_WORKER_TEST_DATABASE_URL_REQUIRED");
if (process.env.DATABASE_URL) throw new Error("PRODUCTION_DATABASE_URL_FORBIDDEN");
const parsed = new URL(connectionString);
if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("POSTGRES_URL_REQUIRED");
if (!["127.0.0.1", "localhost", "::1"].includes(parsed.hostname)) {
  throw new Error("DISPOSABLE_LOOPBACK_POSTGRES_REQUIRED");
}

const schema = `worker_stale_captcha_${randomUUID().replace(/-/g, "")}`;
const admin = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 2000 });
const pool = new Pool({
  connectionString,
  max: 4,
  connectionTimeoutMillis: 2000,
  options: `-c search_path=${schema},public`
});

async function main() {
  await admin.query(`CREATE SCHEMA ${schema}`);
  const repo = criarLocalWorkerRepository({ pool });
  assert.equal((await repo.ensureSchema()).ok, true);
  await pool.query(`CREATE TABLE engine_ofertas(id bigint PRIMARY KEY, marketplace text,status text,imagem text,metadata jsonb);
    CREATE TABLE engine_jobs_cliente(id bigint PRIMARY KEY,cliente_id text,marketplace text,status text,metadata jsonb);
    CREATE TABLE engine_universal_queue_items(id bigint PRIMARY KEY,workspace_id text,oferta_id bigint,status text,terminal_at timestamptz,item_payload jsonb)`);

  const created = await repo.garantirTask({
    type: "identidade_oficial",
    marketplace: "mercadolivre",
    productId: "MLB7329175430",
    sourceUrl: "https://produto.mercadolivre.com.br/MLB7329175430-produto",
    capability: "ml_identity_v1",
    idempotencyKey: "fixture:stale-captcha:mlb7329175430",
    maxAttempts: 3,
    ttlMs: 10 * 60 * 1000
  });
  assert.equal(created.ok, true);
  assert.equal(created.task.status, "pending");

  const first = await repo.claim({ workerId: "worker-ml", capabilities: ["ml_identity_v1"], leaseMs: 60_000 });
  assert.equal(first.ok, true);
  assert.ok(first.task);
  const beat = await repo.heartbeat({ taskId: first.task.id, workerId: "worker-ml", leaseToken: first.task.leaseToken, leaseMs: 60_000 });
  assert.equal(beat.ok, true, "heartbeat deve manter o lease observável");

  const stale = await repo.falhar({
    taskId: first.task.id,
    workerId: "worker-ml",
    leaseToken: first.task.leaseToken,
    motivo: "ml_identity_resultado_stale_timestamp_expirado",
    metadata: { etapa: "envio_resultado", statusHttp: 422, retryable: true }
  });
  assert.equal(stale.ok, true);
  assert.equal(stale.task.status, "pending", "stale permite nova coleta, não reenvio da coleta vencida");
  assert.equal(stale.task.resultMetadata.motivo, "ml_identity_resultado_stale_timestamp_expirado");

  const second = await repo.claim({ workerId: "worker-ml", capabilities: ["ml_identity_v1"], leaseMs: 60_000 });
  assert.equal(second.ok, true);
  assert.ok(second.task);
  const captcha = await repo.falhar({
    taskId: second.task.id,
    workerId: "worker-ml",
    leaseToken: second.task.leaseToken,
    motivo: "ml_pdp_captcha",
    metadata: { etapa: "consulta_pdp", statusHttp: 200, terminal: true, retryable: false }
  });
  assert.equal(captcha.ok, true);
  assert.equal(captcha.task.status, "failed", "CAPTCHA terminal não deve ser reenfileirado");
  assert.equal(captcha.task.resultMetadata.terminal, true);
  assert.equal(captcha.task.resultMetadata.retryable, false);

  // Magalu: the existing transaction owns lease, local materialization and cache.
  const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
  const sharp = require("sharp");
  const { criarLocalWorkerService } = require("../modules/local-worker/local-worker.service");
  const storage = require("../modules/identidade-visual-ofertas/storage");
  const renderer = require("../modules/identidade-visual-ofertas/renderer");
  const gc = require("../modules/engine/auto-clean/gc-media-physical.service");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "magalu-pg17-image-"));
  const originalPath = storage.caminhoRenderizado;
  const previousOwners = process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;
  process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS = "owner-fixture";
  try {
    const first=await pool.connect(), second=await pool.connect();
    try {
      await first.query('BEGIN'); await second.query('BEGIN');
      await first.query('SELECT pg_advisory_xact_lock(1329677401, 1296123719)');
      assert.equal((await second.query('SELECT pg_try_advisory_xact_lock(1329677401, 1296123719) AS acquired')).rows[0].acquired,false);
      await first.query('COMMIT');
      assert.equal((await second.query('SELECT pg_try_advisory_xact_lock(1329677401, 1296123719) AS acquired')).rows[0].acquired,true);
    } finally { await first.query('ROLLBACK').catch(()=>{}); await second.query('ROLLBACK').catch(()=>{}); first.release();second.release(); }
    const renderDir = path.join(temp, "identidade-visual-ofertas", "clientes", "owner-fixture", "renderizados");
    storage.caminhoRenderizado = (_owner, key) => ({ path: path.join(renderDir, key + ".png"),
      relativo: "clientes/owner-fixture/renderizados/" + key + ".png", url: "https://fixture.invalid/" + key });
    const productId = "234587800", imageUrl = "https://a-static.mlcdn.com.br/280x210/fixture/magazineluiza/234587800/image.jpg";
    await repo.garantirTask({ type: "imagem_oficial", marketplace: "magalu", productId,
      technicalSlug: "d1egopc", sourceUrl: "https://www.magazineluiza.com.br/fralda/p/234587800/",
      capability: "magalu_image_v1", idempotencyKey: "fixture:magalu:bytes", ttlMs: 15 * 60_000 });
    const claimed = await repo.claim({ workerId: "worker-magalu", capabilities: ["magalu_image_v1"] });
    assert(claimed.task);
    const bytes = await sharp({ create: { width: 32, height: 24, channels: 3, background: "white" } }).jpeg().toBuffer();
    const digest = crypto.createHash("sha256").update(bytes).digest("hex");
    const worker = { ok: true, workerType: "dedicated", ownerId: "owner-fixture", workerId: "worker-magalu", capabilities: ["magalu_image_v1"] };
    const service = criarLocalWorkerService({ repository: repo, dedicatedOwnerIds: ["owner-fixture"],
      fetchFn: async () => { throw Error("NETWORK_FORBIDDEN"); } });
    const request = { worker, taskId: claimed.task.id, leaseToken: claimed.task.leaseToken,
      marketplace: "magalu", productId, imagemOficialUrl: imageUrl,
      imagemLocal: { base64: bytes.toString("base64"), bytes: bytes.length, sha256: digest, mimeType: "image/jpeg" },
      provaTecnica: { origem: "local_first_party", source: "magazinevoce_busca", productId, skuConfirmado: true,
        hrefConfirmado: true, hrefProduto: "https://www.magazinevoce.com.br/d1egopc/fralda/p/234587800/",
        hostFinal: "a-static.mlcdn.com.br", imagemOficialUrl: imageUrl, provenance: "local_worker.magalu_image_v1",
        capability: "magalu_image_v1", contractVersion: 1, statusHttp: 200, contentType: "image/jpeg",
        checkedAt: new Date().toISOString(), sha256Imagem: digest, bytesImagem: bytes.length } };
    assert.equal((await service.resultado({ ...request, leaseToken: "wrong-fixture" })).motivo, "lease_invalido");
    assert(!fs.existsSync(renderDir), "invalid lease cannot write the image");
    const failed = await repo.completar({ taskId: claimed.task.id, workerId: worker.workerId, leaseToken: claimed.task.leaseToken,
      imageUrl, persistirImagem: async () => { throw Error("fixture_storage_failure"); } });
    assert.equal(failed.ok, false);
    assert.equal((await repo.obterTask(claimed.task.id)).status, "leased");
    assert.equal(await repo.obterCache({ marketplace: "magalu", productId }), null, "materialization failure rolls back cache");
    assert.equal((await service.resultado(request)).ok, true);
    const cache = await repo.obterCache({ marketplace: "magalu", productId });
    assert.equal(cache.imageUrl, imageUrl);
    assert.equal(cache.proof.imagemMaterializada.sha256Original, digest);
    assert(!JSON.stringify(cache).includes("base64"));
    const before = fs.statSync(path.join(temp, "identidade-visual-ofertas", cache.proof.imagemMaterializada.arquivo)).mtimeMs;
    assert.equal((await service.resultado(request)).idempotente, true);
    assert.equal(fs.statSync(path.join(temp, "identidade-visual-ofertas", cache.proof.imagemMaterializada.arquivo)).mtimeMs, before);
    const renderedSource = await renderer.baixarImagemComoBuffer(imageUrl, { httpClient: { get() { throw Error("VPS_403"); } } });
    assert.deepEqual(await sharp(renderedSource).raw().toBuffer(), await sharp(bytes).raw().toBuffer());
    await pool.query("UPDATE local_worker_image_cache SET expires_at=NOW()-INTERVAL '1 second' WHERE marketplace='magalu' AND product_id=$1", [productId]);
    assert.equal(await repo.obterCache({ marketplace: "magalu", productId }), null);
    const summary = await gc.runMediaPhysical({ dataDir: temp, targetId: "worker-source:owner-fixture", execute: false, magaluReferencePool: pool,
      nowMs: Date.now() + gc.RETENTION_MS + 1000, maxDurationMs: 2000 });
    assert.equal(summary.target, "worker-source:owner-fixture");
    assert.equal(summary.candidates, 1, "existing physical cleaner discovers the source PNG after retention");
    assert.equal(summary.dryRun, true);
    console.log("magalu-pg17: invalid lease, materialization rollback, cache, idempotency, offline renderer, expiry and existing cleanup PASS");
  } finally {
    storage.caminhoRenderizado = originalPath;
    if (previousOwners === undefined) delete process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;
    else process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS = previousOwners;
    assert(path.resolve(temp).startsWith(path.resolve(os.tmpdir()) + path.sep));
    assert(path.basename(temp).startsWith("magalu-pg17-image-"));
    fs.rmSync(temp, { recursive: true, force: true });
  }

  // Additional read-only reference proof; the schema is the same disposable fixture.
  const {referenciasMagaluWorkerPostgres}=require('../modules/engine/auto-clean/gc-social-reference-index');
  const {chavesFonteMagaluEmValor}=require('../modules/engine/auto-clean/gc-reference-index');
  const refUrl='https://a-static.mlcdn.com.br/280x210/ref/magazineluiza/234587800/test.jpg';
  const refKey=chavesFonteMagaluEmValor(refUrl)[0];
  const sourceTemp=require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'magalu-shared-pg-'));
  const sourceFs=require('node:fs'),sourcePath=require('node:path'),sourceGc=require('../modules/engine/auto-clean/gc-media-physical.service');
  const savedEnv={};
  const scopeEnv={LOCAL_WORKER_DEDICATED_OWNER_IDS:'owner_fixture',OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_RELEASE:'approved',
    OPTIMUS_AUTO_CLEAN_MEDIA_SCOPES:'identity:owner_fixture',OPTIMUS_AUTO_CLEAN_MEDIA_DELETE_RELEASE:undefined,
    OPTIMUS_AUTO_CLEAN_MEDIA_SCOPED_UNLINK_RELEASE:undefined,OPTIMUS_AUTO_CLEAN_MEDIA_UNLINK_SCOPES:undefined};
  for(const [k,v]of Object.entries(scopeEnv)){savedEnv[k]=process.env[k];if(v===undefined)delete process.env[k];else process.env[k]=v;}
  try {
  const sourceDir=sourcePath.join(sourceTemp,'identidade-visual-ofertas/clientes/owner_fixture/worker-fontes');
  sourceFs.mkdirSync(sourceDir,{recursive:true});const sourceFile=sourcePath.join(sourceDir,refKey+'.png');sourceFs.writeFileSync(sourceFile,'synthetic PNG');
  const aged=new Date(Date.now()-sourceGc.RETENTION_MS-1000);sourceFs.utimesSync(sourceFile,aged,aged);
  for(const source of ['offer','reprocess','queue','sending']){
    await pool.query('TRUNCATE engine_universal_queue_items,engine_jobs_cliente,engine_ofertas');
    if(source==='offer')await pool.query("INSERT INTO engine_ofertas VALUES(1,'magalu','fila',$1,'{}')",[refUrl]);
    if(source==='reprocess')await pool.query("INSERT INTO engine_jobs_cliente VALUES(1,'different_workspace','magalu','aguardando_enriquecimento_local',$1)",[JSON.stringify({imagemOriginal:refUrl})]);
    if(source==='queue'||source==='sending'){
      await pool.query("INSERT INTO engine_ofertas VALUES(1,'magalu','expirada','','{}')");
      await pool.query('INSERT INTO engine_universal_queue_items VALUES(1,$1,1,$2,NULL,$3)', ['different_workspace',source==='queue'?'pending':'partial',JSON.stringify({imagemOriginal:refUrl})]);
    }
    const result=await referenciasMagaluWorkerPostgres({pool});
    assert.equal(result.complete,true,source);assert(result.refs.has(refKey),source+' must protect its shared source');
    const gcResult=await sourceGc.runMediaPhysical({dataDir:sourceTemp,targetId:'worker-source:owner_fixture',execute:true,magaluReferencePool:pool});
    assert.equal(gcResult.referenceComplete,true,source);assert.equal(gcResult.quarantined,0);assert.equal(gcResult.removed,0);
    assert(sourceFs.existsSync(sourceFile),source+' PNG must remain available');
  }
  await pool.query("INSERT INTO engine_jobs_cliente VALUES(2,'third_workspace','magalu','unknown_status','{}')");
  assert.equal((await referenciasMagaluWorkerPostgres({pool})).complete,false,'unknown/unmapped consumer must block');
  await pool.query('DELETE FROM engine_jobs_cliente');
  await pool.query("INSERT INTO engine_jobs_cliente SELECT n,'third_workspace','magalu','pendente',$1 FROM generate_series(1,201)n",[JSON.stringify({imagem:refUrl})]);
  assert.equal((await referenciasMagaluWorkerPostgres({pool})).complete,false,'truncated inventory must block');
  } finally {
    for(const[k,v]of Object.entries(savedEnv))if(v===undefined)delete process.env[k];else process.env[k]=v;
    assert(sourcePath.resolve(sourceTemp).startsWith(sourcePath.resolve(require('node:os').tmpdir())+sourcePath.sep));
    sourceFs.rmSync(sourceTemp,{recursive:true,force:true});
  }
  console.log('magalu-shared-postgres: offer, cross-workspace queue, sending, reprocessing, unknown consumer and row budget PASS');
  console.log("local-worker-stale-captcha.postgres.test.cjs: ok");
}

main()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(async () => {
    await pool.end().catch(() => {});
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await admin.end().catch(() => {});
  });
