// ---------------- Upland's two views of the mountains: a granite valley, and a tarn under a horn of rock ----------------
// Drawn like the other views (src/upland.js): plain shapes worked out here, colours from static/upland.css. Each rock has
// one outline of its own, in units of its height, so it keeps its shape at every width: only its size and its place change.
// Under the words nothing stands higher than CAP. Where the window is wide enough the rock rises in the margin beside them.
import { H, dice, land, line, spruce, wood, grove, grass, glints, wash, f1 } from "./upland.js";
export const CAP = 184;                          // (the line being written stays over it: scroll-padding in static/upland.css, WALLS in src/look.js)
export const MOUNTAINS = ["valley", "tarn"];

// ---------------- tools ----------------
const at = (x0, y0, U) => (pts) => pts.map(([u, v]) => [x0 + u * U, y0 - v * U]);
const mix = (a, b, t) => a + (b - a) * t;
const go = (pts) => pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L");
const area = (pts) => `M${go(pts)}Z`;
// a value for every width: [width, value] pairs, and straight lines between them
const by = (w, l) => { for (let i = 1; i < l.length; i++) if (w <= l[i][0]) return mix(l[i - 1][1], l[i][1], Math.max(0, (w - l[i - 1][0]) / (l[i][0] - l[i - 1][0]))); return l.at(-1)[1]; };
// a broken edge: every stretch is chipped a little, the same way every time
const crag = (pts, amp, seed, step = 4) => {
  const R = dice(seed), out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], l = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(l / step));
    for (let k = 1; k < n; k++) { const t = (k + (R() - .5) * .6) / n, d = (R() - .5) * amp; out.push([mix(ax, bx, t) + d * (ay - by) / l, mix(ay, by, t) + d * (bx - ax) / l]); }
    out.push(pts[i]);
  }
  return out;
};
// a smooth one, through all its points
const round = (pts, n = 6) => {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p = [pts[i - 1] || pts[i], pts[i], pts[i + 1], pts[i + 2] || pts[i + 1]];
    for (let k = 0; k < n; k++) { const t = k / n; out.push([0, 1].map((c) => .5 * (2 * p[1][c] + (p[2][c] - p[0][c]) * t + (2 * p[0][c] - 5 * p[1][c] + 4 * p[2][c] - p[3][c]) * t * t + (3 * p[1][c] - p[0][c] - 3 * p[2][c] + p[3][c]) * t ** 3))); }
  }
  return [...out, pts.at(-1)];
};
// a crack or a ledge: thin at both ends, never quite straight
const seam = (pts, wide, seed, rough = .7) => {
  const c = crag(pts, wide * rough, seed, 11), n = c.length - 1, side = (s) => c.map(([x, y], i) => {
    const [ax, ay] = c[Math.max(0, i - 1)], [bx, by] = c[Math.min(n, i + 1)], l = Math.hypot(bx - ax, by - ay) || 1, w = s * wide / 2 * Math.sin(Math.PI * Math.min(.94, .06 + i / n)) ** .7;
    return [x + (ay - by) / l * w, y + (bx - ax) / l * w];
  });
  return `M${side(1).concat(side(-1).reverse()).map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}Z`;
};
// snow along the top of an outline: in drifts, thick where it is level, gone where it is steep and where the wind has been
const cap = (pts, deep, seed) => {
  const R = dice(seed), n = pts.length - 1, a = R() * 6, low = pts.map(([x, y], i) => {
    const [ax, ay] = pts[Math.max(0, i - 2)], [bx, by] = pts[Math.min(n, i + 2)], level = Math.abs(bx - ax) / (Math.hypot(bx - ax, by - ay) || 1), end = Math.min(1, i / 4, (n - i) / 4);
    const drift = .5 + .62 * Math.sin(x / (deep * 5.2) + a) + .4 * Math.sin(x / (deep * 2.1) + a * 2.3) + R() * .2;
    return [x, y + deep * level ** 3 * end * Math.max(0, Math.min(1.15, drift))];
  });
  return `M${go(pts)}L${go(low.reverse())}Z`;
};
// a wood far up on a rim: only its uneven edge is seen from below
const tufts = (pts, high, seed) => {
  const R = dice(seed), g = land(seed, 1, high * 26), top = over(pts), up = [], a = pts[0][0], b = pts.at(-1)[0];
  for (let x = a; x < b; x += high * (.12 + R() * .2)) { const k = Math.min(1, Math.max(0, g(x) + .35), (x - a) / high / 3, (b - x) / high / 3); up.push([x, top(x) + .8 - k * high * (.25 + R() * .75)]); }
  return `M${go(up)}L${go([...pts].reverse().map(([x, y]) => [x, y + 1]))}Z`;
};
// the height of an outline over x
const over = (pts) => (x) => { for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [a, b] = [pts[i - 1], pts[i]]; return b[0] === a[0] ? b[1] : mix(a[1], b[1], Math.max(0, (x - a[0]) / (b[0] - a[0]))); } return pts.at(-1)[1]; };
const trees = (w, pts, size, thick, seed, k = 1) => wood(w, over(pts), size, thick, seed, (x) => (x < pts[0][0] || x > pts.at(-1)[0] ? -9 : k));
const grad = (id, [x1, y1, x2, y2], stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="var(--${c})"${a < 1 ? ` stop-opacity="${a}"` : ""}/>`).join("")}</linearGradient>`;
const fill = (d, id, more = "") => `<path d="${d}" fill="url(#${id})"${more}/>`;
const own = (d, name, o) => `<path class="${name}" d="${d}"${o ? ` opacity="${o}"` : ""}/>`;
// how large a rock can be, and where it stands. right: its outline on the side of the words. In the margin (m wide) it may be
// as high as top; else it stays under CAP and stands at x
const place = (right, high, left, base, m, top, x) => {
  for (let t = top; t > CAP + 12; t -= 4) {
    const U = (t - base) / high, k = (CAP - base) / U, r = right.findLast((p) => p[1] >= k) || right[0], n = right[right.indexOf(r) + 1], e = n ? mix(r[0], n[0], (r[1] - k) / (r[1] - n[1])) : r[0], x0 = m - Math.max(0, e) * U;
    if (x0 > left * U) return [Math.min(x0, left * U * 1.5 + (x0 - left * U) * .4), U];
  }
  return [x, (Math.min(CAP, top) - base) / high];
};
// two climbers' bed for the night: a portaledge on its straps, and the lantern in it. By day nobody is up there
const ledge = (x, y) => `<g transform="translate(${f1(x)} ${f1(y)})"><path class="ledge" d="M-3.200 0H3.200V1H-3.200ZM-3.200 .2L-.1 -7.600H.1L3.200 .2H2.850L0 -6.900L-2.850 .2Z"/><circle class="light" cy="-1.500" r="1.100"/></g>`;
// a low tent, its door closed: the light inside shows through the door
const tent = (x, y) => `<g transform="translate(${x} ${Math.round(y)})"><path class="hut" d="M-15 4L-14 2.500L-6.800 -7.300L-6.200 -7.900L-5.400 -7.500Q2 -5.900 9.600 -6.300L15.800 2.300L17 4Z"/><path class="pane" d="M-6.900 -5L-6.900 2.300H-12.200ZM-6.100 -5L-6.100 2.300H-.5Z"/></g>`;
const shine = (x, y, r, n) => `<circle class="shine" cx="${f1(x)}" cy="${f1(y)}" r="${r}" fill="url(#${n}l)"/>`;

// ---------------- the valley ----------------
const CAPITAN = [[-7, .7], [-2.3, 1.02], [-1.62, 1.1], [-1.24, 1.11], [-1.02, 1.135], [-.83, 1.17], [-.66, 1.185], [-.52, 1.155], [-.39, 1.1], [-.26, 1.045], [-.15, 1.005], [-.118, .965]];
const NOSE = [[-.118, .965], [-.112, .8], [-.088, .58], [-.055, .32], [0, 0]];
const EAST = [[-.106, .745], [-.03, .665], [.055, .575], [.1, .47], [.135, .36], [.2, .235], [.3, .1], [.4, -.02]];
const TOWERS = [[-.04, -.05], [.012, .27], [.06, .455], [.13, .57], [.235, .622], [.36, .61], [.465, .625], [.5, .77], [.55, .88], [.62, .95], [.7, .965], [.78, .925], [.855, .9], [.875, .972], [.96, .975], [1.05, .925], [1.2, .885], [1.34, .92], [1.8, 1.02], [2.4, 1.1], [3.4, 1.12]];
const DOME = [[-1.5, .1], [-1.05, .3], [-.62, .43], [-.36, .5], [-.27, .56], [-.235, .74], [-.2, .97], [-.08, 1.01], [.1, .99], [.28, .91], [.43, .76], [.55, .56], [.66, .36], [.95, .2], [1.5, .1]];

function valley(w, sx, n, m, room) {
  const base = 62, small = w <= 560, top = Math.min(room, by(w, [[980, 190], [1300, 260], [1900, 300]]));
  const [x0, U] = place([[-.118, .965], ...EAST], 1.185, 1.05, base, m, top, Math.max(112, w * .27)), P = at(x0, H - base, U);
  const free = w - sx - 46, V = Math.min(U, 160 + U * .15, Math.max(free / 1.32, Math.min(CAP, top) - base)) * (small ? .75 : 1), x1 = w - (free > 1.2 * V ? free : Math.min(1.18 * V, w * .27)), Q = at(x1, H - base + 3, V);
  const rim = crag(P(CAPITAN), 1.4, 3), nose = crag(P(NOSE), .8, 4, 7), foot = P([[0, 0], [-.3, -.15], [-7, -.15]]);
  const gap = x1 - x0, S = Math.min(U * .27, 48), hx = x0 + U * .3 + (gap - U * .3) * (gap > 500 ? .3 : .34), D = at(hx, H - base - U * .1, S);
  const out = {};
  // far off: a long back of rock, and a dome that has lost its half
  const roll = land(61, 2.6, 170), end = hx + S * 1.5, far = [[-10, H - 80], ...round([[x0 + U * .1, H - base - U * .31], [mix(x0 + U * .1, hx - S * 1.5, .3), H - base - U * .3], [mix(x0 + U * .1, hx - S * 1.5, .6), H - base - U * .24], [hx - S * 1.6, H - base - U * .12]]), ...round(D(DOME), 4)];
  for (let x = end + 8; x < w + 16; x += 8) { const t = (x - end) / (w + 10 - end); far.push([x, H - base - U * .1 - S * .1 * (1 - t) - U * .05 * Math.sin(Math.PI * t) + (roll(x) - roll(end)) * Math.min(1, (x - end) / 60)]); }
  // the middle ridge, and its foot in the mist
  const T = Math.min(U, (CAP - base - 6) / .55) * .75;
  const ridge = round([[x0 + U * .3, H - base + 8], [mix(hx, x1, .06), H - base - T * .02], [mix(hx, x1, .24), H - base - T * .15], [mix(hx, x1, .37), H - base - T * .2], [mix(hx, x1, .52), H - base - T * .33], [mix(hx, x1, .64), H - base - T * .37], [mix(hx, x1, .8), H - base - T * .5], [mix(hx, x1, .92), H - base - Math.min(T * .53, V * .58)], [x1 + V * .3, H - base - Math.min(T * .5, V * .5)]]);
  const face = [...rim, ...nose.slice(1), ...foot], east = crag(P(EAST), 1.6, 9);
  const cath = crag(Q(TOWERS), 1.8, 12);
  const slope = P([[-7, 1.02], [-2.3, 1.1], [-1.5, .86], [-1.14, .66], [-.8, .4], [-.42, .15], [-.05, -.02], [.4, -.1]]), floor = (x) => H - 63 + land(12, 2.5, 300)(x);
  out.defs = grad(n + "a", [0, H - base - U * 1.18, 0, H - base], [[0, "rm"], [.55, "rb"], [1, "f2b"]]) + grad(n + "b", [0, H - base - U * .75, 0, H - base], [[0, "ra"], [.5, "ra"], [1, "f2b"]])
    + grad(n + "c", [x1, 0, x1 + V * 1.3, 0], [[0, "ra"], [.3, "rm"], [1, "rb"]]) + grad(n + "m", [0, H - base - 34, 0, H - base + 6], [[0, "f1b", 0], [1, "f1b", .8]]);
  out.defs += grad(n + "w", [0, H - base - V * .34, 0, H - base], [[0, "fall"], [.6, "fall"], [1, "fall", .15]]) + grad(n + "p", [0, H - base - U * 1.12, 0, H - base], [[0, "rb", 0], [.3, "rb", .75], [.7, "rb", .55], [1, "rb", 0]])
    + grad(n + "q", [0, H - base - T * .5, 0, H - base + 2], [[0, "f2", .45], [.45, "f2", .36], [1, "f2b", 0]]) + grad(n + "t", [0, 128, 0, 190], [[0, "fir"], [1, "firb"]]);
  // long cracks, no two alike, and the dark that water leaves under the rim
  const cracks = [[-1.02, 1.05, -.97, .74, .7], [-.8, 1.02, -.765, .7, 1], [-.67, 1.1, -.6, .56, .8], [-.5, .98, -.425, .34, 1.2], [-.405, 1.06, -.375, .78, .7], [-.31, .9, -.24, .3, 1], [-.262, .62, -.215, .2, .6], [-.2, .97, -.155, .52, 1.1]].map(([a, b, c, d, k], i) => seam(P([[a, b], [mix(a, c, .4) - .004, mix(b, d, .4)], [c, d]]), (U * .007 + .25) * k, i + 30)).join("");
  // the heart in the wall: it steps back under it
  const heart = area(round(P([[-.6, .565], [-.625, .6], [-.68, .605], [-.72, .56], [-.71, .47], [-.655, .37], [-.575, .27], [-.51, .36], [-.47, .46], [-.47, .55], [-.51, .6], [-.565, .6], [-.6, .565]]), 4));
  const back = area(crag(P([[-.4, 1.09], [-.26, 1.03], [-.22, .74], [-.17, .4], [-.08, .04], [-.2, .04], [-.29, .4], [-.35, .74], [-.4, 1.09]]), 2, 41)) + area(crag(P([[-.94, 1.13], [-.86, 1.15], [-.8, .8], [-.73, .3], [-.82, .4], [-.9, .76], [-.94, 1.13]]), 2, 42));
  const snow = cap(rim, U * .025 + .7, 60) + cap(east.slice(0, -8), U * .025 + .7, 61);
  out.far = fill(area([...far, [w + 10, H], [-10, H]]), n + "1") + fill(area([...far, [w + 10, H], [-10, H]]), n + "s");
  if (!small) out.far += fill(area([...crag(ridge, 2, 21), [x1 + V * .2, H], [x0, H]]), n + "q");
  out.wall = fill(area(crag(P([...EAST, [.4, -.15], [-.05, -.15]]), 1.4, 9)), n + "b") + fill(area(face), n + "a") + fill(back, n + "p") + own(heart, "rshade", .62) + own(cracks, "rcrack") + own(seam(east.slice(0, -4), U * .008 + .6, 62, 0), "rlit", .9)
    + own(snow, "usnow") + own(tufts(rim.filter(([x]) => x < x0 - U * .5), U * .026 + 1.2, 70), "fir");
  // two towers across the valley, and a fall out of the hanging valley between them
  const lower = Q([[.14, .56], [.235, .622], [.36, .61], [.47, .62], [.52, .44], [.485, .25], [.45, -.1], [.2, -.1], [.17, .25]]), tower = Q([[.56, .33], [.68, .5], [.82, .56], [1.02, .57], [1.3, .7], [1.7, .66], [2.1, .72], [3.4, .74], [3.4, -.2], [.6, -.2], [.58, .1]]);
  const fall = Q([[.532, .34], [.53, .2], [.524, .06], [.512, -.06]]), veil = (k, name) => {          // it leaves the rim as a thread and drifts apart on its way down
    const u = (V * .012 + .3) * k, e = (s) => fall.map(([x, y], i) => [x + s * u * (.45 + i * .28), y]);
    return fill(area([...e(-1), ...e(1).reverse()]), n + "w", ` class="ufall ${name}"`);
  };
  out.wall += fill(area([...cath, [w + 20, H], [x1, H]]), n + "c") + own(area(crag(lower, 1.4, 14)), "rshade", .55) + own(area(crag(tower, 1.4, 15)), "rshade", .8)
    + own(seam(Q([[.62, .93], [.605, .7], [.6, .55]]), V * .01 + .3, 51) + seam(Q([[.78, .9], [.8, .72], [.84, .6]]), V * .01 + .3, 52) + seam(Q([[.3, .58], [.33, .36], [.34, .1]]), V * .01 + .3, 53) + seam(Q([[.97, .95], [.98, .8], [1.03, .64]]), V * .01 + .3, 54) + (free > V * 1.5 ? seam(Q([[1.42, .9], [1.45, .74], [1.44, .5]]), V * .012 + .3, 55) + seam(Q([[1.86, .98], [1.9, .7], [1.95, .52]]), V * .009 + .3, 56) + seam(Q([[2.3, 1.02], [2.32, .86], [2.38, .7]]), V * .012 + .3, 57) : ""), "rcrack")
    + own(cap(cath.slice(8), V * .025 + .7, 63), "usnow") + own(area(crag(Q([[.46, .5], [.53, .43], [.62, .4], [.6, .1], [.56, -.1], [.46, -.1]]), 1, 16)), "rcrack", .22) + veil(.6, "low") + veil(1, "mid") + veil(1.6, "full");
  out.wall += `<path d="M-6 ${H - base - 34}H${w + 6}V${H}H-6Z" fill="url(#${n}m)"/>`;
  const fx = x1 + V * .522, thin = land(91, .35, 260), gap2 = (x) => Math.exp(-(((x - fx) / 19) ** 4));
  out.mid = `M${go([...slope, [x0 + U, H], [-10, H]])}Z` + trees(w, slope, [3, U * .055 + 5], .62, 71) + grove(w, floor, [8, 25], 72, (x) => .92 + thin(x) - gap2(x)) + wood(w, floor, [13, 34], 1.05, 73, (x) => .3 - gap2(x) * 3);
  const [lx, ly] = P([[-.235, .6]])[0]; out.open = gap2;
  out.lamp = shine(lx, ly - 2, 30, n) + ledge(lx, ly);
  return out;
}

// ---------------- the tarn ----------------
// one horn with a blunt pinnacle at its shoulder, steep where the light is; a long ridge comes up to it from the left, and a shoulder runs off into the haze
const HORN = [[-8, -.1], [-4.6, .06], [-3.7, .16], [-3.05, .21], [-2.5, .33], [-2.05, .38], [-1.62, .48], [-1.28, .53], [-1, .605], [-.78, .625], [-.6, .67], [-.47, .675], [-.36, .72], [-.27, .78], [-.225, .845], [-.188, .912], [-.166, .928], [-.145, .92], [-.125, .89], [-.1, .885], [-.068, .945], [-.035, .985], [0, 1.03], [.028, 1.005], [.05, .94], [.085, .87], [.12, .8], [.2, .7], [.28, .6], [.37, .52], [.5, .45], [.66, .445], [.84, .42], [1.1, .375], [1.45, .27], [1.9, .185], [2.5, .09], [3.2, -.06]], TIP = HORN.findIndex(([u]) => u === 0);
// a fir that has stood alone: boughs all the way down, hanging, each tier lying on the one below, and no two sides alike
const fir = (x, y, s, seed) => {
  const R = dice(seed), n = 15; let a = "", b = "";
  const X = (t) => x + s * .02 * Math.sin(t * 2.6) * (1 - t);
  for (let i = 1; i <= n; i++) {
    const t = (i + (i < n ? (R() - .5) * .4 : 0)) / n, py = y - s + s * .93 * t ** .95, up = s / n;
    const side = (d) => {                        // a bough: out and down, a second tip under the first, and back in to the trunk
      const u = s * (.03 + .165 * t ** .8) * (R() < .16 ? .5 : .74 + R() * .42), q = py + s * .012 * R() + u * .16, c = X(t);
      return [`${f1(c + d * u * .5)} ${f1(py - up * .62)} ${f1(c + d * u)} ${f1(q)}`, `${f1(c + d * u * .74)} ${f1(q - up * .1)}`, `${f1(c + d * u * .62)} ${f1(q + up * .22)}`, `${f1(c + d * u * .62)} ${f1(q - up * .02)}`, `${f1(c + d * u * .1)} ${f1(py - up * .95)}`];
    }, r = side(1), l = side(-1);
    a += `L${r[4]}Q${r[0]}L${r[1]}L${r[2]}L${r[3]}`;
    b = `L${l[3]}L${l[2]}L${l[1]}L${l[0].split(" ").slice(2).join(" ")}Q${l[0].split(" ").slice(0, 2).join(" ")} ${l[4]}` + b;
  }
  return `M${f1(X(0) + .3)} ${f1(y - s * 1.04)}${a}L${f1(x + s * .013 + .4)} ${f1(y - s * .05)}L${f1(x + s * .02 + .5)} ${f1(y + 4)}H${f1(x - s * .02 - .5)}L${f1(x - s * .013 - .4)} ${f1(y - s * .05)}${b}Z`;
};
function tarn(w, sx, n, m, room) {
  // (from foot to summit, and how far across)
  const base = 92, high = Math.min(room, by(w, [[420, 150], [760, 165], [900, 178], [980, 190], [1300, 250], [1900, 290]]));
  // (a wide column leaves the summit no room beside the words: it stays low then, and stands where it would)
  const beside = high > CAP && m > 118, top = beside ? high : Math.min(high, CAP - 4), U = (top - base) / 1.03;
  const x0 = w < 900 ? w * .28 : Math.min(beside ? m - 26 : w, by(w, [[900, 180], [980, 110], [1300, 200], [1900, 380]])), P = at(x0, H - base, U), out = {}, y = H - 88;
  const peak = crag(P(HORN), 1.2, 6);
  // the far ridge: low, broken, and nearly gone in the light
  const R = dice(37), hills = land(37, 7, 260), chips = land(38, 2.2, 38), far = [];
  for (let x = x0 + U * .6; x < w + 14; x += 5 + R() * 7) far.push([x, H - 91 - Math.max(1, Math.min(28, 13 + hills(x) + chips(x) + R() * 1.6)) * Math.min(1, (x - x0 - U * .6) / 120 + .1)]);
  out.defs = grad(n + "a", [x0 - U * 1.1, 0, x0 + U * .7, 0], [[0, "rb"], [.42, "rm"], [.72, "ra"], [1, "ra"]]) + grad(n + "v", [x0, H - base - U, x0 - U * .12, H - base - U * .34], [[0, "rb", .95], [.35, "rb", .72], [1, "rb", 0]]) + grad(n + "m", [0, H - base - U * .42, 0, y], [[0, "f1b", 0], [1, "f1b", .8]])
    + grad(n + "h", [x0 + U * .4, 0, x0 + U * 2.6, 0], [[0, "f1b", 0], [1, "f1b", .6]])
    + `<radialGradient id="${n}e" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="300" gradientTransform="translate(${sx} ${y}) scale(1 .2)"><stop stop-color="var(--ember)" stop-opacity=".6"/><stop offset=".45" stop-color="var(--ember)" stop-opacity=".24"/><stop offset="1" stop-color="var(--ember)" stop-opacity="0"/></radialGradient>`;
  const low = area([...far, [w + 14, H], [x0 + U * .6, H]]);
  out.far = fill(low, n + "1", ` opacity=".5"`) + fill(low, n + "s", ` opacity=".7"`);
  // the side the sun has left: its edge comes down from the summit to the left, and is lost half way
  const tip = P([HORN[TIP]])[0], shade = [...peak.slice(0, peak.findIndex(([x, y]) => x === tip[0] && y === tip[1]) + 1), ...crag(P([[0, 1.03], [-.012, .93], [-.06, .84], [-.085, .74], [-.17, .64], [-.24, .52], [-.4, .4], [-.62, .22], [-.9, -.1]]), 1.3, 18, 6)];
  const body = area([...peak, [x0 + 3.2 * U, H], [x0 - 8 * U, H]]);
  out.wall = fill(body, n + "a") + fill(body, n + "h") + fill(area([...shade, [x0 - 8 * U, H]]), n + "v");
  // four cracks, and they run the way the rock falls
  out.wall += own([[[.03, .94], [.052, .8], [.11, .64], [.2, .47]], [[-.12, .83], [-.19, .73], [-.31, .59], [-.43, .5]], [[-.7, .61], [-.92, .48], [-1.2, .36]], [[.6, .42], [.86, .36], [1.12, .27]]].map((l, i) => seam(P(l), U * .009 + .4, 100 + i, .4)).join(""), "rcrack", ".3");
  const patch = (l, i) => seam(P(l), U * .014 + .5, 110 + i, .25);
  out.wall += own(seam(peak.filter(([x]) => x > x0 + U * .015 && x < x0 + U * .42), U * .009 + .6, 109, 0), "rlit", .85)
    + own(cap(peak.filter(([x]) => x < x0 - U * .25), U * .03 + .7, 111) + cap(peak.filter(([x]) => x > x0 + U * .4 && x < x0 + U * 1.7), U * .025 + .7, 112) + [[[-.56, .5], [-.4, .55], [-.29, .565]], [[-1.3, .36], [-1.12, .41], [-.98, .42]]].map(patch).join(""), "usnow");
  out.wall += `<path d="M-6 ${f1(H - base - U * .42)}H${w + 6}V${H}H-6Z" fill="url(#${n}m)"/>`;
  const shore = (x) => H - 91 + land(16, 2, 340)(x);
  out.wall += own(line(w, y, (x) => Math.min(y, shore(x))) + wood(w, (x) => Math.min(y, shore(x)), [4, 17], .8, 74, (x) => Math.max(0, 1 - Math.abs(x - x0) / (U * 2.4)) * 1.3 - .1 - (Math.abs(x - sx) < 60 ? .7 : 0)), "fir").replace("<path", '<path data-m="shore"');
  // the water, and the sky's last light on it
  out.wall += `<path d="M-6 ${y}H${w + 6}V${H}H-6Z" fill="url(#${n}2)"/><path d="M-6 ${y}H${w + 6}V${H}H-6Z" fill="url(#${n}s)" opacity=".8"/><path d="M-6 ${y}H${w + 6}V${H}H-6Z" fill="url(#${n}e)"/>${glints(w, y + 2.5, H - 46, 7, sx, -99)}`;
  const c = land(83, 4, 900), side = (x, r) => Math.max(0, 1 - x / r) + Math.max(0, 1 - (w - x) / r), C = out.near = (x) => H - 54 + c(x) - Math.min(1, side(x, 230)) ** 1.5 * 16;
  const tx = w - by(w, [[420, 30], [760, 46], [980, 70], [1300, 120]]), X = Math.round(w > 1080 ? w * .36 : w * .42);
  out.lamp = shine(X - 6, C(X) - 3, 44, n) + tent(X, C(X));
  out.bank = own(grass(w, (x) => C(x) + 1.5, [1, 11], 2.6, 15, (x) => (Math.abs(x - X) < 20 ? -9 : .1)), "bank");
  out.on = fir(tx, C(tx) + 3, top < CAP ? 85 : 89, 7);
  out.lake = true;
  return out;
}

export function mountain(w, view, sx, n, m, top) {
  const v = { valley, tarn }[view](w, sx, n, m, top), wide = w > 1080, R = dice(5), c = land(83, 5, 900), lake = v.lake;
  const side = (x, r) => Math.max(0, 1 - x / r) + Math.max(0, 1 - (w - x) / r), C = v.near || ((x) => H - 52 + c(x) - Math.min(1, side(x, 230)) ** 1.5 * 16);
  let near = line(w, H, C);
  let tall = 1; if (lake) near += v.on;
  else {
    near += wood(w, C, [10, 31], .95, 77, (x) => side(x, 300) * 1.5 - .3 - v.open(x) * 4); tall = 0;
    const one = (x, s) => { const t = spruce(x, C(x) + 7, s, R); if (v.open(x) < .3) { near += t; tall++; } };
    for (const [at, n, s] of wide ? [[.4, 6, 46], [.66, 7, 56]] : [[.6, 6, 44]]) for (let i = 0; i < n; i++) one(w * at + (R() - .5) * n * 11, s * (.55 + R() * .5));   // a few old pines on the meadow
    for (let i = 0; i < (wide ? 32 : 15); i++) for (const d of [0, 1]) { const u = R() ** 1.4, z = (wide ? 200 : d ? 44 : 92) * u, x = d ? w - z : z; one(x, (108 - u * 66) * (.6 + R() * .42) * (d ? 1 : .8)); }
  }
  const g = (i) => `<linearGradient id="${n}${i}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${[0, 92, 128, 150][i]}" y2="${[0, 160, 190, 230][i]}"><stop stop-color="var(--f${i}${lake && i === 2 ? "b" : ""})"/><stop offset="1" stop-color="var(--f${i}${lake && i === 2 ? "" : "b"})"/></linearGradient>`;
  // (data-m names the parts that the gentle motion takes apart; data-tall says how many of the near trees, the last ones in
  // its outline, are the tall ones)
  return `<svg class="hills walls" viewBox="0 0 ${w} ${H}"><defs>${[1, 2, 3].map(g).join("")}${v.defs}${wash(n + "s", sx, 40, 420, .62)}<radialGradient id="${n}l"><stop stop-color="var(--lamp)" stop-opacity=".75"/><stop offset=".3" stop-color="var(--lamp)" stop-opacity=".3"/><stop offset=".62" stop-color="var(--lamp)" stop-opacity=".09"/><stop offset="1" stop-color="var(--lamp)" stop-opacity="0"/></radialGradient></defs>
    ${v.far}${v.wall}${lake ? "" : v.lamp + fill(v.mid, n + "t", ` data-m="mid"`) + fill(v.mid, n + "s", ` opacity=".5" data-m="same"`)}${v.bank || ""}${lake ? v.lamp : ""}<path d="${near}" fill="url(#${n}3)" data-m="near" data-tall="${tall}"/></svg>`;
}
