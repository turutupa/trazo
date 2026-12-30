// node two_screens.mjs [browser]: Notes' two screens (src/kept.js) in the real page with real keys and a real mouse: a list's
// name reached and left, lists sorted, renamed, deleted and brought back, what stands in no list, and above all that no
// word is lost on the way. First its text alone (src/lists.js), without a page. Prints {check: [ok, what was seen…]} for
// test_two_screens.py. Every check has a diary, a server and an address of its own. TWO_ONLY=a,b runs a few.
import fs from "fs";
import path from "path";
import { buildApp, startServer, startBrowser, tab, makeDiary, readKept, readDay, writeOutside, cleanup, wait, TMP } from "./saver_page.mjs";
import { parse, compose, renew, merge, tidied, together } from "../src/lists.js";

const out = {}, only = process.env.TWO_ONLY?.split(",");
setTimeout(() => { console.error("the page did not answer in time"); console.log(JSON.stringify(out)); cleanup(); process.exit(1); }, 1000 * (process.env.TRAZO_PAGE_SECONDS || 400));
async function check(name, f) {
  if (only && !only.includes(name)) return;
  try { out[name] = await f(); } catch (e) { out[name] = [false, String(e?.stack || e)]; }
}
const PAGE = "# Films\n- Paterson\n- Columbus\n\n# Birds\n- heron\n- wren\n\n# Quotes\n- It was the right blue.\n";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- the text alone
// a page of any form taken apart and put together is the same, letter for letter
let seed = 7;
const dice = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
const LINES = ["# A", "# B", "#  C ", "# ", "#", "## small", "- one", "- two", "- ", "", "", " ", "words", "#tag", "\t- deep", "```", "```sh", "~~~"];
await check("round-trip", () => {
  const bad = [];
  for (let i = 0; i < 4000; i++) {
    const t = Array.from({ length: dice(12) }, () => LINES[dice(LINES.length)]).join("\n"), p = parse(t);
    if (compose(p) !== t) bad.push(t);
    // and a page that takes another's text is that text
    const u = Array.from({ length: dice(12) }, () => LINES[dice(LINES.length)]).join("\n");
    for (const [b, text] of renew(p, u)) b.text = text;
    if (compose(p) !== u) bad.push([t, u, compose(p)]);
  }
  return [!bad.length, ...bad.slice(0, 4)];
});
// what is between two marks of code is never a list's name (the server has the same examples: test_kept.py)
await check("fences", () => {
  const bad = JSON.parse(fs.readFileSync(new URL("./fences.json", import.meta.url), "utf8")).filter((x) => !same(parse(x.text).lists.map((l) => l.name), x.lists) || compose(parse(x.text)) !== x.text);
  const t = performance.now(); parse("```sh\n".repeat(30000) + "~~~~ x\n".repeat(30000)); const ms = performance.now() - t;
  return [!bad.length && ms < 2000, bad, ms];
});
// lists that hold marks of code, closed or not, are the same lists when the file is read again: none is taken for code of the
// one above it, and nothing is added but marks
await check("fences-apart", () => {
  const bad = [], some = ["```", "```", "```sh", "````", "~~~", "- one", "", "words"];
  for (let i = 0; i < 6000; i++) {
    const lines = () => Array.from({ length: dice(5) }, () => some[dice(some.length)]).join("\n");
    const page = { loose: { loose: true, text: dice(2) ? lines() : "", tail: null }, lists: Array.from({ length: 1 + dice(4) }, (_, k) => ({ name: "L" + k, head: "# L" + k, text: lines(), tail: "\n" })) };
    if (page.loose.text) page.loose.tail = "\n";
    const t = compose(page), got = parse(t), bare = (s) => s.split("\n").filter((l) => l.trim());
    const kept = [page.loose, ...page.lists].every((p, k) => { const g = bare([got.loose, ...got.lists][k]?.text ?? "?"), w = bare(p.text); return same(g.slice(0, w.length), w) && g.slice(w.length).every((l) => /^(`+|~+)$/.test(l)); });
    if (!same(got.lists.map((l) => l.name), page.lists.map((l) => l.name)) || !kept || compose(got) !== t) bad.push([t, got]);
  }
  return [!bad.length, bad.length, ...bad.slice(0, 2)];
});
// what goes when a list is left: points with nothing in them, and nothing that only looks like one
await check("tidied", () => {
  const cases = [["- a\n- \n- [ ] \n1. \n* \n- b", "- a\n- b"], ["> one\n> \n> two", "> one\n> \n> two"], ["> one\n>\n> \n> \n> two\n> \n- ", "> one\n>\n> \n> \n> two"], ["> \n- a", "- a"],
    ["```\n- \n> \n1. \n```\n- ", "```\n- \n> \n1. \n```"], ["```\n- \n- a", "```\n- a"], ["- \n\t- child\n- \n  - ", "- \n\t- child"], ["- a\n\n\n- b", "- a\n\n\n- b"]];
  const bad = cases.filter(([a, b]) => tidied(a) !== b).map(([a, b]) => [a, b, tidied(a)]);
  return [!bad.length, ...bad];
});
await check("together", () => {
  const cases = [["- a\n- b", "- a\n- b\n- c", "- a\n- b\n- c"], ["- a\n- b\n- c", "- a\n- x\n- c", "- a\n- b\n- x\n- c"], ["- a\n- a", "- a", "- a\n- a"], ["- a\n\n- b", "- c", "- a\n\n- b\n- c"], ["", "- c", "- c"], ["- a", "", "- a"], ["- a\n- b", "- b\n- a", "- b\n- a"]];
  const bad = cases.filter(([a, b, c]) => together(a, b) !== c).map(([a, b, c]) => [a, b, c, together(a, b)]);
  return [!bad.length, ...bad];
});
// two windows, each doing a few things at random to one page: what either wrote is there, in a list, and what neither
// touched is too
await check("merge-keeps-words", () => {
  const bad = [];
  for (let i = 0; i < 3000; i++) {
    const n = 2 + dice(4), base = Array.from({ length: n }, (_, k) => ({ name: "L" + k, text: Array.from({ length: 1 + dice(3) }, (_, j) => `- p${k}${j}`).join("\n") }));
    const text = (L) => L.map((l) => `# ${l.name}\n${l.text}\n`).join("\n");
    const made = [], deleted = [new Set(), new Set()], wrote = [new Set(), new Set()];
    const side = (w) => {
      const L = base.map((l, k) => ({ ...l, k }));
      for (let s = 0; s <= dice(4); s++) {
        const a = dice(L.length), what = dice(5), word = `- new${w}${s}`;
        if (what === 0 && L.length > 1) L.splice(dice(L.length), 0, ...L.splice(a, 1));
        else if (what === 1) { L[a].text += "\n" + word; made.push(word); if (L[a].k != null) wrote[w].add(L[a].k); }
        else if (what === 2) { L[a].name = `R${w}${s}`; if (L[a].k != null) wrote[w].add(L[a].k); }
        else if (what === 3) { L.push({ name: `N${w}${s}`, text: word }); made.push(word); }
        else if (what === 4 && L.length > 1 && L[a].k != null && !L[a].text.includes("new")) { deleted[w].add(L[a].k); L.splice(a, 1); }
      }
      return text(L);
    };
    const A = side(0), B = side(1);
    for (const got of [merge(text(base), A, B), merge(text(base), B, A)]) {
      const lines = got.split("\n"), gone = (k) => (deleted[0].has(k) && !wrote[1].has(k)) || (deleted[1].has(k) && !wrote[0].has(k)) || (deleted[0].has(k) && deleted[1].has(k));
      const lost = made.filter((m) => !lines.includes(m)).concat(base.flatMap((l, k) => (gone(k) ? [] : l.text.split("\n").filter((t) => !lines.includes(t)))));
      const loose = parse(got).loose.text;
      if (lost.length || loose) bad.push({ base: text(base), A, B, got, lost, loose });
    }
  }
  return [!bad.length, bad.length, ...bad.slice(0, 2)];
});

// ---- the page
let app, B, T, made = 0;
const until = async (f, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (f()) return true; return false; };
const HELP = `window.seen = () => { const a = document.activeElement, s = document.querySelector(".kp-sheet"); return [s.classList.contains("on") ? s.dataset.at : "shut", a.matches(".kp-head") ? "name" : a.matches(".kp-all") ? "rows" : a.matches(".kp-row input") ? "naming" : a.closest(".kp-ed") ? "text" : a.closest("#days") ? "day" : a.tagName].join(); };
  window.names = () => [...document.querySelectorAll(".kp-row .t")].map((n) => n.textContent).join();
  window.chosen = () => document.querySelector(".kp-row[aria-selected=true] .t")?.textContent;
  window.called = () => document.querySelector(".kp-head span").textContent;
  window.list = () => keptV().state.doc.toString();
  window.caret = () => { const v = keptV(), L = v.state.doc.lineAt(v.state.selection.main.head); return L.number; };
  window.said = () => document.querySelector("#toast").textContent;`;
const run = (f, ...a) => T.run(f, ...a), press = (k) => T.press(k), seen = () => run(() => seen());
async function fresh(mode, kept = PAGE, { today = "Tea", open = true, home } = {}) {
  const diary = makeDiary(path.join(TMP, `two-${++made}`), today, kept), srv = await startServer(app, diary, home), c = { diary, srv, address: `http://127.0.0.1:${srv.port}`, file: () => readKept(diary) };
  await T.open(c.address, mode);
  if (open && !(await T.lists())) throw new Error("Notes did not open");
  await run(() => { document.querySelector(".kp-all").focus(); });
  return c;
}
const again = async (c, mode) => { await T.open(c.address, mode); if (!(await T.lists())) throw new Error("Notes did not open again"); await run(() => { document.querySelector(".kp-all").focus(); }); };
const done = async (c) => { await T.close(); await c.srv.stop(); };
const mouse = (type, x, y, button = "left") => T.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : button, buttons: type === "mouseReleased" ? 0 : 1, ...(type === "mouseMoved" ? {} : { clickCount: 1 }) });
const middle = (f, ...a) => run(`(...a) => { const r = (${f})(...a).getBoundingClientRect(); return [r.left + Math.min(r.width / 2, 40), r.top + r.height / 2]; }`, ...a);
const click = async (at, button) => { await mouse("mousePressed", ...at, button); await mouse("mouseReleased", ...at, button); await wait(80); };
const rowOf = (name) => middle((n) => [...document.querySelectorAll(".kp-row")].find((r) => r.querySelector(".t")?.textContent === n), name);

try {
  app = await buildApp(); B = await startBrowser(process.argv[2]); T = B.tab;
  await T.send("Page.addScriptToEvaluateOnNewDocument", { source: HELP });

  // ---- a list's name, reached from its lines and left again
  await check("name-vim", async () => {
    const c = await fresh("vim", PAGE.replace("- Paterson", "- [ ] Paterson, which is a long line that goes over two rows of the page for sure, and then over one more of them")), got = [];
    const to = async (keys) => { await press(keys); await wait(60); got.push([keys, await seen(), await run(() => mode())]); };
    await press("<CR>j"); await to("k"); await to("k"); await to("j");        // (from the second line to the first line's last row, and on it)
    await press("gg"); await to("k"); await to("j"); await press("G"); await to("ggk"); await to("i"); await press("<Esc>G"); await to("9k"); await to("l"); await press("G"); await to("<Up><Up><Up><Up><Up><Up><Up>");
    await to("<CR>"); got.push(await run(() => chosen())); await press("<CR>ggk"); await to("h"); await press("<CR>ggk"); await to("<C-h>"); await press("<CR>ggk"); await to("<Esc>"); await press("<CR>ggk"); await to("x");
    const t = await run(() => keptText());
    await press("<CR>jl"); await press("ggdk"); await wait(60); const dk = [await seen()]; await press("u"); dk.push(await run(() => keptText()));          // (an operator is no way there)
    await done(c);
    const want = ["one,text", "one,name", "one,text", "one,name", "one,text", "one,name", "one,text", "one,name", "one,text", "one,name", "all,rows"];
    const states = got.filter(Array.isArray).map((g) => g[1]);
    return [same(states, [...want, "all,rows", "all,rows", "all,rows", "one,name"]) && got[6][2] === "INSERT" && got[11] === "Films" && t.includes("which is a long line") && t.startsWith("# Films\n- [ ] Paterson,") && dk[0] !== "one,name" && dk[1].includes("heron"), got, dk[0]];
  });
  await check("name-plain", async () => {
    const got = [];
    for (const mode of ["plain", "emacs"]) {
      const c = await fresh(mode), to = async (keys) => { await press(keys); await wait(60); got.push(await seen()); };
      await press("<CR>"); await to("<Down><Up>"); await to("<Up>"); await to("<Down>"); await to("<Up><CR>"); await to("<CR>"); await to("<Esc>"); await to("<Esc>");
      got.push(c.file() === PAGE); await done(c);
    }
    const one = ["one,text", "one,name", "one,text", "all,rows", "one,text", "all,rows", "shut,day", true];
    return [same(got, [...one, ...one]), got];
  });
  // the name one is on is seen in every style: not only the colour of its letters changes
  await check("name-seen", async () => {
    const c = await fresh("vim"), got = [];
    await press("<CR>");
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) for (const tone of ["light", "dark"]) {
      await run((s, t) => { document.documentElement.dataset.style = s; document.documentElement.dataset.tone = t; }, style, tone); await wait(60);
      const look = () => run(() => { const s = getComputedStyle(document.querySelector(".kp-head b")); return [s.backgroundColor, s.boxShadow, s.color].join("|"); });
      const a = await look(); await press("ggk"); await wait(40); const b = await look(); await press("j");
      got.push([style, tone, a.split("|")[0] !== b.split("|")[0] || a.split("|")[1] !== b.split("|")[1], a === await look()]);
    }
    await done(c);
    return [got.every((g) => g[2] && g[3]), ...got];
  });
  // a list that begins with a table: from its first row up to the name
  await check("name-over-table", async () => {
    const got = [];
    for (const [mode, up] of [["vim", "k"], ["plain", "<Up>"]]) {
      const c = await fresh(mode, "# T\n| a | b |\n| --- | --- |\n| c | d |\n"); await press("<CR>"); await wait(150);
      for (let i = 0; i < 5 && (await seen()) !== "one,name"; i++) { await press(up); await wait(120); }
      got.push(await seen()); await press("<CR>"); got.push(await seen(), c.file()); await done(c);
    }
    const w = ["one,name", "all,rows", "# T\n| a | b |\n| --- | --- |\n| c | d |\n"];
    return [same(got, [...w, ...w]), got];
  });
  // Escape in vim: it ends what is being done first (writing, a selection, a command, a count, a register), pressed again at
  // once it does nothing, and then it goes one step back at a time; Ctrl+[ is the same key. Held down it is one step
  await check("escape-vim", async () => {
    const c = await fresh("vim"), got = [], ESC = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
    for (const begun of ["A!", "v", "V", "d", "2", "\"a", "g"]) for (const esc of ["<Esc>", "<C-[>"]) {
      const hit = () => (esc === "<Esc>" ? press(esc) : T.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "[", code: "BracketLeft", windowsVirtualKeyCode: 219, modifiers: 2 }));
      if ((await seen()) !== "all,rows") throw new Error("not on all lists before " + begun);
      await press("<CR>" + begun); await hit(); await hit(); await hit(); await wait(60); const a = await seen(), m = await run(() => mode());
      await wait(450); await hit(); await wait(60); got.push([begun, esc, a, m, await seen()]);
    }
    const steps = got.every((g) => g[2] === "one,text" && g[3] === "NORMAL" && g[4] === "all,rows");
    await press("<CR>"); await wait(450); await T.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...ESC });
    for (let i = 0; i < 3; i++) await T.send("Input.dispatchKeyEvent", { type: "rawKeyDown", autoRepeat: true, ...ESC });
    await wait(60); const held = await seen(); await T.send("Input.dispatchKeyEvent", { type: "keyUp", ...ESC });
    await press("<Esc>"); await wait(400); const shut = await seen();
    await done(c);
    return [steps && held === "all,rows" && shut === "shut,day", held, shut, ...got];
  });
  // vim chosen in Settings before Notes has been opened: a list has it too
  await check("keys-chosen-first", async () => {
    const c = await fresh("plain", PAGE, { open: false }), got = [];
    const choose = async (name) => {
      await T.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: ",", code: "Comma", windowsVirtualKeyCode: 188, modifiers: 2 }); await wait(500);
      const hit = await run((n) => { const b = [...document.querySelectorAll("#keys [role=radio], #keys button")].find((x) => x.textContent.trim().toLowerCase().startsWith(n)); b?.click(); return !!b; }, name);
      await wait(100); await press("<Esc>"); await wait(500); return hit;
    };
    got.push(await choose("vim"));
    if (!(await T.lists())) throw new Error("Notes did not open");
    await run(() => { document.querySelector(".kp-all").focus(); }); await press("<CR>"); await wait(100);
    await press("A!"); await wait(50); got.push(await run(() => mode())); await press("<Esc>"); got.push(await run(() => mode()), await run(() => list().split("\n")[0]));
    await wait(450); await press("<Esc>"); await wait(60); got.push(await seen());
    await done(c);
    return [same(got, [true, "INSERT", "NORMAL", "- Paterson!", "all,rows"]), got];
  });
  // a table shown as Markdown: Escape shows the table again, and only the next one leaves
  await check("escape-table", async () => {
    const got = [];
    for (const mode of ["vim", "plain"]) {
      const c = await fresh(mode, "# T\n- a\n\n| a | b |\n| --- | --- |\n| c | d |\n\n- z\n"); await press("<CR>"); await wait(200);
      const bar = () => run(() => !!document.querySelector(".kp-sheet .cm-tmd-bar"));
      const steps = [];
      for (let i = 0; i < 4 && !(await run(() => !!document.activeElement.closest(".tbl-box"))); i++) { await press(mode === "vim" ? "j" : "<Down>"); await wait(150); steps.push(await run(() => document.activeElement.className)); }
      await T.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: ".", code: "Period", windowsVirtualKeyCode: 190, modifiers: 2 }); await wait(250); steps.push(await run(() => [...document.querySelectorAll("[class*=pop]")].filter((n) => n.offsetParent).map((n) => n.textContent.slice(0, 80)))); await press("m"); await wait(300);
      const on = await bar(); await press("<Esc>"); await wait(500); const a = [on, await bar(), (await seen()).split(",")[0]];
      await press("<Esc>"); await wait(500); if ((await seen()).startsWith("one")) await press("<Esc>"); await wait(100); got.push([mode, ...a, await seen(), steps]); await done(c);
    }
    return [got.every((g) => same(g.slice(1, 5), [true, false, "one", "all,rows"])), ...got];
  });
  // vim inside a list: Enter goes to the next line and cuts none; an entry and exit change nothing
  await check("vim-inside", async () => {
    const c = await fresh("vim"), got = [];
    await press("<CR><CR>"); got.push(await run(() => [list(), caret()])); got.push(await seen());
    await press("yyp"); await press("ggVd"); await press("u"); await press("ciwAdam<Esc>"); got.push(await run(() => list()));
    await press("gO"); await wait(60); got.push(await seen()); await until(() => c.file().includes("Adam")); got.push(c.file());
    await done(c);
    return [same(got[0], ["- Paterson\n- Columbus", 2]) && got[1] === "one,text" && got[2].includes("Adam") && got[3] === "all,rows" && got[4].startsWith("# Films\n") && got[4].endsWith(PAGE.slice(PAGE.indexOf("\n# Birds"))), got];
  });
  // "# " inside a list is a small heading, typed or pasted: never a list
  await check("small-heading", async () => {
    const got = [];
    for (const mode of ["vim", "plain"]) {
      const c = await fresh(mode); await press("<CR>");
      if (mode === "vim") await press("Go# For later"); else await press("<Down><End><CR><BS># For later");
      await run(() => { const v = keptV(); v.dispatch({ changes: { from: v.state.doc.length, insert: "\n# Pasted\n- a\n# Twice" }, userEvent: "input.paste" }); });
      const lines = await run(() => list()); await press("<Esc>"); await press("<C-h>"); await wait(60); got.push([lines, await run(() => names())]);
      await until(() => c.file().includes("Twice")); got.at(-1).push(parse(c.file()).lists.length); await done(c);
    }
    return [got.every((g) => /\n## For later\n## Pasted\n- a\n## Twice$/.test(g[0]) && g[1] === "Films,Birds,Quotes,New note" && g[2] === 3), ...got];
  });

  // ---- code in a list: its "# " lines are its own, pasted, typed, saved and read again; opened up they are small headings
  await check("code", async () => {
    const c = await fresh("vim", "# Commands\n- a\n\n# B\n- x\n"), got = [], code = "```sh\n# install\nmake\n```";
    const paste = (t) => run((t) => { const v = keptV(), d = new DataTransfer(); v.dispatch({ selection: { anchor: v.state.doc.length } }); d.setData("text/plain", t); v.contentDOM.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, t);
    await press("<CR>"); await paste("\n" + code); got.push(await run(() => list())); await until(() => c.file().includes("make")); got.push(c.file());
    await press("<Esc>"); await press("<C-h>"); got.push(await run(() => names())); await again(c, "vim"); got.push(await run(() => names()));
    await press("<CR>Go# after<Esc>"); got.push(await run(() => list()));
    await press("Gkdd"); got.push(await run(() => list())); await press("u"); got.push(await run(() => list()));
    await done(c);
    return [same(got, ["- a\n" + code, "# Commands\n- a\n" + code + "\n\n# B\n- x\n", "Commands,B,New note", "Commands,B,New note", "- a\n" + code + "\n## after", "- a\n```sh\n## install\nmake\n## after", "- a\n" + code + "\n## after"]), got];
  });
  // a mark of code begun in one list while a later one has code too: the lists between them stay lists, in the file too
  await check("code-begun", async () => {
    const page = "# A\n- a\n\n# B\n- b\n\n# C\n```\nmake\n```\n", c = await fresh("vim", page), got = [];
    await press("<CR>o"); await run(() => { const v = keptV(); v.dispatch({ changes: { from: v.state.doc.line(2).from, to: v.state.doc.length, insert: "```" }, selection: { anchor: v.state.doc.line(2).from + 3 }, userEvent: "input.type" }); });
    await until(() => (c.file().match(/```/g) || []).length > 2); await wait(300); got.push(parse(c.file()).lists.map((l) => l.name).join(), await run(() => list()));
    await run(() => { const v = keptV(); v.dispatch({ changes: { from: v.state.doc.length, insert: "\nls\n```" }, userEvent: "input.type" }); }); await until(() => c.file().includes("ls")); await wait(300); got.push(c.file()); await done(c);
    return [got[0] === "A,B,C" && got[1] === "- a\n```" && got[2] === page.replace("- a", "- a\n```\nls\n```"), got];
  });
  // a small heading's mark can be deleted
  await check("heading-gone", async () => {
    const got = [], page = "# A\n## small\n- a\n### less\n";
    let c = await fresh("vim near", "# A\n- a\n");
    await until(() => fs.existsSync(path.join(c.diary, ".lists-named"))); writeOutside(path.join(c.diary, "kept.md"), page); await again(c, "vim near");
    await press("<CR>gg0x"); got.push(await run(() => list())); await press("u"); got.push(await run(() => list())); await press("gg0lx"); got.push(await run(() => list())); await press("G0x"); got.push(await run(() => list())); await press("0x"); got.push(await run(() => list())); await done(c);
    c = await fresh("plain near", "# A\n- a\n"); await until(() => fs.existsSync(path.join(c.diary, ".lists-named"))); writeOutside(path.join(c.diary, "kept.md"), page); await again(c, "plain near");
    await press("<CR>"); await run(() => keptV().dispatch({ selection: { anchor: 1 } })); await press("<BS>"); got.push(await run(() => list())); await done(c);
    const gone = "small\n- a\n### less";
    return [same(got, [gone, "## small\n- a\n### less", gone, "small\n- a\n## less", "small\n- a\nless", gone]), got];
  });
  // } and what is typed right after it, by hand or by a macro: for the list gone to
  await check("hop-at-once", async () => {
    const got = [], text = () => run(() => keptText()), page = "# A\n- a1\n- a2\n\n# B\n- b1\n- b2\n\n# C\n- c1\n- c2\n\n# D\n- d1\n- d2\n", without = (...w) => w.reduce((t, x) => t.replace(`- ${x}\n`, ""), page);
    // (the keys of one turn of the page: nothing can come between them)
    const once = (keys) => run((keys) => { for (const key of keys) { const e = { key, code: key, bubbles: true, cancelable: true }; document.activeElement.dispatchEvent(new KeyboardEvent("keydown", e)); } }, [...keys]);
    let c = await fresh("vim", page); await press("<CR>"); await once("}dd"); got.push((await text()) === without("b1"), await run(() => called())); await once("{jdd"); got.push((await text()) === without("b1", "a2")); await done(c);
    c = await fresh("vim", page); await press("<CR>"); await press("qa}ddq"); got.push((await text()) === without("b1")); await press("@a"); await wait(150); got.push((await text()) === without("b1", "c1"), await run(() => called()));
    // (at the last list a macro ends: nothing of it is done there twice)
    await press("5@a"); await wait(150); got.push((await text()) === without("b1", "c1", "d1"), await run(() => called()), await seen()); await press("qb{A!<Esc>q"); await press("gO"); await wait(60); got.push(await seen(), (await text()).includes("- c2!")); await done(c);
    // (gO, and what follows it)
    c = await fresh("vim", page); await press("<CR>"); await once("gOj"); got.push(await seen(), await run(() => chosen())); await done(c);
    // (from a table's cell)
    c = await fresh("vim", "# T\n| a | b |\n| --- | --- |\n| c | d |\n\n# B\n- b1\n- b2\n"); await press("<CR>"); await wait(200); await press("}dd"); await wait(200); got.push(c.file().includes("| c | d |"), await run(() => keptText().includes("| c | d |") && keptText().endsWith("# B\n- b2\n")), await run(() => called())); await done(c);
    return [same(got.slice(0, 11), [true, "B", true, true, true, "C", true, "D", "one,text", "all,rows", true].slice(0, 11)) && got[11] === "all,rows" && got[12] === "B" && got[13] && got[14] && got[15] === "B", got];
  });

  // ---- deleted, and back
  // "Undo" in the message takes back that deletion: after another was sorted, inside a list, with the lists closed
  await check("undo-that-one", async () => {
    const got = [], button = async () => { await click(await middle(() => document.querySelector("#toast button"))); await wait(60); }, names = () => run(() => names());
    // (the message is written again by what is done after: its button is held as the reader's hand would)
    const hold = () => run(() => { window.held = document.querySelector("#toast button"); }), press1 = async () => { await run(() => held.click()); await wait(60); };
    let c = await fresh("vim"); await press("dd"); await press("J"); got.push(await names()); await button(); got.push(await names()); await press("u"); got.push(await names(), (await run(() => keptText())) === PAGE); await press("u"); got.push(await run(() => said())); await done(c);
    c = await fresh("vim"); await press("dd"); await press("<CR>"); got.push(await seen(), await run(() => called())); await button(); got.push(await seen(), await run(() => called()), (await run(() => keptText())) === PAGE); await until(() => c.file().startsWith("# Films")); got.push(c.file() === PAGE); await done(c);
    c = await fresh("vim"); await press("dd"); await press("<Esc>"); got.push(await seen()); await button(); got.push(await seen(), (await run(() => keptText())) === PAGE); await done(c);
    // two deleted, the first brought back by its own button; and one that u brought back already does nothing more
    c = await fresh("vim"); await press("dd"); await hold(); await press("dd"); got.push(await names()); await press1(); got.push(await names()); await press("u"); got.push((await run(() => keptText())) === PAGE); await press1(); got.push((await run(() => keptText())) === PAGE); await done(c);
    return [same(got, ["Quotes,Birds,New note", "Films,Quotes,Birds,New note", "Films,Birds,Quotes,New note", true, "Nothing to undo", "one,text", "Birds", "one,text", "Birds", true, true, "shut,day", "shut,day", true, "Quotes,New note", "Films,Quotes,New note", true, true]), got];
  });
  // a deletion taken back after another window kept the list by writing in it: one list, each line once
  await check("undo-kept-elsewhere", async () => {
    const got = [], bare = (t) => t.split("\n").filter((l) => l.trim()).join("|");
    for (const [how, theirs] of [["u", PAGE.replace("- wren", "- wren\n- jay")], ["u", PAGE.replace("- heron\n- wren", "- wren\n- jay")], ["button", PAGE.replace("- wren", "- wren\n- jay")], ["u", PAGE.replace("# Birds", "# Fowl").replace("- wren", "- wren\n- jay")]]) {
      // (the other window's page is written before this one's deletion is saved)
      const c = await fresh("vim"); await press("jdd"); await run(() => { window.held = document.querySelector("#toast button"); }); writeOutside(path.join(c.diary, "kept.md"), theirs); await until(() => !c.file().includes("wren\n\n") && c.file().includes("jay")); await wait(1300);
      got.push(await run(() => names())); if (how === "u") await press("u"); else await run(() => held.click()); await wait(1300); got.push(await run(() => [names(), chosen()]), bare(c.file()), (await run(() => keptText())) === c.file()); await done(c);
    }
    const page = (name) => bare(PAGE.replace("# Birds", "# " + name).replace("- wren", "- wren\n- jay"));
    const right = (i, name, order) => got[i * 4] === `Films,${name},Quotes,New note` && same(got[i * 4 + 1], [got[i * 4], name]) && (order || [page(name)]).includes(got[i * 4 + 2]) && got[i * 4 + 3];
    return [right(0, "Birds") && right(1, "Birds") && right(2, "Birds") && right(3, "Fowl"), got];
  });
  // d (or Delete) held down
  await check("held-down", async () => {
    const got = [], key = (key, code, times) => (async () => { for (let i = 0; i < times; i++) await T.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: key === "d" ? 68 : 46, ...(key === "d" ? { text: "d" } : {}), autoRepeat: i > 0 }); await T.send("Input.dispatchKeyEvent", { type: "keyUp", key, code }); })();
    let c = await fresh("vim"); await key("d", "KeyD", 6); got.push(await run(() => names())); await wait(800); await press("d"); await key("d", "KeyD", 6); got.push(await run(() => names())); await done(c);
    c = await fresh("plain"); await key("Delete", "Delete", 6); got.push(await run(() => names())); await done(c);
    return [same(got, ["Films,Birds,Quotes,New note", "Birds,Quotes,New note", "Birds,Quotes,New note"]), got];
  });
  await check("delete-undo", async () => {
    const c = await fresh("vim"), got = [];
    await press("jdd"); got.push(await run(() => [names(), said(), chosen()])); await until(() => !c.file().includes("heron")); got.push(c.file());
    // (by the word in the message, long after it was written)
    await click(await middle(() => document.querySelector("#toast button"))); got.push(await run(() => [names(), chosen(), seen()])); await until(() => c.file().includes("heron")); got.push(c.file() === PAGE);
    // all three, taken back one by one with u, while another window adds a point to one of them meanwhile
    await press("ggdddddd"); got.push(await run(() => names())); await until(() => !c.file().includes("#"));
    writeOutside(path.join(c.diary, "kept.md"), "# Garden\n- beans\n"); await run(() => { window.hide(); window.show(); }); await wait(500); got.push(await run(() => names()));
    await press("uuu"); await until(() => c.file().includes("Paterson")); await wait(900); got.push(await run(() => names()), c.file());
    await press("u"); got.push(await run(() => said())); await again(c, "vim"); got.push(await run(() => names()));
    await done(c);
    const all = parse(got[6]);
    return [same(got[0], ["Films,Quotes,New note", "Deleted Birds. Undo", "Quotes"]) && got[1] === "# Films\n- Paterson\n- Columbus\n\n# Quotes\n- It was the right blue.\n" && same(got[2].slice(0, 2), ["Films,Birds,Quotes,New note", "Birds"]) && got[3]
      && got[4] === "New note" && got[5] === "Garden,New note" && ["Paterson", "Columbus", "heron", "wren", "right blue", "beans"].every((w) => got[7].includes(w)) && parse(got[7]).lists.length === 4 && got[9] === got[6], all.lists.length, got];
  });
  // a list open here is deleted in another window: said, and back at all lists; with words here not saved yet, it stays
  await check("deleted-elsewhere", async () => {
    const c = await fresh("vim"), got = [], without = "# Films\n- Paterson\n- Columbus\n\n# Quotes\n- It was the right blue.\n";
    await press("j<CR>"); writeOutside(path.join(c.diary, "kept.md"), without); await run(() => { window.hide(); window.show(); }); await wait(600);
    got.push(await seen(), await run(() => [names(), said()]));
    writeOutside(path.join(c.diary, "kept.md"), PAGE); await run(() => { window.hide(); window.show(); }); await wait(600);
    await press("ggj<CR>"); got.push(await run(() => called())); writeOutside(path.join(c.diary, "kept.md"), without); await press("Aons"); await until(() => c.file().includes("heronons")); await wait(300);
    got.push(await seen(), c.file()); await done(c);
    return [got[0] === "all,rows" && got[1][0] === "Films,Quotes,New note" && /Birds was deleted in another window/.test(got[1][1]) && got[2] === "Birds" && got[3] === "one,text" && got[4].includes("# Birds\n- heronons\n- wren") && got[4].includes("Columbus"), got];
  });

  // ---- sorted
  await check("sort", async () => {
    const c = await fresh("vim"), got = [], names = async () => got.push(await run(() => names()));
    await press("J"); await names(); await press("K"); await names(); await press("2J"); await names(); await press("9K"); await names(); await press("uu"); await names();
    await until(() => c.file().startsWith("# Films")); await wait(900); got.push(c.file() === PAGE);
    // Alt and an arrow, as in a day's list
    await T.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40, modifiers: 1 }); await names();
    // dragged with the mouse: the last above the first, and what another window writes meanwhile comes in
    await run(() => { document.querySelector(".kp-all").focus(); });
    const from = await rowOf("Quotes"), to = await rowOf("Birds");
    await mouse("mouseMoved", ...from); await mouse("mousePressed", ...from); await mouse("mouseMoved", from[0], from[1] - 10); await mouse("mouseMoved", to[0], to[1]); await wait(60);
    got.push(await run(() => [names(), document.querySelector(".kp-row.drag .t")?.textContent]));
    writeOutside(path.join(c.diary, "kept.md"), c.file().replace("- wren", "- wren\n- jay"));
    await mouse("mouseReleased", to[0], to[1]); await wait(80); got.push(await run(() => [names(), seen(), chosen()]));
    await until(() => c.file().startsWith("# Quotes") && c.file().includes("jay")); got.push(c.file());
    await done(c);
    return [same(got.slice(0, 7), ["Birds,Films,Quotes,New note", "Films,Birds,Quotes,New note", "Birds,Quotes,Films,New note", "Films,Birds,Quotes,New note", "Films,Birds,Quotes,New note", true, "Birds,Films,Quotes,New note"])
      && same(got[7], ["Quotes,Birds,Films,New note", "Quotes"]) && same(got[8], ["Quotes,Birds,Films,New note", "all,rows", "Quotes"]) && got[9] === "# Quotes\n- It was the right blue.\n\n# Birds\n- heron\n- wren\n- jay\n\n# Films\n- Paterson\n- Columbus\n", got];
  });

  // ---- renamed: a name another list has is refused, whatever its capitals
  await check("rename", async () => {
    const c = await fresh("vim"), got = [];
    await press("r"); got.push(await run(() => [seen(), document.activeElement.value])); await press("BIRDS<CR>"); got.push(await run(() => [seen(), said()]));
    await run(() => { document.activeElement.value = ""; }); await press("Films to see<CR>"); got.push(await run(() => [seen(), names(), chosen()])); await until(() => c.file().includes("to see")); got.push(c.file());
    await press("r<Esc>"); got.push(await run(() => names()));
    // the menu of a row: the right button, Rename
    await click(await rowOf("Quotes"), "right"); await wait(80); got.push(await run(() => [...document.querySelectorAll(".kp-pop.on [data-i]")].map((n) => n.textContent).join())); await press("<CR>"); await press("Said<CR>"); got.push(await run(() => names()));
    await press("uu"); await until(() => c.file() === PAGE); got.push(c.file() === PAGE); await done(c);
    return [same(got, [["all,naming", "Films"], ["all,naming", "You already have a note called Birds"], ["all,rows", "Films to see,Birds,Quotes,New note", "Films to see"], PAGE.replace("# Films", "# Films to see"), "Films to see,Birds,Quotes,New note", "Rename,Delete", "Films to see,Birds,Said,New note", true]), got];
  });

  // ---- what stands in no list: a row of its own while there is some, and never lost
  await check("loose", async () => {
    const page = "First words, by hand\n- and a point\n\n" + PAGE, c = await fresh("vim", page), got = [];
    got.push(await run(() => names())); await press("GkK"); got.push(await run(() => [chosen(), names()])); await press("<CR>"); got.push(await run(() => [called(), list()]));
    await press("Gothird<Esc><C-h>"); await until(() => c.file().includes("third")); got.push(c.file());
    await press("dd"); await until(() => !c.file().includes("First words")); got.push(c.file()); await press("u"); await until(() => c.file().includes("First words")); got.push(c.file());
    await press("rOdds<CR>"); await until(() => c.file().includes("# Odds")); got.push(await run(() => names()), c.file());
    await press("u"); await until(() => !c.file().includes("Odds")); got.push(c.file()); await done(c);
    const three = page.replace("- and a point\n", "- and a point\nthird\n"), last = got[7];
    return [got[0] === "Films,Birds,Quotes,Not in a note,New note" && got[1][0] === "Not in a note" && got[1][1] === got[0] && same(got[2], ["Not in a note", "First words, by hand\n- and a point"]) && got[3] === three && got[4] === PAGE && got[5] === three
      && got[6] === "Films,Birds,Quotes,Odds,New note" && last.startsWith("# Films") && last.trimEnd().endsWith("\n\n# Odds\nFirst words, by hand\n- and a point\nthird") && got[8] === three, got];
  });

  // ---- words not saved yet, and back to all lists at once: saved, also when the window dies there
  await check("unsaved-and-back", async () => {
    const got = [];
    for (const how of ["wait", "close", "refused"]) {
      const c = await fresh("vim");
      if (how === "refused") await run(() => { const f = window.fetch; window.fetch = (u, o) => (o?.method === "PUT" ? Promise.reject(new Error("no")) : f(u, o)); });
      await press("<CR>o- Stalker<C-h>"); got.push(await seen()); await press("jo"); await press("Trees<CR>elm<C-h>"); await press("2K");
      if (how === "wait") await until(() => c.file().includes("elm")); else { await again(c, "vim"); await until(() => c.file().includes("elm")); }
      await wait(1000); got.push(c.file(), (await run(() => keptText())) === c.file()); await done(c);
    }
    const want = "- Paterson\n- Stalker\n- Columbus";
    return [[0, 3, 6].every((i) => got[i] === "all,rows" && got[i + 1].includes("# Films\n" + want) && /# Trees\n- elm\n/.test(got[i + 1]) && got[i + 1].includes("heron\n- wren") && parse(got[i + 1]).lists.length === 4 && parse(got[i + 1]).lists[1].name === "Trees" && got[i + 2]), got];
  });
  // going back takes away points with nothing in them, and only those; a list looked at and left is left as it is
  await check("tidy", async () => {
    const odd = "# A\n- one\n- \n\n\n- two\n\n\n\n# B\n- x\n", c = await fresh("vim", odd), got = [];
    await press("<CR>jj<C-h>"); await press("j<CR><C-h>"); await wait(1000); got.push(c.file() === odd);
    await press("gg<CR>Goa<Esc>o<Esc><C-h>"); await until(() => c.file().includes("- a")); await wait(1000); got.push(c.file()); await done(c);
    return [got[0] && /^# A\n- one\n\n\n- two\n(- )?a\n+# B\n- x\n$/.test(got[1]), got];
  });
  await check("tidy-keeps", async () => {
    const c = await fresh("vim", "# Q\n> first\n> \n> second\n\n```\n- \n- x\n```\n1. \n- end\n");
    await press("<CR>GA!<Esc>"); await press("<C-h>"); await until(() => c.file().includes("end!")); await wait(900); const got = c.file(); await done(c);
    return [got === "# Q\n> first\n> \n> second\n\n```\n- \n- x\n```\n- end!\n", got];
  });
  // two windows on one page: one sorts, renames and deletes, the other writes; both end with the same page and every word
  await check("two-windows", async () => {
    const c = await fresh("vim"), first = T, got = [];
    const T2 = await tab(await (await fetch(`http://127.0.0.1:${B.port}/json/new?about:blank`, { method: "PUT" })).json());
    await T2.send("Page.addScriptToEvaluateOnNewDocument", { source: HELP }); await T2.open(c.address, "vim"); await T2.lists(); await T2.run(() => document.querySelector(".kp-all").focus());
    // (neither has seen the other's change when it makes its own)
    await T2.press("j<CR>Aons<Esc>o- jay<Esc>"); await first.press("rCinema<CR>"); await first.press("2J");
    await until(() => c.file().includes("jay") && c.file().includes("Cinema")); await wait(1200);
    for (const t of [first, T2]) await t.run(() => { window.hide(); window.show(); }); await wait(900);
    got.push(c.file(), await first.run(() => keptText()), await T2.run(() => keptText()), await T2.run(() => [seen(), called()]));
    await T2.close(); await fetch(`http://127.0.0.1:${B.port}/json/list`); await done(c);
    return [got[0] === "# Birds\n- heronons\n- jay\n- wren\n\n# Quotes\n- It was the right blue.\n\n# Cinema\n- Paterson\n- Columbus\n" && got[1] === got[0] && got[2] === got[0] && same(got[3], ["one,text", "Birds"]), got];
  });
  // an older page: each heading a list, as they were shown, after a copy that stays
  await check("older-page", async () => {
    const old = "# A\n- one\n## B\n- two\n### C\n- three\n", home = path.join(TMP, "older-home"), c = await fresh("vim", old, { home }), got = [await run(() => names()), c.file()];
    const copies = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? copies(path.join(dir, e.name)) : [fs.readFileSync(path.join(dir, e.name), "utf8")]));
    got.push(copies(path.join(home, "earlier")).filter((t) => t === old).length); await done(c);
    return [got[0] === "A,B,C,New note" && got[1] === "# A\n- one\n# B\n- two\n# C\n- three\n" && got[2] === 1, got];
  });

  // ---- "Keep this" into a new list: named on the first screen, the day untouched, the lists closed again
  await check("keep-new", async () => {
    const c = await fresh("vim", PAGE, { open: false }), got = [];
    await run(() => cursorTo("day", 1)); await T.normal(); await press("<C-S-K>"); await wait(500); got.push(await run(() => [...document.querySelectorAll(".kp-pop.on [data-i]")].map((n) => n.textContent).join()));
    await press("<Up><CR>"); got.push(await seen()); await press("<Esc>"); await wait(400); got.push(await seen(), await run(() => keptText()) === PAGE);
    await press("<C-S-K>"); await wait(200); await press("<Up><CR>"); await press("Teas<CR>"); await until(() => c.file().includes("Teas")); await wait(300);
    got.push(await seen(), c.file().slice(PAGE.length), readDay(c.diary)); await done(c);
    return [got[0] === "Films,Birds,Quotes,New note" && got[1] === "all,naming" && got[2] === "shut,day" && got[3] && got[4] === "shut,day" && /^\n# Teas\n- Tea \[\d+ \w+\]\(\d{4}-\d\d-\d\d\.md\)\n?$/.test(got[5]) && got[6] === "Tea", got];
  });
  // an empty list says how a point is added, and a click there or the key does it
  await check("empty-list", async () => {
    const got = [];
    for (const [mode, key, says] of [["vim", "o", "Press o,"], ["plain", "<CR>", "Press Enter,"]]) {
      const c = await fresh(mode, "# Empty\n\n# B\n- x\n"); await press("<CR>"); const hint = () => run(() => { const h = document.querySelector(".kp-hint"); return getComputedStyle(h).display !== "none" && h.textContent; });
      got.push((await hint()).includes(says)); await press(key + "oak"); got.push(await run(() => list()), await hint()); await done(c);
    }
    return [same(got, [true, "- oak", false, true, "- oak", false]), got];
  });
  // how it looks, in each style: a long task's further rows under its words, and a click there; a name of two lines over its
  // list and not on it, in the same place for a short one as before; the name being written selected in the style's own
  // colour; in Upland nothing seen through the name, and the row one is on clear of the fade
  await check("looks", async () => {
    const task = "- [ ] Spirited Away, again with the little one on a rainy Sunday, and then once more in the spring with everybody", many = Array.from({ length: 30 }, (_, i) => `# ${i ? "List " + i : "Winter birds seen from the kitchen"}\n- a\n`).join("\n"), got = [], bad = [];
    const c = await fresh("vim", `# Films\n- Paterson, which is a point of this list that goes over more than one row of it as well\n${task}\n\n# Things to ask grandmother\n- a\n\n${many}`);
    const row = (n, w) => run((n, w) => { const v = keptV(), L = v.state.doc.line(n), a = v.coordsAtPos(L.from + (n === 1 ? 2 : 6), 1), at = L.from + L.text.length; let p = L.from + 10; while (p < at && v.coordsAtPos(p, 1).top < a.bottom) p++; const b = v.coordsAtPos(p + 1, -1) && v.coordsAtPos(p, 1); return w === "x" ? [a.left, b.left] : [b.left, (b.top + b.bottom) / 2, p]; }, n, w);
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) for (const font of ["", "mono"]) {
      await run((s, f) => { document.documentElement.dataset.style = s; document.querySelector(".kp-ed .cm-editor").classList.toggle("cw-mono", !!f); }, style, font); await wait(120);
      await press("gg<CR>"); await wait(80); const [a, b] = await row(2, "x"), [x, y, p] = await row(2, "at"), [l] = await row(1, "x");
      if (Math.abs(a - b) > 1 || (!font && Math.abs(a - l) > 1)) bad.push([style, font, "hang", a, b, l]);
      await click([x + 2, y]); const at = await run(() => keptV().state.selection.main.head); if (Math.abs(at - p) > 1) bad.push([style, font, "click", at, p]);
      const top = () => run(() => keptV().coordsAtPos(0).top - document.querySelector(".kp-head").getBoundingClientRect().bottom); const one = await top();
      await press("<C-h>j<CR>"); await wait(80); const two = await top(), whole = await run(() => { const s = document.querySelector(".kp-head span"); return [!!s.closest(".two"), s.scrollHeight - s.clientHeight, s.scrollWidth - s.clientWidth, s.textContent, s.clientHeight]; }); if (Math.abs(one - two) > 1 || !whole[0] || whole[1] > 4 || whole[2] > 1) bad.push([style, font, "name", one, two, whole]);
      await press("<C-h>r"); const sel = await run(() => { const n = document.querySelector(".kp-row input"), s = getComputedStyle(n, "::selection"), p = document.createElement("i"); p.style.color = "var(--sel)"; n.after(p); const want = getComputedStyle(p).color; p.remove(); return [s.backgroundColor, want]; }); await press("<Esc>"); if (sel[0] !== sel[1]) bad.push([style, "selection", sel]);
      got.push([style, font, Math.round(a - b), Math.round(one), Math.round(two)]);
    }
    await run(() => { document.documentElement.dataset.style = "upland"; }); await wait(120); await press("G"); await press("k".repeat(26)); await T.until(() => document.querySelector(".kp-scroll").style.getPropertyValue("--kp-up") === "26px", 3000);
    const up = await run(() => { const r = document.querySelector(".kp-row[aria-selected=true]").getBoundingClientRect(), s = document.querySelector(".kp-scroll"), h = document.querySelector(".kp-head").getBoundingClientRect(); return [s.scrollTop > 0, r.top - h.bottom, s.style.getPropertyValue("--kp-up"), getComputedStyle(s).maskImage]; });
    if (!up[0] || up[1] < 30 || up[2] !== "26px" || !/^linear-gradient\((rgba\(0, 0, 0, 0\)|transparent)/.test(up[3])) bad.push(up);
    await press("gg"); if (!(await T.until(() => document.querySelector(".kp-scroll").style.getPropertyValue("--kp-up") === "0px", 3000))) bad.push("up at the top");
    await press("jjdd"); const says = await run(() => said()); if (!/^Deleted Winter birds .*[^.]… Undo$/.test(says)) bad.push(says);
    await done(c); return [!bad.length, ...bad, got];
  });
  // in a narrow window: every row in it, a long name cut with an ellipsis, in both screens
  await check("narrow", async () => {
    const long = "Everything the neighbours have ever said about the weather in this town", c = await fresh("vim", `# ${long}\n- a\n\n${PAGE}`), got = [];
    await T.send("Emulation.setDeviceMetricsOverride", { width: 420, height: 760, deviceScaleFactor: 1, mobile: false });
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) {
      await run((s) => { document.documentElement.dataset.style = s; }, style); await wait(150);
      const fits = () => run(() => { const b = document.querySelector(".kp-back").getBoundingClientRect(), x = document.querySelector(".kp-x").getBoundingClientRect(), in_ = (n) => { const r = n.getBoundingClientRect(); return r.left >= b.left - .5 && r.right <= b.right + .5; };
        const s = document.querySelector(".kp-head span"), all = document.querySelector(".kp-sheet").dataset.at === "all"; return [b.left >= 0 && b.right <= innerWidth, document.querySelector(".kp-scroll").scrollWidth <= document.querySelector(".kp-scroll").clientWidth, s.getBoundingClientRect().right <= x.left + 1,
          all ? [...document.querySelectorAll(".kp-row, .kp-row .n")].every(in_) : in_(s), all ? (([t]) => t.scrollWidth > t.clientWidth && getComputedStyle(t).textOverflow === "ellipsis")(document.querySelectorAll(".kp-row .t")) : s.clientHeight > 40 && s.clientHeight < 70].join(); });       // (an open list's name has two lines, and no more)
      const a = await fits(); await press("gg<CR>"); await wait(80); const b = await fits(); await press("<C-h>"); got.push([style, a, b]);
    }
    await T.send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false }); await done(c);
    return [got.every((g) => g[1] === "true,true,true,true,true" && g[2] === g[1]), ...got];
  });
  if (T.errors.length) out.errors = [false, ...T.errors];
} catch (e) { out.broke = [false, String(e?.stack || e)]; }
console.log(JSON.stringify(out));
cleanup();
process.exit(0);
