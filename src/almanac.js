// ---------------- Almanac (Settings → Look): everything it draws ----------------
// An engraved plate with the evening sky in it. The edge is the year (or the month, or the moon), filled in up to the
// day being read; every date carries the moon as it stood that day; behind the words the stars of the year go by. All
// of it is worked out from the dates and drawn as plain lines: nothing is loaded. The colours are static/almanac.css's,
// the frame's plain part is in index.html, because it is on screen before the diary is.
const NS = "http://www.w3.org/2000/svg", RAD = Math.PI / 180;
const f1 = (x) => x.toFixed(1), sn = (x) => Math.sin(x * RAD), cs = (x) => Math.cos(x * RAD);
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
export const MONTHS = "January February March April May June July August September October November December".split(" ");
export const EDGES = [["year", "The year"], ["month", "The month"], ["moon", "The moon"]];
// the same stars every time
const dice = (a) => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pathOf = (d) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); return p; };
export const star = (x, y, r, c = "") => `<path class="${c}" d="M${f1(x)} ${f1(y - r)}Q${f1(x + r * .12)} ${f1(y - r * .12)} ${f1(x + r)} ${f1(y)}Q${f1(x + r * .12)} ${f1(y + r * .12)} ${f1(x)} ${f1(y + r)}Q${f1(x - r * .12)} ${f1(y + r * .12)} ${f1(x - r)} ${f1(y)}Q${f1(x - r * .12)} ${f1(y - r * .12)} ${f1(x)} ${f1(y - r)}Z"/>`;

