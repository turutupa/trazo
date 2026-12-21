import { EditorView, keymap, Decoration, ViewPlugin, WidgetType, placeholder } from "@codemirror/view";
import { EditorState, Prec, StateField, StateEffect, RangeSetBuilder } from "@codemirror/state";
import { history, defaultKeymap, historyKeymap } from "@codemirror/commands";
import { vim, Vim, getCM } from "@replit/codemirror-vim";

// ---------------- settings ----------------
const PAUSE_MS = 4000;          // stillness before the AI may ask
const SAVE_MS = 700;
const settings = {
  ai: localStorage.getItem("diary.ai") !== "off",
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
  const arg = (p.args || [])[0];
  settings.ai = arg ? arg === "on" : !settings.ai;
  localStorage.setItem("diary.ai", settings.ai ? "on" : "off");
  if (!settings.ai) for (const c of cards.values()) c.view.dispatch({ effects: setWhisper.of(null) });
  toast(`AI questions ${settings.ai ? "on" : "off"}`); status();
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
function status(msg) { $("#status").textContent = msg || `${words()} words today · AI ${settings.ai ? "on, local" : "off"}`; }
function toast(msg) { const t = $("#toast"); t.textContent = msg; clearTimeout(modeTimer); modeTimer = setTimeout(() => (t.textContent = ""), 2500); }

// ---------------- start ----------------
async function start() {
  const r = await (await fetch("/api/days?limit=10")).json();
  today = r.today; older = r.older;
  renderBatch(r.days, r.spanLabels, r.todayLabels, false);
  status();
  requestAnimationFrame(() => focusCard(today));
  new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadOlder(); }, { rootMargin: "400px 0px 0px 0px" }).observe($("#top"));
}
start();
