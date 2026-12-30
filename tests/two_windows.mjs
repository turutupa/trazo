// node two_windows.mjs [browser]: one day open in two windows, in the real page with real keys. Each writes without having
// seen the other's words; then each is come back to. Nothing of either is lost, nothing comes to stand under another
// entry's time, and the cursor and the undo of a window stay its own. Prints {check: [ok, what was seen…]} for
// test_two_windows.py. Every check has a diary, a server and an address of its own. TWO_ONLY=a,b runs a few.
import { buildApp, startServer, startBrowser, tab, makeDiary, readDay, cleanup, wait, TMP } from "./saver_page.mjs";
import path from "path";
import { mergeText } from "../src/merge.js";
import { saver, numbers, dayMerge } from "../src/saver.js";

const out = {}, only = process.env.TWO_ONLY?.split(",");
setTimeout(() => { console.error("the page did not answer in time"); console.log(JSON.stringify(out)); cleanup(); process.exit(1); }, 1000 * (process.env.TRAZO_PAGE_SECONDS || 200));
const HELP = `window.wrong = []; { const f = console.error; console.error = (...a) => { wrong.push(String(a[0]?.stack || a[0]).slice(0, 900)); f(...a); }; }
  window.eds = () => [...document.querySelectorAll(".day.today .cm-content")].map(viewOf);
  window.words = () => eds().map((v) => v.state.doc.toString().trimEnd());
  window.at = () => { const v = eds().find((x) => x.hasFocus); return v ? [eds().indexOf(v), v.state.doc.lineAt(v.state.selection.main.head).text] : null; };
  window.go = (i, n) => { const v = eds()[i], L = v.state.doc.line(Math.min(n, v.state.doc.lines)); v.focus(); v.dispatch({ selection: { anchor: L.from } }); };`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// ---- the join by itself: [before, one window's, the other's, joined]
if (!only || only.includes("joins")) {
  const m = dayMerge(mergeText), bad = [
    ["Tea\nRain", "Tea!\nRain", "Tea\nRain!", "Tea!\nRain!"], ["I went home.", "Yesterday I went home.", "I went home. Slept well.", "Yesterday I went home. Slept well."],
    ["Tea", "Tea with milk\nCake", "Tea with milk and sugar", "Tea with milk and sugar\nCake"], ["Tea\n\nRain\n\nWind", "Tea now\n\nRain\n\nWind\nMoon", "Tea\n\nRain fell\n\nWind", "Tea now\n\nRain fell\n\nWind\nMoon"],
    ["Tea\n\n@ 09:00\nRain\n", "Tea\n\n@ 15:00\nRain\n", "Tea\n\n@ 09:00\nRain\nCalled Sam\n", "Tea\n\n@ 09:00\nCalled Sam\n\n@ 15:00\nRain\n"],
    ["Tea\nRain", "Rain", "Tea\nRain fell", "Rain fell"], ["Tea", "> [!private]\nTea", "Tea and cake", "> [!private]\nTea and cake"],
  ].filter(([b, x, y, want]) => m(b, x, y).trimEnd() !== want.trimEnd() || m(b, y, x).trimEnd() !== want.trimEnd()).map(([b, x, y, want]) => [want, m(b, x, y), m(b, y, x)]);
  // (both changed the same words: both are there; and a very long day is joined at once)
  const both = m("Tea at two", "Tea at four", "Tea at nine"), long = Array.from({ length: 3000 }, (_, i) => "line " + i).join("\n"), t0 = performance.now();
  m(long, long.replace("line 7\n", "line 7 more\n"), long + "\nend"); m("x".repeat(2e5), "x".repeat(2e5) + "y", "z" + "x".repeat(2e5)); const ms = performance.now() - t0;
  out.joins = [!bad.length && both.includes("four") && both.includes("nine") && ms < 3000, bad, both, ms];
}
// ---- the saver by itself, with answers that come late
if (!only || only.includes("late")) {
  const calls = [], mem = new Map(), store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) }, tick = () => new Promise((r) => setTimeout(r, 5));
  let text = "Tea", gets = 0, file = { text: "Tea with milk and sugar", version: "v2" };
  const s = saver({ id: "w", name: "day/2026-12-20", text: () => text, put: (t, q) => new Promise((yes) => calls.push({ t, q, yes })), merge: dayMerge(mergeText), numbers: numbers(store, () => 1), diary: () => "", store,
    clock: { set: (f, ms) => (ms < 100 ? setTimeout(f, ms) : 0), clear: clearTimeout }, show: (t) => { text = t; }, get: async () => { gets++; return file; } });
  s.open("Tea", "v0"); text = "Tea with milk"; s.leave(); text += "\nCake"; s.leave();
  calls[0].yes({ ok: true, version: "v1" }); await tick(); calls[1].yes({ conflict: file }); await tick(); await tick();
  const joined = text, sent = calls[2]?.q.base;
  // come back to while its write waits for an answer: the file is read once that has come
  s.refresh(); const early = gets; file = { text: text + "\nMoon", version: "v4" }; calls[2].yes({ ok: true, version: "v3" }); await tick(); await tick();
  out.late = [joined === "Tea with milk and sugar\nCake" && sent === "v2" && early === 0 && gets === 1 && text === joined + "\nMoon" && s.saved(), joined, sent, early, gets, text];
}
const app = await buildApp(), B = await startBrowser(process.argv[2]), A2 = await tab(await (await fetch(`http://127.0.0.1:${B.port}/json/new?about:blank`, { method: "PUT" })).json()), A1 = B.tab;
for (const t of [A1, A2]) await t.send("Page.addScriptToEvaluateOnNewDocument", { source: HELP });
let n = 0;
const said = [];           // what a page reported as an error
async function check(name, today, f, mode = "vim") {
  if (only && !only.includes(name)) return;
  const diary = makeDiary(path.join(TMP, "two-" + ++n), today), srv = await startServer(app, diary), address = `http://127.0.0.1:${srv.port}`;
  const file = () => readDay(diary), back = async (...ts) => { for (const t of ts) { await t.run(() => { window.hide(); window.show(); }); await wait(500); } };
  const holds = async (...ws) => { for (const end = Date.now() + 5000; Date.now() < end; await wait(40)) if (ws.every((w) => (file() || "").includes(w))) break; await wait(900); };
  try { for (const t of [A1, A2]) await t.open(address, mode); out[name] = await f({ file, back, holds, address }); } catch (e) { out[name] = [false, String(e?.stack || e)]; }
  for (const t of [A1, A2]) { said.push(...(await t.run(() => window.wrong || []))); await t.close(); }
  await srv.stop();
}

