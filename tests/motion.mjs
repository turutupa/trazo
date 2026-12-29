// node motion.mjs <browser> <address> < [[name, args], …]: gentle motion in the real page, headless (test_motion.py starts this).
// Each case opens the diary afresh with its own settings, presses real keys and prints what it found, one result per case.
// Before the page's own code runs, a few counters are put in: listeners that are listening, timers waiting, frames asked for,
// sounds started. Nothing but node and the browser is needed.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = JSON.parse(fs.readFileSync(0, "utf8")), profile = fs.mkdtempSync(path.join(os.tmpdir(), "candlewick-motion-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--password-store=basic",
  "--autoplay-policy=no-user-gesture-required", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
browser.on("error", stop);
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.CANDLEWICK_PAGE_SECONDS || 280));

// the counters, in the page before anything else
const COUNT = `(() => {
  const n = window.__cw = { listeners: new Map(), timeouts: new Set(), intervals: new Set(), calls: { timeout: 0, interval: 0, frame: 0 }, starts: 0 };
  const add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener;
  const same = (o) => typeof o === "boolean" ? o : !!o?.capture, name = (t) => t === window ? "window" : t === document ? "document" : t?.constructor?.name || "?";
  EventTarget.prototype.addEventListener = function (type, fn, o) { if (fn) { const l = n.listeners.get(fn) || []; if (!l.some((x) => x.t === this && x.type === type && x.c === same(o))) l.push({ t: this, type, c: same(o), what: name(this) + " " + type }); n.listeners.set(fn, l); } return add.call(this, type, fn, o); };
  EventTarget.prototype.removeEventListener = function (type, fn, o) { const l = n.listeners.get(fn); if (l) { const i = l.findIndex((x) => x.t === this && x.type === type && x.c === same(o)); if (i >= 0) l.splice(i, 1); } return remove.call(this, type, fn, o); };
  const st = setTimeout, ct = clearTimeout, si = setInterval, ci = clearInterval;
  window.setTimeout = function (f, ms, ...a) { n.calls.timeout++; const id = st(function () { n.timeouts.delete(id); return typeof f === "function" ? f.apply(this, arguments) : undefined; }, ms, ...a); n.timeouts.add(id); return id; };
  window.clearTimeout = (id) => { n.timeouts.delete(id); return ct(id); };
  window.setInterval = function (f, ms, ...a) { n.calls.interval++; const id = si(f, ms, ...a); n.intervals.add(id); return id; };
  window.clearInterval = (id) => { n.intervals.delete(id); return ci(id); };
  const raf = requestAnimationFrame; window.requestAnimationFrame = (f) => { n.calls.frame++; return raf(f); };
  const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { if (!this.loop) n.starts++; return start.apply(this, a); };
  // what is there now: listeners listening (by target and type), timers waiting, nodes, animations and what of motion is on the page
  window.__cwNow = () => {
    const kinds = {}; let listeners = 0;
    for (const l of n.listeners.values()) for (const x of l) { listeners++; kinds[x.what] = (kinds[x.what] || 0) + 1; }
    return { listeners, kinds, timeouts: n.timeouts.size, intervals: n.intervals.size, nodes: document.getElementsByTagName("*").length,
      animations: document.getAnimations().filter((a) => a.playState !== "finished").length, motion: document.documentElement.hasAttribute("data-motion"),
      mo: document.querySelectorAll("[class^=mo-], [class*=' mo-']").length, highlights: CSS.highlights ? CSS.highlights.size : 0, running: window.__cwMotion?.running() ?? null };
  };
})();`;

