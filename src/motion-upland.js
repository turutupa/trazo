// upland: gentle motion, see motion.js. One wind blows through all of it: a gust comes in at the left edge and crosses the
// picture, and every tree, every blade and the hut's smoke answers it when it arrives. Mist drifts between the ridges, birds
// cross the valley, the lamp breathes; on the coast the swell comes in and the light plays on it; in the Valley the fall
// comes down. The land itself never moves, not with the scroll either.
// How: while it runs, the drawing (upland.js, mountains.js) is taken apart into still sheets, one behind the other, that
// together show the same picture (but for a few edge pixels where they overlap). Each sheet is drawn once; after that only the transforms and opacities of the
// small ones that move change, so the compositor does the work and nothing is painted again.
// Everything moves together on one clock, the screen's own (an animation frame), so that no step of it is ever seen: birds
// in every picture the screen shows, the land RATE times a second, at even distances. With no birds in the air only the
// pictures the land needs are asked for. What each thing looks like at that moment is worked out beforehand where it can be. It holds still while they write and while another window is in use:
// nothing is done at all then.
import { goose, swallow, SKEIN, LOOSE, season } from "./upland.js";
import { words } from "./motion-words.js";

// which part of a drawing does what. mid, near: how its plants are gathered into stands that sway as one: [width of a
// stand, how many stand among each other]; none: they keep still. mist: how strong the two banks are
const VIEWS = {
  pines: { mid: [126, 1], near: [90, 1], mist: [.85, .68] },
  moor: { mid: [190, 1], near: [70, 2], mist: [.9, .6] },
  coast: { near: [70, 2], mist: [.7, 0], sea: true },
};
const T = 48, FOOT = 230, LIFE = 9.6, STEP = .05, SWAY = .074, RATE = 30;
const between = (a, b) => a + Math.random() * (b - a), f2 = (n) => n.toFixed(2), f3 = (n) => n.toFixed(3);
// a value in a closed table (its last is its first) at q, 0 to 1, between its places
const at = (L, q) => { const x = (((q % 1) + 1) % 1) * (L.length - 1), i = Math.floor(x); return L[i] + (L[i + 1] - L[i]) * (x - i); };
const soft = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));              // ease in and out
// from what the drawing shows (a) to what moves (b), over the first d seconds a picture is up (u)
const grow = (a, b, u, d = 1.2) => a + (b - a) * soft(u / d);
const harm = (a, b, p) => Array.from({ length: 25 }, (_, i) => { const q = i / 24 * 6.2832; return .5 + .3 * Math.sin(a * q + p) + .2 * Math.sin(b * q + 2 * p); });

// ---------------- the wind, a loop of T seconds: a light air, and gusts [when, how strong] that rise in a second and die away in three
const GUSTS = [[.8, 1], [10.5, .6], [18, .9], [27.5, .55], [34.5, 1], [42, .5]], WIND = Array.from({ length: T / STEP }, (_, i) => {
  const t = i * STEP, q = t / T * 6.2832; let v = .13 + .06 * Math.sin(2 * q + 1) + .05 * Math.sin(5 * q);
  for (const [w, k] of GUSTS) { let d = t - w; if (d > T / 2) d -= T; if (d < -T / 2) d += T; v += k * .78 * Math.exp(-((d / (d < 0 ? .65 : 2)) ** 2)); }
  return v;
});
const wind = (t) => WIND[((Math.round(t / STEP) % WIND.length) + WIND.length) % WIND.length];
// how something of height s leans in it: it swings like a pendulum, the tall slowly and the small quickly, and swings back
// when a gust lets go. Where it is every STEP of one loop (the second time round, when it has found its swing), and the
// first once more at the end
function lean(s, late) {
  const w = 6.2832 / (1.15 + s / 46), a = between(0, 6.28), b = between(0, 6.28), k = Math.round(between(9, 14)), out = []; let y = .2, v = 0;
  for (let i = 0; i < WIND.length * 2; i++) {
    const t = i * STEP, push = wind(t - late) + .1 * Math.sin(t / T * 6.2832 * k + a) + .05 * Math.sin(t / T * 6.2832 * (k + 7) + b);
    v += (w * w * (push - y) - .5 * w * v) * STEP; y += v * STEP; if (i >= WIND.length) out.push(y);
  }
  out.push(out[0]); return out;
}
// a light somebody is sitting by: how it swells and sinks
const BREATH = Array.from({ length: 97 }, (_, i) => { const q = i / 96 * 6.2832; return .5 + .34 * Math.sin(9 * q) + .16 * Math.sin(20 * q + 1); });
const LAMP = Array.from({ length: 49 }, (_, i) => { const q = i / 48 * 6.2832; return .5 + .3 * Math.sin(8 * q) + .2 * Math.sin(13 * q + 1); });

