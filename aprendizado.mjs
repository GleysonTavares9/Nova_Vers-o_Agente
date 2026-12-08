// Central de Agentes — o agente APRENDE com o dono, conversa após conversa (parceiro, não só ferramenta).
// Depois de cada conversa, em segundo plano e com o modelo rápido, ele anota:
//  • o que o dono gosta e como quer as coisas (formato, tom, horários, preferências);
//  • a vida de trabalho dele (empresa, sistemas, clientes, processos, pessoas com quem fala);
//  • o JEITO que funcionou para cada tipo de tarefa (passos e ferramentas) — na próxima vez ele já sabe o caminho;
//  • correções do dono ("não, assim não", "prefiro…") viram regra.
// Também percebe pedidos que se repetem no mesmo horário e oferece transformar em rotina.
// Tudo fica em dados/motor-central/aprendizado/ e o dono pode ver e mandar esquecer.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Nunca guardar: senhas, documentos, cartões, dados de saúde e afins.
const PROIBIDO = /(senha|password|token|chave de api|api key|\bpin\b|c[oó]digo de verifica|cpf|rg\b|cnh|cart[aã]o de cr[eé]dito|n[uú]mero do cart|conta banc|ag[eê]ncia|saldo|sal[aá]rio|renda|d[ií]vida|doen[çc]a|diagn[oó]stic|rem[eé]dio|medica[çc]|terapia|psic[oó]log|gravid|religi[aã]o|pol[ií]tic|orienta[çc][aã]o sexual)/i;
const DOC = /\d[\d.\-/ ]{8,}\d/; // sequências longas de números (documentos, contas, telefones completos)

const normal = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const PARADAS = new Set("a o e de da do das dos em no na nos nas um uma para por com que se me meu minha voce isso esse essa este esta pra pro ao aos as os ou mais muito ja foi ser ter faz fazer quero queria pode poderia favor por favor hoje agora".split(" "));
// radical simples do português (criar/crie/criando → cri), para achar pedidos parecidos escritos de outro jeito
const radical = (w) => w.replace(/(coes|cao|mente|ando|endo|indo|ados|idas|ado|ida|ar|er|ir|as|es|os|is|a|e|o|s)$/, "").slice(0, 7) || w;
const palavras = (s) => [...new Set(normal(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !PARADAS.has(w)).map(radical))];
function parecido(a, b) { const A = palavras(a), B = new Set(palavras(b)); if (!A.length || !B.size) return 0; const i = A.filter((w) => B.has(w)).length; return i / Math.min(A.length, B.size); }

