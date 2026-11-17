// Suporte Remoto (acesso autônomo + agente híbrido) — estilo RustDesk/HopToDesk, dentro da Central.
// - Este computador: depois de vinculado a uma equipe (uma única vez, por quem usa o PC), fica disponível para
//   os técnicos da equipe a qualquer hora, sem ninguém precisar passar ID ou senha.
// - Técnico: vê a tela ao vivo, usa mouse e teclado, consulta o sistema, roda comandos e, se não resolver,
//   passa o chamado para o agente, que assume a tela enquanto o técnico assiste (pode pausar e retomar).
// - Segurança: chave longa por computador (só a equipe recebe), HTTPS pelo túnel, bloqueio após tentativas
//   erradas, registro de todos os acessos, aviso verde na tela durante o atendimento e botão de desligar.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn, exec } from "node:child_process";
import dgram from "node:dgram";

const AGENT_RULES = (problema, tentativas, extra) => `[SUPORTE TÉCNICO REMOTO — chamado passado pelo técnico]
Você é o técnico de TI (nível 2) atendendo ESTE computador. Um técnico humano está assistindo a tela ao vivo.
Problema relatado: ${problema || "(não informado)"}
O que o técnico já tentou: ${tentativas || "(nada informado)"}
${extra ? "Instrução adicional do técnico: " + extra + "\n" : ""}Como trabalhar:
1. O técnico está VENDO a tela: trabalhe de forma visível. Quando o pedido for fazer algo na tela (ex.: "abra o CMD", "abra o Painel de Controle", "veja a memória"), faça NA TELA com a ferramenta computer, como uma pessoa: captura → tecla Windows, digite o nome, Enter → captura para conferir. Ex.: abrir o CMD e digitar o comando lá.
2. Para diagnóstico, além da tela você pode coletar fatos com comandos rápidos (Get-Service, Get-Process, Get-PSDrive, ipconfig, Test-NetConnection, Get-Printer, Get-WinEvent). Use comandos curtos que terminam sozinhos.
3. Diga em uma linha o que vai fazer, faça UMA ação por vez e confira o resultado na tela.
4. Não reinicie o computador, não desinstale programas, não apague dados e não mexa em contas ou senhas sem o técnico pedir. Se for preciso, pare e explique por quê.
5. Faça exatamente o que o técnico pediu (não troque por outro diagnóstico). Termine com um RELATÓRIO curto: Causa provável · O que foi feito · Resultado (verificado) · Próximos passos.`;