let due = 0, clock = 0;               // when the next flock comes, and how far the wind has blown (s): kept while the window is away

export default (ctx) => {
  const root = document.documentElement, bezel = () => document.getElementById("bezel"), tune = ctx.tune, haste = tune.haste || 1;
  const w = innerWidth, wide = w > 1080, slow = w / 2.3;     // slow: px a second, how fast a gust crosses
  const fresh = !clock; let calm = false, held = false, undo = [], land = [], air = [], layers = null, view = null, since = 0;

  const node = (html) => { const d = document.createElement("div"); d.innerHTML = html; return d.firstElementChild; };
  const box = (name, css = "") => node(`<div class="mo-upland-${name}" style="${css}"></div>`);
  // a sheet of the drawing: the same coordinates, only as large as what is on it
  const sheet = (name, [x, y, W, H], inner) => node(`<svg class="mo-upland-${name}" viewBox="${x} ${y} ${W} ${H}" style="left:${x}px;top:${y}px;width:${W}px;height:${H}px" aria-hidden="true">${inner}</svg>`);

  // ---------------- the clock. A thing that moves: its element, and f(t, s) → [transform, opacity] at the time t of the
  // wind (s: how long this picture has been up), either null when it has none. Only what has changed is written
  const track = (into, el, f) => { const k = { el, f, tf: null, op: null }; into.push(k); return k; };
  const show = (L, t, s) => { for (const k of L) { const [tf, op] = k.f(t, s); if (tf != null && tf !== k.tf) k.el.style.transform = k.tf = tf; if (op != null && op !== k.op) k.el.style.opacity = k.op = op; } };
  let timer = 0, soon = 0, was = 0, flying = 0, owing = 0;
  function tick(now) {
    timer = 0; const dt = Math.min(.25, Math.max(0, now - was) / 1000); was = now;
    if (!calm) { clock += dt; since += dt; owing += dt; if (!flock || owing > 1 / (tune.rate || RATE) - .004) { owing = 0; show(land, clock, since); } }
    if (flock) { flying += dt; show(air, flying, 0); }
    run();
  }
  // going, unless nothing would move. (tune.still: it stays as it is put up, the drawing itself: for the tests)
  const halt = () => { cancelAnimationFrame(timer); clearTimeout(soon); timer = soon = 0; };
  const run = () => {
    halt(); if (held || (calm && !flock) || !layers || tune.still) return;
    if (flock) timer = requestAnimationFrame(tick);
    else soon = setTimeout(() => { soon = 0; timer = requestAnimationFrame(tick); }, 1000 / (tune.rate || RATE) - 12);        // (then the screen's next picture)
  };
  const go = () => { was = performance.now(); run(); };

  // ---------------- plants. Each path is one tree or one blade; the hull of its numbers says where it stands and how tall it is
  const hull = (d) => { const n = d.replace(/H[\d.-]+/g, "").match(/-?[\d.]+/g).map(Number); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i + 1 < n.length; i += 2) { x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i]); y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1]); } return { d, x0, x1, y0, y1 }; };
  // one stand, leaning from its foot. A shear, not a turn: the trunk stays where it is rooted
  function stand(into, L, paint, name = "stand") {
    const x0 = Math.floor(Math.min(...L.map((q) => q.x0))) - 2, x1 = Math.ceil(Math.max(...L.map((q) => q.x1))) + 2, y0 = Math.floor(Math.min(...L.map((q) => q.y0))) - 2, y1 = Math.ceil(Math.max(...L.map((q) => q.y1))) + 1;
    const s = Math.max(...L.map((q) => q.y1 - q.y0)), n = sheet(name, [x0, y0, x1 - x0, y1 - y0], paint(L.map((q) => q.d).join(""))); into.append(n); sway(n, (x0 + x1) / 2, s); return n;
  }
  // (from the still picture into the wind, in the first .7 s)
  function sway(n, x, s, k = 1) { const deg = lean(s, x / slow).map((v) => -Math.atan(v * SWAY * k) * 57.2958); track(land, n, (t, u) => [`skewX(${f2(at(deg, t / T) * soft(u / .7))}deg)`, null]); }
  function stands(into, L, how, paint) {
    if (!how) return; const [wd, among] = how, W = wd * (wide ? 2 : 1), by = new Map();
    L.map(hull).forEach((q, i) => { const k = Math.floor((q.x0 + q.x1) / 2 / W) * among + i % among; by.has(k) ? by.get(k).push(q) : by.set(k, [q]); });
    for (const g of by.values()) stand(into, g, paint);
  }

  // ---------------- mist: long soft banks that go by, twice the same width behind each other so that the join is never seen
  function mist(into, y, tall, strong, pace) {
    const W = Math.max(900, Math.round(w * 1.15)), n = box("mist", `top:${y - tall / 2}px;width:${2 * W}px;height:${tall}px;opacity:0`), S = [];
    const shade = [[0, 1], [.22, .8], [.45, .45], [.7, .14], [.86, .03], [1, 0]].map(([a, k]) => `color-mix(in srgb, var(--mo-mist) ${k * 100}%, transparent) ${a * 100}%`).join();
    for (let i = 0; i < 6; i++) { const rx = W * between(.17, .32), ry = tall * between(.3, .47), x = W * (i + between(.1, .9)) / 6, h = tall / 2 + (tall / 2 - ry) * between(-.8, .8); for (const o of [-W, 0, W, 2 * W]) if (x + o + rx > 0 && x + o - rx < 2 * W) S.push(`radial-gradient(${rx | 0}px ${ry | 0}px at ${(x + o) | 0}px ${h | 0}px,${shade})`); }
    n.style.background = S.join(); into.append(n);
    track(land, n, (t, u) => [`translateX(${f2(((t * pace) % W) - W)}px)`, f2(strong * (1 - (1 - Math.min(1, u / 1.8)) ** 2))]);
  }

  // ---------------- smoke: soft round puffs, let go one after the other at the chimney; each is carried by the air where it
  // is, so the whole plume bows in a gust. Each puff's lives are worked out here, a tenth of a second at a time; it is shown
  // as it is at the tick
  function smoke(into, line) {
    const [, hx, hy] = line.parentNode.getAttribute("transform").match(/\(([\d.-]+) ([\d.-]+)/).map(Number), N = 16, lives = Math.round(T / LIFE), A = Math.round(LIFE * 10);
    const all = box("smoke", `left:${hx - 6.7}px;top:${hy - 16.5}px`);              // (in the chimney, behind the hut)
    const still = sheet("line", [hx - 16, hy - 53, 24, 38], `<g transform="translate(${hx} ${hy})">${line.outerHTML}</g>`); into.append(still);
    track(land, still, (t, u) => { if (u >= .9) still.remove(); return [null, f2(1 - soft(u / .9))]; });   // the drawn smoke gives way to the living one
    for (let i = 0; i < N; i++) {
      const p = box("puff"), born = i * LIFE / N, thick = between(.8, 1.15), X = [], Y = [];
      for (let k = 0; k < lives; k++) {
        let x = .3 * Math.sin(k * 2.1 + i), y = 0; X.push([]); Y.push([]);
        for (let j = 0; j <= A; j++) {
          const a = j / 10, t = born + k * LIFE + a - hx / slow, free = Math.min(1, y / 26), v = wind(t); X[k].push(x); Y[k].push(y);
          y += .1 * (6 + 5.5 * Math.exp(-a / 2.4)) * (1 - .3 * Math.min(1, v) * free); x += .1 * (free * (v * 13 - 1.5) + Math.min(1, y / 12) * (3 * Math.sin(y * .06 - t * .9) + 1.8 * Math.sin(y * .035 - t * .43 + 1)));
        }
      }
      all.append(p);
      track(land, p, (t, u) => {
        const s = (((t - born) % T) + T) % T, k = Math.min(lives - 1, Math.floor(s / LIFE)), a = s - k * LIFE, j = Math.min(A - 1, Math.floor(a * 10)), f = a * 10 - j, q = a / LIFE, r = 4.3 + 1.45 * a;
        const x = X[k][j] + (X[k][j + 1] - X[k][j]) * f, y = Y[k][j] + (Y[k][j + 1] - Y[k][j]) * f, o = a < .05 || a > LIFE - .05 ? 0 : Math.max(0, thick * (.54 * (1 - q) ** 1.4 / (1 + .7 * a) + .08 * (1 - q)) * (a < .5 ? .8 : 1));
        return [`translate(${f2(x)}px,${f2(-y)}px) scale(${f3(r / 16)},${f3(r / 16 * (1 + .8 * Math.exp(-a)))})`, f2(o * soft(u / 1.1))];
      });
    }
    into.append(all);
  }

  // ---------------- the sea: the light on the water in four handfuls, each coming and going in its own time; and the swell,
  // long low crests that grow as they come in
  function water(into, glint, sea, N = 5) {
    const M = glint.getAttribute("d").split(/(?=M)/), H = FOOT - sea;
    for (let k = 0; k < 4; k++) {
      const n = sheet("glint", [0, sea, w, H], `<path class="uglint" d="${M.filter((_, i) => i % 4 === k).join("")}"/>`), o = harm(7 + k, 11 + 2 * k, k * 1.7), x = harm(3, 5, k * 2.4); into.append(n);
      track(land, n, (t, u) => [`translateX(${f2(grow(0, 14 * at(x, t / T) - 7, u))}px)`, f2(grow(1, .12 + .88 * at(o, t / T), u))]);
    }
    const cx = +glint.ownerSVGElement.querySelector("[id$=s]").getAttribute("cx"), D = 24;
    for (let k = 0; k < N; k++) {
      let d = ""; for (let i = 0; i < 9 + wide * 6; i++) { const near = Math.random() < .55, x = near ? cx + between(-150, 110) : between(-20, w), l = between(24, 84), b = between(.5, 1.1), c = between(-.5, .5); d += `M${f2(x)} 5c${f2(l * .3)} ${f2(-b * 1.6)} ${f2(l * .6)} ${f2(-b + c)} ${f2(l)} ${f2(c)}c${f2(-l * .4)} ${f2(-c * .5)} ${f2(-l * .65)} ${f2(b * .9 - c)} ${f2(-l)} ${f2(-c)}Z`; }
      const n = sheet("swell", [0, 0, w, 8], `<path d="${d}"/>`); n.style.top = `${sea - 4}px`; n.style.transformOrigin = `${cx}px 5px`; into.append(n);
      track(land, n, (t, u) => { const q = ((t + k * D / N) % D) / D; return [`translateY(${f2(2 + 46 * q ** 1.7)}px) scale(${f2(.7 + .75 * q)},${f2(.55 + 1.15 * q)})`, f2(grow(0, .72 * Math.max(0, Math.sin(Math.PI * q ** .8)), u))]; });
    }
  }

  // ---------------- the fall. The painted one grows pale, and in its own outline water comes down: a strip of threads, no
  // two alike, that joins its own beginning. Spray hangs at its foot
  function fall(into, [low, mid, full]) {
    const all = [0, 0, w, FOOT], still = sheet("still", all, low.outerHTML + mid.outerHTML + full.outerHTML); into.append(still);
    const n = { spring: full, autumn: low }[root.dataset.season] || mid, c = n.getAttribute("d").match(/-?[\d.]+/g).map(Number), X = c.filter((_, i) => !(i % 2)), Y = c.filter((_, i) => i % 2), x0 = Math.min(...X) - .5, y0 = Math.min(...Y), W = Math.max(...X) - x0 + .5, tall = Math.max(...Y) - y0, L = 72;
    const b = box("fall", `left:${f2(x0)}px;top:${f2(y0)}px;width:${f2(W)}px;height:${f2(tall)}px;opacity:0;clip-path:polygon(${X.map((x, i) => `${f2(x - x0)}px ${f2(Y[i] - y0)}px`).join()})`); const d = ["", "", ""];
    for (let i = 0; i < 12 + W * 4; i++) { const x = W * Math.random(), y = L * Math.random(), l = between(7, 24), q = between(.5, 1.5); for (let o = -L; o < tall + L; o += L) d[i % 3] += `M${f2(x)} ${f2(y + o)}q${f2(q)} ${f2(l * .8)} 0 ${f2(l)}q${f2(-q)} ${f2(-l * .2)} 0 ${f2(-l)}Z`; }
    const strip = sheet("threads", [0, 0, W, tall + L], d.map((p, i) => `<path d="${p}" opacity="${[1, .7, .45][i]}"/>`).join("")); b.append(strip); into.append(b);
    track(land, still, (t, u) => [null, f2(1 - .5 * soft(u / 1.2))]); track(land, b, (t, u) => [null, f2(soft(u / 1.2))]);
    track(land, strip, (t) => [`translateY(${f2((t % 3) / 3 * L - L)}px)`, null]);
    const s = box("spray", `left:${f2((c[6] + x0) / 2 - 17)}px;top:${f2(y0 + tall * .86 - 9)}px`), o = harm(9, 5, 0); into.append(s);
    track(land, s, (t, u) => { const v = at(o, t / T); return [`translateY(${f2(2 - 3 * v)}px) scale(${f2(.85 + .25 * v)})`, f2(grow(0, .25 + .4 * v, u))]; });
  }
  // ---------------- a light somebody is sitting by: its glow swells and sinks slowly, and the lamp itself with it
  function glow(into, shine) {
    const [x, y, r] = ["cx", "cy", "r"].map((k) => +shine.getAttribute(k)), n = sheet("glow", [x - r, y - r, 2 * r, 2 * r], shine.outerHTML); into.append(n);
    track(land, n, (t, u) => { const v = at(BREATH, t / T); return [`scale(${f2(grow(1, .9 + .22 * v, u))})`, f2(grow(1, .42 + .58 * v, u))]; });
  }
  function lit(into, g) {
    const s = g.cloneNode(true), all = [0, 0, w, FOOT]; into.append(sheet("sheet", all, g.outerHTML));
    for (const n of [...s.children]) n.matches(".pane, .light") ? n.removeAttribute("class") : n.remove();
    const n = sheet("dim", all, s.outerHTML); into.append(n); track(land, n, (t, u) => [null, f2(grow(0, .34 * (1 - at(BREATH, t / T)), u))]);
  }

  // ---------------- the mountains, taken apart: from the back to the front, what stands still is gathered into one sheet
  // until something comes that moves
  function rocks(svg, page) {
    const all = [0, 0, w, FOOT], sky = box("lane"), falls = []; let run = "";
    const flush = () => { if (run) page.append(sheet("sheet", all, run)); run = ""; }, split = (n) => { const d = n.getAttribute("d").split(/(?=M)/), i = d.findLastIndex((x) => /H-6Z$/.test(x)) + 1; return [d.slice(0, i).join(""), d.slice(i)]; };
    const PAINT = { mid: (d) => `<path d="${d}" fill="url(#ftt)"/><path d="${d}" fill="url(#fts)" opacity=".5"/>`, shore: (d) => `<path class="fir" d="${d}"/>`, near: (d) => `<path d="${d}" fill="url(#ft3)"/>` };
    for (const n of svg.children) {
      const m = n.dataset.m, is = (c) => n.classList.contains(c); if (n.tagName === "defs" || m === "same") continue;
      if (is("ufall")) { if (falls.push(n) === 3) { flush(); fall(page, falls); } }
      else if (is("uglint")) { flush(); water(page, n, Math.floor(+n.getAttribute("d").match(/M[\d.-]+ ([\d.]+)/)[1]) - 2, 0); }
      else if (is("shine")) { flush(); glow(page, n); }
      else if (n.querySelector(".pane, .light")) { flush(); lit(page, n); }
      else if (is("bank")) { flush(); stands(page, n.getAttribute("d").split(/(?=M)/), [90, 2], (d) => `<path class="bank" d="${d}"/>`); }
      else if (m) {
        const [ground, grown] = split(n), high = +n.dataset.tall || 0, few = grown.slice(0, grown.length - high), big = grown.slice(grown.length - high).map(hull).sort((a, b) => a.x0 + a.x1 - b.x0 - b.x1), clump = wide ? 4 : 2;
        flush(); if (m === "mid") { const veil = box("bank"); page.append(veil); mist(veil, 146, 46, .55, 12); } if (m === "near") page.append(sky);
        page.append(sheet("sheet", all, PAINT[m](ground))); stands(page, few, [m === "shore" ? 190 : 100, 1], PAINT[m]); for (let i = 0; i < big.length; i += clump) stand(page, big.slice(i, i + clump), PAINT[m], "tree");
      } else run += n.outerHTML;
    }
    flush(); return sky;
  }
  // ---------------- the hills, taken apart
  function hills(svg, page) {
    const all = [0, 0, w, FOOT], kids = [...svg.children].filter((n) => n.tagName !== "defs"), hut = kids.find((n) => n.querySelector(".hut")), shine = svg.querySelector(".shine"), glint = svg.querySelector(".uglint"), on = svg.querySelector(":scope > g.utree");
    // (the sea is three paths across the whole width at the water's height; the land's outlines begin at its left edge)
    const fills = kids.filter((n) => n.tagName === "path" && /^url/.test(n.getAttribute("fill"))), sea = fills.filter((n) => /^M-6 [\d.]+H/.test(n.getAttribute("d")));
    const [one, , two, , three] = fills.filter((n) => !sea.includes(n)), split = (n) => { const ground = [], grown = []; for (const d of n.getAttribute("d").split(/(?=M)/)) (/H-6Z$/.test(d) ? ground : grown).push(d); return { ground: ground.join(""), grown }; };
    const both = (i, o) => (d) => `<path d="${d}" fill="url(#ft${i})"/><path d="${d}" fill="url(#fts)"${o ? ` opacity="${o}"` : ""}/>`, plain = (d) => `<path d="${d}" fill="url(#ft3)"/>`;
    const far = box("far"), mid = box("mid"), near = box("near"), veilA = box("bank"), veilB = box("bank"), sky = box("lane"), smoky = box("air");
    page.append(far, veilA, mid, veilB, sky, smoky, near);
    // far: it stands still as one
    far.append(sheet("sheet", all, both(1)(one.getAttribute("d"))));
    if (view.sea) { far.append(sheet("sheet", all, sea.map((n) => n.outerHTML).join(""))); water(far, glint, +sea[0].getAttribute("d").match(/^M-6 ([\d.]+)/)[1]); }
    const m = split(two), n = split(three), high = +three.dataset.tall || 0;
    if (m.ground) { mid.append(sheet("sheet", all, both(2, .6)(view.mid ? m.ground : two.getAttribute("d")))); stands(mid, m.grown, view.mid, both(2, .6)); }
    if (view.mist[0]) mist(veilA, view.sea ? 122 : 134, 58, view.mist[0], 14); if (view.mist[1]) mist(veilB, 160, 54, view.mist[1], 22);
    // near: the hut and its lamp, the last hill, and everything that grows on it
    // (the lamp's light lies under the smoke, as in the drawing, where the smoke is painted over it)
    const lamp = box("lamp", `left:${+shine.getAttribute("cx") - 60}px;top:${+shine.getAttribute("cy") - 60}px`); smoky.append(sheet("sheet", all, shine.outerHTML), lamp); track(land, lamp, (t, u) => [null, f2(grow(0, at(LAMP, t / T), u))]);
    smoke(smoky, hut.querySelector(".smoke")); const h = hut.cloneNode(true); h.querySelector(".smoke").remove(); near.append(sheet("sheet", all, h.outerHTML + plain(n.ground)));
    const few = n.grown.slice(0, n.grown.length - high), big = n.grown.slice(n.grown.length - high).map(hull).sort((a, b) => a.x0 + a.x1 - b.x0 - b.x1), clump = wide ? 5 : 2;
    stands(near, few, view.near, plain); for (let i = 0; i < big.length; i += clump) stand(near, big.slice(i, i + clump), plain, "tree");
    if (on) { const b = on.getBBox(), t = sheet("tree", [Math.floor(b.x) - 4, Math.floor(b.y) - 4, Math.ceil(b.width) + 8, Math.ceil(b.y + b.height) - Math.floor(b.y) + 4], on.outerHTML); near.append(t); sway(t, b.x + b.width / 2, b.height, .8); }
    return sky;
  }

  // ---------------- the picture, taken apart. The page of sheets is itself a .hills, so that static/upland.css places it and
  // paints what is on it exactly as in the drawing
  function build() {
    end(); const svg = bezel()?.querySelector(":scope > svg.hills"); if (!svg) return;
    const walls = svg.classList.contains("walls");
    view = walls ? null : svg.querySelector(".uglint") ? VIEWS.coast : svg.querySelector(".utree") ? VIEWS.moor : VIEWS.pines; since = 0;
    const page = node(`<div class="mo-upland-page hills${walls ? " walls" : ""}" aria-hidden="true"></div>`); bezel().append(page);
    const sky = walls ? rocks(svg, page) : hills(svg, page);
    // the sheets come in over the drawing in the first second, and then the drawing is put away. (Sheets painted apart
    // differ from the one drawing at a few edge pixels where they overlap: so the start is the drawing itself, with no jump)
    track(land, page, (t, u) => { if (u >= 1 && !svg.style.visibility) svg.style.visibility = "hidden"; return [null, f2(soft(u))]; });
    show(land, clock, 0);
    undo.push(() => { svg.style.removeProperty("visibility"); if (!svg.getAttribute("style")) svg.removeAttribute("style"); page.remove(); layers = null; });
    layers = { sky, page }; go();
  }
  // all of it taken away
  function end() { if (flock) flock.end(); land = []; undo.forEach((f) => f()); undo = []; }

  // ---------------- the flock of the day he is reading, as many as beside its date (but never fewer than three). It crosses
  // the open sky over the last ridge if no words stand there, else the valley, in front of the ridges: the words are behind
  // the land there, and at night the birds are the lighter ones, or they would be lost in it. Wings, bodies and the whole flock are sheets of their own
  let flock = null, wait = 0, left = 0; const plan = (ms) => { due = performance.now() + ms / haste; clearTimeout(wait); wait = setTimeout(fly, ms / haste); };
  const clear = (y, tall) => !words(innerHeight - y - tall - 10, innerHeight - y + tall + 6).length;
  // (an ease in and out over a back and forth of d ms, begun at `from` ms: where it is at ms, 0 to 1)
  const swing = (ms, d, from) => { const p = (ms - from) / d, i = Math.floor(p), f = p - i; return soft(i % 2 ? 1 - f : f); };
  function bird(geese, z) {
    const b = box("bird"), B = geese ? [-13, -14, 30, 20] : [-12, -12, 24, 24], frame = B.map((v) => Math.round(v * z)), part = (d) => { const n = sheet("wing", frame, `<path d="${d}"/>`); n.style.transformOrigin = `${-frame[0]}px ${-frame[1] - .45 * z}px`; return n; };
    if (geese) {
      const [body, back, front] = goose(0, 0, z, 1).split(/(?=M)/).map(part), beat = between(760, 880) / 2, from = between(0, beat * 4), lazy = between(2600, 3800), drift = between(0, 5000);
      b.append(back, body, front);
      track(air, back, (t) => [`scaleY(${f3(1 - 1.62 * swing(t * 1000, beat, from - 45))})`, null]); track(air, front, (t) => [`scaleY(${f3(1 - 1.62 * swing(t * 1000, beat, from))})`, null]);
      track(air, body, (t) => [`translateY(${f2(-.9 + 1.6 * swing(t * 1000, beat, from + beat * 1.5))}px)`, null]);
      track(air, b, (t) => { const v = swing(t * 1000, lazy, -drift); return [`translate(${f2(3 * v)}px,${f2(4 * v - 2)}px)`, null]; });
    } else {   // a swallow beats a few times and glides, and swings up and down as it goes
      const n = sheet("wing", frame, `<path d="${swallow(0, 0, z, 0)}"/>`), F = [1, .5, 1, .45, 1, .5, 1, .8, 1], O = F.map((_, i) => (i < 7 ? i * .085 : i === 7 ? .8 : 1)), beat = between(2300, 3100), from = between(0, 3000), up = between(6, 10), round = between(3000, 4200), turn = between(0, 4000);
      n.style.transformOrigin = `${-frame[0]}px ${-frame[1]}px`; b.append(n);
      track(air, n, (t) => { const q = (((t * 1000 + from) / beat) % 1), i = O.findIndex((o) => o > q) - 1, v = F[i] + (F[i + 1] - F[i]) * soft((q - O[i]) / (O[i + 1] - O[i])); return [`scaleY(${f3(v)})`, null]; });
      track(air, b, (t) => { const q = (t * 1000 + turn) / round * 6.2832; return [`translate(${f2(4 * Math.cos(q))}px,${f2(up * Math.sin(q))}px) rotate(${f2(20 * Math.cos(q))}deg)`, null]; });
    }
    return b;
  }
  function fly() {
    if (!layers) return; if (calm || held) return plan(12e3);
    const e = ctx.current(), iso = tune.date || e?.day, geese = /winter|autumn/.test(iso ? season(iso) : root.dataset.season || "winter");
    const n = tune.flock || Math.max(3, +e?.sec.querySelector(".ubirds")?.dataset.n || 0), z = (geese ? 1.12 : 1.02) * (wide ? 1.15 : 1), walls = layers.page.classList.contains("walls"), SKY = walls ? [214, 202] : [174, 162], VALLEY = 96;
    const S = (geese ? SKEIN : LOOSE).slice(0, n).map(([x, y]) => [x * (geese ? 1.12 : 1.5) * between(.95, 1.05), y * (geese ? .86 : 1) + between(-1, 1)]), span = -Math.min(...S.map((p) => p[0])), mid = (Math.min(...S.map((p) => p[1])) + Math.max(...S.map((p) => p[1]))) / 2, tall = Math.max(...S.map((p) => Math.abs(p[1] - mid))) + (geese ? 10 : 17);
    const y = tune.lane || SKY.find((v) => clear(v, tall)) || VALLEY, W = w + span + 40, long = W / ((geese ? 46 : 62) * (wide ? 1.25 : 1) * between(.94, 1.06)), dip = box("dip"), way = box("flock", `top:${FOOT - y}px` + (y === VALLEY && root.dataset.tone === "dark" ? ";--mo-bird:color-mix(in srgb,var(--bird) 62%,var(--f2))" : "")); way.append(dip);
    air = []; flying = 0;
    dip.append(...S.map(([x, v], i) => { const b = bird(geese, z * (i ? between(.88, 1) : 1)), p = box("place", `left:${f2(x)}px;top:${f2(v - mid)}px`); p.append(b); return p; }));
    const rise = between(6, 9), bow = between(0, 6.28), kept = document.getElementsByClassName("kp-sheet"); let fade = 0, low = y <= VALLEY, hid = false;
    track(air, way, (t) => {
      if (t >= long || (fade && t >= fade + .3)) { done(); return [null, null]; }
      // (not seen while the dates or the Kept sheet stand over the foot, with their words. Asked here, while birds fly, and
      // not in the CSS: a :has() on the page made every key he writes in Upland cost more, motion on or not flying)
      const hide = root.hasAttribute("data-dt") || !!kept[0]?.classList.contains("on"); if (hide !== hid) way.style.visibility = (hid = hide) ? "hidden" : "";
      const q = t / long; return [`translate(${f2(-16 + W * q)}px,${f2(rise * (1 - 2 * q) * .7 + 3 * Math.sin(q * 6.28 + bow))}px)`, null];
    });
    track(air, dip, (t) => [null, fade ? f2(1 - soft((t - fade) / .3)) : "1"]);
    show(air, 0, 0); layers.sky.append(way);
    let rest = 0;
    const end = () => { cancelAnimationFrame(rest); removeEventListener("scroll", moved); way.remove(); air = []; flock = null; }, done = () => { end(); plan(between(80e3, 160e3)); };
    // he has scrolled and words have come to stand in their way, or he writes: they fade into the distance where they are.
    // Nothing here goes up or down with the page
    const leave = () => { fade ||= flying; }, look = () => { if (!low && !clear(y, tall)) { low = true; leave(); } }, moved = () => { rest ||= requestAnimationFrame(() => { rest = 0; look(); }); };
    addEventListener("scroll", moved, { passive: true });
    flock = { end, leave }; go();
  }

  // another view is drawn anew by upland.js; the wind goes on in it
  const seen = new MutationObserver((m) => { if (m.some((x) => [...x.addedNodes].some((n) => n.matches?.("svg.hills")))) { const f = !!flock; build(); if (f) plan(1500 * haste); } });
  build(); seen.observe(bezel(), { childList: true });
  { const l = due - performance.now(); plan(fresh ? 5000 : l > 2500 ? haste * l : between(80e3, 160e3)); }   // turned on: the first gust crosses, and the birds come up behind it. A flock that was due while the window was away is left out

  return {
    // while he writes the land holds still, and birds on their way fade into the distance
    quiet(on) { if (on === calm) return; calm = on; if (on) flock?.leave(); go(); },
    // another window in use: everything holds where it is, and goes on from there when he comes back
    rest(on) {
      if (on === held) return; held = on;
      if (on) { clearTimeout(wait); left = due - performance.now(); run(); }
      else { go(); if (!flock) plan(Math.max(3000, left) * haste); }
    },
    stop() {
      seen.disconnect(); clearTimeout(wait); halt(); if (flock) due = performance.now() + 6000; end();
      if (!ctx.on() || ctx.style !== "upland") clock = due = 0;                 // turned off, or another style: next time it begins from the beginning
    },
  };
};
