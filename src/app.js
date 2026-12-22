import { EditorView, keymap, Decoration, ViewPlugin, WidgetType, placeholder, drawSelection } from "@codemirror/view";
import { EditorState, Compartment, Prec, StateField, StateEffect, RangeSetBuilder } from "@codemirror/state";
import { history, defaultKeymap, historyKeymap } from "@codemirror/commands";
import { autocompletion } from "@codemirror/autocomplete";
import { vim, Vim, getCM } from "@replit/codemirror-vim";

// ---------------- settings ----------------
const PAUSE_MS = 4000;          // stillness before the AI may ask
const SAVE_MS = 700;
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
};
const TEXT_DEFAULTS = { font: "literata", weight: 400, size: 19, lh: 1.65, track: 0, para: 0.7, col: 720, ink: "regular", align: "left",
  cursor: "soft" };
// The weight a font can really draw: any value in its range, or only its fixed weights (Courier Prime: 400 and 700).
function fitWeight(font, w) {
  const f = FONTS[font];
  if (f.steps) return f.steps.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
  return Math.min(Math.max(Math.round(w), 200), f.max);
}
// [key, label, min, max, step, how the value reads]
const WEIGHT_NAMES = { 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black" };
const SLIDERS = [
  ["weight", "Weight", 200, 900, 1, (v) => (WEIGHT_NAMES[v] ? `${v} ${WEIGHT_NAMES[v]}` : String(v))],
  ["size", "Size", 14, 30, 0.5, (v) => `${v} px`],
  ["lh", "Line height", 1.2, 2.4, 0.05, (v) => v.toFixed(2)],
  ["track", "Letter spacing", -0.03, 0.12, 0.005, (v) => `${v > 0 ? "+" : ""}${v.toFixed(3)} em`],
  ["para", "Paragraph gap", 0, 2, 0.05, (v) => `${v.toFixed(2)} lines`],
  ["col", "Page width", 480, 1100, 10, (v) => `${v} px`],
];
function loadText() {
  let t = {};
  try { t = JSON.parse(localStorage.getItem("diary.text") || "{}"); } catch { /* broken value: use defaults */ }
  const old = localStorage.getItem("diary.font");          // the font from before there was a Text section
  if (!t.font && old && FONTS[old]) t.font = old;
  t = { ...TEXT_DEFAULTS, ...t };
  if (!FONTS[t.font]) t.font = TEXT_DEFAULTS.font;
  for (const [k, , min, max] of SLIDERS) t[k] = Math.min(Math.max(+t[k] || TEXT_DEFAULTS[k], min), max);
  t.weight = fitWeight(t.font, t.weight);
  if (!["soft", "block", "line"].includes(t.cursor)) t.cursor = TEXT_DEFAULTS.cursor;
  return t;
}
let text = loadText();
function applyText() {
  const r = document.documentElement, f = FONTS[text.font];
  r.style.setProperty("--text", f.css);
  r.style.setProperty("--w", String(text.weight));
  r.style.setProperty("--size", `${text.size}px`);
  r.style.setProperty("--lh", String(text.lh));
  r.style.setProperty("--track", `${text.track}em`);
  r.style.setProperty("--para", String(text.para));
  r.style.setProperty("--col", `${text.col}px`);
  r.dataset.ink = text.ink; r.dataset.align = text.align; r.dataset.cursor = text.cursor;
  for (const c of cards.values()) c.view.requestMeasure();   // CodeMirror re-measures lines for the new metrics
}
// Choices are kept in two places: this webview's storage (instant at start) and the diary's own prefs file on disk
// (the server's /api/prefs), so they survive a new browser profile or the desktop app.
const PREF_KEYS = ["diary.text", "diary.theme", "diary.whisperHints", "diary.keys"];
// Vim keys are a choice, off unless picked in Settings → Keys. A compartment swaps them in and out of every open day.
const vimKeys = new Compartment();
const usesVim = () => localStorage.getItem("diary.keys") === "vim";
function applyKeys() {
  const on = usesVim();
  for (const c of cards.values()) {
    c.view.dispatch({ effects: vimKeys.reconfigure(on ? vim() : []) });
    if (on) watchVim(c.view);
  }
  const f = [...cards.values()].find((c) => c.view.hasFocus);
  if (f) showMode(f.view); else setMode(on ? "normal" : "plain");
}
function watchVim(view) {
  const cm = getCM(view);
  if (cm && !cm.__qdWatched) { cm.__qdWatched = true; cm.on("vim-mode-change", (e) => { if (view.hasFocus) setMode(e.mode, e.subMode); }); }
}
function setPref(key, value) {
  localStorage.setItem(key, value);
  fetch("/api/prefs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ [key]: value }) })
    .catch(() => {});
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
  if (changed) { text = loadText(); applyText(); applyTheme(); applyKeys(); }
}
function saveText() { setPref("diary.text", JSON.stringify(text)); }
function setText(patch) {
  text = { ...text, ...patch };
  text.weight = fitWeight(text.font, text.weight);
  saveText(); applyText();
}
const daysEl = $("#days");
const cards = new Map();        // date -> { view, el, timer, asked: [] }
let today = "";
let older = false;
let firstDate = null;
let loadingOlder = false;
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
  ignoreEvent() { return this.kind !== "memory"; }
}
class Pause extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement("span"); s.className = "pause-dots"; s.textContent = "· · ·"; s.setAttribute("aria-label", "pause"); return s; }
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
const TASK = /^- \[( |x|X)\]\s?/;
const hide = Decoration.replace({});
const lineDeco = (cls) => Decoration.line({ class: cls });
const CALLOUT = /^>\s*\[!(feel|memory|q|private)\]\s?/i;

