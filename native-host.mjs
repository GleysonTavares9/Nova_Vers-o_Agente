// Native Messaging Host para pareamento automático da Extensão Chrome oficial
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const secretCandidates = [
  path.join(DIR, "motor", "casa", ".openclaw", "credentials", "browser-extension-relay.secret"),
  path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "casa", ".openclaw", "credentials", "browser-extension-relay.secret"),
  path.join(process.env.USERPROFILE || "", ".openclaw", "credentials", "browser-extension-relay.secret")
];

let secret = "";
for (const cand of secretCandidates) {
  try {
    if (fs.existsSync(cand)) {
      secret = fs.readFileSync(cand, "utf8").trim();
      if (secret) break;
    }
  } catch {}
}

const pairingString = `ws://127.0.0.1:18790/extension#${secret}`;

process.stdin.on("readable", () => {
  let lenBuf;
  while ((lenBuf = process.stdin.read(4)) !== null) {
    const len = lenBuf.readUInt32LE(0);
    const msgBuf = process.stdin.read(len);
    if (!msgBuf) break;
    try {
      const msg = JSON.parse(msgBuf.toString("utf8"));
      const nonce = msg.nonce;
      const resp = JSON.stringify({ v: 1, ok: true, nonce, pairingString });
      const respBuf = Buffer.from(resp, "utf8");
      const outLenBuf = Buffer.alloc(4);
      outLenBuf.writeUInt32LE(respBuf.length, 0);
      process.stdout.write(outLenBuf);
      process.stdout.write(respBuf);
    } catch (e) {
      const resp = JSON.stringify({ v: 1, ok: false, code: "invalid_request" });
      const respBuf = Buffer.from(resp, "utf8");
      const outLenBuf = Buffer.alloc(4);
      outLenBuf.writeUInt32LE(respBuf.length, 0);
      process.stdout.write(outLenBuf);
      process.stdout.write(respBuf);
    }
  }
});

