// Central de Agentes — HABILIDADES (pastas com SKILL.md: cabeçalho com name/description + instruções em Markdown).
// • Importadas: pacote que vem com a Central (habilidades-importadas/, licença Apache 2.0) → skills/importadas.
// • Instaladas: o dono (ou o agente, com autorização) instala de uma pasta, de um .zip ou do GitHub → skills/instaladas.
// • Aprendidas: o "jeito que funcionou" usado 3+ vezes vira SKILL.md em skills/aprendidas (o dono vê, edita, desliga).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const WIN = process.platform === "win32";
const slug = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

// Lê name/description do cabeçalho YAML (aceita description: > ou | em várias linhas).
export function lerCabecalho(texto) {
  const m = String(texto || "").replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/); if (!m) return null;
  const linhas = m[1].split(/\r?\n/); const out = {};
  for (let i = 0; i < linhas.length; i++) {
    const k = linhas[i].match(/^([a-zA-Z_-]+):\s*(.*)$/); if (!k) continue;
    let v = k[2].trim();
    if (/^[>|][-+]?$/.test(v)) { const bloco = []; while (i + 1 < linhas.length && /^(\s+|$)/.test(linhas[i + 1])) bloco.push(linhas[++i].trim()); v = bloco.join(" ").trim(); }
    out[k[1]] = v.replace(/^["']|["']$/g, "");
  }
  return out.name || out.description ? out : null;
}

function hashPasta(dir) {
  const h = crypto.createHash("sha1");
  const andar = (d) => { for (const it of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, it.name); if (it.isDirectory()) andar(f); else { h.update(it.name); h.update(String(fs.statSync(f).size)); } } };
  try { andar(dir); } catch {}
  return h.digest("hex").slice(0, 12);
}

