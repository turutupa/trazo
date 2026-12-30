// Settings → Show marks: Never. The page then holds the words alone, and here is what goes with them: which are bold,
// italic, struck or code, and how the lines were written in the file (reading and writing: inline.js). With "near" the
// page holds the markdown itself, as marks.js and format.js have it, and all this rests.
//
// Everything that means markdown goes through mdOf, setMd and openMd; the text of the editor is only what is seen.
import { EditorView } from "@codemirror/view";
import { Annotation, Compartment, EditorSelection, EditorState, Prec, RangeSet, RangeValue, StateEffect, StateField, Transaction } from "@codemirror/state";
import { history, invertedEffects, isolateHistory, undo } from "@codemirror/commands";
import { cleanMarks } from "./clean.js";
import { CODE, closed, fit, kindOf, reach, readLine, readPiece, restyled, sameRuns, styled, toBits, toRuns, word, writeLine, writePiece } from "./inline.js";

// ---------------- what goes with a text ----------------
// A stretch of one look, and a line as the file has it (only where it would be written another way: _x_, \*). Letters
// put in at an end of either are not part of it.
class Run extends RangeValue { constructor(bits) { super(); this.bits = bits; } eq(o) { return o.bits === this.bits; } }
class Source extends RangeValue { constructor(md) { super(); this.md = md; } eq(o) { return o.md === this.md; } }
Run.prototype.startSide = Source.prototype.startSide = 1; Run.prototype.endSide = Source.prototype.endSide = -1;
const EMPTY = RangeSet.empty;
// clean: this text is without its marks; next: the style the next letter gets, null for the one it stands in; fresh: marks
// have just turned into a style, by the last key; gone: { at, bits } the style of what was just taken out
const NEAR = { clean: false, runs: EMPTY, lines: EMPTY, next: null, fresh: false, gone: null };
const REST = { ...NEAR, clean: true };
const own = (set, C) => (from, to) => { const out = []; set.between(from, to, (f, t, v) => { if (f < to && t > from) out.push(C(f, t, v)); }); return out; };
const runsIn = (v, from, to) => own(v.runs, (f, t, r) => ({ from: Math.max(f, from), to: Math.min(t, to), bits: r.bits }))(from, to);
const linesIn = (v, from, to) => own(v.lines, (f, t, s) => ({ from: f, to: t, md: s.md }))(from, to);
const bitsIn = (v, from, to) => toBits(to - from, runsIn(v, from, to), from);

// A whole text in markdown: { text, runs, lines }
function read(md) {
  const runs = [], lines = [], text = [];
  let at = 0;
  for (const l of md.split(/\r\n?|\n/)) {
    const r = readLine(l);
    for (const x of r.runs) runs.push({ from: x.from + at, to: x.to + at, bits: x.bits });
    if (r.text !== l && writeLine(r.text, r.runs) !== l) lines.push({ from: at, to: at + r.text.length, md: l });
    text.push(r.text); at += r.text.length + 1;
  }
  return { text: text.join("\n"), runs, lines };
}
const runSet = (runs) => (runs.length ? RangeSet.of(runs.map((r) => new Run(r.bits).range(r.from, r.to))) : EMPTY);
const lineSet = (lines) => (lines.length ? RangeSet.of(lines.map((l) => new Source(l.md).range(l.from, l.to))) : EMPTY);
const valueOf = ({ runs, lines }, md) => ({ ...REST, runs: runSet(runs), lines: lineSet(lines), whole: /\r/.test(md) ? { md } : null });

// ---------------- changes ----------------
// These styles, and no others, from…to: { from, to, runs, lines }. What undo puts back, what is pasted, what a key does
export const dress = StateEffect.define({
  map({ from, to, runs, lines }, m) {
    const move = (l) => l.map((r) => ({ ...r, from: m.mapPos(r.from, 1), to: m.mapPos(r.to, -1) })).filter((r) => r.to > r.from);
    const a = m.mapPos(from, 1), z = m.mapPos(to, -1);
    return z < a ? undefined : { from: a, to: z, runs: move(runs), lines: move(lines || []) };
  },
});
const byCommand = Annotation.define();                // (vim's own doing in normal mode, not letters that are written)
const setNext = StateEffect.define(), justMade = StateEffect.define(), setMode = StateEffect.define();
export const switching = Annotation.define();          // (the same day in the other form: nothing was written)

