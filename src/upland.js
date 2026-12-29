// ---------------- Upland (Settings → Look): everything it draws ----------------
// One landscape at the foot of the window, open sky over it, and beside each date the birds of that week. All of it is
// worked out here and drawn as plain lines: nothing is loaded. The colours are static/upland.css's; they follow the
// season of the day being read (data-season), and after sunset there is a light in the hut's window (data-lit).
import { mountain, MOUNTAINS, CAP } from "./mountains.js";
export const f1 = (x) => x.toFixed(1);
const RAD = Math.PI / 180, sn = (x) => Math.sin(x * RAD), cs = (x) => Math.cos(x * RAD);
export const VIEWS = [["pines", "Pinewood"], ["moor", "Moor"], ["coast", "Coast"], ["valley", "Valley"], ["tarn", "Tarn"]];
// its colours in the dark (data-dusk)
export const DUSKS = [["northern", "Northern"], ["lastlight", "Last light"], ["spruce", "Spruce"], ["umber", "Umber"]];
// the same hills every time
export const dice = (a) => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ---------------- the light of a day ----------------
// The clock's own zone says about where the writer is: nothing is asked and nothing looked up. A zone's [latitude,
// longitude]; any other zone: the middle latitudes, at the clock's own longitude.
const PLACES = {
  "America/Los_Angeles": [37.4, -122], "America/New_York": [40.7, -74], "America/Chicago": [41.9, -87.6], "America/Denver": [39.7, -105], "America/Phoenix": [33.4, -112.1],
  "America/Toronto": [43.7, -79.4], "America/Vancouver": [49.3, -123.1], "America/Mexico_City": [19.4, -99.1], "America/Sao_Paulo": [-23.6, -46.6], "America/Argentina/Buenos_Aires": [-34.6, -58.4],
  "America/Anchorage": [61.2, -149.9], "Pacific/Honolulu": [21.3, -157.9], "America/Edmonton": [53.5, -113.5], "America/Halifax": [44.6, -63.6], "America/Lima": [-12, -77], "America/Caracas": [10.5, -66.9],
  "Atlantic/Reykjavik": [64.1, -21.9], "Europe/Brussels": [50.8, 4.4], "Europe/Budapest": [47.5, 19], "Europe/Bucharest": [44.4, 26.1], "Europe/Kyiv": [50.5, 30.5], "Europe/Kiev": [50.5, 30.5], "Europe/Moscow": [55.8, 37.6],
  "Africa/Cairo": [30, 31.2], "Africa/Lagos": [6.5, 3.4], "Africa/Nairobi": [-1.3, 36.8], "Africa/Casablanca": [33.6, -7.6], "Asia/Karachi": [24.9, 67], "Asia/Dhaka": [23.8, 90.4], "Asia/Bangkok": [13.8, 100.5],
  "Asia/Ho_Chi_Minh": [10.8, 106.7], "Asia/Saigon": [10.8, 106.7], "Asia/Jakarta": [-6.2, 106.8], "Asia/Manila": [14.6, 121], "Asia/Hong_Kong": [22.3, 114.2],
  "America/Bogota": [4.7, -74.1], "America/Santiago": [-33.4, -70.7], "Europe/London": [51.5, -.1], "Europe/Dublin": [53.3, -6.3], "Europe/Lisbon": [38.7, -9.1], "Europe/Madrid": [40.4, -3.7],
  "Atlantic/Canary": [28.1, -15.4], "Europe/Paris": [48.9, 2.4], "Europe/Berlin": [52.5, 13.4], "Europe/Rome": [41.9, 12.5], "Europe/Amsterdam": [52.4, 4.9], "Europe/Zurich": [47.4, 8.5],
  "Europe/Vienna": [48.2, 16.4], "Europe/Warsaw": [52.2, 21], "Europe/Prague": [50.1, 14.4], "Europe/Athens": [38, 23.7], "Europe/Istanbul": [41, 29], "Europe/Stockholm": [59.3, 18.1],
  "Europe/Oslo": [59.9, 10.7], "Europe/Copenhagen": [55.7, 12.6], "Europe/Helsinki": [60.2, 24.9], "Asia/Jerusalem": [31.8, 35.2], "Asia/Dubai": [25.2, 55.3], "Asia/Kolkata": [22.6, 77.2],
  "Asia/Calcutta": [22.6, 77.2], "Asia/Singapore": [1.4, 103.8], "Asia/Shanghai": [31.2, 121.5], "Asia/Taipei": [25, 121.5], "Asia/Seoul": [37.6, 127], "Asia/Tokyo": [35.7, 139.7],
  "Australia/Sydney": [-33.9, 151.2], "Australia/Melbourne": [-37.8, 145], "Australia/Brisbane": [-27.5, 153], "Australia/Perth": [-31.9, 115.9], "Australia/Adelaide": [-34.9, 138.6], "Pacific/Auckland": [-36.8, 174.8], "Africa/Johannesburg": [-26.2, 28],
};
export function here() {
  const z = Intl.DateTimeFormat().resolvedOptions().timeZone, jan = -new Date(2026, 0, 1).getTimezoneOffset(), jul = -new Date(2026, 6, 1).getTimezoneOffset();
  return PLACES[z] || [/^(Australia|Antarctica)/.test(z) || jan > jul ? -35 : 42, Math.min(jan, jul) / 4];
}
// the sun at a moment: its own latitude, and how far the sundial is ahead of the clock (in hours)
const sun = (ms) => {
  const d = (ms - Date.UTC(2000, 0, 1, 12)) / 864e5, g = 357.529 + .98560028 * d, q = 280.459 + .98564736 * d, l = q + 1.915 * sn(g) + .02 * sn(2 * g), e = 23.4393 - 3.56e-7 * d, ra = Math.atan2(cs(e) * sn(l), cs(l)) / RAD;
  return { dec: Math.asin(sn(e) * sn(l)) / RAD, eot: ((((q - ra) % 360) + 540) % 360 - 180) / 15 };
};
// when the sun stands highest there on that day
const noon = (iso, [, lon]) => { const t = Date.parse(iso + "T12:00Z") - lon * 24e4; return t - sun(t).eot * 36e5; };
// seconds from sunrise to sunset. The upper edge of the sun counts, and the air bends its light: hence .833
export const lightOf = (iso, at = here()) => {
  const d = sun(noon(iso, at)).dec, c = (sn(-.833) - sn(at[0]) * sn(d)) / (cs(at[0]) * cs(d));
  return c <= -1 ? 86400 : c >= 1 ? 0 : 2 * Math.acos(c) / RAD * 240;
};
export const sunIsDown = (ms, iso, at = here()) => Math.abs(ms - noon(iso, at)) > lightOf(iso, at) * 500;
// by the months, the other way round south of the equator
export const season = (iso) => ["winter", "spring", "summer", "autumn"][(Math.floor((+iso.slice(5, 7) % 12) / 3) + (here()[0] < 0 ? 2 : 0)) % 4];