function buildPreview(view) {
  const b = new RangeSetBuilder();
  const focusLine = view.hasFocus ? view.state.doc.lineAt(view.state.selection.main.head).number : -1;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      const t = line.text;
      const editing = line.number === focusLine;
      let m;
      if ((m = /^#{1,3}\s+/.exec(t))) {
        b.add(line.from, line.from, lineDeco("cm-h"));
        if (!editing) b.add(line.from, line.from + m[0].length, hide);
      } else if ((m = CALLOUT.exec(t))) {
        const kind = m[1].toLowerCase();
        b.add(line.from, line.from, lineDeco(`cm-c-${kind}`));
        if (!editing) {
          const arg = kind === "memory" ? (t.slice(m[0].length).match(/\d{4}-\d{2}-\d{2}/) || [""])[0] : "";
          if (kind === "memory") b.add(line.from, line.to, Decoration.replace({ widget: new Tag(kind, arg) }));
          else b.add(line.from, line.from + m[0].length, Decoration.replace({ widget: new Tag(kind, arg) }));
        }
      } else if ((m = /^~\s*/.exec(t)) && t.length > m[0].length) {
        b.add(line.from, line.from, lineDeco("cm-meta"));
        if (!editing) b.add(line.from, line.from + m[0].length, hide);
      } else if ((m = TASK.exec(t))) {
        const done = m[1] !== " ";
        b.add(line.from, line.from, lineDeco(done ? "cm-task cm-task-done" : "cm-task"));
        b.add(line.from, line.from + m[0].length, Decoration.replace({ widget: new Check(done, line.from) }));
      } else if (/^-{3,}\s*$/.test(t)) {
        b.add(line.from, line.from, lineDeco("cm-pause"));
        if (!editing) b.add(line.from, line.to, Decoration.replace({ widget: new Pause() }));
      } else if (!t.trim() && !editing) {
        b.add(line.from, line.from, lineDeco("cm-blank"));
      }
      pos = line.to + 1;
    }
  }
  return b.finish();
}
const preview = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = buildPreview(v); }
  update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) this.decorations = buildPreview(u.view); }
}, { decorations: (v) => v.decorations });

