"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const storage = require("../identidade-visual-ofertas/storage");
const capacity = require("../engine/auto-clean/gc-media-quarantine");

const MAX_BYTES = 4 * 1024 * 1024;
const TTL_MS = 24 * 60 * 60 * 1000;
const MIMES = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
function hash(buffer) { return crypto.createHash("sha256").update(buffer).digest("hex"); }
function verificarCapacidade(file, bytes, io = fs) {
  // Reuse the existing quarantine's capacity envelope. No eviction or new cleaner.
  const dir=path.dirname(file), started=Date.now();
  let count=0,total=0;
  if(io.existsSync(dir)) {
    if(io.lstatSync(dir).isSymbolicLink()) throw Error("magalu_imagem_storage_inseguro");
    const handle=io.opendirSync(dir);
    try { let entry;while((entry=handle.readSync())!==null) {
      if(++count>capacity.MAX_FILES || Date.now()-started>2000) throw Error("magalu_imagem_storage_limite");
      const st=io.lstatSync(path.join(dir,entry.name));
      if(!st.isFile()||st.isSymbolicLink()) throw Error("magalu_imagem_storage_inseguro");
      total+=st.size;
      if(total+bytes>capacity.MAX_BYTES) throw Error("magalu_imagem_storage_limite");
    }} finally {handle.closeSync();}
  }
  if(count+1>capacity.MAX_FILES || total+bytes>capacity.MAX_BYTES) throw Error("magalu_imagem_storage_limite");
  let ancestor=dir;
  while(!io.existsSync(ancestor)) {
    const parent=path.dirname(ancestor);if(parent===ancestor)throw Error("magalu_imagem_storage_inseguro");ancestor=parent;
  }
  const free=io.statfsSync(ancestor);
  // Preserve a full existing capacity envelope as free space for shared services.
  if(Number(free.bavail)*Number(free.bsize)<capacity.MAX_BYTES+bytes) throw Error("magalu_imagem_storage_sem_reserva");
  return {files:count,bytes:total};
}
function destino(url, ownerId) {
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(ownerId || "")) throw new Error("magalu_imagem_owner_invalido");
  const old = storage.caminhoRenderizado(ownerId, hash("magalu-source-v1|" + url));
  const relativo = old.relativo.replace("/renderizados/", "/worker-fontes/");
  if (relativo === old.relativo) throw new Error("magalu_imagem_caminho_invalido");
  return { relativo, path: path.join(path.dirname(path.dirname(old.path)), "worker-fontes", path.basename(old.path)), url: storage.urlPublica(relativo) };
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
  verificarCapacidade(alvo.path, png.length);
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
module.exports = { MAX_BYTES, validarImagemLocal, persistirImagemLocal, lerImagemLocal, verificarCapacidade };
