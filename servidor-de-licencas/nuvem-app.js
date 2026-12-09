// Tela da Central na nuvem (/nuvem): chat com o agente, conectores, memória e tarefas agendadas.
// Abre no app Android (botão "Usar sem computador") e em qualquer navegador de celular.
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function paginaNuvem(env) {
  const app = esc(env.APP_NAME || "Central de Agentes");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="theme-color" content="#0F1915"><title>${app}</title><link rel="icon" href="/logo.png">
<style>
:root{--bg:#0F1915;--card:#16241E;--line:#24382F;--ac:#3DDC97;--ac2:#1F8F5F;--tx:#EAF5EF;--mu:#9BB5A8;--er:#FF8A80;--am:#F5C46B}
*{box-sizing:border-box}html,body{margin:0;height:100%;background:var(--bg);color:var(--tx);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
button{font:inherit;color:inherit;cursor:pointer}a{color:var(--ac)}
.tela{position:fixed;inset:0;display:flex;flex-direction:column}.oculta{display:none!important}
header{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line);background:var(--bg)}
header h1{flex:1;font-size:16px;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ic{background:none;border:0;font-size:20px;width:40px;height:40px;border-radius:10px;position:relative}.ic:active{background:var(--card)}
.ponto{position:absolute;top:6px;right:6px;width:9px;height:9px;border-radius:50%;background:var(--ac)}
#msgs{flex:1;overflow-y:auto;padding:14px 12px 8px;display:flex;flex-direction:column;gap:10px;-webkit-overflow-scrolling:touch}
.b{max-width:88%;padding:10px 13px;border-radius:16px;word-wrap:break-word;overflow-wrap:anywhere}
.eu{align-self:flex-end;background:var(--ac2);border-bottom-right-radius:4px;white-space:pre-wrap}
.ag{align-self:flex-start;background:var(--card);border:1px solid var(--line);border-bottom-left-radius:4px}
.ag p{margin:0 0 8px}.ag p:last-child{margin:0}.ag pre{background:#0a120f;padding:10px;border-radius:8px;overflow-x:auto;font-size:13px}.ag code{background:#0a120f;padding:1px 5px;border-radius:5px;font-size:13px}
.ag ul,.ag ol{margin:4px 0 8px;padding-left:20px}.ag h3{font-size:15px;margin:8px 0 4px}.ag table{border-collapse:collapse;font-size:13px;display:block;overflow-x:auto}.ag td,.ag th{border:1px solid var(--line);padding:4px 7px}
.at{align-self:flex-start;color:var(--mu);font-size:13px;padding:0 4px;display:flex;gap:6px;max-width:100%}.at span:last-child{min-width:0;overflow-wrap:anywhere}.at.pen{font-style:italic}
.card{align-self:stretch;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.card b{display:block;margin-bottom:4px}.card .lin{white-space:pre-wrap;color:var(--mu);font-size:14px}
.ver{border-color:#5a4a20}.er{color:var(--er)}
.apr{border-color:var(--ac)}.apr .lin{color:var(--tx);background:#0a120f;border-radius:8px;padding:8px;margin:6px 0 10px;max-height:240px;overflow:auto}
.bts{display:flex;gap:8px}.bt{flex:1;border:0;border-radius:12px;padding:11px;font-weight:700;background:var(--line)}.bt.p{background:var(--ac);color:#06281a}
.arq{align-self:flex-start;display:flex;align-items:center;gap:8px;background:var(--card);border:1px solid var(--ac2);border-radius:12px;padding:9px 12px;text-decoration:none;color:var(--tx)}
#estado{display:flex;align-items:center;gap:10px;padding:6px 14px;color:var(--mu);font-size:13px}
#estado button{margin-left:auto;background:none;border:1px solid var(--line);border-radius:10px;padding:4px 12px;color:var(--mu)}
.gira{width:14px;height:14px;border:2px solid var(--line);border-top-color:var(--ac);border-radius:50%;animation:g 0.9s linear infinite}@keyframes g{to{transform:rotate(360deg)}}
footer{padding:8px 10px calc(8px + env(safe-area-inset-bottom));border-top:1px solid var(--line)}
.niveis{display:flex;gap:6px;margin-bottom:6px}.niveis button{border:1px solid var(--line);background:none;border-radius:20px;padding:3px 11px;font-size:12px;color:var(--mu)}.niveis button.on{border-color:var(--ac);color:var(--ac)}
.linha{display:flex;gap:8px;align-items:flex-end}
textarea{flex:1;resize:none;max-height:140px;min-height:44px;background:var(--card);color:var(--tx);border:1px solid var(--line);border-radius:14px;padding:11px 12px;font:inherit;outline:none}
textarea:focus{border-color:var(--ac2)}#env{width:46px;height:46px;border:0;border-radius:14px;background:var(--ac);color:#06281a;font-size:20px;font-weight:800}
#env:disabled{opacity:.45}
.vazio{margin:auto;text-align:center;color:var(--mu);padding:20px;max-width:340px}.vazio h2{color:var(--tx);font-size:20px;margin:0 0 6px}
.sug{display:flex;flex-direction:column;gap:8px;margin-top:16px}.sug button{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px;text-align:left;color:var(--tx)}
#gaveta{position:fixed;inset:0;background:#0009;z-index:5}#gaveta>div{position:absolute;top:0;bottom:0;left:0;width:min(86vw,340px);background:var(--bg);border-right:1px solid var(--line);display:flex;flex-direction:column;padding:14px 10px}
.mi{display:flex;align-items:center;gap:10px;width:100%;background:none;border:0;border-radius:10px;padding:10px;text-align:left}.mi:active,.mi.on{background:var(--card)}
.mi small{color:var(--mu);margin-left:auto}.sep{height:1px;background:var(--line);margin:8px 0}
#lconv{flex:1;overflow-y:auto}
.pag{flex:1;overflow-y:auto;padding:14px}.it{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin-bottom:10px}
.it .t{font-weight:600}.it .s{color:var(--mu);font-size:13px;white-space:pre-wrap}.it .bts{margin-top:10px}
.login{margin:auto;width:min(92vw,400px);text-align:center;padding:20px}.login img{width:84px;height:84px;border-radius:20px}
.login input{width:100%;background:var(--card);color:var(--tx);border:1px solid var(--line);border-radius:12px;padding:12px;font:inherit;text-align:center;letter-spacing:1px;margin:8px 0}
.login .bt{width:100%;margin-top:8px}.mu{color:var(--mu);font-size:14px}
#aviso{position:fixed;left:50%;bottom:110px;transform:translateX(-50%);background:var(--card);border:1px solid var(--ac2);padding:10px 16px;border-radius:12px;z-index:9;max-width:90vw}
</style></head><body>

<div id="tLogin" class="tela oculta"><div class="login">
  <img src="/logo.png" alt=""><h2>${app}</h2>
  <p class="mu">Seu agente de IA funcionando direto no celular: pesquisa, e-mails, agenda, arquivos e tarefas automáticas — sem precisar do computador ligado.</p>
  <button class="bt p" id="bTeste">Começar teste grátis</button>
  <div class="sep" style="margin:22px 0 14px"></div>
  <p class="mu" style="margin:0">Já tem uma licença?</p>
  <input id="iChave" placeholder="CHAVE DA LICENÇA" autocomplete="off" autocapitalize="characters">
  <button class="bt" id="bChave">Entrar com a licença</button>
  <p class="er" id="loginErro"></p>
</div></div>

<div id="tChat" class="tela oculta">
  <header><button class="ic" id="bMenu" aria-label="Menu">☰<span class="ponto oculta" id="pNov"></span></button><h1 id="titulo">${app}</h1><button class="ic" id="bNova" aria-label="Nova conversa">＋</button></header>
  <div id="msgs"></div>
  <div id="estado" class="oculta"><span class="gira"></span><span id="estTxt">Trabalhando…</span><button id="bParar">Parar</button></div>
  <footer><div class="niveis" id="niveis"><button data-n="rapido">Rápido</button><button data-n="padrao" class="on">Padrão</button><button data-n="avancado">Avançado</button></div>
  <div class="linha"><textarea id="txt" rows="1" placeholder="Peça qualquer coisa…"></textarea><button id="env" aria-label="Enviar">➤</button></div></footer>
</div>

<div id="tPag" class="tela oculta"><header><button class="ic" id="bVoltar" aria-label="Voltar">←</button><h1 id="pTit"></h1></header><div class="pag" id="pCorpo"></div></div>

<div id="gaveta" class="oculta"><div>
  <button class="mi" id="gNova">＋ Nova conversa</button>
  <div class="sep"></div><div id="lconv"></div><div class="sep"></div>
  <button class="mi" data-p="conectores">🔌 Conectores</button>
  <button class="mi" data-p="agendadas">⏰ Tarefas agendadas</button>
  <button class="mi" data-p="memoria">🧠 Memória</button>
  <button class="mi" data-p="conta">👤 Conta</button>
</div></div>
<div id="aviso" class="oculta"></div>

<script>
const $=(i)=>document.getElementById(i), E=(s)=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const TZ=(()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||"America/Sao_Paulo"}catch{return "America/Sao_Paulo"}})();
const ls={g(k){try{return JSON.parse(localStorage.getItem(k))}catch{return null}},s(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
function aparelho(){const m=navigator.userAgent.match(/dev=([0-9a-fA-F-]{16,})/);if(m)return "cel"+m[1].replace(/-/g,"").slice(0,32);let d=ls.g("cda_aparelho");if(!d){d="cel"+[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,"0")).join("");ls.s("cda_aparelho",d)}return d}
let S=ls.g("cda_nuvem")||{}; let conv=S.conv||null, desde=0, estado="", nivel=S.nivel||"padrao", timer=null, pend=null;
async function api(acao,corpo){const r=await fetch("/nuvem/api/"+acao,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+S.cred+":"+aparelho(),"x-tz":TZ},body:JSON.stringify(corpo||{})});const j=await r.json().catch(()=>({error:"Sem resposta do servidor."}));if(r.status===401||r.status===402||r.status===403){if(acao!=="entrar"&&S.cred){aviso(j.error||"Entre de novo.");}if(r.status!==403||acao==="entrar")throw Object.assign(new Error(j.error||"Acesso negado"),{login:true})}if(!r.ok||j.error)throw new Error(j.error||"Erro "+r.status);return j}
function aviso(t){const a=$("aviso");a.textContent=t;a.classList.remove("oculta");clearTimeout(aviso.t);aviso.t=setTimeout(()=>a.classList.add("oculta"),3500)}
function mostra(id){for(const t of ["tLogin","tChat","tPag"])$(t).classList.toggle("oculta",t!==id)}
function salvar(){ls.s("cda_nuvem",{...S,conv,nivel})}

// ---------- entrar
async function entrar(cred){S.cred=cred;$("loginErro").textContent="";try{const j=await api("entrar");S.plano=j.plano;S.email=j.email;S.quota=j.quota;salvar();abrirChat()}catch(e){S.cred=null;salvar();mostra("tLogin");$("loginErro").textContent=e.message}}
$("bTeste").onclick=()=>entrar("trial");
$("bChave").onclick=()=>{const k=$("iChave").value.trim().toUpperCase().replace(/[^A-Z0-9-]/g,"");if(k.length<6){$("loginErro").textContent="Digite a chave da licença.";return}entrar(k)};

// ---------- markdown simples
function md(t){
  const blocos=[];t=String(t||"").replace(/\`\`\`[a-z]*\\n?([\\s\\S]*?)\`\`\`/g,(_,c)=>{blocos.push("<pre>"+E(c)+"</pre>");return "\\u0000"+(blocos.length-1)+"\\u0000"});
  const inl=(s)=>E(s).replace(/\`([^\`]+)\`/g,"<code>$1</code>").replace(/\\*\\*([^*]+)\\*\\*/g,"<b>$1</b>").replace(/\\[([^\\]]+)\\]\\((https?:[^)\\s]+)\\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/(^|[\\s(])(https?:\\/\\/[^\\s<)]+)/g,'$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out=[];let lista=null,tab=null;
  const fecha=()=>{if(lista){out.push("</"+lista+">");lista=null}if(tab){out.push("<table>"+tab.join("")+"</table>");tab=null}};
  for(const l of t.split("\\n")){
    if(/^\\u0000\\d+\\u0000$/.test(l.trim())){fecha();out.push(blocos[+l.trim().slice(1,-1)]);continue}
    if(/^\\s*\\|.*\\|\\s*$/.test(l)){if(/^\\s*\\|[\\s:|-]+\\|\\s*$/.test(l))continue;if(lista){out.push("</"+lista+">");lista=null}tab=tab||[];tab.push("<tr>"+l.trim().slice(1,-1).split("|").map(c=>"<td>"+inl(c.trim())+"</td>").join("")+"</tr>");continue}
    let m;
    if((m=l.match(/^\\s*[-*•]\\s+(.*)/))){if(lista!=="ul"){fecha();out.push("<ul>");lista="ul"}out.push("<li>"+inl(m[1])+"</li>");continue}
    if((m=l.match(/^\\s*\\d+[.)]\\s+(.*)/))){if(lista!=="ol"){fecha();out.push("<ol>");lista="ol"}out.push("<li>"+inl(m[1])+"</li>");continue}
    fecha();
    if((m=l.match(/^#{1,4}\\s+(.*)/))){out.push("<h3>"+inl(m[1])+"</h3>");continue}
    if(l.trim())out.push("<p>"+inl(l)+"</p>");
  }fecha();return out.join("");
}

// ---------- chat
const ICONE={pesquisa:"🔎",ler:"📄",mem:"🧠",arq:"📎",email:"✉️",agenda:"📅",git:"🐙",padrao:"⚙️"};
function iconeDe(t){t=t.toLowerCase();return t.includes("pesquis")?ICONE.pesquisa:t.includes("lendo")?ICONE.ler:t.includes("mem")?ICONE.mem:t.includes("cria")&&t.includes(".")?ICONE.arq:t.includes("mail")?ICONE.email:(t.includes("agenda")||t.includes("calend")||t.includes("compromisso"))?ICONE.agenda:(t.includes("issue")||t.includes("reposit")||t.includes("actions"))?ICONE.git:ICONE.padrao}
function addEvento(e){
  const M=$("msgs");$("vazio")?.remove();let el;
  if(e.tipo==="usuario"){el=document.createElement("div");el.className="b eu";el.textContent=e.texto}
  else if(e.tipo==="resposta"){el=document.createElement("div");el.className="b ag";el.innerHTML=md(e.texto)}
  else if(e.tipo==="plano"){el=document.createElement("div");el.className="card";el.innerHTML="<b>📋 Plano</b><div class=lin>"+E(e.texto)+"</div>"}
  else if(e.tipo==="verificacao"){el=document.createElement("div");el.className="card ver";el.innerHTML="<b>🔍 Verificação</b><div class=lin>"+E(e.texto)+"</div>"}
  else if(e.tipo==="aprovacao"){el=document.createElement("div");el.className="card apr";el.dataset.n=e.n;el.innerHTML="<b>✋ Preciso da sua aprovação</b><div class=lin>"+E(e.texto)+"</div><div class=bts><button class='bt' data-s=0>Não</button><button class='bt p' data-s=1>Sim, pode fazer</button></div>";el.querySelectorAll("button").forEach(b=>b.onclick=()=>aprovar(b.dataset.s==="1",el))}
  else if(e.tipo==="arquivo"){el=document.createElement("a");el.className="arq";el.href=e.link;el.target="_blank";el.innerHTML="📎 <span>"+E(e.texto)+"</span>"}
  else if(e.tipo==="erro"){el=document.createElement("div");el.className="card";el.innerHTML="<span class=er>⚠️ "+E(e.texto)+"</span>"}
  else {el=document.createElement("div");el.className="at"+(e.tipo==="pensamento"?" pen":"");el.innerHTML="<span>"+(e.tipo==="ferramenta"?iconeDe(e.texto):e.tipo==="pensamento"?"💭":"·")+"</span><span>"+E(e.tipo==="pensamento"?e.texto.slice(0,400):e.texto)+"</span>"}
  M.appendChild(el);
}
function telaVazia(){$("msgs").innerHTML='<div class="vazio" id="vazio"><h2>O que vamos fazer?</h2><div>Eu planejo, executo e confiro antes de entregar.</div><div class="sug">'+["Resuma meus e-mails não lidos de hoje","Pesquise o preço do diesel em BH esta semana e faça uma tabela","Todo dia às 8h me mande um resumo da minha agenda","Crie uma planilha de controle de gastos do mês"].map(s=>"<button>"+E(s)+"</button>").join("")+"</div></div>";$("msgs").querySelectorAll(".sug button").forEach(b=>b.onclick=()=>{$("txt").value=b.textContent;$("txt").focus()})}
const ATIVO=["planejando","executando","verificando"];
function mostraEstado(est){estado=est;const ativo=ATIVO.includes(est);$("estado").classList.toggle("oculta",!ativo&&est!=="aguardando");$("estTxt").textContent={planejando:"Planejando…",executando:"Trabalhando…",verificando:"Conferindo o resultado…",aguardando:"Esperando sua aprovação"}[est]||"";$("estado").querySelector(".gira").classList.toggle("oculta",!ativo)}
async function carregar(reset){
  if(!conv){telaVazia();mostraEstado("");return}
  if(reset){desde=0;$("msgs").innerHTML=""}
  try{const j=await api("conversa",{id:conv,desde});if(j.erro){conv=null;salvar();telaVazia();return}
    const fim=$("msgs").scrollHeight-$("msgs").scrollTop-$("msgs").clientHeight<120;
    j.eventos.forEach(addEvento);desde=j.total;$("titulo").textContent=j.titulo||"Conversa";
    document.querySelectorAll(".apr").forEach(el=>{if(j.estado!=="aguardando"||+el.dataset.n!==Math.max(...[...document.querySelectorAll(".apr")].map(x=>+x.dataset.n)))el.querySelector(".bts")?.remove()});
    mostraEstado(j.estado);if(fim||reset||j.eventos.length)$("msgs").scrollTop=$("msgs").scrollHeight;
  }catch(e){if(e.login)return sair();}
  agenda();
}
function agenda(){clearTimeout(timer);timer=setTimeout(()=>{if(!document.hidden)carregar(false);else agenda()},ATIVO.includes(estado)?1200:6000)}
async function enviar(){
  const t=$("txt").value.trim();if(!t)return;$("env").disabled=true;
  try{const j=await api("enviar",{texto:t,conversa:conv,nivel});$("txt").value="";ajusta();if(j.conversa!==conv){conv=j.conversa;salvar();await carregar(true)}else carregar(false);mostraEstado("planejando")}
  catch(e){aviso(e.message)}finally{$("env").disabled=false}
}
async function aprovar(sim,el){el.querySelector(".bts")?.remove();try{await api("aprovar",{conversa:conv,sim});mostraEstado("executando");carregar(false)}catch(e){aviso(e.message)}}
$("env").onclick=enviar;$("txt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey&&!/Android|iPhone/.test(navigator.userAgent)){e.preventDefault();enviar()}});
function ajusta(){const t=$("txt");t.style.height="auto";t.style.height=Math.min(140,t.scrollHeight)+"px"}$("txt").addEventListener("input",ajusta);
$("bParar").onclick=async()=>{try{await api("parar",{conversa:conv});aviso("Parando…")}catch(e){aviso(e.message)}};
$("niveis").querySelectorAll("button").forEach(b=>{b.classList.toggle("on",b.dataset.n===nivel);b.onclick=()=>{nivel=b.dataset.n;salvar();$("niveis").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b))}});
$("bNova").onclick=$("gNova").onclick=()=>{conv=null;salvar();fechaGaveta();$("titulo").textContent="${app}";carregar(true)};

// ---------- gaveta e páginas
async function abreGaveta(){$("gaveta").classList.remove("oculta");try{const j=await api("conversas");$("lconv").innerHTML=j.conversas.map(c=>'<button class="mi'+(c.id===conv?" on":"")+'" data-c="'+c.id+'">'+(c.estado==="aguardando"?"✋ ":ATIVO.includes(c.estado)?"⏳ ":"")+E(c.titulo)+"</button>").join("")||'<div class="mu" style="padding:10px">Nenhuma conversa ainda.</div>';$("lconv").querySelectorAll("[data-c]").forEach(b=>b.onclick=()=>{conv=b.dataset.c;salvar();fechaGaveta();carregar(true)});if(j.novidades?.length)api("lidas");$("pNov").classList.add("oculta")}catch(e){}}
function fechaGaveta(){$("gaveta").classList.add("oculta")}
$("bMenu").onclick=abreGaveta;$("gaveta").onclick=e=>{if(e.target===$("gaveta"))fechaGaveta()};
document.querySelectorAll("[data-p]").forEach(b=>b.onclick=()=>{fechaGaveta();pagina(b.dataset.p)});
$("bVoltar").onclick=()=>{mostra("tChat");history.replaceState(null,"","/nuvem")};
async function pagina(p){
  mostra("tPag");const C=$("pCorpo");C.innerHTML='<div class="mu">Carregando…</div>';
  try{
  if(p==="conectores"){$("pTit").textContent="Conectores";const j=await api("conectores");
    C.innerHTML='<p class="mu">Ligue suas contas para o agente ler e-mails, ver a agenda e trabalhar com seus arquivos. O acesso fica guardado criptografado no servidor, nunca no celular. Enviar ou criar qualquer coisa sempre pede o seu SIM.</p>'+(j.conectores.map(c=>'<div class="it"><div class="t">'+E(c.nome)+'</div><div class="s">'+(c.ligado?"✅ Ligado":"Desligado")+'</div><div class="bts"><button class="bt'+(c.ligado?"":" p")+'" data-p="'+c.p+'" data-l="'+(c.ligado?1:0)+'">'+(c.ligado?"Desligar":"Ligar")+"</button></div></div>").join("")||'<div class="it"><div class="s">Os conectores ainda estão sendo preparados.</div></div>');
    C.querySelectorAll("button[data-p]").forEach(b=>b.onclick=async()=>{if(b.dataset.l==="1"){await api("desconectar",{p:b.dataset.p});return pagina("conectores")}const r=await api("conectar",{p:b.dataset.p});window.open(r.url,"_blank");aviso("Autorize na página que abriu e volte aqui.");let n=0;const vê=async()=>{const k=await api("conectores");if(k.conectores.find(c=>c.p===b.dataset.p)?.ligado){aviso("Conectado!");return pagina("conectores")}if(++n<60)setTimeout(vê,3000)};setTimeout(vê,4000)})}
  if(p==="agendadas"){$("pTit").textContent="Tarefas agendadas";const j=await api("agendadas");
    C.innerHTML='<p class="mu">Peça no chat, por exemplo: “todo dia às 8h resuma meus e-mails”. O agente faz sozinho na hora marcada, mesmo com o app fechado.</p>'+(j.tarefas.map(t=>'<div class="it"><div class="t">'+E(t.pedido)+'</div><div class="s">Próxima: '+E(t.quandoTexto)+(t.repetir!=="nao"?" · repete: "+E(t.repetir.replace("_"," ")):"")+'</div><div class="bts"><button class="bt" data-i="'+t.id+'">Cancelar</button></div></div>').join("")||'<div class="it"><div class="s">Nenhuma tarefa agendada.</div></div>');
    C.querySelectorAll("button[data-i]").forEach(b=>b.onclick=async()=>{await api("agendada_cancelar",{id:b.dataset.i});pagina("agendadas")})}
  if(p==="memoria"){$("pTit").textContent="Memória";const j=await api("memorias");
    C.innerHTML='<p class="mu">O que o agente guardou para usar nas próximas tarefas. Peça “lembre que…” no chat para adicionar.</p>'+(j.memorias.map(m=>'<div class="it"><div class="t">'+E(m.titulo)+'</div><div class="s">'+E(m.conteudo.slice(0,500))+'</div><div class="bts"><button class="bt" data-i="'+m.id+'">Apagar</button></div></div>').join("")||'<div class="it"><div class="s">Nada guardado ainda.</div></div>');
    C.querySelectorAll("button[data-i]").forEach(b=>b.onclick=async()=>{await api("memoria_apagar",{id:b.dataset.i});pagina("memoria")})}
  if(p==="conta"){$("pTit").textContent="Conta";const j=await api("entrar");const q=j.quota||{};
    C.innerHTML='<div class="it"><div class="t">Plano: '+E(j.plano==="teste"?"Teste grátis":j.plano)+'</div><div class="s">'+(j.email?E(j.email)+"\\n":"")+(q.total?"Uso de IA no período: "+(q.percent??0)+"%"+(q.resetsAt?" · renova em "+E(q.resetsAt):""):"")+'</div></div>'+
    '<div class="it"><div class="t">Usar com o computador</div><div class="s">Para o agente controlar programas e arquivos do seu PC, instale a Central no computador e conecte este app pelo QR code (Voltar → tela inicial do app). A versão com computador na nuvem vem em breve.</div></div>'+
    '<div class="bts"><button class="bt" id="bSair">Sair desta conta</button></div>';$("bSair").onclick=sair}
  }catch(e){if(e.login)return sair();C.innerHTML='<div class="it er">'+E(e.message)+"</div>"}
}
function sair(){S={};conv=null;salvar();clearTimeout(timer);mostra("tLogin")}
async function novidades(){if(!S.cred||document.hidden)return;try{const j=await api("conversas");if(j.novidades?.length){$("pNov").classList.remove("oculta");const n=j.novidades[0];if(n.t>(S.vistoNov||0)){S.vistoNov=n.t;salvar();aviso(n.texto)}}}catch{}}
setInterval(novidades,30000);
function abrirChat(){mostra("tChat");carregar(true);novidades()}
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&S.cred){carregar(false);novidades()}});
if(S.cred)entrar(S.cred);else mostra("tLogin");
</script></body></html>`;
}
