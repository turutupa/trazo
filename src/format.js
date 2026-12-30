// The keys for bold, italic and struck text: Ctrl+B, Ctrl+I and Ctrl+Shift+X (Emacs: M-o b, M-o i), each on and off.
// What they write is worked out line by line in marks.js; here is what they act on in each key mode, and vim's side of it.
import { EditorView, ViewPlugin, keymap, runScopeHandlers } from "@codemirror/view";
import { EditorState, Prec, Transaction } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { Vim, getCM } from "@replit/codemirror-vim";
import { EmacsHandler } from "@replit/codemirror-emacs";
import { atCaret, emptyPair, joinMarks, look, openLength, restyle, splitMarks, wordsAt } from "./marks.js";
import { vimAsked } from "./block.js";
import { linkSpans, tagSpans } from "./blocks.js";
import { BITS } from "./inline.js";
import { cutLook, isClean, lookAt, planStyle, putStyle, stylesHost, takeBack } from "./styles.js";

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
const SAME = "input.type.compose";                  // (the one name with which a change always joins the last step)
const UNSEEN = { annotations: Transaction.addToHistory.of(false), userEvent: "delete" };
function format(view, kind) {
  if (isClean(view.state)) return putStyle(view, BITS[kind]);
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
  const mine = view.plugin(pairs), how = changes.empty ? { userEvent: "select" } : mine.at === null ? step
    : !mine.made || pairAt(state.update({ changes }).state, selection.anchor) ? { userEvent: SAME } : UNSEEN;
  forDot(view, () => { view.dispatch({ ...how, changes, selection, scrollIntoView: true }); return { changes }; });
}

