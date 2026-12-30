// ---------------- tables: a GitHub pipe table drawn as a table, edited cell by cell ----------------
// On disk a table stays plain markdown that any editor can read, re-padded on every change so the columns line up:
//   | Day | Sleep | How it felt          |
//   | --- | ----: | -------------------- |
//   | Mon | 6.5 h | tired, a bit anxious |
// A column of numbers gets `----:` (right-aligned) by itself.
//
// On the page the lines of a table are replaced by one block: a table with hairlines while the cursor is elsewhere,
// a grid of editable cells once a cell has focus. The cells hold the focus themselves (CodeMirror ignores events
// inside the block), and every change in a cell is written back into the day's text as one ordinary editor change,
// so saving and Ctrl+Z work as for any other text. "Edit as Markdown" (and typing a table by hand) shows the raw
// lines instead, in a sunk well, padded as you type; it turns back into a table on Esc or when the cursor leaves.
import { EditorView, Decoration, WidgetType, keymap } from "@codemirror/view";
import { EditorState, StateField, StateEffect, Annotation, Prec } from "@codemirror/state";
import { undo, redo } from "@codemirror/commands";
import { Vim, getCM } from "@replit/codemirror-vim";
import { openMenu, addBlockMenu, openBlockMenu, menuOpen, keepRow } from "./popover.js";

// What the table needs from the rest of the diary (key mode, the footer's mode label, moving on to the next card,
// the toast, vim's { and } from card to card, and whether the page is gliding to a card); app.js fills these in.
const host = { keysMode: () => "plain", setMode: () => {}, showMode: () => {}, crossTo: () => false, toast: () => {},
  hopCards: () => null, gliding: () => false, toToday: () => {} };
export function tableHost(h) { Object.assign(host, h); }

// ---- reading the markdown ----
const TABLE_LINE = /^ {0,3}\|/;
const DELIM_CELL = /^\s*:?-+:?\s*$/;
// The cells of a row as [from, to) offsets in the line, between unescaped pipes. The line starts with a pipe; the
// closing pipe may be missing (text after the last pipe is a cell too).
function rowCells(t) {
  const pipes = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "\\") { i++; continue; }
    if (t[i] === "|") pipes.push(i);
  }
  const cells = [];
  for (let k = 0; k + 1 < pipes.length; k++) cells.push({ from: pipes[k] + 1, to: pipes[k + 1] });
  const last = pipes.at(-1);
  if (last != null && t.slice(last + 1).trim()) cells.push({ from: last + 1, to: t.length });
  return cells;
}
function isDelim(t) {
  const cs = rowCells(t);
  return cs.length > 0 && cs.every((c) => DELIM_CELL.test(t.slice(c.from, c.to)));
}
// Every table in a day: a header line, a delimiter line with as many cells, then the lines that start with a pipe.
function findTables(doc) {
  const out = [];
  for (let n = 1; n < doc.lines; n++) {
    const h = doc.line(n);
    if (!TABLE_LINE.test(h.text)) continue;
    const d = doc.line(n + 1);
    const hc = rowCells(h.text).length;
    if (!hc || !TABLE_LINE.test(d.text) || !isDelim(d.text) || rowCells(d.text).length !== hc) continue;
    let end = n + 1;
    while (end < doc.lines && TABLE_LINE.test(doc.line(end + 1).text)) end++;
    out.push({ from: h.from, to: doc.line(end).to });
    n = end;
  }
  return out;
}
const cellsOf = (line) => rowCells(line).map((c) => line.slice(c.from, c.to).trim());
// A table's text → { grid (row 0 is the header), align } with every row as wide as the widest.
function parseTable(text) {
  const lines = text.split("\n");
  const head = cellsOf(lines[0]);
  const align = cellsOf(lines[1] || "").map((c) => (c.startsWith(":") && c.endsWith(":") && c.length > 1 ? "center"
    : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : ""));
  const rows = lines.slice(2).map(cellsOf);
  const cols = Math.max(1, head.length, ...rows.map((r) => r.length));
  const fill = (r, v = "") => { while (r.length < cols) r.push(v); return r; };
  return { grid: [fill(head), ...rows.map((r) => fill(r))], align: fill(align) };
}