// ---------------- the slash menu: "/" at the start of a line offers the diary's pieces ----------------
const SLASH = [
  { label: "Heading", hint: "##", insert: "## ", icon: '<path d="M6 5v14M18 5v14M6 12h12"/>', words: "title header h" },
  { label: "Feeling", hint: "> [!feel]", insert: "> [!feel] ", icon: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/>', words: "mood emotion callout" },
  { label: "Task", hint: "- [ ]", insert: "- [ ] ", icon: '<rect x="4.5" y="4.5" width="15" height="15" rx="4"/><path d="m8.5 12 2.5 2.5 4.5-5"/>', words: "todo checkbox check" },
  { label: "Memory", hint: "> [!memory] date", insert: () => `> [!memory] ${iso(new Date(Date.now() - 864e5))}`, icon: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>', words: "link day past callout" },
  { label: "Note under the date", hint: "~", insert: "~ ", icon: '<path d="M5 19h14"/><path d="M7 15l9-9 2 2-9 9H7z"/>', words: "place meta where" },
  { label: "Pause", hint: "---", insert: "---\n", icon: '<path d="M7 12h.01M12 12h.01M17 12h.01"/>', words: "break divider breath rule" },
  { label: "Private day", hint: "> [!private]", insert: "> [!private]\n", icon: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', words: "lock secret hide callout" },
];
function slashSource(ctx) {
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = ctx.state.sliceDoc(line.from, ctx.pos);
  const m = /^(\s*)\/([\w ]*)$/.exec(before);
  if (!m) return null;
  const q = m[2].trim().toLowerCase();
  // the piece replaces the whole start of the line, indentation included: the diary's pieces start at column 0
  return {
    from: line.from, filter: false,
    options: SLASH.filter((o) => !q || `${o.label} ${o.words}`.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)))
      .map((o) => ({
        label: o.label, detail: o.hint, type: "slash",
        apply: (view, _c, f, to) => {
          const text = typeof o.insert === "function" ? o.insert() : o.insert;
          view.dispatch({ changes: { from: f, to, insert: text }, selection: { anchor: f + text.length } });
        },
        icon: o.icon,
      })),
  };
}
const slashMenu = autocompletion({
  override: [slashSource], icons: false, activateOnTyping: true, closeOnBlur: true, maxRenderedOptions: 12,
  tooltipClass: () => "slash-menu", optionClass: () => "slash-item",
  addToOptions: [{ position: 20, render: (c) => { const s = document.createElement("span"); s.className = "slash-icon"; s.innerHTML = svg(c.icon, "currentColor", 16); return s; } }],
});

// ---------------- the whisper (one question under the current line) ----------------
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

// The first few questions show their keys; after that the keys appear only on hover.
const HINTS_SHOWN = "diary.whisperHints";
const setWhisper = StateEffect.define();
class Whisper extends WidgetType {
  constructor(w, faded) { super(); this.w = w; this.faded = faded; }
  eq(o) { return o.w === this.w && o.faded === this.faded; }
  toDOM() {
    const w = this.w;
    const el = document.createElement("aside");
    const seen = +localStorage.getItem(HINTS_SHOWN) || 0;
    el.className = "whisper" + (w.kind === "care" ? " care" : "") + (this.faded ? " faded" : "") + (seen > 5 ? " quiet" : "");
    el.setAttribute("aria-label", w.kind === "care" ? "Where to find help" : "A question from your diary");
    el.innerHTML = w.kind === "care" ? ICON.heart : ICON.q("var(--voice)");
    const box = document.createElement("div");
    if (w.quote) {
      const qt = document.createElement("p"); qt.className = "quote";
      qt.textContent = `${compactDate(w.quote_date)}: “${w.quote}”`;
      box.append(qt);
    }
    const q = document.createElement("p"); q.className = "q";
    if (w.kind === "care") careContent(q); else q.textContent = w.question;
    const hint = document.createElement("p"); hint.className = "hint";
    if (w.quote) {
      const a = document.createElement("button"); a.className = "mem quiet"; a.type = "button";
      a.textContent = `open ${shortDate(w.quote_date)}`;
      a.onmousedown = (e) => { e.preventDefault(); openDay(w.quote_date); };
      hint.append(a);
    }
    for (const [k, t] of w.kind === "care" ? [["Ctrl+E", "close"]] : [["Ctrl+Y", "keep"], ["Ctrl+E", "let it go"]]) {
      const s = document.createElement("span"); const kb = document.createElement("kbd"); kb.textContent = k;
      s.append(kb, ` ${t}`); hint.append(s);
    }
    box.append(q, hint); el.append(box);
    return el;
  }
  ignoreEvent(e) { return !!e.target.closest?.("a, button"); }  // links and buttons inside it work normally
}
// Typing after a question fades it out but keeps its space until the line ends, so the text below never jumps
// while the writer is mid-sentence; Enter, Ctrl-y or Ctrl-e remove it.
const whisperField = StateField.define({
  create: () => null,
  update(val, tr) {
    for (const e of tr.effects) if (e.is(setWhisper)) return e.value;
    if (!val || !tr.docChanged) return val;
    let newline = false;
    tr.changes.iterChanges((a, b, c, d, ins) => { if (ins.toString().includes("\n")) newline = true; });
    if (newline) return null;
    const pos = tr.state.doc.lineAt(Math.min(tr.changes.mapPos(val.pos, -1), tr.state.doc.length)).to;
    return { ...val, pos, faded: true };
  },
  provide: (f) => EditorView.decorations.from(f, (val) =>
    val ? Decoration.set([Decoration.widget({ widget: new Whisper(val.data, !!val.faded), block: true, side: 1 }).range(val.pos)]) : Decoration.none),
});
function announce(text) { const l = $("#live"); l.textContent = ""; setTimeout(() => (l.textContent = text), 50); }

function currentParagraph(state) {
  const doc = state.doc;
  let a = doc.lineAt(state.selection.main.head).number, z = a;
  while (a > 1 && doc.line(a - 1).text.trim()) a--;
  while (z < doc.lines && doc.line(z + 1).text.trim()) z++;
  return { from: doc.line(a).from, to: doc.line(z).to, text: doc.sliceString(doc.line(a).from, doc.line(z).to) };
}

function keepQuestion(view) {
  const w = view.state.field(whisperField);
  if (!w) return false;
  const card = cardOf(view);
  if (w.data.kind === "question") {
    const p = currentParagraph(view.state);
    const insert = `\n\n> [!q] ${w.data.question}`;
    view.dispatch({ changes: { from: p.to, insert }, effects: setWhisper.of(null) });
    if (card) card.asked.push(w.data.question);
  } else view.dispatch({ effects: setWhisper.of(null) });
  return true;
}
function dismiss(view) {
  const w = view.state.field(whisperField);
  if (!w) return false;
  const card = cardOf(view);
  if (card && w.data.question) card.asked.push(w.data.question);
  view.dispatch({ effects: setWhisper.of(null) });
  return true;
}

async function maybeAsk(date) {
  const card = cards.get(date);
  if (!card || !settings.ai) return;
  const v = card.view;
  const shown = v.state.field(whisperField);
  if (!v.hasFocus || (shown && !shown.faded)) return;
  const text = v.state.doc.toString();
  if (text === card.lastAsked) return;
  card.lastAsked = text;
  const focus = currentParagraph(v.state).text;
  status("thinking quietly…");
  try {
    const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ date, text, focus, asked: card.asked }), signal: AbortSignal.timeout(90000) });
    const data = await r.json();
    status(data.error ? "AI unavailable right now" : undefined);
    if (data.kind === "none" || v.state.doc.toString() !== text || !v.hasFocus) return;
    const pos = v.state.doc.lineAt(v.state.selection.main.head).to;
    v.dispatch({ effects: setWhisper.of({ pos, data }) });
    // a question that lands near the bottom would sit in the footer's fade: bring it fully into view
    requestAnimationFrame(() => v.dom.querySelector(".whisper")?.scrollIntoView({ block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
    setPref(HINTS_SHOWN, String((+localStorage.getItem(HINTS_SHOWN) || 0) + 1));
    announce(data.kind === "care" ? "Where to find help is shown below your line." : `Question: ${data.question}`);
  } catch { status("AI unavailable"); }
}

// ---------------- saving ----------------
async function save(date) {
  const card = cards.get(date);
  if (!card) return;
  const text = card.view.state.doc.toString();
  if (text === card.saved) return true;
  status("saving…");
  try {
    const r = await fetch(`/api/day/${date}`, { method: "PUT", body: text });
    if (!r.ok) throw new Error();
    card.saved = text; status();
    return true;
  } catch { status("not saved, will retry"); setTimeout(() => save(date), 3000); return false; }
}

// Saving never waits on the writer: besides the save 0.7 s after typing stops, anything unsaved goes out at once
// when the diary loses focus (Alt+C hides it), is hidden or closes. keepalive lets the request finish after close.
function flushAll() {
  for (const [date, c] of cards) {
    const t = c.view.state.doc.toString();
    if (t === c.saved) continue;
    clearTimeout(c.saveTimer);
    fetch(`/api/day/${date}`, { method: "PUT", body: t, keepalive: t.length < 60000 })
      .then((r) => { if (r.ok) c.saved = t; }).catch(() => { c.saveTimer = setTimeout(() => save(date), 3000); });
  }
}
addEventListener("blur", flushAll);
addEventListener("pagehide", flushAll);
document.addEventListener("visibilitychange", () => { if (document.hidden) flushAll(); });

// ---------------- vim ----------------
function focusCard(date, where = "end") {
  const c = cards.get(date);
  if (!c) return;
  c.el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  c.view.focus();
  const pos = where === "start" ? 0 : c.view.state.doc.length;
  c.view.dispatch({ selection: { anchor: pos } });
}
function sortedDates() { return [...cards.keys()].sort(); }
function step(fromView, dir) {
  const ds = sortedDates();
  const i = ds.indexOf(cardOf(fromView)?.date);
  const j = i + dir;
  if (j >= 0 && j < ds.length) focusCard(ds[j], dir < 0 ? "start" : "start");
  else if (dir < 0 && older) loadOlder().then(() => { const d2 = sortedDates(); const k = d2.indexOf(ds[0]) - 1; if (k >= 0) focusCard(d2[k], "start"); });
}
Vim.defineAction("prevDay", (cm) => step(cm.cm6, -1));
Vim.defineAction("nextDay", (cm) => step(cm.cm6, 1));
Vim.defineAction("toToday", () => focusCard(today));
Vim.mapCommand("[d", "action", "prevDay", {}, { context: "normal" });
Vim.mapCommand("]d", "action", "nextDay", {}, { context: "normal" });
Vim.mapCommand("]D", "action", "toToday", {}, { context: "normal" });
Vim.defineEx("ai", "ai", (cm, p) => {
  // `:ai off` turns the AI off; `:ai` (or `:ai on`) opens Settings to choose a model.
  if ((p.args || [])[0] === "off") {
    postSettings({ model: "off" });
    for (const c of cards.values()) c.view.dispatch({ effects: setWhisper.of(null) });
    toast("AI questions off");
  } else openSettings();
});
Vim.defineEx("font", "font", (cm, p) => {
  // `:font` steps to the next font; `:font mono`, `:font atk`… pick one by the start of its name.
  const arg = ((p.args || [])[0] || "").toLowerCase();
  const keys = Object.keys(FONTS);
  const pick = arg ? keys.find((k) => k.startsWith(arg)) || keys.find((k) => k.includes(arg))
                   : keys[(keys.indexOf(text.font) + 1) % keys.length];
  if (!pick) { toast(`No font "${arg}". Fonts: ${keys.join(", ")}`); return; }
  setText({ font: pick });
  toast(`${FONTS[pick].name} font`);
});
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
  const c = cardOf(cm.cm6);
  if (c) toast((await save(c.date)) ? "Saved" : "Not saved yet, trying again");
});
Vim.defineEx("quit", "q", (cm) => { cm.cm6.contentDOM.blur(); toast("Alt+C hides the diary"); });

