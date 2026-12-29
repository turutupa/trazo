// node bydate.mjs <browser> <address>: opens the real page, headless, and prints what test_bydate.py checks about what
// stands by the dates (Settings → Look → By the date): every day's heading in every style with every choice, at a
// middle size and narrow with the largest text; the days loaded later; a choice made in Settings; and the row in Settings
// in every style at three widths. Nothing but node and the browser is needed (the same way tests/page.mjs drives the page).
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "candlewick-bydate-"));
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
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.CANDLEWICK_PAGE_SECONDS || 280));
const CHOICES = { modern: ["moon", "count", "words", "none"], terminal: ["moon", "count", "words", "size", "none"], almanac: ["moon", "sun", "count", "words", "none"], upland: ["birds", "moon", "count", "words", "none"], loom: ["rings", "moon", "count", "words", "none"] };
const out = { heads: {}, later: null, picked: null, settings: {} };
let failed = null;
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map(), errors = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) asked.get(m.id)(m); else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
  let id = 0, script = null, n = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  const size = (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  // the page in this style, with this stored for "By the date" (undefined: nothing stored) and this text
  async function open(style, bydate, text = {}) {
    const prefs = { "diary.style": style, "diary.theme": "light", "diary.text": JSON.stringify(text), "diary.bydate": bydate === undefined ? "" : bydate };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prefs) });
    if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
    script = (await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.clear(); ${Object.entries(prefs).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("")} window.__cwStart = Date.now() - 6000;` })).identifier;
    const at = `p${++n}`;
    await send("Page.navigate", { url: `${address}/?${at}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run((a) => location.search === `?${a}` && !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content"), at).catch(() => false)) break; }
    await wait(400);
  }
  // every heading on the page: where it stands, how tall it is, where its date stands, and what is shown beside it
  const heads = () => run(() => [...document.querySelectorAll("#days .day h2")].map((h) => {
    const r = h.getBoundingClientRect(), t = h.querySelector("time").getBoundingClientRect(), b = h.querySelector(":scope > .bd"), y = (v) => Math.round((v + scrollY) * 10) / 10;
    const seen = (el) => { const s = getComputedStyle(el), q = el.getBoundingClientRect(); return s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0" && q.width > 0 && q.height > 0; };
    const signs = b ? [...b.children].filter(seen) : [], marks = [...h.querySelectorAll(":scope > .moon, :scope > .ubirds, :scope > .lm-fig")].filter(seen);
    const over = signs.some((k) => { const q = k.getBoundingClientRect(); return q.right > r.right + 1 || q.left < r.left - 1 || (q.left < t.right - 1 && q.right > t.left + 1 && q.bottom > t.top && q.top < t.bottom); });
    return { id: h.id, top: y(r.top), height: Math.round(r.height * 10) / 10, date: [y(t.top), Math.round(t.left * 10) / 10, Math.round(t.width * 10) / 10],
      signs: signs.map((k) => k.getAttribute("class")), marks: marks.map((k) => k.getAttribute("class")), text: b ? b.textContent : null, over };
  }));
  // 1. every style with every choice, and with nothing stored, at 760 x 900; and narrow, with the largest text
  for (const [w, h, text, tag] of [[760, 900, {}, "760"], [420, 800, { size: 30, lh: 2.4 }, "420 large"]]) {
    await size(w, h);
    for (const [style, list] of Object.entries(CHOICES)) for (const c of [undefined, ...list]) {
      await open(style, c === undefined ? undefined : JSON.stringify({ [style]: c }), text);
      out.heads[`${style} ${c || "stored nothing"} ${tag}`] = { on: await run(() => document.documentElement.dataset.bydate), heads: await heads() };
    }
  }
  // 2. the days loaded later, when the page is scrolled to its top
  await size(760, 900);
  await open("terminal", JSON.stringify({ terminal: "count" }));
  for (let i = 0; i < 40 && !(await run(() => !!document.querySelector("#d-2024-02-29"))); i++) { await run(() => scrollTo(0, 0)); await wait(250); }
  out.later = await heads();
  // 3. chosen in Settings: the headings change, the days' editors stay, and it is kept
  await open("terminal", undefined);
  out.picked = await run(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ed = document.querySelector("#days .day .cm-editor"), root = document.documentElement.dataset;
    ed.dataset.mark = "kept";
    document.querySelector("#open-settings").click(); await sleep(500); document.querySelector("#tab-look").click(); await sleep(500);
    const seg = [...document.querySelectorAll(".bd-seg")].find((s) => s.offsetParent);
    const got = { before: root.bydate, names: [...seg.querySelectorAll("button")].map((b) => b.textContent) };
    [...seg.querySelectorAll("button")].find((b) => b.textContent === "Day").click(); await sleep(400);
    got.count = { on: root.bydate, why: seg.parentElement.querySelector(".why").textContent, counted: document.querySelectorAll("#days .day h2 > .bd > .bd-ct").length,
      heads: document.querySelectorAll("#days .day h2").length, editor: ed.isConnected && ed.dataset.mark, stored: localStorage.getItem("diary.bydate"),
      picture: document.querySelector("#set-picture .bd")?.textContent || "" };
    got.server = (await (await fetch("/api/prefs")).json())["diary.bydate"];
    [...seg.querySelectorAll("button")].find((b) => b.textContent === "Nothing").click(); await sleep(400);
    got.none = { on: root.bydate, shown: [...document.querySelectorAll("#days .day h2 > .bd")].filter((b) => b.childElementCount).length, editor: ed.isConnected && ed.dataset.mark };
    return got;
  });
  // 4. the row in Settings in every style: what stands before and after it, where, and whether all of it can be read
  await open("terminal", undefined);
  for (const style of Object.keys(CHOICES)) for (const [w, h] of [[420, 900], [760, 900], [1300, 900]]) {
    await size(w, h);
    await open(style, undefined);
    out.settings[`${style} ${w}`] = await run(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.querySelector("#open-settings").click(); await sleep(500); document.querySelector("#tab-look").click(); await sleep(600);
      const shown = (el) => !!el.offsetParent && getComputedStyle(el).visibility !== "hidden";
      const segs = [...document.querySelectorAll(".bd-seg")].filter(shown), seg = segs[0];
      if (!seg) return { segs: 0 };
      // (the rows' names as they stand, top to bottom: a style may put one of its own first)
      const row = seg.parentElement, lbl = row.previousElementSibling, rows = [...row.parentElement.children].filter((e) => e.classList.contains("lbl") && shown(e))
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      const at = rows.indexOf(lbl), pane = document.querySelector("#pane-look"), p = pane.getBoundingClientRect(), pad = parseFloat(getComputedStyle(pane).paddingRight);
      const why = row.querySelector(".why"), parts = [lbl, why, ...seg.querySelectorAll("button")];
      return { segs: segs.length, label: lbl.textContent, before: rows[at - 1]?.textContent ?? null, after: rows[at + 1]?.textContent ?? null,
        left: Math.round(lbl.getBoundingClientRect().left - p.left), room: Math.round(Math.min(p.right - pad - seg.getBoundingClientRect().right, p.right - pad - why.getBoundingClientRect().right)),
        names: [...seg.querySelectorAll("button")].map((b) => [b.textContent, b.scrollWidth <= b.clientWidth]), smallest: Math.min(...parts.map((e) => parseFloat(getComputedStyle(e).fontSize))),
        why: why.textContent, titled: [lbl, row, ...row.querySelectorAll("*")].some((e) => e.hasAttribute("title")) };
    });
  }
  if (errors.length) throw new Error(errors[0]);
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
// (all of it written before node exits: a pipe takes it 64 kB at a time)
process.stdout.write(JSON.stringify(out) + "\n", () => process.exit(0));
