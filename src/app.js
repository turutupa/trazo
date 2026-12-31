import { EditorView, keymap, Decoration, ViewPlugin, WidgetType, placeholder, drawSelection, layer, RectangleMarker } from "@codemirror/view";
import { EditorState, EditorSelection, Compartment, Prec, StateField, StateEffect, RangeSetBuilder, Transaction } from "@codemirror/state";
import { defaultKeymap, historyKeymap, deleteCharBackward, redo, undo } from "@codemirror/commands";
import { vim, Vim, getCM, CodeMirror } from "@replit/codemirror-vim";
import { emacs } from "@replit/codemirror-emacs";
import { tables, tableHost, inTable } from "./tables.js";
import { blockExtensions, linkSpans, feelCard, QUOTE, isPhoto, host as blocksHost } from "./blocks.js";
import { hideSigns, markPieces, showSigns, unmarked } from "./marks.js";
import { CALLOUT, ENTRY, LIST, NOTE, TASK, headOf, noteOf } from "./inline.js";
import { changed, convert, drawStyles, forget, hasCode, isClean, joinMd, lookAt, mdLine, mdOf, mdSlice, openMd, piece, putStyle, readsBack, setMd, styling, toMode, undoSteps, wasTyped } from "./styles.js";
import { formatHost, formatKeys, vimFormatKeys } from "./format.js";
import { blankLines, gapHost, openedLines } from "./gap.js";
import { blockHost, blockKeys, blockSelection, vimBlockKeys } from "./block.js";
import { MARKS_KEY, applyMarks, cleanMarks, onCleanMarks } from "./clean.js";
import { hiddenIn, pauseAt, pieces, piecesLook, times, vimLineKeys } from "./lines.js";
import { isPrivate } from "./private.js";
import { emacsLook, vimLook, vimLooks } from "./registers.js";
import { createSlash } from "./slash.js";
import { cleanFamily, cleanWeights, cssFamily, drawable, fontFacts, sameWidths, inkHeight, weightsOf, findFont, openFontPicker } from "./fonts.js";
import { smoothCaret } from "./caret.js";
import { terminal, almanac, framed, edges, applyLook, themeChoice, styleChoice, loadTerminal, loadAlmanac, loadTyping, GLOWS, NIGHTS } from "./look.js";
import { EDGES, ALMANAC_TILE, almanacPicture, dressDate, setMark } from "./almanac.js";
import { showWritten, stoppedWriting, wordsSaid, writtenHost, wrote } from "./written.js";
import { upland, loadUpland, loom, loadLoom } from "./look.js";
import { VIEWS, DUSKS, UPLAND_TILE, uplandPicture, setDay } from "./upland.js";
import { modernPicture, terminalPicture } from "./pictures.js";
import { DYES, LOOM_TILE, loomPicture, dressDay, clothPushed } from "./loom.js";
import { dressSign, renderByDate, signOn } from "./bydate.js";
import { setSound, play, lift, phrase, KITS } from "./sound.js";
import { kept } from "./kept.js";
import { saver, numbers, splitDay, joinDay, dayForm, dayMerge, asideDays } from "./saver.js";
import { mergeText } from "./merge.js";
import { keepHost } from "./popover.js";
import { dates, firstWords } from "./dates.js";
import { motion, MOTION_KEY } from "./motion.js";
import { SCREENS, SCREEN_WHY, screenPicture } from "./motion-screen.js";
import { WEAVES, WEAVE_WHY } from "./motion-loom.js";
import { BEGUN, firstStart, lineTop } from "./first.js";

// ---------------- settings ----------------
const PAUSE_MS = 15000;         // stillness after a finished thought before a question may come
const CARE_MS = 4000;           // stillness before the day is checked for a crisis (no model, no limit)
const settings = {
  ai: false,              // set from the server's settings at start
};
const $ = (s) => document.querySelector(s);

// ---------------- text: font, weight, size, spacing (Settings → Text) ----------------
// Every font is a variable font, so the weight can be set to any value in its range, not just regular and bold.
const FONTS = {
  "literata":     { name: "Literata", css: "'Literata', Georgia, serif", max: 900,
                    note: "Literata: drawn for long reading on screens." },
  "newsreader":   { name: "Newsreader", css: "'Newsreader', Georgia, serif", max: 800,
                    note: "Newsreader: a newspaper serif, a little narrower and livelier." },
  "source-serif": { name: "Source Serif", css: "'Source Serif 4', Georgia, serif", max: 900,
                    note: "Source Serif: a calm, classic book serif." },
  "atkinson":     { name: "Atkinson", css: "'Atkinson Hyperlegible Next', system-ui, sans-serif", max: 800,
                    note: "Atkinson Hyperlegible: a sans serif drawn for readers with low vision; similar letters are kept distinct." },
  "atkinson-mono": { name: "Atkinson Mono", css: "'Atkinson Hyperlegible Mono', ui-monospace, monospace", max: 800,
                    note: "Atkinson Hyperlegible Mono: every letter the same width, like a typewriter, with the same clear shapes." },
  "xenon":        { name: "Xenon", css: "'Monaspace Xenon', ui-monospace, monospace", max: 800,
                    note: "Monaspace Xenon: a monospace with book-like serifs, so vim's block cursor keeps one width." },
  "courier":      { name: "Courier Prime", css: "'Courier Prime', ui-monospace, monospace", max: 700, steps: [400, 700],
                    note: "Courier Prime: a warmer typewriter face. It comes in two weights only, regular and bold." },
  "plex-mono":    { name: "Plex Mono", css: "'IBM Plex Mono', ui-monospace, monospace", max: 700, steps: [200, 300, 400, 500, 600, 700],
                    note: "IBM Plex Mono: a calm, open monospace made for long writing; the face iA Writer's own font grew from." },
};
const TEXT_DEFAULTS = { font: "literata", weight: 400, size: 19, lh: 1.65, track: 0, para: 0.7, col: 720, ink: "regular", align: "left",
  cursor: "soft", caret: "smooth", line: 50, follow: "early" };
// The reading font, described like the ones above. The writer's own (font "own") is kept beside the choice, its name in
// `own` and its weights in `ownw`, so it is still there after a while with another font. While it is not on this PC,
// Literata, behind it in the CSS, stands in.
const builtinCalled = (name) => Object.values(FONTS).find((f) => cleanFamily(f.css.split(",")[0]).toLowerCase() === name.toLowerCase());
function readingFont(t = text) {
  if (t.font !== "own") return FONTS[t.font];
  const twin = builtinCalled(t.own);             // one of the diary's own files, picked by name: it is that font
  if (twin) return { ...twin, name: t.own, mono: twin.css.endsWith("monospace") };
  const { here, mono } = fontFacts(t.own), w = here ? t.ownw : { min: 200 };       // (Literata's weights while it stands in)
  const nameless = w?.length === 0;              // a single weight, not known which
  const stops = nameless ? [400] : Array.isArray(w) ? w : null;
  return { name: here ? t.own : FONTS.literata.name, css: `${cssFamily(t.own)}, ${FONTS.literata.css}`, here, mono, stops, nameless,
    min: w?.min ?? 200, max: w?.max ?? 900,
    note: !here ? "Your choice is kept, and shows again as soon as the font is back on this PC."
      : `A font of your own, from this PC.${!stops ? "" : stops.length === 1 ? " It comes in one weight only." : ` It comes in ${stops.length} weights: the slider stops at each.`}` };
}
// The weight a font can really draw: any value in its range, or only its fixed weights (Courier Prime: 400 and 700).
function fitWeight(f, w) {
  const steps = f.steps || f.stops;
  if (steps) return steps.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
  return Math.min(Math.max(Math.round(w), f.min ?? 200), f.max);
}
// [key, label, min, max, step, how the value reads]
const WEIGHT_NAMES = { 100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black" };
// How many of the text's lines the gap is as tall as: it goes by the text's size in Modern, by its line in Terminal and
// Almanac (style.css, terminal.css and almanac.css, --gap).
const gapLines = (v) => (framed() ? v / 0.7 : v / text.lh);
const SLIDERS = [
  ["weight", "Weight", 200, 900, 1, (v) => (WEIGHT_NAMES[v] ? `${v} ${WEIGHT_NAMES[v]}` : String(v))],
  ["size", "Size", 14, 30, 0.5, (v) => `${v} px`],
  ["lh", "Line height", 1.2, 2.4, 0.05, (v) => v.toFixed(2)],
  ["track", "Letter spacing", -0.03, 0.12, 0.005, (v) => `${v > 0 ? "+" : ""}${v.toFixed(3)} em`],
  ["para", "Paragraph gap", 0, 2, 0.05, (v) => `${gapLines(v).toFixed(1)} lines`],
  ["col", "Page width", 480, 1100, 10, (v) => `${v} px`],
];
// How far down the window the line being written may get before the page moves up with it, in % (100: the page only
// moves at its lower edge).
const LINE_HIGHEST = 10, LINE_OFF = 100;
// How far from the window's edges the page begins to follow a cursor that is moved: that many lines, and never more than
// that part of the window, so a low one keeps room to move in
const FOLLOWS = { edge: [0, 0], early: [4, .25], earlier: [8, .38], centre: [Infinity, .5] };
const FOLLOW_NAMES = [["edge", "Edge"], ["early", "Early"], ["earlier", "Earlier"], ["centre", "Centred"]];
const FOLLOW_WHY = { edge: "the page waits until the cursor is at the edge.", early: "about four lines stay in sight above and below.",
  earlier: "about eight lines stay in sight above and below.", centre: "the cursor stays in the middle." };
const followRoom = (tall, line) => { const [n, most] = FOLLOWS[text.follow]; return Math.min(n * line, tall * most) || 0; };
const lineLabel = (v) => (v === LINE_OFF ? "Off" : v === 50 ? "Middle" : `${v}% down`);
function loadText() {
  let t = {};
  try { t = JSON.parse(localStorage.getItem("diary.text") || "{}") || {}; } catch { /* broken value: use defaults */ }
  const old = localStorage.getItem("diary.font");          // the font from before there was a Text section
  if (!t.font && old && FONTS[old]) t.font = old;
  t = { ...TEXT_DEFAULTS, ...t };
  t.own = cleanFamily(t.own); t.ownw = cleanWeights(t.ownw);
  if (!t.own) { delete t.own; delete t.ownw; }
  if (t.font === "own" ? !t.own : typeof t.font !== "string" || !Object.hasOwn(FONTS, t.font)) t.font = TEXT_DEFAULTS.font;
  // (a font of the writer's own can be lighter than any of the diary's)
  for (const [k, , min, max] of SLIDERS) t[k] = Math.min(Math.max(t[k] === 0 ? 0 : +t[k] || TEXT_DEFAULTS[k], k === "weight" && t.font === "own" ? 100 : min), max);
  t.weight = fitWeight(readingFont(t), t.weight);
  if (!["soft", "block", "line"].includes(t.cursor)) t.cursor = TEXT_DEFAULTS.cursor;
  if (!["instant", "smooth"].includes(t.caret)) t.caret = TEXT_DEFAULTS.caret;
  if (!Object.hasOwn(FOLLOWS, t.follow)) t.follow = TEXT_DEFAULTS.follow;
  t.line = typeof t.line === "number" && t.line >= LINE_HIGHEST && t.line <= LINE_OFF ? t.line : TEXT_DEFAULTS.line;
  return t;
}
let text = loadText();
let lastView = null;      // the card last written in
function applyText() {
  const r = document.documentElement, f = readingFont();
  r.style.setProperty("--text", f.css);
  r.style.setProperty("--w", String(text.weight));
  r.style.setProperty("--size", `${text.size}px`);
  r.style.setProperty("--lh", String(text.lh));
  r.style.setProperty("--track", `${text.track}em`);
  r.style.setProperty("--para", String(text.para)); r.toggleAttribute("data-no-gap", !text.para);
  r.style.setProperty("--col", `${text.col}px`);
  r.dataset.ink = text.ink; r.dataset.align = text.align; r.dataset.cursor = text.cursor;
  r.toggleAttribute("data-mono", f.mono ?? f.css.endsWith("monospace"));      // (the room of a heading's marks, terminal.css)
  for (const v of allViews()) v.requestMeasure();   // CodeMirror re-measures lines for the new metrics
  adaptiveRefresh();
  // bigger or smaller text moves everything: the cursor's card stays in view (also behind Settings, live)
  const v = lastView;
  if (v && v.dom.isConnected) requestAnimationFrame(() => {
    if (v.dom.isConnected) v.dispatch({ effects: EditorView.scrollIntoView(v.state.selection.main.head, { y: "nearest", yMargin: 140 }) });
  });
}
// Choices are kept in two places: this webview's storage (instant at start) and the diary's own prefs file on disk
// (the server's /api/prefs), so they survive a new browser profile or the desktop app.
const PREF_KEYS = ["diary.text", "diary.theme", "diary.keys", "diary.style", "diary.terminal", "diary.almanac", "diary.upland", "diary.loom", "diary.typing", "diary.bydate", MARKS_KEY, MOTION_KEY, BEGUN];
let first = null;           // the tray of the first start, while it is there (begin)
// Vim or Emacs keys are a choice, off unless picked in Settings → Keys. A compartment swaps them in and out of every
// open day. The question keys (Ctrl-y, Ctrl-e) only act while a question shows, so Emacs keeps yank and end-of-line.
const vimKeys = new Compartment();
const keysMode = () => { const k = localStorage.getItem("diary.keys"); return k === "vim" || k === "emacs" ? k : "plain"; };
const usesVim = () => keysMode() === "vim";
// (Emacs' Ctrl+H deletes backwards: the Emacs keys leave it out, and CodeMirror has it on a Mac only)
const keyExt = () => ({ vim: [vim(), blockSelection, vimLook], emacs: [emacs(), emacsLook, keymap.of([{ key: "Ctrl-h", run: deleteCharBackward }])] })[keysMode()] || [];
// The standard shortcuts run before the Emacs keys, so in Emacs mode the ones that clash step aside:
// Ctrl+A (select all, not line start), Ctrl+Y (redo, not yank) and Ctrl+/ (comment, not undo).
const baseKeys = new Compartment();
const EMACS_OWNS = new Set(["Mod-a", "Mod-y", "Mod-/"]);
// CodeMirror's own keys run before vim sees a key, so in vim mode the ones vim uses itself are left out: Ctrl-u
// (half a page up; CodeMirror's "undo selection" made it jump back to the last cursor spot), Ctrl-[ (Escape),
// Ctrl-i / Ctrl-] (jumps), Ctrl-a (add to a number). Bold and italic (Ctrl-b, Ctrl-i) are not CodeMirror's: src/format.js
// has them, for insert and visual mode only. Escape: CodeMirror's only goes back to one cursor, and vim never saw it.
const VIM_OWNS = new Set(["Escape", "Mod-u", "Mod-Shift-u", "Mod-[", "Mod-]", "Mod-i", "Mod-a", "Shift-Mod-k"]);
const baseKeymap = () => keymap.of([...defaultKeymap, ...historyKeymap].filter((b) =>
  !(keysMode() === "emacs" && EMACS_OWNS.has(b.key)) && !(keysMode() === "vim" && VIM_OWNS.has(b.key))));
function applyKeys() {
  const on = usesVim();
  for (const v of allViews()) {
    // (one cursor: a block selected in vim is not for the other keys)
    if (v.state.selection.ranges.length > 1) v.dispatch({ selection: v.state.selection.asSingle() });
    v.dispatch({ effects: [vimKeys.reconfigure(keyExt()), baseKeys.reconfigure(baseKeymap())] });
    if (on) watchVim(v);
  }
  keptPage.rekey([vimKeys.reconfigure(keyExt()), baseKeys.reconfigure(baseKeymap())]);
  const f = focusedEntry();
  if (f) showMode(f.view); else setMode(on ? "normal" : "plain");
  adaptiveRefresh();
}
// (for the tests: a card's markdown, putting another in, also with no steps to undo, and what a key does)
window.trazoMd = { of: (view) => mdOf(view.state), set: setMd, same: (view) => readsBack(view.state), style: putStyle, convert, undo, redo, runs: (view) => lookAt(view.state, [[0, view.state.doc.length]]).runs, elsewhere: Transaction.addToHistory.of(false),
  fresh: (view, md) => { setMd(view, md); view.dispatch({ effects: forget() }); view.dispatch({ effects: forget(true) }); } };
// Settings → Show marks: every open text goes into its other form where it stands and is drawn anew, and a cursor inside a
// mark that is no longer seen goes on to the words.
onCleanMarks(() => {
  for (const v of allViews()) { toMode(v); v.dispatch({ selection: v.state.selection }); }
  keptPage.toMode(); keptPage.rekey([]); adaptiveRefresh();
});
function watchVim(view) {
  const cm = getCM(view);
  if (cm && !cm.__qdWatched) { cm.__qdWatched = true;
    cm.on("dialog", () => $("#bar").classList.toggle("vim-line", !!cm.state.dialog));      // (a class: a :has() rule would cost on every key)
    cm.on("vim-mode-change", (e) => {
    if (view.hasFocus) setMode(e.mode, e.subMode);
    if (!["insert", "replace"].includes(e.mode)) stoppedWriting(cardOf(view));
    if (view.hasFocus && ["insert", "replace"].includes(e.mode)) followLine(view);
    if (e.mode === "visual") queueMicrotask(() => view.dispatch({}));   // V on a blank line selects nothing, but it must show
  }); }
}
// One save at a time, the latest values next: a slider changes a setting many times a second, and saves sent side by
// side could arrive in another order and leave an older value on disk.
let prefsNext = {}, prefsBusy = false;
function sendPrefs() {
  if (prefsBusy || !Object.keys(prefsNext).length) return;
  const body = JSON.stringify(prefsNext);
  prefsNext = {}; prefsBusy = true;
  fetch("/api/prefs", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true })
    .catch(() => {}).then(() => { prefsBusy = false; sendPrefs(); });
}
addEventListener("pagehide", () => { prefsBusy = false; sendPrefs(); });
function setPref(key, value) {
  localStorage.setItem(key, value);
  prefsNext[key] = value;
  sendPrefs();
  first?.dress();
}
async function syncPrefs() {
  let disk;
  try { disk = await (await fetch("/api/prefs")).json(); } catch { return; }
  const local = Object.fromEntries(PREF_KEYS.map((k) => [k, localStorage.getItem(k)]).filter(([, v]) => v != null));
  if (!Object.keys(disk).length) {            // first run with prefs on disk: keep what this browser already had
    if (Object.keys(local).length) fetch("/api/prefs", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(local) }).catch(() => {});
    return;
  }
  let changed = false;
  for (const [k, v] of Object.entries(disk)) if (local[k] !== v) { localStorage.setItem(k, v); changed = true; }
  if (changed) { text = loadText(); applyText(); applyLook(); applyKeys(); applyMarks(); }
}
function saveText() { setPref("diary.text", JSON.stringify(text)); }
let fontTurn = 0;        // goes up with every choice of a font, so one still being looked up can tell that a newer one came
function setText(patch) {
  if ("font" in patch) fontTurn++;
  text = { ...text, ...patch };
  text.weight = fitWeight(readingFont(), text.weight);
  saveText(); applyText();
}
async function setOwnFont(own) {
  const turn = ++fontTurn;
  fontFacts(own, true);
  const ownw = await weightsOf(own);
  if (turn !== fontTurn) return false;
  setText({ font: "own", own, ownw });
  return true;
}
const daysEl = $("#days");
const cards = new Map();        // date -> the day's record (see makeCard)
let today = "";
let older = false;
let firstDate = null;
let loadingOlder = null;        // the load of older days under way (a promise), see loadOlder
applyText();

// ---------------- dates ----------------
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const WEEKDAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const parse = (d) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)); };
const iso = (dt) => dt.toISOString().slice(0, 10);
const addDays = (d, n) => { const t = parse(d); t.setUTCDate(t.getUTCDate() + n); return iso(t); };
function longDate(d) {
  const t = parse(d);
  const y = t.getUTCFullYear() !== parse(today).getUTCFullYear() ? ` ${t.getUTCFullYear()}` : "";
  return `${WEEKDAYS[t.getUTCDay()]}, ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}${y}`;
}
const shortDate = (d) => { const t = parse(d); return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()].slice(0, 3)}`; };
// "Sat 19 Dec" (with the year when it is not this year)
function compactDate(d) {
  const t = parse(d);
  const y = today && t.getUTCFullYear() !== parse(today).getUTCFullYear() ? ` ${t.getUTCFullYear()}` : "";
  return `${WEEKDAYS[t.getUTCDay()].slice(0, 3)} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()].slice(0, 3)}${y}`;
}
// The local calendar date (not UTC): the day rolls over at the writer's midnight.
function localToday() { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`; }
function gapText(after, before) {
  // the quiet time between two entries, without judging it
  const n = Math.round((parse(before) - parse(after)) / 86400000) - 1;
  if (n <= 0) return "";
  if (n === 1) return "a day";
  if (n < 14) return `${n} days`;
  if (n < 60) return `${Math.round(n / 7)} weeks`;
  return `${Math.round(n / 30)} months`;
}

// ---------------- icons ----------------
const svg = (body, color = "currentColor", size = 14) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  feel: svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  q: (c) => svg('<circle cx="12" cy="12" r="9.5"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4"/><path d="M12 16.8h.01"/>', c, 17),
  heart: svg('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/>', "var(--accent)", 17),
};

// ---------------- live preview of the four pieces ----------------
class Tag extends WidgetType {
  constructor(kind, arg) { super(); this.kind = kind; this.arg = arg; }
  eq(o) { return o.kind === this.kind && o.arg === this.arg; }
  toDOM() {
    const el = document.createElement("span");
    if (this.kind === "memory") {
      const b = document.createElement("button");
      b.className = "mem"; b.type = "button";
      b.textContent = `${this.arg ? longDate(this.arg) : "a day"} →`;
      b.onmousedown = (e) => { e.preventDefault(); if (this.arg) openDay(this.arg); };
      el.className = "tag"; el.append(b); return el;
    }
    if (this.kind === "q") { el.className = "qmark"; el.innerHTML = ICON.q("var(--voice)"); return el; }
    el.className = "tag";
    el.innerHTML = this.kind === "feel" ? `${ICON.feel}Feeling` : `${ICON.lock}Private, the AI never reads this day`;
    return el;
  }
  ignoreEvent() { return this.kind !== "memory" && !cleanMarks(); }      // (with marks never shown a click on it goes to its words)
}
class Pause extends WidgetType {
  eq() { return true; }
  ignoreEvent() { return !cleanMarks(); }
  toDOM() { const s = document.createElement("span"); s.className = "pause-dots"; s.textContent = "· · ·"; s.setAttribute("aria-label", "pause"); return s; }
}
// A day can hold several entries, only when the writer asks for one ("New entry" under today's last card, "/new" or
// ":entry"). Each entry is its own card under the date. On disk the day stays one file: a line that is only
// "@ 21:40" starts the next entry, so search, the AI and older files work as before.
const clock = () => { const n = new Date(); return `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`; };
// A day's file → its entries, and back: splitDay and joinDay (src/saver.js, "a day's form").
const dayText = (day) => joinDay(day.entries.map((e) => ({ time: e.time, text: mdOf(e.view.state) })));
function* allViews() { for (const d of cards.values()) for (const e of d.entries) yield e.view; }
const focusedEntry = () => { for (const d of cards.values()) for (const e of d.entries) if (e.view.hasFocus) return e; return null; };
function putCursor(view, where, insert = false) {
  view.focus();
  view.dispatch({ selection: { anchor: where === "start" ? 0 : view.state.doc.length } });
  if (insert && usesVim()) { const cm = getCM(view); if (cm && !cm.state.vim?.insertMode) Vim.handleKey(cm, "i", "mapping"); }
}
// Starts a new entry, as its own card under today's last one, and puts the cursor in it. If today's last card has
// no words yet (an empty day, or a new entry not written in), it just goes there: no empty cards pile up.
function newEntry() {
  const day = cards.get(today);
  if (!day) return true;
  let e = day.entries.at(-1);
  if (e.view.state.doc.toString().trim()) {
    e = addEntry(day, "", clock());
    if (!reducedMotion()) e.el.animate([{ opacity: 0, translate: "0 8px" }, { opacity: 1, translate: "0 0" }], { duration: 260, easing: "cubic-bezier(.22, .61, .36, 1)" });
    buildRail();
  }
  showNewEntryLink(day);     // no "New entry" under a card that has no words yet
  jumpTo(e.el, "end");
  putCursor(e.view, "end", true);
  return true;
}
// Takes a later entry away (it was left empty, or emptied and Backspace pressed); the day's first card stays.
function removeEntry(entry, focusPrev) {
  const day = entry.day, i = day.entries.indexOf(entry);
  if (i <= 0) return false;
  // the card above keeps the writer's vim mode (Backspace in normal mode stays in normal mode)
  const insert = !usesVim() || !!getCM(entry.view)?.state.vim?.insertMode;
  day.entries.splice(i, 1);
  clearTimeout(day.pruneTimer);
  entry.view.destroy(); entry.el.remove();
  if (focusPrev) putCursor(day.entries[i - 1].view, "end", insert);
  day.el.classList.toggle("several", day.entries.length > 1); showNewEntryLink(day);
  save(day.date); buildRail(); showWritten(day);
  return true;
}
// A task line (`- [ ] …` / `- [x] …`) shows a real checkbox in place of its markdown; a click ticks it in the file.
class Check extends WidgetType {
  constructor(done, at) { super(); this.done = done; this.at = at; }
  eq(o) { return o.done === this.done && o.at === this.at; }
  toDOM(view) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "task-box"; b.setAttribute("role", "checkbox");
    b.setAttribute("aria-checked", String(this.done)); b.setAttribute("aria-label", this.done ? "Done" : "To do");
    b.onmousedown = (e) => {
      e.preventDefault();
      const at = this.at + 3;      // the character inside "- [ ]"
      view.dispatch({ changes: { from: at, to: at + 1, insert: this.done ? " " : "x" } });
    };
    return b;
  }
  ignoreEvent() { return true; }
}
const hide = Decoration.replace({});
const lineDeco = (cls) => Decoration.line({ class: cls });

// ---------------- lists: "- ", "* ", "1. ", "a. " at a line start; two spaces more per level ----------------
// plain running text: not a heading, callout, ~ note, task, pause or list line
const plainLine = (t) => !!t.trim() && !/^(#{1,3}\s|~(?!~)|>|-{3,}\s*$|\s*\|)/.test(t) && !TASK.test(t) && !LIST.test(t);
const indentLevel = (ws) => Math.floor(ws.replace(/\t/g, "    ").length / 2);
// A list line's parts: its indentation, what the next item starts with, and where its text begins.
function listItem(text) {
  let m = TASK.exec(text);
  if (m) return { indent: m[1], len: m[0].length, next: "- [ ] " };
  m = LIST.exec(text);
  if (!m) return null;
  const num = /^(\d+)([.)])$/.exec(m[2]), abc = /^([a-z])([.)])$/.exec(m[2]);
  const next = num ? `${+num[1] + 1}${num[2]} `
    : abc ? `${String.fromCharCode(97 + ((abc[1].charCodeAt(0) - 96) % 26))}${abc[2]} ` : `${m[2]} `;
  return { indent: m[1], len: m[0].length, next };
}
// the marker drawn in place of "- " / "1. ": a dot, then a ring, then a short dash for deeper levels; numbers and
// letters as they are. A click on it offers to turn the list into another kind (bullets, numbers, letters, tasks).
class ListMark extends WidgetType {
  constructor(num, lvl) { super(); this.num = num; this.lvl = lvl; }
  eq(o) { return o.num === this.num && o.lvl === this.lvl; }
  toDOM(view) {
    const s = document.createElement("span");
    s.className = "li-mark " + (this.num ? "num" : ["dot", "ring", "dash"][this.lvl % 3]);
    // the number has a box of its own inside the gutter, so its highlight is as wide as the number, not the gutter
    if (this.num) { const n = document.createElement("span"); n.textContent = this.num; s.append(n); }
    s.setAttribute("aria-hidden", "true");
    s.onmousedown = (e) => { e.preventDefault(); if (e.button === 0) slash.openListSwitcher(view, view.posAtDOM(s), s); };
    return s;
  }
}
const inVimNormal = (view) => usesVim() && !getCM(view)?.state?.vim?.insertMode;
// Enter on a list line starts the next item; on an empty item it steps out one level, then ends the list.
function listEnter(view) {
  if (inVimNormal(view)) return false;
  const sel = view.state.selection.main;
  if (!sel.empty || slash.isOpen(view)) return false;
  const line = view.state.doc.lineAt(sel.head), it = listItem(line.text);
  if (!it || sel.head < line.from + it.len) return false;
  if (!line.text.slice(it.len).trim()) {
    if (it.indent) return shiftItems(view, -1);
    view.dispatch({ changes: { from: line.from, to: line.to, insert: "" }, userEvent: "delete" });
    return true;
  }
  const insert = "\n" + it.indent + it.next;
  view.dispatch({ changes: { from: sel.head, insert }, selection: { anchor: sel.head + insert.length }, scrollIntoView: true, userEvent: "input",
    effects: freshMark.of({ pos: sel.head + 1, mark: it.next }) });
  return true;
}
// A point Enter has just begun (listEnter): where its line starts and the mark Enter put there. It is fresh while the
// cursor stays on that line and the mark is still there; it is no longer fresh once the cursor leaves the line.
const freshMark = StateEffect.define();
const freshPoint = StateField.define({
  create: () => null,
  update(was, tr) {
    for (const e of tr.effects) if (e.is(freshMark)) return e.value;
    if (!was) return null;
    const pos = tr.changes.mapPos(was.pos, -1), { doc, selection } = tr.state, line = doc.lineAt(pos);
    if (line.from !== pos || doc.lineAt(selection.main.head).from !== pos || !line.text.trimStart().startsWith(was.mark)) return null;
    return pos === was.pos ? was : { pos, mark: was.mark };
  },
});
// A mark typed into a point Enter has just begun is that point's mark, not words after the one already there: "- "
// typed there makes it a plain point ("- [ ] " typed after Enter makes a task, not a point whose words are "- [ ]"), and
// "[ ] " typed into a new task makes one task. Only such a point: a line written before ("- [x] -") just gets its space.
// (in a day and in Notes)
const markTyped = [freshPoint, EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== " " || from !== to) return false;
  const fresh = view.state.field(freshPoint, false), line = view.state.doc.lineAt(from);
  if (!fresh || line.from !== fresh.pos || from !== line.to) return false;
  const indent = /^\s*/.exec(line.text)[0], body = line.text.slice(indent.length), rest = body.slice(fresh.mark.length);
  if (!body.startsWith(fresh.mark) || !/^(-|\[[ xX]\])$/.test(rest)) return false;
  const mark = rest === "-" ? "- " : `- ${rest} `, at = line.from + indent.length;
  if (body + " " === mark) return false;          // (what is typed is already what it should be)
  view.dispatch({ changes: { from: at, to: line.to, insert: mark }, selection: { anchor: at + mark.length }, userEvent: "input.type",
    effects: freshMark.of({ pos: line.from, mark }) });
  return true;
})];
// Tab / Shift+Tab move the list lines under the cursor (or selection) one level in or out. Elsewhere Tab is untouched.
function shiftItems(view, dir) {
  if (inVimNormal(view)) return false;
  const { state } = view, changes = [];
  let any = false;
  for (const r of state.selection.ranges) {
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) {
      const line = state.doc.line(n), it = listItem(line.text);
      if (!it) continue;
      any = true;
      if (dir > 0) changes.push({ from: line.from, insert: "  " });
      else if (it.indent) changes.push({ from: line.from, to: line.from + (it.indent.startsWith("\t") ? 1 : Math.min(2, it.indent.length)) });
    }
  }
  if (!any) return false;
  if (changes.length) view.dispatch({ changes, userEvent: dir > 0 ? "input.indent" : "delete.dedent" });
  return true;
}
// Backspace right after a marker steps out one level, or turns the item back into a plain line.
function listBackspace(view) {
  if (inVimNormal(view)) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head), it = listItem(line.text);
  if (!it || sel.head !== line.from + it.len) return false;
  if (it.indent) return shiftItems(view, -1);
  view.dispatch({ changes: { from: line.from, to: line.from + it.len }, userEvent: "delete" });
  return true;
}
// The cursor never rests inside a hidden marker (Home, clicks and vim's 0 land just after it).
const listCursor = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged || tr.selection.ranges.length > 1 || !tr.selection.main.empty) return tr;
  const head = tr.selection.main.head, line = tr.newDoc.lineAt(head), it = listItem(line.text);
  if (!it || head >= line.from + it.len) return tr;
  return [tr, { selection: { anchor: line.from + it.len }, sequential: true }];
});

