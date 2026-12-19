"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
require("./guardian-marketplaces-selection.test.cjs");

const root = path.resolve(__dirname, "..");
const guardian = path.join(root, "scripts", "guardian-v1.cjs");
const fixtureRoot = path.join(root, "tmp", "guardian-v1-test-fixtures");

// Git and file scanners may briefly retain handles to these Windows fixtures.
test.after(() => fs.rmSync(fixtureRoot, { recursive: true, force: true, maxRetries: 5 }));

function run(command, args, cwd, env = process.env) {
  return spawnSync(command, args, { cwd, env, encoding: "utf8", windowsHide: true });
}

function createRepo() {
  fs.mkdirSync(fixtureRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(fixtureRoot, "optimus-guardian-v1-"));
  fs.mkdirSync(path.join(dir, "modules", "demo"), { recursive: true });
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.copyFileSync(guardian, path.join(dir, "scripts", "guardian-v1.cjs"));
  fs.writeFileSync(path.join(dir, "index.js"), "console.log('base');\n");
  fs.writeFileSync(path.join(dir, "modules", "demo", "existing.js"), "module.exports = 1;\n");
  run("git", ["init", "-q"], dir);
  run("git", ["config", "user.email", "guardian@example.invalid"], dir);
  run("git", ["config", "user.name", "Guardian fixture"], dir);
  run("git", ["add", "."], dir);
  run("git", ["commit", "-qm", "base"], dir);
  const base = run("git", ["rev-parse", "HEAD"], dir).stdout.trim();
  return { dir, base };
}

function commit(repo, message = "candidate") {
  run("git", ["add", "."], repo.dir);
  const committed = run("git", ["commit", "-qm", message], repo.dir);
  assert.equal(committed.status, 0, committed.stderr);
  return run("git", ["rev-parse", "HEAD"], repo.dir).stdout.trim();
}

function prepare(repo, source) {
  const result = run(process.execPath, [guardian, "prepare", "--repo", repo.dir, "--base", repo.base, "--source", source], root);
  return { result, body: JSON.parse(result.stdout || "{}") };
}

function cleanup(repo) {
  fs.rmSync(repo.dir, { recursive: true, force: true, maxRetries: 5 });
}

test("bootstrap localiza o repositório atual sem alterar a árvore", () => {
  const repo = createRepo();
  try {
    const before = run("git", ["status", "--porcelain"], repo.dir).stdout;
    const result = run(process.execPath, [guardian, "bootstrap", "--repo", repo.dir], root);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /HEAD=[0-9a-f]{40}/);
    assert.equal(run("git", ["status", "--porcelain"], repo.dir).stdout, before);
  } finally { cleanup(repo); }
});

test("arquivo runtime modificado e novo são derivados automaticamente", () => {
  const repo = createRepo();
  try {
    fs.writeFileSync(path.join(repo.dir, "modules", "demo", "existing.js"), "module.exports = 2;\n");
    fs.writeFileSync(path.join(repo.dir, "modules", "demo", "new.js"), "module.exports = 3;\n");
    const source = commit(repo);
    const { result, body } = prepare(repo, source);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(body.validation, "PASS");
    assert.deepEqual(body.runtimeFiles, ["modules/demo/existing.js", "modules/demo/new.js"]);
  } finally { cleanup(repo); }
});

test("documentação e ferramentas exatas não entram na imagem", () => {
  const repo = createRepo();
  try {
    fs.mkdirSync(path.join(repo.dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(repo.dir, "docs", "note.md"), "safe\n");
    fs.writeFileSync(path.join(repo.dir, "scripts", "guardian-v1.cjs"), fs.readFileSync(guardian));
    fs.appendFileSync(path.join(repo.dir, "scripts", "guardian-v1.cjs"), "\n// fixture\n");
    const source = commit(repo);
    const { result, body } = prepare(repo, source);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(body.runtimeFiles, []);
    assert.deepEqual(body.ignoredFiles, ["docs/note.md", "scripts/guardian-v1.cjs"]);
  } finally { cleanup(repo); }
});

test("resolver Magalu da extensao e artefato exato; vizinho desconhecido continua bloqueado", () => {
  const repo = createRepo();
  try {
    const dir = path.join(repo.dir, "optimus-capture", "local-worker");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "magalu-image.js"), "// fixture extension only\n");
    const source = commit(repo);
    const accepted = prepare(repo, source);
    assert.equal(accepted.body.validation, "PASS");
    assert.deepEqual(accepted.body.runtimeFiles, []);
    assert.deepEqual(accepted.body.ignoredFiles, ["optimus-capture/local-worker/magalu-image.js"]);
    fs.writeFileSync(path.join(dir, "unknown-worker.js"), "// never authorized by adjacency\n");
    const rejected = prepare(repo, commit(repo));
    assert.equal(rejected.body.validation, "BLOCKED");
    assert(rejected.body.blocked.some(item => item.file === "optimus-capture/local-worker/unknown-worker.js"));
  } finally { cleanup(repo); }
});

