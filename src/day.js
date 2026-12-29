// From one day to another: with gentle motion on, each style answers in its own way, always at the date and never in the words. This file holds the rules and the
// rhythm they share; day-<style>.js holds the gesture: export default ({ ctx, e, h, days, dir, seen, fresh, put, run, box }) => { ... }
//   h: the date's heading. days: how far he went, dir: 1 to a later day, -1 to an earlier one. seen(node): will it stand in the window when the page has come to rest?
//   fresh: the date was out of sight before. put(parent, class): a passing element. run(node, frames, from, to, easing, pseudo): ms after the arrival.
//   box(parent): the box a passing element put into parent is placed from (left and top are measured from its corner).
// The rules: nothing within one day, nothing for the wheel, nothing while a key is held. Days that follow each other quickly only scroll, and the one he stops at gets
// its gesture. With j and k he comes to a day line by line and the page is never moved for it: when its date is out of sight, as it is when k enters a day at its end, the
// gesture waits until he has read up to the date. Going on reading does not disturb it; writing, a click or the wheel brings what is running to its end at once.
// Afterwards nothing is left: no node, style, timer or listener.
import almanac from "./day-almanac.js";
import loom from "./day-loom.js";
import terminal from "./day-terminal.js";
import modern from "./day-modern.js";
const PLAY = { almanac, loom, terminal, modern };   // (Upland: nothing. Its birds beside the date were lifted a little once: too small to be seen, and any more would be restless)
// px at the top and the bottom of the window where the frame, the land or the bar stand over the page: a date there is not in sight
const EDGE = { almanac: [50, 112], terminal: [24, 96] }, OWED = 1e4;   // ms: when he has not read on for so long, a gesture that waits for its date is forgotten
export const EASE = "cubic-bezier(.22,.61,.36,1)";
const QUICK = 480, STOPPED = 220, SOON = 80, LATE = 1.4;   // ms: a day this soon after the last is leafing; he has stopped; how long an ending may take. A late start plays a little faster
const HURRY = ["keydown", "pointerdown", "wheel", "touchstart"], date = (e) => Date.parse(e.sec.dataset.date) / 864e5;
// keys that only take the cursor on through the text: in vim's normal mode its motions, and with the other keys the arrows (and Emacs's Ctrl+N, Ctrl+P)
const MOVES = /^([hjklwbeWBE\d^$]|Arrow\w+|Shift|Alt|AltGraph|Control|Meta)$/, ARROWS = /^(Arrow\w+|Shift|Alt|AltGraph|Control|Meta)$/;
const mode = () => document.documentElement.dataset.mode, writing = () => mode() === "insert" || mode() === "replace";
const reading = (ev) => (mode() === "plain" ? ARROWS.test(ev.key) || (ev.ctrlKey && /^[np]$/i.test(ev.key)) : MOVES.test(ev.key) && !ev.ctrlKey && !writing()) && !ev.metaKey;
// the box an absolutely placed child of n is measured from: its nearest positioned or contained ancestor (or itself), inside the border
function box(n) {
  for (let p = n; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.position !== "static" || s.transform !== "none" || (s.containerType && s.containerType !== "normal") || /layout|paint|strict|content/.test(s.contain)) {
      const r = p.getBoundingClientRect(); return { left: r.left + p.clientLeft, top: r.top + p.clientTop, width: p.clientWidth, height: p.clientHeight };
    }
  }
  return { left: -scrollX, top: -scrollY, width: innerWidth, height: innerHeight };
}

