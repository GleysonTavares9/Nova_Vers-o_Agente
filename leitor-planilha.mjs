// Lê planilhas (.xlsx/.xlsm/.csv) só com Node, sem Python nem programas extras (o PC do cliente pode não ter nada).
// Devolve um texto curto com as primeiras linhas de cada aba, para o agente analisar.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error("arquivo não é um .xlsx válido");
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const files = {};
  for (let i = 0; i < n && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    files[buf.toString("utf8", p + 46, p + 46 + nl).replace(/\\/g, "/")] = { method, csize, lho };
    p += 46 + nl + xl + cl;
  }
  return (name) => {
    const f = files[name]; if (!f) return "";
    const start = f.lho + 30 + buf.readUInt16LE(f.lho + 26) + buf.readUInt16LE(f.lho + 28);
    const data = buf.subarray(start, start + f.csize);
    return (f.method === 0 ? data : zlib.inflateRawSync(data)).toString("utf8");
  };
}
const ent = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => ent(m[1])).join("");
const colIdx = (ref) => { const L = (ref.match(/^[A-Z]+/) || ["A"])[0]; let n = 0; for (const ch of L) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

function readXlsx(file, requestedSheet = "", maxRows = 40, maxSheets = 4) {
  const get = unzip(fs.readFileSync(file));
  const shared = [...get("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
  const rels = Object.fromEntries([...get("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map(m => [(/Id="([^"]+)"/.exec(m[0]) || [])[1], (/Target="([^"]+)"/.exec(m[0]) || [])[1]]));
  let sheets = [...get("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)].map(m => ({ name: ent((/name="([^"]*)"/.exec(m[0]) || [])[1] || "Aba"), target: rels[(/r:id="([^"]+)"/.exec(m[0]) || [])[1]] || "" }));
  const req = String(requestedSheet || "").trim().toLowerCase();
  if (req) { const hit = sheets.filter(s => s.name.toLowerCase().includes(req)); sheets = hit.concat(sheets.filter(s => !hit.includes(s))); }
  let out = "";
  for (const s of sheets.slice(0, maxSheets)) {
    const t = s.target.replace(/^\/?(xl\/)?/, "xl/");
    const xml = get(t); const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1], body = c[2] || ""; const ref = (/r="([A-Z]+)\d+"/.exec(attrs) || [])[1] || ""; const type = (/t="([^"]+)"/.exec(attrs) || [])[1] || "";
        const v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
        let val = type === "s" ? (shared[+v] ?? "") : type === "inlineStr" ? texts(body) : type === "b" ? (v === "1" ? "VERDADEIRO" : "FALSO") : (v != null ? ent(v) : "");
        cells[ref ? colIdx(ref) : cells.length] = val;
      }
      if (cells.some(x => String(x ?? "").trim())) rows.push(Array.from(cells, x => x ?? "").join(" | "));
      if (rows.length >= maxRows) break;
    }
    out += `=== Aba: ${s.name} ===\n${rows.join("\n") || "(vazia)"}\n`;
  }
  return out;
}
function readCsv(file, maxRows = 40) {
  const raw = fs.readFileSync(file); let txt = raw.toString("utf8");
  if (txt.includes("�")) txt = raw.toString("latin1");
  txt = txt.replace(/^﻿/, "");
  const lines = txt.split(/\r?\n/).filter(l => l.trim()).slice(0, maxRows);
  const first = lines[0] || ""; const delim = [";", "\t", ","].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  return lines.map(l => l.split(delim).map(x => x.replace(/^"|"$/g, "").trim()).join(" | ")).join("\n") + "\n";
}
export function lerPlanilhaTexto(file, requestedSheet = "") {
  try {
    const ext = path.extname(file).toLowerCase();
    const out = ext === ".csv" || ext === ".txt" ? readCsv(file) : readXlsx(file, requestedSheet);
    return out.slice(0, 6000);
  } catch (e) { return `(Não consegui ler a planilha: ${e.message}. Se for .xls antigo, salve como .xlsx.)\n`; }
}
