// ---------------- By the date (Settings → Look): what stands beside a day's date ----------------
// Beside each date stands something true of that day, drawn the style's own way, or nothing at all. Each style has its
// own choices, any of them together, kept in "diary.bydate" ({ terminal: "moon count", … }, one entry per style that was
// chosen in; "none" for nothing). The first choice of Almanac, Upland and Loom is the mark each always had (the moon, the
// birds of the week, the rings); those are still drawn by their own files (dressDate in almanac.js, upland.js, dressDay in
// loom.js), and only hidden while they are not chosen. Everything else is drawn here, into two spans in every day's
// heading: .bd for a mark beside the date (moon, sun), .be for what stands at the end of its line (the moon's name, the
// day, words, size). In Terminal and Modern both are in the one .bd. Which are on stands on <html> as data-bydate, their
// names with spaces between; static/bydate.css lays them out in each style. All of it is worked out on this PC, from the
// date, and for Words and Size from what is written on it (src/written.js).
import { moonAt, moonOn, phaseName, sunAt } from "./almanac.js";
import { figure, moonFigure } from "./loom.js";
import { sizeSaid, wordsSaid, writtenIn, writtenOn } from "./written.js";

// (Day is kept as "count", the name it had first)
const MOON = ["moon", "Moon"], DAY = ["count", "Day"], WORDS = ["words", "Words"], SIZE = ["size", "Size"];
export const SIGNS = {
  almanac: [MOON, ["sun", "Sun"], DAY, WORDS],
  upland: [["birds", "Birds"], MOON, DAY, WORDS],
  loom: [["rings", "Rings"], MOON, DAY, WORDS],
  terminal: [MOON, DAY, WORDS, SIZE],
  modern: [MOON, DAY, WORDS],
};
// what a style shows until another is chosen: what it always showed. (Terminal and Modern had nothing by their dates.)
const FIRST = { terminal: [], modern: [] };
export const WHY = { moon: "As it stood that day", sun: "How high it stood at noon", count: "The day of the year", words: "Written that day", size: "As a file on disk", birds: "One more each day written", rings: "The dyed ones count the day", none: "Nothing beside the date" };

const root = document.documentElement.dataset;
const styleOn = () => (SIGNS[root.style] ? root.style : "modern");
// the names in a stored value that the style has, in the order of its row; null when it says nothing the style knows
function namesIn(style, v) {
  if (typeof v !== "string") return null;
  const said = v.split(" "), list = SIGNS[style].map(([n]) => n).filter((n) => said.includes(n));
  return list.length || v === "none" ? list : null;
}
// what is stored, only the names there are: a missing, broken or unknown one is that style's first
function stored() {
  let t;
  try { t = JSON.parse(localStorage.getItem("diary.bydate") || "{}"); } catch { t = null; }
  if (!t || typeof t !== "object" || Array.isArray(t)) return {};
  return Object.fromEntries(Object.keys(SIGNS).map((s) => [s, namesIn(s, t[s])]).filter(([, list]) => list));
}
export function loadByDate() {
  const t = stored();
  return Object.fromEntries(Object.entries(SIGNS).map(([s, list]) => [s, t[s] || FIRST[s] || [list[0][0]]]));
}
// what is chosen for one style, a list
export const byDate = (style = styleOn()) => loadByDate()[style];
const said = (list) => list.join(" ") || "none";
// The value to store when v is turned on or off for the style: its others stay as they are, the other styles keep theirs,
// and keep nothing they never chose
export function choose(style, v) {
  const was = byDate(style), all = { ...stored(), [style]: was.includes(v) ? was.filter((n) => n !== v) : [...was, v] };
  return JSON.stringify(Object.fromEntries(Object.entries(all).map(([s, list]) => [s, said(SIGNS[s].map(([n]) => n).filter((n) => list.includes(n)))])));
}

// ---------------- what is true of a day ----------------
// [the day's number in its year, how many days the year has]
export function dayOfYear(iso) {
  const y = +iso.slice(0, 4), a = Date.UTC(y, 0, 1);
  return [Math.round((Date.parse(`${iso}T00:00Z`) - a) / 864e5) + 1, Math.round((Date.UTC(y + 1, 0, 1) - a) / 864e5)];
}
// how high the sun stands at noon, from 0 (midwinter) to 1 (midsummer), north of the equator
export const sunHeight = (iso) => (Math.sin(sunAt(iso) * Math.PI / 180) + 1) / 2;
const f = (x) => x.toFixed(2);

