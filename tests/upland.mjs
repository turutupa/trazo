// node upland.mjs <browser> <address>: opens the real page in Upland, headless, and prints what test_upland.py checks:
// for every view and window size, where the words end when the page is at its end; the colours of the flying birds and of
// the birds beside the dates in every night and season; and whether Settings → Look → The view fits in its row.
// Nothing but node and the browser is needed (the same way tests/page.mjs drives the page).
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "candlewick-upland-"));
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
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.CANDLEWICK_PAGE_SECONDS || 100));
const VIEWS = ["pines", "moor", "coast", "valley", "tarn"], SIZES = [[420, 800], [760, 900], [980, 712], [1300, 900]];
const out = { ends: {}, birds: {}, settings: {} };
let failed = null;
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map(), errors = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) asked.get(m.id)(m); else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
  let id = 0, script = null;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  const size = (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send("Runtime.enable"); await send("Page.enable");
  // the page in Upland, with this view, light, and no opening scene
  async function open(view, tone = "light") {
    const prefs = { "diary.style": "upland", "diary.theme": tone, "diary.upland": JSON.stringify({ view, night: "northern" }) };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prefs) });
    if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
    script = (await send("Page.addScriptToEvaluateOnNewDocument", { source: `${Object.entries(prefs).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("")} window.__cwStart = Date.now() - 6000;` })).identifier;
    await send("Page.navigate", { url: `${address}/?${view}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run((v) => location.search === `?${v}` && !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content") && !!document.querySelector("#bezel .hills"), view).catch(() => false)) break; }
    await wait(300);
  }
  // At the end of the page: how far the last words stand from the foot of the window, and what is drawn there
  for (const view of VIEWS) {
    await size(...SIZES[0]); await open(view);
    for (const [w, h] of SIZES) {
      await size(w, h); await wait(350);
      out.ends[`${view} ${w}`] = await run(() => {
        scrollTo(0, document.documentElement.scrollHeight);
        const lines = [...document.querySelectorAll("#days .cm-line")], low = Math.max(...lines.map((l) => l.getBoundingClientRect().bottom)), svg = document.querySelector("#bezel .hills");
        return { gap: Math.round(innerHeight - low), walls: document.documentElement.dataset.walls || "", drawn: svg.getAttribute("class"), wide: Math.round(svg.getBoundingClientRect().width) };
      });
    }
  }
  // The flying birds (the gentle motion draws them as .mo-upland-wing in #bezel), and the birds by the dates, in every night and season
  await size(980, 712); await open("valley", "dark");
  for (const tone of ["light", "dark"]) for (const dusk of tone === "dark" ? ["northern", "lastlight", "spruce", "umber"] : ["northern"]) for (const season of ["winter", "spring", "summer", "autumn"]) {
    out.birds[`${tone} ${dusk} ${season}`] = await run((tone, dusk, season) => {
      const root = document.documentElement, css = getComputedStyle(root);
      Object.assign(root.dataset, { tone, dusk, season });
      let wing = document.querySelector("#bezel .mo-upland-wing");
      if (!wing) { document.querySelector("#bezel").insertAdjacentHTML("beforeend", '<svg class="mo-upland-wing" viewBox="0 0 4 4"><path d="M0 0H4V4Z"/></svg>'); wing = document.querySelector("#bezel .mo-upland-wing"); }
      const fill = (el) => getComputedStyle(el).fill, probe = (v) => { const s = document.createElement("i"); s.style.color = `var(${v})`; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; };
      return { flying: fill(wing.querySelector("path")), dates: fill(document.querySelector(".ubirds svg")), f3b: probe("--f3b"), bird: probe("--bird"), sky: probe("--s1"), css: css.getPropertyValue("--mo-bird").trim() };
    }, tone, dusk, season);
  }
  // Settings → Look: the view's row ends inside the pane, and no name is cut
  await open("tarn");
  for (const [w, h] of [[420, 900], [760, 900], [1300, 900]]) {
    await size(w, h); await wait(300);
    out.settings[w] = await run(async () => {
      const dialog = document.querySelector("#settings");
      if (!dialog.open) { document.querySelector("#open-settings").click(); await new Promise((r) => setTimeout(r, 500)); document.querySelector("#tab-look").click(); }
      await new Promise((r) => setTimeout(r, 600));
      const pane = document.querySelector("#pane-look"), row = document.querySelector("#view"), p = pane.getBoundingClientRect(), r = row.getBoundingClientRect(), pad = parseFloat(getComputedStyle(pane).paddingRight);
      return { room: Math.round(p.right - pad - r.right), shown: !row.hidden, names: [...row.querySelectorAll("button")].map((b) => [b.textContent, b.scrollWidth <= b.clientWidth]) };
    });
  }
  if (errors.length) throw new Error(errors[0]);
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(out));
process.exit(0);