// ---------------- the moon ----------------
// Sun and moon as they stood at a moment (degrees), by the usual short series
const sky = (ms) => {
  const d = (ms - Date.UTC(2000, 0, 1, 12)) / 864e5, g = 357.529 + .98560028 * d, sun = 280.459 + .98564736 * d + 1.915 * sn(g) + .02 * sn(2 * g);
  const M = 134.963 + 13.064993 * d, F = 93.272 + 13.22935 * d, D = 297.85 + 12.190749 * d;
  return { sun, lon: 218.316 + 13.176396 * d + 6.289 * sn(M) + 1.274 * sn(2 * D - M) + .658 * sn(2 * D) + .214 * sn(2 * M) - .186 * sn(g) - .114 * sn(2 * F) + .059 * sn(2 * D - 2 * M) + .057 * sn(2 * D - g - M) + .053 * sn(2 * D + M) + .046 * sn(2 * D - g) + .041 * sn(M - g),
    lat: 5.128 * sn(F) + .281 * sn(M + F) + .278 * sn(M - F) + .173 * sn(2 * D - F) };
};
const phase = (ms) => { const s = sky(ms), p = (s.lon - s.sun) / 360; return p - Math.floor(p); }, noon = (iso) => Date.parse(iso + "T12:00Z");
// 0 new, .25 first quarter, .5 full, at noon in Greenwich
export const moonAt = (iso) => phase(noon(iso));
// where the sun stands on its yearly way at noon, in degrees: 0 at the spring equinox, 90 at midsummer (src/bydate.js)
export const sunAt = (iso) => sky(noon(iso)).sun;
// a name only on the very day it happens
export const phaseName = (iso) => {
  const a = phase(noon(iso) - 432e5), z = phase(noon(iso) + 432e5), b = z < a ? z + 1 : z, hit = (x) => (a <= x && x < b) || (a <= x + 1 && x + 1 < b);
  return hit(0) ? "New moon" : hit(.25) ? "First quarter" : hit(.5) ? "Full moon" : hit(.75) ? "Last quarter" : "";
};
// how it leans when it stands in the south: where its lit side points, and how its face is turned
const lean = (iso) => {
  const { sun, lon, lat } = sky(noon(iso)), E = 23.439, eq = (l, b) => [Math.atan2(sn(l) * cs(E) - Math.tan(b * RAD) * sn(E), cs(l)), Math.asin(sn(b) * cs(E) + cs(b) * sn(E) * sn(l))], [a, d] = eq(lon, lat), [A, D] = eq(sun, 0);
  return { lit: Math.atan2(Math.cos(D) * Math.sin(A - a), Math.sin(D) * Math.cos(d) - Math.cos(D) * Math.sin(d) * Math.cos(A - a)) / RAD, face: Math.atan(-cs(lon) * Math.tan(E * RAD)) / RAD };
};
const shade = (k, r) => `M0 ${-r}A${r} ${r} 0 0 0 0 ${r}A${(Math.abs(k) * r).toFixed(2)} ${r} 0 0 ${k > 0 ? 0 : 1} 0 ${-r}Z`;
// the dark seas as thin washes laid over each other, so they have no hard shore: Imbrium, Procellarum, Humorum and Nubium, Serenity, Tranquillity, Fecundity and Nectar, Crisium
const SEAS = [[-2.6, -4, 2.9, 2.6], [-5.1, -.6, 2.3, 3.6], [-3.6, -2, 2.6, 2.6], [-4.7, 3, 1.4, 1.4], [-1.9, 3, 2, 1.5], [-2.9, 1.2, 2, 1.7], [1.7, -3.4, 1.7, 1.6], [3.5, -1.2, 2, 1.7], [2.6, -2.2, 1.5, 1.5], [5.3, 1, 1.2, 1.8], [3.7, 1.9, 1, 1], [6.5, -2.6, .8, 1.1]].map(([x, y, a, b]) => `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}"/>`).join("");
// the shadow is drawn a little wider than it is, or two days from full could not be told from full at this size; new, quarters and full are exact
function moon(p, r = 9, { lit, face = 0 } = {}) {
  const k0 = Math.cos(2 * Math.PI * p), k = Math.sign(k0) * Math.abs(k0) ** 2.6, full = k < -.975, turn = lit == null ? (p < .5 ? 0 : 180) : 270 - lit;
  return `<circle r="${r}" class="ml"/><g class="sea" transform="scale(${(r / 9).toFixed(3)}) rotate(${f1(-face)})">${SEAS}</g><circle r="${(r * .93).toFixed(2)}" class="mr" stroke-width="${(r * .14).toFixed(2)}"/>${full ? "" : `<g transform="rotate(${f1(turn)})"><path d="${shade(Math.min(1, k + .16), r)}" class="mp"/><path d="${shade(k, r)}" class="md"/></g>`}<circle r="${r}" class="mo"/>`;
}
export const moonOn = (iso) => { const p = moonAt(iso); return `<svg class="moon" viewBox="-10 -10 20 20" aria-hidden="true" style="--full:${((1 - Math.cos(2 * Math.PI * p)) / 2).toFixed(2)}">${moon(p, 9, lean(iso))}</svg>`; };