export function createSupport({ dir, dataDir, cfg, saveConfig, server, appName, version, remote, agent, overlay, bearer = () => "", log = () => {} }) {
  cfg.support ||= {};
  const C = cfg.support;            // C.machine = { team, key, name, enabled } ; C.team = { id, secret, vinculo, name }
  const LOGF = path.join(dataDir, "suporte-acessos.log");
  const fails = new Map();
  const S = { kickUntil: 0, localKey: null, lastTech: 0, lastIp: "", sentUrl: "", sentAt: 0, agentKey: "", agentStart: 0, beat: null, ovTimer: null };
  const isWin = process.platform === "win32";
  const srv = () => String(server() || "").replace(/\/+$/, "");

  // ---------- registro de acessos ----------
  function audit(ip, what) {
    try {
      const line = `${new Date().toISOString()} ${ip} ${what}\n`;
      fs.appendFileSync(LOGF, line);
      const st = fs.statSync(LOGF); if (st.size > 2e6) { const t = fs.readFileSync(LOGF, "utf8"); fs.writeFileSync(LOGF, t.slice(-1e6)); }
    } catch {}
  }
  function recentAccess(n = 30) {
    try { return fs.readFileSync(LOGF, "utf8").trim().split(/\r?\n/).slice(-n).reverse(); } catch { return []; }
  }

  // ---------- tela e entrada: componente nativo de controle do computador que já vem no motor ----------
  // (o mesmo que o agente usa para ver a tela e clicar; é assinado e aceito pelo antivírus do Windows)
  const D = { sdk: null, rt: null, sess: null, name: "", target: null, started: null, img: null, size: null, sizeAt: 0, idle: null, loading: null };
  const MOTOR_NM = path.join(dataDir, "motor", "node_modules");
  async function driver() {
    if (D.sess) { clearTimeout(D.idle); D.idle = setTimeout(closeDriver, 5 * 60000); return D; }
    if (D.loading) return D.loading;
    D.loading = (async () => {
      const { pathToFileURL } = await import("node:url");
      const sdk = await import(pathToFileURL(path.join(MOTOR_NM, "@trycua", "cua-driver", "dist", "index.js")).href);
      const un = sdk.SessionPermissionMode.Unrestricted;
      const authorization = { allowedModes: [un], compatibilityMode: un, unrestrictedAcknowledged: true, maxSessionTtlSeconds: 3600n, maxIdleTtlSeconds: 600n };
      const rt = sdk.CuaDriver.createConfigured({ claudeCodeCompatibility: false, authorization });
      const name = "suporte-" + crypto.randomUUID();
      const sess = sdk.createTrustedSession(rt, { mode: un, ttlSeconds: 3600n, idleTtlSeconds: 600n, publicSession: name });
      await sess.startSession({ session: name });
      Object.assign(D, { sdk, rt, sess, name, target: sdk.ActionTarget.Desktop.new({ displayId: "primary" }), started: Date.now() });
      try {
        const { createRastermill } = await import(pathToFileURL(path.join(MOTOR_NM, "rastermill", "dist", "index.js")).href).catch(async () => await import(pathToFileURL(path.join(MOTOR_NM, "rastermill", "index.js")).href));
        D.img = createRastermill({ execution: "auto", limits: { inputPixels: 40e6, outputPixels: 40e6 }, temp: { rootDir: os.tmpdir(), prefix: "central-suporte-" } });
      } catch (e) { D.img = null; log("Suporte: sem compressor de imagem (" + e.message + "); usando PNG."); }
      clearTimeout(D.idle); D.idle = setTimeout(closeDriver, 5 * 60000);
      return D;
    })();
    try { return await D.loading; } catch (e) { closeDriver(); throw new Error("Controle da tela indisponível: " + e.message); } finally { D.loading = null; }
  }
  async function closeDriver() {
    const { sess, rt, name } = D; Object.assign(D, { sess: null, rt: null, size: null });
    try { await sess?.endSession({ session: name }); } catch {}
    try { sess?.close?.(); } catch {}
    try { await rt?.shutdown(); } catch {}
    try { rt?.uniffiDestroy?.(); } catch {}
  }
  const okRes = (r, tool) => { if (r?.isError) throw new Error((r.text || tool + " falhou").slice(0, 300)); return r; };
  async function screen() {
    const d = await driver();
    if (D.size && Date.now() - D.sizeAt < 5000) return D.size;
    const r = okRes(await d.sess.getScreenSize({}), "tamanho da tela");
    const j = JSON.parse(r.structuredJson || "{}");
    D.size = { w: Number(j.width) || 1920, h: Number(j.height) || 1080 }; D.sizeAt = Date.now();
    return D.size;
  }
  async function frame(w, q) {
    w = Math.max(320, Math.min(3840, Number(w) || 1280)); q = Math.max(15, Math.min(90, Number(q) || 55));
    const d = await driver();
    const r = okRes(await d.sess.getDesktopState({}), "captura");
    const im = (r.images || []).find(x => x.mimeType === "image/png") || (r.images || [])[0];
    if (!im) throw new Error("A captura não trouxe imagem.");
    const png = Buffer.from(String(im.dataBase64 || "").replace(/\s+/g, ""), "base64");
    try { const j = JSON.parse(r.structuredJson || "{}"); if (j.screen_width) { D.size = { w: j.screen_width, h: j.screen_height }; D.sizeAt = Date.now(); } } catch {}
    let cur = "";
    try {
      const cp = JSON.parse((await d.sess.getCursorPosition({ session: D.name })).structuredJson || "{}"); const sz = D.size || await screen();
      if (cp.x != null && sz.w) cur = (Number(cp.x) / sz.w).toFixed(4) + "," + (Number(cp.y) / sz.h).toFixed(4);
    } catch {}
    const hash = crypto.createHash("md5").update(png).digest("hex").slice(0, 16) + "-" + w + "-" + q;
    if (D.img) {
      try { const out = await D.img.encode(png, { format: "jpeg", quality: q, resize: { maxSide: w, enlarge: false } }); return { type: "image/jpeg", data: Buffer.from(out.data), cur, hash }; } catch (e) { log("Suporte: compressão: " + e.message); }
    }
    return { type: "image/png", data: png, cur, hash };
  }
  const MODS = new Set(["ctrl", "shift", "alt", "meta"]);
  async function input(list) {
    const d = await driver(); const sdk = d.sdk;
    for (const c of (Array.isArray(list) ? list : [list]).slice(0, 100)) {
      const t = String(c?.t || "");
      const pt = async () => { const S2 = await screen(); return { x: Math.min(S2.w - 1, Math.max(0, Math.round((Number(c.x) || 0) * S2.w))), y: Math.min(S2.h - 1, Math.max(0, Math.round((Number(c.y) || 0) * S2.h))) }; };
      if (t === "move") { const p = await pt(); okRes(await d.sess.moveCursor({ ...p, target: d.target }), "mover"); }
      else if (t === "click") {
        const p = await pt(); const btn = { left: sdk.ClickButton.Left, right: sdk.ClickButton.Right, middle: sdk.ClickButton.Middle }[c.b] ?? sdk.ClickButton.Left;
        await d.sess.click({ position: sdk.ClickPosition.Coordinates.new(p), deliveryMode: sdk.InputDeliveryMode.Foreground, button: btn, count: Math.min(3, Math.max(1, Number(c.n) || 1)), target: d.target });
      }
      else if (t === "drag") {
        const S2 = await screen(); const P = (x, y) => [Math.round(Math.max(0, Math.min(1, x)) * (S2.w - 1)), Math.round(Math.max(0, Math.min(1, y)) * (S2.h - 1))];
        const [fx, fy] = P(+c.x, +c.y), [tx, ty] = P(+c.x2, +c.y2);
        okRes(await d.sess.drag({ fromX: fx, fromY: fy, toX: tx, toY: ty, target: d.target }), "arrastar");
      }
      else if (t === "wheel") {
        const p = await pt(); const dir = Number(c.d) > 0 ? sdk.ScrollDirection.Up : sdk.ScrollDirection.Down;
        okRes(await d.sess.scroll({ ...p, direction: dir, by: sdk.ScrollBy.Line, amount: BigInt(Math.min(15, Math.max(1, Math.round(Math.abs(Number(c.d) || 120) / 40)))), target: d.target }), "rolar");
      }
      else if (t === "key") {
        const key = String(c.key || "").toLowerCase();
        const mods = (Array.isArray(c.mods) ? c.mods : []).map(String).filter(m => MODS.has(m));
        if (!/^([a-z]|f([1-9]|1[0-2])|enter|tab|escape|space|backspace|delete|insert|home|end|pageup|pagedown|up|down|left|right|capslock|numlock|ctrl|shift|alt|meta)$/.test(key)) continue;
        okRes(await d.sess.pressKey({ key, modifiers: mods, target: d.target }), "tecla");
      }
      else if (t === "text") { const s2 = String(c.s || "").slice(0, 4000); if (s2) okRes(await d.sess.typeText({ text: s2, target: d.target }), "digitar"); }
    }
  }
  function psRun(script, ms = 60000) {
    return new Promise((res) => {
      if (!isWin) return res({ code: -1, out: "Disponível só no Windows." });
      const enc = Buffer.from("$ProgressPreference='SilentlyContinue'\n" + script, "utf16le").toString("base64");
      exec(`powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${enc}`, { windowsHide: true, timeout: ms, maxBuffer: 8 * 1048576 }, (err, out, er) => {
        const errTxt = String(er || "").replace(/#< CLIXML[\s\S]*$/, "").trim();
        let t = String(out || "") + (errTxt ? "\n" + errTxt : "");
        if (err && err.killed) t += "\n[tempo esgotado]";
        res({ code: err ? (err.code ?? 1) : 0, out: t.length > 200000 ? t.slice(0, 200000) + "\n[saída cortada]" : t });
      });
    });
  }
  async function sysInfo() {
    const r = await psRun(`$ErrorActionPreference='SilentlyContinue'
$cs=Get-CimInstance Win32_ComputerSystem; $os=Get-CimInstance Win32_OperatingSystem; $cpu=(Get-CimInstance Win32_Processor | Select-Object -First 1)
$disks=@(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { [ordered]@{ unidade=$_.DeviceID; totalGB=[math]::Round($_.Size/1GB,1); livreGB=[math]::Round($_.FreeSpace/1GB,1) } })
$ips=@(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } | ForEach-Object { $_.InterfaceAlias + ': ' + $_.IPAddress })
$up=(Get-Date) - $os.LastBootUpTime
[ordered]@{ computador=$env:COMPUTERNAME; usuario=$env:USERNAME; dominio=$cs.Domain; fabricante=$cs.Manufacturer; modelo=$cs.Model; sistema=$os.Caption + ' ' + $os.Version; ligadoHa=('{0}d {1}h {2}min' -f $up.Days,$up.Hours,$up.Minutes); processador=$cpu.Name; memoriaGB=[math]::Round($cs.TotalPhysicalMemory/1GB,1); memoriaLivreGB=[math]::Round($os.FreePhysicalMemory/1MB,1); discos=$disks; ips=$ips } | ConvertTo-Json -Depth 4 -Compress`, 40000);
    try { return JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).pop()); } catch { return { erro: r.out.slice(0, 500) || "não consegui ler" }; }
  }

  // ---------- aviso na tela enquanto há técnico conectado ----------
  function touchTech(ip) {
    const first = Date.now() - S.lastTech > 60000;
    S.lastTech = Date.now(); S.lastIp = ip;
    if (first) audit(ip, "conectou");
    overlay(true);
    clearTimeout(S.ovTimer);
    S.ovTimer = setTimeout(() => { overlay(false); audit(ip, "desconectou"); }, 20000);
  }

  // ---------- servidor de vínculo (equipe ↔ computadores) ----------
  async function call(p, body) {
    if (!srv()) throw new Error("Servidor da Central não configurado.");
    const headers = { "content-type": "application/json" }; const bt = bearer(); if (bt) headers.authorization = "Bearer " + bt;
    const r = await fetch(srv() + p, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || ("Servidor respondeu " + r.status));
    return j;
  }
  async function ensureTunnel() {
    let st = remote.status();
    if (st.state === "on" && st.url) return st.url;
    if (!st.hasPassword) remote.setPassword(crypto.randomBytes(24).toString("base64url")); // senha forte só para o túnel (o suporte usa a chave)
    try { st = await remote.start(); } catch (e) { log("Suporte: túnel: " + e.message); }
    return remote.status().url || "";
  }
  // ---------- Acordar computadores (Wake-on-LAN) ----------
  // Cada PC informa as placas de rede (MAC) e o endereço de "todos" da rede local; quando o técnico pede para acordar
  // um PC desligado, os outros PCs ligados da MESMA rede mandam o "pacote mágico" para ele.
  function rede() {
    const macs = new Set(), bc = new Set();
    for (const [nome, lista] of Object.entries(os.networkInterfaces())) {
      if (/loopback|vethernet|virtualbox|vmware|hyper-v|wsl|bluetooth|tailscale|zerotier|vpn/i.test(nome)) continue;
      for (const a of lista || []) {
        if (a.internal || a.family !== "IPv4" || !a.mac || /^(00:){5}00$/.test(a.mac) || a.address.startsWith("169.254.")) continue;
        macs.add(a.mac.toUpperCase());
        const ip = a.address.split(".").map(Number), m = (a.netmask || "255.255.255.0").split(".").map(Number);
        if (ip.length === 4 && m.length === 4) bc.add(ip.map((x, i) => (x | (~m[i] & 255)) & 255).join("."));
      }
    }
    return { macs: [...macs].slice(0, 6), bc: [...bc].slice(0, 6) };
  }
  function pacoteMagico(mac) {
    const hex = String(mac).replace(/[^0-9a-f]/gi, "");
    if (hex.length !== 12) return null;
    const m = Buffer.from(hex, "hex"); const b = Buffer.alloc(102, 0xff);
    for (let i = 0; i < 16; i++) m.copy(b, 6 + i * 6);
    return b;
  }
  function enviarAcordar(macs, bcs) {
    return new Promise((resolve) => {
      const sock = dgram.createSocket("udp4"); let n = 0;
      sock.on("error", () => { try { sock.close(); } catch {} resolve(n); });
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch {}
        const alvos = [...new Set([...(bcs || []), ...rede().bc, "255.255.255.255"])];
        const envios = [];
        for (let r = 0; r < 3; r++) for (const mac of macs || []) { const pk = pacoteMagico(mac); if (!pk) continue; for (const ip of alvos) for (const porta of [9, 7]) envios.push([pk, porta, ip]); }
        let falta = envios.length; if (!falta) { sock.close(); return resolve(0); }
        for (const [pk, porta, ip] of envios) sock.send(pk, porta, ip, (e) => { if (!e) n++; if (--falta === 0) { try { sock.close(); } catch {} resolve(n); } });
      });
    });
  }
  async function verAcordar() {
    const M = C.machine; if (!M?.enabled || S.acordando) return;
    S.acordando = true;
    try {
      const j = await call("/suporte/acordar/pendentes", { team: M.team, machine: cfg.machineId, chave: M.key });
      for (const o of j.ordens || []) {
        const n = await enviarAcordar(o.macs, o.bc);
        audit("local", `sinal para ACORDAR enviado ao computador ${o.nome || ""} (${n} pacotes)`);
      }
    } catch {} finally { S.acordando = false; }
  }
  async function heartbeat(force = false) {
    const M = C.machine; if (!M?.enabled) return;
    try {
      const url = await ensureTunnel();
      if (!url) return;
      const rd = rede(), sigRede = JSON.stringify(rd);
      if (!force && url === S.sentUrl && sigRede === S.sentRede && Date.now() - S.sentAt < 3 * 3600e3) return;
      await call("/suporte/ping", { team: M.team, machine: cfg.machineId, chave: M.key, url, nome: M.name, so: `${os.type()} ${os.release()}`, versao: version, rede: rd });
      S.sentUrl = url; S.sentAt = Date.now(); S.sentRede = sigRede;
    } catch (e) { log("Suporte: aviso ao servidor: " + e.message); }
  }
  function boot() {
    clearInterval(S.beat);
    S.beat = setInterval(() => heartbeat(false), 5 * 60000);
    clearInterval(S.wake); S.wake = setInterval(verAcordar, 90000); S.wake.unref?.();
    if (C.machine?.enabled) setTimeout(() => heartbeat(true), 15000);
  }

  // ---------- ações do painel local ----------
  async function action(b) {
    switch (b.acao) {
      case "ativar": {
        const vinculo = String(b.vinculo || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (vinculo.length < 10) throw new Error("Digite o código de vínculo que o técnico passou.");
        const name = String(b.nome || os.hostname()).slice(0, 60);
        if (!cfg.machineId) { cfg.machineId = crypto.randomBytes(12).toString("hex"); saveConfig(); }
        const url = await ensureTunnel();
        const j = await call("/suporte/registrar", { vinculo, machine: cfg.machineId, nome: name, url, so: `${os.type()} ${os.release()}`, versao: version, rede: rede() });
        C.machine = { team: j.team, teamName: j.teamName || "", key: j.chave, name, enabled: true, since: Date.now() }; saveConfig();
        S.sentUrl = url; S.sentAt = Date.now();
        audit("local", "acesso autônomo ATIVADO para a equipe " + (j.teamName || j.team));
        return status();
      }
      case "desativar": {
        const M = C.machine;
        if (M) { try { await call("/suporte/sair", { team: M.team, machine: cfg.machineId, chave: M.key }); } catch {} }
        C.machine = null; saveConfig(); audit("local", "acesso autônomo DESATIVADO");
        return status();
      }
      case "criar-equipe": {
        const j = await call("/suporte/equipe/nova", { nome: String(b.nome || "Suporte").slice(0, 60) });
        C.team = { id: j.team, secret: j.secret, vinculo: j.vinculo, name: j.nome }; saveConfig();
        return status();
      }
      case "novo-vinculo": {
        const T = C.team; if (!T) throw new Error("Crie a equipe primeiro.");
        const j = await call("/suporte/equipe/vinculo", { team: T.id, secret: T.secret });
        T.vinculo = j.vinculo; saveConfig(); return status();
      }
      case "maquinas": {
        const T = C.team; if (!T) return { maquinas: [] };
        const j = await call("/suporte/maquinas", { team: T.id, secret: T.secret });
        const list = await Promise.all((j.maquinas || []).map(async (m) => {
          let online = false;
          if (m.url) { try { const r = await fetch(m.url + "/suporte-remoto/api/ping", { headers: { "x-suporte-chave": m.chave }, signal: AbortSignal.timeout(6000) }); online = r.ok; } catch {} }
          return { ...m, online };
        }));
        return { maquinas: list, plano: j.plano, limite: j.limite, usados: j.usados };
      }
      case "remover": {
        const T = C.team; if (!T) throw new Error("Sem equipe.");
        await call("/suporte/remover", { team: T.id, secret: T.secret, machine: String(b.machine || "") });
        return { ok: true };
      }
      case "sair-equipe": { C.team = null; saveConfig(); return status(); }
      case "senha-portal": {
        const T = C.team; if (!T) throw new Error("Crie a equipe primeiro.");
        const senha = String(b.senha || "");
        if (senha.length < 8) throw new Error("A senha precisa de pelo menos 8 caracteres.");
        await call("/suporte/equipe/senha", { team: T.id, secret: T.secret, senha });
        T.portal = Date.now(); saveConfig(); return status();
      }
      case "encerrar": {
        // Quem usa o PC encerra o atendimento na hora: derruba o técnico (2 min), para o agente e tira o aviso verde.
        S.kickUntil = Date.now() + 2 * 60000; S.localKey = null; S.lastTech = 0;
        if (S.agentKey) { try { await agent.abort(S.agentKey); } catch {} }
        clearTimeout(S.ovTimer); overlay(false); audit("local", "atendimento ENCERRADO pelo usuário do computador");
        return status();
      }
      case "teste-local": {
        // Chave temporária (10 min) para abrir o console neste próprio computador e conferir o que o técnico vê.
        S.localKey = { k: crypto.randomBytes(24).toString("base64url"), exp: Date.now() + 60 * 60000 };
        return { url: "/suporte-remoto/console#k=" + encodeURIComponent(S.localKey.k) + "&n=" + encodeURIComponent("Teste neste computador") };
      }
      default: throw new Error("ação desconhecida");
    }
  }
  function status() {
    const M = C.machine, T = C.team, st = remote.status();
    return {
      maquina: M ? { ativo: !!M.enabled, equipe: M.teamName || M.team, nome: M.name, desde: M.since, endereco: st.url || "", tunel: st.state, conectadoAgora: Date.now() - S.lastTech < 20000 } : null,
      equipe: T ? { id: T.id, nome: T.name, vinculo: T.vinculo, portal: !!T.portal, site: srv() ? srv() + "/suporte" : "" } : null,
      acessos: recentAccess(20),
      conectadoAgora: Date.now() - S.lastTech < 20000,
      windows: isWin,
    };
  }

  // ---------- rotas do técnico (pelo endereço do túnel, protegidas pela chave) ----------
  const ip = (req) => String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "?");
  function authed(req, res) {
    const who = ip(req); const f = fails.get(who);
    if (f && f.until > Date.now()) { res.writeHead(429, { "content-type": "application/json" }); res.end('{"error":"Muitas tentativas. Aguarde."}'); return false; }
    const M = C.machine; const got = String(req.headers["x-suporte-chave"] || "");
    const local = !!(S.localKey && S.localKey.exp > Date.now() && got && got === S.localKey.k && !req.headers["cf-connecting-ip"]);
    const ok = local || !!(M?.enabled && M.key && got && crypto.timingSafeEqual(crypto.createHash("sha256").update(got).digest(), crypto.createHash("sha256").update(M.key).digest()));
    if (!ok) {
      const remoteReq = !!req.headers["cf-connecting-ip"];
      const n = (f?.n || 0) + (remoteReq ? 1 : 0); if (remoteReq) fails.set(who, { n, until: n >= 8 ? Date.now() + 15 * 60000 : 0 });
      if (n >= 8) audit(who, "bloqueado por tentativas erradas");
      res.writeHead(M?.enabled ? 401 : 403, { "content-type": "application/json" }); res.end(JSON.stringify({ error: M?.enabled ? "Chave inválida." : "O suporte remoto está desligado neste computador." }));
      return false;
    }
    fails.delete(who);
    return true;
  }
  const jsonOut = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
  async function body(req, max = 1048576) {
    let n = 0; const chunks = [];
    for await (const c of req) { n += c.length; if (n > max) throw new Error("grande demais"); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { return {}; }
  }
  function mapSteps(msgs) {
    const out = []; let final = "";
    for (const m of msgs) {
      const parts = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content || "") }];
      if (m.role === "user") continue;
      for (const x of parts) {
        if (m.role === "assistant" && x.type === "text" && x.text?.trim()) { final = x.text.trim(); out.push({ k: "fala", t: x.text.trim().slice(0, 1500) }); }
        if (x.type === "toolCall") {
          const a = x.arguments || x.input || {};
          let t = x.name;
          if (x.name === "computer") t = { screenshot: "📸 Olhou a tela", left_click: `🖱 Clicou (${a.coordinate || ""})`, double_click: `🖱 Clique duplo (${a.coordinate || ""})`, right_click: `🖱 Botão direito (${a.coordinate || ""})`, type: `⌨ Digitou: ${String(a.text || "").slice(0, 80)}`, key: `⌨ Tecla ${a.text || ""}`, scroll: "🖱 Rolou a tela", mouse_move: "🖱 Moveu o mouse" }[a.action] || "🖥 " + (a.action || "tela");
          else if (x.name === "exec") t = "▶ Comando: " + String(a.command || "").slice(0, 160);
          else if (x.name === "write") t = "📝 Escreveu arquivo " + String(a.path || "").slice(-80);
          else if (x.name === "read") t = "📄 Leu arquivo " + String(a.path || "").slice(-80);
          else if (/browser/.test(x.name)) t = "🌐 Navegador: " + (a.action || a.url || "");
          out.push({ k: "acao", t });
        }
        if (m.role === "toolResult" && x.type === "text" && /error|erro/i.test(x.text || "")) out.push({ k: "erro", t: String(x.text).slice(0, 300) });
      }
    }
    return { passos: out.slice(-80), resposta: final };
  }

  async function handle(req, res, u) {
    if (!u.pathname.startsWith("/suporte-remoto/")) return false;
    const p = u.pathname.slice("/suporte-remoto".length);
    if (req.method === "GET" && (p === "/" || p === "/console")) { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" }); res.end(consoleHtml(appName())); return true; }
    if (S.kickUntil > Date.now()) { res.writeHead(403, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "O usuário deste computador encerrou o atendimento." })); return true; }
    if (!authed(req, res)) return true;
    const who = ip(req);
    try {
      if (p === "/api/ping") { return jsonOut(res, 200, { ok: true, nome: C.machine?.name || os.hostname(), versao: version, windows: isWin }), true; }
      touchTech(who);
      if (p === "/api/tela") {
        const img = await frame(u.searchParams.get("w"), u.searchParams.get("q"));
        const hdr = { "cache-control": "no-store", "x-cursor": img.cur || "", "x-quadro": img.hash, "access-control-expose-headers": "x-cursor, x-quadro" };
        if (u.searchParams.get("h") === img.hash) { res.writeHead(204, hdr); res.end(); return true; }   // tela igual: não reenvia (economiza internet)
        res.writeHead(200, { ...hdr, "content-type": img.type, "content-length": img.data.length }); res.end(img.data); return true;
      }
      if (p === "/api/entrada" && req.method === "POST") { await input(await body(req)); return jsonOut(res, 200, { ok: true }), true; }
      if (p === "/api/info") return jsonOut(res, 200, await sysInfo()), true;
      if (p === "/api/terminal" && req.method === "POST") {
        const b = await body(req); const cmd = String(b.cmd || "").slice(0, 20000);
        if (!cmd.trim()) return jsonOut(res, 400, { error: "comando vazio" }), true;
        audit(who, "terminal: " + cmd.replace(/\s+/g, " ").slice(0, 300));
        return jsonOut(res, 200, await psRun(cmd, Math.min(300000, Number(b.timeout) || 60000))), true;
      }
      if (p === "/api/agente" && req.method === "GET") {
        if (!S.agentKey) return jsonOut(res, 200, { sessao: "", rodando: false, passos: [], resposta: "" }), true;
        const [msgs, rodando] = await Promise.all([agent.history(S.agentKey).catch(() => []), agent.running(S.agentKey).catch(() => false)]);
        return jsonOut(res, 200, { sessao: S.agentKey, desde: S.agentStart, rodando, ...mapSteps(msgs) }), true;
      }
      if (p === "/api/agente" && req.method === "POST") {
        const b = await body(req);
        if (b.acao === "parar") { if (S.agentKey) await agent.abort(S.agentKey).catch(() => {}); audit(who, "pausou o agente"); return jsonOut(res, 200, { ok: true }), true; }
        if (b.acao === "continuar" && S.agentKey) {
          const msg = String(b.mensagem || "Continue o atendimento.").slice(0, 4000);
          await agent.send(S.agentKey, AGENT_RULES(S.agentProblem, S.agentTried, msg)); audit(who, "instrução ao agente: " + msg.slice(0, 200));
          return jsonOut(res, 200, { ok: true, sessao: S.agentKey }), true;
        }
        // iniciar
        S.agentKey = "agent:main:dashboard:suporte-" + Date.now().toString(36); S.agentStart = Date.now();
        const problema = String(b.problema || "").slice(0, 4000), tentativas = String(b.tentativas || "").slice(0, 4000);
        S.agentProblem = problema; S.agentTried = tentativas;
        await agent.send(S.agentKey, AGENT_RULES(problema, tentativas, ""));
        audit(who, "passou o chamado para o agente: " + problema.replace(/\s+/g, " ").slice(0, 200));
        return jsonOut(res, 200, { ok: true, sessao: S.agentKey }), true;
      }
      return jsonOut(res, 404, { error: "não encontrado" }), true;
    } catch (e) {
      const msg = /openclaw|desconectado|gateway|tempo esgotado em/i.test(e.message) ? "O agente deste computador está ligando. Tente de novo em alguns segundos." : e.message;
      return jsonOut(res, 500, { error: msg }), true;
    }
  }

  function shutdown() { clearInterval(S.beat); closeDriver(); }
  return { handle, action, status, boot, shutdown, panelHtml: () => panelHtml(appName()) };
}

