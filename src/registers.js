// What is cut or copied by vim's and Emacs's own commands keeps how it looks (styles.js). Their registers and the kill ring
// hold the words alone; the look is kept beside them here, put there by the same command and for as long as the words stay
// what they were. It is letters and styles only, nothing of the page they came from. The system's clipboard gets markdown
// and gives it.
import { EditorView, ViewPlugin } from "@codemirror/view";
import { CodeMirror, Vim, getCM } from "@replit/codemirror-vim";
import { EmacsHandler } from "@replit/codemirror-emacs";
import { asTyped, isClean, joinLooks, likeGone, lookAt, mdAt, piece, stylesHost } from "./styles.js";
import { keepLooks } from "./format.js";

const plain = (text) => ({ text, runs: [], lines: [] }), styled = (look) => look.runs.length || look.lines.length;

// ---------------- vim ----------------
// The editor a key was sent to, what the key read there, the look of the register it puts in, and whether it is a c
let asking = null, reads = [], asked = null, changing = false;
// What a command reads from the page, just before it cuts it; gives back the words
export function noteRead(state, parts) {
  const text = parts.map(([a, z]) => state.sliceDoc(a, z)).join("\n");
  if (asking && parts.length && isClean(state)) reads.push({ text, state, parts });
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
function lookOf(text) { const r = readAs(text); return r && { ...lookAt(r.state, r.parts), text }; }
function readAs(text) {
  for (const r of [...reads].reverse()) {
    if (r.text === text || (r.text && r.text + "\n" === text)) return r;
    if (text && r.parts.length === 1 && r.text.trimEnd() === text) return { ...r, parts: [[r.parts[0][0], r.parts[0][0] + text.length]] };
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
let written = null;         // what vim last gave the system's clipboard: { md, linewise, blockwise }
registers.pushText = function (name, operator, text, linewise, blockwise) {
  changing ||= operator === "change";
  if (name === "+") {                                 // (as vim's own does, but markdown for the others)
    const reg = this.getRegister("+"), read = readAs(text);
    reg.setText(linewise && !text.endsWith("\n") ? text + "\n" : text, linewise, blockwise);
    const words = reg.toString(), md = read ? mdAt(read.state, read.parts) : words;
    written = { md: words.endsWith("\n") && !md.endsWith("\n") ? md + "\n" : md, linewise, blockwise };
    navigator.clipboard.writeText(written.md);
    this.unnamedRegister.setText(words, linewise);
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
// p and its like; from the system's clipboard, markdown. What another program put there is lines when it ends with one,
// whatever vim had copied before
Vim.defineAction("paste", function (cm, args, vim) {
  const reg = registers.getRegister(args.registerName);
  if (args.registerName !== "+") { this.continuePaste(cm, args, vim, reg.toString(), reg); return; }
  navigator.clipboard.readText().then((got) => {
    const { state } = cm.cm6, md = got?.replace(/\r\n?/g, "\n"), shape = written?.md === md ? written : { linewise: /[^]\n$/.test(md || ""), blockwise: false };
    if (!md || !isClean(state) || asTyped(state, state.selection.main.head)) { this.continuePaste(cm, args, vim, md, shape); return; }
    const p = piece(state, md, shape.linewise), was = [asking, asked];
    asking = cm; asked = p.look;
    try { this.continuePaste(cm, args, vim, p.text, shape); } finally { [asking, asked] = was; }
  });
});
const LEAVES = /^<(Esc|C-c|C-o|C-\[)>$/;
// (called once vim's other keys are set, as those of block.js)
export function vimLooks() {
  const { getSearchCursor } = CodeMirror.prototype;
  CodeMirror.prototype.getSearchCursor = function (query, pos) { return watched(this, query, getSearchCursor.call(this, query, pos)); };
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

// Vim's own changes, also those of its command line (:sort, :s), which no key is behind
let acting = null;
for (const name of ["replaceRange", "replaceSelection", "replaceSelections"]) {
  const old = CodeMirror.prototype[name];
  CodeMirror.prototype[name] = function (...args) {
    const was = acting;
    acting = this;
    try { return old.apply(this, args); } finally { acting = was; }
  };
}
// :s puts in what it found (&), parts of it ($1), and words of its own: the first two look as they did where they stood
let said = null;
function watched(cm, query, cursor) {
  const { replace } = cursor;
  cursor.replace = (text) => {
    const was = [acting, said];
    acting = cm;
    try { said = isClean(cm.cm6.state) ? substituted(cm, query, cursor, text) : null; replace(text); } finally { [acting, said] = was; }
  };
  return cursor;
}
function substituted(cm, query, cursor, text) {
  const { state } = cm.cm6, as = Vim.getVimGlobalState_().lastSubstituteReplacePart, { match } = cursor;
  if (!as || !match || !/\$[\d&]/.test(as)) return null;
  const from = cm.indexFromPos(cursor.from()), to = from + match[0].length, line = state.doc.lineAt(from);
  // (^ is where the words of a line begin, after its mark)
  const start = query.source.startsWith("^") ? from : line.from, body = state.sliceDoc(start, state.doc.lineAt(to).to);
  const re = new RegExp(query.source, `dym${query.ignoreCase ? "i" : ""}`);
  re.lastIndex = from - start;
  const found = re.exec(body);
  if (!found || found[0] !== match[0]) return null;
  const parts = [], own = (s) => { if (s) parts.push({ text: s, runs: [], lines: [], own: true }); };
  let at = 0;
  for (const m of as.matchAll(/\$(\d{1,3}|[$&])/g)) {               // (as the package reads them)
    own(as.slice(at, m.index)); at = m.index + m[0].length;
    let n = m[1] === "&" ? "0" : m[1];
    if (n === "$") { own("$"); continue; }
    while (+n >= match.length && n) n = n.slice(0, -1);
    if (!n) { own(m[0]); continue; }
    const rest = m[1] === "&" ? "" : m[1].slice(n.length), [a, z] = found.indices[+n] || [0, 0];
    if (z > a) parts.push(lookAt(state, [[a + start, z + start]])); else if (!found.indices[+n]) own("undefined");
    own(rest);
  }
  own(as.slice(at));
  return parts.map((p) => p.text).join("") === text ? parts : null;
}
stylesHost({
  looks() {
    if (said) return [{ parts: said }];
    if (!asking) return cut ? [cut] : [];
    const { isPlaying, lastInsertModeChanges: { changes } } = Vim.getVimGlobalState_().macroModeState;
    return [...(asked ? [asked] : []), ...(isPlaying && asking.state.vim?.insertMode && changes?.looks || [])];
  },
  command: () => { const cm = asking || acting; return !!cm?.state.vim && !cm.state.vim.insertMode; },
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
// Undo gives back what was selected as well, and where only a look came back vim would not know of it: in normal mode
// nothing is selected
const unselect = EditorView.updateListener.of((u) => {
  if (!u.transactions.some((tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"))) return;
  const vim = getCM(u.view)?.state.vim, { main } = u.view.state.selection;
  if (vim && !vim.insertMode && !vim.visualMode && !main.empty) u.view.dispatch({ selection: { anchor: main.from } });
});

// ---------------- Emacs ----------------
// The kill ring itself is out of reach: this one goes along with it, kill by kill (its add, append and rotate).
const ring = [], KEPT = 30;
let cut = null, killed = null;          // what a yank puts in now; what the kill at hand has taken out so far
const kills = EditorView.updateListener.of((u) => {
  if (killed && u.docChanged && isClean(u.startState)) u.changes.iterChanges((from, to) => { if (to > from) killed.push(lookAt(u.startState, [[from, to]])); });
});
const { onPaste, getCopyText } = EmacsHandler.prototype, { commands } = EmacsHandler;
const add = (look) => { if (look.text) { ring.push(look); if (ring.length > KEPT) ring.shift(); } };
const together = (looks) => (looks.length ? looks.reduce((a, b) => joinLooks(joinLooks(a, plain("\n")), b)) : plain(""));
function kill(name, keep) {
  const command = commands[name], { exec } = command || {};         // (a build without --ignore-annotations leaves them out)
  if (!exec) return;
  command.exec = (handler, ...how) => {
    // (the first kill of all took nothing: the package would add the next one to an entry that is not there, and lose it)
    if (!ring.length && isClean(handler.view.state)) handler.$data.lastCommand = null;
    const more = handler.$data.lastCommand === "killLine", was = killed, looks = killed = [];
    try { exec(handler, ...how); } finally { killed = was; }
    keep(looks, more);
  };
}
kill("killLine", (looks, more) => { if (more && ring.length) ring.push(joinLooks(ring.pop(), together(looks))); else add(together(looks)); });
kill("killWord", (looks) => looks.forEach(add));
kill("killRegion", (looks) => add(together(looks)));
let saving = null;
EmacsHandler.prototype.getCopyText = function () {
  const { state } = this.view, text = getCopyText.call(this);
  // (killRingSave is the one that takes nothing out: it asks for the words and puts them on the ring itself)
  if (saving && isClean(state)) { const parts = state.selection.ranges.map((r) => [r.from, r.to]); add({ ...lookAt(state, parts), text }); saving.md = mdAt(state, parts); }
  return text;
};
const save = commands.killRingSave || {}, saveIt = save.exec;
save.exec = (handler, ...how) => {
  saving = {};
  try { saveIt(handler, ...how); if (saving.md) navigator.clipboard.writeText(saving.md); } finally { saving = null; }
};
const rotate = commands.yankRotate || {}, rotateIt = rotate.exec;
rotate.exec = (handler, ...how) => {
  if (handler.$data.lastCommand === "yank" && ring.length) ring.unshift(ring.pop());
  rotateIt(handler, ...how);
};
EmacsHandler.prototype.onPaste = function (text) {
  const look = ring.at(-1);
  cut = isClean(this.view.state) && look?.text === text ? look : null;
  try { onPaste.call(this, text); } finally { cut = null; }
};

export const vimLook = [modes, unselect], emacsLook = kills;