// ---------------- inline styles: **bold**, *italic*, ~~struck~~, `code` (read in src/marks.js) ----------------
// The marks show (faint) around the piece the cursor is in or touches, and hide elsewhere. `at` is the cursor's place in
// the text (-1: not there): bold being written stays bold after a space.
// A mark takes no room (style.css, .cm-mdmark): shown, it hangs in the space beside the words; unseen, it stands at the
// same place all but without width. So the line breaks at the same places and nothing moves when the cursor comes or goes.
const markOf = {}, mdMarks = {}, inlineDeco = (cls) => markOf[cls] ||= Decoration.mark({ class: cls, inclusive: true });
function mdMark(cls, vars) {
  const style = Object.entries(vars).map(([k, v]) => `--${k}:${v}`).join(";"), key = `${cls} ${style}`;
  return mdMarks[key] || (mdMarks[key] = Decoration.mark({ class: `cm-mdmark ${cls}`, attributes: { style } }));
}
// a heading's # (Modern) and a note's ~ hang in the margin
const lineMark = (n, shown) => mdMark(shown ? "cm-md-line" : "cm-md-off", { n });
const headMark = Decoration.mark({ class: "cm-h-mark" });      // a heading's #, on the line being written (Terminal)
// (inclusive: around a link too, when the bold starts or ends with one. `heads`: where the line's cursors are; `margin`:
// the text starts at the page's margin, with nothing before it)
function inlineMarks(b, text, base, heads, margin) {
  const ps = markPieces(text, linkSpans(text), heads.length ? heads[0] : -1);
  // Each piece costs the browser time at every key: a line with 200 styled words, never seen in a diary, stays as it was
  // typed, so that writing on it is as quick as anywhere.
  if (ps.length > 600) return;
  for (let i = 0; i < ps.length;) {
    const { a, z, cls, open } = ps[i];
    if (cls) { b.add(base + a, base + z, markOf[cls] || (markOf[cls] = Decoration.mark({ class: cls, inclusive: true }))); i++; continue; }
    // the marks standing together on one side of the words (***both***) share the room there
    let j = i + 1;
    while (j < ps.length && !ps[j].cls && ps[j].open === open && ps[j].a === ps[j - 1].z) j++;
    const run = ps.slice(i, j).map((p) => ({ ...p, shown: heads.some((h) => h >= p.of[0] && h <= p.of[1]) }));
    const by = open ? text[a - 1] : text[run.at(-1).z], all = run.reduce((n, p) => n + (p.shown ? p.z - p.a : 0), 0);
    const room = by === undefined ? (open && !margin ? "space" : "free") : /\s/.test(by) ? "space" : /[\p{L}\p{N}*_~`]/u.test(by) ? "none" : "sign";
    run.forEach((p, k) => {
      const n = p.z - p.a, off = (open ? run.slice(k + 1) : run.slice(0, k)).reduce((m, q) => m + (q.shown ? q.z - q.a : 0), 0);
      b.add(base + p.a, base + p.z, p.shown ? mdMark(`cm-md-${room} cm-md-of${Math.min(all, 4)}${open ? "" : " cm-md-after"}`, { n, off, all }) : mdMark(`cm-md-off${open ? "" : " cm-md-after"}`, { n }));
    });
    i = j;
  }
}
// Where a line's own words start, after its bullet, #, ~ or "> "; -1 for a line with no words of its own to mark: a
// table's, a photo's, a pause, a memory's link, an entry's time.
function textStart(state, line) {
  const t = line.text;
  if (inTable(state, line.from) || isPhoto(t) || ENTRY.test(t) || /^-{3,}\s*$/.test(t)) return -1;
  const m = CALLOUT.exec(t);
  if (m?.[1].toLowerCase() === "memory") return -1;
  return (m || QUOTE.exec(t) || TASK.exec(t) || LIST.exec(t) || headOf(t) || noteOf(t) || [""])[0].length;
}
formatHost({ keysMode, textStart });
blockHost({ ownWords: (state, line) => textStart(state, line) >= 0, textFrom: (line) => (cleanMarks() ? hiddenIn(line.text).lead : 0), afterBullet: (line) => listItem(line.text)?.len || 0,
  linkIn: (line, p) => cleanMarks() && hiddenIn(line.text).links.find((l) => p > l.from && p < l.to), times: (text, n) => (cleanMarks() ? times(text, n) : text.repeat(n)),
  letters: (state, from, to, c) => (cleanMarks() ? pieces(state, from, to, c) : [{ from, to, insert: c.repeat([...state.sliceDoc(from, to)].length) }]),
  lettersLook: (state, changes) => (cleanMarks() ? piecesLook(state, changes) : []) });

gapHost({ plainLine });      // (how empty lines are drawn: src/gap.js)
function buildPreview(view) {
  const b = new RangeSetBuilder();
  // the lines with a cursor, and its places: one, or one on every line of a block (vim's Ctrl+V, I)
  const cursors = new Map();
  if (view.hasFocus) for (const { head } of view.state.selection.ranges) { const n = view.state.doc.lineAt(head).number; cursors.set(n, [...(cursors.get(n) || []), head]); }
  // lines inside a selection show their plain text too: a selection can't be painted over a widget (the private
  // or memory tag), so V j over those lines would show a stray strip instead of the selected line
  const picked = view.hasFocus ? view.state.selection.ranges.filter((r) => !r.empty) : [];
  const inPick = (l) => picked.some((r) => r.from <= l.to && r.to >= l.from);
  const opened = view.state.field(openedLines, false) || [], blankClass = blankLines(view.state.doc, opened);
  const clean = cleanMarks(), stood = clean && view.hasFocus && pauseAt(view.state);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      const t = line.text;
      if (inTable(view.state, line.from)) { pos = line.to + 1; continue; }   // tables draw themselves (tables.js)
      const editing = (!clean || /^>\s*\[!memory/i.test(t)) && (cursors.has(line.number) || (picked.length > 0 && inPick(line)));
      let m, after = line.from;     // where the line's own text starts (inline bold/italic… are styled from there)
      if ((m = headOf(t))) {
        b.add(line.from, line.from, lineDeco(`cm-h cm-h${m[0].trim().length}${editing ? " cm-h-raw" : ""}`));   // # large, ## medium, ### small capitals
        b.add(line.from, line.from + m[0].length, !terminal() ? lineMark(m[0].length, editing) : editing ? headMark : hide);
        after = line.from + m[0].length;
      } else if ((m = CALLOUT.exec(t))) {
        const kind = m[1].toLowerCase();
        const more = kind === "feel" && feelCard(view.state.doc, line.number).z > line.number;
        b.add(line.from, line.from, lineDeco(`cm-c-${kind}${more ? " cm-c-open" : ""}`));
        after = line.from + m[0].length;
        if (!editing) {
          const arg = kind === "memory" ? (t.slice(m[0].length).match(/\d{4}-\d{2}-\d{2}/) || [""])[0] : "";
          if (kind === "memory") { b.add(line.from, line.to, Decoration.replace({ widget: new Tag(kind, arg) })); after = -1; }
          else b.add(line.from, line.from + m[0].length, Decoration.replace({ widget: new Tag(kind, arg) }));
        }
      } else if ((m = QUOTE.exec(t)) && feelCard(view.state.doc, line.number)) {
        // a further line of a feeling: the same band goes on under it, and its "> " never shows
        b.add(line.from, line.from, lineDeco(feelCard(view.state.doc, line.number).z === line.number ? "cm-c-more cm-c-end" : "cm-c-more"));
        b.add(line.from, line.from + m[0].length, hide);
        after = line.from + m[0].length;
      } else if ((m = noteOf(t)) && (clean || t.length > m[0].length)) {
        b.add(line.from, line.from, lineDeco("cm-meta"));
        b.add(line.from, line.from + m[0].length, lineMark(m[0].length, editing));
        after = line.from + m[0].length;
      } else if ((m = TASK.exec(t))) {
        const done = m[2] !== " ", lvl = indentLevel(m[1]);
        b.add(line.from, line.from, Decoration.line({ class: done ? "cm-task cm-task-done" : "cm-task", attributes: { style: `--lvl:${lvl}` } }));
        b.add(line.from, line.from + m[0].length, Decoration.replace({ widget: new Check(done, line.from + m[1].length) }));
        after = line.from + m[0].length;
      } else if (/^-{3,}\s*$/.test(t)) {
        b.add(line.from, line.from, lineDeco(stood?.from === line.from ? "cm-pause cm-pause-on" : "cm-pause"));
        if (!editing) b.add(line.from, line.to, Decoration.replace({ widget: new Pause() }));
        after = -1;
      } else if ((m = LIST.exec(t))) {
        // a list item: the indentation and marker become a quiet bullet (or number) hanging left of the text
        const lvl = indentLevel(m[1]);
        b.add(line.from, line.from, Decoration.line({ class: "cm-li", attributes: { style: `--lvl:${lvl}` } }));
        b.add(line.from, line.from + m[0].length, Decoration.replace({ widget: new ListMark(/^[-*+]$/.test(m[2]) ? "" : m[2], lvl) }));
        after = line.from + m[0].length;
      } else if (t.trim() && line.number > 1 && (plainLine(view.state.doc.line(line.number - 1).text) || opened.includes(view.state.doc.line(line.number - 1).from))) {
        // a line of text right under another line of text is a new paragraph too (one Enter, as people write a
        // diary): it gets the same Settings → Paragraph gap as text separated by a blank line (and so it does under a
        // line opened to write on, which is drawn as if its words were there)
        b.add(line.from, line.from, lineDeco("cm-para"));
      } else if (!t.trim()) {
        const cls = blankClass(line.number);
        if (cls) b.add(line.from, line.from, lineDeco(cls));
      }
      if (after >= 0 && isClean(view.state)) drawStyles(b, view.state, after, line.to, inlineDeco);
      else if (after >= 0 && line.to - after < 20000) inlineMarks(b, view.state.sliceDoc(after, line.to), after, (cursors.get(line.number) || []).map((h) => h - after), after === line.from);
      pos = line.to + 1;
    }
  }
  return b.finish();
}
const preview = ViewPlugin.fromClass(class {
  constructor(v) { this.clean = cleanMarks(); this.decorations = buildPreview(v); }
  update(u) { if (u.docChanged || changed(u) || u.viewportChanged || u.selectionSet || u.focusChanged || this.clean !== cleanMarks()) { this.clean = cleanMarks(); this.decorations = buildPreview(u.view); } }
}, { decorations: (v) => v.decorations });

// ---------------- the slash menu: "/" at the start of a line offers the diary's pieces (src/slash.js) ----------------
const slash = createSlash({
  lineRests: (view, y) => (following?.view === view && !following.moved ? y - lineOff(view, y) : y),
  svg, clock, months: MONTHS, longDate, shortDate, addDays, TASK, LIST, indentLevel, keysMode, toast,
  today: () => today || localToday(),
  addMonths: (d, n) => { const t = parse(d); const day = t.getUTCDate(); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() + n);
    t.setUTCDate(Math.min(day, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate())); return iso(t); },
  isToday: (view) => cardOf(view)?.date === today,
  dayViews: (view) => cardOf(view)?.entries.map((e) => e.view) || [view],
  hasEntry: (d) => !!cards.get(d)?.entries.some((e) => e.view.state.doc.toString().trim()),
  inVimNormal: (view) => inVimNormal(view),
  newEntryFromSlash: (view, f, to) => slashNewEntry(view, f, to),
  askFromSlash: (view, f, to) => { view.dispatch({ changes: { from: f, to }, userEvent: "delete" }); askNow(view); },
  inKept: (view) => keptPage.owns(view),
  keepFromSlash: (view, f, to) => keptPage.keepFromSlash(view, f, to),
});
// "/new" takes its own line away (and the line itself, when that leaves it empty) and opens a new card.
function slashNewEntry(view, f, to) {
  const line = view.state.doc.lineAt(f);
  const rest = view.state.sliceDoc(line.from, f) + view.state.sliceDoc(to, line.to);
  const gone = !rest.trim() && line.number > 1 ? { from: line.from - 1, to: line.to } : { from: f, to };
  view.dispatch({ changes: gone });
  newEntry();
}
// The menu takes its own keys while it is open (↑ ↓, Ctrl+N/P/J/K, Enter, Esc, ← → for a heading's size), in every
// key mode; with it closed those keys do what they always do (Emacs lines, kill line…).
const slashKeys = [];
const slashMenu = slash.extension;

// ---------------- the whisper (one question, in a bubble under the cursor) ----------------
// Where to find help in a crisis, by the writer's region (from the system time zone). Checked numbers only;
// everyone else gets the international directory.
const HELPLINES = {
  ES: { name: "the 024 line", number: "024", emergency: "112" },
  GB: { name: "Samaritans", number: "116 123", emergency: "999" },
  IE: { name: "Samaritans", number: "116 123", emergency: "112" },
  US: { name: "the 988 lifeline", number: "988", emergency: "911" },
};
function region() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  if (/^Europe\/Madrid|^Atlantic\/Canary|^Africa\/Ceuta/.test(tz)) return "ES";
  if (/^Europe\/(London|Belfast)/.test(tz)) return "GB";
  if (/^Europe\/Dublin/.test(tz)) return "IE";
  if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Indiana|Boise)|^Pacific\/Honolulu/.test(tz)) return "US";
  return "";
}
function careContent(p) {
  const h = HELPLINES[region()];
  p.append("This sounds really heavy. You don't have to carry it alone. ");
  if (h) {
    p.append(`If you might be in danger, call ${h.name} on `);
    const a = document.createElement("a"); a.href = `tel:${h.number.replace(/\s/g, "")}`; a.textContent = h.number;
    p.append(a, `, or ${h.emergency} in an emergency. `);
  }
  p.append(h ? "Other countries: " : "Find a crisis line near you at ");
  const l = document.createElement("a"); l.href = "https://findahelpline.com"; l.target = "_blank"; l.rel = "noopener";
  l.textContent = "findahelpline.com"; p.append(l, ".");
}

// A question waits as a small "?" at the card's edge until the writer wants it: a click on it, Ctrl+? or vim's g? opens
// it in a bubble, and typing or moving on folds it again. It takes no room in the text, so no line ever moves for it.
// { data, at: where the bubble points, pos: the line the "?" stays level with, head: the cursor when it opened, folded }
const setWhisper = StateEffect.define();
const whisperField = StateField.define({
  create: () => null,
  update(val, tr) {
    for (const e of tr.effects) if (e.is(setWhisper)) return e.value;
    if (!val) return val;
    if (tr.docChanged) {
      const pos = Math.min(tr.changes.mapPos(val.pos, -1), tr.state.doc.length);
      return { ...val, pos, at: pos, folded: true };
    }
    const head = tr.state.selection.main.head, doc = tr.state.doc;
    // (one step on the same line is not moving on: leaving vim's insert mode takes the cursor one to the left)
    if (!val.folded && tr.selection && (Math.abs(head - val.head) > 1 || doc.lineAt(head).number !== doc.lineAt(val.head).number)) return { ...val, folded: true };
    return val;
  },
});
const openWhisper = (view) => { const w = view.state.field(whisperField, false); return w && !w.folded ? w : null; };
function bubble(view, w) {
  const el = document.createElement("aside"), care = w.kind === "care";
  el.className = "whisper" + (care ? " care" : "");
  el.setAttribute("aria-label", care ? "Where to find help" : "A question from your diary");
  if (w.quote) {
    const qt = document.createElement("p"); qt.className = "quote";
    qt.textContent = `${compactDate(w.quote_date)}: “${w.quote}”`;
    el.append(qt);
  }
  const q = document.createElement("p"); q.className = "q";
  if (care) careContent(q); else q.textContent = w.question;
  const hint = document.createElement("p"); hint.className = "hint";
  if (w.quote) {
    const a = document.createElement("button"); a.className = "mem quiet"; a.type = "button";
    a.textContent = `open ${shortDate(w.quote_date)}`;
    a.onclick = () => openDay(w.quote_date);
    hint.append(a);
  }
  for (const [k, t, run] of care ? [["Ctrl+E", "close", dismiss]] : [["Ctrl+Y", "keep", keepQuestion], ["Ctrl+E", "let it go", dismiss]]) {
    const s = document.createElement("button"), kb = document.createElement("kbd");
    s.type = "button"; s.className = "act"; s.tabIndex = -1; kb.textContent = k;
    s.append(kb, t); s.onclick = () => run(view); hint.append(s);
  }
  if (w.style === "starter") {
    // the AI's questions have read the writer's days; a hand-written starter has not, and says so in one word
    const s = document.createElement("span"); s.className = "src"; s.textContent = "a starter question"; hint.append(s);
  }
  el.append(q, hint);
  el.onmousedown = (e) => { if (!e.target.closest("a")) e.preventDefault(); };     // the cursor stays in the text
  return el;
}
const whisperBubble = ViewPlugin.fromClass(class {
  constructor(view) { this.view = view; this.key = { read: () => this.read(), write: (m) => this.write(m) };
    this.onScroll = () => { if (this.el && framed()) this.view.requestMeasure(this.key); };
    addEventListener("scroll", this.onScroll, { passive: true });
  }
  update(u) {
    const w = u.state.field(whisperField);
    if (w?.data !== this.data) {
      this.clear();
      const card = w && this.view.dom.closest("article.day");
      if (card) {
        this.data = w.data; this.card = card;
        this.el = bubble(this.view, w.data);
        const dot = this.dot = document.createElement("button");
        dot.type = "button"; dot.className = "whisper-dot" + (w.data.kind === "care" ? " care" : "");
        if (w.data.kind === "care") dot.innerHTML = ICON.heart; else dot.textContent = "?";
        dot.title = w.data.kind === "care" ? "Where to find help" : `A question for you (${usesVim() ? "g?" : "Ctrl+?"})`; dot.setAttribute("aria-label", dot.title);
        dot.onmousedown = (e) => e.preventDefault();
        dot.onclick = () => {
          const v = this.view, now = v.state.field(whisperField);
          v.focus();
          if (now) unfold(v, now, now.pos);
        };
        card.append(this.el, dot);
      }
    }
    if (this.el && (u.docChanged || u.geometryChanged || u.selectionSet || u.viewportChanged || u.startState.field(whisperField) !== w)) this.view.requestMeasure(this.key);
  }
  read() {
    const w = this.view.state.field(whisperField);
    if (!w || !this.el) return null;
    const at = this.view.coordsAtPos(w.at), row = this.view.coordsAtPos(w.pos);
    const card = this.card.getBoundingClientRect(), text = this.view.contentDOM.getBoundingClientRect();
    const width = Math.min(360, text.width + 16);
    this.el.style.width = `${width}px`;                 // its height depends on it
    return { w, at, row, width, text, height: this.el.offsetHeight, x: card.left + this.card.clientLeft, y: card.top + this.card.clientTop };
  }
  write(m) {
    if (!m || !this.el) return;
    const { w, at, row } = m, open = !w.folded && !!at;
    if (open) {
      const left = Math.max(m.text.left - 8, Math.min(at.left - 28, m.text.right + 8 - m.width));
      const up = at.bottom + 14 + m.height > innerHeight - edges().pop.menu && at.top - 14 - m.height > edges().pop.ask;
      this.el.style.left = `${left - m.x}px`;
      this.el.style.top = `${(up ? at.top - 14 - m.height : at.bottom + 14) - m.y}px`;
      this.el.style.setProperty("--tail", `${Math.max(14, Math.min(at.left - left - 6, m.width - 28))}px`);
      this.el.classList.toggle("up", up);
    }
    let seen = !!row;
    if (framed()) {
      // on the card's own first row (the date line, or the entry's time) while that is on screen, else beside its words
      const line = this.card.firstElementChild.getBoundingClientRect(), beside = line.bottom < edges().top && !!row;
      this.dot.classList.toggle("beside", beside);
      seen ||= line.bottom >= edges().top;
      const on = beside ? row : line, half = beside ? 0 : (line.height - Math.min(line.height, text.size * text.lh)) / 2;
      this.dot.style.top = `${(on.top + on.bottom) / 2 - half - 13 - m.y}px`;
    } else if (row) this.dot.style.top = `${(row.top + row.bottom) / 2 - 12 - m.y}px`;
    this.el.classList.toggle("on", open);
    this.dot.classList.toggle("on", w.folded && seen);
    this.card.classList.toggle("asked", w.folded && seen && !this.dot.classList.contains("beside"));        // (its "?" stands on the date's line)
    this.dot.classList.toggle("unread", !w.data.read);
  }
  clear() { this.el?.remove(); this.dot?.remove(); this.card?.classList.remove("asked"); this.el = this.dot = null; this.data = undefined; }
  destroy() { this.clear(); removeEventListener("scroll", this.onScroll); }
});
function announce(text) { const l = $("#live"); l.textContent = ""; setTimeout(() => (l.textContent = text), 50); }

function currentParagraph(state, n = state.doc.lineAt(state.selection.main.head).number) {
  const doc = state.doc;
  let a = n, z = n;
  while (a > 1 && doc.line(a - 1).text.trim()) a--;
  while (z < doc.lines && doc.line(z + 1).text.trim()) z++;
  return { from: doc.line(a).from, to: doc.line(z).to, text: mdSlice(state, doc.line(a).from, doc.line(z).to) };
}

// The keys belong to the bubble only while it is open; folded, Ctrl+Y and Ctrl+E do what they do in the text.
function keepQuestion(view) {
  const w = openWhisper(view);
  if (!w) return false;
  if (w.data.kind === "question") {
    // the question goes under the paragraph, with an empty line above it, and the cursor under it, ready for the answer
    // (on an empty card it becomes the first line)
    const p = currentParagraph(view.state);
    const insert = `${!p.text.trim() ? "" : p.text.endsWith("\n") ? "\n" : "\n\n"}> [!q] ${w.data.question}\n`;
    const put = piece(view.state, insert, !p.text.trim());
    view.dispatch({ changes: { from: p.to, insert: put.text }, selection: { anchor: p.to + put.text.length }, effects: [...put.effect(p.to), setWhisper.of(null)],
      scrollIntoView: true, userEvent: "input" });
  } else view.dispatch({ effects: setWhisper.of(null) });
  return true;
}
function dismiss(view) {
  const w = openWhisper(view);
  if (!w) return false;
  view.dispatch({ effects: setWhisper.of(null) });
  return true;
}

// ---------------- starter questions: hand-written, for a writer's first week and when the model can't answer ----
// They come in the same quiet place as the AI's questions. Each is used once (remembered in this webview), by
// situation: an empty day, a first short paragraph, the time of day, or anything.
// (They know nothing of the writer or the day, so they are curious and light: none asks how someone is doing, or sounds
// as if it had noticed something.)
const STARTERS = {
  empty: [
    "What's one thing from today you'd like to remember a year from now?",
    "Where are you writing from, and what can you hear?",
    "What are you in the middle of these days?",
    "What have you been curious about lately?",
    "What did you notice today that you'd usually walk past?",
  ],
  morning: [
    "What are you looking forward to today?",
    "What would make today a good one?",
    "What's the first thing you want to get to today?",
  ],
  evening: [
    "What was the best part of today?",
    "What went differently than you expected today?",
    "Was there a moment today you'd like to have more of?",
    "What did you talk about today that's still on your mind?",
  ],
  more: [
    "What happened next?",
    "What stood out the most?",
    "Who else was part of this?",
    "What surprised you about it?",
    "What do you think happens next?",
    "Which part of this would you want to remember?",
    "If you told a friend about this, where would you start?",
    "What do you make of it now that it's written down?",
  ],
};
const STARTERS_USED = "diary.startersUsed", FIRST_SEEN = "diary.firstSeen";
if (!localStorage.getItem(FIRST_SEEN)) localStorage.setItem(FIRST_SEEN, String(Date.now()));
const newWriter = () => Date.now() - (+localStorage.getItem(FIRST_SEEN) || Date.now()) < 7 * 864e5;
function starter(kind) {
  let used = [];
  try { used = JSON.parse(localStorage.getItem(STARTERS_USED) || "[]"); } catch { /* broken value: start over */ }
  const h = new Date().getHours();
  const pools = kind === "empty" ? [STARTERS.empty, h < 12 ? STARTERS.morning : h >= 18 ? STARTERS.evening : []]
    : [STARTERS.more, h >= 18 ? STARTERS.evening : []];
  const all = pools.flat();
  let left = all.filter((q) => !used.includes(q));
  if (!left.length) { used = used.filter((q) => !all.includes(q)); left = all; }   // every one seen: go round again
  const q = left[Math.floor(Math.random() * left.length)];
  used.push(q);
  localStorage.setItem(STARTERS_USED, JSON.stringify(used.slice(-60)));
  return { kind: "question", question: q, style: "starter" };
}
// When a starter may come: the AI is on (Off means no questions at all), and either the writer is in their first
// week or the model can't answer right now (asleep, still loading, or an error).
// (never on a private day)
const starterAllowed = (text) => !isPrivate(text);
const starterFor = (text) => starter(text.split(/\s+/).filter(Boolean).length < 25 ? "empty" : "more");
const starterFits = (data) => settings.ai && data && data.kind === "none" && !data.off && !data.style
  && (newWriter() || data.asleep || data.error);
// ---------------- how many questions, and when ----------------
// One a day comes on its own and one more may follow up on an answer (the server holds the same limits). A question
// counts once the writer could see its "?", whether they open it or not, and across restarts. /ask is never counted.
const QUESTIONS = "diary.questions", OWN_A_DAY = 1, MAX_A_DAY = 2;
function questionsToday() {
  let r = null;
  try { r = JSON.parse(localStorage.getItem(QUESTIONS)); } catch { /* broken value: start over */ }
  if (r && r.date === localToday() && Array.isArray(r.asked) && Array.isArray(r.used)) return r;
  return { date: localToday(), shown: 0, asked: [], used: [], followed: false, last: r && typeof r.last === "string" ? r.last : "" };
}
function countQuestion(data, own) {
  const r = questionsToday();
  if (own) r.shown++;
  r.asked.push(data.question);
  if (data.style === "followup") r.followed = true;
  else if (data.style !== "starter") { r.used.push(data.style); r.last = data.style; }
  localStorage.setItem(QUESTIONS, JSON.stringify(r));
}
const waiting = () => { for (const v of allViews()) { const w = v.state.field(whisperField); if (w) return { v, w }; } return null; };
function placeWhisper(v, w) {
  for (const o of allViews()) if (o !== v && o.state.field(whisperField)) o.dispatch({ effects: setWhisper.of(null) });   // one at a time
  v.dispatch({ effects: setWhisper.of(w) });
}
function unfold(v, w, at) {
  if (w.data.countLate) { w.data.countLate = false; countQuestion(w.data, true); }
  w.data.read = true;
  placeWhisper(v, { ...w, at, pos: v.state.field(whisperField) === w ? w.pos : at, head: v.state.selection.main.head, folded: false });
  announce(w.data.kind === "care" ? "Where to find help is shown below your line." : `Question: ${w.data.question}`);
}
// open: right away under the cursor (help, and questions the writer asked for); otherwise it waits as a "?"
function showQuestion(v, data, open) {
  const doc = v.state.doc, head = v.state.selection.main.head;
  let n = doc.lineAt(head).number;
  while (n > 1 && !doc.line(n).text.trim()) n--;
  const pos = !open && doc.line(n).text.trim() ? doc.line(n).to : head;     // level with the words it is about
  const w = { data, at: head, pos, head, folded: true };
  if (open) return unfold(v, w, head);
  placeWhisper(v, w);
  announce(`A question is waiting. ${usesVim() ? "g?" : "Control question mark"} opens it.`);
}
// Ctrl+?, vim's g? and /ask: open the question that waits, or ask for one now.
function askNow(view) {
  if (!entryOf(view)) return false;          // (Notes: questions are the days' own, one waiting there stays there)
  if (openWhisper(view)) return true;
  const there = waiting();
  if (there) { unfold(view, there.w, view.state.selection.main.head); return true; }
  const card = cardOf(view);
  if (!card) return false;
  const text = dayText(card);
  if (!settings.ai) toast("Questions are off. Turn them on in Settings");
  else if (!starterAllowed(text)) toast("This day is private, so no questions");
  else if (!card.asking) fetchNow(card, view, text);
  return true;
}
async function fetchNow(card, view, text) {
  card.asking = true;
  status("thinking quietly…");
  let data = null;
  try { data = await askServer(card, view, text, { manual: true }); } catch { /* a starter instead */ }
  card.asking = false; status();
  if (!view.dom.isConnected) return;
  if (data?.kind === "care") return showCare(card, view, data);
  if (data?.kind !== "question") data = starterFor(text);
  countQuestion(data, false);
  showQuestion(view, data, true);
}
Vim.defineAction("askNow", (cm) => { askNow(cm.cm6); });
Vim.mapCommand("g?", "action", "askNow", {}, { context: "normal" });

async function askServer(card, v, text, extra) {
  const r = questionsToday(), doc = v.state.doc;
  let n = doc.lineAt(v.state.selection.main.head).number;
  while (n > 1 && !doc.line(n).text.trim()) n--;
  const res = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ date: card.date, text, focus: currentParagraph(v.state, n).text, asked: r.asked, shown: r.shown, last: r.last, used: r.used, ...extra }),
    signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`ask ${res.status}`);
  return res.json();
}
// Help is never counted, never waits and never gives way to a question. It comes back only for something new.
function showCare(card, v, data) {
  if (data.n > (card.care || 0)) showQuestion(v, data, true);
  card.care = data.n;
}
async function checkCare(date) {
  const card = cards.get(date), v = card?.entries.find((e) => e.view.hasFocus)?.view;
  if (!v || !settings.ai) return;
  const text = dayText(card);
  if (text === card.careText) return;
  try {
    const data = await askServer(card, v, text, { care: true });
    card.careText = text;
    if (data.kind !== "care") card.care = 0; else if (v.dom.isConnected) showCare(card, v, data);
  } catch { /* the next pause checks again */ }
}

// A thought is finished when the cursor has left it: on an empty line under some words, at the end of a sentence that
// ends its line, or out of vim's insert mode.
function finishedThought(view) {
  const doc = view.state.doc, head = view.state.selection.main.head, line = doc.lineAt(head);
  if (!doc.sliceString(0, line.to).trim()) return false;
  if (inVimNormal(view) || !shownText(line.text).replace(/^>\s?/, "").trim()) return true;
  return !doc.sliceString(head, line.to).trim() && /[.!?…]["'”’)\]*_]*\s*$/.test(line.text);
}
// The kept question with an answer under it that has not been followed up yet: { question, answer }, or null.
function answeredQuestion(view, r) {
  if (r.followed) return null;
  const doc = view.state.doc;
  for (let n = doc.lines; n >= 1; n--) {
    const m = /^>\s*\[!q\]\s?(.*)$/i.exec(mdLine(view.state, n));
    if (!m) continue;
    if (!r.asked.includes(m[1].trim())) return null;
    const lines = [];
    for (let k = n + 1; k <= doc.lines && !/^#{1,3}\s/.test(doc.line(k).text); k++) lines.push(shownText(mdLine(view.state, k)));
    const answer = lines.join("\n").trim();
    return (answer.match(/[\p{L}\p{N}']+/gu) || []).length >= 8 ? { question: m[1].trim(), answer } : null;
  }
  return null;
}

// An empty today, opened by someone new (or while the model can't answer): about 1.5 s later, if nothing has been
// typed, a starter waits as a "?" beside the first line. It counts only if they open it.
const EMPTY_STARTER_MS = 1500;
const modelUnready = () => !!ai && !ai.external && !(ai.engine?.running && ai.engine?.warm);
const starterWanted = () => settings.ai && (newWriter() || modelUnready());
function offerEmptyStarter() {
  const day = cards.get(today);
  if (!day || !day.openedEmpty || !starterWanted() || day.offeredEmpty || questionsToday().shown) return;
  const v = day.entries.at(-1).view;
  if (!v.hasFocus || waiting() || v.state.doc.toString().trim()) return;
  day.offeredEmpty = true;
  showQuestion(v, { ...starter("empty"), countLate: true });
}

async function maybeAsk(date) {
  const card = cards.get(date);
  if (!card || !settings.ai || card.asking) return;
  const v = card.entries.find((e) => e.view.hasFocus)?.view;   // the question goes with the card being written in
  if (!v || !finishedThought(v)) return;
  const r = questionsToday(), follow = r.shown < MAX_A_DAY ? answeredQuestion(v, r) : null;
  if (r.shown >= OWN_A_DAY && !follow) return;
  const busy = () => { const o = waiting(); return !!o && (!o.w.folded || o.w.data.kind === "care"); };
  if (busy()) return;
  const text = dayText(card);
  if (text === card.lastAsked) return;
  card.lastAsked = text; card.asking = true;
  status("thinking quietly…");
  let data = null;
  try {
    data = await askServer(card, v, text, follow ? { follow } : {});
    status(data.error ? "AI unavailable right now" : undefined);
    if (!follow && starterFits(data) && starterAllowed(text)) data = starterFor(text);
  } catch {
    status("AI unavailable");
    if (!follow && starterAllowed(text)) data = starter("more");
  }
  card.asking = false;
  if (!v.dom.isConnected || !data) return;
  if (data.kind === "care") return showCare(card, v, data);
  // it only ever arrives as a small "?", so it may come even if they have gone on writing meanwhile
  if (data.kind !== "question" || busy()) return;
  countQuestion(data, true);
  showQuestion(v, data);
}

// ---------------- saving ----------------
// Each day has its saver, and Notes has one (src/saver.js, where the rules are): here is only how a day is written.
// `saving`: what the savers of this window share: its id, the numbers of its writes, the storage for what is put aside.
const saving = {
  id: Math.random().toString(36).slice(2), numbers: numbers(localStorage, () => Date.now()), store: localStorage,
  clock: { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) },
};
let diaryId = "";       // which diary the server serves: a write names it, and another diary served at this address refuses it
// One write of a day's text. A refusal (500, 413) is tried again as a failed connection is.
// (the browser lets no more than 64 KiB outlive the page, counted in bytes: a longer day asked for so would not be
// sent at all, so it goes as an ordinary write, and the copy put aside stands for it)
async function putDay(date, text, { seq, base, after, leaving }) {
  const r = await fetch(`/api/day/${date}`, { method: "PUT", body: text, headers: { "x-cw-seq": String(seq), "x-cw-base": base || "-", ...(after.length ? { "x-cw-after": after.join() } : {}), ...(diaryId ? { "x-cw-diary": diaryId } : {}) },
    keepalive: leaving && new Blob([text]).size < 60000 });
  const j = await r.json().catch(() => null);
  if (r.ok && j?.ok === true) return { ok: true, version: j.version };
  if (r.status === 409 && j && "overtaken" in j) return { overtaken: j.overtaken };
  if (r.status === 409 && typeof j?.text === "string") return { conflict: { text: j.text, version: j.version } };
  // (only the server's own refusal, 4xx with its reason, says that nothing was written: an answer that is not its own
  // says nothing of the file)
  return { refused: true, unwritten: r.status >= 400 && r.status < 500 && typeof j?.error === "string" };
}
// (a day with no words has no file: its text is none, whatever blank lines the page shows)
const merge = dayMerge(mergeText);
const daySaver = (day) => saver({
  ...saving, name: "day/" + day.date, text: () => { const t = dayText(day); return t.trim() ? t : ""; }, put: (text, w) => putDay(day.date, text, w), merge, form: dayForm, diary: () => diaryId,
  on: (what, { leaving }) => { if (what === "failed") status("not saved, will retry"); else if (!leaving) status(what === "saving" ? "saving…" : undefined); },
  get: () => fetch(`/api/day/${day.date}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((r) => (diaryId && r.diary !== diaryId ? Promise.reject() : r)),
  show: (to) => showDay(day, to),
});
// What another window wrote in a day comes into its cards. An entry stays the card it is, with its cursor and its undo; one
// begun there gets a card, and one taken away there loses its own.
const elsewhere = { annotations: [Transaction.addToHistory.of(false), Transaction.remote.of(true)] };
// (vim's "." repeats what was typed, not what came meanwhile)
function unrecorded(f) {
  const state = Vim.getVimGlobalState_().macroModeState, last = state.lastInsertModeChanges, was = { ...last };
  last.changes = [];
  try { f(); } finally { state.lastInsertModeChanges = Object.assign(last, was); }
}
function showDay(day, to) {
  const parts = splitDay(to), es = day.entries, bare = (t) => t.replace(/^\s*\n/, "").trimEnd(), there = es.find((e) => e.view.hasFocus);
  if (!es[0].time && parts[0].time) parts.unshift({ time: null, text: "" });
  if (es[0].time !== parts[0].time) {        // (words were put before the first entry, which had a time: all the cards anew)
    const head = there?.view.state.selection.main.head, insert = !!there && !!getCM(there.view)?.state.vim?.insertMode;
    for (const e of es.splice(0)) { e.view.destroy(); e.el.remove(); }
    parts.forEach((p) => addEntry(day, p.text, p.time, null));
    if (there) { const { view } = es.find((e) => e.time === there.time) || es[0]; putCursor(view, "end", insert); view.dispatch({ selection: { anchor: Math.min(head, view.state.doc.length) } }); }
  } else {
    let j = 0;
    const next = parts.map((p) => { const k = es.findIndex((e, n) => n >= j && e.time === p.time); if (k >= 0) j = k + 1; return es[k]; });
    const gone = es.filter((e) => !next.includes(e)), before = there && gone.includes(there) && es.slice(0, es.indexOf(there)).reverse().find((e) => !gone.includes(e));
    parts.forEach((p, i) => {
      const e = next[i];
      if (!e) { next[i] = addEntry(day, p.text, p.time, null); next[i - 1].el.after(next[i].el); return; }
      const was = mdOf(e.view.state);        // (the empty lines he is on at an entry's end are no change)
      if (parts.length === 1 ? was !== p.text : bare(was) !== bare(p.text)) unrecorded(() => joinMd(e.view, parts.length === 1 ? p.text : p.text.trimEnd() + was.slice(was.trimEnd().length), elsewhere));
    });
    es.splice(0, es.length, ...next);
    if (before) putCursor(before.view, "end");
    for (const e of gone) { e.view.destroy(); e.el.remove(); }
  }
  day.el.classList.toggle("several", es.length > 1);
  showNewEntryLink(day); showWritten(day); buildRail();
}
// Back in this window: today, the day he is in and those in sight are read again, if another window wrote in them.
function freshDays() {
  for (const c of cards.values()) {
    const b = c.el.getBoundingClientRect();
    if (c.date === today || (b.bottom > 0 && b.top < innerHeight) || c.el.contains(document.activeElement)) c.saver.refresh();
  }
}
addEventListener("focus", freshDays);
document.addEventListener("visibilitychange", () => { if (!document.hidden) freshDays(); });
// A day that has a copy put aside and is not on the page (it lies before the days read at opening, where it may have a
// file or not): what its copy holds is written from here, with no card; the day shows its words when it is read in.
const adrift = new Map();
async function recover(date) {
  const at = new Date(date + "T12:00:00"), near = (n) => { const d = new Date(at); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let file = "", version = "";
  try {
    const r = await (await fetch(`/api/days?after=${near(-1)}&before=${near(1)}&limit=1`)).json();
    if ((r.diary || "") !== diaryId) return;
    if (r.days[0]?.date === date) ({ text: file, version } = r.days[0]);
  } catch { return; }       // (the copy stays for the next opening)
  if (cards.has(date) || adrift.has(date)) return;
  let doc = "";
  const s = saver({ ...saving, name: "day/" + date, text: () => doc, put: (text, w) => putDay(date, text, w), merge, form: dayForm, diary: () => diaryId, show: (to) => { doc = to; } });
  adrift.set(date, s);
  doc = dayForm(s.open(dayForm(file), version));
  s.begin();
}
// (`:w`, and what must go at once: true when the day as it is shown is on disk)
async function save(date) {
  const card = cards.get(date);
  return card ? card.saver.save() : undefined;
}

// Saving never waits on the writer: besides the write 0.7 s after typing stops, anything unsaved goes out at once
// when the diary loses focus (Alt+C hides it), is hidden or closes. keepalive lets the request finish after close.
function flushAll() {
  for (const c of cards.values()) c.saver.leave();
  for (const s of adrift.values()) s.leave();
}
addEventListener("blur", flushAll);
addEventListener("pagehide", flushAll);
document.addEventListener("visibilitychange", () => { if (document.hidden) flushAll(); });

// ---------------- jumps between days ----------------
// The next or previous card ({ }) and a day nearby are slid to, always in sight. A jump to a day further off (the dates
// beside the page, ]D, memory links) is one breath, however far it goes: the page as it was fades with a small drift,
// and the day comes in with its date first, then its words, then its neighbours, then the cursor. The page itself moves
// at once, unseen, so nothing rushes past. With reduced motion the page moves at once with a short fade. A wheel, touch or click takes over at once, and so does any key but another { or }: the page
// is then where it was going, so nothing is still moving while the writer types.
// In the Terminal style every jump is slid to, the far ones too, as text runs up a screen: nothing fades or flashes.
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function cubicBezier(x1, y1, x2, y2) {
  const at = (a, b, t) => (((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t + 3 * a) * t;
  return (x) => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (at(x1, x2, m) < x) lo = m; else hi = m; }
    return at(y1, y2, (lo + hi) / 2);
  };
}
const EASE_CSS = "cubic-bezier(.22, .61, .36, 1)", EASE = cubicBezier(0.22, 0.61, 0.36, 1);   // --ease in style.css
let glide = null;                                     // the jump under way: { stop(finish), waiting, turn(el, where) }
const moveY = (y) => `translateY(${y}px)`;
// how far the page is drawn from its place while a day comes in
function drift() { const t = glide ? getComputedStyle(daysEl).transform : "none"; return t === "none" ? 0 : new DOMMatrix(t).m42; }
// Where the page rests for a card: centred above the footer; a card taller than that shows its start or its end
// (where the cursor lands), so the first keystroke never has to scroll.
function landing(el, where) {
  const r = el.getBoundingClientRect(), frame = edges(), { bar, foot, slack, day, rest: top = frame.top } = frame, room = innerHeight - foot, off = drift();
  // (a day that just fits between the frame's top and the status bar is shown whole)
  const fit = day ? innerHeight - bar - day.low - r.height : 0, whole = day && fit >= Math.min(top, day.top), start = whole ? Math.min(top, fit) : top;
  const y = r.height <= room - slack ? r.top - (room - r.height) / 2 : where === "start" || whole ? r.top - start : r.bottom - room;
  return Math.min(scrollRange() - Math.max(0, off), Math.max(0, scrollY + y - off));
}
function settle(el) {
  if (reducedMotion() || framed()) return;
  if (!el.matches(".day")) { for (const c of el.querySelectorAll(".day")) settle(c); return; }   // a day of several cards
  clearTimeout(el.settleTimer);
  el.classList.add("settle", "warm");
  el.settleTimer = setTimeout(() => {
    el.classList.remove("warm");
    el.settleTimer = setTimeout(() => el.classList.remove("settle"), 700);
  }, 220);
}
function stopGlide(finish) { const g = glide; glide = null; g?.stop(finish); }
// Wheel, touch and clicks hand the page back to the writer; a key finishes the jump. Events from before the jump
// started (the key that asked for it) are ignored.
function watchTakeover(t0) { return watchTakeoverFn(t0, (finish, e) => { if (!(finish && glideGoesOn(e))) stopGlide(finish); }); }
// the same watch with its own reaction: fn(finish, event); finish is true for a key, false for wheel / touch / click
function watchTakeoverFn(t0, fn) {
  const hand = (e) => { if (e.timeStamp >= t0) fn(false, e); };
  const key = (e) => { if (e.timeStamp >= t0) fn(true, e); };
  const opts = { capture: true, passive: true };
  for (const t of ["wheel", "touchstart", "pointerdown"]) addEventListener(t, hand, opts);
  addEventListener("keydown", key, opts);
  return () => {
    for (const t of ["wheel", "touchstart", "pointerdown"]) removeEventListener(t, hand, opts);
    removeEventListener("keydown", key, opts);
  };
}
// A move that waits for days from the server is given up when the writer goes on meanwhile (a key other than a modifier,
// a click, the wheel): the rest of his words, or a dd, then land where he is, never in the day the move would reach.
// Returns { off, stop() }. A watch given up stops watching at once (a k pressed again and again while older days are slow
// to come leaves one watch, not one for each k).
function whileWaiting() {
  const w = { off: false };
  w.stop = watchTakeoverFn(performance.now(), (key, e) => { if (!key || !["Shift", "AltGraph", "Control", "Alt", "Meta"].includes(e.key)) { w.off = true; w.stop(); } });
  return w;
}
// Keys that leave a glide running: a modifier going down (Shift or AltGr on the way to a brace), and in vim's normal
// mode another { or }, with or without a count, which turns the glide towards the next card from where the page is.
function glideGoesOn(e) {
  if (["Shift", "AltGraph", "Control", "Alt", "Meta"].includes(e.key)) return true;
  return /^[{}\d]$/.test(e.key) && document.documentElement.dataset.mode === "normal" && e.target.tagName !== "INPUT";
}
// { and }, the wheel over the dates (slide) and any jump to a day nearby always slide there: the page is never out of
// sight on the way to the next card, however tall the cards are. Only a jump to a day further off is a breath.
const NEARBY = 3;                                     // days, the same as for the dates rolling beside the page
function nearby(el) {
  const date = el.closest("section.entries")?.dataset.date, ds = sortedDates();
  // (a day past a seam is never nearby: years can lie between)
  return !date || !shownPos || (Math.abs(ds.indexOf(date) - ds.indexOf(shownPos.date)) <= NEARBY && !seamOnWay(shownPos.date, date));
}
let keyHeld = false, jumpedAt = -1e9;
addEventListener("keydown", (e) => { keyHeld = e.repeat; }, true);
addEventListener("keyup", () => { keyHeld = false; }, true);
// Gentle motion (src/motion.js, Settings → Look): off unless chosen, and then told of what the writer does
const move = motion({ entry: entryOf, current: () => focusedEntry() || (lastView && entryOf(lastView)), landing, setPref, screen: () => loadTerminal().screen, screens: showScreens,
  weave: () => { const l = loadLoom(); return { kind: l.move, sun: l.sun }; } });
// Keeps the page where place() says while its cards still change height (photos arriving, a new style), each time before
// it is painted, until the writer moves or types.
const LONE = ["Shift", "AltGraph", "Control", "Alt", "Meta"];
let letGo = () => {};
function keepPlace(place, ms) {
  letGo();
  const go = () => { const y = place(); if (y != null && Math.abs(y - scrollY) >= 1) scrollTo(0, y); };
  const seen = new ResizeObserver(go), timer = setTimeout(() => letGo(), ms);
  const off = watchTakeoverFn(performance.now(), (key, e) => { if (!LONE.includes(e.key)) letGo(); });
  letGo = () => { letGo = () => {}; seen.disconnect(); clearTimeout(timer); off(); };
  go(); seen.observe(daysEl);
}
// The spot being looked at: the cursor's if it is in sight, else what is in the middle of the window. Returns where the
// page has to be for that spot to stay at its height, however the cards are laid out by then.
function spotInView() {
  const { margins } = edges(), top = margins.top, low = innerHeight - margins.bottom, mid = (top + low) / 2;
  const views = [...allViews()], last = lastView && views.includes(lastView) ? lastView : null;
  let view = last, pos = last?.state.selection.main.head, at = last?.coordsAtPos(pos);
  if (!at || at.top < 0 || at.bottom > innerHeight) {
    const far = (v) => { const r = v.dom.getBoundingClientRect(); return Math.max(r.top - mid, mid - r.bottom, 0); };
    view = views.reduce((a, b) => (far(b) < far(a) ? b : a), views[0]);
    if (!view) return () => null;
    const r = view.dom.getBoundingClientRect();
    pos = view.posAtCoords({ x: r.left + 4, y: Math.max(r.top + 2, Math.min(mid, r.bottom - 2)) }, false);
    at = view.coordsAtPos(pos);
  }
  const y = at ? at.top : mid;
  return () => {
    if (!view.dom.isConnected) return null;
    const now = view.coordsAtPos(pos)?.top ?? view.documentTop + view.lineBlockAt(pos).top, { margins: m } = edges();
    return Math.max(0, Math.min(scrollRange(), scrollY + now - Math.max(m.top, Math.min(y, innerHeight - m.bottom - 30))));
  };
}
function jumpTo(el, where, slide = false) {
  letGo();
  const now = performance.now(), held = slide && (keyHeld || now - jumpedAt < 70), close = slide || framed() || nearby(el);
  jumpedAt = now;
  move.jumped(el, where, held);
  const day = el.closest("section.entries")?.dataset.date;
  if (day && day !== (pin?.date || dateShown)) turnSound(held);
  pinDate(el, held, framed() ? glideMs(Math.abs(landing(el, where) - scrollY)) : 0);
  if (reducedMotion()) {
    stopGlide(false);
    const to = landing(el, where);
    if (Math.abs(to - scrollY) >= 2) { scrollTo(0, to); if (!framed()) daysEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 }); }
    return;
  }
  if (close) { glideTo(el, where); return; }
  if (glide?.waiting) { glide.turn(el, where); return; }
  breatheTo(el, where);
}
const BREATH = { wait: 50, out: 110, page: 290, words: 270, near: 240, caret: 160, drift: 26, rise: 9 };
function breatheTo(el, where) {
  const way = landing(el, where) - scrollY, arriving = !!glide;
  if (Math.abs(way) < 2 && !arriving) return;
  const dir = way < 0 ? -1 : 1, near = el.closest("section.entries").contains(document.activeElement);
  let anims = [], timers = [], done = false, off = () => {};
  const run = (n, frames, o) => { const a = n.animate(frames, { easing: EASE_CSS, fill: "backwards", ...o }); anims.push(a); return a; };
  const drop = () => { for (const a of anims) a.cancel(); anims = []; };
  const end = () => { done = true; off(); timers.forEach(clearTimeout); if (glide === g) glide = null; };
  const place = () => {                              // the day's lines are measured for real once it is in view: see to it again
    const y = scrollY, by = landing(el, where) - y;
    if (Math.abs(by) < 1) return;
    scrollTo(0, y + by);
    const went = scrollY - y;
    run(daysEl, [{ transform: moveY(went) }, { transform: moveY(0) }], { duration: 160, composite: "add" });
  };
  const caretIn = (after) => { for (const l of el.querySelectorAll(".cm-cursorLayer")) run(l, [{ opacity: 0 }, { opacity: 1 }], { duration: BREATH.caret, delay: after }); };
  const watchPlace = (ms) => {
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!done) place(); }));
    timers.push(setTimeout(place, 140), setTimeout(() => { place(); }, ms - 60), setTimeout(() => { end(); drop(); }, ms));
  };
  const arrive = () => {
    g.waiting = false;
    const to = landing(el, where);
    drop();
    scrollTo(0, to);
    run(daysEl, [{ opacity: 0, transform: moveY(BREATH.drift * g.dir) }, { opacity: 1, transform: moveY(0) }], { duration: BREATH.page });
    for (const w of el.querySelectorAll(".cm-editor")) run(w, [{ opacity: 0, transform: moveY(BREATH.rise * g.dir) }, { opacity: 1, transform: moveY(0) }], { duration: BREATH.words, delay: 40 });
    for (const n of daysEl.querySelectorAll(".day, .gap")) {
      if (n === el || el.contains(n) || n.contains(el)) continue;
      const r = n.getBoundingClientRect();
      if (r.bottom > -100 && r.top < innerHeight + 100) run(n, [{ opacity: 0 }, {}], { duration: BREATH.near, delay: 110, easing: "ease-out" });
    }
    caretIn(170);
    watchPlace(420);
  };
  const g = {
    waiting: false, dir,
    // another { or } before the day has come in: it is the next one that comes
    turn(nextEl, nextWhere) {
      el = nextEl; where = nextWhere; g.dir = landing(el, where) < scrollY ? -1 : 1;
      clearTimeout(timers.pop()); timers.push(setTimeout(arrive, BREATH.wait));
    },
    stop() {
      if (done) return;
      const o = +getComputedStyle(daysEl).opacity, to = g.waiting ? landing(el, where) : null;
      end(); drop();
      if (to != null) scrollTo(0, to);
      if (o < 0.98) daysEl.animate([{ opacity: o }, { opacity: 1 }], { duration: 100 });
    },
  };
  // a hop: the page is almost there, and a fade would look like a blink
  if (!arriving && Math.abs(way) < innerHeight * (near ? 0.6 : 0.25)) {
    off = watchTakeover(performance.now());
    glide = g;
    scrollTo(0, scrollY + way);
    run(daysEl, [{ transform: moveY(way) }, { transform: moveY(0) }], { duration: 280 });
    caretIn(60);
    watchPlace(300);
    return;
  }
  echo(dir);
  if (glide) { const old = glide; glide = null; old.stop(); }
  off = watchTakeover(performance.now());
  glide = g; g.waiting = true;
  run(daysEl, [{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: "both" });
  timers.push(setTimeout(arrive, BREATH.wait));
}
// The page as it is on screen this moment, as a picture that drifts off and fades: copies of the cards in view, behind
// the footer and the fades, out of reach of the pointer, the keyboard and screen readers.
function echo(dir) {
  const box = document.createElement("div"), page = getComputedStyle(daysEl);
  box.className = "echo"; box.inert = true; box.setAttribute("aria-hidden", "true");
  for (const n of daysEl.children) {
    const r = n.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight || !r.height) continue;
    const c = n.cloneNode(true), was = [n, ...n.querySelectorAll(".day, .cm-editor")], now = [c, ...c.querySelectorAll(".day, .cm-editor")];
    was.forEach((w, i) => { const s = getComputedStyle(w); now[i].style.animation = "none"; now[i].style.opacity = s.opacity; now[i].style.transform = s.transform; now[i].style.translate = s.translate; });
    for (const x of c.querySelectorAll("[id]")) x.removeAttribute("id");
    for (const x of c.querySelectorAll("[contenteditable]")) x.removeAttribute("contenteditable");
    Object.assign(c.style, { position: "absolute", margin: 0, left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, boxSizing: "border-box" });
    c.removeAttribute("data-date");
    box.append(c);
  }
  document.querySelector(".echo")?.remove();
  document.body.prepend(box);
  box.animate([{ opacity: page.opacity, transform: moveY(0) }, { opacity: 0, transform: moveY(-14 * dir) }],
    { duration: BREATH.out, easing: "cubic-bezier(.3, 0, .8, .7)", fill: "forwards" }).finished.finally(() => box.remove());
}
let glideFrame = 0;        // when a glide last moved the page
// how long a glide takes: a little longer the further it goes (in Terminal and Almanac, where every jump glides, up to 0.9 s)
const glideMs = (dist) => 320 + Math.min(framed() ? 580 : 130, (dist / innerHeight) * 50);
function glideTo(el, where) {
  stopGlide(false);
  const from = scrollY, dist = Math.abs(landing(el, where) - from);
  if (dist < 2) return;
  const t0 = performance.now(), off = watchTakeover(t0);
  const ms = glideMs(dist);
  const top0 = el.getBoundingClientRect().top + from;
  let raf = 0;
  const g = glide = { stop(finish) { cancelAnimationFrame(raf); off(); if (finish) scrollTo(0, landing(el, where)); } };
  // a glide that turns on to the next card counts from the last frame drawn, so a held key doesn't stop and start it
  const begin = Math.max(t0 - 34, Math.min(t0, glideFrame));
  const frame = (now) => {
    glideFrame = now;
    const p = Math.max(0, Math.min(1, (now - begin) / ms));
    // older days loaded above the page push everything down: the glide moves with them
    const shift = el.getBoundingClientRect().top + scrollY - top0;
    scrollTo(0, from + shift + (landing(el, where) - from - shift) * EASE(p));
    if (p < 1) raf = requestAnimationFrame(frame);
    else { off(); if (glide === g) glide = null; }
  };
  raf = requestAnimationFrame(frame);
}

