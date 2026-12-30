// Lines and links without their marks (Settings → Show marks: Never). The file keeps "# ", "~ ", "> ", "> [!feel] ", "---" and
// "[words](https://…)" as ever; the page draws what they mean, and here is what makes them behave as if they were not there:
//   lead    the mark a line begins with. The cursor never rests in it, and Backspace right after it makes the line plain
//   pause   a line of its own, one thing to stand on, like a photo
//   link    one step for the cursor, one character for vim
// Lists and tables have rules of their own (app.js, tables.js). With "Near the cursor" nothing here acts.
//
// Vim reads the text line by line through its editor (getLine): there a lead reads as spaces and a link or a pause as one
// long letter that nobody can type, each as long as it is in the file. So w, b, e, ^, I, J, cc, f and the rest find their
// places by themselves, and every place still is the place in the file.
import { Decoration, EditorView, keymap } from "@codemirror/view";
import { Annotation, EditorSelection, EditorState, Prec, StateField, Text, Transaction } from "@codemirror/state";
import { indentUnit } from "@codemirror/language";
import { CodeMirror, Vim, getCM } from "@replit/codemirror-vim";
import { cleanMarks } from "./clean.js";
import { QUOTE, feelCard, host, isPhoto, linkSpans } from "./blocks.js";
import { inTable } from "./tables.js";
import { vimAsked } from "./block.js";

