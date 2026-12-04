const lig = document.getElementById("lig"), st = document.getElementById("st");
function mostrar() {
  chrome.runtime.sendMessage({ tipo: "estado" }, (e) => {
    if (!e) return;
    lig.checked = e.ativo;
    if (!e.ativo) { st.textContent = "Desligado"; st.className = "off"; }
    else if (e.conectado) { st.textContent = "Ligado e conectado à Central"; st.className = "ok"; }
    else { st.textContent = "Ligado — procurando a Central neste computador… (ela precisa estar aberta)"; st.className = "aviso"; }
  });
}
lig.addEventListener("change", async () => { await chrome.storage.local.set({ ligado: lig.checked }); setTimeout(mostrar, 400); setTimeout(mostrar, 2500); });
mostrar(); setInterval(mostrar, 2000);
