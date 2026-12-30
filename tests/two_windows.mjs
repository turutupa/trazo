// node two_windows.mjs [browser]: one day open in two windows, in the real page with real keys. Each writes without having
// seen the other's words; then each is come back to. Nothing of either is lost, nothing comes to stand under another
// entry's time, and the cursor and the undo of a window stay its own. Prints {check: [ok, what was seen…]} for
// test_two_windows.py. Every check has a diary, a server and an address of its own. TWO_ONLY=a,b runs a few.
import { buildApp, startServer, startBrowser, tab, makeDiary, readDay, cleanup, wait, TMP } from "./saver_page.mjs";
import path from "path";

const out = {}, only = process.env.TWO_ONLY?.split(",");
setTimeout(() => { console.error("the page did not answer in time"); console.log(JSON.stringify(out)); cleanup(); process.exit(1); }, 1000 * (process.env.TRAZO_PAGE_SECONDS || 200));
const HELP = `window.eds = () => [...document.querySelectorAll(".day.today .cm-content")].map(viewOf);
  window.words = () => eds().map((v) => v.state.doc.toString().trimEnd());
  window.at = () => { const v = eds().find((x) => x.hasFocus); return v ? [eds().indexOf(v), v.state.doc.lineAt(v.state.selection.main.head).text] : null; };
  window.go = (i, n) => { const v = eds()[i], L = v.state.doc.line(Math.min(n, v.state.doc.lines)); v.focus(); v.dispatch({ selection: { anchor: L.from } }); };`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const app = await buildApp(), B = await startBrowser(process.argv[2]), A2 = await tab(await (await fetch(`http://127.0.0.1:${B.port}/json/new?about:blank`, { method: "PUT" })).json()), A1 = B.tab;
for (const t of [A1, A2]) await t.send("Page.addScriptToEvaluateOnNewDocument", { source: HELP });
let n = 0;
async function check(name, today, f, mode = "vim") {
  if (only && !only.includes(name)) return;
  const diary = makeDiary(path.join(TMP, "two-" + ++n), today), srv = await startServer(app, diary), address = `http://127.0.0.1:${srv.port}`;
  const file = () => readDay(diary), back = async (...ts) => { for (const t of ts) { await t.run(() => { window.hide(); window.show(); }); await wait(500); } };
  const holds = async (...ws) => { for (const end = Date.now() + 5000; Date.now() < end; await wait(40)) if (ws.every((w) => (file() || "").includes(w))) break; await wait(900); };
  try { for (const t of [A1, A2]) await t.open(address, mode); out[name] = await f({ file, back, holds, address }); } catch (e) { out[name] = [false, String(e?.stack || e)]; }
  for (const t of [A1, A2]) await t.close();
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
  return [r.status === 200 && same(await r.json(), { ok: true }) && file() === "Coffee\n", r.status];
});
const errors = [...A1.errors, ...A2.errors];
if (errors.length) out.errors = errors.slice(0, 3);
console.log(JSON.stringify(out));
cleanup(); process.exit(0);
