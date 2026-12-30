// Terminal, gentle motion: what kind of old screen it is (Settings → Look, beside the Gentle motion switch; saved with the
// Terminal's other choices). The page's own letters keep their font, size and place; what is drawn here is light behind
// them, so they stay as easy to read as without it. The kinds:
//   soft:    the quiet tube, a flaw about once a minute (motion-terminal.js does all of it)
//   retro:   the rows of the glass, letters that glow a little, the light not quite steady
//   shelter: a set that has been left on for a very long time: twice a minute a swell of light rolls down it, there is static behind the words, now and then a line slips
//   monitor: the screen beside a hospital bed: a sweep goes over it from left to right, and in the bar below a heart beats
// Only transforms and opacities move, so the graphics chip does the work, and all of them on one beat: an animation left to
// the browser is looked at sixty times a second, and three of them with a step each of their own have the whole window
// drawn again for each. While the writer writes, and while another window is in use, all of it holds still; the rows and
// the glow stay. Nothing flashes: no change of the whole screen's light is larger than a few hundredths. How it looks,
// and when each thing is where, is in static/screens.css.
// (Each beat costs the same, about a third of a percent of one core for one a second, whatever moves in it. Shelter's is
// longer than a place of its static, to stay under four percent; Monitor's is two steps of the sweep, whose edge would hop
// if there were fewer, and costs about five.)
const BEAT = { retro: 133, shelter: 180, monitor: 12000 / 144 };        // ms
export const SCREENS = [["soft", "Soft"], ["retro", "Retro"], ["shelter", "Shelter"], ["monitor", "Monitor"]];
export const SCREEN_WHY = { soft: "A flaw at times", retro: "Rows and a glow", shelter: "On since 1957", monitor: "Heart and sweep" };
const REST = 4000;                                // ms without a key before it goes on, as in motion.js

// one small tile of static for each tone (white specks in the dark, black by day), drawn once
const tiles = {};
function noise(tone) {
  if (tiles[tone]) return tiles[tone];
  const c = document.createElement("canvas"), n = c.width = c.height = 180, g = c.getContext("2d"), D = g.createImageData(n, n), v = tone === "dark" ? 255 : 0;
  for (let y = 0; y < n; y++) for (let x = 0, l = 0, a = 0; x < n; x++) {
    if (l-- <= 0) { l = Math.random() * 3; a = Math.random() ** 3 * 255; }
    const i = (y * n + x) * 4; D.data[i] = D.data[i + 1] = D.data[i + 2] = v; D.data[i + 3] = a;
  }
  g.putImageData(D, 0, 0); return tiles[tone] = `url(${c.toDataURL()})`;
}
const beat = (x) => `L${x} 10L${x + 5} 8.500L${x + 9} 10L${x + 12} 11L${x + 15} 2L${x + 18} 17L${x + 21} 10L${x + 27} 7.500L${x + 33} 10`;
const HEART = `<svg viewBox="0 0 150 20" width="150" height="20"><path d="M0 10${beat(14)}${beat(64)}${beat(112)}L150 10"/></svg><u></u>`;
// what lies behind the letters, each kind's own light (retro has none); and the one thing over them, an unsteadiness of a
// hundredth or two. The rows are the glass's own (#tube in screens.css)
const LIGHT = { retro: "", shelter: "<i class=ns></i><i class=tw></i><i class=roll></i>", monitor: "<i class=gd></i><i class=sweep></i>" };
const GLASS = "<i class=fl></i>";
function layer(cls, html, kind, tone) {
  const n = document.createElement("div"); n.className = "mo-screen " + cls; n.setAttribute("aria-hidden", "true"); n.innerHTML = html;
  if (kind === "shelter") n.style.setProperty("--ns", noise(tone));
  return n;
}
const moving = (all) => all.flatMap((n) => n.getAnimations({ subtree: true })).filter((a) => a.animationName);

// the heart stands in the middle of the bar; where the words at the right reach that far it stands to the left of them (in
// steps of 24 px, so that a word more in the count does not move it), and where there is no room at all it is away.
// (The room begins a gap after "Notes": 4 px more keep it 20 px from that word. Where a whole step would bring it nearer than
// that but there is still room, it stands right there, as in a window of 760 px.)
function heartPlace(heart, bar) {
  const gap = document.getElementById("toast"), place = () => {
    const g = gap.getBoundingClientRect(), b = bar.getBoundingClientRect(), mid = b.x + b.width / 2, near = g.left + 4 + 75 - mid, far = g.right - 8 - 75 - mid;
    const off = Math.min(0, Math.max(near, Math.floor(far / 24) * 24));
    heart.hidden = off < near || off > far; heart.style.marginLeft = off - 75 + "px";
  }, seen = new ResizeObserver(place);
  seen.observe(gap); place(); return seen;
}

