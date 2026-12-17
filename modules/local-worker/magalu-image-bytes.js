"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const sharp = require("sharp");
const storage = require("../identidade-visual-ofertas/storage");

const MAX_BYTES = 4 * 1024 * 1024;
const TTL_MS = 24 * 60 * 60 * 1000;
const MIMES = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
function hash(buffer) { return crypto.createHash("sha256").update(buffer).digest("hex"); }
function destino(url, ownerId) {
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(ownerId || "")) throw new Error("magalu_imagem_owner_invalido");
  return storage.caminhoRenderizado(ownerId, hash("magalu-source-v1|" + url));
}
function oficial(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !u.port &&
      (u.hostname === "mlcdn.com.br" || u.hostname.endsWith(".mlcdn.com.br"));
  } catch (_) { return false; }
}
async function validarImagemLocal(payload, prova) {
  if (!payload || typeof payload.base64 !== "string" || payload.base64.length > 4 * Math.ceil(MAX_BYTES / 3) ||
      !Number.isInteger(payload.bytes) || payload.bytes <= 0 || payload.bytes > MAX_BYTES ||
      !/^[a-f0-9]{64}$/.test(payload.sha256 || "") || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.base64)) {
    throw new Error("magalu_imagem_bytes_invalidos");
  }
  const buffer = Buffer.from(payload.base64, "base64");
  if (buffer.length !== payload.bytes || buffer.toString("base64") !== payload.base64 ||
      hash(buffer) !== payload.sha256 || prova.sha256Imagem !== payload.sha256 ||
      prova.bytesImagem !== payload.bytes || payload.mimeType !== prova.contentType) {
    throw new Error("magalu_imagem_integridade_divergente");
  }
  const meta = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
  if (!meta.width || !meta.height || MIMES[meta.format] !== payload.mimeType) {
    throw new Error("magalu_imagem_conteudo_invalido");
  }
  return { buffer, sha256: payload.sha256, width: meta.width, height: meta.height };
}
async function persistirImagemLocal(url, validada, { ownerId } = {}) {
  if (!oficial(url)) throw new Error("magalu_imagem_url_invalida");
  const { data: png, info } = await sharp(validada.buffer, { limitInputPixels: 40_000_000 }).rotate().png().toBuffer({ resolveWithObject: true });
  if (png.length > 8 * 1024 * 1024) throw new Error("magalu_imagem_materializada_muito_grande");
  const alvo = destino(url, ownerId);
  const temporario = { ...alvo, path: alvo.path + "." + crypto.randomUUID() + ".tmp" };
  try {
    storage.salvarBufferPublico(temporario, png);
    fs.renameSync(temporario.path, alvo.path);
  } finally {
    try { fs.unlinkSync(temporario.path); } catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  return { origem: "local_worker.magalu_image_v1", sha256Original: validada.sha256,
    sha256Materializado: hash(png), arquivo: alvo.relativo, largura: info.width, altura: info.height };
}
function lerImagemLocal(url) {
  if (!oficial(url)) return null;
  const owners = [...new Set(String(process.env.LOCAL_WORKER_DEDICATED_OWNER_IDS || "").split(",").map(v => v.trim()).filter(Boolean))];
  for (const ownerId of owners) {
    const file = destino(url, ownerId).path;
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024 || Date.now() - stat.mtimeMs >= TTL_MS) continue;
      return fs.readFileSync(file);
    } catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  return null;
}
module.exports = { MAX_BYTES, validarImagemLocal, persistirImagemLocal, lerImagemLocal };
