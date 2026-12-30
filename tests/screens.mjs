// node screens.mjs <browser> <address> < [[name, args], …]: Terminal's kinds of screen in the real page, headless (test_screens.py
// starts this). Each case opens the diary with its own settings, presses real keys and prints what it found, one result per case.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = JSON.parse(fs.readFileSync(0, "utf8")), profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-screens-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--password-store=basic",
  ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
browser.on("error", stop);
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.TRAZO_PAGE_SECONDS || 280));

const KINDS = ["soft", "retro", "shelter", "monitor"], GLOWS = ["amber", "copper", "cream", "green"];
// in the page: what of a screen is there, where the letters stand, and where everything that moves is
const HELP = `window.__s = {
  left: () => [document.querySelectorAll(".mo-screen").length, "screen" in document.documentElement.dataset, document.documentElement.style.getPropertyValue("--row"), document.getAnimations().filter((a) => /^mo-/.test(a.animationName || "")).length],
  layers: () => [...document.querySelectorAll("body > .mo-screen, #tube .mo-screen, #bar .mo-screen")],
  at: () => __s.layers().flatMap((n) => [...n.querySelectorAll("i, u")]).map((n) => { const c = getComputedStyle(n); return c.transform + c.opacity; }).join(),
  letters: () => [...document.querySelectorAll("main .cm-line, main h2 time, #bar #mode, #bar #status")].map((n) => { const b = n.getBoundingClientRect(), c = getComputedStyle(n); return [b.x, b.y, b.width, b.height, c.font, c.letterSpacing].join(); }).join("|"),
};`;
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
  const press = async (keys) => {
    for (const k of keys.match(/<[\w-]+>|[^]/gu)) {
      const [, ctrl, nm] = /^<(C-)?(\w+)>$/.exec(k) || [, , k], esc = nm === "Esc", text = esc || ctrl ? undefined : nm;
      const e = { key: esc ? "Escape" : nm, windowsVirtualKeyCode: esc ? 27 : /[a-z0-9]/i.test(nm) ? nm.toUpperCase().charCodeAt(0) : 0, code: esc ? "Escape" : "Key" + nm.toUpperCase(), modifiers: ctrl ? 2 : 0, text };
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...e }); await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
    }
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: HELP });
  let opened = 0;
  const size = (width, height, dpr = 1) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: false });
  async function open({ screen, glow, tone = "dark", style = "terminal", motion = true, width = 980, height = 712, dpr = 1, reduced = false } = {}) {
    await size(width, height, dpr);
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }] });
    const all = { "diary.keys": "vim", "diary.style": style, "diary.theme": tone, "diary.terminal": screen || glow ? JSON.stringify({ screen, glow }) : "", "diary.motion": motion ? "on" : "" };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(all) });
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(all)})) if (v) localStorage.setItem(k, v); window.__cwStart = Date.now() - 6000;` });
    await send("Page.navigate", { url: `${address}/?s${++opened}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run((n) => location.search === `?s${n}` && !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content"), opened).catch(() => false)) break; }
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await wait(500); await press("<Esc>"); await wait(600);
  }
  const set = (key, value) => run((key, value) => { localStorage.setItem(key, value); dispatchEvent(new StorageEvent("storage", { key, newValue: value })); }, key, value);
  const at = () => run(() => __s.at()), left = () => run(() => __s.left()), letters = () => run(() => __s.letters());
  const moves = async (ms = 700) => { const a = await at(); await wait(ms); return a !== await at(); };
  const look = async () => { await run(() => document.querySelector("#open-settings").click()); await wait(300); await run(() => document.querySelector("#tab-look").click()); await wait(400); };

  const SCENARIOS = {
    // one kind from its start to its end: still while he writes (in a day, and in Kept), while another window is in use and
    // while Settings is open; gone with the window hidden, in another style and with motion off; and the letters where they were
    async kind({ screen, tone }) {
      await open({ screen, tone, motion: false }); const r = { offLeft: await left() }, was = await letters();
      await open({ screen, tone });
      r.letters = was === await letters(); r.shown = await run(() => document.documentElement.dataset.screen ?? null);
      // behind the letters (under everything that is in the page's own order), and over them the unsteadiness only
      r.behind = await run(() => [...document.querySelectorAll("body > .mo-screen")].every((n) => getComputedStyle(n).zIndex === "-1" && getComputedStyle(n).pointerEvents === "none"));
      r.over = await run(() => [...document.querySelectorAll("#tube .mo-screen i")].map((n) => n.className).join());
      r.held = await run(() => document.getAnimations().filter((a) => /^mo-/.test(a.animationName || "") && a.playState === "running").length);
      r.moves = await moves();
      await press("iab"); await wait(900); r.writing = await moves(); r.passes = await run(() => [...document.querySelectorAll("body > .mo-screen :is(.roll, .sweep)")].map((n) => getComputedStyle(n).opacity).join());
      await press("<Esc>u"); await wait(4600); r.after = await moves();
      await press("<C-h>"); await wait(500); /* (a new list, of a name not used yet) */ await press(`o${Math.random().toString(36).slice(2, 9)}<CR>`); await wait(200); await press("x"); await wait(900); r.kept = [await run(() => document.activeElement.closest(".kp-sheet") !== null), await moves()]; await press("<Esc>u"); await wait(200); await press("<C-k>"); await wait(4600);
      await run(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); }); await wait(200); r.away = [await moves(), (await left())[0]];
      await run(() => { delete document.hasFocus; window.dispatchEvent(new Event("focus")); }); await wait(200); r.again = await moves();
      await run(() => document.querySelector("#open-settings").click()); await wait(300); r.settings = await moves(); await run(() => document.querySelector("#settings").close()); await wait(200);
      // the window's size changes: drawn again, it goes on from where it was, and is not switched on anew
      const time = () => run(() => Math.max(...document.getAnimations().filter((a) => a.animationName === "mo-fl").map((a) => a.currentTime)));
      const t = await time(); await size(900, 712); await wait(60); r.wakes = await run(() => document.querySelectorAll(".mo-wake").length); await wait(500); r.goesOn = await time() >= t;
      await run(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); }); r.hidden = await left();
      await run(() => { delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); }); await wait(200); r.back = (await left())[0];
      await set("diary.style", "modern"); await wait(200); r.modern = await left(); await set("diary.style", "terminal"); await wait(200);
      await run(() => document.querySelector("#motion-on").click()); await wait(200); r.off = await left();
      r.errors = errors.splice(0); return r;
    },
    async reduced() { await open({ screen: "monitor", reduced: true }); await look(); return { left: await left(), hidden: await run(() => document.querySelector("#screen").hidden) }; },
    // the least contrast a letter has on each kind of screen and glow: with the rows' trace on it, the unsteadiness at its
    // darkest, and behind it the light at its brightest
    async contrast({ tone }) {
      const r = {};
      for (const glow of GLOWS) for (const screen of KINDS) {
        await open({ screen, glow, tone });
        r[`${glow} ${screen}`] = await run(() => {
          const root = document.documentElement, x = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), probe = document.body.appendChild(document.createElement("b"));
          const v = (n) => { probe.style.color = "transparent"; probe.style.color = `var(${n})`; x.clearRect(0, 0, 1, 1); x.fillStyle = getComputedStyle(probe).color; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
          const over = (c, o, a) => c.map((y, i) => (i < 3 ? y * (1 - a) + o[i] * a : 1)), light = (c) => { const f = (y) => ((y /= 255) <= .04045 ? y / 12.92 : ((y + .055) / 1.055) ** 2.4); return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
          const kind = root.dataset.screen, scan = v("--scan"), dim = kind ? v("--dim") : [0, 0, 0, 0], beam = kind ? v("--beam") : [0, 0, 0, 0], b2 = kind ? parseFloat(getComputedStyle(root).getPropertyValue("--b2")) / 100 : 0, part = kind ? .5 : 1 / 3;
          let worst = 99, who = "";
          for (const n of ["--ink0", "--past0", "--muted", "--accent"]) for (const paper of ["--desk", "--desk2"]) for (const lit of !kind || kind === "retro" ? [0] : [0, b2]) {
            const see = (c) => light(over(over(c, scan, 0), dim, dim[3])) * (1 - part) + light(over(over(c, scan, scan[3]), dim, dim[3])) * part;
            const a = see(v(n)), d = see(over(v(paper), beam, lit)), c = (Math.max(a, d) + .05) / (Math.min(a, d) + .05); if (c < worst) { worst = c; who = `${n} on ${paper}${lit ? " in the light" : ""}`; }
          }
          probe.remove(); return [kind ?? "soft", worst, who];
        });
      }
      return r;
    },
    // the light of the whole window (0 to 1) as the page is drawn, through each movement in small steps
    async flash({ screen, tone }) {
      await open({ screen, tone, width: 760, height: 600 }); await run(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); }); await wait(300);
      const all = [];
      for (let i = 0; i < 40; i++) {
        // forty moments: through the swell and the sweep, and the two slips of a line (at 41 and 83 % of mo-tw's 47 s)
        const t = i < 30 ? 133 + i * 480 : [19000, 19270, 19400, 19500, 19700, 38900, 39010, 39200, 39300, 39500][i - 30];
        await run((t) => { for (const a of document.getAnimations()) if (/^mo-/.test(a.animationName || "")) a.currentTime = t; }, t);
        const { data } = await send("Page.captureScreenshot", { format: "png" });
        all.push(await run(async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement("canvas"); c.width = 190; c.height = 150; const g = c.getContext("2d"); g.drawImage(i, 0, 0, 190, 150); const d = g.getImageData(0, 0, 190, 150).data; let s = 0; for (let q = 0; q < d.length; q += 4) s += .2126 * d[q] + .7152 * d[q + 1] + .0722 * d[q + 2]; return s / (d.length / 4) / 255; }, "data:image/png;base64," + data));
      }
      return [Math.min(...all), Math.max(...all)];
    },
    // the picker: every kind by a click, and the rows of Settings where they were
    async picker({ width }) {
      await open({ motion: false, width, height: 900 }); await look();
      const see = () => run(() => {
        const q = (s) => document.querySelector(s), box = (n) => { const b = n.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }, why = q("#motion-why"), r = document.createRange(); r.selectNodeContents(why);
        return { shown: !q("#screen").hidden, on: q("#motion-on").getAttribute("aria-checked"), chosen: q("#screen [aria-checked=true]")?.textContent ?? null, words: why.textContent, wordsBox: getComputedStyle(why).display === "none" ? null : box(r),
          picker: box(q("#screen")), sw: box(q("#motion-on")), pane: box(q("#pane-look")), cut: [...document.querySelectorAll("#screen button")].filter((b) => b.scrollWidth > b.clientWidth + 1).length, sizes: [...document.querySelectorAll("#screen button")].map((b) => parseFloat(getComputedStyle(b).fontSize)),
          rows: [...document.querySelectorAll("#pane-look .lbl, #pane-look .seg:not(#screen), #pane-look .sw, #set-picture")].filter((n) => n.getClientRects().length).map((n) => box(n).join()).join("|"),
          picture: q("#set-picture").dataset.screen ?? null, inPicture: document.querySelectorAll("#set-picture .mo-screen").length, page: document.documentElement.dataset.screen ?? null };
      });
      const r = { before: await see(), picks: {} };
      for (const name of ["Retro", "Monitor", "Soft", "Shelter"]) {
        await run((name) => [...document.querySelectorAll("#screen button")].find((b) => b.textContent === name).click(), name); await wait(100);
        const wakes = await run(() => document.querySelectorAll(".mo-wake").length); await wait(900);
        const disk = await (await fetch(`${address}/api/prefs`)).json();
        r.picks[name] = { ...await see(), wakes, wakesLeft: await run(() => document.querySelectorAll(".mo-wake").length), disk: [disk["diary.motion"], JSON.parse(disk["diary.terminal"] || "{}").screen] };
      }
      await run(() => document.querySelector("#motion-on").click()); await wait(300); r.off = await see();
      await run(() => document.querySelector("#settings").close()); await wait(300); r.closed = await run(() => document.querySelectorAll("#set-picture .mo-screen").length);
      r.others = {};
      for (const style of ["modern", "almanac", "upland", "loom"]) { await open({ style }); await look(); r.others[style] = await run(() => [document.querySelector("#screen").hidden, document.querySelectorAll(".mo-screen").length]); }
      return r;
    },
    // the picture in Settings with signs beside its date (the moon is a drawing too): where its layers lie, and the most and
    // the least light at an empty place of today's frame, over the steps of the unsteadiness
    async signs({ screen }) {
      await open({ screen, height: 900 }); await set("diary.bydate", JSON.stringify({ terminal: "moon day words size" })); await wait(200); await look();
      const r = await run(() => { const p = document.querySelector("#set-picture"); p.scrollIntoView({ block: "center" }); const b = p.querySelector(".page").getBoundingClientRect(); return { moon: !!p.querySelector(".page svg"), inside: [...p.children].filter((n) => n.matches(".mo-screen")).length, all: p.querySelectorAll(".mo-screen").length, at: [b.right - 60, b.top + 100] }; });
      const light = [];
      for (const t of [0, 1610, 2139]) {
        await run((t) => { for (const a of document.querySelector("#set-picture").getAnimations({ subtree: true })) { a.pause(); a.currentTime = t; } }, t);
        const { data } = await send("Page.captureScreenshot", { format: "png" });
        light.push(await run(async (src, [x, y]) => { const i = new Image(); i.src = "data:image/png;base64," + src; await i.decode(); const c = document.createElement("canvas"); c.width = 40; c.height = 40; const g = c.getContext("2d"); g.drawImage(i, -x, -y); const d = g.getImageData(0, 0, 40, 40).data; let s = 0; for (let q = 0; q < d.length; q += 4) s += d[q + 1]; return s / 1600; }, data, r.at));
      }
      return { ...r, light: Math.max(...light) - Math.min(...light) };
    },
    // nothing chosen yet, and motion turned on
    async first() { await open({ motion: false }); const was = await left(); await run(() => document.querySelector("#motion-on").click()); await wait(300); return [was, await run(() => document.documentElement.dataset.screen ?? null)]; },
    // the heart in the bar, clear of the words on both sides, or away; and away while the bar says something in the middle
    async heart({ width }) {
      await open({ screen: "monitor", width, height: 900 });
      const r = await run(() => { const h = document.querySelector(".mo-heart"), b = (n) => n.getBoundingClientRect(); if (!h.getClientRects().length) return null; return [b(h).left - Math.max(b(document.querySelector("#mode")).right, b(document.querySelector("#bar .kp-word")).right), b(document.querySelector("#bar .right")).left - b(h).right, b(h).left + b(h).width / 2 - innerWidth / 2]; });
      const said = await run(() => { document.querySelector("#toast").textContent = "Copied"; const v = getComputedStyle(document.querySelector(".mo-heart")).visibility; document.querySelector("#toast").textContent = ""; return v; });
      return [r, said];
    },
  };
  for (const [name, args] of cases) out.push(await SCENARIOS[name](args || {}));
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
fs.writeSync(1, JSON.stringify(out) + "\n");
process.exit(0);
