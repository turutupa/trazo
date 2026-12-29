// ---------------- By the date (Settings → Look): what stands beside a day's date ----------------
// Beside each date stands something true of that day, drawn the style's own way, or nothing at all. Each style has its
// own choices, kept in "diary.bydate" ({ terminal: "count", … }, one entry per style that was chosen in). The first
// choice of Almanac, Upland and Loom is the mark each always had (the moon, the birds of the week, the rings); those are
// still drawn by their own files (dressDate in almanac.js, upland.js, dressDay in loom.js), and only hidden while
// another is chosen. Everything else is drawn here, into a span.bd in every day's heading. Which one is on stands on
// <html> as data-bydate; static/bydate.css lays it out in each style. All of it is worked out on this PC, from the date,
// and for Words and Size from what is written on it (src/written.js).
import { moonAt, moonOn, phaseName, sunAt } from "./almanac.js";
import { figure, moonFigure } from "./loom.js";
import { sizeSaid, wordsSaid, writtenIn, writtenOn } from "./written.js";

// (Day is kept as "count", the name it had first)
const MOON = ["moon", "Moon"], DAY = ["count", "Day"], WORDS = ["words", "Words"], SIZE = ["size", "Size"], NONE = ["none", "Nothing"];
export const SIGNS = {
  almanac: [MOON, ["sun", "Sun"], DAY, WORDS, NONE],
  upland: [["birds", "Birds"], MOON, DAY, WORDS, NONE],
  loom: [["rings", "Rings"], MOON, DAY, WORDS, NONE],
  terminal: [MOON, DAY, WORDS, SIZE, NONE],
  modern: [MOON, DAY, WORDS, NONE],
};
// what a style shows until another is chosen: what it always showed. (Terminal and Modern had nothing by their dates.)
const FIRST = { terminal: "none", modern: "none" };
export const WHY = { moon: "As it stood that day", sun: "How high it stood at noon", count: "The day of the year", words: "Written that day", size: "As a file on disk", birds: "One more each day written", rings: "The dyed ones count the day", none: "" };

const root = document.documentElement.dataset;
const styleOn = () => (SIGNS[root.style] ? root.style : "modern");
// what is stored, only the names there are: a missing, broken or unknown one is that style's first
function stored() {
  let t;
  try { t = JSON.parse(localStorage.getItem("diary.bydate") || "{}"); } catch { t = null; }
  if (!t || typeof t !== "object" || Array.isArray(t)) return {};
  return Object.fromEntries(Object.keys(SIGNS).filter((s) => SIGNS[s].some(([v]) => v === t[s])).map((s) => [s, t[s]]));
}
export function loadByDate() {
  const t = stored();
  return Object.fromEntries(Object.entries(SIGNS).map(([s, list]) => [s, t[s] || FIRST[s] || list[0][0]]));
}
// what is chosen for one style
export const byDate = (style = styleOn()) => loadByDate()[style] || "none";
// The value to store when v is chosen for the style: the other styles keep theirs, and keep nothing they never chose
export const choose = (style, v) => JSON.stringify({ ...stored(), [style]: v });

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

// What goes into a heading's own span for the style and its choice (the first marks of Almanac, Upland and Loom have
// theirs already): a string, or for Loom's moon a woven picture
function sign(style, choice, iso, written) {
  if (choice === "count") return counted(style, iso);
  if (OF_THE_TEXT.test(choice)) return wrought(style, choice, written);
  if (choice === "sun" && style === "almanac") return sun(iso);
  if (choice !== "moon" || style === "almanac") return "";
  if (style === "terminal") return named(iso) + pixelMoon(iso);
  if (style === "loom") return moonFigure(moonAt(iso));
  return flatMoon(iso) + (style === "upland" ? named(iso) : "");
}
const OF_THE_TEXT = /^(words|size)$/;
const key = (style, choice, w) => [style, choice, style === "loom" ? [root.dye, root.tone, devicePixelRatio] : "", ...(w ? [w.words, w.bytes] : [])].join();

