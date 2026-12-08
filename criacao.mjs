// Central de Agentes — habilidades de CRIAÇÃO: APK Android, vídeo, imagens, áudio/narração.
// Instala (e mantém atualizadas) as habilidades em workspace/skills/central-criacao e as ferramentas
// narrar.mjs e gerar-imagem.mjs em workspace/ferramentas. Roda quando o motor da Central liga.
import fs from "node:fs";
import path from "node:path";

const SKILLS = {
  "android-apk": `---
name: android-apk
description: "Gerar APK Android (debug ou release de teste) funcional a partir de projeto Expo/React Native, Capacitor/Ionic, Flutter ou Android nativo, instalar no celular/emulador e conferir"
---
# APK Android do começo ao fim

Use dentro de um projeto (\`projeto\` acao=criar/abrir). Entregue o .apk com enviar_arquivo e diga o caminho.

## 1. Conferir o que já existe (comando)
- \`java -version\` (precisa JDK 17), \`$env:ANDROID_HOME\` ou \`$env:LOCALAPPDATA\\Android\\Sdk\`, \`adb version\`, \`node -v\`.
- Se faltar algo, PEÇA AUTORIZAÇÃO (o comando de instalar pede sozinho) e instale:
  - JDK: \`winget install --id Microsoft.OpenJDK.17 -e\`
  - Android SDK sem o Android Studio: abra developer.android.com/studio no navegador, pegue o link atual de "Command line tools only" para Windows, baixe para \`$env:LOCALAPPDATA\\Android\\Sdk\\cmdline-tools\\latest\` (o zip vem com pasta cmdline-tools: mova o conteúdo para latest).
  - Pacotes: \`sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0"\`. As LICENÇAS do Google precisam ser aceitas: antes de rodar \`sdkmanager --licenses\` peça autorização ao dono dizendo que vai aceitar as licenças do Android SDK.
  - Defina para a sessão: \`$env:ANDROID_HOME=...; $env:JAVA_HOME=...\` e grave \`sdk.dir\` em android/local.properties (barras duplas: C\\\\Users\\\\...).

## 2. Gerar
- **Expo**: \`npm install\` → \`npx expo prebuild -p android --no-install\` (se não tiver pasta android) → \`cd android; .\\gradlew.bat assembleDebug\` → \`android/app/build/outputs/apk/debug/app-debug.apk\`.
  - O APK debug do Expo precisa do JS embutido: em android/app/build.gradle confira \`debuggableVariants = []\` dentro do bloco react { } (senão ele procura o Metro e abre tela vermelha). Alternativa: \`.\\gradlew.bat assembleRelease\` (assina com a chave de debug por padrão no template do Expo).
- **React Native puro**: mesmo caminho a partir de \`android/\`.
- **Capacitor/Ionic (site → app)**: \`npm run build\` → \`npx cap add android\` (1ª vez) → \`npx cap sync android\` → \`cd android; .\\gradlew.bat assembleDebug\`.
- **Flutter**: \`flutter build apk --debug\`.
- **Android nativo**: \`.\\gradlew.bat assembleDebug\`.

## 3. Conferir (não entregue sem isto)
- O arquivo existe e tem tamanho > 1 MB.
- Se houver celular (\`adb devices\` mostra "device") ou emulador: \`adb install -r <apk>\`, abra com \`adb shell monkey -p <pacote> 1\`, espere 8 s e leia \`adb logcat -d -t 300 *:E\` procurando FATAL/crash. Corrija e gere de novo.
- Sem aparelho: diga isso ao dono e entregue o APK para ele instalar ("Instalar apps de fontes desconhecidas" no Android).

## Erros comuns
- "SDK location not found" → android/local.properties com sdk.dir.
- Falta memória → android/gradle.properties: \`org.gradle.jvmargs=-Xmx4g\`.
- Caminho longo no Windows → mova o projeto para uma pasta curta (ex.: C:\\p\\app).
- Primeira compilação demora (baixa o Gradle): use \`segundos: 1500\` no comando ou \`processo\` com esperar_texto "BUILD SUCCESSFUL|BUILD FAILED".
`,
  video: `---
name: video
description: "Criar vídeos de verdade (anúncio, Reels/Stories, explicativo, institucional) com imagens geradas por IA, movimento, texto na tela e narração; também cortar, juntar, legendar, comprimir"
---
# Vídeo profissional

## Vídeo NOVO (anúncio, Reels, explicativo, institucional): use SEMPRE a ferramenta fazer-video
1. Escreva um roteiro FORTE: gancho nos 2 primeiros segundos, 5 a 8 cenas, uma ideia por cena, chamada final clara (o que fazer, onde comprar, WhatsApp). Frases curtas na tela (até 8 palavras); a narração fala mais que o texto da tela.
2. Para cada cena, um \`imagem_prompt\` DETALHADO e cinematográfico: o que aparece, enquadramento (close, plano médio), luz, cores, clima. Mantenha o mesmo estilo em todas (campo \`estilo\`). Se o dono mandou fotos do produto, use \`"imagem": "caminho"\` nessas cenas.
3. Salve o roteiro em JSON e rode: \`node <ferramentas>\\fazer-video.mjs --roteiro roteiro.json --saida <pasta-do-projeto>\\video-final.mp4\`
   Formato do JSON: {"formato":"vertical|horizontal|quadrado","voz":"pt-BR-FranciscaNeural","estilo":"…","cenas":[{"imagem_prompt":"…","texto_tela":"…","narracao":"…"}]}
4. A ferramenta gera a imagem de cada cena por IA, narra cada cena, sincroniza, anima e CONFERE. Se ela responder ERRO ou REPROVADO, corrija e rode de novo — NUNCA monte cenas de cor lisa nem entregue vídeo reprovado.
5. ANTES de dizer que está pronto: abra a PRÉVIA (imagem com um quadro de cada cena) com ler_arquivo e OLHE. Se alguma cena estiver feia, fora do tema, com texto cortado ou ilegível, refaça a cena. Diga ao dono o que conferiu.
6. Termine a resposta com \`ARQUIVO: <caminho do mp4>\` e \`ARQUIVO: <caminho da prévia>\`.

## Editar vídeo que já existe (ffmpeg)
- Cortar: \`ffmpeg -y -ss 00:00:10 -to 00:00:25 -i in.mp4 -c:v libx264 -c:a aac corte.mp4\`
- Juntar: lista.txt com \`file 'a.mp4'\` → \`ffmpeg -y -f concat -safe 0 -i lista.txt -c copy junto.mp4\`
- Legenda gravada: legendas.srt → \`ffmpeg -y -i in.mp4 -vf "subtitles=legendas.srt:force_style='FontSize=22,Outline=2'" -c:a copy legendado.mp4\` (rode na pasta do .srt)
- Música de fundo baixa (só música do dono ou livre de direitos): \`ffmpeg -y -i video.mp4 -i musica.mp3 -filter_complex "[1:a]volume=0.12[m];[0:a][m]amix=inputs=2:duration=first" -c:v copy final.mp4\`
- Comprimir para WhatsApp: \`ffmpeg -y -i in.mp4 -vf scale=-2:720 -c:v libx264 -crf 28 -preset veryfast -c:a aac -b:a 96k menor.mp4\`
- Se faltar ffmpeg: \`winget install --id Gyan.FFmpeg -e\` (pede autorização sozinho).
`,
  site: `---
name: site
description: "Criar sites e landing pages profissionais de padrão de agência (várias páginas, fotografia real/IA, design editorial, interatividade, celular perfeito, SEO e WhatsApp) — conferidos com prints antes de entregar"
---
# Site profissional — padrão de agência (NUNCA cara de rascunho ou template genérico)

## Regras INEGOCIÁVEIS de qualidade visual
1. **ZERO EMOJIS como ícones de interface**: NUNCA use \`🚛\`, \`🏗️\`, \`🏭\`, \`🏢\`, \`📍\`, \`📞\`, \`✉️\`, \`💬\`, \`✅\` em logotipos, menus, cards ou botões. Crie um **logotipo vetorial SVG geométrico** próprio da marca e use ícones **SVG inline limpos** (\`stroke="currentColor" stroke-width="1.8"\`, estilo Lucide).
2. **FOTOGRAFIA REAL em todas as imagens — NUNCA slides HTML/SVG no lugar de foto**:
   - Gere no mínimo **4 fotos reais** com \`gerar-imagem.mjs\` (\`img/hero.jpg\` 1792x1024, \`img/servico-1.jpg\`, \`img/servico-2.jpg\`, \`img/servico-3.jpg\` 1024x1024, \`img/sobre.jpg\` 1280x960).
   - **PROIBIDO** criar banner HTML com texto/caixas tracejadas e salvar como \`hero.png\`! Foto de hero deve ser uma cena fotográfica limpa, sem texto desenhado dentro da imagem.
   - Em todos os cards de serviço/produto, exiba a foto real em \`aspect-ratio: 16/10; width: 100%; object-fit: cover\` com zoom suave no hover.
3. **Design editorial de agência (sem cara de Bootstrap genérico)**:
   - Tipografia marcante via Google Fonts: 1 fonte display forte (\`Space Grotesk\`, \`Syne\`, \`Bricolage Grotesque\` ou \`Fraunces\`) + 1 fonte de leitura limpa (\`Plus Jakarta Sans\` ou \`Inter\`).
   - Paleta coesa de marca (1 cor primária profunda + 1 cor de destaque vibrante para CTAs + neutros refinados — nunca fundo branco chapado repetido em todas as seções; alterne seções claras, superfícies suaves e blocos escuros de impacto).
   - **Hero full-bleed de alto impacto**: imagem fotográfica ocupando toda a largura com overlay gradiente cinematográfico, título grande (\`clamp(2.4rem, 5vw, 4.2rem)\`), subtítulo objetivo, 2 CTAs fortes e barra de métricas/credenciais.
   - **Header fixo translúcido** (\`backdrop-filter: blur(12px)\`) com menu hambúrguer funcional em 390px.
   - **Pelo menos 1 recurso interativo real no site**: ex. simulador/seletor rápido de orçamento (escolha do serviço/tamanho + bairro/cidade → gera mensagem personalizada e abre direto no WhatsApp), filtro de serviços, e FAQ em acordeão funcional.
   - Animações sutis de entrada no scroll (\`IntersectionObserver\`, sempre com fallback visível para prints).

## Estrutura obrigatória (modo desenvolvedor: \`projeto\` acao=criar)
- Várias páginas reais compartilhando o mesmo header, footer e design system: \`index.html\`, \`servicos.html\`, \`sobre.html\`, \`contato.html\` + páginas extras pedidas (ex.: \`area-atendida.html\`).
- Organização limpa: \`css/style.css\` (variáveis CSS, tokens, responsivo 390px e 1440px), \`js/main.js\` (menu mobile, simulador/formulário → WhatsApp, FAQ acordeão, animações), \`img/\` (fotos reais > 20 KB cada), \`img/favicon.svg\`.
- SEO pronto para o Google: \`<title>\` e \`<meta name="description">\` únicos por página, Open Graph (\`og:title\`, \`og:description\`, \`og:image\`), \`sitemap.xml\`, \`robots.txt\` e Schema.org JSON-LD (\`LocalBusiness\`).
- Conversão: botão flutuante de WhatsApp com ícone SVG oficial, formulário de contato completo que monta e abre a mensagem formatada no WhatsApp (além de feedback visual na tela).

## Conferir ANTES de entregar (obrigatório — use a ferramenta pronta!)
1. **NUNCA escreva um servidor HTTP + \`execSync(chrome)\` no mesmo arquivo Node** (isso trava o servidor!). Use SEMPRE a ferramenta pronta:
   \`node <ferramentas>\\tirar-prints.mjs --pasta . --saida prints\`
   Ela sobe o servidor em paralelo, tira os prints em computador (1440px) e celular (390px) de todas as páginas em poucos segundos e fecha o servidor sozinha.
2. Verifique o resultado: confirme que todas as imagens em \`img/\` existem (> 15 KB), que não há links quebrados e que os prints em \`prints/\` foram gerados corretamente.
3. Empacote com \`projeto\` acao=entregar (gera o \`.zip\` limpo) e entregue na resposta final com \`ARQUIVO: <caminho do zip>\`, \`ARQUIVO: <prints\\index-desktop.png>\` e \`ARQUIVO: <prints\\index-mobile.png>\`.
`,
  imagens: `---
name: imagens
description: "Criar e editar imagens: posts, banners, artes de redes sociais, logotipos simples, thumbnails, mockups; recortar, redimensionar, remover fundo, marca d'água, juntar fotos; gerar imagem por IA quando disponível"
---
# Imagens

## Criar arte (posts, banners, cartazes, thumbnails) — jeito mais confiável
1. Escreva um HTML com o tamanho exato (ex.: \`<body style="margin:0;width:1080px;height:1080px">\`), CSS moderno, fontes do sistema ou Google Fonts, cores do dono (habilidade de planilhas tem a paleta dele), SVG para ícones/formas.
2. Gere o PNG: no navegador da Central abra \`file:///C:/caminho/arte.html\` e use \`print\`; OU com Python (Playwright não é necessário): use o próprio Chrome sem tela:
   \`& "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe" --headless=new --disable-gpu --hide-scrollbars --window-size=1080,1080 --screenshot="C:\\caminho\\arte.png" "file:///C:/caminho/arte.html"\` (ou msedge.exe).
3. Abra/olhe o resultado (ler o PNG não dá; confira pelo print do navegador) e ajuste.
Tamanhos: Instagram post 1080x1080 ou 1080x1350, Stories/Reels 1080x1920, YouTube thumb 1280x720, banner site 1920x600, WhatsApp status 1080x1920.

## Imagem por IA (foto/ilustração nova)
\`node <ferramentas>\\gerar-imagem.mjs --prompt "descrição detalhada em português" --saida arte.png [--tamanho 1024x1024]\`. Se responder que não está disponível, faça a arte em HTML/SVG (acima). Nunca crie imagem de pessoa real, logotipo/marca de terceiros ou personagem conhecido.

## Editar fotos (Python + Pillow, dentro de um projeto com .venv)
- \`python -m venv .venv; .venv\\Scripts\\pip install pillow rembg[cpu]\` (rembg só se precisar tirar fundo).
- Redimensionar/recortar/girar, texto e marca d'água (ImageDraw + ImageFont "C:/Windows/Fonts/arialbd.ttf"), juntar fotos lado a lado, converter formato, comprimir (\`quality=80\`).
- Remover fundo: \`from rembg import remove\` → salva PNG transparente.
- Muitas fotos: faça um script que processa a pasta inteira e mostre quantas processou.

## Conferir antes de entregar
Tamanho em pixels certo, arquivo abre, texto sem cortar (veja o print). Entregue com enviar_arquivo.
`,
};

