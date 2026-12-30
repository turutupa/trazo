// Settings → Show marks: Never. The page then holds the words alone, and here is what goes with them: which are bold,
// italic, struck or code, and how the lines were written in the file (reading and writing: inline.js). With "near" the
// page holds the markdown itself, as marks.js and format.js have it, and all this rests.
//
// Everything that means markdown goes through mdOf, setMd and openMd; the text of the editor is only what is seen.
import { matchLines } from "./merge.js";
import { EditorView } from "@codemirror/view";
import { Annotation, ChangeSet, Compartment, EditorSelection, EditorState, Prec, RangeSet, RangeValue, StateEffect, StateField, Transaction } from "@codemirror/state";
import { history, historyField, invertedEffects, isolateHistory, undo } from "@codemirror/commands";
import { cleanMarks } from "./clean.js";
import { CODE, closed, fit, isRaw, kindOf, overMark, reach, readLine, readPiece, restyled, sameRuns, styled, toBits, toRuns, tooLong, withMarks, word, writeLine, writePiece } from "./inline.js";
import { fenced } from "./lists.js";
import { times } from "./lines.js";
import { steps, whence } from "./whence.js";

// ---------------- what goes with a text ----------------
// A stretch of one look, and a line as the file has it (only where it would be written another way: _x_, \*). Letters
// put in at an end of either are not part of it.
class Run extends RangeValue { constructor(bits) { super(); this.bits = bits; } eq(o) { return o.bits === this.bits; } }
class Source extends RangeValue { constructor(md) { super(); this.md = md; } eq(o) { return o.md === this.md; } }
Run.prototype.startSide = Source.prototype.startSide = 1; Run.prototype.endSide = Source.prototype.endSide = -1;
const EMPTY = RangeSet.empty;
// clean: this text is without its marks; next: the style the next letter gets, null for the one it stands in; fresh: marks
// have just turned into a style, by the last key; keyed: { was } a key has just chosen `next`, and what it was before; gone: { at, bits } the style of what was just taken out; code: its blocks
// of code (between two lines of ```, src/lists.js), where every sign is a letter: list, [from, to] of each, and open: where
// the first ``` stands that nothing closes yet
const NO_CODE = { list: [], open: Infinity };
const NEAR = { clean: false, runs: EMPTY, lines: EMPTY, next: null, keyed: null, fresh: false, gone: null, code: NO_CODE };
const REST = { ...NEAR, clean: true };
const own = (set, C) => (from, to) => { const out = []; set.between(from, to, (f, t, v) => { if (f < to && t > from) out.push(C(f, t, v)); }); return out; };
const runsIn = (v, from, to) => own(v.runs, (f, t, r) => ({ from: Math.max(f, from), to: Math.min(t, to), bits: r.bits }))(from, to);
const linesIn = (v, from, to) => own(v.lines, (f, t, s) => ({ from: f, to: t, md: s.md }))(from, to);
const bitsIn = (v, from, to) => toBits(to - from, runsIn(v, from, to), from);

