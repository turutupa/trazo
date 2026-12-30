// loom: gentle motion (src/motion.js), one of three (Settings → Look, beside the switch; kept in "diary.loom" as move). The
// words and the cloth never move: only the light on the cloth does.
//   light    a window's light, with the shadow of a branch that moves in the wind, and a cloud now and then. If asked
//            ("sun" in diary.loom) it follows the clock: low and amber from one side in the morning, steep and pale at
//            noon, from the other side in the evening, and at night the moon's, as strong as it stands that night
//   draught  a breath of air goes through the cloth from the right: folds rise, travel, and settle again
//   rain     the same window on a wet day: drops gather on the glass and run, and their shadows run down the cloth. What
//            is heard of it is in src/rain.js, and only if asked
// What it costs: each picture is drawn very small and shown large (all of it is soft, so nothing is lost), FPS times a
// second at most. While he writes, or another window is in use, it slows to a stop and nothing is drawn at all.
import { moonAt } from "./almanac.js";
import { rainSeen, drip } from "./rain.js";

export const WEAVES = [["light", "Light"], ["draught", "Draught"], ["rain", "Rain"]];
export const WEAVE_WHY = { light: "The sun through a window", draught: "A breath of air", rain: "A wet day" };

const FPS = 30, SETTLE = 1.4;                    // pictures a second; s in which it comes to a stop, and goes on again
const smooth = (t) => t * t * (3 - 2 * t), held = (t) => Math.max(0, Math.min(1, t)), mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const chance = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
// slow and never the same: 0 to 1, a new height every second of t
const wander = (t, s) => { const i = Math.floor(t), a = chance(i + s * 57), b = chance(i + 1 + s * 57); return a + (b - a) * smooth(t - i); };
const layer = (name) => { const n = document.createElement("canvas"); n.className = name; n.setAttribute("aria-hidden", "true"); return n; };

// A small picture over the cloth and under the words. draw({ g, w, h, t, dot, since, pace }): t: its own clock, s; dot: px
// to one of its dots; pace: 1 when it moves freely, less while it comes to rest. woken(t): it goes on after a stop.
// minutes: while it stands still, it is drawn again once a minute (the sun goes on)
function sheet({ fps = FPS, dotFor, draw, woken, minutes = false }) {
  const cv = layer("mo-loom"), g = cv.getContext("2d"), still = new Set(), w = innerWidth, h = innerHeight, dot = dotFor(w, h);
  document.getElementById("tube").after(cv);
  cv.width = Math.ceil(w / dot); cv.height = Math.ceil(h / dot); cv.style.width = `${cv.width * dot}px`; cv.style.height = `${cv.height * dot}px`;
  let frame = 0, minute = 0, t = 20, pace = 1, last = performance.now();
  const paint = (since) => draw({ g, w, h, t, dot, since, pace: smooth(pace) });
  function step(now) {
    frame = requestAnimationFrame(step);
    const gone = (now - last) / 1000;
    if (gone < 1 / fps - .004) return;
    const long = Math.min(.1, gone); last = now;
    pace = held(pace + (still.size ? -1 : 1) * long / SETTLE);
    t += long * smooth(pace); paint(long * smooth(pace));
    if (still.size && !pace) halt();
  }
  function halt() { cancelAnimationFrame(frame); frame = 0; if (minutes) minute = setInterval(() => paint(0), 60000); }
  const hold = (why, on) => { on ? still.add(why) : still.delete(why); if (!still.size && !frame) { clearInterval(minute); woken?.(t); last = performance.now(); frame = requestAnimationFrame(step); } };
  paint(0); frame = requestAnimationFrame(step);
  return { cv, quiet: (on) => hold("writing", on), rest: (on) => hold("away", on), stop() { cancelAnimationFrame(frame); clearInterval(minute); cv.remove(); } };
}

