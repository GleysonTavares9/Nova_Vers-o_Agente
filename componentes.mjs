// Central de Agentes — componentes próprios (WhatsApp, voz, QR code) ficam em <pasta da Central>\componentes.
// Enquanto uma instalação antiga não tiver essa pasta, usa os que vinham junto com o agente anterior.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

export function pastaComponentes(DATA) { return path.join(DATA, "componentes"); }
// Caminho do arquivo principal de um componente (procura primeiro na pasta própria).
export function resolverComponente(DATA, nome) {
  for (const base of [pastaComponentes(DATA), path.join(DATA, "motor")]) {
    if (!fs.existsSync(path.join(base, "node_modules", nome))) continue;
    try { return createRequire(path.join(base, "package.json")).resolve(nome); } catch {}
  }
  return "";
}
export async function carregarComponente(DATA, nome) {
  const f = resolverComponente(DATA, nome);
  if (!f) throw new Error("Componente da Central ausente: " + nome);
  return import(pathToFileURL(f).href);
}
// Transcrição de áudio pela nuvem da Central (sem depender de arquivos do agente anterior).
export async function transcreverNaNuvem(ia, arquivo) {
  if (!ia?.base || !ia?.key) return "";
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(arquivo)]), path.basename(arquivo));
  fd.append("language", "pt");
  const r = await fetch(ia.base.replace(/\/+$/, "") + "/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer " + ia.key }, body: fd, signal: AbortSignal.timeout(110000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || ("falha na transcrição (" + r.status + ")"));
  return String(j.text || "").trim();
}
