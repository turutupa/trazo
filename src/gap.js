// The paragraph gap (Settings → Paragraph gap) between the lines of an entry, and the empty line that is written on next.
//
// Two paragraphs are "A", Enter, "B": the gap stands over B. An old diary also has "A", a blank line, "B": there the blank
// line is drawn as the gap. So an empty line can be two things, and which one it is must be seen before its first letter:
//  - a blank line between texts: the first of a run is the gap, the others are full lines. The words alone say so, never
//    the cursor or a selection: moving about changes no line's height;
//  - a line opened to write on (Enter, vim's o and O, or a line whose last letter went): it is drawn as it will be with
//    words on it, with its gap over it and the gap of the next text under it, so the first letter moves nothing, and nor
//    does taking it out again. It stays so when the cursor goes elsewhere. The last line of an entry is always one.
//
// No Enter and no Backspace may be dead. When a line opened under words gets words of its own, one newline more over it
// makes only the gap that is there already: so on that line Enter writes two newlines, which leaves room for one line
// more, and Backspace takes such two away together.
import { EditorState, MapMode, StateEffect, StateField, Transaction } from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";
import { QUOTE, feelCard, linkSpans } from "./blocks.js";
import { splitMarks } from "./marks.js";

const empty = (line) => !line.text.trim();

// plainLine(text): running text, which has the gap under it
const host = { plainLine: (t) => !!t.trim() };
export function gapHost(h) { Object.assign(host, h); }

// ---------------- the opened lines ----------------
// Where they start, in any order. (A list and not one place that follows the cursor: a line left behind keeps its height.)
const setOpened = StateEffect.define({ map: (at, changes) => at.map((p) => changes.mapPos(p, 1)) });
const openHere = StateEffect.define();         // the cursor's line is one
export const openedLines = StateField.define({
  create: () => [],
  update(was, tr) {
    if (!tr.docChanged) return was;
    const { doc, selection } = tr.state, old = tr.startState.doc, before = tr.effects.filter((e) => e.is(setOpened)).at(-1);
    if (before) return before.value.filter((p) => { const l = doc.lineAt(Math.min(p, doc.length)); return l.from === p && empty(l); });
    const cuts = [], now = new Set(), keep = (p) => { const l = doc.lineAt(p); if (empty(l)) now.add(l.from); };
    tr.changes.iterChanges((from, to, a, z, ins) => cuts.push({ from, to, a, z, lines: ins.lines > 1 }));
    // (one that is taken out together with its end is gone: what comes to its place is another line)
    for (const p of was) if (!cuts.some((c) => c.from <= p && c.to > old.lineAt(p).to)) keep(tr.changes.mapPos(p, 1));
    // (vim's O over the first line writes its newline first and goes up to it afterwards)
    if (tr.isUserEvent("input.type.compose") && cuts.length === 1 && cuts[0].to === 0 && cuts[0].z === 1 && cuts[0].lines) keep(0);
    const undone = tr.isUserEvent("undo") || tr.isUserEvent("redo");
    if (!undone && tr.annotation(Transaction.addToHistory) !== false) for (const { head } of selection.ranges) {
      const l = doc.lineAt(head);
      // begun just now, or emptied of its letters (not a blank line that was there and came up to the cursor)
      if (cuts.some((c) => c.z >= l.from && c.a <= l.to && (c.lines || (!empty(old.lineAt(c.from)) && !empty(old.lineAt(c.to))))) || tr.effects.some((e) => e.is(openHere))) keep(head);
    }
    return now.size === was.length && was.every((p) => now.has(p)) ? was : [...now];
  },
  // undo and redo bring them back as they were
  provide: (f) => invertedEffects.of((tr) => {
    const was = tr.startState.field(f, false), now = tr.state.field(f, false);
    return tr.docChanged && (was?.length || now?.length) ? [setOpened.of(was || [])] : [];
  }),
});

