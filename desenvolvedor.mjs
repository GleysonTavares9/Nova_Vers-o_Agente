// Central de Agentes — MODO DESENVOLVEDOR: o agente cria um sistema do começo ao fim, testa, corrige e entrega.
// • projeto: pasta própria por sistema + NOTAS.md (decisões, como rodar, como testar, o que falta) que ele lê
//   no começo de toda conversa — não perde o fio mesmo em trabalho de dias.
// • editar: troca só o trecho necessário (rápido e barato; não reescreve o arquivo inteiro).
// • buscar: procura texto em todos os arquivos do projeto.
// • processo: deixa servidor/sistema rodando em segundo plano, espera a porta responder, mostra o log, para.
// • entregar: zip do projeto (sem node_modules/.venv) pronto para mandar.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";

const WIN = process.platform === "win32";
const IGNORAR = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", ".next", ".expo", ".cache", "coverage"]);
const slug = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);

export function criarDesenvolvedor({ AREA, BASE, ambiente = () => ({}), log = () => {} }) {
  const PROJ = path.join(AREA, "projetos"); fs.mkdirSync(PROJ, { recursive: true });
  const ATIVOS = path.join(BASE, "projetos-ativos.json");
  const ler = () => { try { return JSON.parse(fs.readFileSync(ATIVOS, "utf8")) || {}; } catch { return {}; } };
  const PROCS = new Map(); // nome -> { p, pasta, comando, log, inicio, fim }

  const ativo = (sessao) => { const p = ler()[sessao]; return p && fs.existsSync(p) ? p : null; };
  function ativar(sessao, pasta) { const j = ler(); if (pasta) j[sessao] = pasta; else delete j[sessao]; fs.writeFileSync(ATIVOS, JSON.stringify(j, null, 1)); }

  function arvore(dir, max = 90) {
    const out = [];
    const andar = (d, pre, nivel) => {
      let itens = []; try { itens = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name)); } catch { return; }
      for (const it of itens) {
        if (out.length >= max) return;
        if (IGNORAR.has(it.name) || (it.name.startsWith(".") && it.name !== ".env.example")) continue;
        out.push(pre + it.name + (it.isDirectory() ? "/" : ""));
        if (it.isDirectory() && nivel < 3) andar(path.join(d, it.name), pre + "  ", nivel + 1);
      }
    };
    andar(dir, "", 1);
    return out.join("\n") + (out.length >= max ? "\n…" : "");
  }

  // Entra nas instruções do agente quando a conversa tem projeto aberto.
  function contexto(sessao) {
    const p = ativo(sessao); if (!p) return "";
    let notas = ""; try { notas = fs.readFileSync(path.join(p, "NOTAS.md"), "utf8"); } catch {}
    if (notas.length > 7000) notas = notas.slice(0, 7000) + "\n…(NOTAS.md cortado: resuma as partes antigas com projeto acao=anotar)";
    const rodando = [...PROCS.entries()].filter(([, x]) => !x.fim).map(([n, x]) => `- ${n}: ${x.comando}`).join("\n");
    return [
      `\n# PROJETO ABERTO: ${path.basename(p)} (${p})`,
      "MODO DESENVOLVEDOR — ciclo obrigatório até ficar funcionando:",
      "1) plano curto → 2) escrever arquivos (escrever_arquivo para novos, `editar` para mudar trechos) → 3) instalar o que faltar DENTRO da pasta do projeto (npm install / python -m venv .venv + pip) → 4) escrever e rodar TESTES automáticos (comando) → 5) subir o sistema com `processo` iniciar (com porta) e conferir no `navegador` (http://localhost:PORTA) e no log → 6) erro? leia o log/stack, ache com `buscar`, corrija com `editar`, rode de novo → repita até passar.",
      "Só diga que está pronto depois de os testes passarem e de você ter aberto e usado o sistema. Ao terminar cada etapa, atualize NOTAS.md com projeto acao=anotar (o que foi feito, decisões, como rodar, como testar, o que falta). Ao entregar, use SEMPRE projeto acao=entregar (gera um .zip que abre em Windows, Mac e Linux); nunca compacte com Compress-Archive ou outro comando.",
      "Economize: não releia arquivos inteiros sem precisar; use buscar e leia só o trecho; não reescreva arquivo grande para mudar uma linha.",
      notas ? "## NOTAS.md (sua memória do projeto)\n" + notas : "## NOTAS.md ainda vazio — crie com projeto acao=anotar.",
      "## Arquivos\n" + arvore(p),
      rodando ? "## Rodando agora\n" + rodando : "",
    ].filter(Boolean).join("\n");
  }

  // ---------- processos em segundo plano ----------
  function matar(x) {
    if (!x?.p || x.fim) return;
    try { if (WIN) spawnSync("taskkill", ["/PID", String(x.p.pid), "/T", "/F"], { windowsHide: true }); else process.kill(-x.p.pid, "SIGTERM"); } catch { try { x.p.kill(); } catch {} }
  }
  const portaAberta = (porta) => new Promise((r) => { const s = net.connect({ host: "127.0.0.1", port: porta }); s.once("connect", () => { s.destroy(); r(true); }); s.once("error", () => r(false)); s.setTimeout(800, () => { s.destroy(); r(false); }); });
  const cauda = (x, n = 40) => x.log.split(/\r?\n/).slice(-n).join("\n");

  async function iniciar(a, pastaPadrao) {
    const nome = slug(a.nome) || "app"; const pasta = a.pasta ? path.resolve(pastaPadrao || AREA, a.pasta) : (pastaPadrao || AREA);
    if (!a.comando) return "Diga o comando (ex.: npm run dev, python app.py).";
    if (PROCS.get(nome) && !PROCS.get(nome).fim) matar(PROCS.get(nome));
    const p = WIN
      ? spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", a.comando], { cwd: pasta, windowsHide: true, env: { ...process.env, ...ambiente(), FORCE_COLOR: "0", BROWSER: "none" } })
      : spawn("bash", ["-lc", a.comando], { cwd: pasta, detached: true, env: { ...process.env, ...ambiente(), FORCE_COLOR: "0", BROWSER: "none" } });
    const x = { p, pasta, comando: a.comando, log: "", inicio: Date.now(), fim: null, codigo: null };
    const add = (d) => { x.log += String(d).replace(/\x1b\[[0-9;]*m/g, ""); if (x.log.length > 200000) x.log = x.log.slice(-120000); };
    p.stdout.on("data", add); p.stderr.on("data", add);
    p.on("close", (c) => { x.fim = Date.now(); x.codigo = c; });
    p.on("error", (e) => { add("\n" + e.message); x.fim = Date.now(); x.codigo = -1; });
    PROCS.set(nome, x);
    log(`desenvolvedor: iniciou "${nome}": ${a.comando}`);
    const ate = Date.now() + Math.min(180, Math.max(3, Number(a.segundos) || (a.porta || a.esperar_texto ? 60 : 6))) * 1000;
    let re = null; try { re = a.esperar_texto ? new RegExp(a.esperar_texto, "i") : null; } catch {}
    let pronto = false;
    while (Date.now() < ate && !x.fim) {
      if (a.porta && await portaAberta(Number(a.porta))) { pronto = true; break; }
      if (re && re.test(x.log)) { pronto = true; break; }
      await new Promise((r) => setTimeout(r, 700));
    }
    if (x.fim) return `"${nome}" PAROU logo depois de iniciar (código ${x.codigo}). Log:\n${cauda(x, 60)}`;
    const est = a.porta ? (pronto ? `respondendo na porta ${a.porta} → http://localhost:${a.porta}` : `ainda NÃO respondeu na porta ${a.porta}`) : (re ? (pronto ? "pronto (texto apareceu no log)" : "o texto esperado ainda não apareceu") : "rodando");
    return `"${nome}" ${est}. Últimas linhas do log:\n${cauda(x, 30)}`;
  }

  async function entregar(p) {
    const nome = path.basename(p); const destino = path.join(path.dirname(p), `${nome}-entrega.zip`);
    try { fs.rmSync(destino, { force: true }); } catch {}
    const fora = [...IGNORAR, ".env"]; let r;
    if (WIN) r = spawnSync("tar", ["-a", "-c", "-f", destino, ...fora.flatMap((e) => ["--exclude", e]), nome], { cwd: path.dirname(p), windowsHide: true, encoding: "utf8" }); // tar do Windows gera .zip de verdade
    else {
      const py = "import os,sys,zipfile\nfora=set(sys.argv[3:]);z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nfor b,ds,fs in os.walk(sys.argv[2]):\n ds[:]=[d for d in ds if d not in fora]\n for f in fs:\n  if f in fora: continue\n  c=os.path.join(b,f);z.write(c,os.path.relpath(c,os.path.dirname(sys.argv[2])))\nz.close()";
      r = spawnSync("python3", ["-c", py, destino, p, ...fora], { encoding: "utf8" });
    }
    if (r.status !== 0 || !fs.existsSync(destino)) return { erro: "Não consegui compactar: " + (r.stderr || r.error?.message || "erro desconhecido") };
    return { arquivo: destino, kb: Math.round(fs.statSync(destino).size / 1024) };
  }

  const ferramentas = [
    { nome: "projeto", descricao: "MODO DESENVOLVEDOR para criar/consertar sistemas, sites, apps, APIs e automações maiores. criar = pasta nova do projeto e abre; abrir = continua um projeto existente; lista = projetos existentes; anotar = atualiza o NOTAS.md (sua memória do projeto: decisões, como rodar, como testar, o que falta — mande o texto da seção); entregar = gera o zip final; fechar = sai do modo desenvolvedor.", esquema: { type: "object", properties: { acao: { type: "string", enum: ["criar", "abrir", "lista", "anotar", "entregar", "fechar"] }, nome: { type: "string" }, secao: { type: "string", description: "anotar: título da seção (ex.: Como rodar, Decisões, Falta)" }, texto: { type: "string", description: "anotar: conteúdo da seção (substitui a seção com o mesmo título)" } }, required: ["acao"] } },
    { nome: "editar", descricao: "Muda só um trecho de um arquivo: troca o texto EXATO de 'trocar' por 'por'. O trecho precisa aparecer uma única vez (inclua linhas vizinhas para ficar único) ou use todos=true. Bem mais barato que reescrever o arquivo.", esquema: { type: "object", properties: { caminho: { type: "string" }, trocar: { type: "string" }, por: { type: "string" }, todos: { type: "boolean" } }, required: ["caminho", "trocar", "por"] } },
    { nome: "buscar", descricao: "Procura um texto (ou expressão regular) em todos os arquivos de uma pasta (padrão: o projeto aberto) e devolve arquivo:linha: trecho. Use para achar onde algo está antes de ler/editar.", esquema: { type: "object", properties: { texto: { type: "string" }, pasta: { type: "string" }, regex: { type: "boolean" }, extensao: { type: "string", description: "ex.: .js ou .py" } }, required: ["texto"] } },
    { nome: "processo", descricao: "Deixa um sistema/servidor rodando em segundo plano (npm run dev, python app.py…), espera a porta responder e mostra o log. iniciar (nome, comando, porta ou esperar_texto) → teste no navegador → ver (log) → parar. lista = o que está rodando.", esquema: { type: "object", properties: { acao: { type: "string", enum: ["iniciar", "ver", "parar", "lista"] }, nome: { type: "string" }, comando: { type: "string" }, pasta: { type: "string" }, porta: { type: "number" }, esperar_texto: { type: "string" }, segundos: { type: "number" }, linhas: { type: "number" } }, required: ["acao"] } },
  ];

  async function usar(nome, a, ctx) {
    const sessao = ctx.sessao || "principal";
    const p = ativo(sessao);
    const resolver = (c) => path.resolve(p || AREA, String(c || ""));
    if (nome === "projeto") {
      if (a.acao === "lista") { try { return fs.readdirSync(PROJ, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => "- " + d.name).join("\n") || "Nenhum projeto ainda."; } catch { return "Nenhum projeto ainda."; } }
      if (a.acao === "criar" || a.acao === "abrir") {
        const n = slug(a.nome); if (!n) return "Diga o nome do projeto.";
        const pasta = path.join(PROJ, n);
        if (a.acao === "abrir" && !fs.existsSync(pasta)) return `Não existe o projeto "${n}". Projetos: ` + (fs.readdirSync(PROJ).join(", ") || "nenhum");
        fs.mkdirSync(pasta, { recursive: true });
        if (!fs.existsSync(path.join(pasta, "NOTAS.md"))) fs.writeFileSync(path.join(pasta, "NOTAS.md"), `# ${a.nome || n}\n\n## Objetivo\n\n## Decisões\n\n## Como rodar\n\n## Como testar\n\n## Falta\n`, "utf8");
        ativar(sessao, pasta); ctx.dev = true; ctx.projeto = pasta;
        return `Projeto ${a.acao === "criar" ? "criado" : "aberto"}: ${pasta}\nComandos rodam nesta pasta. Modo desenvolvedor ligado (até 200 passos).\n\n` + contexto(sessao);
      }
      if (!p) return "Nenhum projeto aberto. Use projeto acao=criar ou abrir.";
      if (a.acao === "anotar") {
        const f = path.join(p, "NOTAS.md"); let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch {}
        const sec = String(a.secao || "Andamento").trim(); const corpo = String(a.texto || "").trim();
        const re = new RegExp(`(^|\\n)## ${sec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n[\\s\\S]*?(?=\\n## |$)`, "i");
        const bloco = `\n## ${sec}\n${corpo}\n`;
        t = re.test(t) ? t.replace(re, bloco) : t.replace(/\s*$/, "\n") + bloco;
        fs.writeFileSync(f, t.replace(/\n{3,}/g, "\n\n"), "utf8"); return `NOTAS.md atualizado (${sec}).`;
      }
      if (a.acao === "entregar") {
        const r = await entregar(p); if (r.erro) return r.erro;
        let enviado = ""; if (ctx.enviarArquivo) { try { enviado = "\n" + ((await ctx.enviarArquivo(r.arquivo, `Projeto ${path.basename(p)} pronto`)) || "Enviado ao dono."); } catch (e) { enviado = "\n(não consegui enviar: " + e.message + ")"; } }
        return `Pacote de entrega: ${r.arquivo} (${r.kb} KB).${enviado}`;
      }
      if (a.acao === "fechar") { for (const [n, x] of PROCS) if (x.pasta.startsWith(p)) { matar(x); PROCS.delete(n); } ativar(sessao, null); ctx.dev = false; ctx.projeto = null; return "Projeto fechado; processos dele parados."; }
    }
    if (nome === "editar") {
      const f = resolver(a.caminho); if (!fs.existsSync(f)) return "Arquivo não existe: " + f;
      const t = fs.readFileSync(f, "utf8"); const de = String(a.trocar ?? ""); const para = String(a.por ?? "");
      if (!de) return "Diga o trecho a trocar.";
      let n = t.split(de).length - 1;
      let alvo = de, texto = t;
      if (n === 0) {
        // tolera diferença de fim de linha (CRLF x LF)
        const de2 = t.includes("\r\n") ? de.replace(/\r?\n/g, "\r\n") : de.replace(/\r\n/g, "\n");
        n = t.split(de2).length - 1; alvo = de2;
        if (n === 0) return "Não achei esse trecho exato no arquivo. Leia o trecho de novo (ler_arquivo ou buscar) e copie igual, com os espaços.";
      }
      if (n > 1 && !a.todos) return `O trecho aparece ${n} vezes. Inclua linhas vizinhas para ficar único, ou use todos=true.`;
      texto = a.todos ? t.split(alvo).join(para) : t.replace(alvo, () => para);
      fs.writeFileSync(f, texto, "utf8");
      const linha = t.slice(0, t.indexOf(alvo)).split("\n").length;
      return `Editado ${path.basename(f)} (${a.todos ? n + " lugares" : "linha " + linha}).`;
    }
    if (nome === "buscar") {
      const base = a.pasta ? resolver(a.pasta) : (p || AREA);
      let re; try { re = a.regex ? new RegExp(a.texto, "i") : null; } catch (e) { return "Expressão inválida: " + e.message; }
      const alvo = String(a.texto || "").toLowerCase(); const ext = a.extensao ? String(a.extensao).toLowerCase() : "";
      const achados = []; let arquivos = 0;
      const andar = (d) => {
        let itens = []; try { itens = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const it of itens) {
          if (achados.length >= 80 || arquivos > 4000) return;
          if (IGNORAR.has(it.name)) continue;
          const f = path.join(d, it.name);
          if (it.isDirectory()) { andar(f); continue; }
          if (ext && !it.name.toLowerCase().endsWith(ext)) continue;
          let st; try { st = fs.statSync(f); } catch { continue; } if (st.size > 1_500_000) continue; arquivos++;
          let t; try { t = fs.readFileSync(f, "utf8"); } catch { continue; } if (t.includes("\u0000")) continue;
          t.split(/\r?\n/).forEach((l, i) => { if (achados.length < 80 && (re ? re.test(l) : l.toLowerCase().includes(alvo))) achados.push(`${path.relative(base, f)}:${i + 1}: ${l.trim().slice(0, 160)}`); });
        }
      };
      andar(base);
      return achados.length ? achados.join("\n") + (achados.length >= 80 ? "\n…(mais resultados: refine a busca)" : "") : "Nada encontrado.";
    }
    if (nome === "processo") {
      if (a.acao === "lista") return [...PROCS.entries()].map(([n, x]) => `- ${n}: ${x.fim ? `parou (código ${x.codigo})` : "rodando"} — ${x.comando}`).join("\n") || "Nada rodando.";
      const n = slug(a.nome) || "app";
      if (a.acao === "iniciar") return iniciar({ ...a, nome: n }, p);
      const x = PROCS.get(n); if (!x) return `Não há processo "${n}". Rodando: ` + ([...PROCS.keys()].join(", ") || "nenhum");
      if (a.acao === "ver") return `${n}: ${x.fim ? `PAROU (código ${x.codigo})` : "rodando"}\n${cauda(x, Math.min(200, Number(a.linhas) || 50))}`;
      if (a.acao === "parar") { matar(x); PROCS.delete(n); return `"${n}" parado.`; }
    }
    return "Ação desconhecida.";
  }

  function fechar() { for (const x of PROCS.values()) matar(x); PROCS.clear(); }
  return { ferramentas, usar, contexto, ativo, vincular: ativar, fechar, nomes: new Set(ferramentas.map((f) => f.nome)) };
}
