// Gera o pacote da Microsoft Store (MSIX) da Central de Agentes — só no PC do dono.
// Monta sozinho os arquivos da versão de cliente (sem a área do dono), igual ao instalador.
// Saída: instaladores\Central-de-Agentes-<versão>.msix  (envie em Partner Center → Central de Agentes → Iniciar envio → Pacotes).
// O pacote vai sem assinatura: a Microsoft assina na certificação da Store.
// Desde 09/12/2026 o pacote NÃO pede a permissão restrita "unvirtualizedResources" (a Store recusou): a Central roda
// dentro do isolamento normal do Windows. A extensão do Chrome (3.x) fala direto com a Central em 127.0.0.1, sem registro.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const BUILDS = path.join(DIR, "instaladores");
// A montagem é feita aqui mesmo (a do gerar-e-publicar é apagada depois que o instalador fica pronto).
let APP = "";
// Versão de teste: node gerar-msix.mjs --teste  (instala ao lado da sua Central, em outra pasta e outras portas)
const TESTE_PC = process.argv.includes("--teste");
const TMP = path.join(BUILDS, "_msix");
const ID = { name: process.argv.includes("--teste") ? "CentraldeAgentes.Teste" : "CentraldeAgentes.CentraldeAgentes", publisher: "CN=362182E8-3E7A-47F0-9F1E-033EAFB67AEC", publisherName: "Central de Agentes", display: process.argv.includes("--teste") ? "Central de Agentes (TESTE)" : "Central de Agentes" };
const DESCRICAO = "Seu agente de IA que trabalha no seu computador e no WhatsApp: planilhas, documentos, pesquisas, e-mail e rotinas automáticas.";
const fail = (m) => { console.log("\n  [!!] " + m + "\n"); process.exit(1); };
const ok = (m) => console.log("  [OK] " + m);

// ---------- 1. versão e arquivos montados ----------
const verOf = (f) => { try { return fs.readFileSync(f, "utf8").match(/const VERSION = "([\d.]+)"/)[1]; } catch { return ""; } };
const VERSION = verOf(path.join(DIR, "servidor.mjs"));
if (!VERSION) fail("Não achei a versão em servidor.mjs.");
if (!process.env.CDA_MSIX_TESTE) {
  console.log("\n== Montando os arquivos da versão de cliente ==");
  const { createBrand } = await import("./marca.mjs");
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(DIR, "config.json"), "utf8")); } catch {}
  const brand = createBrand({ dir: DIR, cfg, saveConfig: () => {}, version: VERSION });
  const st = brand.stageClient();
  APP = st.app;
} else APP = path.join(BUILDS, "_montagem", "app");
const montada = verOf(path.join(APP, "servidor.mjs"));
if (montada !== VERSION) fail(`A montagem saiu na versão ${montada || "?"} e o código está na ${VERSION}.`);
if (!process.env.CDA_MSIX_TESTE && !fs.existsSync(path.join(APP, "componentes", "node_modules", "baileys", "package.json"))) fail("A montagem saiu sem os componentes da Central (componentes\\node_modules). Rode preparar-motor.cmd e tente de novo.");
const v4 = (VERSION.split(".").map(Number).concat([0, 0, 0])).slice(0, 3).join(".") + ".0";
const RUNTIME = [path.join(process.env.ProgramFiles || "", "nodejs"), path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "runtime")].find(d => fs.existsSync(path.join(d, "node.exe")));
if (!RUNTIME) fail("Não achei o node.exe (runtime) para colocar no pacote.");
console.log(`\n== Gerando o pacote da Microsoft Store — versão ${VERSION} (${v4}) ==`);
fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(path.join(TMP, "Assets"), { recursive: true });

