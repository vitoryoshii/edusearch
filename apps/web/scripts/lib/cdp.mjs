/**
 * Utilitário mínimo para dirigir o Chrome headless pelo DevTools Protocol,
 * sem dependências. Usado por smoke.mjs e journey.mjs.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

export async function launch() {
  const chromePath = findChrome();
  if (!chromePath) throw new Error("Chrome não encontrado. Defina CHROME_PATH.");
  const profile = mkdtempSync(join(tmpdir(), "edusearch-cdp-"));
  // Em CI (runners Linux), o sandbox do Chrome é bloqueado pelo AppArmor e /dev/shm é pequeno.
  const ciArgs = process.env.CI ? ["--no-sandbox", "--disable-dev-shm-usage"] : [];
  // Idioma do navegador (controles nativos como input type=time seguem ele, não a página).
  // Ex.: CHROME_LANG=en-US reproduz o CI ("09:00 AM") numa máquina em português.
  if (process.env.CHROME_LANG) ciArgs.push(`--lang=${process.env.CHROME_LANG}`);
  // Porta 0: o próprio Chrome escolhe uma porta livre e a anuncia no stderr ("DevTools listening on
  // ws://…"). Sem porta sorteada não há colisão, e sem sondagem às cegas o limite de tempo só conta
  // até o Chrome ficar pronto. A primeira execução num runner frio pode passar de 15 s.
  const timeoutMs = Number(process.env.CHROME_LAUNCH_TIMEOUT_MS) || 60_000;
  const chrome = spawn(
    chromePath,
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", ...ciArgs, "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const cleanup = async () => {
    if (chrome.exitCode === null && chrome.signalCode === null) {
      chrome.kill();
      await Promise.race([new Promise((r) => chrome.once("exit", r)), sleep(3000)]);
      if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill("SIGKILL");
    }
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  };
  // Diagnóstico: só as últimas linhas do stderr, mostradas apenas se a inicialização falhar.
  let stderrTail = "";
  const browserUrl = await new Promise((resolve, reject) => {
    const fail = (reason) => {
      clearTimeout(timer);
      const tail = stderrTail.trim().split("\n").slice(-15).join("\n");
      reject(new Error(`Não foi possível conectar ao Chrome headless (${chromePath}): ${reason}${tail ? `\n--- stderr do Chrome ---\n${tail}` : ""}`));
    };
    const timer = setTimeout(() => fail(`não ficou pronto em ${timeoutMs} ms`), timeoutMs);
    chrome.once("error", (e) => fail(`falha ao iniciar o processo: ${e.message}`));
    chrome.once("exit", (code, signal) => fail(`o processo encerrou antes de ficar pronto (código ${code}, sinal ${signal})`));
    chrome.stderr.setEncoding("utf8");
    chrome.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-8000);
      const m = stderrTail.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        chrome.removeAllListeners("exit");
        resolve(m[1]);
      }
    });
  }).catch(async (e) => {
    await cleanup();
    throw e;
  });
  // Mantém o pipe drenado (o Chrome bloquearia com o buffer cheio) sem acumular memória.
  chrome.stderr.removeAllListeners("data");
  chrome.stderr.resume();

  let page;
  const { host } = new URL(browserUrl);
  for (let i = 0; i < 50 && !page; i++) {
    try {
      page = (await (await fetch(`http://${host}/json/list`)).json()).find((t) => t.type === "page");
    } catch {}
    if (!page) await sleep(100);
  }
  if (!page) {
    await cleanup();
    throw new Error(`Não foi possível conectar ao Chrome headless: DevTools em ${host} sem aba aberta.`);
  }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("Não foi possível abrir o WebSocket do DevTools.")), { once: true });
  }).catch(async (e) => {
    await cleanup();
    throw e;
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else listeners.forEach((l) => l(m));
  });
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });

  /** Executa JS na página e devolve o valor (lança se a expressão lançar). */
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };

  /** Erros de console, exceções e falhas de carregamento, com a etapa em que ocorreram. */
  const errors = [];
  let step = "";
  listeners.add((m) => {
    if (m.method === "Runtime.exceptionThrown")
      errors.push(`${step}: exceção ${m.params.exceptionDetails.exception?.description?.split("\n")[0] ?? m.params.exceptionDetails.text}`);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      errors.push(`${step}: console.error ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").split("\n")[0].slice(0, 200)}`);
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && !/favicon/.test(m.params.entry.url ?? ""))
      errors.push(`${step}: ${m.params.entry.text} ${m.params.entry.url ?? ""}`);
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");

  async function go(url, wait = 1200) {
    const loaded = new Promise((r) => {
      const l = (m) => m.method === "Page.loadEventFired" && (listeners.delete(l), r());
      listeners.add(l);
    });
    await send("Page.navigate", { url });
    await loaded;
    await sleep(wait);
  }

  async function viewport(width, { dark = false } = {}) {
    const height = width < 600 ? 812 : width < 1000 ? 1024 : 900;
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
  }

  async function screenshot(file, { full = true } = {}) {
    const { cssContentSize } = await send("Page.getLayoutMetrics");
    const params = { format: "png", captureBeyondViewport: full };
    if (full) params.clip = { x: 0, y: 0, width: cssContentSize.width, height: Math.min(cssContentSize.height, 3200), scale: 1 };
    const { data } = await send("Page.captureScreenshot", params);
    writeFileSync(file, Buffer.from(data, "base64"));
  }

  const KEYS = {
    Tab: { code: "Tab", vk: 9 },
    Enter: { code: "Enter", vk: 13, text: "\r" },
    Escape: { code: "Escape", vk: 27 },
    Space: { key: " ", code: "Space", vk: 32, text: " " },
    ArrowDown: { code: "ArrowDown", vk: 40 },
    ArrowUp: { code: "ArrowUp", vk: 38 },
    ArrowRight: { code: "ArrowRight", vk: 39 },
    ArrowLeft: { code: "ArrowLeft", vk: 37 },
    Home: { code: "Home", vk: 36 },
    End: { code: "End", vk: 35 },
    PageUp: { code: "PageUp", vk: 33 },
    PageDown: { code: "PageDown", vk: 34 },
  };

  /** Pressiona uma tecla de verdade (eventos de teclado do navegador, não JS sintético). */
  async function press(name, { shift = false } = {}) {
    const k = KEYS[name];
    const base = { key: k.key ?? name, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: shift ? 8 : 0 };
    await send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...base, ...(k.text ? { text: k.text } : {}) });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await sleep(120);
  }

  async function close() {
    ws.close();
    await cleanup();
  }

  return {
    send,
    evaluate,
    press,
    go,
    viewport,
    screenshot,
    close,
    errors,
    setStep: (s) => (step = s),
    /** Assina eventos do DevTools Protocol (ex.: Fetch.requestPaused). Devolve o cancelamento. */
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