// ---------------- the sky behind the words ----------------
// two figures for each season, from the stars' own places: [hour, degree, brightness], the lines between them, how far the figure is turned
const FIGS = {
  orion: [[[5.919, 7.41, .5], [5.242, -8.2, .1], [5.418, 6.35, 1.6], [5.796, -9.67, 2.1], [5.679, -1.94, 1.8], [5.604, -1.2, 1.7], [5.533, -.3, 2.2], [5.585, 9.93, 3.4]], "07 72 02 04 45 56 26 43 61", 0],
  auriga: [[[5.278, 46, .1], [5.992, 44.95, 1.9], [5.995, 37.21, 2.6], [5.438, 28.61, 1.6], [4.95, 33.17, 2.7], [5.033, 43.82, 3]], "01 12 23 34 45 50", 0],
  leo: [[[10.139, 11.97, 1.4], [10.122, 16.76, 3.5], [10.333, 19.84, 2], [10.278, 23.42, 3.4], [9.879, 26.01, 3.9], [9.764, 23.77, 3], [11.235, 20.52, 2.6], [11.237, 15.43, 3.3], [11.818, 14.57, 2.1]], "01 12 23 34 45 26 68 87 70", 0],
  plough: [[[11.062, 61.75, 1.8], [11.031, 56.38, 2.4], [11.897, 53.69, 2.4], [12.257, 57.03, 3.3], [12.9, 55.96, 1.8], [13.399, 54.93, 2.2], [13.792, 49.31, 1.9]], "01 12 23 30 34 45 56", 0],
  swan: [[[20.69, 45.28, 1.2], [20.371, 40.26, 2.2], [20.77, 33.97, 2.5], [19.75, 45.13, 2.9], [19.938, 35.08, 3.9], [19.512, 27.96, 3], [21.216, 30.23, 3.2]], "01 14 45 12 26 13", -20],
  lyre: [[[18.616, 38.78, 0], [18.746, 37.61, 4.3], [18.908, 36.9, 4.3], [18.982, 32.69, 3.2], [18.835, 33.36, 3.5]], "01 12 23 34 41", 0],
  horse: [[[23.079, 15.21, 2.5], [23.063, 28.08, 2.4], [.14, 29.09, 2.1], [.22, 15.18, 2.8], [1.162, 35.62, 2.1], [2.065, 42.33, 2.1], [22.691, 10.83, 3.4], [22.17, 6.2, 3.5], [21.736, 9.88, 2.4]], "01 12 23 30 24 45 06 67 78", 0],
  queen: [[[.153, 59.15, 2.3], [.675, 56.54, 2.2], [.945, 60.72, 2.5], [1.43, 60.24, 2.7], [1.907, 63.67, 3.4]], "01 12 23 34", 180],
};
// winter, spring, summer, autumn: [figure, side, size]
const SEASONS = [[["orion", "l", 206], ["auriga", "r", 128]], [["leo", "l", 190], ["plough", "r", 188]], [["swan", "l", 196], ["lyre", "r", 92]], [["horse", "l", 200], ["queen", "r", 142]]];
export const season = (iso) => Math.floor((+iso.slice(5, 7) % 12) / 3);
function figure(name, cx, cy, size, room) {
  const [stars, lines, turn] = FIGS[name], v = stars.reduce(([x, y, z], [h, d]) => [x + cs(d) * cs(h * 15), y + cs(d) * sn(h * 15), z + sn(d)], [0, 0, 0]), a0 = Math.atan2(v[1], v[0]) / RAD, d0 = Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD;
  let P = stars.map(([h, d]) => { const D = h * 15 - a0, k = 2 / (1 + sn(d0) * sn(d) + cs(d0) * cs(d) * cs(D)), x = -k * cs(d) * sn(D), y = -k * (cs(d0) * sn(d) - sn(d0) * cs(d) * cs(D)); return [x * cs(turn) - y * sn(turn), x * sn(turn) + y * cs(turn)]; });
  const [[x0, x1], [y0, y1]] = [0, 1].map((i) => { const q = P.map((p) => p[i]); return [Math.min(...q), Math.max(...q)]; }), z = Math.min(size / Math.max(x1 - x0, y1 - y0), room / (x1 - x0));
  P = P.map(([x, y]) => [cx + (x - (x0 + x1) / 2) * z, cy + (y - (y0 + y1) / 2) * z]);
  // the figure's own stars are small round points too, the brightest hardly larger, and the lines stop well short of them
  const R = stars.map((s) => Math.max(1.05, 2.3 - s[2] * .34));
  const svg = lines.split(" ").map(([a, b]) => { const A = P[a], B = P[b], l = Math.hypot(B[0] - A[0], B[1] - A[1]), e = (r) => Math.min(.36, (r + 5) / l), u = e(R[a]), w = e(R[b]); return l * (1 - u - w) < 7 ? "" : `<path class="cl" d="M${f1(A[0] + (B[0] - A[0]) * u)} ${f1(A[1] + (B[1] - A[1]) * u)}L${f1(B[0] - (B[0] - A[0]) * w)} ${f1(B[1] - (B[1] - A[1]) * w)}"/>`; }).join("") + P.map((p, i) => `<circle class="sg" cx="${f1(p[0])}" cy="${f1(p[1])}" r="${R[i].toFixed(2)}"/>`).join("");
  // no other star so near that it would look like one of the figure's own (a bright one keeps further off)
  const box = [0, 1].map((i) => { const q = P.map((p) => p[i]); return [Math.min(...q), Math.max(...q)]; });
  const free = (x, y, big) => (big ? x < box[0][0] - 34 || x > box[0][1] + 34 || y < box[1][0] - 34 || y > box[1][1] + 34
    : lines.split(" ").every(([a, b]) => { const A = P[a], u = P[b][0] - A[0], v = P[b][1] - A[1], t = Math.min(1, Math.max(0, ((x - A[0]) * u + (y - A[1]) * v) / (u * u + v * v))); return Math.hypot(x - A[0] - u * t, y - A[1] - v * t) > 11; }));
  return { svg, free };
}
// a star is a small round point, the brighter ones hardly larger: they are there when looked for, and never ask to be
const speck = (x, y, b, o, wide) => `<g class="st${b > .9 && wide ? " big" : ""}" opacity="${o.toFixed(2)}"><circle cx="${f1(x)}" cy="${f1(y)}" r="${(.4 + b * .7 + (b > .9 ? .25 : 0)).toFixed(2)}"/></g>`;
// The whole year's sky is one long strip, winter to autumn, that joins its own beginning. The page goes over it: further
// back in the diary, further back in the year. The stars keep to the margins, so none ever stands behind a word; the
// figures only show where there is room for them.
const STEP = 330, LONG = STEP * 8, PACE = .42;
export function strip(w, col) {
  const R = dice(11), g = Math.max(0, (w - col) / 2), l = g + 50, r = w - g - Math.max(52, 100 - g) + 10, wide = g > 180;
  const figs = wide ? SEASONS.flatMap((two, q) => two.map(([name, side, size], k) => figure(name, side === "l" ? (l + 41) / 2 : (r + 55 + w - 41) / 2, (q * 2 + k + .5) * STEP, size, g - 80))) : [];
  let s = "";
  for (let i = 0; i < Math.round(w * LONG / 5200); i++) {
    const x = R() * w, y = 6 + R() * (LONG - 12), b = R(), big = b > .9;
    if ((x > l && x < r + 50) || x < 48 || x > w - 48 || !figs.every((f) => f.free(x, y, big))) continue;
    s += speck(x, y, b, .2 + b * .4, wide);
  }
  for (const f of figs) s += f.svg;
  const one = `<svg viewBox="0 0 ${w} ${LONG}" style="height:${LONG}px">${s}</svg>`;
  return `<div class="skies"><div class="sky" style="height:${LONG * 2}px">${one}${one}</div></div>`;
}