// ---------------- the birds beside a date ----------------
// One for every day written so far in that week, Monday to Sunday: the flock of a week is always the same flock, and each
// day one more has joined it. Wild geese in the dark half of the year, in a line behind their leader; swallows in the light
// half, scattered.
const DAY = 864e5, monday = (iso) => { const t = Date.parse(iso + "T12:00Z"); return t - ((new Date(t).getUTCDay() + 6) % 7) * DAY; };
// how many birds each of these days has (the days in order, oldest first). before: the days already written in the week of
// the first one, which the page may not have loaded yet (it stands on #days), so no flock ever changes in sight. starts: the
// same count for a day that begins a stretch of its own after a jump far back (src/app.js putDays), by its place in dates.
export const flocks = (dates, before = 0, starts = []) => { let was = dates.length ? monday(dates[0]) : 0, n = before; return dates.map((d, i) => { const m = monday(d); n = starts[i] != null ? +starts[i] + 1 : m === was ? n + 1 : 1; was = m; return n; }); };
const shape = (x, y, s, turn, parts) => parts.map(([c, ...n]) => {
  let o = c;
  for (let i = 0; i < n.length; i += 2) { const a = n[i] * s, b = n[i + 1] * s; o += `${(x + a * cs(turn) - b * sn(turn)).toFixed(2)} ${(y + a * sn(turn) + b * cs(turn)).toFixed(2)} `; }
  return o;
}).join("");
// up: how high the wings are, 1 is all the way. (These four are also the gentle motion's, src/motion-upland.js: its flock)
export const goose = (x, y, s, up) => shape(x, y, s, 0, [
  ["M", -7, .1], ["C", -4.4, -1.2, -1.6, -1.7, 1, -1.2], ["C", 3, -.9, 4.4, -1, 5.7, -1.5], ["C", 6.5, -2, 7.3, -1.7, 8.5, -1], ["C", 7.3, -.7, 6.5, -.6, 5.7, -.4], ["C", 3.6, .3, 1.6, 1.4, -1, 1.3], ["C", -3.5, 1.2, -5, .7, -7, .1], ["Z"],
  ["M", -1.6, -.4], ["C", -1.7, -3.3 * up, -2.8, -6.1 * up, -5.2, -8.9 * up], ["C", -1.3, -7.2 * up, 1.7, -4.1 * up, 2.3, -.4], ["Z"],
  ["M", 1.2, -.5], ["C", 1.8, -2.9 * up, 1.9, -5.2 * up, 1.4, -7.5 * up], ["C", 3.2, -5.5 * up, 3.9, -2.9 * up, 3.3, -.5], ["Z"]]);