let out = [], failed = null;
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map(), errors = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) asked.get(m.id)(m); else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const VK = { Esc: ["Escape", 27], CR: ["Enter", 13, "\r"], BS: ["Backspace", 8], Down: ["ArrowDown", 40], Up: ["ArrowUp", 38] };
  const press = async (keys) => {
    for (const k of keys.match(/<[\w-]+>|[^]/gu)) {
      const [, held, ctrl, shift, nm] = /^<(Held-)?(C-)?(S-)?(\w+)>$/.exec(k) || [, , , , k], [key, code, text] = VK[nm] || [nm, /[a-z0-9]/i.test(nm) ? nm.toUpperCase().charCodeAt(0) : 0, ctrl ? undefined : nm];
      const e = { key, windowsVirtualKeyCode: code, code: /^[a-z]$/i.test(nm) ? "Key" + nm.toUpperCase() : key, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0), text };
      for (let i = 0; i < (held ? 2 : 1); i++) await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", autoRepeat: i > 0, ...e });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
    }
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: COUNT });
  let opened = 0;
  // the diary afresh, with these settings on disk and in the page's storage
  // (fresh: the settings left out are not written at all, as in a settings file from before motion; else they are emptied)
  async function open(prefs = {}, { width = 980, height = 712, dpr = 1, reduced = false, fresh = false } = {}) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: false });
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }] });
    const all = { "diary.keys": "vim", "diary.style": "terminal", "diary.theme": "light", "diary.terminal": "", "diary.motion": "", ...prefs };
    if (fresh) for (const k in all) if (!all[k]) delete all[k];
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(all) });
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(all)})) if (v) localStorage.setItem(k, v); window.__cwStart = Date.now() - 6000;` });
    await send("Page.navigate", { url: `${address}/?${++opened}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run((n) => location.search === `?${n}` && !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content"), opened).catch(() => false)) break; }
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await wait(500); await press("<Esc>"); await wait(800);
  }
  const now = () => run(() => window.__cwNow());
  // the cursor put in a card of the day `back` days before the newest, in its entry `i` (-1: the last), at its start or its end
  const put = (back, i, end) => run((back, i, end) => {
    const days = [...document.querySelectorAll("section.entries")].sort((a, b) => b.dataset.date.localeCompare(a.dataset.date));
    const cards = days[back].querySelectorAll("article.day .cm-content"), c = cards[i < 0 ? cards.length + i : i], v = c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view;
    v.focus(); v.dispatch({ selection: { anchor: end ? v.state.doc.length : 0 }, scrollIntoView: true }); return days[back].dataset.date;
  }, back, i, end);
  // whether a day's gesture shows within ms, and whether all of it has gone a while later
  async function gesture(keys, ms = 1200) {
    await press(keys); let seen = false;
    for (let t = 0; t < ms && !seen; t += 20) { await wait(20); seen = await run(() => !!document.querySelector("[class^=mo-day]")); }
    await wait(1600);
    return [seen, await run(() => [document.querySelectorAll("[class^=mo-day]").length, document.getAnimations().filter((a) => String(a.effect?.target?.className || "").startsWith("mo-day") || a.effect?.pseudoElement).length])];
  }
  // how far each top-level rule of motion.css reaches into the page: the selectors that match something
  const reach = () => run(() => {
    const sheet = [...document.styleSheets].find((s) => /\/motion\.css/.test(s.href || "")), hit = [];
    for (const r of sheet ? sheet.cssRules : []) if (r.selectorText) { const sel = r.selectorText.replace(/::[\w-]+(\([^)]*\))?/g, ""); if (sel.trim() && document.querySelector(sel)) hit.push(r.selectorText); }
    return sheet ? hit : ["motion.css is not on the page"];
  });

  const SCENARIOS = {
    // the same walk through the diary as a writer's, then a quiet while: what is listening, waiting and on the page
    async walk({ prefs = {}, fresh = false }) {
      await open(prefs, { fresh });
      const start = await now();
      await press("[d"); await wait(900); await press("]d"); await wait(900);
      await put(1, -1, true); await wait(300); await press("j"); await wait(500); await press("k"); await wait(500);
      await press("{"); await wait(900); await press("}"); await wait(900);
      await press("ix"); await wait(300); await press("<Esc>u"); await wait(1500);
      await run(() => { const c = window.__cw.calls; c.timeout = c.interval = c.frame = 0; });
      await wait(3000);
      return { start, end: await now(), idle: await run(() => window.__cw.calls), reach: await reach() };
    },
    // motion on in a style: what runs, a jump's gesture and what it leaves, a hidden window, another window in use, writing
    async on({ style, tone = "light" }) {
      await open({ "diary.style": style, "diary.theme": tone, "diary.motion": "on" });
      const r = { first: await now() };
      r.jump = await gesture("[d"); r.back = await gesture("]d");
      await run(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
      await wait(100); r.hidden = await now();
      await run(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); });
      await wait(100); r.shown = await now();
      await run(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); });
      await wait(300); r.away = await now();
      await run(() => { delete document.hasFocus; window.dispatchEvent(new Event("focus")); });
      await wait(300); r.again = await now();
      await press("i"); await wait(50); r.before = await run(() => window.__cwMotion.quiet());
      await press("abc"); await wait(50); r.typing = await run(() => window.__cwMotion.quiet());
      await press("<Esc>u"); await wait(300);
      r.errors = errors.splice(0);
      return r;
    },
    // motion on with the system asking for less: nothing runs, and the switch says why
    async reduced() {
      await open({ "diary.motion": "on" }, { reduced: true });
      return { now: await now(), sw: await run(() => { const s = document.querySelector("#motion-on"); return [s.getAttribute("aria-checked"), s.disabled, document.querySelector("#motion-why").textContent]; }) };
    },
    // the switch: off when nothing is saved, on when turned, kept on disk, and turned back
    async toggle() {
      await open({});
      const r = { first: [await now(), await run(() => document.querySelector("#motion-on").getAttribute("aria-checked"))] };
      await run(() => document.querySelector("#motion-on").click()); await wait(500);
      r.turned = [await now(), await run(() => [document.querySelector("#motion-on").getAttribute("aria-checked"), localStorage.getItem("diary.motion")])];
      r.disk = (await (await fetch(`${address}/api/prefs`)).json())["diary.motion"];
      await run(() => document.querySelector("#motion-on").click()); await wait(500);
      r.back = [await now(), await run(() => localStorage.getItem("diary.motion"))];
      r.diskBack = (await (await fetch(`${address}/api/prefs`)).json())["diary.motion"];
      return r;
    },
    // fifty changes of style and fifty turns of the switch, back where it began: nothing more than before
    async leaks({ motion = true } = {}) {
      await open({ "diary.motion": motion ? "on" : "" });
      const hist = () => run(() => { const h = {}; for (const n of document.getElementsByTagName("*")) { const k = n.tagName + "." + String(n.className?.baseVal ?? n.className).split(" ")[0]; h[k] = (h[k] || 0) + 1; } return h; });
      const styles = ["modern", "almanac", "upland", "loom", "terminal"];
      // (once round first: the page builds Settings → Look the first time it is drawn, which is the page's own and stays)
      for (const s of styles) { await run((s) => { localStorage.setItem("diary.style", s); dispatchEvent(new StorageEvent("storage", { key: "diary.style", newValue: s })); }, s); await wait(30); }
      for (let i = 0; i < 2; i++) { await run(() => document.querySelector("#motion-on").click()); await wait(30); }
      await wait(1500); const before = await now(), was = await hist();
      for (let i = 0; i < 50; i++) { await run((s) => { localStorage.setItem("diary.style", s); dispatchEvent(new StorageEvent("storage", { key: "diary.style", newValue: s })); }, styles[i % 5]); await wait(30); }
      for (let i = 0; i < 50; i++) { await run(() => document.querySelector("#motion-on").click()); await wait(30); }
      await wait(1500);
      const is = await hist(), grew = Object.fromEntries(Object.keys({ ...was, ...is }).filter((k) => was[k] !== is[k]).map((k) => [k, (is[k] || 0) - (was[k] || 0)]));
      return { before, after: await now(), grew, errors: errors.splice(0) };
    },
    // Settings → Look in each style at one width: where the motion row stands, and the Sound row under it
    async rows({ width }) {
      const r = {};
      for (const style of ["modern", "terminal", "almanac", "upland", "loom"]) {
        await open({ "diary.style": style }, { width, height: 900 });
        await run(() => document.querySelector("#open-settings").click()); await wait(300);
        await run(() => document.querySelector("#tab-look").click()); await wait(500);
        r[style] = await run(() => {
          const top = document.querySelector("#pane-look").getBoundingClientRect().top, box = (n) => { const b = n.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top - top), Math.round(b.right), Math.round(b.bottom - top)]; };
          const sound = [...document.querySelectorAll("#pane-look .lbl")].find((n) => n.textContent.trim() === "Sound" && n.getBoundingClientRect().height && !n.closest(".away, [inert]"));
          const why = document.querySelector("#motion-why");
          return { title: box(document.querySelector("#motion-title")), sw: box(document.querySelector("#motion-on")), why: box(why), size: parseFloat(getComputedStyle(why).fontSize),
            sound: sound ? box(sound) : null, pane: box(document.querySelector("#pane-look")), role: document.querySelector("#motion-on").getAttribute("role") };
        });
      }
      return r;
    },
    // the turn sound of j and k (or the arrows, or Ctrl+N and Ctrl+P) going over a card's edge: [into another day, into the next entry of the same day]
    async sound({ keys, up, down, motion = false }) {
      await open({ "diary.keys": keys, "diary.terminal": JSON.stringify({ on: true }), "diary.motion": motion ? "on" : "" });
      await press(down); await wait(1000);     // (the first key lets the page make sound, and the sounds load)
      const heard = () => run(() => window.__cw.starts);
      const r = [];
      await put(0, 0, false); await wait(400); let was = await heard(); await press(up); await wait(400); r.push(await heard() - was);         // today's first line, up into yesterday
      await put(1, -1, false); await wait(400); was = await heard(); await press(up); await wait(400); r.push(await heard() - was);         // yesterday's last entry, up into its first
      await put(1, -1, true); await wait(400); was = await heard(); await press(down); await wait(400); r.push(await heard() - was);       // yesterday's end, down into today
      await put(1, 0, true); await wait(400); was = await heard(); await press(down); await wait(400); r.push(await heard() - was);        // yesterday's first entry, down into its last
      return r;
    },
    // with motion on, j over a day's edge: the gesture at the date it comes to; and none over an edge within one day; } as well
    async cross({ style, keys = "vim", down = "j" }) {
      await open({ "diary.style": style, "diary.keys": keys, "diary.motion": "on" });
      const r = {};
      await put(1, -1, true); await wait(1200); r.day = await gesture(down);
      await put(1, 0, true); await wait(1200); r.same = await gesture(down, 800);
      await put(1, -1, true); await wait(1200); r.hop = keys === "vim" ? await gesture("}") : null;
      r.errors = errors.splice(0);
      return r;
    },
    // the Terminal's afterglow (src/motion-terminal.js): where its sparks stand, and what a quick writer's keys cost it
    async glow({ tone = "light" }) {
      await open({ "diary.style": "terminal", "diary.theme": tone, "diary.motion": "on" }, { dpr: 2 });
      const r = {};
      // (a page-side look: every spark, block and layer of the afterglow, how strongly it shows, and where the text it lies over is)
      await run(() => {
        const card = () => { const c = document.querySelector(".day.today .cm-content"); return c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view; };
        const shown = (n) => { let o = 1; for (let p = n; p && !p.classList.contains("cm-scroller"); p = p.parentElement) o *= +getComputedStyle(p).opacity; return o; };
        const box = (q) => [Math.round(q.left * 4) / 4, Math.round(q.top * 4) / 4];
        window.__glow = {
          card,
          // the sparks (and blocks) that show now, by their text, where they are; and where those letters are in the text
          seen: (from, to) => {
            const v = card(), a = v.domAtPos(from, 1), b = v.domAtPos(to, -1), range = document.createRange(); range.setStart(a.node, a.offset); range.setEnd(b.node, b.offset);
            const at = [...range.getClientRects()].filter((q) => q.width > 0)[0];
            const kids = [...v.scrollDOM.querySelectorAll(".mo-terminal-spark, .mo-terminal-ghost")].filter((n) => shown(n) > .05 && n.textContent === range.toString());
            return { text: range.toString(), letters: at ? box(at) : null, sparks: kids.filter((n) => n.classList.contains("mo-terminal-spark")).map((n) => box(n.getBoundingClientRect())),
              blocks: kids.filter((n) => n.classList.contains("mo-terminal-ghost")).map((n) => box(n.getBoundingClientRect())) };
          },
          running: () => document.getAnimations().filter((a) => a.playState === "running" && /mo-terminal/.test(String(a.effect?.target?.className))).length,
          // changes to the afterglow's elements made in a key's own task, before the frame it causes (the keys are pressed two
          // frames apart, so that each key's frame is its own)
          early: 0, frame: true,
        };
        const g = window.__glow;
        const count = (rs) => { if (!g.frame) g.early += rs.filter((m) => /mo-terminal/.test(String((m.target.nodeType === 1 ? m.target : m.target.parentElement)?.className))).length; };
        const seen = new MutationObserver(count), v = card(), measure = v.measure.bind(v);
        seen.observe(v.scrollDOM, { subtree: true, attributes: true, childList: true, characterData: true });
        // the app asks some keys' positions at once (coordsAtPos), which runs CodeMirror's measure in the key's task; what
        // is written there is the measure's, not the key's, so it is not counted
        v.measure = (...a) => { count(seen.takeRecords()); try { return measure(...a); } finally { seen.takeRecords(); } };
        // the key's task ends where the next frame or timer begins; a frame already asked for before the key may come first
        addEventListener("keydown", () => { g.frame = false; }, true);
        const raf = window.requestAnimationFrame, later = window.setTimeout;
        window.requestAnimationFrame = (f) => raf((t) => { g.frame = true; f(t); });
        window.setTimeout = (f, ...a) => later(typeof f === "function" ? (...b) => { g.frame = true; f(...b); } : f, ...a);
      });
      const frames = () => run(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
      const at = (pos) => run((pos) => { const v = window.__glow.card(); v.focus(); v.dispatch({ selection: { anchor: pos } }); }, pos);
      // w from the start of the first line: the block it left and the letter under it, and the way it swept over ("he " to "house")
      await at(0); await wait(1200);
      await press("w"); await frames();
      r.word = [await run(() => window.__glow.seen(0, 1)), await run(() => window.__glow.seen(1, 4))];
      // j to the next paragraph: the letter it left
      await wait(1000); await press("j"); await frames();
      r.down = await run(() => window.__glow.seen(4, 5));
      // a letter typed: it glows over itself
      await wait(1000); await at(9); await wait(1000); await press("ix"); await frames();
      r.typed = await run(() => window.__glow.seen(9, 10));
      await press("<Esc>u"); await wait(1200);
      // twelve quick w's, two frames apart: how many animations the afterglow has running at once
      await at(0); await wait(1200); await run(() => { window.__glow.early = 0; });
      for (let i = 0; i < 12; i++) { await press("w"); await frames(); }
      r.running = await run(() => window.__glow.running());
      // and some letters typed, the same way
      await at(9); await wait(1000); await press("i"); await frames();
      for (const k of "a quick note") { await press(k); await frames(); }
      await press("<Esc>"); await frames();
      r.early = await run(() => window.__glow.early);
      await wait(1500); r.after = await run(() => window.__glow.running());
      r.errors = errors.splice(0);
      return r;
    },
  };
  for (const [name, args] of cases) out.push(await SCENARIOS[name](args || {}));
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
fs.writeSync(1, JSON.stringify(out) + "\n");          // (whole before the exit, however long: console.log to a pipe may be cut)
process.exit(0);