// ---- writing it back ----
// A number, maybe with a sign, a currency and a short unit: 6.5 h, 7, 12 km, 30%, €4.50, 21:40
const NUM = /^[-+−±~≈]?\s?[$€£¥]?\d[\d.,:']*\s?(%|[\p{L}°µ]{1,4}\.?)?$/u;
function autoAlign(m) {
  return m.align.map((a, c) => {
    const vals = m.grid.slice(1).map((r) => r[c].trim()).filter(Boolean);
    const num = vals.length > 0 && vals.every((v) => NUM.test(v));
    if (num && !a) return "right";
    if (!num && a === "right") return "";
    return a;
  });
}
const width = (s) => [...s].length;
// The table as tidy lines: every column padded to its widest cell, numbers on the right.
function serialize(m) {
  const align = (m.align = autoAlign(m));
  const W = align.map((_, c) => Math.max(3, ...m.grid.map((r) => width(r[c]))));
  const pad = (s, c) => (align[c] === "right" ? " ".repeat(W[c] - width(s)) + s : s + " ".repeat(W[c] - width(s)));
  const row = (r) => `| ${r.map(pad).join(" | ")} |`;
  const rule = (a, w) => (a === "right" ? "-".repeat(w - 1) + ":" : a === "center" ? `:${"-".repeat(w - 2)}:`
    : a === "left" ? `:${"-".repeat(w - 1)}` : "-".repeat(w));
  return [row(m.grid[0]), `| ${align.map((a, c) => rule(a, W[c])).join(" | ")} |`, ...m.grid.slice(1).map(row)];
}
// Where cell c of line k starts in the joined lines, plus o characters into its text.
function caretIn(lines, k, c, o) {
  let pos = 0;
  for (let i = 0; i < k; i++) pos += lines[i].length + 1;
  const line = lines[k], cells = rowCells(line), cell = cells[Math.min(c, cells.length - 1)];
  if (!cell) return pos + line.length;
  const raw = line.slice(cell.from, cell.to), text = raw.trim();
  const start = cell.from + (text ? raw.length - raw.trimStart().length : 1);
  return pos + Math.min(start + o, cell.to - (cell.to < line.length ? 1 : 0));
}
// The cell under a caret at column `col` of a raw line: its index and how far into its text the caret is.
function caretCell(line, col) {
  const cells = rowCells(line);
  if (!cells.length) return { c: 0, o: 0 };
  for (let c = 0; c < cells.length; c++) {
    const { from, to } = cells[c];
    if (col <= to || c === cells.length - 1) {
      const raw = line.slice(from, to), lead = raw.length - raw.trimStart().length;
      return { c, o: Math.max(0, Math.min(col - from - lead, raw.length - lead)) };
    }
  }
  return { c: 0, o: 0 };
}
// A cell's markdown ↔ the text shown in it: an escaped pipe is a pipe, <br> a line break.
const shown = (raw) => raw.replace(/<br\s*\/?>/gi, "\n").replace(/\\\|/g, "|");
const stored = (text) => text.replace(/ /g, " ").replace(/\|/g, "\\|").replace(/\n/g, "<br>").trim();

// ---- state: where the tables are, and which one (if any) shows its markdown ----
const setMd = StateEffect.define();
// marks the table's own edits: they are tidy already and never switch a table to its markdown
const tableEdit = Annotation.define();
const at = (tables, p) => tables.find((t) => p >= t.from && p <= t.to);
const tableField = StateField.define({
  create(state) { return withDecos({ tables: findTables(state.doc), md: null }, state.doc, state.selection.main.head); },
  update(val, tr) {
    const tables = tr.docChanged ? findTables(tr.newDoc) : val.tables;
    let md = val.md == null ? null : tr.changes.mapPos(val.md, -1);
    for (const e of tr.effects) if (e.is(setMd)) md = e.value;
    const sel = tr.newSelection.main, head = sel.head;
    // typing on a table's lines (a table written by hand, a row typed under one) shows it as markdown while you type
    if (tr.docChanged && !tr.annotation(tableEdit) && (tr.isUserEvent("input") || tr.isUserEvent("delete"))) {
      const t = at(tables, head);
      if (t) md = t.from;
    }
    if (md != null) {
      const t = at(tables, md);
      md = t && head >= t.from && head <= t.to ? t.from : null;
    }
    if (!tr.docChanged && md === val.md && (md == null || !tr.selection)) return val;
    return withDecos({ tables, md }, tr.newDoc, head);
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decos),
});
const pipeMark = Decoration.mark({ class: "cm-tmd-pipe" });
function withDecos(val, doc, head) {
  const ds = [];
  for (const t of val.tables) {
    if (t.from !== val.md) {
      ds.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(t.from, t.to)), block: true }).range(t.from, t.to));
      continue;
    }
    const first = doc.lineAt(t.from).number, last = doc.lineAt(t.to).number, cur = doc.lineAt(head).number;
    for (let n = first; n <= last; n++) {
      const l = doc.line(n);
      const cls = "cm-tmd" + (n === first ? " cm-tmd-first" : "") + (n === first + 1 ? " cm-tmd-delim" : "") + (n === cur ? " cm-tmd-cur" : "");
      ds.push(Decoration.line({ class: cls }).range(l.from));
      if (n === first + 1) continue;
      for (let i = 0; i < l.text.length; i++) {
        if (l.text[i] === "\\") { i++; continue; }
        if (l.text[i] === "|") ds.push(pipeMark.range(l.from + i, l.from + i + 1));
      }
    }
    ds.push(Decoration.widget({ widget: new MdBar(), block: true, side: 1 }).range(t.to));
  }
  return { ...val, decos: Decoration.set(ds, true) };
}
const tablesOf = (state) => state.field(tableField, false)?.tables || [];
// Is this position on a table's lines? (The diary's other line styles leave those lines alone.)
export function inTable(state, pos) { return !!at(tablesOf(state), pos); }
const mdTable = (state) => {
  const f = state.field(tableField, false);
  return f && f.md != null ? at(f.tables, f.md) : null;
};

// Replaces a table's text with the smallest change that gets there (so Ctrl+Z steps through cell edits sensibly).
function replaceTable(view, t, next, userEvent, extra = {}) {
  const prev = view.state.sliceDoc(t.from, t.to);
  if (prev === next && !extra.selection && !extra.effects) return;
  let a = 0, z = 0;
  while (a < prev.length && a < next.length && prev[a] === next[a]) a++;
  while (z < prev.length - a && z < next.length - a && prev[prev.length - 1 - z] === next[next.length - 1 - z]) z++;
  view.dispatch({ changes: prev === next ? [] : { from: t.from + a, to: t.from + prev.length - z, insert: next.slice(a, next.length - z) },
    annotations: tableEdit.of(true), userEvent, ...extra });
}

// ---- the drawn table ----
const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON = {
  more: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  md: svg('<path d="M9 7 4 12l5 5M15 7l5 5-5 5"/>'),
  table: svg('<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M10 10v9"/>'),
  rowb: svg('<rect x="4" y="4" width="16" height="7" rx="2"/><path d="M12 15v6M9 18h6"/>'),
  colr: svg('<rect x="4" y="4" width="7" height="16" rx="2"/><path d="M15 12h6M18 9v6"/>'),
  minus: svg('<path d="M6 12h12"/>'),
  trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
};
const HINTS = {
  plain: [["Tab", "next cell"], ["↑↓←→", "move"], ["Enter", "new row"], ["Esc", "leave table"]],
  emacs: [["Tab", "next cell"], ["C-n C-p C-f C-b", "move"], ["Enter", "new row"], ["Esc", "leave table"]],
  normal: [["h j k l", "move"], ["i", "write"], ["o", "new row"], ["g.", "menu"], ["{ }", "card"], ["Esc", "leave table"]],
  insert: [["Tab", "next cell"], ["Enter", "new row"], ["Esc", "normal mode"]],
};

class TableWidget extends WidgetType {
  constructor(text) { super(); this.text = text; }
  eq(o) { return o.text === this.text; }
  get estimatedHeight() { return 74 + (this.text.split("\n").length - 2) * 50; }
  toDOM(view) {
    const dom = document.createElement("div");
    dom.className = "cm-tbl";
    setup(dom, view);
    fill(dom, parseTable(this.text));
    return dom;
  }
  // the same block takes the new text in place, so the cell being written in keeps its focus and caret
  updateDOM(dom, view) {
    if (!dom.__table) return false;
    dom.__view = view;
    fill(dom, parseTable(this.text));
    return true;
  }
  ignoreEvent() { return true; }
}