// ---------------- how each style draws it ----------------
// the day's number: "Day 357 of 365", or in the Terminal "357/365"
function counted(style, iso) {
  const [d, n] = dayOfYear(iso);
  return style === "terminal" ? `<span class="bd-ct"><b>${String(d).padStart(3, "0")}</b>/${n}</span>` : `<span class="bd-ct">Day ${d} of ${n}</span>`;
}
// what is written on the day, { words, bytes }: "142 words", or in the Terminal also its size, "1.2K". A day with nothing
// written shows nothing.
function wrought(style, choice, w) {
  const n = choice === "size" ? w?.bytes : w?.words;
  if (!n) return "";
  const s = choice === "size" ? sizeSaid(n) : wordsSaid(n);
  return `<span class="bd-ct${choice === "words" ? " bd-w" : ""}">${style === "terminal" ? s.replace(/^\S+/, "<b>$&</b>") : s}</span>`;
}
// the moon's name on the day it is new, half or full
const named = (iso) => { const n = phaseName(iso); return n ? `<em class="bd-ph">${n}</em>` : ""; };
// Upland and Modern: two flat shapes, the dark disc and the lit part on it
function flatMoon(iso) {
  const p = moonAt(iso), k = Math.cos(2 * Math.PI * p), wax = p < .5, r = 8.5, full = k < -.985, dark = k > .985;
  const lit = full ? `<circle r="${r}" class="bd-fl"/>` : dark ? "" : `<path class="bd-fl" d="M0 ${-r}A${r} ${r} 0 0 ${wax ? 1 : 0} 0 ${r}A${f(Math.abs(k) * r)} ${r} 0 0 ${(k > 0) === wax ? 0 : 1} 0 ${-r}Z"/>`;
  return `<svg class="bd-fm" viewBox="-10 -10 20 20" width="20" height="20" aria-hidden="true"><circle r="${r}" class="bd-fd"/>${lit}</svg>`;
}
// Terminal: the moon in 11 by 11 pixels; the edge of its shadow is a chequer, the way an old screen makes a half tone
const px = (x, y, o) => `<rect x="${x * 2}" y="${y * 2}" width="2" height="2"${o < 1 ? ` opacity="${o}"` : ""}/>`;
function pixelMoon(iso) {
  const p = moonAt(iso), k = Math.cos(2 * Math.PI * p), side = p < .5 ? 1 : -1;
  let s = "";
  for (let j = 0; j < 11; j++) for (let i = 0; i < 11; i++) {
    const x = (i - 5) / 5.5, y = (j - 5) / 5.5;
    if (x * x + y * y > .96) continue;
    const d = side * x - k * Math.sqrt(1 - y * y), lit = k < -.985 || d > .3 || (d > -.02 && (i + j) % 2 === 0), sea = /^(3,2|4,2|3,3|2,4|3,4|2,5|7,3|7,4|8,4|3,7|4,7|7,6)$/.test(`${i},${j}`);
    s += px(i, j, lit ? (sea ? .62 : 1) : .2);
  }
  return `<svg class="bd-pm" viewBox="0 0 22 22" width="22" height="22" aria-hidden="true" shape-rendering="crispEdges">${s}</svg>`;
}
// Almanac: the sun over the horizon at noon, low in December and high in June, and its way across the sky as long as the day is
function sun(iso) {
  const q = sunHeight(iso), top = 3 - 8.5 * q, half = 9 + 2.5 * q, y = 9;
  return `<svg class="bd-sun" viewBox="-13 -13 26 26" width="26" height="26" aria-hidden="true" data-q="${f(q)}"><path class="bd-sl" d="M-12 ${y}H12"/><path class="bd-sw" d="M${f(-half)} ${y}Q0 ${f(2 * top - y)} ${f(half)} ${y}"/><circle class="bd-sb" cy="${f(top)}" r="5.2"/><circle class="bd-sd" cy="${f(top)}" r="3.4"/></svg>`;
}

