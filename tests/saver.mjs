// node tests/saver.mjs [--runs 20000] [--from 1] [--jobs 12] [--without RULE] [--seed N] [--rules] [--join [merge.js]]
// The saver (src/saver.js) and the join (src/merge.js) with the server's own functions (tests/saver_server.py), a
// made-up clock and a made-up network, no page. Each run is one seed: a day or the lists, random edits, deletions,
// undos, `:w`, the window hidden, closed at any moment and opened again; writes that are slow, held for long, arrive in
// another order, are refused, are lost before or after they were written, are never answered; the browser's storage
// refused; the server started again; another diary served at the same address for a while; and for the lists another
// hand writing kept.md now and then. Then all is let through and waited for, and A to D are checked (see check).
// A failing run prints its seed and its steps; `--seed N` plays it again. `--without RULE` takes one rule of the saver or
// the server out (see RULES): the runs must then fail. Prints one line of JSON at the end; exit 1 when a run failed.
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
    from: "if (file === shown || known.includes(file)) return shown;", to: "if (file === shown) return shown; return merge(known[0], shown, file);" },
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
async function library(without) {
  let src = fs.readFileSync(path.join(ROOT, "src/saver.js"), "utf8");
  const rule = RULES[without];
  if (without && !rule) throw new Error(`no rule "${without}": ${Object.keys(RULES).join(", ")}`);
  if (rule?.from) {
    if (src.split(rule.from).length !== 2) throw new Error(`the words of rule "${without}" are not once in src/saver.js`);
    src = src.replace(rule.from, () => rule.to);
  }
  // (read as text: the app's package says nothing of modules, and neither file brings in another)
  const read = (text) => import("data:text/javascript;base64," + Buffer.from(text).toString("base64"));
  const lib = await read(src), { merge } = await read(fs.readFileSync(path.join(ROOT, "src/merge.js"), "utf8"));
  return { ...lib, merge };
}

// ---- the server's own functions, asked one line at a time (two pipes: the answer is waited for, nothing runs meanwhile)
function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "candlewick-saver-")), a = path.join(dir, "in"), b = path.join(dir, "out");
  execFileSync("mkfifo", [a, b]);
  const py = spawn("python3", ["-B", path.join(HERE, "saver_server.py"), a, b], { stdio: ["ignore", "inherit", "inherit"] });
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
const points = (t) => { const { lines } = split(t), m = new Map(); lines.forEach((l, i) => { if (l.trim() && !HEAD.test(l)) m.set(l, headOf(lines, i)); }); return m; };

const STARTS = {
  day: ["", "Tea", "Tea\nMilk\n", "A walk by the river.\n\nHome late.\n"],
  kept: [null, "", "# Home\n- milk\n", "# Home\n- milk\n\n# Work\n- file\n", "# Home\n- milk\n\n# Work\n- file"],
};

