// What gentle motion costs at rest, and on each key: node cost.mjs <browser> <address> [style] [tone] [width] [seconds] [dpr] [screen]
// e.g. node tests/cost.mjs "$(which chromium)" http://127.0.0.1:8000 terminal dark 1300 20 2
// It opens the diary (a running one: point it at a test server, never at your own diary) with motion off, then with motion on,
// and while the page sits still for `seconds` measures
//   main: the share of the page's main thread that was busy (Performance.getMetrics: TaskDuration over the wall time),
//   tree: the share of one core the browser used in all (every process of it: /proc/<pid>/stat, Linux only; else null),
// then presses keys that only move the cursor (l and h) and keys that write (a letter and Backspace, in insert mode),
// and gives the main thread's time for each key, in ms, with motion off and on.
// Prints JSON: { off: { main, tree, move, type }, on: { … }, extra: { main, tree, move, type } }, shares in % of one core.
// screen: Terminal's kind of screen (soft, retro, shelter, monitor); "off" is then the soft one with motion on, so that extra is what the kind itself costs.
// A headless browser draws without the graphics chip, so whole-window changes cost far more here than in the app's window. With it, on Linux:
//   BROWSER_ARGS="--enable-gpu --ignore-gpu-blocklist --use-gl=angle --use-angle=vulkan" node tests/cost.mjs …
// Nothing but node and the browser is needed. The settings it opens with are written to that diary's server.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address, style = "terminal", tone = "light", width = "980", seconds = "10", dpr = "2", screen = ""] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), TICK = 100;   // (Linux counts process time in 1/100 s)
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "candlewick-cost-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--password-store=basic",
  ...(process.platform === "linux" ? ["--no-sandbox"] : []), ...(process.env.BROWSER_ARGS || "").split(" ").filter(Boolean), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
setTimeout(() => stop("it took too long"), 1000 * (4 * +seconds + 120));

// CPU time (s) of the browser and every process under it
function treeTime() {
  if (process.platform !== "linux") return null;
  const all = new Map();
  for (const pid of fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try { const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8"), f = s.slice(s.lastIndexOf(")") + 2).split(" "); all.set(+pid, { ppid: +f[1], t: (+f[11] + +f[12]) / TICK }); } catch { /* gone */ }
  }
  const mine = (pid) => { for (let p = pid; p > 1; p = all.get(p)?.ppid ?? 0) if (p === browser.pid) return true; return false; };
  let t = 0; for (const [pid, p] of all) if (mine(pid)) t += p.t; return t;
}

let failed = null, result = {};
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map();
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) asked.get(m.id)(m); };
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f) => (await send("Runtime.evaluate", { expression: `(${f})()`, returnByValue: true })).result.value;
  const VK = { Esc: ["Escape", 27], BS: ["Backspace", 8] };
  const press = async (k) => {
    const [key, code, text] = VK[k] || [k, k.toUpperCase().charCodeAt(0), k];
    await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, windowsVirtualKeyCode: code, code: VK[k] ? key : "Key" + k.toUpperCase(), text });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code, code: VK[k] ? key : "Key" + k.toUpperCase() });
  };
  const busy = async () => (await send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value;
  await send("Runtime.enable"); await send("Page.enable"); await send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => send("Performance.enable"));
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: +width, height: 900, deviceScaleFactor: +dpr, mobile: false });
  let opened = 0;
  async function measure(motion, rest = +seconds) {
    const prefs = { "diary.style": style, "diary.theme": tone, "diary.keys": "vim", "diary.motion": motion || screen ? "on" : "off", ...(screen && { "diary.terminal": JSON.stringify({ screen: motion ? screen : "soft" }) }) };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prefs) });
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const [k, v] of Object.entries(${JSON.stringify(prefs)})) localStorage.setItem(k, v); window.__cwStart = Date.now() - 6000;` });
    await send("Page.navigate", { url: `${address}/?cost${++opened}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run(() => !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content")).catch(() => false)) break; }
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await press("Esc"); await wait(3000);      // (the page settles: fonts, pictures, the first frames of a scene)
    const r = { running: await run(() => window.__cwMotion?.running() ?? null) };
    // at rest
    let b0 = await busy(), c0 = treeTime(), t0 = performance.now();
    await wait(rest * 1000);
    let wall = (performance.now() - t0) / 1000;
    r.main = +((await busy() - b0) / wall * 100).toFixed(2); r.tree = c0 == null ? null : +((treeTime() - c0) / wall * 100).toFixed(2);
    // each key: what the main thread did for it, less what it does at rest in the same time
    const per = async (keys, n = 60) => {
      for (let i = 0; i < 15; i++) for (const k of keys) { await press(k); await wait(60); }      // (first the same keys unmeasured, so that both are measured warm)
      await wait(300);
      const b = await busy(), t = performance.now();
      for (let i = 0; i < n; i++) { for (const k of keys) { await press(k); await wait(60); } }
      await wait(300);
      const spent = (await busy() - b) * 1000, rest = (performance.now() - t) / 1000 * r.main * 10;
      return +((spent - rest) / (n * keys.length)).toFixed(3);
    };
    r.move = await per(["l", "h"]);
    await press("i"); await wait(200); r.type = await per(["a", "BS"]); await press("Esc");
    return r;
  }
  await measure(false, 1);       // (once unmeasured: the first page in a browser pays for compiling the page's code, which would be put on motion off)
  result.off = await measure(false);
  result.on = await measure(true);
  result.extra = Object.fromEntries(["main", "tree", "move", "type"].map((k) => [k, result.on[k] == null ? null : +(result.on[k] - result.off[k]).toFixed(3)]));
  Object.assign(result, { style, tone, ...(screen && { screen }),width: +width, dpr: +dpr, seconds: +seconds });
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(result));
process.exit(0);
