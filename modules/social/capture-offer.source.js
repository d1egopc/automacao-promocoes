"use strict";

// Reference the existing Manual V2 offer; never copy it into a second queue.
const { buscarOfertaManualV2 } = require("../manual-v2/manual-offers.storage");
const { vigenciaComercialAte } = require("../../utils/retencao-superficies-ofertas");
const { readGlobalJson } = require("../../utils/storage");
const { buscarEntradaPlano } = require("../../utils/saas-fundacao");

function socialAutorizado(clienteId) {
  const usuarios = readGlobalJson("usuarios.json", []);
  const usuario = Array.isArray(usuarios) && usuarios.find(item => String(item.id) === String(clienteId));
  if (!usuario || usuario.ativo === false) return false;
  if (usuario.papel === "admin_master") return true;
  return buscarEntradaPlano(readGlobalJson("planos.json", {}), usuario.plano)?.plano?.recursos?.social === true;
}

function ofertaCaptureSocial(clienteId, referencia) {
  const match = /^capture:([a-zA-Z0-9_.:-]{1,160})$/.exec(String(referencia || ""));
  if (!match) return null;
  const oferta = buscarOfertaManualV2(clienteId, match[1]);
  if (!oferta || String(oferta.clienteId) !== String(clienteId)) return null;
  const validade = vigenciaComercialAte(oferta, oferta.metadata, oferta.fonteImportacao);
  if (validade !== null && validade <= Date.now()) throw new Error("oferta_expirada");
  return {
    ...oferta,
    id: referencia,
    ofertaId: referencia,
    linkAfiliado: oferta.urlAfiliada,
    linkOriginal: oferta.urlOriginal,
    precoOriginal: oferta.precoAnterior,
    origemFluxo: "manual_v2",
    metadata: { ...oferta.metadata, manualV2: true }
  };
}

module.exports = { ofertaCaptureSocial, socialAutorizado };
