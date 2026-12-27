// The keys for bold, italic and struck text: Ctrl+B, Ctrl+I and Ctrl+Shift+X (Emacs: M-o b, M-o i), each on and off.
// What they write is worked out line by line in marks.js; here is what they act on in each key mode, and vim's side of it.
import { EditorView, ViewPlugin, runScopeHandlers } from "@codemirror/view";
import { EditorState, Prec, Transaction } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { Vim, getCM } from "@replit/codemirror-vim";
import { EmacsHandler } from "@replit/codemirror-emacs";
import { atCaret, emptyPair, look, restyle, splitMarks, wordsAt } from "./marks.js";
import { linkSpans, tagSpans } from "./blocks.js";

// keysMode(); textStart(state, line): where a line's own words start, after a bullet, a # or a "> " (-1: a line with
// no words to mark, such as a table's or a photo's)
const host = { keysMode: () => "plain", textStart: () => 0 };
export function formatHost(h) { Object.assign(host, h); }

const lineOf = (line, start) => { const text = line.text.slice(start), links = linkSpans(text); return { text, links, tags: tagSpans(text, links) }; };
const shifted = (changes, by) => changes.map((c) => ({ ...c, from: c.from + by, to: c.to + by }));

// The change for what is selected: every line's words by themselves. Off when all of them have the style, else on.
// `ranges` are several in vim's visual block. `spots` are the words of each range, in the old document. Null when there is nothing to mark.
function planRanges(state, ranges, kind) {
  const rows = [];
  const first = state.doc.lineAt(ranges[0].from).number, last = state.doc.lineAt(ranges.at(-1).to).number;
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n), of = ranges.filter((r) => r.from <= line.to && r.to >= line.from);
    const start = of.length ? host.textStart(state, line) : -1;
    if (start < 0) continue;
    const at = line.from + start, words = lineOf(line, start), picked = [];
    for (const r of of) {
      const range = [Math.max(r.from - at, 0), Math.min(r.to, line.to) - at], is = range[1] > range[0] && look(words, [range], kind);
      if (is) picked.push({ r, range, on: is.on });
    }
    if (picked.length) rows.push({ at, words, picked, heading: /^#{1,3}\s/.test(line.text) });
  }
  const parts = rows.some((p) => !p.heading) ? rows.filter((p) => !p.heading) : rows;    // headings among other lines stay as they are
  const on = !parts.every((p) => p.picked.every((x) => x.on)), changes = [], spots = new Map();
  for (const { at, words, picked } of parts) {
    const done = restyle(words, picked.map((x) => x.range), kind, on);
    if (!done) continue;
    changes.push(...shifted(done.changes, at));
    picked.forEach(({ r }, i) => {
      const [a, z] = done.spots[i], s = spots.get(r);
      spots.set(r, s ? [s[0], at + z] : [at + a, at + z]);
    });
  }
  return spots.size ? { changes: state.changes(changes), spots } : null;
}

const step = { annotations: isolateHistory.of("full"), userEvent: "input.format", scrollIntoView: true };     // one step for undo
function format(view, kind) {
  const { state } = view, sel = state.selection.main;
  if (!sel.empty) {
    const plan = planRanges(state, [sel], kind);
    if (!plan) return;
    const [s, e] = plan.spots.get(sel), from = plan.changes.mapPos(s, 1), to = plan.changes.mapPos(e, -1);
    const selection = sel.head < sel.anchor ? { anchor: to, head: from } : { anchor: from, head: to };
    forDot(view, () => { view.dispatch({ ...step, changes: plan.changes, selection }); return plan; });
    return;
  }
  const line = state.doc.lineAt(sel.head), start = host.textStart(state, line), at = line.from + start;
  const plan = start < 0 || sel.head < at ? null : atCaret(lineOf(line, start), sel.head - at, kind);
  if (!plan) return;
  const changes = state.changes(shifted(plan.changes, at)), selection = { anchor: at + plan.caret };
  forDot(view, () => { view.dispatch(changes.empty ? { selection, scrollIntoView: true, userEvent: "select" } : { ...step, changes, selection }); return { changes }; });
}

