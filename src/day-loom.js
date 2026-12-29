// loom: one throw of the shuttle. The day's thread runs through the cloth, a little thicker where it is just being laid; at the figure it goes in, and the figure opens
// from the thread outwards, row by row; then it runs on. The shuttle goes there and back, as it does: to a later day from the left edge, to an earlier one from the right.
const MID = `${1300 / 27}%`;                                                         // the figure is 27 threads high (loom.js, SIZE): 13, the thread's own, 13
const SHUT = `inset(${MID} 0)`, OPEN = "inset(0 0)", IN = "cubic-bezier(.35,.1,.7,1)", OUT = "cubic-bezier(.3,.3,.45,1)", ROWS = "steps(13, jump-none)", YARN = 110;

// (the heading is the box its passing elements are placed in: loom.css gives it a position)
export default ({ h, dir, seen, fresh, put, run }) => {
  if (!seen(h)) return; const fig = [...h.querySelectorAll(".lm-fig")].find((n) => n.offsetWidth), later = dir > 0, into = getComputedStyle(h, "::before"), on = getComputedStyle(h, "::after"), edge = parseFloat(into.width);
  // the thread that runs on from the date is the heading's ::after: it reaches to the end of the heading's first line
  const L = { width: parseFloat(on.width), top: parseFloat(getComputedStyle(h).paddingTop) + parseFloat(on.marginTop) }; L.left = h.clientWidth - parseFloat(getComputedStyle(h).paddingRight) - L.width;
  if (!(edge > 0) || !(L.width > 0)) return;
  const middle = (s, top) => top + parseFloat(s.height) / 2;
  // the thread itself: drawn in if the date was out of sight, or only gone over once more (a thread that has been seen is never taken out)
  const lay = (from, to, x, width, name, pseudo) => {
    const w = put(h, "way " + name), y = put(w, "yarn"); w.style.cssText = `left:${x}px;width:${width}px;top:${name === "on" ? middle(on, L.top) : middle(into, parseFloat(into.top))}px`; const a = -YARN, b = width, way = later ? [a, b] : [b, a];
    const ease = from < 200 ? IN : OUT; run(y, way.map((v) => ({ transform: `translateX(${v.toFixed(1)}px)` })), from, to, ease);
    if (fresh) run(h, [{ clipPath: later ? "inset(-1px 100% -1px 0)" : "inset(-1px 0 -1px 100%)" }, { clipPath: "inset(-1px 0 -1px 0)" }], from, to, ease, pseudo);
  };
  const first = [80, 310], then = [350, 640], [a, b] = later ? [first, then] : [then, first];
  lay(...a, -edge, edge, "in", "::before"); lay(...b, L.left, L.width, "on", "::after");
  if (fig) run(fig, fresh ? [{ clipPath: SHUT }, { clipPath: SHUT, offset: .44, easing: ROWS }, { clipPath: OPEN }] : [{ clipPath: OPEN, easing: ROWS }, { clipPath: SHUT, offset: .32 }, { clipPath: SHUT, offset: .44, easing: ROWS }, { clipPath: OPEN }], 0, 620, "linear");
};
