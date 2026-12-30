// Vim's visual block (Ctrl+V): a column of text over several lines, changed on every one of them.
//
// The vim package keeps a block as one selection per line, which CodeMirror only allows when asked to: without that it
// kept the main one alone, and d, c, I… changed a single line. It is allowed here for vim only, and only for a block
// and for writing on its lines; a Ctrl+click or an undo never leaves several cursors. The package's own commands also
// differ from vim's on short lines, and . after them does something else, so in a block most of them are done here
// (~, u and U are the package's).
import { EditorView, ViewPlugin, keymap } from "@codemirror/view";
import { EditorSelection, EditorState, Prec, StateEffect, StateField, Transaction } from "@codemirror/state";
import { deleteCharBackward, deleteCharForward, deleteGroupBackward, insertNewline, isolateHistory, undo } from "@codemirror/commands";
import { CodeMirror, Vim, getCM } from "@replit/codemirror-vim";
import { cutLook, effectsIn, isClean, joinLooks, likeGone, putLook, relook } from "./styles.js";
import { lookIn, noteRead } from "./registers.js";

const P = CodeMirror.Pos;             // vim's places: { line, ch }

// ownWords(state, line): false for a line drawn as something else (a table's, a photo's, a pause). A block passes over
// those: cutting a column out of a photo's link would only break it.
// textFrom(line): where the words of a line start that has a mark which is never shown (src/lines.js).
// afterBullet(line): where they start in a list: no cursor stands inside a bullet or a box.
// linkIn(line, p): the link a place in a line is within, where links are drawn as their words: a block takes it whole.
// letters(state, from, to, c): what r puts in for what is there, one for a link that is drawn as its words, and how that looks.
// times(text, n): the text n times over, for 2p.
const host = { ownWords: () => true, textFrom: () => 0, afterBullet: () => 0, linkIn: () => null, times: (text, n) => text.repeat(n),
  letters: (state, from, to, c) => [{ from, to, insert: c.repeat([...state.sliceDoc(from, to)].length) }], lettersLook: () => [] };
export function blockHost(h) { Object.assign(host, h); }

const LOW = /[\uDC00-\uDFFF]/;       // the second half of an emoji: a block takes the whole of it or nothing
const whole = (doc, p, dir) => (LOW.test(doc.sliceString(p, p + 1)) && p > doc.lineAt(p).from ? p + dir : p);
const several = (state) => state.selection.ranges.length > 1;