// ---------------- the edge ----------------
// Clockwise from the top, like a clock: what is gone is filled in, and the mark stands on the day.
// place: how far round a day is, its label, and which year or month the edge has to be
export function place(edge, iso) {
  const d = new Date(iso + "T00:00Z"), y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (edge === "month") return { at: d.getUTCDate() / new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), on: d.getUTCDate() - 1, key: `m${y}-${m}` };
  if (edge === "moon") { const at = moonAt(iso); return { at, on: Math.round(at * 8) % 8 - 1, key: "o" }; }
  const a = Date.UTC(y, 0, 1);
  return { at: ((d - a) / 864e5 + 1) / ((Date.UTC(y + 1, 0, 1) - a) / 864e5), on: m, key: `y${y}` };
}
// head: the words set into the line where it begins and ends; days: the small divisions; marks: [place, length];
// labels: [place, short, long, where its month begins, and ends]
export function around(edge, iso) {
  const d = new Date(iso + "T00:00Z"), y = d.getUTCFullYear(), m = d.getUTCMonth(), here = place(edge, iso);
  if (edge === "month") {
    const N = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return { ...here, head: MONTHS[m], days: list(N * 4, (i) => i / N / 4).filter((_, i) => i % 4), marks: list(N - 1, (i) => [(i + 1) / N, 7]), labels: list(N, (i) => [(i + .5) / N, String(i + 1)]) };
  }
  if (edge === "moon") return { ...here, head: "", days: list(58, (i) => (i + 1) / 59), marks: list(28, (i) => [(i + 1) * 2 / 59, 5]), labels: list(7, (i) => [(i + 1) / 8, "", moon((i + 1) / 8, 7)]) };
  const a = Date.UTC(y, 0, 1), n = (Date.UTC(y + 1, 0, 1) - a) / 864e5, first = MONTHS.map((_, i) => (Date.UTC(y, i, 1) - a) / 864e5), dow = new Date(a).getUTCDay();
  return { ...here, head: String(y), days: list(n - 1, (i) => (i + 1) / n), marks: [...first.slice(1).map((x) => [x / n, 99]), ...list(n, (i) => i).filter((i) => i && (i + dow) % 7 === 1 && !first.includes(i)).map((i) => [i / n, 5])],
    labels: MONTHS.map((t, i) => [((first[i] + (first[i + 1] ?? n)) / 2) / n, t[0], t, first[i] / n, (first[i + 1] ?? n) / n]) };
}
function plate(w, h, edge, iso) {
  const A = around(edge, iso), t = 14, r = 9, gap = A.head ? A.head.length * 4.1 + 11 : 15, mid = w / 2;
  const line = (z) => { const x = t + z, X = w - x, Y = h - x, q = r - z, c = (a, b) => `A${q} ${q} 0 0 1 ${a} ${b}`; return `M${mid + gap} ${x}H${X - q}${c(X, x + q)}V${Y - q}${c(X - q, Y)}H${x + q}${c(x, Y - q)}V${x + q}${c(x + q, x)}H${mid - gap}`; };
  const p = pathOf(line(0)), P = p.getTotalLength(), at = (s) => { const L = s * P, a = p.getPointAtLength(L), b = p.getPointAtLength(Math.min(P, L + .5)), c = p.getPointAtLength(Math.max(0, L - .5)), k = Math.hypot(b.x - c.x, b.y - c.y) || 1; return [a.x, a.y, (b.x - c.x) / k, (b.y - c.y) / k]; };
  const i = 38, c = 12, X = w - i, Y = h - i, hole = (q) => `M${i + q + c} ${i + q}H${X - q - c}A${c} ${c} 0 0 0 ${X - q} ${i + q + c}V${Y - q - c}A${c} ${c} 0 0 0 ${X - q - c} ${Y - q}H${i + q + c}A${c} ${c} 0 0 0 ${i + q} ${Y - q - c}V${i + q + c}A${c} ${c} 0 0 0 ${i + q + c} ${i + q}Z`;
  const top = mid - gap - t, side = h - 2 * t, foot = w - 2 * t, ends = [top, top + side, top + side + foot, top + 2 * side + foot].map((e, j) => e - 3.86 * (j + .5));
  const off = (L, room) => { for (const e of ends) if (Math.abs(L - e) < room) return e + (L < e ? -room : room); return L; };   // nothing stands in a corner
  // a month that goes round a corner has its name in the middle of its longer straight piece
  const seat = ([q, , , a, b]) => { if (a == null) return q * P; let from = a * P, long = [from, from]; const end = b * P, piece = (z) => { if (z - from > long[1] - long[0]) long = [from, z]; }; for (const e of ends) if (e + 30 > from && e - 30 < end) { piece(e - 30); from = e + 30; } piece(end); return (long[0] + long[1]) / 2; };
  const seats = A.labels.map(seat), bend = (q) => ends.some((e) => Math.abs(q * P - e) < 10), named = (q) => A.labels.some(([, x], j) => x && Math.abs(seats[j] - q * P) < 9);
  let dk = "", mk = "", s = "";
  for (const q of A.days) { if (bend(q)) continue; const [x, y, a, b] = at(q); dk += `M${f1(x - b * 2)} ${f1(y + a * 2)}l${f1(-b * 2.6)} ${f1(a * 2.6)}`; }
  for (const [q, len] of A.marks) { if (bend(q) || (len < 50 && named(q))) continue; const near = ends.some((e) => Math.abs(q * P - e) < 36), [x, y, a, b] = at(q), z = len > 50 ? (near ? 8 : i - t - 2) : len; mk += `M${f1(x - b * 2)} ${f1(y + a * 2)}l${f1(-b * z)} ${f1(a * z)}`; }
  s += ["run", "run lit"].map((c, i) => `<path class="${c}" pathLength="1000" d="${line(-.8 * i)}" stroke-dasharray="${f1(A.at * 1000)} 1000"/>`).join("") + `<path class="dk" d="${dk}"/><path class="tk" d="${mk}"/><path class="hair" d="${line(-2)}${line(2)}M${mid + gap} ${t - 2}v4M${mid - gap} ${t - 2}v4"/>`;
  s += A.head ? `<text class="hd" x="${mid}" y="${t + 4.6}">${A.head}</text>` : `<g transform="translate(${mid} ${t + 1})">${moon(0, 7)}</g>`;
  A.labels.forEach(([, short, long], j) => {
    const put = (half, turn, deep = 13) => { const [x, y, a, b] = at(off(seats[j], half + 34) / P); return `transform="translate(${f1(x - b * deep)} ${f1(y + a * deep)})${turn && Math.abs(a) < .5 ? ` rotate(${b > 0 ? 90 : -90})` : ""}"`; };
    const flat = long && short && Math.abs(at(off(seats[j], long.length * 4.2 + 34) / P)[2]) > .5;   // along the top and the foot the names are written out; at the sides they are letters, upright, and only the present one is a word
    s += `<g class="lab${j === A.on ? " on" : ""}${short && long ? " two" : ""}${flat ? " flat" : ""}">${short ? `<text class="s" ${put(5, 0, long ? 14.5 : 13)} y="4.5">${short}</text>${long ? `<text class="l" ${put(long.length * 4.2, 1)} y="4.5">${long}</text>` : ""}` : `<g ${put(9)}>${long}</g>`}</g>`;
  });
  const corners = [[i, i], [X, i], [i, Y], [X, Y]].map(([x, y]) => star(x, y, 6, "cs")).join(""), [mx, my] = at(A.at);
  s += `<g class="now-at" transform="translate(${f1(mx)} ${f1(my)})"><circle r="7.5" class="bandf"/><circle r="5" class="dot"/><circle r="1.5" class="bandf"/></g>`;
  return `<svg viewBox="0 0 ${w} ${h}"><path fill-rule="evenodd" class="band" d="M0 0H${w}V${h}H0Z${hole(0)}"/><path class="edge" d="${hole(0)}"/><path class="fine" d="${hole(4)}"/>${corners}<g class="cut">${s}</g></svg>`;
}

