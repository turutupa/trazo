// Gentle motion (Settings → Look): off unless the writer turns it on. The choice is kept as "diary.motion" = "on"; absent
// or anything else is off. Off, nothing of it runs: no listener, timer, node, style or animation is added, and every call
// from the page returns at once. The system's "reduce motion" wins over the switch.
//
// While it is on, each style may have a scene at rest, in a file of its own, listed in SCENES below:
//   export default (ctx) => ({ stop(), quiet(on)?, rest(on)?, typed(update, entry)?, moved(update, entry)?, crossed(entry, from)?, arrived(entry, from, px)? })
// The call itself starts it. stop(): leaves nothing behind, the page is exactly as without motion. quiet(true): writing
// has begun, settle softly; quiet(false): it has paused for REST ms. rest(on): a scene that has it is held still while
// another window is in use, instead of being stopped and started again. typed: the text changed; moved: the cursor went
// somewhere and the text stayed as it is; crossed: j or k took the cursor over a day's edge (from: the entry it left);
// arrived: a jump ({ }, the dates, a link) brought it to an entry, and px is how far the page is about to scroll.
// What a scene gets, ctx: { current() (the entry being written in, or null), kin(entry) (that day's entries, in order),
// on() (the switch), style, tone, glow, dye (as they stand on <html>), screen (the Terminal's), weave (the Loom's: { kind, sun }), tune (for tests and pictures only: a scene may let
// them hurry it) }. An entry is { sec (the day's section), box (its card), view (its editor), day (its date) }, the same
// object every time for the same card. Days come and go as they load: a scene asks ctx each time, and keeps no list.
// Its CSS goes in static/motion.css, every rule under html[data-motion] or a class only the scene adds.
// From one day to another the gesture at the date is day.js's, for every style alike.
import terminal from "./motion-terminal.js";
import almanac from "./motion-almanac.js";
import upland from "./motion-upland.js";
import loom from "./motion-loom.js";
import { days } from "./day.js";
import { systemDark } from "./look.js";
// (Modern: nothing at rest, only what happens from day to day)
const none = () => ({ stop() {} });
const SCENES = { terminal, modern: none, loom, almanac, upland }, REST = 4000;
export const MOTION_KEY = "diary.motion";
const still = matchMedia("(prefers-reduced-motion: reduce)");