const blank = (c) => c === undefined || /\s/.test(c);
// The line ranges of `doc` around the spots, each once
function around(doc, spots) {
  const out = [];
  for (const [f, t] of spots.sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1), from = doc.lineAt(f).from, to = doc.lineAt(t).to;
    if (last && from <= last.to) last.to = Math.max(last.to, to); else out.push({ from, to });
  }
  return out;
}
const styles = StateField.define({
  create: () => (cleanMarks() ? REST : NEAR),
  update(v, tr) {
    let put = null;
    for (const e of tr.effects) {
      if (e.is(setMode)) return e.value;
      if (e.is(dress)) (put ||= []).push(e.value);
    }
    if (!v.clean) return v;
    const typed = tr.isUserEvent("input.type") && !tr.annotation(byCommand), marked = tr.effects.some((e) => e.is(justMade));
    let { runs, lines, next, gone } = v;
    if (tr.docChanged || (tr.selection && (!tr.newSelection.eq(tr.startState.selection) || tr.isUserEvent("select.pointer")))) next = null;
    if (tr.docChanged) gone = null;
    if (tr.docChanged || put) {
      const { doc: old } = tr.startState, doc = tr.newDoc, spots = [], came = [];
      if (tr.docChanged) {
        if (runs.size) runs = runs.map(tr.changes);
        if (lines.size) lines = lines.map(tr.changes);
        tr.changes.iterChanges((fromA, toA, from, to, ins) => { came.push({ fromA, toA, from, to, ins: ins.toString() }); spots.push([from, to]); });
      }
      for (const { from, to } of put || []) spots.push([from, to]);
      const now = { runs, lines };
      if (runs.size || v.runs.size || put || v.next !== null) {
        for (const { from, to } of around(doc, spots)) {
          const text = doc.sliceString(from, to), bits = bitsIn(now, from, to), mine = came.filter((c) => c.from >= from && c.to <= to);
          for (const c of mine) {
            const oldText = old.sliceString(c.fromA, c.toA), oldBits = bitsIn(v, c.fromA, c.toA);
            if (!c.ins) {
              const b = common(oldText, oldBits);
              if (b !== null) gone = gone ? { at: gone.at, bits: gone.bits & b } : { at: c.from, bits: b };
              if (b && tr.isUserEvent("delete.backward")) next = goesOn(text, bits, c.from - from, b);
              continue;
            }
            const b = arriving(c, { typed, next: v.next, text, bits, at: c.from - from, oldText, oldBits });
            bits.set(b, c.from - from);
            // (the blanks after a word that c took out were plain only while there was none)
            if (typed && v.gone?.bits && v.gone.at === c.fromA) {
              const e = c.to - from;
              let k = e;
              while (k < text.length && blank(text[k]) && text[k] !== "\n") k++;
              if (k > e && k < text.length) for (const both = bits[k] & b[b.length - 1] & ~CODE; k-- > e;) bits[k] |= both;
            }
            const last = b.length - 1;
            if (typed && !c.ins.includes("\n") && blank(c.ins[last]) && (b[last] || v.next !== null)) next = b[last] & ~CODE;
          }
          for (const p of put || []) {
            if (p.from > to || p.to < from) continue;
            bits.fill(0, Math.max(p.from, from) - from, Math.min(p.to, to) - from);
            for (const r of p.runs) bits.fill(r.bits, Math.max(r.from - from, 0), Math.max(r.to - from, 0));
          }
          // what the lines can not have is seen to go now, not tomorrow
          for (let a = 0; a <= text.length;) {
            const n = text.indexOf("\n", a), z = n < 0 ? text.length : n, near = mine.filter((c) => c.from - from <= z && c.to - from >= a);
            if (z < text.length) bits[z] = 0;
            const f = near.length ? Math.max(0, near[0].from - from - a) : 0, t = near.length ? Math.min(z - a, near.at(-1).to - from - a) : z - a;
            bits.set(fit(text.slice(a, z), bits.slice(a, z), f, t), a);
            a = z + 1;
          }
          // (two stretches of one look that have come to touch are one)
          const made = toRuns(bits, from);
          if (!sameRuns(made, runsIn(now, from, to))) runs = runs.update({ filterFrom: from, filterTo: to, filter: (f, t) => t <= from || f >= to, add: made.map((r) => new Run(r.bits).range(r.from, r.to)) });
        }
      }
      for (const p of put || []) {
        const add = (p.lines || []).filter((l) => l.to > l.from).map((l) => new Source(l.md).range(l.from, l.to));
        if (lines.size || add.length) lines = lines.update({ filterFrom: p.from, filterTo: p.to, filter: (f, t) => t <= p.from || f >= p.to, add, sort: true });
      }
    }
    for (const e of tr.effects) if (e.is(setNext)) next = e.value;
    if (marked) next = 0;
    const fresh = marked || (v.fresh && !tr.docChanged && next === v.next);
    return runs === v.runs && lines === v.lines && next === v.next && fresh === v.fresh && gone === v.gone ? v : { ...v, runs, lines, next, fresh, gone };
  },
});
// The one style all the letters of a text have; null for no letters
function common(text, bits) {
  let b = null;
  for (let i = 0; i < text.length; i++) if (!blank(text[i])) b = b === null ? bits[i] : b & bits[i];
  return b;
}
// Letters taken back one by one: what is written in their place looks like them while their neighbours do
function goesOn(text, bits, at, b) {
  if (at === 0 || !blank(text[at - 1]) || text[at - 1] === "\n") return null;
  while (at > 0 && blank(text[at - 1]) && text[at - 1] !== "\n") at--;
  return at > 0 && text[at - 1] !== "\n" && bits[at - 1] === b ? b & ~CODE : null;
}
// The styles of letters that come in at `at`. A letter that is written has the style it stands in (`next`, or that of the
// letter before it, at a line's start the one after); one that takes the place of another looks as that did; and what is
// put in otherwise is plain, except in the middle of a style.
function arriving({ ins, to, from }, { typed, next, text, bits, at, oldText, oldBits }) {
  const out = new Uint8Array(ins.length), z = at + to - from;
  if (ins.includes("\n")) return out;
  const a0 = text.lastIndexOf("\n", at - 1) + 1, z0 = text.indexOf("\n", at), first = a0 + Math.max(0, kindOf(text.slice(a0, z0 < 0 ? undefined : z0)).start);       // (after a bullet)
  const L = at > first ? bits[at - 1] : null, N = z < text.length && text[z] !== "\n" ? bits[z] : null;
  const inside = (L ?? 0) & (N ?? 0), was = oldText ? common(oldText, oldBits) : null;
  if (typed && next !== null) out.fill(next);
  else if (was !== null && ins.length === oldText.length) return oldBits.slice();
  else if (was !== null) {
    let a = 0, e = 0;
    while (!typed && a < ins.length && a < oldText.length && ins[a] === oldText[a]) out[a] = oldBits[a++];
    while (!typed && e < ins.length - a && e < oldText.length - a && ins.at(-1 - e) === oldText.at(-1 - e)) { e++; out[ins.length - e] = oldBits[oldText.length - e]; }
    const mid = oldText.slice(a, oldText.length - e);
    out.fill(common(mid, oldBits.slice(a, oldText.length - e)) ?? inside, a, ins.length - e);
  } else out.fill(!typed ? inside : (L ?? N ?? 0) & ~CODE | inside & CODE);
  // (the space written before this letter was plain only until it came)
  if (typed && out[0] && !blank(ins[0])) {
    let k = at;
    while (k > 0 && blank(text[k - 1]) && text[k - 1] !== "\n") k--;
    if (k > 0 && k < at && text[k - 1] !== "\n") for (const both = bits[k - 1] & out[0] & ~CODE; k < at; k++) bits[k] |= both;
  }
  return out;
}

