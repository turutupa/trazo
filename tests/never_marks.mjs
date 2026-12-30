// node never_marks.mjs <browser> <address> <diary folder>: Settings → Show marks: Never, in the real page, headless: the
// clipboard, dragging, words that are composed, the cursor's hint, saving, the other setting, Notes, random edits, and a
// diary of 60 difficult days walked through. Prints {check: [ok, what was seen…]} for test_never_marks.py.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address, diary] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-never-")), out = {};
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
setTimeout(() => stop("the page did not answer in time"), 1000 * (process.env.TRAZO_PAGE_SECONDS || 400));
const only = process.env.NEVER_ONLY?.split(","), errors = [];
let send, run, press;
const check = async (name, f) => {
  if (only && !only.includes(name)) return;
  try { out[name] = await f(); } catch (e) { out[name] = [false, String(e?.stack || e)]; }
  if (errors.length) out[name] = [false, "the page's own error", errors.splice(0)[0], out[name]];
};

// ---------------- days that are hard to keep as they are ----------------
const LINES = ["_a_ and __b__ and ***c***", "a \\*b\\* and \\\\*c*", "**open only", "x ** y ** z", "*a **b* c**", "**a *b*** c", "2*3*4 and a_b_c", "**# not a title**", "**@ 10:00**",
  "**- no point**", "# **A title** with *it*", "## `code` _x_", "- **b** _i_", "- [ ] ~~gone~~ **b**", "1. *one* 2*3", "> **quoted** _words_", "> — *who*", "> [!q] What *now*?", "> [!feel] **glad**",
  "~ a *note* on it", "~~struck~~ and ~one~", "`a *b* c` and ``two``", "`open and *it*", "https://x.org/a_b_c*d* end", "**[the *tide* tables](https://x.org/a_b)** and *so*", "[a\\]b](https://x.org) *x*",
  "#tag_one **#two**", "| a **b** | _c_ |", "|---|---|", "| *x* | \\| |", "```", "**in a fence**", "```", "---", "  * star list", "\t- tabbed **b**", "trailing **b**  ", "** spaced **", "*a*b*c*",
  "é́ **é** *𝒳y* 👩‍👩‍👧 **👍**", "\\", "a \\", "\\\\\\*x*", "C:\\_x_\\*", "", "", "**", "****", "*", "__init__ and _x_", "~~a **b~~ c**", "a\u00a0**b**\u00a0c", "<b>**x**</b>", "[30 Dec](2026-12-30.md) **x**", "![not a photo](x) *y*", "*a* *b* *c*", "**a**b **c**", "**a**`b`", "plain words, nothing more."];