let shown = "";                                   // the kind that was on last: a new one is switched on as a tube is, one that is only drawn again is not
let phase = {};                                   // where each movement was when it was last taken away: drawn again (the window's size, its return), it goes on from there

// ctx: motion.js's, with screen (the kind chosen). null for the soft screen, which has nothing of its own
export function screen(ctx) {
  const kind = ctx.screen, root = document.documentElement;
  if (!(kind in LIGHT)) { shown = kind; phase = {}; return null; }
  const tube = document.getElementById("tube"), bar = document.getElementById("bar"), settings = document.getElementById("settings"), d = devicePixelRatio || 1;
  root.dataset.screen = kind; root.style.setProperty("--row", Math.max(1, Math.round(d)) / d + "px");      // (one row: whole pixels of the screen)
  const glass = layer("mo-glass", GLASS, kind, ctx.tone), all = [glass];
  tube.append(glass);
  // (first in the body: over the tube's glow, which is the body's ::before, and under everything else)
  if (LIGHT[kind]) { const n = layer("mo-light", LIGHT[kind], kind, ctx.tone); document.body.prepend(n); all.push(n); }
  let room = null;
  if (kind === "monitor") { const n = layer("mo-heart", HEART, kind, ctx.tone); bar.append(n); all.push(n); room = heartPlace(n, bar); }
  // the beat: each animation is held, and put on by whole beats (so a late timer makes no uneven step; they begin a
  // quarter in, away from the edges of the steps)
  const beat = BEAT[kind], beats = moving(all); let clock = 0, last = 0;
  for (const a of beats) { a.pause(); a.currentTime = shown === kind && phase[a.animationName] || beat / 4; }
  const tick = () => { const n = Math.round((performance.now() - last) / beat); if (n < 1) return; last += n * beat; for (const a of beats) a.currentTime += n * beat; };
  const run = (on) => { if (on === !!clock) return; clearInterval(clock); clock = 0; if (on) { last = performance.now(); clock = setInterval(tick, beat); } };
  let wake = null;                                // switched on: the picture opens from a line in the middle (not under the diary's own opening)
  if (shown !== kind && !document.getElementById("opening")) { wake = layer("mo-wake", "<i></i><i></i><u></u>", kind, ctx.tone); tube.append(wake); wake.lastChild.onanimationend = () => { wake?.remove(); wake = null; }; }
  shown = kind;

  // hush: he writes, and what would pass over the page goes softly; rest: another window is in use, or Settings lies over
  // the page, and everything stays exactly as it is, until it is over
  let writes = false, strikes = false, away = false, timer = 0;
  const show = () => { const rest = away || settings.open, hush = writes || strikes; run(!rest && !hush); for (const n of all) { n.classList.toggle("rest", rest); if (!rest || hush) n.classList.toggle("hush", hush); } };
  // (what is written outside the days, in Kept or under a photo, motion.js is not told of)
  const struck = () => { clearTimeout(timer); timer = setTimeout(() => { strikes = false; show(); }, REST); if (!strikes) { strikes = true; show(); } };
  document.addEventListener("input", struck, true); settings.addEventListener("toggle", show); show();
  return {
    quiet(on) { writes = on; show(); },
    rest(on) { away = on; show(); },
    stop() {
      document.removeEventListener("input", struck, true); settings.removeEventListener("toggle", show); clearTimeout(timer); run(false); room?.disconnect();
      phase = Object.fromEntries(beats.map((a) => [a.animationName, a.currentTime]));
      wake?.remove(); wake = null; for (const n of all) n.remove();
      delete root.dataset.screen; root.style.removeProperty("--row");
      if (!ctx.on() || ctx.style !== "terminal") { shown = ""; phase = {}; }
    },
  };
}

// The same in the small picture in Settings: kind "" is none. It is drawn again only when it is another one.
// (Its glass lies under the casing, the drawing that is its own: the moon by the date is a drawing too.)
export function screenPicture(box, kind, tone, rest) {
  const key = kind in LIGHT && box.firstChild ? kind + tone : "", now = [...box.querySelectorAll(".mo-screen")];
  if ((now.length ? now[0].dataset.of : "") !== key) {
    for (const n of now) n.remove(); now.length = 0; delete box.dataset.screen;
    if (key) {
      now.push(layer("mo-glass", GLASS, kind, tone)); box.dataset.screen = kind; box.querySelector(":scope > svg").before(now[0]);
      if (LIGHT[kind]) { now.push(layer("mo-light", LIGHT[kind], kind, tone)); box.prepend(now[1]); }
      for (const n of now) n.dataset.of = key;
    }
  }
  for (const n of now) n.classList.toggle("rest", rest);
}
