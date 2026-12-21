import { EditorView, keymap, Decoration, ViewPlugin, WidgetType, placeholder } from "@codemirror/view";
import { EditorState, Prec, StateField, StateEffect, RangeSetBuilder } from "@codemirror/state";
import { history, defaultKeymap, historyKeymap } from "@codemirror/commands";
import { vim, Vim, getCM } from "@replit/codemirror-vim";

// ---------------- settings ----------------
const PAUSE_MS = 4000;          // stillness before the AI may ask
const SAVE_MS = 700;
const settings = {
  ai: false,              // set from the server's settings at start
  font: localStorage.getItem("diary.font") || "literata",
};
document.documentElement.dataset.font = settings.font;

const $ = (s) => document.querySelector(s);
const daysEl = $("#days");
const cards = new Map();        // date -> { view, el, timer, asked: [] }
let today = "";
let older = false;
let firstDate = null;
let loadingOlder = false;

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
function gapText(after, before) {
  // days strictly between two entries
  const n = Math.round((parse(before) - parse(after)) / 86400000) - 1;
  if (n <= 0) return "";
  if (n === 1) return `${WEEKDAYS[parse(addDays(after, 1)).getUTCDay()]}, nothing written`;
  if (n === 2) return `${WEEKDAYS[parse(addDays(after, 1)).getUTCDay()]} and ${WEEKDAYS[parse(addDays(after, 2)).getUTCDay()]}, nothing written`;
  if (n < 14) return `${n} days, nothing written`;
  if (n < 60) return `${Math.round(n / 7)} weeks, nothing written`;
  return `${Math.round(n / 30)} months, nothing written`;
}

// ---------------- icons ----------------
const svg = (body, color = "currentColor", size = 14) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  feel: svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8"/><path d="M9 9.5h.01M15 9.5h.01"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  q: (c) => svg('<path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 17.5h.01"/>', c, 16),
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
      b.textContent = `${this.arg ? longDate(this.arg) : "a day"} ↗`;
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
      } else if (/^-{3,}\s*$/.test(t)) {
        b.add(line.from, line.from, lineDeco("cm-pause"));
        if (!editing) b.add(line.from, line.to, hide);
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

// ---------------- the whisper (one question under the current line) ----------------
const setWhisper = StateEffect.define();
class Whisper extends WidgetType {
  constructor(w) { super(); this.w = w; }
  eq(o) { return o.w === this.w; }
  toDOM() {
    const w = this.w;
    const el = document.createElement("aside");
    el.className = "whisper" + (w.kind === "care" ? " care" : "");
    el.setAttribute("aria-label", "A question from your diary");
    el.setAttribute("aria-live", "polite");
    el.innerHTML = ICON.q("var(--voice)");
    const box = document.createElement("div");
    const q = document.createElement("p"); q.className = "q";
    if (w.kind === "care") q.textContent = w.text;
    else {
      if (w.quote) {
        q.append(`On ${longDate(w.quote_date)} you wrote: `);
        const s = document.createElement("span"); s.className = "quote"; s.textContent = `“${w.quote}” `;
        q.append(s);
      }
      q.append(w.question);
    }
    const hint = document.createElement("p"); hint.className = "hint";
    if (w.quote) {
      const a = document.createElement("button"); a.className = "mem"; a.type = "button";
      a.textContent = `open ${shortDate(w.quote_date)}`;
      a.onmousedown = (e) => { e.preventDefault(); openDay(w.quote_date); };
      hint.append(a);
    }
    for (const t of w.kind === "care" ? ["Ctrl-e close"] : ["Ctrl-y keep", "Ctrl-e let it go"]) {
      const s = document.createElement("span"); s.textContent = t; hint.append(s);
    }
    box.append(q, hint); el.append(box);
    return el;
  }
  ignoreEvent() { return false; }
}
const whisperField = StateField.define({
  create: () => null,
  update(val, tr) {
    for (const e of tr.effects) if (e.is(setWhisper)) return e.value;
    if (val && tr.docChanged) return null;   // typing lets it fade away
    return val;
  },
  provide: (f) => EditorView.decorations.from(f, (val) =>
    val ? Decoration.set([Decoration.widget({ widget: new Whisper(val.data), block: true, side: 1 }).range(val.pos)]) : Decoration.none),
});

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
  if (!v.hasFocus || v.state.field(whisperField)) return;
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
  } catch { status("AI unavailable"); }
}

// ---------------- saving ----------------
async function save(date) {
  const card = cards.get(date);
  if (!card) return;
  const text = card.view.state.doc.toString();
  if (text === card.saved) return;
  status("saving…");
  try {
    await fetch(`/api/day/${date}`, { method: "PUT", body: text });
    card.saved = text; status();
  } catch { status("not saved, will retry"); setTimeout(() => save(date), 3000); }
}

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
  const arg = (p.args || [])[0];
  settings.font = arg || (settings.font === "literata" ? "newsreader" : "literata");
  document.documentElement.dataset.font = settings.font;
  localStorage.setItem("diary.font", settings.font);
  toast(`font: ${settings.font}`);
});
Vim.defineEx("write", "w", (cm) => { const c = cardOf(cm.cm6); if (c) save(c.date); toast("saved"); });
Vim.defineEx("quit", "q", (cm) => { cm.cm6.contentDOM.blur(); toast("hide the window with your window manager"); });

