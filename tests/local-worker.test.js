"use strict";

const assert = require("assert");
process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS = "owner-1";
const { criarLocalWorkerService } = require("../modules/local-worker/local-worker.service");
const { criarLocalWorkerRepository } = require("../modules/local-worker/local-worker.repository");
const { planoRetryImagemMagaluLocal } = require("../modules/engine/importer/importer.service");
let fixtureBytes;

function respostaImagem({ status = 200, url = "https://a-static.mlcdn.com.br/imagens/produto.jpg", contentType = "image/jpeg" } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: { get: nome => nome.toLowerCase() === "content-type" ? contentType : "" },
    body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(fixtureBytes)); c.close(); } })
  };
}

function criarRepoFake() {
  const state = { task: { id: "1", type: "imagem_oficial", marketplace: "magalu", productId: "241382400", capability: "magalu_image_v1", status: "leased", claimed_by: "worker-1", lease_token: "lease-1", lease_until: new Date(Date.now() + 60000).toISOString() }, completed: null, failed: null, guaranteePayload: null };
  return {
    state,
    ensureSchema: async () => ({ ok: true }),
    autenticarWorker: async token => token === "community"
      ? ({ ok: true, workerId: "worker-community", ownerId: "owner-common", workerType: "community", capabilities: [] })
      : ({ ok: true, workerId: "worker-1", ownerId: "owner-1", workerType: "dedicated", capabilities: ["magalu_image_v1"] }),
    registrarWorkerDedicated: async payload => ({ ok: true, workerId: payload.workerId || "worker-1", workerType: "dedicated", capabilities: payload.capabilities || [], expiresAt: new Date(Date.now() + 60000).toISOString() }),
    registrarWorkerCommunity: async payload => ({ ok: true, workerId: payload.workerId || "worker-community", workerType: "community", capabilities: payload.capabilities || [], expiresAt: new Date(Date.now() + 60000).toISOString() }),
    revogarWorker: async payload => ({ ok: true, workerId: payload.workerId }),
    claim: async () => ({ ok: true, task: state.task }),
    heartbeat: async () => ({ ok: true }),
    obterTask: async () => state.task,
    obterTaskAtiva: async () => state.task,
    completar: async payload => { state.completed = payload; return { ok: true, idempotente: false }; },
    falhar: async payload => { state.failed = payload; return { ok: true }; },
    garantirTask: async payload => { state.guaranteePayload = payload; return { ok: true, criada: true, task: { id: "2", status: "pending", capability: payload.capability } }; },
    obterCache: async () => ({ source: "local_first_party", imageUrl: "https://a-static.mlcdn.com.br/imagens/produto.jpg" }),
    status: async () => ({ ok: true, counts: { pending: 1 } })
  };
}