// ---------------- a pair of marks with nothing in it ----------------
// The pair a key puts in to write in (**|**), or one whose words were all deleted again, is only there for the cursor: it
// goes when the cursor leaves it with nothing written, and with Backspace. Marks typed by hand are left alone.
const inserting = (view) => host.keysMode() !== "vim" || !!getCM(view)?.state.vim?.insertMode;
const pairAt = (state, p) => { const line = state.doc.lineAt(p); return emptyPair(line.text, p - line.from); };
const pairs = ViewPlugin.fromClass(class {
  at = null;             // where the cursor is in such a pair
  update(u) {
    if (!u.docChanged) return;
    const { main } = u.state.selection, by = (name) => u.transactions.some((tr) => tr.isUserEvent(name));
    const was = u.startState.selection.main.head, line = u.startState.doc.lineAt(was);
    const ours = this.at !== null || by("input.format") || ((by("delete") || by("undo")) && inserting(u.view) && wordsAt(line.text, [], was - line.from).length > 0);
    this.at = ours && main.empty && u.state.selection.ranges.length === 1 && pairAt(u.state, main.head) ? main.head : null;
  }
});
function dropPair(view, moved) {
  const mine = view.plugin(pairs), p = mine.at, n = pairAt(view.state, p), changes = view.state.changes({ from: p - n, to: p + n });
  mine.at = null;
  // (not a step of its own for undo: the pair was never there)
  forDot(view, () => { view.dispatch({ changes, annotations: Transaction.addToHistory.of(false), userEvent: "delete" }); return { changes }; }, { p, moved });
}
const leavePair = EditorView.updateListener.of((u) => {
  const p = u.view.plugin(pairs)?.at ?? null, { main } = u.state.selection;
  if (p === null) return;
  const left = u.focusChanged && !u.view.hasFocus && document.hasFocus(), writing = inserting(u.view);      // (for another card)
  if (main.empty && main.head === p && !left && writing) return;
  const line = u.state.doc.lineAt(p), n = pairAt(u.state, p), leaving = !writing && main.head === p - 1;
  dropPair(u.view, true);
  // vim's Escape goes one back: from where the pair was
  if (leaving) u.view.dispatch({ selection: { anchor: Math.max(line.from, p - n - 1) } });
});

// ---------------- Enter inside styled words ----------------
// Marks work within one line, so the words of each line get their own: after the last word the style ends there and the
// new line is plain; between two words both lines keep it. The new line itself is made by whatever Enter does there (the
// next item of a list, a quote's "> "…); its change is completed here, so it is one step.
let split = null;        // {} while such an Enter is on its way, then { changes, wrote }
const playing = () => host.keysMode() === "vim" && Vim.getVimGlobalState_().macroModeState.isPlaying;     // (vim's . and macros write whole lines at once)
const splitLine = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(split || playing())) return tr;
  const { startState: state } = tr, found = [];
  tr.changes.iterChanges((from, to, a, z, ins) => found.push({ from, to, ins: ins.toString() }));
  const [{ from, to, ins }] = found, line = state.doc.lineAt(from), start = host.textStart(state, line), base = line.from + start;
  if (found.length !== 1 || !ins.includes("\n") || start < 0 || from < base || state.sliceDoc(from, to).trim()) return tr;
  const old = line.text.slice(start), nl = ins.indexOf("\n"), text = old.slice(0, from - base) + ins.slice(0, nl) + old.slice(from - base);
  const two = splitMarks(text, linkSpans(text), from - base + nl);
  if (!two) return tr;
  // the second line: its bullet or "> ", the marks, what was written there, and the words that were there, without the
  // spaces before them
  const { left } = two, last = ins.lastIndexOf("\n") + 1, m = last + Math.max(host.textStart(state, { text: ins.slice(last), from: line.from }), 0);
  const right = two.right.trimStart(), { open } = two;
  const next = left + ins.slice(nl, m) + right.slice(0, open) + ins.slice(m) + right.slice(open);
  let a = 0, z = 0;
  while (a < old.length && next[a] === old[a]) a++;
  while (z < old.length - a && next.at(-1 - z) === old.at(-1 - z)) z++;
  const changes = state.changes({ from: base + a, to: line.to - z, insert: next.slice(a, next.length - z) });
  if (split) split = { changes, wrote: ins };
  return { changes, selection: { anchor: base + next.length - right.length + open }, effects: tr.effects, scrollIntoView: true, userEvent: "input" };
});
function enter(view, e) {
  if (!inserting(view) || view.state.selection.ranges.length > 1 || getCM(view)?.state.overwrite) return false;
  if (view.plugin(pairs)?.at != null) dropPair(view);
  const { state } = view, sel = state.selection.main, line = state.doc.lineAt(sel.head), start = host.textStart(state, line);
  if (!sel.empty || start < 0 || sel.head < line.from + start) return false;
  const { text, links } = lineOf(line, start);
  if (!splitMarks(text, links, sel.head - line.from - start)) return false;
  let done = false;
  split = {};
  try { forDot(view, () => { done = runScopeHandlers(view, e, "editor"); return split; }); } finally { split = null; }
  return done;
}

