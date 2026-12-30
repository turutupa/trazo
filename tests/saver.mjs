// node tests/saver.mjs [--runs 20000] [--from 1] [--jobs 12] [--without RULE] [--seed N] [--rules] [--join [merge.js]]
//                      [--root DIR] [--only KIND] [--hard]
// The saver (src/saver.js) and the join (src/merge.js) with the server's own functions (tests/saver_server.py), a
// made-up clock and a made-up network, no page. Each run is one seed: a day or the lists, random edits, deletions,
// undos, `:w`, the window hidden, closed at any moment and opened again; writes that are slow, held for long, arrive in
// another order, are refused, are lost before or after they were written, are never answered; the browser's storage
// refused; the server started again; another diary served at the same address for a while; and for the lists another
// hand writing kept.md now and then. Then all is let through and waited for, and A to E are checked (see check).
// Since review 4 also: a day of the past, which the page opens only when it has a file or a copy put aside; a day read
// and written as the page does it (its entries: splitDay and joinDay, with time lines and ends of lines that the page
// trims); a window that dies with no leave(); points that are equal; the lists read for the first time only when they
// are needed, which may be while another diary is served; and E, the net: every line that reached the server or was
// read from the file is in the file, in a copy put aside or in an earlier version (tests/saver_server.py).
// `--hard` adds what is known not to hold yet (review 4, findings 5 and 6): another hand writing a point equal to one
// that is there, and a list renamed.
// A failing run prints its seed and its steps; `--seed N` plays it again. `--without RULE` takes one rule of the saver or
// the server out (see RULES): the runs must then fail. `--root DIR`: the saver, the join and the server of another
// checkout (an older one: what it lacks is left out as its page left it out). `--only KIND`: only runs with that kind of
// step (past, entries, crash, equal, lazy). Prints one line of JSON at the end; exit 1 when a run failed.
import fs from "fs";
import os from "os";
import path from "path";
import { spawn, execFileSync } from "child_process";
import { fileURLToPath, pathToFileURL } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
const DATE = "2026-12-29", UNSAVED = "diary.unsaved";

// One rule taken out: [the saver's words, what they become], or a rule of the server (tests/saver_server.py)
const RULES = {
  "order": { server: true, says: "the server writes a late write over a newer one" },
  "day-base": { server: true, says: "the server writes a day whatever version it was written from" },
  "after": { says: "a write does not say which writes of its own window went before it",
    from: "const own = after.slice(-50);", to: "const own = [];" },
  "day-merge": { page: true, says: "a day is joined line by line, not entry by entry" },
  "diary": { server: true, says: "the server writes another diary's write" },
  "opening": { server: true, says: "a window that opens says no number: a write still on its way from a closed window is written after" },
  "numbers": { says: "the numbers of the writes start again at each opening",
    from: "last = Math.max(now(), last + 1, kept() + 1);", to: "last = last + 1;" },
  "newest-only": { says: "an answer to an older write confirms its text",
    from: 'if (w !== newest || w.state === "ok") return w.end();      // rule 4', to: 'if (w.state === "ok") return w.end(); if (r?.ok) newest = w;' },
  "failed": { says: "a write that failed is not sent again while the text shown is its text",
    from: 'const needed = () => o.text() !== newest.text || newest.state === "failed";', to: "const needed = () => o.text() !== newest.text;" },
  "lost": { says: "a write that is never answered is waited for for ever",
    from: 'w.lost = clock.set(() => { if (w.state === "going") answer(w, null, leaving); }, LOST_MS);', to: "w.lost = null;" },
  "leave-sends": { says: "leaving the window sends nothing",
    from: "leave() { if (!settled()) park(); check(true); },", to: "leave() { if (!settled()) park(); }," },
  "leave-again": { says: "a write on its way that may not outlive the window is not sent again as the window is left",
    from: 'if (!needed() && !(leaving && newest.state === "going" && !newest.leaving)) return;', to: "if (!needed()) return;" },
  "fresh": { says: "a reading of the lists that was on its way while the page was written and confirmed is taken for the newer",
    from: "if (confirmed !== was || newest !== sent || !settled() || r.version === confirmed.version) return;", to: "if (!settled() || r.version === confirmed.version) return;" },
  "ours": { says: "a file that is a text this window sent is joined as if another hand had written it, from the confirmed text",
    from: "if (known.includes(theirs)) return shown;", to: "if (known.includes(theirs)) return merge(known[0], mine, theirs);" },
  "net": { server: true, says: "the server keeps no earlier version" },
  "form": { says: "a day's texts are compared as they are, not in the page's one form",
    from: "merge = o.merge || ((base, mine) => mine), form = o.form;", to: "merge = o.merge || ((base, mine) => mine), form = undefined;" },
  "copy-current": { says: "a copy put aside is not brought up to date when the text changes, only with the next write",
    from: "touch() { if (parked || took.length) park(); wait(SAVE_MS); },", to: "touch() { wait(SAVE_MS); }," },
  "copy-stale": { says: "a copy read in from a window before, that the storage does not let this window replace, stays as it is",
    from: "else if ((parked || took.length) && l.some((x) => mine(x) && x.shown !== o.text()) && keep(l.filter((x) => !mine(x)))) { parked = false; took = []; }",
    to: "else if (parked && keep(l.filter((x) => !(ours(x) && x.id === o.id)))) parked = false;" },
  "aside": { says: "a day that has a copy put aside and no file is not opened",
    from: "if (!Array.isArray(l)) return [];", to: "return [];" },
  "lists-diary": { page: true, says: "the first reading of the lists is taken whatever diary the server names" },
  "copy-on-leave": { says: "no copy is put aside when the window is left",
    from: "leave() { if (!settled()) park(); check(true); },", to: "leave() { check(true); }," },
  "copy-sent": { says: "the copy put aside does not hold the texts sent and not confirmed",
    from: "sent: [...unsure.keys()] }", to: "sent: [] }" },
  "copy-kept": { says: "the copy put aside is never removed",
    from: "if (!parked && !took.length) return;", to: "return;" },
  "claims": { says: "`:w` says Saved whatever the answer",
    from: 'if (w === newest) return w.state === "ok";', to: "if (w === newest) return true;" },
};

