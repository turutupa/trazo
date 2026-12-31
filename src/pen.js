// Drawn sounds: a pen on paper, a leaf turned over, a match (the pen makes no sound between words).
// Nothing is recorded here: every sound is drawn from noise and tones into a short buffer once, and then only played.
const HIT = (c, o) => {                                   // a burst of noise through a filter
  const { t = 0, f = 2000, f2, q = 1, g = .3, d = .04, a = .0008, type = "bandpass", wob = 0 } = o, n = Math.ceil(c.sampleRate * (a + d * 5 + .02));
  const b = c.createBuffer(1, n, c.sampleRate), x = b.getChannelData(0);
  let w = 0; for (let i = 0; i < n; i++) { w += (Math.random() - w) * .02; x[i] = (Math.random() * 2 - 1) * (wob ? 1 - wob + wob * 2 * w : 1); }
  const s = c.createBufferSource(), k = c.createBiquadFilter(), e = c.createGain();
  s.buffer = b; k.type = type; k.Q.value = q; k.frequency.setValueAtTime(f, t); if (f2) k.frequency.exponentialRampToValueAtTime(f2, t + d * 2);
  e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + a); e.gain.setTargetAtTime(0, t + a, d);
  s.connect(k).connect(e).connect(c.destination); s.start(t);
};
const TONE = (c, { t = 0, f = 200, f2, g = .2, d = .05, a = .001, type = "sine" }) => {
  const s = c.createOscillator(), e = c.createGain(); s.type = type; s.frequency.setValueAtTime(f, t); if (f2) s.frequency.exponentialRampToValueAtTime(f2, t + d);
  e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + a); e.gain.setTargetAtTime(0, t + a, d); s.connect(e).connect(c.destination); s.start(t); s.stop(t + a + d * 7);
};
const r = (a, b) => a + Math.random() * (b - a);
// a sheet of paper: a broad hiss that swells and falls, with a few crisp flecks in it
const PAPER = (c, { d, g, lo, hi, flecks }) => {
  HIT(c, { f: lo, f2: hi, q: .7, g, d: d * .32, a: d * .38, wob: .55 });
  for (let i = 0; i < flecks; i++) HIT(c, { t: r(.05, .9) * d, f: r(2200, 5200), q: 1.4, g: g * r(.25, .7), d: r(.004, .012) });
};
// name: [seconds, variants, draw]
const VOICES = {
  key: [.2, 8, (c) => { const d = r(.018, .03); HIT(c, { f: r(2600, 3600), f2: r(3400, 4800), q: 1.1, g: .20, d, a: .008, wob: .8 }); if (Math.random() < .4) HIT(c, { t: d * 1.6, f: r(3800, 5200), q: 2, g: .08, d: .008, a: .004 }); }],
  enter: [.5, 3, (c) => { TONE(c, { f: r(1900, 2150), g: .05, d: .03 }); TONE(c, { t: .012, f: 3300, g: .025, d: .02 }); HIT(c, { t: .09, f: 700, q: .8, g: .06, d: .03, type: "lowpass" }); }],
  back: [.3, 4, (c) => HIT(c, { f: r(1500, 1900), f2: 2600, q: .9, g: .13, d: .045, a: .02, wob: .8 })],
  turn: [.9, 3, (c) => { PAPER(c, { d: .42, g: .26, lo: 900, hi: 2300, flecks: 7 }); TONE(c, { t: .33, f: 120, f2: 70, g: .10, d: .035 }); }],
  open: [1.8, 1, (c) => { HIT(c, { f: 3200, f2: 1500, q: .6, g: .3, d: .09, a: .02, wob: .4 }); HIT(c, { t: .2, f: 500, f2: 260, q: .5, g: .22, d: .28, a: .08, type: "lowpass", wob: .5 }); }],
};
const TRIM = .55, NIB = 2, RATE = 48000, last = {};
const render = (sec, draw) => { const c = new OfflineAudioContext(1, Math.ceil(sec * RATE), RATE); draw(c); return c.startRendering(); };
let drawn = null, sheets = null, live = 0, keyAt = 0;
export const drawPen = () => (drawn ||= Promise.all(Object.entries(VOICES).map(async ([name, [sec, n, draw]]) =>
  [name, await Promise.all(Array.from({ length: n }, () => render(sec, draw)))])).then((all) => (sheets = Object.fromEntries(all))));
// where the pen is heard: through a gentle limiter of its own
export function penWire(c) {
  const g = c.createGain(), lim = c.createDynamicsCompressor();
  lim.threshold.value = -9; lim.ratio.value = 8; lim.attack.value = .002; lim.release.value = .08;
  g.connect(lim).connect(c.destination);
  return g;
}
// name: key enter back turn open. soft: a held key's repeats. (NIB: the pen is as loud as the keyboards, the leaf stays soft)
export function playPen(c, out, name, { soft = false, gain = 1 } = {}) {
  const all = sheets?.[name];
  if (!all) return;
  const now = performance.now(), typed = name === "key" || name === "back";
  if (typed) {
    const gap = now - keyAt;
    if (gap < (soft ? 80 : 24)) return;
    keyAt = now;
    if (gap < 90) gain *= .72 + .28 * gap / 90;        // a fast run sits under a single key
  }
  if (live > 10) return;
  let i = Math.floor(Math.random() * all.length);
  if (all.length > 1 && i === last[name]) i = (i + 1) % all.length;
  last[name] = i;
  const s = c.createBufferSource(), g = c.createGain();
  s.buffer = all[i]; s.playbackRate.value = typed ? r(.96, 1.04) : r(.985, 1.015);
  g.gain.value = TRIM * (typed || name === "enter" ? NIB : 1) * gain * (soft ? .4 : 1) * r(.8, 1.12);
  s.connect(g).connect(out); live++; s.onended = () => live--; s.start();
}
