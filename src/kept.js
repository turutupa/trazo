// Notes: what stays, in two screens. One plain file beside the days (DIARY/kept.md, read and written through /api/kept;
// src/lists.js has its form), closed unless called for. It lies on the left: beside the page when the window has the
// room, over it when not.
// 1. All lists: a row for each, and "New note" after them. No text cursor: a list is opened, made, renamed, moved or
//    deleted here, and a deletion can be undone.
// 2. One list: its lines, in the days' own editor. Its name at the top is the way back (Escape, Ctrl+H, a click, or k from the
//    first line and Enter).
// Ctrl+K (or the word "Notes" at the foot) opens and closes it; Ctrl+H goes to it from the day and Ctrl+L back. "Keep this"
// (Ctrl+Shift+K in vim, the slash menu, or the ⋯ of a table or a photo) keeps the words selected, or the line the cursor
// is on, in a list, with a plain link back to the day.
// Nothing of it is built until it is first opened or something is kept.
import { EditorState, StateField, RangeSetBuilder, Transaction } from "@codemirror/state";
import { EditorView, Decoration, WidgetType } from "@codemirror/view";
import { Vim, getCM } from "@replit/codemirror-vim";
import { deleteCharBackward } from "@codemirror/commands";
import { openAtCaret } from "./blocks.js";
// (In the code, and in the file's first comments, a note is a "list": they were called Lists until 2026-12-29.)
import { parse, compose, renew, merge, apart, pair, looseText, isName, fenced, tidied, together, EMPTY } from "./lists.js";        // (two windows: each save names the page it was based on)
import { saver, UNSAVED } from "./saver.js";
import { changed, convert, mdLine, mdOf, mdSlice, openMd, setMd, toMode as otherForm } from "./styles.js";