// ---------------- a pair of marks with nothing in it ----------------
// The pair a key puts in to write in (**|**), or one whose words were all deleted again, is only there for the cursor: it
// goes when the cursor leaves it with nothing written, and with Backspace. Marks typed by hand are left alone.
// For undo, a pair and the first words written in it are one step, and so are the last words deleted and their marks: no
// undo or redo ends inside an empty pair. Only one that never had a word in it goes without a trace.
const inserting = (view) => host.keysMode() !== "vim" || !!getCM(view)?.state.vim?.insertMode;
const pairAt = (state, p) => { const line = state.doc.lineAt(p); return emptyPair(line.text, p - line.from); };
const pairs = ViewPlugin.fromClass(class {
  at = null;             // where the cursor is in such a pair
  made = false;          // a key put it in, and nothing was written in it yet
  update(u) {
    if (u.docChanged) this.look(u);
    if (this.at !== null) inPair.add(u.state);
  }
  look(u) {
    if (isClean(u.state)) { this.at = null; return; }
    const { main } = u.state.selection, by = (name) => u.transactions.some((tr) => tr.isUserEvent(name));
    const was = u.startState.selection.main.head, line = u.startState.doc.lineAt(was);
    const ours = this.at !== null || by("input.format") || (by("delete") && inserting(u.view) && wordsAt(line.text, [], was - line.from).length > 0);
    this.at = ours && main.empty && u.state.selection.ranges.length === 1 && pairAt(u.state, main.head) ? main.head : null;
    this.made = this.at !== null && (this.made || (by("input.format") && !pairAt(u.startState, was)));
  }
});
const inPair = new WeakSet();          // the states with the cursor in such a pair
const writeInPair = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !inPair.has(tr.startState) || !["input.type", "input.paste", "delete"].some((name) => tr.isUserEvent(name))) return tr;
  if (tr.annotation(Transaction.userEvent) === SAME || tr.annotation(Transaction.addToHistory) === false) return tr;
  return { changes: tr.changes, selection: tr.selection, effects: tr.effects, scrollIntoView: tr.scrollIntoView, userEvent: SAME };
});
function dropPair(view, moved) {
  const mine = view.plugin(pairs), p = mine.at, n = pairAt(view.state, p), changes = view.state.changes({ from: p - n, to: p + n });
  mine.at = null;
  forDot(view, () => { view.dispatch({ changes, ...(mine.made ? UNSEEN : { userEvent: SAME }) }); return { changes }; }, { p, moved });
}
const leavePair = EditorView.updateListener.of((u) => {
  if (joining && u.docChanged) joining.changes = joining.changes ? joining.changes.compose(u.changes) : u.changes;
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
let split = null;        // {} while such an Enter is on its way, then { changes, wrote, from: where the styled words began }
// (vim's . and macros write again, whole lines at once, what was written: not what p or :s put in)
const playing = () => host.keysMode() === "vim" && Vim.getVimGlobalState_().macroModeState.isPlaying && !!vimAsked()?.state.vim?.insertMode;
const splitLine = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(split || playing()) || isClean(tr.startState)) return tr;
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
  if (split) split = { changes, wrote: ins, from: base + two.from };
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

// Backspace at the start of a line that begins with marks: Enter undone. A style that ends the line above goes on through
// both; other lines are joined as anywhere, from before the marks, so that none of them loses a star.
let joining = null;      // { changes } while it is at it
const markerOf = (t) => /^\s*/.exec(t)[0] + (t.includes(">") ? ">" : /^\s*#/.test(t) ? "#" : /^\s*~/.test(t) ? "~" : t.trim() && "-");
function joinLines(view, e) {
  const { state } = view, sel = state.selection.main, line = state.doc.lineAt(sel.head), start = host.textStart(state, line), base = line.from + start;
  if (joining || isClean(view.state) || !inserting(view) || state.selection.ranges.length > 1 || !sel.empty || getCM(view)?.state.overwrite || start < 0 || sel.head < base) return false;
  const { text, links } = lineOf(line, start), open = openLength(text, links);
  if (!open || sel.head > base + open) return false;
  const marker = line.text.slice(0, start), above = line.number > 1 ? state.doc.line(line.number - 1) : null, from = above ? host.textStart(state, above) : -1;
  if (!above && !marker) return { noted: host.keysMode() === "vim" };           // the very first words
  const same = from >= 0 && (!marker || markerOf(marker) === markerOf(above.text.slice(0, from))) && joinMarks(above.text.slice(from), text, linkSpans);
  const did = joining = { changes: null };
  try {
    forDot(view, () => {
      if (same) {
        const { n, gap } = same, p = above.to - gap;
        view.dispatch({ ...step, changes: [{ from: p - n, to: p }, { from: above.to, to: base + n }], selection: { anchor: above.to - n }, userEvent: "delete" });
      } else {
        if (sel.head > base) view.dispatch({ selection: { anchor: base } });
        runScopeHandlers(view, e, "editor");
      }
      return did;
    });
  } finally { joining = null; }
  return did;
}

// ---------------- vim ----------------
// Vim's . (and a macro) types again what insert mode wrote. The marks a key put in, or stepped over, would come back in
// the wrong places, so when they are all part of that writing the record becomes the text as it now stands, around the
// cursor: [text, how much of it is after the cursor]. Otherwise it stays what was typed, without the marks: those were for
// words that were there before. `run` returns { changes, wrote: what it typed itself }, and finds there whether the
// record has all of it (noted); `pair` is a pair of marks that goes away: { p: where, moved: the cursor has left it already }.
function forDot(view, run, pair) {
  const cm = getCM(view), global = Vim.getVimGlobalState_().macroModeState, vim = cm?.state.vim;
  if (host.keysMode() !== "vim" || !(vim?.insertMode || pair) || global.isPlaying) return run();
  const last = global.lastInsertModeChanges, was = last.maybeReset && !pair ? [] : [...last.changes];
  const p = pair ? pair.p : view.state.selection.main.head, at = !cm.state.overwrite && (pair || view.state.selection.main.empty) && stands(view.state, was, p);
  let [a, z] = at || [0, -1];
  const { closes } = last.changes;
  const did = run(), { changes, wrote } = did;
  if (!changes) return;
  if (did.from < a) z = -1;            // (Enter in words that were there before: . splits those it comes to)
  changes.iterChangedRanges((from, to) => { if (from < a || to > z) z = -1; });
  const now = view.state, c = pair ? changes.mapPos(p) : now.selection.main.head, from = z < 0 ? 0 : changes.mapPos(a, -1), to = z < 0 ? -1 : changes.mapPos(z, 1);
  did.noted = true;
  if (c >= from && c <= to) {
    last.changes = asWritten(now.sliceDoc(from, c), now.sliceDoc(c, to));
  } else { last.changes = Object.assign(wrote ? [...was, wrote] : was, closes || did.closes ? { closes: true } : {}); did.noted = false; }
  last.maybeReset = !!pair?.moved;
  last.expectCursorActivityForChange = false; last.ignoreCount = 0;
}
function asWritten(left, right) {
  const nl = right ? left.lastIndexOf("\n") + 1 : left.length, changes = nl ? [left.slice(0, nl)] : [];
  if (right) changes.push(Object.assign([left.slice(nl) + right, right.length], { toString() { return this[0]; } }));
  return changes;
}
// Where in the text a record's words stand, around p: [from, to], or null when they do not
function stands(state, changes, p) {
  const typed = written(changes), a = typed && p - typed.left.length, z = typed && p + typed.right.length;
  return typed && a >= 0 && state.sliceDoc(a, p) === typed.left && state.sliceDoc(p, z) === typed.right ? [a, z] : null;
}
// As insert mode is left, the record also keeps how its words look, for . and macros to write them so (registers.js)
export function keepLooks(cm) {
  const { state } = cm.cm6, last = Vim.getVimGlobalState_().macroModeState.lastInsertModeChanges, { changes } = last;
  if (!isClean(state) || last.maybeReset || !changes?.length || changes.looks) return;
  const p = state.selection.main.head, at = stands(state, changes, p), look = at && at[1] > at[0] && lookAt(state, [at]);
  if (!look || !look.runs.length) return;
  const left = look.text.slice(0, p - at[0]), nl = p < at[1] ? left.lastIndexOf("\n") + 1 : 0;
  last.changes = Object.assign(asWritten(left, look.text.slice(left.length)), { looks: nl ? [cutLook(look, 0, nl), cutLook(look, nl, look.text.length)] : [look] });
}
stylesHost({
  converting(view, run, changes) {
    // (a mark that closed one of words that were there before is a sign in the record: . writes it so, and it closes one there)
    if (changes) { forDot(view, () => { run(); return { changes, closes: !changes.empty }; }); return; }
    const did = joining = { changes: null };
    try { forDot(view, () => { run(); return did; }); } finally { joining = null; }
  },
  quiet: (view) => !!(Vim.getVimGlobalState_().macroModeState.isPlaying || getCM(view)?.state.overwrite),
  closing: (view) => playing() && !!Vim.getVimGlobalState_().macroModeState.lastInsertModeChanges.changes?.closes && getCM(view) === vimAsked(),
  writing: (view) => inserting(view),
});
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
  if (isClean(view.state)) {           // (only their look changes: every place stays where it is)
    const plan = planStyle(view.state, rs, BITS[args.kind]);
    if (plan) view.dispatch({ ...step, effects: plan.effects });
    return cm.posFromIndex(plan ? Math.min(...[...plan.spots.values()].map((s) => s[0])) : rs[0].from);
  }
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
const replayed = keymap.of([{ key: "Backspace", run: (view) => playing() && !!joinLines(view, { key: "Backspace" }) }]);
export const formatKeys = [pairs, leavePair, splitLine, writeInPair, Prec.highest(replayed), Prec.highest(EditorView.domEventHandlers({
  keydown(e, view) {
    if (!e.repeat) held = false;
    if (!e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (isClean(view.state)) {
        if (e.key !== "Backspace" || e.shiftKey || !inserting(view) || !takeBack(view)) return false;
        e.preventDefault(); e.stopImmediatePropagation();       // (vim would note a Backspace for its . too)
        return true;
      }
      if (e.key === "Enter") return enter(view, e);
      if (e.key === "Backspace" && view.plugin(pairs)?.at != null) {
        dropPair(view);
        e.preventDefault(); e.stopImmediatePropagation();       // (vim would note a Backspace for its . too)
        return true;
      }
      const joined = e.key === "Backspace" && !e.shiftKey && joinLines(view, e);
      if (joined) {
        if (joined.noted) { e.preventDefault(); e.stopImmediatePropagation(); }       // (else vim notes the key, which . presses again)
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
