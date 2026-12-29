// terminal: the bar of light that marks the chosen line on such a screen passes over the date, letter by letter: to the right on the way to a later day, to the left on
// the way to an earlier one. A letter is either under it, dark on light, or not: there is never half a letter, nor a faded one.
const GO = [60, 240], OFF = [270, 560], AIR = 9;   // ms: it comes on, it goes; px on either side of the date

export default ({ h, dir, seen, put, run, box }) => {
  const d = h.querySelector("time"); if (!d || !seen(d)) return;
  // the date as it is shown: its own text, or in a narrow card the short one its ::before draws
  const short = parseFloat(getComputedStyle(d).fontSize) === 0, look = getComputedStyle(d, short ? "::before" : null), text = short ? d.dataset.short : d.textContent;
  const r = d.getBoundingClientRect(), base = box(h), b = put(h, "bar"), w = r.width + 2 * AIR;
  b.textContent = text; b.style.cssText = `left:${r.left - base.left - AIR}px;top:${r.top - base.top}px;width:${w}px;height:${r.height}px;line-height:${r.height}px;padding:0 ${AIR}px`;
  for (const k of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "fontVariationSettings", "letterSpacing", "textTransform"]) b.style[k] = look[k];
  // where each letter begins, measured on the bar's own copy of them
  const t = b.firstChild, q = document.createRange(), cut = [0], o = b.getBoundingClientRect().left;
  for (let i = 1; i < t.length; i++) { q.setStart(t, i); q.setEnd(t, i + 1); const x = q.getBoundingClientRect().left - o; if (x - cut[cut.length - 1] > 2) cut.push(x); } cut.push(w);
  // one step per letter; a letter's step lasts as long as it is wide
  const way = dir > 0 ? cut : cut.map((x) => w - x).reverse(), side = (on, x) => { const p = `${(on ? w - x : x).toFixed(1)}px`; return dir > 0 === on ? `inset(0 ${p} 0 0)` : `inset(0 0 0 ${p})`; };
  const all = OFF[1] - GO[0], frames = [[0, side(true, 0)]]; for (const x of way) frames.push([(x / w * (GO[1] - GO[0])) / all, side(true, x)]); for (const x of way) frames.push([(OFF[0] - GO[0] + (x / w) ** .8 * (OFF[1] - OFF[0])) / all, side(false, x)]);
  run(b, frames.map(([offset, clipPath]) => ({ offset, clipPath, easing: "step-end" })), ...[GO[0], OFF[1]], "linear");
};