// =====================================================================================================
// Páginas
// =====================================================================================================
const CSS = `:root{--bg:#0f1915;--bg2:#15231d;--card:#1a2b24;--line:#27403a;--tx:#e7f3ee;--mut:#9cb7ac;--ac:#1F8F5F;--ac2:#3DDC97;--red:#e5484d;--yel:#f5b83d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
button,input,textarea,select{font:inherit;color:inherit}button{cursor:pointer;border:1px solid var(--line);background:var(--card);border-radius:8px;padding:7px 12px}
button.pri{background:var(--ac);border-color:var(--ac);color:#fff;font-weight:600}button.pri:hover{background:#23a56d}button.dan{border-color:#6b2a2c;color:#ffb4b6}
button:disabled{opacity:.5;cursor:default}input,textarea,select{background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:8px 10px;width:100%}
textarea{min-height:70px;resize:vertical}label{display:block;color:var(--mut);font-size:12px;margin:10px 0 4px}.mut{color:var(--mut)}.ok{color:var(--ac2)}.bad{color:#ff8f93}
.pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:99px;background:var(--bg2);border:1px solid var(--line);font-size:12px}
.dot{width:8px;height:8px;border-radius:50%;background:#55615c;display:inline-block}.dot.on{background:var(--ac2);box-shadow:0 0 8px var(--ac2)}`;

