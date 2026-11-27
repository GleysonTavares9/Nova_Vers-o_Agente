// Mascotes da Central de Agentes — pixel-art original em alta (≈40×44 px por boneco, quadro 60×60)
// com contorno, brilho e sombra automáticos + animações geradas por código.
// Usado pela prévia/configurações (navegador) e para gerar os PNGs da janela flutuante (Node).

export const ESTADOS = ["parado", "mouse", "pensando", "trabalhando", "feito", "erro", "dormindo", "olhando", "andando", "olhaCima", "olhaLado", "acenando"];
export const W = 60, H = 60;
const OX = 2, OY = 4; // deslocamento do boneco dentro do quadro

// Formas: e = elipse [cx, cy, rx, ry]; r = retângulo arredondado [x, y, w, h, raio]; p = polígono [[x,y]...]; x = pixels soltos [[x,y]...]
// borda:false = sem contorno; sombra:false = sem brilho/sombra; tag = parte que mexe (bracoE, bracoD, cauda, luz)
const giro = (cx, cy, ang, pts) => pts.map(([x, y]) => [cx + x * Math.cos(ang) - y * Math.sin(ang), cy + x * Math.sin(ang) + y * Math.cos(ang)]);

export const MASCOTES = [
  {
    id: "verdinho", nome: "Verdinho", frase: "O robozinho da Central. Prático e sempre de olho.",
    contorno: "#0e2e1d", olhos: [[23, 20], [33, 20]], boca: [28, 25], bochecha: true,
    partes: () => [
      { f: "r", a: [27, 5, 2, 6, 0], c: "#5b6660", borda: false, sombra: false },
      { f: "e", a: [28, 4.5, 2.8, 2.8], c: "#ff5a5a", tag: "luz" },
      { f: "r", a: [11, 33, 7, 11, 3], c: "#22a35a", tag: "bracoE" },
      { f: "r", a: [38, 33, 7, 11, 3], c: "#22a35a", tag: "bracoD" },
      { f: "r", a: [19, 42, 8, 8, 2], c: "#167a43" },
      { f: "r", a: [29, 42, 8, 8, 2], c: "#167a43" },
      { f: "r", a: [16, 30, 24, 16, 6], c: "#22a35a" },
      { f: "e", a: [28, 38, 3.4, 3.4], c: "#7dffb0", tag: "luzPeito" },
      { f: "r", a: [9, 16, 6, 10, 2], c: "#a7b3ad" },
      { f: "r", a: [41, 16, 6, 10, 2], c: "#a7b3ad" },
      { f: "r", a: [12, 9, 32, 23, 7], c: "#22a35a" },
      { f: "r", a: [15, 12, 26, 17, 5], c: "#e9fff2" },
    ],
  },
  {
    id: "coruja", nome: "Coruja Lia", frase: "A analista. Lê relatório e acha o detalhe que faltava.",
    contorno: "#24123a", olhos: [[22, 23], [34, 23]], olhoR: [2.3, 3], boca: null, bochecha: false,
    partes: () => [
      { f: "e", a: [14, 33, 5, 10], c: "#5a3699", tag: "bracoE" },
      { f: "e", a: [42, 33, 5, 10], c: "#5a3699", tag: "bracoD" },
      { f: "r", a: [20, 44, 6, 5, 2], c: "#ffc94a" },
      { f: "r", a: [30, 44, 6, 5, 2], c: "#ffc94a" },
      { f: "p", a: [[13, 6], [23, 14], [15, 21]], c: "#7b4fc9" },
      { f: "p", a: [[43, 6], [33, 14], [41, 21]], c: "#7b4fc9" },
      { f: "e", a: [28, 29, 15.5, 17], c: "#7b4fc9" },
      { f: "e", a: [28, 37, 10, 9], c: "#efe3ff" },
      { f: "x", a: [[24, 36], [25, 37], [26, 36], [30, 36], [31, 37], [32, 36], [27, 40], [28, 41], [29, 40], [23, 41], [24, 42], [32, 41], [33, 42]], c: "#c3a8ee" },
      { f: "e", a: [22, 23, 6.6, 6.6], c: "#ffffff" },
      { f: "e", a: [34, 23, 6.6, 6.6], c: "#ffffff" },
      { f: "p", a: [[25, 28], [31, 28], [28, 33]], c: "#ffc94a" },
    ],
  },
  {
    id: "planilhinha", nome: "Planilhinha", frase: "Fã de Excel e BI. Se tem número, ela organiza.",
    contorno: "#0c3320", olhos: [[22, 25], [34, 25]], boca: [28, 30], bochecha: true,
    partes: () => [
      { f: "r", a: [7, 26, 7, 11, 3], c: "#1e8a4c", tag: "bracoE" },
      { f: "r", a: [42, 26, 7, 11, 3], c: "#1e8a4c", tag: "bracoD" },
      { f: "r", a: [18, 42, 7, 8, 2], c: "#145c33" },
      { f: "r", a: [31, 42, 7, 8, 2], c: "#145c33" },
      { f: "r", a: [11, 7, 34, 37, 4], c: "#ffffff" },
      { f: "r", a: [12, 8, 32, 8, 0], c: "#1e8a4c", borda: false },
      { f: "r", a: [12, 16, 32, 1, 0], c: "#145c33", borda: false, sombra: false },
      { f: "x", a: [[20, 9], [20, 10], [20, 11], [20, 12], [20, 13], [20, 14], [20, 15], [28, 9], [28, 10], [28, 11], [28, 12], [28, 13], [28, 14], [28, 15], [36, 9], [36, 10], [36, 11], [36, 12], [36, 13], [36, 14], [36, 15]], c: "#3fb36f" },
      { f: "r", a: [12, 36, 32, 1, 0], c: "#a9dcbd", borda: false, sombra: false },
      { f: "r", a: [12, 40, 32, 1, 0], c: "#a9dcbd", borda: false, sombra: false },
      { f: "r", a: [20, 36, 1, 7, 0], c: "#a9dcbd", borda: false, sombra: false },
      { f: "r", a: [28, 36, 1, 7, 0], c: "#a9dcbd", borda: false, sombra: false },
      { f: "r", a: [36, 36, 1, 7, 0], c: "#a9dcbd", borda: false, sombra: false },
      { f: "r", a: [37, 37, 6, 3, 0], c: "#ffd84a", borda: false, sombra: false },
    ],
  },
  {
    id: "engrenagem", nome: "Gil Engrenagem", frase: "O das automações. Gira sem parar até a rotina ficar pronta.",
    contorno: "#3b2408", olhos: [[24, 25], [32, 25]], boca: [28, 30], bochecha: true,
    partes: (e, i) => {
      const rot = e === "trabalhando" ? i * Math.PI / 16 : e === "mouse" ? i * Math.PI / 32 : 0;
      const dentes = [];
      for (let k = 0; k < 8; k++) dentes.push({ f: "p", a: giro(28, 27, rot + k * Math.PI / 4, [[13, -3.5], [18.5, -3], [18.5, 3], [13, 3.5]]), c: "#f0a030" });
      return [
        { f: "r", a: [6, 26, 6, 9, 3], c: "#c47a12", tag: "bracoE" },
        { f: "r", a: [44, 26, 6, 9, 3], c: "#c47a12", tag: "bracoD" },
        { f: "r", a: [19, 42, 7, 7, 2], c: "#8a520a" },
        { f: "r", a: [30, 42, 7, 7, 2], c: "#8a520a" },
        ...dentes,
        { f: "e", a: [28, 27, 14.5, 14.5], c: "#f0a030" },
        { f: "e", a: [28, 27, 10.5, 10.5], c: "#ffe1a8" },
      ];
    },
  },
  {
    id: "caminhao", nome: "Tito Caminhão", frase: "Da logística. Leva cada tarefa até o destino, no prazo.",
    contorno: "#1d2433", olhos: [[23, 18], [33, 18]], boca: [28, 22], bochecha: true,
    partes: () => [
      { f: "r", a: [22, 4, 12, 4, 1], c: "#ff8a3a", tag: "luz" },
      { f: "e", a: [19, 45, 5, 5], c: "#2b313c" },
      { f: "e", a: [37, 45, 5, 5], c: "#2b313c" },
      { f: "e", a: [19, 45, 2, 2], c: "#9aa3b0", borda: false },
      { f: "e", a: [37, 45, 2, 2], c: "#9aa3b0", borda: false },
      { f: "r", a: [5, 13, 6, 9, 2], c: "#5b6472", tag: "bracoE" },
      { f: "r", a: [45, 13, 6, 9, 2], c: "#5b6472", tag: "bracoD" },
      { f: "r", a: [10, 7, 36, 32, 6], c: "#ffc928" },
      { f: "r", a: [14, 10, 28, 15, 3], c: "#bfe6ff" },
      { f: "r", a: [19, 28, 18, 7, 1], c: "#5b6472" },
      { f: "r", a: [20, 30, 16, 1, 0], c: "#3d4450", borda: false, sombra: false },
      { f: "r", a: [20, 32, 16, 1, 0], c: "#3d4450", borda: false, sombra: false },
      { f: "e", a: [15, 31, 2.6, 2.6], c: "#fff7c2" },
      { f: "e", a: [41, 31, 2.6, 2.6], c: "#fff7c2" },
      { f: "r", a: [9, 37, 38, 6, 2], c: "#8b93a1" },
    ],
  },
  {
    id: "raposa", nome: "Rita Raposa", frase: "Esperta e rápida. Acha o caminho mais curto pra resolver.",
    contorno: "#3a1a0c", olhos: [[22, 22], [34, 22]], boca: [28, 30], bochecha: false,
    partes: () => [
      { f: "e", a: [43, 41, 8.5, 4.6], c: "#ff7a2f", tag: "cauda" },
      { f: "e", a: [49.5, 39.5, 3.6, 3.6], c: "#fff1e2", tag: "cauda" },
      { f: "r", a: [20, 46, 6, 5, 2], c: "#5a2a12" },
      { f: "r", a: [30, 46, 6, 5, 2], c: "#5a2a12" },
      { f: "e", a: [28, 41, 10.5, 8.5], c: "#ff7a2f" },
      { f: "e", a: [28, 43, 5.6, 5.6], c: "#fff1e2", borda: false },
      { f: "p", a: [[12, 5], [24, 14], [14, 21]], c: "#ff7a2f" },
      { f: "p", a: [[44, 5], [32, 14], [42, 21]], c: "#ff7a2f" },
      { f: "p", a: [[15, 10], [21, 15], [16, 18]], c: "#5a2a12", borda: false, sombra: false },
      { f: "p", a: [[41, 10], [35, 15], [40, 18]], c: "#5a2a12", borda: false, sombra: false },
      { f: "e", a: [28, 24, 14.5, 11.5], c: "#ff7a2f" },
      { f: "e", a: [20, 28.5, 4.8, 3.8], c: "#fff1e2", borda: false, sombra: false },
      { f: "e", a: [36, 28.5, 4.8, 3.8], c: "#fff1e2", borda: false, sombra: false },
      { f: "e", a: [28, 29.5, 7.5, 5], c: "#fff1e2", borda: false, sombra: false },
      { f: "e", a: [28, 26.6, 1.9, 1.4], c: "#2a1208", borda: false, sombra: false },
    ],
  },
];

