// The slash menu ("/" at the start of a line), the list-type switcher (a click on a list marker, or Ctrl+Shift+L) and
// the small date picker that follows a Memory. All three are popovers drawn outside the editor, in fixed position, so
// opening them never moves the page. While one is open it takes the keys it needs (in a capture listener, before
// vim, emacs or the editor see them) and lets every other key through.
import { ViewPlugin, EditorView } from "@codemirror/view";
import { undo, isolateHistory } from "@codemirror/commands";
import { insertTable } from "./tables.js";
import { edges } from "./look.js";
import { readable } from "./lines.js";
import { PRIVATE, isPrivate } from "./private.js";

const SLASH_AT = /^(\s*)\/([\w ]*)$/;
const LAST_USED = "diary.slashLast";       // the piece picked last: the menu opens with it highlighted
const SEEN = "diary.slashSeen";            // pieces the writer has used at least once: their "new" mark goes away

// Optimal string alignment distance: insertions, deletions, substitutions and swapped neighbours each cost one.
function dist(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// How well a piece answers what was typed after "/": a higher score sorts first, null means no match.
// Order of trust: an alias (/h1, /ul, /todo…), the start of the name, the start of a word in the name, one of the
// piece's other words, every typed word, a part of the name, and last a typo of one letter (two in long words).
export function scorePiece(item, q) {
  const label = item.label.toLowerCase(), lw = label.split(/\s+/);
  const ws = (item.words || "").split(/\s+/).filter(Boolean), al = item.aliases || [];
  if (al.includes(q)) return { score: 100, mark: null };
  if (label.startsWith(q)) return { score: 90, mark: [0, q.length] };
  const w = lw.find((x) => x.startsWith(q));
  if (w) { const at = label.indexOf(w); return { score: 80, mark: [at, at + q.length] }; }
  if (ws.some((x) => x.startsWith(q)) || al.some((x) => x.startsWith(q))) return { score: 60, mark: null };
  const qt = q.split(" ").filter(Boolean);
  if (qt.length > 1 && qt.every((t) => [...lw, ...ws].some((x) => x.startsWith(t)))) return { score: 50, mark: null };
  if (q.length >= 3 && label.includes(q)) { const at = label.indexOf(q); return { score: 40, mark: [at, at + q.length] }; }
  if (q.length >= 3 && qt.length === 1) {
    const allowed = q.length >= 7 ? 2 : 1;
    let best = Infinity;
    for (const t of [...lw, ...ws]) {
      if (t.length < 3) continue;
      for (let k = q.length - 1; k <= q.length + 1; k++) if (k <= t.length) best = Math.min(best, dist(q, t.slice(0, k)));
    }
    if (best <= allowed) return { score: 30 - best, mark: null };
  }
  return null;
}
// The pieces that match, best first; pieces that score the same keep the menu's own order.
export function rankPieces(items, q) {
  if (!q) return items.map((it) => ({ it, mark: null }));
  return items.map((it, i) => ({ it, i, s: scorePiece(it, q) })).filter((r) => r.s)
    .sort((a, b) => b.s.score - a.s.score || a.i - b.i).map((r) => ({ it: r.it, mark: r.s.mark }));
}

export function createSlash(ctx) {
  const ic = (body, size = 16) => ctx.svg(body, "currentColor", size);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const kbd = (k) => el("kbd", null, k);

  // ---------------- the pieces, in four groups and a fixed order ----------------
  const LEVELS = ["Large", "Medium", "Small"];
  const ITEMS = [
    { key: "feel", group: "Diary", label: "Feeling", hint: "[!feel]", insert: "> [!feel] ", cmd: "feel", try: "a band for how you feel",
      icon: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/>',
      words: "emotion callout", aliases: ["mood"], say: "A soft band for how you feel today.", suggest: "happy sad tired angry calm anxious" },
    { key: "memory", group: "Diary", label: "Memory", hint: "[!memory]", run: insertMemory, cmd: "memory", try: "a link to a past day",
      icon: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>',
      words: "link day past remember callout", say: "Links to a past day. Pick the day next.", suggest: "yesterday ago before then" },
    { key: "note", group: "Diary", label: "Line under the date", hint: "~", insert: "~ ", cmd: "note", try: "a line under the date",
      icon: '<path d="M5 19h14"/><path d="M7 15l9-9 2 2-9 9H7z"/>',
      words: "note place meta where", say: "A small line under the date: place, weather.", suggest: "weather rain sun city travel train trip home" },
    { key: "ask", group: "Diary", label: "Ask me a question", hint: "?", run: ctx.askFromSlash, isNew: true, cmd: "ask", try: "a question to write about",
      icon: '<path d="M9 9.2a3 3 0 1 1 4.3 2.7c-.9.5-1.3 1-1.3 2.1"/><path d="M12 17.2h.01"/><circle cx="12" cy="12" r="9"/>',
      words: "prompt idea stuck help follow", aliases: ["question"], say: "One question about what you wrote, now." },
    { key: "heading", group: "Write", label: "Heading", hint: "#  ##  ###", heading: true, cmd: "h1", try: "a heading",
      icon: '<path d="M6 5v14M18 5v14M6 12h12"/>', words: "title header", aliases: ["h", "h1", "h2", "h3"] },
    { key: "bullet", group: "Write", label: "Bullet list", hint: "-", insert: "- ", cmd: "bullet", try: "a bullet list",
      icon: '<circle cx="6" cy="7" r="1.5"/><circle cx="6" cy="12" r="1.5"/><circle cx="6" cy="17" r="1.5"/><path d="M10 7h9M10 12h9M10 17h9"/>',
      words: "bullets points", aliases: ["ul"], say: "Enter adds a point, Tab nests it." },
    { key: "number", group: "Write", label: "Numbered list", hint: "1.", insert: "1. ", cmd: "numbered", try: "a numbered list",
      icon: '<path d="M5 6h1.5v4M5 10h3M10 7h9M10 12h9M10 17h9M5 14.5c0-.8.7-1.2 1.4-1.2s1.3.5 1.3 1.1c0 1-2.7 1.6-2.7 3.1h2.8"/>',
      words: "numbers ordered", aliases: ["ol"], say: "Enter counts on, Tab nests it." },
    { key: "task", group: "Write", label: "Task", hint: "- [ ]", insert: "- [ ] ", cmd: "todo", try: "a box to tick",
      icon: '<rect x="4.5" y="4.5" width="15" height="15" rx="4"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
      words: "checkbox check", aliases: ["todo"], say: "A box to tick.", suggest: "buy shop call do" },
    { key: "quote", group: "Write", label: "Quote", hint: ">", insert: "> ", isNew: true, cmd: "quote", try: "words someone said",
      icon: '<path d="M6 6v12"/><path d="M10.5 8h8M10.5 12h8M10.5 16h5"/>',
      words: "quotation cite said blockquote", say: "Words someone said, or a line you read.", suggest: "read book" },
    { key: "pause", group: "Write", label: "Pause", hint: "---", insert: "---\n", cmd: "pause", try: "a quiet break",
      icon: '<path d="M7 12h.01M12 12h.01M17 12h.01"/>', words: "break divider breath rule", aliases: ["hr"], say: "A quiet break: · · ·" },
    { key: "photo", group: "Add", label: "Photo", hint: "paste · drop", run: addPhoto, isNew: true, cmd: "photo", try: "a photo",
      icon: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 17 4.5-4.5 3 3 2.5-2.5 5 4.5"/>',
      words: "image picture", aliases: ["img", "pic"], say: "Choose a photo, or paste or drop one anywhere.", suggest: "camera selfie" },
    { key: "table", group: "Add", label: "Table", hint: "| |", run: addTable, isNew: true, cmd: "table", try: "a small table",
      icon: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M3.5 10h17M10 10v9"/>',
      words: "grid columns rows", say: "A small table you fill cell by cell." },
    // only on today: an entry is stamped with the clock's time, which would be wrong on a past day
    { key: "entry", group: "This day", label: "New entry", hint: () => `card · ${ctx.clock()}`, run: ctx.newEntryFromSlash, todayOnly: true,
      cmd: "new", try: "a new card", icon: '<rect x="4.5" y="4.5" width="15" height="15" rx="4"/><path d="M12 9v6M9 12h6"/>',
      words: "entry another card later time", aliases: ["new"], say: () => `Starts a new card for today, stamped ${ctx.clock()}.` },
    { key: "private", group: "This day", label: "Private day", hint: "[!private]", insert: "> [!private]\n", cmd: "private", try: "a private day",
      icon: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
      words: "lock secret hide callout", say: "The local AI never reads this day." },
    // Kept (src/kept.js): the line (or the words selected) goes to a list there, with a link back; the day stays as it is
    { key: "keep", group: "This day", label: "Keep this", hint: "to a note", run: ctx.keepFromSlash, isNew: true, cmd: "keep", try: "a line kept in a note",
      icon: '<path d="M7 4.5h10v15l-5-3.5-5 3.5z"/>',
      words: "kept note notes list lists save bookmark remember", say: "Keeps this line in one of your notes." },
  ];
  // Kept's own page has only the pieces for writing lists: nothing of a day's
  const NOT_IN_KEPT = new Set(["feel", "memory", "note", "ask", "photo", "entry", "private", "keep"]);
  // On a day that is already private, the last row takes the mark away instead of adding a second one.
  const READABLE = { key: "readable", group: "This day", label: "Make readable again", hint: "[!private]", run: makeReadable, cmd: "private",
    try: "a readable day", icon: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.8"/>',
    words: "private unlock lock secret readable public", say: "Takes the private mark away. The local AI may read this day again." };
  const privateDay = (view) => ctx.dayViews(view).some((v) => isPrivate(v.state.doc.toString()));
  const piecesFor = (view) => ITEMS.filter((o) => (!o.todayOnly || ctx.isToday(view)) && !(ctx.inKept?.(view) && NOT_IN_KEPT.has(o.key))).map((o) => (o.key === "private" && privateDay(view) ? READABLE : o));
  const val = (x) => (typeof x === "function" ? x() : x);
  const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN) || "[]"); } catch { return []; } };
  function remember(key) {
    localStorage.setItem(LAST_USED, key);
    const s = seen();
    if (!s.includes(key)) localStorage.setItem(SEEN, JSON.stringify([...s, key]));
  }

  // ---------------- what each piece does ----------------
  function put(view, from, to, text, caret = text.length) {
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + caret }, userEvent: "input.complete", scrollIntoView: true });
  }
  function insertMemory(view, from, to) {
    const date = ctx.addDays(ctx.today(), -1);
    put(view, from, to, `> [!memory] ${date}`);
    openPicker(view, view.state.doc.lineAt(from).number, date);
  }
  // A photo comes from a file picker and goes in through window.trazoAddPhoto (blocks.js), the same way as a
  // pasted one: on the cursor's line, now empty, with the caret in its caption.
  function addPhoto(view, from, to) {
    put(view, from, to, "");
    const add = window.trazoAddPhoto;
    if (typeof add !== "function") return;
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*"; input.multiple = true;
    // one after another, so each lands under the one before
    input.onchange = async () => { view.focus(); for (const f of [...input.files]) await add(view, f); };
    input.click();
  }
  // an empty table, two columns: a header row, the separator and one body row, drawn as a table (tables.js) with the
  // cursor in the first header cell
  function addTable(view, from, to) { insertTable(view, from, to); }
  function makeReadable(view, from, to) {
    for (const v of ctx.dayViews(view)) {
      const doc = v.state.doc, changes = v === view ? [{ from, to }] : [];
      for (let n = 1; n <= doc.lines; n++) {
        const l = doc.line(n), mark = PRIVATE.exec(l.text)?.[0].length;
        if (!mark) continue;
        // (words on the same line stay)
        if (l.text.slice(mark).trim()) changes.push({ from: l.from, to: l.from + mark });
        else changes.push(n < doc.lines ? { from: l.from, to: l.to + 1 } : { from: Math.max(0, l.from - 1), to: l.to });
      }
      if (changes.length) v.dispatch({ changes, userEvent: "delete", annotations: readable });
    }
    ctx.toast("This day is readable again");
  }

  // ---------------- placing a popover beside a spot on the page ----------------
  // Below the spot when it fits above the footer, else above it. When it fits on neither side its list (`shrink`) is made
  // shorter so it scrolls, and it still goes down, as menus do, unless there is far more room above, or next to none below. One that is open
  // (`side`: "up" or "down") stays on its side while its list gets shorter. Never past the window's edges.
  function placeAt(pop, rect, { gap = 6, left = rect.left, shrink = null, side = "" } = {}) {
    if (shrink) shrink.style.maxHeight = "";
    let h = pop.offsetHeight;
    const w = pop.offsetWidth, edge = edges().pop;
    const below = innerHeight - edge.bottom - (rect.bottom + gap), above = rect.top - gap - edge.top;
    const better = above > (below < 200 ? Math.max(below, 0) : below * 1.5);
    const up = side === "up" ? h <= above || better : h > below && (h <= above && side !== "down" || better);
    const room = Math.max(up ? above : below, 120);
    if (h > room && shrink) { shrink.style.maxHeight = `${Math.max(96, shrink.offsetHeight - (h - room))}px`; h = pop.offsetHeight; }
    const x = Math.round(Math.max(Math.min(left, innerWidth - w - edge.side), Math.min(edge.side, (innerWidth - w) / 2)));
    // still too tall for either side (a popover with nothing to shorten): it stays inside the window, over the line
    const y = Math.max(edge.top, Math.min(up ? rect.top - gap - h : rect.bottom + gap, innerHeight - edge.bottom - h));
    pop.style.left = `${x}px`;
    pop.style.top = `${Math.round(y)}px`;
    pop.classList.toggle("up", up);
    return { up, left: x };
  }
  const keyHints = () => ({ vim: [["Ctrl", "J", "K"], "move"], emacs: [["Ctrl", "N", "P"], "move"] })[ctx.keysMode()] || [["↑", "↓"], "move"];
  function keysRow(parts) {
    const row = el("div", "pop-keys");
    for (const [keys, what] of parts) {
      const s = el("span");
      if (keys) for (const k of keys) s.append(kbd(k), " ");
      s.append(what); row.append(s);
    }
    return row;
  }
  // a key that moves a highlight: +1 / -1, or 0 for any other key
  function moveKey(e) {
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    if (e.key === "ArrowDown" || (ctrl && (e.key === "n" || e.key === "j"))) return 1;
    if (e.key === "ArrowUp" || (ctrl && (e.key === "p" || e.key === "k"))) return -1;
    return 0;
  }
  const closeKey = (e) => e.key === "Escape" || (e.ctrlKey && e.key === "g");

  // ---------------- the slash menu ----------------
  let menu = null;          // the open menu's plugin instance (only the focused card can have one)
  const menuPlugin = ViewPlugin.fromClass(class {
    constructor(view) { this.view = view; this.open = false; this.quiet = null; this.dom = null; this.level = 2; }
    update(u) {
      const view = u.view;
      if (!view.hasFocus) { this.close(); return; }
      if (!u.docChanged && !u.selectionSet && !u.focusChanged) { if (this.open) this.place(); return; }
      const m = matchAt(view.state);
      if (!m) { this.quiet = null; this.close(); return; }
      if (this.quiet === m.lineFrom) return;                     // closed on purpose for this "/…": stays closed
      if (!this.open && !u.transactions.some((tr) => tr.isUserEvent("input.type"))) return;   // opens on typing only
      this.show(m);
    }
    destroy() { this.close(); }
    show(m) {
      const items = piecesFor(this.view);
      const sig = items.map((i) => i.key).join();
      const lv = /^h([123])$/.exec(m.q);
      if (!this.open) this.level = 2;
      if (lv) this.level = +lv[1];
      if (!this.open || m.q !== this.q || sig !== this.sig) {
        this.q = m.q; this.sig = sig;
        this.results = rankPieces(items, m.q);
        const last = localStorage.getItem(LAST_USED);
        const at = m.q ? 0 : this.results.findIndex((r) => r.it.key === last || (last === "private" && r.it.key === "readable"));
        this.sel = Math.max(0, at);
        this.render();
      }
      // nothing matches and a space was typed: the writer meant words, so the menu steps aside for this line
      if (!this.results.length && m.raw.endsWith(" ")) { this.quiet = m.lineFrom; this.close(); return; }
      this.m = m;
      if (!this.open) { this.open = true; menu = this; addEventListener("scroll", this.onScroll, { passive: true }); }
      this.place();
    }
    close() {
      if (!this.open) return;
      this.open = false; this.side = "";
      if (menu === this) menu = null;
      removeEventListener("scroll", this.onScroll);
      this.dom?.remove(); this.dom = null;
      this.view.contentDOM.removeAttribute("aria-activedescendant");
    }
    onScroll = () => { if (this.open) this.place(); };
    place() {
      this.view.requestMeasure({
        key: "slash-menu",
        read: (v) => (this.open ? v.coordsAtPos(v.state.doc.lineAt(v.state.selection.main.head).from) : null),
        write: (c) => {
          if (!c || !this.dom) return;
          // the page may still be on its way to where this line rests: the menu waits for it there
          const up = Math.max(0, (c.top + c.bottom) / 2 - ctx.lineRests(this.view, (c.top + c.bottom) / 2));
          const at = { left: c.left, top: c.top - up, bottom: c.bottom - up };
          this.side = placeAt(this.dom, at, { gap: 8, left: c.left - 18, shrink: this.list, side: this.side }).up ? "up" : "down";
          this.scrollToSel();
        },
      });
    }
    render() {
      const old = this.dom;
      const d = this.dom = el("div", "pop slash");
      d.setAttribute("role", "listbox"); d.setAttribute("aria-label", "Pieces to add");
      d.onmousedown = (e) => e.preventDefault();        // the card keeps its focus and cursor
      if (!this.results.length) {
        const box = el("div", "slash-empty");
        box.append(el("b", null, `Nothing called “${this.q}”.`));
        const p = el("p", null, "Keep typing and it stays as words. ");
        const s = suggestFor(this.q, piecesFor(this.view));
        if (s) p.append("Try ", el("code", null, `/${s.cmd}`), ` for ${s.try}.`);
        box.append(p); d.append(box);
        d.append(keysRow([[["Esc"], "close"], [null, "closes by itself on the next space"]]));
      } else {
        const list = this.list = el("div", "slash-list");
        const seenNow = seen();
        let group = null;
        this.rows = this.results.map(({ it, mark }, i) => {
          if (!this.q && it.group !== group) { group = it.group; list.append(el("div", "slash-grp", group)); }
          const r = el("div", "slash-row");
          r.id = `slash-${it.key}`; r.setAttribute("role", "option");
          const icon = el("span", "slash-ic"); icon.innerHTML = ic(it.icon);
          const nm = el("span", "slash-nm");
          if (mark) nm.append(it.label.slice(0, mark[0]), el("mark", null, it.label.slice(mark[0], mark[1])), it.label.slice(mark[1]));
          else nm.append(it.label);
          if (it.isNew && !seenNow.includes(it.key)) nm.append(el("span", "slash-new", "new"));
          r.append(icon, nm, el("span", "slash-hx", val(it.hint)));
          r.onclick = () => { this.sel = i; this.accept(); };
          list.append(r);
          return r;
        });
        this.say = el("div", "slash-say");
        const [mk, what] = keyHints();
        d.append(list, this.say, keysRow([[mk, what], [["Enter"], "insert"], [["Esc"], "close"]]));
      }
      if (old) old.replaceWith(d); else document.body.append(d);
      this.mark();
    }
    // the highlight, the heading row's size chips and the line that says what the highlighted piece does
    mark() {
      if (!this.rows || !this.results.length) return;
      this.rows.forEach((r, i) => {
        const on = i === this.sel, it = this.results[i].it;
        r.classList.toggle("on", on); r.setAttribute("aria-selected", String(on));
        if (it.heading) r.lastChild.replaceWith(on ? this.chips() : el("span", "slash-hx", it.hint));
      });
      const it = this.results[this.sel].it;
      this.say.textContent = "";
      if (it.heading) {
        this.say.append(`${LEVELS[this.level - 1]} heading `, el("span", "mono", "#".repeat(this.level)), " · ", kbd("←"), " ", kbd("→"), " or type /h1 /h2 /h3");
      } else this.say.textContent = val(it.say);
      this.view.contentDOM.setAttribute("aria-activedescendant", this.rows[this.sel].id);
    }
    chips() {
      const box = el("span", "slash-lv");
      box.setAttribute("role", "radiogroup"); box.setAttribute("aria-label", "Heading size");
      ["Aa", "Aa", "AA"].forEach((t, i) => {
        const c = el("span", `l${i + 1}${this.level === i + 1 ? " on" : ""}`, t);
        c.setAttribute("role", "radio"); c.setAttribute("aria-checked", String(this.level === i + 1));
        c.setAttribute("aria-label", `${LEVELS[i]} heading`);
        c.onclick = (e) => { e.stopPropagation(); this.level = i + 1; this.sel = this.rows.findIndex((r) => r.id === "slash-heading"); this.accept(); };
        box.append(c);
      });
      return box;
    }
    scrollToSel() {
      const r = this.rows?.[this.sel], l = this.list;
      if (!r || !l) return;
      if (r.offsetTop < l.scrollTop) l.scrollTop = r.offsetTop - (this.sel === 0 ? 30 : 4);   // the first row shows its group label
      else if (r.offsetTop + r.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = r.offsetTop + r.offsetHeight - l.clientHeight + 4;
    }
    key(e) {
      if (!this.results.length) {
        if (closeKey(e)) { this.quiet = this.m.lineFrom; this.close(); return true; }
        if (e.key === "Enter") { this.quiet = this.m.lineFrom; this.close(); }   // the line goes on as words
        return false;
      }
      const step = moveKey(e);
      if (step) { this.sel = (this.sel + step + this.results.length) % this.results.length; this.mark(); this.scrollToSel(); return true; }
      if (e.key === "PageDown" || e.key === "PageUp") {
        this.sel = Math.min(Math.max(this.sel + (e.key === "PageDown" ? 5 : -5), 0), this.results.length - 1);
        this.mark(); this.scrollToSel(); return true;
      }
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.shiftKey && this.results[this.sel].it.heading) {
        this.level = Math.min(Math.max(this.level + (e.key === "ArrowLeft" ? -1 : 1), 1), 3);
        this.mark(); return true;
      }
      if (e.key === "Enter" && !e.shiftKey) { this.accept(); return true; }
      if (closeKey(e)) { this.quiet = this.m.lineFrom; this.close(); return true; }
      return false;
    }
    accept() {
      const view = this.view, m = matchAt(view.state), it = this.results[this.sel]?.it;
      this.quiet = null; this.close();
      if (!m || !it) return;
      remember(it.key === "readable" ? "private" : it.key);
      // (Keep this adds nothing to the day: only what was typed for it goes, the line's own indentation stays)
      if (it.run) it.run(view, it.key === "keep" ? m.slash : m.lineFrom, m.to);
      else put(view, m.lineFrom, m.to, it.heading ? `${"#".repeat(this.level)} ` : it.insert);
    }
  });
  function matchAt(state) {
    const sel = state.selection.main;
    if (!sel.empty || state.selection.ranges.length > 1) return null;      // (several: vim writing on a block of lines)
    const line = state.doc.lineAt(sel.head);
    const m = SLASH_AT.exec(state.sliceDoc(line.from, sel.head));
    // the piece replaces the whole start of the line, indentation included: the diary's pieces start at column 0
    // (slash: where the "/" itself is, after the indentation)
    return m && { lineFrom: line.from, slash: line.from + m[1].length, to: sel.head, raw: m[2], q: m[2].trim().toLowerCase().replace(/\s+/g, " ") };
  }
  // The one hint shown when nothing matches: a piece whose everyday words fit what was typed, else the nearest name,
  // else the note under the date.
  function suggestFor(q, items) {
    const w = q.split(" ")[0];
    const hit = items.find((it) => (it.suggest || "").split(" ").some((s) => s && (s.startsWith(w) || w.startsWith(s))));
    if (hit) return hit;
    let best = null, bd = Infinity;
    for (const it of items) for (const t of [it.label.toLowerCase(), ...it.label.toLowerCase().split(" "), ...(it.words || "").split(" ")]) {
      if (!t) continue;
      const dd = dist(w, t);
      if (dd < bd) { bd = dd; best = it; }
    }
    // (the lists have no note under the date: there no hint is given, rather than one for a piece they do not offer)
    return bd <= Math.max(2, Math.floor(w.length / 3)) ? best : items.find((it) => it.key === "note") || null;
  }

  // ---------------- the list-type switcher ----------------
  const KINDS = [
    { kind: "bullet", label: "Bullets", hint: "-", now: "bulleted" },
    { kind: "number", label: "Numbers", hint: "1.", now: "numbered" },
    { kind: "letter", label: "Letters", hint: "a.", now: "lettered" },
    { kind: "task", label: "Tasks", hint: "- [ ]", now: "a task list" },
  ];
  function itemOf(text) {
    let m = ctx.TASK.exec(text);
    if (m) return { indent: m[1], len: m[0].length, kind: "task" };
    m = ctx.LIST.exec(text);
    if (!m) return null;
    return { indent: m[1], len: m[0].length, kind: /^\d/.test(m[2]) ? "number" : /^[a-z]/.test(m[2]) ? "letter" : "bullet" };
  }
  // The points of one list at one level: up and down from line n, stepping over deeper (nested) points, and stopping
  // at a line that isn't a point or at a shallower point (where another list of this level would begin).
  function pointsAt(doc, n) {
    const first = itemOf(doc.line(n).text);
    if (!first) return null;
    const lvl = ctx.indentLevel(first.indent), out = [n];
    let nested = false;
    for (const dir of [-1, 1]) {
      for (let k = n + dir; k >= 1 && k <= doc.lines; k += dir) {
        const it = itemOf(doc.line(k).text);
        if (!it) break;
        const l = ctx.indentLevel(it.indent);
        if (l < lvl) break;
        if (l === lvl) out.push(k); else nested = true;
      }
    }
    return { lines: out.sort((a, b) => a - b), kind: first.kind, nested };
  }
  const letter = (i) => String.fromCharCode(97 + (i % 26));
  function marker(kind, i) { return kind === "number" ? `${i + 1}. ` : kind === "letter" ? `${letter(i)}. ` : kind === "task" ? "- [ ] " : "- "; }
  // Turns the points of that level into another kind of list, as one step that Undo takes back.
  function switchList(view, lineNo, kind) {
    const doc = view.state.doc, pts = pointsAt(doc, lineNo);
    if (!pts || pts.kind === kind) return false;
    const changes = pts.lines.map((n, i) => {
      const line = doc.line(n), it = itemOf(line.text);
      return { from: line.from + it.indent.length, to: line.from + it.len, insert: marker(kind, i) };
    });
    view.dispatch({ changes, userEvent: "input.list", annotations: isolateHistory.of("full") });
    showUndo(view, `List is now ${KINDS.find((k) => k.kind === kind).now}`);
    return true;
  }
  let pop = null;           // the open switcher or date picker: { el, key(e), close() }
  function closePop() { const p = pop; pop = null; p?.close(); }
  function openListSwitcher(view, pos, anchor) {
    closePop();
    const line = view.state.doc.lineAt(pos), pts = pointsAt(view.state.doc, line.number);
    if (!pts) return false;
    if (!view.hasFocus) view.focus();
    const it = itemOf(line.text);
    if (!anchor) {
      // the marker drawn for this line (a dot, a number, a box), else the spot where the text starts
      let node = view.domAtPos(line.from + it.len).node;
      while (node && !(node.classList && node.classList.contains("cm-line"))) node = node.parentNode;
      anchor = node?.querySelector(".li-mark, .task-box") || null;
    }
    const r = anchor ? anchor.getBoundingClientRect() : view.coordsAtPos(line.from + it.len);
    if (!r) return false;
    anchor?.classList.add("li-open");
    const box = el("div", "pop list-pop");
    box.setAttribute("role", "listbox"); box.setAttribute("aria-label", "This list as");
    box.onmousedown = (e) => e.preventDefault();
    box.append(el("div", "pop-title", "This list as"));
    let sel = KINDS.findIndex((k) => k.kind === pts.kind);
    const rows = KINDS.map((k, i) => {
      const o = el("div", `list-opt${k.kind === pts.kind ? " on" : ""}`);
      o.setAttribute("role", "option"); o.setAttribute("aria-selected", String(k.kind === pts.kind));
      const g = el("span", `list-g ${k.kind}`, k.kind === "number" ? "1." : k.kind === "letter" ? "a." : "");
      o.append(g, el("span", "list-nm", k.label), el("span", "mono", k.hint));
      const ck = el("span", "list-ck"); ck.innerHTML = ic('<path d="m5 12.5 4.5 4.5L19 7.5"/>'); o.append(ck);
      o.onclick = () => pick(i);
      box.append(o);
      return o;
    });
    const n = pts.lines.length;
    const ft = el("div", "pop-foot", `Changes the ${n === 1 ? "1 point" : `${n} points`} at this level.`);
    ft.append(el("br"), pts.nested ? "Nested points keep their own style." : "Esc closes, nothing changes.");
    box.append(ft);
    const kb = () => rows.forEach((o, i) => o.classList.toggle("kb", i === sel));
    kb();
    document.body.append(box);
    // the arrow points at the middle of the number or dot itself (its gutter is wider) and stays clear of the highlight
    const num = anchor?.matches(".num") ? anchor.firstElementChild.getBoundingClientRect() : null;
    const mid = num ? num.left + num.width / 2 : anchor?.matches(".li-mark") ? r.left + 0.47 * parseFloat(getComputedStyle(anchor).fontSize) : r.left + r.width / 2;
    const at = placeAt(box, num || r, { gap: num ? 16 : 9, left: mid - 24 });
    box.style.setProperty("--arrow", `${Math.round(mid - at.left - 6)}px`);
    const lineNo = line.number;
    function pick(i) { closePop(); switchList(view, lineNo, KINDS[i].kind); }
    pop = {
      el: box,
      close: () => { box.remove(); anchor?.classList.remove("li-open"); },
      key(e) {
        const step = moveKey(e);
        if (step) { sel = (sel + step + rows.length) % rows.length; kb(); return true; }
        if (e.key === "Enter") { pick(sel); return true; }
        if (closeKey(e) || e.key === "Tab") { closePop(); return true; }
        closePop(); return false;
      },
    };
    return true;
  }
  // "List is now numbered · Undo": a small note above the footer for a few seconds; Undo puts the old list back.
  let undoNote = null;
  function showUndo(view, text) {
    undoNote?.remove(); clearTimeout(showUndo.t);
    const n = undoNote = el("div", "undo-note");
    n.setAttribute("role", "status");
    const b = el("button", "link", "Undo"); b.type = "button";
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { undo(view); view.focus(); n.remove(); };
    n.append(`${text} · `, b, " ");
    for (const k of ctx.inVimNormal(view) ? ["u"] : ["Ctrl", "Z"]) n.append(kbd(k), " ");
    document.body.append(n);
    showUndo.t = setTimeout(() => n.remove(), 5000);
  }

  // ---------------- the Memory's date picker ----------------
  // A month at a time, Monday first, six rows always (so it keeps its size from month to month). Days already
  // written carry a small dot; days after today can't be picked.
  function openPicker(view, lineNo, date) {
    closePop();
    const first = date, today = ctx.today();
    let sel = date;
    const box = el("div", "pop date-pop");
    box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Which day this memory links to");
    box.onmousedown = (e) => e.preventDefault();
    const head = el("div", "date-head");
    const title = el("b", "date-month");
    const nav = (dir, label, path) => {
      const b = el("button", "date-nav"); b.type = "button"; b.setAttribute("aria-label", label);
      b.innerHTML = ic(path, 15); b.onclick = () => go(ctx.addMonths(sel, dir)); return b;
    };
    head.append(el("span", "pop-title", "Which day?"), el("span", "date-sp"), nav(-1, "Previous month", '<path d="m15 6-6 6 6 6"/>'), title,
      nav(1, "Next month", '<path d="m9 6 6 6-6 6"/>'));
    const grid = el("div", "date-grid");
    for (const w of ["M", "T", "W", "T", "F", "S", "S"]) grid.append(el("span", "date-wd", w));
    const cells = Array.from({ length: 42 }, () => {
      const c = el("button", "date-day"); c.type = "button";
      c.onclick = () => { if (!c.disabled) { sel = c.dataset.date; pick(); } };
      grid.append(c); return c;
    });
    box.append(head, grid, keysRow([[["←", "→"], "day"], [["↑", "↓"], "week"], [["Enter"], "pick"], [["Esc"], `keeps ${ctx.shortDate(first)}`]]));
    function render() {
      const [y, mo] = sel.split("-").map(Number);
      title.textContent = `${ctx.months[mo - 1]} ${y}`;
      const start = `${y}-${String(mo).padStart(2, "0")}-01`;
      const lead = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7;     // days shown before the 1st (Monday first)
      cells.forEach((c, i) => {
        const d = ctx.addDays(start, i - lead);
        c.dataset.date = d; c.textContent = String(+d.slice(8));
        c.className = "date-day" + (d.slice(0, 7) !== start.slice(0, 7) ? " out" : "") + (d === today ? " today" : "")
          + (d === sel ? " on" : "") + (ctx.hasEntry(d) ? " has" : "");
        c.disabled = d > today;
        c.setAttribute("aria-label", ctx.longDate(d)); c.setAttribute("aria-pressed", String(d === sel));
      });
    }
    function go(d) { sel = d > today ? today : d; render(); }
    function pick() {
      closePop();
      const doc = view.state.doc;
      if (lineNo > doc.lines) return;
      const line = doc.line(lineNo), m = /^>\s*\[!memory\]\s*(\d{4}-\d{2}-\d{2})?/i.exec(line.text);
      if (!m) return;
      const from = m[1] ? line.from + m.index + m[0].length - m[1].length : line.to;
      view.dispatch({ changes: { from, to: m[1] ? from + 10 : from, insert: m[1] ? sel : ` ${sel}` }, selection: { anchor: line.to + (m[1] ? 0 : 11) },
        userEvent: "input.complete" });
      view.focus();
    }
    render();
    document.body.append(box);
    const r = view.coordsAtPos(view.state.doc.line(lineNo).from);
    if (r) placeAt(box, r, { gap: 8, left: r.left - 18 });
    pop = {
      el: box,
      close: () => box.remove(),
      key(e) {
        const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
        const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
          ?? (ctrl && (e.key === "n" || e.key === "j") ? 7 : ctrl && (e.key === "p" || e.key === "k") ? -7 : 0);
        if (by && !e.shiftKey) { go(ctx.addDays(sel, by)); return true; }
        if (e.key === "PageUp" || e.key === "PageDown") { go(ctx.addMonths(sel, e.key === "PageUp" ? -1 : 1)); return true; }
        if (e.key === "Enter") { pick(); return true; }
        if (closeKey(e)) { closePop(); return true; }
        closePop(); return false;
      },
    };
  }

  // ---------------- keys and clicks for all three ----------------
  const viewOf = (t) => { const ed = t?.closest?.(".cm-editor"); return ed ? EditorView.findFromDOM(ed) : null; };
  function onKey(e) {
    // a modifier on its own (the Ctrl of Ctrl+N) is not a key press yet: it leaves every popover as it is
    if (e.isComposing || e.defaultPrevented || ["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
    let used = false;
    if (pop) used = pop.key(e);
    else if (menu && menu.view.hasFocus) used = menu.key(e);
    else if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.code === "KeyL" || e.key.toLowerCase() === "l")) {
      const view = viewOf(e.target);
      if (!view) return;
      used = true;
      if (!openListSwitcher(view, view.state.selection.main.head)) ctx.toast("Ctrl+Shift+L changes the list the cursor is in");
    }
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }
  addEventListener("keydown", onKey, true);
  addEventListener("mousedown", (e) => { if (pop && !pop.el.contains(e.target)) closePop(); }, true);
  addEventListener("resize", closePop);
  addEventListener("wheel", (e) => { if (pop && !pop.el.contains(e.target)) closePop(); }, { passive: true });

  return {
    extension: menuPlugin,
    openListSwitcher,
    isOpen: (view) => !!menu && menu.view === view,
  };
}