export const swallow = (x, y, s, turn) => shape(x, y, s, turn, [
  ["M", 6.2, -.1], ["C", 5.4, -1.1, 3.4, -1.2, 1.8, -.9], ["C", 0, -.7, -1.8, -.5, -3, -.4], ["L", -8.8, -1.9], ["L", -4.3, .1], ["L", -8.6, 2.2], ["L", -2.8, .6], ["C", -.5, 1, 3, 1.1, 4.6, .7], ["C", 5.5, .4, 6, .2, 6.2, -.1], ["Z"],
  ["M", 3.6, -.5], ["C", 2.8, -3.2, .8, -6, -4, -8.2], ["C", -1.5, -5, -.7, -2.7, -.7, -.3], ["Z"], ["M", 3.3, .5], ["C", 2.8, 2.8, 1.2, 4.9, -2.6, 6.7], ["C", -.9, 4.2, -.6, 2.2, -.8, .3], ["Z"]]);
export const SKEIN = [[0, 0], [-21, 5], [-35, -6.5], [-42, 9.5], [-63, 13], [-57, -11], [-84, 16]], LOOSE = [[0, 0], [-18, 7], [-24, -8], [-41, 3], [-55, -7], [-62, 10], [-78, 0]];
const whole = (d) => d.split(/(?=M)/).map((p) => `<path d="${p}"/>`).join("");
// the n birds of a day, and what they say: [svg, words]
export function birds(iso, n) {
  const R = dice(monday(iso) / DAY + 9), geese = /winter|autumn/.test(season(iso)), S = (geese ? SKEIN : LOOSE).slice(0, n), lo = Math.min(...S.map((p) => p[1])), hi = Math.max(...S.map((p) => p[1])), w = Math.ceil(20 - Math.min(...S.map((p) => p[0])));
  let d = "";
  for (const [a, b] of S) {
    const x = w - 11 + a + (R() - .5) * (a ? 3 : 0), y = 17 + b - (lo + hi) / 2 + (R() - .5) * (a ? 2 : 0), u = R();
    d += geese ? goose(x, y + 2.5, 1.06, a ? [1, .8, .9, .72][Math.floor(u * 4)] : .92) : swallow(x, y, .86, u * 56 - 34);
  }
  const say = `${["", "One", "Two", "Three", "Four", "Five", "Six", "Seven"][n]} ${geese ? (n > 1 ? "geese" : "goose") : "swallow" + (n > 1 ? "s" : "")}: the ${["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh"][n]} day written that week`;
  return [`<svg viewBox="0 0 ${w} 34" width="${w}" height="34">${whole(d)}</svg>`, say];
}