const FENCY = /^ {0,3}(?:`{3}|~{3})/m;
function codeIn(text) {
  if (!FENCY.test(text)) return NO_CODE;
  const rows = text.split("\n"), inside = fenced(rows), list = [];
  let at = 0, open = Infinity;
  rows.forEach((l, i) => {
    if (!inside[i]) { if (open === Infinity && kindOf(l).kind === "fence") open = at; }
    else if (inside[i - 1]) list.at(-1)[1] = at + l.length;
    else list.push([at, at + l.length]);
    at += l.length + 1;
  });
  return { list, open };
}
const inCode = ({ code }, p) => code.list.some(([a, z]) => p >= a && p <= z);
const codeLine = (state, line) => inCode(of(state), line.from);
function codeAfter({ code }, tr) {
  const { doc: old } = tr.startState, doc = tr.newDoc, whole = (d, a, z) => d.sliceString(d.lineAt(a).from, d.lineAt(z).to), at = (p, by) => (p === Infinity ? p : tr.changes.mapPos(p, by));
  let same = true;
  tr.changes.iterChangedRanges((a, z, from, to) => { same &&= !FENCY.test(whole(old, a, z)) && !FENCY.test(whole(doc, from, to)); });
  return !same ? codeIn(doc.toString()) : code === NO_CODE ? code : { list: code.list.map(([a, z]) => [at(a, 1), at(z, -1)]), open: at(code.open, 1) };
}

// Lines of markdown: { text, runs, lines }. inside: which of them are in a block of code; start: the first begins a line
function looksOf(rows, inside = fenced(rows), start = true) {
  const runs = [], lines = [], text = [];
  let at = 0;
  rows.forEach((l, i) => {
    const r = inside[i] ? { text: l, runs: [] } : i || start ? readLine(l) : readPiece(l);
    for (const x of r.runs) runs.push({ from: x.from + at, to: x.to + at, bits: x.bits });
    if ((i || start) && r.text !== l && writeLine(r.text, r.runs) !== l) lines.push({ from: at, to: at + r.text.length, md: l });
    text.push(r.text); at += r.text.length + 1;
  });
  return { text: text.join("\n"), runs, lines };
}
const read = (md) => looksOf(md.split(/\r\n?|\n/));
const runSet = (runs) => (runs.length ? RangeSet.of(runs.map((r) => new Run(r.bits).range(r.from, r.to))) : EMPTY);
const lineSet = (lines) => (lines.length ? RangeSet.of(lines.map((l) => new Source(l.md).range(l.from, l.to))) : EMPTY);
const valueOf = ({ text, runs, lines }, md) => ({ ...REST, runs: runSet(runs), lines: lineSet(lines), code: codeIn(text), whole: /\r/.test(md) ? { md } : null });

// ---------------- changes ----------------
// (nothing changes: said before all, as an effect of a change that follows another is asked with the length of the text before)
const still = (m) => m.empty;
// These styles, and no others, from…to: { from, to, runs, lines }. What is pasted, what a key does
export const dress = StateEffect.define({
  map(v, m) {
    if (still(m)) return v;
    const { from, to, runs, lines } = v;
    const move = (l) => l.map((r) => ({ ...r, from: m.mapPos(r.from, 1), to: m.mapPos(r.to, -1) })).filter((r) => r.to > r.from);
    const a = m.mapPos(from, 1), z = m.mapPos(to, -1);
    return z < a ? undefined : { from: a, to: z, runs: move(runs), lines: move(lines || []) };
  },
});
// Undo: of the letters in each part the styles in `mask` are as they were, and no other ({ parts: [{ from, to, mask, bits }],
// lines: how the file had them, md null for nothing of its own }). So what was written or styled beside them meanwhile, here or in another window, stays.
const mend = StateEffect.define({
  map(v, m) {
    if (still(m)) return v;
    // (a change from elsewhere is told as it is in the text now, and these places are in the one that undo gives back)
    const own = m instanceof ChangeSet, by = own ? m : v.undo && m.mapDesc(v.undo, true), { parts, lines } = v;
    if (!by) return undefined;
    const move = (l) => l.map((r) => ({ ...r, from: by.mapPos(r.from, 1), to: by.mapPos(r.to, -1) })).filter((r) => r.to > r.from);
    return { parts: move(parts), lines: move(lines), undo: own ? null : v.undo.mapDesc(m) };
  },
});
const byCommand = Annotation.define();                // (vim's own doing in normal mode, not letters that are written)
const setNext = StateEffect.define(), setKeyed = StateEffect.define(), justMade = StateEffect.define(), setMode = StateEffect.define();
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
    for (const e of tr.effects) if (e.is(setMode)) return e.value;
    return v.clean ? turn(v, tr).value : v;
  },
});
const sources = (lines, add) => (add.length ? lines.update({ add: add.map((l) => new Source(l.md).range(l.from, l.to)), sort: true }) : lines);
// What a transaction makes of the styles: { value, others: the lines that can not stay as they would be then (see `other`) }
const turns = new WeakMap();           // (asked twice: by the filter that sees to those lines, and by the field)
function turn(v, tr) {
  let t = turns.get(tr);
  if (t?.v !== v) turns.set(tr, t = { v, ...work(v, tr) });
  return t;
}
function work(v, tr) {
  const put = tr.effects.filter((e) => e.is(dress) || e.is(mend)), others = [];
  const typed = tr.isUserEvent("input.type") && !tr.annotation(byCommand), marked = tr.effects.some((e) => e.is(justMade)), again = tr.isUserEvent("undo") || tr.isUserEvent("redo");
  let { runs, lines, next, gone, code } = v;
  if (tr.docChanged || (tr.selection && (!tr.newSelection.eq(tr.startState.selection) || tr.isUserEvent("select.pointer")))) next = null;
  if (tr.docChanged) { gone = null; code = codeAfter(v, tr); }
  if (tr.docChanged || put.length) {
    const { doc: old } = tr.startState, doc = tr.newDoc, spots = [], came = [], add = [], inv = tr.changes.invertedDesc;
    if (tr.docChanged) {
      if (runs.size) runs = runs.map(tr.changes);
      if (lines.size) lines = lines.map(tr.changes);
      tr.changes.iterChanges((fromA, toA, from, to, ins) => { came.push({ fromA, toA, from, to, ins: ins.toString() }); spots.push([from, to]); });
    }
    const dressed = [];
    for (const { value } of put) for (const { from, to } of value.parts ? [...value.parts, ...value.lines] : [value]) { spots.push([from, to]); if (!value.parts) dressed.push([from, to]); }
    const now = { runs, lines }, touched = around(doc, spots), placed = !typed && came.length ? elsewhere(v, tr, came) : null;
    const seen = (from, to, bits, mine) => {        // each line of a piece, once its styles are known
      const text = doc.sliceString(from, to);
      for (let a = 0; a <= text.length;) {
        const n = text.indexOf("\n", a), z = n < 0 ? text.length : n, at = from + a, near = mine.filter((c) => c.from <= from + z && c.to >= at), line = text.slice(a, z), mybits = bits.slice(a, z);
        if (z < text.length) bits[z] = 0;
        const o = tr.docChanged && !again && other(v, tr, { at, text: line, bits: mybits, near, typed, code, dressed, old, inv, lines });
        if (o) others.push(o);
        // what the lines can not have is seen to go now, not tomorrow
        const f = near.length ? Math.max(0, near[0].from - at) : 0, t = near.length ? Math.min(z - a, near.at(-1).to - at) : z - a;
        bits.set(o || inCode({ code }, at) ? new Uint8Array(z - a) : fit(line, mybits, f, t), a);
        a = z + 1;
      }
      // (two stretches of one look that have come to touch are one)
      const made = toRuns(bits, from);
      if (!sameRuns(made, runsIn(now, from, to))) runs = runs.update({ filterFrom: from, filterTo: to, filter: (f, t) => t <= from || f >= to, add: made.map((r) => new Run(r.bits).range(r.from, r.to)) });
    };
    for (const { from, to } of touched) {
      const text = doc.sliceString(from, to), bits = bitsIn(now, from, to), mine = came.filter((c) => c.from >= from && c.to <= to);
      for (const c of mine) {
        const oldText = old.sliceString(c.fromA, c.toA), oldBits = bitsIn(v, c.fromA, c.toA);
        if (!c.ins) {
          const b = common(oldText, oldBits);
          if (b !== null) gone = gone ? { at: gone.at, bits: gone.bits & b } : { at: c.from, bits: b };
          if (b && tr.isUserEvent("delete.backward")) next = goesOn(text, bits, c.from - from, b);
          continue;
        }
        // (letters that undo gives back look as `mend` says, and are plain where it says nothing)
        const b = again ? new Uint8Array(c.ins.length) : arriving(c, { typed, next: v.next, text, bits, at: c.from - from, oldText, oldBits, v, add, look: placed?.(c), pasted: ["input.paste", "input.drop", "move.drop"].some((n) => tr.isUserEvent(n)) });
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
      for (const { value: p } of put) {
        for (const { from: a, to: z, mask, bits: b } of p.parts || []) for (let i = Math.max(a, from); i < Math.min(z, to); i++) bits[i - from] = (bits[i - from] & ~mask) | b;
        if (p.parts || p.from > to || p.to < from) continue;
        bits.fill(0, Math.max(p.from, from) - from, Math.min(p.to, to) - from);
        for (const r of p.runs) bits.fill(r.bits, Math.max(r.from - from, 0), Math.max(r.to - from, 0));
      }
      seen(from, to, bits, mine);
    }
    // the lines that are in a block of code now, or no more, because of a \`\`\` further up or down
    if (code !== v.code && (code.list.length || v.code.list.length)) {
      let k = 0;
      for (let n = 1, at = 0; n <= doc.lines; n++) {
        const { from, to } = doc.line(n);
        while (touched[k] && touched[k].to < from) k++;
        if (!(touched[k]?.from <= from) && inCode({ code }, from) !== inCode(v, inv.mapPos(from, 1))) seen(from, to, bitsIn(now, from, to), []);
      }
    }
    lines = sources(lines, add);
    for (const { value: p } of put) {
      const own = (p.lines || []).filter((l) => l.to > l.from), over = p.parts ? own : [p];
      for (const o of over) if (lines.size) lines = lines.update({ filterFrom: o.from, filterTo: o.to, filter: (f, t) => t <= o.from || f >= o.to });
      lines = sources(lines, own.filter((l) => l.md !== null));
    }
  }
  let { keyed } = next === v.next && !tr.docChanged ? v : { keyed: null };
  for (const e of tr.effects) if (e.is(setNext)) { next = e.value; keyed = null; } else if (e.is(setKeyed)) { next = e.value.next; keyed = e.value; }
  if (marked) next = 0;
  const fresh = marked || (v.fresh && !tr.docChanged && next === v.next);
  const same = runs === v.runs && lines === v.lines && next === v.next && keyed === v.keyed && fresh === v.fresh && gone === v.gone && code === v.code;
  return { value: same ? v : { ...v, runs, lines, next, keyed, fresh, gone, code }, others };
}
// A line that can not stay as it would be after a change, and what it is then: { from, to, text, runs, lines }, or null.
// - One of which a part stood there as in the file, marks and all, is read anew, as the file would be.
// - In a block of code every sign is a letter: styles become the marks they are in the file.
// - Styled words that come to a line's start by another way than writing there, and would be a time, a title or a bullet,
//   keep to being words by their marks; so does a line that is too long to be read back.
function other(v, tr, { at, text, bits, near, typed, code, dressed, old, inv, lines }) {
  const end = at + text.length, parts = [], runs = toRuns(bits);
  let p = at, q = near[0]?.from <= at ? 0 : inv.mapPos(at, 1);
  for (const c of [...near, null]) {
    const z = c ? Math.min(Math.max(c.from, p), end) : end;
    if (z > p) parts.push({ a: p - at, z: z - at, line: old.lineAt(q) });
    if (!c) break;
    p = Math.min(c.to, end); q = c.toA;
    if (p > z) parts.push({ a: z - at, z: p - at, line: null });
  }
  const inside = inCode({ code }, at), asFile = (l) => inCode(v, l.from) || (isRaw(l.text) && !runsIn(v, l.from, l.to).length), raw = parts.some((x) => x.line && asFile(x.line));
  const exact = dressed.some(([f, t]) => f <= at && t >= end);
  if (exact && (!runs.length || parts.some((x) => x.line))) return null;            // (a whole line put there as it is to be)
  let md = null;
  if (raw) {
    md = "";
    for (const { a, z, line } of parts) {
      const mine = line ? asFile(line) : !dressed.some(([f, t]) => f < at + z && t > at + a);
      md += mine ? text.slice(a, z) : writePiece(text.slice(a, z), toRuns(bits.slice(a, z)));
    }
  }
  let to;
  if (inside) {
    if (md === null) {
      const src = linesIn({ lines }, at, end).find((l) => readLine(l.md).text === text && sameRuns(readLine(l.md).runs, runs));
      // (letters that were written behind the first ``` are what they look like)
      md = src ? src.md : !runs.length && !parts.some((x) => x.line && x.line.from <= v.code.open) ? text : withMarks(text, bits);
    }
    to = { text: md, runs: [], lines: [] };
  } else if (raw) to = looksOf([md], [false]);
  else {
    const byHand = typed && !near.some((c) => c.ins.includes("\n") || old.lineAt(c.fromA).to < c.toA);
    if (!(!byHand && overMark(text, bits)) && !((runs.length || parts.some((x) => x.line)) && tooLong(text, runs))) return null;
    to = looksOf([withMarks(text, bits)], [false]);
  }
  return to.text === text && sameRuns(to.runs, runs) ? null : { from: at, to: end, ...to };
}
// (last of all that see to a change: what it will be is known here)
const settling = EditorState.transactionFilter.of((tr) => {
  const v = of(tr.startState);
  if (!tr.docChanged || !v.clean || tr.effects.some((e) => e.is(setMode))) return tr;
  const { others } = turn(v, tr);
  if (!others.length) return tr;
  const changes = [], effects = [];
  let by = 0;
  for (const o of others.sort((a, b) => a.from - b.from)) {
    changes.push(...lineChanges(tr.newDoc.sliceString(o.from, o.to), o.text, o.from));
    effects.push(putLook(o, o.from + by));
    by += o.text.length - (o.to - o.from);
  }
  return [tr, { changes, effects, sequential: true }];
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
// letter before it, at a line's start the one after). Letters that a command only moved, or wrote in capitals, are the same
// letters: they keep their styles, wherever it put them. What takes the place of other words has the style all of those
// had, and what is put in otherwise is plain, except in the middle of a style.
function arriving({ ins, to, from, fromA }, { typed, next, text, bits, at, oldText, oldBits, v, add, look, pasted }) {
  const out = new Uint8Array(ins.length), z = at + to - from;
  if (look) { for (const r of look.runs) out.fill(r.bits, r.from, r.to); add.push(...look.lines.map((l) => ({ ...l, from: l.from + from, to: l.to + from }))); return out; }
  const same = !typed && !pasted && oldText ? whence(oldText, ins) : null;
  if (ins.includes("\n") && !same) return out;
  const a0 = text.lastIndexOf("\n", at - 1) + 1, z0 = text.indexOf("\n", at), first = a0 + Math.max(0, kindOf(text.slice(a0, z0 < 0 ? undefined : z0)).start);       // (after a bullet)
  const L = at > first ? bits[at - 1] : null, N = z < text.length && text[z] !== "\n" ? bits[z] : null;
  const inside = (L ?? 0) & (N ?? 0), was = oldText ? common(oldText, oldBits) : null;
  if (typed && next !== null) out.fill(next);
  else if (same) {
    for (let i = 0; i < ins.length;) {
      if (same[i] >= 0) { out[i] = oldBits[same[i]]; i++; continue; }
      let e = i;
      while (e < ins.length && same[e] < 0) e++;
      out.fill((i ? out[i - 1] : L ?? 0) & (e < ins.length ? oldBits[same[e]] : N ?? 0), i, e); i = e;
    }
    for (const l of linesIn(v, fromA, fromA + oldText.length)) {
      const i = same.indexOf(l.from - fromA);
      if (l.from >= fromA && l.to <= fromA + oldText.length && i >= 0 && !oldText.slice(l.from - fromA, l.to - fromA).includes("\n")) add.push({ from: from + i, to: from + i + l.to - l.from, md: l.md });
    }
  } else if (was !== null) {
    let a = 0, e = 0;
    const kept = !typed && !pasted;
    while (kept && a < ins.length && a < oldText.length && ins[a] === oldText[a]) out[a] = oldBits[a++];
    while (kept && e < ins.length - a && e < oldText.length - a && ins.at(-1 - e) === oldText.at(-1 - e)) { e++; out[ins.length - e] = oldBits[oldText.length - e]; }
    const mid = oldText.slice(a, oldText.length - e);
    out.fill(common(mid, oldBits.slice(a, oldText.length - e)) ?? (kept ? inside : was), a, ins.length - e);
  } else out.fill(!typed ? inside : (L ?? N ?? 0) & ~CODE | inside & CODE);
  // (the space written before this letter was plain only until it came)
  if (typed && out[0] && !blank(ins[0])) {
    let k = at;
    while (k > 0 && blank(text[k - 1]) && text[k - 1] !== "\n") k--;
    if (k > 0 && k < at && text[k - 1] !== "\n") for (const both = bits[k - 1] & out[0] & ~CODE; k < at; k++) bits[k] |= both;
  }
  return out;
}
// A command that puts in what it takes out elsewhere, or what stands there already, whole lines or not (Alt+Down, a copy of
// a line, Ctrl+T): c → how those letters look, { runs, lines } from its own start; null for words that are nowhere else
function elsewhere(v, tr, came) {
  const { doc: old, selection } = tr.startState, from = came.filter((c) => c.toA > c.fromA).map((c) => [c.fromA, c.toA]);
  if (tr.isUserEvent("input.copyline")) for (const r of selection.ranges) from.push([old.lineAt(r.from).from, old.lineAt(r.to).to]);
  if (!from.length || tr.isUserEvent("input.paste")) return null;
  const bare = (t) => [t[0] === "\n" ? 1 : 0, t.length - (t.length > 1 && t.endsWith("\n") ? 1 : 0)];
  return (c) => {
    if (c.toA > c.fromA && !tr.isUserEvent("move.character")) return null;
    const [a, z] = bare(c.ins), words = c.ins.slice(a, z);
    if (!words.trim()) return null;
    if (c.toA > c.fromA) {             // (two letters that change places)
      const t = old.sliceString(c.fromA, c.toA), k = [...t].map((_, i, l) => l.slice(0, i).join("").length).find((i) => i && t.slice(i) + t.slice(0, i) === c.ins), l = k && lookIn(v, old, c.fromA, c.toA);
      return l && joinLooks(cutLook(l, k, t.length), cutLook(l, 0, k));
    }
    for (const [f, t] of from) {
      const text = old.sliceString(f, t), [b, y] = bare(text);
      if (text.slice(b, y) !== words) continue;
      const l = lookIn(v, old, f + b, f + y);
      return { runs: moved(l.runs, a), lines: moved(l.lines, a) };
    }
    return null;
  };
}

// Undo: the styles the letters had that were taken out, and what was changed of the others. (Letters that only came in
// leave nothing to put back.)
const back = invertedEffects.of((tr) => {
  const v = tr.startState.field(styles, false), now = tr.state.field(styles, false);
  if (!v?.clean || !now?.clean) return [];
  const out = tr.docChanged && v.next !== null ? [setNext.of(v.next)] : [];
  if (v.runs === now.runs && v.lines === now.lines) return out;
  const { doc } = tr.startState, spots = [], parts = [], lines = [];
  tr.changes.iterChanges((a, z, from, to) => {
    spots.push([from, to]);
    if (z > a && (v.runs.size || now.runs.size)) for (const [f, t, b] of stretch(bitsIn(v, a, z))) parts.push({ from: a + f, to: a + t, mask: 15, bits: b });
  });
  for (const e of tr.effects) if (e.is(dress)) spots.push([e.value.from, e.value.to]); else if (e.is(mend)) for (const p of [...e.value.parts, ...e.value.lines]) spots.push([p.from, p.to]);
  const touched = around(tr.newDoc, spots);
  tr.changes.iterGaps((a, b, length) => {
    for (const t of touched) {
      const from = Math.max(b, t.from), to = Math.min(b + length, t.to);
      if (from >= to) continue;
      const is = bitsIn(now, from, to), was = bitsIn(v, from - b + a, to - b + a), both = is.map((x, i) => ((x ^ was[i]) << 4) | (was[i] & (x ^ was[i])));
      for (const [f, z, x] of stretch(both)) if (x) parts.push({ from: from - b + a + f, to: from - b + a + z, mask: x >> 4, bits: x & 15 });
    }
  });
  const inv = tr.changes.invertedDesc, old = v.lines.size || now.lines.size ? around(doc, touched.map((t) => [inv.mapPos(t.from, -1), inv.mapPos(t.to, 1)])) : [];
  for (const { from, to } of old) {
    const had = linesIn(v, from, to), has = linesIn(now, tr.changes.mapPos(from, -1), tr.changes.mapPos(to, 1));
    // (still its own only on the same line, and that unchanged: a copy of it has the same markdown, and one that says
    // something else by now may be dropped by any change after this)
    const stays = (l, x) => x.md === l.md && inv.mapPos(l.from, 1) === x.from && inv.mapPos(l.to, -1) === x.to
      && tr.newDoc.lineAt(l.from).text === doc.sliceString(x.from, x.to) && bitsIn(now, l.from, l.to).every((b, i) => b === bitsIn(v, x.from, x.to)[i]);
    for (const l of has) if (!had.some((x) => stays(l, x))) { const a = doc.lineAt(inv.mapPos(l.from, 1)); lines.push({ from: a.from, to: a.to, md: null }); }
    for (const l of had) if (!has.some((x) => stays(x, l)) || lines.some((x) => x.md === null && x.from <= l.from && x.to >= l.to)) lines.push(l);
  }
  if (parts.length || lines.length) out.push(mend.of({ parts, lines }));
  return out;
});
// What undo will put back moves along when another window writes into the same text. The history package asks each effect to,
// but not with which change it goes: that is noted here, for the last step of undo and of redo (only those are moved)
const stepsKnown = Prec.highest(EditorView.updateListener.of((u) => {
  const h = u.state.field(historyField, false);
  for (const steps of h ? [h.done, h.undone] : []) {
    for (let i = steps.length - 1, n = 0; i >= 0 && n < 4; i--, n++) for (const e of steps[i].effects) if (e.is(mend)) e.value.undo = steps[i].changes;
  }
}));
// Stretches of one number: [from, to, what]
function stretch(bits) {
  const out = [];
  for (let i = 0, k; i < bits.length; i = k) { for (k = i + 1; bits[k] === bits[i] && k < bits.length;) k++; out.push([i, k, bits[i]]); }
  return out;
}

// ---------------- reading and writing it ----------------
const of = (state) => state.field(styles, false) || NEAR;
export const isClean = (state) => of(state).clean;
// Whether an update changed what would be saved: words, or only how they look
export const changed = (u) => (u.docChanged && !u.transactions.every((t) => t.annotation(switching))) || (of(u.startState).runs !== of(u.state).runs || of(u.startState).lines !== of(u.state).lines) && isClean(u.startState) === isClean(u.state);
export const wasTyped = (u) => changed(u) && !u.transactions.every((t) => t.annotation(Transaction.remote));
// A line's styles, from its own start
export const lineRuns = (state, line) => runsIn(of(state), line.from, line.to).map((r) => ({ from: r.from - line.from, to: r.to - line.from, bits: r.bits }));
function lineMd(v, line) {
  if (v.code.list.length && inCode(v, line.from)) return line.text;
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
    else if (inCode(v, line.from)) out.push(state.sliceDoc(at, end));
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
export function piece(state, md, start = true, inside = undefined) {
  if (!isClean(state)) return { text: md, styled: false, effect: () => [] };
  const look = looksOf(md.split("\n"), inside, start);
  return { text: look.text, styled: look.runs.length > 0, look, effect: (n) => [putLook(look, n)] };
}
// The words of markdown as they would be seen here
export const wordsOfMd = (state, md) => (isClean(state) ? read(md).text : md);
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
  const v = of(state), was = mdOf(state).split("\n"), now = md.split(/\r\n?|\n/), inside = fenced(now), some = v.code.list.length > 0;
  const same = (i, k) => was[i] === now[k] && inside[k] === (some && inCode(v, doc.line(i + 1).from));
  let a = 0, z = 0;
  while (a < was.length && a < now.length && same(a, a)) a++;
  if (a === was.length && a === now.length) return false;
  while (z < was.length - a && z < now.length - a && same(was.length - 1 - z, now.length - 1 - z)) z++;
  // (whole lines; where all the old ones stay, or all the new ones are there, the line before or after goes along)
  if (a + z === was.length || a + z === now.length) { if (a) a--; else z--; }
  const from = doc.line(a + 1).from, to = doc.line(was.length - z).to, p = piece(state, now.slice(a, now.length - z).join("\n"), true, inside.slice(a, now.length - z));
  return change(view, from, to, p.text, p.effect(from), spec);
}
// The same, each changed place by itself, from the last to the first: what lies between two of them stays as it is, with
// the cursor and the undo steps in it.
export function joinMd(view, md, spec = {}) {
  const was = mdOf(view.state).split("\n"), now = md.split(/\r\n?|\n/), map = matchLines(was, now);
  for (let i = was.length - 1, e = was.length, f = now.length; i >= -1; i--) {
    if (i >= 0 && map[i] < 0) continue;
    const j = i < 0 ? -1 : map[i];
    if (e - i > 1 || f - j > 1) { was.splice(i + 1, e - i - 1, ...now.slice(j + 1, f)); setMd(view, was.join("\n"), spec); }
    e = i; f = j;
  }
}
function change(view, from, to, text, effects, spec) {
  const old = view.state.sliceDoc(from, to);
  let a = 0, z = 0;
  // (lines put above a line: that line stays itself, though they may begin as it does)
  if (text.endsWith("\n" + old)) z = old.length;
  while (a < old.length - z && a < text.length - z && old[a] === text[a]) a++;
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
    if (!text.includes("\n") && isRaw(tr.startState.doc.lineAt(fromA).text)) return;       // (it is read with the line)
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
  const v = of(state);
  if (["row", "fence"].includes(kindOf(line.text).kind) || inCode(v, line.from)) return true;
  const at = (q) => (runsIn(v, q, q + 1)[0]?.bits || 0) & CODE;
  return p > line.from && p < line.to && !!at(p - 1) && !!at(p);
}

export const hasCode = (state, from, to) => isClean(state) && runsIn(of(state), from, to).some((r) => r.bits & CODE);

// ---------------- marks that are typed ----------------
// When the sign that closes them is written by hand, the marks go and the words get the style, in a step of its own: undo
// (or Backspace, right then) gives them back, as letters.
let byHand = null;          // the editor a letter was just written in
// converting(view, run, changes): what vim's . keeps; quiet(view): nothing is written by hand just now; closing(view): but a mark
// is written again that closed one of a line's own; writing(view): in
// vim, insert mode; looks(): how the letters look that a command puts in now; command(): and whether it is one of vim's
const listener = { converting: (view, run) => run(), quiet: () => false, closing: () => false, writing: () => true, looks: () => [], command: () => false };
export function stylesHost(h) { Object.assign(listener, h); }
export function convert(view) {
  const { state } = view, v = of(state), { ranges, mainIndex } = state.selection;
  if (!v.clean || state.readOnly || ranges.some((r) => !r.empty)) return false;
  const changes = [], found = [], seen = new Set();
  for (const { head } of ranges) {
    const line = state.doc.lineAt(head);
    if (seen.has(line.from) || !/[*_~`]/.test(line.text[head - line.from - 1] || "")) continue;
    seen.add(line.from);
    if (inCode(v, line.from) || line.from > v.code.open) continue;        // (behind a ``` that is not closed yet it is code already)
    const c = closed(line.text, lineRuns(state, line), head - line.from);
    if (!c) continue;
    for (const [from, to] of c.cuts) changes.push({ from: from + line.from, to: to + line.from });
    found.push({ from: c.from + line.from, bits: c.bits });
  }
  if (!found.length) return false;
  const set = state.changes(changes);
  const effects = found.map((f) => {
    const from = set.mapPos(f.from, -1);
    return dress.of({ from, to: from + f.bits.length, runs: toRuns(f.bits, from) });
  });
  const selection = EditorSelection.create(ranges.map((r) => EditorSelection.cursor(set.mapPos(r.head, 1))), mainIndex);
  listener.converting(view, () => view.dispatch({ changes: set, effects: [...effects, justMade.of(null)], selection, annotations: isolateHistory.of("full"), userEvent: "input.mark", scrollIntoView: true }), set);
  return true;
}
const typing = [
  Prec.highest(EditorView.inputHandler.of((view) => { byHand = view; queueMicrotask(() => { if (byHand === view) byHand = null; }); return false; })),
  Prec.lowest(EditorView.updateListener.of((u) => {       // (after everyone else has seen the letter)
    if (!u.docChanged) return;
    const mine = byHand === u.view || listener.closing(u.view);
    byHand = null;
    if (!mine || !isClean(u.state) || (listener.quiet(u.view) && !listener.closing(u.view))) return;
    if (u.view.composing || u.view.compositionStarted) { looks.add(u.view); return; }
    convert(u.view);
  })),
  EditorView.domEventObservers({ compositionend(e, view) { if (looks.has(view)) setTimeout(() => { if (looks.delete(view) && !view.composing) convert(view); }, 0); } }),
];
const looks = new Set();           // the editors whose words were composed, looked at once that is over
// Backspace right after it: the marks are back. And right after Ctrl+B or the like, before a letter: the next one is as it was
export function takeBack(view) {
  const { fresh, keyed } = of(view.state);
  if (keyed) view.dispatch({ effects: setNext.of(keyed.was) });
  if (keyed || !fresh) return !!keyed;
  listener.converting(view, () => undo(view), null);
  return true;
}

// ---------------- the keys for bold, italic and struck ----------------
// The style a letter written now would have
export function nextStyle(state, v = of(state)) {
  const { head } = state.selection.main;
  if (!v.clean || inCode(v, head)) return 0;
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
    if (start < 0 || inCode(v, line.from)) continue;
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
    effects.push(dress.of({ from: line.from, to: line.to, runs: toRuns(now, line.from), lines: linesIn(v, line.from, line.to).filter((l) => l.from >= line.from && l.to <= line.to) }));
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
  if (start < 0 || p < start || codeLine(state, line)) return;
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
  const v = of(state), was = v.keyed ? v.keyed.was : v.next, next = nextStyle(state) & ~CODE ^ bit, back = next === (nextStyle(state, { ...v, next: was }) & ~CODE);
  view.dispatch({ effects: back ? setNext.of(was) : setKeyed.of({ next, was }), annotations: isolateHistory.of("full") });      // (undo stops here, where the key was pressed)
}
// What c took out was all of one look: so is what is written in its place
export function likeGone(view) {
  const { gone } = of(view.state);
  if (gone?.bits && gone.at === view.state.selection.main.head) view.dispatch({ effects: setNext.of(gone.bits & ~CODE) });
}

// ---------------- drawing ----------------
const NAMES = [[8, "code"], [2, "em"], [4, "strike"], [1, "strong"]];
export function drawStyles(b, state, from, to, markOf) {
  for (const r of runsIn(of(state), from, to)) b.add(r.from, r.to, markOf(NAMES.filter(([bit]) => r.bits & bit).map(([, n]) => `cm-${n}`).join(" ")));
}
// The cursor says how the next letter will look: it leans for italics and is a little heavier for bold (style.css)
const hint = EditorView.editorAttributes.of((view) => {
  const b = view.hasFocus && view.state.selection.main.empty && listener.writing(view) ? nextStyle(view.state) : 0;
  return b & 3 ? { class: `${b & 1 ? "cw-next-strong" : ""} ${b & 2 ? "cw-next-em" : ""}`.trim() } : null;
});


// ---------------- words that are cut and put in elsewhere ----------------
// Letters and how they look, apart from any page: { text, runs, lines } from their own start. parts: [from, to] of each
// piece, one to a line
export const lookAt = (state, parts) => parts.map(([a, z]) => lookIn(of(state), state.doc, a, z)).reduce((x, y) => joinLooks(joinLooks(x, { text: "\n", runs: [], lines: [] }), y));
function lookIn(v, doc, a, z) {
  const lines = linesIn(v, a, z).filter((l) => l.from >= a && l.to <= z);
  return { text: doc.sliceString(a, z), runs: moved(runsIn(v, a, z), -a), lines: moved(lines, -a) };
}
export const mdAt = (state, parts) => parts.map(([a, z]) => mdSlice(state, a, z)).join("\n");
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
// The same several times over, where links that would run into each other were spelled out (3p, src/lines.js)
function several(look, ins, at) {
  if (!(look.runs.length || look.lines.length)) return null;
  for (let n = 2, t = ""; n < 100 && t.length < ins.length; n++) if ((t = times(look.text, n)) === ins) return [putLook(relook(Array(n).fill(look).reduce(joinLooks), ins), at)];
  return null;
}
// A look for a text that has some signs more or less than its own
export function relook(look, text) {
  if (look.text === text) return look;
  const [e] = StateEffect.mapEffects([putLook(look, 0)], ChangeSet.of(steps(look.text, text), look.text.length));
  return { text, runs: e?.value.runs || [], lines: e?.value.lines || [] };
}
// The effects of a transaction where another change, `next`, takes the place of its own: they lie where the same letters are
export function effectsIn(tr, next) {
  if (!tr.effects.length) return [];
  let a = Infinity, z = 0;
  for (const c of [tr.changes, next]) c.iterChangedRanges((f, t) => { a = Math.min(a, f); z = Math.max(z, t); });
  if (a > z) return tr.effects;
  const from = tr.changes.mapPos(a, -1), was = tr.newDoc.sliceString(from, tr.changes.mapPos(z, 1)), now = next.apply(tr.startState.doc).sliceString(next.mapPos(a, -1), next.mapPos(z, 1));
  return StateEffect.mapEffects(tr.effects, ChangeSet.of(steps(was, now, from), tr.newDoc.length));
}
const asPut = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !isClean(tr.startState)) return tr;
  const looks = tr.effects.some((e) => e.is(dress)) ? [] : listener.looks(), effects = [];
  if (looks.length) tr.changes.iterChanges((fromA, toA, from, to, ins) => {
    const text = ins.toString();
    if (!text || asTyped(tr.startState, fromA)) return;
    if (looks[0].parts) {             // (letters whose places are known, and words between them: those look as all did that was there)
      const { parts } = looks[0], b = common(tr.startState.sliceDoc(fromA, toA), bitsIn(of(tr.startState), fromA, toA)) ?? 0;
      if (parts.map((p) => p.text).join("") === text) effects.push(putLook(parts.map((p) => (p.own && b ? { ...p, runs: [{ from: 0, to: p.text.length, bits: b }] } : p)).reduce(joinLooks), from));
      return;
    }
    for (const look of looks) { const e = laid(look, text, from) || several(look, text, from); if (e) { effects.push(...e); return; } }
  });
  return effects.length ? [tr, { effects, sequential: true }] : tr;
});
const commanded = EditorState.transactionFilter.of((tr) => (tr.docChanged && isClean(tr.startState) && listener.command() ? [tr, { annotations: byCommand.of(true), sequential: true }] : tr));

// (a filter that comes last is asked first: what is put in is made words before the rules of src/lines.js look at it, and
// what they make of it is what `settling` sees)
export const styling = [Prec.highest([settling, commanded]), Prec.lowest([asPut, pasted]), stepsKnown, back, copying, typing, hint];