// Undo: the styles the touched lines had, and how the file had them. (Letters that only came in leave nothing to put back.)
const back = invertedEffects.of((tr) => {
  const v = tr.startState.field(styles, false), now = tr.state.field(styles, false);
  if (!v?.clean || !now?.clean || (v.runs === now.runs && v.lines === now.lines)) return [];
  const { doc } = tr.startState, spots = [], inv = tr.changes.invertedDesc;
  let only = true;
  tr.changes.iterChanges((a, z, from, to) => { spots.push([a, z]); if (z > a) only = false; });
  for (const e of tr.effects) if (e.is(dress)) { spots.push([inv.mapPos(e.value.from, -1), inv.mapPos(e.value.to, 1)]); only = false; }
  const out = [];
  for (const { from, to } of around(doc, spots)) {
    const runs = runsIn(v, from, to), lines = linesIn(v, from, to), a = tr.changes.mapPos(from, -1), z = tr.changes.mapPos(to, 1), after = runsIn(now, a, z);
    if (!runs.length && !lines.length && !after.length && !linesIn(now, a, z).length) continue;
    if (only) {
      const old = toBits(to - from, runs, from), nb = toBits(z - a, after, a);
      let same = true, k = 0;
      tr.changes.iterGaps((fa, fb, length) => { for (let i = Math.max(fa, from); same && i < Math.min(fa + length, to); i++) { same = nb[i - fa + fb - a] === old[i - from]; k++; } });
      if (same && k === to - from) continue;
    }
    out.push(dress.of({ from, to, runs, lines }));
  }
  return out;
});