// ---------------- what is hidden in a line ----------------
const LEADS = [/^#{1,3}\s/, /^~(?!~)\s/, /^>\s*\[!(?:feel|private|q)\]\s?/i, /^>(?!\s*\[!)\s?/];
const PAUSE = /^-{3,}\s*$/, NONE = { lead: 0, pause: false, links: [] };
const known = new Map();                 // (the same lines are asked about at every key)
export function hiddenIn(text) {
  let h = known.get(text);
  if (h) return h;
  if (/^\s*\|/.test(text) || isPhoto(text)) h = NONE;
  else if (PAUSE.test(text)) h = { lead: 0, pause: true, links: [] };
  else h = { lead: LEADS.reduce((n, re) => n || (re.exec(text) || [""])[0].length, 0), pause: false, links: text.length > 4000 ? [] : linkSpans(text) };
  if (known.size > 2000) known.clear();
  known.set(text, h);
  return h;
}
const hidden = (line) => hiddenIn(line.text);
// The link at a place, with its place in the document. (`edge`: its two ends count too)
export function linkAt(state, pos, edge = true) {
  const line = state.doc.lineAt(pos), p = pos - line.from;
  const l = hidden(line).links.find((s) => (edge ? p >= s.from && p <= s.to : p > s.from && p < s.to));
  return l ? { ...l, from: line.from + l.from, to: line.from + l.to } : null;
}
export const pauseAt = (state) => {
  const { main, ranges } = state.selection;
  if (!cleanMarks() || !main.empty || ranges.length > 1) return null;
  const line = state.doc.lineAt(main.head);
  return hidden(line).pause ? line : null;
};

// ---------------- a link while it is being written ----------------
// It stays as typed until the cursor leaves its end or a space comes after it.
const mine = Annotation.define();       // a change made here, or whole in itself: nothing below touches it
export const wholeLink = mine.of(true);
const inNormal = (cm) => !!cm?.state.vim && !cm.state.vim.insertMode;
export const beingWritten = StateField.define({
  create: () => null,
  update(was, tr) {
    const { doc, selection: { main, ranges } } = tr.state;
    if (!cleanMarks() || !main.empty || ranges.length > 1 || tr.annotation(mine)) return null;
    if (!tr.docChanged) return was && tr.selection && main.head !== tr.startState.selection.main.head ? null : was;
    if (!(tr.isUserEvent("input.type") || tr.isUserEvent("input.paste") || tr.isUserEvent("delete")) || inNormal(vimAsked())) return null;
    const line = doc.lineAt(main.head), p = main.head - line.from;
    const l = hidden(line).links.find((s) => s.from < p && (p <= s.to || (!s.named && !/\s/.test(line.text.slice(s.to, p)))));
    if (!l) return null;
    const from = line.from + l.from, old = was === null && tr.changes.invertedDesc.mapPos(from, 1);
    if (old !== false) {                  // it was a link already, and only what stands beside it changed
      const { doc: before } = tr.startState, there = before.lineAt(Math.min(old, before.length)), text = line.text.slice(l.from, l.to);
      if (hidden(there).links.some((s) => there.from + s.from === old && there.text.slice(s.from, s.to) === text)) return null;
    }
    return from;
  },
});
const writing = (state, at) => state.field(beingWritten, false) === at;

// ---------------- where the cursor may rest ----------------
// (vim's block cursor stands on a link, so in its normal and visual modes a place inside one is its beginning)
let placing = null;                     // the vim editor that is setting a selection just now
function rest(state, doc, pos, dir) {
  const line = doc.lineAt(pos), h = hidden(line), p = pos - line.from;
  if (h.pause) return p > 0 && inNormal(placing) ? line.from : p > 0 && p < line.length ? (dir < 0 ? line.from : line.to) : pos;
  if (p < h.lead && !inTable(state, line.from)) return line.from + h.lead;
  const l = h.links.find((s) => p > s.from && p < s.to);
  return !l || writing(state, line.from + l.from) ? pos : line.from + (dir < 0 || inNormal(placing) ? l.from : l.to);
}
const resting = EditorState.transactionFilter.of((tr) => {
  if (!cleanMarks() || !(tr.selection || tr.docChanged)) return tr;
  const doc = tr.newDoc, state = tr.startState, was = state.selection.main, moved = !tr.docChanged;
  // (a letter typed may just have made the link the cursor is in)
  const typed = tr.docChanged && (tr.isUserEvent("input.type") || tr.isUserEvent("delete")) && !inNormal(vimAsked());
  let same = true;
  const ranges = tr.newSelection.ranges.map((r) => {
    if (r.empty) {
      if (typed && r.head >= doc.lineAt(r.head).from + hidden(doc.lineAt(r.head)).lead) return r;
      const to = moved && state.field(beingWritten, false) !== null ? leave(state, doc, r.head, was.head) : rest(state, doc, r.head, moved && r.head < was.head ? -1 : 1);
      return to === r.head ? r : ((same = false), EditorSelection.cursor(to, r.assoc));
    }
    // What is selected holds whole links. Its beginning leaves out the line's own mark, unless whole lines are taken.
    const a = doc.lineAt(r.from), z = doc.lineAt(r.to), vim = placing?.state.vim;
    const all = r.from === a.from && !vim?.visualBlock && (z.number > a.number || (r.to === a.to && (r.anchor < r.head || vim?.visualLine)));
    // (three clicks take a line to where the next begins, which the mouse carried on to that one's words)
    const next = z.number > a.number && (r.to === z.from || (all && tr.isUserEvent("select.pointer") && r.to === z.from + hidden(z).lead));
    const from = all ? r.from : rest(state, doc, r.from, -1), to = next ? z.from : Math.max(from, inside(state, doc, r.to));
    if (from === r.from && to === r.to) return r;
    same = false;
    return r.anchor <= r.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from);
  });
  return same ? tr : [tr, { selection: EditorSelection.create(ranges, tr.newSelection.mainIndex), sequential: true }];
});
function inside(state, doc, pos) { const was = placing; placing = null; try { return rest(state, doc, pos, 1); } finally { placing = was; } }
// (away from the link just written: it is one step from now on)
function leave(state, doc, pos, was) {
  const l = linkAt(state, pos, false);
  return l ? (pos < was || inNormal(placing) ? l.from : l.to) : rest(state, doc, pos, pos < was ? -1 : 1);
}

// One step over each for CodeMirror's own moves and deletions, by the lines the cursor is in and beside.
const atom = Decoration.mark({});
function atoms(view) {
  const { state } = view, { doc } = state;
  if (!cleanMarks()) return Decoration.none;
  const out = [], seen = new Set();
  for (const r of state.selection.ranges) {
    const n = doc.lineAt(r.head).number;
    for (let i = Math.max(1, n - 1); i <= Math.min(doc.lines, n + 1); i++) {
      if (seen.has(i)) continue;
      seen.add(i);
      const line = doc.line(i), h = hidden(line);
      if (h.lead) out.push(atom.range(Math.max(0, line.from - 1), line.from + h.lead));
      if (h.pause) out.push(atom.range(line.from, Math.min(doc.length, line.to + 1)));
      for (const l of h.links) if (!writing(state, line.from + l.from)) out.push(atom.range(line.from + l.from, line.from + l.to));
    }
  }
  return Decoration.set(out, true);
}

