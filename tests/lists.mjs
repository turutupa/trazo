// node lists.mjs <browser> <address> <diary folder> <today>: the lists page found, browsed and started with the mouse, in
// the real page, headless. Prints {check: [ok, what was seen…]} for test_lists.py. The diary it is given has today (a
// line, a table and a photo) and a kept.md with three lists (Quotes, Films to see, For the cottage).
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address, diary, today] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-lists-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
  "--password-store=basic", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
const out = {}, file = path.join(diary, "kept.md"), START = fs.readFileSync(file, "utf8");
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); console.log(JSON.stringify(out)); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
browser.on("error", stop);
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.TRAZO_PAGE_SECONDS || 420));
let port;
for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
const ws = new WebSocket(target.webSocketDebuggerUrl), asked = new Map(), errors = [];
await new Promise((r) => { ws.onopen = r; });
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) asked.get(m.id)?.(m);
  else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
};
let id = 0;
const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const VK = { Esc: ["Escape", 27], CR: ["Enter", 13, "\r"], BS: ["Backspace", 8], Up: ["ArrowUp", 38] };
const press = async (keys) => {
  for (const k of keys.match(/<[\w-]+>|[^]/gu)) {
    const [, ctrl, name] = /^<(C-)?(\w+)>$/.exec(k) || [, , k], [key, code, text] = VK[name] || [name, /^[a-z0-9]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0, ctrl ? undefined : name];
    const e = { key, code: /^[a-z]$/i.test(name) ? "Key" + name.toUpperCase() : key, windowsVirtualKeyCode: code, modifiers: ctrl ? 2 : 0, text };
    await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...e });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
  }
};
const mouse = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) });
// a real press of the button in the middle of what the expression gives (an element), where nothing may lie over it
async function point(what, press = true) {
  const at = await run(`() => { const e = ${what}; if (!e) return null; const r = e.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 60), y = r.top + r.height / 2, on = document.elementFromPoint(x, y); return [x, y, on === e || e.contains(on)]; }`);
  if (!at) throw new Error("not on the page: " + what);
  if (!at[2]) throw new Error("something lies over it: " + what);
  await mouse("mouseMoved", at[0], at[1]);
  if (press) { await mouse("mousePressed", at[0], at[1]); await mouse("mouseReleased", at[0], at[1]); await wait(250); }
}
const WORD = `document.querySelector("#bar .kp-word")`, NAME = `document.querySelector(".kp-head span")`, SHUT = `document.querySelector(".kp-x")`, NEW = `document.querySelector(".kp-row.kp-new")`;
const list = (t) => `[...document.querySelectorAll(".kp-row .t")].find((n) => n.textContent === ${JSON.stringify(t)})`;
const row = (t) => `[...document.querySelectorAll(".kp-pop.on [data-i]")].find((n) => n.textContent === ${JSON.stringify(t)})`;
const size = (width, height = 800) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cwStart = Date.now() - 6000; if (!window.__puts) { window.__puts = 0; const f = window.fetch; window.fetch = (u, o) => { if (u === "/api/kept" && o?.method === "PUT") __puts++; return f(u, o); }; }
  window.viewOf = (c) => c && (c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view);
  window.dayV = () => viewOf(document.querySelector(".day.today .cm-content"));
  window.keptV = () => viewOf(document.querySelector(".kp-sheet .cm-content"));
  window.keptText = () => document.querySelector(".kp-sheet")?.text?.() ?? null;
  window.names = () => [...document.querySelectorAll(".kp-row .t")].map((n) => n.textContent);
  window.where = () => document.activeElement?.closest?.(".kp-sheet") ? "lists" : document.activeElement?.closest?.("section.entries")?.dataset.date || "none";
  window.isOpen = () => !!document.querySelector(".kp-sheet")?.classList.contains("on");
  window.curLine = () => { const v = keptV(); return v.state.doc.lineAt(v.state.selection.main.head).text; };
  window.menu = () => [...document.querySelectorAll(".kp-pop.on [data-i]")].map((n) => n.textContent);
  window.dayAt = () => { const r = document.querySelector(".day.today").getBoundingClientRect(), t = document.querySelector(".day.today .cm-line").getBoundingClientRect(); return [r.left, r.top, r.width, r.height, t.left, t.top, scrollY].join(); };` });
let script;
async function load(prefs = {}) {
  prefs = { "diary.keys": "vim", "diary.style": "terminal", "diary.theme": "dark", ...prefs };
  await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prefs) });
  if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
  script = (await send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const [k, v] of Object.entries(${JSON.stringify(prefs)})) localStorage.setItem(k, v);` })).identifier;
  await mouse("mouseMoved", 5, 5);
  await send("Page.navigate", { url: `${address}/?${Math.random()}` });
  for (let i = 0; i < 100; i++) { await wait(100); if (await run(() => !document.querySelector("#opening") && !!window.dayV?.() && !!document.querySelector(".kp-word")).catch(() => false)) break; }
  await wait(300);
}
const disk = () => (fs.existsSync(file) ? [fs.readFileSync(file, "utf8"), fs.statSync(file).mtimeMs].join("|") : "none");
const until = async (f, ms = 3000) => { for (let t = 0; t < ms; t += 50) { if (await f()) return true; await wait(50); } return false; };
const only = process.env.LISTS_ONLY?.split(",");
async function check(name, f) {
  if (only && !only.includes(name)) return;
  try { out[name] = await f(); } catch (e) { out[name] = [false, String(e?.stack || e)]; }
}