const NARRAR = (comp) => `// Central de Agentes — narração em português (voz natural) para vídeos, avisos e áudios.
// Uso: node narrar.mjs --texto "Olá…" | --texto-arquivo roteiro.txt  --saida narracao.mp3 [--voz pt-BR-FranciscaNeural] [--velocidade +0%]
// Vozes: pt-BR-FranciscaNeural, pt-BR-AntonioNeural, pt-BR-ThalitaNeural. Texto longo é dividido e juntado num único mp3.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const arg = (n, d = "") => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
let texto = arg("texto"); const arq = arg("texto-arquivo"); if (arq) texto = fs.readFileSync(arq, "utf8");
const saida = path.resolve(arg("saida", "narracao.mp3")); const voz = arg("voz", "pt-BR-FranciscaNeural"); const vel = arg("velocidade", "+0%");
if (!texto.trim()) { console.error("Diga o texto (--texto ou --texto-arquivo)."); process.exit(1); }
const bases = ${JSON.stringify(comp)};
let EdgeTTS; for (const b of bases) { try { EdgeTTS = createRequire(path.join(b, "x.js"))("node-edge-tts").EdgeTTS; if (EdgeTTS) break; } catch {} }
if (!EdgeTTS) { console.error("Componente de voz não encontrado. Rode o preparar-motor da Central."); process.exit(1); }
const partes = []; let atual = "";
for (const fr of texto.replace(/\\s+/g, " ").split(/(?<=[.!?;:])\\s+/)) { if ((atual + " " + fr).length > 1800 && atual) { partes.push(atual); atual = fr; } else atual = (atual + " " + fr).trim(); }
if (atual) partes.push(atual);
const bufs = [];
for (const [i, p] of partes.entries()) {
  const tmp = saida + ".parte" + i + ".mp3";
  const tts = new EdgeTTS({ voice: voz, lang: voz.slice(0, 5), outputFormat: "audio-24khz-96kbitrate-mono-mp3", rate: vel, timeout: 60000 });
  await tts.ttsPromise(p, tmp); bufs.push(fs.readFileSync(tmp)); fs.rmSync(tmp, { force: true });
}
fs.writeFileSync(saida, Buffer.concat(bufs));
console.log("Narração salva: " + saida + " (" + partes.length + " parte(s), " + Math.round(fs.statSync(saida).size / 1024) + " KB)");
`;