// One mark beside the date for the style, a string, or for Loom's moon a woven picture (the first marks of Almanac, Upland
// and Loom are there already, drawn by their own files)
function mark(style, choice, iso) {
  if (choice === "sun") return sun(iso);
  if (choice !== "moon" || style === "almanac") return "";
  return style === "terminal" ? pixelMoon(iso) : style === "loom" ? moonFigure(moonAt(iso)) : flatMoon(iso);
}
// What is chosen, as [what stands beside the date, what stands at the end of its line]. In the line each part is a .bd-i of
// its own, which gives up its room when there is too little (static/bydate.css): first the moon's name, then the day, the
// size, and the words last.
function signs(style, list, iso, written) {
  const on = (n) => list.includes(n), part = (name, x) => (x ? `<span class="bd-i bd-i-${name}">${x}</span>` : "");
  const marks = list.map((n) => mark(style, n, iso)).filter(Boolean);
  const line = part("name", on("moon") && /^(terminal|upland)$/.test(style) ? named(iso) : "") + part("count", on("count") ? counted(style, iso) : "")
    + part("words", on("words") ? wrought(style, "words", written) : "") + part("size", on("size") ? wrought(style, "size", written) : "");
  if (style === "terminal") return [line + marks.join(""), ""];
  if (style === "modern") return [marks.join("") + line, ""];
  return [marks, line];
}
const ofTheText = (list) => list.includes("words") || list.includes("size");
const key = (style, list, w) => [style, said(list), style === "loom" ? [root.dye, root.tone, devicePixelRatio] : "", ...(w ? [w.words, w.bytes] : [])].join();
// both spans of a heading (or of the picture's date), drawn again only when what they show has changed
function dress(into, k, draw) {
  const [bd, be] = ["bd", "be"].map((c) => {
    let s = into.querySelector(`:scope > .${c}`);
    if (!s) { s = document.createElement("span"); s.className = c; into.append(s); }
    return s;
  });
  if (bd.dataset.k === k) return;
  bd.dataset.k = k;
  const [marks, line] = draw();
  if (typeof marks === "string") bd.innerHTML = marks;
  else { bd.replaceChildren(); for (const m of marks) if (typeof m === "string") bd.insertAdjacentHTML("beforeend", m); else bd.append(m); }
  be.innerHTML = line;
}

// One heading (src/app.js, header(): every date, when it is made, however its day arrives). Drawn again only when what
// it shows has changed.
export function dressSign(h2) {
  const date = h2.querySelector("time")?.dateTime, style = styleOn(), list = (root.bydate && namesIn(style, root.bydate)) || byDate(style);
  if (!date) return;
  const w = ofTheText(list) ? writtenOn(date) : null;
  dress(h2, key(style, list, w), () => signs(style, list, date, w));
}
// After every change of the look (src/look.js, applyLook): what is chosen stands on <html>, and every heading on the page
// is dressed again. Only the spans change: the cards and their editors are not touched.
export function showByDate() {
  root.bydate = said(byDate());
  for (const h2 of document.querySelectorAll("#days .day h2")) dressSign(h2);
}
// (Loom's woven moon is drawn for the screen's scale: on another screen, again)
let scaleWas = devicePixelRatio;
addEventListener("resize", () => { if (devicePixelRatio !== scaleWas) { scaleWas = devicePixelRatio; if (root.style === "loom") showByDate(); } });

// The small sign of a day for the style and what is chosen in it, as HTML, for a list of dates (the timeline): the first
// of its marks. Nothing for the numbers, for nothing and for the birds (the flock counts the days of one week: beside a
// day far away it would say nothing).
export function signOn(iso) {
  const style = styleOn(), choice = byDate(style).find((n) => !/^(count|words|size|birds)$/.test(n));
  if (!choice) return "";
  if (style === "almanac" && choice === "moon") return moonOn(iso);
  if (style === "loom") {
    const cv = choice === "rings" ? figure(iso) : moonFigure(moonAt(iso));
    return `<img class="bd-img" alt="" src="${cv.toDataURL()}" style="width:${cv.style.width};height:${cv.style.height}">`;
  }
  return `<span class="bd">${mark(style, choice, iso)}</span>`;
}

// ---------------- Settings → Look ----------------
// The row "By the date": the same row in every style (static/index.html has one in the Terminal's, Almanac's and Upland's
// rows, one in Loom's and one in Modern's; the one of the style that is on shows). Each name in it is turned on or off by
// itself. seg: app.js's segChecks; pick(json): stores it. Under the row stands what the one last turned on means. And the
// style's larger picture shows what is chosen, on today's date; Words and Size are those of the picture's own few lines there.
let last = "";
export function renderByDate(seg, pick) {
  const style = styleOn(), list = byDate(style);
  root.bydate = said(list);
  for (const box of document.querySelectorAll(".bd-seg")) {
    seg(box, SIGNS[style], list, "b", (v) => { last = v; pick(choose(style, v)); });
    box.parentElement.querySelector(".why").textContent = WHY[list.includes(last) ? last : list[0] || "none"];
  }
  const day = localDay();
  for (const pic of document.querySelectorAll("#set-picture, #alm-picture, #upl-picture, #loom-picture, #mod-picture")) {
    const b = pic.querySelector(".words b, .page b, .card b");
    if (!b || pic.hidden) continue;
    const w = ofTheText(list) ? writtenIn([...b.parentElement.querySelectorAll("p")].map((p) => p.textContent).join("\n\n")) : null;
    dress(b, key(style, list, w) + day, () => signs(style, list, day, w));
  }
}
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
