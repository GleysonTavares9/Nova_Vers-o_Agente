// Sobe para o GitHub tudo o que está funcionando, com segurança:
// confere os arquivos do pacote, bloqueia senhas/chaves, faz o commit com a versão, sincroniza e envia.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const git = (args, show = false) => {
  const r = spawnSync("git", args, { cwd: DIR, encoding: "utf8", windowsHide: true, stdio: show ? "inherit" : "pipe" });
  return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || ""), err: r.error };
};
const stop = (m) => { console.log("\n[!!] " + m + "\n"); process.exit(1); };

console.log("\n== Subindo a Central de Agentes para o GitHub ==\n");
if (git(["--version"]).err) stop("Git não encontrado. Instale em https://git-scm.com e rode de novo.");

// 1) Pacote completo?
const chk = spawnSync(process.execPath, [path.join(DIR, "preparar-motor.mjs"), "--conferir"], { cwd: DIR, encoding: "utf8" });
const missing = /Faltam arquivos: (.*)/.exec(chk.stdout || "");
if (missing) stop("Faltam arquivos no projeto: " + missing[1] + ". Nada foi enviado.");

// 2) Versão
const version = (fs.readFileSync(path.join(DIR, "servidor.mjs"), "utf8").match(/const VERSION = "([^"]+)"/) || [])[1] || "?";

// 3) Prepara o envio e bloqueia segredos
// Relatórios e planilhas da empresa não são código: se já estiverem no Git, saem dele (o arquivo continua no PC).
const DADOS_RE = /\.(xlsx|xlsm|xls|csv|pbit|pbix)$|(^|\/)Painel_BI[^/]*\.html$|(^|\/)Relat[^/]*rio[^/]*\.html$/i;
const rastreados = git(["ls-files", "-z"]).out.split("\0").filter(Boolean);
const tirar = rastreados.filter((f) => DADOS_RE.test(f));
if (tirar.length) {
  console.log("  Tirando do Git (continuam no seu PC): " + tirar.join(", "));
  for (const f of tirar) git(["rm", "--cached", "-q", "--", f]);
}
git(["add", "-A"]);
const staged = git(["diff", "--cached", "--name-only"]).out.split(/\r?\n/).filter(Boolean);
const entrando = new Set(git(["diff", "--cached", "--name-only", "--diff-filter=ACMR"]).out.split(/\r?\n/).filter(Boolean)); // remoções não contam
const forbidden = staged.filter(f => entrando.has(f)).filter(f => DADOS_RE.test(f) || /(^|\/)config\.json$|\.pem$|^motor\/casa\/|^motor\/node_modules\/|^dados\/|^canais\/|^meus-arquivos\/|^ferramentas-msix\/|^instaladores\/|\.(msix|appx|nupkg|apk|aab|exe)$|extensao-pareamento\.txt$/i.test(f));
if (forbidden.length) { git(["reset", "-q"]); stop("Estes arquivos têm dados privados e NÃO podem ir para o GitHub: " + forbidden.join(", ")); }
const diff = git(["diff", "--cached", "-U0"]).out;
const secret = /(sk_live_[0-9a-zA-Z]{10,}|rk_live_[0-9a-zA-Z]{10,}|whsec_[0-9a-zA-Z]{10,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|AIza[0-9A-Za-z_-]{30,}|gsk_[0-9A-Za-z]{20,}|sk-or-v1-[0-9a-f]{20,}|sk-ant-[0-9A-Za-z_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|CDA-(?!XXXX)[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})/.exec(diff);
if (secret) { git(["reset", "-q"]); stop("Encontrei o que parece uma chave/senha nas alterações (" + secret[1].slice(0, 12) + "…). Tire do código antes de subir. Nada foi enviado."); }

if (!staged.length) console.log("  Nenhuma alteração nova para enviar (o GitHub já está igual).");
else {
  console.log(`  ${staged.length} arquivo(s) alterado(s):`);
  for (const f of staged.slice(0, 40)) console.log("   - " + f);
  if (staged.length > 40) console.log(`   … e mais ${staged.length - 40}`);
  const stamp = new Date().toLocaleString("pt-BR");
  const c = git(["commit", "-m", `Central de Agentes ${version} (${stamp})`]);
  if (!c.ok) stop("Não consegui fazer o commit:\n" + c.out);
}

// 4) Sincroniza e envia
console.log("\n  Sincronizando com o GitHub…");
const pull = git(["pull", "--rebase", "origin", "main"], true);
if (!pull.ok) stop("Conflito ao sincronizar. Resolva com 'git status' (ou me chame) e rode de novo.");
console.log("\n  Enviando…");
const push = git(["push", "-u", "origin", "main"], true);
if (!push.ok) stop("Falha ao enviar. Confira o login do GitHub neste computador.");
console.log(`\n[OK] Versão ${version} no GitHub. Para montar em outro PC: baixe o código e rode preparar-motor.cmd.\n`);