const GERAR_IMAGEM = `// Central de Agentes — gera uma imagem/fotografia real por IA (nuvem da Central) com reserva automática de foto real HD.
// Uso: node gerar-imagem.mjs --prompt "descrição detalhada" --saida img/hero.jpg [--tamanho 1792x1024] [--busca "termos em ingles"]
import fs from "node:fs";
import path from "node:path";
const arg = (n, d = "") => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const prompt = arg("prompt"); const saida = path.resolve(arg("saida", "imagem.jpg")); const tamanho = arg("tamanho", "1024x1024");
const buscaManual = arg("busca", "");
const base = process.env.CENTRAL_NUVEM_BASE, key = process.env.CENTRAL_NUVEM_KEY;
if (!prompt) { console.error("Diga o --prompt."); process.exit(1); }
fs.mkdirSync(path.dirname(saida), { recursive: true });

// 1) Tenta geração por IA na nuvem da Central
let erroNuvem = "";
if (base && key) {
  try {
    const r = await fetch(base.replace(/\\/+$/, "") + "/images/generations", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify({ model: "imagem", prompt, size: tamanho, n: 1, response_format: "b64_json" }), signal: AbortSignal.timeout(180000) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const d = j?.data?.[0];
      if (d?.b64_json) { fs.writeFileSync(saida, Buffer.from(d.b64_json, "base64")); console.log("Imagem IA salva: " + saida + " (" + Math.round(fs.statSync(saida).size / 1024) + " KB)"); process.exit(0); }
      if (d?.url) { fs.writeFileSync(saida, Buffer.from(await (await fetch(d.url)).arrayBuffer())); console.log("Imagem IA salva: " + saida + " (" + Math.round(fs.statSync(saida).size / 1024) + " KB)"); process.exit(0); }
      erroNuvem = "resposta sem imagem";
    } else {
      erroNuvem = "nuvem " + r.status + (j?.error?.message ? " (" + j.error.message + ")" : "");
    }
  } catch (e) { erroNuvem = e.message; }
} else {
  erroNuvem = "nuvem não configurada";
}

// 2) Reserva automática: busca fotografia real HD livre (Wikimedia Commons) para nunca deixar o site sem foto real
function montarTermos(txt) {
  if (buscaManual) return [buscaManual, buscaManual.split(/\\s+/).slice(0, 2).join(" ")];
  const mapa = [
    [/ca[çc]amba|entulho|roll[- ]?off/i, ["dumpster truck", "skip bin", "construction waste"]],
    [/caminh[aã]o|frota|coleta|res[ií]duo/i, ["recycling truck", "garbage truck", "waste truck"]],
    [/obra|constru[çc][aã]o|reforma/i, ["construction site", "building construction"]],
    [/ind[uú]stria|empresa|f[aá]brica|galp[aã]o/i, ["industrial warehouse", "logistics warehouse"]],
    [/condom[ií]nio|pr[eé]dio|residencial/i, ["modern apartment building", "residential building"]],
    [/recicla|ambiental|sustent/i, ["recycling facility", "recycling bins"]],
    [/restaurante|comida|gastronomia/i, ["restaurant interior", "gourmet food"]],
    [/cl[ií]nica|m[eé]dic|sa[uú]de|odonto/i, ["medical clinic", "dental clinic"]],
    [/escrit[oó]rio|equipe|reuni[aã]o/i, ["modern office", "business team"]],
  ];
  for (const [re, lista] of mapa) if (re.test(txt)) return lista;
  const words = String(txt).replace(/[^a-zA-Z0-9\\s]/g, " ").split(/\\s+/).filter(w => w.length > 3);
  return [words.slice(0, 3).join(" "), words.slice(0, 2).join(" "), "modern architecture"].filter(Boolean);
}

try {
  const [wReq] = String(tamanho).split("x").map(Number);
  const wTarget = Math.max(1000, Math.min(1800, wReq || 1280));
  const seed = [...path.basename(saida)].reduce((a, c) => a + c.charCodeAt(0), 0);
  for (const termo of montarTermos(prompt)) {
    const q = encodeURIComponent(termo);
    const apiUrl = \`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=\${q}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=\${wTarget}&format=json\`;
    const r = await fetch(apiUrl, { headers: { "user-agent": "CentralDeAgentes/1.0 (https://agentes.stockline.com.br)" }, signal: AbortSignal.timeout(25000) });
    if (!r.ok) continue;
    const j = await r.json().catch(() => ({}));
    const pages = Object.values(j?.query?.pages || {})
      .map(p => p?.imageinfo?.[0])
      .filter(info => info && /^image\\/(jpeg|png|webp)$/i.test(info.mime || "") && (info.width || 0) >= 800 && (info.height || 0) >= 500 && !/logo|icon|map|diagram|svg|chart/i.test(info.url || ""));
    for (let k = 0; k < pages.length; k++) {
      const info = pages[(seed + k) % pages.length];
      const imgUrl = info.thumburl || info.url;
      const ir = await fetch(imgUrl, { headers: { "user-agent": "CentralDeAgentes/1.0 (https://agentes.stockline.com.br)" }, signal: AbortSignal.timeout(25000) });
      if (!ir.ok) continue;
      const buf = Buffer.from(await ir.arrayBuffer());
      if (buf.length < 25000) continue;
      fs.writeFileSync(saida, buf);
      console.log("Foto HD salva (reserva após " + erroNuvem + "): " + saida + " (" + Math.round(buf.length / 1024) + " KB)");
      process.exit(0);
    }
  }
} catch {}

console.log("INDISPONIVEL: " + erroNuvem + ". Não crie banner com texto no lugar de foto; tente outro termo em --busca.");
process.exit(1);
`;