// ---------------- vim ----------------
function focusCard(date, where = "end", instant = false) {
  const c = cards.get(date);
  if (!c) return;
  if (instant) { stopGlide(false); scrollTo(0, landing(c.el, where)); }
  else jumpTo(c.el, where);
  putCursor((where === "start" ? c.entries[0] : c.entries.at(-1)).view, where);
}
function sortedDates() { return [...cards.keys()].sort(); }
function step(fromView, dir) {
  const ds = sortedDates();
  const i = ds.indexOf(cardOf(fromView)?.date);
  if (i < 0) return;            // (Notes has no days before or after it: the cursor stays there)
  const j = i + dir;
  const seam = j >= 0 && j < ds.length && seamOnWay(ds[i], ds[j]);   // days missing between: they come first
  const w = (seam || (j < 0 && dir < 0 && older)) && whileWaiting();
  if (seam) closeSeam(seam, dir > 0).then((ok) => { w.stop(); if (ok && !w.off && focusWithin(fromView)) step(fromView, dir); });
  else if (j >= 0 && j < ds.length) focusCard(ds[j], dir < 0 ? "start" : "start");
  else if (dir < 0 && older) loadOlder().then(() => { w.stop(); if (w.off || !focusWithin(fromView)) return; const d2 = sortedDates(); const k = d2.indexOf(ds[0]) - 1; if (k >= 0) focusCard(d2[k], "start"); });
}
Vim.defineAction("prevDay", (cm) => step(cm.cm6, -1));
Vim.defineAction("nextDay", (cm) => step(cm.cm6, 1));
Vim.defineAction("toToday", (cm) => { if (!keptPage.owns(cm.cm6)) focusCard(today); });    // (from Notes: it stays there)
Vim.mapCommand("[d", "action", "prevDay", {}, { context: "normal" });
Vim.mapCommand("]d", "action", "nextDay", {}, { context: "normal" });
Vim.mapCommand("]D", "action", "toToday", {}, { context: "normal" });
// { and } go to the start of the previous / next card, from anywhere in a card; 3} goes three cards on, or as far as
// there are cards. They are mapped for normal mode only: after an operator (d}, y{) and in visual mode they stay vim's
// paragraph motions, which end inside the card.
// Returns the view it went to, or null: no card that way, or older days are loading first and the move comes after.
function hopCards(view, dir, n = 1) {
  const all = sortedDates().flatMap((d) => cards.get(d).entries), i = all.findIndex((e) => e.view === view);
  if (i < 0) return null;
  const to = i + dir * n;
  const seam = seamOnWay(all[i].day.date, all[Math.min(Math.max(to, 0), all.length - 1)].day.date);
  if (seam) { hopWhenLoaded(view, n, seam, dir); return null; }        // days missing on the way: they come first
  if (to < 0 && older) { hopWhenLoaded(view, n); return null; }
  const t = all[Math.min(Math.max(to, 0), all.length - 1)];
  if (t.view === view) return null;
  jumpTo(framed() && t.day.entries.length === 1 ? t.day.el : t.el, "start", true);       // (the whole of its frame)
  toNormal(t.view);
  // (the caret is there before the focus: a table that opens the card is then entered from above, by its first cell)
  t.view.dispatch({ selection: { anchor: 0 } });
  putCursor(t.view, "start");
  toNormal(view);          // (a table's cells can be in normal mode while the text around them is not)
  return t.view;
}
// Each card has its own vim state. One left while writing would take the next { or } as text, and one left after a d
// would delete with it, so Escape is pressed there first. That Escape is no part of a macro being recorded or played,
// and doesn't write the repeats of a count (3i) left unfinished.
function toNormal(view) {
  const cm = getCM(view), v = cm?.state.vim;
  if (!v) return;
  const state = Vim.getVimGlobalState_().macroModeState, { isRecording, isPlaying } = state;
  state.isRecording = state.isPlaying = false;
  delete v.insertModeRepeat;
  Vim.handleKey(cm, "<Esc>", "mapping");
  Object.assign(state, { isRecording, isPlaying });
}
// { past the first loaded card: loads as many days as the count needs, then goes on, unless the writer has pressed
// another key, clicked or scrolled meanwhile. More presses of { while it waits add up. Resolves to the view it went
// to, or null.
let hopWait = null;        // { view, n, off (the writer moved on), done (the promise) }
// (With a seam on the way, the days missing there are loaded first, from the side the hop comes from: dir.)
function hopWhenLoaded(view, n, seam, dir) {
  if (hopWait?.view === view && !hopWait.off) { hopWait.n += n; return; }
  const w = hopWait = { view, n, off: false };
  w.done = seam ? hopOverSeam(w, seam, dir) : loadAndHop(w);
}
async function hopOverSeam(w, seam, dir) {
  const stopWatch = watchTakeoverFn(performance.now(), (key, e) => { if (!(key && glideGoesOn(e))) w.off = true; });
  const ok = await closeSeam(seam, dir > 0);
  stopWatch();
  const go = ok && hopWait === w && !w.off && focusWithin(w.view) && document.documentElement.dataset.mode === "normal";
  if (hopWait === w) hopWait = null;
  if (!go) return null;
  // (another seam further on: that wait is this one's end)
  return hopCards(w.view, dir, w.n) ?? (hopWait?.view === w.view ? hopWait.done : null);
}
async function loadAndHop(w) {
  const view = w.view;
  const above = () => sortedDates().flatMap((d) => cards.get(d).entries).findIndex((e) => e.view === view);
  const waiting = () => hopWait === w && !w.off && focusWithin(view) && document.documentElement.dataset.mode === "normal";
  const stopWatch = watchTakeoverFn(performance.now(), (key, e) => { if (!(key && glideGoesOn(e))) w.off = true; });
  // (a load that brings nothing, or the server not answering, ends it: as far as the loaded days reach)
  while (older && above() < w.n && waiting() && await loadOlder());
  stopWatch();
  const go = waiting(), k = Math.min(w.n, above());
  if (hopWait === w) hopWait = null;
  return go && k > 0 ? hopCards(view, -1, k) : null;
}
// For macros, where the last { or } went: a view, null when it didn't move (a macro ends there), or a promise of
// either while older days load.
let hopped;
Vim.defineAction("cardHop", (cm, args) => {
  hopped = keptPage.hop(cm.cm6, args.forward ? 1 : -1);
  if (hopped !== false) return;                                       // (in Notes: from list to list)
  hopped = hopCards(cm.cm6, args.forward ? 1 : -1, args.repeat);
  if (!hopped && hopWait?.view === cm.cm6) hopped = hopWait.done;
  // while a macro is recorded, its "recording @a" line sits in the card where that began, and closing it (q) would
  // take the caret back there: the caret stays in the card it has moved to
  const state = Vim.getVimGlobalState_().macroModeState, close = state.onRecordingDone;
  if (close && !close.stays) {
    state.onRecordingDone = () => { const now = focusedEntry(); close(); now?.view.focus(); };
    state.onRecordingDone.stays = true;
  }
});
Vim.mapCommand("{", "action", "cardHop", { forward: false }, { context: "normal" });
Vim.mapCommand("}", "action", "cardHop", { forward: true }, { context: "normal" });
// Vim plays a macro back in the editor it was started in. Every card is an editor of its own, so a macro with a { or
// } (or an @, which may play one that has them) is played here instead: its keys follow the caret into the next card,
// and it ends at the last one, as vim's macros do when a motion fails. Any other macro goes to vim's own player, under
// a key nobody can type (a private-use character).
const VIM_REPLAY = String.fromCharCode(0xe000);
Vim.mapCommand(`${VIM_REPLAY}<register>`, "action", "replayMacro", {});
Vim.defineAction("cardMacro", (cm, args) => {
  const state = Vim.getVimGlobalState_().macroModeState, asked = args.selectedCharacter;
  const name = asked === "@" ? state.latestRegister : asked;
  const reg = name && name !== ":" ? Vim.getRegisterController().getRegister(name) : null;
  if (!reg || !/[{}@]/.test(reg.toString())) {
    for (const k of [...String(args.repeat), VIM_REPLAY, asked]) Vim.handleKey(cm, k, "mapping");
    return;
  }
  state.latestRegister = name;
  const waits = playAcrossCards(cm, state, reg, args.repeat);
  if (hopped instanceof Promise) hopped = waits;               // for a macro that plays this one
});
Vim.mapCommand("@<register>", "action", "cardMacro", {});
// Runs straight through; only a { that has to load older days first makes it wait. Leaves in `hopped`, and resolves
// to, where it ended (undefined: in the card it began in).
async function playAcrossCards(cm, state, reg, repeat) {
  const keys = reg.keyBuffer.flatMap((s) => s.match(/<(?:[CSMA]-)*\w+>|./gi) || []), inserts = [...reg.insertModeChanges];
  let at = cm, ended = false, onTable = false;
  try {
    for (let r = 0; r < repeat && !ended; r++) {
      let nth = 0;
      state.replaySearchQueries = [...reg.searchQueries];
      for (const k of keys) {
        // in a card that opens with a table the caret goes into a cell, out of a macro's reach: only moving on works
        if (onTable && !/^[{}\d]$/.test(k)) { ended = true; break; }
        hopped = undefined;
        state.isPlaying = true;
        Vim.handleKey(at, k, "macro");
        if (hopped instanceof Promise) { state.isPlaying = false; hopped = await hopped; }
        if (hopped === null) { ended = true; break; }
        if (hopped) { at = getCM(hopped); onTable = inTable(hopped.state, 0); }
        if (at.state.vim.insertMode) typeAgain(at, state, inserts[nth++]?.changes || []);
      }
    }
  } finally { state.isPlaying = false; }
  return (hopped = ended ? null : at === cm ? undefined : at.cm6);
}
// What was written in insert mode while the macro was recorded: text, text typed over an autocompleted part, or a
// key such as Backspace. Then back to normal mode.
function typeAgain(cm, state, changes) {
  state.lastInsertModeChanges.changes = changes;
  for (const c of changes) {
    if (typeof c === "string") cm.replaceSelection(c);
    else if (Array.isArray(c)) {
      const from = cm.getCursor(), to = new from.constructor(from.line, from.ch + c[0].length - (c[1] || 0));
      cm.replaceRange(c[0], from, c[1] ? from : to);
      cm.setCursor(to);
    } else CodeMirror.lookupKey(c.keyName, "vim-insert", (run) => {
      if (typeof run === "string") CodeMirror.commands[run](cm); else run(cm);
      return true;
    });
  }
  Vim.exitInsertMode(cm);
}
// Up and down move by the line you see: the next wrapped line of this paragraph, else the first (or, going up, the
// last) screen line of the next text line. CodeMirror's own vertical move (and vim's gj) steps one line height,
// which jumps over the short paragraph-gap lines; this aims at each line itself. Returns null at the card's edge.
// Works from each line's box (its top and bottom, padding and line height), never from the glyph boxes: those are
// shorter or taller than the line depending on the font and line height, and aiming just past them can land in the
// same line again or in the line after next.
function lineBand(view, n) {
  const l = view.state.doc.line(n), bl = view.lineBlockAt(l.from);
  let el = view.domAtPos(l.from).node;
  while (el && !(el.classList && el.classList.contains("cm-line"))) el = el.parentNode;
  const cs = el ? getComputedStyle(el) : null;
  const padT = cs ? parseFloat(cs.paddingTop) || 0 : 0, padB = cs ? parseFloat(cs.paddingBottom) || 0 : 0;
  const top = view.documentTop + bl.top + padT, bottom = view.documentTop + bl.bottom - padB;
  const pitch = Math.min((cs && parseFloat(cs.lineHeight)) || view.defaultLineHeight, Math.max(bottom - top, 1));
  // a photo (a block drawn in place of its line) is one stop for the cursor, however tall it is
  return { top, bottom, pitch, rows: el ? Math.max(1, Math.round((bottom - top) / pitch)) : 1 };
}
function nextScreenPos(view, off, forward, x) {
  const doc = view.state.doc, at = view.coordsAtPos(off), line = doc.lineAt(off);
  if (!at) return null;
  const b = lineBand(view, line.number);
  const row = Math.min(b.rows - 1, Math.max(0, Math.floor(((at.top + at.bottom) / 2 - b.top) / b.pitch)));
  // the lines just outside this one's block (two Small photos side by side are one block over two lines)
  const blk = view.lineBlockAt(off), below = doc.lineAt(blk.to).number + 1, above = doc.lineAt(blk.from).number - 1;
  // A place that is no further on is passed over, never taken for the card's edge: where a paragraph wraps right before a
  // link the end of one row and the start of the next are the same place, and with the cursor scrolled far out of view
  // no row of its paragraph can be told apart.
  const dir = forward ? 1 : -1, on = (y) => { const to = view.posAtCoords({ x, y }, false); return to != null && (to - off) * dir > 0 ? to : null; };
  for (let r = row + dir; r >= 0 && r < b.rows; r += dir) {                  // a wrapped line further on in this paragraph
    const to = on(b.top + (r + 0.5) * b.pitch);
    if (to != null) return to;
  }
  const next = forward ? below : above;
  if (next < 1 || next > doc.lines) return null;
  const n = lineBand(view, next);
  return on(forward ? n.top + n.pitch / 2 : n.bottom - n.pitch / 2) ?? doc.line(next).from;
}
// The arrow keys (and Emacs C-n / C-p) use it outside vim's normal and visual modes; the column is kept while moving.
const goalX = new WeakMap();
function screenMove(forward, extend = false) {
  return (view) => {
    if (usesVim()) { const cm = getCM(view); if (!cm?.state.vim?.insertMode) return false; }
    const sel = view.state.selection.main;
    if (!extend && !sel.empty) return false;
    const at = view.coordsAtPos(sel.head);
    if (!at) return false;
    let g = goalX.get(view);
    if (!g || g.pos !== sel.head) g = { x: at.left };
    const to = nextScreenPos(view, sel.head, forward, g.x);
    if (to == null) return false;
    view.dispatch({ selection: extend ? EditorSelection.range(sel.anchor, to) : EditorSelection.cursor(to), scrollIntoView: true, userEvent: "select" });
    goalX.set(view, { x: g.x, pos: to });
    return true;
  };
}
const emacsLine = (forward) => { const run = screenMove(forward); return (view) => keysMode() === "emacs" && run(view); };
// Vim's j and k do the same, like gj / gk (a paragraph wraps over several screen lines, and plain j would skip all of
// them at once). With an operator (dj, yk) they stay whole-line moves. In Shift+V, which takes whole paragraphs, each
// goes on by one paragraph: not by its rows, and not to the blank line between two, which is drawn as their gap.
// (By the words alone: a line opened just now is passed over like any other blank one, so the same keys take the same lines.)
function nextParagraph(doc, n, dir) {
  const at = (k) => k >= 1 && k <= doc.lines, drawn = blankLines(doc, []);
  if (!at(n + dir)) return n;
  const hidden = !document.documentElement.hasAttribute("data-no-gap") && !doc.line(n + dir).text.trim() && drawn(n + dir).startsWith("cm-blank");
  return hidden && at(n + 2 * dir) ? n + 2 * dir : n + dir;
}
const screenLine = (cm, head, args, vim) => {
  const view = cm.cm6, P = head.constructor;
  const logical = (n) => new P(Math.min(Math.max(head.line + n, cm.firstLine()), cm.lastLine()), head.ch);
  if (vim.inputState && vim.inputState.operator) return logical(args.forward ? args.repeat : -args.repeat);
  if (vim.visualBlock) {               // a block is a column over whole lines, not over the rows a paragraph wraps to
    if (vim.sel.head.ch === Infinity) vim.qdGoalCh = Infinity;                 // after $: to the end of every line
    else if (vim.lastMotion !== screenLine || vim.qdGoalCh == null) vim.qdGoalCh = head.ch;
    vim.qdGoalX = null;
    return new P(logical(args.forward ? args.repeat : -args.repeat).line, vim.qdGoalCh);
  }
  if (vim.visualLine) {
    if (vim.lastMotion !== screenLine || vim.qdGoalCh == null) vim.qdGoalCh = head.ch;
    vim.qdGoalX = null;
    let n = head.line + 1;
    for (let i = 0; i < args.repeat; i++) n = nextParagraph(view.state.doc, n, args.forward ? 1 : -1);
    return new P(n - 1, vim.qdGoalCh);
  }
  let off = cm.indexFromPos(head);
  const here = view.coordsAtPos(off);
  if (!here) return logical(args.forward ? args.repeat : -args.repeat);
  if (vim.lastMotion !== screenLine || vim.qdGoalX == null) vim.qdGoalX = here.left;
  for (let i = 0; i < args.repeat; i++) {
    const to = nextScreenPos(view, off, args.forward, vim.qdGoalX);
    if (to == null) {
      // at the card's edge j and k run on into the next card, and the next day, like one long page (not while
      // selecting: a selection stays inside its card)
      if (!vim.visualMode) setTimeout(() => crossTo(view, args.forward ? 1 : -1) || (args.forward && roomBelow(view)), 0);
      break;
    }
    off = to;
  }
  return cm.posFromIndex(off);
};
Vim.defineMotion("screenLine", screenLine);
Vim.mapCommand("j", "motion", "screenLine", { forward: true, linewise: true });
Vim.mapCommand("k", "motion", "screenLine", { forward: false, linewise: true });
Vim.mapCommand("gj", "motion", "screenLine", { forward: true });      // gj / gk: the same moves, written out
Vim.mapCommand("gk", "motion", "screenLine", { forward: false });
// G lands on the very end of the card, not on the start of its last paragraph; 5G still goes to line 5
Vim.defineMotion("cardEnd", (cm, head, args) => {
  const P = head.constructor;
  if (args.repeatIsExplicit) {
    const line = Math.min(Math.max(args.repeat - 1, cm.firstLine()), cm.lastLine());
    return new P(line, (/\S/.exec(cm.getLine(line)) || { index: 0 }).index);
  }
  const last = cm.lastLine();
  return new P(last, cm.getLine(last).length);
});
Vim.mapCommand("G", "motion", "cardEnd", { linewise: true, toJumplist: true, explicitRepeat: true });

