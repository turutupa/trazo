// Saving, for a day and for Notes alike: one saver for each file. Nothing of the page is in here (tests/saver.mjs runs
// it in node, with the server's own functions and a made-up clock and network).
//
// The rules, all of them:
//  1. Every write carries a number that only rises, also from one opening of the window to the next (numbers). The
//     server writes a file's writes in the order of their numbers: one that arrives after a newer one is answered as
//     overtaken and not written (server.py, "the order of writes").
//  2. The saver knows three things: the text shown, the newest write sent (its text, and whether it is on its way, was
//     confirmed or failed), and the last text the server confirmed.
//  3. A write is needed when the text shown is not the text of the newest write, or the newest write failed: refused,
//     lost, overtaken, or not answered within LOST_MS. (So an undo back to the confirmed text while a write of other
//     words is unsettled is written.)
//  4. Any end of a write only asks rule 3 again. Only an answer to the newest write confirms anything. No write waits
//     for another: the numbers put them in order.
//  5. Leaving the window (hidden, closed, out of focus) asks rule 3 too, at once; the write gets its number like any
//     other, and may outlive the window. A write on its way that may not is sent again as one that may.
//  6. A write names the version of the file it is based on, and the numbers of this window's writes since (a file one of
//     them wrote is this window's too). When the file is another, the server answers with
//     what is there. If that is the confirmed text or a text this window sent, it is taken as confirmed and nothing is
//     joined; only a file that is neither is joined with the text shown (merge), from the one of those texts it was
//     written from (meet).
//  7. The copy put aside (in the browser's storage) holds the text shown, the confirmed text and the texts sent and not
//     confirmed. It is written when a write fails and when the window is left with something unsettled, kept current
//     while it exists (with every change of the text), and removed only when the text shown is confirmed. The next
//     opening reads it by rule 6, in the one form a day's texts are compared in (dayForm); a day that has a copy is
//     opened also when it has no file (asideDays).
//  8. "Saved" (save, saved) is said only of a text the server confirmed for the newest write.
export const SAVE_MS = 700;        // a write, this long after the writing stops
export const RETRY_MS = 3000;      // a failed write is tried again
export const LOST_MS = 8000;       // a write not answered for this long counts as lost
export const UNSAVED = "diary.unsaved";

// The numbers of this window's writes: the clock's time, or one more than the last (kept in the storage when it can
// be, so that they rise from one opening to the next whatever the clock does); above(n) after the server said a newer
// number than ours was there.
export function numbers(store, now) {
  let last = 0;
  const kept = () => { try { return +store.getItem("diary.saveSeq") || 0; } catch { return 0; } };
  return {
    next() {
      last = Math.max(now(), last + 1, kept() + 1);
      try { store.setItem("diary.saveSeq", String(last)); } catch { /* the clock alone, then */ }
      return last;
    },
    above(n) { if (Number.isSafeInteger(n) && n > last) last = n; },
  };
}

// a text's lines, each with how often it is there (blank lines, and spaces at a line's end, say nothing of where a text
// came from)
const count = (t) => { const m = new Map(); for (const l of t.split("\n").map((x) => x.trimEnd())) if (l) m.set(l, (m.get(l) || 0) + 1); return m; };
// how far two texts are from each other: the lines one has and the other has not
function far(a, b) {
  const m = count(a);
  let d = 0;
  for (const [l, n] of count(b)) { const k = m.get(l) || 0; d += Math.abs(n - k); m.delete(l); }
  for (const n of m.values()) d += n;
  return d;
}
// whether the file may have been written from `k`, a text sent since `confirmed`: every line k added to the confirmed
// text is in the file, and every line it took away is not
function reached(confirmed, k, file) {
  const C = count(confirmed), K = count(k), F = count(file);
  for (const l of new Set([...C.keys(), ...K.keys()])) {
    const c = C.get(l) || 0, n = K.get(l) || 0, f = F.get(l) || 0;
    if (n > c ? f < n : n < c && f > n) return false;
  }
  return true;
}
// Rule 6. `known`: the confirmed text, then the texts sent since, oldest first; the file is `file`. What the page should
// show: the text shown as it is when the file is one of ours; else the two joined, from the text the file was written
// from: the confirmed text, or a text sent since that reached the file (reached), whichever is nearest to the file (of
// two as near, the one sent last). From a sent text that never arrived, the join would take its words for taken away.
// `form`: the one form texts are compared and joined in (a day: dayForm). A file that is the text shown or a known text
// in another form is that text, never joined with it.
export function meet(known, shown, file, merge, form = (t) => t) {
  const mine = form(shown), theirs = form(file);
  if (theirs === mine) return file;
  known = known.map(form);
  if (known.includes(theirs)) return shown;
  let base = known[0], least = far(base, theirs);
  for (const k of known.slice(1)) { const d = far(k, theirs); if (d <= least && reached(known[0], k, theirs)) { least = d; base = k; } }
  return merge(base, mine, theirs);
}

