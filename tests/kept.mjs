// node kept.mjs <browser> <address> <diary folder> <{today, before} as JSON>: Kept in the real page, headless, with real
// keys, in each key mode. Prints {check: [ok, what was seen…]} for test_kept.py. The diary it is given has today (a line
// and a task), a day two days before, and a kept.md with three lists (Quotes, Films to see, For the cottage).
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address, diary, datesJson] = process.argv.slice(2), dates = JSON.parse(datesJson), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-kept-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
  "--password-store=basic", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); console.log(JSON.stringify(out)); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
browser.on("error", stop);
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.TRAZO_PAGE_SECONDS || 280));
const out = {}, dayFile = path.join(diary, dates.today.slice(0, 4), `${dates.today}.md`);
const onDisk = async () => (await (await fetch(`${address}/api/kept`)).json()).text;
const fileState = () => { const s = fs.statSync(dayFile); return [fs.readFileSync(dayFile, "utf8"), s.mtimeMs]; };
let port;

// One tab: its own connection, evaluate, and keys pressed as a person would (<C-h>, <C-S-K>, <CR>, <Esc>)
async function tab(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl), asked = new Map(), errors = [];
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  // (an editor's own failures are only written to the console: those count too)
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) asked.get(m.id)?.(m);
    else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.description || a.value).join(" "));
  };
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const VK = { Esc: ["Escape", 27], CR: ["Enter", 13, "\r"], BS: ["Backspace", 8], Down: ["ArrowDown", 40], Up: ["ArrowUp", 38], Tab: ["Tab", 9] };
  const press = async (keys) => {
    for (const k of keys.match(/<[\w-]+>|[^]/gu)) {
      const [, ctrl, shift, name] = /^<(C-)?(S-)?(\w+)>$/.exec(k) || [, , , k], [key, code, text] = VK[name] || [name, /^[a-z0-9]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0, ctrl ? undefined : name];
      const e = { key, code: /^[a-z]$/i.test(name) ? "Key" + name.toUpperCase() : key, windowsVirtualKeyCode: code, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0), text };      // (emacs reads the code)
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...e });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
    }
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false });
  // every request the page makes, and the helpers the checks share
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cwStart = Date.now() - 6000; if (!window.__req) { window.__req = []; const f = window.fetch; window.fetch = (u, o) => { __req.push((o?.method || "GET") + " " + u); return f(u, o); }; }
    window.asideLeft = () => (localStorage.getItem("diary.keptUnsaved") || "") + (localStorage.getItem("diary.unsaved") || "") || null;      // (what is put aside: where a version before the saver put it, and where the saver does)
    window.asideClear = () => { localStorage.removeItem("diary.keptUnsaved"); localStorage.removeItem("diary.unsaved"); };
    window.viewOf = (c) => c && (c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view);
    window.dayV = () => viewOf(document.querySelector(".day.today .cm-content"));
    window.keptV = () => viewOf(document.querySelector(".kp-sheet .cm-content"));
    // (the whole page as it would be saved; and one list of it opened by a click on its row: the one called so, the last)
    window.keptText = () => document.querySelector(".kp-sheet")?.text?.() ?? null;
    window.at = () => document.querySelector(".kp-sheet").dataset.at;
    window.rows = () => [...document.querySelectorAll(".kp-row:not(.kp-new)")];
    window.openRow = (k) => { if (at() === "one") document.querySelector(".kp-head").click(); rows().at(k).click(); return keptV(); };
    window.lastList = () => { const v = openRow(-1); v.dispatch({ selection: { anchor: v.state.doc.length } }); return v; };
    window.where = () => document.activeElement?.closest?.(".kp-sheet") ? "kept" : document.activeElement?.closest?.("section.entries")?.dataset.date || "none";
    window.isOpen = () => !!document.querySelector(".kp-sheet")?.classList.contains("on");
    window.curLine = () => { const v = keptV(); return v.state.doc.lineAt(v.state.selection.main.head).text; };
    window.toLine = (text, end) => { const L = keptText().split("\\n"), n = L.findIndex((l) => l === text || l.endsWith(text.slice(2))); if (n < 0) return false; const v = openRow(L.slice(0, n + 1).filter((l) => /^# +\\S/.test(l)).length - 1), d = v.state.doc; for (let n = 1; n <= d.lines; n++) if (d.line(n).text === text || d.line(n).text.endsWith(text.slice(2))) { v.focus(); v.dispatch({ selection: { anchor: end ? d.line(n).to : d.line(n).from + (/^- \\[[ x]\\] /.test(text) ? 6 : /^- /.test(text) ? 2 : 0) } }); return true; } return false; };
    window.cursors = () => [...document.querySelectorAll(".cm-editor")].filter((e) => [...e.querySelectorAll(".cm-cursor, .cm-fat-cursor")].some((c) => c.checkVisibility() && getComputedStyle(c).display !== "none")).length;` });
  const load = async (mode) => {
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ "diary.keys": mode }) });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("diary.keys", ${JSON.stringify(mode)});` });
    await send("Page.navigate", { url: `${address}/?${mode}${Math.random()}` });
    await settle();
  };
  const settle = async () => {
    for (let i = 0; i < 100; i++) { await wait(100); if (await run(() => !document.querySelector("#opening") && !!window.dayV?.() && !!document.querySelector(".kp-word")).catch(() => false)) break; }
    await wait(300);
  };
  // the cursor at the end of today's first line, in the day
  const inDay = (line = 1) => run((n) => { const v = dayV(); v.focus(); v.dispatch({ selection: { anchor: v.state.doc.line(n).to } }); }, line);
  const until = async (f, ms = 3000) => { for (let t = 0; t < ms; t += 50) { if (await run(f).catch(() => false)) return true; await wait(50); } return false; };
  return { send, run, press, load, settle, inDay, until, errors, ws };
}

const only = process.env.KEPT_ONLY?.split(",");          // (while working on a few: the others are not run)
async function check(name, f) {
  if (only && !only.includes(name)) return;
  try { out[name] = await f(); } catch (e) { out[name] = [false, String(e?.stack || e)]; }
}