// ---------------- writing on every line (I, A, c) ----------------
// { typed: something was written, filled: the block's own command changed the lines first, over: the cursors were just
// left; act, box: the command and its block }
const startWriting = StateEffect.define();
const writing = StateField.define({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(startWriting)) return e.value;
    if (!v || v.over) return null;
    if (tr.docChanged) return v.typed ? v : { ...v, typed: true };
    return tr.selection ? { ...v, over: true } : v;
  },
});
// All that is written until Escape is one step for undo, together with what c took out. (Marks that turn into a style are
// one of their own, as everywhere: Backspace gives just those back.)
const oneStep = EditorState.transactionFilter.of((tr) => {
  const v = tr.startState.field(writing, false);
  if (!tr.docChanged || !(v?.typed || v?.filled) || v.over || !(tr.isUserEvent("input") || tr.isUserEvent("delete")) || tr.isUserEvent("input.mark")) return tr;
  return { changes: tr.changes, selection: tr.selection, effects: tr.effects, scrollIntoView: tr.scrollIntoView, userEvent: "input.type.compose" };
});
// A block passes over the lines that are not words, and no cursor or selection ends inside an emoji.
const passOver = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged) return tr;
  const { doc } = tr.startState, block = tr.newSelection.ranges.length > 1;
  let same = true;
  const ranges = tr.newSelection.ranges.map((r) => {
    const from = whole(doc, r.from, -1);
    if (r.empty) { if (from === r.from) return r; same = false; return EditorSelection.cursor(from); }
    const line = doc.lineAt(r.from), to = whole(doc, r.to, 1);
    if (block && !host.ownWords(tr.startState, line)) { same = false; return EditorSelection.cursor(line.from); }
    if (from === r.from && to === r.to) return r;
    same = false;
    return r.anchor <= r.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from);
  });
  return same ? tr : [tr, { selection: EditorSelection.create(ranges, tr.newSelection.mainIndex), sequential: true }];
});
// Vim counts an emoji as two characters: a change that would leave half of one takes, or passes, the whole of it.
const HIGH = /[\uD800-\uDBFF]/;
const noHalves = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) return tr;
  const { doc } = tr.startState, now = tr.newDoc, changes = [];
  let broken = false;
  tr.changes.iterChanges((from, to, a, z, insert) => {
    broken ||= [a, z].some((p) => HIGH.test(p ? now.sliceString(p - 1, p) : "") !== LOW.test(now.sliceString(p, p + 1)));
    changes.push({ from: whole(doc, from, from === to ? 1 : -1), to: whole(doc, to, 1), insert });
  });
  if (!broken) return tr;
  const next = tr.startState.changes(changes), back = tr.changes.invertedDesc, at = (p) => next.mapPos(back.mapPos(p, 1), 1);
  return { changes: next, selection: tr.selection && EditorSelection.create(tr.newSelection.ranges.map((r) => EditorSelection.range(at(r.anchor), at(r.head))), tr.newSelection.mainIndex),
    effects: effectsIn(tr, next), scrollIntoView: tr.scrollIntoView, userEvent: tr.annotation(Transaction.userEvent) };
});
const oneCursor = EditorView.updateListener.of((u) => {
  if (!several(u.state)) return;
  const vim = getCM(u.view)?.state.vim, left = u.focusChanged && !u.view.hasFocus && document.hasFocus();    // (for another card)
  if (vim?.visualBlock || (vim?.insertMode && !left && (u.state.field(writing) || several(u.startState)))) return;
  u.view.dispatch({ selection: { anchor: u.state.selection.main.head } });
});
const leave = ViewPlugin.fromClass(class {
  constructor(view) {
    const cm = getCM(view);
    // Escape, after vim has gone back to one cursor: it rests at the block's corner, and gv takes the same columns
    cm?.on("vim-mode-change", (e) => {
      const v = e.mode === "normal" && view.state.field(writing, false);
      if (!v?.over) return;
      const { top, bottom, left, right } = v.box, vim = cm.state.vim;
      if (v.act === "append" && v.filled && !v.typed) { const at = cm.getCursor(); undo(view); cm.setCursor(at); }   // nothing came after the blanks
      if (v.typed && v.act !== "change") cm.setCursor(new P(top, left));
      const anchor = new P(top, left), head = new P(bottom, right);
      vim.lastSelection = { anchorMark: cm.setBookmark(anchor), headMark: cm.setBookmark(head), anchor, head,
        visualMode: true, visualLine: false, visualBlock: true };
    });
  }
});
export const blockSelection = [
  EditorState.allowMultipleSelections.of(true),
  EditorView.clickAddsSelectionRange.of(() => false),
  writing, oneStep, passOver, noHalves, oneCursor, leave,
];
// While writing on several lines these keys do the plain thing on each: no list, table or menu takes them for one line.
const onEach = (run) => (view) => {
  if (!several(view.state) || !getCM(view)?.state.vim?.insertMode) return false;
  run?.(view);
  return true;
};
const notJoining = (run) => (view) => view.state.selection.ranges.every((r) => r.head > view.state.doc.lineAt(r.head).from) && run(view);
export const blockKeys = Prec.highest(keymap.of([
  { key: "Enter", run: onEach(insertNewline) },
  { key: "Backspace", run: onEach(notJoining(deleteCharBackward)) },
  { key: "Delete", run: onEach(deleteCharForward) },
  { key: "Ctrl-w", run: onEach(notJoining(deleteGroupBackward)) },
  { key: "Ctrl-u", run: onEach() },
  { key: "Tab", run: onEach(), shift: onEach() },
]));