// ---------------- the hour ----------------
// The sun's rise and set, in hours of the clock, from the day of the year alone: no place is asked for. The latitude is a
// middle one (40°), and south of the equator, which the clock tells by when summer time is, the year is the other way round.
export function sunTimes(date) {
  const y = date.getFullYear(), jan = -new Date(y, 0, 1).getTimezoneOffset(), jul = -new Date(y, 6, 1).getTimezoneOffset(), noon = 12 + (-date.getTimezoneOffset() - Math.min(jan, jul)) / 60;
  const day = (Date.UTC(y, date.getMonth(), date.getDate()) - Date.UTC(y, 0, 0)) / 864e5, tilt = (jan > jul ? 1 : -1) * .4093 * Math.cos(2 * Math.PI * (day + 10) / 365);
  const half = Math.acos(-Math.tan(.698) * Math.tan(tilt)) * 12 / Math.PI;
  return [noon - half, noon + half];
}
const EMBER = [255, 150, 96], GOLD = [255, 184, 110], NOON = [255, 218, 172], MOON = [198, 202, 200];
// How the light falls at an hour (0 to 24) of a day: side: -1 as the sun or the moon comes up, 1 as it goes down; high: 0
// to 1; strength, nothing for a moment between the two; its colour. full: how much of the moon is lit, 0 to 1
export function lightAt(hour, date, full) {
  const [up, down] = sunTimes(date), day = hour > up && hour < down;
  const part = day ? (hour - up) / (down - up) : ((hour - down + 24) % 24) / (24 - down + up), side = part * 2 - 1, high = Math.sin(Math.PI * part);
  if (!day) return { side: side * .7, high, strength: smooth(held(high / .16)) * (.42 + .3 * full), colour: MOON, moon: true };
  return { side, high, strength: smooth(held(high / .14)), colour: high < .45 ? mix(EMBER, GOLD, high / .45) : mix(GOLD, NOON, held((high - .45) / .5)), moon: false };
}
const lit = (d) => (1 - Math.cos(2 * Math.PI * moonAt(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`))) / 2;

// ---------------- the window ----------------
const sized = (h) => Math.max(.72, Math.min(1.25, h / 760)), BAR = 17;
// Its light lies aslant: across (1, uy), down (vx, 1). The panes are drawn into m; what comes back gives a place on the
// glass. They hardly change from one picture to the next, so they are drawn once, in kept, until they have moved.
function panes(m, dot, h, big, W, kept) {
  for (const k in W) W[k] = Math.round(W[k] * (k === "uy" || k === "vx" ? 2000 : 2)) / (k === "uy" || k === "vx" ? 2000 : 2);
  const { ox, oy, pw, ph, uy, vx } = W, at = (a, b) => [ox + a + b * vx, oy + a * uy + b], key = Object.values(W).join();
  if (kept.key !== key) { kept.key = key; paned(kept.m ||= glass(m), dot, h, big, W, at); }
  m.setTransform(1, 0, 0, 1, 0, 0); m.globalCompositeOperation = "copy"; m.filter = "none"; m.drawImage(kept.m.canvas, 0, 0);
  m.globalCompositeOperation = "source-over"; m.setTransform(1 / dot, 0, 0, 1 / dot, 0, 0);
  return at;
}
function paned(m, dot, h, big, { pw, ph, blur }, at) {
  const bar = BAR * big;
  m.setTransform(1, 0, 0, 1, 0, 0); m.filter = "none"; m.clearRect(0, 0, m.canvas.width, m.canvas.height);
  m.setTransform(1 / dot, 0, 0, 1 / dot, 0, 0); m.filter = `blur(${(blur * big / dot).toFixed(2)}px)`;
  m.beginPath();
  for (let i = 0; i < 2; i++) for (let j = 0; j < 4; j++) {
    const a = i * (pw + bar), b = j * (ph + bar);
    [at(a, b), at(a + pw, b), at(a + pw, b + ph), at(a, b + ph)].forEach(([x, y], k) => (k ? m.lineTo(x, y) : m.moveTo(x, y))); m.closePath();
  }
  const fall = m.createLinearGradient(0, 0, 0, h); fall.addColorStop(0, "#000"); fall.addColorStop(.7, "rgb(0 0 0 / .8)"); fall.addColorStop(1, "rgb(0 0 0 / .45)");
  m.fillStyle = fall; m.fill();
}
const glass = (g) => { const cv = document.createElement("canvas"); cv.width = g.canvas.width; cv.height = g.canvas.height; return cv.getContext("2d"); };
// The light on the cloth. In the dark it is added; on the pale cloth the rest lies in a little shade instead, in the colour
// given, with a touch (tint) of the light's own. It ends softly where the bare warp and the title bar's shadow begin.
function lay(g, mask, h, dark, colour, strength, shade, tint = 0) {
  const W = g.canvas.width, H = g.canvas.height, rgb = (c) => `rgb(${c.map(Math.round).join(" ")})`, all = (how, alpha, fill) => { g.globalCompositeOperation = how; g.globalAlpha = alpha; g.fillStyle = fill; g.fillRect(0, 0, W, H); };
  g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.clearRect(0, 0, W, H);
  if (dark) { all("source-over", .12 * strength, rgb(colour)); g.globalCompositeOperation = "destination-in"; g.globalAlpha = 1; g.drawImage(mask, 0, 0); }
  else { all("source-over", .11, rgb(shade)); g.globalCompositeOperation = "destination-out"; g.globalAlpha = strength; g.drawImage(mask, 0, 0); if (tint) all("destination-over", tint, rgb(colour)); }
  const ends = g.createLinearGradient(0, 0, 0, H);
  ends.addColorStop(0, "rgb(0 0 0 / .3)"); ends.addColorStop(Math.min(.2, 50 / h), "#000"); ends.addColorStop(Math.max(.5, 1 - 210 / h), "#000"); ends.addColorStop(Math.max(.6, 1 - 76 / h), "transparent");
  all("destination-in", 1, ends);
}

// ---------------- light ----------------
// the branches: where each begins (in shares of the window's light), which way it hangs, how many steps long it is
const BRANCHES = [[1.12, -.06, 2.55, 9], [1.16, .2, 2.75, 8], [1.1, .47, 2.95, 7], [.62, -.12, 2.05, 6]];
function light(ctx) {
  const dark = ctx.tone === "dark", sun = ctx.weave.sun, kept = {}; let m = null;
  // the light at this minute, or null for the one light that stays
  let at = -1e9, now = null;
  const falls = () => {
    if (!sun) return null;
    if (ctx.tune.hour === undefined && performance.now() - at < 1000) return now;
    const d = new Date(); at = performance.now();
    return now = lightAt(ctx.tune.hour ?? d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600, d, lit(d));
  };
  function leaf(x, y, a, long, wide) {
    const dx = Math.cos(a), dy = Math.sin(a), ex = x + dx * long, ey = y + dy * long, mx = x + dx * long * .42, my = y + dy * long * .42;
    m.moveTo(x, y); m.quadraticCurveTo(mx - dy * wide, my + dx * wide, ex, ey); m.quadraticCurveTo(mx + dy * wide, my - dx * wide, x, y);
  }
  return sheet({ dotFor: (w, h) => Math.max(4, Math.sqrt(w * h / 90000)), minutes: sun, draw({ g, w, h, t, dot }) {
    m ||= glass(g);
    const big = sized(h), L = falls();
    let W = { ox: w * .4 + 40 * Math.sin(t / 190), oy: -46 * big, pw: 178 * big, ph: 206 * big, uy: .13, vx: .46, blur: 7 };
    if (L) {
      // low light lies long and far aslant, and from the other side in the evening; high light stands steep and short
      const vx = .13 - .8 * L.side, pw = (178 + 14 * L.high) * big, middle = w * (.5 - .17 * L.side) + 16;
      W = { ox: middle - pw - vx * h * .5, oy: -46 * big, pw, ph: (250 - 66 * L.high) * big, uy: -.15 * L.side, vx, blur: 9 - 3 * L.high + (L.moon ? 2 : 0) };
    }
    const place = panes(m, dot, h, big, W, kept);
    // the branch in front of it: a wind that comes and goes bends it, most at its tip, and the leaves shiver a little
    m.globalCompositeOperation = "destination-out"; m.filter = `blur(${(5 * big / dot).toFixed(2)}px)`;
    const wind = (.25 + .75 * wander(t / 5.5, 1)) * (L?.moon ? .7 : 1), full = 2 * W.pw + BAR * big, deep = 4 * W.ph, lean = L ? .2 * (.46 - W.vx) : 0;
    m.beginPath();
    BRANCHES.forEach(([a, b, way, n], k) => {
      let [x, y] = place(a * full, b * deep), turn = way + lean;
      const bend = (.052 * Math.sin(t * .95 + k * 1.7) + .02 * Math.sin(t * 2.2 + k * 2.9) + .05 * (wind - .5)) * wind;
      for (let i = 0; i < n; i++) {
        turn += bend * (.35 + i / n) + (k % 2 ? -.035 : .03);
        const step = 39 * big, shiver = .1 * wind * Math.sin(t * 2.7 + i * 1.3 + k), size = (1 - .35 * i / n) * big;
        const nx = x + Math.cos(turn) * step, ny = y + Math.sin(turn) * step, px = -Math.sin(turn) * 1.6, py = Math.cos(turn) * 1.6;
        m.moveTo(x + px, y + py); m.lineTo(nx + px, ny + py); m.lineTo(nx - px, ny - py); m.lineTo(x - px, y - py); m.closePath();
        leaf(nx, ny, turn + .82 + shiver, 62 * size, 17 * size); leaf(x, y, turn - .9 - shiver, 57 * size, 16 * size);
        x = nx; y = ny;
      }
      leaf(x, y, turn, 56 * big, 14 * big);
    });
    m.fillStyle = "rgb(0 0 0 / .8)"; m.fill(); m.filter = "none";
    // a cloud passes: the light pales and comes back
    const cloud = .6 + .4 * smooth(Math.min(1, 1.6 * wander(t / 13, 2)));
    if (!L) return lay(g, m.canvas, h, dark, [255, 186, 118], cloud, [112, 70, 28]);
    lay(g, m.canvas, h, dark, L.colour, cloud * L.strength * (dark ? 1 - .14 * L.high : 1), L.moon ? [66, 62, 66] : mix([128, 62, 26], [104, 74, 40], L.high), L.moon ? .01 : .04 * (1 - L.high));
  } });
}

// ---------------- draught ----------------
// The cloth hangs in folds that are hardly there. Every EVERY seconds a breath of air comes in from the right: where it is,
// the folds stand up and are carried along, more so lower down, where the cloth is free. One smaller breath goes back.
const EVERY = 15, FIRST = 18.5;                  // s; when on the sheet's clock the first one comes (it begins at 20)
function draught(ctx) {
  const dark = ctx.tone === "dark", UP = dark ? [255, 200, 146, 18] : [255, 254, 246, 120], DOWN = dark ? [0, 0, 0, 125] : [104, 64, 26, 34], SHEEN = dark ? [255, 204, 152, 15] : [255, 255, 250, 90];
  const top = layer("mo-loom mo-loom-sheen"), s2 = top.getContext("2d");
  let I = null, J = null, skip = 0;              // skip: after a stop the next breath comes at once, while the folds stay where they are
  const it = sheet({ fps: 60, dotFor: (w, h) => Math.max(7, Math.sqrt(w * h / 14000)), woken: (t) => { skip = FIRST - 1.5 + EVERY * Math.ceil((t + skip - FIRST) / EVERY) - t; }, draw({ g, w, h, t, dot, pace }) {
    const W = g.canvas.width, H = g.canvas.height;
    if (!I) { I = g.createImageData(W, H); J = g.createImageData(W, H); top.width = W; top.height = H; top.style.width = g.canvas.style.width; top.style.height = g.canvas.style.height; }
    const D = I.data, E = J.data, n = Math.floor((t + skip - FIRST) / EVERY), at = t + skip - FIRST - n * EVERY, force = (.72 + .28 * chance(n + 3)) * pace, reach = w + 900;
    const there = w + 420 - reach * smooth(held(at / 8.5)), back = -420 + reach * smooth(held((at - 6) / 8)), a1 = force * Math.sin(Math.PI * held(at / 8.5)) ** .7, a2 = .42 * force * Math.sin(Math.PI * held((at - 6) / 8)), slow = t * .1;
    for (let y = 0, z = 0; y < H; y++) {
      const Y = y * dot, free = .4 + .6 * smooth(held(Y / h)), sway = .85 * Math.sin(Y * .0046 + slow * 1.3), end = held((h - 76 - Y) / 150), lag = 120 * (Y / h) ** 2;
      for (let x = 0; x < W; x++, z += 4) {
        const X = x * dot, q1 = (X - there - lag) / 300, q2 = (X - back + lag) / 340, g1 = q1 * q1 < 6 ? a1 * (Math.exp(-q1 * q1) - .0025) : 0, g2 = q2 * q2 < 6 ? a2 * (Math.exp(-q2 * q2) - .0025) : 0, gust = (g1 + g2) * free;
        // the folds fan out a little from where the cloth is held, and no two are as wide as each other
        const u = X + (X / w - .62) * Y * .42, p = u * .0315 + 1.1 * Math.sin(u * .0051 + 1.3) + sway + slow + 1.5 * (g1 - g2) * free, r = Math.sin(p + .6 * Math.sin(p));
        const s = (r * (.17 + .83 * gust) + (gust && Math.sin(p * 2.31 + 1 + sway) * .2 * gust)) * end, c = s > 0 ? UP : DOWN, grain = ((x * 7 + y * 13) & 15) / 16 - .5, crest = held((r - .5) * 2);
        D[z] = c[0]; D[z + 1] = c[1]; D[z + 2] = c[2]; D[z + 3] = c[3] * Math.min(1, Math.abs(s)) + grain;
        E[z] = SHEEN[0]; E[z + 1] = SHEEN[1]; E[z + 2] = SHEEN[2]; E[z + 3] = SHEEN[3] * crest * crest * gust * end + grain;
      }
    }
    g.putImageData(I, 0, 0); s2.putImageData(J, 0, 0);
  } });
  it.cv.after(top);
  // the sheen lies on the threads (its mask in motion.css), so it goes with them when the page is scrolled
  const follow = () => { const at = `0 ${-(scrollY % 4)}px`; if (top.style.maskPosition !== at) top.style.maskPosition = at; };
  addEventListener("scroll", follow, { passive: true }); follow();
  return { ...it, stop() { removeEventListener("scroll", follow); it.stop(); top.remove(); } };
}

// ---------------- rain ----------------
const BEADS = 110, RUNS = 7, DRIES = 9;          // drops that sit on the glass, drops that run down it; s a run's trail is seen
function rain(ctx) {
  const dark = ctx.tone === "dark", any = Math.random, kept = {}; let m = null;
  // places on the glass, in shares of it: beads that slowly grow, and the few that run
  const beads = Array.from({ length: BEADS }, () => ({ a: any(), b: any(), r: 2.2 + 3.4 * any() ** 2, age: 20 }));
  const drop = (d, first) => Object.assign(d, { a: any(), b: first ? any() * .6 : -.04 + .3 * any(), r: 5.2 + 2.4 * any(), wait: any() * (first ? 6 : 12), v: 0, way: any() * 9, trail: [] });
  const drops = Array.from({ length: RUNS }, () => drop({}, true));
  const it = sheet({ dotFor: (w, h) => Math.max(3, Math.sqrt(w * h / 160000)), draw({ g, w, h, t, dot, since }) {
    m ||= glass(g);
    const big = sized(h), W = { ox: w * .42, oy: -46 * big, pw: 190 * big, ph: 206 * big, uy: .1, vx: .34, blur: 10 }, full = 2 * W.pw + BAR * big, deep = h * 1.1;
    const at = panes(m, dot, h, big, W, kept), spot = (a, b) => at(a * full, b * deep), round = (x, y, r) => { m.moveTo(x + r, y); m.ellipse(x, y, r, r * 1.18, 0, 0, 7); };
    for (const d of drops) {
      if (d.wait > 0) { d.wait -= since; if (d.wait > 0) continue; drip(d.a * 2 - 1); }
      // it runs, holds, and runs again
      const pull = wander(t * .7 + d.way * 11, 5), want = pull < .38 ? .004 : .02 + .13 * (pull - .38);
      d.v += (want - d.v) * Math.min(1, since * 2.5); d.b += d.v * since; d.a += Math.sin(d.b * 42 + d.way) * d.v * since * .16;
      const last = d.trail.at(-1); if (!last || d.b - last[1] > .008) d.trail.push([d.a, d.b, t]);
      while (d.trail.length && t - d.trail[0][2] > DRIES) d.trail.shift();
      // (and takes the beads in its way with it: they gather again somewhere else)
      for (const s of beads) if (s.b < d.b && s.b > d.b - .03 && Math.abs(s.a - d.a) * full < d.r + s.r + 1) Object.assign(s, { a: any(), b: any(), age: 0 });
      if (d.b > 1.05) drop(d);
    }
    // what a drop does to the light: a dark round, and in one that runs a bright point low in it
    m.globalCompositeOperation = "destination-out"; m.lineCap = "round";
    for (const d of drops) for (let i = 1; i < d.trail.length; i++) { const p = d.trail[i - 1], q = d.trail[i]; m.beginPath(); m.moveTo(...spot(p[0], p[1])); m.lineTo(...spot(q[0], q[1])); m.lineWidth = d.r * 1.15 * big; m.strokeStyle = `rgb(0 0 0 / ${(.3 * held(1 - (t - p[2]) / DRIES)).toFixed(3)})`; m.stroke(); }
    m.beginPath(); for (const s of beads) { s.age += since; round(...spot(s.a, s.b), s.r * smooth(held(s.age / 14)) * big); } m.fillStyle = "rgb(0 0 0 / .5)"; m.fill();
    m.beginPath(); for (const d of drops) if (d.wait <= 0) round(...spot(d.a, d.b), d.r * big); m.fillStyle = "rgb(0 0 0 / .72)"; m.fill();
    m.globalCompositeOperation = "source-atop"; m.beginPath();
    for (const d of drops) if (d.wait <= 0) { const [x, y] = spot(d.a, d.b); round(x + 1, y + d.r * .5 * big, d.r * .42 * big); }
    m.fillStyle = "#000"; m.fill();
    lay(g, m.canvas, h, dark, [206, 204, 198], .7 + .16 * wander(t / 11, 3), [84, 72, 58]);
  } });
  rainSeen(true);
  return { ...it, stop() { rainSeen(false); it.stop(); } };
}

const KINDS = { light, draught, rain };
export default (ctx) => KINDS[ctx.weave.kind](ctx);
