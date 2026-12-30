// node timeline.mjs <browser> < [{address, keys, width, height, steps: [...]}, …]: drives the real page headless, as
// page.mjs does, through a list of steps, and prints what the steps with a name saw, {name: value, missed: [the waits
// that ran out]} a run.
// A step is one of {keys: "gt14 mar 2025<CR>"} (vim's way of writing keys: <C-g>, <Esc>, <CR>, <BS>, <Up>, <Down>, <Right>, <Tab>),
// {js: "an expression"} (its value is kept), {until: "an expression", ms} (waits for it to be true; keeps whether it
// was), {wait: ms}, {hold: "a regular expression"} (the page's requests to addresses that match it wait), {release: true}
// (they go; keeps how many there were), {mouse: "an expression giving [x, y]"} (the pointer comes to rest there), {click: the same}, {wheel: the same, dy} (the wheel turns there), {scroll: "top" | "bottom", until: "an expression"} (as a reader scrolling, a screenful at a time,
// until the expression is true or the page ends), {shot: "a file"} (a picture of the window, PNG). Every fetch the page makes is kept in window.asked (its address).
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const runs = JSON.parse(fs.readFileSync(0, "utf8")), profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-timeline-"));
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
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.TRAZO_PAGE_SECONDS || 540));
const out = [];
let failed = null;
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map(), errors = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  // {hold: "a regular expression"} keeps the page's requests whose address matches it waiting, {release: true} lets them go
  let hold = null, held = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) asked.get(m.id)(m);
    else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === "Fetch.requestPaused") { if (hold?.test(m.params.request.url)) held.push(m.params.requestId); else send("Fetch.continueRequest", { requestId: m.params.requestId }).catch(() => {}); }
  };
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(`${expr}: ${r.exceptionDetails.exception?.description}`); return r.result.value; };
  const VK = { Esc: ["Escape", 27], CR: ["Enter", 13, "\r"], BS: ["Backspace", 8], Down: ["ArrowDown", 40], Up: ["ArrowUp", 38], Right: ["ArrowRight", 39], Left: ["ArrowLeft", 37], Tab: ["Tab", 9], Space: [" ", 32, " "] };
  const press = async (keys) => {
    for (const k of keys.match(/<[\w-]+>|<C-.>|[^]/gu)) {
      const [, ctrl, shift, name] = /^<(C-)?(S-)?(\w+|.)>$/.exec(k) || [, , , k], [key, code, text] = VK[name] || [name, /[a-z0-9]/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0, ctrl ? undefined : name];
      const e = { key, windowsVirtualKeyCode: code, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0), text };
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...e });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
    }
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  // every request the page makes, and the card under the cursor's text, for the steps to look at
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cwStart = Date.now() - 6000; window.asked = [];
    const f = window.fetch; window.fetch = (u, ...a) => { window.asked.push(String(u)); return f(u, ...a); };
    window.viewOf = (el) => { const c = el?.querySelector(".cm-content"); return c && (c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view); };
    window.onDay = () => document.activeElement?.closest?.("section.entries")?.dataset.date || null;
    window.textOf = (d) => [...document.querySelectorAll('section.entries[data-date="' + d + '"] .cm-content')].map((c) => (c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view).state.doc.toString()).join("\\n");
    window.shownDays = () => [...document.querySelectorAll("#days > section.entries")].map((x) => x.dataset.date);
    window.put = (d, end) => { const v = viewOf([...document.querySelectorAll('section.entries[data-date="' + d + '"] .day')].at(end ? -1 : 0)); v.focus(); v.dispatch({ selection: { anchor: end ? v.state.doc.length : 0 } }); return onDay(); };
    window.seamNow = () => { const s = document.querySelector("#days .seam"); return s && { after: s.dataset.after, before: s.dataset.before }; };
    window.watch = () => { window.atKey = null; window.watching = true; return true; };
    addEventListener("keydown", () => { if (window.watching) { window.watching = false; window.atKey = { on: onDay(), seams: document.querySelectorAll("#days .seam").length, shown: shownDays() }; } }, true);` });
  for (const { address, keys, prefs = {}, width = 1300, height = 900, dpr = 1, steps } of runs) {
    const set = { "diary.style": "modern", "diary.theme": "light", ...prefs, "diary.keys": keys };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(set) });
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: false });
    const once = await send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const [k, v] of Object.entries(${JSON.stringify(set)})) localStorage.setItem(k, v);` });
    await send("Page.navigate", { url: `${address}/?${keys}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run(`location.search === "?${keys}" && !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content")`).catch(() => false)) break; }
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: once.identifier });
    await wait(400);
    // what each step with a name saw, and every wait that ran out ("missed")
    const saw = { missed: [] }, keep = (s, v) => { if (s.name) saw[s.name] = v; };
    for (const s of steps) {
      if (s.keys != null) { await press(s.keys); await wait(s.after ?? 60); }
      else if (s.mouse) { const [x, y] = await run(s.mouse); for (const d of [8, 4, 0]) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x - d, y }); await wait(s.after ?? 60); }
      else if (s.click) { const [x, y] = await run(s.click); for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); await wait(s.after ?? 60); }
      else if (s.wheel) { const [x, y] = await run(s.wheel); await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: s.dy || -100 }); await wait(s.after ?? 60); }
      else if (s.hold) { hold = new RegExp(s.hold); await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] }); }
      else if (s.release) { hold = null; const n = held.length; for (const requestId of held.splice(0)) await send("Fetch.continueRequest", { requestId }); await send("Fetch.disable"); keep(s, n); }
      else if (s.js != null) keep(s, await run(s.js));
      else if (s.shot) fs.writeFileSync(s.shot, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
      else if (s.scroll) {
        let n = 0, ok = false;
        for (; n < (s.most || 400); n++) {
          if (s.until && (ok = !!(await run(s.until)))) break;
          const at = await run(`(scrollBy({ top: ${s.scroll === "top" ? -1 : 1} * innerHeight * .8, behavior: "instant" }), scrollY)`);
          await wait(s.every ?? 120);
          if (!s.until && await run(`scrollY === ${at} && (${s.scroll === "top" ? "scrollY <= 0" : "scrollY + innerHeight >= document.documentElement.scrollHeight - 1"})`)) break;
        }
        if (s.until && !ok) saw.missed.push(s);
        keep(s, n);
      } else if (s.until != null) {
        let ok = false;
        for (const t = Date.now() + (s.ms || 5000); Date.now() < t;) { if ((ok = !!(await run(s.until)))) break; await wait(50); }
        if (!ok) saw.missed.push(s);
        keep(s, ok);
      } else if (s.wait) await wait(s.wait);
      if (errors.length) throw new Error(`${JSON.stringify(s)}: ${errors[0]}`);
    }
    out.push(saw);
  }
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(out));
process.exit(0);