const TIRAR_PRINTS = `// Central de Agentes — sobe servidor local assíncrono e captura prints (computador 1440px e celular 390px) sem travar.
// Uso: node tirar-prints.mjs --pasta . --saida prints [--paginas index.html,servicos.html]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

const arg = (n, d = "") => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const pasta = path.resolve(arg("pasta", "."));
const saida = path.resolve(arg("saida", path.join(pasta, "prints")));
fs.mkdirSync(saida, { recursive: true });

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const chrome = [
  path.join(process.env.ProgramFiles || "C:\\\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
  path.join(process.env["ProgramFiles(x86)"] || "C:\\\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
  path.join(process.env["ProgramFiles(x86)"] || "C:\\\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles || "C:\\\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
].find((p) => fs.existsSync(p));
if (!chrome) { console.error("ERRO: Chrome/Edge não encontrado para gerar prints."); process.exit(1); }

const pagArg = arg("paginas", "");
const paginas = pagArg
  ? pagArg.split(",").map((s) => s.trim()).filter(Boolean)
  : fs.readdirSync(pasta).filter((f) => f.endsWith(".html") && !/^banner|temp|test/i.test(f)).sort((a, b) => (a === "index.html" ? -1 : b === "index.html" ? 1 : a.localeCompare(b)));

const server = http.createServer((req, res) => {
  const clean = decodeURIComponent(String(req.url || "/").split("?")[0]).replace(/^\\/+/, "") || "index.html";
  const fp = path.join(pasta, clean);
  if (!fp.startsWith(pasta) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "content-type": MIME[path.extname(fp).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(fp).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();

const runChrome = (args) => new Promise((resolve, reject) => {
  execFile(chrome, args, { windowsHide: true, timeout: 45000 }, (err) => (err ? reject(err) : resolve()));
});

const gerados = [];
try {
  const alvos = paginas.slice(0, 5);
  for (const pag of alvos) {
    const base = path.basename(pag, ".html");
    const url = \`http://127.0.0.1:\${port}/\${pag}\`;
    const jobs = [
      { nome: \`\${base}-desktop.png\`, w: 1440, h: 900 },
      { nome: \`\${base}-mobile.png\`, w: 390, h: 844 },
    ];
    for (const j of jobs) {
      const out = path.join(saida, j.nome);
      await runChrome(["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-sandbox", "--virtual-time-budget=3000", \`--window-size=\${j.w},\${j.h}\`, \`--screenshot=\${out}\`, url]);
      if (fs.existsSync(out) && fs.statSync(out).size > 5000) {
        gerados.push(out);
        console.log(\`OK \${j.nome} (\${Math.round(fs.statSync(out).size / 1024)} KB)\`);
      }
    }
  }
} finally {
  server.close();
}
console.log(\`Prints concluídos: \${gerados.length} arquivo(s) em \${saida}\`);
`;

