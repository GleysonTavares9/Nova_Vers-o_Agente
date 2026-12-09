// Tela da Central na nuvem (/nuvem): chat com o agente, conectores, memória e tarefas agendadas.
// Mesmo visual do painel do PC (index.html): cores, fontes, plano em passos, ferramentas em pílulas e caixa de mensagem.
// Abre no app Android (botão "Usar na nuvem") e em qualquer navegador de celular. Tema claro por padrão (escolha em Conta).
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Cores e fontes do painel do PC — usadas também na página de suporte (worker.js).
export const TEMA_CSS = `:root{--bg:#f5f8f6;--panel:#fff;--side:#ecf2ef;--sunken:#e2ebe6;--line:#d7e2dc;--line-2:#c7d6ce;--fg:#12211b;--muted:#4e665c;--faint:#7c968c;--ink:#164e3b;--ink-fg:#fff;
--blue:#1f8f5f;--blue-soft:#e6f5ee;--ok:#1f8f5f;--warn:#b26b00;--bad:#c2372b;--term-bg:#0c1813;--term-fg:#e6f2ec;--shadow:0 1px 2px rgba(15,42,33,.04),0 4px 16px rgba(15,42,33,.06);
--f-display:"Plus Jakarta Sans","Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--f-body:"Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--f-mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
:root[data-theme="dark"]{--bg:#0f1915;--panel:#15241e;--side:#121e19;--sunken:#1a2c25;--line:#223930;--line-2:#2c493e;--fg:#eaf3ef;--muted:#8ba79c;--faint:#5c786d;--ink:#3ddc97;--ink-fg:#0a1711;
--blue:#3ddc97;--blue-soft:#18382c;--ok:#3ddc97;--warn:#e3a33b;--bad:#ef6a5c;--term-bg:#0a120e;--shadow:0 1px 2px rgba(0,0,0,.35),0 4px 16px rgba(0,0,0,.3);color-scheme:dark}`;
export const FONTES = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap">`;