export function criarHabilidades({ AREA, ORIGEM_IMPORTADAS, log = () => {} }) {
  const SK = path.join(AREA, "skills");
  const IMP = path.join(SK, "importadas"), INST = path.join(SK, "instaladas"), APR = path.join(SK, "aprendidas");
  for (const d of [IMP, INST, APR]) fs.mkdirSync(d, { recursive: true });

  // Copia (ou atualiza) as habilidades que vêm com a Central.
  function sincronizarImportadas() {
    try {
      if (!ORIGEM_IMPORTADAS) return 0;
      // Pacote compactado (habilidades-importadas.zip ao lado): abre uma vez por versão do arquivo.
      const zip = ORIGEM_IMPORTADAS + ".zip";
      if (fs.existsSync(zip)) {
        const marca = path.join(ORIGEM_IMPORTADAS, ".zip-versao"), v = String(fs.statSync(zip).size) + "-" + Math.round(fs.statSync(zip).mtimeMs);
        let atual = ""; try { atual = fs.readFileSync(marca, "utf8"); } catch {}
        if (atual !== v) { try { extrairZip(zip, ORIGEM_IMPORTADAS); fs.writeFileSync(marca, v); log("habilidades: pacote importado aberto"); } catch (e) { log("habilidades: " + e.message); } }
      }
      if (!fs.existsSync(ORIGEM_IMPORTADAS)) return 0;
      let n = 0;
      for (const it of fs.readdirSync(ORIGEM_IMPORTADAS, { withFileTypes: true })) {
        if (it.isFile()) { try { fs.copyFileSync(path.join(ORIGEM_IMPORTADAS, it.name), path.join(IMP, it.name)); } catch {} continue; }
        const src = path.join(ORIGEM_IMPORTADAS, it.name), dst = path.join(IMP, it.name);
        if (!fs.existsSync(path.join(src, "SKILL.md"))) continue;
        const v = hashPasta(src); let atual = ""; try { atual = fs.readFileSync(path.join(dst, ".versao"), "utf8"); } catch {}
        if (atual === v) continue;
        fs.rmSync(dst, { recursive: true, force: true }); fs.cpSync(src, dst, { recursive: true }); fs.writeFileSync(path.join(dst, ".versao"), v); n++;
      }
      if (n) log(`habilidades: ${n} importada(s) atualizada(s)`);
      return n;
    } catch (e) { log("habilidades: " + e.message); return 0; }
  }

  function extrairZip(zip, destino) {
    fs.mkdirSync(destino, { recursive: true });
    const r = WIN ? spawnSync("tar", ["-xf", zip, "-C", destino], { windowsHide: true, encoding: "utf8" })
      : spawnSync("python3", ["-c", "import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", zip, destino], { encoding: "utf8" });
    if (r.status !== 0) throw new Error("Não consegui abrir o .zip: " + (r.stderr || r.error?.message || ""));
  }
  // Acha todas as pastas com SKILL.md dentro de um lugar (um pacote pode ter várias).
  function acharSkills(dir, nivel = 0, out = []) {
    if (fs.existsSync(path.join(dir, "SKILL.md"))) { out.push(dir); return out; }
    if (nivel > 4) return out;
    try { for (const it of fs.readdirSync(dir, { withFileTypes: true })) if (it.isDirectory() && !/^(node_modules|\.git)$/.test(it.name)) acharSkills(path.join(dir, it.name), nivel + 1, out); } catch {}
    return out;
  }

  // origem: pasta, arquivo .zip ou endereço do GitHub (repositório ou pasta dentro dele).
  async function instalar(origem) {
    origem = String(origem || "").trim(); if (!origem) throw new Error("Diga de onde instalar (pasta, .zip ou endereço do GitHub).");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "central-hab-"));
    try {
      let base = origem;
      const gh = origem.match(/^https?:\/\/github\.com\/([^/]+)\/([^/#?]+)(?:\/tree\/([^/]+)\/?(.*))?/i);
      if (gh) {
        const [, dono, repo, ramo, sub] = gh; const ref = ramo || "HEAD";
        const r = await fetch(`https://codeload.github.com/${dono}/${repo.replace(/\.git$/, "")}/zip/${ref === "HEAD" ? "HEAD" : "refs/heads/" + ref}`, { signal: AbortSignal.timeout(120000) });
        if (!r.ok) throw new Error("O GitHub respondeu " + r.status + " (o repositório é público?)");
        const z = path.join(tmp, "pacote.zip"); fs.writeFileSync(z, Buffer.from(await r.arrayBuffer()));
        extrairZip(z, path.join(tmp, "x"));
        const raiz = fs.readdirSync(path.join(tmp, "x"))[0]; base = path.join(tmp, "x", raiz, ...(sub ? sub.split("/") : []));
      } else if (/\.zip$/i.test(origem)) { extrairZip(path.resolve(origem), path.join(tmp, "x")); base = path.join(tmp, "x"); }
      else base = path.resolve(origem);
      if (!fs.existsSync(base)) throw new Error("Não achei: " + origem);
      const achadas = acharSkills(base); if (!achadas.length) throw new Error("Nenhum SKILL.md encontrado nesse pacote.");
      const feitas = [];
      for (const d of achadas.slice(0, 60)) {
        const cab = lerCabecalho(fs.readFileSync(path.join(d, "SKILL.md"), "utf8"));
        if (!cab?.description) continue;
        const nome = slug(cab.name || path.basename(d)); const dst = path.join(INST, nome);
        fs.rmSync(dst, { recursive: true, force: true }); fs.cpSync(d, dst, { recursive: true, filter: (s) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(s) });
        feitas.push(nome);
      }
      if (!feitas.length) throw new Error("Os SKILL.md encontrados não têm cabeçalho com name/description.");
      log("habilidades: instaladas " + feitas.join(", "));
      return feitas;
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  }

  // Lista todas as habilidades (grupo, nome, descrição, ligada).
  function lista(desligadas = {}) {
    const out = [];
    const andar = (dir, nivel) => { let its = []; try { its = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const it of its) { if (!it.isDirectory()) continue; const f = path.join(dir, it.name); if (fs.existsSync(path.join(f, "SKILL.md"))) { let cab = null; try { cab = lerCabecalho(fs.readFileSync(path.join(f, "SKILL.md"), "utf8")); } catch {} out.push({ id: it.name, grupo: path.relative(SK, dir) || "-", descricao: (cab?.description || "").slice(0, 300), ligada: desligadas[it.name] !== false, caminho: f }); } else if (nivel < 3) andar(f, nivel + 1); } };
    andar(SK, 1);
    return out;
  }

  function remover(id) {
    for (const g of [INST, APR]) { const d = path.join(g, slug(id)); if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); return true; } }
    return false;
  }

  // Jeito aprendido (usado 3+ vezes) → SKILL.md visível.
  function promover(j) {
    const id = "aprendida-" + slug(j.titulo); const d = path.join(APR, id); fs.mkdirSync(d, { recursive: true });
    const desc = `${j.titulo}${j.quando ? ": " + j.quando : ""}`.replace(/["\n]/g, " ").slice(0, 200);
    const corpo = `---\nname: ${id}\ndescription: "${desc}"\n---\n\n# ${j.titulo}\n\n**Quando usar:** ${j.quando || "-"}\n\n## Passos que funcionaram\n${j.passos.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n${j.cuidados ? `\n## Cuidados\n${j.cuidados}\n` : ""}\n_Aprendida sozinha pela Central depois de dar certo ${j.usos} vezes. O dono pode editar ou desligar._\n`;
    fs.writeFileSync(path.join(d, "SKILL.md"), corpo, "utf8");
    log("habilidades: virou habilidade → " + id);
    return id;
  }

  return { sincronizarImportadas, instalar, lista, remover, promover, lerCabecalho, pastas: { SK, IMP, INST, APR } };
}