test("script inesperado e raiz desconhecida permanecem bloqueados", () => {
  for (const relative of ["scripts/unknown-helper.cjs", "unknown/runtime.js"]) {
    const repo = createRepo();
    try {
      const target = path.join(repo.dir, ...relative.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "module.exports = true;\n");
      const source = commit(repo, relative);
      const { result, body } = prepare(repo, source);
      assert.equal(result.status, 2);
      assert.equal(body.validation, "BLOCKED");
      assert.equal(body.blocked[0].cause, "unknown_or_disallowed_runtime_path");
    } finally { cleanup(repo); }
  }
});

test("somente os quatro arquivos exatos da extensão ficam fora do overlay backend", () => {
  const repo = createRepo();
  try {
    const permitidos = ["optimus-capture/adapters/magalu.js", "optimus-capture/local-worker/magalu-identity.js", "optimus-capture/local-worker/task-runner.js", "optimus-capture/local-worker/worker-client.js"];
    for (const relativo of permitidos) {
      const destino = path.join(repo.dir, ...relativo.split("/"));
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, "module.exports = true;\n");
    }
    let source = commit(repo, "extension-approved-paths");
    let result = prepare(repo, source);
    assert.equal(result.body.validation, "PASS");
    assert.deepEqual(result.body.runtimeFiles, []);
    assert.deepEqual(result.body.ignoredFiles, permitidos);
    for (const unexpectedPath of ["optimus-capture/local-worker/worker-client.js.bak", "optimus-capture/local-worker/unexpected.js"]) {
      const inesperado = path.join(repo.dir, ...unexpectedPath.split("/"));
      fs.writeFileSync(inesperado, "module.exports = true;\n");
      source = commit(repo, `extension-unexpected-${path.basename(unexpectedPath)}`);
      result = prepare(repo, source);
      assert.equal(result.body.validation, "BLOCKED");
      assert.equal(result.body.blocked[0].file, unexpectedPath);
    }
  } finally { cleanup(repo); }
});

test("CI da âncora e overlay incluem somente o parser ML compartilhado", () => {
  const repo = createRepo();
  try {
    const file = "optimus-capture/local-worker/mercadolivre-identity.js";
    const destino = path.join(repo.dir, file);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, "module.exports = true;\n");
    repo.base = commit(repo, "parser-na-base");
    fs.appendFileSync(destino, "module.exports = false;\n");
    fs.writeFileSync(path.join(path.dirname(destino), "task-runner.js"), "// somente Chrome\n");
    const source = commit(repo, "anchor-parser-ci");
    const release = require(guardian).buildPlan(repo.dir, repo.base, source, { releaseMode: "overlay" });
    assert.equal(release.validation, "PASS");
    assert.deepEqual(release.runtimeFiles, [file]);
    assert.deepEqual(release.ignoredFiles, ["optimus-capture/local-worker/task-runner.js"]);
    const dockerfile = require(guardian).renderDockerfile(release, "local/optimus-deploy-base:ci");
    assert.ok(dockerfile.includes("COPY --chown=node:node " + file + " /app/" + file));
    assert.ok(!dockerfile.includes("task-runner"));
    const plan = require(guardian).buildPlan(repo.dir, repo.base, source, { ciUniversalAnchor: true });
    assert.equal(plan.validation, "PASS");
    assert.equal(plan.deployMode, "none");
    assert.deepEqual(plan.runtimeFiles, [file]);
  } finally { cleanup(repo); }
});

test("dependência e Dockerfile exigem fluxo futuro de imagem completa", () => {
  for (const relative of ["package.json", "package-lock.json", "Dockerfile"]) {
    const repo = createRepo();
    try {
      fs.writeFileSync(path.join(repo.dir, relative), `${relative} changed\n`);
      const source = commit(repo, relative);
      const { result, body } = prepare(repo, source);
      assert.equal(result.status, 2);
      assert.equal(body.blocked[0].cause, "full_image_build_not_supported_by_guardian_v1");
    } finally { cleanup(repo); }
  }
});

