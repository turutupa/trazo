// almanac: the line beside the date is ruled once more, as in an old almanac: a small star of ink runs along it and leaves the stroke behind it, and the stroke dries.
// To a later day it runs away from the date, to an earlier one back towards it. The line itself always stands.
// the almanac's own four-pointed star (src/almanac.js draws its plate's with the same path)
const f1 = (x) => x.toFixed(1), STAR = (x, y, r) => `<path d="M${f1(x)} ${f1(y - r)}Q${f1(x + r * .12)} ${f1(y - r * .12)} ${f1(x + r)} ${f1(y)}Q${f1(x + r * .12)} ${f1(y + r * .12)} ${f1(x)} ${f1(y + r)}Q${f1(x - r * .12)} ${f1(y + r * .12)} ${f1(x - r)} ${f1(y)}Q${f1(x - r * .12)} ${f1(y - r * .12)} ${f1(x)} ${f1(y - r)}Z"/>`;
const RULE = [30, 400], DRY = [420, 640], S = 11;   // ms: it is ruled, it dries; px: the star

export default ({ h, dir, seen, put, run, box }) => {
  // (d: the date, whose middle is the line's, as the heading's own labels may stand in a line of their own under it)
  if (!seen(h)) return; const line = getComputedStyle(h, "::after"), w = parseFloat(line.width), base = box(h), d = (h.querySelector("time") || h).getBoundingClientRect(), before = [...h.children].filter((n) => !n.matches(".ph, .label:not(.at, .now)") && (n.offsetWidth || n.clientWidth || n.getBoundingClientRect().width)); if (!(w > 40) || !before.length) return;
  const gap = parseFloat(getComputedStyle(h).columnGap) || 0, left = Math.max(...before.map((n) => n.getBoundingClientRect().right)) + gap - base.left, mid = d.top + d.height / 2 - base.top, long = w * .8, later = dir > 0;   // (its last fifth is hardly there: the line runs out)
  const ink = put(h, "ink"), star = put(h, "star"), shut = later ? "inset(0 100% 0 0)" : "inset(0 0 0 100%)", at = (v) => `translateX(${v.toFixed(1)}px)`, ways = later ? [0, long] : [long, 14];   // (never right beside the last letter, where it would look like a mark on it)
  ink.style.cssText = `left:${left}px;top:${mid - .75}px;width:${long}px`; star.style.cssText = `left:${left - S / 2}px;top:${mid - S / 2}px;width:${S}px;height:${S}px`; star.innerHTML = `<svg viewBox="-5 -5 10 10" width="${S}" height="${S}">${STAR(0, 0, 4.8)}</svg>`;
  const EASE = "cubic-bezier(.35,.1,.3,1)";
  run(ink, [{ clipPath: shut }, { clipPath: "inset(0 0 0 0)" }], ...RULE, EASE); run(ink, [{ opacity: 1 }, { opacity: 0 }], ...DRY, "ease-in");
  run(star, ways.map((v) => ({ transform: at(v) })), ...RULE, EASE); run(star.firstChild, [{ opacity: 0 }, { opacity: 1, offset: .14 }, { opacity: 1, offset: .72 }, { opacity: 0 }], RULE[0], RULE[1] + 60, "linear");
};