let failed = null;
try {
  // ---- the word at the foot, in every style: there, as quiet as its neighbours, readable, and clear of what stands beside it
  await check("word", async () => {
    const bad = [];
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) for (const tone of ["light", "dark"]) {
      await load({ "diary.style": style, "diary.theme": tone });
      for (const w of [420, 760, 980, 1300]) {
        await size(w); await wait(120);
        const seen = await run(() => {
          const word = document.querySelector("#bar .kp-word"), mode = document.querySelector("#mode"), toast = document.querySelector("#toast"), s = getComputedStyle(word), was = [mode.textContent, toast.textContent];
          const range = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
          const x0 = word.getBoundingClientRect().left;
          mode.textContent = "VISUAL BLOCK"; toast.textContent = "editing Sat 26 Dec";
          const a = range(mode), b = word.getBoundingClientRect(), c = toast.getBoundingClientRect(), t = range(toast), days = document.querySelector("#bar .dt-word").getBoundingClientRect(), right = document.querySelector("#bar .right").getBoundingClientRect();
          const o = { text: word.textContent, size: parseFloat(s.fontSize), same: s.color === getComputedStyle(document.querySelector("#status")).color, shown: s.visibility === "visible" && b.width > 20,
            modeGap: b.left - a.right, toastGap: Math.max(c.left, t.left) - days.right, daysGap: days.left - b.right, days: document.querySelector("#bar .dt-word").textContent, cut: toast.scrollWidth > toast.clientWidth, said: getComputedStyle(toast).display !== "none", daysRight: right.left - days.right, rightGap: right.left - Math.min(c.right, t.right), moved: b.left - x0, title: word.hasAttribute("title") };
          [mode.textContent, toast.textContent] = was;
          return { ...o, clip: { x: b.left, y: b.top + scrollY, width: b.width, height: b.height, scale: 2 } };
        });
        // the letters against what is behind them, from the pixels themselves
        const png = (await send("Page.captureScreenshot", { format: "png", clip: seen.clip })).data;
        seen.contrast = await run(async (d) => {
          const b = await createImageBitmap(await (await fetch("data:image/png;base64," + d)).blob()), g = new OffscreenCanvas(b.width, b.height).getContext("2d");
          g.drawImage(b, 0, 0);
          const p = g.getImageData(0, 0, b.width, b.height).data, f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }, L = [];
          for (let i = 0; i < p.length; i += 4) L.push(0.2126 * f(p[i]) + 0.7152 * f(p[i + 1]) + 0.0722 * f(p[i + 2]));
          L.sort((a, z) => a - z);
          const mid = L[L.length >> 1], r = (a, z) => (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
          return Math.max(r(L[0], mid), r(L.at(-1), mid));
        }, png);
        delete seen.clip;
        const ok = seen.text === "Notes" && seen.shown && seen.size >= 14 && seen.same && seen.contrast >= 4.5 && seen.modeGap >= 6 && seen.days === "Days" && seen.daysGap >= 6 && seen.daysRight >= 6 && seen.said === w > 560 && (!seen.said || (seen.toastGap >= 6 && !seen.cut && seen.rightGap >= 6)) && Math.abs(seen.moved) < 0.5 && !seen.title;
        if (!ok) bad.push([style, tone, w, seen]);
      }
      await size(980);
      const color = () => run(() => { const s = getComputedStyle(document.querySelector("#bar .kp-word")); return s.color + s.backgroundColor; });
      const rest = await color(); await point(WORD); await mouse("mouseMoved", 5, 5); await wait(300);
      if ((await color()) === rest) bad.push([style, tone, "not lit"]);
      await point(WORD);
    }
    return [!bad.length, ...bad];
  });
  // a long message (":font" with a name it does not know) stays on the bar's one line beside "Notes", in every style and width
  await check("long-message", async () => {
    const bad = [];
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) {
      await load({ "diary.style": style, "diary.theme": "light" });
      for (const w of [760, 980, 1300]) {
        await size(w); await wait(120);
        const seen = await run(() => {
          const t = document.querySelector("#toast"), bar = document.querySelector("#bar").getBoundingClientRect(), was = t.textContent;
          t.textContent = 'No font "nosuchfont". Fonts: literata, newsreader, source-serif, atkinson, atkinson-mono, xenon, courier, plex-mono, or any on this PC'; t.classList.add("now");
          const r = t.getBoundingClientRect(), word = document.querySelector("#bar .dt-word").getBoundingClientRect(), right = document.querySelector("#bar .right").getBoundingClientRect(), lh = parseFloat(getComputedStyle(t).lineHeight) || 20;
          const o = { tall: r.height, lh, inBar: r.top >= bar.top - 0.5 && r.bottom <= bar.bottom + 0.5, fromWord: r.left - word.right, toRight: right.left - r.right };
          t.textContent = was; t.classList.remove("now");
          return o;
        });
        if (seen.tall > seen.lh * 1.5 || !seen.inBar || seen.fromWord < 6 || seen.toRight < 0) bad.push([style, w, seen]);
      }
    }
    return [!bad.length, ...bad];
  });
  // Settings in a narrow window: no pane is wider than itself (nothing to scroll sideways), every row's choices inside it
  await check("narrow-settings", async () => {
    const bad = [];
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) {
      await load({ "diary.style": style, "diary.theme": "dark" });
      await size(420, 900);
      await run(() => document.querySelector("#open-settings").click()); await wait(300);
      for (const pane of ["look", "sound", "text", "keys", "ai"]) {
        await run((p) => document.getElementById("tab-" + p).click(), pane); await wait(250);
        const seen = await run((p) => {
          const P = document.getElementById("pane-" + p), r = P.getBoundingClientRect(), out = [];
          for (const n of P.querySelectorAll(".seg, button, input, .lbl, label")) {
            if (n.closest("[hidden], [aria-hidden=true]")) continue;
            const b = n.getBoundingClientRect();
            if (b.width && (b.left < r.left - 0.5 || b.right > r.right + 0.5)) out.push((n.id || n.textContent.trim()).slice(0, 30));
          }
          return { wide: P.scrollWidth - P.clientWidth, out };
        }, pane);
        if (seen.wide > 1 || seen.out.length) bad.push([style, pane, seen]);
      }
      await run(() => document.querySelector("#settings").close()); await wait(150);
    }
    await size(980);
    return [!bad.length, ...bad];
  });
  // a passing message in a small window has the bar to itself, and "not saved" is never hidden with the count
  await check("small-window", async () => {
    await load(); await size(420);
    const seen = await run(() => {
      const t = document.querySelector("#toast"), s = document.querySelector("#status"), shows = (e) => getComputedStyle(e).display !== "none", o = [shows(s)];
      t.textContent = "The photo is in the diary folder"; t.classList.add("now"); o.push(shows(document.querySelector(".kp-word")), t.scrollWidth <= t.clientWidth); t.classList.remove("now"); t.textContent = "";
      s.classList.remove("count"); o.push(shows(s)); s.classList.add("count");
      return o;
    });
    await size(980);
    return [seen.join() === "false,false,true,true", ...seen];
  });
  // ---- "questions off" (or "on", with a model server of one's own) at the foot is a button: a click opens Settings on the AI's page, and the cursor stays with the day
  await check("questions-off", async () => {
    const out = [];
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) {
      const off = style !== "modern";        // (the server the tests run has questions on: here the page is told they are off)
      const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `if (${off}) { const g = window.fetch; window.fetch = async (u, o) => { const r = await g(u, o); return u === "/api/settings" ? new Response(JSON.stringify({ ...await r.json(), external: false, selected: "off", models: [] })) : r; }; }` });
      await load({ "diary.style": style }); await size(1300); await wait(200);
      const OFF = `document.querySelector("#status .ai-word")`, before = await run(() => [document.querySelector("#status").textContent, where()]);
      await point(OFF, false); await wait(700);
      const tip = await run(() => document.querySelector(".cw-tip")?.textContent);
      await point(OFF); await wait(200);
      const opened = await run(() => [!!document.querySelector("dialog[open]"), document.querySelector('#topics [aria-selected="true"]')?.dataset.pane || document.querySelector('#topics [aria-selected="true"]')?.textContent]);
      await press("<Esc>"); await wait(400);
      out.push([off, before, tip, opened, await run(() => where())]);
      await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    }
    return [out.every(([off, [says, at], tip, [open, pane], back]) => says.endsWith(off ? " · questions off" : " · questions on") && tip === (off ? "Turn questions on in Settings" : "Open the AI settings") && open && /^ai/i.test(pane.trim()) && back === at), ...out];
  });
  await check("tip", async () => {
    await load();
    await point(WORD, false); await wait(700);
    const a = await run(() => { const t = document.querySelector(".cw-tip"), r = t?.getBoundingClientRect(); return t && [t.textContent, r.bottom <= document.querySelector(".kp-word").getBoundingClientRect().top, r.left >= 0]; });
    await mouse("mouseMoved", 5, 5); await wait(50); const gone = await run(() => !document.querySelector(".cw-tip"));
    await load({ "diary.keys": "emacs" }); await point(WORD, false); await wait(700);
    const b = await run(() => document.querySelector(".cw-tip")?.textContent);
    // Settings, at the other end of the bar, has one like it (and not the system's own as well)
    await mouse("mouseMoved", 5, 5); await wait(50); await point(`document.querySelector("#open-settings")`, false); await wait(700);
    const c = await run(() => { const t = [...document.querySelectorAll(".cw-tip")], g = document.querySelector("#open-settings"), r = t[0]?.getBoundingClientRect(); return t.length && [t.length, t[0].textContent, r.bottom <= g.getBoundingClientRect().top, r.right <= innerWidth, g.hasAttribute("title")]; });
    return [!!a && a[0].includes("Ctrl+K") && a[1] && a[2] && gone && !!b && !b.includes("Ctrl") && String(c) === "1,Open settingsCtrl+,,true,true,false", a, gone, b, c];
  });

  // ---- open, browse and close with the mouse; the day's words never move
  await check("browse", async () => {
    await load(); const seen = [], at = await run(() => dayAt()), moved = [];
    const still = async () => moved.push(await run((a) => dayAt() === a, at));
    await point(WORD); await still(); seen.push(await run(() => [isOpen(), where(), names().join(), document.querySelector(".kp-head").textContent, document.querySelector(".kp-mark").getBoundingClientRect().width]));
    await point(list("Films to see")); await wait(200); await still(); seen.push(await run(() => [where(), curLine(), document.querySelector(".kp-head").textContent, document.querySelector(".kp-mark").getBoundingClientRect().width > 8]));
    await point(NAME); await wait(200); await still(); seen.push(await run(() => [where(), names().join(), document.querySelector(".kp-row[aria-selected=true] .t").textContent, keptText()]));
    await point(SHUT); await wait(400); await still(); seen.push(await run(() => [isOpen(), where()]));
    await point(WORD); await wait(100); await point(WORD); await wait(400); await still(); seen.push(await run(() => [isOpen(), where()]));
    const all = "Quotes,Films to see,For the cottage,New note";
    const ok = seen[0].join("|") === `true|lists|${all}|Notes|0` && seen[1].join("|") === "lists|- [ ] Paterson|Films to see|true" && seen[2].join("|") === `lists|${all}|Films to see|${START}` && !seen[3][0] && seen[3][1] === today && !seen[4][0] && seen[4][1] === today;
    return [ok && moved.every(Boolean), moved, ...seen];
  });

  // in Upland the page's words end where the view at the foot begins, also where it is one with mountains, which stand higher
  await check("above-the-view", async () => {
    const seen = [];
    // (how high the land stands at this side: the trees on the hills, and CAP in src/mountains.js)
    for (const [view, high] of [["pines", 140], ["tarn", 184], ["valley", 184]]) {
      await load({ "diary.style": "upland", "diary.upland": JSON.stringify({ view }) }); await size(980, 712); await point(WORD); await wait(500);
      seen.push([view, ...await run((h) => [Math.round(document.querySelector(".kp-scroll").getBoundingClientRect().bottom), innerHeight - h], high)]);
    }
    return [seen.every(([, words, land]) => words > 300 && words <= land), ...seen];
  });

  // the first row, and a list's first line, begin clear under the name at the top; the list's name is there once
  await check("one-name", async () => {
    const seen = [];
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) {
      await load({ "diary.style": style }); await size(980, 712); await point(WORD); await wait(200);
      const under = (what) => run((q) => { const r = document.createRange(); r.selectNodeContents(document.querySelector(q)); return Math.round(r.getBoundingClientRect().top - document.querySelector(".kp-head span").getBoundingClientRect().bottom); }, what);
      const a = await under(".kp-row .t"); await point(list("For the cottage")); await wait(200);
      seen.push([style, a, await under(".kp-sheet .cm-line"), await run(() => document.querySelector(".kp-sheet .cm-content").textContent.includes("For the cottage"))]);
    }
    return [seen.every((s) => s[1] >= 0 && s[1] < 40 && s[2] >= 0 && s[2] < 40 && !s[3]), ...seen];
  });

  // a row's "…" (and the right button): Rename and Delete, in the window and clear inside the page's edge
  await check("menu-edge", async () => {
    const bad = [];
    // (the tone changes no place: one each)
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) for (const tone of [style === "terminal" ? "dark" : "light"]) {
      await load({ "diary.style": style, "diary.theme": tone });
      for (const w of [420, 980]) {
        await size(w, 712); await wait(120); await point(WORD); await wait(150);
        await point(list("Films to see"), false); await wait(80); await point(`${list("Films to see")}.parentNode.querySelector(".more")`);
        const m = await run(() => { const p = document.querySelector(".kp-pop.on")?.getBoundingClientRect(), b = document.querySelector(".kp-back").getBoundingClientRect(), r = document.querySelector(".kp-row[aria-selected=true]").getBoundingClientRect();
          return p && { menu: menu().join(), left: p.left - b.left, right: b.right - p.right, near: Math.min(Math.abs(p.top - r.bottom), Math.abs(r.top - p.bottom)), inside: p.left >= 0 && p.right <= innerWidth && p.bottom <= innerHeight }; });
        if (!m || m.menu !== "Rename,Delete" || m.left < 12 || m.right < 0 || m.near > 24 || !m.inside) bad.push([style, tone, w, m]);
        await press("<Esc>"); if (!(await run(() => isOpen() && !menu().length))) bad.push([style, w, "Escape"]);
        await point(SHUT); await wait(250);
      }
    }
    await size(980);
    return [!bad.length, ...bad];
  });

  // the timeline opened over the page lies over it, all of its leaf in sight, in a window narrow enough for them to meet;
  // Escape closes the timeline first and gives the page back its place
  await check("under-timeline", async () => {
    const bad = [];
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) {
      await load({ "diary.style": style }); await size(760, 712); await point(WORD); await wait(150);
      await press("<C-g>"); await wait(400);
      const seen = await run(() => { const r = document.querySelector(".dt-leaf").getBoundingClientRect(), s = document.querySelector(".kp-sheet").getBoundingClientRect();
        const pts = [[r.left + 4, r.top + r.height / 2], [r.left + 4, r.top + 4], [r.left + r.width / 2, r.bottom - 4]];
        return { meet: r.left < s.right, seen: pts.every(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".dt")) }; });
      await press("<Esc>"); await wait(300);
      const after = await run(() => [isOpen(), where(), getComputedStyle(document.querySelector(".kp-sheet")).zIndex]);
      if (!seen.meet || !seen.seen || !after[0] || after[1] !== "lists") bad.push([style, seen, after]);
      await point(SHUT); await wait(250);
    }
    await size(980);
    return [!bad.length, ...bad];
  });

  // ---- a new list: nothing is saved until it has a name, and without one it goes again
  for (const keys of ["vim", "plain", "emacs"]) await check("new-" + keys, async () => {
    fs.writeFileSync(file, START); await load({ "diary.keys": keys });
    const was = disk(), seen = [];
    await point(WORD); await point(NEW);
    seen.push(await run(() => [document.activeElement.placeholder, document.querySelector("#mode").textContent, document.querySelector(".kp-head").textContent]));
    await wait(900);
    // Escape, a click on the page's own ground and closing it let it go, and nothing has been written
    const again = [];
    for (const how of [() => press("<Esc>"), () => point(`document.querySelector(".kp-head span")`), () => point(SHUT)]) {
      await how(); await wait(900);
      again.push([await run((t) => keptText() === t, START), disk() === was, await run(() => __puts)]);
      if (!(await run(() => isOpen()))) await point(WORD);
      await point(NEW);
    }
    // a name, Enter, and the first points
    await press("Birds seen<CR>heron<CR>wren"); await until(() => fs.readFileSync(file, "utf8").includes("wren"));
    const text = fs.readFileSync(file, "utf8");
    // a name that is there already is refused, and can be written on
    await point(NAME); await point(NEW); await press("birds SEEN<CR>"); await wait(100);
    seen.push(await run(() => [document.querySelector("#toast").textContent, document.activeElement.value, names().length]));
    // and one named and left with a click elsewhere: made, not gone into
    await run(() => { document.activeElement.value = ""; }); await press("Someday"); await point(SHUT); await until(() => fs.readFileSync(file, "utf8").includes("Someday"));
    const bare = fs.readFileSync(file, "utf8");
    await point(WORD); const all = await run(() => [names().join(), document.querySelector(".kp-sheet").dataset.at]);
    const ok = seen[0].join() === `Name this note,${keys === "vim" ? "INSERT" : ""},Notes` && again.every((a) => a[0] && a[1] && a[2] === 0)
      && text === START + "\n# Birds seen\n- heron\n- wren" && seen[1][0] === "You already have a note called Birds seen" && seen[1][1] === "birds SEEN" && seen[1][2] === 4
      && /- wren\n\n# Someday$/.test(bare.trimEnd()) && all.join("|") === "Quotes,Films to see,For the cottage,Birds seen,Someday,New note|all";
    return [ok, seen, again, text.slice(-60), bare.slice(-30), all];
  });
  // u on the first screen takes a new list with nothing in it away again: the page is as it was
  await check("undo", async () => {
    fs.writeFileSync(file, START); await load();
    await point(WORD); await point(NEW); await press("Birds<CR><Esc><C-h>"); const mid = await run(() => names().length); await press("u"); await wait(1200);
    const t = await run(() => keptText());
    return [mid === 5 && t === START && fs.readFileSync(file, "utf8") === START, mid, t.slice(-60)];
  });
  // another window saves while the new list waits for its name: its words come in, the empty name is saved nowhere
  await check("two", async () => {
    fs.writeFileSync(file, START); await load();
    await point(WORD); await point(NEW); await press("Bir");
    const theirs = START + "- Marmalade\n";
    fs.writeFileSync(file, theirs); await run(() => dispatchEvent(new Event("focus"))); await wait(600);
    const mid = await run(() => [keptText(), document.activeElement.value]);
    await press("ds<CR>jay"); await until(() => fs.readFileSync(file, "utf8").includes("jay"));
    const end = fs.readFileSync(file, "utf8");
    return [mid[0] === theirs && mid[1] === "Bir" && end === theirs + "\n# Birds\n- jay", mid, end.slice(-50)];
  });
  // forty lists: the row one is on is always in sight, clear of the name and the foot; and so is the choice in "Keep in"
  await check("many", async () => {
    fs.writeFileSync(file, Array.from({ length: 40 }, (_, i) => `# List ${i + 1}\n- a\n`).join("\n")); await load(); await size(980, 712);
    await point(WORD);
    const seen = [];
    for (const keys of ["G", "k", "20k", "gg", "15j"]) {
      await press(keys); await wait(60);
      seen.push(await run(() => { const r = document.querySelector(".kp-row[aria-selected=true]").getBoundingClientRect(), s = document.querySelector(".kp-scroll").getBoundingClientRect(), n = document.querySelector(".kp-head span").getBoundingClientRect(); return [r.top >= n.bottom - 1 && r.bottom <= s.bottom - 30, document.querySelector(".kp-row[aria-selected=true] .t").textContent]; }));
    }
    await press("<C-k>"); await wait(300); await run(() => { const v = dayV(); v.focus(); v.dispatch({ selection: { anchor: 0 }, scrollIntoView: true }); }); await press("<Esc>"); await wait(200);
    await run(() => dispatchEvent(Object.assign(new KeyboardEvent("keydown", { key: "K", code: "KeyK", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })))); await wait(300);
    const fits = () => run(() => { const p = document.querySelector(".kp-pop"), r = p.getBoundingClientRect(), n = p.querySelector(".kp-new").getBoundingClientRect(), s = p.querySelector("[aria-selected=true]").getBoundingClientRect(); return [r.top >= 0 && r.bottom <= innerHeight - 40, n.bottom <= r.bottom, s.top >= r.top && s.bottom <= r.bottom, p.querySelector("[aria-selected=true]").textContent]; });
    const a = await fits(); await press("<Up>"); const b = await fits(); await press("<Up>"); const c = await fits(); await press("<Esc>");
    return [seen.every((s) => s[0]) && seen.map((s) => s[1]).join() === "New note,List 40,List 20,List 1,List 16" && [a, b, c].every((x) => x[0] && x[1] && x[2]) && a[3] === "List 1" && b[3] === "New note" && c[3] === "List 40", seen, a, b, c];
  });

  // ---- the first time: no file, one line of what it is for, and nothing written until he writes
  await check("first", async () => {
    fs.rmSync(file, { force: true }); await load();
    const shown = () => run(() => document.querySelector(".kp-all").innerText.trim());
    await point(WORD); await wait(900); const a = await shown(), none = disk();
    await point(NEW); const b = await run(() => document.activeElement.placeholder); await wait(900); const still = disk();
    await press("<Esc>"); await wait(900); const c = await shown(), gone = disk(), puts = await run(() => __puts);
    await press("<CR>"); await press("Films<CR>Paterson"); await until(() => disk().includes("Paterson"));
    const text = disk().split("|")[0];
    return [/^For what stays: films, quotes, things to get\.\n+New note$/.test(a) && none === "none" && b === "Name this note" && still === "none" && c === a && gone === "none" && puts === 0 && text === "# Films\n- Paterson", a, none, b, still, c, gone, puts, text];
  });

  // ---- "Keep this" with the mouse: the ⋯ of a table (its row) and of a photo (its caption); the day stays as it is
  await check("keep", async () => {
    fs.writeFileSync(file, START); await load({ "diary.style": "modern" }); await size(1300);
    const day = path.join(diary, today.slice(0, 4), `${today}.md`), was = [fs.readFileSync(day, "utf8"), fs.statSync(day).mtimeMs].join("|"), seen = [];
    const keepThis = `[...document.querySelectorAll(".block-menu .it")].find((n) => n.textContent === "Keep this")`;
    for (const [over, more] of [[`document.querySelectorAll(".cm-tbl td")[3]`, `document.querySelector(".cm-tbl .block-more")`], [`document.querySelector(".cw-photo img, .cw-photo .frame")`, `document.querySelector(".cw-photo .block-more")`]]) {
      await run(`() => { ${over}.scrollIntoView({ block: "center" }); }`); await wait(300);
      await point(over, false); await wait(200); await point(more); await point(keepThis); await wait(300);
      seen.push(await run(() => [document.querySelector(".kp-pop.on p")?.textContent, menu()]));
      await point(row("For the cottage")); await wait(1200);
    }
    const text = fs.readFileSync(file, "utf8"), now = [fs.readFileSync(day, "utf8"), fs.statSync(day).mtimeMs].join("|"), link = ` \\[\\d+ \\w+\\]\\(${today}\\.md\\)`;
    return [seen.every((s) => s[0] === "Keep in" && s[1].join() === "Quotes,Films to see,For the cottage,New note") && new RegExp(`the grey one\\n- Tue, 7 h${link}\\n- The weir at four${link}`).test(text) && now === was, seen, text.slice(-140), now === was];
  });
  // a line kept in a list with only an empty point goes into that point
  await check("keep-in-empty", async () => {
    fs.writeFileSync(file, "# Birds\n- \n\n# Films\n- a\n"); await load();
    await run(() => { const v = dayV(); v.focus(); v.dispatch({ selection: { anchor: 0 } }); });
    await run(() => { const v = dayV(); v.dispatch({ changes: { from: v.state.doc.line(1).to, insert: "\n" }, selection: { anchor: v.state.doc.line(1).to + 1 } }); });
    await press("i/keep"); await wait(250); const hint = await run(() => document.querySelector(".pop.slash")?.textContent || "");
    await press("<CR>"); await wait(400); await press("<CR>"); await wait(1000);
    const text = fs.readFileSync(file, "utf8");
    return [/^# Birds\n- The house is quiet\. \[[^\]]+\]\([^)]+\)\n\n# Films\n- a\n$/.test(text) && hint.includes("to a note") && !hint.includes("Kept"), text, hint];
  });
  if (errors.length) out.errors = [false, ...errors];
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(out));
process.exit(0);