export function paginaNuvem(env) {
  const app = esc(env.APP_NAME || "Central de Agentes");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="theme-color" content="#f5f8f6" id="corTema"><title>${app}</title><link rel="icon" href="/logo.png">
${FONTES}
<script>try{const t=localStorage.getItem("cda_tema")||"claro";if(t==="escuro"||(t==="auto"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.dataset.theme="dark"}catch{}</script>
<style>
${TEMA_CSS}
*{box-sizing:border-box}html,body{margin:0;height:100%;height:100dvh;background:var(--bg);color:var(--fg);font-family:var(--f-body);font-size:15px;line-height:1.55}
button,input,textarea{font:inherit;color:inherit}button{cursor:pointer}[hidden],.oculta{display:none!important}a{color:var(--blue)}
.tela{position:fixed;inset:0;display:flex;flex-direction:column;min-height:0}
.top{display:flex;align-items:center;gap:10px;padding:max(10px,env(safe-area-inset-top)) 14px 10px;min-height:56px;border-bottom:1px solid var(--line);background:var(--bg)}
.top h1{font-size:15px;font-weight:600;margin:0;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.icon-btn{position:relative;border:1px solid var(--line);background:var(--panel);border-radius:9px;height:36px;min-width:36px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center;gap:6px;font-size:15px}
.ponto{position:absolute;top:-3px;right:-3px;width:10px;height:10px;border-radius:50%;background:var(--blue);border:2px solid var(--bg)}
.scroll{flex:1;overflow-y:auto;min-height:0;-webkit-overflow-scrolling:touch}
.thread{max-width:760px;margin:0 auto;padding:14px 16px 20px;display:flex;flex-direction:column;gap:22px}
.u{align-self:flex-end;max-width:85%}.u .bubble{background:var(--sunken);border-radius:16px;padding:10px 14px;white-space:pre-wrap;overflow-wrap:anywhere}
.agent{display:flex;flex-direction:column;gap:10px;min-width:0}
.agent-h{display:flex;align-items:center;gap:8px;font-weight:600;font-size:14px}.agent-h img{width:22px;height:22px;border-radius:6px}
.md{overflow-wrap:anywhere}.md p{margin:0 0 .75em}.md p:last-child{margin:0}.md code{font-family:var(--f-mono);font-size:.86em;background:var(--sunken);padding:1px 5px;border-radius:5px}
.md pre{background:var(--term-bg);color:var(--term-fg);padding:12px 14px;border-radius:10px;overflow:auto;font-size:13px;margin:0 0 .75em}.md pre code{background:none;padding:0;color:inherit}
.md ul,.md ol{margin:0 0 .75em;padding-left:1.3em}.md h4{margin:.9em 0 .35em;font-size:15px}
.md table{border-collapse:collapse;font-size:14px;margin:0 0 .75em;display:block;overflow-x:auto}.md th,.md td{border:1px solid var(--line);padding:5px 9px;text-align:left}.md th{background:var(--sunken);font-weight:600}
.steps{display:flex;flex-direction:column;gap:2px}.step{display:flex;align-items:flex-start;gap:10px;padding:5px 4px}
.mark{width:20px;height:20px;border-radius:50%;border:1.5px solid var(--line-2);flex:none;display:grid;place-items:center;margin-top:1px;font-size:11px;color:transparent}
.step.done .mark{background:var(--ok);border-color:var(--ok);color:#fff}.step.doing .mark{border-color:var(--blue);border-top-color:transparent;animation:spin .9s linear infinite}
.step-t{flex:1;min-width:0;font-weight:500;font-size:14.5px}.step.wait .step-t{color:var(--muted)}
@keyframes spin{to{transform:rotate(360deg)}}
.tool{display:inline-flex;align-items:center;gap:8px;max-width:100%;border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:4px 12px 4px 6px;font-size:13px;align-self:flex-start}
.tool .ti{width:20px;height:20px;border-radius:50%;background:var(--sunken);display:grid;place-items:center;font-size:11px;flex:none}
.tool code{font-family:var(--f-mono);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.tool.err{border-color:var(--bad)}
.thinking{display:flex;gap:8px;align-items:flex-start;color:var(--muted);font-size:14px}
.verify{display:flex;gap:8px;align-items:flex-start;font-size:13px;color:var(--muted)}.verify span:last-child{min-width:0;overflow-wrap:anywhere}
.err-note{border-left:3px solid var(--bad);padding:4px 0 4px 10px;color:var(--bad);font-size:14px}
.file-chip{display:flex;align-items:center;gap:10px;border:1px solid var(--line);background:var(--panel);border-radius:12px;padding:8px 12px;max-width:100%;text-decoration:none;color:var(--fg);align-self:flex-start}
.fi{width:30px;height:30px;border-radius:8px;background:var(--sunken);display:grid;place-items:center;font-family:var(--f-mono);font-size:9px;font-weight:600;color:var(--muted);flex:none;text-transform:uppercase}
.file-chip span{display:flex;flex-direction:column;min-width:0}.file-chip b{font-weight:500;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.file-chip small{font-size:12px;color:var(--muted)}
.notice{border:1px solid var(--line);border-radius:12px;padding:12px 14px;font-size:14px;color:var(--muted);background:var(--panel)}.notice b{color:var(--fg)}
.aprov{border-color:var(--blue);box-shadow:var(--shadow)}.aprov pre{white-space:pre-wrap;font-family:var(--f-body);background:var(--sunken);color:var(--fg);border-radius:8px;padding:9px 11px;margin:8px 0 12px;max-height:240px;overflow:auto;font-size:14px}
.bts{display:flex;gap:8px}.bt{flex:1;border:1px solid var(--line-2);background:var(--panel);border-radius:10px;padding:10px;font-weight:600;font-size:14px}.bt.p{background:var(--ink);color:var(--ink-fg);border-color:var(--ink)}
.home{padding:clamp(18px,5vh,48px) 4px 10px;display:flex;flex-direction:column;gap:20px}
.home h2{font-family:var(--f-display);font-weight:700;font-size:clamp(24px,7vw,32px);line-height:1.2;margin:0;letter-spacing:-.02em}.home h2 span{color:var(--blue)}
.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.card{border:1px solid var(--line);background:var(--panel);border-radius:14px;padding:12px;text-align:left;display:flex;flex-direction:column;gap:4px;min-width:0}.card b{font-size:14px;font-weight:600}.card span{font-size:13px;color:var(--muted)}
.dock{padding:6px 12px max(10px,env(safe-area-inset-bottom));background:var(--bg)}.dock-in{max-width:760px;margin:0 auto;display:flex;flex-direction:column;gap:8px}
.progress{display:flex;align-items:center;gap:10px;border:1px solid var(--line);background:var(--panel);border-radius:12px;padding:8px 12px;font-size:13px;box-shadow:var(--shadow)}
.progress .pt{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.spin{width:12px;height:12px;border-radius:50%;border:2px solid var(--line-2);border-top-color:var(--blue);animation:spin .8s linear infinite;flex:none}
.box{border:1px solid var(--line-2);background:var(--panel);border-radius:18px;padding:10px 12px 10px 14px;display:flex;flex-direction:column;gap:8px;box-shadow:var(--shadow)}.box:focus-within{border-color:var(--faint)}
.box textarea{border:0;outline:0;background:transparent;resize:none;min-height:46px;max-height:180px;width:100%;font-size:15px;padding:2px}
.box-row{display:flex;align-items:center;gap:8px}.sp{flex:1}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:999px;padding:2px;font-size:12px}.seg button{border:0;background:transparent;border-radius:999px;padding:3px 10px;color:var(--muted)}
.seg button[aria-pressed="true"]{background:var(--sunken);color:var(--fg);font-weight:500}
.send{width:36px;height:36px;border-radius:50%;border:0;background:var(--ink);color:var(--ink-fg);display:grid;place-items:center;font-size:17px;font-weight:700}.send:disabled{opacity:.3}
.send.stop{background:var(--panel);color:var(--fg);border:1px solid var(--line-2);font-size:13px}
#gaveta{position:fixed;inset:0;background:rgba(10,20,16,.45);z-index:20}
.side{position:absolute;top:0;bottom:0;left:0;width:min(86vw,320px);background:var(--side);border-right:1px solid var(--line);display:flex;flex-direction:column;padding-top:env(safe-area-inset-top)}
.side-top{display:flex;align-items:center;gap:10px;padding:14px 14px 8px}.side-top img{width:26px;height:26px;border-radius:7px}.side-top b{font-family:var(--f-display);font-size:16px;flex:1}
.new{margin:4px 12px 8px;display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:10px;border:1px solid var(--line-2);background:var(--panel);font-weight:500;font-size:14px;box-shadow:var(--shadow)}
.rot{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);padding:10px 16px 4px}
#lconv{flex:1;overflow-y:auto;padding:0 8px}
.task{display:flex;align-items:center;gap:8px;width:100%;border:0;background:transparent;border-radius:8px;padding:8px 10px;text-align:left;font-size:14px}.task.on{background:var(--sunken);font-weight:500}
.task span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nav{display:flex;flex-direction:column;gap:1px;padding:6px 8px max(8px,env(safe-area-inset-bottom));border-top:1px solid var(--line)}
.nav button{display:flex;align-items:center;gap:10px;border:0;background:transparent;border-radius:8px;padding:9px 10px;text-align:left;font-size:14px;color:var(--muted)}
.page{max-width:760px;margin:0 auto;padding:12px 16px 40px;display:flex;flex-direction:column;gap:12px}
.page .intro{color:var(--muted);font-size:14px;margin:0}
.it{border:1px solid var(--line);background:var(--panel);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:6px}
.it .t{font-weight:600}.it .s{color:var(--muted);font-size:13px;white-space:pre-wrap}.it .bts{margin-top:6px}
.ok{color:var(--ok)!important}
.login{margin:auto;width:min(92vw,400px);display:flex;flex-direction:column;gap:12px;padding:24px 8px}
.login img{width:64px;height:64px;border-radius:16px}.login h2{font-family:var(--f-display);font-size:28px;line-height:1.2;margin:4px 0 0;letter-spacing:-.02em}.login h2 span{color:var(--blue)}
.login p{color:var(--muted);margin:0}.login input{width:100%;background:var(--panel);border:1px solid var(--line-2);border-radius:12px;padding:12px;text-align:center;letter-spacing:1px;outline:none}
.login .bt{width:100%;flex:none;padding:12px}.sep{height:1px;background:var(--line);margin:8px 0}.er{color:var(--bad);font-size:14px}
#aviso{position:fixed;left:50%;bottom:120px;transform:translateX(-50%);background:var(--panel);border:1px solid var(--line-2);box-shadow:var(--shadow);padding:10px 16px;border-radius:12px;z-index:30;max-width:90vw;font-size:14px}
</style></head><body>

<div id="tLogin" class="tela oculta"><div class="login">
  <img src="/logo.png" alt="">
  <h2>${app}<br><span>Seu agente no celular.</span></h2>
  <p>Pesquisa, e-mails, agenda, arquivos e tarefas automáticas — sem precisar do computador ligado.</p>
  <button class="bt p" id="bTeste">Começar teste grátis</button>
  <div class="sep"></div>
  <p>Já tem uma licença?</p>
  <input id="iChave" placeholder="CHAVE DA LICENÇA" autocomplete="off" autocapitalize="characters">
  <button class="bt" id="bChave">Entrar com a licença</button>
  <div class="er" id="loginErro"></div>
</div></div>

<div id="tChat" class="tela oculta">
  <header class="top"><button class="icon-btn" id="bMenu" aria-label="Menu">☰<span class="ponto oculta" id="pNov"></span></button><h1 id="titulo">Nova tarefa</h1><button class="icon-btn" id="bNova" aria-label="Nova tarefa">＋</button></header>
  <div class="scroll" id="scroll"><div class="thread" id="msgs"></div></div>
  <div class="dock"><div class="dock-in">
    <div class="progress oculta" id="progress"><span class="spin" id="pSpin"></span><span class="pt" id="estTxt">Trabalhando…</span></div>
    <form class="box" id="form">
      <textarea id="txt" rows="2" placeholder="Dê uma tarefa para o agente…"></textarea>
      <div class="box-row"><span class="seg" id="niveis"><button type="button" data-n="rapido">Rápido</button><button type="button" data-n="padrao">Padrão</button><button type="button" data-n="avancado">Avançado</button></span>
      <span class="sp"></span><button class="send" id="env" type="submit" aria-label="Enviar">↑</button></div>
    </form>
  </div></div>
</div>

<div id="tPag" class="tela oculta"><header class="top"><button class="icon-btn" id="bVoltar" aria-label="Voltar">←</button><h1 id="pTit"></h1></header><div class="scroll"><div class="page" id="pCorpo"></div></div></div>

<div id="gaveta" class="oculta"><div class="side">
  <div class="side-top"><img src="/logo.png" alt=""><b>${app}</b></div>
  <button class="new" id="gNova">＋ Nova tarefa</button>
  <div class="rot">Tarefas</div><div id="lconv"></div>
  <nav class="nav">
    <button data-p="conectores">🔌 Conectores</button><button data-p="agendadas">⏰ Tarefas agendadas</button><button data-p="memoria">🧠 Memória</button><button data-p="conta">👤 Conta e aparência</button>
  </nav>
</div></div>
<div id="aviso" class="oculta"></div>

<script>
const $=(i)=>document.getElementById(i), E=(s)=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const APP=${JSON.stringify(env.APP_NAME || "Central de Agentes").replace(/</g, "\\u003c")};
const TZ=(()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||"America/Sao_Paulo"}catch{return "America/Sao_Paulo"}})();
const ls={g(k){try{return JSON.parse(localStorage.getItem(k))}catch{return null}},s(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
function aparelho(){const m=navigator.userAgent.match(/dev=([0-9a-fA-F-]{16,})/);if(m)return "cel"+m[1].replace(/-/g,"").slice(0,32);let d=ls.g("cda_aparelho");if(!d){d="cel"+[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,"0")).join("");ls.s("cda_aparelho",d)}return d}
function temaAtual(){try{return localStorage.getItem("cda_tema")||"claro"}catch{return "claro"}}
function tema(t){try{localStorage.setItem("cda_tema",t)}catch{}const escuro=t==="escuro"||(t==="auto"&&matchMedia("(prefers-color-scheme: dark)").matches);if(escuro)document.documentElement.dataset.theme="dark";else delete document.documentElement.dataset.theme;$("corTema").content=escuro?"#0f1915":"#f5f8f6"}
tema(temaAtual());
let S=ls.g("cda_nuvem")||{}; let conv=S.conv||null, desde=0, estado="", nivel=S.nivel||"padrao", timer=null;
async function api(acao,corpo){const r=await fetch("/nuvem/api/"+acao,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+S.cred+":"+aparelho(),"x-tz":TZ},body:JSON.stringify(corpo||{})});const j=await r.json().catch(()=>({error:"Sem resposta do servidor."}));if((r.status===401||r.status===402)||(r.status===403&&acao==="entrar"))throw Object.assign(new Error(j.error||"Acesso negado"),{login:true});if(!r.ok||j.error)throw new Error(j.error||"Erro "+r.status);return j}
function aviso(t){const a=$("aviso");a.textContent=t;a.classList.remove("oculta");clearTimeout(aviso.t);aviso.t=setTimeout(()=>a.classList.add("oculta"),3500)}
function mostra(id){for(const t of ["tLogin","tChat","tPag"])$(t).classList.toggle("oculta",t!==id)}
function salvar(){ls.s("cda_nuvem",{...S,conv,nivel})}

// ---------- entrar
async function entrar(cred){S.cred=cred;$("loginErro").textContent="";try{const j=await api("entrar");S.plano=j.plano;S.email=j.email;salvar();abrirChat()}catch(e){S.cred=null;salvar();mostra("tLogin");$("loginErro").textContent=e.message}}
$("bTeste").onclick=()=>entrar("trial");
$("bChave").onclick=()=>{const k=$("iChave").value.trim().toUpperCase().replace(/[^A-Z0-9-]/g,"");if(k.length<6){$("loginErro").textContent="Digite a chave da licença.";return}entrar(k)};

// ---------- markdown simples (parágrafos, listas, tabelas, código, links)
function md(t){
  const blocos=[];t=String(t||"").replace(/\`\`\`[a-z]*\\n?([\\s\\S]*?)\`\`\`/g,(_,c)=>{blocos.push("<pre><code>"+E(c)+"</code></pre>");return "\\u0000"+(blocos.length-1)+"\\u0000"});
  const inl=(s)=>E(s).replace(/\`([^\`]+)\`/g,"<code>$1</code>").replace(/\\*\\*([^*]+)\\*\\*/g,"<b>$1</b>").replace(/\\[([^\\]]+)\\]\\((https?:[^)\\s]+)\\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/(^|[\\s(])(https?:\\/\\/[^\\s<)]+)/g,'$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out=[];let lista=null,tab=null;
  const fecha=()=>{if(lista){out.push("</"+lista+">");lista=null}if(tab){out.push("<table>"+tab.join("")+"</table>");tab=null}};
  for(const l of t.split("\\n")){
    if(/^\\u0000\\d+\\u0000$/.test(l.trim())){fecha();out.push(blocos[+l.trim().slice(1,-1)]);continue}
    if(/^\\s*\\|.*\\|\\s*$/.test(l)){if(/^\\s*\\|[\\s:|-]+\\|\\s*$/.test(l))continue;if(lista){out.push("</"+lista+">");lista=null}const cab=!tab;tab=tab||[];const tag=cab?"th":"td";tab.push("<tr>"+l.trim().slice(1,-1).split("|").map(c=>"<"+tag+">"+inl(c.trim())+"</"+tag+">").join("")+"</tr>");continue}
    let m;
    if((m=l.match(/^\\s*[-*•]\\s+(.*)/))){if(lista!=="ul"){fecha();out.push("<ul>");lista="ul"}out.push("<li>"+inl(m[1])+"</li>");continue}
    if((m=l.match(/^\\s*\\d+[.)]\\s+(.*)/))){if(lista!=="ol"){fecha();out.push("<ol>");lista="ol"}out.push("<li>"+inl(m[1])+"</li>");continue}
    fecha();
    if((m=l.match(/^#{1,4}\\s+(.*)/))){out.push("<h4>"+inl(m[1])+"</h4>");continue}
    if(l.trim())out.push("<p>"+inl(l)+"</p>");
  }fecha();return out.join("");
}

// ---------- conversa (mesmo desenho do painel do PC)
const ATIVO=["planejando","executando","verificando"];
let blocoAgente=null, plano=null;
function iconeDe(t){t=t.toLowerCase();return t.includes("pesquis")?"🔎":t.includes("lendo")&&t.includes("mail")?"✉️":t.includes("lendo")?"📄":t.includes("mem")?"🧠":t.includes("mail")?"✉️":(t.includes("agenda")||t.includes("calend")||t.includes("compromisso"))?"📅":(t.includes("issue")||t.includes("reposit")||t.includes("actions"))?"🐙":(t.includes("drive")||t.includes("onedrive"))?"📁":t.includes("agend")?"⏰":"⚙️"}
function agente(){if(!blocoAgente){blocoAgente=document.createElement("div");blocoAgente.className="agent";blocoAgente.innerHTML='<div class="agent-h"><img src="/logo.png" alt="">'+E(APP)+"</div>";$("msgs").appendChild(blocoAgente)}return blocoAgente}
function marcaPlano(){if(!plano)return;const n=plano.passos.length;const feitos=estado==="concluido"?n:Math.min(n-1,plano.ferr);const vivo=ATIVO.includes(estado)||estado==="aguardando";plano.el.querySelectorAll(".step").forEach((s,i)=>{s.className="step "+(i<feitos?"done":vivo&&i===feitos?"doing":"wait")})}
function addEvento(e){
  $("home")?.remove();let el;
  if(e.tipo==="usuario"){blocoAgente=null;plano=null;el=document.createElement("div");el.className="u";el.innerHTML='<div class="bubble">'+E(e.texto)+"</div>";$("msgs").appendChild(el);return}
  const A=agente();
  if(e.tipo==="resposta"){el=document.createElement("div");el.className="md";el.innerHTML=md(e.texto)}
  else if(e.tipo==="plano"){const passos=e.texto.split("\\n").map(x=>x.replace(/^\\d+\\.\\s*/,"")).filter(Boolean);el=document.createElement("div");el.className="steps";el.innerHTML=passos.map(p=>'<div class="step wait"><span class="mark">✓</span><span class="step-t">'+E(p)+"</span></div>").join("");plano={el,passos,ferr:0}}
  else if(e.tipo==="ferramenta"){if(plano&&!/^(Aprovado|Recusado)/.test(e.texto))plano.ferr++;el=document.createElement("div");el.className="tool"+(/^Recusado/.test(e.texto)?" err":"");el.innerHTML='<span class="ti">'+iconeDe(e.texto)+"</span><code>"+E(e.texto)+"</code>"}
  else if(e.tipo==="pensamento"){el=document.createElement("div");el.className="thinking";el.innerHTML="<span>💭</span><span>"+E(e.texto.slice(0,400))+"</span>"}
  else if(e.tipo==="verificacao"){el=document.createElement("div");el.className="verify";el.innerHTML="<span>🔍</span><span>"+E(e.texto)+"</span>"}
  else if(e.tipo==="aprovacao"){el=document.createElement("div");el.className="notice aprov";el.dataset.n=e.n;el.innerHTML="<b>Preciso da sua aprovação</b><pre>"+E(e.texto)+"</pre><div class=bts><button class=bt data-s=0>Não</button><button class='bt p' data-s=1>Sim, pode fazer</button></div>";el.querySelectorAll("button").forEach(b=>b.onclick=()=>aprovar(b.dataset.s==="1",el))}
  else if(e.tipo==="arquivo"){const ext=(e.texto.split(".").pop()||"").slice(0,4);el=document.createElement("a");el.className="file-chip";el.href=e.link;el.target="_blank";el.innerHTML='<span class="fi">'+E(ext)+"</span><span><b>"+E(e.texto)+"</b><small>Toque para baixar</small></span>"}
  else if(e.tipo==="erro"){el=document.createElement("div");el.className="err-note";el.textContent=e.texto}
  else {el=document.createElement("div");el.className="verify";el.innerHTML="<span>·</span><span>"+E(e.texto)+"</span>"}
  A.appendChild(el);
}
function telaVazia(){blocoAgente=null;plano=null;$("titulo").textContent="Nova tarefa";$("msgs").innerHTML='<div class="home" id="home"><h2>Olá!<br><span>O que posso fazer por você?</span></h2><div class="cards">'+[["Resumir e-mails","Resuma meus e-mails não lidos de hoje"],["Pesquisar preços","Pesquise o preço do diesel S10 em BH esta semana e faça uma tabela"],["Rotina diária","Todo dia às 8h me mande um resumo da minha agenda"],["Planilha","Crie uma planilha de controle de gastos do mês"]].map(([a,b])=>'<button class="card" type="button" data-p="'+E(b)+'"><b>'+E(a)+"</b><span>"+E(b)+"</span></button>").join("")+"</div></div>";$("msgs").querySelectorAll(".card").forEach(b=>b.onclick=()=>{$("txt").value=b.dataset.p;ajusta();$("txt").focus()})}
function mostraEstado(est){estado=est;const ativo=ATIVO.includes(est);$("progress").classList.toggle("oculta",!ativo&&est!=="aguardando");$("estTxt").textContent={planejando:"Planejando a tarefa…",executando:"Trabalhando…",verificando:"Conferindo o resultado…",aguardando:"Esperando sua aprovação"}[est]||"";$("pSpin").classList.toggle("oculta",!ativo);
  const b=$("env");if(ativo){b.classList.add("stop");b.textContent="■";b.setAttribute("aria-label","Parar")}else{b.classList.remove("stop");b.textContent="↑";b.setAttribute("aria-label","Enviar")}marcaPlano()}
async function carregar(reset){
  if(!conv){telaVazia();mostraEstado("");return}
  if(reset){desde=0;$("msgs").innerHTML="";blocoAgente=null;plano=null}
  try{const j=await api("conversa",{id:conv,desde});if(j.erro){conv=null;salvar();telaVazia();return}
    const sc=$("scroll"),fim=sc.scrollHeight-sc.scrollTop-sc.clientHeight<120;
    j.eventos.forEach(addEvento);desde=j.total;$("titulo").textContent=j.titulo||"Tarefa";
    const ultima=Math.max(-1,...[...document.querySelectorAll(".aprov")].map(x=>+x.dataset.n));document.querySelectorAll(".aprov").forEach(el=>{if(j.estado!=="aguardando"||+el.dataset.n!==ultima)el.querySelector(".bts")?.remove()});
    mostraEstado(j.estado);if(fim||reset||j.eventos.length)sc.scrollTop=sc.scrollHeight;
  }catch(e){if(e.login)return sair();}
  agenda();
}
function agenda(){clearTimeout(timer);timer=setTimeout(()=>{if(!document.hidden)carregar(false);else agenda()},ATIVO.includes(estado)?1200:6000)}
async function enviar(){
  if(ATIVO.includes(estado)&&!$("txt").value.trim()){try{await api("parar",{conversa:conv});aviso("Parando…")}catch(e){aviso(e.message)}return}
  const t=$("txt").value.trim();if(!t)return;$("env").disabled=true;
  try{const j=await api("enviar",{texto:t,conversa:conv,nivel});$("txt").value="";ajusta();if(j.conversa!==conv){conv=j.conversa;salvar();await carregar(true)}else carregar(false);mostraEstado("planejando")}
  catch(e){aviso(e.message)}finally{$("env").disabled=false}
}
async function aprovar(sim,el){el.querySelector(".bts")?.remove();try{await api("aprovar",{conversa:conv,sim});mostraEstado("executando");carregar(false)}catch(e){aviso(e.message)}}
$("form").onsubmit=(e)=>{e.preventDefault();enviar()};
$("txt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!/Android|iPhone/.test(navigator.userAgent)){e.preventDefault();enviar()}});
function ajusta(){const t=$("txt");t.style.height="auto";t.style.height=Math.min(180,Math.max(46,t.scrollHeight))+"px"}$("txt").addEventListener("input",ajusta);
function marcaNivel(){$("niveis").querySelectorAll("button").forEach(x=>x.setAttribute("aria-pressed",String(x.dataset.n===nivel)))}
$("niveis").querySelectorAll("button").forEach(b=>b.onclick=()=>{nivel=b.dataset.n;salvar();marcaNivel()});marcaNivel();
$("bNova").onclick=$("gNova").onclick=()=>{conv=null;salvar();fechaGaveta();carregar(true)};

// ---------- menu lateral e páginas
async function abreGaveta(){$("gaveta").classList.remove("oculta");try{const j=await api("conversas");$("lconv").innerHTML=j.conversas.map(c=>'<button class="task'+(c.id===conv?" on":"")+'" data-c="'+c.id+'"><b>'+(c.estado==="aguardando"?"✋":ATIVO.includes(c.estado)?"⏳":c.estado==="erro"?"⚠️":"💬")+"</b><span>"+E(c.titulo)+"</span></button>").join("")||'<div class="verify" style="padding:8px 10px">Nenhuma tarefa ainda.</div>';$("lconv").querySelectorAll("[data-c]").forEach(b=>b.onclick=()=>{conv=b.dataset.c;salvar();fechaGaveta();carregar(true)});if(j.novidades?.length)api("lidas");$("pNov").classList.add("oculta")}catch(e){}}
function fechaGaveta(){$("gaveta").classList.add("oculta")}
$("bMenu").onclick=abreGaveta;$("gaveta").onclick=e=>{if(e.target===$("gaveta"))fechaGaveta()};
document.querySelectorAll(".nav [data-p]").forEach(b=>b.onclick=()=>{fechaGaveta();pagina(b.dataset.p)});
$("bVoltar").onclick=()=>mostra("tChat");
async function pagina(p){
  mostra("tPag");const C=$("pCorpo");C.innerHTML='<p class="intro">Carregando…</p>';
  try{
  if(p==="conectores"){$("pTit").textContent="Conectores";const j=await api("conectores");
    C.innerHTML='<p class="intro">Ligue suas contas para o agente ler e-mails, ver a agenda e trabalhar com seus arquivos. O acesso fica guardado criptografado no servidor, nunca no celular. Enviar ou criar qualquer coisa sempre pede o seu SIM.</p>'+(j.conectores.map(c=>'<div class="it"><div class="t">'+E(c.nome)+'</div><div class="s'+(c.ligado?" ok":"")+'">'+(c.ligado?"● Ligado":"Desligado")+'</div><div class="bts"><button class="bt'+(c.ligado?"":" p")+'" data-p="'+c.p+'" data-l="'+(c.ligado?1:0)+'">'+(c.ligado?"Desligar":"Ligar")+"</button></div></div>").join("")||'<div class="notice">Os conectores ainda estão sendo preparados.</div>');
    C.querySelectorAll("button[data-p]").forEach(b=>b.onclick=async()=>{if(b.dataset.l==="1"){await api("desconectar",{p:b.dataset.p});return pagina("conectores")}const r=await api("conectar",{p:b.dataset.p});window.open(r.url,"_blank");aviso("Autorize na página que abriu e volte aqui.");let n=0;const ve=async()=>{const k=await api("conectores");if(k.conectores.find(c=>c.p===b.dataset.p)?.ligado){aviso("Conectado!");return pagina("conectores")}if(++n<60)setTimeout(ve,3000)};setTimeout(ve,4000)})}
  if(p==="agendadas"){$("pTit").textContent="Tarefas agendadas";const j=await api("agendadas");
    C.innerHTML='<p class="intro">Peça no chat, por exemplo: “todo dia às 8h resuma meus e-mails”. O agente faz sozinho na hora marcada, mesmo com o app fechado.</p>'+(j.tarefas.map(t=>'<div class="it"><div class="t">'+E(t.pedido)+'</div><div class="s">Próxima: '+E(t.quandoTexto)+(t.repetir!=="nao"?" · repete: "+E(t.repetir.replace("_"," ")):"")+'</div><div class="bts"><button class="bt" data-i="'+t.id+'">Cancelar</button></div></div>').join("")||'<div class="notice">Nenhuma tarefa agendada.</div>');
    C.querySelectorAll("button[data-i]").forEach(b=>b.onclick=async()=>{await api("agendada_cancelar",{id:b.dataset.i});pagina("agendadas")})}
  if(p==="memoria"){$("pTit").textContent="Memória";const j=await api("memorias");
    C.innerHTML='<p class="intro">O que o agente guardou para usar nas próximas tarefas. Peça “lembre que…” no chat para adicionar.</p>'+(j.memorias.map(m=>'<div class="it"><div class="t">'+E(m.titulo)+'</div><div class="s">'+E(m.conteudo.slice(0,500))+'</div><div class="bts"><button class="bt" data-i="'+m.id+'">Apagar</button></div></div>').join("")||'<div class="notice">Nada guardado ainda.</div>');
    C.querySelectorAll("button[data-i]").forEach(b=>b.onclick=async()=>{await api("memoria_apagar",{id:b.dataset.i});pagina("memoria")})}
  if(p==="conta"){$("pTit").textContent="Conta e aparência";const j=await api("entrar");const q=j.quota||{};const t=temaAtual();
    C.innerHTML='<div class="it"><div class="t">Plano: '+E(j.plano==="teste"?"Teste grátis":j.plano)+'</div><div class="s">'+(j.email?E(j.email)+"\\n":"")+(q.total?"Uso de IA no período: "+(q.percent??0)+"%"+(q.resetsAt?" · renova em "+E(q.resetsAt):""):"")+"</div></div>"+
    '<div class="it"><div class="t">Aparência</div><div class="bts">'+[["claro","Claro"],["escuro","Escuro"],["auto","Automático"]].map(([v,n])=>'<button class="bt'+(t===v?" p":"")+'" data-t="'+v+'">'+n+"</button>").join("")+"</div></div>"+
    '<div class="it"><div class="t">Usar com o computador</div><div class="s">Para o agente controlar programas e arquivos do seu PC, instale a Central no computador e conecte este app pelo QR code (tela inicial do app). A versão com computador na nuvem vem em breve.</div></div>'+
    '<div class="bts"><button class="bt" id="bSair">Sair desta conta</button></div>';$("bSair").onclick=sair;C.querySelectorAll("[data-t]").forEach(b=>b.onclick=()=>{tema(b.dataset.t);pagina("conta")})}
  }catch(e){if(e.login)return sair();C.innerHTML='<div class="err-note">'+E(e.message)+"</div>"}
}
function sair(){S={};conv=null;salvar();clearTimeout(timer);mostra("tLogin")}
async function novidades(){if(!S.cred||document.hidden)return;try{const j=await api("conversas");if(j.novidades?.length){$("pNov").classList.remove("oculta");const n=j.novidades[0];if(n.t>(S.vistoNov||0)){S.vistoNov=n.t;salvar();aviso(n.texto)}}}catch{}}
setInterval(novidades,30000);
function abrirChat(){mostra("tChat");carregar(true);novidades()}
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&S.cred){carregar(false);novidades()}});
if(S.cred)entrar(S.cred);else mostra("tLogin");
</script></body></html>`;
}