// ---------------- reading and writing it ----------------
const of = (state) => state.field(styles, false) || NEAR;
export const isClean = (state) => of(state).clean;
// Whether an update changed what would be saved: words, or only how they look
export const changed = (u) => (u.docChanged && !u.transactions.every((t) => t.annotation(switching))) || (of(u.startState).runs !== of(u.state).runs || of(u.startState).lines !== of(u.state).lines) && isClean(u.startState) === isClean(u.state);
export const wasTyped = (u) => changed(u) && !u.transactions.every((t) => t.annotation(Transaction.remote));
// A line's styles, from its own start
export const lineRuns = (state, line) => runsIn(of(state), line.from, line.to).map((r) => ({ from: r.from - line.from, to: r.to - line.from, bits: r.bits }));
function lineMd(v, line) {
  const runs = v.runs.size ? runsIn(v, line.from, line.to).map((r) => ({ from: r.from - line.from, to: r.to - line.from, bits: r.bits })) : [];
  if (v.lines.size) for (const { md } of linesIn(v, line.from, line.to)) { const r = readLine(md); if (r.text === line.text && sameRuns(r.runs, runs)) return md; }
  if (!runs.length && !/[*_~`]/.test(line.text)) return line.text;
  // (a key changes one line, and a note may have hundreds: the others were written just before)
  const key = `${line.text}\0${runs.map((r) => `${r.from},${r.to},${r.bits}`).join(" ")}`;
  let md = writes.get(key);
  if (md === undefined) {
    if (writes.size > 4000) writes.clear();
    writes.set(key, md = writeLine(line.text, runs) ?? writeLine(line.text, []) ?? line.text);
  }
  return md;
}
const writes = new Map();
// The markdown of a text: what is saved
const kept = new WeakMap();
export function mdOf(state) {
  const v = of(state), { doc } = state;
  if (!v.clean) return doc.toString();
  const was = kept.get(v);
  if (was?.doc === doc) return was.md;
  let md = null;
  if (v.whole) { const r = v.whole.read ||= read(v.whole.md); if (r.text === doc.toString() && sameRuns(r.runs, runsIn(v, 0, doc.length))) md = v.whole.md; }
  if (md === null) {
    const text = doc.toString();
    if (!v.runs.size && !v.lines.size && !/[*_~`]/.test(text)) md = text;
    else { const out = []; for (let n = 1; n <= doc.lines; n++) out.push(lineMd(v, doc.line(n))); md = out.join("\n"); }
  }
  kept.set(v, { doc, md });
  return md;
}
// The markdown of from…to; of one line whole, the line as the file has it
export function mdSlice(state, from, to) {
  const v = of(state);
  if (!v.clean) return state.sliceDoc(from, to);
  const out = [];
  for (let at = from; ;) {
    const line = state.doc.lineAt(at), end = Math.min(line.to, to);
    if (at === line.from && end === line.to) out.push(lineMd(v, line));
    else {
      const text = line.text.slice(at - line.from, end - line.from), runs = runsIn(v, at, end).map((r) => ({ from: r.from - at, to: r.to - at, bits: r.bits }));
      out.push((at === line.from ? writeLine(text, runs) : null) ?? writePiece(text, runs));
    }
    if (to <= line.to) break;
    at = line.to + 1;
  }
  return out.join("\n");
}
export const mdLine = (state, n) => (isClean(state) ? lineMd(of(state), state.doc.line(n)) : state.doc.line(n).text);
// Markdown to be put into a text at `at`: { text, effect(where it is put): its styles }. `start`: it begins a line there
export function piece(state, md, start = true) {
  if (!isClean(state)) return { text: md, styled: false, effect: () => [] };
  const runs = [], lines = [], text = [];
  let at = 0;
  md.split("\n").forEach((l, i) => {
    const r = i || start ? readLine(l) : readPiece(l);
    for (const x of r.runs) runs.push({ from: x.from + at, to: x.to + at, bits: x.bits });
    if ((i || start) && r.text !== l && writeLine(r.text, r.runs) !== l) lines.push({ from: at, to: at + r.text.length, md: l });
    text.push(r.text); at += r.text.length + 1;
  });
  const by = (l, n) => l.map((x) => ({ ...x, from: x.from + n, to: x.to + n }));
  return { text: text.join("\n"), styled: runs.length > 0, look: { text: text.join("\n"), runs, lines }, effect: (n) => [dress.of({ from: n, to: n + at - 1, runs: by(runs, n), lines: by(lines, n) })] };
}
// The words of markdown as they would be seen here
export const wordsOfMd = (state, md) => (isClean(state) ? md.split("\n").map((l) => readLine(l).text).join("\n") : md);
// Whether what would be saved reads back as what is seen: always so (every edit sees to it, see `fit`)
export function readsBack(state) {
  const v = of(state), r = read(mdOf(state));
  return !v.clean || (r.text === state.doc.toString() && sameRuns(r.runs, runsIn(v, 0, state.doc.length)));
}
// What a state begins with, for EditorState.create: { doc, styles: an extension }
export function openMd(md) {
  if (!cleanMarks()) return { doc: md, styles: styles.init(() => NEAR) };
  const r = read(md);
  return { doc: r.text, styles: styles.init(() => valueOf(r, md)) };
}
// Makes a text the markdown `md`, by the smallest change of words and styles, line by line. `spec` goes along
export function setMd(view, md, spec = {}) {
  const { state } = view, { doc } = state;
  if (!isClean(state)) return change(view, 0, doc.length, md, [], spec);
  const was = mdOf(state).split("\n"), now = md.split(/\r\n?|\n/);
  let a = 0, z = 0;
  while (a < was.length && a < now.length && was[a] === now[a]) a++;
  if (a === was.length && a === now.length) return false;
  while (z < was.length - a && z < now.length - a && was.at(-1 - z) === now.at(-1 - z)) z++;
  // (whole lines; where all the old ones stay, or all the new ones are there, the line before or after goes along)
  if (a + z === was.length || a + z === now.length) { if (a) a--; else z--; }
  const from = doc.line(a + 1).from, to = doc.line(was.length - z).to, p = piece(state, now.slice(a, now.length - z).join("\n"));
  return change(view, from, to, p.text, p.effect(from), spec);
}
function change(view, from, to, text, effects, spec) {
  const old = view.state.sliceDoc(from, to);
  let a = 0, z = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  while (z < old.length - a && z < text.length - a && old.at(-1 - z) === text.at(-1 - z)) z++;
  const same = a === old.length && a === text.length;
  if (same && !effects.length) return false;
  view.dispatch({ ...spec, ...(same ? {} : { changes: { from: from + a, to: to - z, insert: text.slice(a, text.length - z) } }), effects: [...effects, ...(spec.effects || [])] });
  return true;
}