function setup(dom, view) {
  dom.__view = view;
  dom.setAttribute("role", "group");
  dom.setAttribute("aria-label", "Table");
  const box = document.createElement("div");
  box.className = "tbl-box";
  const table = document.createElement("table");
  const btn = (cls, label, icon) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = cls; b.tabIndex = -1; b.setAttribute("aria-label", label); b.innerHTML = icon;
    b.onmousedown = (e) => e.preventDefault();      // the cell being written in keeps its focus
    return b;
  };
  const more = btn("block-more", "Table menu (Ctrl+.)", ICON.more);
  more.onclick = () => openTableMenu(dom);
  const addCol = btn("tbl-addcol", "Add a column", ICON.plus);
  addCol.onclick = () => structural(dom, (m) => { addColumn(m, m.grid[0].length); return [0, m.grid[0].length - 1]; });
  const addRow = btn("tbl-addrow", "Add a row", ICON.plus);
  addRow.onclick = () => structural(dom, (m) => { m.grid.push(m.grid[0].map(() => "")); return [m.grid.length - 1, 0]; });
  const hint = document.createElement("div");
  hint.className = "tbl-hint";
  hint.setAttribute("aria-hidden", "true");
  box.append(table, more, addCol, addRow, hint);
  dom.append(box);
  Object.assign(dom, { __table: table, __more: more, __hint: hint, __rows: 0, __cols: 0 });

  dom.addEventListener("input", (e) => { const el = e.target.closest?.(".c"); if (el) commitCell(dom, el); });
  dom.addEventListener("keydown", (e) => onKey(e, dom));
  dom.addEventListener("focusin", (e) => { const el = e.target.closest?.(".c"); if (el) cellFocused(dom, el); });
  dom.addEventListener("focusout", (e) => {
    if (dom.__rebuilding) return;
    const to = e.relatedTarget;
    if (to && (dom.contains(to) || to.closest?.(".block-menu"))) return;
    setTimeout(() => { if (!dom.contains(document.activeElement) && !menuOpen()) stopEditing(dom); }, 0);
  });
  dom.addEventListener("mousedown", (e) => {
    const td = e.target.closest?.("td, th");
    if (!td || e.button !== 0) return;
    if (host.keysMode() === "vim") dom.__vim = "insert";     // a click in a cell starts writing there
    if (!e.target.closest(".c")) { e.preventDefault(); focusCell(dom, +td.dataset.g, +td.dataset.c, "end"); }
  });
  dom.addEventListener("mousemove", (e) => {
    const td = e.target.closest?.("td, th");
    if (td) dom.__hover = { g: +td.dataset.g, c: +td.dataset.c };
  });
  dom.addEventListener("paste", (e) => {
    if (!e.target.closest?.(".c")) return;
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData?.getData("text/plain") || "").replace(/\r?\n/g, " "));
  });
}

// Puts the table's text into the block: same shape → only the cells that changed; new shape → new rows and cells.
function fill(dom, m) {
  const rows = m.grid.length, cols = m.grid[0].length;
  const active = dom.contains(document.activeElement) && document.activeElement.classList.contains("c") ? document.activeElement : null;
  const was = active ? { g: +active.dataset.g, c: +active.dataset.c, o: caretOffset(active) } : null;
  if (rows !== dom.__rows || cols !== dom.__cols) {
    dom.__rebuilding = true;
    const head = document.createElement("thead"), body = document.createElement("tbody");
    m.grid.forEach((r, g) => {
      const tr = document.createElement("tr");
      r.forEach((v, c) => {
        const td = document.createElement(g ? "td" : "th");
        td.dataset.g = g; td.dataset.c = c;
        const el = document.createElement("div");
        el.className = "c"; el.dataset.g = g; el.dataset.c = c;
        el.setAttribute("contenteditable", "plaintext-only");
        el.setAttribute("aria-label", g ? `Row ${g}, column ${c + 1}` : `Column ${c + 1} title`);
        el.textContent = shown(v);
        td.append(el); tr.append(td);
      });
      (g ? body : head).append(tr);
    });
    dom.__table.replaceChildren(head, body);
    dom.__rows = rows; dom.__cols = cols;
    if (was) focusCell(dom, Math.min(was.g, rows - 1), Math.min(was.c, cols - 1), was.o);
    dom.__rebuilding = false;
  } else {
    for (const el of dom.__table.querySelectorAll(".c")) {
      const v = m.grid[+el.dataset.g][+el.dataset.c];
      if (stored(el.textContent) === v || (el === active && dom.__typing)) continue;
      el.textContent = shown(v);
      if (el === active) setCaret(el, Math.min(was.o, el.textContent.length));
    }
  }
  const align = autoAlign(m);     // numbers sit on the right even in a table typed elsewhere and not yet re-padded
  for (const td of dom.__table.querySelectorAll("td, th")) {
    td.classList.toggle("n", align[+td.dataset.c] === "right");
    td.classList.toggle("ctr", align[+td.dataset.c] === "center");
  }
}

// ---- carets inside a cell ----
function caretOffset(el) {
  const s = getSelection();
  if (!s.rangeCount || !el.contains(s.focusNode)) return el.textContent.length;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(s.focusNode, s.focusOffset);
  return r.toString().length;
}
function setCaret(el, off) {
  const s = getSelection(), r = document.createRange();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n, left = off, done = false;
  while ((n = walk.nextNode())) {
    if (left <= n.length) { r.setStart(n, left); done = true; break; }
    left -= n.length;
  }
  if (!done) { r.selectNodeContents(el); r.collapse(false); }
  r.collapse(true);
  s.removeAllRanges(); s.addRange(r);
}
const atStart = (el) => { const s = getSelection(); return s.isCollapsed && caretOffset(el) === 0; };
const atEnd = (el) => { const s = getSelection(); return s.isCollapsed && caretOffset(el) === el.textContent.length; };
// on the first (dir < 0) or last screen line of the cell's text
function onEdgeLine(el, dir) {
  const s = getSelection();
  if (!s.rangeCount || !el.textContent) return true;
  const r = s.getRangeAt(0).cloneRange();
  r.collapse(dir < 0);
  const rect = r.getClientRects()[0];
  if (!rect) return true;
  const box = el.getBoundingClientRect(), lh = parseFloat(getComputedStyle(el).lineHeight) || 30;
  return dir < 0 ? rect.top - box.top < lh * 0.7 : box.bottom - rect.bottom < lh * 0.7;
}