// ---------------- the lie of the land ----------------
export const land = (seed, amp, len) => { const R = dice(seed), P = [[1, 1], [.47, .42], [.21, .17], [.09, .06]].map(([l, a]) => [len * l * (.85 + R() * .3), a * amp, R() * 6.283]); return (x) => P.reduce((y, [l, a, p]) => y + a * Math.sin(x / l * 6.283 + p), 0); };
export const line = (w, h, at, s = 6) => { let d = `M-6 ${f1(at(-6))}`; for (let x = 0; x <= w + s; x += s) d += `L${x} ${f1(at(x))}`; return d + `V${h}H-6Z`; };
// a spruce: boughs that hang a little and are never the same on both sides
export const spruce = (x, y, s, R) => {
  const n = Math.max(4, Math.round(3.5 + s / 8)), lean = (R() - .5) * s * .04, fat = (s > 40 ? .19 : .16) + R() * .07;
  let a = "", b = "";
  for (let i = 1; i <= n; i++) {
    const t = (i + (i < n ? (R() - .5) * .5 : 0)) / n, py = y - s + s * .97 * t ** .92, up = s / n * .7, cx = x + lean * (1 - t);
    const side = (d) => { const u = s * fat * t ** .85 * (.6 + R() * .6) + .4; return [cx + d * u, py + s * .022 * R(), cx + d * u * .46, py - up * .16, u]; };
    const r = side(1), l = side(-1);
    a += `Q${f1(cx + r[4] * .42)} ${f1(py - up * .5)} ${f1(r[0])} ${f1(r[1])}L${f1(r[2])} ${f1(r[3])}`;
    b = `L${f1(l[2])} ${f1(l[3])}L${f1(l[0])} ${f1(l[1])}Q${f1(cx - l[4] * .42)} ${f1(py - up * .5)} ${f1(cx - l[4] * .16)} ${f1(py - up)}` + b;
  }
  return `M${f1(x + lean)} ${f1(y - s)}${a}L${f1(x + .5 + s * .014)} ${f1(y + 4)}H${f1(x - .5 - s * .014)}${b}Z`;
};
// woods stand in stretches: thick in the middle, thin at the ends, bare ground between. grow: where they are let stand
export const wood = (w, at, [lo, hi], thick, seed, grow = () => 0) => {
  const R = dice(seed), g = land(seed + 1, 1, 420), big = land(seed + 2, .5, 90);
  let d = "";
  for (let x = -8; x < w + 10;) {
    const k = g(x) + grow(x), s = lo + (hi - lo) * Math.max(0, Math.min(1, .35 + k * .4 + big(x) * .5)) * (.5 + R() * .5);
    if (k > .1 + R() * .35) d += spruce(x, at(x) + 1.5, s, R);
    x += (s * .16 + 1.2) * (.4 + R() * 1.5) * thick;
  }
  return d;
};
// A forest that stands close. Its trees are drawn into the edge of the land itself, in one outline, so that it ends in
// "V230H-6Z" like any land (the gentle motion tells land from what grows on it by that ending, and leaves these still).
const level = (x) => Math.max(0, Math.min(1, x)), rim = (w, at, trees) => `M-6 ${f1(at(-6))}${trees}L${w + 6} ${f1(at(w + 6))}V230H-6Z`;
// a small spruce, from its left foot over the top to its right foot
const fir = (x, y, s, R) => {
  const n = s < 8 ? 2 : s < 14 ? 3 : 4, u = s * (.15 + R() * .07), cx = x + (R() - .5) * s * .05;
  let a = "", b = "";
  for (let i = 1; i <= n; i++) {
    const t = i / n, py = y - s + s * t ** .95, side = (d) => { const r = u * t ** .8 * (.65 + R() * .55) + .3; return [f1(cx + d * r), f1(py + s * .03 * R()), f1(cx + d * r * .42), f1(py - s / n * .2)]; }, r = side(1), l = side(-1);
    a += `L${r[0]} ${r[1]}` + (i < n ? `L${r[2]} ${r[3]}` : "");
    b = (i < n ? `L${l[2]} ${l[3]}` : "") + `L${l[0]} ${l[1]}` + b;
  }
  return `${b}L${f1(cx)} ${f1(y - s)}${a}`;
};
// trees of every age side by side, close together or thinning out. thick: how close, from 0 (open ground) to 1
export const grove = (w, at, [lo, hi], seed, thick) => {
  const R = dice(seed), big = land(seed + 1, .3, 64);
  let d = "";
  for (let x = -5; x < w + 6;) {
    const k = level(thick(x)), s = lo + (hi - lo) * k * level(.62 + big(x)) * (.3 + R() * .7);
    d += `L${f1(x)} ${f1(at(x))}`;
    if (R() < k * 1.4 - .25) d += fir(x, at(x) + 1.2, s, R) + `L${f1(x + 1)} ${f1(at(x + 1))}`;
    x += (s * .17 + 1) * (.45 + R() * 1.1) * (1.9 - k * .9);
  }
  return rim(w, at, d);
};
// far away no tree can be told from the next: only the uneven edge of their tops is left, with a gap here and there and a
// few that stand out
const canopy = (w, at, seed) => {
  const R = dice(seed), g = land(seed + 1, .3, 330), h = land(seed + 2, .2, 23);
  let d = "";
  for (let x = -5; x < w + 6;) {
    const k = level(.72 + g(x) + h(x)), y = at(x);
    if (k < .15) { d += `L${f1(x)} ${f1(y)}`; x += 2; continue; }
    const s = 9.2 * k * (.36 + .64 * R()) + (R() < .06 ? 1.4 : 0), low = s * (.14 + R() * .3), u = .7 + s * .13 + R() * .4;
    d += `L${f1(x - u)} ${f1(y - low)}L${f1(x - u * .3)} ${f1(y - low - (s - low) * .42)}L${f1(x)} ${f1(y - s)}L${f1(x + u * .34)} ${f1(y - low - (s - low) * .38)}L${f1(x + u)} ${f1(y - low * .8)}`;
    x += u * (.8 + R() * 1.2 + (R() < .1 ? 1.5 : 0));
  }
  return rim(w, at, d);
};
// rough grass, and a single tree bent by the wind, with every twig
export const grass = (w, at, [lo, hi], thick, seed, grow = () => 0) => {
  const R = dice(seed), g = land(seed + 1, 1, 260);
  let d = "";
  for (let x = -4; x < w + 6; x += thick * (.4 + R() * 1.2)) {
    const k = g(x) * .6 + .4 + grow(x);
    if (k < .1) continue;
    const s = lo + (hi - lo) * Math.min(1, k) * (.3 + R() * .7), y = at(x) + 1, b = s * (R() < .16 ? -.22 * R() : .08 + R() * .5), q = Math.max(.35, s * .024);
    d += `M${f1(x - q)} ${f1(y)}Q${f1(x + b * .12 - q * .4)} ${f1(y - s * .66)} ${f1(x + b)} ${f1(y - s)}Q${f1(x + b * .16 + q * 1.5)} ${f1(y - s * .6)} ${f1(x + q)} ${f1(y)}Z`;
  }
  return d;
};
// (its leaves are always there; static/upland.css shows them in the light half of the year)
const thorn = (x, y, s, seed) => {
  const R = dice(seed), L = dice(seed + 1), D = ["", "", "", "", "", "", ""];
  let tips = "";
  const go = (x, y, l, a, n) => {
    const X = x + Math.cos(a) * l, V = y - Math.sin(a) * l, m = (R() - .5) * l * .25;
    D[n] += `M${f1(x)} ${f1(y)}Q${f1((x + X) / 2 + m)} ${f1((y + V) / 2 + m)} ${f1(X)} ${f1(V)}`;
    if (n > 4) for (let j = 0; j < 6; j++) {
      const r = s * (.012 + L() * .018), p = X + (L() - .5) * s * .11, q = V + (L() - .6) * s * .1;
      tips += `M${f1(p - r)} ${f1(q)}Q${f1(p)} ${f1(q - r * 1.3)} ${f1(p + r)} ${f1(q)}Q${f1(p)} ${f1(q + r)} ${f1(p - r)} ${f1(q)}Z`;
    }
    if (n === 6 || l < s * .035) return;
    const k = n < 5 && R() < .6 ? 3 : 2;
    for (let i = 0; i < k; i++) go(X, V, l * (.62 + R() * .22), a * .93 + (i - (k - 1) / 2) * (.62 + R() * .3) + (R() - .5) * .3 - .02, n + 1);
  };
  go(x, y + 2, s * .27, 1.42, 0);
  return `<g fill="none" stroke-linecap="round" class="twigs">${D.map((d, i) => `<path d="${d}" stroke-width="${(s * .05 * .66 ** i + .2).toFixed(2)}"/>`).join("")}</g><path class="uleaf" d="${tips}"/>`;
};
const cove = (at, sea) => (x) => Math.min(sea, at(x));   // hills that stand in water
// light on water: a road of it under the sun, fine far out and broader towards the shore, and hardly any elsewhere
export const glints = (w, y0, y1, seed, sx, hx) => {
  const R = dice(seed);
  let d = "";
  for (let y = y0; y < y1; y += 1.5 + (y - y0) * .06) for (let x = R() * 26; x < w; x += 7 + R() * 26) {
    const far = y - y0, k = Math.exp(-(((x - sx) / (30 + far * 1.5)) ** 2)), l = (3 + R() * 9 + far * .16) * (1 + k * .6), h = (.22 + far * .014) * (.7 + R() * .6), Y = y + R() * 1.4;
    if (R() < .965 - k * .72 || Math.abs(x - hx) < 34) continue;
    d += `M${f1(x - l)} ${Y.toFixed(2)}q${f1(l)} ${(-h * 2).toFixed(2)} ${f1(l * 2)} 0q${f1(-l)} ${(h * 2).toFixed(2)} ${f1(-l * 2)} 0Z`;
  }
  return `<path d="${d}" class="uglint"/>`;
};
// the hills nearest the sun are washed out by its light
export const wash = (id, x, y, r, o) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f1(x)}" cy="${f1(y)}" r="${r}"><stop stop-color="var(--glow)" stop-opacity="${o}"/><stop offset=".5" stop-color="var(--glow)" stop-opacity="${(o * .36).toFixed(2)}"/><stop offset="1" stop-color="var(--glow)" stop-opacity="0"/></radialGradient>`;
// the nearest hill has a hut on it, and somebody has put a light in the window
// (it stands on whole pixels, so that the two panes are the same)
const hut = (x, y, n) => `<g transform="translate(${x} ${Math.round(y)})"><path class="smoke" fill="url(#${n}k)" d="M-7.6 -18C-9.400 -24 -5.400 -28 -5.600 -33C-5.800 -39 -1 -42 5 -50C3.200 -42 -.6 -39 -1.200 -33.500C-1.700 -28 -6.600 -24 -5.600 -18Z"/><path class="hut" d="M-12 6V-8.200L-13.600 -7.800 -9.600 -15H-8.400V-18.200H-5V-15H9.600L13.600 -7.800 12 -8.200V6Z"/><path class="pane" d="M1 -7.500h2.500v5h-2.500zM4.500 -7.500h2.500v5h-2.500z"/></g>`;
export const H = 230;                                   // how high the landscape is, trees and all
// w: how wide; sx: where the sun went down; n: a name for its gradients. m, top: for the mountains, the room beside the
// words and how high a wall may stand in it
export function foot(w, view, sx, n, m = 0, top = CAP) {
  if (MOUNTAINS.includes(view)) return mountain(w, view, sx, n, m, top);
  const wide = w > 1080, side = (x, r) => Math.max(0, 1 - x / r) + Math.max(0, 1 - (w - x) / r), sea = view === "coast";
  const grad = (i) => `<linearGradient id="${n}${i}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${[0, 92, 118, 150][i]}" y2="${[0, 160, 190, 230][i]}"><stop stop-color="var(--f${i}${sea && i === 2 ? "b" : ""})"/><stop offset="1" stop-color="var(--f${i}${sea && i === 2 ? "" : "b"})"/></linearGradient>`;        // (water is lightest far out)
  const a = land(31, 8, 520), b = land(57, 9, 640), c = land(83, 5, 900), hx = Math.round(wide ? w * .30 : w * .27);
  const A = (x) => H - 118 + a(x), B = (x) => H - 92 + b(x) - side(x, 260) * 12, C = (x) => H - 58 + c(x) - Math.min(1, side(x, 230)) ** 1.5 * 24;
  const clear = (x) => (Math.abs(x - hx) < 19 ? -9 : 0);          // nothing grows in front of the hut
  let one, two, three, on = "";
  if (view === "moor") {
    const tx = w - (wide ? 150 : w > 560 ? 64 : 42);
    one = line(w, H, A) + line(w, H, (x) => A(x) + 14 + land(44, 7, 380)(x));
    two = line(w, H, B) + grass(w, B, [1.5, 4], 1.8, 14);
    three = line(w, H, C) + grass(w, C, [4, 13], 1.4, 15, clear) + grass(w, (x) => C(x) + 3, [10, 46], 1.3, 16, (x) => side(x, wide ? 230 : 62) * 2.4 - 1.6);
    on = `<g class="utree">${thorn(tx, C(tx), wide ? 128 : 88, 41)}</g>`;
  } else if (sea) {
    const y = H - 104, I = cove((x) => H - 108 + a(x) * 1.9, y), J = cove((x) => H - 138 + (w - x) / w * 150 + b(x) * .5, y + 7);
    one = line(w, y, I, 3) + line(w, y + 7, J, 3);
    two = "";
    three = line(w, H, C) + grass(w, C, [4, 15], 1.5, 25, clear) + grass(w, (x) => C(x) + 3, [14, 64], 1.3, 26, (x) => side(x, wide ? 260 : 70) * 2.6 - 1.7);
    on = `<path d="M-6 ${y}H${w + 6}V${H}H-6Z" fill="url(#${n}2)"/><path d="M-6 ${y}H${w + 6}V${H}H-6Z" fill="url(#${n}s)" opacity=".7"/><path d="M-6 ${y}H${w + 6}V${H}H-6Z" fill="url(#${n}e)"/>${glints(w, y + 2.5, H - 44, 7, sx, hx)}`;
  } else {
    const R = dice(5);
    let tall = "";
    for (let i = 0; i < (wide ? 34 : 11); i++) for (const d of [0, 1]) { const u = R() ** 1.4, z = (wide ? 200 : 46) * u, x = d ? w - z : z; tall += spruce(x, C(x) + 7, (128 - u * 82) * (.6 + R() * .42) * (d ? 1 : .78), R); }
    // far off only the edge of the forest; nearer, young trees close together under the old ones, with two clearings on
    // the middle ridge: behind the hut, so that its smoke stays clear, and further along
    const span = wide ? 74 : 46, glade = (x, at, r) => Math.exp(-(((x - at) / r) ** 4)), g2 = land(121, .3, 300), g3 = land(131, .5, 210);
    one = canopy(w, A, 5);
    two = grove(w, B, [4, 21], 106, (x) => 1.02 + g2(x) - glade(x, hx, span) - glade(x, w * .67, span * 1.2)) + wood(w, B, [9, 30], 1, 6, (x) => side(x, 330) * .8 - .1);
    three = grove(w, C, [6, 18], 177, (x) => side(x, 300) * .7 + g3(x) * 1.2 - glade(x, hx, 64) * 2) + wood(w, C, [10, 34], 1, 77, (x) => side(x, 280) * 1.5 - .75 - (Math.abs(x - hx) < 40 ? 3 : 0)) + tall;
  }
  return `<svg class="hills" viewBox="0 0 ${w} ${H}"><defs>${[1, 2, 3].map(grad).join("")}<linearGradient id="${n}k" x1="0" x2="0" y1="1" y2="0"><stop stop-color="var(--smoke)" stop-opacity=".5"/><stop offset="1" stop-color="var(--smoke)" stop-opacity="0"/></linearGradient>${sea ? `<radialGradient id="${n}e" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="300" gradientTransform="translate(${sx} ${H - 104}) scale(1 .2)"><stop stop-color="var(--ember)" stop-opacity=".5"/><stop offset=".45" stop-color="var(--ember)" stop-opacity=".2"/><stop offset="1" stop-color="var(--ember)" stop-opacity="0"/></radialGradient>` : ""}${wash(n + "s", sx, 40, 360, .62)}<radialGradient id="${n}l"><stop stop-color="var(--lamp)" stop-opacity=".6"/><stop offset=".3" stop-color="var(--lamp)" stop-opacity=".3"/><stop offset=".62" stop-color="var(--lamp)" stop-opacity=".09"/><stop offset="1" stop-color="var(--lamp)" stop-opacity="0"/></radialGradient></defs>
    <path d="${one}" fill="url(#${n}1)"/><path d="${one}" fill="url(#${n}s)"/>${sea ? on : ""}<path d="${two}" fill="url(#${n}2)"/><path d="${two}" fill="url(#${n}s)" opacity=".6"/><circle class="shine" cx="${hx + 3}" cy="${f1(C(hx) - 5)}" r="56" fill="url(#${n}l)"/>${hut(hx, C(hx), n)}<path d="${three}" fill="url(#${n}3)"${view === "pines" ? ` data-tall="${wide ? 68 : 22}"` : ""}/>${sea ? "" : on}</svg>`;   // (data-tall: how many of its trees, the last ones, are the tall ones at the sides)
}

