"use strict";

const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { parseArgs } = require("node:util");
const { values } = parseArgs({ options: {
  txt: { type: "string" }, md: { type: "string" }, classifier: { type: "string" },
  reference: { type: "string" }
} });
const { classificarCategoriaOferta } = require(values.classifier || "../marketplaces/inteligencia/classificador-categorias");
const digest = text => createHash("sha256").update(text).digest("hex");
const norm = text => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function publications(file, markdown) {
  const entries = [];
  let message, date;
  for (const line of fs.readFileSync(file, "utf8").replace(/[\u200e\u200f\r]/g, "").split("\n")) {
    const day = markdown && line.match(/^## (\d+) de dezembro de (2026)$/);
    if (day) { date = Number(day[1]); message = null; continue; }
    const header = markdown ? line.match(/^\[(\d{1,2}):(\d{2})\] \*\*.+?:\*\* (.*)$/)
      : line.match(/^\[12\/(\d+)\/26, (\d+):(\d+):\d+ ([AP]M)\] .+?: (.*)$/);
    if (header) {
      const hour = markdown ? Number(header[1]) : Number(header[2]) % 12 + (header[4] === "PM" ? 12 : 0);
      message = { day: markdown ? date : Number(header[1]), hour, minute: header[markdown ? 2 : 3],
        title: header.at(-1).replace(/^(?:<imagem ocultada>|\[Imagem\])\s*/i, "").replace(/^[^\p{L}\p{N}]+/u, "").trim() };
      entries.push(message);
    } else if (message) {
      if (line.startsWith("🛍")) message.market = line.replace(/^🛍️?\s*/, "").trim();
      if (line.startsWith("📂")) message.category = line.replace(/^📂\s*/, "").trim();
    }
  }
  return entries.filter(item => item.market);
}

const rows = publications(values.txt, false);
const markdown = publications(values.md, true);
const key = x => JSON.stringify([x.day,x.hour,x.minute,norm(x.title),x.market,x.category || ""]);
const keys = rows.map(key).sort();
if (JSON.stringify(keys) !== JSON.stringify(markdown.map(key).sort())) throw Error("exportacoes_divergentes");
const counts = {}, groups = new Map();
for (const row of rows) {
  const c = counts[row.market] ||= { total: 0, diversos: 0, ausente: 0 };
  c.total++; c.diversos += Number(row.category === "Diversos"); c.ausente += Number(!row.category);
  const id = digest(row.market + "|" + norm(row.title));
  if (!groups.has(id)) groups.set(id, { ...row, id, occurrences: 0 });
  groups.get(id).occurrences++;
}

const reviewed = values.reference ? JSON.parse(fs.readFileSync(values.reference, "utf8")) : [];
const predictions = new Map(), times = [], startCpu = process.cpuUsage(), rssStart = process.memoryUsage().rss;
const log = console.log;
let diversos = 0, totalDiversos = 0;
try {
  console.log = () => {}; // Replay suppresses legacy per-offer logs only in this CLI process.
  for (const row of groups.values()) {
    const start = performance.now();
    const result = classificarCategoriaOferta({ titulo: row.title, marketplace: row.market });
    times.push(performance.now() - start);
    predictions.set(row.id, result);
    if (result === "Diversos") { diversos++; totalDiversos += row.occurrences; }
  }
} finally { console.log = log; }
const cpu = process.cpuUsage(startCpu);
times.sort((a,b) => a-b);
const scores = {};
for (const entry of reviewed) {
  if (!groups.has(entry.id)) throw Error("referencia_ausente");
  const s = scores[entry.split] ||= { n: 0, certas: 0, confusoes: {} };
  s.n++;
  const actual = predictions.get(entry.id);
  if (actual === entry.expected) s.certas++;
  else { const pair = entry.expected + " → " + actual; s.confusoes[pair] = (s.confusoes[pair] || 0) + 1; }
}
console.log(JSON.stringify({ publicacoes: rows.length, titulosPorMarketplace: groups.size,
  repeticoesPorTitulo: rows.length - groups.size, mercados: counts, checksumAmostra: digest(keys.join("\n")),
  diversosPorTitulo: diversos, diversosPorPublicacao: totalDiversos, referencia: scores,
  p95Ms: times[Math.floor(times.length * .95)], cpuMs: (cpu.user + cpu.system) / 1000,
  rssInicialMiB: rssStart / 1048576, rssFinalMiB: process.memoryUsage().rss / 1048576 }, null, 2));
