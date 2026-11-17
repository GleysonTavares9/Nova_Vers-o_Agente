const statusLine = document.getElementById("status");
const pairedDetails = document.getElementById("pairedDetails");
const accessMode = document.getElementById("accessMode");
const tabAction = document.getElementById("tabAction");
const settings = document.getElementById("settings");
const errorLine = document.getElementById("error");

function unpairedLabel(nativeBootstrap) {
  if (nativeBootstrap?.disabled) {
    return "Conexão automática desligada";
  }
  if (nativeBootstrap?.state === "manual_required") {
    return "Precisa conectar manualmente";
  }
  return "Aguardando a Central de Agentes";
}

async function refresh() {
  const status = await chrome.runtime.sendMessage({ type: "getStatus" });
  if (status?.ok === false) {
    statusLine.textContent = status.error ?? "Não consegui ler o estado do navegador.";
    return;
  }
  pairedDetails.classList.toggle("hidden", !status.paired);
  const custodyBlocked = status.retiredCopilotCustodyBlocked === true;
  if (custodyBlocked || !status.paired) {
    statusLine.textContent = custodyBlocked
      ? "Automação pausada; abra Configurações"
      : unpairedLabel(status.nativeBootstrap);
    tabAction.classList.add("hidden");
    return;
  }
  statusLine.textContent =
    status.state === "on"
      ? "Conectado"
      : status.state === "connecting"
        ? "Conectando…"
        : "Central de Agentes fechada";
  accessMode.textContent = status.accessMode === "selected" ? "Abas escolhidas" : "Todas as abas";
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined) {
    tabAction.classList.add("hidden");
    return;
  }
  const access = await chrome.runtime.sendMessage({ type: "getTabAccess", tabId: tab.id });
  tabAction.classList.toggle("hidden", !access.eligible);
  tabAction.textContent = access.accessible ? "Pausar nesta aba" : "Permitir nesta aba";
  tabAction.dataset.tabId = String(tab.id);
  tabAction.dataset.mode = status.accessMode;
  tabAction.dataset.grant = String(!access.accessible);
}

async function toggleActiveTabAccess() {
  errorLine.classList.add("hidden");
  const result = await chrome.runtime.sendMessage({
    type: "toggleTabAccess",
    tabId: Number(tabAction.dataset.tabId),
    accessMode: tabAction.dataset.mode,
    grant: tabAction.dataset.grant === "true",
  });
  if (!result?.ok) {
    errorLine.textContent = result?.error ?? "Não consegui mudar o acesso da aba.";
    errorLine.classList.remove("hidden");
  }
  await refresh();
}

tabAction.addEventListener("click", () => {
  void toggleActiveTabAccess();
});

settings.addEventListener("click", () => chrome.runtime.openOptionsPage());
void refresh();