// ---------------- the block's own commands ----------------
// The block's corners, and its part of each line: { line, from, to, gap: how far the line ends before the block }
function boxOf(view, { anchor, head }) {
  const last = view.state.doc.lines - 1;
  return { top: Math.min(anchor.line, head.line), bottom: Math.min(Math.max(anchor.line, head.line), last),
    left: Math.min(anchor.ch, head.ch), right: Math.max(anchor.ch, head.ch) };
}
function rowsOf({ state }, { top, bottom, left, right }) {
  const { doc } = state, rows = [];
  for (let n = top + 1; n <= bottom + 1; n++) {
    const line = doc.line(n);
    if (!host.ownWords(state, line)) continue;
    let a = Math.min(Math.max(left, host.textFrom(line)), line.length), z = Math.min(right + 1, line.length);
    a = host.linkIn(line, a)?.from ?? a; z = host.linkIn(line, z)?.to ?? z;
    const from = whole(doc, line.from + a, -1);
    rows.push({ line, from, to: Math.max(from, whole(doc, line.from + z, 1)), gap: left - line.length });
  }
  return rows;
}
const textOf = (view, rows) => noteRead(view.state, rows.map((r) => [r.from, r.to]));
// (the package forgets that it was a block when it goes to a register with a name, and p would split the line)
function keep(name, act, text) {
  const registers = Vim.getRegisterController();
  registers.pushText(name, act, text, false, true);
  if (name && name !== "_") registers.unnamedRegister.setText(registers.getRegister(name).toString(), false, true);
}
const step = (view, changes, effects = []) => view.dispatch({ changes, effects, userEvent: "input", annotations: isolateHistory.of("before") });
const spaces = (n) => " ".repeat(Math.max(n, 0));

// Insert mode with a cursor at each spot. Vim is sent an i, and told to forget it: . repeats the block's own command.
function writeAt(cm, spots, info) {
  const { state: { vim }, cm6: view } = cm, { lastEditInputState, lastEditActionCommand } = vim;
  Vim.exitVisualMode(cm, false);
  Vim.handleKey(cm, "i", "mapping");
  Object.assign(vim, { lastEditInputState, lastEditActionCommand });
  Vim.getVimGlobalState_().macroModeState.lastInsertModeChanges.visualBlock = 0;
  view.dispatch({ selection: EditorSelection.create(spots.map((p) => { const line = view.state.doc.lineAt(p); return EditorSelection.cursor(Math.max(p, line.from + host.afterBullet(line))); }), 0), effects: startWriting.of(info), scrollIntoView: true });
  if (info.act === "change") likeGone(view);
}
Vim.defineOperator("cwBlock", (cm, args) => {
  const view = cm.cm6, box = boxOf(view, cm.state.vim.sel), { act } = args;
  if (args.toEnd) box.right = Infinity;
  const rows = rowsOf(view, box), { top, left, right } = box;
  const corner = () => new P(top, Math.max(0, Math.min(left, cm.getLine(top).length - 1)));
  if (!rows.length) return corner();
  // (a line that ends before the block is left alone, except by A, which fills it up to there)
  const reached = rows.filter((r) => r.gap <= 0);
  if (act === "insert") return writeAt(cm, reached.map((r) => r.from), { act, box });
  if (act === "append") {
    const pads = rows.map((r) => (right === Infinity ? 0 : Math.max(0, right + 1 - r.line.length)));
    const changes = view.state.changes(rows.map((r, i) => ({ from: r.to, insert: spaces(pads[i]) })));
    if (!changes.empty) step(view, changes);
    return writeAt(cm, rows.map((r) => changes.mapPos(r.to, 1)), { act, box, filled: !changes.empty });
  }
  if (act === "change" || act === "delete") {
    keep(args.registerName, act, textOf(view, rows));
    const changes = view.state.changes(rows.map(({ from, to }) => ({ from, to })));
    step(view, changes);
    return act === "delete" ? corner() : writeAt(cm, reached.map((r) => changes.mapPos(r.from)), { act, box, filled: true });
  }
  if (act === "yank") {
    keep(args.registerName, act, textOf(view, rows));
    const say = document.createElement("div");         // vim's own note, which counts only the cursor's line
    say.className = "cm-vim-message"; say.style.cssText = "color: red; white-space: pre;";
    say.textContent = `${rows.length} lines yanked${args.registerName ? ` into "${args.registerName}` : ""}`;
    cm.openNotification(say, { bottom: true, duration: 1500 });
    return corner();
  }
  if (act === "replace") {
    const c = args.selectedCharacter;
    const put = c && c !== "\n" ? rows.flatMap(({ from, to }) => host.letters(view.state, from, to, c)) : [];
    if (put.length) step(view, put, host.lettersLook(view.state, put));
  } else {
    const unit = cm.getOption("indentUnit"), by = args.repeat || 1;
    if (act === "indent") step(view, reached.filter((r) => r.line.length).map(({ from }) => ({ from, insert: spaces(unit * by) })));
    else step(view, reached.map(({ line, from }) => ({ from, to: from + new RegExp(`^(?:\t| {1,${unit}}){0,${by}}`).exec(line.text.slice(from - line.from))[0].length })));
  }
  return corner();
});