// ---------------- how an empty line is drawn ----------------
// whether line n has the gap under it: words of a paragraph or a quote, or a line opened for some
export function gapUnder(doc, n, opened) {
  const { text, from } = doc.line(n);
  return host.plainLine(text) || opened.includes(from) || (QUOTE.test(text) && !feelCard(doc, n));
}
// The class of empty line n: "cm-para", a line to write on under its gap; "cm-blank", the gap itself (-foot: under a
// paragraph or a quote, where the cursor is at the foot of a tall one); "", a full line.
export function blankLines(doc, opened) {
  const written = (n) => !empty(doc.line(n)) || opened.includes(doc.line(n).from);
  return (n) => {
    if (n === 1 || !written(n - 1)) return "";
    const under = gapUnder(doc, n - 1, opened);
    if (n === doc.lines || opened.includes(doc.line(n).from)) return under ? "cm-para" : "";
    return under ? "cm-blank cm-blank-foot" : "cm-blank";
  };
}

// ---------------- Enter and Backspace: each one is seen ----------------
const MOST = .7;        // of a line: an Enter that moves the cursor by less is not seen as one
let below = false;      // vim's o is on its way (its newline comes as typed text does, not as an Enter)
export function openBelow(run) { below = true; try { return run(); } finally { below = false; } }
// Where such an Enter wrote two newlines, for Backspace: the starts of its lines. (Forgotten, one of the two goes at a time.)
const wroteTwo = StateEffect.define();
const pairs = StateField.define({
  create: () => [],
  update(was, tr) {
    if (!tr.docChanged || !(was.length || tr.effects.some((e) => e.is(wroteTwo)))) return was;
    const { doc } = tr.state, now = was.map((p) => tr.changes.mapPos(p, -1, MapMode.TrackAfter)).filter((p) => { const l = p !== null && doc.lineAt(p); return l && l.from === p && empty(l); });
    for (const e of tr.effects) if (e.is(wroteTwo)) now.push(e.value);
    return now;
  },
});
// `room()`: the gap and the height of the blank line drawn as the gap, in lines of the text.
export const seenSteps = (room) => [pairs, EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.newSelection.ranges.length > 1) return tr;
  const event = tr.annotation(Transaction.userEvent), enter = below || event === "input";
  if (!enter && event !== "delete.backward") return tr;
  const { doc } = tr.startState, cuts = [];
  tr.changes.iterChanges((from, to, a, z, ins) => cuts.push({ from, to, end: z, ins: ins.toString() }));
  const [{ from, to, end, ins }] = cuts;
  if (cuts.length > 1) return tr;
  const opened = tr.startState.field(openedLines, false) || [], line = doc.lineAt(to), rest = doc.sliceString(to, line.to);
  const blank = (n) => empty(doc.line(n)) && !opened.includes(doc.line(n).from);
  const { gap, blank: low } = room();
  // how far under line n the text here would start, right under it
  const quote = QUOTE.test(rest), spaced = (n) => !rest.trim() || host.plainLine(rest) || QUOTE.test(doc.line(n).text) !== quote;
  const under = (n) => (gapUnder(doc, n, opened) && spaced(n) ? gap : 0);
  if (enter) {
    const first = doc.lineAt(from), n = first.number, left = doc.sliceString(first.from, from);
    if (!/^\n[ \t]*$/.test(ins) || tr.newSelection.main.head !== end || n === 1 || blank(n - 1)) return tr;
    // (before words with marks the cursor is behind the marks, and format.js takes them along)
    if (left.trim() && (/[^*_~`]/.test(left) || splitMarks(first.text, linkSpans(first.text), left.length)?.left !== "")) return tr;
    // (from the gap itself the cursor goes to the line under it)
    if (!rest.trim() && blankLines(doc, opened)(n).startsWith("cm-blank")) return tr;
    return low - under(n - 1) >= MOST ? tr : [tr, { changes: { from, insert: "\n" }, effects: wroteTwo.of(first.from), sequential: true }];
  }
  const n = line.number;
  if (ins || !tr.startState.selection.main.empty || to !== line.from || doc.sliceString(from, to) !== "\n" || !blank(n - 1)) return tr;
  const two = n > 2 && blank(n - 2), top = two ? n - 3 : n - 2;       // the words above, with one blank line under them, or two
  if (top < 1 || blank(top)) return tr;
  // (one blank line with the gap over the words here: without it they stay where they are)
  const both = two ? (tr.startState.field(pairs, false) || []).includes(doc.line(n - 2).from) : under(top) > 0, up = doc.line(n - 1);
  return [tr, { ...(both ? { changes: { from: up.from - 1, to: up.to } } : {}), effects: rest.trim() || both !== two ? [] : openHere.of(null), sequential: true }];
})];
