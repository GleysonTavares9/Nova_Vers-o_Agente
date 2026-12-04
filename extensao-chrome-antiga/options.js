const connectionStatus = document.getElementById("connectionStatus");
const bootstrapStatus = document.getElementById("bootstrapStatus");
const automaticSetup = document.getElementById("automaticSetup");
const accessMode = document.getElementById("accessMode");
const pairingString = document.getElementById("pairingString");
const pair = document.getElementById("pair");
const useLocal = document.getElementById("useLocal");
const disconnect = document.getElementById("disconnect");
const message = document.getElementById("message");
const retiredCustody = document.getElementById("retiredCustody");

async function refresh() {
  const status = await chrome.runtime.sendMessage({ type: "getStatus" });
  const custodyBlocked = status.retiredCopilotCustodyBlocked === true;
  retiredCustody.classList.toggle("hidden", !custodyBlocked);
  connectionStatus.textContent = status.paired
    ? custodyBlocked
      ? "Pareado; automação pausada"
      : status.state === "on"
        ? "Conectado"
        : "Pareado; Central fechada"
    : "Não pareado";
  automaticSetup.checked = !status.nativeBootstrap?.disabled && !custodyBlocked;
  bootstrapStatus.textContent = custodyBlocked
    ? "Retired recovery state requires confirmation"
    : status.nativeBootstrap?.disabled
      ? "Conexão automática desligada"
      : status.nativeBootstrap?.state === "manual_required"
        ? `Manual setup required (${status.nativeBootstrap.failureCode ?? "unsupported topology"})`
        : status.nativeBootstrap?.state === "retrying"
          ? "Aguardando a Central de Agentes"
          : "Conexão automática pronta";
  accessMode.value = status.accessMode === "selected" ? "selected" : "all";
  automaticSetup.disabled = custodyBlocked;
  useLocal.disabled = custodyBlocked;
  accessMode.disabled = !status.paired || custodyBlocked;
  pairingString.disabled = custodyBlocked;
  pair.disabled = custodyBlocked;
  disconnect.disabled = !status.paired && !custodyBlocked;
}

async function showResult(task, success) {
  try {
    const result = await task();
    if (result?.ok === false) {
      throw new Error(result.error ?? "Operation failed.");
    }
    message.textContent = success;
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : String(error);
  }
  await refresh();
}

for (const [element, event, request, success] of [
  [
    automaticSetup,
    "change",
    () => ({ type: "setNativeBootstrapEnabled", enabled: automaticSetup.checked }),
    () => (automaticSetup.checked ? "Automatic setup enabled." : "Automatic setup disabled."),
  ],
  [
    useLocal,
    "click",
    () => ({ type: "setNativeBootstrapEnabled", enabled: true }),
    () => "Procurando a Central de Agentes…",
  ],
  [
    accessMode,
    "change",
    () => ({ type: "setAccessMode", accessMode: accessMode.value }),
    () => "Acesso atualizado.",
  ],
  [
    pair,
    "click",
    () => ({ type: "pair", pairingString: pairingString.value, accessMode: accessMode.value }),
    () => "Pareamento salvo.",
  ],
  [
    disconnect,
    "click",
    () => ({ type: "unpair" }),
    () => "Desconectado. Conexão automática desligada.",
  ],
]) {
  element.addEventListener(event, () => {
    void showResult(() => chrome.runtime.sendMessage(request()), success());
  });
}

void refresh();