// words in one, words and the private mark in the other
for (const mode of ["vim", "plain"]) await check("words-" + mode, "Tea\nRain on the roof", async ({ file, back, holds }) => {
  const vim = mode === "vim", got = [];
  await A1.run(() => go(0, 1)); await A2.run(() => go(0, 2));
  await A1.press(vim ? "O> [!private]<Esc>" : "<Home><CR><Up>> [!private]"); await holds("[!private]");
  await A2.press(vim ? "obread<Esc>" : "<End><CR>bread"); await holds("bread");
  got.push(file()); await back(A1, A2);
  got.push(await A1.run(() => words()), await A2.run(() => words()), await A2.run(() => at()));
  // its own last words are what an undo takes away there, not the other's
  await A2.press(vim ? "u" : "<C-z>"); for (const end = Date.now() + 3000; Date.now() < end && file().includes("bread"); await wait(40)); await wait(900); got.push(file());
  const all = got[0].split("\n").filter((l) => l.trim());
  return [same(all.slice(-3), ["Tea", "Rain on the roof", "bread"]) && all.length === 4 && /private/.test(all[0]) && same(got[1], got[2]) && got[2][0].includes("private") && same(got[3], [0, "bread"])
    && /private/.test(got[4]) && !got[4].includes("bread") && got[4].includes("Rain on the roof"), got];
}, mode);
// a new entry in one, words under the first entry in the other: each where it was written
await check("entries", "Tea\n\n@ 00:01\nRain", async ({ file, back, holds }) => {
  const got = [];
  await A2.run(() => go(0, 1)); await A1.run(() => go(1, 1)); await A1.press(":entry<CR>"); await wait(500); await A1.press("moon"); await holds("moon"); await A1.press("<Esc>");
  await A2.press("obread<Esc>"); await holds("bread"); got.push(file()); await back(A1, A2);
  got.push(await A1.run(() => words()), await A2.run(() => words()), await A1.run(() => at()), await A2.run(() => at()));
  // the card that came is written in like any other
  await A2.run(() => go(2, 1)); await A2.press("Aand stars<Esc>"); await holds("stars"); await back(A1); got.push(await A1.run(() => words()));
  return [/^Tea\nbread\n\n@ 00:01\nRain\n\n@ \d\d:\d\d\nmoon\n$/.test(got[0]) && same(got[1], ["Tea\nbread", "Rain", "moon"]) && same(got[2], got[1]) && same(got[3], [2, "moon"]) && same(got[4], [0, "bread"]) && same(got[5], ["Tea\nbread", "Rain", "moonand stars"]), got];
});
// an entry taken away in one is gone in the other, unless the other wrote in it
await check("entry-gone", "Tea\n\n@ 00:01\nRain\n\n@ 00:02\nWind", async ({ file, back }) => {
  const got = [], take = async (t, i) => { await t.run((k) => go(k, 1), i); await t.press("cc"); await wait(100); await t.press("<BS>"); await wait(1500); };
  await A2.run(() => go(2, 1)); await take(A1, 1); got.push(file()); await back(A2); got.push(await A2.run(() => words()), await A2.run(() => at()));
  await A2.press("Ay<Esc>"); await wait(1500); await take(A1, 1); await back(A1, A2); got.push(file(), await A1.run(() => words()), await A2.run(() => words()));
  return [got[0] === "Tea\n\n@ 00:02\nWind\n" && same(got[1], ["Tea", "Wind"]) && same(got[2], [1, "Wind"]) && got[3] === "Tea\n\n@ 00:02\nWindy\n" && same(got[4], ["Tea", "Windy"]) && same(got[5], got[4]), got];
});
// words that come above, while one is written in: the undo, the cursor and "." are of its own words
await check("own-steps", "Tea\nRain\nWind", async ({ file, back, holds }) => {
  const got = [];
  await A2.run(() => go(0, 2)); await A2.press("Ay"); await holds("Rainy");
  await back(A1); await A1.run(() => go(0, 1)); await A1.press("OSun<Esc>GoMoon<Esc>"); await holds("Sun", "Moon"); await back(A2);
  got.push(await A2.run(() => words()), await A2.run(() => at())); await A2.press("s<Esc>.<Esc>"); got.push(await A2.run(() => words())); await A2.press("uuu"); await holds("Sun"); await wait(700); got.push(file());
  return [same(got[0], ["Sun\nTea\nRainy\nWind\nMoon"]) && same(got[1], [0, "Rainy"]) && /^Sun\nTea\nRainy+s[ys]+\nWind\nMoon$/.test(got[2][0]) && /^Sun\nTea\nRain\nWind\nMoon\n?$/.test(got[3]), got];
});
// the private mark above a quote that was pasted there: undoing the quote leaves the mark
await check("private-undo", null, async ({ file, holds }) => {
  await A1.run(() => go(0, 1)); await A2.run(() => go(0, 1)); await A1.press("i> [!private]<CR><CR>A quiet word<Esc>"); await holds("quiet");
  await A2.run(() => { const d = new DataTransfer(); d.setData("text/plain", "> quote"); document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); });
  await holds("quote"); const joined = file(); await A2.press("<Esc>u"); await wait(1500);
  return [/^> \[!private\]$/m.test(joined) && joined.includes("quote") && /^> \[!private\]$/m.test(file()) && file().includes("A quiet word") && !file().includes("quote"), joined, file()];
});
// words put above a first entry that has a time: the cursor stays in its entry
await check("above-the-first", "@ 00:01\nRain", async ({ file, back }) => {
  await A2.run(() => go(0, 1)); await A2.press("A"); const fs = (await import("fs")).default, { dayFile } = await import("./saver_page.mjs");
  fs.writeFileSync(dayFile(path.join(TMP, "two-" + n)), "Early\n\n@ 00:01\nRain\n"); await back(A2); const at = await A2.run(() => at()), words = await A2.run(() => words());
  await A2.press("y"); await wait(1500);
  return [same(at, [1, "Rain"]) && same(words, ["Early", "Rain"]) && file() === "Early\n\n@ 00:01\nRainy\n", at, words, file()];
});
// both at once, a line each time, neither come back to: every line of both is there once
await check("at-once", "Tea", async ({ file, holds }) => {
  await A1.run(() => go(0, 1)); await A2.run(() => go(0, 1));
  for (let i = 0; i < 6; i++) { await Promise.all([A1.press(`oone${i}<Esc>`), A2.press(`otwo${i}<Esc>`)]); await wait(i % 2 ? 900 : 150); }
  await holds("one5", "two5"); await wait(1500);
  const f = file(), bad = Array.from({ length: 6 }, (_, i) => ["one" + i, "two" + i]).flat().filter((w) => f.split("\n").filter((l) => l.trim() === w).length !== 1);
  return [!bad.length && f.split("\n").filter((l) => l === "Tea").length === 1, bad, f];
});
// a page of the version before (its writes name no version) is written as it was
await check("no-version", "Tea", async ({ file, address }) => {
  const d = await A1.run(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; });
  const r = await fetch(`${address}/api/day/${d}`, { method: "PUT", body: "Coffee\n" });
  const ok = r.status === 200 && same(await r.json(), { ok: true }) && file() === "Coffee\n", put = (body) => fetch(`${address}/api/day/${d}`, { method: "PUT", body });
  // (but never over the line that keeps a day private)
  await put("> [!private]\nCoffee\n"); const no = await put("Coffee and cake\n");
  return [ok && no.status === 409 && file() === "> [!private]\nCoffee\n", r.status, no.status, file()];
});
const errors = [...A1.errors, ...A2.errors, ...said];
if (errors.length) out.errors = errors.slice(0, 3);
console.log(JSON.stringify(out));
cleanup(); process.exit(0);