// ---------------- scrolling the page from vim ----------------
// The page scrolls, not the card: vim's own zz / zt / zb and Ctrl-d / Ctrl-u scroll inside the editor, which here
// never scrolls. These move the window instead. The visible band is the window between the top fade and the footer.
const visibleMid = () => (edges().top + innerHeight - edges().bar) / 2;
// Scrolls so the screen line at height y (window coordinates) sits at the centre, top or bottom of the visible band.
// The page ends at the last line, so it can't scroll that line up to the middle (vim scrolls into empty space past
// the end). An empty block under the days grows when a scroll needs room there, and shrinks back to nothing once it is
// out of view again, so the page never jumps and the mouse never meets it.
function pageRoom() {
  let el = document.getElementById("page-room");
  if (!el) {
    el = document.createElement("div"); el.id = "page-room"; el.setAttribute("aria-hidden", "true");
    daysEl.after(el);
    addEventListener("scroll", () => {
      if (el.offsetHeight && el.getBoundingClientRect().top > innerHeight) el.style.height = "0px";
    }, { passive: true });
  }
  return el;
}
const lineRest = (where, least) => Math.max(least, where === "top" ? edges().top + 24 : where === "bottom" ? innerHeight - edges().bar - 52 : visibleMid());
function scrollLineTo(y, where = "center", least = 0) {
  const want = lineRest(where, least);
  if (Math.abs(y - want) < 1) return;
  stopGlide(false);
  const top = scrollY + y - want, max = document.documentElement.scrollHeight - innerHeight;
  if (top > max) { const room = pageRoom(); room.style.height = `${room.offsetHeight + Math.ceil(top - max)}px`; }
  scrollTo({ top, behavior: "instant" });
}
// While writing at the end of a card, the line stays at the height picked in Settings → Text → "Writing line": the page
// moves up or down to it (down only as far as there is page above). In the middle of what is written the line only never
// sinks below that height: a small correction near the top moves nothing, and nor does a click anywhere. The way there is measured from the line itself in every frame, so a font change, a photo arriving or
// CodeMirror's own scrolling on the way can't lead it astray.
let following = null;
// A change is only writing where the cursor is: a box ticked further up moves nothing. (In a table the cell has the cursor.)
function atCaret(u) {
  if (document.activeElement?.closest?.(".cm-tbl .c")) return true;
  const { head } = u.state.selection.main;
  let here = false;
  u.changes.iterChangedRanges((_a, _b, from, to) => { here ||= from <= head && head <= to; });
  return here;
}
const writing = (view) => ["insert", "replace", "plain"].includes(document.documentElement.dataset.mode) && view.dom.isConnected && view.dom.contains(document.activeElement);
function lineGoal(view) {
  const { top, bar } = edges(), low = innerHeight - bar, room = cursorRoom(view), half = view.defaultLineHeight / 2;
  return Math.max(room.top + half, Math.min(top + (low - top) * text.line / 100, innerHeight - room.bottom - half));
}
// how far the line at height y is from where it belongs (over 0: too low)
function lineOff(view, y) {
  const left = y - lineGoal(view);
  return left > 0 ? left : view.state.sliceDoc(view.state.selection.main.head).trim() ? 0 : Math.max(left, -scrollY);
}
// moved: the cursor went somewhere and nothing was written. The page then begins to follow before the line is at the window's
// edge (Settings → Text → "Follow the cursor"): in step with it, line by line, also with a key held down, and by the
// same glide only where there is further to go
let editedAt = -1e9;                     // the last change of the words
let keyAt = -1e9;                        // the last key pressed: only what a key moves is followed, never a click
addEventListener("keydown", () => { keyAt = performance.now(); }, true);
// (counted from where the page has faded out, so as many lines can be read under the cursor as over it. The middle is the
// writing line's)
function moveOff(view, y, down) {
  const { top: t, bar, margins: m } = edges(), mid = text.follow === "centre", top = mid ? t : m.top, low = innerHeight - (mid ? bar : m.bottom);
  const room = cursorRoom(view), half = view.defaultLineHeight / 2, keep = followRoom(low - top, view.defaultLineHeight);
  let hi = Math.max(room.top, top + keep) + half, lo = Math.min(innerHeight - room.bottom, low - keep) - half;
  if (hi > lo) hi = lo = Math.max(room.top + half, Math.min((top + low) / 2, innerHeight - room.bottom - half));
  // (the page is moved up only as far as there are days above. On the way down it goes on past the end of today, as it does
  // while writing there; a cursor going up from the last lines does not ask for that)
  return y < hi ? Math.max(y - hi, -scrollY) : y > lo ? Math.min(y - lo, down ? Infinity : Math.max(0, scrollRange() - scrollY)) : 0;
}
function followMove(view, down) {
  const now = performance.now();
  if (text.follow === "edge" || now - keyAt > 150 || glide || now - jumpedAt < 250) return;      // (a jump has its own place for the page)
  followLine(view, true, down);
}
function followLine(view, moved = false, down = false) {
  if (!moved && text.line === LINE_OFF) { if (following) following.stop(); return; }
  if (following?.view === view) { following.again = true; following.moved = moved; following.down ||= down; return; }
  following?.stop();
  let raf = 0, t0 = 0, by = 0, short = 0, at = 0, seen = 0, off = () => {};
  const f = following = { view, moved, down, again: true, stop() { cancelAnimationFrame(raf); off(); if (following === f) following = null; } };
  const step = (now) => {
    const { head } = view.state.selection.main;
    if (glide || !(f.moved ? view.dom.isConnected && view.dom.contains(document.activeElement) : writing(view)) || (!f.again && head !== at)) return f.stop();     // (moved without writing: where it goes is its own)
    at = head;
    let y = caretY(view, true); const offNow = f.moved ? moveOff : lineOff, goal = y == null ? 0 : f.moved ? y - moveOff(view, y, f.down) : lineGoal(view);
    if (y == null) return f.stop();
    if (f.again) {                                   // a key since the last frame: on from here
      let left = offNow(view, y, f.down); const due = t0 ? by * (1 - Math.min(1, (now - t0) / ms)) ** 3 : 0;
      f.again = false;
      // (a line further: that at once, and what is left of a glide goes on; after a line was taken away or put in it glides)
      if (f.moved && now - editedAt > 200 && Math.abs(left - due) <= 2.5 * view.defaultLineHeight) { const was = y; holdPage(left - due); y = caretY(view, true) ?? was; left = offNow(view, y, f.down); if (Math.abs(due) < 1) return f.stop(); }
      if (Math.abs(left) < 1) return f.stop();
      short = left - (y - goal);                     // (what the page above cannot give)
      letGo();
      if (left * due < 0 || Math.abs(left) > Math.abs(due) + 1) { t0 = now - seen < 50 ? seen : now; by = left; ms = 170 + Math.min(150, Math.abs(left) / 3); }     // (from the last frame drawn, or a held key would never get it going)
      if (text.caret !== "smooth" || reducedMotion()) { holdPage(left); return f.stop(); }
    }
    const p = Math.min(1, (now - t0) / ms), want = goal - short + by * (1 - p) ** 3;
    if (by > 0 ? y > want : y < want) holdPage(Math.max(y - want, -scrollY));
    seen = now;
    if (p < 1) raf = requestAnimationFrame(step); else f.stop();
  };
  let ms = 170;
  // the wheel, a touch or a click takes the page back; keys go on writing
  off = watchTakeoverFn(performance.now(), (key) => { if (!key) f.stop(); });
  raf = requestAnimationFrame(step);
}
function caretMid(view, pos = view.state.selection.main.head) {
  const c = view.coordsAtPos(pos);
  return c ? (c.top + c.bottom) / 2 : null;
}
// The card holding height y on the page; between cards (or past the last), the next one in the direction of travel.
function viewAtY(y, dir) {
  const vs = sortedDates().flatMap((d) => cards.get(d).entries.map((e) => e.view));
  let best = null;
  for (const v of vs) {
    const r = v.contentDOM.getBoundingClientRect();
    if (y >= r.top && y <= r.bottom) return v;
    if (dir > 0 && r.top > y && !best) best = v;
    if (dir < 0 && r.bottom < y) best = v;
  }
  return best || (dir > 0 ? vs.at(-1) : vs[0]);
}
Vim.defineAction("qdScroll", (cm, args) => {
  const view = cm.cm6, y = caretMid(view);
  if (y == null || keptPage.scroll(view, args.where)) return;      // (Kept scrolls its own sheet)
  // (in a frame a day's first line keeps its date in sight, also for zt and in a low window)
  const least = framed() ? cursorRoom(view).top + view.defaultLineHeight / 2 : 0;
  scrollLineTo(y, args.where, least);
  // the days coming into view above are drawn, and measured, only now: the line stays at its place through that
  keepPlace(() => { const at = caretMid(view); return at == null ? null : Math.max(0, Math.min(scrollRange(), scrollY + at - lineRest(args.where, least))); }, 250);
});
Vim.mapCommand("zz", "action", "qdScroll", { where: "center" });
Vim.mapCommand("zt", "action", "qdScroll", { where: "top" });
Vim.mapCommand("zb", "action", "qdScroll", { where: "bottom" });
// Ctrl-d / Ctrl-u move half a window down or up (Ctrl-f / Ctrl-b a whole one), keep the column, run on through the
// cards and days like j and k, and leave the line in the middle of the window, as zz would. A visual selection and
// an operator (d Ctrl-d) stay inside their card.
const pageMove = (cm, head, args, vim) => {
  const view = cm.cm6, off = cm.indexFromPos(head), at = view.coordsAtPos(off);
  if (keptPage.owns(view)) return keptPage.page(cm, head, args);      // (Kept moves through its own sheet)
  if (!at) return head;
  const x = vim.qdGoalX != null && vim.lastMotion === pageMove ? vim.qdGoalX : at.left;
  vim.qdGoalX = x;
  const dir = args.forward ? 1 : -1;
  const amount = (innerHeight - edges().bar - edges().top) * (args.full ? 0.9 : 0.5);
  const y = (at.top + at.bottom) / 2 + dir * amount;
  const stay = vim.visualMode || (vim.inputState && vim.inputState.operator);
  const target = stay ? view : viewAtY(y, dir);
  // days not loaded yet between here and there (years can lie in a seam): they come first, and the move ends on the first
  // of them, as j and ]d do
  const seam = target !== view && seamOnWay(cardOf(view)?.date, cardOf(target)?.date);
  if (seam) {
    const w = whileWaiting(), from = dir > 0 ? seam.dataset.after : seam.dataset.before;
    closeSeam(seam, dir > 0).then((ok) => {
      w.stop();
      const ds = sortedDates(), next = ds[ds.indexOf(from) + dir];
      if (ok && !w.off && focusWithin(view) && next) focusCard(next, dir > 0 ? "start" : "end");
    });
    return head;
  }
  const r = target.contentDOM.getBoundingClientRect();
  const yy = Math.min(Math.max(y, r.top + 1), r.bottom - 1);
  const pos = target.posAtCoords({ x, y: yy }, false);
  // the page moves first, so the new line is already in the middle when the cursor lands and CodeMirror has
  // nothing left to scroll; a second look after layout corrects lines that were only estimated off screen
  scrollLineTo(yy);
  // (measured at the new position itself: the cursor may not have moved yet when the frame comes)
  const settleMid = (v) => requestAnimationFrame(() => { const cy = caretMid(v, pos); if (cy != null) scrollLineTo(cy); });
  if (target !== view) {
    if (cardOf(target) !== cardOf(view)) turnSound(keyHeld);        // into another day: its sound, as j and k have
    setTimeout(() => { target.focus(); target.dispatch({ selection: { anchor: pos } }); settleMid(target); }, 0);
    return head;
  }
  settleMid(view);
  return cm.posFromIndex(pos);
};
Vim.defineMotion("pageMove", pageMove);
Vim.mapCommand("<C-d>", "motion", "pageMove", { forward: true });
Vim.mapCommand("<C-u>", "motion", "pageMove", { forward: false });
Vim.mapCommand("<C-f>", "motion", "pageMove", { forward: true, full: true });
Vim.mapCommand("<C-b>", "motion", "pageMove", { forward: false, full: true });
vimLineKeys();           // (before the block's, which are for a block only)
vimBlockKeys();
vimLooks();              // (around the others: it sees each command whole)
vimFormatKeys();         // in visual mode Ctrl-b and Ctrl-i are bold and italic

// A kept question, a feeling or memory band, a table, a photo or a pause can't be typed after on its own line: when
// one ends the last card on the page, moving down from it opens an empty line under it to write on.
const BLOCK_END = /^(>\s*\[!|\s*\||!\[|-{3,}\s*$)/;
function roomBelow(view) {
  const doc = view.state.doc, last = doc.line(doc.lines);
  if (!BLOCK_END.test(last.text) && !feelCard(doc, doc.lines)) return false;
  view.dispatch({ changes: { from: doc.length, insert: "\n" }, selection: { anchor: doc.length + 1 }, scrollIntoView: true, userEvent: "input" });
  return true;
}

// ---------------- the selection, drawn to the full height of each screen line ----------------
// CodeMirror draws a selection as tall as the letters, so at a roomy line height a selection over wrapped lines
// shows stripes of page between its rows. Here each piece is stretched to the edges of the screen lines it covers
// (the same line boxes j and k use), so a selection reads as one block.
function rowEdges(view) {
  const edges = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos), b = lineBand(view, line.number);
      for (let k = 0; k <= b.rows; k++) edges.push({ y: b.top + k * b.pitch, half: b.pitch / 2 });
      pos = line.to + 1;
    }
  }
  return edges;
}
function snapY(edges, y) {
  let best = y, d = Infinity;
  for (const e of edges) { const dd = Math.abs(e.y - y); if (dd < d && dd < e.half) { d = dd; best = e.y; } }
  return best;
}
// (placed here so it is set once, before any card opens) vim's o and O inside a feeling keep the new line in its card;
// O on the line under a card opens a plain line, since that line was never part of it.
const plainNewline = CodeMirror.commands.newlineAndIndent;
CodeMirror.commands.newlineAndIndent = (cm) => {
  const view = cm.cm6, head = view.state.selection.main.head, line = view.state.doc.lineAt(head);
  const card = feelCard(view.state.doc, line.number), above = cm.state.vim?.lastEditActionCommand?.actionArgs?.after === false;
  if (!card || head !== line.to || (above && line.number === card.z)) return plainNewline(cm);
  view.dispatch({ changes: { from: head, insert: "\n> " }, selection: { anchor: head + 3 }, scrollIntoView: true, userEvent: "input" });
};

const fullSelection = layer({
  above: false,
  class: "cw-sel",
  markers(view) {
    const whole = linewise(view);
    const ranges = view.state.selection.ranges.filter((r) => whole || !r.empty);
    if (!ranges.length) return [];
    const box = view.scrollDOM.getBoundingClientRect(), base = box.top - view.scrollDOM.scrollTop;
    // rows meet on whole screen pixels, or a hairline of page shows between them
    const px = (y) => Math.round(y * devicePixelRatio) / devicePixelRatio;
    const mark = (left, top, width, bottom) =>
      new RectangleMarker("cm-selectionBackground", left, px(top) - base, width, Math.max(1, px(bottom) - px(top)));
    // The page's own margins are those of a plain line. (CodeMirror takes the first line drawn, which may be a feeling or a
    // list with margins of its own, and would start and end every row there.)
    const c = view.contentDOM.getBoundingClientRect(), rows = [...view.contentDOM.querySelectorAll(".cm-line")].map(getComputedStyle);
    const side = (name) => (rows.length ? Math.min(...rows.map((cs) => parseFloat(cs[name]) || 0)) : 0), pl = side("paddingLeft"), pr = side("paddingRight");
    const x0 = c.left - box.left + view.scrollDOM.scrollLeft, left = x0 + pl, right = x0 + c.width - pr;
    if (whole) {                                // V takes whole lines: one block, edge to edge, blank lines too
      const doc = view.state.doc;
      return ranges.map((r) => mark(left, lineBand(view, doc.lineAt(r.from).number).top, right - left,
        lineBand(view, doc.lineAt(r.to).number).bottom));
    }
    const theirs = rows[0] ? [x0 + (parseFloat(rows[0].paddingLeft) || 0) + Math.min(0, parseFloat(rows[0].textIndent) || 0), x0 + c.width - (parseFloat(rows[0].paddingRight) || 0)] : [left, right];
    const edges = rowEdges(view), out = [];
    for (const range of ranges) {
      for (const m of RectangleMarker.forRange(view, "cm-selectionBackground", range)) {
        const a = Math.abs(m.left - theirs[0]) < .6 ? left : m.left, z = Math.abs(m.left + m.width - theirs[1]) < .6 ? right : m.left + m.width;
        out.push(mark(a, snapY(edges, m.top + base), Math.max(m.width && z - a, 0), snapY(edges, m.top + m.height + base)));
      }
    }
    return out;
  },
  update(u, dom) {
    const whole = linewise(u.view), turned = whole !== !!dom.__whole;
    dom.__whole = whole;
    return turned || u.docChanged || u.selectionSet || u.viewportChanged || u.geometryChanged || u.focusChanged;
  },
});
function linewise(view) {
  const v = keysMode() === "vim" && getCM(view)?.state.vim;
  return !!(v && v.visualMode && v.visualLine);
}
Vim.defineEx("ai", "ai", (cm, p) => {
  // `:ai off` turns the AI off; `:ai` (or `:ai on`) opens Settings to choose a model.
  if ((p.args || [])[0] === "off") {
    postSettings({ model: "off" });
    for (const v of allViews()) v.dispatch({ effects: setWhisper.of(null) });
    toast("AI questions off");
  } else openSettings();
});
Vim.defineEx("font", "font", async (cm, p) => {
  // `:font` steps to the next font; `:font mono`, `:font atk`… pick one by the start of its name. Any other name is
  // looked for on this PC (`:font Georgia`), and `:font own` goes back to the last one found so.
  const turn = ++fontTurn, name = cleanFamily(p.argString), arg = name.toLowerCase();
  const keys = Object.keys(FONTS), all = text.own ? [...keys, "own"] : keys;
  let pick = !arg ? all[(all.indexOf(text.font) + 1) % all.length] : arg === "own" && text.own ? "own" : builtinFont(arg);
  if (!pick) {
    const found = await findFont(name);
    if (turn !== fontTurn) return;             // another font was chosen meanwhile
    if (!found) { toast(`No font "${name}". Fonts: ${keys.join(", ")}, or any on this PC`); return; }
    if (!await setOwnFont(found)) return;
    pick = "own";
  } else setText({ font: pick });
  toast(pick !== "own" ? `${FONTS[pick].name} font` : readingFont().here === false ? `${text.own} isn't on this PC now: Literata stands in` : `${text.own} font`);
});
// One of the diary's own fonts by its key, name or family, whole or the start of it; one word may also be any part of
// the key ("mono"). More words must all fit, so "Courier New" is not Courier Prime.
function builtinFont(arg) {
  const keys = Object.keys(FONTS), names = (k) => [k, k.replace(/-/g, " "), FONTS[k].name, FONTS[k].css.split(",")[0].replace(/'/g, "")].map((n) => n.toLowerCase());
  return keys.find((k) => names(k).includes(arg)) || keys.find((k) => k.startsWith(arg))
    || (arg.includes(" ") ? keys.find((k) => names(k).some((n) => n.startsWith(arg))) : keys.find((k) => k.includes(arg)));
}
// `:weight 450`, `:size 20`: the two settings people tune most, without opening Settings
Vim.defineEx("weight", "weight", (cm, p) => {
  const v = +((p.args || [])[0]);
  if (!v) { toast(`Weight ${text.weight}`); return; }
  setText({ weight: v });   // any whole number the font can draw
  toast(`Weight ${text.weight}`);
});
Vim.defineEx("size", "size", (cm, p) => {
  const v = +((p.args || [])[0]);
  if (!v) { toast(`Size ${text.size} px`); return; }
  setText({ size: Math.min(Math.max(Math.round(v * 2) / 2, 14), 30) });
  toast(`Size ${text.size} px`);
});
Vim.defineEx("write", "w", async (cm) => {
  if (keptPage.owns(cm.cm6)) return keptPage.save();     // Notes at once (a failure says so itself, and is tried again)
  const c = cardOf(cm.cm6);
  if (c) toast((await save(c.date)) ? "Saved" : "Not saved yet, trying again");
});
// `:entry` starts a new entry, a card of its own under today's last one, like "/new" or "New entry"
// (once the : line has closed and handed focus back to the card it came from)
Vim.defineEx("entry", "entry", () => setTimeout(newEntry, 0));
Vim.defineEx("quit", "q", (cm) => { cm.cm6.contentDOM.blur(); toast("Alt+C hides the diary"); });

// ---------------- cards ----------------
// `cards` holds one record per day: { date, el (the day's stack of cards), entries: [{ day, el, view, time }], … }
function entryOf(view) { for (const d of cards.values()) for (const e of d.entries) if (e.view === view) return e; return null; }
function cardOf(view) { return entryOf(view)?.day || null; }

function header(date, labels, time) {
  const h = document.createElement("h2");
  h.id = `d-${date}`;
  const t = document.createElement("time"); t.dateTime = date; t.textContent = longDate(date);
  t.dataset.short = compactDate(date);      // (shown in the Terminal and in Upland where there is no room for the whole of it)
  if (/\d{4}/.test(t.textContent)) t.dataset.far = "";      // (it has its year in it, and so asks for more room)
  h.append(t);
  if (time) { const s = document.createElement("span"); s.className = "label at"; s.textContent = time; h.append(s); }
  for (const l of labels || []) { const s = document.createElement("span"); s.className = "label"; s.textContent = l; h.append(s); }
  if (date === today) { const s = document.createElement("span"); s.className = "now label"; s.textContent = "today"; h.append(s); }
  if (almanac()) dressDate(h);
  if (loom()) dressDay(h);
  dressSign(h);        // what stands by the date (Settings → Look → By the date)
  return h;
}

// In Terminal a click in the room at the foot of a day's frame, or on the empty glass under today, starts writing at the
// end of that day. (In Almanac the same, under a day's last words.)
document.addEventListener("mousedown", (e) => {
  const day = framed() && (e.target.classList?.contains("entries") ? cards.get(e.target.dataset.date) : [daysEl, document.body, document.documentElement].includes(e.target) && cards.get(today));
  const last = day && day.entries.at(-1);
  if (!last || e.button !== 0 || daysEl.hidden || e.clientY < last.el.getBoundingClientRect().bottom) return;
  e.preventDefault(); putCursor(last.view, "end");
});

// A day: its cards in a stack under one date. Most days are one card; the writer adds more when they want.
// (version: that of the file the text was read from, "" when it has none)
function makeCard(date, text, labels, version = "") {
  const el = document.createElement("section");
  el.className = "entries";
  el.dataset.date = date;
  el.setAttribute("aria-labelledby", `d-${date}`);
  const day = { date, el, entries: [], timer: null, lastAsked: null };
  cards.set(date, day);
  day.saver = daySaver(day);
  splitDay(text).forEach((p, i) => addEntry(day, p.text, p.time, i === 0 ? labels : null));
  // What a window that closed could not write is put back (the saver's copy put aside): the day is made again with it
  const was = dayText(day), doc = day.saver.open(was.trim() ? was : "", version);
  if (doc !== was && (doc.trim() || was.trim())) {
    for (const e of day.entries.splice(0)) { e.view.destroy(); e.el.remove(); }
    splitDay(doc).forEach((p, i) => addEntry(day, p.text, p.time, i === 0 ? labels : null));
  }
  day.saver.begin();
  showWritten(day);
  if (date === today) addNewEntryLink(day);
  return el;
}
// Under today's last card: a quiet text link, like the diary's other links. It shows once the day has words.
function addNewEntryLink(day) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "new-entry"; b.textContent = "New entry";
  b.title = "A new card for today (or type /new)";
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = () => newEntry();
  day.el.append(b); day.link = b;
  showNewEntryLink(day);
}
function showNewEntryLink(day) {
  if (day.link) day.link.hidden = !day.entries.at(-1).view.state.doc.toString().trim();
}
// Arrow keys run on from one card of a day into the next, as if they were one page.
function crossEntry(dir) {
  return (view) => {
    const e = entryOf(view), sel = view.state.selection.main;
    if (!e || !sel.empty) return false;
    const edge = dir > 0 ? view.state.doc.length : 0;
    const a = view.coordsAtPos(sel.head), b = view.coordsAtPos(edge);
    if (!a || !b || Math.abs(a.top - b.top) > 2) return false;   // not on the card's first or last line yet
    // vim's insert mode carries over to the next card (each card has its own vim state)
    return crossTo(view, dir, !!getCM(view)?.state.vim?.insertMode) || (dir > 0 && roomBelow(view));
  };
}
// Moves on from a card's edge into the next card of the day, else into the next (or previous) day, loading older
// days when the first loaded one is passed. The page follows the cursor line by line, no glide.
function crossTo(view, dir, insert = false) {
  const e = entryOf(view);
  if (!e) return false;
  const go = (t) => {
    if (t.day !== e.day) { turnSound(keyHeld); move.crossed(t, e, keyHeld); }    // into another day: its sound, as { and } have, and its gesture at the date
    putCursor(t.view, dir > 0 ? "start" : "end", insert);
    t.view.dispatch({ effects: EditorView.scrollIntoView(t.view.state.selection.main.head, { y: "nearest", yMargin: 90 }) });
    followMove(t.view, dir > 0);
    return true;
  };
  const next = e.day.entries[e.day.entries.indexOf(e) + dir];
  if (next) return go(next);
  const ds = sortedDates(), j = ds.indexOf(e.day.date) + dir;
  const seam = j >= 0 && j < ds.length && seamOnWay(e.day.date, ds[j]);      // days missing between: they come first
  // (a key pressed meanwhile was written or moved where he is: the move is given up, and a j that goes on waits anew)
  if (seam) { const w = whileWaiting(); closeSeam(seam, dir > 0).then((ok) => { w.stop(); if (ok && !w.off && focusWithin(view)) crossTo(view, dir, insert); }); return true; }
  if (j >= 0 && j < ds.length) { const d = cards.get(ds[j]); return go(dir > 0 ? d.entries[0] : d.entries.at(-1)); }
  // (only once older days came: a load that brought none, or failed, ends it)
  if (j < 0 && older) { const w = whileWaiting(); loadOlder().then((more) => { w.stop(); if (more && !w.off && focusWithin(view)) crossTo(view, dir, insert); }); return true; }
  return false;
}
// tables (tables.js) move on into the next card, show their key mode in the footer and use the toast
// (]D in a table in Notes stays in Notes, as it does from Notes' text; crossTo and hopCards find no day there. Up from one at the top
// of a list is the list's name)
tableHost({ keysMode, setMode, showMode, crossTo: (view, dir, insert) => crossTo(view, dir, insert) || (dir < 0 && keptPage.toName(view)), toast, hopCards: hopFromTable, gliding: () => !!glide, toToday: (view) => { if (!keptPage.owns(view)) focusCard(today); } });
// The cells take their keys before vim sees them, so a { or } pressed there is added to a macro being recorded here.
function hopFromTable(view, dir, n) {
  const state = Vim.getVimGlobalState_().macroModeState;
  if (state.isRecording) Vim.getRegisterController().getRegister(state.latestRegister).pushText(`${n > 1 ? n : ""}${dir > 0 ? "}" : "{"}`);
  if (keptPage.hop(view, dir) === false) hopCards(view, dir, n);
}
function addEntry(day, text, time, labels) {
  const { date } = day, first = !day.entries.length;
  const el = document.createElement("article");
  el.className = "day" + (date === today ? " today" : "") + (first ? "" : " later");
  if (first) el.append(header(date, labels, time));
  else {
    const t = document.createElement("time"); t.className = "entry-time"; t.textContent = time;
    t.setAttribute("aria-label", `Entry at ${time}`); el.append(t);
  }
  // A click on the card's empty space (below the text) starts writing at the end.
  el.addEventListener("mousedown", (ev) => {
    if (ev.target.closest(".cm-editor")) return;
    ev.preventDefault(); putCursor(card.view, "end");
  });
  const card = { day, el, time }, { doc, styles } = openMd(text);
  const view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc,
      extensions: [
        styles, styling,
        blockKeys,
        slashKeys,
        formatKeys,
        blockExtensions(),
        markTyped,
        Prec.highest(keymap.of([
          { key: "Ctrl-y", run: keepQuestion },
          { key: "Ctrl-e", run: dismiss },
          { key: "Ctrl-?", run: askNow },
          // lists continue on Enter; Tab / Shift+Tab nest them; Backspace after a marker undoes it
          { key: "Enter", run: listEnter },
          { key: "Tab", run: (v) => shiftItems(v, 1) },
          { key: "Shift-Tab", run: (v) => shiftItems(v, -1) },
          { key: "Backspace", run: listBackspace },
          // Backspace in an empty later card takes the card away and goes back to the one above
          { key: "Backspace", run: (v) => !v.state.doc.length && removeEntry(card, true) },
          { key: "ArrowDown", run: crossEntry(1) },
          { key: "ArrowUp", run: crossEntry(-1) },
          { key: "ArrowDown", run: screenMove(true) },
          { key: "ArrowUp", run: screenMove(false) },
          { key: "Shift-ArrowDown", run: screenMove(true, true) },
          { key: "Shift-ArrowUp", run: screenMove(false, true) },
          { key: "Ctrl-n", run: (v) => keysMode() === "emacs" && crossEntry(1)(v) },
          { key: "Ctrl-p", run: (v) => keysMode() === "emacs" && crossEntry(-1)(v) },
          { key: "Ctrl-n", run: emacsLine(true) },
          { key: "Ctrl-p", run: emacsLine(false) },
        ])),
        vimKeys.of(keyExt()),
        // CodeMirror draws the selection and the writing cursor itself: vim's visual mode (v, V, Ctrl-v) needs this
        // to show what is selected, and the cursor gets the diary's colour in both themes.
        drawSelection({ cursorBlinkRate: 1100 }),
        fullSelection,      // the selection itself, drawn line-tall (CodeMirror's own selection layer is hidden in CSS)
        undoSteps(),
        baseKeys.of(baseKeymap()),
        EditorView.lineWrapping,
        // moving the cursor keeps its line clear of the top fade and of the footer
        EditorView.scrollMargins.of(cursorRoom),
        EditorView.editorAttributes.of(({ state }) => (noLetter(state) ? { class: "cw-no-letter" } : null)),
        EditorView.theme({
          "&": { backgroundColor: "transparent", fontSize: "var(--size)" },
          // the page scrolls, never the card: callout bands reach past the text column on purpose, and an editor that
          // scrolled sideways for them would also stop growing, hiding new lines under a scrollbar
          ".cm-scroller": { fontFamily: "var(--text)", lineHeight: "var(--lh)", overflow: "visible" },
          "&.cm-focused": { outline: "none" },
          ".cm-cursor, .cm-dropCursor": { borderLeft: "2.5px solid var(--accent)", marginLeft: "-1px" },
        }),
        whisperField, whisperBubble,
        tables,
        listCursor,
        openedLines,
        preview,
        adaptiveFont,
        smoothCursor,
        keepsLength,
        slashMenu,
        placeholder(date === today && first ? "Start anywhere." : ""),
        EditorView.contentAttributes.of({ "aria-label": `Entry for ${longDate(date)}${time ? ` at ${time}` : ""}` }),
        EditorView.updateListener.of((u) => {
          move.edited(u, card);
          if (u.docChanged) editedAt = performance.now();
          if (u.focusChanged) {
            if (u.view.hasFocus) {
              showMode(u.view); lastView = u.view;
              if (date === today) {      // someone new on an empty day: a first question
                if (!u.view.state.doc.length) day.openedEmpty = true;
                setTimeout(offerEmptyStarter, EMPTY_STARTER_MS);
              }
            }
            if (!u.view.hasFocus) stoppedWriting(day);
            editingLabel();
            // a new card left without words goes away again once the writer moves on inside the diary
            // (not when the window is just hidden: they may come back to it)
            if (!u.view.hasFocus) setTimeout(() => {
              // (Settings or the timeline opened from the card keeps it: focus comes back to it when they close)
              if (document.hasFocus() && !dlg.open && !timeline.isOpen() && !view.hasFocus && view.dom.isConnected && !view.state.doc.toString().trim()) removeEntry(card);
            }, 0);
          }
          if (u.selectionSet && !u.docChanged && !u.transactions.some((t) => t.isUserEvent("select.pointer"))) followMove(u.view, u.state.selection.main.head > u.startState.selection.main.head);
          if (!changed(u)) return;
          if (!wasTyped(u)) return;       // (another window's words: showDay, and the saver knows)
          if (atCaret(u)) followLine(u.view);
          keySound();
          showNewEntryLink(day); wrote(day);
          day.saver.touch();
          clearTimeout(day.timer);
          day.timer = setTimeout(() => maybeAsk(date), PAUSE_MS);
          clearTimeout(day.careTimer);
          day.careTimer = setTimeout(() => checkCare(date), CARE_MS);
          if (date === today) status();
        }),
      ],
    }),
  });
  card.view = view;
  watchVim(view);
  day.entries.push(card);
  // in the stack, before today's "New entry" link
  day.el.insertBefore(el, day.link || null);
  day.el.classList.toggle("several", day.entries.length > 1);
  return card;
}