const LINK = /\[([^\]]+)\]\((\d{4}-\d\d-\d\d)\.md\)/;
const OLD = "diary.keptUnsaved";         // where a version before the saver put its words aside (see adopt)
const LOOSE = "Not in a note";           // the row of what stands in no list
const POINT = /^\s*(?:[-*+] (?:\[[ xX]\] ?)?|\d{1,3}[.)] |> )/;       // a point's mark
const short = (iso, now) => new Date(iso + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(iso.slice(0, 4) !== now.slice(0, 4) ? { year: "numeric" } : {}) });
const long = (iso) => new Date(iso + "T12:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
// A line of a day as words to keep: without its markup (list, task, quote, callout, note or heading marks), a table row as
// its cells, a photo as its caption; an entry's time and a lone pause are no words.
const plain = (t) => /^\|[\s:|-]+$/.test(t) || /^@ ?\d{1,2}:\d{2}\s*$/.test(t) || /^-{3,}\s*$/.test(t) ? ""
  : t.startsWith("|") ? t.replace(/^\||\|$/g, "").split("|").map((s) => s.trim()).join(", ")
  : (t.match(/^!\[(.*)\]\(.*\)$/)?.[1] ?? t.replace(/^\s*(- \[[ xX]\] |[-*+] |\d{1,3}[.)] |> \[!\w+\] ?|> |~ |#{1,3} )/, "")).trim();
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const titleOf = (b) => (b.loose ? LOOSE : b.name);
// how many things a list holds: its lines with words, without the small headings among them
const countOf = (b) => b.text.split("\n").filter((t) => !/^#{1,3} /.test(t) && plain(t)).length;
const clip = (t, n = 28) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
const remote = { annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)] };

// host: what the page gives it (src/app.js): extensions() (the days' own editor, for a list's view), keysMode(),
// day() ({ view, date } of the day being written, or null), go(date), say(text), toast(text, { label, run }), showMode(view),
// mode(name) (vim's word at the foot, where no editor has the cursor), up(view, pos) (the place one row up on the screen,
// or null), focusDay(), left() (where the page begins), size() (the text's size), today(), reduced(), blocked() (Settings or
// the tag page is open: no keys of Notes), typed(update) (a key's sound, and the writing a scene in motion hears).
export function kept(host) {
  const D = document.documentElement.dataset, style = () => D.style || "modern";
  const box = el("aside", "kp-sheet"), pop = el("div", "kp-pop"), live = el("div", "kp-live"), word = el("button", "kp-word", "Notes");
  box.innerHTML = `<div class="kp-back"></div><div class="kp-scroll"><div class="kp-all" role="listbox" tabindex="-1" aria-label="All notes"></div>
    <div class="kp-one"><button class="kp-hint" type="button" tabindex="-1"></button><div class="kp-ed"></div></div></div>
    <button class="kp-head" type="button" tabindex="-1"><b><i class="kp-mark"></i><span></span></b></button><button class="kp-x" type="button" tabindex="-1" aria-label="Close the notes"></button>`;
  box.setAttribute("aria-label", "Notes"); box.inert = true;
  pop.setAttribute("role", "listbox"); live.setAttribute("aria-live", "polite");
  word.type = "button"; word.setAttribute("aria-expanded", "false");          // (its aria-keyshortcuts: see rekey)
  document.body.append(box, pop, live); document.querySelector("#mode").after(word);
  const scroller = box.querySelector(".kp-scroll"), all = box.querySelector(".kp-all"), one = box.querySelector(".kp-one"), hint = box.querySelector(".kp-hint");
  const head = box.querySelector(".kp-head"), name = head.querySelector("span"), shut = box.querySelector(".kp-x");
  let view = null, loading = null, open = false, beside = false, menu = null;
  // The page: { loose, lists } (src/lists.js), each list one object for as long as it is there, with `state`, its editor's
  // state while another is shown (so its undo goes on where it was)
  let book = null;
  let screen = "all";          // "all" | "one"
  let cur = null;              // the list whose lines the editor has
  let sel = null;              // on the first screen: the row one is on (null: "New note")
  let last = null;             // the list last opened or kept in
  let edit = null;             // a name being written: { list: null for a new one, input, keep: what goes into the new list }
  let touched = false;         // written in since it was opened
  let stay = false;            // left for the day with Ctrl+L: the next opening goes on where it was
  const past = [];             // what u takes back on the first screen (see did)

  // In Upland what is scrolled up fades out under the name (kept.css): how far, as it is scrolled; and what one is on is kept
  // clear of it
  const FADE = 26, soft = () => (style() === "upland" ? FADE + 14 : 0);
  scroller.addEventListener("scroll", () => scroller.style.setProperty("--kp-up", Math.min(FADE, Math.max(0, scroller.scrollTop)) + "px"), { passive: true });
  // an open list's name that is too long for one line has two
  const fit = () => { box.classList.remove("two"); if (open && screen === "one") box.classList.toggle("two", name.scrollWidth > name.clientWidth + 1); };

  // ---- one list: the diary's own editor, and the days at the ends of its lines
  class Back extends WidgetType {
    constructor(t, iso) { super(); this.t = t; this.iso = iso; }
    eq(o) { return o.t === this.t && o.iso === this.iso; }
    ignoreEvent() { return true; }
    toDOM() { const b = el("button", "kp-from", this.t); b.type = "button"; b.tabIndex = -1; b.setAttribute("aria-label", "Go to " + long(this.iso)); b.onmousedown = (e) => e.preventDefault(); b.onclick = () => toDay(this.iso); return b; }
  }
  // " — who said it" is quieter than the words, and a kept line's day is a small link at its end
  const marks = (state) => {
    const b = new RangeSetBuilder();
    for (let n = 1; n <= state.doc.lines; n++) {
      const L = state.doc.line(n), m = L.text.match(LINK), s = L.text.indexOf(" — ");
      if (s > 0 && (!m || s < m.index)) { b.add(L.from + s, m ? L.from + m.index : L.to, Decoration.mark({ class: "kp-src" })); b.add(L.from + s + 1, L.from + s + L.text.slice(s).match(/^ — \S*/)[0].length, Decoration.mark({ class: "kp-nb" })); }
      if (m && L.text[m.index - 1] === " ") b.add(L.from + m.index - 1, L.from + m.index, Decoration.mark({ class: "kp-gap" }));
      if (m) b.add(L.from + m.index, L.from + m.index + m[0].length, Decoration.replace({ widget: new Back(m[1], m[2]) }));
    }
    return b.finish();
  };
  // (given as a function, so the days' links never split the editor's visible ranges: the day's own decorations walk
  // those line by line, and a line cut in two would be walked twice)
  const days = StateField.define({ create: marks, update: (v, tr) => (tr.docChanged ? marks(tr.state) : v), provide: (f) => EditorView.decorations.from(f, (d) => () => d) });
  // "# " is how the file says that a list starts: written (or pasted) inside one it becomes a small heading, "## ", so
  // that only "New note" makes a list. In a block of code it stays what it is; where such a block is opened up (its last
  // line deleted), what was code in it is a line like any other. One "#" of a small heading's two taken away: the
  // heading's mark goes, the words stay (put back, the "#" could never be deleted)
  const noName = EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.annotation(Transaction.remote)) return tr;
    const text = tr.newDoc.toString(), now = new Set(), less = new Set(), at = [];
    if (!/^# /m.test(text)) return tr;
    tr.changes.iterChanges((a, b, from, to, put) => {
      const L = tr.startState.doc.lineAt(a);
      if (!put.length && b - a === 1 && b <= L.to && a <= L.from + 1 && L.text.startsWith("## ")) less.add(tr.newDoc.lineAt(from).from);
      for (let p = from; p <= to;) { const N = tr.newDoc.lineAt(p); now.add(N.from); p = N.to + 1; }
    });
    const lines = text.split("\n"), code = fenced(lines);
    let p = 0;
    lines.forEach((l, i) => {
      if (!code[i] && (isName(l) || (l.startsWith("# ") && now.has(p)))) at.push(less.has(p) ? { from: p, to: p + l.match(/^# +/)[0].length } : { from: p, insert: "#" });
      p += l.length + 1;
    });
    return at.length ? [tr, { changes: at, sequential: true }] : tr;
  });
  const extensions = [
    host.extensions(), days, noName,
    // the cursor's line keeps clear of the list's name at the top and of the fade at the foot
    // (and further, where the page follows the cursor sooner: Settings → Text)
    EditorView.scrollMargins.of((v) => {
      const top = scroller.offsetTop ? 0 : head.offsetTop + head.offsetHeight - 6 + soft(), more = Math.max(0, Math.min(host.followRoom(scroller.clientHeight - top - 26, v.defaultLineHeight), (scroller.clientHeight - top - 26 - v.defaultLineHeight) / 2));
      return { top: top + more, bottom: 26 + more };
    }),
    EditorView.contentAttributes.of(() => ({ "aria-label": cur ? titleOf(cur) : "Notes" })),
    EditorView.updateListener.of((u) => {
      if (u.focusChanged && u.view.hasFocus) host.showMode(u.view);
      if (!changed(u) || !cur) return;
      cur.text = mdOf(u.view.state);       // (as it is now: marks that turned into a style did so within this update)
      hints();
      if (!u.transactions.some((tr) => tr.annotation(Transaction.remote))) {
        touched = true;
        if (cur !== book.lists.at(-1)) apart(cur);         // (the next list's name stays clear of the last line)
        host.typed(u);
      }
      sv.touch();
    }),
  ];
  const made = (md) => { const { doc, styles } = openMd(md); return EditorState.create({ doc, extensions: [styles, extensions] }); };
  // Reads the page once, at the first opening (or the first line kept). Also brings in what a window that closed had not
  // saved (flush), joined with what is on disk now.
  function need() {
    // (another diary served at this address since the days were read: its lists are not this page's, and nothing of
    // this page may be written into them)
    const mine = (r) => (host.diary?.() && r.diary !== host.diary() ? Promise.reject() : r);
    return loading ||= fetch("/api/kept").then((r) => (r.ok ? r.json() : Promise.reject())).then(mine).then((r) => {
      diary = r.diary || "";
      // (what was put aside in another diary served at this address stays where it is, for that diary)
      adopt(r.text);
      book = parse(sv.open(r.text, r.version));
      extensions[0] = host.extensions();               // (as they are now: the key mode may have changed since the page opened)
      view = new EditorView({ parent: box.querySelector(".kp-ed"), state: made("") });
      rekey([]);
      sel = rows()[0] || null;
      sv.begin();
      return view;
    }, () => { loading = null; host.toast("The notes could not be read"); return null; });
  }
  const vim = () => getCM(view)?.state.vim;
  const normal = () => { if (vim()?.insertMode || vim()?.visualMode) Vim.handleKey(getCM(view), "<Esc>", "user"); };
  const insert = () => { if (vim() && !vim().insertMode) Vim.handleKey(getCM(view), "i", "mapping"); };
  const tick = (pos) => { const L = view.state.doc.lineAt(pos), m = L.text.match(/^(\s*)- \[([ xX])\]/); if (m) view.dispatch({ changes: { from: L.from + m[1].length + 3, to: L.from + m[1].length + 4, insert: m[2] === " " ? "x" : " " }, userEvent: "input" }); return !!m; };

  // ---- saving, as safely as a day: a moment after the writing stops, at once when the window is left, again after a failure
  // All of it is the saver's (src/saver.js, where the rules are): here is only how Notes is written, read and shown.
  const now = () => compose(book);
  let diary = "";         // which diary the server serves (the storage belongs to the address, and another may be served there)
  // A write sent as the window is left must be allowed to outlive it (keepalive), but the browser takes no more than 64 KiB
  // of such: a longer page is left to the copy put aside, and read in at the next opening
  async function put(text, { seq, base, leaving }) {
    const body = JSON.stringify({ text, base, seq, ...(diary ? { diary } : {}) });
    const r = await fetch("/api/kept", { method: "PUT", body, keepalive: leaving && new Blob([body]).size < 60000 });
    const j = await r.json().catch(() => null);
    if (r.ok && typeof j?.version === "string") return { ok: true, version: j.version };
    if (r.status === 409 && j && "overtaken" in j) return { overtaken: j.overtaken };
    if (r.status === 409 && typeof j?.text === "string") return { conflict: { text: j.text, version: j.version } };
    // (only the server's own refusal, 4xx with its reason, says that nothing was written: an answer that is not its own
    // says nothing of the file)
    return { refused: true, unwritten: r.status >= 400 && r.status < 500 && typeof j?.error === "string" };
  }
  const sv = saver({
    ...host.saving(), name: "kept", text: now, put, merge, diary: () => diary,
    // (another diary served at this address meanwhile is not this page's file)
    get: () => fetch("/api/kept").then((r) => r.json()).then((r) => (diary && r.diary !== diary ? Promise.reject() : r)),
    show: (to) => replace(to),        // (what another window or hand wrote, joined with what is written here)
    // (the words are put aside at once, not only when the window is left: a window that dies now still leaves them)
    on: (what, { aside }) => { if (what === "failed") host.say(aside ? "Notes not saved, will retry" : "Notes not saved, will retry; no copy could be put aside"); },
  });
  const save = () => (book ? sv.save() : undefined);
  // Copies put aside by a version before the saver (under OLD: { id, text, base, sent, diary }): this diary's are handed
  // to it in its own form, the others stay where they are. `file`: the page as it is on disk now, taken as the base of
  // one that names none.
  function adopt(file) {
    try {
      const l = JSON.parse(localStorage.getItem(OLD)), old = (Array.isArray(l) ? l : l ? [l] : []).filter((x) => x && typeof x.text === "string");
      const mine = old.filter((x) => !x.diary || !diary || x.diary === diary), rest = old.filter((x) => !mine.includes(x));
      if (!mine.length) return;
      const there = JSON.parse(localStorage.getItem(UNSAVED) || "[]");
      localStorage.setItem(UNSAVED, JSON.stringify((Array.isArray(there) ? there : []).concat(mine.map((x) => (
        { id: "old-" + x.id, name: "kept", diary: x.diary || diary, shown: x.text, confirmed: typeof x.base === "string" ? x.base : file, sent: typeof x.sent === "string" ? [x.sent] : [] })))));
      if (rest.length) localStorage.setItem(OLD, JSON.stringify(rest)); else localStorage.removeItem(OLD);
    } catch { /* left where they are */ }
  }
  // The lines of one list become `to`: in the editor when it has them (the cursor stays on its words), else in the list,
  // whose own undo goes on
  function write(b, to, spec = remote) {
    const from = b.text;
    if (from === to) return;
    if (b === cur) return void setMd(view, to, spec);
    b.text = to;
    if (b.state && mdOf(b.state) === from) setMd({ get state() { return b.state; }, dispatch: (change) => { b.state = b.state.update(change).state; } }, to, spec); else b.state = null;
    if (b !== book.lists.at(-1) && spec !== remote) apart(b);
    sv.touch();
  }
  // the page as another window or hand made it: every list that is still there stays the one it was
  function replace(to) {
    if (now() === to) return;
    for (const [b, text] of renew(book, to)) write(b, text);
    const there = new Set(rows()), was = cur;
    if (edit?.list && !there.has(edit.list)) edit = null;
    if (sel && !there.has(sel)) sel = rows()[0] || null;
    if (cur && !cur.loose && !there.has(cur)) {        // (deleted elsewhere, with nothing written in it here since)
      unload();
      if (screen === "one") { const here = inside(); screen = "all"; if (open) host.toast(`${clip(titleOf(was))} was deleted in another window`); draw("back"); if (open && here) focus(); return; }
    }
    draw();
  }
  // The window is left, hidden or closed: what is not saved goes at once (keepalive lets it finish after a close), and is
  // put aside too, in case it is refused while nobody is left: the next opening of Notes brings it in.
  const flush = () => { if (book) sv.leave(); };
  // back in this window: what another window saved meanwhile is read in, when nothing here waits to be saved
  const fresh = () => { if (book) sv.refresh(); };
  addEventListener("blur", flush);
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); else fresh(); });
  addEventListener("focus", fresh);

  // ---- the first screen: the lists in their order, then what is in no list, while there is some
  const rows = () => (book ? [...book.lists, ...(book.loose.text.trim() ? [book.loose] : [])] : []);
  const at = () => { const R = rows(), i = R.indexOf(sel); return i < 0 ? R.length : i; };
  function draw(way) {
    if (!book) return;
    const single = screen === "one";
    box.dataset.at = screen;
    name.textContent = single ? titleOf(cur) : "Notes";
    head.setAttribute("aria-label", single ? `${titleOf(cur)}: back to all notes` : "Notes"); head.setAttribute("aria-disabled", String(!single));
    fit();
    if (!single) table();
    hints();
    const body = single ? one : all;
    all.classList.remove("in", "out"); one.classList.remove("in", "out");
    if (way && open && !host.reduced()) { void body.offsetWidth; body.classList.add(way === "back" ? "out" : "in"); }
  }
  function table() {
    const R = rows(), i = at(), caret = edit && document.activeElement === edit.input && [edit.input.selectionStart, edit.input.selectionEnd];
    all.textContent = "";
    if (!R.length && !edit) all.append(el("p", "kp-for", "For what stays: films, quotes, things to get."));
    [...R, null].forEach((b, k) => {
      const r = el("div", b ? "kp-row" : "kp-row kp-new");
      r.setAttribute("role", "option"); r.id = "kp-row-" + k; r.dataset.i = k; r.setAttribute("aria-selected", String(k === i));
      if (edit && edit.list === b) { r.classList.add("edit"); r.append(edit.input); } else {
        r.append(el("span", "t", b ? titleOf(b) : "New note"));
        if (b) {
          const more = el("button", "more", "…"), n = countOf(b);
          more.type = "button"; more.tabIndex = -1; more.setAttribute("aria-label", "Rename or delete");
          r.append(more, el("span", "n", n || ""));
        }
      }
      all.append(r);
    });
    all.setAttribute("aria-activedescendant", "kp-row-" + i);
    if (caret) { edit.input.focus({ preventScroll: true }); edit.input.setSelectionRange(...caret); }
    // the row one is on in sight, clear of the name at the top and the fade at the foot
    const r = all.children[i + (all.firstChild?.classList.contains("kp-for") ? 1 : 0)], s = scroller.getBoundingClientRect(), q = r?.getBoundingClientRect(), top = s.top + parseFloat(getComputedStyle(scroller).paddingTop) + soft();
    if (open && q) scroller.scrollTop += q.top < top ? q.top - top : q.bottom > s.bottom - 44 ? q.bottom - s.bottom + 44 : 0;
  }
  // an empty list says how a point is added
  function hints() {
    const none = screen === "one" && !!cur && !view.state.doc.length;
    one.classList.toggle("empty", none);
    if (none) hint.textContent = `Empty. Press ${host.keysMode() === "vim" ? "o" : "Enter"}, or click here, to add a point.`;
  }
  const pick = (b) => { sel = b; draw(); };
  const step = (by) => { const R = rows(); pick(R[Math.max(0, Math.min(R.length, at() + by))] ?? null); };
  // where the focus belongs: a name being written, the rows, or the list's lines
  const focus = () => (edit ? edit.input : screen === "one" ? view : all).focus(edit || screen === "all" ? { preventScroll: true } : undefined);
  all.onfocus = () => host.mode("normal"); head.onfocus = () => host.mode("normal");

  // ---- from one screen to the other
  const start = (state) => { const L = state.doc.line(1); return L.from + (L.text.match(POINT)?.[0].length || 0); };
  function unload() { if (cur) { normal(); cur.state = view.state; cur = null; } }
  function load(b) {
    if (cur === b) return;
    unload(); cur = b;
    view.setState(b.state && mdOf(b.state) === b.text ? b.state : made(b.text));
    watch();
  }
  // (writing: a new list opens with its first point begun)
  function enter(b, writing = false, way = "in") {
    close(); load(b);
    sel = last = b; screen = "one"; touched = false;
    draw(way);
    if (open) { view.measure(); scroller.scrollTop = 0; view.focus(); }
    if (writing) { insert(); view.dispatch({ selection: { anchor: view.state.doc.length } }); } else view.dispatch({ selection: { anchor: start(view.state) } });
    live.textContent = titleOf(b);
  }
  // A list that is left has no points with nothing in them, and no blank lines at its end, where it was written in; what
  // is in no list, emptied, is gone. Words are never taken
  function tidy() {
    normal();
    if (!cur || !touched) return;
    touched = false;
    const L = tidied(cur.text).split("\n");
    while (L.length > 1 && !L.at(-1).trim()) L.pop();
    write(cur, L.join("\n").trim() ? L.join("\n") : "", { annotations: Transaction.addToHistory.of(false) });
    touched = false;
    if (cur.loose && !cur.text.trim()) { const was = cur; unload(); if (book.loose === was) book.loose = looseText(); sv.touch(); }
  }
  function leave() {
    if (screen !== "one") return;
    const was = cur;
    tidy(); screen = "all"; sel = rows().includes(was) ? was : rows()[0] || null;
    draw("back"); if (open) focus();
  }

  // ---- the lists themselves: made, renamed, moved, deleted. Each can be undone on the first screen (u, or "Undo"), one
  // by one, and only what was done here is: what another window did meanwhile stays
  const lastOne = () => book.lists.at(-1);
  // What was done: run(order) takes it back, true when it did something; order: the lists as they stood before
  function did(run, order = null) { const e = { run, order: order && [...order] }; past.push(e); return e; }
  // (a list brought back into another that had come in its place is that one from then on)
  const real = (b) => { while (b.now) b = b.now; return b; }, has = (b) => book.lists.includes(real(b));
  // the nearest list before b in `order` that is in `there` too (null: b is the first)
  const before = (b, order, there) => { const O = order.map(real); return O.slice(0, Math.max(0, O.indexOf(b))).reverse().find((x) => x !== b && there.includes(x)) || null; };
  // b into its place after `prev` (null: first)
  function putAt(b, prev) {
    const L = book.lists, was = lastOne(), k = L.indexOf(b);
    if (k >= 0) L.splice(k, 1);
    const n = L.indexOf(prev) + 1;
    L.splice(n, 0, b);
    for (const x of [book.loose, was, b, L[n - 1]]) if (x && x !== lastOne() && (!x.loose || x.text.trim())) apart(x);
    sv.touch();
  }
  function make(called, text = "- ") {
    const b = { name: called, head: "# " + called, text, tail: "" }, was = lastOne();
    if (!book.loose.text.trim()) { if (cur === book.loose) unload(); book.loose = looseText(); }
    putAt(b, was || null);
    did(() => has(b) && !real(b).text.split("\n").some((t) => t.trim() && !EMPTY.test(t)) && (takeOut(real(b)), true));
    return b;
  }
  function takeOut(b) {
    if (cur === b) unload();
    if (b.loose) book.loose = looseText(); else book.lists.splice(book.lists.indexOf(b), 1);
    sv.touch();
  }
  function remove(b) {
    if (!b) return;
    const i = at(), order = [...book.lists], called = titleOf(b);
    takeOut(b);
    const e = did((was) => { bring(b, was); return true; }, order);
    const R = rows(); sel = R[Math.min(i, R.length - 1)] || null;
    draw(); live.textContent = `Deleted ${called}`;
    const short = clip(called);
    host.toast(`Deleted ${short}${/[….!?]$/.test(short) ? "" : "."}`, { label: "Undo", run: () => restore(e, b) });
  }
  // "Undo" in that message: this very deletion, whatever was done since and whichever screen is shown. What was done after
  // it can still be taken back, each as if the list had been there all along
  function restore(e, b) {
    const k = past.indexOf(e);
    if (k < 0) return;                      // (u was quicker)
    past.splice(k, 1); e.run(e.order);
    if (!b.loose) for (const x of past.slice(k)) if (x.order) { const O = x.order.map(real), l = real(b); if (!O.includes(l)) O.splice(O.indexOf(before(l, e.order, O)) + 1, 0, l); x.order = O; }
    if (edit) sel = edit.list;
    draw(); host.toast("Undone");
    if (open && screen === "all" && !focusedDay()) focus();
  }
  // A list (or what is in no list) deleted, back at its place. Another window may have kept it by writing in it (it came
  // back by itself then), or one of its name was made since: that one stays where it is, with the lines it lacks
  function bring(b, order) {
    let to = b;
    if (b.loose) { if (book.loose.text.trim() || cur === book.loose) to = book.loose; else book.loose = b; }
    else {
      const O = order.map(real), called = b.name.toLowerCase();
      to = book.lists.find((l) => l.name.toLowerCase() === called) || (b.text.trim() && pair([b], book.lists.filter((l) => !O.includes(l))).keys().next().value) || b;
      if (to === b) putAt(b, before(b, order, book.lists));
    }
    if (to !== b) { write(to, together(b.text, to.text)); b.now = to; }
    if (to !== lastOne() && (!to.loose || book.lists.length)) apart(to);
    sv.touch(); sel = to;
  }
  function move(b, by) {
    const L = book.lists, k = L.indexOf(b), to = k + by;
    if (!by || k < 0 || to < 0 || to >= L.length) return;
    const order = [...L];
    putAt(b, L.filter((x) => x !== b)[to - 1] || null);
    moved(b, order);
    pick(b); live.textContent = `${b.name}, ${to + 1} of ${book.lists.length}`;
  }
  const moved = (b, order) => did((was) => has(b) && (putAt(real(b), before(real(b), was, book.lists)), sel = real(b), true), order);
  function undo() {
    if (screen !== "all") return;
    for (let e; (e = past.pop());) if (e.run(e.order)) { host.toast("Undone"); if (sel && !rows().includes(sel)) sel = rows()[0] || null; return draw(); }
    host.toast("Nothing to undo");
  }

  // ---- a name: written in its row
  function ask(list, keep = null) {
    settle(); close();
    const input = el("input"); input.type = "text"; input.value = list && !list.loose ? list.name : ""; input.placeholder = "Name this note"; input.autocomplete = "off"; input.spellcheck = false;
    input.setAttribute("aria-label", "Name this note");
    input.onfocus = () => host.mode("insert");
    input.onkeydown = (e) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); };       // (its letters are for nobody else)
    edit = { list, input, keep }; sel = list;
    draw(); input.focus({ preventScroll: true }); input.select();
  }
  // Enter (ok) or Escape. False when the name is another list's: it goes on being written. quiet: a click elsewhere, where
  // a new list is made and not gone into
  function finish(ok, quiet = false) {
    const e = edit;
    if (!e) return true;
    const t = e.input.value.replace(/\s+/g, " ").trim(), twin = ok && t && book.lists.find((l) => l !== e.list && l.name.toLowerCase() === t.toLowerCase());
    if (twin) { host.toast(`You already have a note called ${twin.name}`); live.textContent = `You already have a note called ${twin.name}`; return false; }
    edit = null;
    if (ok && t && !e.list) {
      const b = make(t, e.keep || quiet ? "" : undefined);
      if (e.keep) { sel = last = b; add(b, e.keep.text, e.keep.iso); draw(); host.say("Kept in " + t); e.keep.then?.(); return home(e), true; }
      if (quiet) { sel = b; draw(); return true; }
      enter(b, true);
      return true;
    }
    if (ok && t && e.list.loose) {                 // (what was in no list is one now, the last)
      const b = e.list, prev = lastOne() || null;
      if (cur === b) unload();
      book.loose = looseText(); delete b.loose; b.name = t; b.head = "# " + t; putAt(b, prev);
      did(() => { const x = real(b); if (!has(x)) return false; takeOut(x); x.loose = true; delete x.name; delete x.head; bring(x); return true; });
    } else if (ok && t && t !== e.list.name) {
      const b = e.list, was = [b.name, b.head];
      b.name = t; b.head = "# " + t; sv.touch();
      did(() => { const x = real(b); if (!has(x)) return false; [x.name, x.head] = was; sel = x; sv.touch(); return true; });
    }
    if (!e.list && !(ok && t)) sel = rows().at(-1) || null;
    draw();
    if (e.keep) home(e); else if (!quiet && open) focus();
    return true;
  }
  // (a name left half written, the lists closed or another thing done: taken if it can be, let go if not)
  const settle = () => { if (edit && !finish(true, true)) finish(false, true); };
  // a line kept in a new list: back to the day it came from, and the lists closed again if they were
  function home(e) { if (e.keep.shut) set(false, true); else host.focusDay(); }

  // ---- the first screen with the mouse: a click opens, a press and a move sorts, "…" and the right button have the rest
  const rowAt = (y) => [...all.querySelectorAll(".kp-row")].find((r) => y < r.getBoundingClientRect().bottom);
  let drag = null, dragged = false;
  all.onmousedown = (e) => { if (e.target !== edit?.input) { e.preventDefault(); if (!edit) all.focus({ preventScroll: true }); } };
  all.addEventListener("pointerdown", (e) => {
    const r = e.target.closest(".kp-row"), b = r && rows()[+r.dataset.i];
    if (!e.button && b && !b.loose && !edit && e.pointerType !== "touch" && !e.target.closest(".more")) drag = { b, y: e.clientY, id: e.pointerId, from: book.lists.indexOf(b), order: [...book.lists], on: false };
  });
  addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.on) {
      if (Math.abs(e.clientY - d.y) < 6) return;
      d.on = true; close(); box.classList.add("sorting");
    }
    const s = scroller.getBoundingClientRect(), k = Math.min(+(rowAt(e.clientY)?.dataset.i ?? rows().length), book.lists.length - 1);
    if (e.clientY < s.top + 60) scroller.scrollTop -= 8; else if (e.clientY > s.bottom - 60) scroller.scrollTop += 8;
    if (book.lists.indexOf(d.b) !== k) { putAt(d.b, book.lists.filter((x) => x !== d.b)[k - 1] || null); }
    if (sel !== d.b || +all.querySelector(".drag")?.dataset.i !== k) { sel = d.b; draw(); all.querySelector(`[data-i="${k}"]`).classList.add("drag"); }
  });
  const drop = () => {
    const d = drag; drag = null;
    if (!d?.on) return;
    dragged = true; setTimeout(() => { dragged = false; }); box.classList.remove("sorting");
    if (book.lists.indexOf(d.b) !== d.from) moved(d.b, d.order);
    draw();
  };
  addEventListener("pointerup", drop); addEventListener("pointercancel", drop);
  // (looked up where the pointer is: a name let go by this very press has drawn the rows again under it)
  all.onclick = (e) => {
    if (dragged || e.target === edit?.input) return;
    const n = document.elementFromPoint(e.clientX, e.clientY), r = (n?.closest(".kp-row") ? n : e.target).closest?.(".kp-row");
    if (!r || edit) return;
    const b = rows()[+r.dataset.i];
    if (!b) return ask(null);
    if (n?.closest(".more") || e.target.closest(".more")) return more(b);
    enter(b);
  };
  all.oncontextmenu = (e) => { const r = e.target.closest(".kp-row"), b = r && rows()[+r.dataset.i]; if (e.target === edit?.input) return; e.preventDefault(); if (b && !edit) more(b); };
  function more(b) {
    pick(b);
    const r = all.querySelector("[aria-selected=true] .more").getBoundingClientRect();
    choose("more", "", ["Rename", "Delete"], { left: r.right - 140, top: r.top, bottom: r.bottom }, (t, i) => (i ? remove(b) : ask(b)));
  }

  // ---- the second screen with the mouse: a click under the last line adds a point there
  function point() {
    const doc = view.state.doc, L = doc.line(doc.lines), none = !doc.length;
    view.focus();
    if (none || (L.text.trim() && !EMPTY.test(L.text) && POINT.test(L.text))) {
      const mark = none ? "- " : L.text.match(/^- \[[ xX]\] /) ? "- [ ] " : /^\s*> /.test(L.text) ? "> " : /^\d/.test(L.text) ? parseInt(L.text) + 1 + L.text.match(/^\d+([.)])/)[1] + " " : "- ";
      insert(); view.dispatch({ changes: { from: doc.length, insert: (none ? "" : "\n") + mark }, selection: { anchor: doc.length + (none ? 0 : 1) + mark.length }, scrollIntoView: true, userEvent: "input" });
    } else view.dispatch({ selection: { anchor: doc.length }, scrollIntoView: true });
  }
  hint.onmousedown = (e) => e.preventDefault();
  hint.onclick = point;
  // (on the list itself: the click on a row that opened it ends here too, and is no click under its last line)
  one.addEventListener("mousedown", (e) => { if (!e.target.closest(".cm-content, .kp-hint")) e.preventDefault(); });
  one.addEventListener("click", (e) => { if (!e.target.closest(".cm-content, .kp-hint") && e.clientY > view.contentDOM.getBoundingClientRect().bottom) point(); });

  // ---- where it lies: in the room beside the page if there is any, else over it. The page is never touched
  const EDGE = { terminal: 40, modern: 22, almanac: 26, upland: 0, loom: 22 };
  function place() {
    if (!open) return;
    const s = document.documentElement.style, st = style(), e = EDGE[st] ?? 40, room = host.left() - e - (st === "terminal" ? 14 : 22);
    beside = room >= 236; D.kp = beside ? "beside" : "over";
    const fs = Math.max(14, Math.round(host.size() * 0.9));        // (a tenth smaller than the days, never under 14 px)
    s.setProperty("--kp-fs", fs + "px"); s.setProperty("--kp-L", Math.round(fs * 1.64) + "px"); s.setProperty("--kp-x", e + "px");
    s.setProperty("--kp-w", Math.round(beside ? Math.min(room, 420) : Math.min(innerWidth - e - 150, 452)) + "px");
    fit(); view?.requestMeasure();
  }
  addEventListener("resize", () => { if (open) { close(); place(); } });
  // a style, a tone or a text size chosen while it is open
  new MutationObserver(() => { if (open) place(); }).observe(document.documentElement, { attributeFilter: ["data-style", "data-tone"] });
  document.querySelector("#settings")?.addEventListener("close", () => place());

  // ---- open and close
  let ending = 0, restY = 0, typedEarly = null;
  // where: true goes on where it was left with Ctrl+L; else the first screen, on the list last used
  async function show(on, focused = true, where = false) {
    if (on && !book) {
      if (typedEarly) return;
      const early = typedEarly = [];   // keys pressed while the page is read the first time are played after
      if (focused) document.activeElement?.blur?.();
      await need();
      if (typedEarly !== early) return;            // (given up meanwhile: see giveUp)
      typedEarly = null;
      // (it could not be read: what he typed meanwhile was meant for the lists, and is let go. Played into the day it could
      // do there what it never meant to: vim's dd would take away a line of the day)
      if (!book) return host.focusDay();
      if (!open) set(true, focused);
      replay(early);
      return;
    }
    set(on, focused, false, where);
  }
  // A way back to the day while the page is read the first time (Ctrl+L, Ctrl+K again, a click in the day): the opening
  // is given up. Nothing typed for it is played, it does not open when the page comes, and the day has the focus at once
  function giveUp() { typedEarly = null; host.focusDay(); }
  // (keep: Ctrl+L going back to the day, which may be done in the middle of writing and come back to with Ctrl+H, as a day
  // is. Closed any other way, a list is left tidy and in vim's normal mode, and the next opening shows all lists)
  function set(on, focused, keep = false, where = false) {
    if (!on) { close(); settle(); }
    if (on && !(where && stay) && (!open || !where)) {
      if (screen === "one") { tidy(); screen = "all"; restY = 0; }
      if (!edit) { const R = rows(); sel = R.includes(last) ? last : R[0] || null; }
    }
    if (on !== open) {
      if (!on) { restY = scroller.scrollTop; stay = keep; if (!keep && screen === "one") tidy(); }
      open = on; box.inert = !on; word.setAttribute("aria-expanded", String(on)); clearTimeout(ending); box.classList.remove("leave"); box.classList.toggle("on", on);
      if (on) { place(); view.measure(); scroller.scrollTop = restY; }
      else if (host.reduced()) delete D.kp;
      else { box.classList.add("leave"); ending = setTimeout(() => { box.classList.remove("leave"); if (!open) delete D.kp; }, 340); }
    }
    if (on) { draw(); if (focused) focus(); }
    if (!on && focused) host.focusDay();
  }
  // Keys typed before there was anything to type into: they go where they would have. On the first screen only those that
  // go somewhere: at the first that would change something (words written blind) the rest is let go
  function replay(keys) {
    for (const k of keys) {
      if (edit) {
        if (k === "Enter" || k === "Escape") finish(k === "Enter"); else edit.input.value = k === "Backspace" ? edit.input.value.slice(0, -1) : edit.input.value + k;
      } else if (screen === "all") {
        if (!/^([jklogG]|Enter|Escape)$/.test(k)) return;
        rowKeys({ key: k });
        if (!open) return;
      } else {
        const cm = getCM(view), v = cm?.state.vim;
        if (v && !v.insertMode) Vim.handleKey(cm, k === "Escape" ? "<Esc>" : k === "Enter" ? "<CR>" : k, "user");
        else if (k === "Escape") { if (v) Vim.handleKey(cm, "<Esc>", "user"); }
        else if (k === "Backspace") deleteCharBackward(view);
        else { view.dispatch(view.state.replaceSelection(k === "Enter" ? "\n" : k), { userEvent: "input.type" }); convert(view); }
      }
    }
  }
  const inside = () => box.contains(document.activeElement), focusedDay = () => !!document.activeElement?.closest?.("#days");
  const toggle = () => (open && (inside() || !focusedDay()) ? show(false) : show(true));
  // (over the page, it closes for the day: the day it lay over has the focus while the other is fetched, as when it is
  // closed any other way, so that what is typed meanwhile has somewhere to go)
  function toDay(iso) { if (!beside) show(false); host.go(iso); }
  word.onmousedown = head.onmousedown = shut.onmousedown = (e) => e.preventDefault();
  word.onclick = () => show(!open);
  shut.onclick = () => show(false);
  head.onclick = () => leave();
  // What a word or a mark does, and its key, a moment after the pointer rests on it (as a link's address does)
  let tip = null, tipTimer = 0;
  const untip = () => { clearTimeout(tipTimer); tip?.remove(); tip = null; };
  function tipped(on, says, key) {
    on.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      untip();
      if (!says()) return;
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
  const emacs = () => host.keysMode() === "emacs";
  tipped(word, () => (open ? "Close your notes" : "Open your notes"), () => (emacs() ? "" : "Ctrl+K"));
  tipped(shut, () => "Close", () => (screen === "all" ? "Esc" : emacs() ? "" : "Ctrl+K"));
  tipped(head, () => (screen === "one" ? "All notes" : ""), () => "Esc");
  for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, () => { if (tipTimer) untip(); }, { capture: true, passive: true });
  addEventListener("pointerdown", (e) => {
    if (menu && !pop.contains(e.target)) { close(); if (e.target.closest?.(".more")) return; }
    if (edit && !edit.input.contains(e.target)) settle();
    if (open && !beside && e.target.closest?.("#days")) show(false, false);
    if (typedEarly && e.target.closest?.("#days")) giveUp();
  }, true);
  addEventListener("wheel", (e) => { if (menu && !pop.contains(e.target)) close(); }, { capture: true, passive: true });
  // the wheel over the sheet moves the sheet, never the days under it
  box.addEventListener("wheel", (e) => {
    e.stopPropagation();
    const end = e.deltaY > 0 ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1 : scroller.scrollTop <= 0;
    if (end || !scroller.contains(e.target)) e.preventDefault();
  }, { passive: false });

  // ---- one small menu, for each choice there is: which list to keep in ("New note" after them, as the last row), and what
  // a row's "…" has
  function choose(kind, label, items, where, pick, i = 0) { menu = { kind, label, items, pick, i, where }; pop.scrollTop = 0; menuDraw(); }
  function menuDraw() {
    const { label, items, i, where } = menu;
    pop.setAttribute("aria-label", label || "Notes");
    pop.innerHTML = `${label ? "<p></p>" : ""}${items.map((t, k) => `<div role="option" aria-selected="${k === i}" data-i="${k}"></div>`).join("")}`;
    if (label) pop.firstChild.textContent = label;
    pop.querySelectorAll("[data-i]").forEach((n, k) => { n.textContent = items[k]; });
    if (menu.kind === "keep") pop.lastChild.classList.add("kp-new");
    pop.classList.add("on"); pop.classList.toggle("few", menu.kind === "more");
    // more lists than there is room for: the menu scrolls, with the row chosen in sight
    pop.style.maxHeight = "";
    const below = innerHeight - 84 - where.bottom - 8, above = where.top - 8 - 14, up = pop.offsetHeight > below && above > below;
    pop.style.maxHeight = Math.max(120, up ? above : below) + "px";
    const row = pop.querySelector("[aria-selected=true]"), foot = row.classList.contains("kp-new") ? 0 : pop.querySelector(".kp-new")?.offsetHeight || 0;
    pop.scrollTop = Math.max(row.offsetTop + row.offsetHeight + 6 + foot - pop.clientHeight, Math.min(pop.scrollTop, row.offsetTop - 6));
    pop.style.left = Math.round(Math.max(14, Math.min(where.left, innerWidth - pop.offsetWidth - 40))) + "px";
    pop.style.top = Math.round(up ? where.top - 8 - pop.offsetHeight : where.bottom + 8) + "px";
    live.textContent = `${label || "Notes"}: ${items[i]}, ${i + 1} of ${items.length}`;
  }
  const close = () => { if (!menu) return; menu = null; pop.classList.remove("on"); live.textContent = ""; };
  const take = (i = menu.i) => { const m = menu; close(); m.pick(m.items[i], i); };
  pop.onmousedown = (e) => e.preventDefault();
  pop.onclick = (e) => { const n = e.target.closest("[data-i]"); if (n) take(+n.dataset.i); };
  pop.onmousemove = (e) => { const n = e.target.closest("[data-i]"); if (n && menu && +n.dataset.i !== menu.i) { menu.i = +n.dataset.i; pop.querySelectorAll("[data-i]").forEach((x, k) => x.setAttribute("aria-selected", String(k === menu.i))); } };

  // ---- keep something: the words selected, or the line one stands on. The day is only read, never changed.
  // (from the slash menu, a line left with no words of its own keeps the line above it: what was just written)
  // (the words, their day and their place are read at once: the lists may come late, and by then the cursor gone on)
  async function keep(d = host.day(), above = false) {
    if (!d) return;
    const { view: v, date: iso } = d, s = v.state.selection.main, doc = v.state.doc, cm = getCM(v);
    const some = !s.empty && (cm?.state.vim?.visualMode || s.to - s.from > 1);
    let n = doc.lineAt(s.head).number, raw = some ? mdSlice(v.state, s.from, s.to) : mdLine(v.state, n);
    while (!some && above && !plain(raw) && n > 1) raw = mdLine(v.state, --n);
    const text = raw.split("\n").map(plain).filter(Boolean).join(" ").trim();
    const q = v.coordsAtPos(some ? s.from : doc.line(n).from) || v.dom.getBoundingClientRect(), z = v.coordsAtPos(some ? s.to : s.head) || q;
    if (!(await need())) return;
    into(text, iso, { left: q.left, top: q.top, bottom: z.bottom }, () => {
      if (cm?.state.vim?.visualMode) { Vim.handleKey(cm, "<Esc>", "user"); v.dispatch({ selection: { anchor: s.from } }); }
    });
  }
  // the words, and where on the screen they are: asks which list, in the lists' own order, the last used one chosen
  function into(text, iso, where, then) {
    if (!text) return host.say("Nothing on this line to keep");
    settle();
    const L = [...book.lists];
    choose("keep", "Keep in", [...L.map((l) => l.name), "New note"], where, (t, i) => {
      if (i === L.length) return named({ text, iso, then });
      const b = book.lists.includes(L[i]) ? L[i] : book.lists.find((l) => l.name === t);
      if (!b) return host.say("That note is gone");         // (deleted in another window meanwhile)
      add(b, text, iso); last = b; then?.(); if (open) draw(); host.say("Kept in " + t);
    }, Math.max(0, L.indexOf(last)));
  }
  // "New note" there: its name is asked for on the first screen
  function named(keep) {
    keep.shut = !open;
    if (!open) set(true, false); else if (screen === "one") { tidy(); screen = "all"; }
    ask(null, keep);
  }
  // "Keep this" in the ⋯ of a table (the row) or a photo (its caption): that line of the day, from beside the ⋯
  async function keepLine(line, iso, where) { if (await need()) into(plain(line), iso, where); }
  // at the end of the list, as its last point is written; a point begun with nothing in it is the one written in
  function add(b, text, iso) {
    const L = b.text.split("\n");
    while (L.length && !L.at(-1).trim()) L.pop();
    const end = L.at(-1) ?? "", said = `${text} [${short(iso, host.today())}](${iso}.md)`;
    if (EMPTY.test(end)) L[L.length - 1] = end.trimEnd() + " " + said;
    else L.push((/^- \[[ xX]\] /.test(end) ? "- [ ] " : end.match(/^(- |> )/)?.[0] || "- ") + said);
    write(b, L.join("\n"), { userEvent: "input.keep" });
  }
  // "Keep this" in the slash menu: its "/keep" goes, the day is as it was, and the line is kept
  function keepFromSlash(v, from, to) {
    v.dispatch({ changes: { from, to }, userEvent: "delete" });
    const d = host.day();
    keep(d && d.view === v ? d : { view: v, date: host.today() }, true);
  }

  // left and right, whatever is being done: a day goes on where it was left, even in the middle of writing, and so does a
  // list. Once in the lists, left goes from one list to all of them
  function side(left) {
    const was = inside(); close();
    if (left) return was ? leave() : show(true, true, true);
    if (!was) return;
    settle();
    if (beside) host.focusDay(); else set(false, true, true);
  }

  // ---- keys, before the editors see them. Emacs keeps its own Ctrl+K and Ctrl+L, and Ctrl+Shift+K (delete line) stays
  // CodeMirror's outside vim: there the word at the foot and the slash menu do it.
  // on the first screen
  let twice = "", twiceTimer = 0, times = "";
  const second = (c) => { clearTimeout(twiceTimer); if (twice === c) { twice = ""; return true; } twice = c; twiceTimer = setTimeout(() => { twice = ""; }, 700); return false; };
  function rowKeys(e) {
    const { key: k, ctrlKey: ctrl, altKey: alt, metaKey: meta } = e, low = k.toLowerCase();
    if (meta) return false;
    if (!ctrl && !alt && /^\d$/.test(k) && (times || k !== "0")) { times = (times + k).slice(0, 4); return true; }
    const n = +times || 1; times = "";
    if (!/^[gd]$/.test(k)) twice = "";
    if (ctrl) {
      if (alt) return false;
      if (low === "n" || low === "p") return step(low === "n" ? 1 : -1), true;
      if (low === "d" || low === "u") return step(low === "d" ? 5 : -5), true;
      if (low === "z" || k === "/") return undo(), true;
      if (low === "g" && emacs()) return show(false), true;
      return false;
    }
    if (alt) { if (/^Arrow(Up|Down)$/.test(k)) move(sel, k === "ArrowUp" ? -1 : 1); return /^Arrow(Up|Down)$/.test(k); }
    if (k === "J" || k === "K") { const L = book.lists.length, i = book.lists.indexOf(sel); if (i >= 0) move(sel, Math.max(-i, Math.min(L - 1 - i, k === "J" ? n : -n))); }
    else if (k === "j" || k === "ArrowDown") step(n);
    else if (k === "k" || k === "ArrowUp") step(-n);
    else if (k === "G" || k === "End") pick(null);
    else if (k === "Home" || (k === "g" && second("g"))) pick(rows()[0] || null);
    else if (k === "Enter" || k === "l") { if (sel) enter(sel); else ask(null); }
    else if (k === "o") ask(null);
    else if (k === "r" || k === "F2") { if (sel) ask(sel); }
    else if (/^(Delete|d)$/.test(k) && e.repeat);             // (a key held down deletes no more than one list)
    else if (k === "Delete" || (k === "d" && second("d"))) remove(sel);
    else if (k === "u") undo();
    return k.length === 1 || /^(Arrow|Enter|Home|End|Delete|Backspace|F2)/.test(k);
  }
  // on a list's name: the way back
  function nameKeys(e) {
    const k = e.key;
    if (e.metaKey || (e.ctrlKey && !/^[np]$/i.test(k))) return false;
    const into = () => view.focus();
    if (k === "Enter" || k === "h" || k === "ArrowLeft") leave();
    else if (/^(j|l|ArrowDown|ArrowRight)$/.test(k) || (e.ctrlKey && k.toLowerCase() === "n")) into();
    else if (k === "i") { into(); insert(); }
    return k.length === 1 || /^(Arrow|Enter|Backspace|Delete)/.test(k);
  }
  // k (n times) from the text goes past its first row: on to the list's name
  function overTop(n) {
    let p = view.state.selection.main.head;
    for (let i = 0; i < n; i++) { const to = host.up(view, p); if (to == null) return true; p = to; }
    return false;
  }
  function toName(v = view) {
    if (!owns(v) || !inside()) return false;
    if (vim()) Vim.handleKey(getCM(view), "<Esc>", "user");        // (a count is spent)
    if (view.state.doc.lineAt(view.state.selection.main.head).number > 1) view.dispatch({ selection: { anchor: start(view.state) } });
    scroller.scrollTop = 0; head.focus({ preventScroll: true }); live.textContent = head.getAttribute("aria-label");
    return true;
  }
  let ended = -1e9;                        // when Escape last ended something in a list
  function keys(e) {
    if (e.defaultPrevented || e.isComposing || /^(Shift|Alt|AltGraph|Control|Meta)$/.test(e.key)) return;
    const eat = () => { e.preventDefault(); e.stopPropagation(); };
    // (a key held with Ctrl, Alt or Meta is a command, not its letter: Ctrl+V is no "v". Ctrl and Alt together are AltGr,
    // which writes a letter of its own)
    if (typedEarly) {
      if (!emacs() && e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && /^[kl]$/i.test(e.key)) { giveUp(); return eat(); }
      if (!e.metaKey && e.ctrlKey === e.altKey && (e.key.length === 1 || /^(Enter|Escape|Backspace)$/.test(e.key))) typedEarly.push(e.key);
      return eat();
    }
    if (host.blocked()) return;
    const mode = host.keysMode(), k = e.key.toLowerCase(), ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    if (mode !== "emacs" && ctrl && !e.shiftKey && k === "k") { close(); toggle(); return eat(); }
    if (mode === "vim" && ctrl && e.shiftKey && k === "k") { close(); if (!inside()) keep(); return eat(); }
    if (mode !== "emacs" && ctrl && !e.shiftKey && (k === "h" || k === "l")) { if (!e.repeat) side(k === "h"); return eat(); }
    if (menu) {
      const down = k === "arrowdown" || (ctrl && k === "n") || (!e.ctrlKey && !e.altKey && k === "j"), up = k === "arrowup" || (ctrl && k === "p") || (!e.ctrlKey && !e.altKey && k === "k");
      if (down || up) { menu.i = (menu.i + (down ? 1 : -1) + menu.items.length) % menu.items.length; menuDraw(); return eat(); }
      if (k === "enter" || k === "tab") { take(); return eat(); }
      if (k === "escape" || (mode === "emacs" && ctrl && k === "g")) { close(); return eat(); }
      return eat();
    }
    if (!open || !inside()) return;
    if (edit) {
      if (k === "enter") { finish(true); return eat(); }
      if (k === "escape" || (mode === "emacs" && ctrl && k === "g")) { finish(false); return eat(); }
      if (k === "tab" || k === "arrowup" || k === "arrowdown") return eat();
      return;
    }
    // Escape goes one step back: from a list, or its name, to all lists, and from there to the day (held down, one step)
    const bare = !e.ctrlKey && !e.altKey && !e.metaKey, esc = (k === "escape" && bare) || (mode === "vim" && ctrl && k === "[");
    if (esc && (screen === "all" || document.activeElement === head)) { times = ""; if (!e.repeat) { if (screen === "all") show(false); else leave(); } return eat(); }
    if (screen === "all") { if (rowKeys(e)) eat(); return; }
    if (document.activeElement === head) { if (nameKeys(e)) eat(); return; }
    if (!view.hasFocus) { if (esc) ended = e.timeStamp; return; }                       // (in a table's cell: its own keys)
    const s = vim(), empty = !view.state.doc.length;
    const pending = s ? [].concat(s.inputState.keyBuffer ?? "").join("") : "", still = !s || (!s.insertMode && !s.visualMode && !s.inputState.operator && /^\d*$/.test(pending));       // (a count may stand before k)
    if (empty && still && bare && (k === "enter" || (s && /^[oia]$/.test(k)))) { point(); return eat(); }
    // Escape first ends what is being done: writing, a selection, a menu, a table as Markdown, a command or a count begun.
    // With nothing to end it leaves the list. Many press it twice to be sure they are out of insert mode, so in vim one that
    // comes right after another that ended something does nothing
    if (esc) {
      const busy = !still || pending || s?.inputState.registerName || view.state.selection.ranges.length > 1 || !view.state.selection.main.empty || document.querySelector(".pop.slash") || view.dom.querySelector(".cm-tmd-bar");
      if (busy) { ended = e.timeStamp; return; }
      if (e.repeat || (s && e.timeStamp - ended < 400)) { ended = e.timeStamp; return eat(); }
      leave(); return eat();
    }
    const up = k === "arrowup" && bare || (s ? k === "k" && bare : mode === "emacs" && ctrl && k === "p");
    if (up && still && !e.shiftKey && view.state.selection.main.empty && !document.querySelector(".pop.slash") && overTop(+pending || 1)) { toName(); return eat(); }
    // (vim's Enter goes to the next line. The editor's own would cut the line in two, and Enter is the key that opened the
    // list: pressed once too often it must change nothing)
    if (s && !s.insertMode && k === "enter" && bare && !e.shiftKey) { Vim.handleKey(getCM(view), "<CR>", "user"); return eat(); }
    if (ctrl && !e.shiftKey && k === "enter" && tick(view.state.selection.main.head)) return eat();
  }
  addEventListener("keydown", keys, true);
  Vim.defineAction("kpBack", (cm) => {
    const m = cm.cm6 === view && view.state.doc.lineAt(view.state.selection.main.head).text.match(LINK);
    if (m) toDay(m[2]); else openAtCaret(cm.cm6);         // (elsewhere gx opens a link or a tag, as before)
  });
  Vim.mapCommand("gx", "action", "kpBack", {}, { context: "normal" });
  Vim.defineAction("kpAll", (cm) => { if (cm.cm6 === view) leave(); });
  Vim.mapCommand("gO", "action", "kpAll", {}, { context: "normal" });

  // ---- vim's moves that the page gives to the window: inside a list they move its own sheet
  const owns = (v) => !!view && v === view;
  // { and }: the list before, the list after, in the order of the first screen. At once, as from day to day: the keys typed
  // right after it, or the rest of a macro, are for the list gone to, never for the one left. False when it was not Notes'
  // own; else the editor, or null at the last list (or the first), where a macro ends
  function hop(v, d) {
    if (!owns(v)) return false;
    const R = rows(), i = R.indexOf(cur), to = R[Math.max(0, Math.min(R.length - 1, (i < 0 ? R.length : i) + d))];
    if (!to || to === cur) { view.dispatch({ selection: { anchor: start(view.state) }, scrollIntoView: true }); return null; }
    tidy(); enter(to, false, d < 0 ? "back" : "in");
    return view;
  }
  // zz, zt, zb
  function scroll(v, where) {
    if (!owns(v)) return false;
    const c = view.coordsAtPos(view.state.selection.main.head), r = scroller.getBoundingClientRect();
    if (c) scroller.scrollBy({ top: (c.top + c.bottom) / 2 - (where === "top" ? r.top + 60 + soft() + (box.classList.contains("two") ? head.offsetHeight / 2 : 0) : where === "bottom" ? r.bottom - 60 : (r.top + r.bottom) / 2), behavior: "instant" });
    return true;
  }
  // Ctrl+D / Ctrl+U (Ctrl+F / Ctrl+B): half the sheet (or all of it) down or up, the column kept
  function page(cm, from, args) {
    const off = cm.indexFromPos(from), c = view.coordsAtPos(off);
    if (!c) return from;
    const by = scroller.clientHeight * (args.full ? 0.9 : 0.5) * (args.forward ? 1 : -1), r = view.contentDOM.getBoundingClientRect();
    const y = Math.min(Math.max((c.top + c.bottom) / 2 + by, r.top + 1), r.bottom - 1), pos = view.posAtCoords({ x: c.left, y }, false);
    scroller.scrollBy({ top: by, behavior: "instant" });
    return cm.posFromIndex(pos);
  }

  // the key mode chosen in Settings: the lists' editor takes it as the days do (watched for vim's modes once it has them);
  // a list not shown takes it when it is opened again, as one read afresh
  function rekey(effects) {
    // (the word at the foot names its key only where it has one: Emacs keeps Ctrl+K for itself, to kill a line)
    if (emacs()) word.removeAttribute("aria-keyshortcuts"); else word.setAttribute("aria-keyshortcuts", "Control+K");
    if (!view) return;
    // (the selection with them: the setting for marks may have changed, and no cursor stays inside one that is not seen)
    for (const b of rows()) if (b.state) b.state = b.state.update({ effects, selection: b.state.selection }).state;
    if (effects.length) extensions[0] = host.extensions();
    view.dispatch({ effects, selection: view.state.selection });
    watch(); hints();
  }
  // (Settings → Show marks: the list on the screen goes into its other form, the others when they are opened)
  function toMode() { if (view) { for (const b of rows()) if (b !== cur) b.state = null; otherForm(view); } }
  function watch() {
    const cm = getCM(view);
    if (cm && !cm.__kpWatched) { cm.__kpWatched = true; cm.on("vim-mode-change", (e) => { if (view.hasFocus) host.showMode(view); if (e.mode === "visual") queueMicrotask(() => view.dispatch({})); }); }
  }

  box.text = () => (book ? now() : null);         // (the whole page as it would be saved: the tests read it)
  rekey([]); box.dataset.at = "all"; name.textContent = "Notes";
  return { tipped,
    hop, scroll, page, owns, toName, keepFromSlash, keepLine, rekey, toMode, focus, save,
    show: (on = true) => show(on), keep: () => keep(),
    get view() { return view; }, get open() { return open; }, get beside() { return beside; }, get focused() { return inside(); },
  };
}
