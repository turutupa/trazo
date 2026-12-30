// The paragraph gap (Settings → Paragraph gap) between the lines of an entry, and the empty line that is written on next.
//
// Two paragraphs are "A", Enter, "B": the gap stands over B. An old diary also has "A", a blank line, "B": there the blank
// line is drawn as the gap. So an empty line can be two things, and which one it is must be seen before its first letter:
//  - a blank line between texts: the first of a run is the gap, the others are full lines. The words alone say so, never
//    the cursor or a selection: moving about changes no line's height;
//  - a line opened just now (by Enter, vim's o and O, or by taking its last letter out): it is drawn as it will be with
//    words on it, with its gap over it and the gap of the next text under it, so the first letter moves nothing, and nor
//    does taking it out again. It stays so when the cursor goes elsewhere. The last line of an entry is always one.
//
// All of this is drawing. What Enter and Backspace write is one newline, theirs, whatever replays them (vim's . and
// macros, a count, a block, undo). An Enter is seen because the empty line it makes is an opened one, also when it is left
// behind over the words. (Read from its file again, a blank line is the gap between its texts, as in any old day.)
import { StateEffect, StateField, Transaction } from "@codemirror/state";
import { invertedEffects } from "@codemirror/commands";
import { QUOTE, feelCard } from "./blocks.js";

const empty = (line) => !line.text.trim();
// (Ctrl+B before the words leaves its marks alone on the line for a moment: it is still the one that was opened)
const bare = (line) => !/[^\s*_~`]/.test(line.text);

// plainLine(text): running text, which has the gap under it
const host = { plainLine: (t) => !!t.trim() };
export function gapHost(h) { Object.assign(host, h); }

// ---------------- the opened lines ----------------
// Where they start, in any order. (A list and not one place that follows the cursor: a line left behind keeps its height.)
// Undo keeps them as they were before a change and maps them as if they were from after it, so one can lie past the end of a
// shorter text (words arriving from another window): it is let go. This only draws: it must never stop a change.
const setOpened = StateEffect.define({ map: (at, changes) => at.filter((p) => p <= changes.length).map((p) => changes.mapPos(p, 1)) });
export const openedLines = StateField.define({
  create: () => [],
  update(was, tr) {
    if (!tr.docChanged) return was;
    const { doc, selection } = tr.state, old = tr.startState.doc, before = tr.effects.filter((e) => e.is(setOpened)).at(-1);
    const now = new Set(), keep = (p) => { const l = doc.lineAt(Math.min(p, doc.length)); if (bare(l)) now.add(l.from); };
    if (before) before.value.forEach(keep);
    else {
      const cuts = [], joins = tr.isUserEvent("delete");
      tr.changes.iterChanges((from, to, a, z, ins) => cuts.push({ from, to, a, z, lines: ins.lines > 1 }));
      // One whose start is taken out is gone: Backspace leaves the line over it, as that was. And so is one taken out with
      // its end (vim's dd): what comes to its place is another line. (A line written over or under it leaves it one, and
      // so does taking out whole lines of words over it.)
      const over = (c, p) => c.from < p && c.to >= p && !(c.to === p && old.lineAt(c.from).from === c.from && !empty(old.lineAt(c.from)));
      for (const p of was) if (!cuts.some((c) => over(c, p) || (!joins && c.from === p && c.to > old.lineAt(p).to))) for (const side of [-1, 1]) keep(tr.changes.mapPos(p, side));
      if (!tr.isUserEvent("undo") && !tr.isUserEvent("redo") && tr.annotation(Transaction.addToHistory) !== false) {
        // left behind by a newline before the words of a line, or on the last one (a blank line stays what it was), or
        // opened under the cursor, which stays where it is (Ctrl+O)
        for (const c of cuts) if (c.lines && (!empty(old.lineAt(c.from)) || old.lineAt(c.from).number === old.lines)) { keep(c.a); keep(c.z); }
        // the cursor's: begun just now, or emptied of its letters (not a blank line that was there and came up to it)
        for (const { head } of selection.ranges) {
          const l = doc.lineAt(head);
          if (cuts.some((c) => c.z >= l.from && c.a <= l.to && (c.lines || (!empty(old.lineAt(c.from)) && !empty(old.lineAt(c.to)))))) keep(head);
        }
      }
    }
    return now.size === was.length && was.every((p) => now.has(p)) ? was : [...now];
  },
  // undo and redo bring them back as they were (nothing is kept for a letter that changes none of them)
  provide: (f) => invertedEffects.of((tr) => {
    if (!tr.docChanged) return [];
    const was = tr.startState.field(f, false) || [], now = new Set(tr.state.field(f, false) || []);
    const same = tr.startState.doc.lines === tr.newDoc.lines && was.length === now.size && was.every((p) => now.has(tr.newDoc.lineAt(tr.changes.mapPos(p, 1)).from));
    return same || !(was.length || now.size) ? [] : [setOpened.of(was)];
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