// ---------------- cards ----------------
function cardOf(view) { for (const c of cards.values()) if (c.view === view) return c; return null; }

function header(date, labels) {
  const h = document.createElement("h2");
  h.id = `d-${date}`;
  const t = document.createElement("time"); t.dateTime = date; t.textContent = longDate(date);
  h.append(t);
  for (const l of labels || []) { const s = document.createElement("span"); s.className = "label"; s.textContent = l; h.append(s); }
  if (date === today) { const s = document.createElement("span"); s.className = "now label"; s.textContent = "today"; h.append(s); }
  return h;
}

function makeCard(date, text, labels) {
  const el = document.createElement("article");
  el.className = "day" + (date === today ? " today" : "");
  el.dataset.date = date;
  el.setAttribute("aria-labelledby", `d-${date}`);
  el.append(header(date, labels));
  // A click on the card's empty space (below the text) starts writing at the end.
  el.addEventListener("mousedown", (e) => {
    if (e.target.closest(".cm-editor")) return;
    e.preventDefault(); card.view.focus(); card.view.dispatch({ selection: { anchor: card.view.state.doc.length } });
  });
  const card = { date, el, saved: text, asked: [], timer: null, lastAsked: null };
  const view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: text,
      extensions: [
        Prec.highest(keymap.of([
          { key: "Ctrl-y", run: keepQuestion },
          { key: "Ctrl-e", run: dismiss },
        ])),
        vimKeys.of(usesVim() ? vim() : []),
        // CodeMirror draws the selection and the writing cursor itself: vim's visual mode (v, V, Ctrl-v) needs this
        // to show what is selected, and the cursor gets the diary's colour in both themes.
        drawSelection({ cursorBlinkRate: 1100 }),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        EditorView.theme({
          "&": { backgroundColor: "transparent", fontSize: "var(--size)" },
          ".cm-scroller": { fontFamily: "var(--text)", lineHeight: "var(--lh)" },
          "&.cm-focused": { outline: "none" },
          ".cm-cursor, .cm-dropCursor": { borderLeft: "2.5px solid var(--accent)", marginLeft: "-1px" },
        }),
        whisperField,
        preview,
        slashMenu,
        placeholder(date === today ? "Start anywhere." : ""),
        EditorView.contentAttributes.of({ "aria-label": `Entry for ${longDate(date)}` }),
        EditorView.updateListener.of((u) => {
          if (u.focusChanged) { if (u.view.hasFocus) showMode(u.view); editingLabel(); }
          if (!u.docChanged) return;
          clearTimeout(card.saveTimer);
          card.saveTimer = setTimeout(() => save(date), SAVE_MS);
          clearTimeout(card.timer);
          card.timer = setTimeout(() => maybeAsk(date), PAUSE_MS);
          if (date === today) status();
        }),
      ],
    }),
  });
  card.view = view;
  watchVim(view);
  cards.set(date, card);
  return el;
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
  const frag = document.createDocumentFragment();
  let prev = null;
  const list = [...days];
  const nextAfter = prepend ? firstDate : null;
  if (!prepend && !list.find((d) => d.date === today)) list.push({ date: today, text: "", labels: todayLabels });
  for (const d of list) {
    if (prev) { const g = gapEl(prev, d.date, spanLabels); if (g) frag.append(g); }
    frag.append(makeCard(d.date, d.text, d.labels));
    prev = d.date;
  }
  if (prepend && prev && nextAfter) { const g = gapEl(prev, nextAfter, spanLabels); if (g) frag.append(g); }
  if (list.length) firstDate = list[0].date;
  if (prepend) {
    const anchor = $("#top").nextSibling;
    const before = document.documentElement.scrollHeight;
    daysEl.insertBefore(frag, anchor);
    window.scrollBy(0, document.documentElement.scrollHeight - before);
  } else daysEl.append(frag);
}