function gapEl(after, before, spanLabels) {
  const text = gapText(after, before);
  const labels = Object.entries(spanLabels || {}).filter(([d]) => d > after && d < before);
  if (!text && !labels.length) return null;
  const p = document.createElement("p"); p.className = "gap";
  p.textContent = text;
  for (const [d, ls] of labels) {
    const s = document.createElement("span"); s.className = "label";
    s.textContent = `${compactDate(d)} · ${ls.join(", ")}`; p.append(s);
  }
  p.dataset.marks = labels.map(([d]) => d).join(",");
  return p;
}

function renderBatch(days, spanLabels, todayLabels, prepend) {
  Object.assign(labelsSeen, spanLabels);
  const frag = document.createDocumentFragment();
  let prev = null;
  const list = [...days];
  const nextAfter = prepend ? firstDate : null;
  if (!prepend && !list.find((d) => d.date === today)) list.push({ date: today, text: "", labels: todayLabels });
  for (const d of list) {
    if (prev) { const g = gapEl(prev, d.date, spanLabels); if (g) frag.append(g); }
    frag.append(makeCard(d.date, d.text, d.labels, d.version));
    prev = d.date;
  }
  if (prepend && prev && nextAfter) { const g = gapEl(prev, nextAfter, spanLabels); if (g) frag.append(g); }
  if (list.length) firstDate = list[0].date;
  if (prepend) {
    // what was on screen stays exactly where it was: measured on the first old day itself, not on the page height
    // (which also changes with the top label, and which the browser's own scroll anchoring may already have fixed)
    const anchor = $("#top").nextSibling;
    const was = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect().top : null;
    const before = document.documentElement.scrollHeight;
    daysEl.insertBefore(frag, anchor);
    if (was != null && anchor.isConnected) window.scrollBy(0, anchor.getBoundingClientRect().top - was);
    else window.scrollBy(0, document.documentElement.scrollHeight - before);
  } else daysEl.append(frag);
}

// Older days above the first loaded one. Every caller shares the load under way; it resolves to whether days came (false
// when none did, or the server did not answer), so a move waiting for them goes on only after real progress.
function loadOlder() {
  if (!older || !firstDate) return Promise.resolve(false);
  return (loadingOlder ||= (async () => {
    const was = firstDate;
    try {
      const r = await (await fetch(`/api/days?before=${firstDate}&limit=10`)).json();
      // (a jump far back may have put older days at the top meanwhile: those load their own)
      if (firstDate !== was) return false;
      older = r.older; daysEl.dataset.weekBefore = r.weekBefore || 0;
      if (r.days.length) renderBatch(r.days, r.spanLabels, [], true);
      return firstDate !== was;
    } catch { return false; } finally { loadingOlder = null; }
  })());
}

// ---------------- days far back: stretches and seams ----------------
// The page holds the days in stretches. At first there is one (the last days, with older ones loaded above as the
// page is read upwards); a jump to a day far back loads a few days around it as a stretch of their own, with a seam
// between it and the next stretch (an empty .gap.seam: written days lie there that are not loaded yet). A seam that
// comes near the window is closed from the side it is reached from: from above, the days after the upper stretch go
// in over it; from below, the days before the lower stretch go in under it and the page moves by as much, so what is on
// screen stays where it is. When two stretches meet, the seam gives way to the usual gap between two days. Loaded days
// are never taken out again, so nothing typed in one can be lost.
const labelsSeen = {};             // the labels from dates.txt for every day the server has covered
const seams = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting && !seamsHeld) closeSeam(e.target); }, { rootMargin: "400px 0px" });
// While the page is on its way to a day far back, the seams it passes are left alone (they would load the days it is
// leaving); once it is at rest they are looked at afresh, and the ones near the window close.
let seamsHeld = false;
function holdSeams() { seamsHeld = true; }
function freeSeams() {
  const free = () => {
    if (glide) return requestAnimationFrame(free);
    seamsHeld = false;
    for (const s of daysEl.querySelectorAll(".seam")) { seams.unobserve(s); seams.observe(s); }
  };
  requestAnimationFrame(free);
}
function seamEl(after, before) {
  const p = document.createElement("p");
  p.className = "gap seam"; p.setAttribute("aria-hidden", "true"); p.dataset.after = after; p.dataset.before = before;
  seams.observe(p);
  return p;
}
// The seam between two loaded days that follow each other on the page, if there is one
function seamBetween(a, b) {
  const s = cards.get(a)?.el.nextElementSibling;
  return s?.classList.contains("seam") && s.dataset.before === b ? s : null;
}
// The first seam on the way from one loaded day to another, either way, or null
function seamOnWay(from, to) {
  const ds = sortedDates(), i = ds.indexOf(from), j = ds.indexOf(to), dir = Math.sign(j - i);
  if (i < 0 || j < 0) return null;
  for (let k = i; k !== j; k += dir) { const s = dir > 0 ? seamBetween(ds[k], ds[k + 1]) : seamBetween(ds[k - 1], ds[k]); if (s) return s; }
  return null;
}
// The loaded days just before and after a date (null where there is none)
function aroundLoaded(date) {
  let lo = null, hi = null;
  for (const d of sortedDates()) { if (d < date) lo = d; else if (d > date) { hi = d; break; } }
  return [lo, hi];
}
// Puts a run of written days from the server (r.days, with r.prev and r.next, the written days just before and after
// them) into the page between the loaded days lo and hi, which follow each other (lo is null at the top): a gap goes
// between two days that follow each other in the diary, a seam where days are still missing. `keep` is the element that
// stays where it is on screen.
function putDays(r, lo, hi, keep) {
  Object.assign(labelsSeen, r.spanLabels);
  const inside = (d) => (!lo || d > lo) && (!hi || d < hi);
  const days = r.days.filter((d) => inside(d.date) && !cards.has(d.date)), under = r.days.filter((d) => lo && d.date <= lo), over = r.days.filter((d) => hi && d.date >= hi);
  // the written day just before the first that goes in, and just after the last
  const prev = under.length ? under.at(-1).date : r.prev, next = over.length ? over[0].date : r.next;
  const joinAbove = !!lo && (prev == null || prev <= lo), joinBelow = !!hi && (next == null || next >= hi);
  const loEl = lo ? cards.get(lo).el : $("#top"), hiEl = hi ? cards.get(hi).el : null;
  const root = document.documentElement, y0 = keep?.isConnected ? keep.getBoundingClientRect().top : null;
  root.style.overflowAnchor = "none";          // (the page is held below, by hand: the browser's own anchoring would add to it)
  for (let n = loEl.nextSibling; n && n !== hiEl;) { const x = n.nextSibling; if (n.classList?.contains("gap")) { seams.unobserve(n); n.remove(); } n = x; }
  const frag = document.createDocumentFragment(), link = (a, b, join) => { const g = join ? gapEl(a, b, labelsSeen) : seamEl(a, b); if (g) frag.append(g); };
  let at = lo;
  for (const d of days) { if (at) link(at, d.date, at !== lo || joinAbove); frag.append(makeCard(d.date, d.text, d.labels, d.version)); at = d.date; }
  if (at && hi) link(at, hi, days.length ? joinBelow : joinAbove && joinBelow);
  // Upland's birds count the days written in each week: a stretch below a seam starts with the count the server gave
  if (days.length && !lo) {
    firstDate = days[0].date; older = prev != null;
    if (hiEl && !joinBelow) hiEl.dataset.weekBefore = daysEl.dataset.weekBefore || 0;
    daysEl.dataset.weekBefore = r.weekBefore || 0;
  } else if (days.length && !joinAbove) cards.get(days[0].date).el.dataset.weekBefore = r.weekBefore || 0;
  if (hiEl && (days.length ? joinBelow : joinAbove && joinBelow)) delete hiEl.dataset.weekBefore;
  daysEl.insertBefore(frag, loEl.nextSibling);
  if (y0 != null && keep.isConnected) {
    const dy = keep.getBoundingClientRect().top - y0;
    // (Loom's cloth follows days put in at the very top by itself, as it does older days)
    if (Math.abs(dy) >= 0.5) { scrollBy({ top: dy, behavior: "instant" }); if (lo) clothPushed(dy); }
  }
  requestAnimationFrame(() => requestAnimationFrame(() => { root.style.overflowAnchor = ""; }));
}
// Closes a seam from one side: from above (the days after the stretch over it) or from below (the days before the stretch
// under it); by itself, from the side the window is on. Resolves to true when days went in.
function closeSeam(seam, fromAbove) {
  if (seam.loading) return seam.loading;
  if (!seam.isConnected) return Promise.resolve(false);
  const a = seam.dataset.after, b = seam.dataset.before;
  if (fromAbove == null) fromAbove = seam.getBoundingClientRect().top > innerHeight / 2;
  return (seam.loading = (async () => {
    let r;
    try { r = await (await fetch(fromAbove ? `/api/days?after=${a}&before=${b}&limit=10` : `/api/days?before=${b}&limit=10`)).json(); }
    catch { seam.loading = null; return false; }
    if (!seam.isConnected || !cards.has(a) || !cards.has(b)) return true;    // (another load reached it first)
    putDays(r, a, b, cards.get(fromAbove ? a : b).el);
    return true;
  })());
}
// The day's card, loading it first when it isn't on the page: the days around it come as a stretch of their own,
// however far back it is, and nothing between is loaded. Resolves to the card, or null when the diary has no such day.
async function reach(date) {
  if (cards.has(date)) return cards.get(date);
  let [lo, hi] = aroundLoaded(date);
  if (!hi || (lo ? !seamBetween(lo, hi) : !older)) return null;     // between two days that follow each other: nothing
  const r = await (await fetch(`/api/days?around=${date}${lo ? `&after=${lo}` : ""}&before=${hi}&limit=9`)).json();
  if (!cards.has(date) && r.days.some((d) => d.date === date)) {
    [lo, hi] = aroundLoaded(date);         // (older days or a seam may have loaded meanwhile)
    putDays(r, lo, hi, cardInView());
  }
  return cards.get(date) || null;
}
// The card in the middle of the window, which stays where it is while days go in elsewhere
function cardInView() {
  const mid = innerHeight / 2;
  let best = null, far = Infinity;
  for (const c of cards.values()) { const r = c.el.getBoundingClientRect(), d = Math.max(r.top - mid, mid - r.bottom, 0); if (d < far) { far = d; best = c.el; } }
  return best;
}

async function openDay(date) {
  holdSeams();
  const w = whileWaiting();
  const c = await reach(date).catch(() => null);
  w.stop();
  if (!c) { freeSeams(); toast(`${longDate(date)} is not in the diary`); return; }
  if (w.off) { freeSeams(); return; }         // he went back to writing while the day came: it stays loaded, he stays
  focusCard(date, "start");
  freeSeams();
  // the days around it are still taking their heights (their lines, photos) and seams nearby filling: it stays where it
  // landed, once the jump is over, until the writer moves on
  keepPlace(() => (glide || !c.el.isConnected ? null : landing(c.el, "start")), 5000);
}
// Opens a day with the cursor on one of its lines (from the tag page), the line in the middle of the window.
async function openDayAt(date, lineText) {
  holdSeams();
  const w = whileWaiting();
  await reach(date).catch(() => null);
  w.stop();
  freeSeams();          // (from the next frame, where the page is by then)
  const c = cards.get(date);
  if (!c) { toast(`${longDate(date)} is not in the diary`); return; }
  if (w.off) return;
  for (const e of c.entries) {
    const doc = e.view.state.doc;
    for (let n = 1; n <= doc.lines; n++) {
      if (mdLine(e.view.state, n) !== lineText) continue;
      if (date !== dateShown) turnSound();
      move.jumped(c.el, null);
      stopGlide(false);
      e.view.focus();
      e.view.dispatch({ selection: { anchor: doc.line(n).from }, effects: EditorView.scrollIntoView(doc.line(n).from, { y: "center" }) });
      settle(c.el);
      return;
    }
  }
  focusCard(date, "start");
}
// What the blocks (photos, quotes, links, tags; src/blocks.js) need from the page.
Object.assign(blocksHost, {
  hasCode,
  dateOf: (view) => cardOf(view)?.date || null,
  today: () => today || localToday(),
  remeasure: () => { for (const v of allViews()) v.requestMeasure(); rebuildRailSoon(); },
  toast, shownText, longDate, usesVim, keysMode, openDayAt, daysEl,
});

