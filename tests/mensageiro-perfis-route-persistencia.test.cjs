const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "optimus-mensageiro-route-"));
process.env.DATA_DIR = dataDir;

const storage = require("../modules/mensageiro/storage");
const criarRotasMensageiro = require("../modules/mensageiro/routes");

function perfil(id, sessaoId) {
  return {
    id,
    nome: "DiegoPC",
    ativo: false,
    sessaoId,
    grupos: [],
    modulos: {
      boasVindas: { ativo: false },
      despedida: { ativo: false }
    }
  };
}

const app = express();
app.use(express.json());
app.use("/mensageiro", criarRotasMensageiro({
  getClienteId: req => req.headers["x-workspace"],
  usuarioTemRecurso: () => true,
  getMensageiroCliente: storage.getMensageiroCliente,
  setMensageiroCliente: storage.setMensageiroCliente,
  getAtendimentoConfigCliente: clienteId => storage.getMensageiroCliente(clienteId).atendimento || {},
  setAtendimentoConfigCliente: (clienteId, config) => storage.setMensageiroCliente(clienteId, { atendimento: config }),
  encontrarGatilhoAtendimento: () => null
}));

const server = app.listen(0);
const baseUrl = () => `http://127.0.0.1:${server.address().port}/mensageiro`;
const headers = workspace => ({
  "content-type": "application/json",
  "x-workspace": workspace
});

(async () => {
  try {
    const diego = perfil("perfil-diegopc", "sessao-diegopc");
    const post = await fetch(baseUrl(), {
      method: "POST",
      headers: headers("user_pss60lus"),
      body: JSON.stringify({ perfis: [diego], comandos: [], programacoes: [] })
    });
    assert.equal(post.status, 200);
    const postBody = await post.json();
    assert.equal(postBody.mensageiro.perfis.length, 1);
    assert.equal(postBody.mensageiro.perfis[0].id, diego.id);

    const get = await fetch(baseUrl(), { headers: headers("user_pss60lus") });
    assert.equal(get.status, 200);
    const getBody = await get.json();
    assert.equal(getBody.mensageiro.perfis.length, 1);
    assert.equal(getBody.mensageiro.perfis[0].id, diego.id);

    const otherWorkspace = await fetch(baseUrl(), { headers: headers("workspace-outro") });
    assert.equal(otherWorkspace.status, 200);
    const otherBody = await otherWorkspace.json();
    assert.equal(Array.isArray(otherBody.mensageiro.perfis) ? otherBody.mensageiro.perfis.length : 0, 0);

    console.log(JSON.stringify({ ok: true, test: "mensageiro-perfis-post-get-workspace" }));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
