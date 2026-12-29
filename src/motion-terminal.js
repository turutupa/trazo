// terminal: phosphor afterglow. A letter that has just been struck is bright and cools in half a second; so do the
// letters the cursor passed over, and the text of a day he arrives at.
//
// The page's own letters are never touched, so none can move, change width or lose a ligature. There are two ways to glow:
//  - a spark, for a few letters in one line (typing, the cursor's way): the same letters once more in the hot colour,
//    exactly over the real ones, fading by opacity alone. The compositor does that; the page is not painted again.
//  - a warm range, for whole paragraphs (a day he comes to, an undone delete): the CSS Custom Highlight API gives the
//    text itself another colour, in STEPS steps. It makes the browser paint every frame, so it is only used for these.
// None of these runs when everything has cooled.
import { words } from "./motion-words.js";
import { screen } from "./motion-screen.js";
const STEPS = 20, name = (i) => `mo-terminal-${i + 1}`;
const LETTER = 165, TRAIL = 190, DAY = 330;       // ms: how slowly each cools (after three times this it is dark)
const HOLD = 150, RISE = 200, WARM = .5;          // a day warms up while the page still glides, and only if he stays
const HOT = .92, WAY = .62;                       // a new letter at first; the end of the way the cursor swept over
const LIFE = 3000;
const LONG = 160, MOST = 40;                      // letters in one spark; sparks at once (a held key makes about 16)
const JOINED = /^(Th|f[fijlbhk]|tt)$/;            // letters that share one shape in Literata glow together
const COOL = Array.from({ length: 9 }, (_, i) => (i < 8 ? Math.exp(-i * 3.4 / 8) : 0));

