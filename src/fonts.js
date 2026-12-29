// A font of the writer's own, by family name (Settings → Text and Keys → "Your own…"): making a typed name safe, finding
// out whether this PC can draw it and in which weights, and the picker that lists the installed ones.

// A name as it is kept: one line, no control characters, no quotes around it, a sensible length.
export function cleanFamily(name) {
  if (typeof name !== "string") return "";
  const s = name.replace(/\p{C}+/gu, " ").replace(/\s+/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  return [...s].slice(0, 80).join("").trim();
}
// …and as CSS: a quoted string in which everything but letters, digits, spaces, - and _ is escaped, so no name can end
// the string or the declaration it sits in.
export const cssFamily = (name) => `"${name.replace(/[^\p{L}\p{N} _-]/gu, (c) => `\\${c.codePointAt(0).toString(16)} `)}"`;

const GENERICS = ["serif", "sans-serif", "monospace"];
const LETTERS = "mmmmWWWWiiiilllQgjyRa";
let bench = null;
function widths(rows) {       // [[text, css family]…] → their widths, in one layout
  if (!bench) {
    bench = document.createElement("div");
    bench.setAttribute("aria-hidden", "true");
    bench.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;font-size:72px;letter-spacing:0;font-weight:400;font-style:normal";
    document.body.append(bench);
  }
  const els = rows.map(([text, family]) => {
    const s = document.createElement("span");
    s.style.cssText = "position:absolute;white-space:pre";
    s.style.fontFamily = family; s.textContent = text;
    return s;
  });
  bench.replaceChildren(...els);
  const out = els.map((s) => s.getBoundingClientRect().width);
  bench.replaceChildren();
  return out;
}
// Which of these families the page can really draw. A missing one falls back to the generic font behind it, so it is as
// wide as that one alone in all three; a font that is there differs from at least one.
export function drawable(names) {
  const rows = [...GENERICS.map((g) => [LETTERS, g]), ...names.flatMap((n) => GENERICS.map((g) => [LETTERS, `${cssFamily(n)}, ${g}`]))];
  const w = widths(rows);
  return names.map((_, i) => GENERICS.some((_, g) => Math.abs(w[3 + i * 3 + g] - w[g]) > 0.5));
}
export function sameWidths(name) {
  const [i, m, dot] = widths(["iiiiiiii", "MMMMMMMM", "........"].map((t) => [t, cssFamily(name)]));
  return Math.abs(i - m) < 1 && Math.abs(i - dot) < 1;
}
// How tall a font's letters are drawn, accents and descenders included, in em.
const inks = new Map();
export function inkHeight(name) {
  if (!inks.has(name)) {
    const c = document.createElement("canvas").getContext("2d");
    c.font = `100px ${cssFamily(name)}, monospace`;
    const m = c.measureText("ÅÉÇgjpqy()");
    inks.set(name, (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / 100 || 1.2);
  }
  return inks.get(name);
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
// Whether a font is here and monospaced, remembered until `fresh` asks again (this is looked up on every edit). One of
// the diary's own files counts as here before it has loaded.
const facts = new Map();
export function fontFacts(name, fresh = false) {
  if (fresh) facts.delete(name);
  if (!facts.has(name)) {
    const file = [...document.fonts].some((f) => same(cleanFamily(f.family), name)), here = file || drawable([name])[0];
    facts.set(name, { here, mono: here && !file && sameWidths(name) });
  }
  return facts.get(name);
}
async function present(name) {
  // the diary's own fonts are files that load on first use; one from the PC is there at once
  await Promise.race([document.fonts.load(`400 72px ${cssFamily(name)}`).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  return drawable([name])[0];
}

// The weights of a font: a list of stops, or { min, max } where any weight in between is drawn. An empty list: a single
// weight, but which one is not known. null: nothing is known.
const weight = (w) => Math.min(Math.max(Math.round(w), 100), 900);
export function cleanWeights(v) {
  if (Array.isArray(v)) {
    if (!v.length) return v;
    const list = [...new Set(v.slice(0, 40).filter(Number.isFinite).map(weight))].sort((a, b) => a - b);
    return list.length ? list : null;
  }
  if (!Number.isFinite(v?.min) || !Number.isFinite(v?.max)) return null;
  const min = weight(v.min), max = weight(v.max);
  return min < max ? { min, max } : min === max ? [min] : null;
}
// How a word looks in each of these weights: two weights that give the same string are drawn the same.
function drawings(name, list) {
  const c = Object.assign(document.createElement("canvas"), { width: 420, height: 64 });
  const x = c.getContext("2d", { willReadFrequently: true });
  return list.map((w) => {
    x.clearRect(0, 0, c.width, c.height);
    x.font = `${w} 44px ${cssFamily(name)}, monospace`;
    x.fillText("Handgloves ag 25", 4, 46);
    let h = 0;
    for (const p of new Uint32Array(x.getImageData(0, 0, c.width, c.height).data.buffer)) h = (Math.imul(h, 31) + p) | 0;
    return h;
  });
}
// The weights a font is really drawn in, so that every stop of a slider shows. What the font files say is the start;
// drawing them settles whether the weights between a variable font's named ones exist here, and stands in for the
// files when they say nothing (a font the list misses).
export function drawnWeights(name, listed) {
  const said = cleanWeights(listed);
  if (said?.length) {
    const d = drawings(name, said);
    return said.filter((_, i) => !i || d[i] !== d[i - 1]);
  }
  const { min, max } = said?.min ? said : { min: 100, max: 900 };
  const list = [min, ...[200, 300, 400, 500, 600, 700, 800].filter((w) => w > min && w < max), max], d = drawings(name, list);
  const step = list.findIndex((_, i) => i && d[i] !== d[i - 1]);
  if (step < 0) return said?.min ? [list.includes(400) ? 400 : min] : [];
  const a = list[step - 1], b = list[step];
  if (new Set([d[step - 1], ...drawings(name, [a + (b - a) / 3, b - (b - a) / 3].map(Math.round)), d[step]]).size === 4) {
    let top = list.length - 1;
    while (d[top - 1] === d[top]) top--;
    return { min: a, max: list[top] };
  }
  // Fixed weights: each group that is drawn alike is one of them. The browser takes the nearest lighter weight below
  // 400 and the nearest heavier one above 500, so that is the end of the group the real one is at.
  const groups = [];
  list.forEach((w, i) => (i && d[i] === d[i - 1] ? groups.at(-1).push(w) : groups.push([w])));
  return groups.map((g) => (g.includes(400) ? 400 : g.includes(700) ? 700 : g[0] > 400 ? g[0] : g.at(-1)));
}

let known = null;             // the last list, shown at once while a fresh one is on its way: [{ name, mono, weights }]
async function installed() {
  let list = [];
  try { list = (await (await fetch("/api/fonts")).json()).fonts; } catch { return (known ||= []); }
  const byName = new Map();
  for (const f of Array.isArray(list) ? list : []) {
    const name = cleanFamily(f?.name);
    if (name && !byName.has(name)) byName.set(name, { name, mono: f.mono === true, weights: cleanWeights(f.weights) });
  }
  return (known = [...byName.values()]);
}
// The weights of a font that is here. The list may not have been read yet.
export async function weightsOf(name) {
  if (!known) await installed();
  return drawnWeights(name, known.find((f) => same(f.name, name))?.weights);
}
// The font someone means by a name: the one called so, or else the first on this PC whose name starts so. "" if none.
export async function findFont(typed) {
  const name = cleanFamily(typed);
  if (!name) return "";
  const list = (await installed()).map((f) => f.name), whole = list.find((n) => same(n, name)) || name;
  if (await present(whole)) return whole;
  return list.find((n) => n.toLowerCase().startsWith(name.toLowerCase()) && drawable([n])[0]) || "";
}

const CHECK = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 6.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let open = null;
export const closeFontPicker = () => open?.();
// The picker floats under its button (or above it, where there is more room), inside `host` (the Settings dialog, which
// sits over everything else). It keeps one size whatever it lists. The monospaced fonts stand together under a heading of
// their own, before the others. `mono`: only the monospaced ones are listed, without headings.
// onPick(name) is called only for a font this PC has.
// Each name is drawn in its own letters, and drawing one loads its font. So only the rows in view exist, and only
// then is a listed font tried out: one the page can't draw leaves the list before it is ever shown.
const ROW = 36, SPARE = 2;     // px, as in the CSS; rows kept ready above and below the view
export function openFontPicker({ host, anchor, current, mono = false, onPick }) {
  if (open) { closeFontPicker(); return; }      // a second click on the button puts it away
  const pop = document.createElement("div");
  pop.className = "pop font-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Your own font");
  const input = document.createElement("input");
  Object.assign(input, { type: "text", className: "font-in", placeholder: "Type a font's name", spellcheck: false, autocomplete: "off", maxLength: 80 });
  for (const [k, v] of Object.entries({ role: "combobox", "aria-expanded": "true", "aria-controls": "font-list", "aria-autocomplete": "list",
    "aria-label": "Font name", "aria-describedby": "font-say" })) input.setAttribute(k, v);
  const list = document.createElement("div"); list.className = "font-list"; list.id = "font-list";
  list.setAttribute("role", "listbox"); list.setAttribute("aria-label", mono ? "Monospaced fonts on this PC" : "Fonts on this PC");
  const say = document.createElement("p"); say.className = "font-say"; say.id = "font-say"; say.setAttribute("role", "status");
  pop.append(input, list, say);

  let rows = [], at = -1, loading = !known, busy = false;      // rows: [{ name, typed, group } or { head }], drawn or not
  const drawn = new Map(), tried = new Map();      // row → its element; name → whether this PC draws it
  const HELP = "Enter picks it, Esc keeps the font you have.";
  const tell = (text, bad = false) => { say.textContent = text; say.classList.toggle("bad", bad); };
  const spacer = document.createElement("div"); spacer.setAttribute("role", "presentation");      // as tall as all the rows
  const none = document.createElement("p"); none.className = "font-none";
  const element = (r) => {
    if (r.head) return Object.assign(document.createElement("div"), { className: "font-head", role: "presentation", textContent: r.head, onmousedown: (e) => e.preventDefault() });
    const el = document.createElement("div"); el.className = "font-row"; el.setAttribute("role", "option");
    const n = document.createElement("span"); n.className = "nm"; n.textContent = r.typed ? `Use “${r.name}”` : r.name;
    if (!r.typed) n.style.fontFamily = `${cssFamily(r.name)}, monospace`;
    el.append(n);
    if (r.group) el.setAttribute("aria-description", r.group);
    if (!r.typed && r.name === current) el.insertAdjacentHTML("beforeend", CHECK);
    el.onmousemove = () => { const i = rows.indexOf(r); if (at !== i) light(i, false); };
    el.onmousedown = (e) => e.preventDefault();       // the caret stays in the field
    el.onclick = () => pick(r.name);
    return el;
  };
  const inView = () => [Math.max(0, Math.floor(list.scrollTop / ROW) - SPARE), Math.min(rows.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW) + SPARE)];
  // Takes the rows in view that this PC can't draw out of the list, and those that take their place, a few times over.
  const sift = () => {
    for (let i = 0; i < 6; i++) {
      const [a, b] = inView(), seen = rows.slice(a, b).filter((r) => !r.typed && !r.head), fresh = seen.map((r) => r.name).filter((n) => !tried.has(n));
      if (fresh.length) drawable(fresh).forEach((ok, k) => tried.set(fresh[k], ok));
      const gone = new Set(seen.filter((r) => !tried.get(r.name)));
      if (!gone.size) return;
      rows.forEach((r, i) => {        // a heading goes with the last of its fonts
        if (!r.head) return;
        let k = i + 1;
        while (gone.has(rows[k])) k++;
        if (rows[k]?.group !== r.head) gone.add(r);
      });
      const lit = rows[at], top = Math.floor(list.scrollTop / ROW), above = rows.slice(0, top).filter((r) => gone.has(r)).length;
      const next = rows.slice(at).find((r) => !gone.has(r) && !r.head);
      rows = rows.filter((r) => !gone.has(r));
      if (lit) at = next ? rows.indexOf(next) : rows.length - 1;
      spacer.style.height = `${rows.length * ROW}px`;
      if (above) list.scrollTop -= above * ROW;
    }
  };
  const draw = () => {
    sift();
    const [a, b] = inView(), show = rows.slice(a, b);
    if (rows[at] && (at < a || at >= b)) show.push(rows[at]);      // the lit one stays, for screen readers
    for (const [r, el] of drawn) if (!show.includes(r)) { el.remove(); drawn.delete(r); }
    let last = spacer;                                            // (in the list's order in the page too)
    for (const r of show.sort((x, y) => rows.indexOf(x) - rows.indexOf(y))) {
      const i = rows.indexOf(r), el = drawn.get(r) || element(r);
      el.style.top = `${i * ROW}px`;
      if (!r.head) {
        const heads = rows.filter((x) => x.head), before = heads.filter((x) => rows.indexOf(x) < i).length;
        el.id = `font-o${i}`; el.classList.toggle("on", i === at);
        for (const [k, v] of [["aria-selected", i === at], ["aria-posinset", i + 1 - before], ["aria-setsize", rows.length - heads.length]]) el.setAttribute(k, String(v));
      }
      if (!drawn.has(r)) { drawn.set(r, el); last.after(el); }
      last = el;
    }
    if (rows[at]) input.setAttribute("aria-activedescendant", `font-o${at}`); else input.removeAttribute("aria-activedescendant");
    none.textContent = loading ? "Looking for your fonts…" : "Type the name of any font installed on this PC.";
    if (rows.length) none.remove(); else if (!none.isConnected) list.append(none);
  };
  const light = (i, scroll = true) => {
    at = i;
    if (rows[i] && scroll) {
      const top = (rows[i - 1]?.head ? i - 1 : i) * ROW;      // (the first of a group shows with its heading)
      if (top < list.scrollTop) list.scrollTop = top;
      else if ((i + 1) * ROW > list.scrollTop + list.clientHeight) list.scrollTop = (i + 1) * ROW - list.clientHeight;
    }
    draw();
  };
  list.addEventListener("scroll", draw);
  const fill = () => {
    const typed = cleanFamily(input.value), q = typed.toLowerCase();
    const all = (known || []).filter((f) => (f.mono || !mono) && tried.get(f.name) !== false).map((f) => f.name), fixed = new Set((known || []).filter((f) => f.mono).map((f) => f.name));
    const hits = all.filter((n) => n.toLowerCase().includes(q))
      .sort((a, b) => b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q));
    const listed = !typed || all.some((n) => n.toLowerCase() === q);
    for (const el of drawn.values()) el.remove();
    drawn.clear(); list.replaceChildren(spacer);
    rows = mono ? hits.map((name) => ({ name, typed: false })) : [["Monospaced", true], ["Regular", false]].flatMap(([head, is]) => {
      const names = hits.filter((n) => fixed.has(n) === is);
      return names.length ? [{ head }, ...names.map((name) => ({ name, typed: false, group: head }))] : [];
    });
    if (!listed) rows.push({ name: typed, typed: true });
    spacer.style.height = `${rows.length * ROW}px`; list.scrollTop = 0;
    // Enter takes the best match, but a whole name of a font that is here means that font ("DejaVu Sans", not "… Mono")
    const rowOf = (name) => rows.findIndex((r) => !r.head && r.name === name);
    const whole = listed ? rowOf(hits.find((n) => n.toLowerCase() === q)) : hits.length && !drawable([typed])[0] ? rowOf(hits[0]) : rows.length - 1;
    light(typed ? whole : rowOf(current));
  };
  async function pick(raw) {
    const name = cleanFamily(raw);
    if (!name || busy) return;
    busy = true;
    const here = await present(name);
    busy = false;
    if (open !== close) return;
    if (!here) { tell(`“${name}” isn't installed on this PC, so your font stays as it is.`, true); input.focus(); return; }
    close(); onPick(name);
  }
  const place = () => {
    const r = anchor.getBoundingClientRect(), gap = 8, edge = 12;
    const below = innerHeight - r.bottom - gap - edge, above = r.top - gap - edge, up = below < 330 && above > below;
    pop.style.width = `${Math.min(r.width, 420)}px`;
    list.style.height = `${Math.max(108, Math.min(252, (up ? above : below) - 112))}px`;
    pop.classList.toggle("up", up);
    pop.style.left = `${r.left}px`;
    pop.style.top = `${Math.max(edge, up ? r.top - gap - pop.offsetHeight : r.bottom + gap)}px`;
  };
  const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(false); };
  function close(refocus = true) {
    if (open !== close) return;
    open = null;
    document.removeEventListener("pointerdown", outside, true);
    removeEventListener("resize", away); host.removeEventListener("scroll", moved, true); host.removeEventListener("close", away);
    pop.remove(); anchor.setAttribute("aria-expanded", "false");
    if (refocus) anchor.focus({ preventScroll: true });
  }
  const away = () => close(false);
  // A scroll from just before it opened can still be reported now, and the browser scrolls by itself to hold the page
  // when something above changes height: only one that moves the button counts. Its place is taken from the layout, as
  // a pane that has just been switched to still slides in on screen.
  const placeOf = () => {
    let y = 0;
    for (let el = anchor; el; el = el.offsetParent) y += el.offsetTop;
    for (let el = anchor.parentElement; el; el = el.parentElement) y -= el.scrollTop;
    return y;
  };
  const y0 = placeOf();
  const moved = (e) => { if (!pop.contains(e.target) && Math.abs(placeOf() - y0) > 1) close(pop.contains(document.activeElement)); };
  input.oninput = () => { tell(HELP); fill(); };
  pop.onkeydown = (e) => {
    if (e.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 6, PageUp: -6 }[e.key];
    if (step && rows.length) {
      const one = Math.abs(step) === 1, n = rows.length;
      let i = one ? ((at < 0 && step < 0 ? 0 : at) + step + n) % n : Math.min(n - 1, Math.max(0, at + step));
      if (rows[i].head) i = one ? (i + step + n) % n : i + 1;      // headings are passed over
      light(i);
    }
    else if (e.key === "Enter") { if (rows[at]) pick(rows[at].name); }
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") { close(); return; }          // Tab goes on from the button
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  open = close;
  host.append(pop); anchor.setAttribute("aria-expanded", "true");
  tell(HELP); place(); fill();
  document.addEventListener("pointerdown", outside, true);
  addEventListener("resize", away); host.addEventListener("scroll", moved, true); host.addEventListener("close", away);
  input.focus({ preventScroll: true });
  const before = JSON.stringify(known);
  installed().then((l) => {
    loading = false;
    if (open === close && JSON.stringify(l) !== before) {
      const keep = rows[at]?.typed ? null : rows[at]?.name;      // (a typed name gives way to the best match in the list)
      fill();
      const i = keep ? rows.findIndex((r) => r.name === keep) : -1;
      if (i >= 0) light(i);
    }
  });
}