// ---------------- in the window ----------------
const today = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`; };
const root = () => document.documentElement;
let shown = false, view = "pines", ground = null, day = "", stood = "", typedAt = -1e9, minute = 0, turning = 0, comes = null;

// Where the sun went down: 35 px right of the words, behind the dates. (The same sum as --right in static/upland.css.)
function sunAt() {
  const w = innerWidth, col = parseFloat(root().style.getPropertyValue("--col")) || 720, side = Math.max(0, (w - col) / 2);
  return w - side - (w <= 560 ? 78 : Math.max(52, 100 - side)) + 35;
}
// For the mountains: the room beside the words, on the left, and how high one may stand there (over a third of the window)
function roomAt() {
  if (!MOUNTAINS.includes(view)) return [];
  const w = innerWidth, col = parseFloat(root().style.getPropertyValue("--col")) || 720;
  return [Math.round(Math.max(0, (w - col) / 2) + 58 - 54), Math.round(Math.min(400, innerHeight * .38) / 10) * 10];
}
// Reading on from one season into the next, the hills take on the new colours slowly (.turning in static/upland.css); a key
// that writes something ends that at once, and none begins under one.
const writes = () => /insert|plain|replace/.test(root().dataset.mode);
const turned = () => { clearTimeout(turning); turning = 0; document.getElementById("bezel").classList.remove("turning"); };
function draw() {
  const iso = day || today(), w = innerWidth, sx = Math.round(sunAt()), room = roomAt(), at = [w, sx, view, ...room].join(), box = document.getElementById("bezel");
  const now = season(iso), was = root().dataset.season;
  if (was !== now) {
    if (was && !(writes() && performance.now() - typedAt < 2000)) { clearTimeout(turning); turning = setTimeout(turned, 1800); box.classList.add("turning"); }
    root().dataset.season = now;
  }
  if (at === stood && box.querySelector(".hills")) return;
  stood = at;
  box.innerHTML = foot(w, view, sx, "ft", ...room);
}
// the lamp: all night in the dark look, and by day from sunset to sunrise
function light() { root().dataset.lit = root().dataset.tone === "dark" || sunIsDown(Date.now(), today()) ? "1" : "0"; }
// (it is not lit or put out while somebody writes)
const later = () => { if (performance.now() - typedAt > 30000) light(); };
const typed = () => { typedAt = performance.now(); if (turning && writes()) turned(); };
// the birds beside every date
function dress() {
  const secs = [...document.querySelectorAll("#days > .entries")], n = flocks(secs.map((s) => s.dataset.date), +document.getElementById("days").dataset.weekBefore || 0, secs.map((s) => s.dataset.weekBefore));
  secs.forEach((s, i) => {
    const h = s.querySelector("h2");
    let b = h.querySelector(".ubirds");
    if (b?.dataset.n === String(n[i])) return;
    if (!b) { b = document.createElement("span"); b.className = "ubirds"; b.setAttribute("aria-hidden", "true"); h.append(b); }
    b.dataset.n = n[i];
    [b.innerHTML, b.title] = birds(s.dataset.date, n[i]);
  });
}
// The day being read (src/app.js, placeDates): the hills are in the colours of its season
export function setDay(iso) {
  if (!shown || !iso) return;
  day = iso; draw();
}
// The look is Upland, or it isn't any more: nothing of it is left then. (src/look.js)
export function showUpland(on, kind) {
  view = kind;
  if (on !== shown) {
    shown = on;
    if (on) {
      ground = ["desk", "veil"].map((id) => { const el = document.createElement("div"); el.id = id; el.setAttribute("aria-hidden", "true"); return el; });
      document.body.prepend(...ground);
      window.__cwUpland = draw;
      comes = new MutationObserver(dress); comes.observe(document.getElementById("days"), { childList: true });
      addEventListener("keydown", typed, true); addEventListener("focus", later); minute = setInterval(later, 60000);
      dress();
    } else {
      delete window.__cwUpland;
      comes.disconnect(); clearInterval(minute); turned();
      removeEventListener("keydown", typed, true); removeEventListener("focus", later);
      for (const el of ground) el.remove();
      document.querySelectorAll(".ubirds").forEach((el) => el.remove());
      stood = day = ""; delete root().dataset.season; delete root().dataset.lit;
    }
  }
  // (a wall stands higher than a hill: static/upland.css and src/look.js keep the words clear of it)
  if (on && MOUNTAINS.includes(kind)) root().dataset.walls = "1"; else delete root().dataset.walls;
  if (on && kind === "coast") root().dataset.sea = "1"; else delete root().dataset.sea;
  if (on) light();
}

// ---------------- in Settings → Look ----------------
// the tile's small picture, in the colours of static/upland.css (.upl-pv)
const bar = (x, y, w, h = 2.4) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.2"/>`;
const crest = (x) => 68 + land(4, 1.6, 120)(x) - Math.max(0, 1 - x / 26) * 5 - Math.max(0, 1 - (120 - x) / 26) * 6;
export const UPLAND_TILE = `<svg class="upl-pv" data-style="upland" viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="ut" x2="0" y2="1"><stop stop-color="var(--s1)"/><stop offset="1" stop-color="var(--t3)"/></linearGradient></defs>
  <rect width="120" height="80" fill="url(#ut)"/><g fill="var(--tl)">${bar(17, 9, 58)}${bar(17, 16, 36)}${bar(17, 35, 32, 3)}${bar(17, 44, 58, 2.2)}${bar(17, 51, 40, 2.2)}</g><path d="M17 26H92" stroke="var(--tl)" stroke-width=".8" opacity=".35"/>
  <g fill="var(--tb)">${whole([[80, 35], [67, 38.5], [69, 31]].map(([x, y]) => goose(x, y + 2, .74, .9)).join(""))}</g>
  <path d="${line(120, 80, crest, 3)}${[2, 7, 11, 108, 112, 117].map((x, i) => spruce(x, crest(x) + 2, [19, 14, 9, 11, 17, 22][i], dice(i + 3))).join("")}" fill="var(--f3)"/>
  <path d="M33 ${f1(crest(34) + 1)}v-3.5l1.5 -1.8h5l1.5 1.8v3.5z" fill="var(--f3)"/><rect x="37.5" y="${f1(crest(34) - 2)}" width="1.5" height="1.6" fill="var(--lamp)"/></svg>`;