// ---------------- vim ----------------
// Vim's . (and a macro) types again what insert mode wrote. The marks a key put in, or stepped over, would come back in
// the wrong places, so when they are all part of that writing the record becomes the text as it now stands, around the
// cursor: [text, how much of it is after the cursor]. Otherwise it stays what was typed, without the marks: those were for
// words that were there before. `run` returns { changes, wrote: what it typed itself }; `pair` is a pair of marks
// that goes away: { p: where, moved: the cursor has left it already }.
function forDot(view, run, pair) {
  const cm = getCM(view), global = Vim.getVimGlobalState_().macroModeState, vim = cm?.state.vim;
  if (host.keysMode() !== "vim" || !(vim?.insertMode || pair) || global.isPlaying) return run();
  const last = global.lastInsertModeChanges, was = last.maybeReset && !pair ? [] : [...last.changes], { doc, selection } = view.state;
  const typed = !cm.state.overwrite && (pair || selection.main.empty) ? written(was) : null, p = pair ? pair.p : selection.main.head;
  let a = 0, z = -1;
  if (typed) {
    a = p - typed.left.length; z = p + typed.right.length;
    if (a < 0 || doc.sliceString(a, p) !== typed.left || doc.sliceString(p, z) !== typed.right) z = -1;
  }
  const { changes, wrote } = run();
  if (!changes) return;
  changes.iterChangedRanges((from, to) => { if (from < a || to > z) z = -1; });
  const now = view.state, c = pair ? changes.mapPos(p) : now.selection.main.head, from = z < 0 ? 0 : changes.mapPos(a, -1), to = z < 0 ? -1 : changes.mapPos(z, 1);
  if (c >= from && c <= to) {
    const left = now.sliceDoc(from, c), right = now.sliceDoc(c, to), nl = right ? left.lastIndexOf("\n") + 1 : left.length;
    last.changes = nl ? [left.slice(0, nl)] : [];
    if (right) last.changes.push(Object.assign([left.slice(nl) + right, right.length], { toString() { return this[0]; } }));
  } else last.changes = wrote ? [...was, wrote] : was;
  last.maybeReset = !!pair?.moved;
  last.expectCursorActivityForChange = false; last.ignoreCount = 0;
}
// What a record writes: the text before and after the cursor, or null when it holds more than text.
function written(changes) {
  let left = "", right = "";
  for (const c of changes) {
    if (typeof c === "string") left += c;
    else if (Array.isArray(c) && c[1]) { const cut = c[0].length - c[1]; left += c[0].slice(0, cut); right = c[0].slice(cut) + right; }
    else if (c.keyName === "Backspace" && left) left = left.slice(0, -1);
    else return null;
  }
  return { left, right };
}
// In visual mode the keys are operators, like U or ~: back to normal mode with the cursor at the start, `gv` selects the
// same words again, `.` does the same to as much text further on, and a macro records them.
Vim.defineOperator("cwMark", (cm, args, ranges) => {
  const view = cm.cm6, { doc } = view.state, vim = cm.state.vim;
  const index = (p) => { if (p.line >= doc.lines) return doc.length; const l = doc.line(p.line + 1); return Math.min(l.from + Math.max(p.ch, 0), l.to); };
  const rs = ranges.map((r) => [index(r.anchor), index(r.head)].sort((x, y) => x - y)).map(([from, to]) => ({ from, to })).sort((x, y) => x.from - y.from);
  const plan = planRanges(view.state, rs, args.kind);
  if (!plan) return cm.posFromIndex(rs[0].from);
  const { changes } = plan, { anchor, head } = vim.sel;
  // both ends of the selection stay at their letters (in a block, each corner on its own line)
  const forward = vim.visualBlock ? anchor.ch <= head.ch : index(anchor) <= index(head);
  const first = (p) => changes.mapPos(index(p), 1);
  const last = (p) => Math.max(changes.mapPos(Math.min(index(p) + 1, doc.lineAt(index(p)).to), -1) - 1, 0);
  const a = (forward ? first : last)(anchor), h = (forward ? last : first)(head);
  view.dispatch({ ...step, changes });
  if (!vim.visualLine) vim.sel = { anchor: cm.posFromIndex(a), head: cm.posFromIndex(h) };
  return cm.posFromIndex(changes.mapPos(Math.min(...[...plan.spots.values()].map((s) => s[0])), 1));
});
const VIM_KEY = { strong: "<C-b>", em: "<C-i>", strike: "<C-S-x>" };
// (called once vim's own keys are all set: a later mapping comes first, and here only in visual mode)
export function vimFormatKeys() {
  for (const [kind, key] of Object.entries(VIM_KEY)) Vim.mapCommand(key, "operator", "cwMark", { kind }, { context: "visual" });
}