let failed = null;
try {
  // ---- two windows joined (src/lists.js, plain text): each case in both orders of saving, base → what A and B made of it
  await check("merge-cases", async () => {
    const { merge } = await import(new URL("../src/lists.js", import.meta.url));
    const cases = [
      // A begins a list after the last one, B adds a point to that last one: the point stays in its list (code 4)
      ["# Books\n- Emma", "# Books\n- Emma\n\n# Films\n- Arrival", "# Books\n- Emma\n- Dune", "# Books\n- Emma\n- Dune\n\n# Films\n- Arrival"],
      ["# Books\n- Emma\n", "# Books\n- Emma\n\n# Films\n- Arrival\n", "# Books\n- Emma\n- Dune\n", "# Books\n- Emma\n- Dune\n\n# Films\n- Arrival\n"],
      // A takes Tea away, B makes Coffee a second Tea: one Tea stays (code 3)
      ["# Drinks\n- Tea\n- Coffee", "# Drinks\n- Coffee", "# Drinks\n- Tea\n- Tea", "# Drinks\n- Tea"],
      // empty points, the same line twice: each fills one
      ["# Todo\n- [ ] \n- [ ] ", "# Todo\n- [ ] milk\n- [ ] ", "# Todo\n- [ ] \n- [ ] eggs", ["# Todo\n- [ ] eggs\n- [ ] milk", "# Todo\n- [ ] milk\n- [ ] eggs"]],
      // blank lines: a point added in one list, a list added after the last
      ["# A\n- one\n\n# B\n- two", "# A\n- one\n- three\n\n# B\n- two", "# A\n- one\n\n# B\n- two\n\n# C\n- four", "# A\n- one\n- three\n\n# B\n- two\n\n# C\n- four"],
      // a line taken away between blank lines on one side, one added at the end on the other
      ["a\n\nb\n\nc", "a\n\nc", "a\n\nb\n\nc\nd", "a\n\nc\nd"],
      // the same point added on both sides comes once, what only one added stays
      ["# A\n- x", "# A\n- x\n- y\n- z", "# A\n- x\n- y", "# A\n- x\n- y\n- z"],
      // two points added to one list, one on each side: both
      ["# A\n- x", "# A\n- x\n- t", "# A\n- x\n- m", ["# A\n- x\n- m\n- t", "# A\n- x\n- t\n- m"]],
      // the same point under two names is two points (code 3 of review 1)
      ["# Q\n- a\n", "# Q\n- a\n\n# Books\n- Dune\n", "# Q\n- a\n\n# Films\n- Dune\n", ["# Q\n- a\n\n# Films\n- Dune\n\n# Books\n- Dune\n", "# Q\n- a\n\n# Books\n- Dune\n\n# Films\n- Dune\n"]],
      // a second Tea added where one was: two
      ["# Drinks\n- Tea", "# Drinks\n- Tea\n- Tea", "# Drinks\n- Tea\n- Milk", ["# Drinks\n- Tea\n- Milk\n- Tea", "# Drinks\n- Tea\n- Tea\n- Milk"]],
      // A moves a list up, B adds a point to it and to another: the new order, and both points in their lists
      ["# A\n- one\n\n# B\n- two\n\n# C\n- three\n", "# C\n- three\n\n# A\n- one\n\n# B\n- two\n", "# A\n- one\n- more\n\n# B\n- two\n\n# C\n- three\n- four\n", "# C\n- three\n- four\n\n# A\n- one\n- more\n\n# B\n- two\n"],
      // A renames a list, B adds a point to it: one list, with the new name and the point
      ["# A\n- one\n- uno\n\n# B\n- two\n", "# Alpha\n- one\n- uno\n\n# B\n- two\n", "# A\n- one\n- uno\n- more\n\n# B\n- two\n", "# Alpha\n- one\n- uno\n- more\n\n# B\n- two\n"],
      // A deletes a list B has not touched: it is gone; one B has written in: it stays, with everything in it
      ["# A\n- one\n\n# B\n- two\n", "# A\n- one\n", "# A\n- one\n- more\n\n# B\n- two\n", "# A\n- one\n- more\n"],
      ["# A\n- one\n\n# B\n- two\n", "# A\n- one\n", "# A\n- one\n\n# B\n- two\n- more\n", "# A\n- one\n\n# B\n- two\n- more\n"],
      // A moves a list, B makes one: both
      ["# A\n- one\n\n# B\n- two\n", "# B\n- two\n\n# A\n- one\n", "# A\n- one\n\n# B\n- two\n\n# C\n- new\n", ["# B\n- two\n\n# C\n- new\n\n# A\n- one\n", "# B\n- two\n\n# A\n- one\n\n# C\n- new\n"]],
      // what stands in no list, written on by one while the other moves lists
      ["loose\n\n# A\n- one\n\n# B\n- two\n", "loose\n\n# B\n- two\n\n# A\n- one\n", "loose\nmore\n\n# A\n- one\n\n# B\n- two\n", "loose\nmore\n\n# B\n- two\n\n# A\n- one\n"],
    ];
    const bad = [];
    for (const [base, a, b, want] of cases) {
      const ok = [].concat(want);
      // A saved first: B's save is refused and joined (mine = B, theirs = A); and the other way round
      for (const got of [merge(base, b, a), merge(base, a, b)]) if (!ok.includes(got)) bad.push([base, a, b, got]);
    }
    return [!bad.length, ...bad];
  });

  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const first = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const A = await tab(first);
  let [dayBefore, mtimeBefore] = fileState();

  // ---- plain keys first, on a page where Kept has never been opened
  await A.load("plain");
  await check("closed", async () => {
    const seen = await A.run(() => [!document.querySelector(".kp-sheet .cm-editor"), !__req.some((r) => r.includes("/api/kept")),
      document.querySelector("#bar .kp-word").textContent, getComputedStyle(document.querySelector("#bar .kp-word")).opacity, document.querySelector(".kp-word").getAttribute("aria-expanded"), document.querySelector(".kp-word").hasAttribute("title")]);
    return [seen[0] && seen[1] && seen[2] === "Notes" && seen[3] === "1" && seen[4] === "false" && !seen[5], ...seen];
  });
  await check("not-counted", async () => {
    const before = await A.run(() => document.querySelector("#status").textContent);
    await A.inDay(); await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept");
    await A.run(() => { lastList(); });
    await A.press("<CR>one two three four"); await wait(1000);
    const after = await A.run(() => document.querySelector("#status").textContent);
    const disk = await onDisk();
    return [before === after && /\d+ words? today/.test(after) && disk.includes("one two three four"), before, after];
  });
  await check("hl-plain", async () => {
    const seen = [];
    await A.inDay(); await A.press("<C-h>"); await wait(150); seen.push(await A.run(() => [where(), isOpen()]));
    await A.press("<C-l>"); await wait(150); seen.push(await A.run(() => where()));
    await A.press("<C-k>"); await wait(400); seen.push(await A.run(() => isOpen()));
    await A.press("<C-k>"); await wait(150); seen.push(await A.run(() => [where(), isOpen()]));
    // Ctrl+Shift+K is still CodeMirror's "delete the line" in a day
    await A.run(() => { const v = dayV(); v.focus(); v.dispatch({ changes: { from: v.state.doc.length, insert: "\nscratch" }, selection: { anchor: v.state.doc.length + 8 } }); });
    await A.press("<C-S-K>"); await wait(150);
    seen.push(await A.run(() => [dayV().state.doc.toString().includes("scratch"), !!document.querySelector(".kp-pop.on")]));
    await A.run(() => { const v = dayV(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: v.state.doc.toString().replace(/\n?scratch$/, "") } }); });
    const ok = seen[0][0] === "kept" && seen[0][1] && seen[1] === dates.today && seen[2] === true && seen[3][0] === dates.today && !seen[3][1] && !seen[4][0] && !seen[4][1];
    return [ok, ...seen];
  });
  // typed right after opening (Enter goes into the first list), and right before the page goes: both are there after a reload
  await check("quick", async () => {
    await A.load("plain");
    await A.inDay(); await A.press("<C-k><CR>Hello ");
    await A.until(() => isOpen());
    await A.press("now"); await A.send("Page.reload"); await A.settle();
    await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept");
    const t = await A.run(() => keptText()), disk = await onDisk();
    return [t.includes("Hello now") && disk.includes("Hello now"), t.split("\n").slice(0, 3)];
  });

  // Show marks goes from Near to Never while the cursor is between a heading's signs: it goes on to the words
  await check("marks-setting", async () => {
    const show = (name) => A.run((n) => { document.querySelector("#open-settings").click(); [...document.querySelectorAll("#marks button, #marks [role=radio]")].find((b) => b.textContent.trim().startsWith(n)).click(); document.querySelector("#settings-close").click(); }, name);
    if (!(await A.run(() => isOpen()))) { await A.inDay(); await A.press("<C-k>"); await A.until(() => isOpen()); }
    await show("Near"); await wait(500);
    await A.run(() => { const v = lastList(), n = v.state.doc.length; v.focus(); v.dispatch({ changes: { from: n, insert: "\n## text" } }); v.dispatch({ selection: { anchor: n + 2 } }); });
    const near = await A.run(() => keptV().state.selection.main.head - keptV().state.doc.lineAt(keptV().state.selection.main.head).from);
    await show("Never"); await wait(500);
    await A.run(() => keptV().focus()); await A.press("X");
    const line = await A.run(() => curLine());
    await A.run(() => { const v = keptV(), l = v.state.doc.lineAt(v.state.selection.main.head); v.dispatch({ changes: { from: l.from - 1, to: l.to } }); });
    return [near === 1 && line === "## Xtext", near, line];
  });

  // ---- emacs keeps its Ctrl+K (kill line), Ctrl+L and Ctrl+H
  await A.load("emacs");
  await check("hl-emacs", async () => {
    // Kept takes none of the three: each goes on through the day's editor to the window (what Emacs then does with
    // it is its own business), and Kept stays shut
    const was = await A.run(() => { window.__through = []; addEventListener("keydown", (e) => { if (e.ctrlKey) __through.push(e.key); }); return dayV().state.doc.toString(); });
    await A.inDay();
    await A.press("<C-h>"); await A.press("<C-l>"); await A.press("<C-k>"); await wait(400);
    const seen = await A.run(() => [where(), isOpen(), __through]);
    await A.run((t) => { const v = dayV(); if (v.state.doc.toString() !== t) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); }, was);
    return [seen[0] === dates.today && !seen[1] && seen[2].join() === "h,l,k", ...seen];
  });
  // the word at the foot does not name Ctrl+K to assistive technology where Ctrl+K kills a line
  await check("emacs-word", async () => {
    const seen = await A.run(() => document.querySelector(".kp-word").getAttribute("aria-keyshortcuts"));
    return [seen === null, seen];
  });

  // ---- vim
  await A.load("vim");
  await check("open-close", async () => {
    const seen = [];
    await A.inDay(); await A.press("<Esc><C-k>"); await A.until(() => isOpen() && where() === "kept"); seen.push(await A.run(() => [isOpen(), where(), keptText().split("\n")[0]]));
    await A.press("<Esc>"); await wait(400); seen.push(await A.run(() => [isOpen(), where(), document.documentElement.dataset.kp ?? null]));
    await A.run(() => document.querySelector(".kp-word").click()); await wait(300); seen.push(await A.run(() => [isOpen(), document.querySelector(".kp-word").getAttribute("aria-expanded")]));
    await A.run(() => document.querySelector(".kp-word").click()); await wait(400); seen.push(await A.run(() => [isOpen(), document.querySelector(".kp-word").getAttribute("aria-expanded")]));
    const ok = seen[0][0] && seen[0][1] === "kept" && seen[0][2] === "# Quotes" && !seen[1][0] && seen[1][1] === dates.today && seen[1][2] === null && seen[2][0] && seen[2][1] === "true" && !seen[3][0] && seen[3][1] === "false";
    return [ok, ...seen];
  });
  await check("hl-vim", async () => {
    const seen = [];
    await A.inDay(); await A.press("<Esc><C-h>"); await wait(200); seen.push(await A.run(() => [where(), isOpen(), document.documentElement.dataset.kp]));
    await A.press("<C-l>"); await wait(200); seen.push(await A.run(() => where()));
    await A.press("i"); await A.press("<C-h>"); await wait(200); seen.push(await A.run(() => where()));        // (in the middle of writing)
    await A.press("<C-l>"); await wait(200); seen.push(await A.run(() => [where(), document.querySelector("#mode").textContent]));
    // back in the list he was in, where he was; once more, and all of them, that one chosen; and to the day from there
    await A.run(() => { toLine("- [ ] Paterson"); }); await A.press("<C-l>"); await wait(200); await A.press("<Esc><C-h>"); await wait(200); seen.push(await A.run(() => [where(), at(), curLine()]));
    await A.press("<C-h>"); await wait(200); seen.push(await A.run(() => [where(), at(), document.querySelector(".kp-row[aria-selected=true] .t").textContent]));
    await A.press("<C-l>"); await wait(200); seen.push(await A.run(() => where()));
    const ok = seen[0][0] === "kept" && seen[0][1] && seen[1] === dates.today && seen[2] === "kept" && seen[3][0] === dates.today && seen[3][1] === "INSERT" && seen[4].join() === "kept,one,- [ ] Paterson" && seen[5].join() === "kept,all,Films to see" && seen[6] === dates.today;
    return [ok, ...seen];
  });
  // all lists by keyboard: the rows, their moves, Enter into one, k to its name and Enter back out
  await check("all-lists", async () => {
    const seen = [], on = () => A.run(() => document.querySelector(".kp-row[aria-selected=true] .t").textContent);
    await A.inDay(); await A.press("<C-k>"); await wait(200); await A.press("gg");
    seen.push(await A.run(() => [...document.querySelectorAll(".kp-row")].map((n) => [n.querySelector(".t").textContent, n.querySelector(".n")?.textContent ?? ""].join(" ").trim())));
    seen.push(await A.run(() => [where(), at(), cursors(), document.activeElement.className]));
    await A.press("j<C-n>k<Down>"); seen.push(await on());
    await A.press("G"); seen.push(await on()); await A.press("3k"); seen.push(await on()); await A.press("2j");
    await A.press("<CR>"); await wait(200); seen.push(await A.run(() => [where(), at(), curLine(), document.querySelector(".kp-head span").textContent]));
    await A.press("k"); await wait(100); seen.push(await A.run(() => document.activeElement.className));
    await A.press("<CR>"); await wait(100); seen.push([await on(), await A.run(() => at())]);
    await A.press("<Up>l"); await wait(200); seen.push(await A.run(() => curLine()));
    const ok = seen[0].join() === "Quotes 1,Films to see 2,For the cottage 2,New note" && seen[1].join() === "kept,all,0,kp-all" && seen[2] === "For the cottage" && seen[3] === "New note" && seen[4] === "Quotes"
      && seen[5].slice(0, 2).join() === "kept,one" && seen[5][2].startsWith("- Oil for the hinge") && seen[5][3] === "For the cottage" && seen[6] === "kp-head" && seen[7].join() === "For the cottage,all" && seen[8] === "- [ ] Paterson";
    return [ok, ...seen];
  });
  await check("braces", async () => {
    await A.run(() => toLine("- It was the right blue all along."));
    const seen = [];
    for (const k of ["}", "}", "{", "{", "{"]) { await A.press(k); await wait(450); seen.push(await A.run(() => curLine())); }
    const ok = seen[0] === "- [ ] Paterson" && seen[1].startsWith("- Oil") && seen[2] === "- [ ] Paterson" && seen[3].endsWith("It was the right blue all along.") && seen[4] === seen[3];
    return [ok, ...seen];
  });
  await check("tick", async () => {
    await A.run(() => toLine("- [ ] Paterson")); await A.press("<C-CR>"); await wait(100);
    const a = await A.run(() => curLine());
    await A.run(() => { const all = [...document.querySelectorAll(".kp-sheet .task-box")], b = all.find((x) => x.closest(".cm-line")?.textContent.includes("Columbus"));
      if (!b) throw new Error("no box: " + isOpen() + " " + [...document.querySelectorAll(".kp-sheet .cm-line")].map((x) => x.outerHTML).join("|").slice(0, 1500)); b.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); });
    await wait(900);
    const t = await A.run(() => keptText()), disk = await onDisk();
    return [a === "- [x] Paterson" && t.includes("- [ ] Columbus") && disk.includes("- [x] Paterson\n- [ ] Columbus"), a];
  });
  await check("gx", async () => {
    await A.run(() => toLine(keptText().split("\n").find((l) => l.startsWith("- Oil"))));
    await A.press("gx"); await wait(1200);
    const w = await A.run(() => [where(), isOpen(), document.documentElement.dataset.kp ?? null]);
    return [w[0] === dates.before, ...w];
  });
  await A.press("<Esc>");
  await check("one-cursor", async () => {
    const seen = [];
    await A.inDay(); await A.press("<Esc>"); await wait(100);
    seen.push(await A.run(() => cursors()));
    await A.press("<C-h>"); seen.push(await A.run(() => [where(), cursors()]));
    await wait(200); seen.push(await A.run(() => cursors()));
    await A.press("<C-l>"); seen.push(await A.run(() => [where(), cursors()]));
    await wait(200); seen.push(await A.run(() => cursors()));
    await A.press("i"); await A.press("<C-h>"); await wait(200); seen.push(await A.run(() => [where(), cursors()]));
    await A.press("<C-l>"); await wait(200); seen.push(await A.run(() => cursors())); await A.press("<Esc>");
    return [seen[0] === 1 && seen[1][1] <= 1 && seen[2] === 1 && seen[3][1] <= 1 && seen[4] === 1 && seen[5][0] === "kept" && seen[5][1] === 1 && seen[6] === 1, ...seen];
  });
  // keeping: the line one stands on, the words selected, and from the slash menu. The day is only read.
  await A.press("<C-k>"); await wait(1500);
  [dayBefore, mtimeBefore] = fileState();
  await A.run(() => { __req.length = 0; });
  await check("keep-line", async () => {
    // (the list last opened is the one offered first)
    await A.run(() => { toLine("- It was the right blue all along."); });
    await A.inDay(); await A.press("<Esc>0"); await A.press("<C-S-K>"); await wait(400);
    const menu = await A.run(() => [document.querySelector(".kp-pop.on p")?.textContent, [...document.querySelectorAll(".kp-pop.on [data-i]")].map((n) => n.textContent)]);
    await A.press("<CR>"); await wait(1000);
    const disk = await onDisk(), re = new RegExp(`^- .*It was the right blue all along\\.\\n- The house is quiet\\. \\[\\d+ \\w+\\]\\(${dates.today}\\.md\\)$`, "m");
    return [menu[0] === "Keep in" && menu[1].join() === "Quotes,Films to see,For the cottage,New note" && re.test(disk) && (await A.run(() => where())) === dates.today, menu, disk.split("\n").slice(0, 5)];
  });
  await check("keep-words", async () => {
    await A.run(() => { const v = dayV(); v.focus(); v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf("quiet") } }); });
    await A.press("ve<C-S-K>"); await wait(400);
    const first = await A.run(() => document.querySelector(".kp-pop.on [aria-selected=true]")?.textContent);
    await A.press("j"); await A.press("<CR>"); await wait(1000);
    const disk = await onDisk(), mode = await A.run(() => document.querySelector("#mode").textContent);
    return [first === "Quotes" && new RegExp(`^- \\[ \\] quiet \\[\\d+ \\w+\\]\\(${dates.today}\\.md\\)$`, "m").test(disk) && mode === "NORMAL", first, mode];
  });
  await check("keep-slash", async () => {
    await A.inDay(2); await A.press("<Esc>"); await A.run(() => { const v = dayV(); v.dispatch({ selection: { anchor: v.state.doc.line(2).from } }); });
    await A.press("i/keep"); await wait(250);
    const offered = await A.run(() => document.querySelector(".pop.slash")?.textContent.includes("Keep this"));
    await A.press("<CR>"); await wait(500);
    const menu = await A.run(() => document.querySelector(".kp-pop.on p")?.textContent ?? null);
    await A.press("<CR>"); await wait(1000); await A.press("<Esc>");
    const disk = await onDisk(), day = await A.run(() => dayV().state.doc.toString());
    return [offered && menu === "Keep in" && (disk.match(/The house is quiet\./g) || []).length === 2 && day === dayBefore.replace(/\r\n/g, "\n").replace(/\n$/, ""), offered, menu, day];
  });
  await check("day-untouched", async () => {
    await wait(1200);
    const [now, mtime] = fileState(), puts = await A.run(() => __req.filter((r) => r.startsWith("PUT /api/day")));
    return [now === dayBefore && mtime === mtimeBefore && !puts.length, puts, mtime - mtimeBefore];
  });

  // ---- two windows: what each writes is kept, and a window closed unsaved loses nothing
  const made = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  const B = await tab(made);
  await check("two", async () => {
    await A.load("plain"); await B.load("plain");
    for (const T of [A, B]) { await T.inDay(); await T.press("<C-k>"); await T.until(() => isOpen() && where() === "kept"); }
    await A.run(() => { toLine("- It was the right blue all along.", true); });
    await B.run(() => { toLine("- [ ] Columbus", true); });
    await A.press("<CR>Alpha line"); await B.press("<CR>Beta line");
    await wait(2500);
    const disk = await onDisk(), b = await B.run(() => keptText());
    await A.run(() => dispatchEvent(new Event("focus"))); await wait(600);
    const a = await A.run(() => keptText());
    const both = (t) => /^- Alpha line$/m.test(t) && /^- \[ \] Beta line$/m.test(t);
    return [both(disk) && both(b) && both(a) && a === disk && b === disk, disk.split("\n")];
  });
  await check("close-window", async () => {
    await B.run(() => { lastList(); });
    await B.press("<CR>zebra crossing");
    await fetch(`http://127.0.0.1:${port}/json/close/${made.id}`);
    await wait(1200);
    const disk = await onDisk();
    return [disk.includes("zebra crossing"), disk.split("\n").slice(-3)];
  });
  // two windows left one after the other, each with words not saved: the second does not wipe out what the first left
  await check("left-behind", async () => {
    const again = async () => { await A.load("plain"); await A.inDay(); await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await wait(1500); };
    await again();
    const kept = await (await fetch(`${address}/api/kept`)).json();
    // (another window's words are put there as it would have left them; then a line is typed here and this window is left)
    const stored = await A.run((k) => {
      localStorage.setItem("diary.keptUnsaved", JSON.stringify([{ id: "other", text: k.text + "\n- Hotel line", base: k.text, version: k.version }]));
      const v = lastList(); v.dispatch({ changes: { from: v.state.doc.length, insert: "\n- Golf line" } }); dispatchEvent(new Event("pagehide"));
      return asideLeft();
    }, kept);
    await wait(1500); await again();
    const disk = await onDisk(), left = await A.run(() => asideLeft());
    const once = (t, s) => t.split(s).length === 2;
    return [stored.includes("Hotel line") && stored.includes("Golf line") && once(disk, "- Hotel line") && once(disk, "- Golf line") && left === null, stored, disk.split("\n").slice(-4), left];
  });
  // Kept cannot be read: what was typed for it while it was being read is let go, never played into the day (vim's dd
  // there would take a line of the day away), and the cursor is back in the day
  await check("read-fails", async () => {
    const seen = [];
    for (const [mode, keys] of [["plain", " early words"], ["vim", "dd"]]) {
      await A.load(mode); await A.inDay(); if (mode === "vim") await A.press("<Esc>");
      const was = await A.run(() => dayV().state.doc.toString());
      await A.run(() => { const f = window.fetch; window.__f = f; window.fetch = (u, o) => (String(u).includes("/api/kept") && !o?.method ? new Promise((ok, no) => setTimeout(no, 800)) : f(u, o)); });
      await A.press("<C-k>"); await A.press(keys); await wait(1500);
      const day = await A.run(() => { window.fetch = window.__f; return [dayV().state.doc.toString(), where(), isOpen()]; });
      seen.push([day[0] === was, ...day]);
    }
    return [seen.every((s) => s[0] && s[2] === dates.today && !s[3]), ...seen];
  });
  // keys held with Ctrl while the page is read the first time are no letters: Ctrl+V is not written as "v"
  await check("early-ctrl", async () => {
    await A.load("plain"); await A.inDay();
    await A.run(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes("/api/kept") && !o?.method ? new Promise((ok) => setTimeout(ok, 700)).then(() => f(u, o)) : f(u, o)); });
    await A.press("<C-k><CR>"); await A.press("<C-v>"); await A.press("q"); await A.until(() => isOpen() && where() === "kept"); await wait(300);
    const line = await A.run(() => curLine());
    await A.press("<BS>"); await wait(1000);
    return [line.includes("q") && !line.includes("vq"), line];
  });
  // two windows: the same point added under two different names is two points, and both stay (code 3)
  await check("merge-names", async () => {
    await A.load("plain"); await A.inDay(); await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await wait(800);
    const k = await (await fetch(`${address}/api/kept`)).json();
    await fetch(`${address}/api/kept`, { method: "PUT", body: JSON.stringify({ text: k.text.replace(/\n*$/, "\n\n# Books\n- Dune"), base: k.version }) });
    await A.press("oFilms<CR>Dune");
    await wait(2500);
    const disk = await onDisk(), here = await A.run(() => keptText());
    const both = (t) => /^# Books\n- Dune$/m.test(t) && /^# Films\n- Dune$/m.test(t);
    return [both(disk) && here === disk, disk.split("\n").slice(-6)];
  });
  // undone back to what the server had while a save of the deletion is still on its way, then the window is left: the
  // undo is what stays (code 4)
  await check("undo-leaving", async () => {
    await A.load("plain"); await A.inDay(); await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await wait(800);
    const line = await A.run(() => {
      const f = window.fetch; window.fetch = (u, o) => (String(u).includes("/api/kept") && o?.method === "PUT" ? f(u, o).then((r) => new Promise((ok) => setTimeout(() => ok(r), 6000))) : f(u, o));
      toLine("- It was the right blue all along."); const v = keptV(), L = v.state.doc.line(1); v.focus(); v.dispatch({ changes: { from: L.from, to: L.to + 1 }, userEvent: "delete" }); return L.text;
    });
    await wait(1200);
    const sent = await onDisk();
    await A.press("<C-z>"); await wait(50);
    const undone = await A.run(() => keptText());
    await A.load("plain"); await A.inDay(); await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await wait(1500);
    const disk = await onDisk(), here = await A.run(() => keptText());
    return [!sent.includes(line) && undone.includes(line) && disk.includes(line) && here.includes(line), line, sent.includes(line), disk.split("\n").slice(0, 4)];
  });
  // a page above 64 KiB as sent (25,000 wide letters are 75,000 bytes) is saved all the same (code 7)
  await check("big-page", async () => {
    const big = "界".repeat(25000);
    await A.run((b) => { const v = lastList(); v.dispatch({ changes: { from: v.state.doc.length, insert: "\n- " + b } }); }, big);
    await wait(2500);
    const disk = await onDisk();
    await A.run((b) => { const v = keptV(), t = v.state.doc.toString(), i = t.indexOf("\n- " + b); v.dispatch({ changes: { from: i, to: i + b.length + 3 } }); }, big);
    await wait(2000);
    const after = await onDisk();
    return [disk.includes(big) && !after.includes(big), disk.length, after.length];
  });
  // a save that fails puts the words aside at once, not only when the window is left; once saved they are let go (code 8)
  await check("failed-aside", async () => {
    await A.run(() => {
      const f = window.fetch; window.__f = f; window.fetch = (u, o) => (String(u).includes("/api/kept") && o?.method === "PUT" ? Promise.resolve(new Response("{}", { status: 500 })) : f(u, o));
      const v = lastList(); v.dispatch({ changes: { from: v.state.doc.length, insert: "\n- Kilo line" } });
    });
    await wait(1500);
    const aside = await A.run(() => [asideLeft(), document.querySelector("#status").textContent]);
    await A.run(() => { window.fetch = window.__f; });
    await wait(4000);
    const disk = await onDisk(), left = await A.run(() => asideLeft());
    return [!!aside[0]?.includes("Kilo line") && /not saved/.test(aside[1]) && disk.includes("- Kilo line") && left === null, ...aside, left];
  });
  // an unknown word after a slash in the lists stays words: no hint for a piece they do not have, one menu, and Escape
  // closes it, then goes back to all lists, then closes them (code 14, use 2)
  await check("slash-unknown", async () => {
    const errs = A.errors.length;
    const was = await A.run(() => { const v = lastList(), t = v.state.doc.toString(); v.dispatch({ changes: { from: t.length, insert: "\n\n" }, selection: { anchor: t.length + 2 } }); return t; });
    for (const c of "/zzzzzz") { await A.press(c); await wait(60); }
    await wait(200);
    const seen = [await A.run(() => [document.querySelectorAll(".pop.slash").length, document.querySelector(".pop.slash")?.textContent ?? null])];
    await A.press("<Esc>"); await wait(200); seen.push(await A.run(() => [document.querySelectorAll(".pop.slash").length, isOpen(), at()]));
    await A.press("<Esc>"); await wait(200); seen.push(await A.run(() => [isOpen(), at()]));
    await A.press("<Esc>"); await wait(500); seen.push(await A.run(() => isOpen()));
    await A.run((t) => { const v = keptV(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); }, was);
    await wait(1000);
    return [seen[0][0] === 1 && A.errors.length === errs && seen[1][0] === 0 && seen[1][1] && seen[1][2] === "one" && seen[2].join() === "true,all" && !seen[3], ...seen, A.errors.slice(errs)];
  });
  // "Keep this" on an indented line of a day: the day keeps its indentation, only "/keep" goes (code 10)
  await check("keep-indent", async () => {
    await A.load("plain");
    const was = await A.run(() => { const v = dayV(), t = v.state.doc.toString(); v.focus(); v.dispatch({ changes: { from: t.length, insert: "\n    Dune" }, selection: { anchor: t.length + 5 } }); return t; });
    await A.press("/keep"); await wait(300); await A.press("<CR>"); await wait(600); await A.press("<CR>"); await wait(1000);
    const day = await A.run(() => dayV().state.doc.toString()), disk = await onDisk();
    await A.run((t) => { const v = dayV(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); }, was);
    return [day === was + "\n    Dune" && /^- Dune \[/m.test(disk), day.split("\n").slice(-2)];
  });
  // closed while writing in one, a list opens again in vim's normal mode; to the day and back with Ctrl+L and Ctrl+H
  // the writing goes on (use 4)
  await check("insert-closed", async () => {
    await A.load("vim"); await A.inDay(); await A.press("<Esc><C-k>"); await A.until(() => isOpen() && where() === "kept");
    const seen = [];
    await A.press("<CR>i"); await wait(100); seen.push(await A.run(() => document.querySelector("#mode").textContent));
    await A.press("<C-k>"); await wait(500); await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await A.press("<CR>"); await wait(200);
    seen.push(await A.run(() => document.querySelector("#mode").textContent));
    await A.press("i<C-l>"); await wait(300); await A.press("<C-h>"); await wait(300);
    seen.push(await A.run(() => [where(), document.querySelector("#mode").textContent]));
    await A.press("<Esc>");
    return [seen[0] === "INSERT" && seen[1] === "NORMAL" && seen[2][0] === "kept" && seen[2][1] === "INSERT", ...seen];
  });
  // two lists with the same name: the second chosen is the one written in (code 16)
  await check("same-name", async () => {
    // (made by hand in the file: the page refuses the second)
    const k = await (await fetch(`${address}/api/kept`)).json();
    await fetch(`${address}/api/kept`, { method: "PUT", body: JSON.stringify({ text: k.text.replace(/\n*$/, "\n\n# Twin\n- one\n\n# Twin\n- two"), base: k.version }) });
    await A.load("vim");
    await A.inDay(); await A.press("<Esc>0<C-S-K>"); await wait(400);
    const items = await A.run(() => [...document.querySelectorAll(".kp-pop.on [data-i]")].map((n) => n.textContent)), n = items.lastIndexOf("Twin");
    for (let i = 0; i < n; i++) await A.press("j");
    await A.press("<CR>"); await wait(1200);
    const disk = await onDisk();
    return [n > 0 && /^# Twin\n- one\n\n# Twin\n- two\n- The house is quiet\. \[/m.test(disk), items, disk.split("\n").slice(-6)];
  });
  // a new list waiting for its name is none yet: the head says "Notes", nothing is written, and Escape lets it go
  await check("new-head", async () => {
    await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await wait(300);
    const was = await A.run(() => keptText()), file = await onDisk();
    await A.press("G<CR>"); await A.press("Bir"); await wait(1200);
    const seen = await A.run(() => [document.querySelector(".kp-head span").textContent, document.activeElement.value, document.querySelector("#mode").textContent]), mid = await onDisk();
    await A.press("<Esc>"); await wait(1000);
    const after = await A.run(() => [keptText(), document.querySelector("#mode").textContent, isOpen()]);
    return [seen.join() === "Notes,Bir,INSERT" && after[0] === was && after[1] === "NORMAL" && after[2] && mid === file && (await onDisk()) === file, seen, after.slice(1)];
  });
  // ---- round 2. Notes opened afresh (fresh: with nothing put aside by an earlier check), and a line written at its end
  const lists = async (mode, fresh = true) => {
    await A.load(mode); if (fresh) await A.run(() => asideClear());
    await A.inDay(); if (mode === "vim") await A.press("<Esc>");
    await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await wait(800);
  };
  const atEnd = async (mode, words) => {
    await A.run(() => { lastList(); });
    if (mode === "vim") return A.press("Go" + words);
    await A.press("<CR>" + words);
  };
  const more = (mode, words) => A.press((mode === "vim" ? "<Esc>o" : "<CR>") + words);
  // the first reading of the lists comes late (ms)
  const slowRead = (ms) => A.run((n) => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes("/api/kept") && !o?.method ? new Promise((ok) => setTimeout(ok, n)).then(() => f(u, o)) : f(u, o)); }, ms);
  // A window is closed while a save of its words is on its way, and that save is refused (another window saved), never
  // arrives (the server is stuck), or arrives without its answer: at the next opening the words are there (code 1, use 1)
  await check("closed-mid-save", async () => {
    const seen = [];
    for (const mode of ["vim", "plain"]) {
      for (const how of ["refused", "stuck", "arrived"]) {
        await lists(mode);
        const word = `${how} ${mode} words`, after = `after ${how} ${mode}`;
        if (how === "refused") {
          const k = await (await fetch(`${address}/api/kept`)).json();
          await fetch(`${address}/api/kept`, { method: "PUT", body: JSON.stringify({ text: k.text.replace(/\n*$/, `\n- other window ${mode}\n`), base: k.version }) });
        }
        // the answers to this window's saves never come back; when stuck, the saves never reach the server either
        await A.run((h) => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes("/api/kept") && o?.method === "PUT" ? (h === "stuck" ? new Promise(() => {}) : f(u, o).then(() => new Promise(() => {}))) : f(u, o)); }, how);
        await atEnd(mode, word); await wait(1100);                // (the save is on its way)
        if (how !== "refused") await more(mode, after);
        await lists(mode, false); await wait(1500);
        const disk = await onDisk(), here = await A.run(() => keptText()), left = await A.run(() => asideLeft());
        const ok = disk.includes(word) && (how === "refused" ? disk.includes(`other window ${mode}`) : disk.includes(after)) && here === disk && left === null;
        seen.push([ok, mode, how, disk.split("\n").slice(-4), left]);
      }
    }
    return [seen.every((s) => s[0]), ...seen];
  });
  // a save's answer comes after newer words were put aside, and the page ends before it saves again: the newer words are
  // still put aside, and there at the next opening (code 2)
  await check("answer-after-aside", async () => {
    await lists("plain");
    await A.run(() => { const f = window.fetch; window.__held = []; window.fetch = (u, o) => (String(u).includes("/api/kept") && o?.method === "PUT" ? f(u, o).then((r) => new Promise((ok) => __held.push(() => ok(r)))) : f(u, o)); });
    await atEnd("plain", "Hotel answered late"); await wait(1100);           // (on disk; its answer held)
    await A.press("<CR>India written after"); await wait(100);
    await A.run(() => dispatchEvent(new Event("pagehide")));                   // (the window is hidden: put aside)
    await A.run(() => { __held.splice(0).forEach((go) => go()); }); await wait(80);
    // the page ends here: nothing more is put aside or sent
    const left = await A.run(() => { Storage.prototype.setItem = Storage.prototype.removeItem = () => {}; window.fetch = () => new Promise(() => {}); return asideLeft(); });
    await lists("plain", false); await wait(1500);
    const disk = await onDisk();
    return [disk.includes("Hotel answered late") && disk.includes("India written after"), left, disk.split("\n").slice(-3)];
  });
  // words put aside in another diary served at this address are never brought into this one, and are left where they are
  // (code 10)
  await check("other-diary", async () => {
    await lists("plain");
    const k = await (await fetch(`${address}/api/kept`)).json(), entry = [{ id: "elsewhere", text: k.text + "\n- Juliet of another diary", base: k.text, version: k.version, diary: "0123456789ab" }];
    await A.run((e) => localStorage.setItem("diary.keptUnsaved", JSON.stringify(e)), entry);
    await lists("plain", false); await wait(1500);
    const disk = await onDisk(), here = await A.run(() => keptText()), left = await A.run(() => asideLeft());
    await A.run(() => asideClear());
    return [!disk.includes("Juliet") && !here.includes("Juliet") && left === JSON.stringify(entry) && /^[0-9a-f]{12}$/.test(k.diary || ""), k.diary, left];
  });
  // Notes asked for, then given up before it is read (Ctrl+L, Ctrl+K again, a click in the day): it does not open, and
  // what is typed goes to the day (code 12)
  await check("give-up-opening", async () => {
    const seen = [];
    for (const [mode, how, keys] of [["vim", "<C-l>", "dd"], ["plain", "<C-l>", "abc"], ["plain", "<C-k>", "abc"], ["vim", "click", "x"], ["plain", "click", "abc"]]) {
      await A.load(mode); await A.run(() => asideClear()); await A.inDay(); if (mode === "vim") await A.press("<Esc>");
      const was = await A.run(() => dayV().state.doc.toString()), disk = await onDisk();
      await slowRead(900);
      await A.press("<C-k>"); await wait(50);
      if (how === "click") {
        const at = await A.run(() => { const v = dayV(), c = v.coordsAtPos(v.state.doc.line(1).to - 1); return [c.left + 1, (c.top + c.bottom) / 2]; });
        for (const type of ["mousePressed", "mouseReleased"]) await A.send("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
      } else await A.press(how);
      await A.press(keys); await wait(1500);
      const [day, w, open] = await A.run(() => [dayV().state.doc.toString(), where(), isOpen()]);
      const into = mode === "vim" ? (keys === "dd" ? day === was.split("\n").slice(1).join("\n") : day.length === was.length - 1) : day.replace("abc", "") === was && day.includes("abc");
      seen.push([into && w === dates.today && !open && (await onDisk()) === disk, mode, how, keys, day.split("\n")[0], w, open]);
      await A.run((t) => { const v = dayV(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); }, was); await wait(1200);
    }
    return [seen.every((s) => s[0]), ...seen];
  });
  // "Keep this" while the lists are read late, and the cursor moved on meanwhile: the line it was asked on is kept (code 16)
  await check("keep-late", async () => {
    await A.load("vim"); await A.inDay(); await A.press("<Esc>");
    const was = await A.run(() => { const v = dayV(), t = v.state.doc.toString(); v.focus(); v.dispatch({ changes: { from: t.length, insert: "\nAlpha asked for\nBravo moved to" }, selection: { anchor: t.length + 1 } }); return t; });
    await slowRead(800);
    await A.press("<C-S-K>j"); await A.until(() => !!document.querySelector(".kp-pop.on"), 3000);
    await A.press("<CR>"); await wait(1200);
    const disk = await onDisk();
    await A.run((t) => { const v = dayV(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); }, was); await wait(1200);
    return [/^- Alpha asked for \[/m.test(disk) && !disk.includes("Bravo"), disk.split("\n").filter((l) => /Alpha|Bravo/.test(l))];
  });
  // closed in visual mode (line, letters, block), the lists open again in normal mode, nothing selected (use 3)
  await check("visual-closed", async () => {
    await lists("vim"); const seen = [];
    for (const v of ["V", "v", "<C-v>"]) {
      await A.run(() => { openRow(0); });
      await A.press(v + "l"); await wait(100); const was = await A.run(() => document.querySelector("#mode").textContent);
      await A.press("<C-k>"); await wait(400); await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept"); await A.press("<CR>"); await wait(200);
      seen.push([v, was, ...await A.run(() => [document.querySelector("#mode").textContent, keptV().state.selection.ranges.every((r) => r.to - r.from <= 1) && keptV().state.selection.ranges.length === 1])]);
      if (seen.at(-1)[2] !== "NORMAL") await A.press("<Esc>");
    }
    return [seen.every((s) => /VISUAL/.test(s[1]) && s[2] === "NORMAL" && s[3]), ...seen];
  });
  // a kept line's day, far off, followed with the lists over the page: while that day is fetched the day he was on has the
  // focus, and a word typed meanwhile lands there whole (code 13)
  await check("back-far", async () => {
    for (let d = 1; d <= 12; d++) { const iso = `2020-01-${String(d).padStart(2, "0")}`; fs.mkdirSync(path.join(diary, "2020"), { recursive: true }); fs.writeFileSync(path.join(diary, "2020", iso + ".md"), "A filler day."); }
    fs.mkdirSync(path.join(diary, "2019"), { recursive: true }); fs.writeFileSync(path.join(diary, "2019", "2019-03-14.md"), "A far day.");
    await A.send("Emulation.setDeviceMetricsOverride", { width: 980, height: 712, deviceScaleFactor: 1, mobile: false });
    const seen = [];
    for (const mode of ["vim", "plain"]) {
      await lists(mode);
      await A.run(() => { if (keptText().includes("Far thing")) return; const v = lastList(); v.dispatch({ changes: { from: v.state.doc.length, insert: "\n- Far thing [14 Mar 2019](2019-03-14.md)" } }); });
      await wait(1200);
      const over = await A.run(() => document.documentElement.dataset.kp), was = await A.run(() => dayV().state.doc.toString());
      await A.run(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes("around=") ? new Promise((ok) => setTimeout(ok, 1500)).then(() => f(u, o)) : f(u, o)); });
      // (the line brought into sight: a line out of it has no link drawn)
      await A.run(() => { toLine(keptText().split("\n").find((l) => l.includes("Far thing"))); keptV().dispatch({ scrollIntoView: true }); });
      await wait(400);
      if (mode === "vim") {
        await A.press("gx"); await wait(150); await A.press("Aword<Esc>");
      } else {
        const at = await A.run(() => { const r = document.querySelector('.kp-from[aria-label*="2019"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
        for (const type of ["mousePressed", "mouseReleased"]) await A.send("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
        await wait(150); await A.press("word");
      }
      await wait(2200);
      const [day, w, open] = await A.run(() => [dayV().state.doc.toString(), where(), isOpen()]);
      seen.push([over === "over" && day.replace("word", "") === was && day.includes("word") && w === dates.today && !open, mode, over, day.split("\n")[0], w, open]);
      await A.run((t) => { const v = dayV(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); }, was); await wait(1200);
    }
    await A.send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false });
    return [seen.every((s) => s[0]), ...seen];
  });
  // writing in the lists quiets a scene in motion as writing in a day does (code 21). (Last: the page keeps Almanac)
  await check("quiet-scene", async () => {
    const look = { "diary.style": "almanac", "diary.motion": "on" };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(look) });
    await A.send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const [k, v] of Object.entries(${JSON.stringify(look)})) localStorage.setItem(k, v);` });
    await A.load("vim"); await A.inDay(); await A.press("<Esc>");
    const running = await A.until(() => window.__cwMotion?.running().startsWith("almanac"), 4000);
    await A.press("<C-k>"); await A.until(() => isOpen() && where() === "kept");
    await A.run(() => toLine("- It was the right blue all along."));
    const before = await A.run(() => __cwMotion.quiet());
    await A.press("A z"); await wait(150);
    const quiet = await A.run(() => __cwMotion.quiet());
    await A.press("<BS><BS><Esc>"); await wait(1000);
    return [running && !before && quiet, running, before, quiet];
  });
  if (A.errors.length || B.errors.length) out.errors = [false, ...A.errors, ...B.errors];
  await A.send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(out, (k, v) => (typeof v === "string" && v.length > 3000 ? v.slice(0, 1500) + "…" : v)));
process.exit(0);