// After $ the block still runs to the end of every line when l is pressed.
Vim.defineMotion("cwRight", (cm, head, args, vim) =>
  new P(head.line, vim.sel.head.ch === Infinity ? Infinity : head.ch + args.repeat));

// p and P: a block goes in as a column, moving each line's own words aside. Over a block, words copied from one line
// go into every line of it, as in vim.
Vim.defineAction("cwPut", (cm, args, vim) => {
  const view = cm.cm6, registers = Vim.getRegisterController(), reg = registers.getRegister(args.registerName);
  const { blockwise, linewise } = reg, look = isClean(view.state) && lookIn(reg), text = host.times(reg.toString(), blockwise ? 1 : args.repeat);
  let at = cm.getCursor(), begun = false;
  const change = (changes, effects) => {        // all of it is one step for undo
    changes = view.state.changes(changes);
    if (changes.empty) return;
    if (begun) view.dispatch({ changes, effects, userEvent: "input.type.compose" }); else step(view, changes, effects);
    begun = true;
  };
  if (!text) return;
  let rows = null, bottom = 0;
  if (vim.visualMode) {
    const block = vim.visualBlock, box = boxOf(view, vim.sel), { main } = view.state.selection;
    rows = block ? rowsOf(view, box) : [main];
    bottom = box.bottom;
    const old = textOf(view, rows);
    at = block ? new P(box.top, box.left) : cm.posFromIndex(main.from);
    Vim.exitVisualMode(cm, false);
    cm.setCursor(at);
    if (block && !blockwise && !linewise && !text.includes("\n")) {
      change(rows.filter((r) => r.gap <= 0).map(({ from, to }) => ({ from, to, insert: text })));
      at = new P(at.line, at.ch + text.length - 1);
      rows = null;
    } else change(rows.map(({ from, to }) => ({ from, to })));
    if (args.after) registers.unnamedRegister.setText(old, false, block);
    if (!rows) return cm.setCursor(at);
  } else if (args.after && cm.getLine(at.line).length) {
    at = new P(at.line, whole(view.state.doc, cm.indexFromPos(at) + 1, 1) - cm.indexFromPos(new P(at.line, 0)));
  }
  if (linewise && !blockwise) {
    change({ from: view.state.doc.line(bottom + 1).to, insert: `\n${text.replace(/\n$/, "")}` });
    at = new P(bottom + 1, 0);
  } else if (!blockwise) change({ from: cm.indexFromPos(at), insert: text });
  else {
    const pieces = text.split("\n"), width = Math.max(...pieces.map((s) => s.length)), { doc } = view.state, changes = [];
    let below = "", next = 0, past = 0;
    // (how each line of the column looks, where it comes to lie in the new text; room: the blanks at a line's end are not put in)
    // (`words` are s and its blanks args.repeat times over, or what host.times made of that)
    const looks = [], dressed = (s, words, from, start, room) => {
      if (!look || room <= 0) return;
      const once = joinLooks(cutLook(look, from, from + s.length), { text: spaces(width - s.length), runs: [], lines: [] });
      looks.push(putLook(cutLook(relook(Array(args.repeat).fill(once).reduce(joinLooks), words), 0, room), start));
    };
    pieces.forEach((s, i) => {
      const from = next;
      next += s.length + 1;
      const words = host.times(s.padEnd(width), args.repeat), n = at.line + 1 + i;
      if (n > doc.lines) { dressed(s, words, from, doc.length + past + below.length + 1 + at.ch, words.trimEnd().length); below += `\n${(spaces(at.ch) + words).trimEnd()}`; return; }
      const line = doc.line(n);
      if (!host.ownWords(view.state, line)) return;
      const ch = Math.max(at.ch, host.textFrom(line)), l = host.linkIn(line, ch);
      if (ch < line.length) changes.push({ from: line.from + (l ? l.to : ch), insert: words });
      else if (words.trim()) changes.push({ from: line.to, insert: spaces(at.ch - line.length) + words.trimEnd() });
      else return;
      const { from: put, insert } = changes.at(-1), end = ch >= line.length;
      dressed(s, words, from, put + past + (end ? Math.max(0, at.ch - line.length) : 0), end ? words.trimEnd().length : words.length);
      past += insert.length;
    });
    if (below) changes.push({ from: doc.length, insert: below });
    change(changes, looks);
  }
  cm.setCursor(at);
});