// ---------------- the setting is changed ----------------
// The text in its other form, the cursor at its letter. Undo starts anew: its steps are those of the form that was.
const past = new Compartment();
export const forget = (anew) => past.reconfigure(anew ? history() : []);
export const undoSteps = () => past.of(history());
export function toMode(view) {
  const { state } = view, clean = cleanMarks();
  if (of(state).clean === clean) return;
  const md = mdOf(state), old = state.doc.toString().split("\n"), r = clean ? read(md) : { text: md }, now = r.text.split("\n"), changes = [];
  for (let i = 0, at = 0; i < old.length; at += old[i++].length + 1) if (old[i] !== now[i]) changes.push(...lineChanges(old[i], now[i], at));
  const set = state.changes(changes);
  view.dispatch({ changes: set, effects: [setMode.of(clean ? valueOf(r, md) : NEAR), forget()], selection: state.selection.map(set, 1),
    annotations: [Transaction.addToHistory.of(false), switching.of(true)], filter: false });
  view.dispatch({ effects: forget(true) });
}
// One of two texts has signs more than the other: only those come or go
function lineChanges(a, b, at) {
  const out = [], [long, short] = a.length > b.length ? [a, b] : [b, a];
  let k = 0;
  for (let i = 0; i < long.length; i++) {
    if (long[i] === short[k]) { k++; continue; }
    const from = i;
    while (i + 1 < long.length && long[i + 1] !== short[k]) i++;
    out.push(long === a ? { from: at + from, to: at + i + 1 } : { from: at + k, insert: long.slice(from, i + 1) });
  }
  return k === short.length ? out : [{ from: at, to: at + a.length, insert: b }];
}