test("perfil full_image aceita apenas os três arquivos e modos aprovados sobre runtime ativo imutável", () => {
  delete require.cache[require.resolve(guardian)];
  const api = require(guardian);
  const crypto = require("node:crypto");
  const repo = createRepo();
  try {
    const observer = path.join(repo.dir, "modules", "whatsapp", "ingress-boundary-observation.js");
    const journal = path.join(repo.dir, "modules", "whatsapp", "ingress-observation-journal.js");
    fs.mkdirSync(path.dirname(observer), { recursive: true });
    fs.writeFileSync(observer, "module.exports = 'base';\n");
    let base = commit(repo, "full-image-base");
    fs.writeFileSync(path.join(repo.dir, "index.js"), "console.log('approved');\n");
    fs.writeFileSync(observer, "module.exports = 'approved';\n");
    fs.writeFileSync(journal, "module.exports = 'new-approved-file';\n");
    const source = commit(repo, "full-image-candidate");
    const approvedFiles = [
      "index.js",
      "modules/whatsapp/ingress-boundary-observation.js",
      "modules/whatsapp/ingress-observation-journal.js"
    ];
    const runtimeChanges = {
      "index.js": "M",
      "modules/whatsapp/ingress-boundary-observation.js": "M",
      "modules/whatsapp/ingress-observation-journal.js": "A"
    };
    const runtimeHashes = Object.fromEntries(approvedFiles.map(file => [file,
      crypto.createHash("sha256").update(fs.readFileSync(path.join(repo.dir, ...file.split("/")))).digest("hex")]));
    const profile = { baseSha: base, requiredAncestor: base, runtimeFiles: approvedFiles, runtimeChanges, runtimeHashes };
    const overlayPlan = api.buildPlan(repo.dir, base, source);
    assert.equal(overlayPlan.validation, "BLOCKED");
    assert.ok(overlayPlan.blocked.some(item => item.cause === "full_image_strategy_required"));
    const plan = api.buildPlan(repo.dir, base, source, { releaseMode: "full_image", fullImageProfile: profile });
    assert.equal(plan.validation, "PASS", JSON.stringify(plan.blocked));
    assert.equal(plan.deployMode, "full_image");
    const dockerfile = api.renderFullImageDockerfile(plan, "local/optimus-deploy-base:test");
    for (const file of approvedFiles) assert.match(dockerfile, new RegExp(`COPY --chown=node:node ${file.replaceAll("/", "\\/")} \\/app\\/${file.replaceAll("/", "\\/")}`));
    assert.doesNotMatch(dockerfile, /COPY --chown=node:node \. \/app|find \/app|rm -rf/);
    assert.doesNotMatch(dockerfile, /npm ci|postinstall|apt-get/);

    const wrongHash = { ...profile, runtimeHashes: { ...runtimeHashes, "index.js": "0".repeat(64) } };
    const rejectedContent = api.buildPlan(repo.dir, base, source, { releaseMode: "full_image", fullImageProfile: wrongHash });
    assert.equal(rejectedContent.validation, "BLOCKED");
    assert.ok(rejectedContent.blocked.some(item => item.cause === "unapproved_full_image_content"));
  } finally { cleanup(repo); }
});

test("CI da observabilidade contínua passa explicitamente o perfil full_image ao Guardião", () => {
  const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "guardian-v1-ci.yml"), "utf8");
  assert.ok(workflow.includes(
    'if [[ "$GITHUB_REF" == refs/heads/validation/guardian-v1-radar-ingress-continuous-20261031 ]]; then\n' +
    "            guardian_args+=(--release-mode full_image)\n" +
    "          fi"
  ));
  assert.match(workflow, /node scripts\/guardian-v1\.cjs "\$\{guardian_args\[@\]\}"/);
});

test("remoção de runtime falha fechada", () => {
  const repo = createRepo();
  try {
    fs.unlinkSync(path.join(repo.dir, "modules", "demo", "existing.js"));
    run("git", ["add", "-u"], repo.dir);
    const source = commit(repo, "delete");
    const { result, body } = prepare(repo, source);
    assert.equal(result.status, 2);
    assert.equal(body.blocked[0].cause, "deleted_file_not_supported");
  } finally { cleanup(repo); }
});

test("caminhos absolutos, travessia e duplicatas são rejeitados pela API", () => {
  delete require.cache[require.resolve(guardian)];
  const api = require(guardian);
  for (const value of ["/etc/passwd", "../escape.js", "modules/../escape.js", "modules/./escape.js", "modules//x.js"])
    assert.throws(() => api.normalizeRuntimePath(value), /unsafe_path/);
  assert.equal(api.normalizeRuntimePath(".github/workflows/ci.yml"), ".github/workflows/ci.yml");
});

