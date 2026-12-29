// Gentle motion: where words stand in the window right now. Nothing that moves may pass behind or in front of them.
const IN_DAY = "h2, .entry-time, .cm-line, .cw-photo, .cm-tbl, .whisper";
// (a heading counts with the thin line that runs on from it)
// the parts of the page (its days, mostly) that reach between two heights, give or take a little: a day far above or
// below the window is measured once, as one box, and not looked into. Days stay on the page once loaded: a reader who
// has gone back a year has hundreds of them, of which a few can be seen. What is not shown at all (the days while a tag
// page stands in their place) has no box and is not near: nothing in it is looked at
export function near(top, bottom) {
  return [...document.querySelectorAll("#days > *")].filter((n) => { const b = n.getBoundingClientRect(); return b.width || b.height ? b.bottom >= top - 100 && b.top <= bottom + 100 : n.getClientRects().length > 0; });
}
// every box with something in it between two heights: [left, top, right, bottom]
export function words(top, bottom) {
  const out = [];
  const look = (n) => {
    const b = n.getBoundingClientRect(); if (b.bottom < top || b.top > bottom || +n.style.opacity === 0 && n.style.opacity) return;
    const r = document.createRange(); r.selectNodeContents(n);
    for (const q of n.matches(".cm-line, .entry-time") ? r.getClientRects() : [b]) if (q.width > 1 && q.bottom > top && q.top < bottom) out.push([q.left, q.top, q.right, q.bottom]);
  };
  for (const d of near(top, bottom)) { if (d.matches(IN_DAY)) look(d); for (const n of d.querySelectorAll(IN_DAY)) look(n); }
  if (document.querySelector(".rail")?.getClientRects().length) for (const n of document.querySelectorAll(".rail .date")) look(n);
  return out;
}