// ---------------- copy and paste ----------------
// What is copied is markdown, and what is pasted is read as such, except in code and in a table
const copying = EditorView.clipboardOutputFilter.of((text, state) => {
  if (!isClean(state)) return text;
  const { ranges, main } = state.selection, picked = ranges.filter((r) => !r.empty);
  let parts = picked.map((r) => [r.from, r.to]);
  if (!parts.length) parts = [...new Set(ranges.map((r) => state.doc.lineAt(r.from).from))].map((p) => [p, state.doc.lineAt(p).to]);
  const plain = (ps) => ps.map(([a, z]) => state.sliceDoc(a, z)).join("\n"), md = (ps) => ps.map(([a, z]) => mdSlice(state, a, z)).join("\n");
  return plain(parts) === text ? md(parts) : state.sliceDoc(main.from, main.to) === text ? mdSlice(state, main.from, main.to) : text;
});
const pasted = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !isClean(tr.startState) || !["input.paste", "input.drop", "move.drop"].some((n) => tr.isUserEvent(n)) || tr.effects.some((e) => e.is(dress))) return tr;
  const changes = [], effects = [], doc = tr.newDoc;
  let by = 0;
  tr.changes.iterChanges((fromA, toA, from, to, ins) => {
    const text = ins.toString();
    if (!text || asTyped(tr.startState, fromA)) return;
    const p = piece(tr.startState, text, doc.lineAt(from).from === from);
    if (p.text === text && !p.styled) return;         // (plain words look like those they come between)
    if (p.text !== text) changes.push({ from, to, insert: p.text });
    effects.push(...p.effect(from + by)); by += p.text.length - text.length;
  });
  return effects.length ? [tr, { changes, effects, sequential: true }] : tr;
});
// In code and in a table a sign is a letter
export function asTyped(state, p) {
  const line = state.doc.lineAt(p);
  if (["row", "fence"].includes(kindOf(line.text).kind)) return true;
  const v = of(state), at = (q) => (runsIn(v, q, q + 1)[0]?.bits || 0) & CODE;
  return p > line.from && p < line.to && !!at(p - 1) && !!at(p);
}

export const hasCode = (state, from, to) => isClean(state) && runsIn(of(state), from, to).some((r) => r.bits & CODE);

