// Sobe o número da versão sozinho antes de gerar o instalador: compara com a versão que está publicada no site
// e, se a daqui não for maior, passa para a seguinte (ex.: 4.1.28 publicada -> 4.1.29). Assim a atualização
// automática dos clientes sempre enxerga a versão nova.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const DIR = path.dirname(fileURLToPath(import.meta.url));
const arq = path.join(DIR, "servidor.mjs");
const txt = fs.readFileSync(arq, "utf8");
const m = txt.match(/const VERSION = "(\d+)\.(\d+)\.(\d+)";/);
if (!m) { console.log("  [!!] Não achei a versão no servidor.mjs."); process.exit(1); }
const local = [Number(m[1]), Number(m[2]), Number(m[3])];
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
let pub = null;
try {
  const r = await fetch("https://agentes.stockline.com.br/baixar", { method: "HEAD", signal: AbortSignal.timeout(20000) });
  const v = String(r.headers.get("content-disposition") || "").match(/(\d+)\.(\d+)\.(\d+)\.exe/);
  if (v) pub = [Number(v[1]), Number(v[2]), Number(v[3])];
} catch {}
let nova = local;
if (pub && cmp(local, pub) <= 0) nova = [pub[0], pub[1], pub[2] + 1];
else if (!pub) nova = [local[0], local[1], local[2] + 1]; // sem internet para conferir: sobe uma, por garantia
const txtNova = nova.join(".");
if (txtNova !== local.join(".")) {
  fs.writeFileSync(arq, txt.replace(m[0], `const VERSION = "${txtNova}";`));
  console.log(`  [OK] Versão nova: ${txtNova}` + (pub ? ` (a publicada é ${pub.join(".")})` : ""));
} else console.log(`  [OK] Versão ${txtNova} (maior que a publicada ${pub.join(".")})`);
