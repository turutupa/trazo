// node page.mjs <browser> <address> < {mode: [[text with |, keys], …]}: presses real keys in the real page, headless, and
// prints what each case became: [text with |, how many cursors]. Keys are written as vim does: <C-b>, <Esc>; <Held-C-b>
// is a key held down. A mode is "vim", "plain" or "emacs", with " near" after it where the marks are to show (Settings →
// Show marks), or " md" for the markdown of what came out as well. A case that ends in "seen" gives what can be read on each
// line too. Nothing but node and the browser is needed (test_writing.py starts this).
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = JSON.parse(fs.readFileSync(0, "utf8")), profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-page-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
  "--password-store=basic", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
// (without --password-store the browser can wait for ever for the desktop's keyring)
// Whatever happens, the browser goes when this does: after a failure, when stopped, and when nothing answers.
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
browser.on("error", stop);
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.TRAZO_PAGE_SECONDS || 100));
let out = {}, failed = null;
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map(), errors = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) asked.get(m.id)(m); else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.description || a.value).join(" ")); };      // (an editor's own failures are only written there)
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  const VK = { Esc: ["Escape", 27], CR: ["Enter", 13, "\r"], BS: ["Backspace", 8], Down: ["ArrowDown", 40], Up: ["ArrowUp", 38], Left: ["ArrowLeft", 37], Right: ["ArrowRight", 39], Home: ["Home", 36], End: ["End", 35], Del: ["Delete", 46], Dot: [".", 190], Tab: ["Tab", 9] };
  const press = async (keys) => {
    for (const k of keys.match(/<[\w-]+>|[^]/gu) || []) {
      const [, held, ctrl, shift, name] = /^<(Held-)?(C-)?(S-)?(\w+)>$/.exec(k) || [, , , , k], [key, code, text] = VK[name] || [name, /[a-z0-9]/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0, ctrl ? undefined : name];
      const e = { key, code: /^[a-z]$/i.test(name) ? "Key" + name.toUpperCase() : key, windowsVirtualKeyCode: code, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0), text };
      for (let i = 0; i < (held ? 2 : 1); i++) await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", autoRepeat: i > 0, ...e });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
    }
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const [name, list] of Object.entries(cases)) {
    const [mode, more] = name.split(" "), marks = more === "near" ? "near" : "never", prefs = { "diary.keys": mode, "diary.marks": marks };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prefs) });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `Object.entries(${JSON.stringify(prefs)}).forEach((p) => localStorage.setItem(...p)); window.__cwStart = Date.now() - 6000;` });     // (and no opening scene)
    await send("Page.navigate", { url: `${address}/?${mode}${marks}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run((m) => location.search === m && !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content"), `?${mode}${marks}`).catch(() => false)) break; }
    if (errors.length) throw new Error(errors[0]);
    await wait(300);
    out[name] = [];
    for (const [from, keys, height] of list) {
      await press("<Esc><Esc>");
      await run((s) => {
        window.card ||= () => { const c = document.querySelector(".day.today .cm-content"); return c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view; };
        const v = card(); let at = s.indexOf("|"); v.focus();
        // (without marks the place is not the one in the markdown: read there with a sign in it)
        if (localStorage.getItem("diary.marks") !== "near" && /[*_~`\\]/.test(s)) { trazoMd.set(v, s.replace("|", "\u2038")); at = v.state.doc.toString().indexOf("\u2038"); trazoMd.set(v, s.replace("|", "")); }
        else { if (trazoMd.of(v) !== v.state.doc.toString()) trazoMd.set(v, ""); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: s.replace("|", "") } }); }
        v.dispatch({ selection: { anchor: at } });
      }, from);
      if (/u$/.test(keys)) await wait(510);          // (what is typed now is not the same step for undo)
      if (height === "moved") await run(() => { const v = card(), c = v.coordsAtPos(v.state.selection.main.head); scrollBy({ top: c.top - innerHeight * .8, behavior: "instant" }); });
      if (height === "high") { await wait(100); await run(() => { const v = card(), c = v.coordsAtPos(v.state.selection.main.head); let room = document.querySelector("#test-room"); if (!room) { room = document.createElement("div"); room.id = "test-room"; room.style.height = "100vh"; document.querySelector("#days").after(room); } scrollBy({ top: (c.top + c.bottom) / 2 - 40 - (innerHeight - 84) * .3, behavior: "instant" }); }); await wait(100); }
      if (height?.menu) {          // (typed only once the page has taken its new size, with the line low in the window)
        await send("Emulation.setDeviceMetricsOverride", { width: 760, height: height.menu, deviceScaleFactor: 1, mobile: false });
        for (let i = 0, was = ""; i < 60; i++) { await wait(150); const now = await run(() => { const v = card(), y = v.coordsAtPos(v.state.selection.main.head)?.top; scrollBy({ top: y - innerHeight * .7, behavior: "instant" }); return [innerHeight, Math.round(y)].join(); }); if (now === was && now.startsWith(`${height.menu},`)) break; was = now; }
      }
      await press(keys); await wait(20);
      // (the cursor goes elsewhere while the page is still on its way)
      if (height === "moved") await run(() => { const v = card(), { doc, selection } = v.state; v.dispatch({ selection: { anchor: doc.line(doc.lineAt(selection.main.head).number + 3).from } }); });
      out[name].push(await run((md) => { const { doc, selection } = card().state, h = selection.main.head, s = doc.toString(); return [`${s.slice(0, h)}|${s.slice(h)}`, selection.ranges.length, ...(md ? [trazoMd.of(card())] : [])]; }, more === "md"));
      // (asked for its menu: the side it opened on, whether it keeps clear of its line and the window's edges, and how much of its list shows)
      if (height?.menu) { await wait(700); out[name].at(-1).push(await run(() => { const v = card(), c = v.coordsAtPos(v.state.selection.main.head), p = document.querySelector(".pop.slash"), r = p.getBoundingClientRect(); return [p.classList.contains("up") ? "up" : "down", (r.top >= c.bottom || r.bottom <= c.top) && r.top >= 0 && r.bottom <= innerHeight, p.querySelector(".slash-list").clientHeight >= 96]; })); continue; }
      // (asked for its height: how far down the window the cursor's line rests, in %, and whether the page is still)
      // (or for a box ticked away from the cursor: how far the page moved)
      // (or for its cursor as the card is left: there before, and gone at once, not a frame later)
      if (height === "left") { out[name].at(-1).push(await run(() => { const v = card(), shown = () => getComputedStyle(v.dom.querySelector(".cm-fat-cursor")).display !== "none", was = shown(); v.contentDOM.blur(); return [was, shown()]; })); continue; }
      if (height === "seen") {
        await wait(60);
        out[name].at(-1).push(await run(() => [...document.querySelectorAll(".day.today .cm-line")].map((l) => {
          const c = l.cloneNode(true), all = l.querySelectorAll("*");
          [...c.querySelectorAll("*")].forEach((el, i) => { const s = getComputedStyle(all[i]); if (s.opacity === "0" || s.color === "rgba(0, 0, 0, 0)") el.textContent = ""; });
          return c.textContent;
        })));
      } else if (height === "tick") {
        await wait(700);
        out[name].at(-1).push(await run(() => { scrollBy({ top: document.querySelector(".day.today .cm-content").getBoundingClientRect().top - 200, behavior: "instant" }); window.was = scrollY; const box = document.querySelector(".day.today .task-box"); box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); return card().state.doc.line(1).text; }));
        await wait(700); out[name].at(-1).push(await run(() => scrollY - window.was));
      } else if (height) { await wait(700); out[name].at(-1).push(await run(() => { const v = card(), c = v.coordsAtPos(v.state.selection.main.head); return Math.round(((c.top + c.bottom) / 2 - 40) / (innerHeight - 84) * 100); })); }
      if (errors.length) throw new Error(`${from} ${keys}: ${errors[0]}`);
    }
  }
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(out));
process.exit(0);
