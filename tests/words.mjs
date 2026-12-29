// node words.mjs <browser> <address>: opens the real page, headless, and prints what test_words.py checks about Words and
// Size by the dates (Settings → Look → By the date): the numbers of the days on the page and of those loaded later, when
// a number changes while its day is written in, and that nothing moves then. Nothing but node and the browser is needed.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "candlewick-words-"));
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
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.CANDLEWICK_PAGE_SECONDS || 200));
const out = { writing: {} };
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
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Emulation.setDeviceMetricsOverride", { width: 980, height: 712, deviceScaleFactor: 2, mobile: false });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  async function open(style, choice, keys) {
    const prefs = { "diary.style": style, "diary.theme": "light", "diary.keys": keys, "diary.bydate": JSON.stringify({ [style]: choice }) };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prefs) });
    if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
    // (every heading that comes into the page is noted with what it says at that moment)
    script = (await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.clear(); ${Object.entries(prefs).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("")} window.__cwStart = Date.now() - 6000;
      window.__came = {}; new MutationObserver((l) => { for (const m of l) for (const e of m.addedNodes) if (e.classList?.contains("entries")) window.__came[e.dataset.date] = [...e.querySelectorAll("h2 > :is(.bd, .be)")].map((s) => s.textContent).join(""); }).observe(document, { childList: true, subtree: true });` })).identifier;
    const at = `w${++n}`;
    await send("Page.navigate", { url: `${address}/?${at}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run((a) => location.search === `?${a}` && !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content"), at).catch(() => false)) break; }
    await wait(400);
  }
  const all = () => run(() => Object.fromEntries([...document.querySelectorAll("#days .entries")].map((e) => [e.dataset.date, [...e.querySelectorAll("h2 > :is(.bd, .be)")].map((s) => s.textContent).join("")])));
  // today: what its date says, what the footer says, and where its heading, its date and its first line stand
  const now = () => run(() => {
    const d = document.querySelector("#days > .entries:last-of-type"), h = d.querySelector("h2"), at = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.height].map((v) => Math.round(v * 100) / 100); };
    // (edge: in the Terminal, how far the line this span draws ends from the frame's corner piece, 12px wide)
    return { says: [...d.querySelectorAll("h2 > :is(.bd, .be)")].map((s) => s.textContent).join(""), edge: Math.round(h.getBoundingClientRect().right - 12 - h.querySelector(".bd").getBoundingClientRect().right), foot: document.querySelector("#status").textContent, at: [at(h), at(h.querySelector("time")), at(d.querySelector(".cm-line"))] };
  });
  const press = async (key, code, vk, text) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk }); };
  const type = async (s) => { const seen = []; for (const c of s) { await press(c, "", c.toUpperCase().charCodeAt(0), c); seen.push((await now()).says); } return [...new Set(seen)]; };
  const enter = () => run(() => document.querySelector("#days > .entries:last-of-type .day:last-of-type .cm-content").focus());

  // 1. the days on the page, then those loaded later, and what was asked of the server for them
  for (const [style, choice] of [["terminal", "words"], ["terminal", "size"], ["terminal", "count"], ["modern", "words"], ["almanac", "words"], ["upland", "words"], ["loom", "words"]]) {
    await open(style, choice, "vim");
    out[`${style} ${choice}`] = { days: await all(), today: await now() };
    if (style !== "terminal") continue;
    for (let i = 0; i < 40 && !(await run(() => !!document.querySelector("#d-2024-03-01"))); i++) { await run(() => scrollTo(0, 0)); await wait(200); }
    Object.assign(out[`${style} ${choice}`], await run(() => ({ came: window.__came, asked: performance.getEntriesByType("resource").map((r) => new URL(r.name).pathname).filter((p) => p.startsWith("/api/day")) })));
  }

  // 2. today, still empty, is written in with vim: nothing while he writes, the number when he leaves insert mode
  for (const [style, choice] of [["terminal", "words"], ["terminal", "size"], ["modern", "words"], ["almanac", "words"], ["upland", "words"], ["loom", "words"]]) {
    await open(style, choice, "vim"); await enter();
    const w = out.writing[`${style} ${choice}`] = { empty: await now() };
    await press("i", "KeyI", 73, "i");
    w.during = await type("three small words");
    // (the look drawn anew meanwhile, as when the evening comes: still the number of before)
    await run(() => dispatchEvent(new StorageEvent("storage", { key: "diary.theme" })));
    w.redrawn = await now();
    await press("Escape", "Escape", 27); await wait(50);
    w.left = await now();
    // and more, then the card is left with the cursor still in insert mode
    await press("a", "KeyA", 65, "a");
    w.again = await type(" more");
    w.before = await now();
    await run(() => document.activeElement.blur()); await wait(50);
    w.away = await now();
    // all of it taken away again: nothing, not a nought
    await enter(); await press("Escape", "Escape", 27);
    await press("d", "KeyD", 68, "d"); await press("d", "KeyD", 68, "d");
    await run(() => document.activeElement.blur()); await wait(50);
    w.none = await now();
    await wait(900);          // (saved: the day's file is gone again)
  }

  // 3. with the usual keys there is no mode to leave: a pause of a few seconds
  await open("terminal", "words", "plain"); await enter();
  const p = out.pause = { during: await type("one two") };
  await wait(1200); p.early = (await now()).says; p.more = await type(" three"); await wait(1200); p.still = await now();
  await wait(2600); p.after = await now();
  // a further entry of the day counts with the first; left empty it goes, and nothing changes
  await run(() => document.querySelector(".new-entry").click()); await wait(300);
  await type("four"); await run(() => document.activeElement.blur()); await wait(100);
  p.entries = await run(() => document.querySelectorAll("#days > .entries:last-of-type .day").length); p.both = await now();
  await wait(900);
  await open("terminal", "words", "plain"); p.opened = await now();

  // 4. Settings: a saved "count" is Day; and the picture's own lines counted
  await open("terminal", "count", "vim");
  out.settings = await run(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector("#open-settings").click(); await sleep(400); document.querySelector("#tab-look").click(); await sleep(400);
    const seg = [...document.querySelectorAll(".bd-seg")].find((s) => s.offsetParent), row = seg.parentElement, got = { on: [...seg.querySelectorAll('[aria-checked="true"]')].map((b) => b.textContent).join(), picked: {} };
    const rows = () => [...document.querySelectorAll("#pane-look .lbl, #set-picture")].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().top * 10) / 10);
    // (each by itself: turned on, and off again)
    const flip = async (name) => { [...seg.querySelectorAll("button")].find((b) => b.textContent === name).click(); await sleep(150); };
    const seen = () => ({ why: row.querySelector(".why").textContent, rows: rows(), picture: document.querySelector("#set-picture .bd").textContent });
    await flip("Day"); got.picked[""] = seen();
    for (const name of [...seg.querySelectorAll("button")].map((b) => b.textContent)) { await flip(name); got.picked[name] = seen(); await flip(name); }
    return got;
  });
  if (errors.length) throw new Error(errors[0]);
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
process.stdout.write(JSON.stringify(out) + "\n", () => process.exit(0));
