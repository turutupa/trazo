// node picker.mjs <browser>: opens the font picker of src/fonts.js in an empty page with a made-up list of fonts, headless,
// and prints what it shows and what its keys do (test_fonts.py starts this). picker.mjs <browser> <picture.png> also draws it.
import { spawn } from "child_process";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
const [exe, picture] = process.argv.slice(2), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), wait = (ms) => new Promise((r) => setTimeout(r, ms));
// "Gone" names are not on this PC: the page finds that out and leaves them out
const FONTS = [["Alto Serif", false], ["Beta Mono", true], ["Beta Sans", false], ["Gone Mono", true], ["Monaco Text", false], ["Zed Mono", true]].map(([name, mono]) => ({ name, mono, weights: [400] }));
let fonts = FONTS;
const files = { "/fonts.js": ["src/fonts.js", "text/javascript"], "/style.css": ["static/style.css", "text/css"] };
const page = `<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body style="padding:20px"><div id="host"><button id="b" style="width:380px;height:38px">Your own</button></div></body></html>`;
const server = http.createServer((q, r) => {
  if (q.url === "/api/fonts") { r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ fonts })); }
  const f = files[q.url]; r.setHeader("content-type", f ? f[1] : "text/html"); r.end(f ? fs.readFileSync(path.join(root, f[0])) : page);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "candlewick-picker-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--password-store=basic", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"],
  { stdio: "ignore", detached: process.platform !== "win32" });
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
browser.on("error", stop);
setTimeout(() => stop("the page did not answer in time"), 60000);
const out = {};
let failed = null;
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"), ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map();
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); asked.get(m.id)?.(m); };
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  const show = async (current, mono = false) => {
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?${Math.random()}` }); await wait(400);
    await run(async (current, mono, names) => {
      // every made-up name but the "Gone" ones is a font here, drawn with one the browser has
      for (const n of names) if (!n.startsWith("Gone")) { const f = new FontFace(n, 'local("DejaVu Sans"), local("Arial"), local("Liberation Sans")'); await f.load(); document.fonts.add(f); }
      const m = await import("/fonts.js"); window.picked = null;
      m.openFontPicker({ host: document.querySelector("#host"), anchor: document.querySelector("#b"), current, mono, onPick: (n) => { window.picked = n; } });
    }, current, mono, fonts.map((f) => f.name));
    await wait(300);
  };
  const seen = () => run(() => [...document.querySelectorAll(".font-list > :is(.font-head, .font-row)")].sort((a, b) => a.offsetTop - b.offsetTop).map((n) => (n.matches(".font-head") ? `# ${n.textContent}` : `${n.classList.contains("on") ? "> " : ""}${n.querySelector(".nm").textContent}`)));
  const key = (k) => run((k) => { document.querySelector(".font-in").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }, k);
  const type = (t) => run((t) => { const i = document.querySelector(".font-in"); i.value = t; i.dispatchEvent(new Event("input")); }, t);
  const lit = async () => (await seen()).find((s) => s.startsWith("> "))?.slice(2) || null;

  await show("Beta Sans"); out.all = await seen();
  out.counts = await run(() => [...document.querySelectorAll(".font-row")].sort((a, b) => a.offsetTop - b.offsetTop).map((n) => `${n.getAttribute("aria-posinset")}/${n.getAttribute("aria-setsize")} ${n.getAttribute("aria-description")}`));
  if (picture) await fs.promises.writeFile(picture, Buffer.from((await send("Page.captureScreenshot", { clip: { x: 0, y: 0, width: 430, height: 460, scale: 2 } })).data, "base64"));
  await show(""); out.down = [];
  for (let i = 0; i < 6; i++) { await key("ArrowDown"); out.down.push(await lit()); }
  out.up = [];
  for (let i = 0; i < 5; i++) { await key("ArrowUp"); out.up.push(await lit()); }
  await key("PageDown"); out.end = await lit(); await key("PageUp"); out.start = await lit();
  await type("mon"); out.search = await seen();
  await type("alto"); out.one = await seen();
  await type("nothing here"); out.none = await seen();
  await type("bet"); await key("Enter"); await wait(300); out.picked = await run(() => window.picked);
  await show("Beta Mono", true); out.mono = await seen();
  // a group whose only font can't be drawn takes its heading along
  fonts = FONTS.filter((f) => !f.mono || f.name.startsWith("Gone")); await show(""); out.gone = await seen();
  // a long list: the first of a group is shown with its heading when the keys go back to it
  fonts = [...Array(30)].flatMap((_, i) => [{ name: `Aa ${10 + i}`, mono: false, weights: [400] }, { name: `Mm ${10 + i}`, mono: true, weights: [400] }]); await show("Aa 25");
  out.long = await lit();
  for (let i = 0; i < 15; i++) await key("ArrowUp");
  out.longTop = [await lit(), await run(() => { const l = document.querySelector(".font-list"), h = [...l.querySelectorAll(".font-head")].at(-1); return h?.textContent === "Regular" && h.offsetTop >= l.scrollTop; })];
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
server.close();
await stop(failed);
console.log(JSON.stringify(out));
process.exit(0);