async function loadOlder() {
  if (!older || loadingOlder || !firstDate) return;
  loadingOlder = true;
  const r = await (await fetch(`/api/days?before=${firstDate}&limit=10`)).json();
  older = r.older;
  if (r.days.length) renderBatch(r.days, r.spanLabels, [], true);
  loadingOlder = false;
}

async function openDay(date) {
  for (let i = 0; i < 40 && !cards.has(date) && older; i++) await loadOlder();
  if (cards.has(date)) focusCard(date, "start");
  else toast(`${longDate(date)} is not in the diary`);
}

// ---------------- bar ----------------
let modeTimer;
let whereText = "";        // "editing Fri 18 Dec" while a past day has focus
function setMode(mode, sub) {
  const m = (mode || "normal").toLowerCase();
  document.documentElement.dataset.mode = m;  // CSS shows the mode (accent dot in insert, placeholder hint)
  $("#mode").textContent = m === "plain" ? "" : (sub ? `${m} ${sub}` : m).toUpperCase();   // no vim: no mode to show
}
function showMode(view) {
  if (!usesVim()) return setMode("plain");
  const v = getCM(view)?.state?.vim; setMode(v?.insertMode ? "insert" : v?.visualMode ? "visual" : "normal");
}
function editingLabel() {
  const c = [...cards.values()].find((x) => x.view.hasFocus);
  whereText = c && c.date !== today ? `editing ${compactDate(c.date)}` : "";
  if (!modeTimerActive) $("#toast").textContent = whereText;
}
function words() { const c = cards.get(today); return c ? (c.view.state.doc.toString().match(/[\p{L}\p{N}']+/gu) || []).length : 0; }
function aiLabel() {
  if (!ai) return "questions unavailable";
  if (ai.external) return "questions on";
  const d = ai.download;
  if (d && d.state === "running") return `questions: downloading ${d.total ? Math.round((d.done / d.total) * 100) : 0}%`;
  return ai.selected && ai.selected !== "off" ? "questions on" : "questions off";
}
function status(msg) { $("#status").textContent = msg || `${words()} words today · ${aiLabel()}`; }
let modeTimerActive = false;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; clearTimeout(modeTimer); modeTimerActive = true;
  modeTimer = setTimeout(() => { modeTimerActive = false; t.textContent = whereText; }, 2500);
}

// ---------------- a new day while the window stays open ----------------
async function checkDay() {
  const now = localToday();
  if (!today || now <= today) return;
  const old = cards.get(today);
  let labels = [];
  try { labels = (await (await fetch("/api/days?limit=1")).json()).todayLabels || []; } catch { /* labels are optional */ }
  if (localToday() !== now || cards.has(now)) return;
  const prev = today;
  today = now;
  if (old) { old.el.classList.remove("today"); old.el.querySelector("h2 .now")?.remove(); save(prev); }
  const g = gapEl(prev, today, {}); if (g) daysEl.append(g);
  daysEl.append(makeCard(today, "", labels));
  // Someone writing past midnight keeps their place (the footer then says "editing Sun 20 Dec");
  // otherwise the new day takes focus.
  const wasWriting = old?.view.hasFocus;
  status(); editingLabel(); placeCal(); buildRail();
  if (!wasWriting) focusCard(today);
}
addEventListener("focus", checkDay);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkDay(); });

// ---------------- settings ----------------
const dlg = $("#settings");
let ai = null;            // last /api/settings answer
let pollTimer = null;
const gb = (n) => `${(+n).toFixed(n < 10 ? 1 : 0)} GB`;

async function loadSettings() {
  try { ai = await (await fetch("/api/settings")).json(); } catch { ai = null; }
  settings.ai = !!ai && (ai.external || (ai.selected && ai.selected !== "off"));
  status();
  if (dlg.open) renderSettings();
  else if (ai?.download?.state === "running") setTimeout(loadSettings, 3000);  // keep the bar's % moving
  return ai;
}
async function postSettings(body, path = "/api/settings") {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) { toast(data.error || "could not change that"); return; }
  ai = data; settings.ai = ai.selected && ai.selected !== "off"; status(); renderSettings();
  if (!dlg.open && ai.download?.state === "running") setTimeout(loadSettings, 3000);
}
// One model row: the choice itself (a radio) and, beside it, a real button for delete/cancel. The second line is
// always rendered (hidden when unused) so rows never change height.
const lastFill = new Map();     // model id -> the download share last drawn
function modelRow({ id, label, name, line, meta, checked, badge, unavailable, busy, progress, action }) {
  const row = document.createElement("div"); row.className = "model-row"; row.dataset.id = id;
  const b = document.createElement("button");
  b.type = "button"; b.className = "model"; b.setAttribute("role", "radio"); b.dataset.key = `m-${id}`;
  b.setAttribute("aria-checked", String(!!checked));
  if (unavailable) b.disabled = true;
  if (busy) b.setAttribute("aria-disabled", "true");
  const n = document.createElement("span"); n.className = "name"; n.textContent = label;
  if (badge) { const s = document.createElement("span"); s.className = "badge"; s.textContent = badge; n.append(s); }
  const m = document.createElement("span"); m.className = "meta"; m.textContent = meta || "";
  const l = document.createElement("span"); l.className = "line"; l.textContent = line;
  b.append(n, m, l);
  // a download draws a thin bar along the row's bottom edge. Settings redraws the rows every second, so the bar
  // starts from where the last one was and glides to the new share instead of jumping.
  if (progress != null) {
    const t = document.createElement("span"); t.className = "track"; t.setAttribute("aria-hidden", "true");
    const f = document.createElement("span"); f.className = "fill" + (progress ? "" : " waiting");
    f.style.width = `${lastFill.get(id) ?? progress}%`; t.append(f); b.append(t);
    lastFill.set(id, progress);
    requestAnimationFrame(() => requestAnimationFrame(() => { f.style.width = `${progress}%`; }));
  } else lastFill.delete(id);
  b.onclick = () => {
    if (unavailable) return;
    if (busy) { toast("A download is running. Cancel it first."); return; }
    if (!checked) postSettings({ model: id });
  };
  const d = document.createElement("button"); d.type = "button"; d.className = "del"; d.dataset.key = `d-${id}`;
  // the link under a row exists only when there is something to do (delete a download, cancel one), so idle
  // rows keep an even 8 px gap
  if (action) {
    d.textContent = action.text; d.onclick = action.run; d.setAttribute("aria-label", `${action.text}: ${label}`);
    row.append(b, d);
  } else row.append(b);
  return row;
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
  const focusKey = dlg.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const box = $("#models"), big = $("#models-big");
  box.textContent = ""; big.textContent = "";
  $("#big").hidden = true;
  $("#idle-section").hidden = !ai || !!ai.external;
  renderTheme();
  if (!ai) { $("#hw").textContent = "The diary server is not answering. Writing still works; questions are off."; return; }
  if (ai.external) { $("#hw").textContent = `Using an external model server (${ai.model}).`; return; }
  const hw = ai.hardware;
  $("#hw").textContent = hw.gpu === "none"
    ? `No graphics card found · ${gb(hw.ram_gb)} memory. The light model runs on the processor.`
    : hw.unified
      ? `${hw.gpu_name} · ${gb(hw.ram_gb)} memory, shared with the graphics card`
      : `${hw.gpu_name} · ${gb(hw.vram_gb)} graphics memory · ${gb(hw.ram_gb)} memory`;
  const d = ai.download;
  const running = d && d.state === "running";
  const pct = d && d.total ? Math.round((d.done / d.total) * 100) : 0;
  const fits = ai.models.filter((m) => m.fits), tooBig = ai.models.filter((m) => !m.fits);
  for (const m of fits) {
    const mine = ai.selected === m.id;
    let meta = m.installed ? `${m.name} · downloaded` : `${m.name} · ${gb(m.size_gb)} download`;
    let action = m.installed && !mine ? { text: "Delete the download", run: () => postSettings({ id: m.id }, "/api/models/delete") } : null;
    if (mine && running) {
      meta = `Downloading ${pct}% of ${gb(d.total / 1e9)}`;
      action = { text: "Cancel download", run: () => postSettings({}, "/api/download/cancel") };
    } else if (mine && d && d.state === "error") meta = "Download failed: pick it again to retry";
    box.append(modelRow({ id: m.id, label: m.label, name: m.name, line: m.line, meta, checked: mine,
      badge: m.recommended ? "Recommended for this PC" : "", busy: running && !mine,
      progress: mine && running ? pct : null, action }));
  }
  box.append(modelRow({ id: "off", label: "Off", line: "No questions. The diary stays a plain diary.",
    checked: !ai.selected || ai.selected === "off", busy: running }));
  if (tooBig.length) {
    $("#big").hidden = false;
    $("#big-title").textContent = `Too big for this PC (${tooBig.length})`;
    for (const m of tooBig) big.append(modelRow({ id: m.id, label: m.label, line: m.reason, meta: m.name, unavailable: true }));
  }
  rovingRadios(box);
  const idle = $("#idle"); idle.textContent = "";
  for (const [v, label] of [[10, "10 minutes"], [30, "30 minutes"], [60, "1 hour"], [0, "Never"]]) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.dataset.key = `i-${v}`;
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String((ai.idle_minutes ?? 30) === v));
    b.onclick = () => postSettings({ idle_minutes: v });
    idle.append(b);
  }
  rovingRadios(idle);
  if (focusKey) dlg.querySelector(`[data-key="${focusKey}"]`)?.focus();
}
// ---------------- theme (auto follows the system) ----------------
const THEMES = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];
function applyTheme() {
  const t = localStorage.getItem("diary.theme") || "auto";
  document.documentElement.dataset.theme = t;
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? "#1C1A17" : "#F2EEE6";
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
applyTheme();
function renderTheme() {
  const box = $("#theme"); box.textContent = "";
  const cur = localStorage.getItem("diary.theme") || "auto";
  for (const [v, label] of THEMES) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.dataset.key = `t-${v}`;
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(cur === v));
    b.onclick = () => { setPref("diary.theme", v); applyTheme(); renderTheme(); dlg.querySelector(`[data-key="t-${v}"]`)?.focus(); };
    box.append(b);
  }
  rovingRadios(box);
}
// ---------------- Settings → Text ----------------
// The sample shows your own latest words (or a stand-in on an empty day), in the text settings as they change.
function renderSample() {
  const s = $("#sample"); s.textContent = "";
  const c = cards.get(today);
  const paras = (c ? c.view.state.doc.toString() : "").split(/\n\s*\n/)
    .map((p) => p.split("\n").filter((l) => !/^\s*(>|#|~|---)/.test(l)).join(" ").trim())
    .filter((p) => p.length > 30);
  const words = paras.length ? paras.slice(-2) : [
    "The rain stopped around six and the street went quiet. I sat by the window longer than I meant to.",
    "Tomorrow I want to call Ana before work, before the day fills up.",
  ];
  const d = document.createElement("p"); d.className = "d"; d.textContent = longDate(today || localToday());
  s.append(d);
  for (const w of words) { const p = document.createElement("p"); p.textContent = w.length > 240 ? `${w.slice(0, 240)}…` : w; s.append(p); }
}
function segRadios(box, items, current, key, onPick) {
  box.textContent = "";
  for (const [v, label, cls] of items) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.dataset.key = `${key}-${v}`;
    if (cls) b.className = cls;
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(current === v));
    b.onclick = () => { onPick(v); renderText(); dlg.querySelector(`[data-key="${key}-${v}"]`)?.focus(); };
    box.append(b);
  }
  rovingRadios(box);
}
function renderText() {
  const f = FONTS[text.font];
  segRadios($("#fonts"), Object.entries(FONTS).map(([k, v]) => [k, v.name, "font"]), text.font, "f", (v) => setText({ font: v }));
  // each font button is drawn in its own face, so the choice is visible before picking
  for (const b of $("#fonts").children) b.style.fontFamily = FONTS[b.dataset.key.slice(2)].css;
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
      r.oninput = () => { setText({ [k]: +r.value }); o.textContent = fmt(text[k]); r.setAttribute("aria-valuetext", o.textContent);
        fillTo(r); $("#text-reset").disabled = isDefaultText(); };
      for (const x of [l, r, o]) box.insertBefore(x, before);
    }
  }
  for (const [k, , , , , fmt] of SLIDERS) {
    const r = $(`#ts-${k}`), o = r.nextElementSibling;
    if (k === "weight") { r.min = f.steps ? f.steps[0] : 200; r.max = f.max; r.step = f.steps ? f.steps[1] - f.steps[0] : 1; }
    r.value = text[k]; o.textContent = fmt(text[k]); r.setAttribute("aria-valuetext", o.textContent); fillTo(r);
  }
  segRadios($("#ink"), [["soft", "Soft"], ["regular", "Regular"], ["strong", "Strong"]], text.ink, "k", (v) => setText({ ink: v }));
  segRadios($("#align"), [["left", "Left"], ["justify", "Justified"]], text.align, "a", (v) => setText({ align: v }));
  $("#text-reset").disabled = isDefaultText();
  renderSample();
  renderKeys();
}
function renderKeys() {
  const on = usesVim();
  segRadios($("#keys"), [["plain", "Standard"], ["vim", "Vim"]], on ? "vim" : "plain", "v", (v) => {
    setPref("diary.keys", v); applyKeys();
  });
  segRadios($("#cursor"), [["soft", "Soft"], ["block", "Block"], ["line", "Line"]], text.cursor, "c", (v) => setText({ cursor: v }));
  $("#cursor-box").hidden = !on;
  $("#keys-note").textContent = on
    ? "Normal, insert and visual modes; :font, :size and :weight work from the command line."
    : "Type straight away. Pick Vim for normal, insert and visual modes.";
}
const isDefaultText = () => Object.keys(TEXT_DEFAULTS).every((k) => text[k] === TEXT_DEFAULTS[k]);
$("#text-reset").onclick = () => { setText({ ...TEXT_DEFAULTS }); renderText(); dlg.querySelector('[data-key="f-literata"]')?.focus(); };