function panelHtml(app) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Suporte remoto · ${app.replace(/</g, "")}</title>
<style>${CSS}
main{max-width:980px;margin:0 auto;padding:24px 16px 60px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0 0 6px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px}
@media(max-width:820px){.grid{grid-template-columns:1fr}}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px}.code{font:600 22px/1.2 ui-monospace,Consolas,monospace;letter-spacing:2px;background:var(--bg2);border:1px dashed var(--ac);border-radius:10px;padding:10px 14px;display:inline-block}
table{width:100%;border-collapse:collapse;margin-top:10px}td,th{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left;font-size:13px}th{color:var(--mut);font-weight:500}
.log{max-height:180px;overflow:auto;font:12px ui-monospace,Consolas,monospace;background:var(--bg2);border-radius:8px;padding:8px;margin-top:10px;white-space:pre-wrap}
.msg{margin-top:10px;font-size:13px}</style></head><body><main>
<h1>Suporte remoto</h1><p class="mut">Acesso autônomo para TI: os técnicos da sua equipe entram nos computadores vinculados quando precisarem, sem ninguém passar ID ou senha. Se não resolverem, passam o chamado para o agente, que assume a tela enquanto o técnico assiste.</p>
<div class="grid">
<section class="card" id="cMaq"><h2>Este computador</h2><div id="maq" class="mut">Carregando…</div></section>
<section class="card" id="cEq"><h2>Minha equipe de suporte (técnico)</h2><div id="eq" class="mut">Carregando…</div></section>
</div>
<section class="card" style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><h2 style="margin:0">Computadores da equipe</h2><button id="refresh">Atualizar</button></div><div id="list" class="mut" style="margin-top:8px">—</div></section>
</main>
<script>
const $=id=>document.getElementById(id);const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
async function api(b){const r=await fetch("/api/suporte",{method:b?"POST":"GET",headers:{"x-central":"1","content-type":"application/json"},body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok||j.error)throw new Error(j.error||("erro "+r.status));return j}
let ST=null;
function render(){const s=ST;const m=s.maquina;
 const kick=s.conectadoAgora?'<div class="row" style="margin:0 0 12px"><button class="dan" id="kick" style="width:100%;font-weight:600">⛔ Encerrar atendimento agora</button></div>':"";
 $("maq").innerHTML=kick+(!s.windows?'<p>Disponível no Windows.</p>':m&&m.ativo?\`<p><span class="pill"><i class="dot on"></i>Acesso autônomo LIGADO — a equipe pode entrar neste PC</span></p>
 <p>Equipe: <b>\${esc(m.equipe)}</b><br>Nome: <b>\${esc(m.nome)}</b><br>Conexão: <span class="\${m.tunel==="on"?"ok":"bad"}">\${m.tunel==="on"?"online":"conectando…"}</span>\${m.conectadoAgora?' · <b class="ok">técnico conectado agora</b>':""}</p>
 <div class="row"><button id="tst">Testar: ver o que o técnico vê</button><button class="dan" id="off">Desligar o acesso</button></div><label>Últimos acessos</label><div class="log">\${esc((s.acessos||[]).join("\\n")||"Nenhum acesso ainda.")}</div>\`
 :\`<p><span class="pill"><i class="dot"></i>Acesso autônomo DESLIGADO — nenhum técnico consegue entrar</span></p><p class="mut">Para receber suporte, vincule este computador à equipe. Depois disso, os técnicos dela podem acessar este PC a qualquer hora. Durante o atendimento aparece uma borda verde na tela, e você pode desligar o acesso aqui quando quiser.</p>
 <label>Código de vínculo (o técnico passa)</label><input id="vinc" placeholder="XXXX-XXXX-XXXX" autocomplete="off">
 <label>Nome deste computador</label><input id="nome" placeholder="Ex.: Financeiro - Maria">
 <div class="row"><button class="pri" id="on">Permitir acesso autônomo</button><button id="tst">Testar: ver o que o técnico vê</button></div><div class="msg" id="mMsg"></div>\`);
 const e=s.equipe;
 $("eq").innerHTML=e?\`<p>Equipe <b>\${esc(e.nome)}</b></p><label>Código de vínculo para os computadores</label><div class="code" id="code">\${esc(e.vinculo)}</div>
 <div class="row"><button id="copy">Copiar código</button><button id="newv">Gerar novo código</button></div><p class="mut" style="font-size:12px">Digite este código em cada computador que a equipe vai atender (em Suporte remoto → Este computador). Gerar um novo código não desconecta os computadores já vinculados.</p>
 <label>Acesso pelo site (de qualquer navegador, sem a Central ligada)</label>
 <p style="margin:4px 0">\${e.site?'<a href="'+esc(e.site)+'" target="_blank" style="color:var(--ac2)">'+esc(e.site)+'</a>':""}<br><span class="mut">Código da equipe:</span> <b class="code" style="font-size:15px;padding:2px 8px">\${esc(e.id)}</b></p>
 <label>\${e.portal?"Trocar a senha do site":"Crie a senha para entrar pelo site"}</label><div class="row" style="margin-top:4px"><input id="psw" type="password" placeholder="mínimo 8 caracteres" autocomplete="new-password" style="flex:1;min-width:160px"><button class="pri" id="psave">Salvar senha</button></div><div class="msg" id="pMsg">\${e.portal?'<span class="ok">Senha do site criada.</span>':""}</div>\`
 :\`<p class="mut">Crie a sua equipe para atender computadores. Você recebe um código de vínculo para cadastrar os PCs.</p><label>Nome da equipe</label><input id="tnome" placeholder="Ex.: TI Serquip"><div class="row"><button class="pri" id="mk">Criar equipe</button></div><div class="msg" id="eMsg"></div>\`;
 if($("on"))$("on").onclick=async()=>{const b=$("on");b.disabled=true;$("mMsg").textContent="Vinculando… (abre a conexão segura, pode levar até 1 minuto)";try{ST=await api({acao:"ativar",vinculo:$("vinc").value,nome:$("nome").value});render()}catch(e){$("mMsg").innerHTML='<span class="bad">'+esc(e.message)+'</span>';b.disabled=false}};
 if($("kick"))$("kick").onclick=async()=>{ST=await api({acao:"encerrar"});render()};
 if($("tst"))$("tst").onclick=async()=>{try{const j=await api({acao:"teste-local"});window.open(j.url,"_blank")}catch(e){alert(e.message)}};
 if($("off"))$("off").onclick=async()=>{if(!confirm("Desligar o acesso de suporte remoto deste computador?"))return;ST=await api({acao:"desativar"});render()};
 if($("mk"))$("mk").onclick=async()=>{try{ST=await api({acao:"criar-equipe",nome:$("tnome").value||"Suporte"});render();load()}catch(e){$("eMsg").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}};
 if($("copy"))$("copy").onclick=()=>{navigator.clipboard.writeText($("code").textContent);$("copy").textContent="Copiado"};
 if($("psave"))$("psave").onclick=async()=>{try{ST=await api({acao:"senha-portal",senha:$("psw").value});render();$("pMsg").innerHTML='<span class="ok">Senha salva. Entre pelo site com o código da equipe e essa senha.</span>'}catch(e){$("pMsg").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}};
 if($("newv"))$("newv").onclick=async()=>{if(!confirm("Gerar um novo código de vínculo? O código atual deixa de funcionar para novos computadores."))return;ST=await api({acao:"novo-vinculo"});render()};
}
async function load(){if(!ST?.equipe){$("list").textContent="Crie a equipe para ver os computadores.";return}$("list").textContent="Verificando os computadores…";
 try{const j=await api({acao:"maquinas"});const L=j.maquinas||[];const lim=j.limite&&j.limite<100000?'<p class="mut" style="margin:0 0 6px">'+j.usados+' de '+j.limite+' computadores do plano '+esc(j.plano)+(j.usados>=j.limite?' — <b class="bad">limite atingido</b> (remova um computador ou faça upgrade)':'')+'</p>':"";if(!L.length){$("list").innerHTML='<p class="mut">Nenhum computador vinculado ainda. Passe o código de vínculo para quem usa o PC.</p>';return}
 $("list").innerHTML=lim+'<table><tr><th></th><th>Computador</th><th>Sistema</th><th>Último aviso</th><th></th></tr>'+L.map((m,i)=>\`<tr><td><i class="dot \${m.online?"on":""}"></i></td><td><b>\${esc(m.nome)}</b></td><td class="mut">\${esc(m.so||"")}</td><td class="mut">\${m.last?new Date(m.last).toLocaleString("pt-BR"):"—"}</td><td style="text-align:right;white-space:nowrap"><button class="pri" data-c="\${i}" \${m.online?"":"disabled"}>Conectar</button> <button class="dan" data-r="\${i}">Remover</button></td></tr>\`).join("")+'</table>';
 document.querySelectorAll("[data-c]").forEach(b=>b.onclick=()=>{const m=L[+b.dataset.c];window.open(m.url+"/suporte-remoto/console#k="+encodeURIComponent(m.chave)+"&n="+encodeURIComponent(m.nome),"_blank","noopener")});
 document.querySelectorAll("[data-r]").forEach(b=>b.onclick=async()=>{const m=L[+b.dataset.r];if(!confirm("Remover "+m.nome+" da equipe? A equipe deixa de ver este computador."))return;await api({acao:"remover",machine:m.machine});load()});
 }catch(e){$("list").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}}
$("refresh").onclick=load;
(async()=>{try{ST=await api();render();load()}catch(e){$("maq").textContent=e.message}setInterval(async()=>{try{const s=await api();if(ST?.conectadoAgora!==s.conectadoAgora||ST?.maquina?.conectadoAgora!==s.maquina?.conectadoAgora||ST?.maquina?.tunel!==s.maquina?.tunel){ST=s;if(!document.activeElement||document.activeElement.tagName!=="INPUT")render()}}catch{}},5000)})();
</script></body></html>`;
}

function consoleHtml(app) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Atendimento remoto · ${app.replace(/</g, "")}</title>
<style>${CSS}
html,body{height:100%}body{display:flex;flex-direction:column;overflow:hidden}
header{display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--bg2);border-bottom:1px solid var(--line);flex-wrap:wrap}
header b{font-size:15px}header .sp{flex:1}header button,header select{padding:5px 10px;font-size:13px;width:auto;max-width:190px}
button.tog[aria-pressed=true]{background:var(--ac);border-color:var(--ac);color:#fff}
.wrap{flex:1;display:flex;min-height:0}#scr{flex:1;display:flex;align-items:center;justify-content:center;background:#05080a;min-width:0;position:relative;outline:none}
#scr img{max-width:100%;max-height:calc(100dvh - 64px);display:block;user-select:none;-webkit-user-drag:none}#scr.ctl img{cursor:none}#scr.ctl{box-shadow:inset 0 0 0 3px var(--ac2)}
#ov{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--mut);pointer-events:none;text-align:center;padding:20px}
aside{width:380px;border-left:1px solid var(--line);display:flex;flex-direction:column;background:var(--bg)}@media(max-width:900px){#scr img{max-height:calc(100dvh - 110px)}aside{display:none}aside.show{display:flex;position:fixed;right:0;top:52px;bottom:0;z-index:5;width:min(380px,100%)}}
.tabs{display:flex;border-bottom:1px solid var(--line)}.tabs button{flex:1;border:0;border-radius:0;background:none;padding:10px;color:var(--mut)}.tabs button[aria-selected=true]{color:var(--tx);box-shadow:inset 0 -2px 0 var(--ac2)}
.pane{flex:1;overflow:auto;padding:12px;display:none}.pane.on{display:block}
.steps{margin-top:10px;display:flex;flex-direction:column;gap:6px}.st{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-size:12.5px;white-space:pre-wrap;word-break:break-word}.st.fala{border-color:#2d5a47}.st.erro{border-color:#6b2a2c;color:#ffb4b6}
pre{background:#05080a;border:1px solid var(--line);border-radius:8px;padding:10px;font:12px/1.4 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word;max-height:55vh;overflow:auto}
.kv{width:100%;border-collapse:collapse}.kv td{padding:5px 4px;border-bottom:1px solid var(--line);font-size:13px;vertical-align:top}.kv td:first-child{color:var(--mut);width:38%}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.row button{flex:1}</style></head><body>
<header><i class="dot" id="live"></i><b id="nm">Computador</b><span class="mut" id="fps"></span><span class="sp"></span>
<button class="tog" id="ctl" aria-pressed="false" title="Ligar/desligar o controle de mouse e teclado">🖱 Controlar</button>
<select id="ql" title="Qualidade da imagem"><option value="960,45">Rápida</option><option value="1280,55" selected>Normal</option><option value="1920,70">Nítida</option></select>
<select id="keys" title="Teclas especiais"><option value="">Teclas…</option><option value="91">Tecla Windows</option><option value="18,9">Alt+Tab</option><option value="17,16,27">Ctrl+Shift+Esc (Gerenciador)</option><option value="91,68">Win+D (área de trabalho)</option><option value="91,82">Win+R (Executar)</option><option value="91,69">Win+E (Explorador)</option><option value="91,76">Win+L (bloquear)</option><option value="17,67">Ctrl+C</option><option value="17,86">Ctrl+V</option><option value="18,115">Alt+F4</option></select>
<button id="txt" title="Digitar um texto no computador">Enviar texto</button><button id="fs" title="Tela cheia">⛶</button><button id="side">Painel</button></header>
<div class="wrap"><div id="scr" tabindex="0"><div id="box" style="position:relative;max-width:100%;max-height:100%;display:flex"><img id="img" alt="" style="visibility:hidden"><svg id="cur" width="18" height="26" viewBox="0 0 18 26" style="position:absolute;left:0;top:0;display:none;pointer-events:none;filter:drop-shadow(0 0 2px #000)"><path d="M1 1 L1 21 L6 16 L10 25 L13 24 L9 15 L16 15 Z" fill="#fff" stroke="#000" stroke-width="1.5"/></svg></div><div id="ov">Conectando…</div></div>
<aside id="aside"><div class="tabs"><button aria-selected="true" data-t="ag">Agente</button><button aria-selected="false" data-t="si">Sistema</button><button aria-selected="false" data-t="te">Terminal</button></div>
<div class="pane on" id="p-ag"><div id="agForm"><label>Qual é o problema?</label><textarea id="prob" placeholder="Ex.: a impressora do financeiro não imprime, fica na fila"></textarea><label>O que você já tentou?</label><textarea id="tent" placeholder="Ex.: reiniciei o spooler, removi e adicionei a impressora"></textarea>
<div class="row"><button class="pri" id="agGo">🤖 Passar para o agente</button></div><p class="mut" style="font-size:12px">O agente assume a tela deste computador. Você assiste ao vivo e pode pausar a qualquer momento para retomar o controle.</p></div>
<div id="agRun" hidden><p><span class="pill" id="agSt"><i class="dot on"></i>Agente trabalhando</span></p><div class="row"><button class="dan" id="agStop">⏸ Pausar e retomar o controle</button></div>
<label>Mandar instrução ao agente</label><textarea id="agMsg" placeholder="Ex.: verifique também o driver da impressora"></textarea><div class="row"><button id="agCont">▶ Continuar com esta instrução</button><button id="agNew">Novo chamado</button></div></div>
<div class="steps" id="steps"></div></div>
<div class="pane" id="p-si"><div class="row"><button id="siGo">Atualizar informações</button></div><div id="si" class="mut" style="margin-top:10px">—</div></div>
<div class="pane" id="p-te"><label>Comando PowerShell (roda como o usuário logado)</label><textarea id="cmd" placeholder="Ex.: Get-Service Spooler | Restart-Service -PassThru" style="font-family:ui-monospace,Consolas,monospace"></textarea><div class="row"><button class="pri" id="run">Executar</button></div><pre id="out" hidden></pre></div>
</aside></div>
<script>
const $=id=>document.getElementById(id);const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
let KEY="",NAME="";try{const h=new URLSearchParams(location.hash.slice(1));KEY=h.get("k")||"";NAME=h.get("n")||"";if(KEY){sessionStorage.setItem("sk",KEY);sessionStorage.setItem("sn",NAME);history.replaceState(null,"",location.pathname)}else{KEY=sessionStorage.getItem("sk")||"";NAME=sessionStorage.getItem("sn")||""}}catch{}
if(NAME){$("nm").textContent=NAME;document.title=NAME+" · Atendimento remoto"}
const H=()=>({"x-suporte-chave":KEY,"content-type":"application/json"});
async function api(p,b,m){const r=await fetch("/suporte-remoto/api/"+p,{method:m||(b?"POST":"GET"),headers:H(),body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||("erro "+r.status));return j}
// ---- tela ao vivo ----
const img=$("img"),scr=$("scr"),cur=$("cur");let url0="",frames=0,t0=Date.now(),alive=true,lastH="";
function drawCur(v){if(!v){cur.style.display="none";return}const [x,y]=v.split(",").map(Number);cur.style.display="block";cur.style.left=(x*img.clientWidth)+"px";cur.style.top=(y*img.clientHeight)+"px"}
async function loop(){while(alive){if(document.hidden){await new Promise(r=>setTimeout(r,500));continue}
 const [w,q]=$("ql").value.split(",");try{const r=await fetch("/suporte-remoto/api/tela?w="+w+"&q="+q+"&h="+lastH+"&_="+Date.now(),{headers:H()});
 if(r.status===401||r.status===403||r.status===429){const j=await r.json().catch(()=>({}));$("ov").textContent=(j.error||"Acesso negado.")+" Abra o atendimento de novo pela lista de computadores.";$("live").className="dot";img.style.visibility="hidden";alive=false;break}
 if(r.status===204){drawCur(r.headers.get("x-cursor"));$("live").className="dot on";await new Promise(r=>setTimeout(r,350));continue}
 lastH=r.headers.get("x-quadro")||"";const cv=r.headers.get("x-cursor");
 if(!r.ok)throw new Error("erro "+r.status);const b=await r.blob();const u=URL.createObjectURL(b);await new Promise(ok=>{img.onload=ok;img.onerror=ok;img.src=u});if(url0)URL.revokeObjectURL(url0);url0=u;
 img.style.visibility="visible";drawCur(cv);$("ov").textContent="";$("live").className="dot on";frames++;const dt=(Date.now()-t0)/1000;if(dt>=2){$("fps").textContent=(frames/dt).toFixed(1)+" qps";frames=0;t0=Date.now()}}
 catch(e){$("ov").textContent="Reconectando…";$("live").className="dot";await new Promise(r=>setTimeout(r,1500))}}}
loop();
// ---- controle (mouse e teclado) ----
let CTL=false,Q=[],lastMove=0;
function setCtl(on){CTL=on;$("ctl").setAttribute("aria-pressed",on);scr.classList.toggle("ctl",on);if(on)scr.focus()}
$("ctl").onclick=()=>setCtl(!CTL);
function pos(e){const r=img.getBoundingClientRect();return{x:Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),y:Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))}}
const BTN=["left","middle","right"];
function q(c){Q.push(c)}
setInterval(async()=>{if(!Q.length)return;const b=Q;Q=[];try{await api("entrada",b)}catch{}},50);
let DN=null;
img.addEventListener("mousemove",e=>{if(!CTL||DN)return;const n=Date.now();if(n-lastMove<120)return;lastMove=n;q({t:"move",...pos(e)})});
img.addEventListener("mousedown",e=>{if(!CTL)return;e.preventDefault();scr.focus();DN={...pos(e),b:BTN[e.button]||"left",cx:e.clientX,cy:e.clientY}});
img.addEventListener("mouseup",e=>{if(!CTL||!DN)return;e.preventDefault();const p=pos(e);const moved=Math.hypot(e.clientX-DN.cx,e.clientY-DN.cy)>6;
 if(moved&&DN.b==="left")q({t:"drag",x:DN.x,y:DN.y,x2:p.x,y2:p.y});else q({t:"click",b:DN.b,x:DN.x,y:DN.y,n:Math.min(2,e.detail||1)>1?2:1});DN=null});
img.addEventListener("dblclick",e=>{if(CTL)e.preventDefault()});
img.addEventListener("contextmenu",e=>{if(CTL)e.preventDefault()});
scr.addEventListener("wheel",e=>{if(!CTL)return;e.preventDefault();q({t:"wheel",d:e.deltaY>0?-120:120,...pos(e)})},{passive:false});
const NK={Enter:"enter",NumpadEnter:"enter",Tab:"tab",Escape:"escape",Backspace:"backspace",Delete:"delete",Insert:"insert",Home:"home",End:"end",PageUp:"pageup",PageDown:"pagedown",ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",CapsLock:"capslock",NumLock:"numlock",MetaLeft:"meta",MetaRight:"meta"};
function mods(e){const m=[];if(e.ctrlKey)m.push("ctrl");if(e.altKey)m.push("alt");if(e.shiftKey)m.push("shift");if(e.metaKey&&!/^Meta/.test(e.code))m.push("meta");return m}
scr.addEventListener("keydown",e=>{if(!CTL)return;
 if(/^(Shift|Control|Alt)(Left|Right)$/.test(e.code)){e.preventDefault();return}
 let m;const ms=mods(e);
 if(NK[e.code]){e.preventDefault();q({t:"key",key:NK[e.code],mods:ms.filter(x=>x!=="meta"||!/^Meta/.test(e.code))});return}
 if(m=e.code.match(/^F(\\d{1,2})$/)){e.preventDefault();q({t:"key",key:"f"+m[1],mods:ms});return}
 const hot=ms.filter(x=>x!=="shift");
 if(hot.length&&(m=e.code.match(/^Key([A-Z])$/))){e.preventDefault();q({t:"key",key:m[1].toLowerCase(),mods:ms});return}
 if(e.key.length===1&&!hot.length){e.preventDefault();q({t:"text",s:e.key});return}
 if(e.code==="Space"){e.preventDefault();q({t:"text",s:" "})}
});
scr.addEventListener("keyup",e=>{if(CTL)e.preventDefault()});
const COMBO={"91":["meta",[]],"18,9":["tab",["alt"]],"17,16,27":["escape",["ctrl","shift"]],"91,68":["d",["meta"]],"91,82":["r",["meta"]],"91,69":["e",["meta"]],"91,76":["l",["meta"]],"17,67":["c",["ctrl"]],"17,86":["v",["ctrl"]],"18,115":["f4",["alt"]]};
$("keys").onchange=()=>{const v=$("keys").value;$("keys").value="";const c=COMBO[v];if(!c)return;q({t:"key",key:c[0],mods:c[1]});scr.focus()};
$("txt").onclick=()=>{const s=prompt("Texto para digitar no computador:");if(s)q({t:"text",s})};
$("fs").onclick=()=>{document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen().catch(()=>{})};
$("side").onclick=()=>$("aside").classList.toggle("show");
document.querySelectorAll(".tabs button").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tabs button").forEach(x=>x.setAttribute("aria-selected",x===b));document.querySelectorAll(".pane").forEach(p=>p.classList.toggle("on",p.id==="p-"+b.dataset.t));if(b.dataset.t==="si"&&$("si").textContent==="—")info()});
// ---- agente ----
let agTimer=null;
async function agPoll(){try{const j=await api("agente");const run=!!j.sessao;$("agForm").hidden=run;$("agRun").hidden=!run;
 $("agSt").innerHTML=j.rodando?'<i class="dot on"></i>Agente trabalhando':'<i class="dot"></i>Agente parado';$("agStop").disabled=!j.rodando;
 $("steps").innerHTML=(j.passos||[]).map(s=>'<div class="st '+s.k+'">'+esc(s.t)+'</div>').join("");if(j.rodando)$("steps").lastElementChild?.scrollIntoView({block:"nearest"})}catch{}}
function agStart(){clearInterval(agTimer);agTimer=setInterval(agPoll,2000);agPoll()}
$("agGo").onclick=async()=>{const p=$("prob").value.trim();if(!p){$("prob").focus();return}setCtl(false);$("agGo").disabled=true;try{await api("agente",{acao:"iniciar",problema:p,tentativas:$("tent").value});agStart()}catch(e){alert(e.message)}$("agGo").disabled=false};
$("agStop").onclick=async()=>{await api("agente",{acao:"parar"}).catch(()=>{});setCtl(true);agPoll()};
$("agCont").onclick=async()=>{setCtl(false);await api("agente",{acao:"continuar",mensagem:$("agMsg").value}).catch(e=>alert(e.message));$("agMsg").value="";agPoll()};
$("agNew").onclick=()=>{$("agForm").hidden=false;$("agRun").hidden=true;$("steps").innerHTML="";$("prob").value="";$("tent").value="";clearInterval(agTimer)};
agStart();
// ---- sistema e terminal ----
async function info(){$("si").textContent="Lendo…";try{const j=await api("info");const row=(k,v)=>'<tr><td>'+esc(k)+'</td><td>'+v+'</td></tr>';
 $("si").innerHTML='<table class="kv">'+row("Computador",esc(j.computador))+row("Usuário",esc(j.usuario))+row("Domínio",esc(j.dominio))+row("Modelo",esc((j.fabricante||"")+" "+(j.modelo||"")))+row("Sistema",esc(j.sistema))+row("Ligado há",esc(j.ligadoHa))+row("Processador",esc(j.processador))+row("Memória",esc(j.memoriaLivreGB+" GB livres de "+j.memoriaGB+" GB"))+row("Discos",(j.discos||[]).map(d=>esc(d.unidade+" "+d.livreGB+" GB livres de "+d.totalGB+" GB")).join("<br>"))+row("Rede",(j.ips||[]).map(esc).join("<br>"))+'</table>'+(j.erro?'<p class="bad">'+esc(j.erro)+'</p>':"")}catch(e){$("si").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}}
$("siGo").onclick=info;
$("run").onclick=async()=>{const c=$("cmd").value.trim();if(!c)return;$("run").disabled=true;$("out").hidden=false;$("out").textContent="Executando…";try{const j=await api("terminal",{cmd:c});$("out").textContent=(j.out||"(sem saída)")+"\\n[código "+j.code+"]"}catch(e){$("out").textContent=e.message}$("run").disabled=false};
$("cmd").addEventListener("keydown",e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey))$("run").click()});
api("ping").then(j=>{if(!NAME){$("nm").textContent=j.nome;document.title=j.nome+" · Atendimento remoto"}}).catch(e=>{$("ov").textContent=e.message});
</script></body></html>`;
}
