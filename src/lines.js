// Lines and links without their marks (Settings → Show marks: Never). The file keeps "# ", "~ ", "> ", "> [!feel] ", "---" and
// "[words](https://…)" as ever; the page draws what they mean, and here is what makes them behave as if they were not there:
//   lead    the mark a line begins with. The cursor never rests in it, and Backspace right after it makes the line plain
//   pause   a line of its own, one thing to stand on, like a photo
//   link    one step for the cursor, one character for vim
// Lists and tables have rules of their own (app.js, tables.js). With "Near the cursor" nothing here acts.
//
// Vim reads the text line by line through its editor (getLine): there a lead reads as spaces and a link or a pause as one
// long letter that nobody can type, each as long as it is in the file. So ^, I, J, cc, f and the rest find their places by
// themselves, and every place still is the place in the file. Words are told apart here (wordsOf): a link is one of its own,
// whatever stands beside it. What an operator takes is the file's own text (getRange), never the spaces.
import { Decoration, EditorView, keymap } from "@codemirror/view";
import { Annotation, EditorSelection, EditorState, Prec, StateField, Text, Transaction, findClusterBreak } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { CodeMirror, Vim, getCM } from "@replit/codemirror-vim";
import { cleanMarks } from "./clean.js";
import { PRIVATE } from "./private.js";
import { QUOTE, feelCard, host, isPhoto, linkSpans } from "./blocks.js";
import { inTable } from "./tables.js";
import { vimAsked } from "./block.js";
import { noteRead } from "./registers.js";
import { asTyped, cutLook, effectsIn, joinLooks, lookAt, putLook, relook } from "./styles.js";

