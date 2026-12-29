// The timeline: the whole diary up the right side. At rest nothing of it exists; reaching for the dates (resting the
// pointer on them, gt in vim's normal mode, or Ctrl+G) brings it, and static/dates.css draws it in each style.
// Two steps, the same in every style: the spine picks the month (one line a month, one mark a day that was written; a
// young diary gets a line a day), the leaf beside it picks the day and shows its first words.
// The days come from the server's list of written days (GET /api/dates, one walk of the folders), the first words a month
// at a time (GET /api/dates?month=), or from the page itself for a day it has loaded. Going to a day is the page's own
// far jump (host.go), which lands on a day years back without loading the days between.
import { Vim } from "@replit/codemirror-vim";
import { phaseName } from "./almanac.js";
import { season } from "./upland.js";

const DAY = 864e5, ms = (iso) => Date.parse(iso + "T12:00Z"), isoOf = (t) => new Date(t).toISOString().slice(0, 10), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const lenOf = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).getUTCDate(), wd = (iso) => (new Date(ms(iso)).getUTCDay() + 6) % 7;
const monthOf = (iso) => MON[+iso.slice(5, 7) - 1], long = (iso) => `${WEEK[wd(iso)]}, ${+iso.slice(8)} ${monthOf(iso)}`;
// the same small number for the same inputs, so a month's trees stand the same way every time it is drawn
const hash = (n, s = 1) => { let h = Math.imul(n | 0, 374761393) ^ Math.imul(s, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// A day's first words as the reader sees them, from the day's text: no markdown marks, no "@ 21:40" entry line, no
// callout's marker (> [!private], a question, a feeling), no photo, table or rule. (The server's first_words for the
// days the page has not loaded.)
export function firstWords(text) {
  for (const line of text.split("\n")) {
    let s = line.trim();
    if (!s || /^@ ?\d{1,2}:\d{2}$/.test(s) || /^(\||!\[|---)/.test(s)) continue;
    s = s.replace(/^(#+\s+|>\s*|~(?!~)\s*|- \[.\]\s*|[-*+]\s+|\d{1,3}[.)]\s+)/, "");
    if (!s || s.startsWith("[!")) continue;
    s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|~~|`/g, "")
      .replace(/(^|[^\w*])[*_](?=\S)|(?<=\S)[*_](?![\w*])/g, "$1").trim();
    if (s) return s.slice(0, 200);
  }
  return "";
}

// ---------------- a date as it is typed: 14 · 14 mar · 14 mar 2025 · 14/3 · 2025 · 2025-03 · 2025-03-14
export function readDate(text, at, today) {
  const s = text.trim().toLowerCase(), Y = +today.slice(0, 4), p2 = (n) => String(n).padStart(2, "0"), year = (y) => (y.length === 2 ? 2000 + +y : +y); let m;
  const make = (y, mo, d) => mo >= 1 && mo <= 12 && d >= 1 && d <= lenOf(`${y}-${p2(mo)}`) ? `${y}-${p2(mo)}-${p2(d)}` : null, past = (mo, d) => { for (let y = Y; y > Y - 5; y--) { const x = make(y, mo, d); if (x && x <= today) return x; } return null; };
  if ((m = s.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?-?$/))) return make(+m[1], +(m[2] || 1), +(m[3] || 1));
  if ((m = s.match(/^(\d{1,2})[ .]*([a-z]{3,9})\.?(?: +(\d{4}|\d{2}))?$/))) { const mo = MON.findIndex((x) => x.toLowerCase().startsWith(m[2])) + 1; return mo ? (m[3] ? make(year(m[3]), mo, +m[1]) : past(mo, +m[1])) : null; }
  if ((m = s.match(/^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}|\d{2}))?$/))) return m[3] ? make(year(m[3]), +m[2], +m[1]) : past(+m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})$/))) return make(+at.slice(0, 4), +at.slice(5, 7), +m[1]);
  return null;
}

// ---------------- how each style draws a month: a strip W wide and H high, a mark for each day that was written
const WIDE = { almanac: 54, modern: 50 };
const strip = {
  // an unbroken hairline while he wrote, and nothing where he did not
  modern(on, len, H, W) { let p = "", a = 0; const s = W / 31; for (let d = 1; d <= len + 1; d++) { if (on.has(d) && !a) a = d; else if (!on.has(d) && a) { p += `M${((a - 1) * s).toFixed(1)} ${H / 2}H${((d - 1) * s - .5).toFixed(1)}`; a = 0; } } return `<path class="dt-m" d="${p}"/>`; },
  // one column of the tube lit for a day
  terminal(on, len, H) { let p = ""; for (const d of on) p += `M${d * 2 - 1.5} 0V${H}`; return `<path class="dt-m" d="${p}"/>`; },
  // a graduated scale, every tenth day longer; over it the full moon, a day earlier month after month
  almanac(on, len, H, W, ym) { let p = "", o = ""; const s = W / 31, X = (d) => ((d - .5) * s).toFixed(2), R = H < 5 ? 1.25 : 1.6; for (const d of on) p += `M${X(d)} ${H}V${d % 10 ? H * .45 : 0}`; for (let d = 1; d <= len; d++) if (phaseName(`${ym}-${String(d).padStart(2, "0")}`) === "Full moon") o += `<circle class="dt-o" cx="${X(d)}" cy="${Math.min(0, H * .45 - 3.2).toFixed(1)}" r="${R}"/>`; return `<path class="dt-b" d="M0 ${H + .5}H${(len * s).toFixed(1)}"/><path class="dt-m" d="${p}"/>${o}`; },
  // a ridge a month, a tree for a day, in the season's colour
  upland(on, len, H, W, ym) { let p = ""; const A = Math.min(.9, H * .11), g = (d) => H - A * Math.sin((d / 31 + hash(+ym.slice(5), 4)) * 5.3) - A; for (const d of on) { const x = d * 2 - 1, h = H * (.5 + .5 * hash(d + 40 * +ym.slice(5), +ym.slice(0, 4))); p += `M${x - 1.25} ${g(d).toFixed(1)}L${x} ${(g(d) - h).toFixed(1)}L${x + 1.25} ${g(d).toFixed(1)}Z`; } let r = `M0 ${H + .4}`; for (let d = 0; d <= len; d += 2) r += `L${d * 2} ${(g(d) - .3).toFixed(1)}`; return `<path class="dt-b" d="${r}V${H + .4}Z"/><path class="dt-m ${season(ym + "-15")}" d="${p}"/>`; },
  // a pick of weft: a day passes over one thread and under the next
  loom(on, len, H) { let p = ""; const q = H / 4; for (const d of on) p += `M${d * 2 - 2} ${d % 2 ? q : q * 3}h2.15`; return `<path class="dt-m" d="${p}" stroke-width="${H / 2 - .4}"/>`; },
};
// the window's height each style leaves free above and below the spine: its frame, its status bar
const ROOM = { terminal: [44, 88], almanac: [64, 106], upland: [26, 168], loom: [26, 84], modern: [26, 62] };

// the keys are heard before the page hears them
let keys = null; addEventListener("keydown", (e) => keys?.(e), true);

// host: today() · here() the day being read · go(iso) the page's jump to a day · words(iso) a loaded day's first words, or
// null · left() where the dates beside the page start (px) · focus() back to the page · blocked() Settings or another
// page is open · keysMode() · sign(iso) a small sign beside the chosen day (HTML)
export function dates(host) {
  const H = document.documentElement;
  let box = null, leaf, grid, spine, at, hereMark;
  const q = (s) => box.querySelector(s);
  let all = null, loading = null, list = [], ix = new Map(), months = new Map(), yms = [], rows = [], byDay = false, key = "", W = 62, top = 0, tall = 0, left = 0, leafH = 0, leafY = 0, style = "modern";
  let open = false, by = "", i = 0, shown = "", typed = "", moved = false, entered = false, from = null, opened = 0, under = null, drag = null, frozen = 0, anchor = null, leaving = 0, waiting = null;
  const said = new Map(), asked = new Set();          // first words by date, and the months they were asked for

  const nearest = (iso) => { const t = ms(iso); let a = 0, b = list.length - 1; while (a < b) { const m = (a + b) >> 1; ms(list[m].iso) < t ? (a = m + 1) : (b = m); } return a && t - ms(list[a - 1].iso) <= ms(list[a].iso) - t ? a - 1 : a; };
  const hereIso = () => host.here();

  // ---- the written days, asked for again each time it opens (in the background once there is a list; not again when
  // the list has only just come)
  let fresh = -1e9;
  function load() {
    if (all && performance.now() - fresh < 2000) return Promise.resolve();
    return (loading ||= fetch("/api/dates").then((r) => r.json()).then((r) => {
      const was = all && all.join();
      all = r.dates; loading = null; fresh = performance.now();
      if (open && all.join() !== was) { key = ""; refresh(); }
    }).catch(() => { loading = null; }));
  }
  // a day's first words: the page's own for a day it has, else the server's, asked for a month at a time
  function wordsOf(iso) {
    const own = host.words(iso);
    if (own != null) return own;
    for (const ym of [iso.slice(0, 7), ...near(iso.slice(0, 7))]) ask(ym);
    return said.get(iso) ?? "";
  }
  const near = (ym) => { const t = Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1, 15); return [isoOf(t - 30 * DAY).slice(0, 7), isoOf(t + 31 * DAY).slice(0, 7)]; };
  function ask(ym) {
    if (asked.has(ym)) return;
    asked.add(ym);
    fetch(`/api/dates?month=${ym}`).then((r) => r.json()).then((r) => {
      for (const [d, w] of Object.entries(r.words || {})) said.set(d, w);
      if (open && list[i]?.iso.startsWith(ym)) words(list[i].iso);       // the leaf was waiting for these
    }).catch(() => asked.delete(ym));
  }
  function words(iso) { const w = wordsOf(iso); q(".dt-c p span").textContent = w; spine.setAttribute("aria-valuetext", `${long(iso)} ${iso.slice(0, 4)}. ${w}`); }

  function make() {
    box = document.createElement("div"); box.className = "dt";
    box.innerHTML = `<div class="dt-leaf"><div class="dt-in"><div class="dt-h"><b></b><span></span></div><div class="dt-g" aria-hidden="true"></div><div class="dt-c"><i></i><p><b></b><span></span></p></div></div></div><div class="dt-s" role="slider" tabindex="-1" aria-orientation="vertical" aria-label="Go to a day"><div class="dt-rows" aria-hidden="true"></div><div class="dt-at" aria-hidden="true"></div><i class="dt-here"></i></div>`;
    leaf = q(".dt-leaf"); grid = q(".dt-g"); spine = q(".dt-s"); at = q(".dt-at"); hereMark = q(".dt-here");
    for (let n = 0; n < 42; n++) { const b = document.createElement("button"); b.className = "dt-d"; b.type = "button"; b.tabIndex = -1; grid.append(b); }
    document.body.append(box);
    box.addEventListener("mousedown", (e) => e.preventDefault());
    leaf.addEventListener("click", (e) => { if (e.target.closest(".dt-c") || (e.target.classList.contains("dt-d") && e.target.i != null)) go(); });
    let turned = 0; box.addEventListener("wheel", (e) => { e.preventDefault(); turned += e.deltaY; if (Math.abs(turned) > 45) { month(Math.sign(turned), { still: leaf.contains(e.target) }); turned = 0; } }, { passive: false });
    spine.addEventListener("focusout", () => setTimeout(() => { if (open && by === "key" && document.activeElement !== spine && document.hasFocus()) hide(false); }));
  }

  // ---- the spine: how the months share the height
  function build() {
    style = ROOM[H.dataset.style] ? H.dataset.style : "modern";
    const today = host.today(), L0 = Math.round(host.left());
    const k = [style, H.dataset.tone, H.dataset.glow, H.dataset.night, H.dataset.dusk, H.dataset.dye, innerWidth, innerHeight, L0, all.length, all.at(-1), today].join(); if (k === key) return; key = k; shown = "";
    // today is always there: its card is, written or not
    list = [...all.filter((d) => d < today), today].map((iso) => ({ iso })); ix = new Map(list.map((d, n) => [d.iso, n])); months = new Map(); list.forEach((d, n) => { const ym = d.iso.slice(0, 7); months.has(ym) ? months.get(ym).push(n) : months.set(ym, [n]); }); yms = [...months.keys()];
    const last = today, [a, b] = ROOM[style], room = innerHeight - a - b, first = list[0].iso, span = Math.round((ms(last) - ms(first)) / DAY) + 1; W = WIDE[style] || 62; rows = []; let h = "", y = 0;
    box.style.setProperty("--dt-at", L0 + "px");
    byDay = span <= 31 && span * 17 <= room;
    if (byDay) {   // a young diary: a line for each day, nothing to choose first
      const p = Math.min(27, room / span); for (let n = 0; n < span; n++) { const iso = isoOf(ms(first) + n * DAY), w = ix.get(iso); rows.push({ iso, y, h: p, i: w }); h += `<div class="dt-day${w == null ? " no" : ""}" style="top:${y}px;height:${p}px;line-height:${p}px">${w == null ? "" : `<b>${+iso.slice(8)}</b>${WEEK[wd(iso)].slice(0, 3)}`}</div>`; y += p; }
    } else {
      const every = [], wrote = all.includes(today); for (let ym = first.slice(0, 7); ym <= last.slice(0, 7); ym = isoOf(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 15)).slice(0, 7)) every.push(ym);
      const years = new Set(every.map((x) => x.slice(0, 4))).size, YH = 23, TH = 24, p0 = clamp((room - years * YH - TH) / every.length, 2, 36), p = p0 >= 8 && p0 < 32 ? Math.floor(p0 * 2) / 2 : p0, named = p >= 32, mh = named ? 9 : clamp(Math.floor(p - (p > 9 ? 5 : p > 6 ? 3 : 1)), 1.5, 9);
      // (a mark for each day written: today has one once it has words)
      let svg = "", yr = ""; for (const ym of every) { const r = { ym, y, h: p, len: lenOf(ym), on: new Set((months.get(ym) || []).filter((n) => list[n].iso !== today || wrote).map((n) => +list[n].iso.slice(8))) };
        if (ym.slice(0, 4) !== yr) { yr = ym.slice(0, 4); h += `<div class="dt-y" style="top:${y}px">${yr}</div>`; r.h += YH; y += YH; }
        r.m = Math.round(named ? y + 21 : y + (p - mh) / 2); r.mh = mh; r.t = y; r.p = p; if (named) h += `<div class="dt-n" data-ym="${ym}" style="top:${y}px">${MON[+ym.slice(5) - 1].slice(0, 3)}</div>`; svg += `<g transform="translate(0 ${r.m})">${draw(r)}</g>`; rows.push(r); y += p; }
      h = `<svg width="${W}" height="${Math.ceil(y) + 4}">${svg}</svg>${h}<div class="dt-t" style="top:${y}px">Today</div>`; rows.at(-1).h += TH; y += TH;
    }
    q(".dt-rows").innerHTML = h; tall = y; const mid = (innerHeight - 96) / 2; top = Math.round(clamp(mid - tall / 2, a, Math.max(a, innerHeight - b - tall))); box.classList.toggle("days", byDay); box.style.setProperty("--dt-w", W + "px"); spine.style.top = top + "px"; spine.style.height = tall + "px"; at.style.width = W + "px"; at.style.display = hereMark.style.display = "";
    spine.setAttribute("aria-valuemin", 1); spine.setAttribute("aria-valuemax", list.length);
  }
  const draw = (r) => strip[style](r.on, r.len, r.mh, W, r.ym);
  const rowOf = (iso) => (byDay ? rows[Math.round((ms(iso) - ms(rows[0].iso)) / DAY)] : rows.find((r) => r.ym === iso.slice(0, 7)));
  const midOf = (r) => (byDay ? r.y + r.h / 2 : r.m + r.mh / 2);

  // ---- what is chosen: one day that was written, always; what is shown is where a click goes
  function choose(n, o = {}) {
    i = clamp(n, 0, list.length - 1); const d = list[i], r = rowOf(d.iso), ym = d.iso.slice(0, 7), dom = +d.iso.slice(8), last = list.at(-1).iso; if (!r) return;
    if (!byDay && shown !== ym) {
      shown = ym; const lead = wd(ym + "-01"), W0 = months.get(ym) || [], w = new Map(W0.map((n) => [+list[n].iso.slice(8), n])), H0 = hereIso(); [...grid.children].forEach((b, c) => { const x = c - lead + 1, n = w.get(x), iso = `${ym}-${String(x).padStart(2, "0")}`, real = x >= 1 && x <= r.len; b.className = "dt-d" + (!real ? " out" : n == null ? " no" : "") + (real && iso === H0 ? " here" : "") + (real && iso === last ? " now" : ""); b.textContent = n == null ? "" : x; b.i = n; b.dom = real ? x : 0; b.disabled = n == null; });
      at.innerHTML = `<svg width="${W}" height="${r.mh + 4}">${draw(r)}</svg><i class="dt-x"></i>`; q(".dt-rows .on")?.classList.remove("on"); q(`[data-ym="${ym}"]`)?.classList.add("on");
    }
    if (byDay) { at.innerHTML = ""; at.style.height = r.h + "px"; at.style.transform = `translateY(${r.y}px)`; [...q(".dt-rows").children].forEach((x, n) => x.classList.toggle("on", rows[n] === r)); }
    else { at.style.height = r.mh + "px"; at.style.transform = `translateY(${r.m}px)`; at.querySelector(".dt-x").style.transform = `translateX(${((dom - .5) * W / 31).toFixed(1)}px)`; grid.querySelector(".on")?.classList.remove("on"); grid.children[dom - 1 + wd(ym + "-01")].classList.add("on"); }
    q(".dt-h b").textContent = typed ? typed : monthOf(d.iso); q(".dt-h span").textContent = typed ? "" : d.iso.slice(0, 4); q(".dt-h").classList.toggle("typing", !!typed);
    q(".dt-c b").textContent = long(d.iso); q(".dt-c i").innerHTML = host.sign(d.iso); spine.setAttribute("aria-valuenow", i + 1); words(d.iso);
    if (!o.still) { const c = top + midOf(r), [a, b] = ROOM[style]; leafY = Math.round(clamp(c - leafH / 2, a - 6, innerHeight - b + 10 - leafH)); leaf.style.transform = `translateY(${leafY}px)`; }
    const hr = rowOf(hereIso()); if (hr) hereMark.style.transform = `translateY(${midOf(hr)}px)`;
  }
  const step = (n) => choose(i + n);
  function month(n, o) { const a = yms.indexOf(list[i].iso.slice(0, 7)), b = clamp(a + n, 0, yms.length - 1); if (a === b) return choose(n < 0 ? 0 : list.length - 1, o); const dom = +list[i].iso.slice(8); choose(months.get(yms[b]).reduce((p, c) => (Math.abs(+list[c].iso.slice(8) - dom) < Math.abs(+list[p].iso.slice(8) - dom) ? c : p)), o); }
  function pickY(y) {
    y -= top; const r = rows.find((r) => y < r.y + r.h) || rows.at(-1); if (byDay) return choose(r.i ?? nearest(r.iso));
    if (y > r.t + r.p && r === rows.at(-1)) return choose(list.length - 1);   // the word Today
    const dom = 1 + Math.floor(clamp((y - r.t) / r.p, 0, .999) * r.len), L = months.get(r.ym); choose(L ? L.reduce((p, c) => (Math.abs(+list[c].iso.slice(8) - dom) < Math.abs(+list[p].iso.slice(8) - dom) ? c : p)) : nearest(`${r.ym}-${String(dom).padStart(2, "0")}`));
  }

  // ---- open, close, go
  function show(how, e) {
    if (open || host.blocked()) return;
    if (!all) {             // the very first time: the list comes first (a few ms); keys pressed meanwhile wait for it
      if (waiting) return;
      const held = waiting = [], lone = (k) => /^(Shift|Alt|AltGraph|Control|Meta)$/.test(k.key);
      // (Escape gives the opening up at once: it opens no more when the list comes, and the keys after it go to the page.
      // Enter ends the holding at once too: the keys after it go to the page where he is, and if he typed anything after
      // it the opening is given up when the list comes, so nothing jumps in the middle of a word)
      const off = () => { held.off = true; if (keys === hold || keys === after) keys = null; if (waiting === held) waiting = null; };
      const after = (k) => { if (!lone(k)) held.late = true; };
      const hold = (k) => {
        if (lone(k)) return;
        k.preventDefault(); k.stopImmediatePropagation();
        if (k.key === "Escape") return off();
        held.push(k);
        if (k.key === "Enter") keys = after;
      };
      if (how === "key") keys = hold;
      load().then(() => { if (held.off) return; off(); if (!all || held.late) return; if (how === "key" || spot) { show(how, e); for (const k of held) keys?.(k); } });
      return;
    }
    load(); if (!box) make();
    build(); open = true; spot = null; by = how; typed = ""; moved = entered = false; from = e ? { x: e.clientX, y: e.clientY } : null; opened = performance.now(); under = e?.target?.closest?.(".date") || null; drag = null; frozen = 0; clearTimeout(leaving);
    box.classList.add("up"); leafH = leaf.offsetHeight; left = spine.getBoundingClientRect().left; box.classList.add("still"); shown = ""; const n = ix.get(hereIso()); choose(n ?? nearest(hereIso())); void leaf.offsetWidth; box.classList.remove("still"); H.dataset.dt = ""; keys = heard; came = document.activeElement; if (how === "key") spine.focus({ preventScroll: true });
  }
  function hide(back = true) { if (!open) return; const mine = box.contains(document.activeElement); open = false; keys = null; clearTimeout(leaving); clearTimeout(frozen); clearTimeout(rest); spent = by === "mouse"; box.classList.remove("up"); delete H.dataset.dt; if (mine && back) { if (came && came !== document.body && came.isConnected) came.focus({ preventScroll: true }); else host.focus(); } } let came = null;
  function go() { const iso = list[i].iso; hide(); host.go(iso); }

  // ---- keys. Opened by a key it has them all; opened by the pointer, writing goes on and simply closes it
  function heard(e) {
    if (/^(Shift|Alt|AltGraph|Control|Meta)$/.test(e.key)) return; const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === "Escape") { eat(); if (typed) { typed = ""; choose(i); } else hide(); return; }
    if (by !== "key") return hide(); if ((e.ctrlKey || e.metaKey) && !/^[dug]$/.test(e.key)) return hide(); eat();
    if (e.key === "Enter") return go(); if (e.key === "Tab") return;
    if (e.key === "Backspace" && typed) { typed = typed.slice(0, -1); return reread(); }
    if (/^\d$/.test(e.key) || (typed && e.key.length === 1)) { if (!typed) began = list[i].iso; typed = (typed + e.key).slice(0, 14); return reread(); }
    const f = { j: () => step(1), ArrowDown: () => step(1), ArrowRight: () => step(1), l: () => step(1), k: () => step(-1), ArrowUp: () => step(-1), ArrowLeft: () => step(-1), h: () => step(-1), J: () => month(1), PageDown: () => month(1), K: () => month(-1), PageUp: () => month(-1), G: () => choose(list.length - 1), End: () => choose(list.length - 1), g: () => (e.ctrlKey ? hide() : choose(0)), Home: () => choose(0), d: () => e.ctrlKey && month(1), u: () => e.ctrlKey && month(-1), q: () => hide() }[e.key]; if (f) { typed = ""; f(); }
  }
  // (a day of the month alone is read in the month where the typing began: the first digit may already have chosen a day
  // in another month, "1" of "14" the last day of the month before)
  let began = "";
  const reread = () => { const d = readDate(typed, began || list[i].iso, list.at(-1).iso); choose(d ? nearest(d) : i); };

  // ---- the pointer. It opens only where it rests; and on its way from a month to a day it may cross other months
  let rest = 0, spot = null, spent = false;
  const restAt = (e) => { clearTimeout(rest); spot = { x: e.clientX, y: e.clientY }; rest = setTimeout(() => show("mouse", e), 420); };
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    if (!open) { const on = e.target.closest?.(".rail .date"); if (!on) { clearTimeout(rest); spot = null; spent = false; return; } if (spent || e.buttons) return; if (!spot || Math.hypot(e.clientX - spot.x, e.clientY - spot.y) > 3) restAt(e); return; }
    from ||= { x: e.clientX, y: e.clientY }; if (!moved) { if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < (performance.now() - opened < 700 ? 5 : 2)) return; moved = true; anchor = from; }
    if (drag) { if (Math.abs(e.clientY - drag.y) > 2) { drag.y = -99; pickY(e.clientY); } return; }
    const x = e.clientX, y = e.clientY, Lr = left - 14, inSpine = x >= left - 7 && y >= top - 10 && y <= top + tall + 10, inLeaf = !byDay && x >= Lr - 236 && x <= left && y >= leafY && y <= leafY + leafH;
    if (inSpine || inLeaf) { entered = true; clearTimeout(leaving); leaving = 0; } else if ((by === "mouse" || entered) && !leaving) leaving = setTimeout(() => { leaving = 0; hide(); spent = false; }, 340);
    if (e.target.classList?.contains("dt-d")) { clearTimeout(frozen); if (e.target.i != null && e.target.i !== i) { typed = ""; choose(e.target.i, { still: true }); } return; }
    if (!inSpine) return clearTimeout(frozen);
    clearTimeout(frozen); const dx = anchor.x - x, reach = anchor.x - Lr; if (!byDay && dx > 1 && y > anchor.y - (anchor.y - leafY) * dx / reach && y < anchor.y + (leafY + leafH - anchor.y) * dx / reach) { frozen = setTimeout(() => { anchor = { x, y }; pickY(y); }, 160); return; }
    anchor = { x, y }; typed = ""; pickY(y);
  }, true);
  document.addEventListener("pointerleave", () => { clearTimeout(rest); spot = null; if (open && !drag && by === "mouse" && !leaving) leaving = setTimeout(() => { leaving = 0; hide(); spent = false; }, 340); });
  addEventListener("pointerdown", (e) => { clearTimeout(rest); if (!open) { spent = true; return; } if (!box.contains(e.target)) return hide(false); e.preventDefault();
    if (!moved && under && performance.now() - opened < 700) { const b = under; hide(); b.click(); return; }   // he was reaching for the date itself: that is where he goes
    if (spine.contains(e.target)) { clearTimeout(frozen); drag = { y: e.clientY }; spine.setPointerCapture(e.pointerId); } }, true);
  // the wheel turned over the dates moves them a day at a time, as ever: it does not open the timeline under it (not until
  // the pointer has left the dates and come back to rest)
  addEventListener("wheel", (e) => { if (!open && e.target.closest?.(".rail .date")) { clearTimeout(rest); spot = null; spent = true; } }, { capture: true, passive: true });
  addEventListener("pointerup", () => { if (drag) { drag = null; if (open) go(); } }, true); addEventListener("pointercancel", () => { drag = null; });
  addEventListener("resize", () => hide());

  // gt in vim's normal mode; Ctrl+G with the plain keys and vim's. In Emacs Ctrl+G is "quit" and stays that (the pointer
  // still opens it), and a Ctrl+G something else on the page has taken (a menu closing) is left to it.
  Vim.defineAction("cwTime", () => setTimeout(() => show("key"))); Vim.mapCommand("gt", "action", "cwTime", {}, { context: "normal" });
  addEventListener("keydown", (e) => { if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key === "g" && !e.defaultPrevented && host.keysMode() !== "emacs") { e.preventDefault(); open ? hide() : show("key"); } });
  function refresh() { if (open) { const was = list[i]?.iso; build(); leafH = leaf.offsetHeight; left = spine.getBoundingClientRect().left; shown = ""; choose(was ? nearest(was) : i); } }
  return { open: () => show("key"), close: () => hide(), isOpen: () => open, refresh };
}