// ---------------- bar ----------------
let modeTimer;
let whereText = "";        // "editing Fri 18 Dec" while a past day has focus
function setMode(mode, sub) {
  const m = (mode || "normal").toLowerCase();
  document.documentElement.dataset.mode = m;  // CSS shows the mode (accent dot in insert, placeholder hint)
  // no vim: no mode to show. V and Ctrl+V say VISUAL LINE and VISUAL BLOCK, as vim's own line does, short enough to end
  // before "Notes" beside it (static/kept.css)
  $("#mode").textContent = m === "plain" ? "" : (sub ? `${m} ${{ linewise: "line", blockwise: "block" }[sub] || sub}` : m).toUpperCase();
}
function showMode(view) {
  if (!usesVim()) return setMode("plain");
  const v = getCM(view)?.state?.vim; setMode(v?.insertMode ? "insert" : v?.visualMode ? "visual" : "normal");
}
function editingLabel() {
  const c = focusedEntry()?.day;
  whereText = c && c.date !== today ? `editing ${compactDate(c.date)}` : "";
  if (!modeTimerActive) $("#toast").textContent = whereText;
}
// The diary's one way of counting words: the footer's, and a day's by its date (By the date, src/written.js)
function countWords(text) {
  return (text.split("\n").map(shownText).join("\n").match(/[\p{L}\p{N}']+/gu) || []).length;
}
const wordsOf = (day) => (day ? countWords(day.entries.map((e) => e.view.state.doc.toString()).join("\n")) : 0);
writtenHost({ day: (date) => cards.get(date), words: wordsOf, count: countWords, text: dayText, show: dressSign });
// A line as the reader sees it: without the markup the page hides (callout and list markers, a memory's date,
// heading hashes, bold and code marks), so word counts and the Settings sample only hold the writer's own words.
function shownText(line) {
  let t = line;
  const m = CALLOUT.exec(t);
  if (m) { t = t.slice(m[0].length); if (m[1].toLowerCase() === "memory") t = t.replace(/\d{4}-\d{2}-\d{2}/, ""); }
  if (/^-{3,}\s*$/.test(t) || ENTRY.test(t)) return "";
  t = t.replace(TASK, "").replace(LIST, "").replace(/^#{1,3}\s+/, "").replace(NOTE, "");
  t = hideSigns(t);
  return showSigns(unmarked(t, linkSpans(t)).replace(/\*\*|__|~~|`/g, "").replace(/(^|[^\w*])[*_](?=\S)|(?<=\S)[*_](?![\w*])/g, "$1"));
}
// the AI's state has its own ember in the footer; the status names it only when there is no ember to show
const wordsToday = () => `${wordsSaid(wordsOf(cards.get(today)))} today`;
// ("questions off" is a button: a click opens Settings where they are turned on)
const aiWord = Object.assign(document.createElement("button"), { type: "button", className: "ai-word" });
aiWord.onmousedown = (e) => e.preventDefault();      // keep the writer's cursor where it was
aiWord.onclick = () => openSettings("ai");
function status(msg) {
  $("#status").classList.toggle("count", !msg || msg === "saving…");      // (only the word count: it gives way in a small window)
  const says = msg || wordsToday(), word = !msg && $("#ai-chip").hidden && ai !== undefined ? aiState().chip : "";
  if ($("#status").textContent === (word ? `${says} · ${word}` : says)) return;      // (put in again, the button would lose a press or the focus)
  aiWord.textContent = word;
  $("#status").replaceChildren(word ? `${says} · ` : says, ...(word ? [aiWord] : []));
}
let modeTimerActive = false;
// (act: { label, run }, something to do about it, a button after the words; they stay a little longer then)
function toast(msg, act) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("now"); clearTimeout(modeTimer); modeTimerActive = true;
  if (act) {
    const b = document.createElement("button"); b.type = "button"; b.tabIndex = -1; b.textContent = act.label;
    b.onmousedown = (e) => e.preventDefault(); b.onclick = () => act.run(); t.append(" ", b);
  }
  modeTimer = setTimeout(() => { modeTimerActive = false; t.classList.remove("now"); t.textContent = whereText; }, act ? 8000 : 2500);
}

// ---------------- a new day while the window stays open ----------------
async function checkDay() {
  const now = localToday();
  if (!today || now <= today) return;
  const old = cards.get(today);
  // the new day may have words already (written in another window, or put back): its card starts with them. (The day
  // after it is asked for as the edge, so the page's date, not the server's, says which day is today.)
  let labels = [], text = "", version = "";
  const next = new Date(Date.parse(now + "T12:00Z") + 864e5).toISOString().slice(0, 10);
  try {
    const a = await fetch(`/api/days?before=${next}&limit=1`);
    if (!a.ok) return;
    const r = await a.json(), last = r.days?.at(-1);
    labels = r.todayLabels || [];
    if (last?.date === now) { text = last.text; version = last.version; labels = last.labels || labels; }
  } catch { return; }       // (not known yet whether it has words: asked again on the next focus, or within a minute)
  if (localToday() !== now || cards.has(now)) return;
  const prev = today;
  today = now;
  if (old) {
    for (const e of old.entries) e.el.classList.remove("today");
    old.el.querySelector("h2 .now")?.remove(); old.link?.remove(); old.link = null; save(prev);
  }
  const g = gapEl(prev, today, {}); if (g) daysEl.append(g);
  daysEl.append(makeCard(today, text, labels, version));
  // Someone writing past midnight keeps their place (the footer then says "editing Sun 20 Dec"), in whichever day it is
  // (a table's cell too) and in Notes, and Notes open over the days keeps it; otherwise the new day takes focus.
  const wasWriting = daysEl.contains(document.activeElement) || keptPage.focused || (keptPage.open && !keptPage.beside);
  status(); editingLabel(); buildRail();
  if (!wasWriting) focusCard(today);
}
addEventListener("focus", checkDay);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkDay(); });

// ---------------- settings ----------------
const dlg = $("#settings");
let ai;                   // last /api/settings answer (undefined until the first one, null when there is none)
let pollTimer = null;
const gb = (n) => `${(+n).toFixed(n < 10 ? 1 : 0)} GB`;

async function loadSettings() {
  try { ai = await (await fetch("/api/settings")).json(); } catch { ai = null; }
  settings.ai = !!ai && (ai.external || (ai.selected && ai.selected !== "off"));
  status();
  if (dlg.open) renderSettings();
  else {
    renderChip();
    if (ai?.download?.state === "running") setTimeout(loadSettings, 3000);  // keep the footer's % moving
  }
  return ai;
}
async function postSettings(body, path = "/api/settings") {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) { toast(data.error || "could not change that"); return; }
  ai = data; settings.ai = ai.selected && ai.selected !== "off"; status(); renderSettings();
  return data;
  if (!dlg.open && ai.download?.state === "running") setTimeout(loadSettings, 3000);
}
// ---- the quiet AI: a row of candles. Flame height = how thoughtful a model's questions are (set by hand in the
// catalog from model size and public tests). Picking a candle only looks at it; nothing downloads or switches until
// the button under the row says so.
let looking = null;              // the model id the writer is looking at (null = the one in use)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function candle(h, state) {      // h 0..1, state lit | off | toobig
  const H = 6 + h * 22, base = 40, cx = 20, w = 2.6 + H * 0.17;
  const flame = (k) => { const t = base - H * k, ww = w * k, b = base + k;
    return `M${cx},${t} C${cx + ww * 1.15},${base - H * k * 0.5} ${cx + ww},${b} ${cx},${b} C${cx - ww},${b} ${cx - ww * 1.15},${base - H * k * 0.5} ${cx},${t}Z`; };
  const body = state === "toobig"
    ? `<rect x="13.5" y="44" width="13" height="18" rx="2.5" fill="none" stroke="var(--tick)" stroke-width="1.2" stroke-dasharray="2.5 2.5"/>`
    : `<rect x="13.5" y="44" width="13" height="18" rx="2.5" fill="var(--wax)"/><path d="M13.5 47.5h13" stroke="var(--wax-edge)" stroke-width="1"/>`;
  const wick = `<path d="M20 44v-3.5" stroke="${state === "lit" ? "#5a4636" : "var(--tick)"}" stroke-width="1.4" stroke-linecap="round"/>`;
  let top = "";
  if (state === "lit") {
    const id = `g${Math.round(h * 100)}`;
    top = `<defs><radialGradient id="${id}"><stop offset="0" stop-color="#F6D2A8" stop-opacity="${(0.22 + h * 0.3).toFixed(2)}"/><stop offset="1" stop-color="#D3925F" stop-opacity="0"/></radialGradient></defs>
      <circle class="glow" cx="20" cy="${base - H * 0.45}" r="${8 + H * 0.75}" fill="url(#${id})"/>
      <g class="flame"><path d="${flame(1)}" fill="#D3925F"/><path d="${flame(0.55)}" fill="#F6D2A8"/></g>`;
  } else if (state === "toobig") {
    top = `<path d="${flame(1)}" fill="none" stroke="var(--tick)" stroke-width="1.1" stroke-dasharray="2 2"/>`;
  } else {
    top = `<path d="M20 39c-2-3 2-5 0-8s2-5 0-8" fill="none" stroke="var(--tick)" stroke-width="1.1" stroke-linecap="round" opacity=".7"/>`;
  }
  return `<svg class="candle" width="40" height="64" viewBox="0 0 40 64" aria-hidden="true">${top}${wick}${body}</svg>`;
}
const modelById = (id) => ai?.models?.find((m) => m.id === id);
const inUse = () => (ai?.selected && ai.selected !== "off" ? ai.selected : "off");
const downloading = () => ai?.download?.state === "running";
const pctDone = () => { const d = ai?.download; return d && d.total ? Math.round((d.done / d.total) * 100) : 0; };
// What the AI is doing right now, for the Settings card and the footer's ember.
function aiState() {
  if (!ai) return { cls: "off", chip: "questions unavailable", say: "The diary server is not answering. Writing still works; questions are off." };
  if (ai.external) return { cls: "", chip: "questions on", say: `Using an external model server (${esc(ai.model)}).` };
  const m = modelById(ai.selected), e = ai.engine || {};
  if (!m) return { cls: "off", chip: "questions off", say: "<b>Off</b> · no questions. The diary stays a plain diary." };
  if (downloading()) return { cls: "sleep", chip: `downloading ${pctDone()}%`, say: `<b>Downloading</b> · ${esc(m.label)}, ${pctDone()}% so far.` };
  if (ai.download?.state === "error") return { cls: "sleep", chip: "download failed", say: `<b>The download stopped</b> · ${esc(m.label)} is not on this PC yet.` };
  if (!m.installed) return { cls: "sleep", chip: "asleep", say: `<b>Not downloaded</b> · ${esc(m.label)} is picked but not on this PC.` };
  const idle = ai.idle_minutes ?? 30;
  if (e.running && e.warm) return { cls: "", chip: "awake", btn: ["Put to sleep now", "/api/ai/sleep"],
    say: `<b>Awake</b> · ${esc(m.label)} is loaded${idle ? ` · sleeps after ${idle >= 60 ? "1 hour" : `${idle} min`} without a question` : " · stays awake until you put it to sleep"}.` };
  if (e.running) return { cls: "", chip: "waking", say: `<b>Waking up</b> · ${esc(m.label)} is loading.` };
  if (e.held) return { cls: "sleep", chip: "asleep", btn: ["Wake now", "/api/ai/wake"],
    say: `<b>Asleep</b> · put to sleep by hand. It wakes when you open the diary again.` };
  return { cls: "sleep", chip: "asleep", btn: ["Wake now", "/api/ai/wake"], say: `<b>Asleep</b> · it wakes when you write.` };
}
function fillAwake(box, st) {
  const html = `<span class="ember-dot ${st.cls}"></span><span class="say">${st.say}</span>`;
  const key = html + (st.btn ? st.btn[0] : "");
  if (box.dataset.key === key) return;      // patch only when something changed: no flicker on the 1 s poll
  box.dataset.key = key; box.innerHTML = html;
  if (st.btn) {
    const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = st.btn[0];
    b.onclick = () => postSettings({}, st.btn[1]); box.append(b);
  }
}
const CK = '<svg class="ck" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 6.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function renderStrip() {
  const box = $("#strip");
  const models = [...ai.models].sort((a, b) => b.depth - a.depth);
  const cur = inUse(), look = looking ?? cur;
  const key = JSON.stringify([cur, look, models.map((m) => [m.id, m.installed, m.fits, m.recommended])]);
  if (box.dataset.key === key) return;
  const focused = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  box.dataset.key = key; box.textContent = "";
  const row = document.createElement("div"); row.className = "row";
  for (const m of [...models, { id: "off", label: "Off", depth: 0 }]) {
    const b = document.createElement("button"); b.type = "button"; b.className = "c" + (m.fits === false ? " big" : "") + (m.id === look && look !== cur ? " looking" : "");
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(m.id === cur)); b.dataset.key = `m-${m.id}`;
    const state = m.id === "off" ? "off" : m.fits === false ? "toobig" : "lit";
    const small = m.id === cur ? "In use" : m.id === "off" ? "No questions" : m.fits === false ? "Too big here"
      : m.recommended ? "<span class=rec>Best here</span>" : m.installed ? "On this PC" : gb(m.size_gb);
    b.innerHTML = `${candle(m.depth, state)}<b>${esc(m.label)}</b><small>${small}</small>`;
    b.setAttribute("aria-label", `${m.label}${m.id === cur ? ", in use" : ""}`);
    b.onclick = () => { looking = m.id === cur ? null : m.id; renderStrip(); renderPick(true); };
    row.append(b);
  }
  const axis = document.createElement("div"); axis.className = "axis";
  axis.innerHTML = "<span>\u2190 Deeper questions</span><span>Lighter, smaller \u2192</span>";
  box.append(row, axis);
  rovingRadios(row);
  if (focused) box.querySelector(`[data-key="${focused}"]`)?.focus();
}
function renderPick(animate) {
  const box = $("#pick");
  const cur = inUse(), id = looking ?? cur, m = modelById(id), curM = modelById(cur);
  const d = ai.download, running = downloading();
  const key = JSON.stringify([id, cur, running, d?.state, m?.installed, m?.secs]);
  if (box.dataset.key === key) {                // only the progress moves: glide the bar, keep everything else
    const i = box.querySelector(".bar i"); if (i && running) { i.classList.toggle("waiting", !pctDone()); i.style.width = pctDone() ? `${pctDone()}%` : ""; }
    const t = box.querySelector(".prog .pct"); if (t) t.textContent = `${pctDone()}% of ${gb((d.total || 0) / 1e9)}`;
    return;
  }
  box.dataset.key = key;
  if (animate) { box.classList.remove("enter"); void box.offsetWidth; box.classList.add("enter"); }
  if (id === "off" || !m) {
    box.innerHTML = `<div class="top"><span class="t">Off</span><span class="meta">${cur === "off" ? "<b>In use</b>" : ""}</span></div>
      <p class="ln">No questions. The diary stays a plain diary, and no model uses this PC's memory.</p>`;
    if (cur !== "off") addActs(box, "Questions stop until you light a candle again.", "Turn questions off", () => postSettings({ model: "off" }));
    return;
  }
  const speed = m.secs ? ` · about ${m.secs < 10 ? m.secs : Math.round(m.secs)} s per question here` : "";
  const where = id === cur ? "<b>In use</b>" : m.installed ? "On this PC" : m.fits ? `${gb(m.size_gb)} download` : "Too big for this PC";
  box.innerHTML = `<div class="top"><span class="t">${esc(m.label)}${m.recommended ? '<span class="badge">Best for this PC</span>' : ""}</span>
    <span class="meta">${esc(m.name)} · ${where}${speed}</span></div><p class="ln">${esc(m.fits ? m.line : m.reason)}</p>`;
  if (running && id === cur) {
    const p = document.createElement("div"); p.className = "prog";
    p.innerHTML = `<div class="bar"><i class="${pctDone() ? "" : "waiting"}"></i></div><div class="row"><span class="pct">${pctDone()}% of ${gb((d.total || 0) / 1e9)}</span></div>`;
    const c = document.createElement("button"); c.type = "button"; c.className = "link"; c.textContent = "Cancel download";
    c.onclick = () => postSettings({}, "/api/download/cancel");
    p.querySelector(".row").append(c); box.append(p);
    requestAnimationFrame(() => requestAnimationFrame(() => { const i = p.querySelector(".bar i"); if (pctDone()) i.style.width = `${pctDone()}%`; }));
    return;
  }
  if (id === cur) {
    if (d?.state === "error") addActs(box, "The download stopped before it finished.", "Try again", () => postSettings({ model: id }));
    return;
  }
  if (!m.fits) return;
  if (running) { addActs(box, "A download is running. Cancel it first.", null); return; }
  const keep = curM ? `${esc(curM.label)} stays on while it downloads.` : "";
  if (m.installed) {
    addActs(box, "Already on this PC.", "Use it", () => { looking = null; postSettings({ model: id }); });
    const del = document.createElement("button"); del.type = "button"; del.className = "link"; del.textContent = "Remove the download";
    del.onclick = () => postSettings({ id }, "/api/models/delete");
    box.querySelector(".acts").prepend(del);
  } else addActs(box, keep, `Download ${gb(m.size_gb)} and use it`, () => { looking = null; postSettings({ model: id }); });
}
function addActs(box, say, label, run) {
  const a = document.createElement("div"); a.className = "acts";
  const s = document.createElement("span"); s.className = "say"; s.innerHTML = say; a.append(s);
  if (label) {
    const c = document.createElement("button"); c.type = "button"; c.className = "btn"; c.textContent = "Cancel";
    c.onclick = () => { looking = null; renderStrip(); renderPick(true); $("#strip [aria-checked=true]")?.focus(); };
    const g = document.createElement("button"); g.type = "button"; g.className = "btn go"; g.textContent = label; g.onclick = run;
    a.append(c, g);
  }
  box.append(a);
}
// Arrow keys move between the choices of a group; only one of them is a Tab stop (WAI-ARIA radio group).
// Arrows only move focus here: picking a model can start a large download, so that needs Enter or Space.
function rovingRadios(group) {
  const radios = [...group.querySelectorAll('[role="radio"]:not(:disabled)')];
  const current = radios.find((r) => r.getAttribute("aria-checked") === "true") || radios[0];
  for (const r of radios) r.tabIndex = r === current ? 0 : -1;
  group.onkeydown = (e) => {
    const i = radios.indexOf(document.activeElement);
    if (i < 0) return;
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = radios[(i + step + radios.length) % radios.length];
    for (const r of radios) r.tabIndex = r === next ? 0 : -1;
    next.focus();
  };
}
function renderSettings() {
  renderLook();
  renderChip();
  const st = aiState();
  fillAwake($("#awake"), st);
  const managed = !!ai && !ai.external;
  $("#strip").hidden = $("#pick").hidden = $("#idle-section").hidden = !managed;
  if (!managed) return;
  $("#idle-section").hidden = inUse() === "off";      // nothing to put to sleep while the AI is off
  if (looking && !modelById(looking) && looking !== "off") looking = null;
  if (looking === inUse()) looking = null;
  renderStrip();
  renderPick(false);
  segRadios($("#idle"), [[10, "10 min"], [30, "30 min"], [60, "1 hour"], [0, "Never"]], ai.idle_minutes ?? 30, "i",
    (v) => postSettings({ idle_minutes: v }));
}
// ---- the footer's ember: lit while a model is loaded; a click opens a small card to put it to sleep or wake it ----
const chip = $("#ai-chip"), chipCard = $("#ai-card");
function renderChip() {
  const managed = !!ai && !ai.external && inUse() !== "off";
  chip.hidden = !managed;
  if (!managed) { chipCard.hidden = true; return; }
  const st = aiState();
  chip.className = `ember ${st.cls}`;
  $("#ai-chip-text").textContent = st.chip;
  chip.setAttribute("aria-label", `The quiet AI: ${st.chip}`);
  if (!chipCard.hidden) fillChipCard(st);
}
function fillChipCard(st) {
  const key = st.say + (st.btn?.[0] || "");
  if (chipCard.dataset.key === key) return;
  chipCard.dataset.key = key;
  chipCard.innerHTML = `<div>${st.say}</div>`;
  const acts = document.createElement("div"); acts.className = "acts";
  const s = document.createElement("button"); s.type = "button"; s.className = "link"; s.textContent = "Settings";
  s.onclick = () => { closeChip(); openSettings("ai"); };
  acts.append(s);
  if (st.btn) {
    const b = document.createElement("button"); b.type = "button"; b.className = "btn go"; b.textContent = st.btn[0];
    b.onclick = async () => { await postSettings({}, st.btn[1]); toast(st.btn[1].endsWith("sleep") ? "The AI is asleep. Its memory is free." : "Waking the AI…"); closeChip(); };
    acts.append(b);
  }
  chipCard.append(acts);
}
function closeChip() { chipCard.hidden = true; chip.setAttribute("aria-expanded", "false"); }
chip.onmousedown = (e) => e.preventDefault();      // keep the writer's cursor where it was
chip.onclick = () => {
  if (!chipCard.hidden) return closeChip();
  chipCard.dataset.key = ""; fillChipCard(aiState()); chipCard.hidden = false; chip.setAttribute("aria-expanded", "true");
};
document.addEventListener("mousedown", (e) => { if (!chipCard.hidden && !e.target.closest("#ai-card, #ai-chip")) closeChip(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !chipCard.hidden) closeChip(); });
setInterval(() => { if (!dlg.open && !document.hidden) loadSettings(); }, 15000);   // keep the ember honest
// ---------------- Settings → Look: the style, and light or dark (src/look.js keeps and applies them) ----------------
const THEMES = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];
applyLook();
// a change of look cross-fades the whole window instead of snapping
function switchLook(key, v) {
  setPref(key, v);
  const go = () => { if (showLook() && (terminal() || almanac())) play("open"); };
  // (one asked for while the last one is starting takes its place: that is no error)
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(go).ready.catch(() => {});
  else go();
}
// Shows the look that is stored, whoever chose it. True when the style changed: the page is laid out anew then, and what
// was in view stays in view. So it does when only the view did and the new one is a mountain (data-walls): the words end
// higher there, and a page that stood at its end has to go on to its new end.
function showLook() {
  const root = document.documentElement.dataset, was = root.style, walls = root.walls, end = scrollY >= scrollRange() - 2;
  let spot = spotInView();
  applyLook(); renderLook(); move.update(); first?.dress();
  const rises = root.walls && !walls;
  if (rises && end) spot = scrollRange;
  if (root.style === was) { if (rises) keepPlace(spot, 1200); return false; }
  renderKeys(); gapLabel(); stopGlide(false); pin = null;
  for (const view of allViews()) view.requestMeasure();
  keepPlace(spot, 1200);
  buildRail(); requestAnimationFrame(buildRail);
  return true;
}
// chosen in another window of the diary: it changes here too
addEventListener("storage", (e) => { if (["diary.style", "diary.theme", "diary.terminal", "diary.almanac", "diary.upland", "diary.loom", "diary.typing", "diary.bydate", MOTION_KEY].includes(e.key)) showLook(); });
addEventListener("storage", (e) => { if (e.key === MARKS_KEY) applyMarks(); });
const LINES = "<i style=width:70%></i><i style=width:90%></i><i style=width:55%></i>";
const PREVIEW = { auto: `<span class=lp>${LINES}</span><span class=dp>${LINES}</span>`, light: `<span class=lp>${LINES}</span>`, dark: `<span class=dp>${LINES}</span>` };
// The styles' small pictures: a page of cards, and the set in the colours of its glow (.set-pv, static/terminal.css)
const ruled = (rows, y, gap) => rows.map((w, i) => `<rect x="20" y="${y + i * gap}" width="${w}" height="2.4" rx="1.2"/>`).join("");
const STYLES = [
  ["modern", "Modern", `<svg class="mod-pv" viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice"><rect class="a" width="120" height="80"/><g class="b"><rect x="12" y="-14" width="86" height="30" rx="7"/><rect x="12" y="24" width="86" height="70" rx="7"/></g>
    <g class="c">${ruled([48], 7, 0)}${ruled([24], 33, 0)}${ruled([58, 52, 60, 34], 44, 8.5)}</g><circle class="d" cx="109" cy="41" r="2"/></svg>`],
  ["terminal", "Terminal", `<svg class="set-pv" data-style="terminal" viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice"><rect width="120" height="80" fill="var(--bz1)"/>
    <path d="M16 9Q60 6 104 9Q110 9.500 110.500 15Q113 38 110.500 60Q110 66 104 66.500Q60 69 16 66.500Q10 66 9.500 60Q7 38 9.500 15Q10 9.500 16 9Z" fill="var(--desk)" stroke="#0A0906" stroke-width="1.200"/>
    <g fill="var(--ink0)">${ruled([30], 17, 0)}${ruled([62, 52, 58, 40], 26, 8)}<rect x="64" y="47.500" width="5" height="7"/></g><path d="M54 18.200H100" stroke="var(--ink0)" stroke-width="1" opacity=".5"/><circle cx="104" cy="74" r="1.600" fill="var(--bzlamp)"/></svg>`],
  ["almanac", "Almanac", ALMANAC_TILE],
  ["upland", "Upland", UPLAND_TILE],
  ["loom", "Loom", LOOM_TILE],
];
function lookTiles(box, items, cur, pick) {
  if (!box.children.length) {        // built once, then patched in place: the tiles never rebuild under the pointer
    for (const [v, label, pic] of items) {
      const b = document.createElement("button"); b.type = "button"; b.dataset.key = `t-${v}`;
      b.innerHTML = `<span class="pv" aria-hidden="true">${pic}</span><b>${label}</b>${CK}`;
      b.setAttribute("role", "radio");
      b.onclick = () => pick(v);
      box.append(b);
    }
  }
  for (const b of box.children) b.setAttribute("aria-checked", String(b.dataset.key === `t-${cur}`));
  rovingRadios(box);
}
function renderLook() {
  // Only the look that is on takes room. Scrolled down, the pane stays long enough for what is in sight to stay in sight.
  const panes = $(".panes"), pane = $("#pane-look"), top = panes.scrollTop;
  pane.style.minHeight = top ? `${Math.min(pane.offsetHeight, Math.ceil(top + panes.clientHeight - pane.offsetTop))}px` : "";
  lookTiles($("#style"), STYLES, styleChoice(), (v) => {
    if (v === styleChoice()) return;
    stopHearing(); switchLook("diary.style", v);
  });
  lookTiles($("#theme"), THEMES.map(([v, label]) => [v, label, PREVIEW[v]]), themeChoice(), (v) => switchLook("diary.theme", v));
  const t = loadTerminal(), box = $("#tube-box");
  const plates = almanac(), a = loadAlmanac(), tone = document.documentElement.dataset.tone;
  for (const el of [$("#style .set-pv"), $("#set-picture")]) Object.assign(el.dataset, { glow: t.glow, tone });
  for (const el of [$("#style .alm-pv"), $("#alm-picture")]) Object.assign(el.dataset, { tone, night: a.night });
  // a style's own rows keep their place while Modern is on, so choosing a style never moves the pane. The Almanac's edge
  // stands where the Terminal's glow does.
  box.classList.toggle("away", !framed() || loom()); box.inert = !framed() || loom();
  const hills = uplandRows(tone), tubes = !plates && !hills;
  box.setAttribute("aria-label", STYLES.find(([v]) => v === (framed() ? styleChoice() : "terminal"))[1]);
  $("#glow").hidden = $("#glow-title").hidden = !tubes; $("#edge").hidden = $("#edge-title").hidden = !plates;
  $("#night-box").hidden = $("#night-title").hidden = !plates;
  $("#night-why").classList.toggle("away", tone === "dark");
  segRadios($("#edge"), EDGES, a.edge, "e", (v) => switchLook("diary.almanac", JSON.stringify({ ...loadAlmanac(), edge: v })));
  segRadios($("#night"), NIGHTS, a.night, "n", (v) => switchLook("diary.almanac", JSON.stringify({ ...loadAlmanac(), night: v })));
  const pic = $("#alm-picture");                // the larger picture stands under everything else
  pic.hidden = !plates; $("#upl-picture").hidden = !hills;
  const days = [-1, 0].map((n) => { const d = parse(localToday()); d.setUTCDate(d.getUTCDate() + n); return [d.getUTCDate(), WEEKDAYS[d.getUTCDay()].slice(0, 3)]; }), plain = !framed(), set = tubes && !plain && !loom();
  $("#mod-picture").hidden = !plain; $("#set-picture").hidden = !set;
  if (plain) modernPicture($("#mod-picture"), longDate(localToday()), days);        // (over the rows it has no use for)
  if (set) terminalPicture($("#set-picture"), longDate(localToday()), days);
  if (hills) uplandPicture($("#upl-picture"), loadUpland().view, [longDate(localToday()), ...days]);
  if (plates) almanacPicture(pic, a.edge, tone, `${WEEKDAYS[parse(localToday()).getUTCDay()]}, ${shortDate(localToday())}`);
  segRadios($("#glow"), GLOWS, t.glow, "g", (v) => switchLook("diary.terminal", JSON.stringify({ ...loadTerminal(), glow: v })));
  renderSound();
  renderLoom(tone);
  renderByDate(segChecks, (v) => switchLook("diary.bydate", v));        // (its row, and its signs in the larger picture)
  move.show();
}
// The Loom's dye and its picture lie where the other styles' rows are.
function renderLoom(tone) {
  const { dye } = loadLoom(), box = $("#loom-box"), pic = $("#loom-picture"), on = loom();
  for (const el of [$("#style .lm-pv"), pic]) Object.assign(el.dataset, { tone, dye });
  segRadios($("#dye"), DYES, dye, "d", (v) => switchLook("diary.loom", JSON.stringify({ ...loadLoom(), dye: v })));
  box.hidden = !on;
  if (on) loomPicture(pic, localToday(), `${WEEKDAYS[parse(localToday()).getUTCDay()]}, ${shortDate(localToday())}`);
}
// Upland's own rows, where the Almanac's stand. True while Upland is on.
function uplandRows(tone) {
  const u = loadUpland(), on = upland();
  for (const el of [$("#style .upl-pv"), $("#upl-picture")]) Object.assign(el.dataset, { tone, dusk: u.night });
  for (const id of ["view", "view-title", "dusk-box", "dusk-title"]) $(`#${id}`).hidden = !on;
  $("#dusk-why").classList.toggle("away", tone === "dark");
  segRadios($("#view"), VIEWS, u.view, "v", (v) => switchLook("diary.upland", JSON.stringify({ ...loadUpland(), view: v })));
  segRadios($("#dusk"), DUSKS, u.night, "k", (v) => switchLook("diary.upland", JSON.stringify({ ...loadUpland(), night: v })));
  return on;
}
// Settings → Sound: typing, the same switch and loudness in every style, and in each what it is typed with; and the room, which
// is the style's: the set's fan in Terminal, the rain in Loom while it falls. The row keeps its room where there is none.
function slide(vol, v) { vol.value = Math.round(v * 100); vol.style.setProperty("--f", String(v)); vol.setAttribute("aria-valuetext", `${vol.value} %`); }
function renderSound() {
  const y = loadTyping(), t = loadTerminal(), l = loadLoom(), name = STYLES.find(([v]) => v === styleChoice())[1], rains = l.move === "rain" && localStorage.getItem(MOTION_KEY) === "on";
  segRadios($("#kit"), KITS.map(([v, label, what]) => [v, label, "", what]), y.kit, "s", (v) => { setTyping({ on: true, kits: { ...loadTyping().kits, [styleChoice()]: v } }); hear(); });
  $("#sound-on").setAttribute("aria-checked", String(y.on)); slide($("#volume"), y.vol); $("#typing-box").classList.toggle("quiet", !y.on);
  $("#kit-why").textContent = `This is for ${name}. Every look keeps its own.`;
  const room = terminal() ? ["Fan", t.room, t.roomVol, "The quiet fan of the set."] : loom() ? ["Rain", l.on, l.vol, reducedMotion() ? "Your system asks for less motion, so it does not rain." : rains ? "The rain on the window." : "Heard while it rains: Look, Gentle motion, Rain."] : ["None", false, .5, `${name} has no sound of its own.`];
  $("#room-name").textContent = room[0]; $("#room-why").textContent = room[3];
  $("#room-on").setAttribute("aria-checked", String(room[1])); slide($("#room-volume"), room[2]);
  $("#room-box").classList.toggle("quiet", !room[1]); $("#room-box").classList.toggle("none", !terminal() && !loom());
}
function setTyping(patch) { const { on, vol, kits } = loadTyping(); setPref("diary.typing", JSON.stringify({ on, vol, kits, ...patch })); applyLook(); renderSound(); }
function setTerminal(patch) { setPref("diary.terminal", JSON.stringify({ ...loadTerminal(), ...patch })); applyLook(); renderLook(); }
// The Terminal's kinds of screen (src/motion-screen.js), beside the Gentle motion switch, and the kind on the small picture.
// calm: the system asks for less motion, so there is nothing to choose; runs: it is on the page now; away: another window
// is in use, and it holds still. Picking one turns gentle motion on.
function showScreens({ calm, runs, away }) {
  showWeaves(calm);
  const box = $("#screen"), { screen } = loadTerminal(), on = localStorage.getItem(MOTION_KEY) === "on";
  screenPicture($("#set-picture"), dlg.open && runs && terminal() ? screen : "", document.documentElement.dataset.tone, away);
  box.hidden = !terminal() || calm;
  if (box.hidden || !dlg.open) return;
  segRadios(box, SCREENS, on ? screen : "", "c", (v) => { setPref("diary.terminal", JSON.stringify({ ...loadTerminal(), screen: v })); setPref(MOTION_KEY, "on"); move.update(); });
  if (on) $("#motion-why").textContent = SCREEN_WHY[screen];
}
// What moves in Loom (src/motion-loom.js), beside the switch, and in a row of its own what goes with it: for the light
// whether it follows the time of day. (The others have nothing to choose: the row keeps its room.)
function showWeaves(calm) {
  const box = $("#weave"), l = loadLoom(), on = localStorage.getItem(MOTION_KEY) === "on" && !calm;
  box.hidden = !loom() || calm;
  if (!loom() || !dlg.open) return;
  segRadios(box, WEAVES, on ? l.move : "", "w", (v) => { setPref(MOTION_KEY, "on"); setLoom({ move: v }); });
  if (on) $("#motion-why").textContent = WEAVE_WHY[l.move];
  for (const el of [$("#weave-title"), $("#sun-row")]) el.classList.toggle("away", !on || l.move !== "light");
  $("#sun-on").setAttribute("aria-checked", String(l.sun));
}
function setLoom(patch) { setPref("diary.loom", JSON.stringify({ ...loadLoom(), ...patch })); applyLook(); move.update(); renderLook(); }
$("#sun-on").onclick = () => setLoom({ sun: !loadLoom().sun });
$("#sound-on").onclick = () => { const on = !loadTyping().on; if (!on) stopHearing(); setTyping({ on }); };
$("#volume").oninput = (e) => setTyping({ vol: e.target.value / 100 });
$("#room-on").onclick = () => (terminal() ? setTerminal({ room: !loadTerminal().room }) : setLoom({ on: !loadLoom().on }));
$("#room-volume").oninput = (e) => (terminal() ? setTerminal({ roomVol: e.target.value / 100 }) : setLoom({ vol: e.target.value / 100 }));
$("#hear").onclick = () => { setTyping({ on: true }); hear(); };
// A few words typed, Enter, and a jump to another day. A new run takes the place of one still playing.
let hearing = [], hearTurn = 0;
function stopHearing() { hearTurn++; hearing.forEach(clearTimeout); hearing = []; }
async function hear() {
  stopHearing();
  const turn = hearTurn;
  await setSound({});
  if (turn !== hearTurn) return;
  let end = 0;
  for (const [t, name, held, code] of phrase()) { hearing.push(setTimeout(play, t, name, { code }), setTimeout(lift, t + held, code)); end = t; }
  hearing.push(setTimeout(play, end + 700, "turn"));
}

// ---------------- the sound of typing (src/sound.js) ----------------
// Written text is heard once a key has changed a day, a table's cell or a caption (whose field has no modes). The keys
// that only move or command are heard on a keyboard, not from a pen, at MOVING of that: the arrows, and with vim every key of its
// normal and visual mode, Esc and its command line. (src/sound.js stays silent with sound off.)
// With Ctrl or Alt only what deletes is heard, as Backspace is: Ctrl+W and Ctrl+U, Ctrl or Alt with Backspace or Delete.
let struck = null;
const MOVING = .5;
// a key that writes nothing: its name among the sounds, or null for what is not heard (Shift alone, the app's own shortcuts)
function moving(e, command) {
  const keys = keysMode(), at = e.target;
  if (loadTyping().kit === "pen" || !at.closest?.(".cm-content, .cm-panels")) return null;
  if (command) return e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (keys === "emacs" ? /^[npfbae]$/ : keys === "vim" && document.documentElement.dataset.mode !== "insert" ? /^[dufbey]$/ : /^Arrow|^(Home|End)$/).test(e.key) ? "key" : null;
  if (/^(Arrow|Home$|End$|Page)/.test(e.key)) return "key";
  if (keys !== "vim") return null;
  if (e.key === "Escape") return "key";
  return { Enter: "enter", Backspace: "back", Delete: "back", " ": "space" }[e.key] || (e.key.length === 1 ? "key" : null);
}
const DELETES = (e) => /^(Backspace|Delete)$/.test(e.key) || (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && /^[wu]$/i.test(e.key));
document.addEventListener("keydown", (e) => {
  if (struck?.gain) { if (e.repeat && e.code === struck.code) return; keySound(); }     // (one still to be heard: a busy page got both at once)
  struck = null;
  const command = (e.ctrlKey || e.altKey || e.metaKey) && !e.getModifierState("AltGraph");
  const writes = e.target.closest?.(".cw-cap-input") || ["insert", "plain", "replace"].includes(document.documentElement.dataset.mode);
  const deletes = command && DELETES(e), panel = e.target.closest?.(".cm-panels");
  if (e.target.closest?.("#settings")) return;
  if ((command && !deletes) || !writes || panel || /^(Arrow|Home$|End$|Page|Escape$)/.test(e.key)) {
    const name = moving(e, command);
    if (!name) return;
    // after the key has done its work, and what vim leaves for the moment after it (j over a card's edge): going into
    // another day has a sound of its own, and then this one is not heard
    const mine = struck = { name, soft: e.repeat, code: e.code, gain: MOVING };
    setTimeout(() => setTimeout(() => { if (struck === mine) keySound(); }));
    return;
  }
  const name = deletes ? "back" : { Enter: "enter", Backspace: "back", Delete: "back", " ": "space" }[e.key] || (e.key.length === 1 || e.key === "Dead" || e.key === "Process" ? "key" : null);
  if (name) struck = { name, soft: e.repeat, code: e.code };
}, true);
function keySound() {
  const s = struck;
  struck = null;
  if (s) { play(s.name, s); if (s.up) lift(s.code); }
}
document.addEventListener("input", keySound, true);
document.addEventListener("keyup", (e) => { if (struck?.gain && struck.code === e.code) struck.up = true; else lift(e.code); }, true);       // and the key coming up again
let turnedAt = -1e9;
function turnSound(held) {
  const now = performance.now();
  if (struck?.gain) struck = null;
  if (now - turnedAt < 90) return;       // a held { or }
  turnedAt = now; play("turn", { gain: held ? 0.5 : 1 });
}
// ---------------- Settings → Text ----------------
// The sample shows your own latest words (or a stand-in on an empty day), in the text settings as they change.
function renderSample() {
  const s = $("#sample"); s.textContent = "";
  // (with marks never shown, a link is its words here too)
  const said = (t) => (cleanMarks() ? linkSpans(t).reduceRight((r, l) => r.slice(0, l.from) + l.label + r.slice(l.to), t) : t);
  const c = cards.get(today);
  const paras = (c ? dayText(c) : "").split(/\n\s*\n/)
    // only running prose: no callouts, headings, lists or tasks, and no bold or code marks
    .map((p) => p.split("\n").filter((l) => plainLine(l) && !ENTRY.test(l)).map((l) => shownText(said(l))).join(" ").trim())
    .filter((p) => p.length > 30);
  const words = paras.length ? paras.slice(-2) : [
    "The rain stopped around six and the street went quiet. I sat by the window longer than I meant to.",
    "Tomorrow I want to call Ana before work, before the day fills up.",
  ];
  const cap = document.createElement("span"); cap.className = "cap"; cap.textContent = "Your words";
  const d = document.createElement("p"); d.className = "d"; d.textContent = longDate(today || localToday());
  s.append(cap, d);
  for (const w of words) { const p = document.createElement("p"); p.textContent = w.length > 240 ? `${w.slice(0, 240)}…` : w; s.append(p); }
}
// A group of choices. Built once, then patched in place (only aria-checked changes), so nothing jumps or re-lays out
// under the pointer. items: [value, label, class, description, font]
function segRadios(box, items, current, key, onPick) {
  const sig = items.map((i) => i[0] + i[1]).join("|");
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig; box.textContent = "";
    const tiles = box.classList.contains("tiles");
    for (const [v, label, cls, desc, font] of items) {
      const b = document.createElement("button"); b.type = "button"; b.dataset.key = `${key}-${v}`;
      if (cls) b.className = cls;
      if (font) b.style.fontFamily = font;           // set before it is shown: no swap a moment after opening
      if (desc) { const t = document.createElement("b"); t.textContent = label; const s = document.createElement("span"); s.className = "d"; s.textContent = desc; b.append(t, s); }
      else b.append(label);
      if (tiles) b.insertAdjacentHTML("beforeend", CK);
      b.setAttribute("role", "radio");
      b.onclick = () => { onPick(v); renderText(); };
      box.append(b);
    }
  }
  for (const b of box.children) b.setAttribute("aria-checked", String(b.dataset.key === `${key}-${current}`));
  rovingRadios(box);
}
// The same row where several may be on at once: each button is turned on or off by itself
function segChecks(box, items, on, key, onFlip) {
  const sig = items.map((i) => i.join()).join("|");
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig; box.textContent = "";
    for (const [v, label] of items) {
      const b = document.createElement("button"); b.type = "button"; b.dataset.key = `${key}-${v}`; b.append(label);
      b.setAttribute("role", "checkbox");
      b.onclick = () => { onFlip(v); renderText(); };
      box.append(b);
    }
  }
  for (const b of box.children) b.setAttribute("aria-checked", String(on.some((v) => b.dataset.key === `${key}-${v}`)));
}
function renderText() {
  const f = readingFont();
  // each font tile is drawn in its own face, so the choice is visible before picking
  segRadios($("#fonts"), [...Object.entries(FONTS).map(([k, v]) => [k, v.name, "font", "", v.css]), ["own", "Your own…", "font own"]], text.font, "f",
    (v) => (v === "own" ? pickTextFont() : setText({ font: v })));
  const own = text.own || "", chosen = text.font === "own", here = !own || !!builtinCalled(own) || fontFacts(own).here;
  renderOwnTile($('#fonts [data-key="f-own"]'), own, own && `${cssFamily(own)}, ${FONTS.literata.css}`,
    !own ? "Any font on this PC" : !here ? "Not on this PC now: Literata stands in" : chosen ? "Change…" : "Your own");
  $("#font-note").textContent = f.note;
  const box = $("#sliders");
  // the slider track is filled up to the knob (--f, the share from min to max), drawn by the CSS
  const fillTo = (r) => r.style.setProperty("--f", String((r.value - r.min) / (r.max - r.min) || 0));
  if (!$("#ts-weight")) {
    const before = box.firstChild;     // the Ink and Lines rows already in the grid stay below the sliders
    for (const [k, label, min, max, step, fmt] of SLIDERS) {
      const id = `ts-${k}`;
      const l = document.createElement("label"); l.htmlFor = id; l.textContent = label;
      const r = document.createElement("input"); r.type = "range"; r.id = id; r.min = min; r.max = max; r.step = step;
      r.dataset.key = id;
      const o = document.createElement("output"); o.htmlFor = id;
      r.oninput = () => { const stops = k === "weight" && readingFont().stops; setText({ [k]: stops ? stops[+r.value] : +r.value }); o.textContent = fmt(text[k]); r.setAttribute("aria-valuetext", o.textContent);
        if (k === "lh") gapLabel(); fillTo(r); $("#text-reset").disabled = isDefaultText(); };
      for (const x of [l, r, o]) box.insertBefore(x, before);
    }
  }
  for (const [k, , , , , fmt] of SLIDERS) {
    const r = $(`#ts-${k}`), o = r.nextElementSibling;
    // (the writer's own font can have weights at any distance: the slider then counts them, one stop each)
    const stops = k === "weight" && f.stops;
    if (stops) { r.min = 0; r.max = stops.length - 1; r.step = 1; }
    else if (k === "weight") { r.min = f.steps ? f.steps[0] : f.min ?? 200; r.max = f.max; r.step = f.steps ? f.steps[1] - f.steps[0] : 1; }
    if (k === "weight") r.disabled = stops?.length === 1;
    r.value = stops ? stops.indexOf(text[k]) : text[k]; o.textContent = stops && f.nameless ? "One weight" : fmt(text[k]); r.setAttribute("aria-valuetext", o.textContent); fillTo(r);
  }
  segRadios($("#ink"), [["soft", "Soft"], ["regular", "Regular"], ["strong", "Strong"]], text.ink, "k", (v) => setText({ ink: v }));
  segRadios($("#align"), [["left", "Left"], ["justify", "Justified"]], text.align, "a", (v) => setText({ align: v }));
  renderWriting();
  $("#text-reset").disabled = isDefaultText();
  renderSample();
  renderKeys();
}
// "While writing", at the foot of Text: how the cursor moves, and how far down the window the line may get
function renderWriting() {
  segRadios($("#caret"), [["smooth", "Smooth"], ["instant", "Instant"]], text.caret, "w", (v) => setText({ caret: v }));
  segRadios($("#marks"), [["never", "Never"], ["near", "Near the cursor"]], cleanMarks() ? "never" : "near", "m", (v) => { setPref(MARKS_KEY, v); applyMarks(); renderSample(); });
  $("#marks-note").textContent = cleanMarks() ? "You see the heading, the quote or the link, never the signs that make it." : "The signs that make a heading, a quote or a link show on the line you are in.";
  segRadios($("#follow"), FOLLOW_NAMES, text.follow, "f", (v) => setText({ follow: v }));
  $("#follow-note").textContent = `When you move without writing, ${FOLLOW_WHY[text.follow]}`;
  const line = $("#line"), out = $("#line-out");
  const show = () => { out.textContent = lineLabel(text.line); line.setAttribute("aria-valuetext", out.textContent); line.style.setProperty("--f", String((text.line - LINE_HIGHEST) / (LINE_OFF - LINE_HIGHEST))); };
  line.value = text.line; show();
  line.oninput = () => { setText({ line: +line.value }); show(); $("#text-reset").disabled = isDefaultText(); };
}
// (the same gap is another number of lines with another line height, or in the other style)
function gapLabel() {
  const r = $("#ts-para"), o = r?.nextElementSibling;
  if (o) { o.textContent = SLIDERS.find(([k]) => k === "para")[5](text.para); r.setAttribute("aria-valuetext", o.textContent); }
}
function pickTextFont() {
  if (text.own) setText({ font: "own" });      // the one picked before is back at once; the list can change it
  openFontPicker({ host: dlg, anchor: $('#fonts [data-key="f-own"]'), current: text.own || "", onPick: (own) => setOwnFont(own).then(renderText) });
}
// Settings opening looks again whether the writer's own font is on this PC, and in which weights.
async function checkOwnFont() {
  const { font, own } = text;
  if (font !== "own" || builtinCalled(own)) return;
  const was = fontFacts(own).here, { here } = fontFacts(own, true);
  if (here !== was) { setText({}); renderText(); }          // (also brings the weight to what is drawn now)
  if (!here) return;
  const ownw = await weightsOf(own);
  if (text.font === "own" && text.own === own && JSON.stringify(ownw) !== JSON.stringify(text.ownw)) { setText({ ownw }); renderText(); }
}
function renderKeys() {
  const mode = keysMode();
  segRadios($("#keys"), [
    ["plain", "Standard", "", "Type straight away. The usual keys of any text box."],
    ["vim", "Vim", "", "Normal, insert and visual modes. Esc to stop writing, i to start again."],
    ["emacs", "Emacs", "", "Ctrl+F, B, N, P to move, Ctrl+A and E for line ends, Ctrl+K to cut."],
  ], mode, "v", (v) => { setPref("diary.keys", v); applyKeys(); });
  // (Terminal has one block, always solid: Soft and Block are the same there)
  segRadios($("#cursor"), terminal() ? [["block", "Block"], ["line", "Line"]] : [["soft", "Soft"], ["block", "Block"], ["line", "Line"]],
    terminal() && text.cursor === "soft" ? "block" : text.cursor, "c", (v) => setText({ cursor: v }));
  $("#cursor-box").hidden = mode !== "vim";
  renderAdaptive(mode);
  $("#keys-note").textContent = mode === "vim"
    ? "{ and } go to the previous and next card. :font, :size and :weight also work from the command line. While you write or select, Ctrl+B is bold and Ctrl+I italic. g? opens a question or asks for one; Ctrl+Y keeps it, Ctrl+E lets it go."
    : mode === "emacs"
      ? "Ctrl+? opens a question or asks for one. While it shows, Ctrl+Y keeps it and Ctrl+E lets it go; otherwise they yank and go to the line end. M-o b is bold and M-o i italic."
      : "Ctrl+? opens a question or asks for one; Ctrl+Y keeps it, Ctrl+E lets it go. Type / at the start of a line for headings, tasks and more. Ctrl+B is bold, Ctrl+I italic.";
}
const isDefaultText = () => Object.keys(TEXT_DEFAULTS).every((k) => text[k] === TEXT_DEFAULTS[k]);
$("#text-reset").onclick = () => { setText({ ...TEXT_DEFAULTS }); renderText(); dlg.querySelector('[data-key="f-literata"]')?.focus(); };

// ---- topics: one at a time, picked from the list on the left (up and down arrows move through them) ----
const tabs = [...document.querySelectorAll("#topics [role=tab]")];
const PANES = tabs.map((t) => t.dataset.pane);
function showPane(name, focusTab = false) {
  if (!PANES.includes(name)) name = "look";
  localStorage.setItem("diary.pane", name);
  for (const t of tabs) {
    const on = t.dataset.pane === name;
    t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1;
    const p = $(`#pane-${t.dataset.pane}`);
    if (on && p.hidden) { p.hidden = false; p.classList.remove("enter"); void p.offsetWidth; p.classList.add("enter"); }
    else if (!on) p.hidden = true;
    if (on && focusTab) t.focus();
  }
  // its preview is as tall as the reading font makes it, which can be measured only now if the font changed meanwhile
  if (name === "keys" && dlg.open) renderKeys();
  if (name === "sound") renderSound();
  $(".panes").scrollTop = 0;
}
for (const t of tabs) t.onclick = () => showPane(t.dataset.pane);
$("#topics").onkeydown = (e) => {
  const i = tabs.indexOf(document.activeElement);
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (i < 0 || !step) return;
  e.preventDefault();
  showPane(tabs[(i + step + tabs.length) % tabs.length].dataset.pane, true);
};

let returnTo = null;       // what had the focus when Settings opened: a day's editor (its selection kept), or Notes
function openSettings(pane) {
  if (dlg.classList.contains("closing")) { dlg.classList.remove("closing"); clearTimeout(closeTimer); }
  if (pane) showPane(pane);
  if (dlg.open) return;
  timeline.close();          // (the timeline gives the focus back to the card first)
  returnTo = focusedEntry()?.view || (keptPage.focused ? keptPage : null);
  looking = null;
  showPane(pane || localStorage.getItem("diary.pane") || "look");
  dlg.showModal(); renderText(); renderSettings(); loadSettings(); checkOwnFont();
  dlg.querySelector('#topics [aria-selected="true"]').focus();
  clearInterval(pollTimer); pollTimer = setInterval(loadSettings, 1000);
}
// closing sinks the sheet back softly before the dialog really closes
let closeTimer = 0;
function closeSettings() {
  if (!dlg.open || dlg.classList.contains("closing")) return;
  dlg.classList.add("closing");
  const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 190;
  closeTimer = setTimeout(() => { dlg.classList.remove("closing"); dlg.close(); }, ms);
}
dlg.addEventListener("cancel", (e) => { e.preventDefault(); closeSettings(); });   // Esc
dlg.addEventListener("close", () => {
  clearInterval(pollTimer);
  // (Notes still open over the days: never today's card behind it, where the words would go unseen)
  if (returnTo !== keptPage && returnTo?.dom.isConnected) returnTo.focus();
  else if (keptPage.open && keptPage.view) keptPage.focus();
  else focusCard(today);
});
$("#settings-close").onclick = () => closeSettings();
dlg.addEventListener("mousedown", (e) => { if (e.target === dlg) closeSettings(); });   // a click on the dimmed page
// the footer's Settings button keeps the editor's focus, so closing Settings returns to the same place
$("#open-settings").onmousedown = (e) => e.preventDefault();
$("#open-settings").onclick = () => openSettings();
// Ctrl+, opens Settings, and closes it again (Esc also closes)
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === ",") { e.preventDefault(); if (dlg.open && !dlg.classList.contains("closing")) closeSettings(); else openSettings(); }
});
Vim.defineEx("settings", "settings", () => openSettings());
Vim.defineEx("set", "se", () => openSettings());