// ---------------- Emacs: its own keys, as Ctrl+B and Ctrl+I are "back a letter" and Tab there ----------------
EmacsHandler.bindKey("M-o b", (view) => format(view, "strong"));
EmacsHandler.bindKey("M-o i", (view) => format(view, "em"));

// ---------------- the keys ----------------
const MAC = /Mac|iP(hone|ad)/.test(navigator.platform);
// Which style a key press is for, also with Caps Lock on or with a keyboard set to another alphabet. Tab is never
// Ctrl+I here, though a terminal can't tell them apart.
function styleKey(e) {
  if (e.altKey || !e.key || (MAC ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return null;
  const k = e.key.length !== 1 ? "" : e.key.charCodeAt(0) > 127 ? e.code.replace(/^Key/, "").toLowerCase() : e.key.toLowerCase();
  return e.shiftKey ? (k === "x" ? "strike" : null) : k === "b" ? "strong" : k === "i" ? "em" : null;
}
let held = false;       // a key held down acts once: its repeats must not undo it, nor page back once vim is in normal mode
export const formatKeys = [pairs, leavePair, splitLine, Prec.highest(EditorView.domEventHandlers({
  keydown(e, view) {
    if (!e.repeat) held = false;
    if (!e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === "Enter") return enter(view, e);
      if (e.key === "Backspace" && view.plugin(pairs)?.at != null) {
        dropPair(view);
        e.preventDefault(); e.stopImmediatePropagation();       // (vim would note a Backspace for its . too)
        return true;
      }
    }
    const kind = e.isComposing ? null : styleKey(e), mode = host.keysMode();
    if (!kind || (mode === "emacs" && kind !== "strike")) return false;
    if (held) return true;
    const cm = mode === "vim" && getCM(view), vim = cm && cm.state.vim;
    if (vim && !vim.insertMode) {
      if (!vim.visualMode) return kind === "strike";        // normal mode: Ctrl+B and Ctrl+I are vim's (page back, jump on)
      Vim.multiSelectHandleKey(cm, VIM_KEY[kind], "user");
    } else if (view.state.selection.ranges.length === 1) format(view, kind);      // (not while vim writes on several lines at once)
    return (held = true);
  },
}))];
// Wherever else they are pressed (a table's cell, a caption, Settings) they do nothing, and the browser never gets them.
const inText = (e) => !!e.target.classList?.contains("cm-content");
addEventListener("keydown", (e) => { if (!inText(e) && styleKey(e)) e.preventDefault(); }, true);
addEventListener("keydown", (e) => { if (inText(e) && styleKey(e)) e.preventDefault(); });
