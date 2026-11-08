// Script para gerar o APK do Android e orientar o empacotamento Mobile da Central de Agentes
import fs from "node:fs";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ANDROID_DIR = path.join(DIR, "mobile-android");

console.log("\n=======================================================");
console.log("   CENTRAL DE AGENTES - GERADOR MOBILE / APK");
console.log("=======================================================\n");

console.log("1. MODO PWA INSTANTÂNEO (RECOMENDADO):");
console.log("   • Seu servidor em nuvem já está 100% configurado com PWA (Progressive Web App).");
console.log("   • Qualquer usuário que abrir no celular (Chrome ou Safari) verá a opção:");
console.log("     'Instalar Aplicativo' ou 'Adicionar à Tela de Início'.");
console.log("   • O app abre em TELA CHEIA (standalone), sem barra de navegador e com o ícone oficial.\n");

console.log("2. PROJETO NATIVO ANDROID (APK):");
console.log("   • A pasta 'mobile-android' contém o projeto nativo completo em Java/Android SDK.");
console.log("   • Suporta câmera, upload de anexos, download de relatórios/planilhas e pull-to-refresh.");

let hasJava = false;
try {
  const jv = execSync("java -version", { stdio: "ignore" });
  hasJava = true;
} catch {}

if (hasJava) {
  console.log("\n[OK] Java detectado na máquina! Tentando compilar o APK via Gradle...");
  try {
    const res = spawnSync("cmd.exe", ["/c", "gradlew.bat", "assembleDebug"], { cwd: ANDROID_DIR, stdio: "inherit" });
    if (res.status === 0) {
      console.log("\n[SUCESSO] APK gerado em: mobile-android/app/build/outputs/apk/debug/app-debug.apk");
    }
  } catch (e) {
    console.log("Compilação local pausada: abra 'mobile-android' no Android Studio para gerar com sua assinatura.");
  }
} else {
  console.log("\n[INFO] Java/Android SDK não encontrado no ambiente do Windows local.");
  console.log("       Para compilar o arquivo .apk instalador, você tem 2 opções simples:");
  console.log("       A) Abrir a pasta 'mobile-android' no Android Studio e clicar em 'Build APK'.");
  console.log("       B) Subir o repositório no GitHub: o fluxo '.github/workflows/build-apk.yml'");
  console.log("          já está pronto e gera o APK automaticamente na nuvem para download!");
}

console.log("\nPara colocar o servidor 24h online e liberar o acesso mobile de qualquer lugar:");
console.log("   1. Copie a pasta 'instaladores/nuvem' para sua VPS Linux.");
console.log("   2. Execute: sudo bash instalar.sh seu-dominio.com.br\n");