// ---------------- what a change may do ----------------
// No change leaves half a mark behind, or one in the middle of a line where it would be seen.
const mending = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !cleanMarks() || tr.annotation(mine) || !/^(input|delete|move)/.test(tr.annotation(Transaction.userEvent) || "")) return tr;
  const state = tr.startState, { doc } = state, changes = [];
  let mended = false, asWords = false;
  tr.changes.iterChanges((from, to, _a, _z, put) => {
    const c = mend(state, doc, from, to, put.toString());
    if (!c) { mended = true; return; }
    asWords ||= !!c.named;
    mended ||= c.from !== from || c.to !== to || c.insert !== put.toString();
    changes.push(c);
  });
  if (!mended) return tr;
  // (two pieces may both have grown over the same link)
  for (let i = 1; i < changes.length; i++) if (changes[i].from < changes[i - 1].to) { changes[i - 1].to = Math.max(changes[i - 1].to, changes[i].to); changes[i - 1].insert += changes[i].insert; changes.splice(i--, 1); }
  const next = state.changes(changes), back = tr.changes.invertedDesc, at = (p) => next.mapPos(back.mapPos(p, 1), 1);
  return { changes: next, selection: tr.selection && EditorSelection.create(tr.newSelection.ranges.map((r) => EditorSelection.range(at(r.anchor), at(r.head))), tr.newSelection.mainIndex),
    effects: tr.effects, scrollIntoView: tr.scrollIntoView, userEvent: tr.annotation(Transaction.userEvent), annotations: asWords ? mine.of(true) : [] };
});
function mend(state, doc, from, to, insert) {
  const c = whole(state, doc, from, to, insert);
  return c && named(state, doc, c);
}
// An address runs on to the next space. So where words come to stand right after one, by typing there or by taking the
// space away, it is written as a link with its site for words: it looks the same, and the words stay beside it.
const spelled = (l) => `[${l.label}](${l.url.replaceAll(")", "%29")})`;
const runsOn = (l, text) => !hiddenIn(text).links.some((s) => s.from === l.from && s.to === l.to);
let grown = null;                       // { from, by }: how much longer that made the line, for vim's cursor
function named(state, doc, c) {
  const a = doc.lineAt(c.from), z = doc.lineAt(c.to), start = doc.sliceString(a.from, c.from), end = doc.sliceString(c.to, z.to), [first] = c.insert.split("\n");
  const l = hidden(a).links.findLast((s) => a.from + s.to <= c.from);
  let { from, insert } = c, put = null;
  if (l && !l.named && !writing(state, a.from + l.from) && runsOn(l, start + first + (first === insert ? end : ""))) {
    from = a.from + l.from;
    insert = spelled(l) + start.slice(l.to) + insert;
    put = { from: a.from + l.to, by: spelled(l).length - (l.to - l.from) };
  }
  if (c.insert && end) {                  // (and one that was put in before words)
    const at = c.insert.lastIndexOf("\n") + 1, tail = c.insert.slice(at), k = hiddenIn(tail).links.at(-1);
    if (k && !k.named && runsOn(k, tail + end)) insert = insert.slice(0, insert.length - tail.length + k.from) + spelled(k) + tail.slice(k.to);
  }
  if (put) grown = put;
  return insert === c.insert ? c : { from, to: c.to, insert, named: true };
}
function whole(state, doc, from, to, insert) {
  const a = doc.lineAt(from), z = to <= a.to ? a : doc.lineAt(to), ha = hidden(a), hz = hidden(z);
  if (inTable(state, a.from)) return { from, to, insert };
  const span = (h, line, p) => { const l = h.links.find((s) => p > line.from + s.from && p < line.from + s.to); return l && !writing(state, line.from + l.from) ? l : null; };
  // several lines put in beside other words: the first leaves its own mark behind, and a pause at their end stays a line
  if (from > a.from && insert.includes("\n")) {
    const first = insert.slice(0, insert.indexOf("\n")), h = hiddenIn(first);
    insert = insert.slice(h.pause ? first.length : h.lead);
    if (hiddenIn(insert.slice(insert.lastIndexOf("\n") + 1)).pause && to < z.to) insert += "\n";
  }
  if (from === to) {
    if (from === a.from && (ha.lead || ha.pause) && insert && !insert.trim() && !insert.includes("\n")) return null;     // (>> would bring the mark out)
    if (ha.pause && !insert.endsWith("\n") && !insert.startsWith("\n")) return { from: a.to, to: a.to, insert: `\n${insert}` };
    const l = span(ha, a, from);
    return l ? { from: a.from + l.to, to: a.from + l.to, insert } : { from, to, insert };
  }
  const old = doc.sliceString(from, to);
  if (insert.length === old.length && insert !== old && insert.toLowerCase() === old.toLowerCase()) return { from, to, insert: wordsOnly(doc, from, to, insert) };
  if (ha.pause && from < a.to && from > a.from) from = a.from;
  if (hz.pause && to < z.to && to > z.from) to = z.to;
  const l = span(ha, a, from), r = span(hz, z, to);
  if (l) from = a.from + l.from;
  if (r) to = z.from + r.to;
  // a whole line taken with its end, and words written over it: the line under it stays a line of its own
  if (z.number === a.number + 1 && from === a.from && to === z.from && insert && !insert.includes("\n") && (hz.lead || hz.pause)) return { from, to: a.to, insert };
  if (z.number > a.number) {
    const begins = insert === "" ? from === a.from : insert.endsWith("\n"), words = z.from + hz.lead;
    // the line below comes up beside other words: its mark goes. (Not up to an empty line's place: there it stays a line.)
    if (!begins) { if (hz.pause) { to = z.to; insert = insert.trim() && insert; } else if (to < words) to = words; }
    else if (hz.lead && to <= words) to = z.from;
    if (ha.pause && from === a.to && !insert.includes("\n") && doc.sliceString(to, z.to).trim()) { from = a.from; insert = insert.trimStart(); }
  }
  return { from, to, insert };
}
// ~, gu and gU: the words of a link change, not its address, nor a line's mark
function wordsOnly(doc, from, to, insert) {
  const keep = (a, z) => { a = Math.max(a, from); z = Math.min(z, to); if (a < z) insert = insert.slice(0, a - from) + doc.sliceString(a, z) + insert.slice(z - from); };
  for (let p = from; p <= to;) {
    const line = doc.lineAt(p), h = hidden(line);
    keep(line.from, line.from + h.lead);
    for (const l of h.links) keep(line.from + l.from + (l.named ? 1 + l.label.length : 0), line.from + l.to);
    p = line.to + 1;
  }
  return insert;
}