// ---------------- in the window ----------------
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const today = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`; };
let shown = false, edge = "year", ground = null, days = null, pos = 0;
let plateKey = "", skyKey = "", run = null, light = null, dot = null, labels = [], length = 0, markKey = "", skies = [];
const iso = (i = Math.round(pos)) => days?.[Math.min(Math.max(i, 0), days.length - 1)] || today();

function drawPlate() {
  const box = document.getElementById("bezel"), w = innerWidth, h = innerHeight, key = [w, h, edge, place(edge, iso()).key].join();
  if (key !== plateKey || !run?.isConnected) {
    const first = !plateKey && document.getElementById("opening");
    plateKey = key; markKey = "";
    box.innerHTML = plate(w, h, edge, iso());
    [run, light] = box.querySelectorAll(".run"); dot = box.querySelector(".now-at"); labels = [...box.querySelectorAll(".lab")]; length = run.getTotalLength();
    // the plain frame was there from the first moment: what is cut into it comes up softly while the stroke is written
    if (first && !reduced.matches) box.querySelector(".cut").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: "ease-out" });
  }
  mark();
}
// The mark goes round with the dates beside the page. From one year (or month) into the next it runs on to the top, and
// from there the new one begins.
function mark() {
  if (!run) return;
  const a = Math.max(0, Math.floor(pos)), f = pos - a, A = place(edge, iso(a)), B = f ? place(edge, iso(a + 1)) : A;
  let t = A.at;
  if (f && edge === "moon") { t += (B.at + (B.at < A.at ? 1 : 0) - A.at) * f; if (t > 1) t -= 1; }
  else if (f && A.key === B.key) t += (B.at - A.at) * f;
  else if (f) t = f < .5 ? A.at + (1 - A.at) * f * 2 : B.at * (f * 2 - 1);
  const on = f < .5 ? A.on : B.on, key = `${t.toFixed(4)} ${on}`;
  if (key === markKey) return;
  markKey = key;
  const p = run.getPointAtLength(t * length);
  for (const r of [run, light]) r.setAttribute("stroke-dasharray", `${(t * 1000).toFixed(1)} 1000`);
  dot.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
  labels.forEach((n, i) => { if (n.classList.contains("on") !== (i === on)) n.classList.toggle("on"); });
}
// The day being read: the loaded dates in order, and where between them the page is (src/app.js, placeDates)
export function setMark(ds, at) {
  if (!shown) return;
  days = ds; pos = Math.min(Math.max(at, 0), ds.length - 1);
  drawPlate(); drawSky();
}

// The sky moves with the page at PACE, and rests with the season of the newest day at the page's end. Writing makes the
// page longer without moving it: the sky then stays where it is (hold), and goes on from there.
let hold = 0, rest = 0, wasY = 0, wasEnd = 0, calmAt = 0, frame = 0;
const pageEnd = () => document.documentElement.scrollHeight - (document.getElementById("page-room")?.offsetHeight || 0);
function drift() {
  frame = 0;
  if (!skies.length) return;
  wasY = scrollY; wasEnd = pageEnd();
  const y = rest + (reduced.matches ? 0 : (wasY + innerHeight - wasEnd) * PACE + hold), z = `translate3d(0,${(-(((y % LONG) + LONG) % LONG)).toFixed(2)}px,0)`;
  for (const s of skies) if (s.style.transform !== z) s.style.transform = z;
}
function grown() {
  if (document.getElementById("opening") || performance.now() < calmAt) { hold = 0; return drift(); }
  const y = scrollY, end = pageEnd();
  hold -= (y - wasY - (end - wasEnd)) * PACE; wasY = y; wasEnd = end;
}
function drawSky() {
  const col = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--col")) || 720, key = [innerWidth, innerHeight, col, season(iso(1e9))].join();
  if (key === skyKey) return;
  skyKey = key;
  for (const g of ground) g.innerHTML = strip(innerWidth, col);
  skies = ground.map((g) => g.querySelector(".sky"));
  rest = (season(iso(1e9)) * 2 + .5) * STEP - innerHeight * .31;
  drift();
}
const onScroll = () => { frame ||= requestAnimationFrame(drift); };
const onResize = () => { calmAt = performance.now() + 1200; hold = 0; drawSky(); drift(); };
const grows = new ResizeObserver(grown);

// The moon by a date, and its phase on the day it is new, half or full
export function dressDate(h2) {
  if (h2.querySelector(".moon")) return;
  const date = h2.querySelector("time").dateTime, name = phaseName(date);
  h2.insertAdjacentHTML("afterbegin", moonOn(date));
  if (name) { const s = document.createElement("span"); s.className = "ph"; s.textContent = name; h2.append(s); }
}
// The look is Almanac, or it isn't any more: nothing of it is left then. (src/look.js)
export function showAlmanac(on, kind) {
  edge = kind;
  if (on === shown) return;
  shown = on;
  plateKey = skyKey = markKey = ""; run = null; skies = [];
  if (on) {
    ground = ["desk", "veil"].map((id) => { const el = document.createElement("div"); el.id = id; el.setAttribute("aria-hidden", "true"); return el; });
    document.body.prepend(...ground);
    window.__cwAlmanac = drawPlate;
    calmAt = performance.now() + 1200;
    addEventListener("scroll", onScroll, { passive: true }); addEventListener("resize", onResize); reduced.addEventListener("change", drift);
    grows.observe(document.getElementById("days"));
    document.querySelectorAll(".day h2").forEach(dressDate);
    drawSky();
  } else {
    delete window.__cwAlmanac;
    removeEventListener("scroll", onScroll); removeEventListener("resize", onResize); reduced.removeEventListener("change", drift);
    grows.disconnect(); cancelAnimationFrame(frame); frame = 0;
    for (const el of ground) el.remove();
    document.querySelectorAll(".day h2 :is(.moon, .ph)").forEach((el) => el.remove());
  }
}

// ---------------- in Settings → Look ----------------
// the tile's small picture, in the colours of static/almanac.css (.alm-pv)
let ticks = "";
for (let i = 0; i < 26; i++) ticks += `M${8 + i * 4.16} 6v3M${8 + i * 4.16} 74v-3`;
for (let i = 0; i < 16; i++) ticks += `M6 ${9 + i * 4.13}h3M114 ${9 + i * 4.13}h-3`;
const bar = (x, y, w, h = 2.4) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.2"/>`;
export const ALMANAC_TILE = `<svg class="alm-pv" data-style="almanac" viewBox="0 0 120 80" style="background:var(--bz1)">
  <path d="${ticks}" stroke="var(--eng)" stroke-width=".8"/><rect x="4.5" y="4.5" width="111" height="71" rx="3" fill="none" stroke="var(--eng)" stroke-width=".8"/><path d="M52 4.5H68" stroke="var(--bz1)" stroke-width="3"/>
  <path d="M68 4.5H112.5A3 3 0 0 1 115.5 7.5V72.5A3 3 0 0 1 112.5 75.5H7.5A3 3 0 0 1 4.5 72.5V30" fill="none" stroke="var(--run)" stroke-width="1.8"/>
  <path d="M18 14H102A4 4 0 0 0 106 18V62A4 4 0 0 0 102 66H18A4 4 0 0 0 14 62V18A4 4 0 0 0 18 14Z" fill="var(--sky2)" stroke="var(--eng)"/><circle cx="29" cy="25" r="4.2" fill="var(--lit)" stroke="var(--accent)" stroke-width=".8"/>
  <g fill="var(--muted)">${bar(38, 23.5, 26, 3)}${bar(25, 35, 44)}${bar(25, 43, 50)}${bar(25, 51, 30)}</g><circle cx="4.5" cy="30" r="2.6" fill="var(--accent)"/>
  <g class="night" fill="var(--star)"><circle cx="90" cy="24" r=".9"/><circle cx="97" cy="38" r=".7"/><circle cx="84" cy="31" r=".6"/></g></svg>`;
// the larger one: the top of the window as it will be, with today's moon and the season's stars
export function almanacPicture(box, kind, tone, dateText) {
  const w = box.clientWidth, day = today(), key = [w, kind, day].join();
  box.dataset.tone = tone;
  if (!w || box.dataset.key === key) return;
  box.dataset.key = key;
  const h = 460, R = dice(11), [[name, , size]] = SEASONS[season(day)], fig = w > 420 && figure(name, w * .82, 122, Math.min(size, 118), 118);
  let s = "";
  for (let i = 0; i < 90; i++) { const x = R() * w, y = R() * 200, b = R(); if (y > 48 && x > w * .72 && x < w - 48 && (!fig || fig.free(x, y, b > .9))) s += speck(x, y, b, (.22 + b * .4) * (1 - y / h * .75), true); }
  if (fig) s += fig.svg;
  box.innerHTML = `<div class="gr"><svg viewBox="0 0 ${w} ${h}">${s}</svg></div><div class="words"><b>${moonOn(day)}<span>${dateText}</span><i>Today</i></b><p>The house is quiet.</p><p>Bread in the oven, stars out early.</p></div><div class="bez">${plate(w, h, kind, day)}</div>`;
}
