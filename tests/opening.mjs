// node opening.mjs <browser> <address>: the opening page as the app shows it (test_opening.py starts this). The window is
// unseen until the app says go; prints, for each way it can go, what the opening was doing and how long it stayed after that.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-opening-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
  "--password-store=basic", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
browser.on("error", stop);
setTimeout(() => stop("the page did not answer in time"), 80000);
// what the opening does, taken down in the page itself: when it was told to go, and when it began to leave and was gone
const WATCH = `window.__saw = {}; document.addEventListener("DOMContentLoaded", () => { const el = document.getElementById("opening"), s = window.__saw;
  new MutationObserver(() => { if (el.classList.contains("gone")) s.left ??= performance.now(); if (!el.isConnected) s.over ??= performance.now(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] }); });`;
let failed = null;
const out = {};
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map(), went = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  let id = 0;
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) asked.get(m.id)(m); else if (m.method === "Page.frameRequestedNavigation" || m.method === "Page.frameScheduledNavigation") went.push(m.params.url); };
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  await send("Runtime.enable"); await send("Page.enable");
  const STROKE = `(() => { const el = document.getElementById("opening"); return el && { held: el.classList.contains("held"), at: getComputedStyle(document.getElementById("o-m1")).strokeDashoffset, days: !!document.querySelector(".day.today .cm-content") }; })()`;
  // [how the window opens, before the page: script; after it is up: what the app says]
  for (const [name, script, ms] of [["app", "window.__cwHold = true;", 0], ["late", "window.__cwHold = true;", 1000], ["reload", "window.__cwHold = true;", 600000], ["browser", "", null], ["written=1700", "window.__cwHold = true;", null]]) {
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: script + WATCH });
    went.length = 0;
    await send("Page.navigate", { url: `${address}/?${name}` });
    const saw = out[name] = {};
    if (ms === null) { for (let i = 0; i < 50 && !saw.first; i++) { saw.first = await run(`document.readyState !== "loading" && ${STROKE}`); await wait(20); } }
    else {
      await wait(2500);
      saw.unseen = await run(STROKE); saw.said = [...new Set(went.filter((u) => u.startsWith("trazo:")))];
      saw.go = await run(`(() => { const t = performance.now(); window.__cwGo(${ms}); return t; })()`);
      await wait(250); saw.then = await run(STROKE);
    }
    for (let i = 0; i < 80 && !(await run("window.__saw.over")); i++) await wait(100);
    Object.assign(saw, await run("window.__saw"));
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
  ws.close();
} catch (e) { failed = e.stack || String(e); }
await stop(failed);
console.log(JSON.stringify(out));
process.exit(0);
