const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('modules/engine/auto-clean/auto-clean.service.js','utf8').replaceAll('\r\n','\n');
const baseline=fs.readFileSync('ci-g72-backend/g72-baseline.js','utf8').replaceAll('\r\n','\n');
const block=`  if (payload.origem === "auto_clean_recorrente" && AUTO_CLEAN_RECURRING_STAGES.includes(payload.stage)) {
    const resultado = payload.resultado;
    const codigo = resultado?.erroTipo ?? payload.erroTipo;
    saida.operacao = "auto_clean_recorrente";
    saida.etapa = payload.stage;
    saida.ok = payload.ok === true;
    saida.status = !saida.ok ? "falha" : resultado?.pulado ? "pulado" : "concluido";
    if (typeof codigo === "string" && /^[0-9A-Z]{5}$/.test(codigo)) saida.erroCodigo = codigo;
    if (Number.isSafeInteger(resultado?.protegidos) && resultado.protegidos >= 0) {
      saida.protegidos = resultado.protegidos;
    }
    if (typeof resultado?.aplicouMudancas === "boolean") {
      saida.aplicouMudancas = resultado.aplicouMudancas;
    }
  }
`;
test('runtime preserva exatamente a G72 com uma unica projecao adicional',()=>{
 assert.equal(crypto.createHash('sha256').update(baseline).digest('hex'),'12d95999278908fc3c85466be8ba6e6a0123c986bceddbbe0509eaf37f2e5c05');
 assert.equal(source.split(block).length,2);assert.equal(source.replace(block,''),baseline);
});
const fn=source.slice(source.indexOf('function sanitizarLogPayload('),source.indexOf('\nfunction logAutoClean('));
const project=vm.runInNewContext('const AUTO_CLEAN_RECURRING_STAGES=["jobs","ofertas","links","eventos_brutos","historico","processamentos_orfaos","eventos_comerciais_orfaos"];'+fn+';sanitizarLogPayload');
for(const stage of ['jobs','ofertas','links','eventos_brutos','historico','processamentos_orfaos','eventos_comerciais_orfaos'])test(stage+' preserva diagnostico sem dados privados',()=>{
 const r=project({origem:'auto_clean_recorrente',stage,ok:false,duracaoMs:20,mutacoes:0,erroTipo:'57014',token:'privado',resultado:{protegidos:3}});
 assert.equal(r.operacao,'auto_clean_recorrente');assert.equal(r.etapa,stage);assert.equal(r.status,'falha');assert.equal(r.erroCodigo,'57014');assert.equal(r.protegidos,3);assert.equal(r.token,undefined);
});
