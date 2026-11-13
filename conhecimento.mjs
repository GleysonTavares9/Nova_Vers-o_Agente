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

const MTR_HEADER_MARK = "[FICHA TÉCNICA ESTRUTURADA PELO MOTOR]";

function normalizarPesoDecimal(numStr) {
  return String(numStr || "").replace(/,(\d*?)0+$/, (_, dec) => (dec ? "," + dec : ""));
}

function normalizarPesosNoTexto(texto) {
  return String(texto || "").replace(
    /\b(\d{1,6},\d{1,3}0{2,4})\s*(Quilograma|Quilogramas|kg|Tonelada|Toneladas|Litro|Litros)?\b/gi,
    (full, numStr, unit) => {
      const clean = normalizarPesoDecimal(numStr);
      if (!unit) return full;
      const uLow = unit.toLowerCase();
      const shortU = uLow.startsWith("quilo") || uLow === "kg" ? "kg" : (uLow.startsWith("ton") ? "t" : "L");
      return `${numStr} ${unit} (equivalente a ${clean} ${shortU})`;
    }
  );
}

function parseMtrEntitySection(secText) {
  if (!secText) return null;
  const s = String(secText).replace(/\r\n?/g, "\n");
  const razao = (s.match(/Raz[ãa]o\s+Social\s*:\s*(.+?)(?=\s+CPF\/CNPJ\s*:|\n|$)/i) || [])[1]?.trim() || "";
  const cnpj = (s.match(/CPF\/CNPJ\s*:\s*(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})/i) || [])[1]?.trim() || "";
  const end = (s.match(/Endere[çc]o\s*:\s*(.+?)(?=\s+Telefone\s*:|\n|$)/i) || [])[1]?.trim() || "";
  const mun = (s.match(/Munic[íi]pio\s*:\s*(.+?)(?=\s+Estado\s*:|\n|$)/i) || [])[1]?.trim() || "";
  const uf = (s.match(/Estado\s*:\s*([A-Z]{2})\b/i) || [])[1]?.trim() || "";
  const tel = (s.match(/Telefone\s*:\s*([\(\)\d\s-]{8,20})/i) || [])[1]?.trim() || "";
  if (!razao && !cnpj) return null;
  const fullAddr = [end, mun && uf ? `${mun} - ${uf}` : (mun || uf)].filter(Boolean).join(", ");
  return { name: razao, cnpj, address: fullAddr, tel };
}

