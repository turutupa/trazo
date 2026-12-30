// node saver_browser.mjs [--runs N] [--seed S] [--workers W] [--browser EXE] [--quiet | --show]: random runs of a person writing in
// the real page against the real server, through tests/saver_proxy.mjs, which now and then holds, refuses, loses or
// delays the page's writes. Run i uses the seed S + i (a small seeded generator: the same seed makes the same choices;
// `--seed N --runs 1` plays one again). Each run: a fresh made-up diary (today with a few lines, kept.md with two lists),
// vim or plain keys (by the seed), 10 to 25 random steps from: a line typed at the end of today / of a list, a line
// deleted (vim dd, plain the line selected and deleted), undo (u, Ctrl+Z), :w (vim), a wait of 0 to 1.2 s, the window
// left and come back to (blur, or hidden), the window closed and opened again (later), the next write held, the held
// writes let go in a random order, the next write refused (500), the next answer lost, the next answer late, and in some
// runs a point added to kept.md by another editor (the app open or closed).
// After the steps: the proxy lets everything through, held writes go (random order), the window is come back to, and
// once nothing has been written for 1.5 s (up to 14 s) it checks:
//   A  the file of today and kept.md hold exactly what the editors show (a day with no words has no file);
//   B  whenever the page said "Saved" after :w, the file held what the editor showed (at :w or at that moment), unless a
//      write of the day was being held, refused, lost or answered late by the proxy since that :w;
//   C  after a close and an opening, the page shows what the editors showed before closing; and the editors' text never
//      changes but by the keys (Notes: in runs with no outside edit);
//   D  every point added from outside is in kept.md and on the page under the heading it was put under, every line typed
//      and not deleted or undone by the keys is there too (in its list), and no line the keys took away comes back.
// Prints a line a run (the seed, the mode, which checks failed), the steps and what was seen for each failed run (--quiet:
// not; --show: for every run), and at the end one line of JSON: {runs, seconds, failedRuns, by, failed: [{seed, mode,
// checks}], broke: [...]}. Each worker has one browser and one server; each run a wiped diary and a proxy of its own (a new
// address, so the browser's storage starts empty).
// A proxy that holds a save until after a newer one (held writes go in any order, also those of a closed window) lets an
// older text of a day land last: no check excuses that.
import path from "path";
import { buildApp, startServer, startBrowser, makeDiary, readKept, readDay, writeOutside, cleanup, wait, TMP } from "./saver_page.mjs";
import { startProxy } from "./saver_proxy.mjs";

const arg = (name, dflt) => { const i = process.argv.indexOf("--" + name); return i < 0 ? dflt : process.argv[i + 1]; };
const RUNS = +arg("runs", process.env.SAVER_RUNS || 20), SEED = +arg("seed", process.env.SAVER_SEED || 1), WORKERS = +arg("workers", process.env.SAVER_WORKERS || 4);
const QUIET = process.argv.includes("--quiet"), SHOW = process.argv.includes("--show"), BROWSER = arg("browser", undefined);

