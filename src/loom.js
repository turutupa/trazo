// ---------------- Loom (Settings → Look): everything it draws ----------------
// The days are one long piece of plain cloth. At each day one dyed thread comes in from the edge and weaves that date's
// figure. The cloth is woven once, thread by thread, on this PC, when the look, the dye or the screen's scale changes;
// after that it only scrolls, and nothing here runs while something is written. The pictures stand on <html> as --lm-…;
// static/loom.css lays them out. The bare warp of the loading screen is in index.html, because it is there before this is.
export const DYES = [["madder", "Madder"], ["indigo", "Indigo"], ["walnut", "Walnut"]];
// the dyed wool, the cloth's own yarn, and what the cloth lies on: the colour of the title bar
const YARNS = {
  madder: { light: ["#A2502F", "#F4EBDB", "#E3D3BA"], dark: ["#C2714A", "#312922", "#191410"] },
  indigo: { light: ["#4F6078", "#F3EBDE", "#DDD5C6"], dark: ["#8399B3", "#2F2A25", "#191410"] },
  walnut: { light: ["#71543A", "#F4EBDC", "#E3D3BA"], dark: ["#B4936D", "#302922", "#191410"] },
};
// what the title bar is painted in, light and dark
export const ground = (dye) => [YARNS[dye].light[2], YARNS[dye].dark[2]];

// the same threads every time
const hash = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const scale = () => Math.max(1, Math.min(2, devicePixelRatio || 1));
const yarns = (dye, tone) => { const [wool, line, table] = YARNS[dye][tone].map(hex); return { wool, line, table, dark: tone === "dark" }; };
const canvas = (w, h) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; return cv; };
// a picture of w × h dots, each [r, g, b, a] or nothing
function paint(w, h, dot) {
  const cv = canvas(w, h), g = cv.getContext("2d"), I = g.createImageData(w, h), D = I.data;
  for (let y = 0, z = 0; y < h; y++) for (let x = 0; x < w; x++, z += 4) { const q = dot(x, y); if (q) { D[z] = q[0]; D[z + 1] = q[1]; D[z + 2] = q[2]; D[z + 3] = q[3] ?? 255; } }
  g.putImageData(I, 0, 0);
  return cv;
}

// ---------------- the cloth ----------------
// Hand-spun yarn, a little thicker and thinner along its way, so no two threads catch the light alike.
const TILE = 200, KNOT = 20;             // threads in a piece that repeats; every so many threads the yarn changes
const spun = (i, at, s) => { const n = TILE / KNOT, p = at / KNOT, a = Math.floor(p), t = p - a, q = t * t * (3 - 2 * t), u = hash(i, a % n, s), v = hash(i, (a + 1) % n, s); return u + (v - u) * q - .5; };
function spin(s) {
  const T = new Float32Array(TILE * TILE);
  for (let i = 0; i < TILE; i++) { const own = hash(i, 0, s + 5) - .5, slub = hash(i, 1, s + 5) > .93 ? 1.9 : 1; for (let j = 0; j < TILE; j++) T[i * TILE + j] = own * .55 + spun(i, j, s) * slub; }
  return T;
}
let WARP, WEFT;
// A piece of rows threads, each c dots thick; bare(y): a row where only the warp is there
function weave(rows, c, Y, bare) {
  WARP ||= spin(11); WEFT ||= spin(12);
  const W = TILE * c, H = rows * c, cv = canvas(W, H), g = cv.getContext("2d"), I = g.createImageData(W, H), D = I.data, { line, dark } = Y;
  const deep = mix(line, dark ? [0, 0, 0] : [120, 84, 46], dark ? .62 : .26), A = dark ? .17 : .05, B = dark ? .15 : .038, N = dark ? .05 : .014, SA = [], SB = [];
  for (let i = 0; i < c; i++) { const u = (i + .5) / c; SA[i] = Math.sin(Math.PI * u); SB[i] = Math.sin(Math.PI * (.14 + .72 * u)); }
  const mean = SA.reduce((a, b) => a + b) / c * (SB.reduce((a, b) => a + b) / c);
  for (let y = 0; y < rows; y++) {
    const open = bare?.(y);
    for (let x = 0; x < TILE; x++) {
      const up = (x + y) & 1, tone = up || open ? WARP[x * TILE + y % TILE] : WEFT[(y % TILE) * TILE + x];
      for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) {
        const n = hash(x * c + i, y * c + j, 7) - .5, round = open ? SA[i] * .9 : up ? SA[i] * SB[j] : SA[j] * SB[i], f = 1 + A * (round - mean) / .5 + B * tone + N * n, z = ((y * c + j) * W + x * c + i) * 4;
        const gap = open ? Math.max(0, .85 - SA[i]) * (c > 2 ? 1.1 : .5) : 0, q = gap ? mix(line, deep, Math.min(1, gap)) : line;
        D[z] = q[0] * f; D[z + 1] = q[1] * f; D[z + 2] = q[2] * f; D[z + 3] = 255;
      }
    }
  }
  g.putImageData(I, 0, 0);
  return cv;
}
// The end of the cloth, over the foot of the window: the picks come further and further apart until only the warp is left.
const FOOT = 74, LAST = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 17, 21];      // px, 4 of them past the window's end; the rows that are still woven