export function validar() {
  const erros = [];
  for (const m of MASCOTES) for (const e of ESTADOS) for (let i = 0; i < ANIM[e].n; i++) { try { quadro(m.id, e, i); } catch (x) { erros.push(`${m.id}/${e}/${i}: ${x.message}`); } }
  return erros;
}

export const ANIM = {
  parado: { n: 12, ms: 160 }, mouse: { n: 8, ms: 110 }, pensando: { n: 8, ms: 180 }, trabalhando: { n: 8, ms: 100 },
  feito: { n: 10, ms: 110 }, erro: { n: 8, ms: 150 }, dormindo: { n: 8, ms: 260 }, olhando: { n: 8, ms: 170 },
  // passeio pela tela quando está à toa: andar (olhando para a frente), olhar para cima, olhar para os lados, acenar
  andando: { n: 8, ms: 110 }, olhaCima: { n: 10, ms: 180 }, olhaLado: { n: 12, ms: 170 }, acenando: { n: 8, ms: 120 },
};
// pés/rodas: partes pequenas lá embaixo, sem "tag" (servem para todos os mascotes sem marcar um por um)
const ehPe = (p) => !p.tag && ((p.f === "r" && p.a[1] >= 41 && p.a[3] <= 9) || (p.f === "e" && p.a[1] >= 44 && p.a[2] <= 5 && p.a[3] <= 5));
const ladoPe = (p) => ((p.f === "e" ? p.a[0] : p.a[0] + p.a[2] / 2) < 28 ? "peE" : "peD");