// ---- a day's form. A day can hold several entries; on disk it is one file, where a line that is only "@ 21:40" starts
// the next entry. The page reads a file into its entries (splitDay) and writes them back (joinDay), and the two are
// not always the same letters (ends trimmed, a blank line between entries, "@ 9:00" as "@ 09:00"): dayForm is a file as
// the page would write it back, the form in which a day's texts are compared.
const ENTRY = /^@ ?(\d{1,2}:\d{2})\s*$/;
// A day's file → its entries: [{ time, text }]. The first has no time unless the file starts with one.
export function splitDay(text) {
  const parts = [{ time: null, lines: [] }];
  for (const l of text.split("\n")) {
    const m = ENTRY.exec(l);
    if (m) parts.push({ time: m[1].padStart(5, "0"), lines: [] }); else parts.at(-1).lines.push(l);
  }
  if (parts.length === 1) return [{ time: null, text }];
  const out = parts.map((p) => ({ time: p.time, text: p.lines.join("\n").replace(/^\s*\n/, "").trimEnd() }));
  if (!out[0].text.trim()) out.shift();   // the file starts with an entry's time
  return out;
}
// …and back: one file, the entries apart by a blank line and their time.
export function joinDay(es) {
  if (es.length === 1 && !es[0].time) return es[0].text;
  return es.map((e) => { const t = e.text.trimEnd(); return e.time ? `@ ${e.time}\n${t}` : t; }).join("\n\n") + "\n";
}
// (a day with no words has no file: its text is none)
export function dayForm(text) {
  const t = joinDay(splitDay(text.replace(/\r\n?/g, "\n")));
  return t.trim() ? t : "";
}

// Two windows on one day (rule 6): the three texts joined entry by entry, so that no line comes to stand under another
// entry's time. `lines`: the join of plain text (mergeText in src/merge.js). An entry is known by its time (the second of the same
// minute is another); one that a side took away goes, unless the other side wrote in it since.
export const dayMerge = (lines) => (base, mine, theirs) => {
  const parts = [base, mine, theirs].map(splitDay);
  if (parts.every((p) => p.length === 1 && !p[0].time)) return lines(base, mine, theirs);
  const [B, M, T] = parts.map((p) => { const m = new Map(); for (const { time, text } of p) { let k = time || ""; while (m.has(k)) k += "+"; m.set(k, text.trimEnd()); } return m; });      // (an entry's end is written without its spaces: no change)
  const out = new Map(), at = (k) => k.slice(0, 5);
  for (const k of new Set([...T.keys(), ...M.keys()])) {
    const none = k ? undefined : "", b = B.get(k), m = M.get(k) ?? none, t = T.get(k) ?? none;       // (the words before the first time: none is an empty text)
    // (nor are the spaces of a line that is the end of one of them and has words after it in another)
    const ends = new Set([b, m, t].map((x) => (x ?? "").split("\n").at(-1))), same = (x = "") => x.split("\n").map((l) => (ends.has(l.trimEnd()) ? l.trimEnd() : l)).join("\n");
    if (m != null && t != null) out.set(k, lines(same(b), same(m), same(t)));
    else if ((m ?? t) !== b) {
      // (words that went from it to another entry are there, not here too)
      const there = count(m == null ? mine : theirs), were = count(base), stay = (b ?? "").split("\n").filter((l) => !l.trim() || (there.get(l.trimEnd()) || 0) < were.get(l.trimEnd())).join("\n");
      const text = b == null || stay === b ? m ?? t : lines(b, stay, m ?? t).trim();
      if (b == null || text) out.set(k, text);
    }
  }
  if (out.size > 1 && out.has("") && !out.get("").trim()) out.delete("");
  // (in the order of the file; an entry only this window has stands after the one it follows here)
  const seq = [...T.keys()].filter((k) => out.has(k)), own = [...M.keys()].filter((k) => out.has(k));
  own.forEach((k, i) => {
    if (seq.includes(k)) return;
    let n = i ? seq.indexOf(own[i - 1]) + 1 : 0;
    while (n < seq.length && !M.has(seq[n]) && at(seq[n]) <= at(k)) n++;
    seq.splice(n, 0, k);
  });
  return joinDay(seq.length ? seq.map((k) => ({ time: at(k) || null, text: out.get(k) })) : [{ time: null, text: "" }]);
};

