// ---------------- the first start: choosing a look on the page itself ----------------
// A diary with no days and no choices yet opens as it always will, on today's empty card. Until a look is kept, a tray
// stands at the foot of the window in place of the footer: the five looks, whether they are still or alive, and the button
// that keeps the one on the page. What is written meanwhile is a real day, and stays. The server says that a diary is new
// (data-new on <html>, server.py), and "diary.begun" that the choice was begun ("choosing") or made ("yes"): closed before
// it is made, the tray is there again the next time. (static/first.css)
import { MOTION_KEY } from "./motion.js";

export const BEGUN = "diary.begun";
const root = document.documentElement.dataset, LOW = 62;       // px the tray keeps from the window's lower edge, the same in every look
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let tall = 0;                  // the room the tray takes at the foot of the window: 0 once it is gone
// The room of a look (edges() in look.js) with the tray in it
export const besideTray = (r) => (!tall ? r : { ...r, bar: Math.max(r.bar, tall), foot: Math.max(r.foot, tall + 28), slack: 24,
  margins: { ...r.margins, bottom: Math.max(r.margins.bottom, tall + 20) }, pop: { ...r.pop, bottom: tall + 8, menu: tall + 8, tip: tall + 8 } });
// The height the first line stands at, the same in every look: a little above the middle of the room over the tray
// (in a low window only as low as the room allows)
export const lineTop = () => Math.max(Math.min(165, innerHeight - tall - 48), Math.round((innerHeight - tall) * .36));