// ---- moving between cells ----
function cellEl(dom, g, c) { return dom.__table.querySelector(`.c[data-g="${g}"][data-c="${c}"]`); }
function focusCell(dom, g, c, where = "end") {
  const el = cellEl(dom, g, c);
  if (!el) return false;
  el.focus({ preventScroll: true });
  setCaret(el, where === "start" ? 0 : where === "end" ? el.textContent.length : where);
  if (!host.gliding()) el.parentElement.scrollIntoView({ block: "nearest" });   // a glide to this card brings it into view
  return true;
}
function cellFocused(dom, el) {
  const g = +el.dataset.g, c = +el.dataset.c;
  if (!dom.classList.contains("editing")) {
    // the editor's own cursor waits at the table's start: Ctrl+Z there puts a removed table back in view
    const view = dom.__view, t = tableOf(dom);
    if (t && (view.state.selection.main.head !== t.from || !view.state.selection.main.empty)) view.dispatch({ selection: { anchor: t.from } });
    if (host.keysMode() === "vim" && !dom.__vim) dom.__vim = "insert";
  }
  if (host.keysMode() !== "vim") dom.__vim = null;
  dom.classList.add("editing");
  for (const f of dom.__table.querySelectorAll(".focus")) f.classList.remove("focus");
  el.parentElement.classList.add("focus");
  dom.__act = { g, c };
  showKeys(dom);
}
function showKeys(dom) {
  const mode = host.keysMode();
  dom.classList.toggle("vim-normal", dom.__vim === "normal");
  const list = mode === "vim" ? HINTS[dom.__vim === "normal" ? "normal" : "insert"] : HINTS[mode] || HINTS.plain;
  const draw = (l) => { dom.__hint.innerHTML = l.map(([k, t]) => `<span><kbd>${k}</kbd>${t}</span>`).join(""); };
  draw(list);
  // in a narrow window the row would stick out of the card: the way to other cards is left out first
  if (list === HINTS.normal && dom.__hint.scrollWidth > dom.__hint.parentElement.clientWidth) draw(list.filter(([k]) => k !== "{ }"));
  host.setMode(mode === "vim" ? (dom.__vim === "normal" ? "normal" : "insert") : "plain");
}
function stopEditing(dom) {
  dom.classList.remove("editing", "vim-normal");
  for (const f of dom.__table.querySelectorAll(".focus")) f.classList.remove("focus");
  dom.__vim = null; dom.__pend = null; dom.__act = null; dom.__hop = null;
}
// The table this block draws, found from where the block sits in the editor.
function tableOf(dom) {
  const view = dom.__view;
  if (!dom.isConnected) return null;
  let pos;
  try { pos = view.posAtDOM(dom); } catch { return null; }
  return at(tablesOf(view.state), pos);
}
function blockAt(view, from) {
  for (const el of view.contentDOM.querySelectorAll(".cm-tbl")) {
    try { if (view.posAtDOM(el) === from) return el; } catch { /* not laid out */ }
  }
  return null;
}

function commitCell(dom, el) {
  const view = dom.__view, t = tableOf(dom);
  if (!t) return;
  const m = parseTable(view.state.sliceDoc(t.from, t.to));
  m.grid[+el.dataset.g][+el.dataset.c] = stored(el.textContent);
  dom.__typing = true;
  try { replaceTable(view, t, serialize(m).join("\n"), "input.type"); } finally { dom.__typing = false; }
}
// A change to the table's shape (rows, columns); fn edits the model and returns the cell to go to.
function structural(dom, fn, userEvent = "input") {
  const view = dom.__view, t = tableOf(dom);
  if (!t) return;
  const m = parseTable(view.state.sliceDoc(t.from, t.to));
  const go = fn(m);
  replaceTable(view, t, serialize(m).join("\n"), userEvent);
  const d = blockAt(view, t.from) || dom;
  if (go) {
    if (host.keysMode() === "vim" && go[3]) d.__vim = go[3];
    focusCell(d, Math.max(0, Math.min(go[0], d.__rows - 1)), Math.max(0, Math.min(go[1], d.__cols - 1)), go[2] || "end");
    showKeys(d);
  }
}
const addColumn = (m, c) => { for (const r of m.grid) r.splice(c, 0, ""); m.align.splice(c, 0, ""); };
const newRow = (m, g) => m.grid.splice(g, 0, m.grid[0].map(() => ""));

// Out of the table: below it (Esc, or down from the last row) or above it (up from the header row). Esc on a table
// with nothing under it makes a line there to write on, after a blank one (text right under a table would read as
// another row in markdown); the arrows run on into the next card instead.
function leave(dom, dir, esc = false) {
  const view = dom.__view, t = tableOf(dom);
  if (!t) return;
  const doc = view.state.doc, insert = dom.__vim === "insert";
  let anchor = null;
  if (dir > 0 && t.to < doc.length) anchor = t.to + 1;
  else if (dir < 0 && t.from > 0) anchor = t.from - 1;
  if (anchor == null && !esc) { stopEditing(dom); if (!host.crossTo(view, dir, insert)) refocus(dom); return; }
  stopEditing(dom);
  view.focus();
  if (anchor == null) {
    view.dispatch({ changes: { from: t.to, insert: "\n\n" }, selection: { anchor: t.to + 2 }, annotations: tableEdit.of(true), userEvent: "input", scrollIntoView: true });
  } else view.dispatch({ selection: { anchor }, annotations: tableEdit.of(true), scrollIntoView: true });
  syncVim(view, esc ? false : insert);
}
function refocus(dom) {
  const a = dom.__act || { g: 0, c: 0 };
  focusCell(dom, a.g, a.c);
}
// the editor's vim mode follows the table's: writing stays writing, normal stays normal
function syncVim(view, insert) {
  const cm = host.keysMode() === "vim" && getCM(view);
  if (cm) {
    const ins = !!cm.state.vim?.insertMode;
    if (insert && !ins) Vim.handleKey(cm, "i", "mapping");
    else if (!insert && ins) Vim.handleKey(cm, "<Esc>", "mapping");
  }
  host.showMode(view);
}
// Into a table from the text around it: the header row from above, the last row from below.
function enterTable(view, t, { fromBelow = false, g = null, c = 0, where = "end", vim = null } = {}) {
  const dom = blockAt(view, t.from);
  if (!dom) return false;
  if (host.keysMode() === "vim") dom.__vim = vim || (getCM(view)?.state.vim?.insertMode ? "insert" : "normal");
  return focusCell(dom, g ?? (fromBelow ? dom.__rows - 1 : 0), c, where);
}

