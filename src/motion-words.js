// Gentle motion: where words stand in the window right now. Nothing that moves may pass behind or in front of them.
const THINGS = "#days h2, #days .entry-time, #days .cm-line, #days .cw-photo, #days .cm-tbl, #days .whisper, .rail .date";
// (a heading counts with the thin line that runs on from it)
// every box with something in it between two heights: [left, top, right, bottom]
export function words(top, bottom) {
  const out = [];
  for (const n of document.querySelectorAll(THINGS)) {
    const b = n.getBoundingClientRect(); if (b.bottom < top || b.top > bottom || +n.style.opacity === 0 && n.style.opacity) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    for (const q of n.matches(".cm-line, .entry-time") ? r.getClientRects() : [b]) if (q.width > 1 && q.bottom > top && q.top < bottom) out.push([q.left, q.top, q.right, q.bottom]);
  }
  return out;
}