const arg = (name, none) => { const i = process.argv.indexOf("--" + name); return i < 0 ? none : process.argv[i + 1] ?? true; };
const rng = (seed) => { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const flush = () => new Promise((r) => setImmediate(r));
const brief = (t) => JSON.stringify(t.length > 90 ? t.slice(0, 40) + " … " + t.slice(-40) : t);

// ---- the saver and the join, as they are or with one rule taken out
async function library(without, root = ROOT) {
  let src = fs.readFileSync(path.join(root, "src/saver.js"), "utf8");
  const rule = RULES[without];
  if (without && !rule) throw new Error(`no rule "${without}": ${Object.keys(RULES).join(", ")}`);
  if (rule?.from) {
    if (src.split(rule.from).length !== 2) throw new Error(`the words of rule "${without}" are not once in src/saver.js`);
    src = src.replace(rule.from, () => rule.to);
  }
  // (read as text: the app's package says nothing of modules, and neither file brings in another)
  const read = (text) => import("data:text/javascript;base64," + Buffer.from(text).toString("base64"));
  const lib = await read(src), { merge, mergeText } = await read(fs.readFileSync(path.join(root, "src/merge.js"), "utf8"));
  // the page's reading and writing of a day (this checkout's: an older one had the same in its page), and what the page
  // of that checkout does around the saver: whether it opens the days that have a copy, whether the lists' first
  // reading looks at the diary
  const { splitDay, joinDay, dayForm } = await read(fs.readFileSync(path.join(ROOT, "src/saver.js"), "utf8"));
  const page = (file, words) => fs.readFileSync(path.join(root, "src", file), "utf8").includes(words);
  return { ...lib, merge, mergeDay: lib.dayMerge && without !== "day-merge" ? lib.dayMerge(mergeText || merge) : merge, splitDay, joinDay, dayForm, form: lib.dayForm, opensAside: !!lib.asideDays && page("app.js", "asideDays(localStorage"),
    listsDiary: without !== "lists-diary" && page("kept.js", "r.diary !== host.diary()") };
}

// ---- the server's own functions, asked one line at a time (two pipes: the answer is waited for, nothing runs meanwhile)
function server(root = ROOT) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-saver-")), a = path.join(dir, "in"), b = path.join(dir, "out");
  execFileSync("mkfifo", [a, b]);
  const py = spawn("python3", ["-B", path.join(HERE, "saver_server.py"), a, b], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, TRAZO_ROOT: root } });
  const to = fs.openSync(a, "w"), from = fs.openSync(b, "r"), buf = Buffer.alloc(1 << 16);
  let rest = "";
  return {
    ask(m) {
      fs.writeSync(to, JSON.stringify(m) + "\n");
      for (;;) {
        const i = rest.indexOf("\n");
        if (i >= 0) { const line = rest.slice(0, i); rest = rest.slice(i + 1); return JSON.parse(line); }
        const n = fs.readSync(from, buf);
        if (!n) throw new Error("the server's functions ended");
        rest += buf.toString("utf8", 0, n);
      }
    },
    end() { fs.closeSync(to); fs.closeSync(from); py.kill(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

// ---- a text as lines: the lists' points under their names, a day's lines
const HEAD = /^#{1,3} /;
const split = (t) => ({ lines: t === "" ? [] : t.replace(/\n$/, "").split("\n"), nl: t.endsWith("\n") });
const join = ({ lines, nl }) => lines.join("\n") + (nl && lines.length ? "\n" : "");
const headOf = (lines, i) => { while (i >= 0 && !HEAD.test(lines[i])) i--; return i < 0 ? "" : lines[i]; };
// where the list under `head` ends ("" : the lines above the first name; with no names, the whole text)
function endOf(lines, head) {
  let from = 0;
  if (head) { from = lines.indexOf(head) + 1; if (!from) return -1; }
  let e = from;
  while (e < lines.length && !HEAD.test(lines[e])) e++;
  while (e > from && !lines[e - 1].trim()) e--;
  return e;
}
// a text's points, counted (the same point may be there twice, or under two names): "name\npoint" -> how often. The end
// of a line says nothing (the page trims the end of an entry).
const key = (head, line) => head + "\n" + line.trimEnd();
const bump = (m, k, n) => { const v = (m.get(k) || 0) + n; if (v > 0) m.set(k, v); else m.delete(k); };
const points = (t) => { const { lines } = split(t), m = new Map(); lines.forEach((l, i) => { if (l.trim() && !HEAD.test(l)) bump(m, key(headOf(lines, i), l), 1); }); return m; };
const told = (k) => { const [h, l] = k.split("\n"); return brief(l) + (h ? " under " + brief(h) : ""); };
const linesOf = (t) => t.split("\n").map((l) => l.trimEnd()).filter(Boolean);
const TIME = /^@ \d\d:\d\d$/;

const STARTS = {
  day: ["", "Tea", "Tea\nMilk\n", "A walk by the river.\n\nHome late.\n"],
  kept: [null, "", "# Home\n- milk\n", "# Home\n- milk\n\n# Work\n- file\n", "# Home\n- milk\n\n# Work\n- file"],
};

// ---- one run
async function run(seed, lib, srv, without, o = {}) {
  const R = rng(seed), pick = (n) => Math.floor(R() * n), chance = (p) => R() < p, of = (a) => a[pick(a.length)];
  const only = o.only, some = (what, p, ok = true) => (only === what ? ok : chance(p) && ok);
  const kind = only === "past" || only === "entries" ? "day" : only === "lazy" ? "kept" : chance(0.5) ? "day" : "kept", name = kind === "day" ? "day/" + DATE : "kept";
  // what this run has of the kinds of step added since review 4: a day of the past (on the page only with a file or a
  // copy); time lines and ends of lines, read and written as the page does; a window that dies; equal points; the lists
  // read only when they are needed
  const past = some("past", 0.35, kind === "day"), entries = some("entries", 0.5, kind === "day"), crashes = some("crash", 0.4);
  const equal = some("equal", 0.3), lazy = some("lazy", 0.3, kind === "kept"), hard = !!o.hard;
  const start = { day: of(STARTS.day), kept: of(STARTS.kept) };
  const ids = srv.ask(["reset", start, RULES[without]?.server ? [without] : []]);
  const T0 = 1.8e12 + seed * 1e6;
  let T = T0, order = 0, failure = null, serving = "a", storm = of([0, 0, 1, 1, 1, 2]), calm = false;
  const steps = [], say = (s) => steps.push(`${String(T - T0).padStart(7)}  ${s}`);
  const fail = (why) => { if (!failure) { failure = why; say("FAILED: " + why); } };
  const file = (which = "a") => { const r = srv.ask(["read", which, DATE]); return kind === "day" ? r[0] : r[1]; };
  // The text the page gives the saver. A day: one editor with no time writes its text as it is (a time line typed in
  // it is a line, until the day is read again); several entries are written as the page joins them. A day with no
  // words has no file.
  let single = true;
  const page = () => (kind !== "day" ? model : !model.trim() ? "" : single ? model : lib.joinDay(lib.splitDay(model)));
  const F = (t) => (kind === "day" ? lib.dayForm(t) : t);         // (the one form a day's texts are compared in)
  const known = new Set();     // E: every line that reached the server or was read from the file
  // D, once another hand wrote in a run with equal points: the join cannot always tell which of two equal points one
  // was put after (review 4, findings 5 and 6: open), so there only this is asked: no point is gone, under whatever
  // name (one taken away may be back). `--hard` asks for all of D.
  const loose = () => equal && !hard && outside > 0;
  const tally = (m) => { if (!loose()) return m; const t = new Map(); for (const [k, c] of m) bump(t, key("", k.split("\n")[1]), c); return t; };

  // the clock: what is due, in order
  const due = [];
  const at = (ms, f, win) => { const e = { t: T + ms, n: order++, f, win }; due.push(e); return e; };
  async function advance(ms) {
    const until = T + ms;
    while (!failure) {
      let b = -1;
      for (let i = 0; i < due.length; i++) if (due[i].t <= until && (b < 0 || due[i].t < due[b].t || (due[i].t === due[b].t && due[i].n < due[b].n))) b = i;
      if (b < 0) break;
      const [e] = due.splice(b, 1);
      if (e.dead || (e.win && !e.win.alive)) continue;
      T = Math.max(T, e.t);
      e.f(); await flush();
    }
    T = Math.max(T, until);
  }

  // the browser's storage: what stays from one opening to the next; refused for a while now and then
  const store = { m: new Map(), full: false, getItem: (k) => store.m.get(k) ?? null, setItem(k, v) { if (store.full) throw new Error("full"); store.m.set(k, v); }, removeItem: (k) => { store.m.delete(k); } };

  // the network: what becomes of a write, decided as it is sent
  const slow = () => (chance(0.3) ? 1000 + pick(14000) : 1 + pick(400));
  function fate() {
    if (calm || storm === 0 || (storm === 1 && chance(0.6))) return { how: "ok", d1: 1 + pick(5), d2: 1 + pick(5) };
    const x = R();
    return x < 0.16 ? { how: "refused", d2: slow() }          // answered 500, nothing written
      : x < 0.28 ? { how: "dropped", d2: slow() }             // never arrives; the page is told
      : x < 0.34 ? { how: "hangs" }                           // never arrives, never answered
      : x < 0.50 ? { how: "lost", d1: slow(), d2: slow() }    // written; its answer is lost, the page is told
      : x < 0.58 ? { how: "mute", d1: slow() }                // written; never answered
      : { how: "ok", d1: slow(), d2: slow() };
  }
  const quick = (f) => (f.how === "ok" || f.how === "lost" || f.how === "mute") && f.d1 <= 50;
  const flying = new Set(), waiting = new Set();       // writes on their way to the server; writes not answered yet
  let next = null;         // (the fate of a write sent as the window closes, drawn before it)
  function arrive(q) {
    if (q.gone) return null;
    q.arrived = true; flying.delete(q);
    if (q.diary === ids[0]) for (const l of linesOf(q.text)) known.add(l);
    const [code, body] = kind === "day" ? srv.ask(["day", serving, DATE, q.text, q.seq, q.diary, q.base, q.after]) : srv.ask(["kept", serving, { text: q.text, base: q.base, seq: q.seq, diary: q.diary }]);
    say(`    #${q.seq % 1e6} arrives: ${code}${body.overtaken ? " overtaken" : body.text != null ? " another page is there" : ""}`);
    return code === 200 ? { ok: true, version: body.version } : code === 409 && "overtaken" in body ? { overtaken: body.overtaken }
      : code === 409 ? { conflict: { text: body.text, version: body.version } } : { refused: true, unwritten: code < 500 };
  }
  const putFor = (win) => (text, { seq, base, after = [], diary, leaving }) => new Promise((yes, no) => {
    const f = next || fate(), q = { win, text, seq, base, after, diary, leaving, f };
    next = null;
    say(`  write #${seq % 1e6}${leaving ? " (leaving)" : ""} ${brief(text)}: ${f.how}${f.d1 ? " in " + f.d1 : ""}${f.d2 ? ", answer in " + f.d2 : ""}`);
    const tell = (g, v) => at(f.d2 || 1, () => { waiting.delete(q); if (win.alive) g(v); });
    waiting.add(q);
    q.fail = () => { q.gone = true; flying.delete(q); at(1, () => { waiting.delete(q); if (win.alive) no(new Error("lost")); }); };
    if (f.how === "refused") return tell(yes, { refused: true });
    if (f.how === "dropped") return tell(no, new Error("lost"));
    flying.add(q);
    if (f.how === "hangs") return;
    q.ev = at(f.d1, () => { const a = arrive(q); if (a && f.how === "ok") tell(yes, a); else if (a && f.how === "lost") tell(no, new Error("lost")); });
  });
  // the server started again: what was on its way to it is gone, and it remembers no numbers
  function restart(to) {
    for (const q of [...flying]) q.fail();
    // (the server forgets which write was whose: one that is not answered yet is another window's to it from then on)
    if (win && kind === "day" && [...waiting].some((q) => q.win === win)) win.cut = true;
    srv.ask(["restart"]); serving = to; since.restart = true;
  }

  // the writer: the text shown, what must be in it at the end (each line under its name), and what he can undo
  let model = "", want = new Map(), undo = [], n = 0, outside = 0, win = null, wins = 0;
  const since = { restart: false };
  const asked = [];          // `:w` not answered yet: [the texts shown since]
  const shown = (t) => { model = t; for (const a of asked) a.seen.push(page()); win.seen?.add(F(page())); };
  function type() {
    const m = split(model), heads = m.lines.filter((l) => HEAD.test(l)), there = m.lines.filter((l) => l.trim() && !HEAD.test(l) && !TIME.test(l));
    // a new line; or one equal to a line that is there; or, in a day's one editor, a time line (the next entry begins
    // there when the day is read again); the end of a day's line may be a space
    let line = kind === "day" ? `line ${++n} of the day` : `- point ${++n}`;
    if (equal && there.length && chance(0.25)) line = of(there);
    else if (entries && single && chance(0.2)) line = `@ ${String(8 + (n % 12)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
    else if (entries && chance(0.25)) line += " ";
    if (kind === "kept" && (!heads.length || chance(0.15))) {
      const head = `# List ${++n}`;
      if (m.lines.length) m.lines.push("");
      m.lines.push(head, line); bump(want, key(head, line), 1); undo.push({ add: line, head });
    } else {
      const head = kind === "kept" ? of(heads) : "", e = kind === "day" && chance(0.5) ? pick(m.lines.length + 1) : endOf(m.lines, head);
      m.lines.splice(e, 0, line); bump(want, key(headOf(m.lines, e), line), 1); undo.push({ add: line, head: headOf(m.lines, e) });
    }
    if (m.lines.length === 1 || chance(0.02)) m.nl = chance(0.5);
    shown(join(m)); say(`types ${brief(line)}`); win.s.touch();
  }
  // a point the writer takes away is wanted once less (where a join put it under another name than it was wanted
  // under, see loose: under that one)
  function take(head, line) {
    const k = want.has(key(head, line)) ? key(head, line) : [...want.keys()].find((x) => x.endsWith("\n" + line.trimEnd()));
    if (k) bump(want, k, -1);
  }
  // (the time of an entry that is a card of its own is no text of the page: it cannot be deleted as a line)
  const fixed = (l) => HEAD.test(l) || (!single && TIME.test(l));
  let undone = false;
  function del() {
    undone = true;
    const m = split(model), can = m.lines.map((l, i) => i).filter((i) => m.lines[i].trim() && !fixed(m.lines[i]));
    if (!can.length) return type();
    const i = of(can), line = m.lines[i];
    undo.push({ del: line, after: m.lines[i - 1], head: headOf(m.lines, i) });
    take(headOf(m.lines, i), line); m.lines.splice(i, 1);
    shown(join(m)); say(`deletes ${brief(line)}`); win.s.touch();
  }
  function undoes() {
    undone = true;
    const u = undo.pop(), m = split(model);
    if (!u) return type();
    if (u.add) {
      const i = m.lines.findIndex((l, j) => l === u.add && headOf(m.lines, j) === u.head);
      if (i < 0 || fixed(u.add)) return;
      m.lines.splice(i, 1); take(u.head, u.add);
    } else {
      if (m.lines.includes(u.del)) return;
      let i = u.after != null && !HEAD.test(u.after) || u.after === u.head ? m.lines.indexOf(u.after) + 1 : 0;
      if (!i) i = Math.max(0, endOf(m.lines, u.head));
      m.lines.splice(i, 0, u.del); bump(want, key(headOf(m.lines, i), u.del), 1);
    }
    shown(join(m)); say(`undoes ${brief(u.add || u.del)}`); win.s.touch();
  }
  // (--hard) a list gets another name
  function rename() {
    const m = split(model), heads = m.lines.filter((l) => HEAD.test(l));
    if (!heads.length) return type();
    const old = of(heads), head = `# Renamed ${++n}`;
    m.lines[m.lines.indexOf(old)] = head;
    for (const [k, c] of [...want]) if (k.startsWith(old + "\n")) { want.delete(k); bump(want, head + k.slice(old.length), c); }
    shown(join(m)); say(`renames ${brief(old)} to ${brief(head)}`); win.s.touch();
  }
  // `:w`: when it says Saved, the file is a text that was shown since it was asked
  function write() {
    const a = { seen: [page()], w: win };
    asked.push(a); say(":w");
    win.s.save().then((ok) => {
      asked.splice(asked.indexOf(a), 1);
      if (!a.w.alive) return;
      say(`  :w says ${ok ? "Saved" : "Not saved yet"}`);
      if (ok && !outside && !a.seen.some((t) => F(t) === F(file()))) fail(`B: ":w" said Saved, the file is ${brief(file())}`);
    });
  }
  // another hand writes kept.md: a point under a name that is there, or a list of its own (--hard: also a point equal
  // to one that is there)
  function other() {
    if (kind === "day") return otherDay();
    const m = split(srv.ask(["read", "a", DATE])[1]), heads = m.lines.filter((l) => HEAD.test(l)), there = m.lines.filter((l) => l.trim() && !HEAD.test(l));
    const line = hard && there.length && chance(0.3) ? of(there) : `- from outside ${++n}`;
    if (!heads.length || chance(0.2)) { const head = `# Outside ${++n}`; if (m.lines.length) m.lines.push(""); m.lines.push(head, line); bump(want, key(head, line), 1); }
    else { const head = of(heads), e = endOf(m.lines, head); m.lines.splice(e, 0, line); bump(want, key(head, line), 1); }
    if (m.lines.length <= 2) m.nl = true;
    for (const l of linesOf(join(m))) known.add(l);
    srv.ask(["outside", "a", join(m)]); outside++; say(`another hand writes ${brief(line)} into kept.md`);
  }

  // …and the day, as another window does: a line anywhere in it, or an entry of its own
  function otherDay() {
    const es = lib.splitDay(srv.ask(["read", "a", DATE])[0]), line = `line from outside ${++n}`, time = `${String(8 + (n % 12)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
    if (chance(0.3) && !es.some((e) => e.time === time)) { es.push({ time, text: line }); entered.push([time, line]); bump(want, key("", "@ " + time), 1); }
    else { const e = of(es), ls = e.text.split("\n"); ls.splice(pick(ls.length + 1), 0, line); e.text = ls.join("\n"); if (e.time) entered.push([e.time, line]); }
    bump(want, key("", line), 1);
    const text = lib.joinDay(es);
    for (const l of linesOf(text)) known.add(l);
    srv.ask(["outside", "a", text, DATE]); outside++; say(`another window writes ${brief(line)}: the day is ${brief(text)}`);
  }
  const entered = [];        // [the time of the entry another window wrote in, its line]

  // A window opens. The page then shows the file with what was put aside for it: at once, or (the lists read only when
  // they are needed: first) later; or nothing, for a day of the past that has no file and no copy.
  function open() {
    const w = { alive: true, full: store.full, numbers: lib.numbers(store, () => T) };
    srv.ask(["opened", "a", w.numbers.next()]);
    win = w; undo = [];
    const r = srv.ask(["read", "a", DATE]), text = kind === "day" ? r[0] : r[1];
    if (lazy && chance(0.6)) { say("opens: the lists are not read yet"); return [text, null]; }
    if (past && !text.trim() && !(lib.opensAside && lib.asideDays(store, ids[0]).some((d) => d.date === DATE))) {
      say("opens: the day has no file: it is not on the page");
      return [text, ""];
    }
    return [text, read(w, "a", r)];
  }
  // the file is read into the page of window w, from the diary that is served
  function read(w, which, r) {
    const text = kind === "day" ? r[0] : r[1], mine = ids[which === "a" ? 0 : 1];
    if (which === "a") for (const l of linesOf(text)) known.add(l);
    w.s = lib.saver({
      id: "w" + ++wins, name, text: page, put: putFor(w), merge: kind === "day" ? lib.mergeDay : lib.merge, form: kind === "day" ? lib.form : undefined, numbers: w.numbers, diary: () => mine, store,
      clock: { set: (f, ms) => at(ms, f, w), clear: (e) => { if (e) e.dead = true; } },
      show: (to) => { say(`  joined: ${brief(to)}`); if (!outside) fail(`the text shown was changed with nobody else writing: ${brief(to)}`); if (kind === "day") { const es = lib.splitDay(to); single = es.length === 1 && !es[0].time; } shown(to); w.s.touch(); },
      // (a reading of the lists: read when it arrives, and its answer may be slow)
      get: () => new Promise((yes, no) => at(1 + pick(5), () => {
        if (serving !== "a") return at(1, () => { if (w.alive) no(new Error("another diary")); });
        const k = srv.ask(["read", "a", DATE]);
        at(calm || chance(0.6) ? 1 + pick(5) : pick(4000), () => { if (w.alive) yes(kind === "day" ? { text: k[0], version: k[4] } : { text: k[1], version: k[2] }); });
      })),
    });
    // (a day as the page reads it: its entries, written back; then again with what the copy put aside brought)
    const was = kind === "day" ? lib.joinDay(lib.splitDay(text)) : text;
    let doc = w.s.open(kind === "day" && !was.trim() ? "" : was, kind === "kept" ? r[2] : r[4]);
    if (kind === "day") {
      if (doc !== was) doc = lib.joinDay(lib.splitDay(doc));
      const es = lib.splitDay(doc);
      single = es.length === 1 && !es[0].time;
    }
    w.seen = new Set([F(doc)]);
    say(`opens: the file is ${brief(text)}, the page shows ${brief(doc)}`);
    return doc;
  }
  // The lists' first reading, when they are needed; false when it is refused (another diary is served, and the page
  // looks at that: src/kept.js). The page then shows what was read, and what a closing left to be judged is judged.
  function first() {
    if (win.s) return true;
    if (!lazy || kind !== "kept") return false;
    if (serving !== "a" && lib.listsDiary) { say("  the lists are not read: another diary is served"); return false; }
    if (serving !== "a") say("  the lists of another diary are read into this page");
    model = read(win, serving, srv.ask(["read", serving, DATE]));
    win.judge?.(model); win.judge = null;
    win.s.begin();
    return true;
  }
  // The window closed at this moment, and opened again later. C: the page then shows what it last showed, if the copy
  // could be put aside or the closing write was written. For a day also: with nothing in the way of a write sent at the
  // closing, the file is what the page last showed, with or without the storage.
  // A window that dies (no leave()) may lose its last words, but (review 4, finding 3) the copy it leaves must not be
  // older than the text shown: the next opening would take it for the newer and write it over the file.
  async function reopen() {
    const had = !!win.s, last = had ? page() : null, stored = !store.full, crash = had && crashes && chance(0.4);
    next = fate();
    const clear = had && !crash && !win.cut && quick(next) && serving === "a" && ![...waiting].some((q) => q.win === win && q.leaving && q.text === last && !quick(q.f));
    since.restart = false;
    say(crash ? "the window dies" : `closes${stored ? "" : " (the storage is refused)"}${had ? "" : " (the file is not on the page)"}`);
    if (crash) {
      let copy = null;
      try { copy = JSON.parse(store.m.get(UNSAVED) || "[]").find((x) => x.name === name); } catch { /* none */ }
      if (copy && !win.full && F(copy.shown) !== F(last)) fail(`a window that dies now leaves a copy that is not the text shown: ${brief(copy.shown)}, the page shows ${brief(last)}`);
    } else if (had) win.s.leave();
    const seen = win.seen, full = win.full;
    win.alive = false; next = null;
    for (const q of [...flying]) if (q.win === win && !q.leaving && chance(0.5)) { q.gone = true; flying.delete(q); }     // (the browser lets go of what may not outlive the page)
    await flush();
    await advance(100 + (chance(0.4) ? pick(20000) : pick(600)));
    const mine = file();
    if (chance(0.12)) other();
    if (serving !== "a") restart("a");
    const before = file(), sure = had && !crash && (stored || F(before) === F(last));
    if (kind === "day" && clear && !since.restart && !outside && F(mine) !== F(last)) fail(`C: closed with nothing in the way, the file is ${brief(mine)}, the page last showed ${brief(last)}`);
    // what the page shows at the next reading of the file is judged: at once, or when the lists are first needed
    // (a window that never read the lists leaves the judging of the closing before it to the next)
    const judge = !had ? win.judge : (doc) => {
      if (sure && !outside && F(doc) !== F(last)) fail(`C: opened again, the page shows ${brief(doc)}, it last showed ${brief(last)}`);
      if (sure && outside) { const p = tally(points(doc)); for (const [k, c] of tally(want)) if (loose() ? (p.get(k) || 0) < c : (p.get(k) || 0) !== c) fail(`D: opened again, ${told(k)} is there ${p.get(k) || 0} times, not ${c}`); }
      // (with the storage refused in its time, its copy may be gone or old: what it showed last may be lost)
      if (crash && !outside && !full && !seen.has(F(doc))) fail(`the window died, and the page opened again shows a text it never showed: ${brief(doc)}`);
      if (!sure) { want = points(doc); say(crash ? "  (the window died: the page starts from what is there)" : "  (no copy could be put aside and the closing write was not written: the page starts from the file)"); }
    };
    const [, doc] = open();
    if (doc == null) { win.judge = judge; model = ""; return; }
    judge?.(doc);
    model = doc; win.s?.begin(); await flush();
  }

  // ---- the run
  want = points(kind === "day" ? start.day : start.kept || "");
  model = open()[1] ?? ""; win.s?.begin();
  const count = 8 + pick(22);
  for (let k = 0; k < count && !failure; k++) {
    const x = R();
    // (the writer's steps need the file on the page: the lists are read now if they were not; a day that is not on the
    // page is not written in)
    if (x < 0.62 && !first()) { /* nothing to write in */ }
    else if (x < 0.30) { if (hard && kind === "kept" && chance(0.1)) rename(); else type(); }
    else if (x < 0.40) del();
    else if (x < 0.50) undoes();
    else if (x < 0.56) write();
    else if (x < 0.62) { say("hides the window"); win.s.leave(); await flush(); await advance(pick(3000)); say("comes back"); win.s.refresh(); }
    else if (x < 0.70) await reopen();
    else if (x < 0.74) other();
    else if (x < 0.78) { storm = pick(3); say(["the network is well", "the network is unsure", "the network is bad"][storm]); }
    else if (x < 0.82) { store.full = !store.full; if (store.full) win.full = true; say(store.full ? "the storage is refused" : "the storage is back"); }
    else if (x < 0.835) { say("the server starts again"); restart(serving); }
    else if (x < 0.85) { say(serving === "a" ? "another diary is served at this address" : "this diary is served again"); restart(serving === "a" ? "b" : "a"); }
    await flush();
    await advance(chance(0.45) ? pick(120) : chance(0.7) ? 600 + pick(1500) : 2500 + pick(9000));
    // B: what the saver says is saved is what the file is (while no other hand wrote)
    if (!failure && !outside && win.s?.saved() && F(file()) !== F(page())) fail(`B: the saver says saved, the file is ${brief(file())}, the page shows ${brief(model)}`);
  }
  // ---- all quiet: the network and the storage are well, this diary is served, what was on its way arrives in any order
  if (!failure) {
    say("all is let through");
    calm = true; store.full = false;
    if (serving !== "a") restart("a");
    first();
    for (const q of flying) if (q.ev) q.ev.t = T + 1 + pick(60);
    await flush();
    await advance(40000);
    if (!failure && win.s) { win.s.refresh(); await flush(); await advance(15000); }
  }
  if (!failure) check();
  // A: the file is what the page shows. B: the saver says so. C (above), and no copy is left put aside. D: every point
  // is there as often as it was put, under the name it was put under: the writer's and the other hand's; the other
  // diary was never written. E, the net: every line that reached the server or was read from the file is in the file,
  // in a copy put aside or in an earlier version.
  function check() {
    const f = file(), p = points(f);
    // (a day that is not on the page is not compared with it)
    if ((win.s || kind === "kept") && F(f) !== F(page())) return fail(`A: the file is ${brief(f)}, the page shows ${brief(model)}`);
    if (win.s && !win.s.saved()) return fail("B: all is quiet and the saver does not say saved");
    if (store.m.has(UNSAVED)) return fail(`a copy is still put aside: ${store.m.get(UNSAVED).slice(0, 200)}`);
    const P = tally(p), W = tally(want);
    for (const [k, c] of W) if (loose() ? (P.get(k) || 0) < c : (P.get(k) || 0) !== c) return fail(`D: ${told(k)} is there ${P.get(k) || 0} times, not ${c}`);
    // (an entry taken away here stays when another window wrote in it, with its time and its words: `entered`)
    const stays = new Set(kind === "day" && outside ? lib.splitDay(f).filter((e) => entered.some(([time]) => time === e.time)).flatMap((e) => ["@ " + e.time, ...e.text.split("\n").map((l) => l.trimEnd())]) : []);
    const under = (k) => stays.has(k.slice(k.indexOf("\n") + 1)) && P.get(k) === 1;
    for (const [k, c] of P) if (!loose() && !under(k) && c > (W.get(k) || 0)) return fail(`D: ${told(k)} is back`);
    // (what another window wrote in an entry is still under that entry's time, unless the writer took lines away)
    if (kind === "day" && outside && !equal && !undone) for (const [time, line] of entered) if (!lib.splitDay(f).some((e) => e.time === time && e.text.split("\n").includes(line))) return fail(`D: ${brief(line)} is not under ${time} any more: ${brief(f)}`);
    const b = srv.ask(["read", "b", DATE]);
    if (b[0] !== start.day || b[1] !== (start.kept || "") || b[3] !== (start.kept != null)) return fail("another diary was written");
    if (o.noNet) return;
    const have = new Set(linesOf(f));
    for (const t of srv.ask(["earlier", kind === "day" ? DATE : "kept"])) for (const l of linesOf(t)) have.add(l);
    for (const l of known) if (!have.has(l)) return fail(`E: ${brief(l)} reached the server and is in no file, copy or earlier version`);
  }
  return failure && { seed, kind, why: failure, steps };
}

// ---- runs [from, to) here
const OPTS = ["root", "only"], FLAGS = ["hard", "no-net"];
async function some(from, to, without) {
  const root = arg("root") ? path.resolve(arg("root")) : ROOT, o = { only: arg("only", ""), hard: !!arg("hard"), noNet: !!arg("no-net") };
  const lib = await library(without, root), srv = server(root), failed = [];
  let count = 0;
  try {
    for (let seed = from; seed < to; seed++) { const f = await run(seed, lib, srv, without, o); if (f) { count++; if (failed.length < 3) failed.push(f); } }
  } finally { srv.end(); }
  return { count, failed };
}

// ---- the join by itself (`--join`, or `--join FILE` for another merge.js): two pages joined, as the reviews asked
const JOINS = [
  { name: "a point added under a list that both sides have begun stays under it (review 3, finding 3)",
    base: "# Home\n- milk", theirs: "# Home\n- milk\n\n# Work\n- file", mine: "# Home\n- milk\n\n# Work\n- file\n- call", want: "# Home\n- milk\n\n# Work\n- file\n- call" },
  { name: "the end of a file's last line does not come to stand between the two sides' points",
    base: "# List 1", theirs: "# List 1\n- theirs\n", mine: "# List 1\n- mine", want: "# List 1\n- theirs\n- mine\n" },
  { name: "the same point under two new names is two points",
    base: "# A\n- x", theirs: "# A\n- x\n\n# Books\n- Dune", mine: "# A\n- x\n\n# Films\n- Dune", want: "# A\n- x\n\n# Books\n- Dune\n\n# Films\n- Dune" },
  { name: "a line one side took away and a line the other added",
    base: "# Shop\n- tea\n- milk\n", theirs: "# Shop\n- tea\n- milk\n- bread\n", mine: "# Shop\n- milk\n", want: "# Shop\n- milk\n- bread\n" },
  { name: "a point one side added is not taken for the same point the other side only moved (seed 11009 of the runs)",
    base: "# Home\n- tea\n- milk\n", theirs: "# Home\n- milk\n- tea\n- bread\n", mine: "# Home\n- tea\n- milk\n- tea\n", want: "# Home\n- milk\n- tea\n- bread\n- tea\n" },
];
async function joins(from) {
  const { merge } = await import("data:text/javascript;base64," + fs.readFileSync(from === true ? path.join(ROOT, "src/merge.js") : from).toString("base64"));
  const out = JOINS.map((j) => { const got = merge(j.base, j.mine, j.theirs); return { name: j.name, ok: got === j.want, got, want: j.want }; });
  console.log(JSON.stringify(out));
  process.exit(out.every((j) => j.ok) ? 0 : 1);
}

async function main() {
  if (arg("join")) return joins(arg("join"));
  if (arg("rules")) return console.log(JSON.stringify(Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, v.says]))));
  const without = arg("without", ""), t0 = Date.now();
  if (arg("part")) { const [a, b] = arg("part").split("-").map(Number); return console.log(JSON.stringify(await some(a, b, without))); }
  if (arg("seed")) {
    const seed = +arg("seed"), { failed } = await some(seed, seed + 1, without);
    console.log(failed.length ? failed[0].steps.join("\n") : `seed ${seed}: A to D hold`);
    process.exit(failed.length ? 1 : 0);
  }
  const runs = +arg("runs", 20000), first = +arg("from", 1), jobs = Math.min(+arg("jobs", Math.max(2, Math.min(16, os.cpus().length - 2))), runs), size = Math.ceil(runs / jobs);
  const parts = await Promise.all(Array.from({ length: jobs }, (_, j) => new Promise((yes, no) => {
    const more = [...OPTS.flatMap((k) => (arg(k) ? ["--" + k, arg(k)] : [])), ...FLAGS.filter((k) => arg(k)).map((k) => "--" + k)];
    const a = first + j * size, b = Math.min(first + runs, a + size), c = spawn(process.execPath, [fileURLToPath(import.meta.url), "--part", `${a}-${b}`, ...(without ? ["--without", without] : []), ...more], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("close", (code) => { try { yes(JSON.parse(out)); } catch { no(new Error(`runs ${a} to ${b} ended with ${code}: ${out.slice(-300)}`)); } });
  })));
  const count = parts.reduce((s, p) => s + p.count, 0), failed = parts.flatMap((p) => p.failed).sort((x, y) => x.seed - y.seed);
  for (const f of failed.slice(0, arg("quiet") ? 0 : 2)) console.error(`\nseed ${f.seed} (${f.kind}): ${f.why}\n${f.steps.join("\n")}`);
  // (how many of each kind of failure, by its first words, among the first three of each part)
  const kinds = {};
  for (const f of failed) { const k = /^[A-E]:/.test(f.why) ? f.why[0] : f.why.split(":")[0].slice(0, 60); kinds[k] = (kinds[k] || 0) + 1; }
  console.log(JSON.stringify({ runs, from: first, failed: count, seconds: +((Date.now() - t0) / 1000).toFixed(1), without: without || null, kinds, first: failed.slice(0, 5).map((f) => ({ seed: f.seed, kind: f.kind, why: f.why })) }));
  process.exit(count ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