// ---------------- marks that are typed ----------------
// When the sign that closes them is written by hand, the marks go and the words get the style, in a step of its own: undo
// (or Backspace, right then) gives them back, as letters.
let byHand = null;          // the editor a letter was just written in
// converting(view, run, changes): what vim's . keeps; quiet(view): nothing is written by hand just now; writing(view): in
// vim, insert mode; looks(): how the letters look that a command puts in now; command(): and whether it is one of vim's
const listener = { converting: (view, run) => run(), quiet: () => false, writing: () => true, looks: () => [], command: () => false };
export function stylesHost(h) { Object.assign(listener, h); }
export function convert(view) {
  const { state } = view, v = of(state), { ranges, mainIndex } = state.selection;
  if (!v.clean || state.readOnly || ranges.some((r) => !r.empty)) return false;
  const changes = [], found = [], seen = new Set();
  for (const { head } of ranges) {
    const line = state.doc.lineAt(head);
    if (seen.has(line.from) || !/[*_~`]/.test(line.text[head - line.from - 1] || "")) continue;
    seen.add(line.from);
    const c = closed(line.text, lineRuns(state, line), head - line.from);
    if (!c) continue;
    const at = (p) => p + line.from, code = c.bits & CODE;
    if (code && c.text !== line.text.slice(c.open[1], c.close[0])) changes.push({ from: at(c.open[0]), to: at(c.close[1]), insert: c.text });
    else changes.push({ from: at(c.open[0]), to: at(c.open[1]) }, { from: at(c.close[0]), to: at(c.close[1]) });
    found.push({ head, from: at(c.open[0]), length: c.text.length, bits: c.bits, was: code ? [] : runsIn(v, at(c.open[1]), at(c.close[0])), open: at(c.open[1]) });
  }
  if (!found.length) return false;
  const set = state.changes(changes);
  const effects = found.map((f) => {
    const from = set.mapPos(f.from, -1), b = new Uint8Array(f.length).fill(f.bits);
    for (const r of f.was) for (let i = r.from; i < r.to; i++) b[i - f.open] |= r.bits;
    return dress.of({ from, to: from + f.length, runs: toRuns(b, from) });
  });
  const selection = EditorSelection.create(ranges.map((r) => EditorSelection.cursor(set.mapPos(r.head, 1))), mainIndex);
  listener.converting(view, () => view.dispatch({ changes: set, effects: [...effects, justMade.of(null)], selection, annotations: isolateHistory.of("full"), userEvent: "input.mark", scrollIntoView: true }), set);
  return true;
}
const typing = [
  Prec.highest(EditorView.inputHandler.of((view) => { byHand = view; queueMicrotask(() => { if (byHand === view) byHand = null; }); return false; })),
  Prec.lowest(EditorView.updateListener.of((u) => {       // (after everyone else has seen the letter)
    if (!u.docChanged) return;
    const mine = byHand === u.view;
    byHand = null;
    if (!mine || !isClean(u.state) || listener.quiet(u.view)) return;
    if (u.view.composing || u.view.compositionStarted) { looks.add(u.view); return; }
    convert(u.view);
  })),
  EditorView.domEventObservers({ compositionend(e, view) { if (looks.has(view)) setTimeout(() => { if (looks.delete(view) && !view.composing) convert(view); }, 0); } }),
];
const looks = new Set();           // the editors whose words were composed, looked at once that is over
// Backspace right after it: the marks are back
export function takeBack(view) {
  if (!of(view.state).fresh) return false;
  listener.converting(view, () => undo(view), null);
  return true;
}

// ---------------- the keys for bold, italic and struck ----------------
// The style a letter written now would have
export function nextStyle(state) {
  const v = of(state), { head } = state.selection.main;
  if (!v.clean) return 0;
  if (v.next !== null) return v.next;
  if (!v.runs.size) return 0;
  const line = state.doc.lineAt(head), at = (p) => runsIn(v, p, p + 1)[0]?.bits || 0;
  const L = head > line.from + Math.max(0, kindOf(line.text).start) ? at(head - 1) : null, N = head < line.to ? at(head) : null;
  return (L ?? N ?? 0) & ~CODE | (L ?? 0) & (N ?? 0) & CODE;
}
// Every line's words in `ranges`, each by itself: off when all of them have it, else on. { effects, spots: the words of
// each range }, or null
export function planStyle(state, ranges, bit) {
  const rows = [], v = of(state), { doc } = state;
  for (let n = doc.lineAt(ranges[0].from).number; n <= doc.lineAt(ranges.at(-1).to).number; n++) {
    const line = doc.line(n), { start, kind } = kindOf(line.text);
    if (start < 0) continue;
    const bits = bitsIn(v, line.from, line.to), picked = [];
    for (const r of ranges) {
      const a = Math.max(r.from, line.from) - line.from, z = Math.min(r.to, line.to) - line.from, t = z > a ? reach(line.text, bits, start, a, z) : null;
      if (t) picked.push({ r, t });
    }
    if (picked.length) rows.push({ line, bits, picked, heading: kind === "head", on: styled(line.text, bits, picked.map((p) => p.t), bit) });
  }
  const parts = rows.some((p) => !p.heading) ? rows.filter((p) => !p.heading) : rows;       // (headings among other lines stay as they are)
  const on = !parts.every((p) => p.on), effects = [], spots = new Map();
  for (const { line, bits, picked } of parts) {
    const now = restyled(line.text, bits, picked.map((p) => p.t), bit, on);
    if (!now) continue;
    effects.push(dress.of({ from: line.from, to: line.to, runs: toRuns(now, line.from), lines: linesIn(v, line.from, line.to) }));
    for (const { r, t: [a, z] } of picked) { const s = spots.get(r); spots.set(r, s ? [s[0], line.from + z] : [line.from + a, line.from + z]); }
  }
  return spots.size ? { effects, spots } : null;
}
const once = { annotations: isolateHistory.of("full"), userEvent: "input.format", scrollIntoView: true };
export function putStyle(view, bit) {
  const { state } = view, { main } = state.selection;
  if (!main.empty) {
    const plan = planStyle(state, [main], bit);
    if (!plan) return;
    const [a, z] = plan.spots.get(main), selection = main.head < main.anchor ? { anchor: z, head: a } : { anchor: a, head: z };
    listener.converting(view, () => view.dispatch({ ...once, effects: plan.effects, selection }), state.changes([]));
    return;
  }
  const line = state.doc.lineAt(main.head), p = main.head - line.from, { start } = kindOf(line.text);
  if (start < 0 || p < start) return;
  const bits = bitsIn(of(state), line.from, line.to);
  if (p > 0 && bits[p - 1] & bits[p] & CODE) return;
  const [a, z] = word(line.text, p, p + 1), at = reach(line.text, bits, start, Math.max(p - 1, start), p + 1);
  // in a word, or a tag or a link: all of it. Anywhere else the key is for what is written next
  const inside = /[\p{L}\p{N}\p{M}\ud800-\udfff]/u.test(line.text[p] || "") || z - a > 1;
  const whole = at && at[0] < p && at[1] > p && at[1] - at[0] > 2 ? at : null;
  if (inside || whole) {
    const plan = planStyle(state, [{ from: line.from + (inside ? a : whole[0]), to: line.from + (inside ? z : whole[1]) }], bit);
    if (plan) listener.converting(view, () => view.dispatch({ ...once, effects: plan.effects }), state.changes([]));
    return;
  }
  view.dispatch({ effects: setNext.of(nextStyle(state) & ~CODE ^ bit) });
}
// What c took out was all of one look: so is what is written in its place
export function likeGone(view) {
  const { gone } = of(view.state);
  if (gone?.bits && gone.at === view.state.selection.main.head) view.dispatch({ effects: setNext.of(gone.bits & ~CODE) });
}

// ---------------- drawing ----------------
const NAMES = [[CODE, "code"], [2, "em"], [4, "strike"], [1, "strong"]];
export function drawStyles(b, state, from, to, markOf) {
  for (const r of runsIn(of(state), from, to)) b.add(r.from, r.to, markOf(NAMES.filter(([bit]) => r.bits & bit).map(([, n]) => `cm-${n}`).join(" ")));
}
// The cursor says how the next letter will look: it leans for italics and is a little heavier for bold (style.css)
const hint = EditorView.editorAttributes.of((view) => {
  const b = view.hasFocus && view.state.selection.main.empty && listener.writing(view) ? nextStyle(view.state) : 0;
  return b & 3 ? { class: `${b & 1 ? "cw-next-strong" : ""} ${b & 2 ? "cw-next-em" : ""}`.trim() } : null;
});


// ---------------- words that are cut and put in elsewhere ----------------
// Letters and how they look, apart from any page: { text, runs, lines } from their own start, and md, their markdown.
// parts: [from, to] of each piece, one to a line
export function lookAt(state, parts) {
  const v = of(state), runs = [], lines = [], text = [];
  let at = 0;
  for (const [a, z] of parts) {
    for (const r of runsIn(v, a, z)) runs.push({ from: r.from - a + at, to: r.to - a + at, bits: r.bits });
    for (const l of linesIn(v, a, z)) if (l.from >= a && l.to <= z) lines.push({ from: l.from - a + at, to: l.to - a + at, md: l.md });
    text.push(state.sliceDoc(a, z)); at += z - a + 1;
  }
  return { text: text.join("\n"), runs, lines, md: () => parts.map(([a, z]) => mdSlice(state, a, z)).join("\n") };
}
const moved = (l, by) => l.map((r) => ({ ...r, from: r.from + by, to: r.to + by }));
export function cutLook({ text, runs, lines }, from, to) {
  const part = (l) => l.filter((r) => r.from < to && r.to > from).map((r) => ({ ...r, from: Math.max(r.from, from) - from, to: Math.min(r.to, to) - from }));
  return { text: text.slice(from, to), runs: part(runs), lines: part(lines.filter((l) => l.from >= from && l.to <= to)) };
}
export const joinLooks = (a, b) => ({ text: a.text + b.text, runs: [...a.runs, ...moved(b.runs, a.text.length)], lines: [...a.lines, ...moved(b.lines, a.text.length)] });
export const putLook = (look, at) => dress.of({ from: at, to: at + look.text.length, runs: moved(look.runs, at), lines: moved(look.lines, at) });
// Where in `ins` the letters of `look` are: once, several times, as lines of their own, or each line with other blanks
// before it. The effects for them, null when they are not what is there
function laid(look, ins, at) {
  const { text } = look, out = [];
  if (!text || !(look.runs.length || look.lines.length)) return null;
  let i = ins[0] === "\n" && text[0] !== "\n" ? 1 : 0;
  for (; i < ins.length; i += text.length) {
    if (ins.startsWith(text, i)) { out.push(putLook(look, at + i)); continue; }
    if (text.endsWith("\n") && ins.slice(i) === text.slice(0, -1)) return [...out, putLook(cutLook(look, 0, text.length - 1), at + i)];
    break;
  }
  if (i >= ins.length) return out;
  out.length = 0;
  const rows = [];
  let n = 0;
  for (const s of text.split("\n")) { if (s.trim()) rows.push([n + s.length - s.trimStart().length, n + s.length]); n += s.length + 1; }
  n = i = 0;
  for (const s of ins.split("\n")) {
    if (s.trim()) {
      const [a, z] = rows[i++ % rows.length] || [0, 0];
      if (s.trimStart() !== text.slice(a, z)) return null;
      out.push(putLook(cutLook(look, a, z), at + n + s.length - (z - a)));
    }
    n += s.length + 1;
  }
  return out;
}
const asPut = EditorState.transactionExtender.of((tr) => {
  if (!tr.docChanged || !isClean(tr.startState)) return null;
  const looks = tr.effects.some((e) => e.is(dress)) ? [] : listener.looks(), effects = [], command = listener.command();
  if (looks.length) tr.changes.iterChanges((fromA, toA, from, to, ins) => {
    const text = ins.toString();
    if (!text || asTyped(tr.startState, fromA)) return;
    for (const look of looks) { const e = laid(look, text, from); if (e) { effects.push(...e); return; } }
  });
  return effects.length || command ? { effects, annotations: command ? byCommand.of(true) : [] } : null;
});

export const styling = [back, copying, pasted, asPut, typing, hint];