// ---------------- what is hidden in a line ----------------
const LEADS = [PRIVATE, /^#{1,3}\s/, /^~(?!~)\s/, /^>\s*\[!(?:feel|q)\]\s?/i, /^>(?!\s*\[!)\s?/];
const PAUSE = /^-{3,}\s*$/, NONE = { lead: 0, pause: false, links: [] };
const known = new Map();                 // (the same lines are asked about at every key)
export function hiddenIn(text) {
  let h = known.get(text);
  if (h) return h;
  if (/^\s*\|/.test(text) || isPhoto(text)) h = NONE;
  else if (PAUSE.test(text)) h = { lead: 0, pause: true, links: [] };
  else h = { lead: LEADS.reduce((n, re) => n || (re.exec(text) || [""])[0].length, 0), pause: false, links: text.length > 4000 ? [] : linkSpans(text, true) };
  if (known.size > 2000) known.clear();
  known.set(text, h);
  return h;
}
const hidden = (line) => hiddenIn(line.text);
// The link at a place, with its place in the document. (`edge`: its two ends count too)
export function linkAt(state, pos, edge = true) {
  const line = state.doc.lineAt(pos), p = pos - line.from;
  const { links } = hidden(line), l = edge ? links.find((s) => p >= s.from && p < s.to) || links.find((s) => p === s.to) : links.find((s) => p > s.from && p < s.to);      // (between two: the one that begins there)
  return l ? { ...l, from: line.from + l.from, to: line.from + l.to } : null;
}
export const pauseAt = (state) => {
  const { main, ranges } = state.selection;
  if (!cleanMarks() || !main.empty || ranges.length > 1) return null;
  const line = state.doc.lineAt(main.head);
  return hidden(line).pause ? line : null;
};

// ---------------- a link while it is being written ----------------
// It stays as typed until the cursor leaves its end or a space comes after it. One that is pasted is whole at once.
const mine = Annotation.define();       // a change made here, or whole in itself: nothing below touches it
export const wholeLink = mine.of(true);
const inNormal = (cm) => !!cm?.state.vim && !cm.state.vim.insertMode;
export const beingWritten = StateField.define({
  create: () => null,
  update(was, tr) {
    const { doc, selection: { main, ranges } } = tr.state;
    if (!cleanMarks() || !main.empty || ranges.length > 1 || tr.annotation(mine)) return null;
    if (!tr.docChanged) return was !== null && tr.selection && main.head !== tr.startState.selection.main.head ? null : was;
    if (!(tr.isUserEvent("input.type") || tr.isUserEvent("delete")) || inNormal(vimAsked())) return null;
    const line = doc.lineAt(main.head), p = main.head - line.from;
    const l = hidden(line).links.find((s) => s.from < p && (p <= s.to || (!s.named && !/\s/.test(line.text.slice(s.to, p)))));
    if (!l) return null;
    let once = false;                     // (put in as one piece: pasted, or written again by vim's .)
    tr.changes.iterChanges((_a, _z, a, z) => { once ||= a <= line.from + l.from && z >= line.from + l.to; });
    if (once) return null;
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
// By the writer's hand, not from the disk or another window. (The Emacs keys say nothing of themselves.)
const byKeys = (tr) => { const by = tr.annotation(Transaction.userEvent); return by ? /^(input|delete|move)/.test(by) : host.keysMode() === "emacs" && globalThis.event?.type === "keydown"; };

// A private day stays private under any key. Its line's mark goes only with "Make readable again", or when the whole line is
// deleted on purpose: selected, or by dd. Any other change that would take or break the mark passes it over.
const unlock = Annotation.define();
export const readable = unlock.of(true);
const linesOf = function* (doc, from, to) { for (let n = doc.lineAt(from).number, z = doc.lineAt(to).number; n <= z; n++) yield doc.line(n); };
const locks = (doc, from, to) => [...linesOf(doc, from, to)].reduce((n, l) => n + PRIVATE.test(l.text), 0);
let pressed = "", byLines = false;      // the key vim is acting on, and whether whole lines were selected then (V)
let chosen = false;                     // whether anything was selected before the key (Alt+D in Emacs and Ctrl+W in vim select for themselves)
const choosing = EditorView.domEventObservers({ keydown: (e, view) => { chosen = !view.state.selection.main.empty; } });
function onPurpose(state, from, to) {
  const vim = vimAsked()?.state.vim, last = vim?.lastEditInputState, { main } = state.selection;
  // (Delete and Backspace on a selection are the page's own, and pass vim by)
  if (inNormal(vimAsked()) && (pressed || !vim.visualMode)) return vim.visualMode ? /^[dx.]$/.test(pressed) || (/^[DX]$/.test(pressed) && byLines) : /^[d.]$/.test(pressed) && last?.operator === "delete" && last.motion === "expandToLine";
  return (chosen || globalThis.event?.type !== "keydown") && !main.empty && [...linesOf(state.doc, from, to)].every((l) => !PRIVATE.test(l.text) || (main.from <= l.from && main.to >= l.to));
}
// Whole lines go with the line end after them or, at the end of the day, the one before: the line on its other side is not touched
function wholeLines(doc, from, to) {
  const a = doc.lineAt(from), z = doc.lineAt(to);
  return from === to ? [from, to] : from === a.from && to === z.from ? [from, to - 1] : from === a.to && to === z.to ? [from + 1, to] : [from, to];
}
// What is left of a piece to delete, without the private marks in it and the line ends before them.
function around(doc, from, to, lines) {
  const out = [];
  let a = from, met = false;
  for (const line of linesOf(doc, from, to)) {
    const mark = PRIVATE.exec(line.text)?.[0].length, start = Math.max(0, line.from - 1), end = line.from + mark;
    if (!mark || from >= end || to <= start) continue;
    met = true;
    if (lines && a < line.from && a === doc.lineAt(a).from) out.push([a, line.from]);      // (whole lines go with their ends)
    else if (a < start) out.push([a, start]);
    a = Math.max(a, end);
  }
  if (!met) return null;
  if (to > a && to === doc.lineAt(to).from) to--;      // (the line below does not come up to it)
  if (a < to) out.push([a, to]);
  return out;
}
const guarding = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !cleanMarks() || tr.annotation(unlock) || !byKeys(tr)) return tr;
  const state = tr.startState, { doc } = state, changes = [];
  const kept = [];
  let was = 0, now = 0, asWords = false;
  tr.changes.iterChanges((a, b, c, d) => { was += locks(doc, a, b); now += locks(tr.newDoc, c, d); });
  if (now >= was) return tr;
  const whole = /^delete\.(line|cut)/.test(tr.annotation(Transaction.userEvent) || "");
  tr.changes.iterChanges((from, to, _a, _z, put) => {
    let insert = put.toString();
    const line = doc.lineAt(from), mark = PRIVATE.exec(line.text)?.[0].length || 0;
    if (from === to) return changes.push({ from: mark && from < line.from + mark && !insert.endsWith("\n") ? line.from + mark : from, insert });
    const left = around(doc, from, to, !insert), piece = insert ? [from, to] : wholeLines(doc, from, to), covered = left && [...linesOf(doc, ...piece)].every((l) => !PRIVATE.test(l.text) || (l.from >= from && l.to <= to));
    if (!left || (covered && !insert && (whole || onPurpose(state, ...piece)))) return changes.push({ from, to, insert });
    const at = mark && from < line.from + mark ? line.from + mark : from;
    if (at > from && !insert.includes("\n")) insert = insert.slice(hiddenIn(insert).lead);
    if (at > line.from) insert = inLine(at > from ? insert.replace(/\n$/, "") : insert);      // (what was at the line's start is put after the mark, in the same line)
    if (insert.trim()) {                 // (and what it comes to stand beside is looked at again)
      const cut = left.findIndex(([a]) => a === at), c = mend(state, doc, at, cut < 0 ? at : left.splice(cut, 1)[0][1], insert);
      asWords ||= !!c?.named;
      if (c) { changes.push({ from: c.from, to: c.to, insert: c.insert }); if (c.kept) kept.push(c.kept); }
    }
    for (const [a, b] of left) changes.push({ from: a, to: b });
  });
  const next = state.changes(changes);
  if (next.empty) { stays(); return []; }
  return instead(tr, next, tr.annotation(mine) || asWords, kept);
});
// The change `next` in place of a transaction's own, with all else that it said. Bold and the like go with the words (styles.js),
// also with an address that is spelled out now (`kept`: { from, to: that and what stood after it, link: its length, text }).
function instead(tr, next, whole, kept) {
  const back = tr.changes.invertedDesc, at = (p) => next.mapPos(back.mapPos(p, 1), 1), step = tr.annotation(isolateHistory);
  const looks = kept.map(({ from, to, link, text }) => {
    const look = lookAt(tr.startState, [[from, to]]), bits = cutLook(look, 0, link).runs.reduce((b, r) => b | r.bits, 0);
    return putLook(joinLooks({ text, runs: bits ? [{ from: 0, to: text.length, bits }] : [], lines: [] }, cutLook(look, link, to - from)), next.mapPos(from, -1));
  });
  return { changes: next, selection: tr.selection && EditorSelection.create(tr.newSelection.ranges.map((r) => EditorSelection.range(at(r.anchor), at(r.head))), tr.newSelection.mainIndex),
    effects: [...effectsIn(tr, next), ...looks], scrollIntoView: tr.scrollIntoView, userEvent: tr.annotation(Transaction.userEvent), annotations: [whole ? wholeLink : [], step ? isolateHistory.of(step) : []].flat() };
}
const stays = () => queueMicrotask(() => host.toast?.("This day stays private. /private makes it readable"));

// No change leaves half a mark behind, or one in the middle of a line where it would be seen.
const mending = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !cleanMarks() || tr.annotation(mine) || !byKeys(tr)) return tr;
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
  return instead(tr, state.changes(changes), asWords, changes.flatMap((c) => c.kept || []));
});
function mend(state, doc, from, to, insert) {
  // (what is pasted or put into code is letters, all of it)
  if (insert.length > 1 && !/^ {0,3}\|/.test(doc.lineAt(from).text) && asTyped(state, from) && asTyped(state, to)) return { from, to, insert };
  const c = whole(state, doc, from, to, insert);
  return c && named(state, doc, c);
}
// An address runs on to the next space. So where words come to stand right after one, by typing there or by taking the
// space away, it is written as a link with its site for words: it looks the same, and the words stay beside it.
const spelled = (l) => `[${l.label}](${l.url.replaceAll(")", "%29")})`;
const runsOn = (l, text) => text[l.to] === "[" || !hiddenIn(text).links.some((s) => s.from === l.from && s.to === l.to);
const apart = (text) => text.split("\n").map((line) => { for (const l of [...hiddenIn(line).links].reverse()) if (!l.named && line[l.to] === "[") line = line.slice(0, l.from) + spelled(l) + line.slice(l.to); return line; }).join("\n");      // (in what is put in, too)
let grown = null;                       // { from, by }: how much longer that made the line, for vim's cursor
let typed = null;                       // { all, own }: what was put in for that, and what of it was typed, for vim's .
function named(state, doc, c) {
  if (/\S\[/.test(c.insert)) { const insert = apart(c.insert); if (insert !== c.insert) return { ...named(state, doc, { ...c, insert }), named: true }; }
  const a = doc.lineAt(c.from), z = doc.lineAt(c.to), start = doc.sliceString(a.from, c.from), end = doc.sliceString(c.to, z.to), [first] = c.insert.split("\n");
  const l = hidden(a).links.findLast((s) => a.from + s.to <= c.from);
  let { from, insert } = c, put = null;
  if (l && !l.named && !writing(state, a.from + l.from) && runsOn(l, start + first + (first === insert ? end : ""))) {
    from = a.from + l.from;
    insert = spelled(l) + start.slice(l.to) + insert;
    put = { from: a.from + l.to, by: spelled(l).length - (l.to - l.from) };
    c = { ...c, kept: { from, to: c.from, link: l.to - l.from, text: spelled(l) } };
    typed = { all: insert, own: c.insert };
  }
  if (c.insert && end) {                  // (and one that was put in before words)
    const at = c.insert.lastIndexOf("\n") + 1, tail = c.insert.slice(at), k = hiddenIn(tail).links.at(-1);
    if (k && !k.named && runsOn(k, tail + end)) insert = insert.slice(0, insert.length - tail.length + k.from) + spelled(k) + tail.slice(k.to);
  }
  if (put) grown = put;
  return insert === c.insert ? c : { from, to: c.to, insert, named: true, kept: c.kept };
}
function inLine(text) {
  if (!text.includes("\n")) return text;
  const [first] = text.split("\n", 1), h = hiddenIn(first);
  return text.slice(h.pause ? first.length : h.lead);
}
// 2p of a few words is p twice: the words that come beside others leave their mark behind, and a link stays apart.
export function times(text, n) {
  let out = text;
  while (--n > 0) {
    const more = out.endsWith("\n") ? text : inLine(text), tail = out.slice(out.lastIndexOf("\n") + 1), k = hiddenIn(tail).links.at(-1);
    if (k && !k.named && runsOn(k, tail + more.split("\n", 1)[0])) out = out.slice(0, out.length - tail.length + k.from) + spelled(k) + tail.slice(k.to);
    out += more;
  }
  return out;
}
function again(text) {                  // (vim has repeated it already)
  let n = 1;
  while (n <= text.length / 2 && !(text.length % n === 0 && text[n] === text[0] && text === text.slice(0, n).repeat(text.length / n))) n++;
  return n > text.length / 2 ? text : times(text.slice(0, n), text.length / n);
}
function whole(state, doc, from, to, insert) {
  const a = doc.lineAt(from), z = to <= a.to ? a : doc.lineAt(to), ha = hidden(a), hz = hidden(z);
  if (inTable(state, a.from)) return { from, to, insert };
  const span = (h, line, p) => { const l = h.links.find((s) => p > line.from + s.from && p < line.from + s.to); return l && !writing(state, line.from + l.from) ? l : null; };
  // a private line put in beside other words stays a line of its own, or its day would not be private; several other lines:
  // the first leaves its own mark behind, and a pause at their end stays a line
  if (from > a.from && PRIVATE.test(insert.split("\n", 1)[0])) insert = `\n${insert}`;
  else if (from > a.from && insert.includes("\n")) insert = inLine(insert);
  else if (from > a.from && !ha.pause && hiddenIn(insert).pause) insert = `\n${insert}`;      // (a pause put in as one piece, after words)
  if ((from === a.from || insert.includes("\n")) && hiddenIn(insert.slice(insert.lastIndexOf("\n") + 1)).pause && doc.sliceString(to, z.to).trim()) insert += "\n";
  if (from === to) {
    if (from === a.from && (ha.lead || ha.pause) && insert && !insert.trim() && !insert.includes("\n")) return null;     // (>> would bring the mark out)
    if (ha.pause && insert && !insert.startsWith("\n") && !(from === a.from && insert.endsWith("\n"))) return { from: a.to, to: a.to, insert: `\n${insert}` };
    if (ha.pause && from < a.to && insert && !insert.endsWith("\n")) return { from: a.from, to: a.from, insert: `${insert}\n` };
    const l = span(ha, a, from);
    return l ? { from: a.from + l.to, to: a.from + l.to, insert } : { from, to, insert };
  }
  const old = doc.sliceString(from, to);
  const turned = insert !== old && [(t) => t.toUpperCase(), (t) => t.toLowerCase()].find((f) => f(old) === insert);
  if (turned) return { from, to, insert: recase(doc, from, to, turned) };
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
// The words in a piece of the page that can be read there, and no sign of a mark or an address: [from, to] of each.
function wordsIn(doc, from, to) {
  const out = [], add = (a, z) => { a = Math.max(a, from); z = Math.min(z, to); if (a < z) out.push([a, z]); };
  for (const line of linesOf(doc, from, to)) {
    const h = hidden(line);
    if (h.pause) continue;
    let at = line.from + h.lead;
    for (const l of h.links) { add(at, line.from + l.from); if (l.named) add(line.from + l.from + 1, line.from + l.from + 1 + l.label.length); at = line.from + l.to; }
    add(at, line.to);
  }
  return out;
}
function recase(doc, from, to, turn) {
  let out = "", at = from;
  for (const [a, z] of wordsIn(doc, from, to)) { out += doc.sliceString(at, a) + turn(doc.sliceString(a, z)); at = z; }
  return out + doc.sliceString(at, to);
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
  if (PRIVATE.test(line.text)) { stays(); return true; }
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
// Ctrl+T in Emacs changes places with a whole link, and never with a line's mark.
function transpose(view) {
  let head = single(view);
  if (head < 0) return false;
  const { state } = view, line = state.doc.lineAt(head), { lead, links } = hidden(line), least = line.from + lead;
  const near = (n) => n >= 1 && n <= state.doc.lines && (({ pause, lead }) => pause || lead)(hidden(state.doc.line(n)));      // (the line over or under it has a mark: the end of the line stays)
  if (inTable(state, line.from) || (!lead && !links.length && !(head === line.from && near(line.number - 1)) && !(head === line.to && near(line.number + 1)))) return false;
  const link = (p, end) => links.find((l) => line.from + l[end] === p), char = (p, on) => line.from + findClusterBreak(line.text, p - line.from, on);
  const back = (p) => { const l = link(p, "to"); return l ? line.from + l.from : char(p, false); }, on = (p) => { const l = link(p, "from"); return l ? line.from + l.to : char(p, true); };
  if (head === line.to && head > least) head = back(head);       // (at the end: the two before it)
  if (head <= least || head === line.to) return true;
  const from = back(head), to = on(head), l = link(head, "from"), first = l && !l.named && /\S/.test(line.text[from - line.from]) ? spelled(l) : state.sliceDoc(head, to);
  const look = joinLooks(relook(lookAt(state, [[head, to]]), first), lookAt(state, [[from, head]]));
  view.dispatch({ changes: { from, to, insert: look.text }, effects: putLook(look, from), selection: { anchor: from + first.length + head - from }, scrollIntoView: true, userEvent: "input" });
  return true;
}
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
  { key: "Ctrl-t", run: emacs(transpose) },
]));

