// Gerador de planilhas Excel (.xlsx) com estilo e gráficos, sem dependências.
// Entrada: { arquivo, abas: [{ nome, colunas: [...], linhas: [[...]], totais: [indices de linhas], grafico: { tipo: "linha"|"barra"|"coluna"|"pizza", titulo, categorias: 0, series: [1,2] } }], cores: { cabecalho, textoCabecalho } }
import zlib from "node:zlib";

const CRC_T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { if (zlib.crc32) return zlib.crc32(b) >>> 0; let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content); const n = Buffer.from(name); const comp = zlib.deflateRawSync(data); const c = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt32LE(c, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    parts.push(h, n, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(c, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, n); off += 30 + n.length + comp.length;
  }
  const cs = central.reduce((a, b) => a + b.length, 0);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cs, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, ...central, e]);
}
const x = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const col = (i) => { let s = ""; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const hex = (c, d) => (/^#?[0-9a-f]{6}$/i.test(c || "") ? c.replace("#", "") : d).toUpperCase();
const sheetName = (s, i) => (String(s || `Planilha${i + 1}`).replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || `Planilha${i + 1}`);
// Converte "R$ 1.234,56", "12,5%" e "1.234" em número quando der.
function num(v) {
  if (typeof v === "number" && isFinite(v)) return v;
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/^R\$\s*/, "").replace(/%$/, "");
  if (!/^-?[\d.,]+$/.test(t)) return null;
  const n = t.includes(",") ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t.replace(/\.(?=\d{3}(\D|$))/g, ""));
  return isFinite(n) ? n : null;
}