const ping = (opened = false) => fetch("/api/ping", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ opened }) }).catch(() => {});

// ---------------- the dates beside the page (instead of a scrollbar) ----------------
// The day being read, with the entries just before and after it, at a fixed place on the right. They hold still while
// one day is read and roll by one as the page crosses into the next. Clicking a date goes to that day, clicking the
// one in the middle goes back to today, and the wheel over them moves a day at a time.
const rail = $("#rail");
const NEAR = 2;                                  // how many days either side of the middle one are kept drawn
const ROLL_FROM = 60, ROLL_TO = 10;              // px around the reading line in which the next card rolls the dates on
const WIDE_ROOM = 164, WIDE_GAP = 36, COMPACT_GAP = 54, TUBE_GAP = 56;
// The room the cursor's line keeps from the window's edges. In a frame (Terminal, Almanac) a card's first line brings the
// top of the day along, with its date, and the day's last line the foot of it.
function cursorRoom(view) {
  const { margins: m, bar, day } = edges(), { doc, selection: { main: { head } } } = view.state, frame = framed() && view.dom.closest(".entries");
  const h = frame && head <= doc.line(1).to && view.dom.closest(".day").querySelector("h2");
  const end = frame && head >= doc.line(doc.lines).from && entryOf(view) === cardOf(view)?.entries.at(-1);
  if (!h && !end) return m;
  const box = view.contentDOM.getBoundingClientRect(), most = (innerHeight - m.bottom) / 2;
  const over = h ? Math.min(box.top - h.getBoundingClientRect().top + day.top, most) : 0;
  const under = end ? Math.min(frame.getBoundingClientRect().bottom - box.bottom + bar + day.low, most) : 0;
  return { ...m, top: Math.max(m.top, over), bottom: Math.max(m.bottom, under) };
}
// Is vim's block cursor on no letter: an empty line or a line's end? (With a selection it is drawn on the last letter
// of it.) The Terminal gives it a width there (.cw-no-letter).
function noLetter({ doc, selection: { main } }) {
  let at = main.head;
  if (main.anchor < at && (at === doc.length || doc.sliceString(at, at + 1) !== "\n")) at--;
  return at === doc.length || doc.sliceString(at, at + 1) === "\n";
}
function scrollRange() { return Math.max(0, document.documentElement.scrollHeight - innerHeight); }
// The reading line is the height a jump centres a card on. Towards either end of the page it moves to that edge, so
// the first and last days get their turn even though they can never reach the middle.
function readingLine() {
  const h = innerHeight, mid = (h - edges().foot) / 2, range = scrollRange(), y = Math.max(0, Math.min(range, scrollY));
  if (range < h) return range ? h * (y / range) : h;
  return Math.min(mid, y) + Math.max(0, h - mid - (range - y));
}
// Where the page is between the days: 3 is the fourth loaded day, 3.5 halfway through the roll to the fifth.
function readingPos(ds) {
  const line = readingLine();
  let i = 0;
  while (i + 1 < ds.length && cards.get(ds[i + 1]).el.getBoundingClientRect().top <= line - ROLL_TO) i++;
  if (i + 1 >= ds.length) return i;
  const t = Math.max(0, Math.min(1, (line - cards.get(ds[i + 1]).el.getBoundingClientRect().top + ROLL_FROM) / (ROLL_FROM + ROLL_TO)));
  return i + t * t * (3 - 2 * t);
}
// A day that was jumped to is the day being read until the page is scrolled away from it, also when it is so close to
// the end of the page that it can't come to the middle.
let pin = null;                                  // { date, top (where its card rests on screen), until (still landing) }
// The dates roll with the jump: one even turn to a day nearby; for one further away they fade, and come back rolling the
// last bit of the way. (roll: { date, from: { date, off }, t0, ms }; t0 is null while they are fading.)
let roll = null;
function rollDates(date, ms) {
  const ds = sortedDates(), a = ds.indexOf(shownPos.date) + shownPos.off, b = ds.indexOf(date);
  if (framed() || Math.abs(b - a) <= NEARBY) { roll = { date, from: { date: shownPos.date, off: shownPos.off }, t0: performance.now(), ms: framed() ? ms : 360 }; return; }
  const r = roll = { date, from: { date: shownPos.date, off: shownPos.off }, t0: null, ms: 270 };
  rail.animate([{ opacity: getComputedStyle(rail).opacity }, { opacity: 0 }], { duration: 90, easing: "cubic-bezier(.4, 0, 1, 1)" }).onfinish = () => {
    if (roll !== r) return;
    r.from = { date, off: b > a ? -0.8 : 0.8 }; r.t0 = performance.now();
    rail.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 270, easing: EASE_CSS });
    placeDates();
  };
}
function pinDate(el, held = false, ms = 0) {
  const date = el.closest("section.entries")?.dataset.date;
  if (date && shownPos && !held && !reducedMotion() && !rail.hidden) rollDates(date, ms); else roll = null;
  pin = date ? { date, top: 0, until: performance.now() + 450 } : null;
  placeDates();
}
function pinned() {
  const el = pin && cards.get(pin.date)?.el;
  if (!el) return null;
  const top = el.getBoundingClientRect().top, now = performance.now();
  if (glide) pin.until = now + 450;
  if (now < pin.until) pin.top = top;
  else if (Math.abs(top - pin.top) > 40) pin = null;
  return pin?.date || null;
}
// In Terminal and Almanac, where the page follows the cursor, the day the cursor is in is the day being read while the cursor is
// on screen. The wheel (or a finger) lets the dates follow the page instead, until a key or a click brings them back.
let byHand = false;                             // the page was last moved by hand, not by the cursor
function cursorDay(ds) {
  const view = framed() && !byHand && focusedEntry()?.view;
  if (!view) return -1;
  const at = view.coordsAtPos(view.state.selection.main.head);
  return at && at.bottom > edges().top && at.top < innerHeight - edges().bar ? ds.indexOf(cardOf(view).date) : -1;
}
const follow = () => { if (byHand) { byHand = false; placeSoon(); } };
addEventListener("wheel", (e) => { if (!rail.contains(e.target) && !e.ctrlKey) { pin = null; byHand = true; } }, { passive: true, capture: true });
addEventListener("touchmove", () => { pin = null; byHand = true; }, { passive: true, capture: true });
addEventListener("keydown", (e) => { if (!["Control", "Shift", "Alt", "Meta"].includes(e.key)) follow(); }, true);
daysEl.addEventListener("mousedown", follow);
daysEl.addEventListener("focusin", (e) => {
  const date = e.target.closest?.("section.entries")?.dataset.date;
  if (date && date !== pin?.date && !glide) pin = null;
  wordsWidth(); placeSoon();
});
// How wide the words are: vim's ":" line, which floats over the page, is as wide (style.css).
function wordsWidth() {
  const w = daysEl.querySelector(".cm-editor")?.offsetWidth;
  if (w) document.documentElement.style.setProperty("--words", `${w}px`);
}

const dateEls = new Map();                       // date → its button, for the few days around the one being read
let dateShown = "", shownPos = null, shownAt = 0, dateRaf = 0;
function dateButton(date) {
  const b = document.createElement("button"), t = parse(date);
  b.type = "button"; b.className = "date"; b.dataset.date = date;
  b.innerHTML = `${svg('<path d="M8 2v4M16 2v4M3 10h18"/><rect width="18" height="18" x="3" y="4" rx="2"/>', "currentColor", 16)}` +
    `<span class="full">${date === today ? "Today" : compactDate(date)}</span>` +
    `<span class="num">${t.getUTCDate()}</span><span class="wd">${date === today ? "Today" : WEEKDAYS[t.getUTCDay()].slice(0, 3)}</span>`;
  b.onpointerdown = (e) => e.preventDefault();   // the caret stays in its card until the jump moves it
  b.onclick = () => focusCard(date === dateShown ? today : date, date === dateShown ? "end" : "start");
  const later = [...dateEls.keys()].filter((d) => d > date).sort()[0];
  rail.insertBefore(b, later ? dateEls.get(later) : null);
  dateEls.set(date, b);
  return b;
}
function placeDates() {
  const ds = sortedDates();
  if (!ds.length) return;
  if (rail.hidden && upland()) setDay(ds.at(cursorDay(ds)));      // (-1, none: the last one)
  if (rail.hidden) { if (almanac()) { const at = cursorDay(ds); setMark(ds, at < 0 ? ds.length - 1 : at); } return; }
  const now = performance.now(), to = pinned(), on = to ? ds.indexOf(to) : cursorDay(ds), aim = on < 0 ? readingPos(ds) : on;
  // Scrolling moves the dates directly. A sudden change (a jump, a day let go of) is caught up with over a moment;
  // the place shown is remembered by date, because older days loading above change every day's number.
  let pos = aim;
  const start = roll && to === roll.date ? ds.indexOf(roll.from.date) : -1;
  if (start < 0) roll = null;
  if (roll) {
    const p = roll.t0 == null ? 0 : Math.min(1, (now - roll.t0) / roll.ms), from = start + roll.from.off;
    pos = from + (aim - from) * EASE(p);
    if (p === 1) { pos = aim; roll = null; }
  } else if (shownPos && !reducedMotion()) {
    const i = ds.indexOf(shownPos.date);
    if (i >= 0) {
      const from = i + shownPos.off, gap = aim - from;
      if (shownPos.easing || Math.abs(gap) > 0.6) {
        const left = gap * Math.exp(-Math.min(50, now - shownAt) / 85);
        if (Math.abs(left) > 0.004) pos = aim - Math.max(-6, Math.min(6, left));
      }
    }
  }
  const mid = Math.round(pos), date = ds[mid], easing = pos !== aim || !!roll;
  shownPos = { date, off: pos - mid, easing }; shownAt = now;
  for (const [d, b] of dateEls) {
    const i = ds.indexOf(d);
    if (i < 0 || Math.abs(i - pos) > NEAR) { b.remove(); dateEls.delete(d); }
  }
  if (almanac()) setMark(ds, pos);
  if (upland()) setDay(to || date);
  const tube = framed(), step = tube ? TUBE_GAP : rail.classList.contains("compact") ? COMPACT_GAP : WIDE_GAP;
  for (let i = Math.max(0, Math.ceil(pos - NEAR)); i <= Math.min(ds.length - 1, Math.floor(pos + NEAR)); i++) {
    const b = dateEls.get(ds[i]) || dateButton(ds[i]), off = i - pos, a = Math.abs(off), out = a > 1.4;
    b.style.transform = `translateY(calc(-50% + ${(off * step).toFixed(2)}px)) scale(${tube ? 1 : (1 - 0.06 * Math.min(1, a)).toFixed(4)})`;
    b.style.opacity = (tube ? Math.min(1, Math.max(0, 1 - (a - 1.15) * 2.4)) : a < 1 ? 1 - 0.4 * a : Math.max(0, 0.6 * (1.8 - a) / 0.8)).toFixed(3);
    b.style.setProperty("--mark", Math.max(0, 1 - a * 2.2).toFixed(3));
    b.classList.toggle("on", i === mid);
    if (b.classList.contains("out") !== out) { b.classList.toggle("out", out); b.tabIndex = out ? -1 : 0; }
    const label = i === mid ? `Reading ${longDate(ds[i])}. Back to today` : `Go to ${longDate(ds[i])}`;
    if (b.getAttribute("aria-label") !== label) b.setAttribute("aria-label", label);
  }
  dateShown = date;
  if (easing || (pin && now < pin.until)) placeSoon();
}
function placeSoon() { if (!dateRaf) dateRaf = requestAnimationFrame(() => { dateRaf = 0; placeDates(); }); }
// Days came or went, or the window or the text width changed.
let railTimer = 0;
function buildRail() {
  rail.hidden = scrollRange() < 40;              // nothing much to scroll: no dates
  const main = daysEl.getBoundingClientRect(), room = document.documentElement.clientWidth - main.right + parseFloat(getComputedStyle(daysEl).paddingRight);
  rail.classList.toggle("compact", framed() || room < WIDE_ROOM);
  for (const [d, b] of dateEls) if ((d === today) !== (b.querySelector(".wd").textContent === "Today")) { b.remove(); dateEls.delete(d); }   // past midnight
  wordsWidth(); placeDates();
}
function rebuildRailSoon() { clearTimeout(railTimer); railTimer = setTimeout(buildRail, 150); }
addEventListener("scroll", placeSoon, { passive: true });
addEventListener("resize", rebuildRailSoon);
new ResizeObserver(rebuildRailSoon).observe(daysEl);
document.fonts?.ready.then(buildRail);
// The wheel over the dates moves a day at a time, quicker than scrolling through the cards.
let wheelSum = 0, wheelAt = 0;
rail.addEventListener("wheel", (e) => {
  if (e.ctrlKey) return;
  e.preventDefault();
  if (e.timeStamp - wheelAt > 250) wheelSum = 0;
  wheelAt = e.timeStamp;
  wheelSum += e.deltaMode ? e.deltaY * 33 : e.deltaY;
  if (Math.abs(wheelSum) < 60) return;
  const dir = Math.sign(wheelSum), ds = sortedDates(), i = ds.indexOf(pin?.date || dateShown) + dir;
  wheelSum = 0;
  if (i < 0) { if (older) loadOlder(); return; }
  const seam = i < ds.length && seamOnWay(ds[i - dir], ds[i]);           // days missing between: they come first
  if (seam) { closeSeam(seam, dir > 0); return; }
  if (i < ds.length) jumpTo(cards.get(ds[i]).el, "start", true);
}, { passive: false });

// ---------------- the timeline: the whole diary up the right side (src/dates.js, static/dates.css) ----------------
// Where the dates beside the page start, for the timeline that takes their place while it is open: measured on the one
// being read, or on a stand-in while there are none (a page too short to scroll has no dates). Wide Modern dates read
// "Sat 19 Dec": the timeline stands where a narrow one's number would.
function datesLeft() {
  let b = !rail.hidden && [...dateEls.values()].find((x) => x.classList.contains("on"));
  const probe = !b, was = rail.hidden;
  if (probe) {
    rail.hidden = false; b = document.createElement("button"); b.className = "date on";
    b.innerHTML = '<span class="full">Today</span><span class="num">1</span><span class="wd">Today</span>'; rail.append(b);
  }
  const r = b.getBoundingClientRect(), x = rail.classList.contains("compact") ? r.left : r.right - 60;
  if (probe) { b.remove(); rail.hidden = was; }
  return x;
}
const timeline = dates({
  today: () => today,
  here: () => pin?.date || (!rail.hidden && dateShown) || focusedEntry()?.day.date || today,
  // (Kept lying over the page steps aside first, as it does for its own links back to a day)
  go: (date) => { if (keptPage.open && !keptPage.beside) keptPage.show(false); openDay(date); },
  words: (date) => (cards.has(date) ? firstWords(dayText(cards.get(date))) : null),
  left: datesLeft,
  focus: () => (lastView?.dom.isConnected ? lastView.focus() : focusCard(today)),
  blocked: () => dlg.open || document.documentElement.classList.contains("cw-tagmode"),
  keysMode,
  // beside the chosen day, the small sign "By the date" gives that day in the style that is on (its moon and so on)
  sign: signOn,
});

// ---------------- adaptive font: the card being edited turns monospaced (Settings → Keys, with vim) ----------------
// With vim keys, the card being edited can show its body in a monospaced font (an even grid for the block cursor,
// counts and visual block) while every other card stays in the reading font; the date line never changes. The mono
// is sized from the reading font's real line width, on the card's own words and per font pair, and the line height
// stays in px, so lines break where they did and the card keeps its height. A card switches on a click, an edit (or
// vim's insert mode), or once the caret rests on it for 120 ms, so holding j/k doesn't flash each card; it switches back
// as soon as focus leaves it. Insert and normal mode use the same font. Off with standard or emacs keys (the choice
// is kept for when vim comes back) and when the reading font is already monospaced.
const ADAPT_KEY = "diary.adaptive";
PREF_KEYS.push(ADAPT_KEY);
const ADAPT_MONOS = [["atkinson-mono", "Atkinson Mono"], ["xenon", "Monaspace Xenon"], ["courier", "Courier Prime"], ["plex-mono", "IBM Plex Mono"]];
const ADAPT_DWELL = 120, ADAPT_FADE = 90;
const MIN_BODY = 14;          // body text is never drawn smaller than this
const MONO_TIGHTEST = -0.1;   // em: any tighter and a mono's letters start to touch
// The mono's own look: a weight, a size (px), a line spacing (× the size) and a letter spacing (em). Each starts at
// "Match" (kept as "match" or null), which is the reading font's weight and the width matching below.
const MONO_WEIGHTS = [300, 400, 500, 700];
// [key, label, min, max, step, how the value reads]
const MONO_SLIDERS = [
  ["size", "Size", 14, 28, 0.5, (v) => `${+v.toFixed(2)} px`],
  ["lh", "Line spacing", 1.2, 2.2, 0.05, (v) => v.toFixed(2)],
  ["track", "Letter spacing", -0.05, 0.1, 0.005, (v) => `${v > 0 ? "+" : ""}${v.toFixed(3)} em`],
];
const MONO_MATCH = { weight: "match", size: null, lh: null, track: null };
function loadAdapt() {
  let a = {};
  try { a = JSON.parse(localStorage.getItem(ADAPT_KEY) || "{}") || {}; } catch { /* broken value: defaults */ }
  const own = cleanFamily(a.own), mono = ADAPT_MONOS.some(([k]) => k === a.mono) || (a.mono === "own" && own) ? a.mono : "plex-mono";
  const out = { on: a.on === true, mono, own, weight: MONO_WEIGHTS.includes(a.weight) ? a.weight : "match" };
  for (const [k, , min, max] of MONO_SLIDERS) out[k] = Number.isFinite(a[k]) ? Math.min(Math.max(a[k], min), max) : null;
  return out;
}
const isMonoFont = (k) => ADAPT_MONOS.some(([m]) => m === k);
const readsMono = () => (text.font === "own" ? readingFont().mono : isMonoFont(text.font));
const adaptOn = () => usesVim() && loadAdapt().on && !readsMono();
function setAdapt(patch) { setPref(ADAPT_KEY, JSON.stringify({ ...loadAdapt(), ...patch })); adaptiveRefresh(); }
// The writer's own font has IBM Plex Mono behind it, which takes over if the font is ever taken off the PC.
const monoCss = (mono) => (mono === "own" ? `${cssFamily(loadAdapt().own)}, ${FONTS["plex-mono"].css}` : FONTS[mono].css);
// A weight the mono really has. For the writer's own font any will do: the browser takes its nearest.
const monoFit = (mono, w) => (mono === "own" ? Math.min(Math.max(Math.round(w), 200), 900) : fitWeight(FONTS[mono], w));
// The weight the mono is drawn in: the reading font's, or the one picked for it, or the nearest the font has. The pick
// itself is kept, so it comes back with a font that has it.
function monoWeight(mono) {
  const w = loadAdapt().weight;
  return monoFit(mono, w === "match" ? text.weight : w);
}
// The mono must be loaded before the first switch, or the card would show a fallback font and then rewrap.
function preloadMono() {
  const { mono: m, weight } = loadAdapt();
  for (const w of new Set([monoWeight(m), monoFit(m, (weight === "match" ? text.weight : monoWeight(m)) + 250)]))
    for (const s of ["", "italic "]) document.fonts.load(`${s}${w} 16px ${monoCss(m)}`).catch(() => {});
}
function monoReady(mono) {
  const spec = `${monoWeight(mono)} 16px ${monoCss(mono)}`;
  return document.fonts.check(spec) ? null : document.fonts.load(spec);
}
// Width matching: the same text set on one line in the reading font and in the mono. The probe uses the real sizes
// (the serifs have optical sizes, so their width per em changes with the size).
const MATCH_FILL = "The rain stopped around six and the street went quiet. I sat by the window longer than I meant to, " +
  "watching the lamps come on one by one, and thought about calling my sister. Tomorrow I want to walk to the market " +
  "early, before the day fills up, and buy bread, oranges and something small for the weekend.";
let probe = null;
function probeWidth(s, family, size, weight, trackEm) {
  if (!probe) {
    probe = document.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;white-space:pre;pointer-events:none";
    document.body.append(probe);
  }
  Object.assign(probe.style, { fontFamily: family, fontSize: `${size}px`, fontWeight: String(weight), letterSpacing: `${trackEm}em` });
  probe.textContent = s;
  return probe.getBoundingClientRect().width;
}
// The mono size whose line is as wide as the reading font's at serifSize. Below the 14 px floor the mono stays at
// 14 px and takes the rest of the difference from a slightly tighter letter spacing.
function matchMono(sample, mono, serifSize) {
  let s = sample.replace(/\s+/g, " ").trim().slice(0, 3000);
  if (s.length < 400) s = `${s} ${MATCH_FILL}`.trim();   // a few words are too few to average over
  const weight = monoWeight(mono);
  const serif = probeWidth(s, readingFont().css, serifSize, text.weight, text.track);
  const one = probeWidth(s, monoCss(mono), serifSize, weight, 0);
  probe.textContent = "";
  if (!serif || !one) return null;
  let size = (serifSize * serif) / one, track = 0;
  if (size < MIN_BODY) {
    size = MIN_BODY;
    track = Math.max(MONO_TIGHTEST, (serif - (one * MIN_BODY) / serifSize) / [...s].length / MIN_BODY);
  }
  return { size: Math.round(size * 100) / 100, track: Math.round(track * 10000) / 10000, weight };
}
// How a card is drawn in the mono: the width match, with the writer's own size, line and letter spacing over it.
// `fit` is true while nothing but the weight was changed: only then do paragraphs aim for their old heights.
const LINE_CLEAR = 1.3;       // × the letters' size: the least line height that is chosen for the writer
const MONO_INK = 1.23;        // × the letters' size: from the top of an Å to the foot of a g, in the tallest of the four monos
function monoLook(sample) {
  const a = loadAdapt(), page = text.size * text.lh;
  const m = a.size == null ? matchMono(sample, a.mono, text.size) : { size: a.size, track: 0, weight: monoWeight(a.mono) };
  if (!m) return null;
  if (a.track != null) m.track = a.track;
  // lines never come closer than the letters are tall (an unknown font can be drawn taller than its size suggests)
  const ink = a.mono === "own" ? Math.max(MONO_INK, inkHeight(a.own)) : MONO_INK;
  m.line = a.lh != null ? m.size * Math.max(a.lh, ink)
    : a.size != null || a.mono === "own" ? Math.max(page, m.size * Math.max(LINE_CLEAR, ink * 1.05)) : page;
  m.fit = a.size == null && a.lh == null && a.track == null && m.line === page;
  m.heavy = a.weight !== "match";
  m.css = monoCss(a.mono);
  if (a.size != null || m.line !== page) {
    // The other line heights follow: on Match they stay as they are in the reading font, or grow with larger letters.
    // (em: the text's size against the body's, lh: its line height in the reading font, where the body's is 1.65)
    const line = (em, lh) => em * (a.lh == null ? Math.max(text.size, m.size) * Math.max(lh, ink) : m.size * Math.max(ink, (a.lh * lh) / 1.65));
    m.vars = { "--mline": m.line, "--mh": line(1.26, 1.3), "--mh1": line(1.45, 1.28), "--mmeta": line(0.84, 1.6),
      "--msrc": Math.max(m.line, 18), "--mroom": Math.max(text.size, m.size) };
  }
  return m;
}
// view → { mono (drawn in the mono now), want, dwell and swap timers, paint (the size and font drawn) }
const adaptState = new WeakMap();
function stOf(view) {
  let s = adaptState.get(view);
  if (!s) adaptState.set(view, (s = { mono: false, want: false, dwell: 0, swap: 0, paint: null }));
  return s;
}
// Focus is still in the card: in its text, or in vim's : line under it. (When the window itself loses focus the
// active element stays, so switching to another app doesn't switch the card back.)
const focusWithin = (view) => view.dom.isConnected && view.dom.contains(document.activeElement);
// The editor's own element carries the switch (a class and the mono's size). CodeMirror owns that element's class and
// style and rewrites them on its updates (focus moving to vim's : line is one), so they go through its attributes.
const monoAttrs = EditorView.editorAttributes.of((view) => {
  const p = adaptState.get(view)?.paint;
  if (!p) return null;
  const more = Object.entries(p.vars || {}).map(([k, v]) => `;${k}:${Math.round(v * 1000) / 1000}px`).join("");
  return { class: p.heavy ? "cw-mono cw-mw" : "cw-mono", style: `--mono:${p.css};--msize:${p.size}px;--mtrack:${p.track}em;--mw:${p.weight}${more}` };
});
function paintMono(view, m) {
  stOf(view).paint = m;
  view.dispatch({});
}
// The middle of the screen line the caret is on, from the line's box (the letters' own boxes sit a few px higher or
// lower from font to font, which would read as a move; the middle, because the line itself can be taller in the mono).
// A caret line that isn't drawn (scrolled far out of view) stands in by the card's top, or, when the caret was in view
// a moment ago (`shown`), by CodeMirror's own estimate of where its line is.
const caretY = (view, shown = false) => {
  if (!view?.dom.isConnected) return null;
  const cell = document.activeElement?.closest?.(".cm-tbl .c");
  if (cell && view.dom.contains(cell)) return cellY(cell);
  const head = view.state.selection.main.head, c = view.coordsAtPos(head);
  if (!c) return shown ? view.documentTop + view.lineBlockAt(head).top : view.dom.getBoundingClientRect().top;
  // measured on the line itself: CodeMirror's own heights are not up to date yet for lines the switch pushed out of view
  let el = view.domAtPos(head).node;
  while (el && !el.classList?.contains("cm-line")) el = el.parentNode;
  if (!el) return c.top;                                    // a photo, drawn in place of its line
  const cs = getComputedStyle(el), box = el.getBoundingClientRect(), top = box.top + parseFloat(cs.paddingTop);
  const tall = box.bottom - parseFloat(cs.paddingBottom) - top, pitch = parseFloat(cs.lineHeight) || tall;
  const row = Math.min(Math.max(0, Math.round(tall / pitch) - 1), Math.max(0, Math.floor(((c.top + c.bottom) / 2 - top) / pitch)));
  return top + (row + 0.5) * pitch;
};
// …and in a table's cell, where the caret is the browser's own
function cellY(cell) {
  const box = cell.getBoundingClientRect(), lh = parseFloat(getComputedStyle(cell).lineHeight) || box.height;
  const sel = getSelection(), r = sel.rangeCount && cell.contains(sel.focusNode) ? sel.getRangeAt(0).getBoundingClientRect() : null;
  const row = r && r.height ? Math.min(Math.max(0, Math.round(box.height / lh) - 1), Math.max(0, Math.floor(((r.top + r.bottom) / 2 - box.top) / lh))) : 0;
  return box.top + (row + 0.5) * lh;
}
// Moves the page by dy, also where it ends: a card that grows or shrinks at the very top or bottom has nothing left to
// scroll, so the page gets that much room there (the one at the bottom is the room vim's zz uses, see pageRoom). Room
// that is no longer needed goes again, at the top once it is out of view.
let topRoom = 0;
function setTopRoom(px) {
  topRoom = px;
  $("#top").style.height = px ? `${px + 1}px` : "";
}
function holdPage(dy) {
  if (dy > 0 && topRoom) { const take = Math.min(topRoom, dy); setTopRoom(topRoom - take); dy -= take; }
  const top = scrollY + dy, root = document.documentElement;
  if (top < 0) setTopRoom(topRoom - top);
  const room = document.getElementById("page-room"), had = room?.offsetHeight || 0;
  const need = Math.max(0, Math.ceil(top - (root.scrollHeight - had - innerHeight)));
  if (need !== had) (room || pageRoom()).style.height = `${need}px`;
  scrollTo({ top: Math.max(0, top), behavior: "instant" });
}
addEventListener("scroll", () => {
  if (!topRoom || $("#top").getBoundingClientRect().bottom > 0) return;
  const next = $("#top").nextElementSibling, y0 = next.getBoundingClientRect().top;
  setTopRoom(0);
  const y1 = next.getBoundingClientRect().top;     // (measured: the browser's scroll anchoring may have put it back already)
  if (Math.abs(y1 - y0) >= 0.5) scrollBy({ top: y1 - y0, behavior: "instant" });
}, { passive: true });
// Words taken away make the page shorter, and near its end the browser would then pull it down by as much, all at once,
// before followLine could let it glide. So the page keeps its length through the change (the plugin hears of it before the
// words are redrawn), and after it only as much room as it takes to stand still. Only for what is taken away here: words that
// go somewhere else (another window's) are the browser's to make up for. And where most of a window's height goes at once
// the page does end sooner, or it would stand nearly empty.
let longer = false, tall = 0;
const keepsLength = [
  ViewPlugin.fromClass(class {
    update(u) {
      if (!u.docChanged || longer || !u.view.hasFocus || (u.changes.newLength >= u.changes.length && u.state.doc.lines >= u.startState.doc.lines) || !daysEl.contains(u.view.dom)) return;
      if (scrollRange() - scrollY > innerHeight) return;
      tall = u.view.dom.offsetHeight;
      const room = pageRoom(); room.style.height = `${room.offsetHeight + innerHeight}px`; longer = true;
      document.documentElement.style.overflowAnchor = "none";      // (nor does the browser hold on to something else meanwhile)
    }
  }),
  EditorView.updateListener.of((u) => { if (longer) { longer = false; if (tall - u.view.dom.offsetHeight < innerHeight / 2) holdPage(0); else pageRoom().style.height = "0px"; requestAnimationFrame(() => requestAnimationFrame(() => { if (!longer) document.documentElement.style.overflowAnchor = ""; })); } }),
];
async function swapNow(view, on) {
  const st = stOf(view), mono = loadAdapt().mono;
  let m = null;
  if (on) {
    const wait = monoReady(mono);
    if (wait) { await wait.catch(() => {}); if (!st.want || !view.dom.isConnected) return; }
    m = monoLook(view.state.doc.toString().split("\n").map(shownText).join(" "));
    if (!m) return;
  }
  // The page holds still: the caret line of the card being written in (this one, or the card focus moved to) keeps
  // its place on screen, even if a long word went to another line. The browser's own scroll anchoring is paused for
  // the moment, or it would correct the same change a second time.
  const root = document.documentElement;
  root.style.overflowAnchor = "none";
  const anchor = focusedEntry()?.view || view, y0 = caretY(anchor), shown = !!anchor.coordsAtPos(anchor.state.selection.main.head);
  const was = st.paint;
  if (st.mono) paintMono(view, null);      // measured again (new size or mono): the reading font's heights are the aim
  if (view.state.field(lineTracks) !== Decoration.none) view.dispatch({ effects: setLineTracks.of(Decoration.none) });
  const before = m?.fit ? lineHeights(view) : null;
  paintMono(view, m);
  if (before) fitLines(view, m, before);
  st.mono = on;
  // CodeMirror measures the new lines now rather than on the next frame: a focused editor keeps its own top line in
  // place when line heights change, and that must happen before the caret is put back, not after (twice the move).
  // The measure also brings the cursor, the selection and vim's block cursor to the new letters.
  // CodeMirror draws only the part of a card near the window and guesses how tall the rest is. A look of the writer's
  // own changes those heights, and a wrong guess would show as a jump at the next click. So the whole card is drawn for
  // this one measure, as CodeMirror itself does before printing (not a very long one, where that takes too long).
  const whole = view.viewState && (m ? !m.fit : was && !was.fit) && view.state.doc.lines < 1500;
  if (whole) view.viewState.printing = true;
  // The caret's line can still have gone past the part that is drawn: after the page has moved there the line is drawn
  // and measured again, until it rests.
  for (let i = 0; i < 6; i++) {
    if (typeof view.measure === "function") view.measure(); else view.requestMeasure();
    const y1 = y0 == null ? null : caretY(anchor, shown);
    if (y1 == null || Math.abs(y1 - y0) < 0.5) break;
    holdPage(y1 - y0);
    // The same guess is made for the cards around it, which this can bring near the window for the first time: they are
    // measured now too, or the line would be pushed away a frame later.
    if (whole) for (const v of allViews()) {
      const r = v === view ? null : v.dom.getBoundingClientRect();
      if (r && r.bottom > -1500 && r.top < innerHeight + 1500) v.measure();
    }
  }
  if (whole) { view.viewState.printing = false; view.requestMeasure(); }
  requestAnimationFrame(() => requestAnimationFrame(() => { root.style.overflowAnchor = ""; }));
}
// The width match is an average over the card, so one paragraph can still come out a line shorter or longer. Such a
// paragraph gets its own letter spacing, nudged by a few hundredths of an em at most, until it is as tall as it was
// in the reading font. The nudge is tried on a hidden copy of the line (the editor's own lines are CodeMirror's to
// change) and then set as a line decoration, which stays with the paragraph while the card is in the mono.
const setLineTracks = StateEffect.define();
const lineTracks = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    if (tr.docChanged && deco !== Decoration.none) deco = moveLineTracks(deco, tr);
    for (const e of tr.effects) if (e.is(setLineTracks)) deco = e.value;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