// ---------- desenho ----------
const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix = (h, alvo, t) => { const a = rgb(h), b = rgb(alvo); return a.map((v, k) => Math.round(v + (b[k] - v) * t)); };
function dentro(p, x, y) {
  const px = x + 0.5, py = y + 0.5, a = p.a;
  if (p.f === "e") { const dx = (px - a[0]) / a[2], dy = (py - a[1]) / a[3]; return dx * dx + dy * dy <= 1; }
  if (p.f === "r") {
    const [rx, ry, w, h, r] = a; if (px < rx || py < ry || px > rx + w || py > ry + h) return false; if (!r) return true;
    const dx = Math.max(rx + r - px, 0, px - (rx + w - r)), dy = Math.max(ry + r - py, 0, py - (ry + h - r)); return dx * dx + dy * dy <= r * r;
  }
  if (p.f === "p") { let ok = false; for (let i = 0, j = a.length - 1; i < a.length; j = i++) { const [xi, yi] = a[i], [xj, yj] = a[j]; if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) ok = !ok; } return ok; }
  if (p.f === "x") return a.some(([qx, qy]) => qx === x && qy === y);
  return false;
}

export function quadro(id, estado, i) {
  const m = MASCOTES.find((x) => x.id === id) || MASCOTES[0];
  const out = new Uint8ClampedArray(W * H * 4);
  const put = (x, y, c, al = 255) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const k = (y * W + x) * 4; const v = typeof c === "string" ? rgb(c) : c; if (al < 255 && out[k + 3]) { const t = al / 255; out[k] = out[k] * (1 - t) + v[0] * t; out[k + 1] = out[k + 1] * (1 - t) + v[1] * t; out[k + 2] = out[k + 2] * (1 - t) + v[2] * t; return; } out[k] = v[0]; out[k + 1] = v[1]; out[k + 2] = v[2]; out[k + 3] = al; };
  const t = i;

  // movimento do corpo e das partes, por estado
  let dx = 0, dy = 0, sombraEsc = 1; const mexe = {}; let luz = null;
  if (estado === "parado") { dy = t % 6 < 3 ? 0 : 1; mexe.cauda = [0, t % 12 < 6 ? 0 : -1]; }
  else if (estado === "mouse") { dy = [0, -1, -2, -1, 0, -1, -2, -1][t % 8]; mexe.bracoD = [0, t % 2 ? -7 : -5]; mexe.cauda = [0, t % 2 ? -2 : 0]; }
  else if (estado === "pensando") { mexe.bracoD = [-1, -4]; }
  else if (estado === "trabalhando") { dy = t % 2; mexe.bracoE = [0, t % 2 ? -1 : 1]; mexe.bracoD = [0, t % 2 ? 1 : -1]; luz = t % 2 ? "#ffd84a" : null; }
  else if (estado === "feito") { dy = [0, -3, -5, -6, -5, -3, 0, 1, 0, 0][t % 10]; sombraEsc = 1 + dy / 12; mexe.bracoE = [0, -7]; mexe.bracoD = [0, -7]; mexe.cauda = [0, t % 2 ? -2 : 0]; }
  else if (estado === "erro") { dx = [0, -1, 1, -1, 0, 0, 0, 0][t % 8]; mexe.bracoE = [0, 1]; mexe.bracoD = [0, 1]; }
  // "olhando": a barra/chat abriu embaixo — inclina de leve para a frente e olha para baixo
  else if (estado === "olhando") { dy = t % 8 < 4 ? 1 : 2; mexe.bracoE = [0, -1]; mexe.bracoD = [0, -1]; }
  else if (estado === "dormindo") { dy = t % 8 < 4 ? 1 : 0; mexe.bracoE = [0, 1]; mexe.bracoD = [0, 1]; luz = "#6b3a3a"; }
  else if (estado === "andando") { // passo: um pé sobe enquanto o outro apoia, braços balançam ao contrário
    const s = t % 8 < 4 ? 0 : 1, meio = t % 4 === 1 || t % 4 === 2;
    dy = meio ? -1 : 0;
    mexe.peE = s === 0 ? [1, meio ? -2 : -1] : [-1, 0]; mexe.peD = s === 1 ? [1, meio ? -2 : -1] : [-1, 0];
    mexe.bracoE = [0, s ? -1 : 1]; mexe.bracoD = [0, s ? 1 : -1]; mexe.cauda = [s ? -1 : 0, 0];
  }
  else if (estado === "olhaCima") { dy = t === 0 || t === 9 ? 0 : -1; }
  else if (estado === "olhaLado") { dx = t % 12 < 6 ? -1 : 1; mexe.cauda = [0, t % 2 ? -1 : 0]; }
  else if (estado === "acenando") { dy = t % 4 < 2 ? 0 : -1; mexe.bracoD = [(t % 4 < 2 ? 4 : 3), (t % 4 < 2 ? -11 : -9)]; mexe.cauda = [0, t % 2 ? -2 : 0]; }

  // sombra no chão
  const rs = 13 * sombraEsc;
  for (let x = -14; x <= 14; x++) for (let y = -2; y <= 2; y++) { const d = (x * x) / (rs * rs) + (y * y) / 4.5; if (d <= 1) put(OX + 28 + x, OY + 52 + y, [0, 0, 0], Math.round(60 * (1 - d) * sombraEsc)); }

  // partes
  const desenhar = (p, ox, oy) => {
    const lado = p.f === "x";
    if (lado) { for (const [x, y] of p.a) put(x + ox, y + oy, p.c); return; }
    const borda = p.borda !== false && p.f !== "x", sombra = p.sombra !== false;
    const cl = mix(p.c, "#ffffff", 0.32), ce = mix(p.c, "#000000", 0.22), ct = rgb(m.contorno);
    const bx = p.f === "e" ? [p.a[0] - p.a[2] - 1, p.a[0] + p.a[2] + 1, p.a[1] - p.a[3] - 1, p.a[1] + p.a[3] + 1] : p.f === "r" ? [p.a[0] - 1, p.a[0] + p.a[2] + 1, p.a[1] - 1, p.a[1] + p.a[3] + 1] : [Math.min(...p.a.map((q) => q[0])) - 1, Math.max(...p.a.map((q) => q[0])) + 1, Math.min(...p.a.map((q) => q[1])) - 1, Math.max(...p.a.map((q) => q[1])) + 1];
    for (let y = Math.floor(bx[2]); y <= Math.ceil(bx[3]); y++) for (let x = Math.floor(bx[0]); x <= Math.ceil(bx[1]); x++) {
      if (!dentro(p, x, y)) continue;
      const fora = (a, b) => !dentro(p, x + a, y + b);
      let c = rgb(p.c);
      if (borda && (fora(1, 0) || fora(-1, 0) || fora(0, 1) || fora(0, -1))) c = ct;
      else if (sombra && (fora(0, -2) || fora(-2, 0) || (borda ? false : fora(0, -1)))) c = cl;
      else if (sombra && (fora(0, 2) || fora(2, 0))) c = ce;
      put(x + ox, y + oy, c);
    }
  };
  // acenando: o braço que acena passa por cima da cabeça/corpo (senão fica escondido atrás)
  const partesQ = m.partes(estado, t);
  const ordem = estado === "acenando" ? [...partesQ.filter((p) => p.tag !== "bracoD"), ...partesQ.filter((p) => p.tag === "bracoD")] : partesQ;
  for (const p0 of ordem) {
    let p = p0;
    if ((p.tag === "luz") && luz) p = { ...p, c: luz };
    const [mx, my] = mexe[p.tag] || (ehPe(p) && mexe[ladoPe(p)]) || [0, 0];
    desenhar(p, OX + dx + mx, OY + dy + my);
  }

  // rosto
  const oxf = OX + dx, oyf = OY + dy;
  const escuro = m.contorno, [rx, ry] = m.olhoR || [2, 2.8];
  const olhoAberto = (ex, ey, vx = 0, vy = 0) => {
    const e = { f: "e", a: [ex + vx, ey + vy, rx, ry] };
    for (let y = Math.floor(ey - ry - 1); y <= ey + ry + 1; y++) for (let x = Math.floor(ex - rx - 2); x <= ex + rx + 2; x++) if (dentro(e, x, y)) put(x + oxf, y + oyf, escuro);
    put(Math.floor(ex + vx - 1) + oxf, Math.floor(ey + vy - ry + 1) + oyf, "#ffffff");
  };
  const linhaOlho = (ex, ey, perfil) => perfil.forEach((o, k) => put(ex - 2 + k + oxf, ey + o + oyf, escuro));
  const sobrancelha = (ex, ey, lado) => { const b = ey - ry - 2; if (lado < 0) { put(ex - 2 + oxf, b + 1 + oyf, escuro); put(ex - 1 + oxf, b + oyf, escuro); put(ex + oxf, b + oyf, escuro); } else { put(ex + 1 + oxf, b + 1 + oyf, escuro); put(ex + oxf, b + oyf, escuro); put(ex - 1 + oxf, b + oyf, escuro); } };
  const piscando = estado === "parado" && (t === 9 || t === 10);
  m.olhos.forEach(([ex, ey], k) => {
    if (estado === "dormindo" || piscando) linhaOlho(ex, ey, estado === "dormindo" ? [0, 1, 1, 0] : [1, 1, 1, 1]);
    else if (estado === "andando") olhoAberto(ex, ey, 1, 0);
    else if (estado === "olhaCima") { if (t === 6) linhaOlho(ex, ey, [1, 1, 1, 1]); else olhoAberto(ex, ey, 0, -1.5); }
    else if (estado === "olhaLado") { if (t === 5 || t === 11) linhaOlho(ex, ey, [1, 1, 1, 1]); else olhoAberto(ex, ey, t % 12 < 6 ? -1.6 : 1.6, 0); }
    else if (estado === "mouse" || estado === "feito" || estado === "acenando") [[-2, 1], [-2, 0], [-1, -1], [0, -1], [1, 0], [1, 1], [-3, 2], [2, 2]].forEach(([x, y]) => put(ex + x + oxf, ey + y + oyf, escuro));
    else if (estado === "pensando") olhoAberto(ex, ey, t % 8 < 4 ? 1 : -1, -1);
    else if (estado === "trabalhando") olhoAberto(ex, ey, 0, 1);
    else if (estado === "olhando") {
      if (t === 6) linhaOlho(ex, ey + 1, [1, 1, 1, 1]);
      else { // pupila bem embaixo + pálpebra de cima mais baixa: dá para ver que está olhando para a barra
        const vy = Math.max(1.5, ry * 0.75), e2 = { f: "e", a: [ex, ey + vy, rx, ry * 0.85] };
        for (let y = Math.floor(ey - 1); y <= ey + ry + 3; y++) for (let x = Math.floor(ex - rx - 2); x <= ex + rx + 2; x++) if (dentro(e2, x, y)) put(x + oxf, y + oyf, escuro);
        put(Math.floor(ex - 1) + oxf, Math.floor(ey + vy - ry * 0.85 + 1) + oyf, "#ffffff");
        linhaOlho(ex, Math.floor(ey - ry * 0.6), [0, 0, 0, 0]);
      }
    }
    else if (estado === "erro") { olhoAberto(ex, ey, 0, 0); sobrancelha(ex, ey, k === 0 ? -1 : 1); }
    else olhoAberto(ex, ey);
  });
  if ((m.bochecha && estado !== "erro") || estado === "feito" || estado === "mouse" || estado === "acenando") m.olhos.forEach(([ex, ey], k) => { const bx = ex + (k === 0 ? -3 : 2), by = ey + 3; put(bx + oxf, by + oyf, "#ff9fb0"); put(bx + 1 + oxf, by + oyf, "#ff9fb0"); });
  if (m.boca) {
    const [bx, by] = m.boca;
    const linha = (perfil) => perfil.forEach((o, k) => put(bx - perfil.length / 2 + k + oxf, by + o + oyf, escuro));
    if (estado === "mouse" || estado === "feito" || estado === "acenando") { for (let y = 0; y < 3; y++) for (let x = -2; x < 2; x++) if (!(y === 2 && (x === -2 || x === 1))) put(bx + x + oxf, by + y + oyf, y === 2 ? "#ff7a8a" : escuro); }
    else if (estado === "erro") linha([1, 0, 0, 0, 0, 1]);
    else if (estado === "pensando") linha([0, 0, 0]);
    else if (estado === "dormindo") { put(bx + oxf, by + oyf, escuro); put(bx - 1 + oxf, by + oyf, escuro); }
    else linha([0, 1, 1, 1, 1, 0]);
  }

  // efeitos
  const bolha = (cx, cy, r) => { const e = { f: "e", a: [cx, cy, r, r] }; for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) if (dentro(e, x, y)) { const b = !dentro(e, x + 1, y) || !dentro(e, x - 1, y) || !dentro(e, x, y + 1) || !dentro(e, x, y - 1); put(x + OX, y + OY, b ? "#55606e" : "#ffffff"); } };
  const estrela = (x, y, c = "#ffd84a", n = 2) => { for (let k = -n; k <= n; k++) { put(x + k + OX, y + OY, c); put(x + OX, y + k + OY, c); } put(x + OX, y + OY, "#ffffff"); };
  if (estado === "pensando") { const n = (t >> 1) % 4; if (n >= 1) bolha(43, 14, 1.6); if (n >= 2) bolha(47, 8, 2.2); if (n >= 3) bolha(52, 1.5, 3); }
  if (estado === "trabalhando") { const sp = [[0, -3], [3, 0], [0, 3], [-3, 0]][t % 4]; estrela(50 + sp[0], 6 + sp[1], "#ffd84a", 1); estrela(50 - sp[0], 6 - sp[1], "#fff3b0", 1); }
  if (estado === "feito" && t % 10 >= 1 && t % 10 <= 7) { estrela(4, 8 + (t % 3), "#ffd84a", 2); estrela(52, 4 + ((t + 1) % 3), "#ffd84a", 2); estrela(48, 20 - (t % 2), "#7dffb0", 1); }
  if (estado === "erro") { const gy = 10 + (t % 4); [[0, 0], [0, 1], [-1, 2], [0, 2], [1, 2], [-1, 3], [0, 3], [1, 3], [0, 4]].forEach(([x, y]) => put(48 + x + OX, gy + y + OY, y < 2 ? "#a8dcff" : "#3a9be0")); }
  if (estado === "dormindo") {
    const z = (x, y, s) => { const c = "#7f93bd"; for (let k = 0; k < s; k++) { put(x + k + OX, y + OY, c); put(x + k + OX, y + s - 1 + OY, c); put(x + s - 1 - k + OX, y + k + OY, c); } };
    const f = t % 8; z(42 + (f >> 1), 10 - f, 4); if (f > 3) z(47 + ((f - 4) >> 1), 2 - (f - 4), 5);
  }
  return out;
}

// ---------- PNG (Node) ----------
export async function gerarPngs(pasta, escala = 3) {
  const fs = await import("node:fs"); const path = await import("node:path"); const zlib = await import("node:zlib");
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const png = (rgba) => {
    const w = W * escala, h = H * escala; const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const s = ((Math.floor(y / escala)) * W + Math.floor(x / escala)) * 4; const d = y * (w * 4 + 1) + 1 + x * 4; raw[d] = rgba[s]; raw[d + 1] = rgba[s + 1]; raw[d + 2] = rgba[s + 2]; raw[d + 3] = rgba[s + 3]; } }
    const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  };
  const info = { versao: 2, escala, w: W * escala, h: H * escala, anim: ANIM, mascotes: MASCOTES.map(({ id, nome, frase }) => ({ id, nome, frase })) };
  for (const m of MASCOTES) for (const e of ESTADOS) {
    const dir = path.join(pasta, m.id); fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < ANIM[e].n; i++) fs.writeFileSync(path.join(dir, `${e}_${i}.png`), png(quadro(m.id, e, i)));
  }
  fs.writeFileSync(path.join(pasta, "mascotes.json"), JSON.stringify(info, null, 1));
  return info;
}