// What the cursor stands on, for the looks: a pause is its own cursor, as a photo is; a link is it for a block cursor.
const standing = EditorView.editorAttributes.of(({ state }) => {
  if (!cleanMarks()) return null;
  if (pauseAt(state)) return { class: "cw-photo-on" };
  const { anchor, head } = state.selection.main, l = linkAt(state, Math.max(0, anchor < head ? head - 1 : head));
  const at = anchor < head ? head - 1 : head;
  return l && at >= l.from && at < l.to && !writing(state, l.from) ? { class: "cw-on-link" } : null;
});
// Undo and redo ask no rule where the cursor goes: it is put right as soon as they are done. And vim writes again, with .,
// what was typed, not the link beside it that was spelled out for it.
const after = EditorView.updateListener.of(({ view, transactions }) => {
  if (typed) {
    const { changes } = Vim.getVimGlobalState_().macroModeState.lastInsertModeChanges, last = changes.at(-1);
    if (getCM(view)?.state.vim?.insertMode && (last === typed.all || last?.[0] === typed.all)) changes[changes.length - 1] = typed.own;
    typed = null;
  }
  if (!cleanMarks() || !transactions.some((tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"))) return;
  const off = () => view.state.selection.ranges.some((r) => r.empty && rest(view.state, view.state.doc, r.head, 1) !== r.head);
  if (off()) queueMicrotask(() => { if (off()) view.dispatch({ selection: view.state.selection }); });
});
// (last in the list: a selection is put right after every other rule has had its say)
export const lineExtensions = [choosing, after, resting, guarding, mending, beingWritten, EditorView.atomicRanges.of(atoms), keys, markWritten, over, standing];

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
  return [new P(s.line, Math.max(least, edge(cm, s, -1))), new P(e.line, e.ch > 0 ? Math.max(one ? least : leadOf(cm, e.line), edge(cm, e, 1)) : e.ch)];
}
const before = (a, b) => a.line < b.line || (a.line === b.line && a.ch <= b.ch);
const wrap = (name, make) => { const old = real[name] = CodeMirror.prototype[name]; CodeMirror.prototype[name] = function (...args) { return cleanMarks() && this.state.vim ? make.call(this, old, ...args) : old.apply(this, args); }; };
const placed = function (old, ...args) { const was = placing; placing = this; try { return old.apply(this, args); } finally { placing = was; } };
let aside = null;                       // { line, ch, by }: what was put in after a link, further on than vim thought
wrap("getLine", function (old, n) { const line = lineOf(this, n), text = line ? masked(this.cm6.state, line) : ""; read = { cm: this, n, text }; return text; });
wrap("getRange", function (old, s, e) {
  if (!before(s, e)) return old.call(this, s, e);
  [s, e] = tidy(this, s, e);
  if (this.state.vim.visualMode) return old.call(this, s, e);
  if (e.line > s.line && e.ch && e.ch === leadOf(this, e.line)) e = new P(e.line, 0);       // (up to a line's words is up to that line)
  const { state } = this.cm6, from = this.indexFromPos(s), to = this.indexFromPos(e);
  // (what stays on the page is not in the register either)
  const under = !e.ch && lineOf(this, e.line), upTo = under ? Math.max(from, to - 1) : to;
  const left = pressed && /^(delete|change)$/.test(this.state.vim.lastEditInputState?.operator) && !onPurpose(state, from, to) && locks(state.doc, from, upTo) && around(state.doc, from, upTo);
  return left ? noteRead(state, left) + (under ? "\n" : "") : old.call(this, s, e);
});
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
  if (/^[pP.]$/.test(pressed)) text = again(text);
  const ch = edge(this, s, 1), by = lineOf(this, s.line) && !hidden(lineOf(this, s.line)).pause ? ch - s.ch : 0;
  if (by > 0) { aside = { line: s.line, ch: s.ch, by }; s = new P(s.line, ch); }
  return run(text, s, s, source);
});
// (after V and p the package looks for the end of what it put in, which can be past the end of the day, or before its start)
wrap("posFromIndex", function (old, at) { return old.call(this, Math.max(0, Math.min(at, this.cm6.state.doc.length))); });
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
// Where a link's words are in it. (A bare address shows its site as a browser spells it; here it is as it was written.)
function labelIn(l, text) {
  if (l.named) return [l.from + 1, l.from + 1 + l.label.length];
  const m = /^https?:\/\/(?:[^/?#@]*@)?(?:www\.)?/i.exec(text.slice(l.from, l.to)), a = l.from + m[0].length;
  return [a, a + /^[^/?#:]*/.exec(text.slice(a, l.to))[0].length];
}
function seenDoc(state) {
  const { doc } = state;
  let seen = seenDocs.get(doc);
  if (seen) return seen;
  const lines = [];
  for (const text of doc.iterLines()) {
    const h = hiddenIn(text), hide = (t, a, z) => t.slice(0, a) + UNSEEN.repeat(z - a) + t.slice(z);
    let t = h.pause ? UNSEEN.repeat(text.length) : hide(text, 0, h.lead);
    for (const l of h.links) { const [a, z] = labelIn(l, text); t = hide(hide(t, l.from, a), z, l.to); }
    lines.push(t);
  }
  seenDocs.set(doc, (seen = Text.of(lines)));
  return seen;
}
const linkOn = (state) => { const { head } = state.selection.main, l = linkAt(state, head); return l && head < l.to ? l : null; };
// :g and :v read a line as it is seen, with its links' words. A label with no words after it is no empty line.
function seenLine(cm, n) {
  const line = lineOf(cm, n), h = line && hidden(line);
  if (!h || h.pause) return line?.text ?? "";
  let t = line.text;
  for (const l of [...h.links].reverse()) t = t.slice(0, l.from) + t.slice(...labelIn(l, line.text)) + t.slice(l.to);
  return /^\s*>\s*\[!/.test(line.text) && !t.slice(h.lead).trim() ? line.text : t.slice(h.lead);
}
let read = null;                        // the line vim read last: { cm, n, text }
function seenQuery() {
  const all = Vim.getVimGlobalState_();
  let query = all.query;
  Object.defineProperty(all, "query", { configurable: true, enumerable: true, get: () => query, set: (q) => {
    query = q;
    if (q) Object.defineProperty(q, "test", { configurable: true, value: (t) => RegExp.prototype.test.call(q, cleanMarks() && read?.text === t ? seenLine(read.cm, read.n) : t) });
  } });
}
// A command written after : is a step of its own for undo. (The lines an earlier :g marked are let go first: one that found
// nothing to change keeps them, and the next :g would then skip its lines.)
wrap("openDialog", function (old, el, done, options) {
  const run = el?.textContent?.startsWith(":") ? (...args) => this.operation(() => { this.releaseLineHandles(); this.cm6.dispatch({ annotations: isolateHistory.of("before") }); return done(...args); }) : done;
  return old.call(this, el, run, options);
});
let starred = "";                       // the words of the link * was pressed on
wrap("getSearchCursor", function (old, query, pos) {
  const cm = this, view = cm.cm6;
  let begun = false;
  if (query.source.includes(LETTER)) {
    // (on a word right beside a link: the word)
    if (/^[*#]$/.test(pressed) || !starred) starred = linkOn(view.state)?.label || query.source.replaceAll(LETTER, "").replaceAll("\\b", "") || linkAt(view.state, view.state.selection.main.head)?.label || starred;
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
      // (where each part stands: two of them can look the same)
      const [at, end] = range(), from = line(at).from, re = new RegExp(query.source, [...new Set(`dgm${query.flags.replace('y', '')}`)].join('')), body = seenDoc(view.state).sliceString(from, line(end).to);
      re.lastIndex = at - from;
      const all = re.exec(body)?.indices;
      return Object.assign(m.map((g, i) => { if (!g?.includes(UNSEEN)) return g; const p = from + (all?.[i]?.[0] ?? at - from + m[0].indexOf(g)); return view.state.doc.sliceString(p, p + g.length).slice(p === at ? lead = Math.max(0, start(at) - at) : 0); }), { index: m.index });
    },
    replace(text) {
      const [f, t] = range(), l = linkAt(view.state, f), own = l && f >= l.from && t <= l.to && !(f === l.from && t === l.to);
      if (own && !l.named) return;                    // (an address is not words)
      if (own) text = text.replace(/[[\]\n]/g, "");
      const none = own && f === l.from + 1 && t === f + l.label.length && !text;      // (all its words taken: the link goes)
      lead = Math.max(0, line(f).from + hidden(line(f)).lead - f);
      // a step of its own for undo, with all that the same command changes
      const joined = begun || !!cm.curOp?.lastChange;
      begun = true;
      put = (c) => view.dispatch({ changes: none ? { from: l.from, to: l.to } : { from: c.from + lead, to: Math.max(c.from + lead, c.to), insert: c.insert.slice(lead) },
        userEvent: joined ? "input.type.compose" : "input.type.compose.start", annotations: [own ? wholeLink : [], joined ? [] : isolateHistory.of("before")].flat() });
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
// ---------------- words ----------------
// A line's words as w, b, e and iw go by them: letters together, other signs together (all of them for W), and a link alone.
const KINDS = [(c) => CodeMirror.isWordChar(c), (c) => /\S/.test(c)], BIG = [(c) => /\S/.test(c)];
function wordsOf(cm, n, big) {
  const line = lineOf(cm, n), text = cm.getLine(n), out = [], tests = big ? BIG : KINDS;
  const links = !line || !cleanMarks() ? [] : hidden(line).links.filter((l) => !writing(cm.cm6.state, line.from + l.from));
  for (let p = 0, i = 0; p < text.length;) {
    while (links[i] && links[i].to <= p) i++;
    const l = links[i];
    if (l && p >= l.from) { out.push({ from: l.from, to: l.to }); p = l.to; continue; }
    const kind = tests.findIndex((t) => t(text[p])), from = p++;
    if (kind < 0) continue;
    while (p < text.length && (!l || p < l.from) && tests.findIndex((t) => t(text[p])) === kind) p++;
    out.push({ from, to: p });
  }
  return out;
}
// The package's own way of going by words (findWord and moveToWord there), over the words above.
function nextWord(cm, cur, forward, big, emptyIsWord) {
  let n = cur.line, pos = cur.ch;
  const step = forward ? 1 : -1, there = () => n >= cm.firstLine() && n <= cm.lastLine(), empty = () => emptyIsWord && !lineOf(cm, n).length;
  if (empty()) { n += step; if (!there()) return null; pos = forward ? 0 : Infinity; }
  for (;; n += step, pos = forward ? 0 : Infinity) {
    if (!there()) return null;
    if (empty()) return { from: 0, to: 0, line: n };
    const words = wordsOf(cm, n, big);
    for (const w of forward ? words : words.reverse()) {
      if (forward ? w.to <= pos : w.from > pos) continue;
      const from = forward ? Math.max(pos, w.from) : w.from, to = forward ? w.to : Math.min(pos, w.to - 1), at = forward ? from : to;
      if (n === cur.line && at === cur.ch && (forward ? to === from + 1 : from === to)) continue;      // (at its end already)
      return { from, to, line: n };
    }
  }
}
// dw and cw on a line's last word stop at that line's end, and not at the next words with an empty heading or a private
// line's mark between, which the package takes for text.
function clipped(cm, head, to) {
  let { line: n, ch } = to;
  if (n <= head.line || cm.getLine(n).slice(0, ch).trim()) return to;
  for (n--; n > head.line && cm.getLine(n) && !cm.getLine(n).trim();) n--;
  const text = cm.getLine(n);
  return text || n === head.line ? new P(n, text.length) : new P(n + 1, 0);
}
Vim.defineMotion("moveByWords", (cm, head, args, vim, input) => {
  const to = byWords(cm, head, args);
  return to && args.forward && !args.wordEnd && input?.operator && cleanMarks() ? clipped(cm, head, to) : to;
});
const byWords = (cm, head, { repeat, forward, wordEnd, bigWord }) => {
  const words = [], many = repeat + (!forward === !!wordEnd ? 1 : 0), last = cm.lastLine(), end = lineOf(cm, last).length;
  for (let i = 0, cur = head; i < many; i++) {
    const w = nextWord(cm, cur, forward, bigWord, !(forward && wordEnd));
    words.push(w || (forward ? { line: last, from: end, to: end } : { line: 0, from: 0, to: 0 }));
    if (!w) break;
    cur = new P(w.line, forward ? w.to - 1 : w.from);
  }
  const all = words.length === many, [first] = words;
  let w = words.pop();
  if (forward && !wordEnd && all && (first.from !== head.ch || first.line !== head.line)) w = words.pop();
  if (!forward && wordEnd && all && (first.to !== head.ch || first.line !== head.line)) w = words.pop();
  return w && new P(w.line, !forward === !!wordEnd ? (forward ? w.from : w.to) : forward ? w.to - 1 : w.from);
};
// iw, aw, iW and aW on a line with links
Vim.defineMotion("cwWord", function (cm, head, args, vim, input) {
  const line = lineOf(cm, head.line), { textObjectInner: inner, bigWord } = args;
  // (from an empty line it goes on to the first word under it, as the package has it, but no further than a link there)
  let under = head.line;
  while (cleanMarks() && !cm.getLine(under).trim() && !hidden(lineOf(cm, under)).pause && under < cm.lastLine()) under++;
  if (under > head.line && !vim.visualMode && hidden(lineOf(cm, under)).links.length) {
    const [w, next] = wordsOf(cm, under, bigWord);
    return [new P(head.line, hidden(line).lead), new P(under, inner ? w.to : next?.from ?? lineOf(cm, under).length)];
  }
  if (!cleanMarks() || !hidden(line).links.length) return this.textObjectManipulation(cm, head, { ...args, selectedCharacter: bigWord ? "W" : "w" }, vim, input);
  const { lead } = hidden(line), parts = [];
  let at = lead;
  for (const w of wordsOf(cm, head.line, bigWord)) { if (w.from > at) parts.push({ from: at, to: w.from, blank: true }); parts.push(w); at = w.to; }
  if (at < line.length) parts.push({ from: at, to: line.length, blank: true });
  let i = parts.findIndex((p) => head.ch < p.to);
  if (i < 0) return null;
  let { from, to } = parts[i];
  for (let n = args.repeat || 1; n > 0 && parts[i]; n--, i++) {
    to = parts[i].to;
    if (inner) continue;
    if (parts[i].blank) { if (parts[i + 1]) to = parts[++i].to; } else if (parts[i + 1]?.blank) to = parts[++i].to; else if (n === 1 && parts[i - 1]?.blank && parts[i - 1].from > lead && from === parts[i].from) from = parts[i - 1].from;
  }
  if (!vim.visualMode) return [new P(head.line, from), new P(head.line, to)];
  const { anchor } = vim.sel, own = anchor.line === head.line && anchor.ch === head.ch;
  return [own ? new P(head.line, from) : anchor, new P(head.line, to - 1)];
});
// ~, g~, gu, gU, and u and U on a selection: the words change, and no sign of a mark or an address
const other = (c) => (/^\p{Lu}$/u.test(c) ? c.toLowerCase() : c.toUpperCase());
Vim.defineOperator("changeCase", function (cm, args, ranges, oldAnchor, newHead) {
  const view = cm.cm6, { state } = view, turn = args.toLower === true ? (t) => t.toLowerCase() : args.toLower === false ? (t) => t.toUpperCase() : (t) => t.split("").map(other).join("");
  const { ranges: taken } = state.selection;
  if (!cleanMarks()) cm.replaceSelections(cm.getSelections().map(turn));
  else {
    const after = newHead && cm.indexFromPos(newHead);
    const changes = state.changes(taken.flatMap((r) => wordsIn(state.doc, r.from, r.to)).map(([from, to]) => ({ from, to, insert: turn(state.sliceDoc(from, to)) })).filter((c) => c.insert !== state.sliceDoc(c.from, c.to)));
    if (!changes.empty) view.dispatch({ changes, userEvent: cm.curOp?.lastChange ? "input.type.compose" : "input.type.compose.start", annotations: wholeLink });
    if (args.shouldMoveCursor) return cm.posFromIndex(changes.mapPos(after, 1));
  }
  if (args.shouldMoveCursor) return newHead;
  if (args.linewise) return !cm.state.vim.visualMode && ranges[0].anchor.line + 1 === ranges[0].head.line ? new P(oldAnchor.line, Math.max(0, cm.getLine(oldAnchor.line).search(/\S|$/))) : oldAnchor;
  return before(ranges[0].anchor, ranges[0].head) ? ranges[0].anchor : ranges[0].head;
});
// e from a link goes on to the end of the next word: the link's own end is where the cursor is already
Vim.defineMotion("cwWordEnd", function (cm, head, args, vim, input) {
  const to = cleanMarks() ? edge(cm, new P(head.line, head.ch + 1), 1) : 0;
  return this.moveByWords(cm, to > head.ch + 1 && !vim.inputState?.operator && !input?.operator ? new P(head.line, to - 1) : head, args, vim, input);
});
// r puts one letter for a link, not one for each sign of its address. (Each piece by itself: its letters look as they did)
export function pieces(state, from, to, c) {
  const out = [];
  for (const line of linesOf(state.doc, from, to)) {
    const a = Math.max(from, line.from + hidden(line).lead), z = Math.min(to, line.to);
    if (a < z) for (const m of masked(state, line).slice(a - line.from, z - line.from).matchAll(new RegExp(`(${LETTER}+)|[^${LETTER}]+`, "g"))) {
      const p = a + m.index, end = p + m[0].length;
      if (!m[1]) { out.push({ from: p, to: end, insert: c.repeat([...m[0]].length) }); continue; }
      // (links side by side are one each)
      const cuts = [p, ...hidden(line).links.map((l) => line.from + l.from).filter((l) => l > p && l < end), end];
      for (let i = 1; i < cuts.length; i++) out.push({ from: cuts[i - 1], to: cuts[i], insert: c, link: true });
    }
  }
  return out;
}
// How they look: a link's letter as the link did. (Two of them side by side come as one change, which tells them not apart.)
export function piecesLook(state, changes) {
  let by = 0;
  return changes.flatMap(({ from, to, insert, link }) => {
    const at = from + by, bits = link ? lookAt(state, [[from, to]]).runs.reduce((b, r) => b | r.bits, 0) : 0;
    by += insert.length - (to - from);
    return link ? putLook({ text: insert, runs: bits ? [{ from: 0, to: insert.length, bits }] : [], lines: [] }, at) : [];
  });
}
Vim.defineAction("cwReplace", function (cm, args, vim) {
  const c = args.selectedCharacter, view = cm.cm6, { from, to } = view.state.selection.main;
  if (!cleanMarks() || !c || c === "\n" || vim.visualBlock) return this.replace(cm, args, vim);
  const put = (changes) => view.dispatch({ changes, effects: piecesLook(view.state, changes), userEvent: cm.curOp?.lastChange ? "input.type.compose" : "input.type.compose.start", annotations: wholeLink });
  if (!vim.visualMode) {
    const at = cm.getCursor(), step = (p, repeat) => characters(cm, p, { forward: true, repeat }), end = step(at, args.repeat);
    if (end.ch <= at.ch) return;
    if (!cm.getLine(at.line).slice(at.ch, end.ch).includes(LETTER)) return this.replace(cm, args, vim);
    let n = 0;
    for (let p = at; p.ch < end.ch; n++) p = step(p, 1);
    put(pieces(view.state, cm.indexFromPos(at), cm.indexFromPos(end), c));
    return cm.setCursor(at.line, at.ch + n - 1);
  }
  const start = cm.posFromIndex(from);
  put(pieces(view.state, from, to, c));
  cm.setCursor(start);
  Vim.exitVisualMode(cm, false);
});
// (called with vim's other keys)
export function vimLineKeys() {
  seenQuery();
  for (const textObjectInner of [true, false]) for (const bigWord of [false, true]) Vim.mapCommand(`${textObjectInner ? "i" : "a"}${bigWord ? "W" : "w"}`, "motion", "cwWord", { textObjectInner, bigWord });
  Vim.mapCommand("r<character>", "action", "cwReplace", {}, { isEdit: true });
  for (const [key, bigWord] of [["e", false], ["E", true]]) Vim.mapCommand(key, "motion", "cwWordEnd", { forward: true, wordEnd: true, bigWord, inclusive: true });
  // On a pause there is nothing to take but the pause: x is dd there, and s is cc.
  const handleKey = Vim.handleKey.bind(Vim), AS = { x: "dd", X: "dd", D: "dd", J: "dd", "<Del>": "dd", s: "cc", C: "cc" };
  Vim.handleKey = (cm, key, origin) => { const was = pressed; pressed = was === "S" ? was : key; byLines = !!cm.state.vim?.visualLine; try { return act(cm, key, origin); } finally { pressed = was; } };
  const act = (cm, key, origin) => {
    const { vim } = cm.state, input = vim?.inputState;
    aside = null;
    // Lines that something was put over (V, then p) are whole lines to put back: the package keeps them as words, and a
    // mark would come to stand among others.
    if ((key === "p" || key === "P") && vim && !vim.insertMode && cleanMarks()) {      // (a pause is a line, however it was taken)
      const from = Vim.getRegisterController().getRegister(input.registerName);
      if (!from.linewise && !from.blockwise && hiddenIn(from.toString()).pause) from.setText(`${from}\n`, true);
    }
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