// the larger one: the foot of the window as it will be, with today's birds. text: [the date, yesterday and today for the
// side: [number, weekday]]
export function uplandPicture(box, kind, [date, was, now]) {
  const w = box.clientWidth, iso = today(), key = [w, kind, iso].join();
  Object.assign(box.dataset, { season: season(iso), lit: root().dataset.lit || (box.dataset.tone === "dark" ? "1" : "0") });
  if (!w || box.dataset.key === key) return;
  box.dataset.key = key;
  const n = +document.querySelector("#days > .entries:last-of-type .ubirds")?.dataset.n || 3;
  // (a mountain stands only as high as the picture has room for, and its foot lies a little lower: .land.walls)
  const walls = MOUNTAINS.includes(kind);
  box.innerHTML = `<div class="gr"></div><div class="land${walls ? " walls" : ""}">${foot(Math.round(w / .72), kind, (w - 69) / .72, "fs", 0, 136)}</div>
    <div class="words"><b><span>${date}</span><span class="ubirds">${birds(iso, n)[0]}</span></b><p>The house is quiet. The oven is doing most of the work.</p><p class="more">I put a candle in the window, and it changed the whole room.</p></div>
    <div class="when"><span><b>${was[0]}</b>${was[1]}</span><span class="on"><b>${now[0]}</b>${now[1]}</span></div>`;
}