// ---- one run
async function run(seed, lib, srv, without) {
  const R = rng(seed), pick = (n) => Math.floor(R() * n), chance = (p) => R() < p, of = (a) => a[pick(a.length)];
  const kind = chance(0.5) ? "day" : "kept", name = kind === "day" ? "day/" + DATE : "kept";
  const start = { day: of(STARTS.day), kept: of(STARTS.kept) };
  const ids = srv.ask(["reset", start, RULES[without]?.server ? [without] : []]);
  const T0 = 1.8e12 + seed * 1e6;
  let T = T0, order = 0, failure = null, serving = "a", storm = of([0, 0, 1, 1, 1, 2]), calm = false;
  const steps = [], say = (s) => steps.push(`${String(T - T0).padStart(7)}  ${s}`);
  const fail = (why) => { if (!failure) { failure = why; say("FAILED: " + why); } };
  const file = (which = "a") => { const r = srv.ask(["read", which, DATE]); return kind === "day" ? r[0] : r[1]; };
  const page = () => (kind === "day" && !model.trim() ? "" : model);        // (a day with no words has no file)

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
    const [code, body] = kind === "day" ? srv.ask(["day", serving, DATE, q.text, q.seq, q.diary]) : srv.ask(["kept", serving, { text: q.text, base: q.base, seq: q.seq, diary: q.diary }]);
    say(`    #${q.seq % 1e6} arrives: ${code}${body.overtaken ? " overtaken" : body.text != null ? " another page is there" : ""}`);
    return code === 200 ? { ok: true, version: body.version } : code === 409 && "overtaken" in body ? { overtaken: body.overtaken }
      : code === 409 ? { conflict: { text: body.text, version: body.version } } : { refused: true, unwritten: code < 500 };
  }
  const putFor = (win) => (text, { seq, base, diary, leaving }) => new Promise((yes, no) => {
    const f = next || fate(), q = { win, text, seq, base, diary, leaving, f };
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
    srv.ask(["restart"]); serving = to; since.restart = true;
  }

  // the writer: the text shown, what must be in it at the end (each line under its name), and what he can undo
  let model = "", want = new Map(), undo = [], n = 0, outside = 0, win = null, wins = 0;
  const since = { restart: false };
  const asked = [];          // `:w` not answered yet: [the texts shown since]
  const shown = (t) => { model = t; for (const a of asked) a.seen.push(t); };
  function type() {
    const m = split(model), line = kind === "day" ? `line ${++n} of the day` : `- point ${++n}`;
    const heads = m.lines.filter((l) => HEAD.test(l));
    if (kind === "kept" && (!heads.length || chance(0.15))) {
      const head = `# List ${n}`;
      if (m.lines.length) m.lines.push("");
      m.lines.push(head, line); want.set(line, head);
    } else {
      const head = kind === "kept" ? of(heads) : "", e = kind === "day" && chance(0.5) ? pick(m.lines.length + 1) : endOf(m.lines, head);
      m.lines.splice(e, 0, line); want.set(line, headOf(m.lines, e));
    }
    if (m.lines.length === 1 || chance(0.02)) m.nl = chance(0.5);
    undo.push({ add: line }); shown(join(m)); say(`types ${brief(line)}`); win.s.touch();
  }
  function del() {
    const m = split(model), can = m.lines.map((l, i) => i).filter((i) => m.lines[i].trim() && !HEAD.test(m.lines[i]));
    if (!can.length) return type();
    const i = of(can), line = m.lines[i];
    undo.push({ del: line, after: m.lines[i - 1], head: headOf(m.lines, i) });
    m.lines.splice(i, 1); want.delete(line);
    shown(join(m)); say(`deletes ${brief(line)}`); win.s.touch();
  }
  function undoes() {
    const u = undo.pop(), m = split(model);
    if (!u) return type();
    if (u.add) { const i = m.lines.indexOf(u.add); if (i < 0) return; m.lines.splice(i, 1); want.delete(u.add); }
    else {
      if (m.lines.includes(u.del)) return;
      let i = u.after != null && !HEAD.test(u.after) || u.after === u.head ? m.lines.indexOf(u.after) + 1 : 0;
      if (!i) i = Math.max(0, endOf(m.lines, u.head));
      m.lines.splice(i, 0, u.del); want.set(u.del, headOf(m.lines, i));
    }
    shown(join(m)); say(`undoes ${brief(u.add || u.del)}`); win.s.touch();
  }
  // `:w`: when it says Saved, the file is a text that was shown since it was asked
  function write() {
    const a = { seen: [model], w: win };
    asked.push(a); say(":w");
    win.s.save().then((ok) => {
      asked.splice(asked.indexOf(a), 1);
      if (!a.w.alive) return;
      say(`  :w says ${ok ? "Saved" : "Not saved yet"}`);
      if (ok && !outside && !a.seen.some((t) => (kind === "day" && !t.trim() ? "" : t) === file())) fail(`B: ":w" said Saved, the file is ${brief(file())}`);
    });
  }
  // another hand writes kept.md: a point under a name that is there, or a list of its own
  function other() {
    const m = split(srv.ask(["read", "a", DATE])[1]), line = `- from outside ${++n}`, heads = m.lines.filter((l) => HEAD.test(l));
    if (!heads.length || chance(0.2)) { const head = `# Outside ${n}`; if (m.lines.length) m.lines.push(""); m.lines.push(head, line); want.set(line, head); }
    else { const head = of(heads), e = endOf(m.lines, head); m.lines.splice(e, 0, line); want.set(line, head); }
    if (m.lines.length <= 2) m.nl = true;
    srv.ask(["outside", "a", join(m)]); outside++; say(`another hand writes ${brief(line)} into kept.md`);
  }

  function open() {
    const w = { alive: true }, numbers = lib.numbers(store, () => T);
    srv.ask(["opened", "a", numbers.next()]);
    const r = srv.ask(["read", "a", DATE]), text = kind === "day" ? r[0] : r[1];
    w.s = lib.saver({
      id: "w" + ++wins, name, text: page, put: putFor(w), merge: lib.merge, numbers, diary: () => ids[0], store,
      clock: { set: (f, ms) => at(ms, f, w), clear: (e) => { if (e) e.dead = true; } },
      show: (to) => { say(`  joined: ${brief(to)}`); if (!outside) fail(`the text shown was changed with nobody else writing: ${brief(to)}`); shown(to); w.s.touch(); },
      // (a reading of the lists: read when it arrives, and its answer may be slow)
      get: kind === "kept" ? () => new Promise((yes, no) => at(1 + pick(5), () => {
        if (serving !== "a") return at(1, () => { if (w.alive) no(new Error("another diary")); });
        const k = srv.ask(["read", "a", DATE]);
        at(calm || chance(0.6) ? 1 + pick(5) : pick(4000), () => { if (w.alive) yes({ text: k[1], version: k[2] }); });
      })) : undefined,
    });
    const doc = w.s.open(text, kind === "kept" ? r[2] : "");
    say(`opens: the file is ${brief(text)}, the page shows ${brief(doc)}`);
    win = w; undo = [];
    return [text, doc];
  }
  // The window closed at this moment, and opened again later. C: the page then shows what it last showed, if the copy
  // could be put aside or the closing write was written. For a day also: with nothing in the way of a write sent at the
  // closing, the file is what the page last showed, with or without the storage.
  async function reopen() {
    const last = page(), stored = !store.full;
    next = fate();
    const clear = quick(next) && serving === "a" && ![...waiting].some((q) => q.win === win && q.leaving && q.text === last && !quick(q.f));
    since.restart = false;
    say(`closes${stored ? "" : " (the storage is refused)"}`);
    win.s.leave(); win.alive = false; next = null;
    for (const q of [...flying]) if (q.win === win && !q.leaving && chance(0.5)) { q.gone = true; flying.delete(q); }     // (the browser lets go of what may not outlive the page)
    await flush();
    await advance(100 + (chance(0.4) ? pick(20000) : pick(600)));
    if (kind === "kept" && chance(0.12)) other();
    if (serving !== "a") restart("a");
    const before = file(), sure = stored || before === last;
    if (kind === "day" && clear && !since.restart && before !== last) fail(`C: closed with nothing in the way, the file is ${brief(before)}, the page last showed ${brief(last)}`);
    const [, doc] = open();
    if (sure && !outside && (kind === "day" && !doc.trim() ? "" : doc) !== last) fail(`C: opened again, the page shows ${brief(doc)}, it last showed ${brief(last)}`);
    if (sure && outside) { const p = points(doc); for (const [l, h] of want) if (p.get(l) !== h) fail(`D: opened again, ${brief(l)} is ${p.has(l) ? "under " + brief(p.get(l)) : "gone"}`); }
    if (!sure) { want = points(doc); say("  (no copy could be put aside and the closing write was not written: the page starts from the file)"); }
    model = doc; win.s.begin(); await flush();
  }

  // ---- the run
  want = points(kind === "day" ? start.day : start.kept || "");
  model = open()[1]; win.s.begin();
  const count = 8 + pick(22);
  for (let k = 0; k < count && !failure; k++) {
    const x = R();
    if (x < 0.30) type();
    else if (x < 0.40) del();
    else if (x < 0.50) undoes();
    else if (x < 0.56) write();
    else if (x < 0.62) { say("hides the window"); win.s.leave(); await flush(); await advance(pick(3000)); say("comes back"); win.s.refresh(); }
    else if (x < 0.70) await reopen();
    else if (x < 0.74 && kind === "kept") other();
    else if (x < 0.78) { storm = pick(3); say(["the network is well", "the network is unsure", "the network is bad"][storm]); }
    else if (x < 0.82) { store.full = !store.full; say(store.full ? "the storage is refused" : "the storage is back"); }
    else if (x < 0.835) { say("the server starts again"); restart(serving); }
    else if (x < 0.85) { say(serving === "a" ? "another diary is served at this address" : "this diary is served again"); restart(serving === "a" ? "b" : "a"); }
    await flush();
    await advance(chance(0.45) ? pick(120) : chance(0.7) ? 600 + pick(1500) : 2500 + pick(9000));
    // B: what the saver says is saved is what the file is (while no other hand wrote)
    if (!failure && !outside && win.s.saved() && file() !== page()) fail(`B: the saver says saved, the file is ${brief(file())}, the page shows ${brief(model)}`);
  }
  // ---- all quiet: the network and the storage are well, this diary is served, what was on its way arrives in any order
  if (!failure) {
    say("all is let through");
    calm = true; store.full = false;
    if (serving !== "a") restart("a");
    for (const q of flying) if (q.ev) q.ev.t = T + 1 + pick(60);
    await advance(40000);
    if (kind === "kept" && !failure) { win.s.refresh(); await flush(); await advance(15000); }
  }
  if (!failure) check();
  // A: the file is what the page shows. B: the saver says so. C (above), and no copy is left put aside. D: every line is
  // there once, under the name it was put under: the writer's and the other hand's; the other diary was never written.
  function check() {
    const f = file(), p = points(f);
    if (f !== page()) return fail(`A: the file is ${brief(f)}, the page shows ${brief(model)}`);
    if (!win.s.saved()) return fail("B: all is quiet and the saver does not say saved");
    if (store.m.has(UNSAVED)) return fail(`a copy is still put aside: ${store.m.get(UNSAVED).slice(0, 200)}`);
    for (const [l, h] of want) if (p.get(l) !== h) return fail(`D: ${brief(l)} is ${p.has(l) ? "under " + brief(p.get(l)) + ", not " + brief(h) : "gone"}`);
    for (const l of p.keys()) if (!want.has(l)) return fail(`D: ${brief(l)} is back`);
    const b = srv.ask(["read", "b", DATE]);
    if (b[0] !== start.day || b[1] !== (start.kept || "") || b[3] !== (start.kept != null)) return fail("another diary was written");
  }
  return failure && { seed, kind, why: failure, steps };
}