// host: what the page lends it. { entry(view) → the card record of a view, current() → the card record being written in,
// landing(el, where) → where the page will rest for el, setPref(key, value), screen() → the Terminal's kind of screen, weave() → the Loom's motion,
// screens({ calm, runs, away }) → its picker and its small picture in Settings, shown again }
export function motion(host) {
  const root = document.documentElement, D = root.dataset, made = new WeakMap();
  // the page's card record → the entry the scenes know, one object per card
  const wrap = (c) => { if (!c) return null; let e = made.get(c); if (!e) made.set(c, e = { sec: c.day.el, box: c.el, view: c.view, day: c.day.date }); return e; };
  const current = () => wrap(host.current());
  const on = () => localStorage.getItem(MOTION_KEY) === "on", tune = {};
  const ctx = { current, kin: (e) => (host.entry(e.view)?.day.entries || []).map(wrap), on, tune,
    get style() { return D.style; }, get tone() { return D.tone; }, get glow() { return D.glow; }, get dye() { return D.dye; }, get screen() { return host.screen(); }, get weave() { return host.weave(); } };
  let run = null, day = null, key = "", timer = 0, away = false, watching = false;
  // (the Terminal's kinds of screen are held while another window is in use, all but the soft one, which has nothing to hold)
  const tube = () => D.style === "terminal", cloth = () => D.style === "loom", holds = () => (tube() ? host.screen() !== "soft" : !!run?.rest);
  const wanted = () => (on() && !still.matches && !document.hidden && !(away && !holds()) && SCENES[D.style] ? [D.style, D.tone, D.glow, D.night, D.dusk, D.dye, innerWidth, innerHeight, ...(tube() ? [host.screen(), devicePixelRatio] : cloth() ? [host.weave().kind, host.weave().sun] : [])].join() : "");
  function update() {
    watch(on());
    const k = wanted();
    if (k !== key) {
      run?.stop(); day?.stop(); run = day = null; key = k; clearTimeout(timer); timer = 0;
      if (k) { run = SCENES[D.style](ctx); day = days(ctx); if (away) run.rest?.(true); }
      root.toggleAttribute("data-motion", !!run);
    }
    show();
  }
  // another window in use, or this one again: a moment later, when the focus has settled
  let looking = 0;
  const look = () => { clearTimeout(looking); looking = setTimeout(() => { looking = 0; const was = away; away = !document.hasFocus(); if (away !== was) run?.rest?.(away); update(); }, 50); };
  // (systemDark: with Auto light or dark, the page's tone has changed by then, look.js listening first; the scene is drawn again in it)
  const AROUND = [[still, "change"], [systemDark, "change"], [document, "visibilitychange"], [window, "focus"], [window, "blur"], [window, "resize"]];
  // only while it is on does it listen for the system's choices, a hidden window, the focus and the window's size
  function watch(want) {
    if (want === watching) return; watching = want;
    for (const [t, type] of AROUND) (want ? t.addEventListener : t.removeEventListener).call(t, type, type === "focus" || type === "blur" ? look : update);
    if (!want) { clearTimeout(looking); looking = 0; away = false; }
  }
  // (one timer while he writes, looked at again when it comes, rather than one cleared and set anew for every letter)
  let wrote = 0;
  const typed = (u, e) => { run.typed?.(u, e); wrote = performance.now(); if (timer) return; run.quiet?.(true); const r = run;
    const rest = () => { const left = wrote + REST - performance.now(); if (left > 0) timer = setTimeout(rest, left); else { timer = 0; if (run === r) r.quiet?.(false); } };
    timer = setTimeout(rest, REST); };
  const arrived = (e, from, way, held) => { run?.arrived?.(e, from, way); day?.arrived(e, from, way, held); };

  // Settings → Look → Gentle motion. With reduced motion asked for by the system it says so, and stays off.
  // Its row is the same one for every style: it stands right after "By the date" in the rows of the style that is on.
  const sw = document.getElementById("motion-on"), why = document.getElementById("motion-why"), title = document.getElementById("motion-title");
  const ROWS = { modern: "#mod-rows", loom: "#loom-box" };
  function show() {
    const calm = still.matches, before = document.querySelector(`${ROWS[D.style] || "#tube-box"} .bd-row`);
    if (before && title.previousElementSibling !== before) before.after(title, sw.parentElement);
    sw.setAttribute("aria-checked", String(on() && !calm)); sw.disabled = calm;
    why.textContent = calm ? "Off: your system asks for less motion" : "Off unless you like it";
    // (on, "off" beside it would say the opposite: it keeps its room, unseen and unread, so that nothing moves; the
    // Terminal says its kind of screen there instead, and the Loom what moves)
    const unsaid = on() && !calm && !tube() && !cloth();
    why.classList.toggle("unsaid", unsaid);
    if (unsaid) sw.removeAttribute("aria-describedby"); else sw.setAttribute("aria-describedby", "motion-why");
    host.screens({ calm, runs: !!run, away });
  }
  sw.onclick = () => { if (still.matches) return; host.setPref(MOTION_KEY, on() ? "off" : "on"); update(); show(); };
  // what the tests read: which scene runs (its key, "" for none), whether writing has quieted it, and the tune its scene may read
  window.__cwMotion = { running: () => key, quiet: () => !!timer, tune };

  return {
    update, show, running: () => key,
    // a change in an editor (its update listener): the text, or only the cursor
    edited(u, c) { if (!run) return; const e = wrap(c); if (u.docChanged) typed(u, e); else if (u.selectionSet) { run.moved?.(u, e); day?.moved(e); } },
    // j and k over a day's edge: only the gesture at the date, the text he is reading stays as it is
    crossed(to, from, held) { if (!run) return; const e = wrap(to), f = wrap(from); run.crossed?.(e, f); day?.crossed(e, f, held); },
    // a jump to el is under way (jumpTo): once the cursor is there, it has arrived. where null: the page is moved by the
    // editor itself (a line set in the middle of the window), so it is looked at once that has happened
    jumped(el, where, held = false) {
      if (!run) return; const from = current();
      // (how far the page is still to go is measured then: focusing the card may already have scrolled it some way)
      const then = () => { const e = current(); if (e && e !== from && (el.contains(e.box) || e.box.contains(el))) arrived(e, from, where ? host.landing(el, where) - scrollY : 0, held); };
      if (where) setTimeout(then, 0); else requestAnimationFrame(() => requestAnimationFrame(then));
    },
  };
}