function extrairMtrEstruturado(rawText, filename = "") {
  const txt = String(rawText || "").replace(/\r\n?/g, "\n");
  if (!/MANIFESTO\s+DE\s+TRANSPORTE\s+DE\s+RES[ÍI]DUOS|\bMTR\s*n[º°o]/i.test(txt)) {
    return null;
  }

  const flat = txt.replace(/\s+/g, " ").trim();

  // 1. Número do MTR
  let mtrNum = (flat.match(/MTR\s*(?:n[º°o.]*)?\s*[:\-]?\s*(\d{6,15})\b/i) || [])[1] || "";
  if (!mtrNum) {
    const fnMatch = String(filename || "").match(/(\d{8,15})/);
    if (fnMatch && flat.includes(fnMatch[1])) mtrNum = fnMatch[1];
  }

  // 2. Seções alinhadas pelo parser espacial X/Y
  const secBetween = (startRe, endRe) => {
    const sm = txt.match(startRe);
    if (!sm || sm.index == null) return "";
    const after = txt.slice(sm.index + sm[0].length);
    if (!endRe) return after;
    const em = after.match(endRe);
    return em && em.index != null ? after.slice(0, em.index) : after;
  };

  const secGer = secBetween(/Identifica[çc][ãa]o\s+do\s+Gerador/i, /Identifica[çc][ãa]o\s+do\s+Transportador/i);
  const secTransp = secBetween(/Identifica[çc][ãa]o\s+do\s+Transportador/i, /Identifica[çc][ãa]o\s+do\s+Destinador/i);
  const secDest = secBetween(/Identifica[çc][ãa]o\s+do\s+Destinador/i, /Observa[çc][õo]es\s+do\s+Gerador|Identifica[çc][ãa]o\s+dos\s+Res[íi]duos/i);
  const secRes = secBetween(/Identifica[çc][ãa]o\s+dos\s+Res[íi]duos/i, /Observa[çc][ãa]o\s+do\s+Recebimento|Este\s+MTR\s+n[ãa]o\s+substitui/i);

  let dataEmissao = (txt.match(/data\s+da\s+emiss[ãa]o\s*:\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1] || "";
  const allDates = [...new Set([...flat.matchAll(/\b(\d{2}\/\d{2}\/\d{4})\b/g)].map(m => m[1]))];
  if (!dataEmissao && allDates.length === 1) dataEmissao = allDates[0];

  let gerador = parseMtrEntitySection(secGer);
  let transp = parseMtrEntitySection(secTransp);
  let dest = parseMtrEntitySection(secDest);

  // Responsável pela Emissão (na seção do Gerador)
  let respEmissao = "";
  const emMatch = secGer.match(/nome\s+e\s+assinatura\s+do\s+respons[áa]vel\s*\n\s*([^\n]+)/i);
  if (emMatch) {
    respEmissao = emMatch[1].replace(/\s+/g, " ").trim();
  }

  // Motorista e Placa (na seção do Transportador)
  const placaTransp = (secTransp.match(/(?<![A-Z0-9])([A-Z]{3}-?\d[A-Z0-9]\d{2})(?![A-Z0-9])/) || [])[1] || "";
  const placaAny = (flat.match(/(?<![A-Z0-9])([A-Z]{3}\d[A-Z0-9]\d{2})(?![A-Z0-9])/g) || []).find(p => !/^(MTR|CEP|CPF)\d/i.test(p)) || "";
  const placa = (placaTransp || placaAny).toUpperCase();

  let motorista = "";
  const motMatch = secTransp.match(/nome\s+e\s+assinatura\s+do\s+respons[áa]vel\s*\n\s*([^\n]+)/i);
  if (motMatch) {
    motorista = motMatch[1]
      .replace(new RegExp(`\\b${placa}\\b`, "gi"), "")
      .replace(/(?<![A-Z0-9])[A-Z]{3}-?\d[A-Z0-9]\d{2}(?![A-Z0-9])/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Responsável pelo Recebimento (apenas se preenchido na seção do Destinador)
  let recebedor = "";
  const recMatch = secDest.match(/nome\s+e\s+assinatura\s+do\s+respons[áa]vel\s*\n\s*([^\n]+)/i);
  if (recMatch && !/Observa[çc]|Identifica[çc]|^\s*$/i.test(recMatch[1])) {
    recebedor = recMatch[1].replace(/\s+/g, " ").trim();
  }

  // Fallback genérico caso o PDF não tenha delimitado as seções
  if (!gerador || !transp) {
    const orgRegex = /([A-ZÀ-Ú][A-Za-zÀ-ú0-9\s.&\/,-]{3,90}?(?:-\s*\d{4,6}\b|\b(?:LTDA|S\/A|S\.A\.|EIRELI|EPP|ME)\b))/g;
    for (const m of flat.matchAll(orgRegex)) {
      const cand = m[1].replace(/^(?:Raz[ãa]o\s+Social|Gerador|Transportador|Destinador)\s*[:\-]?\s*/i, "").trim();
      if (cand.length < 6 || /^(?:Avenida|Rua|Av\.|Rodovia)/i.test(cand)) continue;
      if (/SERQUIP|TRANSPORT|TRATAMENTO\s+DE\s+RES[ÍI]DUOS/i.test(cand)) {
        if (!transp) transp = { name: cand, cnpj: "", address: "", tel: "" };
      } else if (!gerador) {
        gerador = { name: cand, cnpj: "", address: "", tel: "" };
      }
    }
  }

  // 3. Itens de Resíduos: divide por item numerado (1. Grupo E ..., 2. Grupo A ...)
  const wasteItems = [];
  let totalKg = 0;
  const resText = secRes || txt;
  const itemBlocks = [];
  const itemHeaderRe = /(?:^|\n)(\d+\.\s*Grupo\s+[A-E]\b)/gi;
  const headers = [...resText.matchAll(itemHeaderRe)];
  for (let i = 0; i < headers.length; i++) {
    const start = headers[i].index ?? 0;
    const end = i + 1 < headers.length ? (headers[i + 1].index ?? resText.length) : resText.length;
    itemBlocks.push(resText.slice(start, end).trim());
  }

  for (const blk of itemBlocks) {
    const pesoMatch = blk.match(/(\d{1,5},\d{2,5})\s*(Quilograma|Quilogramas|kg|Tonelada|Litro)/i);
    if (!pesoMatch) continue;
    const rawPeso = pesoMatch[1];
    const unitRaw = pesoMatch[2];
    const numPeso = Number(rawPeso.replace(",", "."));
    if (!Number.isFinite(numPeso)) continue;
    totalKg += numPeso;
    const shortPeso = normalizarPesoDecimal(rawPeso);
    const shortUnit = /^ton/i.test(unitRaw) ? "t" : (/^litro/i.test(unitRaw) ? "L" : "kg");

    const numGrupoMatch = blk.match(/^(\d+)\.\s*(Grupo\s+[A-E])\s*[-–]?\s*([^\n,;.]{3,90})/i);
    const itemNum = numGrupoMatch ? numGrupoMatch[1] : String(wasteItems.length + 1);
    const grupo = numGrupoMatch ? numGrupoMatch[2] : "";
    const tituloCurto = numGrupoMatch ? numGrupoMatch[3].trim() : "Resíduo";

    const ibamaCodes = [...new Set([...blk.matchAll(/\b(\d{6}(?:\(\*\))?)\b/g)].map(m => m[1]))];
    const ibamaLabel = ibamaCodes.length > 2
      ? `${ibamaCodes[0]} a ${ibamaCodes[ibamaCodes.length - 1]}`
      : ibamaCodes.join(", ");

    const acondMatch = blk.match(/\b(Caixa\s+RSS(?:\s+perfurocortante)?|Bombona\s+Pl[áa]stica|Saco\s+Pl[áa]stico[^;\n]{0,30})\b/i);
    const techMatch = blk.match(/\b(Autoclave|Incinera[çc][ãa]o|Aterro|Co-processamento)\b/i);

    const detalhes = [
      ibamaLabel ? `IBAMA: ${ibamaLabel}` : "",
      acondMatch ? `Acondicionamento: ${acondMatch[1].replace(/\s+/g, " ").trim()}` : "",
      techMatch ? `Tecnologia: ${techMatch[1]}` : "",
    ].filter(Boolean).join(" | ");

    wasteItems.push(
      `Item ${itemNum} (${grupo} — ${tituloCurto}): Peso ${shortPeso} ${shortUnit} (exato no PDF: ${rawPeso} ${unitRaw})${detalhes ? ` | ${detalhes}` : ""}`
    );
  }

  const resumo = [MTR_HEADER_MARK];
  resumo.push(`Documento: Manifesto de Transporte de Resíduos (MTR)${mtrNum ? ` nº ${mtrNum}` : ""}`);
  if (dataEmissao) resumo.push(`Data de Emissão: ${dataEmissao}`);
  else if (allDates.length) resumo.push(`Datas registradas no PDF: ${allDates.join(", ")}`);
  if (gerador) {
    resumo.push(
      `Gerador do Resíduo: ${gerador.name}${gerador.cnpj ? ` | CNPJ: ${gerador.cnpj}` : ""}${gerador.address ? ` | Endereço: ${gerador.address}` : ""}${gerador.tel ? ` | Tel: ${gerador.tel}` : ""}`
    );
  }
  if (respEmissao) resumo.push(`Responsável pela Emissão (Gerador): ${respEmissao}`);
  if (transp) {
    resumo.push(
      `Transportador: ${transp.name}${transp.cnpj ? ` | CNPJ: ${transp.cnpj}` : ""}${transp.address ? ` | Endereço: ${transp.address}` : ""}${transp.tel ? ` | Tel: ${transp.tel}` : ""}`
    );
  }
  if (dest) {
    resumo.push(
      `Destinador: ${dest.name}${dest.cnpj ? ` | CNPJ: ${dest.cnpj}` : ""}${dest.address ? ` | Endereço: ${dest.address}` : ""}${dest.tel ? ` | Tel: ${dest.tel}` : ""}`
    );
  }
  if (placa) resumo.push(`Placa do Veículo: ${placa}`);
  if (motorista) resumo.push(`Motorista responsável pelo transporte: ${motorista}`);
  if (recebedor) resumo.push(`Responsável pelo recebimento/destinação: ${recebedor}`);
  if (wasteItems.length) {
    resumo.push("Resíduos e Pesos Transportados:");
    for (const wi of wasteItems) resumo.push(`- ${wi}`);
    const totalFmt = normalizarPesoDecimal(totalKg.toFixed(5).replace(".", ","));
    resumo.push(`Peso Total Somado dos Resíduos: ${totalFmt} kg`);
  }

  return resumo.join("\n");
}

function enriquecerDocumentoEstruturado(rawText, filename = "") {
  let texto = String(rawText || "").trim();
  if (!texto) return "";
  if (texto.includes(MTR_HEADER_MARK)) return texto;

  const mtrBlock = extrairMtrEstruturado(texto, filename);
  const textoNormalizado = normalizarPesosNoTexto(texto);
  if (mtrBlock) {
    return `${mtrBlock}\n\n[TEXTO COMPLETO DO DOCUMENTO]\n${textoNormalizado}`;
  }
  return textoNormalizado;
}

// --- Extrator PDF (Pure JS com ordenação espacial por coordenadas X/Y + fallback inteligente) ---
function decodePdfLiteralString(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const nx = raw[++i];
      if (nx === "n") out += "\n";
      else if (nx === "r") out += "\r";
      else if (nx === "t") out += "\t";
      else if (nx === "b") out += "\b";
      else if (nx === "f") out += "\f";
      else if (nx === "(" || nx === ")" || nx === "\\") out += nx;
      else if (nx === "\r" || nx === "\n") {
        if (nx === "\r" && raw[i + 1] === "\n") i++;
      } else if (nx >= "0" && nx <= "7") {
        let oct = nx;
        if (i + 1 < raw.length && raw[i + 1] >= "0" && raw[i + 1] <= "7") oct += raw[++i];
        if (i + 1 < raw.length && raw[i + 1] >= "0" && raw[i + 1] <= "7") oct += raw[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else {
        out += nx;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function mulPdfMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

function parsePdfStreamText(streamText) {
  const s = String(streamText || "");
  if (!/\b(?:Tj|TJ)\b/.test(s)) return "";

  const tokens = [];
  const numStack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const ctmStack = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let lm = [1, 0, 0, 1, 0, 0];
  let leading = 0;
  let hasPositioned = false;
  let seq = 0;

  const pushText = (str) => {
    const clean = str.replace(/\s+/g, " ").trim();
    if (!clean) return;
    const x = tm[4] * ctm[0] + tm[5] * ctm[2] + ctm[4];
    const y = tm[4] * ctm[1] + tm[5] * ctm[3] + ctm[5];
    tokens.push({ x, y, seq: seq++, text: clean });
  };

  const readLiteral = (startIdx) => {
    let depth = 1;
    let i = startIdx + 1;
    let buf = "";
    while (i < s.length && depth > 0) {
      const ch = s[i];
      if (ch === "\\" && i + 1 < s.length) {
        buf += ch + s[i + 1];
        i += 2;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0) break;
      }
      buf += ch;
      i++;
    }
    return { val: decodePdfLiteralString(buf), next: i + 1 };
  };

  let curLiteral = null;
  let curArray = null;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch <= " ") { i++; continue; }
    if (ch === "%") {
      while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++;
      continue;
    }
    if (ch === "(") {
      const r = readLiteral(i);
      curLiteral = r.val;
      curArray = null;
      i = r.next;
      continue;
    }
    if (ch === "[") {
      const parts = [];
      i++;
      while (i < s.length && s[i] !== "]") {
        if (s[i] === "(") {
          const r = readLiteral(i);
          parts.push({ type: "str", val: r.val });
          i = r.next;
        } else if (s[i] === "-" || (s[i] >= "0" && s[i] <= "9") || s[i] === ".") {
          let nStart = i;
          i++;
          while (i < s.length && ((s[i] >= "0" && s[i] <= "9") || s[i] === ".")) i++;
          const num = parseFloat(s.slice(nStart, i));
          if (Number.isFinite(num)) parts.push({ type: "num", val: num });
        } else {
          i++;
        }
      }
      curArray = parts;
      curLiteral = null;
      i++;
      continue;
    }
    if (ch === "<") {
      if (s[i + 1] === "<") { i += 2; continue; }
      while (i < s.length && s[i] !== ">") i++;
      i++;
      continue;
    }
    if (ch === ">" && s[i + 1] === ">") { i += 2; continue; }
    if (ch === "/") {
      i++;
      while (i < s.length && !/[\s()<>\[\]{}\/%]/.test(s[i])) i++;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "." || (ch >= "0" && ch <= "9")) {
      const start = i;
      i++;
      while (i < s.length && !/[\s()<>\[\]{}\/%]/.test(s[i])) i++;
      const num = parseFloat(s.slice(start, i));
      if (Number.isFinite(num)) {
        numStack.push(num);
        if (numStack.length > 16) numStack.shift();
      }
      continue;
    }
    // Operadores/palavras-chave
    const start = i;
    while (i < s.length && !/[\s()<>\[\]{}\/%]/.test(s[i])) i++;
    const op = s.slice(start, i);

    if (op === "q") {
      ctmStack.push([...ctm]);
    } else if (op === "Q") {
      if (ctmStack.length) ctm = ctmStack.pop();
    } else if (op === "cm" && numStack.length >= 6) {
      const args = numStack.splice(-6);
      ctm = mulPdfMatrix(args, ctm);
    } else if (op === "BT") {
      tm = [1, 0, 0, 1, 0, 0];
      lm = [1, 0, 0, 1, 0, 0];
      numStack.length = 0;
    } else if (op === "ET") {
      numStack.length = 0;
    } else if (op === "Tm" && numStack.length >= 6) {
      const args = numStack.splice(-6);
      tm = args;
      lm = [...args];
      hasPositioned = true;
    } else if ((op === "Td" || op === "TD") && numStack.length >= 2) {
      const [tx, ty] = numStack.splice(-2);
      if (op === "TD") leading = -ty;
      lm = mulPdfMatrix([1, 0, 0, 1, tx, ty], lm);
      tm = [...lm];
      hasPositioned = true;
    } else if (op === "TL" && numStack.length >= 1) {
      leading = numStack.pop();
    } else if (op === "T*") {
      lm = mulPdfMatrix([1, 0, 0, 1, 0, -leading], lm);
      tm = [...lm];
    } else if (op === "Tj") {
      if (curLiteral !== null) pushText(curLiteral);
      curLiteral = null;
    } else if (op === "'") {
      lm = mulPdfMatrix([1, 0, 0, 1, 0, -leading], lm);
      tm = [...lm];
      if (curLiteral !== null) pushText(curLiteral);
      curLiteral = null;
    } else if (op === "\"") {
      numStack.splice(-2);
      lm = mulPdfMatrix([1, 0, 0, 1, 0, -leading], lm);
      tm = [...lm];
      if (curLiteral !== null) pushText(curLiteral);
      curLiteral = null;
    } else if (op === "TJ") {
      if (Array.isArray(curArray)) {
        let joined = "";
        for (const item of curArray) {
          if (item.type === "str") joined += item.val;
          else if (item.type === "num" && item.val < -120 && joined && !joined.endsWith(" ")) joined += " ";
        }
        pushText(joined);
      }
      curArray = null;
    } else {
      numStack.length = 0;
    }
  }

  if (!tokens.length) return "";
  if (!hasPositioned) return tokens.map(t => t.text).join(" ");

  tokens.sort((a, b) => (b.y - a.y) || (a.x - b.x) || (a.seq - b.seq));
  const rows = [];
  for (const tk of tokens) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow.y - tk.y) <= 3.5) {
      lastRow.items.push(tk);
    } else {
      rows.push({ y: tk.y, items: [tk] });
    }
  }
  return rows
    .map(r => r.items.sort((a, b) => (a.x - b.x) || (a.seq - b.seq)).map(x => x.text).join(" ").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function extractPdf(buf, filename = "") {
  try {
    const str = buf.toString("binary");
    const pageTexts = [];
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let sm;
    while ((sm = streamRegex.exec(str)) !== null) {
      const raw = Buffer.from(sm[1], "binary");
      let decomp = raw;
      try { decomp = zlib.inflateSync(raw); } catch {
        try { decomp = zlib.inflateRawSync(raw); } catch {}
      }
      const text = decomp.toString("latin1");
      const parsed = parsePdfStreamText(text);
      if (parsed) {
        pageTexts.push(parsed);
        continue;
      }
      // Fallback de fluxo simples caso o stream não siga operadores padrão BT/ET
      const chunks = [];
      const tjRegex = /\((.*?)\)\s*Tj/g;
      let tm;
      while ((tm = tjRegex.exec(text)) !== null) chunks.push(tm[1]);
      const arrayRegex = /\[(.*?)\]\s*TJ/g;
      let am;
      while ((am = arrayRegex.exec(text)) !== null) {
        const subT = [...am[1].matchAll(/\((.*?)\)/g)].map(x => x[1]).join("");
        if (subT) chunks.push(subT);
      }
      if (chunks.length) {
        pageTexts.push(chunks.join(" ").replace(/\\([()\\])/g, "$1").replace(/\s+/g, " ").trim());
      }
    }
    if (pageTexts.length > 0) {
      const rawJoined = pageTexts.join("\n\n").replace(/[ \t]+\n/g, "\n").trim();
      return enriquecerDocumentoEstruturado(rawJoined, filename);
    }
    // Fallback: extração de caracteres legíveis do fluxo bruto
    const ascii = buf.toString("utf8").replace(/[^\x20-\x7E\xA0-\xFF\n\r\t]/g, " ");
    const lines = ascii.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 20 && !/obj|endobj|stream|xref/i.test(l));
    return enriquecerDocumentoEstruturado(lines.slice(0, 100).join("\n"), filename);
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
    return extractPdf(buffer, filename);
  }
  if ([".mp3", ".wav", ".ogg", ".opus", ".m4a", ".webm", ".aac", ".flac"].includes(ext)) {
    return "";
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

  // Auto-upgrade de PDFs já indexados anteriormente sem a Ficha Técnica Estruturada pelo Motor ou com extrator antigo
  let upgradedExisting = false;
  for (const doc of Object.values(index)) {
    if (!doc || typeof doc !== "object") continue;
    const isPdf = doc.type === "pdf" || /\.pdf$/i.test(String(doc.name || ""));
    if (!isPdf) continue;
    let nextText = "";
    const diskPath = doc.name ? path.join(FILES_DIR, path.basename(doc.name)) : "";
    if (diskPath && fs.existsSync(diskPath)) {
      try {
        nextText = extractPdf(fs.readFileSync(diskPath), doc.name);
      } catch {}
    }
    if (!nextText && doc.text && !String(doc.text || "").includes(MTR_HEADER_MARK)) {
      nextText = enriquecerDocumentoEstruturado(doc.text, doc.name || "");
    }
    if (nextText && nextText !== doc.text) {
      doc.text = nextText;
      doc.charCount = nextText.length;
      upgradedExisting = true;
    }
  }
  if (upgradedExisting) saveIndex();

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

  function addDoc(filename, buffer, preExtractedText = "") {
    const cleanName = path.basename(filename).replace(/[<>:"/\\|?*]/g, "_");
    const filePath = path.join(FILES_DIR, cleanName);
    fs.writeFileSync(filePath, buffer);

    const ext = path.extname(cleanName).toLowerCase();
    let type = "texto";
    if (ext === ".pdf") type = "pdf";
    else if ([".xlsx", ".xls", ".csv"].includes(ext)) type = "excel";
    else if (ext === ".docx") type = "word";
    else if ([".mp3", ".wav", ".ogg", ".opus", ".m4a", ".webm", ".aac", ".flac"].includes(ext)) type = "audio";

    const text = preExtractedText ? String(preExtractedText).trim() : extractTextFromFile(cleanName, buffer);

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