// ---------------- the edge ----------------
// The selvedge, where the weft turns back round a few stronger threads (loops: where there is a weft).
const GAP = 5, CORDS = 3;                // px of table beside the cloth; how many of its last threads are the edge
function selvedge(rows, c, k, Y, flip, loops = true) {
  const g0 = Math.round(GAP * k), W = g0 + CORDS * c, { line, table, dark } = Y;
  return paint(W, rows * c, (x, y) => {
    const X = flip ? W - 1 - x : x, v = (y % (2 * c) + .5) / (2 * c), turn = loops ? (1 - Math.sin(Math.PI * v)) * .4 * c : 0, d = X + .5 - g0, a = Math.max(0, Math.min(1, d - turn + .5));
    const shade = Math.max(0, 1 - (g0 - X) / (g0 * 1.1)), under = mix(table, [0, 0, 0], (dark ? .5 : .16) * shade * shade * (flip ? 1 : .6));
    if (a <= 0) return under;
    const t = Math.max(0, d) / c, u = t % 1, f = 1 + (dark ? .36 : .09) * (Math.sin(Math.PI * u) - .5) + (dark ? .05 : .014) * Math.sin((y + u * c) * Math.PI * 2 / (c * 3));
    return mix(under, line.map((v) => v * f), a);
  });
}

// ---------------- the figure of a date ----------------
// The day is counted the loom's way, wool over or wool under: five rings out from the middle are 1, 2, 4, 8 and 16, and
// the ones that are dyed add up to the day. The others are there too, hardly dyed, as the dark of the moon is.
const R = 13, SIZE = 2 * R + 1;          // threads, one css px each
const ringAt = (x, y) => { const d = Math.abs(x) + Math.abs(y); return d <= R && d % 3 < 2 ? Math.floor(d / 3) : -1; };
export const ringsOf = (day) => [1, 2, 4, 8, 16].filter((b) => day & b);
function drawFigure(day, Y, k) {
  const S = Math.round(SIZE * k), Q = 4, pale = mix(Y.line, Y.wool, Y.dark ? .27 : .24);
  return paint(S, S, (x, y) => {
    const s = [0, 0, 0]; let a = 0;
    for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
      const X = (x + (i + .5) / Q) / S * SIZE, Z = (y + (j + .5) / Q) / S * SIZE, r = ringAt(Math.floor(X) - R, Math.floor(Z) - R);
      if (r < 0) continue;
      const f = .93 + .14 * Math.sin(Math.PI * (Z % 1)) + (hash(Math.floor(Z), 0, 3) - .5) * .08, q = day >> r & 1 ? Y.wool : pale;
      a++; for (let n = 0; n < 3; n++) s[n] += q[n] * f;
    }
    return a ? [...s.map((v) => v / a), a / Q / Q * 255] : null;
  });
}
const drawn = new Map();                 // each of the 31, drawn once for a look
export function figure(iso) {
  const day = +iso.slice(8), k = scale(), key = [day, k, dye, tone].join();
  let from = drawn.get(key);
  if (!from) drawn.set(key, from = drawFigure(day, yarns(dye, tone), k));
  const cv = canvas(from.width, from.height);
  cv.getContext("2d").drawImage(from, 0, 0);
  cv.className = "lm-fig"; cv.style.width = cv.style.height = `${from.width / k}px`; cv.setAttribute("aria-hidden", "true");
  cv.title = `The rings that are dyed count the day: ${ringsOf(day).join(" + ")}`;
  return cv;
}
// The moon of a day in the same threads, where the figure stands (By the date, src/bydate.js): the lit part is dyed, the
// rest hardly, as the rings that do not count are. p: its phase, 0 new, .5 full.
function drawMoon(p, Y, k) {
  const S = Math.round(SIZE * k), Q = 4, r = 11.4, pale = mix(Y.line, Y.wool, Y.dark ? .27 : .24), K = Math.cos(2 * Math.PI * p), way = p < .5 ? 1 : -1;
  return paint(S, S, (x, y) => {
    const s = [0, 0, 0]; let a = 0;
    for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
      const X = Math.floor((x + (i + .5) / Q) / S * SIZE) - R, z = (y + (j + .5) / Q) / S * SIZE, Z = Math.floor(z) - R;
      if (X * X + Z * Z > r * r) continue;
      const lit = way * X > K * Math.sqrt(r * r - Z * Z) || K < -.985, f = .93 + .14 * Math.sin(Math.PI * (z % 1)) + (hash(Z + R, 0, 3) - .5) * .08, q = lit && K < .985 ? Y.wool : pale;
      a++; for (let n = 0; n < 3; n++) s[n] += q[n] * f;
    }
    return a ? [...s.map((v) => v / a), a / Q / Q * 255] : null;
  });
}
export function moonFigure(p) {
  const k = scale(), key = ["moon", p.toFixed(4), k, dye, tone].join();
  let from = drawn.get(key);
  if (!from) drawn.set(key, from = drawMoon(p, yarns(dye, tone), k));
  const cv = canvas(from.width, from.height);
  cv.getContext("2d").drawImage(from, 0, 0);
  cv.className = "bd-wm"; cv.style.width = cv.style.height = `${from.width / k}px`; cv.setAttribute("aria-hidden", "true");
  return cv;
}
// the thread that brings the wool in, 120 px of it: one px thick, two plies
function thread(k, Y) {
  const q = mix(Y.line, Y.wool, .88);
  return paint(Math.round(120 * k), Math.max(1, Math.round(k)), (x, y) => { const f = 1 + .09 * Math.sin((x + y) * Math.PI * 2 / (5 * k)); return q.map((v) => v * f); });
}

