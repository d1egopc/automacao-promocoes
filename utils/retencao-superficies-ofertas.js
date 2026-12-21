"use strict";

const CAMPOS_VALIDADE = ["ofertaExpiraEm", "validadeOferta", "validoAte", "validUntil",
  "expiresAt", "validade", "vigenciaComercialAte"];

function vigenciaComercialAte(...fontes) {
  let prazo = Infinity;
  for (const fonte of fontes) {
    for (const campo of CAMPOS_VALIDADE) {
      const valor = fonte?.[campo];
      const ms = typeof valor === "number" ? valor : typeof valor === "string" ? Date.parse(valor) : NaN;
      if (Number.isFinite(ms) && ms > 0) prazo = Math.min(prazo, ms);
    }
  }
  return Number.isFinite(prazo) ? prazo : null;
}

module.exports = Object.freeze({
  VITRINE_RETENCAO_MS: 10 * 24 * 60 * 60 * 1000,
  TTL_ACHADOS_MS: 36 * 60 * 60 * 1000,
  vigenciaComercialAte
});