// One heading (src/app.js, header(): every date, when it is made, however its day arrives). Drawn again only when what
// it shows has changed.
export function dressSign(h2) {
  const date = h2.querySelector("time")?.dateTime, style = styleOn(), choice = root.bydate || byDate(style);
  if (!date) return;
  const w = OF_THE_TEXT.test(choice) ? writtenOn(date) : null, k = key(style, choice, w);
  let s = h2.querySelector(":scope > .bd");
  if (!s) { s = document.createElement("span"); s.className = "bd"; h2.append(s); }
  if (s.dataset.k === k) return;
  s.dataset.k = k;
  const x = sign(style, choice, date, w);
  if (typeof x === "string") s.innerHTML = x; else s.replaceChildren(x);
}
// After every change of the look (src/look.js, applyLook): what is chosen stands on <html>, and every heading on the page
// is dressed again. Only the span changes: the cards and their editors are not touched.
export function showByDate() {
  root.bydate = byDate();
  for (const h2 of document.querySelectorAll("#days .day h2")) dressSign(h2);
}
// (Loom's woven moon is drawn for the screen's scale: on another screen, again)
let scaleWas = devicePixelRatio;
addEventListener("resize", () => { if (devicePixelRatio !== scaleWas) { scaleWas = devicePixelRatio; if (root.style === "loom") showByDate(); } });

// The small sign of a day for the style and the choice that are on, as HTML, for a list of dates (the timeline): nothing
// for the numbers, for nothing and for the birds (the flock counts the days of one week: beside a day far away it would
// say nothing).
export function signOn(iso) {
  const style = styleOn(), choice = byDate(style);
  if (/^(count|words|size|none|birds)$/.test(choice)) return "";
  if (style === "almanac" && choice === "moon") return moonOn(iso);
  if (style === "loom") {
    const cv = choice === "rings" ? figure(iso) : moonFigure(moonAt(iso));
    return `<img class="bd-img" alt="" src="${cv.toDataURL()}" style="width:${cv.style.width};height:${cv.style.height}">`;
  }
  return `<span class="bd">${sign(style, choice, iso).replace(/<em class="bd-ph">.*?<\/em>/, "")}</span>`;
}

// ---------------- Settings → Look ----------------
// The row "By the date": the same row in every style (static/index.html has one in the Terminal's, Almanac's and Upland's
// rows, one in Loom's and one in Modern's; the one of the style that is on shows). seg: app.js's segRadios; pick(json):
// stores it. And the style's larger picture shows the sign that is chosen, on today's date; Words and Size are those of
// the picture's own few lines there.
export function renderByDate(seg, pick) {
  const style = styleOn(), choice = byDate(style);
  root.bydate = choice;
  for (const box of document.querySelectorAll(".bd-seg")) {
    seg(box, SIGNS[style], choice, "b", (v) => pick(choose(style, v)));
    box.parentElement.querySelector(".why").textContent = WHY[choice];
  }
  const day = localDay();
  for (const pic of document.querySelectorAll("#set-picture, #alm-picture, #upl-picture, #loom-picture, #mod-picture")) {
    const b = pic.querySelector(".words b, .page b, .card b");
    if (!b || pic.hidden) continue;
    let s = b.querySelector(":scope > .bd");
    if (!s) { s = document.createElement("span"); s.className = "bd"; b.append(s); }
    const w = OF_THE_TEXT.test(choice) ? writtenIn([...b.parentElement.querySelectorAll("p")].map((p) => p.textContent).join("\n\n")) : null, k = key(style, choice, w) + day;
    if (s.dataset.k === k) continue;
    s.dataset.k = k;
    const x = sign(style, choice, day, w);
    if (typeof x === "string") s.innerHTML = x; else s.replaceChildren(x);
  }
}
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