// ---- runs [from, to) here
async function some(from, to, without) {
  const lib = await library(without), srv = server(), failed = [];
  let count = 0;
  try {
    for (let seed = from; seed < to; seed++) { const f = await run(seed, lib, srv, without); if (f) { count++; if (failed.length < 3) failed.push(f); } }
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
    const a = first + j * size, b = Math.min(first + runs, a + size), c = spawn(process.execPath, [fileURLToPath(import.meta.url), "--part", `${a}-${b}`, ...(without ? ["--without", without] : [])], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("close", (code) => { try { yes(JSON.parse(out)); } catch { no(new Error(`runs ${a} to ${b} ended with ${code}: ${out.slice(-300)}`)); } });
  })));
  const count = parts.reduce((s, p) => s + p.count, 0), failed = parts.flatMap((p) => p.failed).sort((x, y) => x.seed - y.seed);
  for (const f of failed.slice(0, arg("quiet") ? 0 : 2)) console.error(`\nseed ${f.seed} (${f.kind}): ${f.why}\n${f.steps.join("\n")}`);
  console.log(JSON.stringify({ runs, from: first, failed: count, seconds: +((Date.now() - t0) / 1000).toFixed(1), without: without || null, first: failed.slice(0, 5).map((f) => ({ seed: f.seed, kind: f.kind, why: f.why })) }));
  process.exit(count ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