// ---------------- the keys ----------------
// They answer only in a block (p and P: with a block selected or copied); everywhere else vim's own do. Vim looks a key
// up among its commands by their context, so each command here gives one that fits only then.
let asking = null;            // the editor a key was sent to
export const vimAsked = () => asking;
const NEVER = "-";
const inBlock = () => (asking?.state.vim?.visualBlock ? "visual" : NEVER);
const BLOCK_KEYS = { I: { act: "insert" }, A: { act: "append" }, c: { act: "change" }, s: { act: "change" }, C: { act: "change", toEnd: true },
  d: { act: "delete" }, x: { act: "delete" }, X: { act: "delete" }, D: { act: "delete", toEnd: true },
  y: { act: "yank" }, Y: { act: "yank" }, "r<character>": { act: "replace" }, ">": { act: "indent" }, "<": { act: "outdent" } };
function putContext() {
  const vim = asking?.state.vim, name = vim?.inputState.registerName;
  if (!vim || name === "+") return NEVER;
  // (looked at, not asked for: asking says that its words are put in now, and how they look)
  const { unnamedRegister, registers } = Vim.getRegisterController(), reg = name ? registers[name.toLowerCase()] : unnamedRegister;
  return vim.visualBlock || reg?.blockwise ? (vim.visualMode ? "visual" : "normal") : NEVER;
}
// (called once vim's other keys are set: a later one comes first)
export function vimBlockKeys() {
  const handleKey = Vim.handleKey.bind(Vim);
  Vim.handleKey = (cm, key, origin) => {
    const was = asking, wasVisual = cm.state.vim?.visualMode, typed = cm.state.vim?.inputState;
    const toggles = key === "~" && !wasVisual && !cm.state.vim?.insertMode && !typed?.operator && !typed?.keyBuffer?.length && cm.getCursor();
    asking = cm;
    // (v or Ctrl+V on an emoji put the end on its second half, and the next key then took one character more)
    if (wasVisual) for (const p of [cm.state.vim.sel.anchor, cm.state.vim.sel.head]) if (p.ch > 0 && LOW.test(cm.getLine(p.line)?.[p.ch] || "")) p.ch--;
    try {
      // (Escape runs as one command like the rest: vim heard of its own cursor halfway, and gv forgot the block)
      const done = key === "<Esc>" && wasVisual ? cm.operation(() => { cm.curOp.isVimOp = true; return handleKey(cm, key, origin); }) : handleKey(cm, key, origin);
      const vim = cm.state.vim;
      // gv on a block that ran to the end of every line ($) does so again
      if (key === "v" && !wasVisual && vim?.visualBlock && vim.lastSelection?.head.ch === Infinity) handleKey(cm, "$", "mapping");
      // ~ on an emoji goes on to the next letter (vim's step of one ended on its second half)
      const { line, ch } = cm.getCursor(), text = toggles ? cm.getLine(line) : "";
      if (toggles.line === line && toggles.ch === ch && HIGH.test(text[ch] || "") && ch + 2 < text.length) cm.setCursor(line, ch + 2);
      return done;
    } finally { asking = was; }
  };
  for (const [keys, operatorArgs] of Object.entries(BLOCK_KEYS))
    Vim._mapCommand({ keys, type: "operator", operator: "cwBlock", operatorArgs, get context() { return inBlock(); } });
  Vim._mapCommand({ keys: "l", type: "motion", motion: "cwRight", motionArgs: { forward: true }, get context() { return inBlock(); } });
  for (const [keys, after] of [["p", true], ["P", false]])
    Vim._mapCommand({ keys, type: "action", action: "cwPut", isEdit: true, actionArgs: { after }, get context() { return putContext(); } });
}