// ---- a flaw in the picture, as an old tube has them: about once a minute, a fifth of a second long, always behind the words.
//  - a line: one line of the picture is lit where it should not be, falls a few lines in hard steps, and is gone. It starts well away from the rules of the cards;
//  - static: a few short dashes, seen twice in quick succession. Never in a card, where it would pass for a line of text that was not drawn: beside them or between them.
// Nothing between two of them: no layer, no animation, one timer. It never comes while he does anything; one that cannot come is left out, not made up for.
const FIRST = [4e3, 7e3], NEXT = [40e3, 100e3], AGAIN = [8e3, 20e3], CALM = 4000;   // ms: after turning it on; from one to the next; when it could not come; he must have been still this long
let due = 0, before = -999;                       // when the next one comes (kept when the window is merely left); where the last line was
const between = ([a, b]) => a + Math.random() * (b - a);
// (tune: { haste, flaw } speeds them up or picks one kind, for the tests and the pictures only)
function flaws({ current, tune, on, style }) {
  const haste = tune.haste || 1; let timer = 0, calm = false, last = -CALM, n = null;
  const did = () => { last = performance.now(); if (n) gone(); }, DOES = ["keydown", "pointerdown", "wheel", "scroll"]; for (const t of DOES) addEventListener(t, did, { capture: true, passive: true });
  const plan = (span) => { const ms = between(span) / haste; due = performance.now() + ms; clearTimeout(timer); timer = setTimeout(come, ms); };
  const gone = () => { const x = n; n = null; x?.getAnimations({ subtree: true }).forEach((a) => a.cancel()); x?.remove(); };
  const busy = () => calm || performance.now() - last < CALM / haste || document.querySelector("#settings[open], [class^=mo-day]") || !current()?.view.state.selection.main.empty;
  // (first in the body: over the tube's glow, which is the body's ::before, and under everything else)
  const make = (name, css, frames, ms) => { gone(); n = document.createElement("i"); n.className = "mo-terminal-flaw mo-terminal-" + name; n.setAttribute("aria-hidden", "true"); n.style.cssText = css; document.body.prepend(n); n.animate(frames.map((f) => ({ ...f, easing: "step-end" })), { duration: ms }).onfinish = gone; };
  // the cards as they stand, and the heights of the rules in them
  const cards = () => [...document.querySelectorAll("#days .entries")].map((n) => n.getBoundingClientRect()).filter((r) => r.bottom > 0 && r.top < innerHeight);
  function line() {
    const h = innerHeight, rules = [...cards().flatMap((r) => [r.top + 10, r.bottom]), ...[...document.querySelectorAll("#days .entry-time")].map((n) => { const r = n.getBoundingClientRect(); return (r.top + r.bottom) / 2; })]; let y, i = 0;
    do y = h * between([.12, .78]); while (++i < 60 && (Math.abs(y - before) < h * .15 || rules.some((q) => Math.abs(q - y) < 12))); before = y;
    const f = [0, 6, 21, 30].map((d, i) => ({ transform: `translateY(${d}px)`, opacity: [1, .75, 1, .5][i], offset: [0, .28, .5, .78][i] })); make("line", `top:${Math.round(y)}px`, [...f, { transform: "translateY(30px)", opacity: 0 }], 190);
  }
  function dots() {
    const W = between([60, 104]) | 0, H = 9, AIR = 20, w = innerWidth, taken = [...words(0, innerHeight), ...cards().map((r) => [r.left + 10, r.top + 14, r.right - 10, r.bottom - 10])]; let x, y, i = 0;
    do { x = between([44, w - 44 - W]); y = between([80, innerHeight - 110]); } while (++i < 200 && taken.some(([a, b, c, d]) => x < c + AIR && x + W > a - AIR && y < d + AIR && y + H > b - AIR)); if (i >= 200) return false;
    let d = ""; for (const r of [.5, 4.5, 8.5]) for (let q = Math.random() * 20; q < W;) { const l = between([2, 11]); d += `M${q.toFixed(1)} ${r}h${Math.min(l, W - q).toFixed(1)}`; q += l + between([3, 26]); }
    make("dots", `left:${Math.round(x)}px;top:${Math.round(y)}px;width:${W}px;height:${H}px`, [{ opacity: 1, offset: 0 }, { opacity: 0, offset: .3 }, { opacity: .8, transform: "translateX(4px)", offset: .55 }, { opacity: 0, transform: "translateX(4px)" }], 200); n.innerHTML = `<svg width="${W}" height="${H}"><path d="${d}"/></svg>`; return true;
  }
  function come() { if (busy()) return plan(AGAIN); const kind = tune.flaw || (Math.random() < .4 ? "line" : "dots"); if (kind === "line" || !dots()) line(); plan(NEXT); }
  const wait = due - performance.now(); plan(!due ? FIRST : wait > CALM ? [wait * haste, wait * haste] : NEXT);   // (one that was due while the window was away is not made up for: he has only just come back)
  return { hush: (on) => { calm = on; }, stop() { clearTimeout(timer); for (const t of DOES) removeEventListener(t, did, true); gone(); if (!on() || style() !== "terminal") due = 0; } };
}

// The kind of screen: Soft, the quiet tube, has nothing but its flaws above; the others are in motion-screen.js.
const soft = { quiet() {}, stop() {} };