// ---- keys inside a cell ----
function onKey(e, dom) {
  const el = e.target.closest?.(".c");
  if (!el || e.isComposing) return;
  const view = dom.__view, mode = host.keysMode();
  // Ctrl+[ and Ctrl+C are vim's other ways to press Escape (Ctrl+C still copies when something is selected)
  const asEsc = mode === "vim" && e.ctrlKey && !e.altKey && (e.key === "[" || (e.key === "c" && getSelection().isCollapsed));
  const k = asEsc ? "Escape" : e.key;
  const g = +el.dataset.g, c = +el.dataset.c, rows = dom.__rows, cols = dom.__cols;
  const ctrl = e.ctrlKey || e.metaKey;
  const done = () => { e.preventDefault(); e.stopPropagation(); };
  const move = (dg, dc, where = "end") => focusCell(dom, g + dg, c + dc, where);
  const next = () => (c + 1 < cols ? move(0, 1) : g + 1 < rows ? focusCell(dom, g + 1, 0) : false);
  const prev = () => (c > 0 ? move(0, -1) : g > 0 ? focusCell(dom, g - 1, cols - 1) : false);
  const down = () => (g + 1 < rows ? move(1, 0) : leave(dom, 1));
  const up = () => (g > 0 ? move(-1, 0) : leave(dom, -1));
  const history = (fn) => {
    const t = tableOf(dom);
    fn(view);
    const d = t && blockAt(view, t.from);
    if (d && d.__rows) { if (!d.contains(document.activeElement)) focusCell(d, Math.min(g, d.__rows - 1), Math.min(c, d.__cols - 1)); }
    else view.focus();
  };

  if (ctrl && k === ".") { done(); openTableMenu(dom); return; }
  if (ctrl && !e.altKey && (k === "z" || k === "Z")) { done(); history(e.shiftKey ? redo : undo); return; }
  if (ctrl && k === "y" && mode === "plain") { done(); history(redo); return; }
  if (ctrl && (k === "/" || k === "_") && mode === "emacs") { done(); history(undo); return; }

  if (mode === "vim" && dom.__vim === "normal") { done(); vimNormal(e, dom, el, { k, g, c, rows, cols, move, next, prev, down, up, history }); return; }

  if (k === "Escape" || (mode === "emacs" && ctrl && k === "g")) {
    done();
    if (mode === "vim" && dom.__vim === "insert") { dom.__vim = "normal"; showKeys(dom); return; }
    leave(dom, 1, true);
    return;
  }
  if (k === "Tab" && !ctrl) {
    done();
    if (e.shiftKey) prev();
    else if (!next()) structural(dom, (m) => { newRow(m, m.grid.length); return [m.grid.length - 1, 0]; });
    return;
  }
  if (k === "Enter" && !ctrl) {
    done();
    if (e.shiftKey) { insertBreak(el); return; }
    structural(dom, (m) => { newRow(m, g + 1); return [g + 1, 0]; });
    return;
  }
  if (e.shiftKey || e.altKey) return;
  const emacs = mode === "emacs" && e.ctrlKey;
  if (k === "ArrowLeft" || (emacs && k === "b")) {
    if (atStart(el)) { done(); prev(); } else if (emacs) { done(); getSelection().modify("move", "backward", "character"); }
  } else if (k === "ArrowRight" || (emacs && k === "f")) {
    if (atEnd(el)) { done(); if (!next()) leave(dom, 1); } else if (emacs) { done(); getSelection().modify("move", "forward", "character"); }
  } else if (k === "ArrowUp" || (emacs && k === "p")) {
    if (onEdgeLine(el, -1)) { done(); up(); } else if (emacs) { done(); getSelection().modify("move", "backward", "line"); }
  } else if (k === "ArrowDown" || (emacs && k === "n")) {
    if (onEdgeLine(el, 1)) { done(); down(); } else if (emacs) { done(); getSelection().modify("move", "forward", "line"); }
  } else if (emacs && k === "a") { done(); setCaret(el, 0); }
  else if (emacs && k === "e") { done(); setCaret(el, el.textContent.length); }
  else if (emacs && k === "d") { done(); document.execCommand("forwardDelete"); }
  else if (emacs && k === "h") { done(); document.execCommand("delete"); }          // backwards, as in the text
  else if (emacs && k === "k") {
    done();
    const s = getSelection();
    s.extend(...endOf(el));
    if (!s.isCollapsed) document.execCommand("delete");
  }
}
function endOf(el) {
  const r = document.createRange();
  r.selectNodeContents(el); r.collapse(false);
  return [r.endContainer, r.endOffset];
}
function insertBreak(el) {
  const o = caretOffset(el), t = el.textContent, s = getSelection();
  const end = s.rangeCount ? o + s.getRangeAt(0).toString().length : o;
  el.textContent = t.slice(0, Math.min(o, end)) + "\n" + t.slice(Math.max(o, end));
  setCaret(el, Math.min(o, end) + 1);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
// vim's normal mode inside a table: h j k l move between cells, i or a write, o opens a row, Esc leaves.
function vimNormal(e, dom, el, { k, g, c, rows, cols, move, next, prev, down, up, history }) {
  if (cardKey(e, k, dom)) return;
  const pend = dom.__pend;
  dom.__pend = null;
  const write = (where) => { dom.__vim = "insert"; if (where != null) setCaret(el, where); showKeys(dom); };
  if (e.ctrlKey && k === "r") return history(redo);
  if (k === "Escape") return leave(dom, 1, true);
  if (e.ctrlKey) return;
  if (pend === "g" && k === ".") return openTableMenu(dom);
  if (pend === "g" && k === "g") return focusCell(dom, 0, c);
  if (pend === "d" && k === "d") return rowRemove(dom, g);
  switch (k) {
    case "h": case "ArrowLeft": case "Backspace": return c > 0 && move(0, -1);
    case "l": case "ArrowRight": case " ": return c + 1 < cols && move(0, 1);
    case "j": case "ArrowDown": case "Enter": return down();
    case "k": case "ArrowUp": return up();
    case "w": case "e": return next();
    case "b": return prev();
    case "0": case "^": return focusCell(dom, g, 0);
    case "$": return focusCell(dom, g, cols - 1);
    case "G": return focusCell(dom, rows - 1, c);
    case "i": return write(null);
    case "I": return write(0);
    case "a": return write(null);
    case "A": return write(el.textContent.length);
    case "o": return structural(dom, (m) => { newRow(m, g + 1); return [g + 1, 0, "end", "insert"]; });
    case "O": return structural(dom, (m) => { newRow(m, Math.max(1, g)); return [Math.max(1, g), 0, "end", "insert"]; });
    case "u": return history(undo);
    case "g": case "d": dom.__pend = k; return;
    default:
  }
}
// { and } leave the table for the start of the previous / next card, with a count too (3}). After a key that waits for
// more (d}, y{, f}) they do nothing here: those never leave the card. dom.__hop holds what came before the brace:
// { n: the count typed so far, held: a key is waiting }. True when the key was all about this.
function cardKey(e, k, dom) {
  if (/^(Shift|AltGraph|Control|Alt|Meta|CapsLock)$/.test(k)) return true;      // on the way to the brace
  const was = dom.__hop || { n: 0, held: false };
  dom.__hop = null;
  // Ctrl+D / Ctrl+U (Ctrl+F / Ctrl+B) can't page inside a table: they leave it as } and { do, so reading by pages goes on
  if (e.ctrlKey && !e.altKey && !e.metaKey && !was.held && /^[dufb]$/.test(k)) { host.hopCards(dom.__view, /[df]/.test(k) ? 1 : -1, 1); return true; }
  if (e.metaKey || (e.ctrlKey && !e.altKey)) return false;     // a shortcut (AltGr can arrive as Ctrl and Alt together)
  if (/^[1-9]$/.test(k) || (k === "0" && was.n)) { dom.__hop = { n: Math.min(was.n * 10 + +k, 9999), held: was.held }; return k === "0"; }
  if (k === "{" || k === "}") { if (!was.held) host.hopCards(dom.__view, k === "}" ? 1 : -1, was.n || 1); }
  else if (was.held === "]" && k === "D") { host.toToday(dom.__view); return true; }        // ]D: to today, as from the text
  else if (!was.held && /^[dcygzrfFtTm"'`@q<>=[\]]$/.test(k)) dom.__hop = { n: 0, held: k };
  return false;
}
function rowRemove(dom, g) {
  if (g < 1) { host.toast("The title row stays; Delete table removes the whole table"); return; }
  structural(dom, (m) => { m.grid.splice(g, 1); return m.grid.length > 1 ? [Math.min(g, m.grid.length - 1), dom.__act?.c ?? 0] : [0, dom.__act?.c ?? 0]; }, "delete");
}

// ---- the ⋯ menu ----
// a row as words to keep in a list ("Keep this"): its cells, one after the other
const rowWords = (view, t, g) => (parseTable(view.state.sliceDoc(t.from, t.to)).grid[g] || []).map((c) => c.trim()).filter(Boolean).join(", ");
function openTableMenu(dom) {
  const view = dom.__view, t = tableOf(dom);
  if (!t) return;
  const a = dom.__act || dom.__hover || { g: dom.__rows - 1, c: 0 };
  const from = t.from;
  dom.__more.classList.add("open");
  const g = Math.min(a.g, dom.__rows - 1), c = Math.min(a.c, dom.__cols - 1);
  const live = () => blockAt(view, from) || dom;
  openMenu(dom.__more, [
    { label: "Copy as Markdown", key: "C", icon: ICON.copy, action: () => copyMarkdown(view, from) },
    { label: "Edit as Markdown", key: "M", icon: ICON.md, action: () => editAsMarkdown(view, from, g, c, live().__vim) },
    ...keepRow(view, rowWords(view, t, g), () => live().__more),
    "sep",
    { label: "Add row below", key: "R", icon: ICON.rowb, action: () => structural(live(), (m) => { newRow(m, g + 1); return [g + 1, 0]; }) },
    { label: "Add column right", key: "L", icon: ICON.colr, action: () => structural(live(), (m) => { addColumn(m, c + 1); return [g, c + 1]; }) },
    { label: "Remove this row", muted: true, disabled: g < 1, icon: ICON.minus, action: () => rowRemove(live(), g) },
    { label: "Remove this column", muted: true, disabled: dom.__cols < 2, icon: ICON.minus,
      action: () => structural(live(), (m) => { for (const r of m.grid) r.splice(c, 1); m.align.splice(c, 1); return [g, Math.max(0, c - 1)]; }, "delete") },
    "sep",
    { label: "Delete table", muted: true, icon: ICON.trash, action: () => deleteTable(view, from) },
  ], { label: "Table", onClose: () => dom.__more.classList.remove("open") });
}
// the same menu while the table shows its markdown (Ctrl+. or g. on its lines)
function openMdMenu(view) {
  const t = mdTable(view.state);
  if (!t) return false;
  const bar = [...view.contentDOM.querySelectorAll(".cm-tmd-bar")].find((b) => { try { return view.posAtDOM(b) >= t.to; } catch { return false; } });
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const k = line.number - view.state.doc.lineAt(t.from).number;
  const { c } = caretCell(line.text, view.state.selection.main.head - line.from);
  const g = k <= 1 ? 0 : k - 1, from = t.from;
  const md = (fn, userEvent = "input") => mdStructural(view, from, fn, userEvent);
  const cols = parseTable(view.state.sliceDoc(t.from, t.to)).grid[0].length;
  openMenu(bar?.querySelector(".tbl-done") || view.contentDOM, [
    { label: "Copy as Markdown", key: "C", icon: ICON.copy, action: () => copyMarkdown(view, from) },
    { label: "Show as table", key: "M", icon: ICON.table, action: () => showAsTable(view) },
    ...keepRow(view, rowWords(view, t, g), () => view.contentDOM.querySelector(".tbl-done")),
    "sep",
    { label: "Add row below", key: "R", icon: ICON.rowb, action: () => md((m) => { newRow(m, g + 1); return [g + 1, 0]; }) },
    { label: "Add column right", key: "L", icon: ICON.colr, action: () => md((m) => { addColumn(m, c + 1); return [g, c + 1]; }) },
    { label: "Remove this row", muted: true, disabled: g < 1, icon: ICON.minus, action: () => md((m) => { m.grid.splice(g, 1); return [Math.min(g, m.grid.length - 1), c]; }, "delete") },
    { label: "Remove this column", muted: true, disabled: cols < 2, icon: ICON.minus,
      action: () => md((m) => { for (const r of m.grid) r.splice(c, 1); m.align.splice(c, 1); return [g, Math.max(0, c - 1)]; }, "delete") },
    "sep",
    { label: "Delete table", muted: true, icon: ICON.trash, action: () => deleteTable(view, from) },
  ], { label: "Table" });
  return true;
}
addBlockMenu(openMdMenu);
// a drawn table at the editor's caret (the caret waits at a table's start while one of its cells is written in)
addBlockMenu((view) => {
  const t = at(tablesOf(view.state), view.state.selection.main.head);
  const d = t && !mdTable(view.state) && blockAt(view, t.from);
  if (!d) return false;
  openTableMenu(d);
  return true;
});

// A new empty table of two columns in place of from…to (the slash menu's Table row), drawn as a table at once with
// the cursor in its first title cell. Text that followed on the line goes under it, after a blank line (in markdown a
// line right under a table reads as another row).
export function insertTable(view, from, to) {
  // a header row and a 2 × 2 body: enough to start typing without adding rows first
  const lines = serialize({ grid: [["", ""], ["", ""], ["", ""]], align: ["", ""] });
  const doc = view.state.doc, line = doc.lineAt(to);
  const rest = doc.sliceString(to, line.to);
  const next = line.number < doc.lines ? doc.line(line.number + 1).text : "";
  let text = lines.join("\n");
  if (rest.trim()) text += "\n\n";
  else if (next.trim()) text += "\n";
  view.dispatch({ changes: { from, to: rest.trim() ? line.to - rest.trimStart().length : to, insert: text }, selection: { anchor: from },
    annotations: tableEdit.of(true), userEvent: "input", scrollIntoView: true });
  const go = () => {
    const t = at(tablesOf(view.state), from);
    return !!t && enterTable(view, t, { g: 0, c: 0, where: "end", vim: "insert" });
  };
  if (!go()) requestAnimationFrame(go);
}

async function copyMarkdown(view, from) {
  const t = at(tablesOf(view.state), from);
  if (!t) return;
  const text = view.state.sliceDoc(t.from, t.to) + "\n";
  // the clipboard API can wait on a permission that never comes (a webview, a headless browser): after a moment the
  // old copy command does it instead
  const late = new Promise((_, no) => setTimeout(() => no(new Error("slow")), 800));
  try { await Promise.race([navigator.clipboard.writeText(text), late]); } catch {
    const back = document.activeElement, ta = document.createElement("textarea");
    ta.value = text; ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove();
    back?.focus({ preventScroll: true });
  }
  host.toast("Table copied as Markdown");
}
function deleteTable(view, from) {
  const t = at(tablesOf(view.state), from);
  if (!t) return;
  const doc = view.state.doc;
  let a = t.from, z = t.to;
  if (z < doc.length) z += 1; else if (a > 0) a -= 1;
  view.focus();
  view.dispatch({ changes: { from: a, to: z }, selection: { anchor: a }, annotations: tableEdit.of(true), userEvent: "delete", scrollIntoView: true });
  syncVim(view, false);
  host.toast("Table deleted · Ctrl+Z brings it back");
}

// ---- markdown view ----
// The raw table, re-padded, with the caret at the end of the cell that was being written in.
function editAsMarkdown(view, from, g, c, vimMode) {
  const t = at(tablesOf(view.state), from);
  if (!t) return;
  const m = parseTable(view.state.sliceDoc(t.from, t.to));
  const lines = serialize(m), k = g ? g + 1 : 0;
  const caret = t.from + caretIn(lines, k, c, width(m.grid[g]?.[c] || ""));
  const d = blockAt(view, from);
  if (d) stopEditing(d);
  view.focus();
  replaceTable(view, t, lines.join("\n"), "input", { selection: { anchor: caret }, effects: setMd.of(t.from), scrollIntoView: true });
  syncVim(view, vimMode === "insert");
}
// Back to the table, in the cell the caret was in.
function showAsTable(view) {
  const t = mdTable(view.state);
  if (!t) return false;
  const head = view.state.selection.main.head, line = view.state.doc.lineAt(head);
  const k = line.number - view.state.doc.lineAt(t.from).number;
  const { c, o } = caretCell(line.text, head - line.from);
  const cm = host.keysMode() === "vim" && getCM(view);
  view.dispatch({ effects: setMd.of(null), annotations: tableEdit.of(true) });
  const nt = at(tablesOf(view.state), t.from) || t;
  const d = blockAt(view, nt.from);
  if (!d) return true;
  const g = k <= 1 ? 0 : k - 1, el = cellEl(d, Math.min(g, d.__rows - 1), Math.min(c, d.__cols - 1));
  enterTable(view, nt, { g: Math.min(g, d.__rows - 1), c: Math.min(c, d.__cols - 1), where: el ? Math.min(o, el.textContent.length) : "end",
    vim: cm ? (cm.state.vim?.insertMode ? "insert" : "normal") : null });
  return true;
}
// A change to the shape of a table shown as markdown; the caret goes to the start of the cell fn returns.
function mdStructural(view, from, fn, userEvent) {
  const t = at(tablesOf(view.state), from);
  if (!t) return;
  const m = parseTable(view.state.sliceDoc(t.from, t.to));
  const [g, c, o = 0] = fn(m);
  const lines = serialize(m);
  view.focus();
  replaceTable(view, t, lines.join("\n"), userEvent, { selection: { anchor: t.from + caretIn(lines, g ? g + 1 : 0, c, o) }, effects: setMd.of(t.from), scrollIntoView: true });
}
// The line under the caret in a markdown table: its index in the table (0 header, 1 rule, 2… rows) and the cell.
function mdPlace(state) {
  const t = mdTable(state);
  const sel = state.selection.main;
  if (!t || !sel.empty) return null;
  const line = state.doc.lineAt(sel.head);
  const k = line.number - state.doc.lineAt(t.from).number;
  return { t, k, line, ...caretCell(line.text, sel.head - line.from) };
}
const vimNormalIn = (view) => host.keysMode() === "vim" && !getCM(view)?.state?.vim?.insertMode;
// Enter on a row opens the next row; Enter on an empty row ends the table, like an empty list item ends a list.
function mdEnter(view) {
  if (vimNormalIn(view)) return false;
  const p = mdPlace(view.state);
  if (!p) return false;
  const m = parseTable(view.state.sliceDoc(p.t.from, p.t.to));
  const g = p.k <= 1 ? 0 : p.k - 1;
  if (g > 0 && m.grid[g].every((v) => !v)) {
    m.grid.splice(g, 1);
    const lines = serialize(m), text = lines.join("\n"), doc = view.state.doc;
    const after = p.t.to < doc.length;
    const end = p.t.from + text.length;
    view.dispatch({ changes: { from: p.t.from, to: p.t.to, insert: text + (after ? "" : "\n\n") },
      selection: { anchor: end + (after ? 1 : 2) }, annotations: tableEdit.of(true), userEvent: "input", scrollIntoView: true });
    return true;
  }
  mdStructural(view, p.t.from, (mm) => { newRow(mm, g + 1); return [g + 1, 0]; }, "input");
  return true;
}
// Tab / Shift+Tab: the next or previous cell (Tab in the last cell opens a new row)
function mdTab(view, dir) {
  if (vimNormalIn(view)) return false;
  const p = mdPlace(view.state);
  if (!p) return false;
  mdStructural(view, p.t.from, (m) => {
    const rows = m.grid.length, cols = m.grid[0].length;
    let g = p.k <= 1 ? 0 : p.k - 1, c = Math.min(p.c, cols - 1);
    if (dir > 0) { if (c + 1 < cols) c++; else { g++; c = 0; if (g >= rows) newRow(m, g); } }
    else if (c > 0) c--; else if (g > 0) { g--; c = cols - 1; }
    return [g, c, width(m.grid[g][c])];
  }, "select");
  return true;
}
function mdEscape(view) {
  if (host.keysMode() === "vim" && !vimNormalIn(view)) return false;
  return mdTable(view.state) && view.state.selection.main.empty ? showAsTable(view) : false;
}
class MdBar extends WidgetType {
  eq() { return true; }
  get estimatedHeight() { return 52; }
  toDOM(view) {
    const el = document.createElement("div");
    el.className = "cm-tmd-bar";
    el.innerHTML = '<div class="in"><div class="row"><span class="lbl">Markdown · columns line up as you type</span><button type="button" class="tbl-done">Show as table<kbd>Esc</kbd></button></div></div>';
    const b = el.querySelector("button");
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => { if (!view.hasFocus) view.focus(); showAsTable(view); };
    // the monospace face loads the first time a well shows: then the editor measures the lines again and redraws its
    // cursor (a change of letter widths alone doesn't move it)
    document.fonts?.load('15.5px "Atkinson Hyperlegible Mono"').then(() => requestAnimationFrame(() => {
      if (!view.dom.isConnected) return;
      view.requestMeasure();
      view.dispatch({ selection: view.state.selection, annotations: tableEdit.of(true) });
    }), () => {});
    return el;
  }
  ignoreEvent() { return true; }
}
// Typing on a markdown table's lines keeps its columns lined up: each change is re-padded at once, and the caret
// keeps its place in its cell (spaces typed before the caret stay until the next word).
const mdRepad = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(tableEdit) || !(tr.isUserEvent("input") || tr.isUserEvent("delete"))) return tr;
  const sel = tr.newSelection.main;
  if (!sel.empty || tr.newSelection.ranges.length > 1) return tr;
  const doc = tr.newDoc, t = at(findTables(doc), sel.head);
  if (!t) return tr;
  const text = doc.sliceString(t.from, t.to), lines = text.split("\n");
  const line = doc.lineAt(sel.head), k = line.number - doc.lineAt(t.from).number;
  const { c, o } = caretCell(line.text, sel.head - line.from);
  const m = parseTable(text);
  if (k !== 1) {
    const cell = rowCells(line.text)[c];
    if (cell) {
      const raw = line.text.slice(cell.from, cell.to), lead = raw.length - raw.trimStart().length;
      m.grid[k ? k - 1 : 0][c] = raw.slice(lead, lead + Math.max(raw.trim().length, o));
    }
  }
  const out = serialize(m), next = out.join("\n");
  if (next === text) return tr;
  return [tr, { changes: { from: t.from, to: t.to, insert: next }, selection: { anchor: t.from + caretIn(out, k, c, o) }, sequential: true }];
});

