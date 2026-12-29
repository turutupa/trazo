// modern: a short stroke runs along under the date and is gone: from left to right on the way to a later day, from right to left to an earlier one.
// It is never as long as the date: a whole line under it would say "link".
const SPAN = [40, 540], LONG = 44, LOW = 4;   // ms; px: the stroke, and how far under the letters

export default ({ h, dir, seen, put, run, box }) => {
  const d = h.querySelector("time"); if (!d || !seen(d)) return; const q = document.createRange(); q.selectNodeContents(d); const t = q.getBoundingClientRect(), r = t.width ? t : d.getBoundingClientRect(), base = box(h), n = put(h, "under"), w = r.width, long = Math.min(LONG, w * .4);
  n.style.cssText = `left:${r.left - base.left}px;top:${r.bottom - base.top + LOW}px;width:${w}px`;
  // [cut away behind it, before it]: it grows out of one end and runs into the other
  const at = ([a, b]) => ({ clipPath: dir > 0 ? `inset(0 ${b}px 0 ${a}px)` : `inset(0 ${a}px 0 ${b}px)` }), side = long / (w + long);
  run(n, [{ ...at([0, w]) }, { ...at([0, w - long]), offset: side }, { ...at([w - long, 0]), offset: 1 - side }, { ...at([w, 0]) }], ...SPAN, "cubic-bezier(.4,.1,.4,1)");
};
