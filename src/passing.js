// How far the page has gone by, for what lies far behind it (the Almanac's sky, still or in motion). The words may go in
// steps (a line is taken away, a key moves the page on by a line); what is far away never does: it sets off softly, comes
// after them and settles, whether or not the cursor glides (Settings → Keys).
// The way is measured on a day in sight, not on the page's own height or scroll: older days put in above, or an entry
// growing under its date, move nothing one can see, and so nothing here.
const SOFT = 55;                 // ms: each of the two eases one after the other, so it neither starts nor stops in a step
const FAR = 700, REST = .05;     // px: it is never further behind than this, and closer than this it has arrived
const seen = new Set();
let goal = 0, mid = 0, now = 0, day = null, top = 0, frame = 0, last = 0;

const inSight = (r) => r.bottom > 0 && r.top < innerHeight;
function above(n) {
  let list = n.closest(".entries"), all = [...list.querySelectorAll(".day")], i = all.indexOf(n);
  while (i < 1) { list = list.previousElementSibling; if (!list) return null; all = list.querySelectorAll(".day"); i = all.length; }
  return all[i - 1];
}
function look() {
  let r = day?.isConnected && day.getClientRects().length ? day.getBoundingClientRect() : null;      // (none: a tag's page lies over the days)
  if (r) { goal += top - r.top; top = r.top; }
  if (r && inSight(r)) {
    // (always the topmost in sight: what is written in a day pushes the ones under it)
    for (let n = above(day); n && inSight(r = n.getBoundingClientRect()); n = above(n)) { day = n; top = r.top; }
    return;
  }
  day = null;
  for (const n of document.querySelectorAll("#days .day")) { r = n.getBoundingClientRect(); if (inSight(r)) { day = n; top = r.top; return; } }
}
function step(t) {
  look();
  const part = 1 - Math.exp(-Math.min(50, Math.max(1, t - last)) / SOFT); last = t;
  if (Math.abs(goal - now) > FAR) { const on = goal - Math.sign(goal - now) * FAR - now; now += on; mid += on; }
  mid += (goal - mid) * part; now += (mid - now) * part;
  const there = Math.abs(goal - mid) < REST && Math.abs(goal - now) < REST;
  if (there) mid = now = goal;
  frame = there ? 0 : requestAnimationFrame(step);
  for (const f of seen) f(now);
}
const stir = () => { if (!frame) { last = performance.now(); frame = requestAnimationFrame(step); } };
const grows = new ResizeObserver(stir);

export const passed = () => now;
// at once: where the page stands now is where everything stands (a window of another size, a page just opened)
export function settle() { look(); mid = now = goal; cancelAnimationFrame(frame); frame = 0; }
// f(px) with every frame in which it goes on; returns what ends that
export function watchPassing(f) {
  if (!seen.size) { addEventListener("scroll", stir, { passive: true }); grows.observe(document.getElementById("days")); settle(); }
  seen.add(f);
  return () => {
    if (!seen.delete(f) || seen.size) return;
    removeEventListener("scroll", stir); grows.disconnect(); cancelAnimationFrame(frame); frame = 0; day = null;
  };
}