// Moving the editor's cursor onto a table (arrows, j k, a click beside it, Ctrl+Z bringing one back) goes into its
// cells: from above into the header row, from below into the last row.
const enterOnArrive = EditorView.updateListener.of((u) => {
  if (!(u.selectionSet || u.focusChanged) || !u.view.hasFocus) return;
  if (u.transactions.some((tr) => tr.annotation(tableEdit))) return;
  const sel = u.state.selection.main, f = u.state.field(tableField, false);
  if (!f || !sel.empty || u.state.selection.ranges.length > 1) return;       // (several: a vim block passing over the table)
  const t = at(f.tables, sel.head);
  if (!t || f.md === t.from) return;
  const fromBelow = u.startState.selection.main.head > t.to && !u.docChanged;
  setTimeout(() => {
    const v = u.view, s = v.state.selection.main;
    const now = at(tablesOf(v.state), s.head);
    if (!v.hasFocus || !now || !s.empty || mdTable(v.state)) return;
    enterTable(v, now, { fromBelow });
  }, 0);
});
// Backspace at the start of the line under a table goes into its last cell instead of joining that line onto the
// table (the blank line under a table stays: in markdown, text right under a table would read as another row);
// Delete at the end of the line above goes into its first cell.
function backIntoTable(view) {
  if (vimNormalIn(view)) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  if (sel.head !== line.from || line.number === 1) return false;
  const t = at(tablesOf(view.state), line.from - 1);
  if (!t || mdTable(view.state)) return false;
  const d = blockAt(view, t.from);
  if (d) enterTable(view, t, { fromBelow: true, c: d.__cols - 1, where: "end" });
  return true;
}
function forwardIntoTable(view) {
  if (vimNormalIn(view)) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  if (sel.head !== line.to || line.number === view.state.doc.lines) return false;
  const t = at(tablesOf(view.state), line.to + 1);
  if (!t || mdTable(view.state)) return false;
  return enterTable(view, t, { where: "start" });
}

const tableKeys = Prec.highest(keymap.of([
  { key: "Mod-.", run: (v) => openBlockMenu(v) },
  { key: "Escape", run: mdEscape },
  { key: "Enter", run: mdEnter },
  { key: "Tab", run: (v) => mdTab(v, 1) },
  { key: "Shift-Tab", run: (v) => mdTab(v, -1) },
  { key: "Backspace", run: backIntoTable },
  { key: "Delete", run: forwardIntoTable },
]));
// vim: g. opens the ⋯ menu of the block under the cursor, like Ctrl+.
Vim.defineAction("blockMenu", (cm) => { openBlockMenu(cm.cm6); });
Vim.mapCommand("g.", "action", "blockMenu", {}, { context: "normal" });

export const tables = [tableField, mdRepad, tableKeys, enterOnArrive];
