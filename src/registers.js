// What is cut or copied by vim's and Emacs's own commands keeps how it looks (styles.js). Their registers and the kill ring
// hold the words alone; the look is kept beside them here, and counts only as long as the words are the same: anything that
// comes from elsewhere is plain. The system's clipboard gets markdown and gives it.
import { EditorView, ViewPlugin } from "@codemirror/view";
import { CodeMirror, Vim, getCM } from "@replit/codemirror-vim";
import { EmacsHandler } from "@replit/codemirror-emacs";
import { asTyped, isClean, joinLooks, likeGone, lookAt, piece, stylesHost } from "./styles.js";
import { keepLooks } from "./format.js";

const plain = (text) => ({ text, runs: [], lines: [] }), styled = (look) => look.runs.length || look.lines.length;

// ---------------- vim ----------------
// The editor a key was sent to, what the key read there, the look of the register it puts in, and whether it is a c
let asking = null, reads = [], asked = null, changing = false;
// What a command reads from the page, just before it cuts it; gives back the words
export function noteRead(state, parts) {
  const text = parts.map(([a, z]) => state.sliceDoc(a, z)).join("\n");
  if (asking && isClean(state)) reads.push({ text, state, parts });
  return text;
}
const { getRange, getSelections } = CodeMirror.prototype;
CodeMirror.prototype.getRange = function (s, e) {
  const text = getRange.call(this, s, e);
  if (asking === this) { const from = this.indexFromPos(s); noteRead(this.cm6.state, [[from, from + text.length]]); }
  return text;
};
CodeMirror.prototype.getSelections = function () {
  if (asking === this) noteRead(this.cm6.state, this.cm6.state.selection.ranges.map((r) => [r.from, r.to]));
  return getSelections.call(this);
};
// How words look that go into a register: they were read by the same key (cw leaves off the blanks after a word, and a
// whole line gets its line's end)
function lookOf(text) {
  for (const r of [...reads].reverse()) {
    if (r.text === text) return lookAt(r.state, r.parts);
    if (r.text && r.text + "\n" === text) { const l = lookAt(r.state, r.parts); return { ...l, text, md: () => l.md() + "\n" }; }
    if (text && r.parts.length === 1 && r.text.trimEnd() === text) return lookAt(r.state, [[r.parts[0][0], r.parts[0][0] + text.length]]);
  }
  return null;
}
export const lookIn = (reg) => { const l = reg?.look; return l && styled(l) && l.text === reg.toString() ? l : null; };
const registers = Vim.getRegisterController(), Register = registers.unnamedRegister.constructor.prototype, { setText, pushText } = Register;
Register.setText = function (text, ...how) {
  setText.call(this, text, ...how);
  this.look = lookOf(this.toString());
};
Register.pushText = function (text, linewise) {
  const had = lookIn(this), more = lookOf(text), was = had || more ? this.toString() : "";
  pushText.call(this, text, linewise);
  if (!had && !more) return;
  const now = this.toString(), between = plain(now.slice(was.length, now.length - text.length));
  this.look = joinLooks(joinLooks(had || plain(was), between), more || plain(text));
};
const intoRegister = registers.pushText;
registers.pushText = function (name, operator, text, linewise, blockwise) {
  changing ||= operator === "change";
  if (name === "+" && reads.length) {                 // (as vim's own does, but markdown for the others)
    const reg = this.getRegister("+");
    reg.setText(linewise && !text.endsWith("\n") ? text + "\n" : text, linewise, blockwise);
    navigator.clipboard.writeText(reg.look?.md?.() ?? reg.toString());
    this.unnamedRegister.setText(reg.toString(), linewise);
    return;
  }
  const was = { ...this.registers };
  intoRegister.call(this, name, operator, text, linewise, blockwise);
  for (const n of ["0", "1", "-"]) { const r = this.registers[n]; if (r && r !== was[n]) r.look = lookOf(r.toString()); }
};
const { getRegister } = registers;
registers.getRegister = function (name) {
  const reg = getRegister.call(this, name);
  if (asking) asked = lookIn(reg);
  return reg;
};
// p and its like; from the system's clipboard, markdown
Vim.defineAction("paste", function (cm, args, vim) {
  const reg = registers.getRegister(args.registerName);
  if (args.registerName !== "+") { this.continuePaste(cm, args, vim, reg.toString(), reg); return; }
  navigator.clipboard.readText().then((md) => {
    const { state } = cm.cm6;
    if (!md || !isClean(state) || asTyped(state, state.selection.main.head)) { this.continuePaste(cm, args, vim, md, reg); return; }
    const p = piece(state, md, reg.linewise), was = [asking, asked];
    asking = cm; asked = p.look;
    try { this.continuePaste(cm, args, vim, p.text, reg); } finally { [asking, asked] = was; }
  });
});
const LEAVES = /^<(Esc|C-c|C-o|C-\[)>$/;
// (called once vim's other keys are set, as those of block.js)
export function vimLooks() {
  const handleKey = Vim.handleKey.bind(Vim);
  Vim.handleKey = (cm, key, origin) => {
    const was = [asking, reads, asked, changing];
    asking = cm; reads = []; asked = null; changing = false;
    try {
      if (cm.state.vim?.insertMode && LEAVES.test(key)) keepLooks(cm);
      const done = handleKey(cm, key, origin);
      if (changing && cm.state.vim?.insertMode) likeGone(cm.cm6);         // (in visual mode the cursor comes to its place last)
      return done;
    } finally { [asking, reads, asked, changing] = was; }
  };
}
stylesHost({
  looks() {
    if (!asking) return cut ? [cut] : [];
    const { isPlaying, lastInsertModeChanges: { changes } } = Vim.getVimGlobalState_().macroModeState;
    return [...(asked ? [asked] : []), ...(isPlaying && asking.state.vim?.insertMode && changes?.looks || [])];
  },
  command: () => !!asking && !asking.state.vim?.insertMode,
});
// c has taken words out: those written in their place look like them. (And the cursor shows it only while it writes.)
const modes = ViewPlugin.fromClass(class {
  constructor(view) {
    getCM(view)?.on("vim-mode-change", (e) => {
      if (!isClean(view.state)) return;
      if (e.mode === "insert" && changing) likeGone(view);
      queueMicrotask(() => { if (view.dom.isConnected && !view.composing) view.dispatch({}); });
    });
  }
});

// ---------------- Emacs ----------------
// The kill ring is out of reach: what was cut or copied last is found again by its words. C-k over and over joins what it took.
let cut = null;
const cuts = [], KEPT = 60;
const keepCut = (look) => { cuts.push(look); if (cuts.length > KEPT) cuts.shift(); };
const cutting = EditorView.updateListener.of((u) => {
  if (!u.docChanged || !isClean(u.startState)) return;
  u.changes.iterChanges((from, to, a, z) => { if (a === z) keepCut(lookAt(u.startState, [[from, to]])); });
});
function cutOf(text) {
  for (let i = cuts.length - 1; i >= 0; i--) if (cuts[i].text === text) return cuts[i];
  for (let e = cuts.length; e > 0; e--) {
    let i = e, n = text.length;
    while (i > 0 && cuts[i - 1].text && text.slice(0, n).endsWith(cuts[i - 1].text)) n -= cuts[--i].text.length;
    if (!n && i < e) return cuts.slice(i, e).reduce(joinLooks);
  }
  return null;
}
const { onPaste, getCopyText } = EmacsHandler.prototype;
EmacsHandler.prototype.getCopyText = function () {
  const { state } = this.view;
  if (isClean(state)) keepCut(lookAt(state, state.selection.ranges.map((r) => [r.from, r.to])));
  return getCopyText.call(this);
};
EmacsHandler.prototype.onPaste = function (text) {
  cut = isClean(this.view.state) ? cutOf(text) : null;
  try { onPaste.call(this, text); } finally { cut = null; }
};
const save = EmacsHandler.commands.killRingSave || {}, { exec } = save;       // (a build without --ignore-annotations leaves it out)
save.exec = (handler, ...how) => {
  exec(handler, ...how);
  if (isClean(handler.view.state) && cuts.at(-1)?.text) navigator.clipboard.writeText(cuts.at(-1).md());
};

export const vimLook = modes, emacsLook = cutting;