// ---------------- the keys ----------------
const normal = (view) => host.usesVim() && !getCM(view)?.state.vim?.insertMode;
const single = (view) => { const { main, ranges } = view.state.selection; return cleanMarks() && ranges.length === 1 && main.empty && !normal(view) ? main.head : -1; };
const go = (view, changes, anchor, userEvent) => { view.dispatch({ changes, ...(anchor == null ? {} : { selection: { anchor } }), scrollIntoView: true, userEvent, annotations: wholeLink }); return true; };
// The line of a pause goes, as a photo's does.
export function removeLine(view, line) {
  const { doc } = view.state;
  const c = line.number < doc.lines ? { from: line.from, to: line.to + 1 } : { from: Math.max(0, line.from - 1), to: line.to };
  return go(view, c, c.from, "delete");
}
// Backspace at the start of the words: they stay, as plain text. A feeling's further lines lose their "> " with it.
function unmark(view) {
  const head = single(view), { doc } = view.state;
  if (head < 0) return false;
  const line = doc.lineAt(head), { lead } = hidden(line);
  if (!lead || head !== line.from + lead || inTable(view.state, line.from)) return false;
  const changes = [{ from: line.from, to: head }], card = feelCard(doc, line.number);
  if (card && card.a !== line.number) return false;           // (a further line of it joins the one above, src/blocks.js)
  if (card) for (let n = card.a + 1; n <= card.z; n++) { const l = doc.line(n); changes.push({ from: l.from, to: l.from + QUOTE.exec(l.text)[0].length }); }
  return go(view, changes, null, "delete");
}
const onPause = (run) => (view) => { const line = single(view) >= 0 && pauseAt(view.state); return !!line && run(view, line); };
const underPause = (view, line, text = "") => go(view, { from: line.to, insert: `\n${text}` }, line.to + 1 + text.length, "input.type");
// Enter right before a heading's words gives an empty line over it, and on an empty one takes its mark away, as a list's.
function lineEnter(view) {
  const head = single(view);
  if (head < 0) return false;
  const line = view.state.doc.lineAt(head), { lead } = hidden(line);
  if (!lead || head !== line.from + lead || QUOTE.test(line.text) || inTable(view.state, line.from)) return false;
  if (!line.text.slice(lead).trim()) return /^[#~]/.test(line.text) && go(view, { from: line.from, to: line.to }, line.from, "delete");
  return go(view, { from: line.from, insert: "\n" }, head + 1, "input");
}
// "# " (or "~ ", "> ", "- "…) written at the start of a line that has a mark takes its place: another size of heading.
const RETYPED = /^(#{1,3}|~|>|[-*+]|\d{1,3}[.)])$/;
const markWritten = EditorView.inputHandler.of((view, from, to, text) => {
  const head = single(view);
  if (head < 0 || from !== to) return false;
  const line = view.state.doc.lineAt(from), { lead, pause } = hidden(line);
  if (pause) return !/\n/.test(text) && underPause(view, line, text);
  if (text !== " " || !lead || !/^[#~>]/.test(line.text) || /^>\s*\[!/.test(line.text) || feelCard(view.state.doc, line.number)) return false;
  const mark = line.text.slice(lead, from - line.from);
  if (!RETYPED.test(mark) || (line.text[0] === ">" && !/^[#~]/.test(mark))) return false;
  return go(view, { from: line.from, to: from, insert: `${mark} ` }, line.from + mark.length + 1, "input.type");
});
// A letter over a selection that ends where a line with a mark begins: the browser would bring that mark up as words.
const over = EditorView.domEventHandlers({
  beforeinput(e, view) {
    const { main, ranges } = view.state.selection, { data: text } = e;
    if (!cleanMarks() || e.inputType !== "insertText" || !text || main.empty || ranges.length > 1) return false;
    const z = view.state.doc.lineAt(main.to), { lead, pause } = hidden(z);
    if (main.from >= z.from || main.to > z.from + lead || !(lead || pause)) return false;
    const insert = () => view.state.update(view.state.replaceSelection(text), { userEvent: "input.type", scrollIntoView: true });
    if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, main.from, main.to, text, insert))) view.dispatch(insert());
    e.preventDefault();
    return true;
  },
});
const emacs = (run) => (view) => host.keysMode() === "emacs" && run(view);
const keys = Prec.highest(keymap.of([
  { key: "Backspace", run: onPause(removeLine) },
  { key: "Delete", run: onPause(removeLine) },
  { key: "Ctrl-h", run: emacs(onPause(removeLine)) },
  { key: "Ctrl-d", run: emacs(onPause(removeLine)) },
  { key: "Enter", run: onPause(underPause) },
  { key: "Enter", run: lineEnter },
  { key: "Backspace", run: unmark },
  { key: "Mod-Backspace", run: unmark },
  { key: "Ctrl-h", run: emacs(unmark) },
]));

// What the cursor stands on, for the looks: a pause is its own cursor, as a photo is; a link is it for a block cursor.
const standing = EditorView.editorAttributes.of(({ state }) => {
  if (!cleanMarks()) return null;
  if (pauseAt(state)) return { class: "cw-photo-on" };
  const { anchor, head } = state.selection.main, l = linkAt(state, Math.max(0, anchor < head ? head - 1 : head));
  const at = anchor < head ? head - 1 : head;
  return l && at >= l.from && at < l.to && !writing(state, l.from) ? { class: "cw-on-link" } : null;
});
// (last in the list: a selection is put right after every other rule has had its say)
export const lineExtensions = [resting, mending, beingWritten, EditorView.atomicRanges.of(atoms), keys, markWritten, over, standing];

// ---------------- vim ----------------
const LETTER = "ꀕ";                // (stands for a link or a pause; a letter, so that it is a word)
const P = CodeMirror.Pos, real = {};
const lineOf = (cm, n) => { const { doc } = cm.cm6.state; return n >= 0 && n < doc.lines ? doc.line(n + 1) : null; };
const shown = new Map();
function masked(state, line) {
  const h = hidden(line), open = state.field(beingWritten, false), text = line.text;
  if (!h.lead && !h.pause && !h.links.length) return text;
  if (h.pause) return LETTER.repeat(text.length);
  const plain = open === null || open === undefined || open < line.from || open > line.to;
  let t = plain && shown.get(text);
  if (t) return t;
  t = " ".repeat(h.lead) + text.slice(h.lead);
  for (const l of h.links) if (plain || line.from + l.from !== open) t = t.slice(0, l.from) + LETTER.repeat(l.to - l.from) + t.slice(l.to);
  if (plain) { if (shown.size > 2000) shown.clear(); shown.set(text, t); }
  return t;
}
// A place in vim's terms, by the whole of what it is in: the start (dir < 0) or the end of a link or a pause.
function edge(cm, { line: n, ch }, dir) {
  const line = lineOf(cm, n);
  if (!line) return ch;
  const h = hidden(line);
  if (h.pause) return dir < 0 ? 0 : line.length;
  const l = h.links.find((s) => ch > s.from && ch < s.to && !writing(cm.cm6.state, line.from + s.from));
  return l ? (dir < 0 ? l.from : l.to) : ch;
}
const leadOf = (cm, n) => { const line = lineOf(cm, n); return line ? hidden(line).lead : 0; };
// What an operator takes: whole links, and none of the line's mark while it stays within the line.
function tidy(cm, s, e) {
  const { vim } = cm.state, one = s.line === e.line, { main } = cm.cm6.state.selection, all = (!one || (vim.visualMode && vim.visualLine)) && !main.empty &&lineOf(cm, s.line)?.from === main.from;
  const least = all ? 0 : one || (vim.visualMode && !vim.visualLine) ? leadOf(cm, s.line) : 0;
  return [new P(s.line, Math.max(least, edge(cm, s, -1))), new P(e.line, e.ch > 0 ? Math.max(one ? least : 0, edge(cm, e, 1)) : e.ch)];
}
const before = (a, b) => a.line < b.line || (a.line === b.line && a.ch <= b.ch);
const wrap = (name, make) => { const old = real[name] = CodeMirror.prototype[name]; CodeMirror.prototype[name] = function (...args) { return cleanMarks() && this.state.vim ? make.call(this, old, ...args) : old.apply(this, args); }; };
const placed = function (old, ...args) { const was = placing; placing = this; try { return old.apply(this, args); } finally { placing = was; } };
let aside = null;                       // { line, ch, by }: what was put in after a link, further on than vim thought
wrap("getLine", function (old, n) { const line = lineOf(this, n); return line ? masked(this.cm6.state, line) : ""; });
wrap("getRange", function (old, s, e) { return old.apply(this, before(s, e) ? tidy(this, s, e) : [s, e]); });
wrap("replaceRange", function (old, text, s, e, source) {
  const run = (...args) => {
    grown = null;
    const line = lineOf(this, args[1].line)?.from, done = old.apply(this, args);
    if (grown && !aside) aside = { line: args[1].line, ch: grown.from - line, by: grown.by };
    else if (grown) aside.by += grown.by;
    grown = null;
    return done;
  };
  if (e && (e.line !== s.line || e.ch !== s.ch)) return run(text, ...(before(s, e) ? tidy(this, s, e) : [s, e]), source);
  const ch = edge(this, s, 1), by = lineOf(this, s.line) && !hidden(lineOf(this, s.line)).pause ? ch - s.ch : 0;
  if (by > 0) { aside = { line: s.line, ch: s.ch, by }; s = new P(s.line, ch); }
  return run(text, s, s, source);
});
wrap("setSelections", placed);
wrap("setCursor", function (old, line, ch) {
  if (typeof line === "object") ({ line, ch } = line);
  if (aside && aside.line === line && ch >= aside.ch) ch += aside.by;
  aside = null;
  return placed.call(this, old, line, ch);
});

// >> and <<: a line with a mark is moved in after it, where it shows, as any other line is.
function shift(view, more) {
  const { state } = view, { doc } = state, unit = state.facet(indentUnit), changes = [];
  let own = false;
  for (const r of state.selection.ranges) for (let n = doc.lineAt(r.from).number; n <= doc.lines && doc.line(n).from <= r.to; n++) {
    const line = doc.line(n), { lead, pause } = hidden(line), from = line.from + lead, words = line.text.slice(lead);
    if (pause || (n > doc.lineAt(r.from).number && r.to === line.from)) continue;
    own ||= lead > 0;
    if (more) { if (words.trim()) changes.push({ from, insert: unit }); }
    else changes.push({ from, to: from + new RegExp(`^(?:\t| {0,${unit.length}})`).exec(words)[0].length });
  }
  if (own) view.dispatch({ changes, userEvent: more ? "input.indent" : "delete.dedent", annotations: wholeLink });
  return own;
}
wrap("indentMore", function (old) { return shift(this.cm6, true) || old.call(this); });
wrap("indentLess", function (old) { return shift(this.cm6, false) || old.call(this); });

// / ? n N * and :s look at what is seen: not at a line's mark, nor at an address, and a link is one place however often it
// has the word. :s changes a link's words and leaves its address.
const UNSEEN = "\uE000", seenDocs = new WeakMap();
function seenDoc(state) {
  const { doc } = state;
  let seen = seenDocs.get(doc);
  if (seen) return seen;
  const lines = [];
  for (const text of doc.iterLines()) {
    const h = hiddenIn(text), hide = (t, a, z) => t.slice(0, a) + UNSEEN.repeat(z - a) + t.slice(z);
    let t = h.pause ? UNSEEN.repeat(text.length) : hide(text, 0, h.lead);
    for (const l of h.links) { const a = l.named ? l.from + 1 : text.indexOf(l.label, l.from), z = a + l.label.length; t = hide(hide(t, l.from, a), z, l.to); }
    lines.push(t);
  }
  seenDocs.set(doc, (seen = Text.of(lines)));
  return seen;
}
let starred = "";                       // the words of the link * was pressed on
wrap("getSearchCursor", function (old, query, pos) {
  const cm = this, view = cm.cm6;
  if (query.source.includes(LETTER)) {
    starred = linkAt(view.state, view.state.selection.main.head)?.label || starred;
    query = new RegExp(starred.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
  // (a line begins, for ^, where its words do)
  const begins = query.source.startsWith("^");
  if (begins) query = new RegExp(`^${UNSEEN}*(?:${query.source.slice(1)})`, query.flags);
  const line = (p) => view.state.doc.lineAt(p);
  let lead = 0, put = null;
  const inner = old.call({ cm6: { state: { get doc() { const doc = seenDoc(view.state); return put ? { lineAt: (p) => doc.lineAt(Math.min(p, doc.length)) } : doc; } }, dispatch: (tr) => put(tr.changes) } }, query, pos);
  const range = () => { const f = inner.from(), t = inner.to(); return f && [cm.indexFromPos(f), cm.indexFromPos(t)]; };
  const seen = () => { const [f, t] = range(), s = seenDoc(view.state).sliceString(f, t), link = linkAt(view.state, f, false) || linkAt(view.state, t, false);
    // hidden signs alone are no match, and neither is a part of a link that is not within its words
    if (!s) return f - line(f).from >= hidden(line(f)).lead && !link;
    if (begins && f === line(f).from && t === f + hidden(line(f)).lead) return true;
    return !!s.replaceAll(UNSEEN, "") && (!link || (f >= link.from && t <= link.to && !s.includes(UNSEEN)) || (f <= link.from && t >= link.to)); };
  const start = (p) => { const l = line(p), at = Math.max(p, l.from + hidden(l).lead); return linkAt(view.state, at, false)?.from ?? at; };
  const find = (back, whole) => {
    const last = whole && inner.from() ? start(range()[0]) : -1;
    let m;
    while ((m = inner.find(back))) if (seen() && !(whole && m[0] && linkAt(view.state, range()[0]) && start(range()[0]) === last)) break;
    return m;
  };
  return {
    find: (back) => find(back, true), findNext: () => find(false), findPrevious: () => find(true),
    from: () => inner.from() && cm.posFromIndex(start(range()[0])),
    to: () => inner.to(),
    // what is put in for a match: with the signs that belong to it, where all of a link was matched
    get match() {
      const m = inner.match;
      if (!m) return m;
      const at = range()[0];
      return Object.assign(m.map((g) => (g?.includes(UNSEEN) ? view.state.doc.sliceString(at + m[0].indexOf(g), at + m[0].indexOf(g) + g.length).slice(m[0].startsWith(g) ? lead = Math.max(0, start(at) - at) : 0) : g)), { index: m.index });
    },
    replace(text) {
      const [f, t] = range(), l = linkAt(view.state, f), own = l && f >= l.from && t <= l.to && !(f === l.from && t === l.to);
      if (own && !l.named) return;                    // (an address is not words)
      if (own) text = text.replace(/[[\]\n]/g, "");
      const none = own && f === l.from + 1 && t === f + l.label.length && !text;      // (all its words taken: the link goes)
      lead = Math.max(0, line(f).from + hidden(line(f)).lead - f);
      put = (c) => view.dispatch({ changes: none ? { from: l.from, to: l.to } : { from: c.from + lead, to: Math.max(c.from + lead, c.to), insert: c.insert.slice(lead) },
        userEvent: "input.type.compose", annotations: own ? wholeLink : [] });
      try { inner.replace(UNSEEN.repeat(lead) + text); } finally { put = null; }
    },
  };
});

// h and l (x, X, s, ~ and their counts) take a link as one step and stop at the first of the words, as 0 does.
const characters = (cm, head, { forward, repeat }) => {
  if (!cleanMarks()) return new P(head.line, head.ch + (forward ? repeat : -repeat));
  const end = lineOf(cm, head.line).length, least = leadOf(cm, head.line);
  let ch = edge(cm, head, forward ? 1 : -1);
  if (forward) for (let i = ch === head.ch ? 0 : 1; i < repeat && ch < end; i++) ch = edge(cm, new P(head.line, ch + 1), 1);
  else for (let i = 0; i < repeat && ch > least; i++) ch = edge(cm, new P(head.line, ch - 1), -1);
  return new P(head.line, Math.max(ch, least));
};
Vim.defineMotion("moveByCharacters", characters);
Vim.defineMotion("moveToStartOfLine", (cm, head) => new P(head.line, cleanMarks() ? leadOf(cm, head.line) : 0));
// e from a link goes on to the end of the next word: the link's own end is where the cursor is already
Vim.defineMotion("cwWordEnd", function (cm, head, args, vim, input) {
  const to = cleanMarks() ? edge(cm, new P(head.line, head.ch + 1), 1) : 0;
  return this.moveByWords(cm, to > head.ch + 1 && !vim.inputState?.operator && !input?.operator ? new P(head.line, to - 1) : head, args, vim, input);
});
// r puts one letter for a link, not one for each sign of its address.
Vim.defineAction("cwReplace", function (cm, args, vim) {
  const c = args.selectedCharacter, view = cm.cm6, { from, to } = view.state.selection.main;
  if (!cleanMarks() || !c || c === "\n" || vim.visualBlock) return this.replace(cm, args, vim);
  if (!vim.visualMode) {
    const at = cm.getCursor(), step = (p, repeat) => characters(cm, p, { forward: true, repeat }), end = step(at, args.repeat);
    if (end.ch <= at.ch) return;
    if (!cm.getLine(at.line).slice(at.ch, end.ch).includes(LETTER)) return this.replace(cm, args, vim);
    let n = 0;
    for (let p = at; p.ch < end.ch; n++) p = step(p, 1);
    cm.replaceRange(c.repeat(n), at, end);
    return cm.setCursor(at.line, at.ch + n - 1);
  }
  const { doc } = view.state, start = cm.posFromIndex(from);
  let text = "";
  for (let p = from; p <= to;) {
    const line = doc.lineAt(p), a = Math.max(p - line.from, hidden(line).lead), z = Math.min(to, line.to) - line.from;
    text += line.text.slice(p - line.from, a) + masked(view.state, line).slice(a, z).replace(new RegExp(`${LETTER}+|[\uD800-\uDBFF][\uDC00-\uDFFF]|.`, "g"), c);
    if (to > line.to) text += "\n";
    p = line.to + 1;
  }
  cm.replaceSelections([text]);
  cm.setCursor(start);
  Vim.exitVisualMode(cm, false);
});
// (called with vim's other keys)
export function vimLineKeys() {
  Vim.mapCommand("r<character>", "action", "cwReplace", {}, { isEdit: true });
  for (const [key, bigWord] of [["e", false], ["E", true]]) Vim.mapCommand(key, "motion", "cwWordEnd", { forward: true, wordEnd: true, bigWord, inclusive: true });
  // On a pause there is nothing to take but the pause: x is dd there, and s is cc.
  const handleKey = Vim.handleKey.bind(Vim), AS = { x: "dd", X: "dd", D: "dd", J: "dd", "<Del>": "dd", s: "cc", C: "cc" };
  Vim.handleKey = (cm, key, origin) => {
    const { vim } = cm.state, input = vim?.inputState;
    aside = null;
    // Lines that something was put over (V, then p) are whole lines to put back: the package keeps them as words, and a
    // mark would come to stand among others.
    if ((key === "p" || key === "P") && vim?.visualLine && vim.visualMode && cleanMarks()) {
      const own = Vim.getRegisterController().unnamedRegister, was = own.toString(), done = handleKey(cm, key, origin), text = own.toString();
      if (!vim.visualMode && !own.linewise && text !== was) own.setText(`${text}\n`, true);
      return done;
    }
    if (AS[key] && vim && !vim.insertMode && !vim.visualMode && !input.operator && /^\d*$/.test([...(input.keyBuffer || [])].join("")) && !vim.expectLiteralNext && pauseAt(cm.cm6.state) && !(key === "J" && cm.getCursor().line === cm.lastLine())) {
      input.prefixRepeat = []; input.keyBuffer = [];
      const as = AS[key];
      handleKey(cm, as[0], origin);
      return handleKey(cm, as[1], origin);
    }
    return handleKey(cm, key, origin);
  };
}