(async () => {
  fixtureBytes = await require("sharp")({ create: { width: 12, height: 6, channels: 3, background: "white" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const repo = criarRepoFake();
  const service = criarLocalWorkerService({ repository: repo, dedicatedOwnerIds: ["owner-1"], magaluTechnicalSlug: "d1egopc", fetchFn: async () => respostaImagem() });
  const worker = await service.autenticar("token");
  assert.strictEqual((await service.claim({ worker })).task.productId, "241382400");
  assert.strictEqual((await service.heartbeat({ worker, taskId: "1", leaseToken: "lease-1" })).ok, true);
  const resultado = await service.resultado({
    worker,
    taskId: "1",
    leaseToken: "lease-1",
    marketplace: "magalu",
    productId: "241382400",
    imagemOficialUrl: "https://a-static.mlcdn.com.br/imagens/produto.jpg",
    provaTecnica: { trustLevel: "community", origem: "local_first_party", productId: "241382400", skuConfirmado: true, hrefConfirmado: true, hrefProduto: "https://www.magazinevoce.com.br/d1egopc/produto/p/241382400/", hostFinal: "a-static.mlcdn.com.br" }
  });
  assert.strictEqual(resultado.ok, true);
  assert.strictEqual(repo.state.completed.imageUrl, "https://a-static.mlcdn.com.br/imagens/produto.jpg");
  const dedicado = await service.registrarWorker({ ownerId: "owner-1", workerId: "dedicado", workerType: "community" });
  assert.strictEqual(dedicado.workerType, "dedicated", "o cliente nao escolhe o trust level");
  const comum = await service.registrarWorker({ ownerId: "owner-common", workerId: "comum", workerType: "dedicated" });
  assert.strictEqual(comum.workerType, "community", "owner fora da allowlist permanece community");
  const workerCommunity = await service.autenticar("community");
  await assert.rejects(() => service.claim({ worker: workerCommunity }), /worker_nao_autorizado/);
  assert.strictEqual((await service.revogar({ worker })).ok, true);
  await assert.rejects(() => service.resultado({ worker, taskId: "1", leaseToken: "lease-1", marketplace: "magalu", productId: "outro", imagemOficialUrl: "https://a-static.mlcdn.com.br/imagens/produto.jpg", provaTecnica: { origem: "local_first_party", productId: "outro", skuConfirmado: true, hrefConfirmado: true } }), /product_id_divergente/);
  await assert.rejects(() => service.resultado({ worker, taskId: "1", leaseToken: "lease-1", marketplace: "magalu", productId: "241382400", imagemOficialUrl: "https://a-static.mlcdn.com.br/imagens/produto.jpg", provaTecnica: { origem: "local_first_party", productId: "241382400", skuConfirmado: true, hrefConfirmado: true, hrefProduto: "https://www.magazinevoce.com.br/d1egopc/produto/p/outro/" } }), /prova_href_produto_invalido/);
  await assert.rejects(() => service.resultado({ worker, taskId: "1", leaseToken: "lease-1", marketplace: "magalu", productId: "241382400", imagemOficialUrl: "https://evilmlcdn.com.br/imagens/produto.jpg", provaTecnica: { origem: "local_first_party", productId: "241382400", skuConfirmado: true, hrefConfirmado: true } }), /imagem_host_invalido/);

  const rowTask8 = {
    id: 8,
    type: "imagem_oficial",
    marketplace: "magalu",
    product_id: "afh3e1g80j",
    technical_slug: "d1egopc",
    status: "leased",
    capability: "magalu_image_v1",
    attempts: 3,
    max_attempts: 3
  };
  const repositoryPostgres = criarLocalWorkerRepository({
    pool: { query: async () => ({ rows: [rowTask8] }) }
  });
  const repoTask8 = criarRepoFake();
  repoTask8.obterTask = repositoryPostgres.obterTask;
  const serviceTask8 = criarLocalWorkerService({ repository: repoTask8, dedicatedOwnerIds: ["owner-1"], fetchFn: async () => respostaImagem() });
  const workerTask8 = await serviceTask8.autenticar("token");
  const task8Mapeada = await repositoryPostgres.obterTask("8");
  assert.strictEqual(task8Mapeada.productId, "afh3e1g80j", "product_id do PostgreSQL deve cruzar a fronteira como productId");
  assert.strictEqual(task8Mapeada.technicalSlug, "d1egopc");
  const resultadoTask8 = await serviceTask8.resultado({
    worker: workerTask8,
    taskId: "8",
    leaseToken: "lease-8",
    marketplace: "magalu",
    productId: "afh3e1g80j",
    imagemOficialUrl: "https://a-static.mlcdn.com.br/imagens/afh3e1g80j.jpg",
    provaTecnica: {
      origem: "local_first_party",
      productId: "afh3e1g80j",
      skuConfirmado: true,
      hrefConfirmado: true,
      hrefProduto: "https://www.magazinevoce.com.br/d1egopc/produto/p/afh3e1g80j/",
      hostFinal: "a-static.mlcdn.com.br"
    }
  });
  assert.strictEqual(resultadoTask8.ok, true, "task, resultado e prova com o mesmo productId devem concluir");
  assert.strictEqual(repoTask8.state.completed.proof.productId, "afh3e1g80j");
  await assert.rejects(() => serviceTask8.resultado({
    worker: workerTask8,
    taskId: "8",
    leaseToken: "lease-8",
    marketplace: "magalu",
    productId: "produto-divergente",
    imagemOficialUrl: "https://a-static.mlcdn.com.br/imagens/afh3e1g80j.jpg",
    provaTecnica: { origem: "local_first_party", productId: "afh3e1g80j", skuConfirmado: true, hrefConfirmado: true }
  }), /product_id_divergente/, "divergência real continua fail-closed");

  const task = await service.garantirImagemMagalu({ productId: "241382400", sourceUrl: "https://www.magazineluiza.com.br/p/241382400/" });
  assert.strictEqual(task.task.capability, "magalu_image_v1");
  assert.strictEqual(task.task.status, "pending");
  assert.strictEqual(repo.state.guaranteePayload.reutilizarCompleted, true, "completed com cache util deve ser reutilizada");
  const repoCacheExpirado = criarRepoFake();
  repoCacheExpirado.obterCache = async () => null;
  const serviceCacheExpirado = criarLocalWorkerService({ repository: repoCacheExpirado, dedicatedOwnerIds: ["owner-1"], magaluTechnicalSlug: "d1egopc", fetchFn: async () => respostaImagem() });
  await serviceCacheExpirado.garantirImagemMagalu({ productId: "241382400", sourceUrl: "https://www.magazineluiza.com.br/p/241382400/" });
  assert.strictEqual(repoCacheExpirado.state.guaranteePayload.reutilizarCompleted, false, "completed com cache expirado deve permitir nova task Magalu");
  assert.strictEqual((await service.obterTaskImagemMagalu({ productId: "241382400" })).task.status, "leased");
  assert.strictEqual((await service.obterImagemCache({ marketplace: "magalu", productId: "241382400" })).source, "local_first_party");
  const repoHttp = criarRepoFake();
  const serviceHttp = criarLocalWorkerService({ repository: repoHttp, dedicatedOwnerIds: ["owner-1"], fetchFn: async () => respostaImagem({ status: 403, contentType: "text/html" }) });
  const workerHttp = await serviceHttp.autenticar("token");
  await assert.rejects(() => serviceHttp.resultado({ worker: workerHttp, taskId: "1", leaseToken: "lease-1", marketplace: "magalu", productId: "241382400", imagemOficialUrl: "https://a-static.mlcdn.com.br/imagens/produto.jpg", provaTecnica: { origem: "local_first_party", productId: "241382400", skuConfirmado: true, hrefConfirmado: true, hrefProduto: "https://www.magazinevoce.com.br/d1egopc/produto/p/241382400/", hostFinal: "a-static.mlcdn.com.br" } }), /imagem_http_nao_confirmada/);
  assert.strictEqual(repoHttp.state.failed.motivo, "magalu_imagem_http_403");

  // Real G83 boundary: the dedicated Worker succeeds, while the VPS CDN GET is 403.
  // These are isolated HTTP fixtures, not proof of commercial delivery.
  const resolverMagalu = require("../optimus-capture/local-worker/magalu-image");
  const imageFralda = "https://a-static.mlcdn.com.br/280x210/fralda-turma-da-monica-baby-tam-p-3-a-5kg-30-unidades/magazineluiza/234587800/91dc41d594bca7e60b26dde585924801.jpg";
  const fetchAnterior = global.fetch;
  let comprovada;
  try {
    global.fetch = async () => respostaImagem({ url: imageFralda });
    comprovada = await resolverMagalu.provarImagem({ productId: "234587800", imagemOficialUrl: imageFralda,
      provaTecnica: { origem: "local_first_party", source: "magazinevoce_busca", productId: "234587800",
        skuConfirmado: true, hrefConfirmado: true, hrefProduto: "https://www.magazinevoce.com.br/d1egopc/fralda/p/234587800/" } });
    global.fetch = async () => respostaImagem({ status: 403, contentType: "text/html", url: imageFralda });
    await assert.rejects(() => resolverMagalu.provarImagem({ productId: "234587800", imagemOficialUrl: imageFralda,
      provaTecnica: comprovada.provaTecnica }), /magalu_imagem_http_nao_confirmada/);
  } finally { global.fetch = fetchAnterior; }
  assert.equal(comprovada.provaTecnica.statusHttp, 200);
  assert.equal(comprovada.provaTecnica.contentType, "image/jpeg");
  const repoLocal = criarRepoFake();
  repoLocal.state.task.productId = "234587800";
  let vpsRequests = 0;
  const serviceLocal = criarLocalWorkerService({ repository: repoLocal, dedicatedOwnerIds: ["owner-1"],
    fetchFn: async () => { vpsRequests++; return respostaImagem({ status: 403, contentType: "text/html" }); } });
  const payloadLocal = { worker, taskId: "1", leaseToken: "lease-1", ...comprovada };
  assert.equal((await serviceLocal.resultado(payloadLocal)).ok, true);
  assert.equal(vpsRequests, 0, "a prova local autenticada nao pode disparar GET na VPS");
  assert.equal(repoLocal.state.completed.imageUrl, imageFralda);
  assert.equal(repoLocal.state.completed.proof.statusHttp, 200);
  assert.equal(repoLocal.state.completed.proof.checkedAt, comprovada.provaTecnica.checkedAt);

  for (const adulteracao of [
    { statusHttp: 403 }, { statusHttp: "200" }, { contentType: "text/html" },
    { checkedAt: "invalido" }, { checkedAt: new Date(Date.now() - 11 * 60_000).toISOString() },
    { checkedAt: new Date(Date.now() + 60_000).toISOString() },
    { imagemOficialUrl: imageFralda + "?outra=imagem" }, { hostFinal: "outra.mlcdn.com.br" },
    { productId: "outro" }, { skuConfirmado: false }, { hrefConfirmado: false },
    { source: "documentacao" }, { provenance: "local_worker.ml_image_v1" }, { contractVersion: 2 },
    { capability: "ml_image_v1" }, { hrefProduto: "https://www.magazinevoce.com.br/d1egopc/outro/p/outro/" }
  ]) {
    repoLocal.state.completed = null;
    await assert.rejects(() => serviceLocal.resultado({ ...payloadLocal,
      provaTecnica: { ...comprovada.provaTecnica, ...adulteracao } }));
    assert.equal(repoLocal.state.completed, null);
    assert.equal(vpsRequests, 0, "prova adulterada nunca recorre ao GET legado");
  }
  await assert.rejects(() => serviceLocal.resultado({ ...payloadLocal, worker: workerCommunity }), /worker_nao_autorizado/);
  await assert.rejects(() => serviceLocal.resultado({ ...payloadLocal, worker: { ...worker, ownerId: "outro" } }), /worker_dedicated_nao_autorizado/);
  await assert.rejects(() => serviceLocal.resultado({ ...payloadLocal, worker: { ...worker, capabilities: [] } }), /capability_nao_autorizada/);
  repoLocal.completar = async dados => {
    assert.equal(dados.leaseToken, "lease-incorreto");
    return { ok: false, motivo: "lease_invalido" };
  };
  assert.equal((await serviceLocal.resultado({ ...payloadLocal, leaseToken: "lease-incorreto" })).motivo, "lease_invalido",
    "a nova prova nao substitui a autoridade transacional de lease do repository");
  assert.equal(vpsRequests, 0);

  // Exercise the existing transaction, persistent cache and real renderer together.
  // All image bytes and filesystem writes stay in a synthetic temporary directory.
  const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
  const storage = require("../modules/identidade-visual-ofertas/storage");
  const cacheBytes = require("../modules/local-worker/magalu-image-bytes");
  const renderer = require("../modules/identidade-visual-ofertas/renderer");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "optimus-magalu-bytes-test-"));
  const caminhoAnterior = storage.caminhoRenderizado;
  let registroCache, persistencias = 0, leaseCorreto = false, admissionLock = false;
  const row = { id: "900", type: "imagem_oficial", marketplace: "magalu", product_id: "234587800",
    capability: "magalu_image_v1", status: "leased", claimed_by: "worker-1", lease_token: "lease-900",
    lease_until: new Date(Date.now() + 60_000), created_at: new Date(Date.now() - 10_000) };
  const query = async (sql, params) => {
    if (sql.includes('pg_advisory_xact_lock')) admissionLock = true;
    if (sql.includes("SELECT * FROM local_worker_tasks")) {
      if (sql.includes("FOR UPDATE")) leaseCorreto = row.status === "leased";
      return { rows: [{ ...row }] };
    }
    if (sql.startsWith("UPDATE local_worker_tasks")) {
      assert(leaseCorreto); row.status = "completed"; return { rows: [{ ...row }] };
    }
    if (sql.startsWith("INSERT INTO local_worker_image_cache")) registroCache = params;
    return { rows: [] };
  };
  try {
    storage.caminhoRenderizado = (owner, key) => {
      assert.equal(owner, "owner-1", "source image uses the authenticated dedicated owner, not a new cleanup scope");
      return { path: path.join(dir, "renderizados", key + ".png"), relativo: `clientes/${owner}/renderizados/${key}.png`, url: "https://fixture.test/" + key };
    };
    const repoBytes = criarLocalWorkerRepository({ pool: { query, connect: async () => ({ query, release() {} }) } });
    const completarAntes = repoBytes.completar;
    repoBytes.completar = payload => completarAntes({ ...payload, persistirImagem: async () => {
      assert(leaseCorreto, "nunca gravar bytes antes do lock e verificacao do lease");
      assert(admissionLock, "nunca verificar capacidade ou gravar antes do bloqueio transacional");
      persistencias++; return payload.persistirImagem();
    } });
    const servicoBytes = criarLocalWorkerService({ repository: repoBytes, dedicatedOwnerIds: ["owner-1"],
      fetchFn: async () => { throw Error("NETWORK_FORBIDDEN"); } });
    const request = { ...payloadLocal, taskId: "900", leaseToken: "lease-errado" };
    assert.equal((await servicoBytes.resultado(request)).motivo, "lease_invalido");
    assert.equal(persistencias, 0);
    assert.equal(fs.readdirSync(dir).length, 0);
    const rendered=path.join(dir,'renderizados');
    fs.mkdirSync(rendered);
    for(let i=0;i<2049;i++) fs.writeFileSync(path.join(rendered,`${i}.png`),'');
    request.leaseToken = "lease-900";
    assert.equal((await servicoBytes.resultado(request)).ok, true);
    assert.equal(persistencias, 1);
    assert.equal(fs.readdirSync(rendered).length,2049,'renderizados comuns preservados');
    assert.equal(registroCache[0], "magalu");
    assert.equal(registroCache[1], "234587800");
    assert.equal(registroCache[2], imageFralda, "cache conserva a URL oficial e a identidade");
    assert(!registroCache[3].includes("base64"), "bytes nao entram no JSONB do cache/relatorios");
    assert.equal(JSON.parse(registroCache[3]).imagemMaterializada.sha256Original, comprovada.imagemLocal.sha256);
    const renderBytes = await renderer.baixarImagemComoBuffer(imageFralda, { httpClient: { get: () => { throw Error("VPS_403"); } } });
    const sharp = require("sharp");
    assert.deepEqual(await sharp(renderBytes).raw().toBuffer(), await sharp(fixtureBytes).rotate().raw().toBuffer(),
      "o transporte e a materializacao preservam os pixels oficiais");
    assert.equal((await sharp(renderBytes).metadata()).width, 6, "orientacao EXIF preservada na aparencia");
    const visual = await renderer.renderizarIdentidadeVisualBuffer({imagemBuffer:renderBytes,logoBuffer:fixtureBytes});
    assert(Buffer.isBuffer(visual.buffer) && visual.buffer.length > 0, 'renderer produz imagem para envio');
    const {montarItemFilaEngine}=require('../modules/engine/distributor/distributor.service');
    const fila=montarItemFilaEngine({id:900,cliente_id:'owner-1',marketplace:'magalu',titulo:'Fralda fixture',
      imagem:imageFralda,imagemUrl:imageFralda,imagemEnviavel:true,link_afiliado:'https://www.magazinevoce.com.br/fixture/p/234587800/',preco:17.81});
    assert.equal(fila.imagem,imageFralda,'fila conserva a identidade da imagem oficial');
    assert.equal(fila.imagemEnviavel,true);
    assert.equal((await servicoBytes.resultado(request)).idempotente, true);
    assert.equal(persistencias, 1, "reenvio nao regrava nem duplica materializacao");
    for (const adulteracao of [{ sha256: "a".repeat(64) }, { bytes: 1 }, { mimeType: "image/png" }, { base64: "%%%%" }]) {
      await assert.rejects(() => cacheBytes.validarImagemLocal({ ...comprovada.imagemLocal, ...adulteracao }, comprovada.provaTecnica));
    }
    await assert.rejects(() => cacheBytes.validarImagemLocal({ ...comprovada.imagemLocal, bytes: cacheBytes.MAX_BYTES + 1 }, comprovada.provaTecnica));
    assert.equal(cacheBytes.lerImagemLocal("https://http2.mlstatic.com/test.jpg"), null, "Mercado Livre nao consulta este cache");
    await assert.rejects(() => cacheBytes.persistirImagemLocal(imageFralda, { buffer: fixtureBytes }), /magalu_imagem_owner_invalido/);
    const ownersAtuais = process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;
    delete process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS;
    assert.equal(cacheBytes.lerImagemLocal(imageFralda), null, "no implicit owner or unconfigured scope");
    process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS = ownersAtuais;
    const atual = storage.caminhoRenderizado("owner-1", require("crypto").createHash("sha256").update("magalu-source-v1|" + imageFralda).digest("hex"));
    const workerPath=path.join(path.dirname(path.dirname(atual.path)),"worker-fontes",path.basename(atual.path));
    fs.utimesSync(workerPath, new Date(Date.now() - 25 * 3600_000), new Date(Date.now() - 25 * 3600_000));
    assert.equal(cacheBytes.lerImagemLocal(imageFralda), null, "arquivo antigo nao prolonga TTL do cache");
  } finally {
    storage.caminhoRenderizado = caminhoAnterior;
    assert(path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep));
    assert(path.basename(dir).startsWith("optimus-magalu-bytes-test-"));
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.strictEqual(planoRetryImagemMagaluLocal({ metadata: {} }, new Date("2026-01-01T00:00:00Z")).proximaTentativaEmMs, Date.parse("2026-01-01T00:00:30Z"));
  console.log("local-worker.test.js: ok");
})().catch(erro => { console.error(erro); process.exitCode = 1; });