export function days(ctx) {
  const play = PLAY[ctx.style]; if (!play) return { arrived() {}, crossed() {}, moved() {}, stop() {} };
  const [TOP, FOOT] = EDGE[ctx.style] || [14, 70]; let live = [], nodes = [], timer = 0, last = -Infinity, owed = null, look = 0, debt = 0;
  const over = () => { for (const a of live) { a.onfinish = null; a.cancel(); } live = []; for (const n of nodes) n.remove(); nodes = []; if (!timer && !owed) for (const t of HURRY) removeEventListener(t, hurry, true); };   // (one that still waits goes on listening)
  const forget = () => { clearTimeout(timer); timer = 0; owed = null; clearTimeout(debt); cancelAnimationFrame(look); look = 0; };
  const lapse = () => { clearTimeout(debt); debt = setTimeout(() => { forget(); if (!live.length) over(); }, OWED); };
  const watch = () => { for (const t of HURRY) addEventListener(t, hurry, { capture: true, passive: true }); };
  // all of it keeps its order and is only faster
  function hurry(ev) {
    if (ev?.key && reading(ev) && !(ev.repeat && (owed || timer))) return;   // (a key held down is no reading: what still waits is forgotten)
    forget(); if (!live.length) return over(); const left = Math.max(0, ...live.map((a) => (a.effect.getComputedTiming().endTime - (a.currentTime || 0)) / a.playbackRate)); if (left > SOON) for (const a of live) a.updatePlaybackRate(a.playbackRate * left / SOON);
  }
  const visible = (n, by = 0) => { const r = n.getBoundingClientRect(); return r.top - by > TOP && r.bottom - by < innerHeight - FOOT; };
  function start(e, dir, gap, goal, fresh, rate) {
    over(); const h = e.sec.querySelector("h2"); let open = 0; if (!h) return;
    const seen = (n) => visible(n, goal == null ? 0 : goal - scrollY);
    const put = (parent, name, tag = "i") => { const n = document.createElement(tag); n.className = "mo-day-" + name; n.setAttribute("aria-hidden", "true"); parent.append(n); nodes.push(n); return n; };
    const run = (n, frames, from, to, easing = EASE, pseudoElement) => { const a = n.animate(frames, { delay: from, duration: to - from, easing, fill: "both", pseudoElement }); a.playbackRate = rate; live.push(a); open++; a.onfinish = () => { if (!--open) over(); }; return a; };
    play({ ctx, e, h, dir, days: gap, seen, fresh, put, run, box }); if (live.length) watch(); else over();
  }
  // the page follows the cursor a moment after the key: only then can be said where the date stands
  const rested = (f) => { cancelAnimationFrame(look); look = requestAnimationFrame(() => { look = requestAnimationFrame(() => { look = 0; f(); }); }); };
  const pay = () => { if (!owed) return; const { e, d } = owed, h = e.sec.querySelector("h2"); if (!h || !visible(h)) { if (!h || d > 0) { forget(); if (!live.length) over(); } return; } owed = null; clearTimeout(debt);   // (going down he never comes to a date he has passed)
    start(e, Math.sign(d), Math.abs(d), null, false, 1); };
  return {
    arrived(e, from, way, held) {
      const now = performance.now(), quick = now - last < QUICK, goal = scrollY + way; if (!from || from.sec === e.sec) return; last = now; hurry(); if (held) return;
      const h = e.sec.querySelector("h2"); if (!h) return;
      const d = date(e) - date(from), go = (rate) => start(e, Math.sign(d), Math.abs(d), goal, fresh, rate), b = h.getBoundingClientRect(), fresh = b.bottom < 40 || b.top > innerHeight - 90;
      if (!quick) return go(1); timer = setTimeout(() => { timer = 0; go(LATE); }, STOPPED); watch();
    },
    // j and k over a day's edge
    crossed(e, from, held) {
      const now = performance.now(), quick = now - last < QUICK; if (!from || from.sec === e.sec) return; last = now; hurry(); if (held || writing()) return;
      const d = date(e) - date(from), wait = () => { owed = { e, d }; lapse(); rested(pay); }; watch();
      if (!quick) return wait(); timer = setTimeout(() => { timer = 0; wait(); }, STOPPED);
    },
    // he reads on: a gesture that waits for its date looks again
    moved(e) { if (!owed) return; if (e.sec === owed.e.sec) { lapse(); return rested(pay); } forget(); if (!live.length) over(); },
    stop() { forget(); over(); },
  };
}