// ---------------- in the window ----------------
let shown = false, dye = "madder", tone = "light", key = "", tile = 1, parts = null, shift = 0, first = null, firstY = 0, frame = 0;
const root = document.documentElement.style, names = new Set();
const put = (name, v) => { names.add(name); root.setProperty(name, v); };
const days = () => document.getElementById("days");

function weaveAll() {
  const k = scale(), now = [k, dye, tone].join();
  if (now === key) return;
  key = now;
  const Y = yarns(dye, tone), c = Math.round(2 * k), size = (cv) => [`${cv.width / k}px`, `${cv.height / k}px`], rows = Math.ceil(FOOT * k / c);
  const picture = (name, cv) => { const [w, h] = size(cv); put(`--lm-${name}`, `url(${cv.toDataURL()})`); put(`--lm-${name}-w`, w); put(`--lm-${name}-h`, h); };
  picture("cloth", weave(TILE, c, Y)); picture("fell", weave(rows, c, Y, (y) => !LAST.includes(y))); picture("warp", weave(8, c, Y, () => true));
  picture("left", selvedge(40, c, k, Y)); picture("right", selvedge(40, c, k, Y, true));
  picture("foot-l", selvedge(rows, c, k, Y, false, false)); picture("foot-r", selvedge(rows, c, k, Y, true, false));
  picture("thread", thread(k, Y));
  put("--lm-gap", `${Math.round(GAP * k) / k}px`);
  tile = TILE * c / k;
  drawn.clear();
  document.querySelectorAll(".day h2").forEach((h) => { h.querySelector(".lm-fig")?.remove(); dressDay(h); });
  document.getElementById("opening")?.classList.add("strung");        // the bare warp comes up on the loading screen
  follow();
}
let aside = 0;
// The cloth scrolls with the page. Over the page's ends lies the same cloth again (.lm-veil), kept in step with it, so
// the words dissolve into it before they reach the end.
function follow() {
  if (!parts) return;
  if (scrollX !== aside) { aside = scrollX; parts[0].style.left = `${aside}px`; parts[0].style.right = `${-aside}px`; }      // (a wide table can push the page sideways)
  const at = `translate3d(0,${(-((((scrollY - shift) % tile) + tile) % tile)).toFixed(2)}px,0)`, i = parts[1].firstChild;
  if (i.style.transform !== at) i.style.transform = at;
}
// Older days loaded above push the page down, words and all: the cloth goes with the words.
function older() {
  const now = document.getElementById("top")?.nextElementSibling;
  if (!now || now === first) return;
  if (first?.isConnected) { shift = (shift + first.getBoundingClientRect().top + scrollY - firstY) % tile; parts[0].style.setProperty("--lm-y", `${shift.toFixed(2)}px`); follow(); }
  first = now; firstY = now.getBoundingClientRect().top + scrollY;
}
const grown = new MutationObserver(older);
// Days put in between others above the window (a stretch of days reached from below, src/app.js putDays) push the
// words under them down by dy, and the page is scrolled by as much: the cloth goes with the words in sight.
export function clothPushed(dy) {
  if (!parts) return;
  shift = (shift + dy) % tile; parts[0].style.setProperty("--lm-y", `${shift.toFixed(2)}px`); follow();
}
// (the scale is another one after Ctrl + or on another screen)
const onResize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { weaveAll(); follow(); }); };