const TESTE = !!process.env.CDA_MSIX_TESTE;
if (TESTE) { for (const n of ["CentralAgentes.exe", "CentralFundo.exe"]) fs.writeFileSync(path.join(TMP, n), "MZteste"); }
// ---------- 2. lançador (CentralAgentes.exe e CentralFundo.exe) ----------
const csc = TESTE ? "teste" : [path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")].find(f => fs.existsSync(f));
if (!TESTE) { if (!csc) fail("Não achei o compilador do Windows (csc.exe, .NET Framework 4).");
const ico = [path.join(APP, "marca", "logo.ico"), path.join(DIR, "marca", "logo.ico")].find(f => fs.existsSync(f));
for (const exe of ["CentralAgentes.exe", "CentralFundo.exe"]) {
  const args = ["/nologo", ...(TESTE_PC ? ["/define:TESTE"] : []), "/target:winexe", "/optimize+", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", `/out:${path.join(TMP, exe)}`, ...(ico ? [`/win32icon:${ico}`] : []), path.join(DIR, "lancador-msix.cs")];
  const r = spawnSync(csc, args, { encoding: "utf8" });
  if (r.status !== 0) fail("Falha ao compilar o lançador: " + (r.stdout || r.stderr).slice(0, 800));
}
} ok("lançador compilado");

// ---------- 3. ícones da loja (a partir do logo da marca) ----------
const logo = [path.join(APP, "marca", "logo.png"), path.join(DIR, "marca", "logo.png")].find(f => fs.existsSync(f));
if (!logo) fail("Não achei marca\\logo.png.");
const sizes = [["Square44x44Logo.png", 44, 44, 0.86], ["Square44x44Logo.targetsize-44_altform-unplated.png", 44, 44, 0.86], ["Square150x150Logo.png", 150, 150, 0.62], ["Wide310x150Logo.png", 310, 150, 0.62], ["StoreLogo.png", 50, 50, 0.86], ["LargeTile.png", 310, 310, 0.6], ["SmallTile.png", 71, 71, 0.7]];
const ps = `Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${logo.replace(/'/g, "''")}')
${sizes.map(([n, w, h, f]) => `$b = New-Object System.Drawing.Bitmap ${w}, ${h}; $g = [System.Drawing.Graphics]::FromImage($b); $g.InterpolationMode = 'HighQualityBicubic'; $g.SmoothingMode = 'HighQuality'; $g.Clear([System.Drawing.Color]::Transparent)
$s = [Math]::Min(${w}, ${h}) * ${f}; $g.DrawImage($src, [single]((${w} - $s) / 2), [single]((${h} - $s) / 2), [single]$s, [single]$s); $b.Save('${path.join(TMP, "Assets", n).replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose()`).join("\n")}
$src.Dispose()`;
if (TESTE) for (const [n] of sizes) fs.copyFileSync(logo, path.join(TMP, "Assets", n));
const pr = TESTE ? { status: 0 } : spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], { encoding: "utf8" });
if (pr.status !== 0 || !fs.existsSync(path.join(TMP, "Assets", "StoreLogo.png"))) fail("Falha ao gerar os ícones: " + (pr.stderr || pr.stdout).slice(0, 600));
ok("ícones gerados");

// ---------- 4. manifesto ----------
const xe = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const manifest = `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap desktop rescap">
  <Identity Name="${ID.name}" Publisher="${ID.publisher}" Version="${v4}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${xe(ID.display)}</DisplayName>
    <PublisherDisplayName>${xe(ID.publisherName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="pt-BR" />
  </Resources>
  <Applications>
    <Application Id="CentralDeAgentes" Executable="CentralAgentes.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="${xe(ID.display)}" Description="${xe(DESCRICAO)}" BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150x150Logo.png" Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png" Square310x310Logo="Assets\\LargeTile.png" Square71x71Logo="Assets\\SmallTile.png" />
      </uap:VisualElements>
      <Extensions>
        <desktop:Extension Category="windows.startupTask" Executable="CentralFundo.exe" EntryPoint="Windows.FullTrustApplication">
          <desktop:StartupTask TaskId="CentralDeAgentesFundo" Enabled="${TESTE_PC ? "false" : "true"}" DisplayName="${xe(ID.display)}" />
        </desktop:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`;
fs.writeFileSync(path.join(TMP, "AppxManifest.xml"), manifest, "utf8");
fs.writeFileSync(path.join(TMP, "versao-pacote.txt"), VERSION, "utf8");
ok("manifesto pronto");

// ---------- 5. lista de arquivos do pacote ----------
const files = []; // { name: "a\\b.js", src }
const SKIP_EXT = /\.(pdb)$/i;
function walk(base, prefix, skipTop = []) {
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    if (!prefix && skipTop.includes(e.name.toLowerCase())) continue;
    const src = path.join(base, e.name), name = prefix ? prefix + "\\" + e.name : e.name;
    if (e.isDirectory()) walk(src, name);
    else if (e.isFile() && !SKIP_EXT.test(e.name)) files.push({ name, src });
  }
}
walk(APP, "", ["runtime", "registro.txt"]);
const stripAdmin = (t) => t.replace(/\/\*<ADMIN>[\s\S]*?\/\*<\/ADMIN>\*\//g, "");
fs.mkdirSync(path.join(TMP, "novos"), { recursive: true });
for (const f of files) {
  if (f.name.includes("\\") || !/\.(mjs|html)$/i.test(f.name)) continue;
  const dev = path.join(DIR, f.name);
  if (fs.existsSync(dev) && fs.statSync(dev).mtimeMs > fs.statSync(f.src).mtimeMs) {
    const novo = path.join(TMP, "novos", f.name); fs.writeFileSync(novo, stripAdmin(fs.readFileSync(dev, "utf8"))); f.src = novo;
    console.log("  [i] usando a versão mais nova de " + f.name);
  }
}
walk(RUNTIME, "runtime");
const RUNTIME_SKIP = /^runtime\\(CHANGELOG\.md|README\.md|install_tools\.bat)$/i;
for (let i = files.length - 1; i >= 0; i--) if (RUNTIME_SKIP.test(files[i].name)) files.splice(i, 1);
for (const n of ["CentralAgentes.exe", "CentralFundo.exe", "versao-pacote.txt"]) files.push({ name: n, src: path.join(TMP, n) });
for (const [n] of sizes) files.push({ name: "Assets\\" + n, src: path.join(TMP, "Assets", n) });
// ---------- 5b. confere os executáveis do pacote ----------
// A Store assina todo arquivo executável (PE) do pacote; se UM estiver corrompido ou for de outra arquitetura,
// o envio inteiro falha no pré-processamento com "0x800700C1". Esses arquivos nem rodariam neste PC: ficam de fora.
function peDefeito(src) {
  let fd; try {
    const tam = fs.statSync(src).size; if (tam < 64) return "";
    fd = fs.openSync(src, "r"); const b = Buffer.alloc(Math.min(tam, 8192)); fs.readSync(fd, b, 0, b.length, 0);
    if (b.readUInt16LE(0) !== 0x5a4d) return "";
    const pe = b.readUInt32LE(0x3c);
    if (pe + 24 > b.length || b.readUInt32LE(pe) !== 0x4550) return /\.(exe|dll|node|sys)$/i.test(src) ? "cabeçalho inválido" : "";
    const maq = b.readUInt16LE(pe + 4);
    if (maq !== 0x8664 && maq !== 0x14c) return "feito para outro tipo de processador (0x" + maq.toString(16) + ")";
    const opt = pe + 24, magic = b.readUInt16LE(opt), nSec = b.readUInt16LE(pe + 6), soh = b.readUInt16LE(pe + 20);
    for (let i = 0; i < nSec; i++) { const sh = opt + soh + i * 40; if (sh + 40 > b.length) return "tabela de seções cortada"; const sz = b.readUInt32LE(sh + 16), ptr = b.readUInt32LE(sh + 20); if (sz && ptr + sz > tam) return "arquivo cortado (incompleto)"; }
    const dd = opt + (magic === 0x20b ? 112 : 96), nDD = b.readUInt32LE(opt + (magic === 0x20b ? 108 : 92));
    if (nDD > 4 && dd + 40 <= b.length) { const co = b.readUInt32LE(dd + 32), cs = b.readUInt32LE(dd + 36); if ((co || cs) && (co + cs > tam || co % 8)) return "assinatura digital corrompida"; }
    return "";
  } catch { return ""; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
{
  const fora = [];
  for (let i = files.length - 1; i >= 0; i--) { const motivo = peDefeito(files[i].src); if (motivo) { fora.push(`${files[i].name} — ${motivo}`); files.splice(i, 1); } }
  if (fora.length) { console.log(`  [!] ${fora.length} executável(is) com defeito ficaram fora do pacote (a Store recusaria):`); for (const x of fora) console.log("      " + x); }
  ok("executáveis conferidos");
}
const seen = new Map();
for (const f of files) { const k = f.name.toLowerCase(); if (seen.has(k)) fail("Dois arquivos com o mesmo nome (maiúsculas/minúsculas): " + f.name); seen.set(k, 1); }
files.push({ name: "AppxManifest.xml", src: path.join(TMP, "AppxManifest.xml") });
if (files.length > 65000) fail("Arquivos demais para o pacote: " + files.length);
ok(`${files.length} arquivos`);

// ---------- 6. pacote (feito pela ferramenta oficial da Microsoft: makeappx.exe) ----------
// Procura o makeappx: primeiro em ferramentas-msix (baixado do NuGet oficial), depois no Windows SDK.
function acharMakeappx() {
  const cands = [];
  const raizes = [path.join(DIR, "ferramentas-msix", "pkg", "bin"), path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Windows Kits", "10", "bin")];
  for (const r of raizes) { try { for (const v of fs.readdirSync(r).sort().reverse()) { const f = path.join(r, v, "x64", "makeappx.exe"); if (fs.existsSync(f)) cands.push(f); } } catch {} }
  return cands[0] || "";
}
const MAKEAPPX = TESTE ? "" : acharMakeappx();
if (!TESTE && !MAKEAPPX) fail("Não achei o makeappx.exe. Ele fica em ferramentas-msix\\pkg\\bin\\<versão>\\x64 (pacote Microsoft.Windows.SDK.BuildTools do NuGet).");
const out = path.join(BUILDS, `Central-de-Agentes-${VERSION}${TESTE_PC ? "-TESTE" : ""}.msix`);
const LAYOUT = path.join(TMP, "layout");
fs.rmSync(LAYOUT, { recursive: true, force: true }); fs.mkdirSync(LAYOUT, { recursive: true });
let count = 0;
for (const f of files) {
  const d = path.join(LAYOUT, f.name); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(f.src, d);
  if (++count % 5000 === 0) console.log(`  … ${count}/${files.length} copiados`);
}
ok("pasta do pacote montada: " + LAYOUT);
if (TESTE) { ok("modo de teste do gerador: pacote não criado"); process.exit(0); }
// Teste rápido no PC do dono: só a pasta (registrada com Add-AppxPackage -Register), sem o makeappx.
if (TESTE_PC && process.argv.includes("--so-pasta")) { ok("pasta de teste pronta (sem empacotar): " + LAYOUT); process.exit(0); }
fs.rmSync(out, { force: true });
console.log("  … empacotando com o makeappx (leva alguns minutos)");
const mk = spawnSync(MAKEAPPX, ["pack", "/d", LAYOUT, "/p", out, "/o"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const saida = ((mk.stdout || "") + (mk.stderr || "")).trim();
fs.writeFileSync(path.join(BUILDS, "makeappx.log"), saida, "utf8");
if (mk.status !== 0 || !fs.existsSync(out)) fail("O makeappx recusou o pacote (detalhes em instaladores\\makeappx.log):\n" + saida.split(/\r?\n/).filter(l => /error|erro|warning|aviso/i.test(l)).slice(0, 15).join("\n"));
ok(`pacote criado: ${out} (${(fs.statSync(out).size / 1048576).toFixed(0)} MB)`);
if (!TESTE_PC) fs.rmSync(LAYOUT, { recursive: true, force: true }); // a pasta de teste fica para o Add-AppxPackage -Register
console.log("\n  Envie este arquivo em Partner Center → Central de Agentes → Iniciar envio → Pacotes.\n");
