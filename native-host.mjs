// Conexão automática da extensão do Chrome com a Central (Native Messaging).
// O Chrome abre este programa quando a extensão da marca pede o pareamento; ele devolve o endereço do motor
// DESTA instalação (rota /browser/extension) e a chave. Só a extensão da marca (ID fixo) pode chamar.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(DIR, "motor", "native-host.log");
const log = (m) => { try { fs.appendFileSync(LOG, new Date().toISOString() + " " + m + "\n"); } catch {} };

// Porta do motor desta instalação: a mesma do servico.cmd (versão de cliente usa outra porta que a do dono).
function motorPort() {
  try { const t = fs.readFileSync(path.join(DIR, "servico.cmd"), "utf8"); const m = t.match(/CDA_MOTOR_PORT=(\d+)/); if (m) return Number(m[1]); } catch {}
  return /[\\/]Programs[\\/]Central-de-Agentes/i.test(DIR) ? 18890 : 18790;
}
function readSecret() {
  for (const f of [path.join(DIR, "motor", "casa", ".openclaw", "credentials", "browser-extension-relay.secret")]) {
    try { const s = fs.readFileSync(f, "utf8").trim(); if (s) return s; } catch {}
  }
  return "";
}
const isUp = (port) => new Promise((ok) => { const s = net.connect(port, "127.0.0.1"); s.once("connect", () => { s.destroy(); ok(true); }); s.once("error", () => ok(false)); setTimeout(() => { s.destroy(); ok(false); }, 1500); });

function reply(obj) {
  const b = Buffer.from(JSON.stringify(obj), "utf8"); const h = Buffer.alloc(4); h.writeUInt32LE(b.length, 0);
  process.stdout.write(Buffer.concat([h, b]));
}
async function handle(msg) {
  const nonce = msg?.nonce;
  const port = motorPort();
  if (msg?.op === "ensure_relay") { const up = await isUp(port); log("ensure_relay up=" + up); return reply({ v: 1, ok: true, nonce, relay: up ? "running" : "skipped" }); }
  // Preferência: o código que a Central gravou (sempre com a porta certa).
  try { const ready = fs.readFileSync(path.join(DIR, "motor", "extensao-pareamento.txt"), "utf8").trim(); if (/^wss?:\/\/\S+#\S+$/.test(ready)) { log("pareamento ok (central) porta " + port); return reply({ v: 1, ok: true, nonce, pairingString: ready }); } } catch {}
  const secret = readSecret();
  if (!secret) { log("sem chave ainda (o motor não terminou de ligar)"); return reply({ v: 1, ok: false, nonce, code: "pairing_unavailable" }); }
  log("pareamento ok porta " + port);
  return reply({ v: 1, ok: true, nonce, pairingString: `ws://127.0.0.1:${port}/browser/extension?gateway=${encodeURIComponent("ws://127.0.0.1:" + port)}#${secret}` });
}
let buf = Buffer.alloc(0);
process.stdin.on("data", async (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0);
    if (buf.length < 4 + len) break;
    const body = buf.subarray(4, 4 + len); buf = buf.subarray(4 + len);
    let msg = null; try { msg = JSON.parse(body.toString("utf8")); } catch {}
    if (!msg) { reply({ v: 1, ok: false, code: "invalid_request" }); continue; }
    try { await handle(msg); } catch (e) { log("erro: " + e.message); reply({ v: 1, ok: false, nonce: msg?.nonce, code: "manual_required" }); }
  }
});
process.stdin.on("end", () => process.exit(0));
log("iniciado em " + DIR);
