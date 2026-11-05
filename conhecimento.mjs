// Base de Conhecimento Empresarial para o Atendente Virtual (WhatsApp e Instagram)
// Lê e indexa arquivos em PDF, Excel (.xlsx, .xls, .csv), Word (.docx) e Texto (.txt, .md).
// 100% autônomo e sem dependências externas.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// --- Extrator ZIP puro em Node.js (para DOCX e XLSX) ---
function readZipEntries(buf) {
  const entries = {};
  let i = 0;
  while (i < buf.length - 30) {
    const sig = buf.readUInt32LE(i);
    if (sig !== 0x04034b50) { i++; continue; }
    const compMethod = buf.readUInt16LE(i + 8);
    const compSize = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString("utf8");
    const dataStart = i + 30 + nameLen + extraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    if (compMethod === 0) {
      entries[name] = compData;
    } else if (compMethod === 8) {
      try { entries[name] = zlib.inflateRawSync(compData); } catch {}
    }
    i = dataStart + compSize;
  }
  return entries;
}

// --- Extrator DOCX ---
function extractDocx(buf) {
  try {
    const entries = readZipEntries(buf);
    const docXml = entries["word/document.xml"]?.toString("utf8") || "";
    if (!docXml) return "";
    // Troca tags de parágrafo por nova linha e extrai conteúdo de texto
    const text = docXml
      .replace(/<\/w:p>/g, "\n")
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br\/>/g, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s+/g, "\n")
      .trim();
    return text;
  } catch (e) {
    return `[Erro ao ler Word: ${e.message}]`;
  }
}

// --- Extrator XLSX ---
function extractXlsx(buf) {
  try {
    const entries = readZipEntries(buf);
    const ssXml = entries["xl/sharedStrings.xml"]?.toString("utf8") || "";
    const strings = [];
    const siRegex = /<si>(.*?)<\/si>/gs;
    let m;
    while ((m = siRegex.exec(ssXml)) !== null) {
      const tMatches = [...m[1].matchAll(/<t[^>]*>(.*?)<\/t>/gs)].map(x => x[1]).join("");
      strings.push(tMatches);
    }

    const lines = [];
    const sheetKeys = Object.keys(entries).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort();
    for (const sk of sheetKeys) {
      const sheetXml = entries[sk].toString("utf8");
      const rowRegex = /<row[^>]*>(.*?)<\/row>/gs;
      let rm;
      while ((rm = rowRegex.exec(sheetXml)) !== null) {
        const rowContent = rm[1];
        const cellRegex = /<c\s+[^>]*?(?:t=\"([a-zA-Z]+)\")?[^>]*>(?:<is><t[^>]*>(.*?)<\/t><\/is>)?(?:<v>(.*?)<\/v>)?<\/c>/gs;
        const row = [];
        let cm;
        while ((cm = cellRegex.exec(rowContent)) !== null) {
          const type = cm[1];
          const inlineText = cm[2];
          const val = cm[3];
          if (inlineText !== undefined) {
            row.push(inlineText);
          } else if (type === "s" && val !== undefined) {
            row.push(strings[parseInt(val, 10)] || "");
          } else if (val !== undefined) {
            row.push(val);
          }
        }
        const filtered = row.map(c => String(c).trim()).filter(Boolean);
        if (filtered.length) lines.push(filtered.join(" | "));
      }
    }
    return lines.join("\n");
  } catch (e) {
    return `[Erro ao ler Excel: ${e.message}]`;
  }
}

// --- Extrator PDF (Pure JS com fallback inteligente) ---
function extractPdf(buf) {
  try {
    const str = buf.toString("binary");
    const chunks = [];
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let sm;
    while ((sm = streamRegex.exec(str)) !== null) {
      const raw = Buffer.from(sm[1], "binary");
      let decomp = raw;
      try { decomp = zlib.inflateSync(raw); } catch {
        try { decomp = zlib.inflateRawSync(raw); } catch {}
      }
      const text = decomp.toString("latin1");
      // Extrai blocos de texto entre parênteses em instruções Tj / TJ
      const tjRegex = /\((.*?)\)\s*Tj/g;
      let tm;
      while ((tm = tjRegex.exec(text)) !== null) {
        chunks.push(tm[1]);
      }
      const arrayRegex = /\[(.*?)\]\s*TJ/g;
      let am;
      while ((am = arrayRegex.exec(text)) !== null) {
        const subT = [...am[1].matchAll(/\((.*?)\)/g)].map(x => x[1]).join("");
        if (subT) chunks.push(subT);
      }
    }
    if (chunks.length > 0) {
      return chunks.join(" ")
        .replace(/\\([()\\])/g, "$1")
        .replace(/\s+/g, " ")
        .trim();
    }
    // Fallback: extração de caracteres legíveis do fluxo bruto
    const ascii = buf.toString("utf8").replace(/[^\x20-\x7E\xA0-\xFF\n\r\t]/g, " ");
    const lines = ascii.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 20 && !/obj|endobj|stream|xref/i.test(l));
    return lines.slice(0, 100).join("\n");
  } catch (e) {
    return `[Erro ao ler PDF: ${e.message}]`;
  }
}

