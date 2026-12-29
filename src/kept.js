// Lists: one page for what stays. One plain file beside the days (DIARY/kept.md, read and written through /api/kept),
// closed unless called for. It lies on the left: beside the page when the window has the room, over it when not.
// Ctrl+H goes to it (opening it if need be) and Ctrl+L back to the day; Ctrl+H once more, k from the top line of a list,
// or a click on the list's name at the top offers all lists, and "New list" after them. Ctrl+K (or the word "Lists" at the
// foot) opens and closes it. "Keep this" (Ctrl+Shift+K in vim, the slash menu, or the ⋯ of a table or a photo) keeps the
// words selected, or the line the cursor is on, in a list, with a plain link back to the day.
// Every heading starts a list. Nothing of it is built until it is first opened or something is kept.
import { EditorState, StateField, RangeSetBuilder, Transaction } from "@codemirror/state";
import { EditorView, Decoration, WidgetType } from "@codemirror/view";
import { Vim, getCM } from "@replit/codemirror-vim";
import { deleteCharBackward, isolateHistory } from "@codemirror/commands";
import { openAtCaret } from "./blocks.js";

const SAVE_MS = 700;            // as a day: 0.7 s after the writing stops
const LINK = /\[([^\]]+)\]\((\d{4}-\d\d-\d\d)\.md\)/;
const UNSAVED = "diary.keptUnsaved";     // what a window that closed had not saved yet (see flush)
const short = (iso, now) => new Date(iso + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(iso.slice(0, 4) !== now.slice(0, 4) ? { year: "numeric" } : {}) });
const long = (iso) => new Date(iso + "T12:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
// A line of a day as words to keep: without its markup (list, task, quote, callout, note or heading marks), a table row as
// its cells, a photo as its caption; an entry's time and a lone pause are no words.
const plain = (t) => /^\|[\s:|-]+$/.test(t) || /^@ ?\d{1,2}:\d{2}\s*$/.test(t) || /^-{3,}\s*$/.test(t) ? ""
  : t.startsWith("|") ? t.replace(/^\||\|$/g, "").split("|").map((s) => s.trim()).join(", ")
  : (t.match(/^!\[(.*)\]\(.*\)$/)?.[1] ?? t.replace(/^\s*(- \[[ xX]\] |[-*+] |\d{1,3}[.)] |> \[!\w+\] ?|> |~ |#{1,3} )/, "")).trim();
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// ---- two windows: each save names the page it was based on; when another window saved since, the two are joined here,
// line by line: what either added stays, what either took away goes, and the same addition made on both sides comes once.
// For each line of a: where it is in b (-1: not there), by their longest common run of lines.
function matchLines(a, b) {
  const map = new Array(a.length).fill(-1);
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) { map[s] = s; s++; }
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) { map[a.length - 1 - e] = b.length - 1 - e; e++; }
  const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e), n = A.length, m = B.length, w = m + 1;
  if (!n || !m) return map;
  if (n * m > 4e6) {        // (a page far longer than anyone keeps: equal lines in order are enough)
    for (let i = 0, j = 0; i < n; i++) { const k = B.indexOf(A[i], j); if (k >= 0) { map[s + i] = s + k; j = k + 1; } }
    return map;
  }
  const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (A[i] === B[j]) { map[s + i] = s + j; i++; j++; } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++; else j++;
  }
  return map;
}
export function merge(base, mine, theirs) {
  if (mine === base || theirs === mine) return theirs;
  if (theirs === base) return mine;
  const B = base.split("\n"), M = mine.split("\n"), T = theirs.split("\n"), mm = matchLines(B, M), tm = matchLines(B, T), out = [];
  const same = (x, y) => x.length === y.length && x.every((l, i) => l === y[i]);
  let pb = 0, pm = 0, pt = 0;
  // the name of the list a line is in (the heading above it on its own side): the same point added under two different
  // names is two points, not one made twice
  const under = (X, i) => { while (i >= 0 && !/^#{1,3} /.test(X[i])) i--; return i < 0 ? "" : X[i]; };
  // the lines between two that are still where they were on both sides
  const part = (b, m, t) => {
    const Bs = B.slice(pb, b), Ms = M.slice(pm, m), Ts = T.slice(pt, t);
    if (same(Ms, Bs)) out.push(...Ts);
    else if (same(Ts, Bs) || same(Ms, Ts)) out.push(...Ms);
    else out.push(...Ts.filter((l) => !Bs.includes(l) || Ms.includes(l)), ...Ms.filter((l, k) => !Bs.includes(l) && !Ts.some((x, j) => x === l && under(T, pt + j) === under(M, pm + k))));
  };
  for (let i = 0; i < B.length; i++) {
    if (mm[i] < 0 || tm[i] < 0) continue;
    part(i, mm[i], tm[i]); out.push(B[i]);
    pb = i + 1; pm = mm[i] + 1; pt = tm[i] + 1;
  }
  part(B.length, M.length, T.length);
  return out.join("\n");
}

// host: what the page gives it (src/app.js): extensions() (the days' own editor, for Kept's view), keysMode(),
// day() ({ view, date } of the day being written, or null), go(date), say(text), toast(text), showMode(view),
// focusDay(), left() (where the page begins), size() (the text's size), today(), reduced(), blocked() (Settings or the
// tag page is open: no keys of Kept), typed(update) (a key's sound, and the writing a scene in motion hears).
export function kept(host) {
  const D = document.documentElement.dataset, style = () => D.style || "modern";
  const box = el("aside", "kp-sheet"), pop = el("div", "kp-pop"), live = el("div", "kp-live"), word = el("button", "kp-word", "Lists");
  box.innerHTML = `<div class="kp-back"></div><div class="kp-scroll"><div class="kp-first"><p>For what stays: films, quotes, things to get.</p><button type="button" tabindex="-1">New list</button></div><div class="kp-ed"></div></div>
    <button class="kp-head" type="button" tabindex="-1" aria-haspopup="listbox" aria-expanded="false"><span></span><i class="kp-mark"></i></button><button class="kp-x" type="button" tabindex="-1" aria-label="Close the lists"></button>`;
  box.setAttribute("aria-label", "Lists"); box.inert = true;
  pop.setAttribute("role", "listbox"); live.setAttribute("aria-live", "polite");
  word.type = "button"; word.setAttribute("aria-expanded", "false");          // (its aria-keyshortcuts: see rekey)
  document.body.append(box, pop, live); document.querySelector("#mode").after(word);
  const scroller = box.querySelector(".kp-scroll"), head = box.querySelector(".kp-head"), name = head.firstChild, shut = box.querySelector(".kp-x"), first = box.querySelector(".kp-first");
  let view = null, loading = null, open = false, beside = false, menu = null, used = [];
  let base = { text: "", version: "" };          // the page as the server last had it

  // ---- the page itself: the diary's own editor, and the days at the ends of its lines
  class Back extends WidgetType {
    constructor(t, iso) { super(); this.t = t; this.iso = iso; }
    eq(o) { return o.t === this.t && o.iso === this.iso; }
    ignoreEvent() { return true; }
    toDOM() { const b = el("button", "kp-from", this.t); b.type = "button"; b.tabIndex = -1; b.setAttribute("aria-label", "Go to " + long(this.iso)); b.onmousedown = (e) => e.preventDefault(); b.onclick = () => back(this.iso); return b; }
  }
  // a list that has no name yet says so, quietly, after the cursor
  class Nameless extends WidgetType {
    eq() { return true; }
    toDOM() { const s = el("span", "kp-nameless", "New list"); s.setAttribute("aria-hidden", "true"); return s; }
  }
  const nameless = Decoration.widget({ widget: new Nameless(), side: 1 });
  // " — who said it" is quieter than the words, and a kept line's day is a small link at its end
  const marks = (state) => {
    const b = new RangeSetBuilder();
    for (let n = 1; n <= state.doc.lines; n++) {
      const L = state.doc.line(n), m = L.text.match(LINK), s = L.text.indexOf(" — ");
      if (/^#{1,3} +$/.test(L.text)) b.add(L.to, L.to, nameless);
      if (s > 0 && (!m || s < m.index)) { b.add(L.from + s, m ? L.from + m.index : L.to, Decoration.mark({ class: "kp-src" })); b.add(L.from + s + 1, L.from + s + L.text.slice(s).match(/^ — \S*/)[0].length, Decoration.mark({ class: "kp-nb" })); }
      if (m && L.text[m.index - 1] === " ") b.add(L.from + m.index - 1, L.from + m.index, Decoration.mark({ class: "kp-gap" }));
      if (m) b.add(L.from + m.index, L.from + m.index + m[0].length, Decoration.replace({ widget: new Back(m[1], m[2]) }));
    }
    return b.finish();
  };
  // (given as a function, so the days' links never split the editor's visible ranges: the day's own decorations walk
  // those line by line, and a line cut in two would be walked twice)
  const days = StateField.define({ create: marks, update: (v, tr) => (tr.docChanged ? marks(tr.state) : v), provide: (f) => EditorView.decorations.from(f, (d) => () => d) });
  function build(doc) {
    view = new EditorView({ parent: box.querySelector(".kp-ed"), state: EditorState.create({ doc, extensions: [
      ...host.extensions(), days,
      // the cursor's line keeps clear of the list's name at the top and of the fade at the foot
      EditorView.scrollMargins.of(() => ({ top: scroller.offsetTop ? 0 : head.offsetTop + head.offsetHeight - 6, bottom: 26 })),
      EditorView.contentAttributes.of({ "aria-label": "Your lists" }),
      EditorView.updateListener.of((u) => {
        if (u.focusChanged && u.view.hasFocus) host.showMode(u.view);
        if (begun) {
          if (u.docChanged) { begun.from = u.changes.mapPos(begun.from, 1); begun.to = u.changes.mapPos(begun.to, 1); }
          setTimeout(settle);
        }
        if (!u.docChanged) return;
        blank();
        if (!u.transactions.some((tr) => tr.annotation(Transaction.remote))) host.typed(u);
        clearTimeout(saveTimer); saveTimer = setTimeout(save, SAVE_MS);
        requestAnimationFrame(title);
      }),
    ] }) });
    rekey([]); blank();
    view.dispatch({ selection: { anchor: lists()[0]?.first ?? 0 } });
  }
  // Reads the page once, at the first opening (or the first line kept). Also brings in what a window that closed had not
  // saved (flush), joined with what is on disk now.
  function need() {
    return loading ||= fetch("/api/kept").then((r) => (r.ok ? r.json() : Promise.reject())).then((r) => {
      base = { text: r.text, version: r.version };
      let doc = r.text; const left = leftovers();
      if (left.length === 1 && left[0].version === r.version) doc = left[0].text; else for (const l of left) doc = merge(l.base ?? r.text, l.text, doc);
      took = left.map((l) => l.id);
      build(doc);
      if (doc !== base.text) save(); else forget(doc);
      return view;
    }, () => { loading = null; host.toast("The lists could not be read"); return null; });
  }
  // with nothing on the page, it says what it is for, and offers a first list (.kp-first)
  const blank = () => box.classList.toggle("blank", !view.state.doc.toString().trim());
  const vim = () => getCM(view)?.state.vim;
  const tick = (pos) => { const L = view.state.doc.lineAt(pos), m = L.text.match(/^(\s*)- \[([ xX])\]/); if (m) view.dispatch({ changes: { from: L.from + m[1].length + 3, to: L.from + m[1].length + 4, insert: m[2] === " " ? "x" : " " }, userEvent: "input" }); return !!m; };

  // ---- saving, as safely as a day: a moment after the writing stops, at once when the window is left, again after a failure
  let saveTimer = 0, busy = false, refused = 0, sent = null;      // sent: the text of the save on its way, while busy
  // (a list just begun is no part of the page until it has a name: see begin)
  const now = () => { const t = view.state.doc.toString(); return unnamed() ? t.slice(0, begun.from) + t.slice(begun.to) : t; };
  // Something here is not on disk: it differs from what the server last had, or from a save still on its way (undone back
  // to the server's text while that save goes, it is the undo that must be written next)
  const unsaved = () => now() !== base.text || (busy && now() !== sent);
  // A save sent as the window is left must be allowed to outlive it (keepalive), but the browser takes no more than 64 KiB
  // of such: a longer page is left to the copy put aside (aside), and read in at the next opening
  const put = (text, ver, leaving) => {
    const body = JSON.stringify({ text, base: ver });
    return fetch("/api/kept", { method: "PUT", body, keepalive: leaving && new Blob([body]).size < 60000 });
  };
  async function save(leaving = false) {
    clearTimeout(saveTimer);
    if (!view || busy) return;
    const text = now();
    if (text === base.text) return forget(text);
    busy = true; sent = text;
    let again = 0, failed = false;
    try {
      const r = await put(text, base.version, leaving), j = await r.json();
      if (r.status === 409) { join(j); again = ++refused > 5 ? 1000 : 1; }        // (another window saved: join, then save that)
      else if (!r.ok) throw new Error();
      else { refused = 0; base = { text, version: j.version }; forget(text); }
    } catch { failed = true; again = 3000; }
    busy = false; sent = null;
    // (the words are put aside at once, not only when the window is left: a window that dies now still leaves them)
    if (failed) host.say(aside() ? "Lists not saved, will retry" : "Lists not saved, will retry; no copy could be put aside");
    if (again || now() !== base.text) saveTimer = setTimeout(save, again || SAVE_MS);
  }
  // What windows that were left had not saved yet (flush): one entry for each window, so that two of them closing one
  // after the other each leave their words. `took`: the entries this window has read into its page (need).
  const ME = Math.random().toString(36).slice(2);
  let took = [];
  function leftovers() { try { const l = JSON.parse(localStorage.getItem(UNSAVED)); return (Array.isArray(l) ? l : l ? [l] : []).filter((x) => x && typeof x.text === "string"); } catch { return []; } }
  // (false: the storage is full or refused)
  function leave(list) { try { if (list.length) localStorage.setItem(UNSAVED, JSON.stringify(list)); else localStorage.removeItem(UNSAVED); return true; } catch { return false; } }
  // this window's words, put aside as its entry (the entries it read in are in its text: its own stands for them). With a
  // save on its way, the page they are based on is what that save will most likely have made of the file.
  const aside = () => leave(leftovers().filter((x) => x.id !== ME && !took.includes(x.id))
    .concat({ id: ME, text: now(), base: busy ? sent : base.text, version: busy ? "" : base.version }));
  // `text` is on disk now: this window's entry, those it read in and any other that says the same are done with
  function forget(text) { const all = leftovers(), rest = all.filter((x) => x.text !== text && x.id !== ME && !took.includes(x.id)); took = []; if (rest.length !== all.length) leave(rest); }
  // what another window saved, joined with what is written here; the cursor stays on its words
  function join(theirs) {
    const merged = merge(base.text, now(), theirs.text);
    base = { text: theirs.text, version: theirs.version };
    replace(merged);
  }
  function replace(to) {
    const from = now();
    if (from === to) return;
    let a = 0, z = 0;
    while (a < from.length && a < to.length && from[a] === to[a]) a++;
    while (z < from.length - a && z < to.length - a && from[from.length - 1 - z] === to[to.length - 1 - z]) z++;
    view.dispatch({ changes: { from: a, to: from.length - z, insert: to.slice(a, to.length - z) }, annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)] });
  }
  // The window is left, hidden or closed: what is not saved goes at once (keepalive lets it finish after a close), and is
  // written down here too, in case it is refused while nobody is left to join it: the next opening of Kept brings it in.
  function flush(leaving) {
    if (!view || !unsaved()) return;
    if (leaving) {
      aside();
      // (a save already on its way may not hold the last words: these go too, and a refusal is joined at the next opening)
      if (busy) { put(now(), base.version, true).catch(() => {}); return; }
    }
    save(leaving);
  }
  addEventListener("blur", () => flush(false));
  addEventListener("pagehide", () => flush(true));
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(true); else fresh(); });
  addEventListener("focus", fresh);
  // back in this window: what another window saved meanwhile is read in, when nothing here waits to be saved
  async function fresh() {
    if (!view || busy || now() !== base.text) return;
    try {
      const r = await (await fetch("/api/kept")).json();
      if (r.version !== base.version && now() === base.text && !busy) { base = { text: r.text, version: r.version }; replace(r.text); }
    } catch { /* the next save finds out */ }
  }

  // ---- the lists: every heading starts one
  function lists() {
    const out = [], doc = view.state.doc;
    for (let n = 1; n <= doc.lines; n++) {
      const L = doc.line(n), m = L.text.match(/^#{1,3} (.+)/);
      if (m) out.push({ name: m[1].trim(), from: L.from, first: L.from, end: L.to, last: "" });
      else if (out.length && L.text.trim()) { const o = out.at(-1); if (o.first === o.from) o.first = L.from + (L.text.match(/^(- \[[ xX]\] |- |> )/)?.[0].length || 0); o.end = L.to; o.last = L.text; }
    }
    return out;
  }
  // the name of the list being read stays at the top; the next one pushes it away
  // (over: the air some styles leave above a name in the page, so that the one at the top comes to lie right on it)
  let air = 0;
  const over = () => { const h = view.contentDOM.querySelector(".cm-h"); if (h) air = parseFloat(getComputedStyle(h).paddingTop) || 0; return air; };
  const top0 = () => over() + view.documentTop - box.getBoundingClientRect().top - (scroller.offsetTop ? scroller.offsetTop - name.offsetHeight : head.offsetTop + parseFloat(getComputedStyle(head).paddingTop) || 0);
  function title() {
    if (!view || !open) return;
    // (while a new list waits for its name, the head is in no list: it says "Lists", not the name of the one left)
    const naming = unnamed(), b = top0(), A = lists().map((l) => ({ ...l, y: b + view.lineBlockAt(l.from).top })), h = name.offsetHeight;
    const i = naming ? -1 : A.findLastIndex((l) => l.y <= 0.5), next = naming ? null : A[i + 1];
    const t = i < 0 ? "Lists" : A[i].name;
    if (name.textContent !== t) name.textContent = t;
    head.classList.toggle("top", i < 0); head.setAttribute("aria-label", i < 0 ? "All lists" : t + ": all lists");
    box.style.setProperty("--push", (next && next.y < h ? Math.round(next.y - h) : 0) + "px");
  }
  scroller.addEventListener("scroll", title, { passive: true });
  function jump(l) {
    if (!l) return;
    view.focus();
    const y = top0() + view.lineBlockAt(l.from).top;
    view.dispatch({ selection: { anchor: l.first } });
    scroller.scrollBy({ top: y, behavior: host.reduced() ? "instant" : "smooth" });
  }
  const at = () => { const p = view.state.selection.main.head; return lists().findLastIndex((l) => l.from <= p); };

  // ---- a new list: an empty heading at the end of the page, with the cursor in it. Until it has a name it is not saved
  // (now), and it goes again, leaving the page as it was, with Escape or Backspace, or when the cursor leaves it.
  let begun = null;            // { from, to: what was put in; lead: the line breaks before the heading; sel, top: where one was }
  const unnamed = () => !!begun && /^[\s#]*$/.test(view.state.sliceDoc(begun.from, begun.to));
  const writing = () => { const s = vim(); return !s || s.insertMode; };
  function begin() {
    if (!view || !open) return;
    settle(true); close(); view.focus();
    const cm = getCM(view), sel = view.state.selection.main.head, top = scroller.scrollTop;
    if (vim()?.visualMode) Vim.handleKey(cm, "<Esc>", "user");
    if (vim() && !vim().insertMode) Vim.handleKey(cm, "i", "mapping");
    const doc = view.state.doc, text = doc.toString(), from = doc.length, lead = !text || text === "\n" || text.endsWith("\n\n") ? 0 : text.endsWith("\n") ? 1 : 2;
    const insert = "\n".repeat(lead) + (text.match(/^#{1,3} (?=.)/m)?.[0] || "# ");       // (as large as the first list's name)
    view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, annotations: isolateHistory.of("full"), userEvent: "input.list" });
    begun = { from, to: from + insert.length, lead, sel, top };
    view.measure();
    // brought into sight when it is not, or low down: under the whole of the list before it when that is short, else a
    // third of the way down, with a line (never half of one) at the top
    const b = view.lineBlockAt(from + lead), y = top0() + b.top, high = scroller.clientHeight, last = lists().at(-1);
    if (y > high * 0.6 || y < name.offsetHeight) {
      const before = last && view.lineBlockAt(last.from), at = before && b.top - before.top < high * 0.6 ? before : view.lineBlockAtHeight(Math.max(0, b.top - high * 0.3));
      scroller.scrollBy({ top: top0() + at.top - (at === before ? 0 : air), behavior: host.reduced() ? "instant" : "smooth" });
    }
    live.textContent = "New list: write its name";
  }
  function settle(leaving = false) {
    if (!begun) return;
    const gone = leaving || view.state.selection.main.head < begun.from + begun.lead || (!view.hasFocus && document.hasFocus());
    if (unnamed()) { if (gone || !writing()) drop(!gone); } else if (gone) begun = null;
  }
  // back: Escape, not a click somewhere else: the cursor and the page go back to where they were
  function drop(back) {
    const { from, to, sel, top } = begun, cm = getCM(view);
    begun = null;
    if (vim()?.insertMode) Vim.handleKey(cm, "<Esc>", "user");
    view.dispatch({ changes: { from, to }, ...(back ? { selection: { anchor: Math.min(sel, from) } } : {}), annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)] });
    if (back) scroller.scrollTo({ top, behavior: host.reduced() ? "instant" : "smooth" });
    live.textContent = "";
  }
  // Enter goes on from the name to the first point
  function firstPoint() {
    const L = view.state.doc.lineAt(view.state.selection.main.head);
    begun = null;
    view.dispatch({ changes: { from: L.to, insert: "\n- " }, selection: { anchor: L.to + 3 }, scrollIntoView: true, userEvent: "input" });
  }

  // ---- where it lies: in the room beside the page if there is any, else over it. The page is never touched
  const EDGE = { terminal: 40, modern: 22, almanac: 26, upland: 0, loom: 22 };
  function place() {
    if (!open) return;
    const s = document.documentElement.style, st = style(), e = EDGE[st] ?? 40, room = host.left() - e - (st === "terminal" ? 14 : 22);
    beside = room >= 236; D.kp = beside ? "beside" : "over";
    const fs = Math.max(14, Math.round(host.size() * 0.9));        // (a tenth smaller than the days, never under 14 px)
    s.setProperty("--kp-fs", fs + "px"); s.setProperty("--kp-L", Math.round(fs * 1.64) + "px"); s.setProperty("--kp-x", e + "px");
    s.setProperty("--kp-w", Math.round(beside ? Math.min(room, 420) : Math.min(innerWidth - e - 150, 452)) + "px");
    view?.requestMeasure(); requestAnimationFrame(title);
  }
  addEventListener("resize", () => { if (open) { close(); place(); } });
  // a style, a tone or a text size chosen while it is open
  new MutationObserver(() => { if (open) place(); }).observe(document.documentElement, { attributeFilter: ["data-style", "data-tone"] });
  document.querySelector("#settings")?.addEventListener("close", () => place());

  // ---- 1. open and close
  let ending = 0, restY = 0, typedEarly = null;
  async function show(on, focus = true) {
    if (on && !view) {
      if (typedEarly) return;
      typedEarly = [];                 // keys pressed while the page is read the first time are written in after
      if (focus) document.activeElement?.blur?.();
      await need();
      const early = typedEarly; typedEarly = null;
      // (it could not be read: what he typed meanwhile was meant for the lists, and is let go. Played into the day it could
      // do there what it never meant to: vim's dd would take away a line of the day)
      if (!view) return host.focusDay();
      if (!open) set(true, focus);
      replay(early);
      return;
    }
    set(on, focus);
  }
  // (keep: Ctrl+L going back to the day, which may be done in the middle of writing and come back to with Ctrl+H, as a day
  // is. Closed any other way, the page is left in vim's normal mode, so that the next opening is not already writing)
  function set(on, focus, keep = false) {
    if (on !== open) {
      if (!on) restY = scroller.scrollTop;
      open = on; box.inert = !on; word.setAttribute("aria-expanded", String(on)); clearTimeout(ending); box.classList.remove("leave"); box.classList.toggle("on", on);
      if (on) { place(); view.measure(); scroller.scrollTop = restY; title(); }
      else if (host.reduced()) delete D.kp;
      else { box.classList.add("leave"); ending = setTimeout(() => { box.classList.remove("leave"); if (!open) delete D.kp; }, 340); }
    }
    if (on && focus) view.focus();
    if (!on) { close(); if (view) settle(true); if (!keep && vim()?.insertMode) Vim.handleKey(getCM(view), "<Esc>", "user"); if (focus) host.focusDay(); }
  }
  function replay(keys, to = view) {
    if (!keys?.length || !to) return;
    to.focus();
    for (const k of keys) {
      const cm = getCM(to), v = cm?.state.vim;
      if (v && !v.insertMode) Vim.handleKey(cm, k === "Escape" ? "<Esc>" : k === "Enter" ? "<CR>" : k, "user");
      else if (k === "Escape") { if (v) Vim.handleKey(cm, "<Esc>", "user"); }
      else if (k === "Backspace") deleteCharBackward(to);
      else to.dispatch(to.state.replaceSelection(k === "Enter" ? "\n" : k), { userEvent: "input.type" });
    }
  }
  const inside = () => !!view?.hasFocus, focusedDay = () => !!document.activeElement?.closest?.("#days");
  const toggle = () => (open && (inside() || !focusedDay()) ? show(false) : show(true));
  function back(iso) { if (!beside) show(false, false); host.go(iso); }
  word.onmousedown = head.onmousedown = shut.onmousedown = first.onmousedown = (e) => e.preventDefault();
  word.onclick = () => show(!open);
  shut.onclick = () => show(false);
  first.onclick = (e) => (e.target.closest("button") ? begin() : view.focus());
  head.onclick = () => (menu?.kind === "names" ? close() : names());
  // What a word or a mark does, and its key, a moment after the pointer rests on it (as a link's address does)
  let tip = null, tipTimer = 0;
  const untip = () => { clearTimeout(tipTimer); tip?.remove(); tip = null; };
  function tipped(on, says, key) {
    on.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      untip();
      tipTimer = setTimeout(() => {
        const k = key(), r = on.getBoundingClientRect();
        tip = el("div", "cw-tip kp-tip", says()); tip.setAttribute("role", "tooltip");
        if (k) tip.append(el("kbd", "", k));
        document.body.append(tip);
        const up = r.bottom + 8 + tip.offsetHeight > innerHeight - 40;
        tip.style.left = Math.round(Math.max(14, Math.min(r.left - 12, innerWidth - tip.offsetWidth - 14))) + "px";
        tip.style.top = Math.round(up ? r.top - tip.offsetHeight - 8 : r.bottom + 8) + "px";
      }, 400);
    });
    on.addEventListener("pointerleave", untip);
  }
  tipped(word, () => (open ? "Close your lists" : "Open your lists"), () => (host.keysMode() === "emacs" ? "" : "Ctrl+K"));
  tipped(shut, () => "Close", () => "Esc");
  for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, () => { if (tipTimer) untip(); }, { capture: true, passive: true });
  addEventListener("pointerdown", (e) => {
    if (menu && !pop.contains(e.target) && !head.contains(e.target)) close();
    if (open && !beside && e.target.closest?.("#days")) show(false, false);
  }, true);
  addEventListener("wheel", (e) => { if (menu && !pop.contains(e.target)) close(); }, { capture: true, passive: true });
  // the wheel over the sheet moves the sheet, never the days under it
  box.addEventListener("wheel", (e) => {
    e.stopPropagation();
    const end = e.deltaY > 0 ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 : scroller.scrollTop <= 0;
    if (end || !scroller.contains(e.target)) e.preventDefault();
  }, { passive: false });

  // ---- one small menu, for each choice there is: which list to keep in, and which list to go to
  // (the lists by name have "New list" after them, as the last row)
  function choose(kind, label, items, where, pick, i = 0) { if (!items.length) return close(); menu = { kind, label, items, pick, i, where }; pop.scrollTop = 0; draw(); }
  function draw() {
    const { label, items, i, where } = menu;
    pop.setAttribute("aria-label", label || "Lists");
    pop.innerHTML = `${label ? "<p></p>" : ""}${items.map((t, k) => `<div role="option" aria-selected="${k === i}" data-i="${k}"></div>`).join("")}`;
    if (label) pop.firstChild.textContent = label;
    pop.querySelectorAll("[data-i]").forEach((n, k) => { n.textContent = items[k]; });
    if (menu.kind === "names") { pop.lastChild.classList.add("kp-new"); head.setAttribute("aria-expanded", "true"); }
    pop.classList.add("on");
    // more lists than there is room for: the menu scrolls, with the row chosen in sight
    pop.style.maxHeight = "";
    const below = innerHeight - 84 - where.bottom - 8, above = where.top - 8 - 14, up = pop.offsetHeight > below && above > below;
    pop.style.maxHeight = Math.max(120, up ? above : below) + "px";
    const row = pop.querySelector("[aria-selected=true]"), foot = row.classList.contains("kp-new") ? 0 : pop.querySelector(".kp-new")?.offsetHeight || 0;
    pop.scrollTop = Math.max(row.offsetTop + row.offsetHeight + 6 + foot - pop.clientHeight, Math.min(pop.scrollTop, row.offsetTop - 6));
    pop.style.left = Math.round(Math.max(14, Math.min(where.left, innerWidth - pop.offsetWidth - 40))) + "px";
    pop.style.top = Math.round(up ? where.top - 8 - pop.offsetHeight : where.bottom + 8) + "px";
    live.textContent = `${label || "Lists"}: ${items[i]}, ${i + 1} of ${items.length}`;
  }
  const close = () => { if (!menu) return; menu = null; pop.classList.remove("on"); head.setAttribute("aria-expanded", "false"); live.textContent = ""; };
  const take = (i = menu.i) => { const m = menu; close(); m.pick(m.items[i], i); };
  pop.onmousedown = (e) => e.preventDefault();
  pop.onclick = (e) => { const n = e.target.closest("[data-i]"); if (n) take(+n.dataset.i); };
  pop.onmousemove = (e) => { const n = e.target.closest("[data-i]"); if (n && menu && +n.dataset.i !== menu.i) { menu.i = +n.dataset.i; pop.querySelectorAll("[data-i]").forEach((x, k) => x.setAttribute("aria-selected", String(k === menu.i))); } };
  // (it hangs from the name's own left edge, well inside the page's: set out to the page's edge, its line ran beside the
  // page's own as a double one)
  const under = () => { const r = name.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom }; };
  function names() {
    if (!view) return;
    settle(true);
    const L = lists();
    choose("names", "", [...L.map((l) => l.name), "New list"], under(), (t, i) => (i < L.length ? jump(lists()[i]) : begin()), Math.max(0, at()));
  }

  // ---- 2. keep something: the words selected, or the line one stands on. The day is only read, never changed.
  // (from the slash menu, a line left with no words of its own keeps the line above it: what was just written)
  async function keep(d = host.day(), above = false) {
    if (!d || !(await need())) return;
    const { view: v, date: iso } = d, s = v.state.selection.main, doc = v.state.doc, cm = getCM(v);
    const sel = !s.empty && (cm?.state.vim?.visualMode || s.to - s.from > 1);
    let n = doc.lineAt(s.head).number, raw = sel ? doc.sliceString(s.from, s.to) : doc.line(n).text;
    while (!sel && above && !plain(raw) && n > 1) raw = doc.line(--n).text;
    const text = raw.split("\n").map(plain).filter(Boolean).join(" ").trim();
    const q = v.coordsAtPos(sel ? s.from : doc.line(n).from) || v.dom.getBoundingClientRect(), z = v.coordsAtPos(sel ? s.to : s.head) || q;
    into(text, iso, { left: q.left, top: q.top, bottom: z.bottom }, () => {
      if (cm?.state.vim?.visualMode) { Vim.handleKey(cm, "<Esc>", "user"); v.dispatch({ selection: { anchor: s.from } }); }
    });
  }
  // the words, and where on the screen they are: asks which list, when there is any
  function into(text, iso, where, then) {
    if (!text) return host.say("Nothing on this line to keep");
    settle(true);
    const L = lists(), order = [...L].sort((a, b) => ((used.indexOf(a.name) + 99) % 99) - ((used.indexOf(b.name) + 99) % 99));
      // (two lists may have the same name: the one chosen is told apart by how many of that name come before it)
    const put = (list, i) => { add(list, text, iso, i == null ? 0 : L.filter((l) => l.name === list && l.from < order[i].from).length); then?.(); host.say("Kept" + (list ? " in " + list : "")); };
    if (!L.length) return put("");
    choose("keep", "Keep in", order.map((l) => l.name), where, put);
  }
  // "Keep this" in the ⋯ of a table (the row) or a photo (its caption): that line of the day, from beside the ⋯
  async function keepLine(line, iso, where) { if (await need()) into(plain(line), iso, where); }
  function add(list, text, iso, nth = 0) {
    const l = lists().filter((x) => x.name === list)[nth];
    // (a point begun with nothing in it, as a new list's first one may be, is the one written in)
    const last = l && view.state.doc.lineAt(l.end), empty = last?.text.match(/^(- \[[ xX]\]|-|>)\s*$/);
    if (empty) { view.dispatch({ changes: { from: last.from, to: last.to, insert: `${empty[1]} ${text} [${short(iso, host.today())}](${iso}.md)` }, userEvent: "input.keep" }); used = [list, ...used.filter((x) => x !== list)]; return; }
    const pre = l?.last.match(/^- \[[ xX]\] /) ? "- [ ] " : l?.last.match(/^(- |> )/)?.[0] || "- ", at = l ? l.end : view.state.doc.length;
    view.dispatch({ changes: { from: at, insert: `${l && !l.last ? "\n" : ""}${view.state.doc.length ? "\n" : ""}${pre}${text} [${short(iso, host.today())}](${iso}.md)` }, userEvent: "input.keep" });
    if (list) used = [list, ...used.filter((x) => x !== list)];
  }
  // "Keep this" in the slash menu: its "/keep" goes, the day is as it was, and the line is kept
  function keepFromSlash(v, from, to) {
    v.dispatch({ changes: { from, to }, userEvent: "delete" });
    const d = host.day();
    keep(d && d.view === v ? d : { view: v, date: host.today() }, true);
  }

  // left and right, whatever is being done: a day goes on where it was left, even in the middle of writing
  function side(left) {
    if (left && menu?.kind === "names") return;
    const was = inside(); close();
    if (left) return was ? names() : show(true);
    if (was) beside ? host.focusDay() : set(false, true, true);
  }
  // the cursor stands on the first line of a list, on its name
  const onName = () => { const p = view.state.selection.main.head, l = lists()[at()]; return !!l && view.state.doc.lineAt(p).from === l.from; };
  // ---- keys, before the editors see them. Emacs keeps its own Ctrl+K and Ctrl+L, and Ctrl+Shift+K (delete line) stays
  // CodeMirror's outside vim: there the word at the foot and the slash menu do it.
  function keys(e) {
    if (e.defaultPrevented || e.isComposing || /^(Shift|Alt|AltGraph|Control|Meta)$/.test(e.key)) return;
    const eat = () => { e.preventDefault(); e.stopPropagation(); };
    // (a key held with Ctrl, Alt or Meta is a command, not its letter: Ctrl+V is no "v". Ctrl and Alt together are AltGr,
    // which writes a letter of its own)
    if (typedEarly) { if (!e.metaKey && e.ctrlKey === e.altKey && (e.key.length === 1 || /^(Enter|Escape|Backspace)$/.test(e.key))) typedEarly.push(e.key); return eat(); }
    if (host.blocked()) return;
    const mode = host.keysMode(), k = e.key.toLowerCase(), ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    if (mode !== "emacs" && ctrl && !e.shiftKey && k === "k") { close(); toggle(); return eat(); }
    if (mode === "vim" && ctrl && e.shiftKey && k === "k") { close(); if (!inside()) keep(); return eat(); }
    if (mode !== "emacs" && ctrl && !e.shiftKey && (k === "h" || k === "l")) { if (!e.repeat) side(k === "h"); return eat(); }
    if (menu) {
      const down = k === "arrowdown" || (ctrl && k === "n") || (!e.ctrlKey && !e.altKey && k === "j"), up = k === "arrowup" || (ctrl && k === "p") || (!e.ctrlKey && !e.altKey && k === "k");
      if (down || up) { menu.i = (menu.i + (down ? 1 : -1) + menu.items.length) % menu.items.length; draw(); return eat(); }
      if (k === "enter" || k === "tab") { take(); return eat(); }
      if (k === "escape" || (mode === "emacs" && ctrl && k === "g")) { close(); return eat(); }
      return eat();
    }
    if (!inside()) return;
    // the name of a list just begun: Escape (or Backspace) with none typed takes it away again, Enter goes on to its first point
    const plainKey = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (begun && writing()) {
      const none = unnamed();
      if (none && (k === "escape" || (k === "backspace" && !e.altKey && !e.metaKey) || (mode === "emacs" && ctrl && k === "g"))) { drop(true); return eat(); }
      if (k === "enter" && plainKey && view.state.doc.lineAt(view.state.selection.main.head).from === begun.from + begun.lead) { if (!none) firstPoint(); return eat(); }
    } else if (k === "enter" && plainKey && !e.shiftKey && box.classList.contains("blank")) { begin(); return eat(); }
    const s = vim(), still = !s || (!s.insertMode && !s.visualMode && !s.inputState.operator && !s.inputState.keyBuffer?.length);
    if (k === "escape" && still && view.state.selection.main.empty && !document.querySelector(".pop.slash")) { show(false); return eat(); }
    if (s && (k === "k" || k === "arrowup") && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !e.repeat && still && onName()) { names(); return eat(); }   // (held, k goes on up through the lists)
    if (ctrl && !e.shiftKey && k === "enter" && tick(view.state.selection.main.head)) return eat();
  }
  addEventListener("keydown", keys, true);
  Vim.defineAction("kpBack", (cm) => {
    const m = cm.cm6 === view && view.state.doc.lineAt(view.state.selection.main.head).text.match(LINK);
    if (m) setTimeout(() => back(m[2])); else openAtCaret(cm.cm6);         // (elsewhere gx opens a link or a tag, as before)
  });
  Vim.mapCommand("gx", "action", "kpBack", {}, { context: "normal" });
  Vim.defineAction("kpNames", (cm) => { if (cm.cm6 === view) setTimeout(names); });
  Vim.mapCommand("gO", "action", "kpNames", {}, { context: "normal" });

  // ---- vim's moves that the page gives to the window: inside Kept they move its own sheet
  const owns = (v) => !!view && v === view;
  // { and }: from list to list. True when it was Kept's
  function hop(v, d) {
    if (!owns(v)) return false;
    const L = lists(), i = at(), to = L[Math.max(0, Math.min(L.length - 1, d < 0 && view.state.selection.main.head > L[i]?.first ? i : i + d))];
    setTimeout(() => jump(to));
    return true;
  }
  // zz, zt, zb
  function scroll(v, where) {
    if (!owns(v)) return false;
    const c = view.coordsAtPos(view.state.selection.main.head), r = scroller.getBoundingClientRect();
    if (c) scroller.scrollBy({ top: (c.top + c.bottom) / 2 - (where === "top" ? r.top + 60 : where === "bottom" ? r.bottom - 60 : (r.top + r.bottom) / 2), behavior: "instant" });
    return true;
  }
  // Ctrl+D / Ctrl+U (Ctrl+F / Ctrl+B): half the sheet (or all of it) down or up, the column kept
  function page(cm, head, args) {
    const off = cm.indexFromPos(head), c = view.coordsAtPos(off);
    if (!c) return head;
    const by = scroller.clientHeight * (args.full ? 0.9 : 0.5) * (args.forward ? 1 : -1), r = view.contentDOM.getBoundingClientRect();
    const y = Math.min(Math.max((c.top + c.bottom) / 2 + by, r.top + 1), r.bottom - 1), pos = view.posAtCoords({ x: c.left, y }, false);
    scroller.scrollBy({ top: by, behavior: "instant" });
    return cm.posFromIndex(pos);
  }

  // the key mode chosen in Settings: Kept's editor takes it as the days do (watched for vim's modes once it has them)
  function rekey(effects) {
    // (the word at the foot names its key only where it has one: Emacs keeps Ctrl+K for itself, to kill a line)
    if (host.keysMode() === "emacs") word.removeAttribute("aria-keyshortcuts"); else word.setAttribute("aria-keyshortcuts", "Control+K");
    if (!view) return;
    view.dispatch({ effects });
    const cm = getCM(view);
    if (cm && !cm.__kpWatched) { cm.__kpWatched = true; cm.on("vim-mode-change", (e) => { if (view.hasFocus) host.showMode(view); if (e.mode === "visual") queueMicrotask(() => view.dispatch({})); if (begun) setTimeout(settle); }); }
  }

  rekey([]);
  return {
    hop, scroll, page, owns, keepFromSlash, keepLine, merge, rekey,
    show: (on = true) => show(on), keep: () => keep(),
    names: async () => { await show(true); names(); },
    get view() { return view; }, get open() { return open; }, get beside() { return beside; },
    get menu() { return menu && { kind: menu.kind, items: menu.items, i: menu.i }; },
    text: () => view && now(), lists: () => view && lists(), save,
  };
}