let seed = 7;
const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const today = new Date(), dayOf = (n) => { const d = new Date(today.getTime() - n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fileOf = (d) => path.join(diary, d.slice(0, 4), `${d}.md`);
function writeDays(n) {
  for (let i = 1; i <= n; i++) {
    const text = [i === 5 ? "@ 08:15" : "begin", ...Array.from({ length: 4 + rnd(12) }, () => LINES[rnd(LINES.length)]), ...(i % 9 === 0 ? ["@ 21:40", "later *that* _day_"] : [])];
    const d = dayOf(i); fs.mkdirSync(path.dirname(fileOf(d)), { recursive: true });
    fs.writeFileSync(fileOf(d), text.join(i % 11 === 0 ? "\r\n" : "\n") + ["", "\n", "\n\n"][i % 3]);
  }
}

let failed = null;
try {
  if (!only || only.includes("days")) writeDays(60);
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"), ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map();
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  // (an editor's own failures are only written to the console: those count too)
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) asked.get(m.id)?.(m);
    else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.description || a.value).join(" "));
  };
  let id = 0;
  send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const VK = { Esc: ["Escape", 27], CR: ["Enter", 13, "\r"], BS: ["Backspace", 8], Down: ["ArrowDown", 40], Up: ["ArrowUp", 38], Home: ["Home", 36], End: ["End", 35] };
  press = async (keys) => {
    for (const k of keys.match(/<[\w-]+>|[^]/gu)) {
      const [, ctrl, shift, alt, name] = /^<(C-)?(S-)?(A-)?(\w+)>$/.exec(k) || [, , , , k], [key, code, text] = VK[name] || [name, /^[a-z0-9]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0, ctrl ? undefined : name];
      const e = { key, code: /^[a-z]$/i.test(name) ? "Key" + name.toUpperCase() : key, windowsVirtualKeyCode: code, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0) + (alt ? 1 : 0), text };
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...e });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...e, text: undefined });
    }
  };
  await send("Runtime.enable"); await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__cwStart = Date.now() - 6000;
    window.viewOf = (c) => c && (c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view);
    window.card = () => viewOf(document.querySelector(".day.today .cm-content"));
    window.kept = () => viewOf(document.querySelector(".kp-sheet .cm-content"));
    window.clip = ""; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { clip = t; }, readText: async () => clip } });
    // the text (| … | what is selected, or one | the cursor), and what is seen then
    window.put = (md, v = card()) => { trazoMd.set(v, md.replaceAll("|", "\\u2038")); const t = v.state.doc.toString(), a = t.indexOf("\\u2038"), z = t.lastIndexOf("\\u2038"); trazoMd.set(v, md.replaceAll("|", "")); v.focus(); v.dispatch({ selection: md.endsWith("|") && z === a ? { anchor: v.state.doc.length } : { anchor: a, head: z > a ? z - 1 : a } }); };
    window.seen = (v = card()) => { const h = v.state.selection.main.head, t = v.state.doc.toString(); return [t.slice(0, h) + "|" + t.slice(h), trazoMd.of(v)]; };
    window.fire = (type, text, v = card()) => { const d = new DataTransfer(); if (text) d.setData("text/plain", text); v.contentDOM.dispatchEvent(new ClipboardEvent(type, { clipboardData: d, bubbles: true, cancelable: true })); return d.getData("text/plain"); };
    window.pref = (key, value) => { localStorage.setItem(key, value); dispatchEvent(new StorageEvent("storage", { key, newValue: value })); };` });
  const open = async (prefs = {}) => {
    const all = { "diary.keys": "plain", "diary.marks": "never", "diary.style": "modern", "diary.theme": "light", "diary.motion": "off", ...prefs };
    await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(all) });
    const at = `?${Math.random()}`;
    await send("Page.navigate", { url: `${address}/${at}` });
    for (let i = 0; i < 100; i++) { await wait(100); if (await run((a) => location.search === a && !document.querySelector("#opening") && !!window.card?.() && !!document.querySelector(".kp-word"), at).catch(() => false)) break; }
    await wait(300);
  };
  const until = async (f, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await f()) return true; await wait(50); } return false; };
  const same = (got, want) => [JSON.stringify(got) === JSON.stringify(want), got, want];
  await open();

  // ---------------- the clipboard, dragging, composed words ----------------
  await check("copy", async () => same(await run(() => {
    const r = [];
    put("so **|hey you** and *it|em*"); r.push(fire("copy"));
    put("a\n- *so* \\*x* **y**|"); r.push(fire("copy"));
    put("a **|bc** `d*e`\n_all_ of|"); r.push(fire("copy"));
    put("a |*b* c|"); r.push(fire("cut"), ...seen());
    return r;
  }), ["**hey you** and *it*", "- *so* \\*x* **y**", "**bc** `d*e`\n_all_ of", "*b* c", "a |", "a "]));
  await check("paste", async () => same(await run(() => {
    const r = [];
    put("x |y"); fire("paste", "**b** _i_\n- *p*\n\\*q*"); r.push(...seen()); 
    put("`a|b`"); fire("paste", "*x*"); r.push(...seen());
    put("**a|b**"); fire("paste", "cd"); r.push(...seen());
    put("so **|hey|** you"); fire("paste", "https://x.org/a_b_c"); r.push(...seen());
    put("so `|hey|` you"); fire("paste", "https://x.org"); r.push(...seen());
    return r;
  }), ["x b i\n- p\n*q*|y", "x **b** *i*\n- *p*\n\\*q*y", "a*x*|b", "`a*x*b`", "acd|b", "**acdb**", "so [hey](https://x.org/a_b_c)| you", "so **[hey](https://x.org/a_b_c)** you", "so https://x.org| you", "so https://x.org you"]));
  await check("a lock and code pasted", async () => same(await run(() => {
    const r = [];
    put("# |"); fire("paste", "> [!private]\n**secret**"); r.push(seen()[1]);
    put("```\na|b\n```"); fire("paste", "# title\n**bold**"); r.push(seen()[1]);
    return r;
  }), ["# \n> [!private]\n**secret**", "```\na# title\n**bold**b\n```"]));
  await check("switched while a tag's page is open", async () => {
    await open({ "diary.marks": "near" });
    await run(() => put("**a** #tag|")); await press("<C-CR>");
    const there = await until(() => run(() => !!document.querySelector("#tagpage")));
    await run(() => pref("diary.marks", "never")); await press("<Esc>"); await wait(300);
    const after = [there, await run(() => [!!document.querySelector("#tagpage"), ...seen()]), errors.splice(0)];
    await open();
    return same(after, [true, [false, "a #tag|", "**a** #tag"], []]);
  });
  await check("paste undone", async () => {
    await run(() => { put("_a_ **b|c**"); fire("paste", "*x* y"); });
    const now = await run(() => seen()[1]);
    await press("<C-z>");
    return same([now, ...(await run(() => seen()))], ["*a* **b***x* y**c**", "a b|c", "_a_ **bc**"]);
  });
  await check("drag", async () => same(await run(() => {
    put("**|hey|** you");
    const v = card(), d = new DataTransfer(), end = v.coordsAtPos(v.state.doc.length), at = { bubbles: true, cancelable: true, dataTransfer: d, clientX: end.left + 1, clientY: (end.top + end.bottom) / 2 };
    v.contentDOM.dispatchEvent(new DragEvent("dragstart", at)); v.contentDOM.dispatchEvent(new DragEvent("drop", at)); v.contentDOM.dispatchEvent(new DragEvent("dragend", at));
    return seen()[1];
  }), " you**hey**"));
  await check("composed", async () => {
    await run(() => put("|"));
    await press("**hey*");
    await send("Input.imeSetComposition", { text: "*", selectionStart: 1, selectionEnd: 1 }); await wait(50);
    const during = await run(() => card().state.doc.toString());
    await send("Input.insertText", { text: "*" }); await wait(100);
    await press(" é");
    return same([during, ...(await run(() => seen()))], ["**hey**", "hey é|", "**hey** é"]);
  });

  // ---------------- saved, also when only a look has changed; and nothing is written that nobody touched ----------------
  const file = fileOf(dayOf(0)), disk = () => { try { return fs.readFileSync(file, "utf8"); } catch { return null; } };
  await check("a look is saved", async () => {
    await run(() => put("he|y you")); await until(() => /^hey you/.test(disk() || ""));
    await press("<C-b>"); const on = await until(() => /^\*\*hey\*\* you/.test(disk() || ""));
    await press("<C-z>"); const off = await until(() => /^hey you/.test(disk() || ""));
    return [on && off, on, off, disk()];
  });

  // ---------------- the cursor's hint: in every look, nothing moves ----------------
  await check("hint", async () => {
    const r = [];
    for (const keys of ["plain", "vim"]) for (const style of ["modern", "terminal", "almanac", "upland", "loom"]) {
      if (style === "modern") await open({ "diary.keys": keys });
      await run((s) => pref("diary.style", s), style); await wait(250);
      if (keys === "vim") await press("<Esc>");
      await run(() => put("so far |\nand more")); if (keys === "vim") await press("i"); await wait(60);
      const look = () => run(() => { const v = card(), c = v.dom.querySelector(".cm-cursor-primary, .cm-cursor"), cs = getComputedStyle(c), b = v.dom.getBoundingClientRect(), p = v.coordsAtPos(v.state.doc.length);
        return { place: [b.height, b.width, p.left - b.left, p.top - b.top].map((x) => Math.round(x * 10) / 10).join(), hint: [cs.transform, cs.rotate, cs.boxShadow, cs.borderLeftWidth, cs.clipPath].join(" "), cls: [...v.dom.classList].filter((x) => x.startsWith("cw-next")).join() }; });
      const plain = await look();
      await press("<C-b>"); await wait(30); const bold = await look();
      await press("<C-b><C-i>"); await wait(30); const lean = await look();
      await press("<C-i>");
      if (new Set([plain.hint, bold.hint, lean.hint]).size !== 3 || new Set([plain.place, bold.place, lean.place]).size !== 1) r.push([keys, style, plain, bold, lean]);
    }
    return [!r.length, ...r];
  });

  // ---------------- what the keys of three modes do to styled words: [the text, | the cursor; keys, {paste}, {clip} or {put}; its markdown then] ----------------
  const long = "x".repeat(19995);
  const HARD = {
    plain: [
      ["|  > [!private]\nsecret", ["<C-a><C-b>"], "  > [!private]\n**secret**"],
      ["|>[!Private] so", ["<C-a><C-b>"], ">[!Private] **so**"],
      ["|", ["*abc *def*<BS>*"], "*abc def*"],
      ["|", ["**one *two*<BS>**"], "**one *two***"],
      ["|`a`b", ["<C-a>", { paste: "\u{1F600}" }], "\u{1F600}"],
      ["|**cat** dog", ["<C-a>", { paste: "sunrise" }], "sunrise"],
      ["|**cat dog**", ["<C-a>", { paste: "sunrise" }], "**sunrise**"],
      ["|", ["`__init__`"], "`__init__`"],
      ["|", ["`a **b** _c_` **d**"], "`a **b** _c_` **d**"],
      ["Intro **|@ 9:00**\nmore", ["<CR>"], "Intro \n**@ 9:00**\nmore"],
      ["x|\n**# T**", ["<Down><Home><BS>"], "x**# T**"],
      ["so **|- x**", ["<CR>"], "so \n**- x**"],
      ["x**|# T** y", ["<BS>"], "**# T** y"],
      ["**ze|bra**\n_apple_", ["<A-Down>"], "_apple_\n**zebra**"],
      ["**red**\n|x\n_y_", ["<A-Up>"], "x\n**red**\n_y_"],
      ["**a**\n_ap|ple_", ["<S-A-Down>"], "**a**\n_apple_\n_apple_"],
      ["~~~\n|\n~~~", ["__init__ `x` **"], "~~~\n__init__ `x` **\n~~~"],
      ["~~~\n|\n~~~", [{ paste: "**a** _b_" }], "~~~\n**a** _b_\n~~~"],
      ["|", ["```<CR>__init__<CR>```<CR>**b**"], "```\n__init__\n```\n**b**"],
      ["```\n**a** _b_\n``|", ["`"], "```\n**a** _b_\n```"],
      ["```\n**a** _b_\n```|", ["<BS>"], "```\n**a** _b_\n``"],
      ["```\n**a** _b_\n```|", ["<BS>`<C-z>"], "```\n**a** _b_\n```"],
      [`**a**${long}|`, ["z"], `**a**${long}z`, `**a**${long}z|`],
      [`**a**${long}|`, ["z<BS>"], `**a**${long}`, `a${long}|`],
      ["|", ["**hey**x<C-z>y"], "**hey**y"],
      ["|", ["**hey**x<C-z><C-y>y"], "**hey**xy"],
      ["**@ 9:00**|", [" x"], "**@ 9:00** x", "@ 9:00 x|"],
    ],
    vim: [
      ["|**R**ed", ["g~~"], "**r**ED"],
      ["**|zebra**\n_apple_\n*a*\na", [":sort<CR>"], "*a*\na\n_apple_\n**zebra**"],
      ["|a\nb", ["<C-v>jI**hey**<BS>"], "\\**hey**a\n\\**hey**b"],
      ["|red blue", ["viw<C-b>u<C-r>x"], "**ed** blue", "|ed blue"],
      ["|red blue", ["viw<C-b>ux"], "ed blue"],
      ["**a|b**\nx\nz", ["<C-v>jyGp"], "**ab**\nx\nz**b**\n"],
      ["**|Red** Blue\n*Green*", ["guG"], "**red** blue\n*green*"],
      ["**|red** blue", [":s/(red) (blue)/$2 $1/<CR>"], "blue **red**"],
      ["**|red** blue", [":s/red blue/(&)/<CR>"], "(**red** blue)"],
      ["**|red** blue red", [":s/red/\\0-/g<CR>"], null],
      ["**|red blue**", [":s/red/so/<CR>"], "**so blue**"],
      ["|**one\n**two", ["A**<Esc>j."], "**one**\n**two**"],
      ["|**one\n**two\n**x", ["qqA** a<Esc>jq2@q"], "**one** a\n**two** a\n**x** a"],
      ["|**one\n*b*two", ["A**<Esc>j."], "**one**\n*b*two**"],
      ["|one\ntwo", ['"+yy', { clip: "**hello**" }, 'G"+p'], "one\ntwo**hello**"],
      ["|one\ntwo", ['"+yy', 'G"+P'], "one\none\ntwo"],
      ["|one\ntwo", ['"+yw', { clip: "**hello**\n" }, 'G"+p'], "one\ntwo\n**hello**"],
      ["|**one** x\ntwo", ['"+yyG"+p'], "**one** x\ntwo\n**one** x"],
      ["**|\u{1F33F}a** b", ["vlrx"], "**xx** b"],
      ["**a** |b", ["i~~x~~ <Esc>u"], null],
    ],
    emacs: [
      ["|", ["<C-k>", { put: "|so **a**" }, "<C-k><C-y>"], "so **a**"],
      ["|**a**\na", ["<C-k><C-End><BS><C-y>"], "\n**a**"],
      ["|**a** b", ["<C-k><C-y><C-y>"], "**a** b**a** b"],
      ["**a**|b", ["<C-t>"], "b**a**"],
    ],
  };
  await check("hard keys", async () => {
    const bad = [];
    for (const [keys, cases] of Object.entries(HARD)) {
      await open({ "diary.keys": keys });
      for (const [from, steps, md, seen] of cases) {
        if (keys === "vim") await press("<Esc><Esc>");
        await run((m) => { trazoMd.fresh(card(), ""); put(m); }, from);
        for (const s of steps) {
          if (typeof s === "string") await press(s); else if (s.put) await run((m) => put(m), s.put); else if (s.paste) await run((t) => void fire("paste", t), s.paste); else await run((t) => void (clip = t), s.clip);
          await wait(40);
        }
        const got = await run(() => [...seen(), trazoMd.same(card())]);
        if ((md !== null && got[1] !== md) || (seen && got[0] !== seen) || !got[2] || errors.length) bad.push([keys, from.slice(0, 80), steps, got.map((x) => String(x).slice(-80)), (md ?? "").slice(-80), errors.splice(0)[0]?.slice(0, 300)]);
      }
    }
    if (bad.length) await open();
    return [!bad.length, ...bad];
  });
  await check("undo in one window leaves what another did", async () => {
    await open(); await run(() => put("on|e two")); await press("<C-b>");
    await run(() => trazoMd.set(card(), "**one** *two*", { annotations: trazoMd.elsewhere })); await press("<C-z>");
    const once = await run(() => trazoMd.of(card()));
    await press("<C-y>");
    const r = [once, await run(() => trazoMd.of(card()))];
    // (the words are at another place by then, and the line keeps the signs it had in the file, a copy of it too)
    await run(() => put("_a_ and so|")); await press("me");
    await run(() => trazoMd.set(card(), `far\n${trazoMd.of(card())}`, { annotations: trazoMd.elsewhere })); await press("<C-z>");
    r.push(await run(() => trazoMd.of(card())));
    await run(() => put("_a_|")); await press("<S-A-Down>"); await press("<C-z><C-y>"); r.push(await run(() => trazoMd.of(card())));
    await run(() => put("so [a](https://x.org)|")); await press("<C-b>"); r.push(await run(() => trazoMd.of(card())));
    // (out and in again as one step: what comes back was plain, whatever stands there now)
    await run(() => { const v = card(); put("a|"); v.dispatch({ changes: { from: 0, to: 1 } }); trazoMd.set(v, "**b**"); trazoMd.undo(v); }); r.push(await run(() => trazoMd.of(card())));
    return same(r, ["one *two*", "**one** *two*", "far\n_a_ and so", "_a_\n_a_", "so [a](https://x.org)", "a"]);
  });
  await check("a line of 720 pieces", async () => run(() => {
    const at = [180, 720].map((n) => {
      put(`~ |~~z~~ ${"**a** ".repeat(n)}`);
      const t = performance.now(), v = card();
      v.dispatch({ changes: { from: 1, to: 2 }, userEvent: "delete.backward" }); trazoMd.of(v);
      return [Math.round(performance.now() - t), trazoMd.of(v) === `~z ${"**a** ".repeat(n)}`, trazoMd.same(v)];
    });
    return [at.every(([ms, a, b]) => a && b && ms < 200), at];
  }));

  await check("vim and the system's clipboard", async () => {
    await open({ "diary.keys": "vim" });
    const r = [];
    await press("<Esc>"); await run(() => put("so **he|y** _i_\nand")); await press('"+yy'); await wait(50); r.push(await run(() => clip));
    await press('G"+p'); await wait(100); r.push(await run(() => trazoMd.of(card())));
    await press('gg0w"+yiw'); await wait(50); r.push(await run(() => clip));
    await run(() => { clip = "*x* \\*y"; }); await press("G$a <Esc>"); await press('"+p'); await wait(600); r.push(await run(() => trazoMd.of(card())));
    await press("u"); r.push(await run(() => trazoMd.of(card())));
    await open();
    return same(r, ["so **hey** _i_\n", "so **hey** _i_\nand\nso **hey** _i_", "**hey**", "so **hey** _i_\nand\nso **hey** *i* *x* *y", "so **hey** _i_\nand\nso **hey** _i_"]);
  });

  // ---------------- the other setting, and back ----------------
  await check("the other setting", async () => {
    const md = "_so_ **he|y** \\*x* `a*b`\n- [ ] *do* ~~it~~\n> **q**", r = [];
    await run((m) => put(m), md);
    const never = await run(() => seen());
    await run(() => pref("diary.marks", "near")); r.push(await run(() => seen()));
    await press("**x**"); r.push(await run(() => seen()));
    await press("<BS><BS><BS><BS><BS>");
    await run(() => pref("diary.marks", "never")); r.push(await run(() => seen()));
    await press("<C-z>"); r.push(await run(() => seen()));        // (undo starts anew: nothing of the other form comes back)
    const plain = md.replace("|", "");
    return same([never, ...r], [["so he|y *x* a*b\n- [ ] do it\n> q", plain], [md, plain], [md.replace("|", "**x**|"), plain.replace("hey", "he**x**y")], never && ["so he|y *x* a*b\n- [ ] do it\n> q", plain], ["so he|y *x* a*b\n- [ ] do it\n> q", plain]]);
  });

  // ---------------- Notes, and what a day gives them ----------------
  await check("notes", async () => {
    const r = [];
    fs.writeFileSync(path.join(diary, "kept.md"), "# Films\n- _The_ **weir**\n\n# Books\n- \\*Emma*\n");
    await open();
    await run(() => document.querySelector(".kp-word").click()); await wait(700);
    await run(() => document.querySelector(".kp-row:not(.kp-new)").click()); await wait(500);
    r.push(await run(() => [kept().state.doc.toString(), trazoMd.of(kept())]));
    await run(() => { const v = kept(); v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); });
    await press("<C-b> and **so**");
    r.push(await run(() => trazoMd.of(kept())));
    const saved = await until(() => /and \*\*so\*\*/.test(fs.readFileSync(path.join(diary, "kept.md"), "utf8")));
    r.push(saved, fs.readFileSync(path.join(diary, "kept.md"), "utf8"));
    await run(() => pref("diary.marks", "near")); r.push(await run(() => kept().state.doc.toString()));
    await run(() => pref("diary.marks", "never")); r.push(await run(() => kept().state.doc.toString()));
    return same(r, [["- The weir", "- _The_ **weir**"], "- *The* **weir** and **so**", true, "# Films\n- *The* **weir** and **so**\n\n# Books\n- \\*Emma*\n", "- *The* **weir** and **so**", "- The weir and so"]);
  });
  await check("switched with Notes and a day open", async () => {
    const r = [], day = "# **Big** day\n> _so_ [the **sea**](https://sea.example/a_b)\n~ a *note*\n> [!private] **mine**\n---\n- *x* https://sea.example/b", notes = "# Films\n- _The_ [weir](https://weir.example) **it**\n## Next\n~ *so*\n";
    fs.writeFileSync(path.join(diary, "kept.md"), notes);
    await open(); await run((m) => put(`${m}|`), day); await until(() => disk()?.startsWith(day));
    await run(() => document.querySelector(".kp-word").click()); await wait(700);
    await run(() => document.querySelector(".kp-row:not(.kp-new)").click()); await wait(500);
    const both = () => run(() => [trazoMd.of(card()), trazoMd.of(kept()), trazoMd.same(card()) && trazoMd.same(kept())]), first = await both();
    for (let i = 0; i < 2; i++) {
      await run(() => pref("diary.marks", "near")); await wait(100); r.push(await both());
      // (a cursor in a mark and one in an address: they go on to what can be seen)
      await run(() => { const v = card(), t = v.state.doc.toString(); v.focus(); v.dispatch({ selection: { anchor: t.indexOf("sea.example/a_b") + 3 } }); });
      await run(() => { const v = kept(), t = v.state.doc.toString(); v.dispatch({ selection: { anchor: t.indexOf("weir.example") + 2 } }); });
      await run(() => pref("diary.marks", "never")); await wait(100); r.push(await both());
      const at = await run(() => [card(), kept()].map((v) => { const l = v.state.doc.lineAt(v.state.selection.main.head), a = l.text.indexOf("["), z = l.text.indexOf(")") + 1, p = v.state.selection.main.head - l.from; return p === a || p === z; }));
      if (at.includes(false)) r.push(["in an address", at]);
      await run(() => { trazoMd.undo(card()); trazoMd.undo(kept()); }); r.push(await both());
    }
    await wait(1200); r.push([disk().startsWith(day), fs.readFileSync(path.join(diary, "kept.md"), "utf8") === notes]);
    await run(() => put("|"));
    return [first[2] && first[0] === day && r.slice(0, -1).every((x) => JSON.stringify(x) === JSON.stringify(first)) && r.at(-1).every(Boolean), first, ...r];
  });
  await check("keep this", async () => {
    await open();
    await run(() => put("so **good** \\*x*|")); await press("<CR>/keep"); await wait(400); await press("<CR>"); await wait(700); await press("<CR>");
    const there = await until(() => /good/.test(fs.readFileSync(path.join(diary, "kept.md"), "utf8")));
    return [there && /^- so \*\*good\*\* \\\*x\* \[/m.test(fs.readFileSync(path.join(diary, "kept.md"), "utf8")), fs.readFileSync(path.join(diary, "kept.md"), "utf8")];
  });
  await check("a table before styled words", async () => {
    await open(); await run(() => put("|a **b** c")); await press("/table"); await wait(400); await press("<CR>"); await wait(400);
    const md = await run(() => trazoMd.of(card()));
    return [md.endsWith("\n\na **b** c"), md];
  });

  // ---------------- random edits: what is saved always reads back as what is seen, and undo gives the first text back ----------------
  await check("random edits", async () => {
    await open();
    return run((LINES, seed) => {
      let s = seed;
      const rnd = (n) => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }, v = card(), bad = [];
      const bits = ["a", "b ", " c", "*", "**", "_", "~~", "`", "\\", "\n", "- ", "# ", "x y", "|", "> ", "https://x.org", "é", "[a](https://x.org)"];
      for (let round = 0; round < 400 && bad.length < 3; round++) {
        const start = Array.from({ length: 1 + rnd(4) }, () => LINES[rnd(LINES.length)]).join("\n"), did = [];
        trazoMd.fresh(v, start);
        if (trazoMd.of(v) !== start) { bad.push(["read", start, trazoMd.of(v)]); continue; }
        for (let k = 0; k < 12; k++) {
          const n = v.state.doc.length, a = rnd(n + 1), z = rnd(3) ? a : Math.min(n, a + rnd(12)), ins = bits[rnd(bits.length)], how = rnd(8);
          v.dispatch({ selection: { anchor: a, head: z } });
          if (how === 0) trazoMd.style(v, [1, 2, 4][rnd(3)]);
          else if (how === 1) trazoMd.undo(v);
          else if (how === 2) v.dispatch({ changes: { from: a, to: z }, userEvent: "delete.backward" });
          else if (how === 3) v.dispatch({ ...v.state.replaceSelection(ins + ins), userEvent: "input.paste" });
          else { v.dispatch(v.state.replaceSelection(ins), { userEvent: "input.type" }); if (how > 5) trazoMd.convert(v); }
          did.push([how, a, z, ins, v.state.doc.toString(), trazoMd.of(v)]);
          if (!trazoMd.same(v)) { bad.push(["not what is seen", start, did.slice(-2)]); break; }
        }
        for (let k = 0; k < 60; k++) trazoMd.undo(v);
        if (trazoMd.of(v) !== start) bad.push(["undone", start, trazoMd.of(v), did]);
      }
      trazoMd.fresh(v, "");
      return [!bad.length, ...bad.slice(0, 2)];
    }, LINES.map((l) => l.replaceAll("\r", "")), +(process.env.NEVER_SEED || 11));
  });

  // ---------------- the same with real keys, in each mode. After every step: what is saved reads back as what is seen, words are
  // only lost where some were deleted, lines that move or are sorted stay what they are, and a private day is one in the file
  // too. At the end undo gives the first text back, and redo the last (after a Backspace that gave marks back, redo turns them again) ----------------
  await check("random keys", async () => {
    let s = +(process.env.NEVER_SEED || 5);
    const rnd = (n) => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }, one = (l) => l[rnd(l.length)];
    const START = ["**red** blue", "_apple_", "*a* **b** c", "`a`b", "plain words here", "- **one** two", "x **@ 9:00** y", "**zebra**", "a", "", "\\*lit* _x_", "~~gone~~ `co de`", "> [!private]", "  > [!private] so", "**# T** x", "# *Big* day", "**\u{1F33F}a**b", "`\u{1F600}` *z*",
      "~~~", "```", "**@ 10:00**", "~ a *note*", "[**a** b](https://x.org) *c*", "__init__ x", "Say *so* **much** more", "**one", "*one **two", "_apple_"];
    const TYPED = ["**hey** ", "*a **b*<BS>*", "**a *b*<BS>**", "`__x__` ", "`a **b", "_so_<BS>x", "~~x~~y", "***k***", "* ", "`", "```", "~~~", "x", " ", "**", "a *b* c", "*abc *def*<BS>*", "\\*", "2*3*4 "];
    const PASTED = ["\u{1F600}", "sunrise", "ab", "x", "**p** _q_", "**m**\n_n_ o", "```\n__i__\n```", "~~~", "> [!private]", "@ 9:00", "\\*e* `f*`", "h\u00e9llo w\u00f6rld"];
    const TIMES = { plain: 1, vim: 1, emacs: 1 }, N = +(process.env.NEVER_ROUNDS || 25), bad = [], count = {};
    const KEEPS = {            // (keys that take no words away; true: whole lines stay what they are)
      plain: [["<A-Up>", true], ["<A-Down>", true], ["<S-A-Down>"], ["<S-A-Up>"], ["<C-b>"], ["<C-i>"], ["<C-a><C-b>"], ["<C-a><C-i>"], ["<CR>"], ["<Home><CR>"], ["<End><CR>"], ["<C-b>w<C-b>"]],
      vim: [[":%sort<CR>", true], [":%sort!<CR>", true], [":s/(\\w+) (\\w+)/$2 $1/<CR>"], [":%s/\\w+/(&)/g<CR>"], ["g~~"], ["gUG"], ["guG"], ["gUw"], ["J"], ["ddp", true], ["yyp"], ["yyP"], ["viw<C-b>"], ["V<C-i>"], [">>"], ["<C-v>jI**x** <BS><Esc>"], ["<C-v>jI**x**<BS><Esc>"],
        ["<C-v>jly$p"], ["<C-v>jyGp"], ["A**<Esc>j."], ["o`__q__`<Esc>"], ["ylp"], ["3p", "p"], ["i<CR><Esc>"], ["A *n* m<Esc>j."], ["\"+yy"], ["yyGp"]],
      emacs: [["<C-t>"], ["<C-y>", "p"], ["<CR>"], ["<C-k><C-y>"], ["<C-k><C-k><C-y>"]],
    };
    const LOSES = { plain: ["<BS>", "<BS><BS>", "<Home><BS>"], vim: ["x", "dw", "cwab<Esc>", "dd", "rx", "vlrx", "D", "cc**n**<Esc>", "\"_dd", "viwp", "<C-v>jd"], emacs: ["<C-k>", "<BS>", "<C-w>"] };
    const look = () => run(() => { const v = card(); return [v.state.doc.toString(), trazoMd.of(v), trazoMd.same(v), v.state.selection.ranges.length]; });
    const letters = (t) => [...t.normalize("NFD").toLowerCase().replace(/\u00df/g, "ss")].filter((c) => /[\p{L}\p{N}\u{1F000}-\u{1FFFF}]/u.test(c)).sort(), rows = (t) => t.split("\n").filter(Boolean).sort().join("\n");       // (dd and p of a last line leave a blank one, as ever)
    const lost = (was, now) => { const n = new Map(); for (const c of letters(now)) n.set(c, (n.get(c) || 0) + 1); return letters(was).filter((c) => { const k = n.get(c) || 0; n.set(c, k - 1); return k < 1; }).join(""); };
    const isPrivate = (t) => t.split("\n").some((l) => /^\s*>\s*\[!private\]\s?/i.test(l)), blocks = (t) => /^ {0,3}(`{3}|~{3})/m.test(t);
    for (const keys of process.env.NEVER_MODE ? [process.env.NEVER_MODE] : Object.keys(TIMES)) {
      await open({ "diary.keys": keys });
      for (let round = 0; round < N && bad.length < 6; round++) {
        const start = Array.from({ length: 1 + rnd(5) }, () => one(START)).join("\n"), did = [];
        if (keys === "vim") await press("<Esc><Esc>");
        await run((m) => { trazoMd.fresh(card(), m); card().focus(); }, start);
        let was = await look(), far = 0;
        const steps = 3 + rnd(8);
        for (let k = 0; k < steps; k++) {
          const how = rnd(12), at = [rnd(was[0].length + 1), rnd(3) ? 0 : 1 + rnd(9)];
          let what, keeps = false, whole = false;
          if (keys === "vim") await press("<Esc>");
          if (how < 11) await run(([a, n]) => { const v = card(), t = v.state.doc.toString(), at = (p) => { p = Math.min(p, t.length); return /[\udc00-\udfff]/.test(t[p] || "") ? p - 1 : p; }; v.dispatch({ selection: { anchor: at(a), head: at(a + n) } }); }, keys === "vim" ? [at[0], 0] : at);
          was = await look();
          if (how < 5) { const [q, w] = one(KEEPS[keys]); what = q; whole = w === true; keeps = w !== "p" && !(at[1] && /CR|C-b>w|C-y|C-t/.test(q)); await press(q); }
          else if (how < 6) await press((what = one(LOSES[keys])));
          else if (how < 9) { what = one(TYPED); keeps = !at[1] && !/BS/.test(what); await press(keys === "vim" ? `${one(["i", "a", "A", "I"])}${what}<Esc>` : what); }
          else if (how < 10) { what = { paste: one(PASTED) }; keeps = !at[1]; if (keys === "vim") await press("i"); await run((t) => void fire("paste", t), what.paste); }
          else if (how < 11) { what = `far ${++far}`; keeps = true; await run((n) => { const v = card(); trazoMd.set(v, `${trazoMd.of(v)}\nfar *R${n}* ~~s~~`, { annotations: trazoMd.elsewhere }); }, far); }
          else {
            what = one(["undo", "undo undo", "undo redo", "undo undo redo redo"]);
            for (const w of what.split(" ")) if (keys === "emacs") await run((w) => void trazoMd[w](card()), w); else await press(keys === "vim" ? (w === "undo" ? "u" : "<C-r>") : w === "undo" ? "<C-z>" : "<C-y>");
          }
          await wait(4);
          const now = await look();
          did.push([what, ...at, now[0], now[1]]); count[keys] = (count[keys] || 0) + 1;
          const gone = keeps ? lost(was[0], now[0]) : "";
          const w = errors.length ? errors.splice(0)[0].slice(0, 500) : !now[2] ? "not what is seen" : gone ? `words lost: ${gone}` : isPrivate(now[0]) !== isPrivate(now[1]) ? "private here, not there"
            : whole && !blocks(was[1]) && rows(was[1]) !== rows(now[1]) ? "other lines" : /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(now[1]) ? "half a sign" : "";
          if (w) { bad.push([keys, round, w, was.slice(0, 2), did.slice(-1)]); break; }
          was = now;
        }
        if (bad.at(-1)?.[1] === round && bad.at(-1)[0] === keys) continue;
        // (a round that ends with an undo has more to come)
        const last = await run(() => { const v = card(); for (let k = 0; k < 90; k++) trazoMd.redo(v); return trazoMd.of(v); }), back = await run(() => { const v = card(); for (let k = 0; k < 90; k++) trazoMd.undo(v); const a = trazoMd.of(v), ok = trazoMd.same(v); for (let k = 0; k < 90; k++) trazoMd.redo(v); return [a, trazoMd.of(v), ok && trazoMd.same(v)]; });
        const whole = far ? Array.from({ length: far }, (_, i) => `far *R${i + 1}* ~~s~~`).every((l) => back[0].includes(l) || blocks(start)) || did.some(([w]) => !/^far/.test(w)) : back[0] === start;
        if (!whole || (!far && back[1] !== last && !did.some(([w]) => /<BS>/.test(w))) || !back[2] || errors.length) bad.push([keys, round, errors.splice(0)[0]?.slice(0, 500) || "undone, or done again", { start, back, last }, did]);
      }
    }
    await open();
    return [!bad.length, { count }, ...bad];
  });

  // ---------------- 60 difficult days: all of them walked through, a letter written in each and taken back ----------------
  await check("days", async () => {
    await open();
    const were = new Map(Array.from({ length: 60 }, (_, i) => dayOf(i + 1)).map((d) => [d, [fs.readFileSync(fileOf(d)), fs.statSync(fileOf(d)).mtimeMs]]));
    for (let i = 0; i < 60; i++) {
      if (await run(() => { scrollTo({ top: 0, behavior: "instant" }); return document.querySelectorAll(".entries").length >= 60; })) break;
      await wait(150);
    }
    // (the editors themselves, as an older day may still come in above the first)
    const loaded = await run(() => (window.cards = [...document.querySelectorAll(".entries .cm-content")]).length), bad = [];
    for (let i = 0; i < loaded; i++) {
      const ok = await run((i) => {
        const c = cards[i], v = viewOf(c);
        c.scrollIntoView({ block: "center" }); v.focus(); window.before = [v.state.doc.toString(), trazoMd.of(v)];
        const doc = v.state.doc; let n = doc.lines; while (n > 1 && !/[a-z]/.test(doc.line(n).text)) n--;
        v.dispatch({ selection: { anchor: doc.line(n).to } }); return /[a-z]/.test(doc.line(n).text) && !/^\||^!\[/.test(doc.line(n).text) && trazoMd.same(v);
      }, i);
      await press("w"); await press("<C-z>");
      const now = await run((i) => { const v = viewOf(cards[i]); return v.state.doc.toString() === before[0] && trazoMd.of(v) === before[1] ? null : [before[1], trazoMd.of(v)]; }, i);
      if (now) bad.push([i, ok, ...now]);
    }
    await wait(1500); await run(() => { document.activeElement.blur(); dispatchEvent(new Event("blur")); }); await wait(800);
    for (const [d, [text, at]] of were) { const now = fs.readFileSync(fileOf(d)); if (!now.equals(text)) bad.push([d, text.toString(), now.toString()]); else if (fs.statSync(fileOf(d)).mtimeMs !== at) (out.rewritten ||= [true, 0])[1]++; }
    return [!bad.length && loaded >= 60, loaded, ...bad.slice(0, 3)];
  });
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(out));
process.exit(0);