// ---------------- cards ----------------
function cardOf(view) { for (const c of cards.values()) if (c.view === view) return c; return null; }

function header(date, labels) {
  const h = document.createElement("h2");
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
  el.append(header(date, labels));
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
        vim(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        EditorView.theme({
          "&": { backgroundColor: "transparent", fontSize: "19px" },
          ".cm-scroller": { fontFamily: "var(--serif)", lineHeight: "1.65" },
          "&.cm-focused": { outline: "none" },
        }),
        whisperField,
        preview,
        placeholder(date === today ? "Start anywhere. Press i to write." : ""),
        EditorView.updateListener.of((u) => {
          if (u.focusChanged && u.view.hasFocus) showMode(u.view);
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
  getCM(view)?.on("vim-mode-change", (e) => { if (view.hasFocus) setMode(e.mode, e.subMode); });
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
    s.textContent = `${longDate(d)}: ${ls.join(", ")}`; p.append(s);
  }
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
function setMode(mode, sub) { $("#mode").textContent = (sub ? `${mode} ${sub}` : mode || "normal").toUpperCase(); }
function showMode(view) { const v = getCM(view)?.state?.vim; setMode(v?.insertMode ? "insert" : v?.visualMode ? "visual" : "normal"); }
function words() { const c = cards.get(today); return c ? (c.view.state.doc.toString().match(/[\p{L}\p{N}']+/gu) || []).length : 0; }
function aiLabel() {
  if (!ai) return "AI unavailable";
  if (ai.external) return "AI on";
  const d = ai.download;
  if (d && d.state === "running") return `AI downloading ${d.total ? Math.round((d.done / d.total) * 100) : 0}%`;
  const m = (ai.models || []).find((x) => x.id === ai.selected);
  return m ? `AI: ${m.name}, on this PC` : "AI off · :settings";
}
function status(msg) { $("#status").textContent = msg || `${words()} words today · ${aiLabel()}`; }
function toast(msg) { const t = $("#toast"); t.textContent = msg; clearTimeout(modeTimer); modeTimer = setTimeout(() => (t.textContent = ""), 2500); }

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
function modelButton({ id, name, line, meta, disabled, checked, badge, onDelete }) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "model"; b.setAttribute("role", "radio");
  b.setAttribute("aria-checked", String(!!checked)); b.disabled = !!disabled;
  const n = document.createElement("span"); n.className = "name"; n.textContent = name;
  if (badge) { const s = document.createElement("span"); s.className = "badge"; s.textContent = badge; n.append(s); }
  const m = document.createElement("span"); m.className = "meta"; m.textContent = meta || "";
  const l = document.createElement("span"); l.className = "line"; l.textContent = line;
  b.append(n, m, l);
  if (onDelete) {
    const d = document.createElement("span"); d.className = "del"; d.textContent = "delete the download";
    d.setAttribute("role", "button"); d.tabIndex = 0;
    d.onclick = (e) => { e.stopPropagation(); onDelete(); };
    b.append(d);
  }
  if (!disabled) b.onclick = () => postSettings({ model: id });
  return b;
}
function renderSettings() {
  const box = $("#models"); box.textContent = "";
  if (!ai) { $("#hw").textContent = "The diary server is not answering."; return; }
  if (ai.external) { $("#hw").textContent = `Using an external model server (${ai.model}).`; return; }
  const hw = ai.hardware;
  $("#hw").textContent = hw.gpu === "none"
    ? `No graphics card found · ${gb(hw.ram_gb)} memory. Small models run on the processor.`
    : `${hw.gpu_name} · ${gb(hw.vram_gb)} graphics memory · ${gb(hw.ram_gb)} memory`;
  const dl = ai.download && ai.download.state === "running" ? ai.download : null;
  for (const m of ai.models) {
    const meta = !m.fits ? "" : m.installed ? `downloaded · ${m.runs_on}` : `${gb(m.size_gb)} download · ${m.runs_on}`;
    box.append(modelButton({
      id: m.id, name: m.name, line: m.fits ? m.line : m.reason, meta,
      disabled: !m.fits || !!dl, checked: ai.selected === m.id, badge: m.recommended ? "Recommended for this PC" : "",
      onDelete: m.installed && ai.selected !== m.id ? () => postSettings({ id: m.id }, "/api/models/delete") : null,
    }));
  }
  box.append(modelButton({ id: "off", name: "Off", line: "No questions. The diary stays a plain diary.",
    checked: !ai.selected || ai.selected === "off", disabled: !!dl }));
  const d = ai.download;
  $("#dl").hidden = !d || d.state === "done";
  if (d && d.state !== "done") {
    const pct = d.total ? Math.round((d.done / d.total) * 100) : 0;
    $("#dl-fill").style.width = `${pct}%`;
    $("#dl-text").textContent = d.state === "error" ? `Download failed: ${d.error}` : `Downloading · ${pct}% of ${gb(d.total / 1e9)}`;
  }
  const idle = $("#idle"); idle.textContent = "";
  for (const [v, label] of [[10, "10 minutes"], [30, "30 minutes"], [60, "1 hour"], [0, "never"]]) {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label;
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String((ai.idle_minutes ?? 30) === v));
    b.onclick = () => postSettings({ idle_minutes: v });
    idle.append(b);
  }
}
function openSettings() {
  if (dlg.open) return;
  dlg.showModal(); renderSettings(); loadSettings();
  clearInterval(pollTimer); pollTimer = setInterval(loadSettings, 1000);
}
dlg.addEventListener("close", () => { clearInterval(pollTimer); focusCard(today); });
$("#settings-close").onclick = () => dlg.close();
document.addEventListener("keydown", (e) => { if (e.ctrlKey && e.key === ",") { e.preventDefault(); openSettings(); } });
Vim.defineEx("settings", "settings", () => openSettings());
Vim.defineEx("set", "se", () => openSettings());

const ping = (opened = false) => fetch("/api/ping", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ opened }) }).catch(() => {});

// ---------------- calendar thumb ----------------
// A small tear-off calendar replaces the scrollbar: it rides the right edge with the scroll position, shows the
// day in the middle of the screen, drags like a scroll thumb and jumps back to today on a click.
const cal = $("#cal");
const CAL_TOP = 16, CAL_BOTTOM = 44 + 14; // keep clear of the footer bar
let calShown = "", calIdle;
function dayAtMiddle() {
  const mid = innerHeight / 2;
  let best = null, bestDist = Infinity;
  for (const c of cards.values()) {
    const r = c.el.getBoundingClientRect();
    const d = r.top <= mid && r.bottom >= mid ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
    if (d < bestDist) { bestDist = d; best = c.date; }
  }
  return best;
}
const CAL_H = 28; // fixed in style.css (.cal height); offsetHeight is 0 while hidden
function calTrack() { return Math.max(0, innerHeight - CAL_TOP - CAL_BOTTOM - CAL_H); }
function scrollRange() { return Math.max(0, document.documentElement.scrollHeight - innerHeight); }
function placeCal() {
  const range = scrollRange();
  cal.hidden = range < 40;   // nothing much to scroll: no badge
  const p = range ? scrollY / range : 1;
  cal.style.top = `${CAL_TOP + p * calTrack()}px`;
  const date = dayAtMiddle();
  if (!date || date === calShown) return;
  calShown = date;
  const d = new Date(`${date}T12:00:00`);
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  $("#cal-text").textContent = date === today ? "Today"
    : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
  cal.classList.toggle("today-on", date === today);
  cal.setAttribute("aria-label", `Showing ${longDate(date)}. Back to today`);
}
let calRaf = 0;
function onScroll() {
  if (!calRaf) calRaf = requestAnimationFrame(() => { calRaf = 0; placeCal(); });
  cal.classList.add("active");
  clearTimeout(calIdle);
  calIdle = setTimeout(() => cal.classList.remove("active"), 1200);
}
addEventListener("scroll", onScroll, { passive: true });
addEventListener("resize", onScroll);
document.fonts?.ready.then(placeCal);
let drag = null;
cal.addEventListener("pointerdown", (e) => {
  drag = { y: e.clientY, scroll: scrollY, moved: false };
  cal.setPointerCapture(e.pointerId);
});
cal.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dy = e.clientY - drag.y;
  if (!drag.moved && Math.abs(dy) < 4) return;
  drag.moved = true; cal.classList.add("dragging");
  const track = calTrack();
  if (track) scrollTo(0, drag.scroll + dy * (scrollRange() / track));
});
cal.addEventListener("pointerup", () => {
  const clicked = drag && !drag.moved;
  drag = null; cal.classList.remove("dragging");
  if (clicked) focusCard(today);
});
cal.addEventListener("pointercancel", () => { drag = null; cal.classList.remove("dragging"); });
cal.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focusCard(today); } });

// ---------------- start ----------------
async function start() {
  ping(true); setInterval(() => ping(), 60000);
  await loadSettings();
  const r = await (await fetch("/api/days?limit=10")).json();
  today = r.today; older = r.older;
  renderBatch(r.days, r.spanLabels, r.todayLabels, false);
  status();
  requestAnimationFrame(() => { focusCard(today); placeCal(); });
  new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadOlder(); }, { rootMargin: "400px 0px 0px 0px" }).observe($("#top"));
}
start();
