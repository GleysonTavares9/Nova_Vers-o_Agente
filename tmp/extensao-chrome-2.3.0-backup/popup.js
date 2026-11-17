const statusLine = document.getElementById("status");
const statusDot = document.getElementById("statusDot");
const tabRow = document.getElementById("tabRow");
const tabStatusText = document.getElementById("tabStatusText");
const tabAction = document.getElementById("tabAction");

const btnNewTask = document.getElementById("btnNewTask");
const btnSettings = document.getElementById("btnSettings");
const btnSecurity = document.getElementById("btnSecurity");
const btnTutorial = document.getElementById("btnTutorial");
const btnFeedback = document.getElementById("btnFeedback");

const modal = document.getElementById("modal");
const modalTitle = document.getElementById("modalTitle");
const modalBody = document.getElementById("modalBody");
const modalClose = document.getElementById("modalClose");

function openModal(title, contentHtml) {
  modalTitle.textContent = title;
  modalBody.innerHTML = contentHtml;
  modal.classList.remove("hidden");
}

modalClose.addEventListener("click", () => {
  modal.classList.add("hidden");
});

// Ações do Menu de Acesso Rápido
btnNewTask.addEventListener("click", () => {
  chrome.tabs.create({ url: "http://127.0.0.1:4178/" }, (newTab) => {
    if (chrome.runtime.lastError) {
      chrome.tabs.create({ url: "http://127.0.0.1:4173/" });
    }
  });
  window.close();
});

btnSettings.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

btnSecurity.addEventListener("click", () => {
  openModal(
    "Diretrizes de Segurança",
    `<p>A <b>Central de Agentes</b> foi projetada com foco total em privacidade, segurança e controle humano:</p>
     <ul>
       <li><b>Indicação Visual Ativa:</b> Sempre que o agente estiver operando nesta aba, uma borda verde pulsante e um selo no topo informarão claramente a execução.</li>
       <li><b>Intervenção Imediata:</b> Você pode assumir o controle do mouse e do teclado a qualquer momento. Um clique seu pausa a ação do agente instantaneamente.</li>
       <li><b>Privacidade de Credenciais:</b> Senhas e dados sensíveis de pagamento nunca são gravados nem transmitidos para serviços externos.</li>
       <li><b>Controle de Abas:</b> O agente só executa tarefas nas abas autorizadas por você.</li>
     </ul>`
  );
});

btnTutorial.addEventListener("click", () => {
  openModal(
    "Tutorial: Como Usar",
    `<p>Use a automação de navegador para acelerar tarefas do seu dia a dia:</p>
     <ul>
       <li><b>Passo 1:</b> Clique no botão <b>Criar nova tarefa</b> ou abra a Central no seu computador.</li>
       <li><b>Passo 2:</b> Dê uma instrução clara para o robô (exemplo: <i>"Abra o portal de notícias X e resuma as 3 principais matérias de hoje"</i>).</li>
       <li><b>Passo 3:</b> O robô abrirá o Chrome, navegará pelos links, lerá o conteúdo e entregará a resposta pronta na sua Central.</li>
       <li><b>Passo 4:</b> Para tarefas com login, faça o login normalmente na sua sessão; o robô usará sua sessão ativa sem pedir sua senha.</li>
     </ul>`
  );
});

btnFeedback.addEventListener("click", () => {
  openModal(
    "Suporte & Feedback",
    `<p>Dúvidas, sugestões ou suporte técnico?</p>
     <p>Nossa equipe de engenharia está pronta para ajudar você:</p>
     <ul>
       <li><b>E-mail:</b> suporte@stockline.com.br</li>
       <li><b>WhatsApp de Suporte:</b> +55 (31) 98620-2852</li>
       <li><b>Versão do App:</b> 4.1.0 (Edição Completa)</li>
     </ul>`
  );
});

// Leitura do status do Gateway / Motor
async function refresh() {
  try {
    const status = await chrome.runtime.sendMessage({ type: "getStatus" });
    if (status?.ok === false) {
      statusLine.textContent = status.error ?? "Erro de conexão";
      statusDot.className = "dot off";
      return;
    }
    if (status.state === "on" || status.paired) {
      statusLine.textContent = "Conectado ao PC";
      statusDot.className = "dot";
    } else if (status.state === "connecting") {
      statusLine.textContent = "Conectando…";
      statusDot.className = "dot warn";
    } else {
      statusLine.textContent = "Aguardando Central";
      statusDot.className = "dot off";
    }

    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id !== undefined) {
      const access = await chrome.runtime.sendMessage({ type: "getTabAccess", tabId: tab.id });
      if (access?.eligible) {
        tabRow.style.display = "flex";
        tabStatusText.textContent = access.accessible ? "Agente ativo nesta aba" : "Agente pausado nesta aba";
        tabAction.textContent = access.accessible ? "Pausar" : "Permitir";
        tabAction.dataset.tabId = String(tab.id);
        tabAction.dataset.grant = String(!access.accessible);
      }
    }
  } catch {
    statusLine.textContent = "Pronto para usar";
    statusDot.className = "dot";
  }
}

tabAction.addEventListener("click", async () => {
  const tabId = Number(tabAction.dataset.tabId);
  const grant = tabAction.dataset.grant === "true";
  await chrome.runtime.sendMessage({ type: "toggleTabAccess", tabId, grant });
  await refresh();
});

void refresh();
