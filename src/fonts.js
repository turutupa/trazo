// A font of the writer's own, by family name (Settings → Keys → "Your own…"): making a typed name safe, finding out
// whether this PC can draw it, and the picker that lists the installed monospaced ones.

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

let known = null;             // the last list, shown at once while a fresh one is on its way
async function installed() {
  const r = await fetch("/api/fonts");
  const { fonts } = await r.json();
  const names = [...new Set((Array.isArray(fonts) ? fonts : []).map(cleanFamily).filter(Boolean))];
  const ok = drawable(names);
  return names.filter((_, i) => ok[i]);
}

const CHECK = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5 10.5l3.2 3.2L15 6.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let open = null;
export const closeFontPicker = () => open?.();
// The picker floats under its button (or above it, where there is more room), inside `host` (the Settings dialog, which
// sits over everything else). It keeps one size whatever it lists. onPick(name) is called only for a font this PC has.
export function openFontPicker({ host, anchor, current, onPick }) {
  if (open) { closeFontPicker(); return; }      // a second click on the button puts it away
  const pop = document.createElement("div");
  pop.className = "pop font-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Your own font");
  const input = document.createElement("input");
  Object.assign(input, { type: "text", className: "font-in", placeholder: "Type a font's name", spellcheck: false, autocomplete: "off", maxLength: 80 });
  for (const [k, v] of Object.entries({ role: "combobox", "aria-expanded": "true", "aria-controls": "font-list", "aria-autocomplete": "list",
    "aria-label": "Font name", "aria-describedby": "font-say" })) input.setAttribute(k, v);
  const list = document.createElement("div"); list.className = "font-list"; list.id = "font-list";
  list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Monospaced fonts on this PC");
  const say = document.createElement("p"); say.className = "font-say"; say.id = "font-say"; say.setAttribute("role", "status");
  pop.append(input, list, say);

  let rows = [], at = -1, loading = !known, busy = false;
  const HELP = "Enter picks it, Esc keeps the font you have.";
  const tell = (text, bad = false) => { say.textContent = text; say.classList.toggle("bad", bad); };
  const light = (i, scroll = true) => {
    at = i;
    rows.forEach((r, k) => { r.el.classList.toggle("on", k === i); r.el.setAttribute("aria-selected", String(k === i)); });
    if (rows[i]) { input.setAttribute("aria-activedescendant", rows[i].el.id); if (scroll) rows[i].el.scrollIntoView({ block: "nearest" }); }
    else input.removeAttribute("aria-activedescendant");
  };
  const row = (name, typed) => {
    const el = document.createElement("div"); el.className = "font-row"; el.id = `font-o${rows.length}`; el.setAttribute("role", "option");
    const n = document.createElement("span"); n.className = "nm"; n.textContent = typed ? `Use “${name}”` : name;
    if (!typed) n.style.fontFamily = `${cssFamily(name)}, monospace`;
    el.append(n);
    if (!typed && name === current) el.insertAdjacentHTML("beforeend", CHECK);
    const i = rows.length;
    el.onmousemove = () => { if (at !== i) light(i, false); };
    el.onmousedown = (e) => e.preventDefault();       // the caret stays in the field
    el.onclick = () => pick(name);
    rows.push({ el, name }); list.append(el);
  };
  const fill = () => {
    const typed = cleanFamily(input.value), q = typed.toLowerCase();
    rows = []; list.textContent = "";
    const all = known || [];
    const hits = all.filter((n) => n.toLowerCase().includes(q))
      .sort((a, b) => b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q));
    for (const n of hits) row(n, false);
    const listed = !typed || all.some((n) => n.toLowerCase() === q);
    if (!listed) row(typed, true);
    if (!rows.length) {
      const p = document.createElement("p"); p.className = "font-none";
      p.textContent = loading ? "Looking for your fonts…" : "Type the name of any font installed on this PC.";
      list.append(p);
    }
    // Enter takes the best match, but a whole name of a font that is here means that font ("DejaVu Sans", not "… Mono")
    const whole = listed ? hits.findIndex((n) => n.toLowerCase() === q) : drawable([typed])[0] ? rows.length - 1 : 0;
    light(typed ? whole : hits.indexOf(current));
  };
  async function pick(raw) {
    const name = cleanFamily(raw);
    if (!name || busy) return;
    busy = true;
    // the diary's own fonts are files that load on first use; one from the PC is there at once
    await Promise.race([document.fonts.load(`400 72px ${cssFamily(name)}`).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
    busy = false;
    if (open !== close) return;
    if (!drawable([name])[0]) { tell(`“${name}” isn't installed on this PC, so your font stays as it is.`, true); input.focus(); return; }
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
  const moved = (e) => { if (!pop.contains(e.target)) close(pop.contains(document.activeElement)); };
  input.oninput = () => { tell(HELP); fill(); };
  pop.onkeydown = (e) => {
    if (e.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 6, PageUp: -6 }[e.key];
    if (step && rows.length) light(Math.abs(step) === 1 ? (at + step + rows.length) % rows.length : Math.min(rows.length - 1, Math.max(0, at + step)));
    else if (e.key === "Enter") { if (rows[at]) pick(rows[at].name); }
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") { close(); return; }          // Tab goes on from the button
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  open = close;
  host.append(pop); anchor.setAttribute("aria-expanded", "true");
  tell(HELP); fill(); place(); light(at);
  document.addEventListener("pointerdown", outside, true);
  addEventListener("resize", away); host.addEventListener("scroll", moved, true); host.addEventListener("close", away);
  input.focus({ preventScroll: true });
  installed().then((l) => l, () => known || []).then((l) => {
    const same = known && l.join("\n") === known.join("\n");
    known = l; loading = false;
    if (open === close && !same) { const keep = rows[at]?.name; fill(); const i = rows.findIndex((r) => r.name === keep); if (i >= 0) light(i); }
  });
}