// --- Extrator Geral por Extensão ---
export function extractTextFromFile(filename, buffer) {
  const ext = path.extname(filename).toLowerCase();
  if ([".txt", ".md", ".csv", ".tsv", ".json"].includes(ext)) {
    return buffer.toString("utf8");
  }
  if (ext === ".docx") {
    return extractDocx(buffer);
  }
  if (ext === ".xlsx" || ext === ".xls") {
    return extractXlsx(buffer);
  }
  if (ext === ".pdf") {
    return extractPdf(buffer);
  }
  return buffer.toString("utf8").slice(0, 10000);
}

export function createKnowledgeBase({ dir, broadcast = () => {} }) {
  const BASE_DIR = path.join(dir, "canais", "conhecimento");
  const FILES_DIR = path.join(BASE_DIR, "arquivos");
  const INDEX_FILE = path.join(BASE_DIR, "indice.json");

  fs.mkdirSync(FILES_DIR, { recursive: true });

  let index = {};
  try { index = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8")); } catch {}

  const saveIndex = () => {
    try {
      fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2), "utf8");
    } catch (e) {
      console.error("Erro ao salvar índice de conhecimento:", e.message);
    }
  };

  function listDocs() {
    return Object.values(index).map(doc => ({
      name: doc.name,
      size: doc.size,
      type: doc.type,
      uploadedAt: doc.uploadedAt,
      charCount: doc.charCount,
      snippet: (doc.text || "").slice(0, 150)
    })).sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
  }

  function addDoc(filename, buffer) {
    const cleanName = path.basename(filename).replace(/[<>:"/\\|?*]/g, "_");
    const filePath = path.join(FILES_DIR, cleanName);
    fs.writeFileSync(filePath, buffer);

    const ext = path.extname(cleanName).toLowerCase();
    let type = "texto";
    if (ext === ".pdf") type = "pdf";
    else if ([".xlsx", ".xls", ".csv"].includes(ext)) type = "excel";
    else if (ext === ".docx") type = "word";

    const text = extractTextFromFile(cleanName, buffer);

    index[cleanName] = {
      name: cleanName,
      size: buffer.length,
      type,
      uploadedAt: Date.now(),
      charCount: text.length,
      text
    };

    saveIndex();
    broadcast({ type: "knowledge", docs: listDocs() });
    return index[cleanName];
  }

  function deleteDoc(filename) {
    const cleanName = path.basename(filename);
    const filePath = path.join(FILES_DIR, cleanName);
    try { fs.rmSync(filePath, { force: true }); } catch {}
    delete index[cleanName];
    saveIndex();
    broadcast({ type: "knowledge", docs: listDocs() });
    return { ok: true };
  }

  // Monta o resumo relevante para injetar no cérebro do atendente
  function buildPromptContext(query = "", maxChars = 8000) {
    const docs = Object.values(index);
    if (!docs.length) return "";

    const fullTextLength = docs.reduce((acc, d) => acc + (d.text?.length || 0), 0);

    // Se todos os documentos somados cabem confortavelmente no contexto (<= 8000 caracteres)
    if (fullTextLength <= maxChars) {
      return docs.map(d => `=== [ARQUIVO: ${d.name} (${d.type.toUpperCase()})] ===\n${d.text}`).join("\n\n");
    }

    // Se houver muitos documentos, faz busca por relevância de palavras-chave
    const words = String(query).toLowerCase().split(/\s+/).filter(w => w.length > 2);
    const scoredBlocks = [];

    for (const d of docs) {
      const paragraphs = (d.text || "").split(/\n\s*\n|\n/);
      for (const p of paragraphs) {
        const cleanP = p.trim();
        if (!cleanP || cleanP.length < 5) continue;
        const pLower = cleanP.toLowerCase();
        let score = 0;
        for (const w of words) {
          if (pLower.includes(w)) score += 10;
        }
        if (score > 0 || scoredBlocks.length < 5) {
          scoredBlocks.push({ file: d.name, text: cleanP, score });
        }
      }
    }

    scoredBlocks.sort((a, b) => b.score - a.score);

    let result = "";
    for (const block of scoredBlocks) {
      const chunk = `[De: ${block.file}]\n${block.text}\n\n`;
      if ((result + chunk).length > maxChars) break;
      result += chunk;
    }

    return result.trim();
  }

  return {
    listDocs,
    addDoc,
    deleteDoc,
    buildPromptContext
  };
}