let returnTo = null;       // the day being edited when Settings opened
function openSettings() {
  if (dlg.open) return;
  returnTo = [...cards.values()].find((c) => c.view.hasFocus) || null;
  dlg.showModal(); renderText(); renderSettings(); loadSettings();
  (dlg.querySelector('#fonts [tabindex="0"]') || $("#settings-close")).focus();
  clearInterval(pollTimer); pollTimer = setInterval(loadSettings, 1000);
}
dlg.addEventListener("close", () => {
  clearInterval(pollTimer);
  if (returnTo && cards.get(returnTo.date) === returnTo) returnTo.view.focus(); else focusCard(today);
});
$("#settings-close").onclick = () => dlg.close();
// the footer's Settings button keeps the editor's focus, so closing Settings returns to the same place
$("#open-settings").onmousedown = (e) => e.preventDefault();
$("#open-settings").onclick = () => openSettings();
// Ctrl+, opens Settings, and closes it again (Esc also closes)
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === ",") { e.preventDefault(); if (dlg.open) dlg.close(); else openSettings(); }
});
Vim.defineEx("settings", "settings", () => openSettings());
Vim.defineEx("set", "se", () => openSettings());

const ping = (opened = false) => fetch("/api/ping", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ opened }) }).catch(() => {});

// ---------------- timeline rail (instead of a scrollbar) ----------------
// A thin line down the right edge with a tick for each day written and an accent dot for marked dates. The day
// being read rides the line as words ("Today", "Fri 18 Dec"). Drag the rail to scroll, click a tick to open that
// day, click the date to go back to today. Rail position p of a day = the scroll position at which that day's
// card reaches the reading line, so the date label sits on the tick of the day it names.
const rail = $("#rail"), ticks = $("#ticks"), cal = $("#cal");
const RAIL_TOP = 18, RAIL_BOTTOM = 44 + 18;   // keep clear of the footer bar
const READ_AT = 0.35;                           // the reading line, as a share of the window height
let calShown = "", calIdle;
function scrollRange() { return Math.max(0, document.documentElement.scrollHeight - innerHeight); }
function railLength() { return Math.max(0, innerHeight - RAIL_TOP - RAIL_BOTTOM); }
function dayAtReadingLine() {
  if (scrollY >= scrollRange() - 8 && cards.has(today)) return today;   // at the bottom: today is in view
  const line = innerHeight * READ_AT;
  let best = null;
  for (const date of sortedDates()) if (cards.get(date).el.getBoundingClientRect().top <= line) best = date;
  return best || sortedDates()[0];
}
function railY(docTop) {
  const range = scrollRange();
  const s = Math.min(range, Math.max(0, docTop - innerHeight * READ_AT));
  return range ? (s / range) * railLength() : railLength();
}
function buildRail() {
  ticks.textContent = "";
  const range = scrollRange();
  rail.hidden = range < 40;    // nothing much to scroll: no rail
  if (rail.hidden) return;
  const marked = new Set();
  for (const g of document.querySelectorAll(".gap[data-marks]")) for (const d of g.dataset.marks.split(",")) if (d) marked.add(d);
  const place = (el, top) => { el.style.top = `${railY(top + scrollY)}px`; ticks.append(el); };
  for (const [date, c] of cards) {
    const t = document.createElement("span");
    const labelled = c.el.querySelector("h2 .label:not(.now)");
    t.className = "tick" + (labelled ? " marked" : "") + (date === today ? " now" : "");
    t.title = compactDate(date);
    t.onclick = () => focusCard(date, "start");
    place(t, c.el.getBoundingClientRect().top);
  }
  for (const g of document.querySelectorAll(".gap[data-marks]")) {
    if (!g.dataset.marks) continue;
    const t = document.createElement("span"); t.className = "tick marked gapmark";
    t.title = g.querySelector(".label")?.textContent || "";
    place(t, g.getBoundingClientRect().top);
  }
  placeCal();
}
function placeCal() {
  const range = scrollRange();
  if (rail.hidden) return;
  cal.style.top = `${range ? (scrollY / range) * railLength() : railLength()}px`;
  const date = dayAtReadingLine();
  if (!date || date === calShown) return;
  calShown = date;
  $("#cal-text").textContent = date === today ? "Today" : compactDate(date);
  cal.classList.toggle("today-on", date === today);
  cal.setAttribute("aria-label", `Showing ${longDate(date)}. Back to today`);
}
let calRaf = 0, railTimer = 0;
function onScroll() {
  if (!calRaf) calRaf = requestAnimationFrame(() => { calRaf = 0; placeCal(); });
  rail.classList.add("active");
  clearTimeout(calIdle);
  calIdle = setTimeout(() => rail.classList.remove("active"), 1200);
}
function rebuildRailSoon() { clearTimeout(railTimer); railTimer = setTimeout(buildRail, 150); }
addEventListener("scroll", onScroll, { passive: true });
addEventListener("resize", rebuildRailSoon);
new ResizeObserver(rebuildRailSoon).observe(daysEl);
document.fonts?.ready.then(buildRail);
let drag = null;
rail.addEventListener("pointerdown", (e) => {
  if (e.target.classList.contains("tick")) return;          // ticks are clicked, not dragged
  drag = { y: e.clientY, scroll: scrollY, moved: false, onDate: !!e.target.closest("#cal") };
  rail.setPointerCapture(e.pointerId);
});
rail.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.abs(dy) < 4) return;
  drag.moved = true; rail.classList.add("dragging");
  const len = railLength();
  if (len) scrollTo(0, drag.scroll + dy * (scrollRange() / len));
});
rail.addEventListener("pointerup", (e) => {
  const d = drag; drag = null; rail.classList.remove("dragging");
  if (!d || d.moved) return;
  if (d.onDate) focusCard(today);
  else {   // a click on the bare line jumps there
    const r = rail.getBoundingClientRect();
    scrollTo({ top: ((e.clientY - r.top) / railLength()) * scrollRange(), behavior: "smooth" });
  }
});
rail.addEventListener("pointercancel", () => { drag = null; rail.classList.remove("dragging"); });
cal.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focusCard(today); } });

// ---------------- start ----------------
async function start() {
  ping(true); setInterval(() => { ping(); checkDay(); }, 60000);
  await Promise.all([syncPrefs(), loadSettings()]);
  const r = await (await fetch("/api/days?limit=10")).json();
  today = r.today; older = r.older;
  renderBatch(r.days, r.spanLabels, r.todayLabels, false);
  status();
  requestAnimationFrame(() => { focusCard(today); buildRail(); editingLabel(); });
  new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadOlder(); }, { rootMargin: "400px 0px 0px 0px" }).observe($("#top"));
}
start();
