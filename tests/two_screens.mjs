// node two_screens.mjs [browser]: Lists' two screens (src/kept.js) in the real page with real keys and a real mouse: a list's
// name reached and left, lists sorted, renamed, deleted and brought back, what stands in no list, and above all that no
// word is lost on the way. First its text alone (src/lists.js), without a page. Prints {check: [ok, what was seen…]} for
// test_two_screens.py. Every check has a diary, a server and an address of its own. TWO_ONLY=a,b runs a few.
import fs from "fs";
import path from "path";
import { buildApp, startServer, startBrowser, tab, makeDiary, readKept, readDay, writeOutside, cleanup, wait, TMP } from "./saver_page.mjs";
import { parse, compose, renew, merge } from "../src/lists.js";

const out = {}, only = process.env.TWO_ONLY?.split(",");
setTimeout(() => { console.error("the page did not answer in time"); console.log(JSON.stringify(out)); cleanup(); process.exit(1); }, 1000 * (process.env.CANDLEWICK_PAGE_SECONDS || 400));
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
const LINES = ["# A", "# B", "#  C ", "# ", "#", "## small", "- one", "- two", "- ", "", "", " ", "words", "#tag", "\t- deep"];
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
  if (open && !(await T.lists())) throw new Error("Lists did not open");
  await run(() => { document.querySelector(".kp-all").focus(); });
  return c;
}
const again = async (c, mode) => { await T.open(c.address, mode); if (!(await T.lists())) throw new Error("Lists did not open again"); await run(() => { document.querySelector(".kp-all").focus(); }); };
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
    await to("<CR>"); got.push(await run(() => chosen())); await press("<CR>ggk"); await to("h"); await press("<CR>ggk"); await to("<C-h>"); await press("<CR>ggk"); await to("<Esc>"); await press("ggk"); await to("x");
    const t = await run(() => keptText());
    await press("<CR>jl"); await press("ggdk"); await wait(60); const dk = [await seen()]; await press("<Esc>u"); dk.push(await run(() => keptText()));          // (an operator is no way there)
    await done(c);
    const want = ["one,text", "one,name", "one,text", "one,name", "one,text", "one,name", "one,text", "one,name", "one,text", "one,name", "all,rows"];
    const states = got.filter(Array.isArray).map((g) => g[1]);
    return [same(states, [...want, "all,rows", "all,rows", "one,text", "one,name"]) && got[6][2] === "INSERT" && got[11] === "Films" && t.includes("which is a long line") && t.startsWith("# Films\n- [ ] Paterson,") && dk[0] !== "one,name" && dk[1].includes("heron"), got, dk[0]];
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
  // vim inside a list: Escape never leaves it; Enter goes to the next line and cuts none; an entry and exit change nothing
  await check("vim-inside", async () => {
    const c = await fresh("vim"), got = [];
    await press("<CR><CR>"); got.push(await run(() => [list(), caret()])); await press("<Esc><Esc><Esc>"); got.push(await seen());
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
    return [got.every((g) => /\n## For later\n## Pasted\n- a\n## Twice$/.test(g[0]) && g[1] === "Films,Birds,Quotes,New list" && g[2] === 3), ...got];
  });

  // ---- deleted, and back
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
    return [same(got[0], ["Films,Quotes,New list", "Deleted Birds. Undo", "Quotes"]) && got[1] === "# Films\n- Paterson\n- Columbus\n\n# Quotes\n- It was the right blue.\n" && same(got[2].slice(0, 2), ["Films,Birds,Quotes,New list", "Birds"]) && got[3]
      && got[4] === "New list" && got[5] === "Garden,New list" && ["Paterson", "Columbus", "heron", "wren", "right blue", "beans"].every((w) => got[7].includes(w)) && parse(got[7]).lists.length === 4 && got[9] === got[6], all.lists.length, got];
  });
  // a list open here is deleted in another window: said, and back at all lists; with words here not saved yet, it stays
  await check("deleted-elsewhere", async () => {
    const c = await fresh("vim"), got = [], without = "# Films\n- Paterson\n- Columbus\n\n# Quotes\n- It was the right blue.\n";
    await press("j<CR>"); writeOutside(path.join(c.diary, "kept.md"), without); await run(() => { window.hide(); window.show(); }); await wait(600);
    got.push(await seen(), await run(() => [names(), said()]));
    writeOutside(path.join(c.diary, "kept.md"), PAGE); await run(() => { window.hide(); window.show(); }); await wait(600);
    await press("ggj<CR>"); got.push(await run(() => called())); writeOutside(path.join(c.diary, "kept.md"), without); await press("Aons"); await until(() => c.file().includes("heronons")); await wait(300);
    got.push(await seen(), c.file()); await done(c);
    return [got[0] === "all,rows" && got[1][0] === "Films,Quotes,New list" && /Birds was deleted in another window/.test(got[1][1]) && got[2] === "Birds" && got[3] === "one,text" && got[4].includes("# Birds\n- heronons\n- wren") && got[4].includes("Columbus"), got];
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
    return [same(got.slice(0, 7), ["Birds,Films,Quotes,New list", "Films,Birds,Quotes,New list", "Birds,Quotes,Films,New list", "Films,Birds,Quotes,New list", "Films,Birds,Quotes,New list", true, "Birds,Films,Quotes,New list"])
      && same(got[7], ["Quotes,Birds,Films,New list", "Quotes"]) && same(got[8], ["Quotes,Birds,Films,New list", "all,rows", "Quotes"]) && got[9] === "# Quotes\n- It was the right blue.\n\n# Birds\n- heron\n- wren\n- jay\n\n# Films\n- Paterson\n- Columbus\n", got];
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
    return [same(got, [["all,naming", "Films"], ["all,naming", "You already have a list called Birds"], ["all,rows", "Films to see,Birds,Quotes,New list", "Films to see"], PAGE.replace("# Films", "# Films to see"), "Films to see,Birds,Quotes,New list", "Rename,Delete", "Films to see,Birds,Said,New list", true]), got];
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
    return [got[0] === "Films,Birds,Quotes,Not in a list,New list" && got[1][0] === "Not in a list" && got[1][1] === got[0] && same(got[2], ["Not in a list", "First words, by hand\n- and a point"]) && got[3] === three && got[4] === PAGE && got[5] === three
      && got[6] === "Films,Birds,Quotes,Odds,New list" && last.startsWith("# Films") && last.trimEnd().endsWith("\n\n# Odds\nFirst words, by hand\n- and a point\nthird") && got[8] === three, got];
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
    return [got[0] === "A,B,C,New list" && got[1] === "# A\n- one\n# B\n- two\n# C\n- three\n" && got[2] === 1, got];
  });

  // ---- "Keep this" into a new list: named on the first screen, the day untouched, the lists closed again
  await check("keep-new", async () => {
    const c = await fresh("vim", PAGE, { open: false }), got = [];
    await run(() => cursorTo("day", 1)); await T.normal(); await press("<C-S-K>"); await wait(500); got.push(await run(() => [...document.querySelectorAll(".kp-pop.on [data-i]")].map((n) => n.textContent).join()));
    await press("<Up><CR>"); got.push(await seen()); await press("<Esc>"); await wait(400); got.push(await seen(), await run(() => keptText()) === PAGE);
    await press("<C-S-K>"); await wait(200); await press("<Up><CR>"); await press("Teas<CR>"); await until(() => c.file().includes("Teas")); await wait(300);
    got.push(await seen(), c.file().slice(PAGE.length), readDay(c.diary)); await done(c);
    return [got[0] === "Films,Birds,Quotes,New list" && got[1] === "all,naming" && got[2] === "shut,day" && got[3] && got[4] === "shut,day" && /^\n# Teas\n- Tea \[\d+ \w+\]\(\d{4}-\d\d-\d\d\.md\)\n?$/.test(got[5]) && got[6] === "Tea", got];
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
  // in a narrow window: every row in it, a long name cut with an ellipsis, in both screens
  await check("narrow", async () => {
    const long = "Everything the neighbours have ever said about the weather in this town", c = await fresh("vim", `# ${long}\n- a\n\n${PAGE}`), got = [];
    await T.send("Emulation.setDeviceMetricsOverride", { width: 420, height: 760, deviceScaleFactor: 1, mobile: false });
    for (const style of ["terminal", "modern", "almanac", "upland", "loom"]) {
      await run((s) => { document.documentElement.dataset.style = s; }, style); await wait(150);
      const fits = () => run(() => { const b = document.querySelector(".kp-back").getBoundingClientRect(), x = document.querySelector(".kp-x").getBoundingClientRect(), in_ = (n) => { const r = n.getBoundingClientRect(); return r.left >= b.left - .5 && r.right <= b.right + .5; };
        const s = document.querySelector(".kp-head span"), all = document.querySelector(".kp-sheet").dataset.at === "all"; return [b.left >= 0 && b.right <= innerWidth, document.querySelector(".kp-scroll").scrollWidth <= document.querySelector(".kp-scroll").clientWidth, s.getBoundingClientRect().right <= x.left + 1,
          all ? [...document.querySelectorAll(".kp-row, .kp-row .n")].every(in_) : in_(s), all ? (([t]) => t.scrollWidth > t.clientWidth && getComputedStyle(t).textOverflow === "ellipsis")(document.querySelectorAll(".kp-row .t")) : s.scrollWidth > s.clientWidth].join(); });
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