// The days that have a copy put aside in this storage, for this diary: [{ date, words: whether a copy shows words }],
// oldest first. At opening the page opens them also when they have no file (a day's file is removed with its last
// word, and the copy may be all that is left of it).
export function asideDays(store, diary) {
  let l;
  try { l = JSON.parse(store.getItem(UNSAVED)); } catch { return []; }
  if (!Array.isArray(l)) return [];
  const days = new Map();
  for (const x of l) {
    const m = x && typeof x.name === "string" && /^day\/(\d{4}-\d{2}-\d{2})$/.exec(x.name);
    if (m && typeof x.shown === "string" && (!x.diary || !diary || x.diary === diary)) days.set(m[1], days.get(m[1]) || !!x.shown.trim());
  }
  return [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, words]) => ({ date, words }));
}

// o: name (the file: "kept", "day/2026-12-29"), text() (the text shown), put(text, { seq, base, after, diary, leaving }) (one
// write; resolves to { ok, version } | { conflict: { text, version } } | { overtaken: n } | { refused: true, unwritten:
// whether the answer says that nothing was written }, or rejects when no answer came), merge(base, mine, theirs),
// show(text) (a joined text goes into the editor), get() (the file as it is now, { text, version }), numbers (see
// above), diary() (which diary the page shows), store ({ getItem, setItem, removeItem }: the browser's storage), clock
// ({ set(f, ms), clear(id) }), on(what, more) (for the page's words: "saving", "saved", "failed" { aside: whether a copy
// could be put aside }), id (this window).
export function saver(o) {
  const { name, clock } = o, merge = o.merge || ((base, mine) => mine), form = o.form;
  let confirmed = { text: "", version: "" };
  let newest = { text: "", state: "ok" };       // state: "going" | "ok" | "failed"
  // texts sent and not confirmed, oldest first, each with how many writes of it may still have been or be written (a
  // write that was answered and not written is none): the file may be any of them
  const unsure = new Map();
  let era = 0;                                  // (which filling of `unsure` a write was counted in: it is emptied at each confirmation)
  let timer = null, parked = false, took = [], clashes = 0, after = [];      // after: the numbers of the writes sent since the file was last known
  let sent = 0, sure = 0, look = false;         // the number of the last write sent, and of the one `confirmed` is of; look: refresh() was asked while something waited
  // the file is known: `text`, or the text shown when that is the same day in the page's own form (not written again for that)
  const known = (text, version) => {
    const shown = o.text();
    confirmed = { text: form && form(text) === form(shown) ? shown : text, version }; unsure.clear(); era++; after = []; sure = sent;
    newest = { text: confirmed.text, state: "ok" };
  };

  const needed = () => o.text() !== newest.text || newest.state === "failed";
  const settled = () => newest.state === "ok" && o.text() === newest.text;
  const wait = (ms) => { clock.clear(timer); timer = clock.set(() => { timer = null; check(false); }, ms); };

  // ---- rule 7: the copy put aside. One entry for each window and file: { id, name, diary, shown, confirmed, sent }
  const ours = (x) => x.name === name && (!x.diary || !o.diary() || x.diary === o.diary());
  const mine = (x) => ours(x) && (x.id === o.id || took.includes(x.id));
  function all() {
    try { const l = JSON.parse(o.store.getItem(UNSAVED)); return Array.isArray(l) ? l.filter((x) => x && typeof x.shown === "string" && typeof x.confirmed === "string" && Array.isArray(x.sent)) : []; } catch { return []; }
  }
  function keep(list) { try { if (list.length) o.store.setItem(UNSAVED, JSON.stringify(list)); else o.store.removeItem(UNSAVED); return true; } catch { return false; } }
  // (the entries this window read in are in its text: its own stands for them)
  function park() {
    const l = all(), ok = keep(l.filter((x) => !mine(x)).concat({ id: o.id, name, diary: o.diary(), shown: o.text(), confirmed: confirmed.text, sent: [...unsure.keys()] }));
    if (ok) { parked = true; took = []; }
    // (the storage takes no more: this window's older copy, or one it read in, must not stay when it shows another text
    // than the page does now, or the next opening would take its text for newer than the file's)
    else if ((parked || took.length) && l.some((x) => mine(x) && x.shown !== o.text()) && keep(l.filter((x) => !mine(x)))) { parked = false; took = []; }
    return ok;
  }
  function drop() {
    if (!parked && !took.length) return;
    const l = all(), rest = l.filter((x) => !mine(x));
    if (rest.length === l.length || keep(rest)) { parked = false; took = []; }
  }

  // ---- rules 3 to 5
  function check(leaving) {
    if (settled()) return drop();        // (also when the text shown came back to the confirmed text by itself: an undo)
    // (a write of this text on its way is enough. But a window that is left may be gone before it ends, and a write not
    // sent as one that may outlive the window may go with it: then the text is sent again, as one that may)
    if (!needed() && !(leaving && newest.state === "going" && !newest.leaving)) return;
    send(leaving);
  }
  function send(leaving) {
    clock.clear(timer); timer = null;
    const text = o.text(), w = { text, state: "going", seq: o.numbers.next(), leaving, era };
    w.done = new Promise((r) => (w.end = r));
    newest = w;
    unsure.set(text, (unsure.get(text) || 0) + 1);
    if (unsure.size > 50) unsure.delete(unsure.keys().next().value);       // (a long while without the server)
    if (parked) park();
    o.on?.("saving", { leaving });
    w.lost = clock.set(() => { if (w.state === "going") answer(w, null, leaving); }, LOST_MS);
    const own = after.slice(-50);
    after.push(w.seq); sent = w.seq;
    o.put(text, { seq: w.seq, base: confirmed.version, after: own, diary: o.diary(), leaving }).then((r) => answer(w, r, leaving), () => answer(w, null, leaving));
    return w;
  }
  // (r: null when no answer came. An answer that comes after its write was given up for lost still counts, while that
  // write is the newest)
  function answer(w, r, leaving) {
    clock.clear(w.lost);
    // (answered, and not written: its text is one sent write less that the file may be)
    if (r && !r.ok && w.era === era && (r.conflict || "overtaken" in r || r.unwritten)) {
      w.era = -1;
      const n = unsure.get(w.text);
      if (n > 1) unsure.set(w.text, n - 1); else unsure.delete(w.text);
    }
    // (an older write that was written: the file was its text then, and what another window wrote since was written from it)
    if (r?.ok && w !== newest && w.seq > sure && r.version && r.version !== "?") { confirmed = { text: w.text, version: r.version }; sure = w.seq; after = after.filter((n) => n > sure); }
    if (w !== newest || w.state === "ok") return w.end();      // rule 4
    let again = 0;
    if (r?.ok) {
      w.state = "ok"; confirmed = { text: w.text, version: r.version || "" }; unsure.clear(); era++; clashes = 0; after = []; sure = w.seq;
    } else if (r?.conflict) {
      // rule 6 (the server remembered this write's number: none sent before it can change the file after this answer)
      const shown = o.text(), to = meet([confirmed.text, ...unsure.keys()], shown, r.conflict.text, merge, form);
      // (the file counts as known only once its words are shown: else the next write would go over them)
      try { if (to !== shown) o.show(to); known(r.conflict.text, r.conflict.version); again = ++clashes > 5 ? 1000 : 1; }
      catch (e) { w.state = "failed"; again = RETRY_MS; console.error(e); }
    } else if (r && "overtaken" in r) {
      w.state = "failed"; o.numbers.above(r.overtaken); again = ++clashes > 5 ? 1000 : 1;
    } else {
      w.state = "failed"; again = RETRY_MS;
    }
    if (settled()) { drop(); o.on?.("saved", { leaving }); }
    else if (again === RETRY_MS) o.on?.("failed", { aside: park() });
    else if (parked) park();
    w.end();
    if (needed()) wait(again || SAVE_MS);
    else if (look && settled()) refresh();
  }
  // back in the window: what was written to the file meanwhile is read in, when nothing here waits (else as soon as that is
  // written)
  async function refresh() {
    if (!o.get) return;
    if (!settled()) { look = true; return; }
    look = false;
    const was = confirmed, sent = newest;
    let r;
    try { r = await o.get(); } catch { return; }       // (the next write finds out)
    // (written or confirmed here while the reading was on its way: what it brings may be older than the page)
    if (confirmed !== was || newest !== sent || !settled() || r.version === confirmed.version) return;
    const shown = o.text(), to = meet([confirmed.text], shown, r.text, merge, form);
    if (to !== shown) o.show(to);
    known(r.text, r.version);
    if (needed()) wait(1);
  }

  return {
    // The file as it was read, with what was put aside for it: the text to show. Then begin(), once text() answers.
    open(text, version = "") {
      confirmed = { text, version }; unsure.clear(); after = []; newest = { text, state: "ok" };
      const left = all().filter(ours);
      took = left.map((x) => x.id);
      let doc = text;
      for (const a of left) doc = meet([a.confirmed, ...a.sent], a.shown, doc, merge, form);
      return doc;
    },
    begin() { if (needed()) { park(); check(false); } else drop(); },
    // the text shown changed (a copy put aside is brought up to date at once, not only with the next write: after an
    // undo back to the confirmed text, a window that dies now must not leave a copy that says the words were taken away)
    touch() { if (parked || took.length) park(); wait(SAVE_MS); },
    // the window is left: hidden, closed or out of focus
    leave() { if (!settled()) park(); check(true); },
    // `:w`: true when the text shown as it was asked is confirmed
    async save() {
      clock.clear(timer); timer = null;
      for (;;) {
        if (newest.state === "going") { await newest.done; continue; }
        if (!needed()) return true;
        const w = send(false);
        await w.done;
        if (w === newest) return w.state === "ok";
      }
    },
    refresh,
    saved: settled,
    unsettled: () => !settled(),
  };
}