export function buildXlsx(spec) {
  const abas = (Array.isArray(spec.abas) && spec.abas.length ? spec.abas : [{ nome: "Planilha1", colunas: spec.colunas || [], linhas: spec.linhas || [] }]).slice(0, 20);
  const head = hex(spec.cores?.cabecalho, "1F4E3D"), headTxt = hex(spec.cores?.textoCabecalho, "FFFFFF");
  const files = []; const sheetsXml = [], relsXml = [], ctOver = []; let chartN = 0;
  abas.forEach((a, si) => {
    const cols = (a.colunas || []).map(String); const rows = (a.linhas || []).slice(0, 50000).map(r => Array.isArray(r) ? r : Object.values(r || {}));
    const totals = new Set((a.totais || []).map(Number));
    const width = Math.max(cols.length, ...rows.map(r => r.length), 1);
    const money = new Set(), pct = new Set();
    for (let c = 0; c < width; c++) { const name = (cols[c] || "").toLowerCase(); if (/r\$|real|reais|brl/.test(name) || (/valor|preço|preco|custo|total|receita|faturamento/.test(name) && !/us\$|usd|u\$s|dólar|dolar|€|eur|bbl|barril|%/.test(name))) money.add(c); if (/%|percent|variação|variacao/.test(name)) pct.add(c); }
    const widths = Array.from({ length: width }, (_, c) => Math.min(60, Math.max(8, (cols[c] || "").length + 2, ...rows.slice(0, 200).map(r => String(r[c] ?? "").length + 2))));
    const cell = (v, r, c, style) => {
      const ref = col(c) + r; const n = num(v);
      if (v === null || v === undefined || v === "") return style ? `<c r="${ref}" s="${style}"/>` : "";
      if (n !== null) { const st = style === 1 ? 1 : style === 2 ? (money.has(c) ? 5 : pct.has(c) ? 7 : 2) : money.has(c) ? 3 : pct.has(c) ? 6 : 4; const val = pct.has(c) && typeof v === "string" && v.trim().endsWith("%") ? n / 100 : n; return `<c r="${ref}" s="${st}"><v>${val}</v></c>`; }
      return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    };
    let sd = "";
    if (cols.length) sd += `<row r="1">${cols.map((v, c) => cell(v, 1, c, 1)).join("")}</row>`;
    rows.forEach((r, i) => { const rn = i + (cols.length ? 2 : 1); const isT = totals.has(i) || /^total/i.test(String(r[0] ?? "")); sd += `<row r="${rn}">${Array.from({ length: width }, (_, c) => cell(r[c], rn, c, isT ? 2 : 0)).join("")}</row>`; });
    const last = rows.length + (cols.length ? 1 : 0);
    let drawingRel = "";
    const g = a.grafico;
    if (g && rows.length) {
      chartN++; const cn = chartN; const name = sheetName(a.nome, si).replace(/'/g, "''");
      const catC = Number.isInteger(g.categorias) ? g.categorias : 0;
      const dataRows = rows.map((r, i) => i).filter(i => !(totals.has(i) || /^total/i.test(String(rows[i][0] ?? ""))));
      const r0 = (cols.length ? 2 : 1) + (dataRows[0] ?? 0), r1 = (cols.length ? 2 : 1) + (dataRows[dataRows.length - 1] ?? 0);
      let series = (Array.isArray(g.series) && g.series.length ? g.series : Array.from({ length: width }, (_, c) => c).filter(c => c !== catC && rows.some(r => num(r[c]) !== null))).slice(0, 8).map(Number);
      const tipo = { linha: "line", line: "line", barra: "bar", bar: "bar", coluna: "col", column: "col", pizza: "pie", pie: "pie" }[String(g.tipo || "coluna").toLowerCase()] || "col";
      if (tipo === "pie") series = series.slice(0, 1);
      const palette = [head, "3DDC97", "C2372B", "2E6AE6", "B26B00", "7A4FD0", "1F8A4C", "6B6B66"];
      const nCat = dataRows.length;
      const dPts = Array.from({ length: Math.min(nCat, 30) }, (_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${palette[i % 8]}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join("") + `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/></c:dLbls>`;
      const nonNeg = series.every(c => dataRows.every(i => (num(rows[i][c]) ?? 0) >= 0));
      const ser = series.map((c, k) => `<c:ser><c:idx val="${k}"/><c:order val="${k}"/><c:tx><c:strRef><c:f>'${name}'!$${col(c)}$1</c:f></c:strRef></c:tx>${tipo === "pie" ? dPts : `<c:spPr>${tipo === "line" ? `<a:ln w="28575"><a:solidFill><a:srgbClr val="${palette[k % 8]}"/></a:solidFill></a:ln>` : `<a:solidFill><a:srgbClr val="${palette[k % 8]}"/></a:solidFill>`}</c:spPr>`}${tipo === "line" ? `<c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>` : ""}<c:cat><c:strRef><c:f>'${name}'!$${col(catC)}$${r0}:$${col(catC)}$${r1}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>'${name}'!$${col(c)}$${r0}:$${col(c)}$${r1}</c:f></c:numRef></c:val>${tipo === "line" ? `<c:smooth val="0"/>` : ""}</c:ser>`).join("");
      const axes = `<c:axId val="1"/><c:axId val="2"/></c:${tipo === "line" ? "lineChart" : "barChart"}><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${tipo === "bar" ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="2"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/>${tipo !== "line" && nonNeg ? `<c:min val="0"/>` : ""}</c:scaling><c:delete val="0"/><c:axPos val="${tipo === "bar" ? "b" : "l"}"/><c:majorGridlines/><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
      const plot = tipo === "pie" ? `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>` : tipo === "line" ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axes}` : `<c:barChart><c:barDir val="${tipo === "bar" ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="80"/>${axes}`;
      files.push([`xl/charts/chart${cn}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1400" b="1"/></a:pPr><a:r><a:rPr lang="pt-BR" sz="1400" b="1"/><a:t>${x(g.titulo || a.nome || "Gráfico")}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>`]);
      const fromCol = width + 1;
      files.push([`xl/drawings/drawing${cn}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:col>${fromCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${fromCol + 9}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>22</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${cn + 1}" name="Gráfico ${cn}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`]);
      files.push([`xl/drawings/_rels/drawing${cn}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${cn}.xml"/></Relationships>`]);
      files.push([`xl/worksheets/_rels/sheet${si + 1}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${cn}.xml"/></Relationships>`]);
      ctOver.push(`<Override PartName="/xl/charts/chart${cn}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/xl/drawings/drawing${cn}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
      drawingRel = `<drawing r:id="rId1"/>`;
    }
    files.push([`xl/worksheets/sheet${si + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ""}>${cols.length ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` : ""}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${sd}</sheetData>${cols.length && last > 1 ? `<autoFilter ref="A1:${col(width - 1)}${last}"/>` : ""}${drawingRel}</worksheet>`]);
    sheetsXml.push(`<sheet name="${x(sheetName(a.nome, si))}" sheetId="${si + 1}" r:id="rId${si + 1}"/>`);
    relsXml.push(`<Relationship Id="rId${si + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${si + 1}.xml"/>`);
    ctOver.push(`<Override PartName="/xl/worksheets/sheet${si + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });
  const n = abas.length;
  files.push(["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ctOver.join("")}</Types>`]);
  files.push(["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`]);
  files.push(["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetsXml.join("")}</sheets></workbook>`]);
  files.push(["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsXml.join("")}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`]);
  // Estilos: 0 normal, 1 cabeçalho, 2 total, 3 R$, 4 número, 5 total R$, 6 %, 7 total %
  files.push(["xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="[Color10]&quot;▲ &quot;0.0%;[Red]&quot;▼ &quot;0.0%;0.0%"/><numFmt numFmtId="166" formatCode="0.0%"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF${headTxt}"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF${head}"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFD5D5D0"/></left><right style="thin"><color rgb="FFD5D5D0"/></right><top style="thin"><color rgb="FFD5D5D0"/></top><bottom style="thin"><color rgb="FFD5D5D0"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="8"><xf/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf fontId="1" fillId="2" borderId="1" numFmtId="4" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/><xf borderId="1" numFmtId="164" applyBorder="1" applyNumberFormat="1"/><xf borderId="1" numFmtId="4" applyBorder="1" applyNumberFormat="1"/><xf fontId="1" fillId="2" borderId="1" numFmtId="164" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/><xf borderId="1" numFmtId="165" applyBorder="1" applyNumberFormat="1"/><xf fontId="1" fillId="2" borderId="1" numFmtId="166" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]);
  return zip(files);
}