test("dotfile desconhecido continua bloqueado pela allowlist", () => {
  const repo = createRepo();
  try {
    fs.writeFileSync(path.join(repo.dir, ".unknown-runtime"), "blocked\n");
    const source = commit(repo, "unknown dotfile");
    const { result, body } = prepare(repo, source);
    assert.equal(result.status, 2);
    assert.equal(body.blocked[0].cause, "unknown_or_disallowed_runtime_path");
  } finally { cleanup(repo); }
});

test("matriz distingue contratos afetados e mantém críticos", () => {
  delete require.cache[require.resolve(guardian)];
  const { testMatrix } = require(guardian);
  const tests = testMatrix({ runtimeFiles: ["modules/mensageiro/demo.js"], ignoredFiles: [] }).map(item => item.id);
  for (const required of ["contract:rio", "contract:radar", "contract:teleradar", "contract:clonador", "contract:fila-viva", "mensageiro:gerente", "mensageiro:comandos", "mensageiro:programadas"])
    assert.ok(tests.includes(required), required);
  const radar = testMatrix({ runtimeFiles: ["modules/radar/comercial-precedencia.js"], ignoredFiles: [] }).map(item => item.id);
  for (const required of ["radar:commercial-fidelity", "radar:faithful-mirror", "radar:mirror-propagation", "radar:commercial-precedence", "radar:semantic-price"])
    assert.ok(radar.includes(required), required);
  const infra = testMatrix({ runtimeFiles: [], ignoredFiles: ["scripts/guardian-v1.cjs"] });
  const imagemMagalu = testMatrix({ runtimeFiles: ["modules/local-worker/local-worker.service.js"], ignoredFiles: [] });
  assert(imagemMagalu.some(item => item.file === "tests/optimus-capture-local-worker.test.js"),
    "o transporte Worker Task/result deve executar no CI/Guardiao existente");
  assert.equal(infra.find(item => item.id === "deploy:syntax").requiresBash, true);
  assert.equal(infra.find(item => item.id === "guardian:v1").requiresBash, false);
});

test("classificação de resultado distingue regressão, dívida e bloqueio", () => {
  delete require.cache[require.resolve(guardian)];
  const { classifyTestOutcome, environmentBlocked, summarizeResults } = require(guardian);
  assert.equal(classifyTestOutcome(0, undefined), "PASS");
  assert.equal(classifyTestOutcome(1, 0), "FAIL");
  assert.equal(classifyTestOutcome(1, 1), "BASELINE_DEBT");
  assert.equal(classifyTestOutcome(null, 0), "BLOCKED");
  assert.equal(classifyTestOutcome(1, null), "BLOCKED");
  assert.equal(environmentBlocked({ status: null, stdout: "", stderr: "" }), true);
  assert.equal(environmentBlocked({ status: 1, stdout: "", stderr: "fatal: NtCreateDirectoryObject failed, 0xC0000022" }), true);
  assert.equal(environmentBlocked({ status: 1, stdout: "assertion failed", stderr: "" }), false);
  assert.equal(summarizeResults([{ status: "PASS" }]), "PASS");
  assert.equal(summarizeResults([{ status: "BASELINE_DEBT" }]), "BASELINE_DEBT");
  assert.equal(summarizeResults([{ status: "BLOCKED" }]), "BLOCKED");
  assert.equal(summarizeResults([{ status: "BLOCKED" }, { status: "FAIL" }]), "FAIL");
});


test("matriz remove somente aliases de execucoes integralmente identicas", () => {
  const {deduplicateTestSpecs}=require(guardian);
  const original={id:"area:a",file:"tests/demo.cjs",command:process.execPath,args:["--test","tests/demo.cjs"],compareBaseline:true,requiresBash:false};
  const changes=[{file:"tests/other.cjs"},{command:"another-node"},{args:["tests/demo.cjs"]},{compareBaseline:false},{requiresBash:true},{env:{ONLY_FIXTURE:"true"}}];
  const specs=[original,{...original,id:"area:b"},...changes.map((change,i)=>({...original,...change,id:"distinct:"+i}))];
  const before=JSON.stringify(specs),unique=deduplicateTestSpecs(specs);
  assert.equal(unique.length,7);
  assert.equal(unique[0].id,"area:a");
  assert.equal(unique.filter(s=>!s.compareBaseline).length,1);
  assert.equal(JSON.stringify(specs),before);
});