// The date's figure, before the date
export function dressDay(h2) {
  if (!h2.querySelector(".lm-fig")) h2.prepend(figure(h2.querySelector("time").dateTime));
}
// The look is Loom, or it isn't any more: nothing of it is left then. (src/look.js)
export function showLoom(on, wool, light) {
  dye = wool; tone = light;
  if (on && shown) return weaveAll();
  if (on === shown) return;
  shown = on; aside = 0;
  if (on) {
    parts = ["lm-cloth", "lm-veil"].map((name) => { const el = document.createElement("div"); el.className = name; el.setAttribute("aria-hidden", "true"); return el; });
    parts[1].append(document.createElement("i"));
    parts[0].style.setProperty("--lm-y", `${shift.toFixed(2)}px`);        // back from another look: the same cloth under the same words
    document.body.prepend(...parts);
    first = null; older(); grown.observe(days(), { childList: true });
    addEventListener("scroll", follow, { passive: true }); addEventListener("resize", onResize);
    weaveAll();
  } else {
    removeEventListener("scroll", follow); removeEventListener("resize", onResize);
    grown.disconnect(); cancelAnimationFrame(frame);
    for (const el of parts) el.remove();
    for (const name of names) root.removeProperty(name);
    names.clear(); drawn.clear(); parts = first = null; key = "";
    document.querySelectorAll(".day h2 .lm-fig").forEach((el) => el.remove());
  }
}

// ---------------- in Settings → Look ----------------
// the tile's small picture, in the colours of static/loom.css (.lm-pv)
const picks = Array.from({ length: 23 }, (_, i) => `M0 ${3 + i * 3}H120`).join(""), ends = Array.from({ length: 40 }, (_, i) => `M${(1.5 + i * 3).toFixed(1)} 70V80`).join("");
const word = (x, y, w, h = 2.2, c = "var(--muted)") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.2" fill="${c}"/>`;
const diamond = (y, r) => `<path d="M22 ${y - r}l${r} ${r}l${-r} ${r}l${-r} ${-r}Z" fill="none" stroke="var(--wool)" stroke-width="1.2"/>`;
const dated = (y, r, w, now) => `<path d="M0 ${y}H16M${now ? 80 : 68} ${y}H98" stroke="var(--wool)" stroke-width=".9"/>${diamond(y, 5.4)}${diamond(y, r)}${word(32, y - 1.5, w, 3)}${now ? word(66, y - 1.3, 9, 2.6, "var(--accent)") : ""}`;
export const LOOM_TILE = `<svg class="lm-pv" data-style="loom" viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice"><rect width="120" height="80" fill="var(--yarn)"/><path d="${picks}" stroke="var(--pick)" stroke-width=".7"/>
  ${dated(15, 1.6, 30)}${word(17, 25.5, 62)}${dated(43, 3, 28, true)}${word(17, 53.5, 70)}${word(17, 61, 44)}<rect y="70" width="120" height="10" fill="var(--bare)"/><path d="${ends}" stroke="var(--yarn)" stroke-width="1.7"/></svg>`;
// the larger one: the top of the window as it will be, today. (Only while Loom is on: the cloth in it is the page's own.)
export function loomPicture(box, iso, dateText) {
  const now = [key, iso].join();
  if (!shown || box.dataset.key === now) return;
  box.dataset.key = now;
  box.innerHTML = `<div class="words"><b><span>${dateText}</span><i>Today</i></b><p>The house is quiet.</p><p>Bread in the oven, the kettle on.</p></div>`;
  box.querySelector("b").prepend(figure(iso));
}