export default (ctx) => {
  const { current } = ctx, tube = flaws({ current, tune: ctx.tune, on: ctx.on, style: () => ctx.style }), set = screen(ctx) || soft;
  let sparks = [], ranges = [], paint = null, raf = 0, dead = false, seen = current()?.view, waiting = 0, sweep = 0;
  let edit = Infinity;                                // where the last change to the text began
  let left = [];                                      // blocks the cursor left, to be drawn with the next look at the page
  const key = {}, fonts = new WeakMap();

  // ---- sparks: { view, from, to, o (its element, borrowed), end }. The elements stay in place, unseen, for the next letter:
  // putting one in and taking it out for every key would make the browser look up the whole page's styles again.
  // All the sparks of one kind in a card are kids of one layer, and only the layer is animated. While anything is drawn the
  // browser works out every running animation again in every frame, on the page's own thread, even one the compositor
  // plays; with an animation for each spark a quick writer kept ten or more of them running. The cooling is a falling
  // exponential, which looks the same from wherever it starts, so when a new spark comes the layer starts its cooling again
  // from the top and each older kid is set, once, to the strength it had reached: from then on all cool together.
  // Layers: the blocks the cursor left (behind the text), the letters and the way it swept over, and typed letters.
  // Nothing of the page is changed in the key's own task, only in the frame it causes (CodeMirror's measure and draw):
  // a style changed earlier would be worked out once more when the key is let go.
  const layers = new Map();                           // view → { kind: { n, run, cool, kids, fresh } }
  let away = [];                                      // kids to put by with the next drawing
  const stale = new Set();                            // cards whose text changed: their older sparks are looked at again
  // how bright a spark is, from 0 to 1, `age` ms after it was struck (the same steps as the layer's animation)
  const glow = (cool, age) => { const i = age / (cool * 3.4) * 8, j = Math.floor(i); return i < 0 ? 1 : j >= 8 ? 0 : COOL[j] + (COOL[j + 1] - COOL[j]) * (i - j); };
  function layer(view, kind, cool) {
    let L = layers.get(view); if (!L) layers.set(view, L = {}); const k = kind + cool;
    if (!L[k]) { const n = document.createElement("i"); n.className = kind; n.setAttribute("aria-hidden", "true"); view.scrollDOM.append(n); L[k] = { n, view, cool, kids: [], fresh: false, run: null }; }
    return L[k];
  }
  function take(l, kind) { let o = l.kids.find((x) => !x.busy && x.kind === kind);
    if (!o) { const n = document.createElement("i"), t = document.createTextNode(""); n.className = kind; n.append(t); l.n.append(n); l.kids.push(o = { n, t, kind, l, k: 0 }); } o.busy = true; return o; }
  // a new kid at its full strength: the layer starts again (once for all that came in the same frame) when it is drawn
  const lit = (o, peak) => { o.peak = peak; o.fresh = true; o.l.fresh = true; };
  const strength = (o, k) => { if (o.k !== k) o.n.style.opacity = o.k = k; };
  // each is taken away before its animation is over: an animation that ends asks for a frame of its own
  function restart(l) {
    l.fresh = false; const r = l.run, on = r?.playState === "running", c = on ? glow(l.cool, r.currentTime) : 0;
    for (const o of l.kids) if (o.busy) { if (o.fresh) { o.fresh = false; strength(o, o.peak); } else strength(o, o.k * c); }
    if (on) r.currentTime = 0; else if (r) r.play(); else l.run = l.n.animate(COOL.map((c, i) => ({ opacity: c, offset: i / 8 * l.cool * 3.4 / LIFE })).concat({ opacity: 0, offset: 1 }), LIFE);
  }
  // a spark that is done: its kid is put by with the next drawing, unseen from then on; a layer with nothing left to show stops
  function drop(s) { s.gone = true; if (s.o) away.push(s.o); s.o = null; }
  function putAway() {
    if (!away.length) return; const ls = new Set();
    for (const o of away) { o.busy = o.fresh = false; strength(o, 0); ls.add(o.l); } away = [];
    for (const l of ls) if (!l.kids.some((x) => x.busy)) l.run?.cancel();
  }
  // everything has cooled: its kids are put by, and the layers with nothing lit go from the page and from the map (a
  // writer's next burst makes them again, once; within a burst they stay), so that the work for a key is only with the
  // cards that glow now, not every card that ever glowed while its day stays loaded
  const out = () => {
    for (const s of sparks) drop(s); sparks = []; putAway();
    for (const [view, L] of layers) {
      for (const [k, l] of Object.entries(L)) if (!l.kids.some((x) => x.busy) && !left.some((s) => s.view === view)) { l.run?.cancel(); l.n.remove(); delete L[k]; }
      if (!Object.keys(L).length) { layers.delete(view); stale.delete(view); }
    }
  };
  // cooled ones go with the next key, or together a moment after the last (one timer, looked at again when it comes,
  // rather than one cleared and set anew for every key)
  let sweepAt = 0;
  const swept = () => { const wait = sweepAt - performance.now(); sweep = wait > 0 ? setTimeout(swept, wait) : 0; if (!sweep) out(); };
  // a card taken away (emptied, or its day gone): its layers and what was lit in it go too, or the editor would be kept
  function release() {
    for (const [view, L] of layers) if (!view.dom.isConnected) {
      for (const l of Object.values(L)) { l.run?.cancel(); l.n.remove(); } layers.delete(view); stale.delete(view);
      for (const s of sparks) if (s.view === view) s.gone = true;
      left = left.filter((s) => s.view !== view); away = away.filter((o) => o.l.view !== view);
      ranges = ranges.filter((s) => { if (s.view !== view) return true; dark(s); return false; });
    }
  }
  function tidy() {
    release(); const t = performance.now(); sparks = sparks.filter((s) => { if (s.gone) return false; if (t < s.end) return true; drop(s); return false; }); while (sparks.length > MOST) drop(sparks.shift());
    sweepAt = t + 800; sweep ||= setTimeout(swept, 800);
  }
  // a key that leaves nothing new to show still puts by what has cooled, in the frame it causes
  const settle = () => { for (const v of new Set(away.map((o) => o.l.view))) draw(v); };
  function range(s) { const a = s.view.domAtPos(s.from, 1), b = s.view.domAtPos(s.to, -1), r = document.createRange(); r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); return r; }
  // where its letters are now: one line of them, or null
  function see(s, base) {
    const r = range(s), all = [...r.getClientRects()].filter((q) => q.width > 0); if (!all.length || all.some((q) => Math.abs(q.top - all[0].top) > 2)) return null;
    const at = { x: all[0].left - base.left, y: all[0].top - base.top, h: all[0].height }; if (s.o) return at;
    return { ...at, text: r.toString(), font: fontOf(r.startContainer) };
  }
  function fontOf(c) { const e = c.nodeType === 3 ? c.parentElement : c; let f = fonts.get(e); if (f?.[0] !== e.className) fonts.set(e, f = [e.className, getComputedStyle(e).font]); return f[1]; }
  // the letter the cursor left stands where the cursor's block stood: nothing needs to be measured for it
  const spot = (s) => ({ ...s.at, text: s.view.state.sliceDoc(s.from, s.to), font: fontOf(s.view.domAtPos(s.from, 1).node) });
  const place = (s, p) => { if (s.x !== p.x || s.y !== p.y) { s.o.n.style.left = p.x + "px"; s.o.n.style.top = p.y + "px"; s.x = p.x; s.y = p.y; } };
  function draw(view) {
    view.requestMeasure({ key, read() {
        // only new sparks are looked for, and older ones only when the text has changed: a key that moves the cursor moves no letter
        if (dead) return []; const again = stale.delete(view), list = sparks.filter((s) => s.view === view && !s.block && !s.gone && (again || !s.o)); if (!list.length) return [];
        let base = null; const out = [], still = {};                         // from the end of the text back: when one before this change has not moved, nor have those before it in its line
        for (const s of list.sort((a, b) => b.to - a.to)) { if (s.o && s.to <= still[s.y]) continue; const p = s.at && !s.o ? spot(s) : see(s, base ??= view.scrollDOM.getBoundingClientRect()); out.push([s, p]); if (p && s.o && s.x === p.x && s.y === p.y && s.to <= edit) still[s.y] = Math.max(still[s.y] || 0, s.to); }
        edit = Infinity; return out; },
      write(all) { if (dead) return; let row;                    // the new cursor is drawn by now: did it stay in the line it was in?
        putAway();
        left = left.filter((s) => { if (s.view !== view) return !s.gone; if (s.gone) return false; const o = s.o = take(layer(view, "mo-terminal-ghosts", TRAIL), "mo-terminal-ghost"); if (o.t.data !== s.text) o.t.data = s.text; if (o.look !== s.look) { o.look = s.look; o.n.style.cssText = s.look; o.k = null; } o.n.style.left = s.x; o.n.style.top = s.y; lit(o, 1); return false; });
        for (const [s, p] of all) {
        if (!p || (!s.o && !p.text.trim()) || (s.toward && !s.o && s.row !== (row ??= cursor(view)?.style.top ?? ""))) { drop(s); continue; } if (s.o) { place(s, p); continue; }
        const o = s.o = take(layer(view, "mo-terminal-heat", s.cool), "mo-terminal-spark"), look = p.font + p.h; o.t.data = p.text; if (o.look !== look) { o.look = look; o.n.style.font = p.font; o.n.style.lineHeight = p.h + "px"; } place(s, p);
        const m = s.toward ? `linear-gradient(${s.toward > 0 ? "to right" : "to left"}, rgb(0 0 0 / .15), #000)` : ""; if (o.mask !== m) o.n.style.maskImage = o.mask = m;
        lit(o, s.peak);
        }
        putAway(); for (const l of Object.values(layers.get(view) || {})) if (l.fresh) restart(l);
      } });
  }
  function spark(view, from, to, peak, cool, toward = 0, row, at = null) { for (const o of sparks) if (!toward && !o.block && !o.toward && o.view === view && o.from >= from && o.to <= to) drop(o); sparks.push({ view, from, to, peak, cool, toward, row, at, end: performance.now() + cool * 3.4 }); draw(view); }

  // ---- warm ranges: { view, from, to (or node), t0, peak, cool, rise }
  const heat = (s, t) => { const a = t - s.t0; return a < s.rise ? s.peak * (1 - (1 - a / s.rise) ** 2) : s.peak * Math.exp(-(a - s.rise) / s.cool); };
  const dark = (s) => { if (s.range) paint[s.step].delete(s.range); s.range = null; s.step = -1; };
  function light(s, step) {
    dark(s); if (step < 0) return; let r; if (s.node) { r = document.createRange(); r.selectNodeContents(s.node); } else r = range(s);
    s.range = new StaticRange(r); s.step = step; paint[step].add(s.range);
  }
  const step = (s, t) => Math.min(STEPS, Math.round(heat(s, t) * STEPS)) - 1;
  const shut = () => { if (paint) for (let i = 0; i < STEPS; i++) CSS.highlights.delete(name(i)); paint = null; };
  function frame(t) {
    raf = 0; ranges = ranges.filter((s) => { const k = step(s, t); if (k < 0 && t - s.t0 > s.rise) { dark(s); return false; } if (k !== s.step) light(s, k); return true; });
    if (ranges.length) raf = requestAnimationFrame(frame); else shut();
  }
  function warm(s) {
    paint ||= Array.from({ length: STEPS }, (_, i) => { const h = new Highlight(); h.priority = i; CSS.highlights.set(name(i), h); return h; });
    s = { rise: 0, step: -1, range: null, t0: performance.now(), ...s }; ranges.push(s); if (!s.rise) light(s, step(s, s.t0)); if (!raf) raf = requestAnimationFrame(frame);
  }

  // ---- the cursor's way: the block where it was, and the letters it swept over in the same line, warmer towards its end
  const cursor = (view) => { const all = view.scrollDOM.querySelectorAll(":scope > .cm-vimCursorLayer > *"); return all.length === 1 ? all[0] : null; };
  function leave(view, head) {
    const c = cursor(view); if (!c) return null;
    const s = { view, block: true, text: c.textContent, look: c.style.cssText.replace(/\b(left|top): [^;]*;/g, ""), x: c.style.left, y: c.style.top, end: performance.now() + TRAIL * 3.4 }; sparks.push(s); left.push(s);
    // (a block drawn lower and shorter, while vim waits for the rest of a command, does not say where its letter is)
    const at = c.style.color === "transparent" ? null : { x: parseFloat(c.style.left), y: parseFloat(c.style.top), h: parseFloat(c.style.height) };
    if (head < view.state.doc.length) spark(view, head, head + 1, HOT, TRAIL, 0, "", at); else draw(view);
    return { row: s.y };
  }
  function moved(u) {
    const view = u.view, was = seen; seen = view; tidy(); settle(); for (const s of ranges) if (s.view === view) light(s, s.step);
    if (was !== view) { if (was?.dom.isConnected) leave(was, was.state.selection.main.head); return; }     // from another day: it only leaves (from a card taken away, nothing)
    const a = u.startState.selection.main, b = u.state.selection.main; if (!a.empty || !b.empty || a.head === b.head || !view.hasFocus) return;
    const it = leave(view, a.head); if (!it) return;
    const from = Math.min(a.head, b.head) + 1, to = Math.max(a.head, b.head); if (to <= from || to - from > LONG) return;
    spark(view, from, to, WAY, TRAIL, b.head - a.head, it.row);   // drawn together with the rest: one look at the page a key
  }

  // ---- writing: whatever is new in the text (a letter, a pasted line, an undone delete) is warm
  function typed(u) {
    const view = u.view, map = (s) => { s.from = u.changes.mapPos(s.from, 1); s.to = u.changes.mapPos(s.to, -1); return s.from < s.to; }; seen = view; tidy();
    for (const s of sparks) if (s.view === view && !s.block && !map(s)) drop(s);
    stale.add(view); settle();
    ranges = ranges.filter((s) => { if (s.view !== view || s.node) return true; if (map(s)) { light(s, s.step); return true; } dark(s); return false; });
    edit = Infinity; u.changes.iterChanges((a, b, from, to) => {
      edit = Math.min(edit, from);
      if (to <= from) return; const text = view.state.sliceDoc(from, Math.min(to, from + LONG + 1)); if (!text.trim()) return;
      if (text.length > LONG || text.trim().includes("\n")) return warm({ view, from, to, peak: 1, cool: LETTER });
      from += text.length - text.trimStart().length; to -= text.length - text.trimEnd().length;
      spark(view, JOINED.test(view.state.sliceDoc(from - 1 < 0 ? 0 : from - 1, from + 1)) ? from - 1 : from, to, HOT, LETTER);
    });
    draw(view);                                                                            // older ones may have moved
  }

  // ---- a day he comes to: its text is a little brighter when the page stops, and settles. Held keys light nothing on the way
  const cool = () => { clearTimeout(waiting); const t = performance.now(); for (const s of ranges) if (s.day) { s.peak = heat(s, t); s.rise = 0; s.t0 = t; s.cool = LETTER; } };
  function arrived(e, from) {
    cool(); if (from && from.day === e.day) return;
    waiting = setTimeout(() => { const d = { day: true, peak: WARM, rise: RISE, cool: DAY }; for (const x of ctx.kin(e)) warm({ ...d, view: x.view, from: 0, to: x.view.state.doc.length }); const t = e.sec.querySelector("h2 time"); if (t) warm({ ...d, node: t }); }, HOLD);
  }
  let writes = false, elsewhere = false;                  // no flaw while he writes, nor while another window is in use
  const hush = () => tube.hush(writes || elsewhere);
  return { typed, moved, arrived, crossed: cool, quiet: (on) => { writes = on; set.quiet(on); hush(); if (on) cool(); }, ...(set.rest && { rest: (on) => { elsewhere = on; set.rest(on); hush(); } }),
    stop() { dead = true; set.stop(); tube.stop(); clearTimeout(waiting); clearTimeout(sweep); cancelAnimationFrame(raf); out(); for (const L of layers.values()) for (const l of Object.values(L)) { l.run?.cancel(); l.n.remove(); } layers.clear(); stale.clear(); shut(); sparks = ranges = left = []; } };
};