// looks: [[id, name, picture]…]; now(): the look on the page; typing(): how typing is set; show(): draws the page as it is
// stored; empty(): nothing written today; level(): today's words to lineTop(); focus(): the cursor into today's card; say(text): in the footer
export function firstStart({ looks, now, typing, show, level, setPref, empty, focus, say }) {
  const tray = document.createElement("section"), on = () => typing().on || localStorage.getItem(MOTION_KEY) === "on";
  tray.id = "first"; tray.setAttribute("aria-label", "Choose a look");
  // (the same pictures are in Settings: their gradients need names of their own here)
  const own = (svg) => svg.replace(/\bid="([^"]+)"/g, 'id="$1-first"').replace(/url\(#([^)]+)\)/g, "url(#$1-first)");
  tray.innerHTML = `<p class="f-ask" role="status"><b>Pick a look.</b> Write a line to try it.</p><p class="f-why" id="f-why"></p>
    <div class="f-looks" role="radiogroup" aria-label="Look">${looks.map(([v, name, pic]) => `<button type="button" role="radio" data-look="${v}"><span class="pv" aria-hidden="true">${own(pic)}</span><span>${name}</span></button>`).join("")}</div>
    <div class="f-side"><div class="seg" role="radiogroup" aria-label="Motion and sound" aria-describedby="f-why"><button type="button" role="radio" data-alive="0">Still</button><button type="button" role="radio" data-alive="1">Alive</button></div>
    <button type="button" class="btn go f-keep"></button></div>`;
  const all = (s) => [...tray.querySelectorAll(s)], chosen = (kind) => tray.querySelector(`[data-${kind}][aria-checked="true"]`);

  // the tray says what is stored, whoever chose it: here, in Settings or in another window
  function dress() {
    const look = now(), alive = on();
    for (const b of all("[data-look], [data-alive]")) {
      const is = b.dataset.look ? b.dataset.look === look : (b.dataset.alive === "1") === alive;
      b.setAttribute("aria-checked", String(is)); b.tabIndex = is ? 0 : -1;
    }
    for (const s of all(".pv svg")) for (const k of ["tone", "glow", "night", "dusk", "dye"]) s.dataset[k] = root[k];
    tray.querySelector("#f-why").textContent = !alive ? "No motion, no sound" : calm.matches ? "Soft keys" : "Gentle motion, soft keys";
    tray.querySelector(".f-keep").textContent = `Keep ${looks.find(([v]) => v === look)[1]}`;
  }
  function enliven(yes) {
    const { vol, kits } = typing();
    setPref(MOTION_KEY, yes && !calm.matches ? "on" : "off");
    setPref("diary.typing", JSON.stringify({ on: yes, vol, kits }));
  }
  const choose = (yes) => { if (yes !== on()) { enliven(yes); show(); } };
  // The new look comes over the page like light over a wall, from the side it was asked for on. The words stay where they are.
  let last;
  function wear(look) {
    const ids = looks.map(([v]) => v), was = ids.indexOf(now()), to = ids.indexOf(look);
    if (to === was) return;
    const go = () => { setPref("diary.style", look); show(); level(); };
    if (calm.matches || !document.startViewTransition) return go();
    root.sweep = to > was ? "on" : "back";
    const t = last = document.startViewTransition(go);
    t.ready.catch(() => {});       // (one asked for while the last is starting takes its place)
    t.finished.catch(() => {}).then(() => { if (last === t) delete root.sweep; });
  }
  // With nothing written yet the arrows go through the looks from the page too, and Tab goes to the tray; F6 does at any time
  function keys(e) {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || document.querySelector("dialog[open]")) return;
    const { target: at, key } = e, inTray = tray.contains(at), by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[key];
    const onPage = at === document.body || !!at.closest?.(".day.today .cm-content"), free = onPage && empty();
    const next = () => { const ids = looks.map(([v]) => v); return ids[(ids.indexOf(now()) + by + ids.length) % ids.length]; };
    const take = () => { e.preventDefault(); e.stopPropagation(); };
    if (inTray && by && at.dataset.alive) { take(); choose(!on()); chosen("alive").focus(); }
    else if (inTray && by && at.dataset.look) { take(); const to = next(); tray.querySelector(`[data-look="${to}"]`).focus(); wear(to); }
    else if (inTray && (key === "Escape" || key === "F6")) { take(); focus(); }
    else if (free && (key === "ArrowLeft" || key === "ArrowRight")) { take(); wear(next()); }
    else if (onPage && (key === "F6" || (free && key === "Tab"))) { take(); chosen("look").focus(); }
  }
  const measure = () => { tall = tray.offsetHeight + LOW; document.documentElement.style.setProperty("--first", `${tall}px`); };
  const seen = new ResizeObserver(measure), sized = () => { measure(); level("size"); };
  // The footer is out of sight, so what it has to say stands in the tray: words that could not be saved, and passing messages
  const ask = tray.querySelector(".f-ask"), asks = ask.innerHTML, foot = ["#status", "#toast"].map((s) => document.querySelector(s));
  const told = new MutationObserver(() => {
    const [status, toast] = foot, words = toast.classList.contains("now") ? toast.textContent : /not saved/.test(status.textContent) ? status.textContent : "";
    if (words ? ask.textContent !== words : ask.innerHTML !== asks) { if (words) ask.textContent = words; else ask.innerHTML = asks; }
  });
  for (const el of foot) told.observe(el, { childList: true, characterData: true, subtree: true, attributeFilter: ["class"] });
  const elsewhere = (e) => { if (e.key === BEGUN && e.newValue === "yes") leave(); };
  function leave() {
    removeEventListener("keydown", keys, true); removeEventListener("resize", sized); removeEventListener("storage", elsewhere); seen.disconnect(); told.disconnect();
    tall = 0; tray.inert = true; tray.classList.remove("up"); delete root.first; delete root.new;
    setTimeout(() => { tray.remove(); document.documentElement.style.removeProperty("--first"); }, calm.matches ? 0 : 500);
  }
  addEventListener("keydown", keys, true); addEventListener("resize", sized); addEventListener("storage", elsewhere);
  tray.onmousedown = (e) => e.preventDefault();        // the cursor stays in the card
  for (const b of all("[data-look]")) b.onclick = () => wear(b.dataset.look);
  for (const b of all("[data-alive]")) b.onclick = () => choose(b.dataset.alive === "1");
  tray.querySelector(".f-keep").onclick = () => { setPref(BEGUN, "yes"); leave(); focus(); say("You can change all of this in Settings."); };

  // Alive to begin with, unless the system asks for no motion. Nothing is heard before a key or a click.
  if (localStorage.getItem(MOTION_KEY) === null) { enliven(!calm.matches); show(); }
  document.body.append(tray); root.first = "";
  dress(); measure(); seen.observe(tray);
  return { dress, up: () => { if (!tray.inert) tray.classList.add("up"); } };
}
