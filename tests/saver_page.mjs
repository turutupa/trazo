// What the saver's browser tests share (saver_findings.mjs, saver_browser.mjs): a throwaway copy of the app built with
// esbuild, server.py started on a made-up diary, a headless browser, and a tab driven over the debugging port with keys
// pressed as a person would. Everything made here lives in one temporary folder, taken away at the end (cleanup).
import { spawn } from "child_process";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-saver-"));
const children = [];
export function cleanup() {
  for (const c of children) { try { if (process.platform === "win32") c.kill(); else process.kill(-c.pid, "SIGKILL"); } catch { /* gone */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* a browser still has it */ }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => { cleanup(); process.exit(1); });

// the app as it is in this checkout: static/, server.py and the page bundled from src/
export async function buildApp() {
  const app = path.join(TMP, "app");
  fs.cpSync(path.join(ROOT, "static"), path.join(app, "static"), { recursive: true, filter: (s) => s !== path.join(ROOT, "static", "app.js") });
  for (const name of ["server.py", "ai_engine.py", "catalog.json"]) fs.copyFileSync(path.join(ROOT, name), path.join(app, name));
  const esbuild = (await import(pathToFileURL(path.join(ROOT, "node_modules/esbuild/lib/main.js")).href)).default;
  await esbuild.build({ entryPoints: [path.join(ROOT, "src/app.js")], outfile: path.join(app, "static/app.js"), bundle: true, format: "esm", target: "es2022", logLevel: "silent" });
  return app;
}

export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const dayFile = (diary, d = localToday()) => path.join(diary, d.slice(0, 4), `${d}.md`);
export const readDay = (diary, d) => { try { return fs.readFileSync(dayFile(diary, d), "utf8"); } catch { return null; } };
export const readKept = (diary) => { try { return fs.readFileSync(path.join(diary, "kept.md"), "utf8"); } catch { return null; } };
// a made-up diary: today's words (none: no file) and kept.md
export function makeDiary(dir, today, kept) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  if (today != null) { fs.mkdirSync(path.dirname(dayFile(dir)), { recursive: true }); fs.writeFileSync(dayFile(dir), today); }
  if (kept != null) fs.writeFileSync(path.join(dir, "kept.md"), kept);
  return dir;
}
// as another editor writes a file: a temporary file, then a replace
export function writeOutside(file, text) { fs.writeFileSync(file + ".outside", text); fs.renameSync(file + ".outside", file); }

export const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });

export async function startServer(app, diary, home = path.join(TMP, "home-" + Math.random().toString(36).slice(2))) {
  const port = await freePort();
  const env = { ...process.env, DIARY_DIR: diary, TRAZO_HOME: home, PORT: String(port), HOST: "127.0.0.1", LLM_URL: "http://127.0.0.1:9/v1/chat/completions" };
  const proc = spawn(process.env.PYTHON || "python3", ["-B", "server.py"], { cwd: app, env, stdio: "ignore", detached: process.platform !== "win32" });
  children.push(proc);
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/prefs`)).ok) break; } catch { /* not up yet */ }
    await wait(50);
  }
  return { port, proc, diary, stop: async () => { try { process.kill(-proc.pid, "SIGKILL"); } catch { /* gone */ } await new Promise((r) => (proc.exitCode != null ? r() : proc.once("exit", r))); } };
}

export function findBrowser() {
  if (process.env.TRAZO_BROWSER) return process.env.TRAZO_BROWSER;
  for (const dir of (process.env.PATH || "").split(path.delimiter))
    for (const name of ["google-chrome", "chromium", "chromium-browser", "chrome"]) if (fs.existsSync(path.join(dir, name))) return path.join(dir, name);
  const pw = path.join(os.homedir(), ".cache/ms-playwright");
  if (fs.existsSync(pw)) for (const d of fs.readdirSync(pw).filter((x) => x.startsWith("chromium-")).sort().reverse())
    for (const sub of ["chrome-linux", "chrome-linux64", "chrome-linux-arm64"]) { const exe = path.join(pw, d, sub, "chrome"); if (fs.existsSync(exe)) return exe; }
  return null;
}

// one browser (its own profile: the storage of a page loaded again is still there), and its first tab
export async function startBrowser(exe = findBrowser()) {
  const profile = fs.mkdtempSync(path.join(TMP, "profile-"));
  const proc = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--password-store=basic",
    "--disable-features=BackForwardCache", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"],
  { stdio: "ignore", detached: process.platform !== "win32" });
  children.push(proc);
  let port;
  for (let i = 0; i < 200 && !port; i++) { await wait(50); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  return { proc, port, tab: await tab(target), stop: () => { try { process.kill(-proc.pid, "SIGKILL"); } catch { /* gone */ } } };
}

// what every page gets before its own script: the opening skipped, and names for its editors
const HELPERS = `window.__cwStart = Date.now() - 6000;
  window.viewOf = (c) => c && (c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view);
  window.dayV = () => viewOf(document.querySelector(".day.today .cm-content"));
  window.dayText = () => { const v = dayV(); return v ? v.state.doc.toString() : null; };
  window.keptV = () => viewOf(document.querySelector(".kp-sheet .cm-content"));
  // (the whole page of Notes as it would be saved, and the list that holds line n of it opened, by a click on its row; gives
  // where that line is among the list's own)
  window.keptText = () => document.querySelector(".kp-sheet")?.text?.() ?? null;
  window.listAt = (n) => {
    const L = keptText().split("\\n"), name = (l) => /^# +\\S/.test(l), one = () => document.querySelector(".kp-sheet").dataset.at === "one";
    let h = n - 1; while (h >= 0 && !name(L[h])) h--;
    const called = h < 0 ? "Not in a note" : L[h].slice(2).trim(), k = L.slice(0, h + 1).filter(name).length - 1;
    if (one() && document.querySelector(".kp-head span").textContent !== called) document.querySelector(".kp-head").click();
    if (!one()) { const rows = [...document.querySelectorAll(".kp-row:not(.kp-new)")]; (k < 0 ? rows.at(-1) : rows[k]).click(); }
    return Math.max(1, n - 1 - h);
  };
  window.isOpen = () => !!document.querySelector(".kp-sheet")?.classList.contains("on");
  window.mode = () => document.querySelector("#mode")?.textContent || "";
  window.ready = () => !document.querySelector("#opening") && !!dayV() && !!document.querySelector(".kp-word");
  // the cursor on a line of an editor ("day" or "kept"), at its start or end
  window.cursorTo = (which, n, end) => { if (which === "kept") n = listAt(n); const v = which === "day" ? dayV() : keptV(); const L = v.state.doc.line(Math.min(n, v.state.doc.lines)); v.focus(); v.dispatch({ selection: { anchor: end ? L.to : L.from }, scrollIntoView: true }); return L.text; };
  window.hide = () => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); };
  window.show = () => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); };
  // what the toast says, each time it says it, with today's words at that moment (window.cwToast: a binding to the driver)
  addEventListener("DOMContentLoaded", () => { const t = document.querySelector("#toast"); if (t) new MutationObserver(() => { if (t.classList.contains("now") && window.cwToast) cwToast(JSON.stringify({ text: t.textContent, day: dayText() })); }).observe(t, { childList: true, characterData: true, subtree: true, attributes: true }); });`;

const VK = { Esc: ["Escape", 27], CR: ["Enter", 13, "\r"], BS: ["Backspace", 8], Del: ["Delete", 46], Down: ["ArrowDown", 40], Up: ["ArrowUp", 38],
  Left: ["ArrowLeft", 37], Right: ["ArrowRight", 39], Home: ["Home", 36], End: ["End", 35], Tab: ["Tab", 9] };

export async function tab(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl), asked = new Map(), errors = [], toasts = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  let onToast = null;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) asked.get(m.id)?.(m);
    else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === "Runtime.bindingCalled" && m.params.name === "cwToast") { const t = { ...JSON.parse(m.params.payload), at: Date.now() }; toasts.push(t); onToast?.(t); }
  };
  ws.onclose = () => { for (const f of asked.values()) f({ error: { message: "the browser went away" } }); };
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => {
    const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  // keys as vim writes them: <Esc>, <CR>, <C-z>, <S-Home>, <C-S-K>
  const press = async (keys) => {
    for (const k of keys.match(/<[\w-]+>|[^]/gu)) {
      const [, ctrl, shift, name] = /^<(C-)?(S-)?(\w+)>$/.exec(k) || [, , , k];
      const [key, code, text] = VK[name] || [name, /^[a-z0-9]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : name === " " ? 32 : 0, ctrl ? undefined : name];
      const e = { key, code: /^[a-z]$/i.test(name) ? "Key" + name.toUpperCase() : key, windowsVirtualKeyCode: code, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0), text };
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...e });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
    }
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Runtime.addBinding", { name: "cwToast" });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: HELPERS });
  let modeScript = null;
  const until = async (f, ms = 5000, ...args) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await run(f, ...args).catch(() => false)) return true; await wait(40); } return false; };
  const T = {
    send, run, press, until, errors, toasts, ws,
    set onToast(f) { onToast = f; },
    // the page opened (again) at `address`, in a key mode ("vim near": with the marks shown near the cursor); resolves when
    // it can be written in
    async open(address, mode) {
      const [keys, marks = "never"] = mode.split(" ");
      if (modeScript) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: modeScript });
      const set = { "diary.keys": keys, "diary.marks": marks, "diary.style": "modern", "diary.theme": "light", "diary.motion": "off" };
      modeScript = (await send("Page.addScriptToEvaluateOnNewDocument", { source: `if (location.protocol === "http:") for (const [k, v] of Object.entries(${JSON.stringify(set)})) localStorage.setItem(k, v);` })).identifier;
      await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(set) });
      await send("Page.navigate", { url: `${address}/` });
      const ok = await until(() => window.ready(), 15000);
      if (!ok) throw new Error("the page did not open at " + address);
      await wait(150);
    },
    // the window closed: pagehide, keepalive requests go out, the page is gone
    async close() { await send("Page.navigate", { url: "about:blank" }); await until(() => location.href === "about:blank", 5000); },
    // Notes opened (as the word "Notes" at the foot is clicked) and read
    async lists() {
      if (await run(() => isOpen() && !!keptV())) return true;
      await run(() => document.querySelector(".kp-word").click());
      return until(() => isOpen() && !!keptV(), 6000);
    },
    // vim: back to normal mode (Escape only where it ends a mode)
    async normal() { for (let i = 0; i < 3 && /INSERT|VISUAL|REPLACE/.test(await run(() => mode())); i++) await press("<Esc>"); },
    texts: () => run(() => ({ day: dayText(), kept: keptText() })),
  };
  return T;
}
