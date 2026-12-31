// almanac: gentle motion (src/motion.js). The sky in depth: far dust, stars, and the few near ones, each depth at its own
// pace when the page goes by, and drifting slowly by itself when it rests; the constellations keep the pace they have
// without motion (src/almanac.js moves them with the page), each in one piece, and swing a little round it.
// The stars are small round points without rays or gleam. Each grows a little paler and clearer again, slowly and in its
// own time; by night, rarely, one falls. The frame stands still. A star never stands at a word: it goes out before it
// gets there. While the scene runs the printed sky (.skies) is hidden by static/motion.css; after stop() it is back.
//
// What it costs at rest: every frame the browser draws costs it about as much as a whole second of the page doing
// nothing, so the sky is not animated frame by frame. One clock runs it, and every TICK ms the stars' brightness and the
// depths' places are worked out from it; only what has changed by a visible step is written, and only then is a frame
// drawn. The stars are no layers of their own (a few hundred layers make each frame dearer still): only the depths are.
// While he writes the clock slows and stops, and nothing is drawn at all; while another window is in use, nothing runs.
import { words, near as nearby } from "./motion-words.js";
import { passed, watchPassing } from "./passing.js";
// for each depth: n: stars in 100 000 px², k: share of the scroll, v: px a second by itself, pad: clear room round it,
// r: smallest and largest radius, fig: clear room round a constellation's stars.
// (v is slow enough that on a 2x screen a depth moves by at most one of the screen's pixels from one TICK to the next:
// any more and the drift would be seen to step. The depths keep to one another as 1.3 : 3 : 5.4)
const NIGHT = [{ n: 8.5, k: .1, v: .24, pad: 10, r: [.5, .8], fig: 0 }, { n: 7, k: .28, v: .56, pad: 14, r: [.7, 1.1], fig: 22 }, { n: 2.5, k: .64, v: 1, pad: 20, r: [1.05, 1.55], fig: 46 }];
const DAY = [{ n: 3, k: .1, v: .19, pad: 10, r: [.6, .85], fig: 0 }, { n: 5, k: .28, v: .44, pad: 13, r: [.8, 1.15], fig: 22 }, { n: 2.6, k: .64, v: .81, pad: 19, r: [1.1, 1.6], fig: 46 }];
// px beyond the window; ms in which the stars come out, from the upper left; ms of one breath; the constellations' swing:
// s each way (as slow as the near stars at its fastest), px
const OVER = 60, CROSS = 1300, BREATH = [9000, 18000], SWING = 70, FIG = 44;
// ms between two looks at the sky at rest; the smallest change of a star's brightness that is written
const TICK = 500, STEP = .02, RAMP = 32;
const between = (a, b) => a + Math.random() * (b - a), seeded = (a) => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const pic = (s) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -20 40 40">${s}</svg>`)}")`;
const NIGHTS = ["#F1E2C6", "#F1E2C6", "#F1E2C6", "#F3D9B0", "#DCE2EE"], DAYS = ["#8A6B50"];
// when the next star falls; the sky's clock, when the scene only went away for a moment (a hidden window)
let due = 0, left = null;

export default (ctx) => {
  const D = document.documentElement.dataset, dark = ctx.tone === "dark", haste = ctx.tune.haste || 1, w = innerWidth, h = innerHeight, H = h + 2 * OVER;
  const look = ctx.tone + D.night, back = left?.look === look ? left : null; left = null;
  const make = (c, home, css) => { const n = document.createElement("i"); n.className = c; if (css) n.style.cssText = css; home?.append(n); return n; }, now = document.timeline.currentTime;
  // (over the desk, under the veil over the page's ends and under the words)
  const desk = document.getElementById("desk"), host = make("mo-almanac"), R = seeded(1840), stars = [], shines = [];
  host.setAttribute("aria-hidden", "true"); if (desk) desk.after(host); else document.body.prepend(host);
  // whole device pixels: a depth that has moved less than one is not moved
  const px = (v) => Math.round(v * devicePixelRatio) / devicePixelRatio;

  // ---------------- the sky's clock: ms, running at pace (slower while he writes), standing while it is held
  let T = back?.T || 0, last = performance.now(), pace = 1, held = false;
  const clock = () => { const n = performance.now(); if (!held) T += (n - last) * pace; last = n; return T; };

  // ---------------- the stars. Each is a small core that stays, and over it the same star lit, of which only the opacity changes
  // (paler in the picture itself: an opacity on each would cost the page a little whenever it is drawn)
  const dotted = (c, r, o = 1) => pic(`<circle r="${r}" fill="${c}" fill-opacity="${o}"/>`), lit = (dark ? NIGHTS : DAYS).map((c) => dotted(c, 14)), seen = {}, core = (o) => seen[o = Math.round(o * 20) / 20] ||= dotted(dark ? "#F1E2C6" : "#96765A", 8, o);
  // a breath: from lo up to hi and down again in long ms, at its brightest at the clock's `when`
  function shine(home, x, y, size, img, r, when, strong = 1) {
    const lo = .06 + .1 * r(), hi = strong * (.34 + .22 * r()), long = BREATH[0] + (BREATH[1] - BREATH[0]) * r();
    const b = { el: make("mo-almanac-lit", home, `left:${x - size}px;top:${y - size}px;width:${2 * size}px;height:${2 * size}px;background-image:${img}`), lo, hi, long, when: when ?? T + long / 2, o: -1 };
    shines.push(b); breathe(b, T); return b;
  }
  const breathe = (b, t) => { const o = Math.round((b.lo + (b.hi - b.lo) * (1 - Math.cos(2 * Math.PI * ((t - b.when) / b.long + .5))) / 2) / STEP) * STEP; if (o !== b.o) b.el.style.opacity = (b.o = o).toFixed(2); };
  // a star that went out is not kept breathing; seen again, it begins near its dimmest
  const join = (b) => { b.when = T + b.long * (.5 + (.88 + .24 * Math.random()) % 1); b.off = false; breathe(b, T); };
  // the first gesture: the stars come out, from the upper left on
  const sweep = (x, y) => now + 250 + (x / w * .62 + y / h * .38) * CROSS, first = (r) => T - r() * BREATH[1];
  const L = (dark ? NIGHT : DAY).map((d, i) => {
    const el = make("mo-almanac-depth", host), n = Math.round(d.n * w * h / 1e5);
    for (let j = 0; j < n; j++) {
      const x = 48 + R() * (w - 96), y = (j + R()) / n * H - OVER, q = R(), hue = Math.floor(R() * 5), r = d.r[0] + q * (d.r[1] - d.r[0]), z = r * 2.5;
      const s = { x, y, p: y + d.v * T / 1000, g: -1, el: make("mo-almanac-point", el, `left:${x.toFixed(1)}px`) };
      make("mo-almanac-core", s.el, `left:${-z}px;top:${-z}px;width:${2 * z}px;height:${2 * z}px;background-image:${core(i ? .4 + q * .15 : .28 + q * .3)}`);
      if (i) s.b = shine(s.el, 0, 0, r * 1.55, lit[hue % lit.length], R, first(R));
      stars.push(s); s.el.style.top = s.p.toFixed(1) + "px";
    }
    return { ...d, el, S: 0, at: null, stars: stars.slice(-n) };
  });

  // ---------------- the constellations, as they are, with their own stars lit. They hang where the page without motion
  // has them (the printed sky's own transform, src/almanac.js), and swing a little round it
  let figs = null;
  { const svg = desk?.querySelector(".sky svg");
    if (svg?.querySelector(".sg")) {
      const long = svg.viewBox.baseVal.height, el = make("mo-almanac-depth", host), one = svg.cloneNode(true); one.setAttribute("class", "mo-almanac-lines"); one.querySelectorAll(".st").forEach((n) => n.remove()); el.append(one, one.cloneNode(true));
      const list = [...one.querySelectorAll(".sg")].flatMap((n) => { const m = ["cx", "cy", "r"].map((k) => +n.getAttribute(k)), hue = Math.floor(R() * 5); return [0, long].map((up) => ({ x: m[0], y: m[1] + up, r: m[2], hue, b: null })); });
      figs = { el, list, z: null, at: 0, up: null, seen: [] };
    } }
  // how far the constellations have swung, px: slowly up and back again, easing at each end
  const swing = (t) => FIG * (1 - Math.cos(Math.PI * t / 1000 / SWING)) / 2;
  // only those near the window are lit at all
  const near = () => { figs.seen = []; for (const s of figs.list) { const y = s.y + figs.at, on = y > -90 && y < h + 90 + FIG; if (on) figs.seen.push(s); if (on && !s.b) s.b = shine(figs.el, s.x, s.y, s.r * 1.6, lit[s.hue % lit.length], Math.random, s.old ? null : first(Math.random)); else if (!on && s.b) { shines.splice(shines.indexOf(s.b), 1); s.b.el.remove(); s.b = null; } s.old = true; } };
  make("mo-almanac-haze", host);                                             // towards the horizon the sky covers them, as it does without motion

  // ---------------- where they may be seen: not at a word, nor where he is about to write one
  let W = [], rail = null, open = false, dirty = true, read = 0, y0 = passed(), go = 0, calm = false, ticks = 0;
  function gather(far = 0) {
    dirty = false; read = performance.now(); const at = scrollY, out = []; open = D.dt != null;
    // (the dates beside the page are one box; the timeline, when it is open, takes the whole right side)
    const edge = Math.min(document.querySelector(".rail")?.getBoundingClientRect().left ?? w, open ? document.querySelector(".dt")?.getBoundingClientRect().left ?? w : w); rail = open ? [edge - 12, 0, w, h] : null;
    for (const [a, b, c, d] of words(-far, h + far)) { if (a >= edge - 1) rail = open ? rail : rail ? [Math.min(rail[0], a), Math.min(rail[1], b), Math.max(rail[2], c), Math.max(rail[3], d)] : [a, b, c, d]; else out.push([a, b + at, c, d + at]); }
    // the fine lines round a feeling or a quote, and the rule after an entry's time, are part of the words
    for (const n of nearby(-far, h + far).flatMap((d) => [...d.querySelectorAll(".cm-line:is(.cm-c-feel, .cm-c-memory, .cm-c-private, .cm-c-more, .cw-quote), .entry-time")])) { const r = n.getBoundingClientRect(); if (r.bottom > -far && r.top < h + far) out.push([r.left, r.top + at, n.matches(".entry-time") ? Math.min(r.right, r.left + 190) : r.right, r.bottom + at]); }
    const v = ctx.current()?.view, c = v && D.mode === "insert" && v.coordsAtPos(v.state.selection.main.head); if (c) out.push([c.left - 20, c.top + at, c.left + 170, c.bottom + at]);
    const k = document.querySelector(".kp-sheet.on")?.getBoundingClientRect(); if (k?.width) out.push([k.left, k.top + at, k.right, k.bottom + at]);
    W = out;
  }
  // where everything stands at the clock's t: the depths (the scroll's share and their own drift), the constellations,
  // and which stars are out
  function place(t = T) {
    const at = scrollY, went = passed() - y0; let F = [];
    if (figs) {
      const z = desk.querySelector(".sky")?.style.transform || ""; if (z !== figs.z) { figs.el.style.transform = figs.z = z; figs.at = new DOMMatrix(z).f; near(); }
      const up = px(swing(t)); if (up !== figs.up) figs.el.style.translate = `0 ${-(figs.up = up)}px`; F = figs.seen.map((s) => [s.x, s.y + figs.at - up]);
    }
    for (const d of L) {
      const S = -d.k * went, Dv = -d.v * t / 1000, to = px(S + Dv); if (to !== d.at) d.el.style.transform = `translate3d(0,${(d.at = to).toFixed(2)}px,0)`;
      for (const s of d.stars) {
        let y = s.p + S + Dv; if (y < -OVER || y > h + OVER) { const by = Math.ceil((-OVER - y) / H) * H; s.p += by; y += by; s.el.style.top = s.p.toFixed(1) + "px"; } s.y = y;
        let g = y < 44 || y > h - 60 ? 0 : 1;
        if (g) {
          const t = y + at, x = s.x; let m = 1e6; for (const b of W) { const dy = t < b[1] ? b[1] - t : t > b[3] ? t - b[3] : 0; if (dy > 40) continue; const dx = x < b[0] ? b[0] - x : x > b[2] ? x - b[2] : 0; m = Math.min(m, Math.hypot(dx, dy)); }
          // (it pales over RAMP px as it nears a word; at rest the ramp is wider, so that a star drifting towards a word
          // goes out slowly over several ticks instead of in a step)
          const ramp = go ? 16 : RAMP; if (rail) m = Math.min(m, Math.hypot(Math.max(0, rail[0] - x, x - rail[2]), Math.max(0, rail[1] - y, y - rail[3]))); g = (m - d.pad) / ramp;
          if (d.fig) for (const f of F) g = Math.min(g, (Math.hypot(f[0] - x, f[1] - y) - d.fig) / ramp);   // (no stranger in a constellation)
          g = Math.round(Math.max(0, Math.min(1, g)) * 20) / 20;
        }
        if (g === s.g) continue;
        if (s.b) { if (!g) s.b.off = true; else if (s.b.off) join(s.b); }
        s.g = g; s.el.style.opacity = g.toFixed(2);
      }
    }
  }
  // Every TICK ms: the clock is read and the stars that are out breathe on. Twice a second (once a second while he
  // writes) the words are looked at again: a star a word now stands at goes out, and one that has room again comes in.
  function tick() {
    const t = clock(); ticks++;
    if (!go && ticks % (calm ? 2 : 1) === 0) { if (open !== (D.dt != null)) dirty = true; if (dirty || performance.now() - read > 3000) gather(); place(t); }
    else if (pace && !go) place(t);
    if (pace) for (const b of shines) if (!b.off) breathe(b, t);
  }
  const settled = () => { go = 0; dirty = true; place(clock()); };
  // (with every frame in which the page, or the sky after it, goes by)
  const passing = () => { clearTimeout(go); go = setTimeout(settled, 160); if (performance.now() - read > 130) gather(h); place(clock()); };
  // (the page moves on: a falling star would come over the words)
  let fall = 0, falling = [], star = null; const gone = () => { const n = star; star = null; n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" }).onfinish = () => { n.remove(); }; };
  const scrolled = () => { if (star) gone(); }, unwatch = watchPassing(passing);
  addEventListener("scroll", scrolled, { passive: true });
  gather(); place(); let beat = setInterval(tick, TICK);
  if (!back) { for (const s of stars) if (s.g) s.el.animate([{ opacity: 0 }, { opacity: s.g }], { duration: 600, delay: Math.max(0, sweep(s.x, s.y) - now - 420), fill: "backwards", easing: "ease-out" }); figs?.el.querySelectorAll("svg").forEach((n) => n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1100, delay: 500, fill: "backwards", easing: "ease-out" })); }

  // ---------------- a shooting star, by night: its head runs ahead and draws a line, which pales after it has gone
  const plan = (ms) => { due = performance.now() + ms / haste; clearTimeout(fall); fall = setTimeout(shoot, ms / haste); };
  const later = () => { const wait = (due - performance.now()) * haste; return wait > 8e3 ? wait : between(240e3, 480e3); };   // (one that was due while the window was away is left out)
  function shoot() {
    if (calm) return plan(12e3 * haste); if (go || document.querySelector(".kp-sheet.on, #settings[open]")) return plan(700 * haste); gather(); const at = scrollY; let way = null;
    const free = (x, y) => x > 52 && x < w - 52 && y > 88 && y < h * .7 && !(rail && x > rail[0] - 14 && x < rail[2] + 14 && y > rail[1] - 14 && y < rail[3] + 14) && !W.some((b) => x > b[0] - 16 && x < b[2] + 16 && y + at > b[1] - 13 && y + at < b[3] + 13);
    for (let i = 0; i < 320 && !way; i++) { const l = 260 - i * .55, a = between(.12, .85), to = Math.random() < .5 ? -1 : 1, x = between(56, w - 56), y = between(90, h * .6), dx = to * Math.cos(a), dy = Math.sin(a); let q = 0; while (q <= l && free(x + dx * q, y + dy * q)) q += 9; if (q > l) way = { x, y, l, turn: Math.atan2(dy, dx) }; }
    if (!way) return plan(6e3 * haste);
    const n = make("mo-almanac-fall", host, `left:${way.x}px;top:${way.y}px;width:${way.l}px;rotate:${way.turn}rad`), tail = make("mo-almanac-tail", n), head = make("mo-almanac-head", n), run = 520 + way.l * 1.5, all = run + 900, f = run / all;
    falling = [tail.animate([{ transform: "scaleX(0)", opacity: 0 }, { transform: "scaleX(.3)", opacity: .5, offset: f * .3 }, { transform: "scaleX(1)", opacity: .42, offset: f, easing: "ease-out" }, { transform: "scaleX(1)", opacity: 0 }], { duration: all, fill: "both" }),
      head.animate([{ transform: "translateX(0) scale(.3)", opacity: 0 }, { transform: `translateX(${way.l * .3}px) scale(.8)`, opacity: .6, offset: .3 }, { transform: `translateX(${way.l * .86}px) scale(.7)`, opacity: .5, offset: .86 }, { transform: `translateX(${way.l}px) scale(.2)`, opacity: 0 }], { duration: run, fill: "both" })];
    star = n; falling[0].onfinish = () => { n.remove(); if (star === n) star = null; falling = []; }; plan(between(240e3, 480e3));
  }
  if (dark) plan(back ? later() : between(40e3, 80e3));

  // ---------------- while he writes the sky's time runs slower, not suddenly, and then stands: nothing is drawn at his keys
  let slow = [];
  const ease = (to) => { slow.forEach(clearTimeout); clock(); const from = pace; slow = [1, 2, 3].map((i) => setTimeout(() => { clock(); pace = from + (to - from) * i / 3; }, i * 400 - 390)); };
  return {
    typed() { dirty = true; },
    quiet(on) { calm = on; ease(on ? 0 : 1); },
    // another window is in use: everything stands where it is, and nothing looks at the page until he is back
    rest(on) {
      clock(); held = on; clearInterval(beat); beat = on ? 0 : setInterval(tick, TICK); clearTimeout(fall);
      for (const a of host.getAnimations({ subtree: true })) if (on && a.playState === "running") a.pause(); else if (!on && a.playState === "paused") a.play();
      if (!on && dark) plan(later());
    },
    stop() {
      removeEventListener("scroll", scrolled); unwatch(); clearInterval(beat); clearTimeout(go); clearTimeout(fall); slow.forEach(clearTimeout);
      // (a hidden window: when it is seen again the sky goes on from where it was)
      if (ctx.on() && ctx.style === "almanac") left = { look, T: clock() };
      for (const a of host.getAnimations({ subtree: true })) a.cancel(); host.remove();
    },
  };
};