test("recibo real dos marketplaces cabe em 16 KiB e preserva os 14 gates criticos", () => {
  const {testMatrix}=require(guardian),crypto=require("node:crypto"),vm=require("node:vm"),os=require("node:os");
  const plan={runtimeFiles:["marketplaces/aliexpress/importar.js","modules/engine/importer/adapters/magalu.adapter.js","modules/local-worker/local-worker.service.js","modules/local-worker/magalu-identity.contract.js"],ignoredFiles:["scripts/guardian-v1.cjs","scripts/deploy-backend-vps-manual.sh",".github/workflows/guardian-v1-ci.yml"]};
  const matrix=testMatrix(plan);
  assert.equal(matrix.length,78);
  assert(matrix.some(s=>s.file==="tests/optimus-capture-local-worker.test.js"));
  assert(matrix.some(s=>s.file==="tests/auto-clean-media-scoped-recovery.test.cjs"));
  assert.equal(matrix.filter(s=>!s.compareBaseline).length,14);
  const debts=new Set(["tests/amazon-rio-captcha-guard.test.js","tests/engine-v2-marketplaces-fidelidade.test.js","tests/template-universal-visual-contract.test.js","tests/magalu-v2-golden-path.test.js","tests/magalu-identity-engine-importer.test.js","tests/kabum-hotfix.test.js","tests/imagem-candidatos-universal.test.js"]);
  const H=b=>crypto.createHash("sha256").update(b).digest("hex"),source="a".repeat(40),base="b".repeat(40),run="49943376550";
  const tests=matrix.map(s=>({id:s.id,status:debts.has(s.file)?"BASELINE_DEBT":"PASS",critical:!s.compareBaseline,testFileSha256:H(fs.readFileSync(path.join(root,s.file))),...(debts.has(s.file)?{candidateFingerprint:"d".repeat(64),baselineFingerprint:"d".repeat(64)}:{})}));
  const report={sourceSha:source,baseSha:base,runtimeFiles:plan.runtimeFiles,result:"BASELINE_DEBT",tests};
  const e={id:`auto-${source.slice(0,12)}-${run}-1`,sourceSha:source,baseSha:base,runtimeFiles:plan.runtimeFiles,runId:run,runAttempt:"1",baseImage:"sha256:"+"b".repeat(64),candidateImage:"sha256:"+"c".repeat(64),baseRef:"local/optimus-deploy-base:"+"b".repeat(100),candidateRef:"local/optimus-backend:"+"c".repeat(100),guardianMatrix:tests.map(({id,critical,testFileSha256})=>({id,critical,testFileSha256}))};
  const signer=fs.readFileSync(path.join(root,"scripts/maintenance-ci-sign.cjs"),"utf8");
  assert.match(signer,/if \(payload.length > 16384\) fail\("approval_payload_too_large"\)/);
  const fragment=signer.slice(signer.indexOf("function signBuiltRelease("),signer.indexOf("\nif (require.main === module)"));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"guardian-receipt-fixture-"));
  try {
    const evidence=path.join(dir,"evidence.json"),reportFile=path.join(dir,"report.json"),payload=path.join(dir,"payload.json");
    fs.writeFileSync(evidence,JSON.stringify(e));fs.writeFileSync(reportFile,JSON.stringify(report));
    let bytes=0;
    const sign=payloadFile=>{
      const original=JSON.parse(fs.readFileSync(payloadFile));
      const release={...original,approvalMode:"ci-incremental",provenance:{repo:"d1egopc/automacao-promocoes",branch:"main",workflow:"Deploy Backend VPS"}};
      bytes=Buffer.byteLength(JSON.stringify(release)+"\n");
      assert.ok(bytes<=16384,`recibo=${bytes}`);
      assert.equal(release.ci.nativeGuardian.tests.length,78);
      assert.equal(release.ci.nativeGuardian.tests.filter(t=>t.critical&&t.status==="PASS").length,14);
      return {payloadBytes:bytes,fixtureOnly:true};
    };
    const environment={GITHUB_REPOSITORY:"d1egopc/automacao-promocoes",GITHUB_REF:"refs/heads/main",GITHUB_WORKFLOW:"Deploy Backend VPS",GITHUB_SHA:source,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:"1"};
    const fn=vm.runInNewContext(fragment+";signBuiltRelease",{fs,crypto,process:{env:environment},sign,fail:r=>{throw Error(r)},Buffer,Date});
    const result=fn(evidence,reportFile,payload,path.join(dir,"unused-envelope.json"));
    assert.equal(result.fixtureOnly,true);assert.ok(bytes>0);
    assert.equal(fs.existsSync(path.join(dir,"unused-envelope.json")),false);
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});}
});