const FAZER_VIDEO = "// Central de Agentes — monta um VÍDEO de verdade a partir de um roteiro: imagem por IA em cada cena, movimento de câmera,\n// texto grande na tela, narração sincronizada por cena, transições e música opcional. Confere o resultado antes de entregar.\n// Uso: node fazer-video.mjs --roteiro roteiro.json --saida video.mp4\n// roteiro.json: { \"formato\": \"vertical|horizontal|quadrado\", \"voz\": \"pt-BR-FranciscaNeural\", \"musica\": \"opcional.mp3\",\n//   \"estilo\": \"fotografia de produto, luz suave, cores quentes (vale para todas as cenas)\",\n//   \"cenas\": [ { \"imagem_prompt\": \"o que mostrar (detalhado)\", \"imagem\": \"foto.jpg (opcional: usa esta no lugar da IA)\",\n//                \"texto_tela\": \"frase curta e forte\", \"narracao\": \"o que a voz fala nesta cena\", \"segundos\": 4 } ] }\nimport fs from \"node:fs\";\nimport path from \"node:path\";\nimport os from \"node:os\";\nimport { spawnSync } from \"node:child_process\";\nimport { fileURLToPath } from \"node:url\";\n\nconst AQUI = path.dirname(fileURLToPath(import.meta.url));\nconst arg = (n, d = \"\") => { const i = process.argv.indexOf(\"--\" + n); return i > 0 ? process.argv[i + 1] : d; };\nconst roteiroArq = arg(\"roteiro\"); const saida = path.resolve(arg(\"saida\", \"video.mp4\"));\nif (!roteiroArq) { console.error(\"Uso: node fazer-video.mjs --roteiro roteiro.json --saida video.mp4\"); process.exit(1); }\nconst R = JSON.parse(fs.readFileSync(roteiroArq, \"utf8\"));\nconst cenas = (R.cenas || []).filter((c) => c && (c.narracao || c.texto_tela || c.imagem_prompt || c.imagem));\nif (!cenas.length) { console.error(\"ERRO: o roteiro não tem cenas.\"); process.exit(1); }\nconst FMT = { vertical: [1080, 1920, \"1024x1792\"], horizontal: [1920, 1080, \"1792x1024\"], quadrado: [1080, 1080, \"1024x1024\"] }[String(R.formato || \"vertical\").split(/[\\s:]/)[0]] || [1080, 1920, \"1024x1792\"];\nconst [W, H, TAM] = FMT;\nconst PASTA = path.join(path.dirname(saida), path.basename(saida, path.extname(saida)) + \"-cenas\"); fs.mkdirSync(PASTA, { recursive: true });\nconst log = (s) => console.log(s);\n\n// ---- ffmpeg (no PATH, no WinGet ou ao lado) ----\nfunction acharFfmpeg() {\n  const t = spawnSync(\"ffmpeg\", [\"-version\"], { encoding: \"utf8\", windowsHide: true }); if (t.status === 0) return \"ffmpeg\";\n  if (process.platform === \"win32\") {\n    const base = path.join(process.env.LOCALAPPDATA || \"\", \"Microsoft\", \"WinGet\", \"Packages\");\n    const achar = (d, n = 0) => { if (n > 5) return null; let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }\n      for (const e of ents) { const p = path.join(d, e.name); if (e.isFile() && e.name.toLowerCase() === \"ffmpeg.exe\") return p; if (e.isDirectory()) { const r = achar(p, n + 1); if (r) return r; } } return null; };\n    const r = achar(base); if (r) return r;\n  }\n  console.error(\"ERRO: ffmpeg não encontrado. Instale com: winget install --id Gyan.FFmpeg -e\"); process.exit(1);\n}\nconst FF = acharFfmpeg(); const FP = FF === \"ffmpeg\" ? \"ffprobe\" : path.join(path.dirname(FF), process.platform === \"win32\" ? \"ffprobe.exe\" : \"ffprobe\");\nconst ff = (args, cwd = PASTA) => { const r = spawnSync(FF, [\"-y\", \"-hide_banner\", \"-loglevel\", \"error\", ...args], { cwd, encoding: \"utf8\", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }); if (r.status !== 0) throw new Error((r.stderr || \"ffmpeg falhou\").slice(-800)); };\nconst dur = (f) => { const r = spawnSync(FP, [\"-v\", \"error\", \"-show_entries\", \"format=duration\", \"-of\", \"csv=p=0\", f], { encoding: \"utf8\", windowsHide: true }); return Number(String(r.stdout).trim()) || 0; };\n\n// ---- fonte (texto na tela) copiada para a pasta: evita problema de caminho com dois-pontos no Windows ----\nconst FONTES = process.platform === \"win32\" ? [\"C:/Windows/Fonts/segoeuib.ttf\", \"C:/Windows/Fonts/arialbd.ttf\", \"C:/Windows/Fonts/arial.ttf\"] : [\"/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf\", \"/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf\", \"/System/Library/Fonts/Supplemental/Arial Bold.ttf\"];\nconst fonte = FONTES.find((f) => fs.existsSync(f)); if (fonte) fs.copyFileSync(fonte, path.join(PASTA, \"fonte.ttf\"));\nif (!fonte) log(\"AVISO: não achei uma fonte do sistema; o texto na tela vai sair sem formatação especial.\");\n\n// ---- imagem por IA ----\nasync function gerarImagem(prompt, destino) {\n  const base = process.env.CENTRAL_NUVEM_BASE, key = process.env.CENTRAL_NUVEM_KEY;\n  if (!base || !key) throw new Error(\"a geração de imagem por IA não está ligada nesta Central\");\n  const r = await fetch(base.replace(/\\/+$/, \"\") + \"/images/generations\", { method: \"POST\", headers: { \"content-type\": \"application/json\", authorization: \"Bearer \" + key }, body: JSON.stringify({ model: \"imagem\", prompt, size: TAM, n: 1, response_format: \"b64_json\" }), signal: AbortSignal.timeout(180000) });\n  const j = await r.json().catch(() => ({}));\n  if (!r.ok || !j?.data?.[0]?.b64_json) throw new Error(j?.error?.message || `a nuvem respondeu ${r.status}`);\n  fs.writeFileSync(destino, Buffer.from(j.data[0].b64_json, \"base64\"));\n}\n// ---- narração por cena ----\nfunction narrar(texto, destino) {\n  const narrador = [path.join(AQUI, \"narrar.mjs\"), path.join(process.cwd(), \"ferramentas\", \"narrar.mjs\")].find((f) => fs.existsSync(f));\n  if (!narrador || !texto) return false;\n  const tf = destino + \".txt\"; fs.writeFileSync(tf, texto);\n  const r = spawnSync(process.execPath, [narrador, \"--texto-arquivo\", tf, \"--saida\", destino, ...(R.voz ? [\"--voz\", R.voz] : [])], { encoding: \"utf8\", windowsHide: true, timeout: 120000 });\n  return r.status === 0 && fs.existsSync(destino) && fs.statSync(destino).size > 1000;\n}\n// quebra o texto da tela em linhas curtas (cabe na largura)\nfunction quebrar(t) { const max = W < H ? 18 : 30; const palavras = String(t || \"\").trim().split(/\\s+/); const linhas = []; let l = \"\";\n  for (const p of palavras) { if ((l + \" \" + p).trim().length > max && l) { linhas.push(l); l = p; } else l = (l + \" \" + p).trim(); } if (l) linhas.push(l); return linhas.slice(0, 4).join(\"\\n\"); }\n\nconst estilo = R.estilo ? ` Estilo visual: ${R.estilo}.` : \"\";\nconst falhas = []; const partes = [];\nfor (const [i, c] of cenas.entries()) {\n  const n = String(i + 1).padStart(2, \"0\"); log(`cena ${n}/${cenas.length}…`);\n  // 1) imagem\n  const img = path.join(PASTA, `cena${n}.png`);\n  if (c.imagem && fs.existsSync(path.resolve(c.imagem))) fs.copyFileSync(path.resolve(c.imagem), img);\n  else {\n    const p = `${c.imagem_prompt || c.texto_tela || c.narracao}.${estilo} Imagem ${W < H ? \"vertical (9:16)\" : W > H ? \"horizontal (16:9)\" : \"quadrada\"}, alta qualidade, composição profissional, sem texto escrito na imagem.`;\n    try { await gerarImagem(p, img); } catch (e) { console.error(`ERRO: não consegui gerar a imagem da cena ${n}: ${e.message}`); process.exit(2); }\n  }\n  if (!fs.existsSync(img) || fs.statSync(img).size < 15000) { console.error(`ERRO: a imagem da cena ${n} ficou vazia ou lisa.`); process.exit(2); }\n  // 2) narração (a cena dura o tempo da fala + respiro)\n  const voz = path.join(PASTA, `voz${n}.mp3`); const temVoz = narrar(c.narracao, voz);\n  const segundos = Math.max(2.5, temVoz ? dur(voz) + 0.5 : Number(c.segundos) || 4);\n  // 3) clipe: movimento de câmera (aproxima ou afasta), texto com entrada suave, fade nas pontas\n  const fr = Math.round(segundos * 30); const zoomIn = i % 2 === 0;\n  const z = zoomIn ? `min(1+0.10*on/${fr},1.10)` : `max(1.10-0.10*on/${fr},1.0)`;\n  const txt = quebrar(c.texto_tela); fs.writeFileSync(path.join(PASTA, `t${n}.txt`), txt || \" \");\n  const tam = Math.round((W < H ? W : H) * (txt.length > 40 ? 0.06 : 0.075));\n  const texto = txt && fonte ? `,drawtext=fontfile=fonte.ttf:textfile=t${n}.txt:fontsize=${tam}:fontcolor=white:line_spacing=${Math.round(tam * 0.25)}:box=1:boxcolor=black@0.45:boxborderw=${Math.round(tam * 0.45)}:x=(w-text_w)/2:y=h*${W < H ? 0.70 : 0.74}:alpha='if(lt(t,0.35),t/0.35,1)':shadowcolor=black@0.6:shadowx=2:shadowy=2` : \"\";\n  const vf = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${fr}:s=${W}x${H}:fps=30${texto},fade=t=in:st=0:d=0.35,fade=t=out:st=${(segundos - 0.35).toFixed(2)}:d=0.35,format=yuv420p`;\n  const clipe = path.join(PASTA, `clipe${n}.mp4`);\n  const audioIn = temVoz ? [\"-i\", `voz${n}.mp3`] : [\"-f\", \"lavfi\", \"-i\", \"anullsrc=channel_layout=stereo:sample_rate=44100\"];\n  ff([\"-loop\", \"1\", \"-i\", `cena${n}.png`, ...audioIn, \"-vf\", vf, \"-af\", `apad,afade=t=in:st=0:d=0.15,afade=t=out:st=${(segundos - 0.25).toFixed(2)}:d=0.25`, \"-t\", segundos.toFixed(2), \"-c:v\", \"libx264\", \"-preset\", \"veryfast\", \"-crf\", \"20\", \"-c:a\", \"aac\", \"-b:a\", \"160k\", \"-ar\", \"44100\", \"-ac\", \"2\", \"-shortest\", clipe]);\n  partes.push({ clipe, segundos });\n}\n// 4) junta as cenas (+ música baixa, se tiver)\nfs.writeFileSync(path.join(PASTA, \"lista.txt\"), partes.map((p) => `file '${path.basename(p.clipe)}'`).join(\"\\n\"));\nconst juntos = path.join(PASTA, \"juntos.mp4\");\nff([\"-f\", \"concat\", \"-safe\", \"0\", \"-i\", \"lista.txt\", \"-c:v\", \"libx264\", \"-preset\", \"veryfast\", \"-crf\", \"20\", \"-c:a\", \"aac\", \"-b:a\", \"160k\", juntos]);\nif (R.musica && fs.existsSync(path.resolve(R.musica))) ff([\"-i\", juntos, \"-stream_loop\", \"-1\", \"-i\", path.resolve(R.musica), \"-filter_complex\", \"[1:a]volume=0.12[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=2[a]\", \"-map\", \"0:v\", \"-map\", \"[a]\", \"-c:v\", \"copy\", \"-c:a\", \"aac\", \"-b:a\", \"160k\", saida], path.dirname(saida));\nelse fs.copyFileSync(juntos, saida);\n\n// 5) CONFERÊNCIA: um quadro do meio de cada cena; cena lisa/preta = reprovado. Folha de prévia para o agente olhar.\nlet t0 = 0; const quadros = [];\nfor (const [i, p] of partes.entries()) {\n  const q = path.join(PASTA, `quadro${String(i + 1).padStart(2, \"0\")}.png`);\n  ff([\"-ss\", (t0 + p.segundos / 2).toFixed(2), \"-i\", saida, \"-frames:v\", \"1\", \"-vf\", \"scale=360:-2\", q], path.dirname(saida));\n  const kb = Math.round(fs.statSync(q).size / 1024); if (kb < 12) falhas.push(`cena ${i + 1} parece vazia/lisa (${kb} KB)`);\n  quadros.push(q); t0 += p.segundos;\n}\nconst previa = path.join(path.dirname(saida), path.basename(saida, path.extname(saida)) + \"-previa.jpg\");\nconst col = Math.min(4, quadros.length); const lin = Math.ceil(quadros.length / col);\nff([...quadros.flatMap((q) => [\"-i\", q]), \"-filter_complex\", `${quadros.map((_, k) => `[${k}:v]scale=360:-2,setsar=1[v${k}]`).join(\";\")};${quadros.map((_, k) => `[v${k}]`).join(\"\")}xstack=inputs=${quadros.length}:layout=${quadros.map((_, k) => `${(k % col) ? Array.from({ length: k % col }, () => \"w0\").join(\"+\") : \"0\"}_${Math.floor(k / col) ? Array.from({ length: Math.floor(k / col) }, () => \"h0\").join(\"+\") : \"0\"}`).join(\"|\")}:fill=black`, \"-frames:v\", \"1\", previa], path.dirname(saida));\nconst total = dur(saida); const mb = (fs.statSync(saida).size / 1048576).toFixed(1);\nif (falhas.length) { console.error(\"REPROVADO: \" + falhas.join(\"; \") + `. Prévia: ${previa}`); process.exit(3); }\nconsole.log(`OK: vídeo ${W}x${H}, ${total.toFixed(1)} s, ${cenas.length} cenas, ${mb} MB`);\nconsole.log(`PRÉVIA (olhe antes de entregar): ${previa}`);\nconsole.log(`ARQUIVO: ${saida}`);\n";
export function instalarCriacao({ AREA, MOTOR_DIR, log = () => {} }) {
  try {
    const comp = [path.join(path.dirname(MOTOR_DIR), "componentes", "node_modules"), path.join(MOTOR_DIR, "node_modules"), path.join(MOTOR_DIR, "componentes", "node_modules")];
    const ferr = path.join(AREA, "ferramentas"); fs.mkdirSync(ferr, { recursive: true });
    const escrever = (f, t) => { if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== t) fs.writeFileSync(f, t, "utf8"); else { const agora = new Date(); fs.utimesSync(f, agora, agora); } };
    escrever(path.join(ferr, "narrar.mjs"), NARRAR(comp));
    escrever(path.join(ferr, "gerar-imagem.mjs"), GERAR_IMAGEM);
    escrever(path.join(ferr, "tirar-prints.mjs"), TIRAR_PRINTS);
    escrever(path.join(ferr, "fazer-video.mjs"), FAZER_VIDEO);
    const raiz = path.join(AREA, "skills", "central-criacao");
    for (const [id, txt] of Object.entries(SKILLS)) {
      const d = path.join(raiz, id); fs.mkdirSync(d, { recursive: true });
      escrever(path.join(d, "SKILL.md"), txt.replace(/<ferramentas>/g, ferr));
    }
  } catch (e) { log("criação: " + e.message); }
}
