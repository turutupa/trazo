// node motion.mjs <browser> <address> < [[name, args], …]: gentle motion in the real page, headless (test_motion.py starts this).
// Each case opens the diary afresh with its own settings, presses real keys and prints what it found, one result per case.
// Before the page's own code runs, a few counters are put in: listeners that are listening, timers waiting, frames asked for,
// sounds started. Nothing but node and the browser is needed.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = JSON.parse(fs.readFileSync(0, "utf8")), profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-motion-"));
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
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.TRAZO_PAGE_SECONDS || 280));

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
            sound: sound ? box(sound) : null, pane: box(document.querySelector("#pane-look")), role: document.querySelector("#motion-on").getAttribute("role"),
            // (how far down the pane is seen clear of the sheet's soft foot, 34px)
            seen: Math.round(document.querySelector(".panes").getBoundingClientRect().bottom - 34 - top) };
        });
      }
      return r;
    },
    // the words beside the switch, off, on and off again, in one style at one width: [what is seen there (or ""), what the
    // switch is described by, where the row and the row under it stand]
    async said({ style, width }) {
      await open({ "diary.style": style }, { width, height: 900 });
      await run(() => document.querySelector("#open-settings").click()); await wait(300);
      await run(() => document.querySelector("#tab-look").click()); await wait(500);
      const see = () => run(() => {
        const why = document.querySelector("#motion-why"), sw = document.querySelector("#motion-on"), row = sw.parentElement, b = (n) => { const r = n?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.bottom)] : null; };
        const ids = sw.getAttribute("aria-describedby");
        return { seen: getComputedStyle(why).visibility === "visible" && why.getClientRects().length ? why.textContent : "", told: ids ? document.getElementById(ids).textContent : "",
          row: b(row), next: b(row.nextElementSibling) };
      });
      const r = { off: await see() };
      await run(() => document.querySelector("#motion-on").click()); await wait(300); r.on = await see();
      await run(() => document.querySelector("#motion-on").click()); await wait(300); r.back = await see();
      return r;
    },
    // three new cards for today, a letter typed in each and its glow let paint, then erased, and the empty card taken away
    // with Backspace, then a key or two in the card above: [cards that came and went, those with a glow drawn while they
    // were there, those whose glow's layers the scene still keeps in them once they are gone]
    async released({ motion = true } = {}) {
      await open({ "diary.motion": motion ? "on" : "", "diary.terminal": JSON.stringify({ screen: "soft" }) });
      await run(() => { window.__gone = []; });
      const LAYERS = ".mo-terminal-heat, .mo-terminal-ghosts";
      let made = 0, glowed = 0;
      for (let i = 0; i < 3; i++) {
        const before = await run(() => document.querySelectorAll(".day.today .cm-editor").length);
        await run(() => document.querySelector(".new-entry:not([hidden])")?.click()); await wait(400);
        made += (await run(() => document.querySelectorAll(".day.today .cm-editor").length)) - before;
        await run(() => { const all = document.querySelectorAll(".day.today .cm-editor"); window.__gone.push(all[all.length - 1]); });
        await press("x"); await wait(300);
        glowed += await run((q) => (window.__gone.at(-1).querySelector(q) ? 1 : 0), LAYERS);
        await wait(200); await press("<BS>"); await wait(200); await press("<BS>"); await wait(400);
      }
      await press("<Esc>"); await wait(100); await press("k"); await wait(300); await press("j"); await wait(900);
      return { made, glowed, gone: await run(() => window.__gone.filter((e) => !e.isConnected).length), kept: await run((q) => window.__gone.filter((e) => e.querySelector(q)).length, LAYERS), errors: errors.splice(0) };
    },
    // one of Loom's motions (src/motion-loom.js): whether its picture changes by itself, while he writes, when he has
    // stopped, and while another window is in use; how many frames are asked for in a second of writing; what is left of it
    async weave({ move, sun = false, tone = "light" }) {
      await open({ "diary.style": "loom", "diary.theme": tone, "diary.motion": "on", "diary.loom": JSON.stringify({ move, sun }) });
      const look = () => run(() => { const c = document.querySelector(".mo-loom"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) | 0; return h; });
      const moves = async () => { const a = await look(); await wait(700); return a !== (await look()); };
      const r = { first: await now(), under: await run(() => [...document.querySelectorAll(".mo-loom")].every((c) => getComputedStyle(c).zIndex === "-1" && getComputedStyle(c).pointerEvents === "none")), rest: await moves() };
      await press("i"); for (let i = 0; i < 8; i++) { await press("a"); await wait(250); }
      await run(() => { window.__cw.calls.frame = 0; }); r.writing = await moves(); r.frames = await run(() => window.__cw.calls.frame);
      await wait(4600); r.after = await moves(); await press("<Esc>u"); await wait(4300);
      await run(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); });
      await wait(2000); r.away = await moves();
      await run(() => { delete document.hasFocus; window.dispatchEvent(new Event("focus")); });
      await wait(900); r.again = await moves();
      await run(() => { localStorage.setItem("diary.motion", "off"); dispatchEvent(new StorageEvent("storage", { key: "diary.motion", newValue: "off" })); }); await wait(300);
      r.off = await now(); r.errors = errors.splice(0);
      return r;
    },
    // how well the quietest text reads over the light: the least contrast of the foot's words, the word counts and the
    // text with the worst spot of the pictures over the yarn, in a tone and a dye, through the day and in each motion
    async reads({ tone, dye, hours }) {
      const least = (what) => run((what) => {
        const g = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }), rgb = (c) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const lum = (c) => { const [r, gr, b] = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * gr + .0722 * b; }, over = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
        const D = document.documentElement.dataset, dark = D.tone === "dark", yarn = { madder: ["#F4EBDB", "#312922"], indigo: ["#F3EBDE", "#2F2A25"], walnut: ["#F4EBDC", "#302922"] }[D.dye][+dark], rgb0 = rgb(yarn);
        const all = [...document.querySelectorAll(".mo-loom")].map((c) => c.getContext("2d").getImageData(0, 0, c.width, c.height).data); let worst = null;
        // (on the pale cloth its own light, at its darkest, counts too)
        for (let z = 0; z < all[0].length; z += 4) { let c = dark ? rgb0 : over(rgb0, [70, 36, 0], .09); for (const d of all) c = over(c, [d[z], d[z + 1], d[z + 2]], d[z + 3] / 255); const l = lum(c); if (worst === null || (dark ? l > worst : l < worst)) worst = l; }
        return Math.min(...["#bar .right", ".count", ".cm-line"].map((s) => document.querySelector(s)).filter(Boolean).map((el) => { const l = lum(rgb(getComputedStyle(el).color)); return (Math.max(l, worst) + .05) / (Math.min(l, worst) + .05); }));
      }, what);
      const r = {};
      for (const [move, sun] of [["light", false], ["draught", false], ["rain", false], ["light", true]]) {
        await open({ "diary.style": "loom", "diary.theme": tone, "diary.motion": "on", "diary.loom": JSON.stringify({ dye, move, sun }) });
        if (sun) for (const h of hours) { await run((h) => { window.__cwMotion.tune.hour = h; }, h); await wait(120); r[h] = await least(h); }
        else { let v = 99; for (let i = 0; i < (move === "draught" ? 8 : 2); i++) { await wait(500); v = Math.min(v, await least(move)); } r[move] = v; }
      }
      r.errors = errors.splice(0);
      return r;
    },
    // Settings → Look in Loom at one width: the picker, the row that goes with what is picked, and what is kept; and the
    // rain's sound: nothing is asked for until it is on, it plays while the rain is on the page, and stops with it
    async weaves({ width }) {
      await open({ "diary.style": "loom", "diary.loom": "" }, { width, height: 900 });
      await run(() => document.querySelector("#open-settings").click()); await wait(300);
      await run(() => document.querySelector("#tab-look").click()); await wait(500);
      const see = () => run(() => {
        const at = (s) => { const n = document.querySelector(s), b = n.getBoundingClientRect(); return b.height && getComputedStyle(n).visibility === "visible" ? [b.left, b.top, b.right, b.bottom].map(Math.round) : null; };
        const pane = document.querySelector("#pane-look").getBoundingClientRect();
        return { running: window.__cwMotion.running(), kept: JSON.parse(localStorage.getItem("diary.loom") || "{}"), motion: localStorage.getItem("diary.motion"),
          picked: [...document.querySelectorAll('#weave [aria-checked="true"]')].map((b) => b.textContent), names: [...document.querySelectorAll("#weave button")].map((b) => b.textContent),
          picker: at("#weave"), title: at("#weave-title") && document.querySelector("#weave-title").textContent, sun: at("#sun-on"), sound: at("#rain-on"), volume: at("#rain-volume"), picture: at("#loom-picture"),
          why: document.querySelector("#motion-why").textContent, pane: [Math.round(pane.left), Math.round(pane.right)], rain: window.__cwRain() };
      });
      const pick = async (name) => { await run((n) => [...document.querySelectorAll("#weave button")].find((b) => b.textContent === n).click(), name); await wait(400); return see(); };
      const click = async (s) => { await run((s) => document.querySelector(s).click(), s); await wait(400); return see(); };
      const r = { off: await see() };
      r.light = await pick("Light"); r.sun = await click("#sun-on"); r.draught = await pick("Draught"); r.rain = await pick("Rain");
      await press("a"); await wait(200);                  // (a key: a page may only make a sound once there was one)
      r.heard = await click("#rain-on"); for (let i = 0; i < 40 && !(await run(() => window.__cwRain().playing)); i++) await wait(100);
      await wait(1500); r.playing = await see();
      await run(() => { const v = document.querySelector("#rain-volume"); v.value = 80; v.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(300); r.louder = await see();
      await run(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
      await wait(3600); r.hidden = await run(() => window.__cwRain());
      await run(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); }); await wait(900); r.shown = await run(() => window.__cwRain());
      await pick("Light"); await wait(3600); r.dry = await run(() => window.__cwRain());
      r.errors = errors.splice(0);
      return r;
    },
    // the cursor put in each of five days in turn and moved a word, then everything let cool: [the layers of the afterglow
    // on the page right after the last key, and once all has cooled]
    async cooled() {
      await open({ "diary.motion": "on", "diary.terminal": JSON.stringify({ screen: "soft" }) });
      const LAYERS = ".mo-terminal-heat, .mo-terminal-ghosts", count = () => run((q) => document.querySelectorAll(q).length, LAYERS);
      for (let back = 0; back < 5; back++) { await put(back, 0, false); await wait(200); await press("w"); await wait(200); await press("w"); await wait(200); }
      const glowing = await count(); await wait(2000);
      return { glowing, cooled: await count(), errors: errors.splice(0) };
    },
    // a scene at rest for a few seconds, with today at the reading line: [the lines, headings and times far out of the window
    // (300px and more), how many times the scene measured one of those, how many times one near the window]. tag: with the
    // days not shown at all, as while a tag page stands in their place (then none of them is near the window)
    async measured({ style, tag = false }) {
      await open({ "diary.style": style, "diary.motion": "on" });
      if (tag) { await run(() => document.documentElement.classList.add("cw-tagmode")); await wait(300); }
      await run(() => {
        const far = (b) => b.bottom < -300 || b.top > innerHeight + 300, own = Element.prototype.getBoundingClientRect, Q = "#days :is(h2, .entry-time, .cm-line)";
        window.__measured = { far: 0, near: 0 };
        Element.prototype.getBoundingClientRect = function () { const b = own.call(this); if (this.matches?.(Q)) window.__measured[far(b) ? "far" : "near"]++; return b; };
        window.__farOff = () => [...document.querySelectorAll(Q)].filter((n) => far(own.call(n))).length;
      });
      await wait(3600);
      return { farOff: await run(() => window.__farOff()), ...(await run(() => window.__measured)), errors: errors.splice(0) };
    },
    // Auto light or dark, the system going from light to dark and back while the scene runs: [the page's tone, the scene that runs]
    async scheme({ style }) {
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }, { name: "prefers-color-scheme", value: "light" }] });
      await open({ "diary.style": style, "diary.theme": "auto", "diary.motion": "on" });
      const see = () => run(() => [document.documentElement.dataset.tone, window.__cwMotion.running()]);
      const media = (v) => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }, { name: "prefers-color-scheme", value: v }] });
      const r = { light: await see() };
      await media("dark"); await wait(400); r.dark = await see();
      await media("light"); await wait(400); r.back = await see();
      await send("Emulation.setEmulatedMedia", { features: [] });
      return { ...r, errors: errors.splice(0) };
    },
    // Settings' topics at one width, each topic open in turn: whether the row has more than it shows (and a bar to scroll
    // it), where each tab and the close chip stand, the tabs' names as read out, and which one has the focus
    async topics({ width }) {
      await open({ "diary.text": JSON.stringify({ line: 35, caret: "instant" }) }, { width, height: 800 });
      await run(() => document.querySelector("#open-settings").click()); await wait(400);
      const r = {};
      for (const pane of ["look", "text", "keys", "ai"]) {
        await run((p) => document.querySelector(`#tab-${p}`).click(), pane); await wait(300);
        r[pane] = await run(() => {
          const side = document.querySelector("#settings .side"), s = getComputedStyle(side), b = (n) => { const q = n.getBoundingClientRect(); return [Math.round(q.left), Math.round(q.top), Math.round(q.right), Math.round(q.bottom)]; };
          return { over: side.scrollWidth - side.clientWidth, bar: side.offsetHeight - side.clientHeight - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth),
            tabs: [...document.querySelectorAll("#topics [role=tab]")].map(b), close: b(document.querySelector("#settings-close")), sheet: b(document.querySelector("#settings .sheet")),
            names: [...document.querySelectorAll("#topics [role=tab]")].map((t) => t.textContent.trim()), focus: document.activeElement?.id, chosen: document.querySelector("#topics [aria-selected=true]")?.id,
            // (Text: the sample of your words, and the font tiles and the rows under it, by their left and right sides)
            sides: [...document.querySelectorAll("#pane-text:not([hidden]) :is(#sample, #fonts, #sliders, #writing)")].map((n) => { const q = n.getBoundingClientRect(); return [n.id, Math.round(q.left), Math.round(q.right)]; }) };
        });
        // ("While writing": what was saved shows, all of it fits, and moving the line back leaves only the cursor to reset)
        if (pane === "text") r.text.writing = await run(() => {
          const q = (s) => document.querySelector(`#pane-text ${s}`), line = q("#line"), on = () => q("#caret [aria-checked=true]").textContent, off = () => q("#text-reset").disabled;
          const seen = [line.value, q("#line-out").textContent, on()], cut = [...document.querySelectorAll("#writing, #writing *")].filter((n) => n.scrollWidth > n.clientWidth + 1 && n.clientWidth).length;
          const move = (v) => { line.value = v; line.dispatchEvent(new Event("input")); return off(); };
          q('[data-key="w-smooth"]').click(); const resets = [off(), move(50), move(60)]; q("#text-reset").click();
          return { seen, cut, resets, after: [line.value, on(), off()], saved: JSON.parse(localStorage.getItem("diary.text")).line };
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

    // ---- Upland's scene (src/motion-upland.js) in one view: what moves, the flock, another window, writing, a hidden window
    async upland({ view, tone = "light", width = 980, height = 712, dpr = 1 }) {
      await open(upland(view, tone, "on"), { width, height, dpr });
      // (begun again with its birds hurried: they come at once)
      await run(() => { window.__cwMotion.tune.haste = 20; const s = document.querySelector("#motion-on"); s.click(); s.click(); });
      await wait(700);
      const r = { first: await now() }, a = await looks(); await wait(1500); const b = await looks();
      r.moved = moved(a, b);
      r.birds = await run(() => {
        const probe = (v) => { const s = document.createElement("i"); s.style.color = `var(${v})`; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; }, flock = document.querySelector("#bezel .mo-upland-flock");
        const wing = flock?.querySelector(".mo-upland-wing path"), fill = (n) => (n ? getComputedStyle(n).fill.replace(/^rgb\((.*)\)$/, "rgb($1)") : null), box = flock?.getBoundingClientRect();
        // the words it might pass: none of them stands where the flock is (but for those behind the land already)
        const near = box && [...document.querySelectorAll("#days h2, #days .cm-line, .rail .date")].some((n) => { const q = n.getBoundingClientRect(); return q.width > 1 && q.bottom > box.top && q.top < Math.min(box.bottom, innerHeight - 104) && q.right > box.left && q.left < box.right && n.textContent.trim(); });
        return { low: !!flock?.style.getPropertyValue("--mo-bird"), flying: !!flock, wing: fill(wing), dates: fill(document.querySelector(".ubirds svg")), bird: probe("--bird"), dark: probe("--f3b"), clear: !near };
      });
      // the timeline of dates over the foot (as dates.js marks it): no bird goes by behind it
      await run(() => { document.documentElement.dataset.dt = ""; }); await wait(300);
      r.birds.underDates = await run(() => { const f = document.querySelector("#bezel .mo-upland-flock"); return f ? getComputedStyle(f).visibility : null; });
      await run(() => { delete document.documentElement.dataset.dt; }); await wait(300);
      r.birds.afterDates = await run(() => { const f = document.querySelector("#bezel .mo-upland-flock"); return f ? getComputedStyle(f).visibility : null; });
      // another window in use: held where it is, and going on again
      await run(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); });
      await wait(400); const c = await looks(), t = await now(); await wait(1200);
      r.away = { running: t.running, mo: t.mo, moved: moved(c, await looks()) };
      await run(() => { delete document.hasFocus; window.dispatchEvent(new Event("focus")); });
      await wait(400); const d = await looks(); await wait(1200); r.back = moved(d, await looks());
      // writing: the land holds still, and birds on their way fade out; when he stops for a while it goes on
      await press("iabc"); await wait(700);
      const e = await looks(); await wait(1200); r.writing = { quiet: await run(() => window.__cwMotion.quiet()), moved: moved(e, await looks()), flying: await run(() => !!document.querySelector("#bezel .mo-upland-flock")) };
      await press("<BS><BS><BS><Esc>"); await wait(4600); const f = await looks(); await wait(1200); r.after = moved(f, await looks());
      // a hidden window: stopped, nothing of it left
      await run(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
      await wait(200); r.hidden = await now(); r.hiddenSvg = await run(() => document.querySelector("#bezel > svg.hills")?.getAttribute("style") ?? null);
      await run(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); });
      await wait(200); r.shown = await now();
      r.errors = errors.splice(0);
      return r;
    },
    // Upland held at its beginning (tune.still) against the same window without motion: the foot of the window, pixel by pixel
    async upstill({ view, tone = "light", width = 980, height = 712, dpr = 2 }) {
      await open(upland(view, tone, ""), { width, height, dpr });
      const shot = async () => { const y = await run(() => scrollY); return (await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: y + height - 250, width, height: 250, scale: 1 } })).data; };
      const off = await shot();
      await run(() => { window.__cwMotion.tune.still = true; document.querySelector("#motion-on").click(); });
      await wait(800);
      const running = (await now()).running, on = await shot();
      await run(() => { document.querySelector("#motion-on").click(); delete window.__cwMotion.tune.still; });
      return { running, ...(await differ(off, on)), errors: errors.splice(0) };
    },
    // Upland moving while its view is changed ten times and a flock goes by; then turned off: nothing more than before
    async upviews() {
      const views = ["pines", "moor", "coast", "valley", "tarn"];
      await open(upland("pines", "light", ""));
      const turn = (v) => run((v) => { const u = JSON.stringify({ view: v, night: "northern" }); localStorage.setItem("diary.upland", u); dispatchEvent(new StorageEvent("storage", { key: "diary.upland", newValue: u })); }, v);
      // (once round first, without motion: the page builds what it builds the first time, which is its own and stays)
      for (let i = 1; i <= 5; i++) { await turn(views[i % 5]); await wait(100); }
      await wait(1500); const before = await now(), was = await hist();
      await run(() => { window.__cwMotion.tune.haste = 20; document.querySelector("#motion-on").click(); }); await wait(1500);
      const seen = [];
      for (let i = 1; i <= 10; i++) {
        await turn(views[i % 5]);
        await wait(500); seen.push(await run(() => [document.querySelectorAll("#bezel > svg.hills").length, document.querySelectorAll("#bezel > .mo-upland-page").length, !!document.querySelector("#bezel .mo-upland-flock")]));
      }
      await run(() => { document.querySelector("#motion-on").click(); delete window.__cwMotion.tune.haste; }); await wait(1500);
      const is = await hist(), grew = Object.fromEntries(Object.keys({ ...was, ...is }).filter((k) => was[k] !== is[k]).map((k) => [k, (is[k] || 0) - (was[k] || 0)]));
      return { before, after: await now(), grew, seen, styled: await run(() => document.querySelector("#bezel > svg.hills")?.getAttribute("style") ?? null), errors: errors.splice(0) };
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
  // the Almanac's sky (src/motion-almanac.js): what of it is there and what moves
  const sky = () => run(() => {
    const A = document.getAnimations().filter((a) => a.effect?.target?.closest?.(".mo-almanac")), skies = document.querySelector("#desk .skies");
    const shown = [...document.querySelectorAll(".mo-almanac-point")].filter((n) => +n.style.opacity > 0);
    // how near a star that is out stands to a word (the same things motion-words.js keeps clear)
    const W = []; for (const n of document.querySelectorAll("#days h2, #days .entry-time, #days .cm-line, .rail .date")) { const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) if (b.width > 1 && b.bottom > 0 && b.top < innerHeight) W.push([b.left, b.top, b.right, b.bottom]); }
    let near = 1e9; for (const n of shown) { const r = n.getBoundingClientRect(); if (r.top > 44 && r.top < innerHeight - 60) for (const b of W) near = Math.min(near, Math.hypot(Math.max(0, b[0] - r.left, r.left - b[2]), Math.max(0, b[1] - r.top, r.top - b[3]))); }
    return { host: document.querySelectorAll(".mo-almanac").length, points: document.querySelectorAll(".mo-almanac-point").length, shown: shown.length, near: Math.round(near),
      running: A.filter((a) => a.playState === "running").length, paused: A.filter((a) => a.playState === "paused").length,
      drift: [...document.querySelectorAll(".mo-almanac-depth")].map((n) => new DOMMatrix(getComputedStyle(n).transform).f + parseFloat(getComputedStyle(n).translate.split(" ")[1] || 0)),
      skies: skies ? getComputedStyle(skies).visibility : null, intervals: window.__cw.intervals.size, key: window.__cwMotion.running() };
  });
  // whether the sky changes by itself within a second and a half: the stars' brightness, and where the depths stand
  const moving = async () => {
    const look = () => run(() => [...document.querySelectorAll(".mo-almanac-lit, .mo-almanac-depth")].map((n) => { const s = getComputedStyle(n); return s.opacity + s.transform + s.translate; }).join());
    const a = await look(); await wait(1500); return a !== await look();
  };
  // the printed sky and the frame as they stand, to be found again unchanged (all but where the page has moved the sky to)
  const printed = () => run(() => ["#desk", "#veil", "#bezel"].map((s) => document.querySelector(s)?.outerHTML.replace(/translate3d\([^)]*\)/g, "").length ?? -1)
    .concat([...document.querySelectorAll(".skies")].map((n) => [n.getAttribute("style"), getComputedStyle(n).opacity, getComputedStyle(n).visibility].join())));
  // control: the same steps with the switch never turned on, to tell what the page does by itself
  SCENARIOS.almanac = async ({ tone = "dark", width = 980, height = 712, dpr = 1, control = false }) => {
    const r = {}, settle = (ms) => wait(ms), turn = () => (control ? null : run(() => document.querySelector("#motion-on").click()));
    // first without motion: what the page is, then with the switch turned on, and off again
    await open({ "diary.style": "almanac", "diary.theme": tone }, { width, height, dpr });
    // (once round first, without motion: the page's own first-key listeners go, and what it builds the first time it changes
    // its look, or the switch is turned, stays; see leaks)
    const flip = async (n) => { for (let i = 0; i < n; i++) { await run((t) => { localStorage.setItem("diary.theme", t); dispatchEvent(new StorageEvent("storage", { key: "diary.theme", newValue: t })); }, i % 2 ? tone : tone === "dark" ? "light" : "dark"); await wait(30); } };
    await press("ix<Esc>u"); await flip(2); for (let i = 0; i < 2; i++) { await run(() => document.querySelector("#motion-on").click()); await wait(30); }
    await settle(1500);
    // (nodes by tag and first class; one without a class by its id, or by its parent's)
    const hist = () => run(() => { const h = {}, name = (n) => n.tagName + "." + String(n.className?.baseVal ?? n.className).split(" ")[0]; for (const n of document.getElementsByTagName("*")) { let k = name(n); if (k.endsWith(".")) k += n.id ? "#" + n.id : "<" + (n.parentElement ? name(n.parentElement) : ""); h[k] = (h[k] || 0) + 1; } return h; }), was = await hist();
    r.off = { now: await now(), sky: await sky(), printed: await printed() };
    await turn(); await settle(2500);
    r.on = await sky(); r.on.moving = await moving(); await settle(4500); r.later = await sky();      // (the far stars drift a fifth of a pixel a second)
    // writing: the sky slows and then holds its breath
    await press("iabc"); await settle(1500); r.writing = { quiet: await run(() => window.__cwMotion.quiet()), sky: await sky(), moving: await moving() };
    await press("<Esc>u"); await settle(4600); r.written = await sky(); r.written.moving = await moving();
    // another window in use: it is held still, with nothing looking at the page
    await run(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); }); await settle(300);
    r.away = await sky(); r.away.moving = await moving(); r.stillAway = await sky();
    await run(() => { delete document.hasFocus; window.dispatchEvent(new Event("focus")); }); await settle(300); r.again = await sky(); r.again.moving = await moving();
    // a hidden window: stopped, and the printed sky is back
    await run(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); }); await settle(700);
    r.hidden = await sky();
    await run(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); }); await settle(300); r.shown = await sky();
    // fifty changes of tone, back where it began
    await flip(50); await settle(1500); r.tones = await sky();
    // the switch off: the page is as it was before it was turned on
    await turn(); await settle(1500);
    const is = await hist();
    r.stopped = { now: await now(), sky: await sky(), printed: await printed(), grew: Object.fromEntries(Object.keys({ ...was, ...is }).filter((k) => was[k] !== is[k]).map((k) => [k, (is[k] || 0) - (was[k] || 0)])) };
    r.errors = errors.splice(0);
    return r;
  };
  // Upland's settings
  function upland(view, tone, motion) { return { "diary.style": "upland", "diary.theme": tone, "diary.upland": JSON.stringify({ view, night: "northern" }), "diary.motion": motion }; }
  // how every part of Upland's scene stands now: its kind, and its transform and opacity
  const looks = () => run(() => [...document.querySelectorAll("#bezel [class^=mo-upland]")].map((n) => [String(n.className.baseVal ?? n.className).split(" ")[0].slice(10), n.style.transform, n.style.opacity]));
  // of each kind: how many there are, and how many have moved from a to b (b is later; a part that has come or gone counts as moved)
  function moved(a, b) {
    const out = {}, key = (x) => x.join("|"), A = new Map();
    for (const x of a) A.set(x[0], [...(A.get(x[0]) || []), key(x)]);
    for (const x of b) { const o = out[x[0]] ||= [0, 0]; o[0]++; const l = A.get(x[0]) || [], i = l.indexOf(key(x)); if (i >= 0) l.splice(i, 1); else o[1]++; }
    return out;
  }
  // the page's elements by tag and first class
  const hist = () => run(() => { const h = {}; for (const n of document.getElementsByTagName("*")) { const k = n.tagName + "." + String(n.className?.baseVal ?? n.className).split(" ")[0]; h[k] = (h[k] || 0) + 1; } return h; });
  // two screenshots compared in the page: how many pixels differ by more than 2 in any channel, and the largest difference
  const differ = (a, b) => run(async (a, b) => {
    const load = async (s) => { const i = new Image(); i.src = "data:image/png;base64," + s; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const x = await load(a), y = await load(b); let n = 0, most = 0;
    for (let i = 0; i < x.length; i += 4) { const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); if (d > most) most = d; if (d > 2) n++; }
    return { pixels: x.length / 4, differ: n, most };
  }, a, b);
  for (const [name, args] of cases) out.push(await SCENARIOS[name](args || {}));
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
fs.writeSync(1, JSON.stringify(out) + "\n");          // (whole before the exit, however long: console.log to a pipe may be cut)
process.exit(0);