function rng(seed) {          // mulberry32
  let a = (Math.imul(seed, 2654435761) ^ 0x9E3779B9) >>> 0;     // (near seeds far apart)
  const r = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.pick = (xs) => xs[Math.floor(r() * xs.length)];
  r.shuffle = (xs) => { const a2 = [...xs]; for (let i = a2.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a2[i], a2[j]] = [a2[j], a2[i]]; } return a2; };
  return r;
}
const TOKEN = /\b[qo]\d+[qo]\b/g;
const tokens = (t) => new Set((t || "").match(TOKEN) || []);
// the heading of the list a token's line is in ("" above every heading; null: not there)
function headingOf(text, tok) {
  const lines = (text || "").split("\n"), i = lines.findIndex((l) => l.match(TOKEN)?.includes(tok));
  if (i < 0) return null;
  for (let j = i; j >= 0; j--) if (/^#{1,3} /.test(lines[j])) return lines[j];
  return "";
}
const dayEq = (file, shown) => (file == null ? shown != null && !shown.trim() : file === shown);
const keptEq = (file, shown) => (file == null ? shown === "" : file === shown);
const short = (t) => (t == null ? t : t.length > 300 ? t.slice(0, 300) + "…" : t);

async function oneRun(W, seed) {
  const r = rng(seed), T = W.T, mode = r() < 0.5 ? "vim" : "plain", outsideRun = r() < 0.5;
  let n = 0;
  const tok = (c = "q") => `${c}${++n}${c}`;
  // the diary: today with 1 to 4 lines, kept.md with two lists
  const dayWords = ["Tea at the window", "Rain on the roof", "A long walk", "Bread rose well"].slice(0, r.int(1, 4)).map((w) => `${w} ${tok()}`);
  const today = dayWords.join("\n"), kept = `# Shop\n- tea ${tok()}\n- milk ${tok()}\n\n# Books\n- Dune ${tok()}\n- Emma ${tok()}\n`;
  makeDiary(W.diary, today, kept);
  const px = await startProxy(W.srv.port), keptFile = path.join(W.diary, "kept.md");
  const steps = [], fails = { A: [], B: [], C: [], D: [] }, saw = [];
  // what the keys made: alive tokens (where they are: "day" or the heading of their list), and those the keys took away
  const alive = new Map(), gone = new Set(), outside = new Set();
  for (const t of tokens(today)) alive.set(t, "day");
  for (const t of tokens(kept)) alive.set(t, headingOf(kept, t));
  let closed = false, last = null, outsideDone = false, wSince = null, wTexts = [], lastEdited = null;
  const cEvents = [];
  const texts = () => T.texts();
  // B: each "Saved", the file at once
  T.onToast = (t) => {
    if (t.text !== "Saved") return;
    const file = readDay(W.diary), since = wSince ?? t.at;
    const excused = px.held.some((h) => h.entry.kind === "day") || px.pending("day").length || px.atServer.day ||
      px.log.some((e) => e.kind === "day" && e.at >= since - 50 && ["refused", "lost", "dropping", "late", "held", "released"].includes(e.state)) ||
      px.log.some((e) => e.kind === "day" && e.at >= since - 50 && e.reached && e.reached >= t.at - 30);
    if (!excused && !dayEq(file, t.day) && !wTexts.some((w) => dayEq(file, w))) fails.B.push({ step: steps.length, said: t.text, page: short(t.day), atW: wTexts.map(short), file: short(file) });
    wSince = null; wTexts = [];
  };

  const open = async () => {
    await T.open(px.address, mode);
    if (!(await T.lists())) throw new Error("Notes did not open");
  };
  // the texts before a key step: anything changed since the last one was not the keys
  const before = async (label) => {
    const now = await texts();
    if (last) {
      if (now.day !== last.day) cEvents.push({ kind: "day", step: steps.length, label, was: short(last.day), now: short(now.day) });
      if (now.kept !== last.kept) cEvents.push({ kind: "kept", step: steps.length, label, was: short(last.kept), now: short(now.kept), outsideBefore: outsideDone });
    }
    return now;
  };
  // …and after it: what the keys added and took away
  const after = async (was) => {
    await wait(30);
    const now = await texts();
    for (const where of ["day", "kept"]) {
      const a = tokens(was[where]), b = tokens(now[where]);
      for (const t of a) if (!b.has(t)) { alive.delete(t); gone.add(t); }
      for (const t of b) if (!a.has(t)) { alive.set(t, where === "day" ? "day" : headingOf(now.kept, t)); gone.delete(t); }
    }
    last = now;
  };
  const normal = () => (mode === "vim" ? T.normal() : null);
  // lines the keys may take away: a line with a token of its own (no heading, no point added from outside)
  const deletable = (t) => (t || "").split("\n").map((l, i) => [l, i + 1]).filter(([l]) => !/^#/.test(l) && (l.match(TOKEN) || []).length && (l.match(TOKEN) || []).every((x) => !outside.has(x)));

  const KEYS = {
    async typeDay() {
      const was = await before("type in today"), t = tok(), lines = (was.day || "").split("\n").length, at = r.int(1, lines);
      steps.push(`type "${t}" after line ${at} of today`); lastEdited = "day";
      await T.run((k) => cursorTo("day", k, true), at);
      if (mode === "vim") { await normal(); await T.press(`o${t}<Esc>`); } else await T.press(`<End><CR>${t}`);
      await after(was);
    },
    async typeKept() {
      const was = await before("type in Notes"), t = tok(), list = r.pick(["# Shop", "# Books"]);
      const ls = (was.kept || "").split("\n"); let h = ls.indexOf(list);
      if (h < 0) { steps.push(`(no list ${list})`); return; }
      let k = h; for (let i = h + 1; i < ls.length && !/^#{1,3} /.test(ls[i]); i++) if (ls[i].trim()) k = i;
      steps.push(`type "${t}" at the end of ${list}`); lastEdited = "kept";
      await T.run((m) => cursorTo("kept", m, true), k + 1);
      if (mode === "vim") { await normal(); await T.press(`o${t}<Esc>`); } else await T.press(`<End><CR>${t}`);
      await after(was);
    },
    async deleteLine() {
      const was = await before("delete a line"), where = r() < 0.5 ? "day" : "kept", lines = deletable(was[where]);
      if (!lines.length) { steps.push(`(nothing to delete in ${where})`); return; }
      const [text, k] = r.pick(lines);
      steps.push(`delete line ${k} of ${where} ("${text}")`); lastEdited = where;
      const [at, count] = await T.run((w, m) => { cursorTo(w, m, true); const { doc, selection } = (w === "day" ? dayV() : keptV()).state; return [doc.lineAt(selection.main.head).number, doc.lines]; }, where, k);
      if (mode === "vim") { await normal(); await T.press("dd"); } else await T.press("<End><S-Home><BS>" + (at > 1 ? "<BS>" : count > 1 ? "<Del>" : ""));
      await after(was);
    },
    async undo() {
      // (mostly where the keys last wrote or deleted)
      const was = await before("undo"), where = lastEdited && r() < 0.8 ? lastEdited : r() < 0.5 ? "day" : "kept";
      steps.push(`undo in ${where}`);
      await T.run((w) => (w === "day" ? dayV() : keptV()).focus(), where);
      if (mode === "vim") { await normal(); await T.press("u"); } else await T.press("<C-z>");
      await after(was);
    },
    async write() {
      const was = await before(":w");
      steps.push(":w in today");
      await T.run(() => dayV().focus()); await normal();
      wSince ??= Date.now(); wTexts.push(was.day);
      await T.press(":w<CR>");
      await after(was);
    },
  };
  const OTHER = {
    async wait() { const ms = r.int(0, 1200); steps.push(`wait ${ms} ms`); await wait(ms); },
    async hide() {
      const how = r() < 0.5 ? "blur" : "hidden", ms = r.int(0, 600);
      steps.push(`window left (${how}) for ${ms} ms`);
      await T.run((h) => (h === "blur" ? dispatchEvent(new Event("blur")) : hide()), how);
      await wait(ms);
      await T.run((h) => (h === "blur" ? dispatchEvent(new Event("focus")) : show()), how);
    },
    async close() {
      last = await texts();
      steps.push("window closed");
      W.closedWith = last;
      await T.close(); closed = true;
    },
    async hold() { if (px.held.length + px.rules.filter((x) => x.do === "hold").length >= 3) return OTHER.release(); steps.push("hold the next write"); px.next("any", "hold"); },
    async release() {
      const order = r.shuffle(px.held.map((_, i) => i));
      steps.push(`let held writes go (${px.held.length}: ${order.join(",")})`);
      const all = px.held.splice(0);
      for (const i of order) await all[i].go();
    },
    async refuse() { steps.push("refuse the next write"); px.next("any", "refuse"); },
    async lose() { steps.push("lose the next answer"); px.next("any", "drop"); },
    async late() { const ms = r.int(200, 2500); steps.push(`answer the next write ${ms} ms late`); px.next("any", "late", ms); },
    async outside() {
      const t = tok("o"), list = r.pick(["# Shop", "# Books"]);
      for (let i = 0; i < 100 && px.atServer.kept; i++) await wait(10);
      const text = readKept(W.diary) ?? "", ls = text.split("\n"), h = ls.indexOf(list);
      if (h < 0) { steps.push(`(outside: no list ${list} in the file)`); return; }
      let k = h; for (let i = h + 1; i < ls.length && !/^#{1,3} /.test(ls[i]); i++) if (ls[i].trim()) k = i;
      ls.splice(k + 1, 0, `- from outside ${t}`);
      writeOutside(keptFile, ls.join("\n"));
      alive.set(t, list); outside.add(t); outsideDone = true;
      steps.push(`outside: "- from outside ${t}" under ${list} in kept.md${closed ? " (window closed)" : ""}`);
    },
    async open() {
      steps.push("window opened again");
      await open(); closed = false;
      const want = W.closedWith;
      // C: what the editors showed before closing (Notes: in runs with no outside edit so far)
      const same = (x) => x.day === want.day && (outsideDone || x.kept === want.kept);
      let now = await texts();
      for (const end = Date.now() + 3000; !same(now) && Date.now() < end; now = await texts()) await wait(100);
      if (now.day !== want.day) fails.C.push({ step: steps.length, what: "today after opening again", before: short(want.day), now: short(now.day) });
      if (!outsideDone && now.kept !== want.kept) fails.C.push({ step: steps.length, what: "Notes after opening again", before: short(want.kept), now: short(now.kept) });
      last = now;
    },
  };
  const choose = () => {
    if (closed) return r.pick(["wait", "open", "open", "release", ...(outsideRun ? ["outside", "outside"] : []), "hold", "refuse"]);
    const w = [["typeDay", 2], ["typeKept", 2], ["deleteLine", 3], ["undo", 3], ["write", mode === "vim" ? 1.5 : 0], ["wait", 2], ["hide", 1.5], ["close", 1.5],
      ["hold", 1.5], ["release", 1.5], ["refuse", 1.5], ["lose", 1.5], ["late", 0.7], ["outside", outsideRun ? 0.8 : 0]];
    let x = r() * w.reduce((s, [, k]) => s + k, 0);
    for (const [name, k] of w) if ((x -= k) < 0) return name;
    return "wait";
  };

  const t0 = Date.now();
  try {
    await open();
    last = await texts();
    const count = r.int(10, 25);
    for (let i = 0; i < count; i++) {
      const s = choose();
      await (KEYS[s] || OTHER[s])();
    }
    // the end: everything goes through, held writes go, the window is there (come back to)
    px.clear();
    const ends = Date.now();
    await OTHER.release();
    if (closed) await OTHER.open();
    await T.run(() => { show(); dispatchEvent(new Event("focus")); });
    const settled = await px.settle(1500, 14000);
    let fin, files;
    for (;;) {
      fin = await texts(); files = { day: readDay(W.diary), kept: readKept(W.diary) };
      if ((dayEq(files.day, fin.day) && keptEq(files.kept, fin.kept)) || Date.now() - ends > 14000) break;
      await wait(250);
    }
    if (!dayEq(files.day, fin.day)) fails.A.push({ what: "today", file: short(files.day), page: short(fin.day), settled });
    if (!keptEq(files.kept, fin.kept)) fails.A.push({ what: "kept.md", file: short(files.kept), page: short(fin.kept), settled });
    for (const e of cEvents) if (e.kind === "day" || !outsideDone) fails.C.push({ what: `${e.kind} changed before "${e.label}" (step ${e.step}), not by the keys`, was: e.was, now: e.now });
    // D
    for (const [t, where] of alive) {
      for (const [label, text] of [["file", where === "day" ? files.day : files.kept], ["page", where === "day" ? fin.day : fin.kept]]) {
        if (where === "day") { if (!tokens(text).has(t)) fails.D.push({ what: `${t} (today) missing from the ${label}` }); continue; }
        const h = headingOf(text, t);
        if (h == null) fails.D.push({ what: `${t} (${outside.has(t) ? "outside, " : ""}under ${where}) missing from the ${label}` });
        else if (h !== where) fails.D.push({ what: `${t} under ${JSON.stringify(h)} in the ${label}, put under ${JSON.stringify(where)}` });
      }
    }
    for (const t of gone) if (!alive.has(t) && [files.day, files.kept, fin.day, fin.kept].some((x) => tokens(x).has(t))) fails.D.push({ what: `${t}, taken away by the keys, came back` });
    saw.push({ file: { day: short(files.day), kept: short(files.kept) }, page: { day: short(fin.day), kept: short(fin.kept) } });
  } catch (e) {
    return { seed, mode, broke: String(e?.stack || e), steps, seconds: (Date.now() - t0) / 1000 };
  } finally {
    W.T.onToast = null;
    await px.close();
    await T.close().catch(() => {});
  }
  const checks = Object.keys(fails).filter((k) => fails[k].length);
  return { seed, mode, outside: outsideRun && outsideDone, checks, fails, steps, saw, writes: px.log.map((e) => `${e.kind}:${e.state}`), seconds: (Date.now() - t0) / 1000 };
}

const started = Date.now(), results = [];
let next = 0, failedToStart = null;
const workers = [];
try {
  const app = await buildApp();
  await Promise.all(Array.from({ length: Math.min(WORKERS, RUNS) }, async (_, w) => {
    const diary = path.join(TMP, `diary-w${w}`);
    makeDiary(diary, "", "");
    const W = { diary, srv: await startServer(app, diary), B: await startBrowser(BROWSER) };
    W.T = W.B.tab; workers.push(W);
    while (next < RUNS) {
      const seed = SEED + next++;
      const got = await oneRun(W, seed);
      results.push(got);
      const line = got.broke ? `run seed=${seed} ${got.mode} BROKE ${got.broke.split("\n")[0]}` : `run seed=${seed} ${got.mode}${got.outside ? " outside" : ""} ${got.checks.length ? "FAIL " + got.checks.join(",") : "ok"} (${got.steps.length} steps, ${got.seconds.toFixed(1)} s)`;
      console.log(line);
      if (SHOW || (!QUIET && (got.broke || got.checks.length))) console.log(JSON.stringify({ seed, mode: got.mode, steps: got.steps, fails: got.fails, saw: got.saw, writes: got.writes }, null, 1));
    }
  }));
} catch (e) { failedToStart = String(e?.stack || e); console.error(failedToStart); }
for (const W of workers) { W.B.stop(); await W.srv.stop(); }
cleanup();
const failed = results.filter((x) => x.checks?.length).map((x) => ({ seed: x.seed, mode: x.mode, checks: x.checks }));
const broke = results.filter((x) => x.broke).map((x) => ({ seed: x.seed, broke: x.broke.split("\n")[0] }));
const by = Object.fromEntries(["A", "B", "C", "D"].map((k) => [k, failed.filter((f) => f.checks.includes(k)).length]));
console.log(JSON.stringify({ runs: results.length, seconds: Math.round((Date.now() - started) / 1000), failedRuns: failed.length, by, failed, broke, error: failedToStart }));
process.exit(0);