export function criarAprendizado({ BASE, chamarIA, promover = null, log = () => {} }) {
  const DIR = path.join(BASE, "aprendizado"); fs.mkdirSync(DIR, { recursive: true });
  const ARQ = { perfil: path.join(DIR, "perfil.json"), jeitos: path.join(DIR, "jeitos.json"), pedidos: path.join(DIR, "pedidos.json"), sugeridas: path.join(DIR, "sugeridas.json") };
  const ler = (f, d) => { try { const j = JSON.parse(fs.readFileSync(f, "utf8")); return j ?? d; } catch { return d; } };
  const gravar = (f, j) => { try { fs.writeFileSync(f + ".tmp", JSON.stringify(j, null, 1)); fs.renameSync(f + ".tmp", f); } catch (e) { log("aprendizado: " + e.message); } };
  const TIPOS = { gosto: "Gosta / prefere", jeito: "Como quer as coisas", trabalho: "Trabalho e empresa", pessoa: "Pessoas e contatos", regra: "Regras que ele pediu" };
  let fila = Promise.resolve();

  const seguro = (t) => t && !PROIBIDO.test(t) && !DOC.test(t) && t.length <= 220;

  function juntarFato(lista, tipo, texto) {
    texto = String(texto || "").replace(/\s+/g, " ").trim(); if (!seguro(texto) || texto.length < 6) return false;
    const igual = lista.find((x) => x.tipo === tipo && parecido(x.texto, texto) >= 0.75);
    if (igual) { igual.n = (igual.n || 1) + 1; igual.ts = Date.now(); if (texto.length > igual.texto.length) igual.texto = texto; return false; }
    lista.push({ id: crypto.randomBytes(4).toString("hex"), tipo, texto, n: 1, ts: Date.now() });
    return true;
  }

  // ---------- usar o que aprendeu ----------
  function contexto(pedido = "") {
    const perfil = ler(ARQ.perfil, []);
    const partes = [];
    if (perfil.length) {
      // o mais confirmado e o mais recente primeiro; limite para não pesar
      const ord = [...perfil].sort((a, b) => (b.tipo === "regra") - (a.tipo === "regra") || (b.n || 1) - (a.n || 1) || b.ts - a.ts).slice(0, 45);
      const porTipo = {}; for (const f of ord) (porTipo[f.tipo] ||= []).push(f.texto);
      partes.push("# O que você já aprendeu sobre o dono (use para acertar de primeira; não repita isso para ele sem motivo)");
      for (const [t, rot] of Object.entries(TIPOS)) if (porTipo[t]?.length) partes.push(`${rot}:\n` + porTipo[t].map((x) => "- " + x).join("\n"));
    }
    const jeitos = ler(ARQ.jeitos, []).map((j) => ({ j, p: parecido(pedido, j.titulo + " " + j.quando) })).filter((x) => x.p >= 0.5).sort((a, b) => b.p - a.p || b.j.usos - a.j.usos).slice(0, 3);
    if (jeitos.length) {
      partes.push("# Jeitos que já funcionaram em pedidos parecidos (siga, a não ser que o pedido seja diferente)");
      for (const { j } of jeitos) partes.push(`## ${j.titulo} (usado ${j.usos}x)\nQuando: ${j.quando}\n${j.passos.map((p, i) => `${i + 1}. ${p}`).join("\n")}${j.cuidados ? "\nCuidados: " + j.cuidados : ""}`);
    }
    return partes.join("\n");
  }

  // ---------- aprender depois de cada conversa ----------
  function depoisDaConversa({ sessao = "", pedido = "", resposta = "", passos = [], erro = false }) {
    if (/^(bateria|teste|rotina|sub-|metas-)/i.test(sessao) || !pedido || pedido.trim().length < 6 || /^\s*\//.test(pedido)) return;
    registrarPedido(pedido, sessao);
    fila = fila.catch(() => {}).then(() => refletir({ pedido, resposta, passos, erro })).catch((e) => log("aprendizado: " + (e?.message || e)));
  }

  async function refletir({ pedido, resposta, passos, erro }) {
    const resumoPassos = passos.slice(0, 25).map((p) => `- ${p.nome}${p.resumo ? " " + p.resumo : ""}${p.erro ? " (falhou)" : ""}`).join("\n") || "(nenhuma ferramenta)";
    const perfil = ler(ARQ.perfil, []);
    const prompt = [
      { role: "system", content: "Você é a memória de um assistente pessoal. Leia a conversa e extraia SÓ o que vale lembrar por meses. Responda APENAS um JSON válido, sem texto fora dele." },
      { role: "user", content:
`PEDIDO DO DONO:\n${pedido.slice(0, 2500)}\n\nO QUE O ASSISTENTE FEZ (ferramentas):\n${resumoPassos}\n\nRESPOSTA FINAL:\n${String(resposta).slice(0, 1500)}\n${erro ? "\n(A conversa terminou com erro.)" : ""}

JÁ SABIDO (não repita):\n${perfil.slice(-40).map((f) => "- " + f.texto).join("\n") || "(nada)"}

Devolva:
{"fatos":[{"tipo":"gosto|jeito|trabalho|pessoa|regra","texto":"frase curta em 3ª pessoa, ex.: Prefere planilhas com cabeçalho verde-escuro"}],
 "jeito": null ou {"titulo":"nome curto da tarefa","quando":"tipo de pedido em que serve","passos":["passo curto com a ferramenta usada"],"cuidados":"o que deu errado e como evitar (opcional)"}}

Regras: fatos só se o DONO disse ou mostrou claramente (correção dele = tipo regra). Nada de opinião sua, nada passageiro (o de hoje), nada de senhas, documentos, números de conta, saúde, dinheiro pessoal, religião ou política. "jeito" só se a tarefa teve vários passos e DEU CERTO (ou se deu errado e ficou claro o caminho certo). Se não houver nada, devolva {"fatos":[],"jeito":null}.` },
    ];
    const txt = await chamarIA(prompt);
    const j = JSON.parse((String(txt).match(/\{[\s\S]*\}/) || ["{}"])[0]);
    let novos = 0;
    for (const f of Array.isArray(j.fatos) ? j.fatos.slice(0, 6) : []) if (TIPOS[f?.tipo] && juntarFato(perfil, f.tipo, f.texto)) novos++;
    if (perfil.length > 300) perfil.sort((a, b) => (b.n || 1) - (a.n || 1) || b.ts - a.ts).splice(300);
    gravar(ARQ.perfil, perfil);
    if (j.jeito?.titulo && Array.isArray(j.jeito.passos) && j.jeito.passos.length >= 2) {
      const jeitos = ler(ARQ.jeitos, []);
      const passos2 = j.jeito.passos.map(String).filter(seguro).slice(0, 12);
      if (passos2.length >= 2 && seguro(j.jeito.titulo)) {
        const ig = jeitos.find((x) => parecido(x.titulo + " " + x.quando, j.jeito.titulo + " " + j.jeito.quando) >= 0.7);
        if (ig) {
          ig.usos++; ig.ts = Date.now(); if (!erro) { ig.passos = passos2; if (j.jeito.cuidados && seguro(j.jeito.cuidados)) ig.cuidados = String(j.jeito.cuidados); }
          // deu certo 3 vezes: vira habilidade (SKILL.md) que o dono vê e pode editar
          if (!erro && promover && ig.usos >= 3) { try { ig.promovida = promover(ig); } catch {} }
        }
        else jeitos.push({ id: crypto.randomBytes(4).toString("hex"), titulo: String(j.jeito.titulo).slice(0, 80), quando: String(j.jeito.quando || "").slice(0, 160), passos: passos2, cuidados: seguro(j.jeito.cuidados) ? String(j.jeito.cuidados) : "", usos: 1, ts: Date.now() });
        if (jeitos.length > 200) jeitos.sort((a, b) => b.usos - a.usos || b.ts - a.ts).splice(200);
        gravar(ARQ.jeitos, jeitos); novos++;
      }
    }
    if (novos) log(`aprendizado: ${novos} coisa(s) nova(s) aprendida(s)`);
  }

  // ---------- pedidos que se repetem → oferecer rotina ----------
  function registrarPedido(pedido, sessao) {
    const ps = ler(ARQ.pedidos, []); const d = new Date();
    ps.push({ t: pedido.slice(0, 200), ts: d.getTime(), dia: d.toLocaleDateString("sv-SE"), min: d.getHours() * 60 + d.getMinutes(), sessao });
    gravar(ARQ.pedidos, ps.filter((x) => Date.now() - x.ts < 30 * 86400000).slice(-800));
  }
  // Devolve no máximo uma sugestão nova: { pedido, hora: "08:00", dias: N }
  function sugestaoDeRotina() {
    const ps = ler(ARQ.pedidos, []); const ja = ler(ARQ.sugeridas, []);
    for (let i = ps.length - 1; i >= 0; i--) {
      const base = ps[i];
      if (ja.some((s) => parecido(s.pedido, base.t) >= 0.7)) continue;
      const iguais = ps.filter((x) => parecido(x.t, base.t) >= 0.7);
      const dias = new Set(iguais.map((x) => x.dia));
      if (dias.size < 3) continue;
      const mins = iguais.map((x) => x.min).sort((a, b) => a - b); const med = mins[Math.floor(mins.length / 2)];
      if (iguais.filter((x) => Math.abs(x.min - med) <= 90).length < 3) continue;
      const hora = `${String(Math.floor(med / 60)).padStart(2, "0")}:${String(Math.round((med % 60) / 15) * 15 % 60).padStart(2, "0")}`;
      ja.push({ pedido: base.t, ts: Date.now() }); gravar(ARQ.sugeridas, ja);
      return { pedido: base.t, hora, dias: dias.size };
    }
    return null;
  }

  // ---------- o dono vê e corrige ----------
  function tudo() { return { perfil: ler(ARQ.perfil, []), jeitos: ler(ARQ.jeitos, []).map(({ id, titulo, quando, usos }) => ({ id, titulo, quando, usos })) }; }
  function esquecer({ id = "", texto = "" } = {}) {
    let n = 0;
    const casa = (s) => (id && s.id === id) || (texto && (parecido(texto, s.texto || s.titulo + " " + s.quando) >= 0.6 || normal(s.texto || s.titulo).includes(normal(texto))));
    const perfil = ler(ARQ.perfil, []); const p2 = perfil.filter((x) => !casa(x)); n += perfil.length - p2.length; gravar(ARQ.perfil, p2);
    const jeitos = ler(ARQ.jeitos, []); const j2 = jeitos.filter((x) => !casa(x)); n += jeitos.length - j2.length; gravar(ARQ.jeitos, j2);
    return n;
  }
  function aprenderAgora(tipo, texto) { const perfil = ler(ARQ.perfil, []); const ok = juntarFato(perfil, TIPOS[tipo] ? tipo : "gosto", texto); gravar(ARQ.perfil, perfil); return ok; }

  return { contexto, depoisDaConversa, sugestaoDeRotina, tudo, esquecer, aprenderAgora, ocupado: () => fila };
}