// The adjustment goes with its paragraph's words: Enter in front of them takes it along instead of leaving it on the new
// blank line, and it ends when the words are deleted or join the line above.
function moveLineTracks(deco, tr) {
  const kept = [];
  for (const it = deco.iter(); it.value; it.next()) {
    const old = tr.startState.doc.lineAt(it.from), start = tr.changes.mapPos(old.from, 1), end = tr.changes.mapPos(old.to, -1);
    const line = tr.newDoc.lineAt(start);
    if (end > start && line.from >= tr.changes.mapPos(old.from, -1)) kept.push(it.value.range(line.from));
  }
  return Decoration.set(kept);
}
const LINE_NUDGE = 0.05;      // em, either way from the card's spacing
function lineHeights(view) {
  return new Map([...view.contentDOM.querySelectorAll(":scope > .cm-line")].map((el) => [el, el.getBoundingClientRect().height]));
}
// The letter spacing nearest to `track` at which a paragraph is `goal` tall; null when none within reach does it.
// tall(t): its height at the spacing t.
function fitTrack(tall, goal, track) {
  const wider = tall(track) < goal;
  let near = track, far = wider ? track + LINE_NUDGE : Math.max(MONO_TIGHTEST, track - LINE_NUDGE);
  if (wider ? tall(far) < goal : tall(far) > goal) return null;
  for (let i = 0; i < 9; i++) {
    const t = (near + far) / 2;
    if (wider ? tall(t) < goal : tall(t) > goal) near = t; else far = t;
  }
  return Math.abs(tall(far) - goal) < 1 ? Math.round(far * 10000) / 10000 : null;
}
// A font of the writer's own as the reading font can also sit so high or low that inline code or a number's marker makes
// its line a few px taller. There the spacing aims for as many screen lines as before, not for the exact height, and
// the px that are left go under the line, so the card keeps its height whatever the font.
function fitLines(view, m, before) {
  const own = text.font === "own", least = own ? 0.1 : 1;
  const lines = [...view.contentDOM.querySelectorAll(":scope > .cm-line")].filter((el) => before.has(el));
  const off = lines.filter((el) => Math.abs(el.getBoundingClientRect().height - before.get(el)) >= least);
  if (!off.length) return;
  // the copy sits in the same classes and variables as the editor, so every rule of the page applies to it
  const box = document.createElement("div");
  box.className = view.dom.className; box.style.cssText = view.dom.style.cssText;
  Object.assign(box.style, { position: "fixed", left: "0", top: "0", visibility: "hidden", pointerEvents: "none", width: `${view.contentDOM.clientWidth}px` });
  const scroller = document.createElement("div"); scroller.className = view.scrollDOM.className;
  const content = document.createElement("div"); content.className = view.contentDOM.className;
  box.append(scroller); scroller.append(content); document.body.append(box);
  const fixes = [];
  for (const el of off) {
    const now = el.getBoundingClientRect().height, copy = el.cloneNode(true);
    const cs = getComputedStyle(el), row = parseFloat(cs.lineHeight), rows = own ? Math.round((before.get(el) - now) / row) : 0;
    const goal = own ? now + rows * row - Math.sign(rows) * 0.5 : before.get(el);      // (heights come in 64ths of a px)
    content.textContent = ""; content.append(copy);
    const tall = (t) => { copy.style.letterSpacing = `${t}em`; return copy.getBoundingClientRect().height; };
    if (Math.abs(tall(m.track) - now) >= 1) continue;   // the copy doesn't lay out like the line
    let t = own && !rows ? null : fitTrack(tall, goal, m.track);
    if (own && t != null) t = Math.round((t + Math.sign(rows) * 0.0005) * 10000) / 10000;       // not right on the edge
    const rest = own ? before.get(el) - (t == null ? now : tall(t)) : 0;
    const under = rest >= least && rest < row / 2 ? parseFloat(cs.paddingBottom) + rest : null;
    if (t != null || under != null) fixes.push({ from: view.posAtDOM(el, 0), t, under });
  }
  box.remove();
  if (fixes.length) view.dispatch({ effects: setLineTracks.of(Decoration.set(fixes.map(({ from, t, under }) =>
    Decoration.line({ class: t == null ? "" : "cw-lt",
      attributes: { style: [t != null && `--ltrack:${t}em`, under != null && `padding-bottom:${under.toFixed(2)}px !important`].filter(Boolean).join(";") } })
      .range(view.state.doc.lineAt(from).from)), true)) });
}
function setMono(view, on) {
  const st = stOf(view);
  st.want = on;
  clearTimeout(st.swap);
  if (on) clearTimeout(st.dwell);
  if (st.mono === on) return;
  // The font changes at once and the new letters settle in with a short fade; nothing grows, shrinks or slides.
  // (after the current editor update, never inside it: the switch may itself update the editor)
  st.swap = setTimeout(async () => {
    if (st.want !== on) return;
    // A look of the writer's own can wrap the lines anew. With the mouse button still down, the words would move under
    // it and the smallest move of the hand would select from the old place to the new one: it waits for the release.
    if (on && pressing && !matchesReading()) { onRelease = () => { if (st.want) setMono(view, true); }; return; }
    await swapNow(view, on);
    if (st.mono === on && !reducedMotion() && !framed()) view.contentDOM.animate([{ opacity: 0.82 }, { opacity: 1 }], { duration: ADAPT_FADE, easing: "ease-out" });
  }, 0);
}
// Resting on a card switches it. Every caret move starts the wait again, so a held j or k passes through quietly.
function restOn(view) {
  const st = stOf(view);
  clearTimeout(st.dwell);
  st.dwell = setTimeout(() => { st.dwell = 0; if (adaptOn() && focusWithin(view)) setMono(view, true); }, ADAPT_DWELL);
}
// Called when the text settings, the keys or this choice change: cards switch back, or are measured again.
function adaptiveRefresh() {
  if (!cards.size) return;         // start-up, before any card exists (this also runs before this section is set up)
  const on = adaptOn();
  if (on) preloadMono();
  for (const v of allViews()) {
    const st = stOf(v);
    if (!on) {
      clearTimeout(st.dwell); clearTimeout(st.swap);
      if (st.mono || st.want) { st.want = false; swapNow(v, false); }
    } else if (st.mono) swapNow(v, true);
  }
}
// A click is intent: it switches the card at once, also one that already had focus but was still in its wait.
let lastPress = { t: -1e9, el: null };
let pressing = false, onRelease = null;       // the mouse button is down; what waits for it to come up
const matchesReading = () => { const a = loadAdapt(); return a.size == null && a.lh == null && a.track == null; };
const released = () => { pressing = false; const f = onRelease; onRelease = null; f?.(); };
for (const t of ["pointerup", "pointercancel", "dragend", "keydown"]) document.addEventListener(t, released, true);
addEventListener("blur", released);
document.addEventListener("pointerdown", (e) => {
  pressing = true;
  const el = e.target.closest?.("article.day") || null;
  lastPress = { t: performance.now(), el };
  const dom = el?.querySelector(".cm-editor"), v = dom && EditorView.findFromDOM(dom);
  if (v && adaptOn() && focusWithin(v)) setMono(v, true);
}, true);
const adaptiveFont = [lineTracks, monoAttrs, ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.onIn = () => {
      if (!adaptOn()) return;
      const st = stOf(view);
      if (st.mono) { setMono(view, true); return; }     // back before a switch-back happened: stays
      preloadMono();
      const clicked = performance.now() - lastPress.t < 600 && !!lastPress.el?.contains(view.dom);
      if (clicked) { setMono(view, true); return; }
      restOn(view);
    };
    // Focus going to another card or to Settings switches back at once. Focus going nowhere gets a moment first:
    // vim's : line takes focus from the text only after passing through the page itself.
    this.onOut = (e) => {
      if (e.relatedTarget && view.dom.contains(e.relatedTarget)) return;
      // a block's ⋯ menu (a table's, a photo's) belongs to the card: it keeps its font while the menu is open, and
      // is looked at again once the menu closes and focus has settled
      if (e.relatedTarget?.closest?.(".block-menu")) {
        document.addEventListener("blockmenuclose", () => setTimeout(() => {
          if (!focusWithin(view)) { clearTimeout(stOf(view).dwell); setMono(view, false); }
        }, 0), { once: true });
        return;
      }
      setTimeout(() => {
        if (focusWithin(view)) return;
        clearTimeout(stOf(view).dwell);
        setMono(view, false);
      }, e.relatedTarget ? 0 : 120);
    };
    this.onMode = (e) => { if (e.mode === "insert" && adaptOn() && focusWithin(view)) setMono(view, true); };
    view.dom.addEventListener("focusin", this.onIn);
    view.dom.addEventListener("focusout", this.onOut);
  }
  update(u) {
    // vim's insert mode and any edit are a clear sign of writing: the card switches at once
    const cm = usesVim() ? getCM(u.view) : null;
    if (cm !== this.cm) { this.cm?.off?.("vim-mode-change", this.onMode); this.cm = cm; cm?.on("vim-mode-change", this.onMode); }
    const st = stOf(u.view);
    if (st.want || !(u.docChanged || (u.selectionSet && st.dwell)) || !adaptOn() || !focusWithin(u.view)) return;
    if (u.docChanged) setMono(u.view, true); else restOn(u.view);
  }
  destroy() {
    const st = stOf(this.view);
    clearTimeout(st.dwell); clearTimeout(st.swap);
    this.view.dom.removeEventListener("focusin", this.onIn);
    this.view.dom.removeEventListener("focusout", this.onOut);
    this.cm?.off?.("vim-mode-change", this.onMode);
  }
})];
// Settings → Keys, shown with vim: Same font / Monospaced, the four monos and the writer's own, the weight, the finer
// choices behind "Fine-tune", and a small reading / editing preview drawn exactly as the page draws a card.
// Picking a font, a weight or a size also turns Monospaced on: that is what the click asks for.
const ADAPT_SAMPLE = "Then the bakery opened and the smell pulled me back into the day. Bought two cardamom buns.";
const WEIGHT_ROW = { 300: "Light", 400: "Regular", 500: "Medium", 700: "Bold" };
const pvWaited = new Set();
const adaptPick = (patch) => { setAdapt({ ...patch, on: true }); renderAdaptive(keysMode()); };
function renderAdaptive(mode) {
  const box = $("#adapt");
  box.hidden = mode !== "vim";
  if (box.hidden) return;
  const a = loadAdapt(), already = readsMono(), name = readingFont().name;
  segRadios($("#adapt-on"), [["same", "Same font"], ["mono", "Monospaced"]], a.on ? "mono" : "same", "ad", (v) => setAdapt({ on: v === "mono" }));
  segRadios($("#adapt-monos"), [...ADAPT_MONOS.map(([k, label]) => [k, label, "font", "", FONTS[k].css]), ["own", "Your own…", "font own"]], a.mono, "am",
    (v) => (v === "own" ? pickOwnFont() : setAdapt({ mono: v, on: true })));
  renderOwnTile($('#adapt-monos [data-key="am-own"]'), a.own, a.own && monoCss("own"),
    !a.own ? "Any font on this PC" : !drawable([a.own])[0] ? "Not on this PC now: IBM Plex Mono stands in"
      : !sameWidths(a.own) ? "Not monospaced, so letters won't line up" : a.mono === "own" ? "Change…" : "Your own");
  box.classList.toggle("off", !a.on || already);
  $("#adapt-desc").textContent = already ? "The card you are in can switch to a monospaced font; the others stay in your reading font."
    : `The card you are in can switch to a monospaced font; the others stay in ${name}.`;
  // only the weights the font has; one picked for another font shows as the nearest of these
  const has = MONO_WEIGHTS.filter((w) => monoFit(a.mono, w) === w);
  segRadios($("#mono-weight"), [["match", "Match"], ...has.map((w) => [w, WEIGHT_ROW[w]])], a.weight === "match" ? "match" : monoFit(a.mono, a.weight), "mw",
    (v) => setAdapt({ weight: v, on: true }));
  // matched on the sentence itself (repeated, so the measure is long enough to stand on its own)
  const m = already ? null : monoLook(Array(5).fill(ADAPT_SAMPLE).join(" "));
  renderFine(a, m);
  $("#adapt-note").textContent = already ? "Your font is already monospaced, so the card you edit stays as it is."
    : m && !m.fit ? "With a size or spacing of its own, the text can wrap differently when you click in or out. The line you are on stays where it is."
    // a small reading size in a narrow font can need a mono smaller than 14 px, which the page never draws: then say so
    : m && m.track <= MONO_TIGHTEST + 0.001 ? `At ${text.size} px the monospaced text can't get as narrow as ${name}, so some lines will break differently. A larger size keeps them in place.`
    : "Sized so your paragraphs keep their height: the page never moves when you click in or out.";
  renderAdaptPreview(m);
  // the first time Settings opens the mono may still be loading: measure again once it is there
  const spec = `${monoWeight(a.mono)} ${monoCss(a.mono)}`, wait = pvWaited.has(spec) ? null : monoReady(a.mono);
  if (wait) pvWaited.add(spec);
  if (wait) wait.then(() => { if (!$("#adapt").hidden) renderAdaptive(keysMode()); }).catch(() => {});
}
// The same sentence on both sides, in the page's own sizes. The box is as tall as the reading side, up to a limit, and
// longer text fades out at its end, so nothing below moves while a slider does.
const PV_TALLEST = 176;
function renderAdaptPreview(m) {
  const r = $("#adapt-pv .r p"), w = $("#adapt-pv .w p");
  r.textContent = w.textContent = ADAPT_SAMPLE;
  const serif = { fontFamily: readingFont().css, fontWeight: String(text.weight), fontSize: `${text.size}px`, letterSpacing: `${text.track}em`,
    lineHeight: `${text.size * text.lh}px` };
  Object.assign(r.style, serif);
  Object.assign(w.style, m ? { fontFamily: m.css, fontWeight: String(m.weight), fontSize: `${m.size}px`, letterSpacing: `${m.track}em`, lineHeight: `${m.line}px` } : serif);
  const tall = (el) => el.getBoundingClientRect().height, goal = tall(r);
  if (!goal) return;                                   // the pane is not on screen
  if (m?.fit && Math.abs(tall(w) - goal) >= 1) {       // as fitLines does for a paragraph on the page
    const t = fitTrack((em) => { w.style.letterSpacing = `${em}em`; return tall(w); }, goal, m.track);
    w.style.letterSpacing = `${t ?? m.track}em`;
  }
  const room = Math.min(goal, PV_TALLEST);
  $("#adapt-pv").style.setProperty("--pv", `${room}px`);
  for (const p of [r, w]) p.parentNode.classList.toggle("more", tall(p) > room + 1);
}
// "Your own…" under the other fonts, here and in the Text section: once a font is picked, its name in its own letters
// and what there is to know about it.
function renderOwnTile(b, own, css, sub) {
  if (!b.querySelector(".nm")) {
    b.firstChild.replaceWith(Object.assign(document.createElement("span"), { className: "nm" }), Object.assign(document.createElement("span"), { className: "sub" }));
    b.setAttribute("aria-haspopup", "dialog"); b.setAttribute("aria-expanded", "false");
  }
  const nm = b.querySelector(".nm");
  nm.textContent = own || "Your own…";
  if (b.dataset.css !== css) { b.dataset.css = css; nm.style.fontFamily = css; }
  b.classList.toggle("none", !own);
  b.querySelector(".sub").textContent = sub;
}
function pickOwnFont() {
  const a = loadAdapt();
  if (a.own) setAdapt({ mono: "own", on: true });      // the one picked before is back at once; the list can change it
  openFontPicker({ host: dlg, anchor: $('#adapt-monos [data-key="am-own"]'), current: a.own, mono: true, onPick: (own) => adaptPick({ mono: "own", own }) });
}
// Size, line spacing and letter spacing. On Match a knob rests, quietly, where the page's own match is.
function renderFine(a, m) {
  const box = $("#mono-fine");
  if (!box.firstChild) for (const [k, label, min, max, step] of MONO_SLIDERS) {
    const id = `mf-${k}`;
    const l = document.createElement("label"); l.htmlFor = id; l.textContent = label;
    const r = Object.assign(document.createElement("input"), { type: "range", id, min, max, step });
    r.oninput = () => adaptPick({ [k]: +r.value });
    const o = document.createElement("output"); o.htmlFor = id;
    const b = document.createElement("button"); b.type = "button"; b.className = "reset"; b.id = `${id}-match`; b.textContent = "Match";
    b.setAttribute("aria-label", `${label}: match the reading font`);
    b.onclick = () => { setAdapt({ [k]: null }); renderAdaptive(keysMode()); };
    box.append(l, r, o, b);
  }
  const page = { size: m?.size ?? text.size, lh: m ? m.line / m.size : text.lh, track: m?.track ?? 0 };
  for (const [k, , , , , fmt] of MONO_SLIDERS) {
    const r = $(`#mf-${k}`), own = a[k] != null, v = own ? a[k] : page[k];
    r.value = v; r.classList.toggle("match", !own);
    r.style.setProperty("--f", String((r.value - r.min) / (r.max - r.min) || 0));
    r.nextElementSibling.textContent = fmt(v);
    r.setAttribute("aria-valuetext", own ? fmt(v) : `Match, ${fmt(v)}`);
    $(`#mf-${k}-match`).setAttribute("aria-pressed", String(!own));
  }
  const set = MONO_SLIDERS.filter(([k]) => a[k] != null);
  $("#mono-sum").textContent = box.hidden ? set.map(([k, , , , , fmt]) => (k === "lh" ? `${fmt(a[k])} lines` : fmt(a[k]))).join(" · ") : "";
  $("#mono-reset").disabled = !set.length && a.weight === "match";
}
$("#mono-fold").onclick = () => {
  const box = $("#mono-fine"), show = box.hidden;
  box.hidden = !show;
  $("#mono-fold").setAttribute("aria-expanded", String(show));
  renderAdaptive(keysMode());
  // the sliders and the preview they change, in view together
  if (show) $("#adapt-note").scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "instant" : "smooth" });
};
$("#mono-reset").onclick = () => { setAdapt(MONO_MATCH); renderAdaptive(keysMode()); $("#mono-fold").focus({ preventScroll: true }); };

// ---------------- the writing cursor, gliding unless asked not to (Settings → Text → "Cursor while writing") ----------------
const smoothCursor = smoothCaret({
  on: () => text.caret === "smooth" && !reducedMotion(),
  mode: (view) => { const k = keysMode(); return k === "emacs" || (k === "vim" && !getCM(view)?.state.vim?.insertMode) ? "block" : "line"; },
  look: (view) => adaptState.get(view)?.paint || null,
});

// ---------------- Kept: one page for what stays (src/kept.js) ----------------
// It is written in the days' own editor (addEntry), without what belongs to a day: the questions, "New entry", a card
// taken away when emptied, the adaptive font, and the room a day keeps on the page around the cursor.
let keptSaid = 0;
const keptDay = () => focusedEntry() || (lastView?.dom.isConnected && entryOf(lastView)) || cards.get(today)?.entries.at(-1) || null;
const keptPage = kept({
  followRoom,
  extensions: () => [
    blockKeys, slashKeys, formatKeys, blockExtensions(), markTyped,
    Prec.highest(keymap.of([
      { key: "Enter", run: listEnter },
      { key: "Tab", run: (v) => shiftItems(v, 1) },
      { key: "Shift-Tab", run: (v) => shiftItems(v, -1) },
      { key: "Backspace", run: listBackspace },
      { key: "ArrowDown", run: screenMove(true) },
      { key: "ArrowUp", run: screenMove(false) },
      { key: "Shift-ArrowDown", run: screenMove(true, true) },
      { key: "Shift-ArrowUp", run: screenMove(false, true) },
      { key: "Ctrl-n", run: emacsLine(true) },
      { key: "Ctrl-p", run: emacsLine(false) },
    ])),
    vimKeys.of(keyExt()), drawSelection({ cursorBlinkRate: 1100 }), fullSelection, styling, undoSteps(), baseKeys.of(baseKeymap()), EditorView.lineWrapping,
    EditorView.theme({      // (as a day's card)
      "&": { backgroundColor: "transparent", fontSize: "var(--size)" },
      ".cm-scroller": { fontFamily: "var(--text)", lineHeight: "var(--lh)", overflow: "visible" },
      "&.cm-focused": { outline: "none" },
      ".cm-cursor, .cm-dropCursor": { borderLeft: "2.5px solid var(--accent)", marginLeft: "-1px" },
    }),
    tables, listCursor, openedLines, preview, smoothCursor, slashMenu,
    EditorView.editorAttributes.of(({ state }) => (noLetter(state) ? { class: "cw-no-letter" } : null)),
  ],
  keysMode, showMode, toast, reduced: reducedMotion, mode: (m) => setMode(usesVim() ? m : "plain"),
  up: (v, p) => { const c = v.coordsAtPos(p), l = v.state.doc.lineAt(p); return c ? nextScreenPos(v, p, false, c.left) : l.number > 1 ? l.from - 1 : null; }, today: () => today || localToday(), saving: () => saving, diary: () => diaryId,
  // a key's sound, and writing in the lists quiets a scene as writing in a day does (the Terminal's screen hears the keys
  // itself, and its afterglow is for the days)
  typed: (u) => { keySound(); if (!move.running().startsWith("terminal")) move.edited(u, null); },
  day: () => { const e = keptDay(); return e && { view: e.view, date: e.day.date }; },
  go: (date) => openDay(date),
  say: (t) => { status(t); clearTimeout(keptSaid); keptSaid = setTimeout(() => status(), 2600); },
  focusDay: () => { const e = keptDay(); if (e) { e.view.focus(); showMode(e.view); } },
  left: () => (cards.get(today)?.entries.at(-1).el || daysEl).getBoundingClientRect().left,
  size: () => text.size,
  blocked: () => dlg.open || daysEl.hidden,
});
keptPage.tipped(aiWord, () => (ai && !settings.ai ? "Turn questions on in Settings" : "Open the AI settings"), () => "");
// "Days" beside "Notes": the timeline by the pointer, seen in every style and in a diary of one day too
const daysWord = Object.assign(document.createElement("button"), { type: "button", className: "kp-word dt-word", textContent: "Days" });
daysWord.setAttribute("aria-expanded", "false");
$("#bar .kp-word").after(daysWord);
daysWord.onmousedown = (e) => e.preventDefault();
daysWord.onclick = () => timeline.toggle();
new MutationObserver(() => daysWord.setAttribute("aria-expanded", String(timeline.isOpen()))).observe(document.documentElement, { attributeFilter: ["data-dt"] });
keptPage.tipped(daysWord, () => (timeline.isOpen() ? "Close" : "Go to any day"), () => (keysMode() === "emacs" ? "" : "Ctrl+G"));
keptPage.tipped($("#open-settings"), () => "Open settings", () => "Ctrl+,");        // (as the word "Notes" beside it has)
// "Keep this" in the ⋯ of a table or a photo of a day
keepHost({ can: (view) => !!cardOf(view)?.date, keep: (view, words, by) => keptPage.keepLine(words, cardOf(view).date, (by || view.dom).getBoundingClientRect()) });

// ---------------- start ----------------
async function start() {
  ping(true); setInterval(() => { ping(); checkDay(); }, 60000);
  // The diary never waits for the AI: its first answer looks the graphics card up, which can take seconds.
  // (the window says its number as it opens: a write still on its way from a window since closed is not written after this)
  const [r] = await Promise.all([fetch("/api/days?limit=10", { headers: { "x-cw-seq": String(saving.numbers.next()) } }).then((a) => a.json()), syncPrefs()]);
  loadSettings();
  today = r.today; older = r.older; daysEl.dataset.weekBefore = r.weekBefore || 0; diaryId = r.diary || "";
  // Days with a copy put aside in this browser that the server did not send: a day of the stretch read here that has
  // no file (its file went with its last word, or was never written) gets its card, and its words back from the copy;
  // one further back is written from its copy without a card (recover).
  const sent = new Set(r.days.map((d) => d.date)), far = [];
  const first = r.days[0]?.date;
  for (const { date: d, words } of asideDays(localStorage, diaryId)) {
    if (sent.has(d) || d === today) continue;
    if (words && d < today && (!r.older || (first && d > first))) r.days.push({ date: d, text: "", labels: r.spanLabels?.[d] || [] });
    else far.push(d);
  }
  r.days.sort((a, b) => (a.date < b.date ? -1 : 1));
  renderBatch(r.days, r.spanLabels, r.todayLabels, false);
  far.forEach(recover);
  status();
  if ("new" in document.documentElement.dataset) begin();
  requestAnimationFrame(() => {
    focusCard(today, "end", true); buildRail(); editingLabel(); opened(); move.update();
    // Photos of today and the days before arrive after this, and make the page longer: the end of today stays in view.
    const c = cards.get(today);
    if (c) keepPlace(() => landing(c.el, "end"), 15000);
  });
  new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadOlder(); }, { rootMargin: "400px 0px 0px 0px" }).observe($("#top"));
}
// The opening page stays until the days are drawn in their own font, and long enough for the stroke to be
// written; then its light grows and the page fades in. Today's card already has the caret, so typing early is never lost.
const OPENING_MIN = 900, WRITTEN = 2100;       // ms on this page at least; ms from the first stroke at least (1550 to write it, and a rest)
// The first start (src/first.js). The words stand at one height in every look, so that a look changes round them; a day
// that is long already only stays in sight.
function begin() {
  const card = () => cards.get(today);
  const level = (why) => {
    const { view } = card().entries.at(-1);
    daysEl.style.paddingTop = "0px";
    const at = card().entries[0].view.contentDOM.getBoundingClientRect().top + scrollY, top = Math.max(at, lineTop());
    if (cards.size === 1 && top + view.documentTop + view.contentHeight + scrollY - at <= innerHeight - edges().bar) {
      letGo(); daysEl.style.paddingTop = `${top - at}px`; scrollTo(0, 0);
    } else { daysEl.style.paddingTop = ""; if (why === "size") followLine(view); }
  };
  first = firstStart({ looks: STYLES, now: styleChoice, typing: loadTyping, show: showLook, level, setPref,
    empty: () => card().entries.every((e) => !e.view.state.doc.length),
    focus: () => { const { view } = card().entries.at(-1); view.focus(); followLine(view); },
    say: (t) => { status(t); clearTimeout(keptSaid); keptSaid = setTimeout(() => status(), 6000); } });
  requestAnimationFrame(() => requestAnimationFrame(level));       // (once start() has put today in its place)
}
async function opened() {
  const el = $("#opening"), wait = (ms) => new Promise((done) => setTimeout(done, ms));
  if (!el) return;
  await Promise.race([document.fonts?.ready, wait(1500)]);
  window.__cwPainted?.();                      // the app may show its window now, and says when it does
  const [from, before] = window.__cwWent ? await window.__cwWent : [0, -parseFloat(el.style.getPropertyValue("--o-skip")) || 0];
  await wait(from + Math.max(OPENING_MIN, WRITTEN - before) - performance.now());
  el.classList.add("awake");
  await wait(220);
  el.classList.add("gone");
  if (terminal() || almanac()) play("open");
  await wait(terminal() ? 620 : framed() && !reducedMotion() ? (loom() ? 880 : 860) : 320);
  el.remove();
  first?.up();
}
start().catch((e) => {
  console.error(e);
  const msg = $("#opening-msg");
  if (msg) msg.textContent = "The diary could not open. Close the window and open it again.";
});
