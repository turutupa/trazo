// The Terminal's sounds (Settings → Look): three keyboards, a jump to another day, the set switching on, and its fan;
// and the Almanac's: a pen on paper.
// Nothing is recorded: every sound is drawn from noise and tones into a short buffer once, and then only played, so a
// key costs one buffer source.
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
// a few relays falling into place, and the tube warming up
const RELAY = [.5, 4, (c) => { let t = 0; const n = 4 + Math.floor(r(0, 3)); for (let i = 0; i < n; i++) { TONE(c, { t, f: r(95, 135), f2: 70, g: .22, d: .012, type: "triangle" }); HIT(c, { t, f: r(700, 1000), q: 3, g: .2, d: .006 }); t += r(.022, .042); } }];
const POWER = [2.2, 1, (c) => { TONE(c, { f: 62, f2: 48, g: .5, d: .22 }); HIT(c, { f: 300, q: .6, g: .25, d: .05, type: "lowpass" }); TONE(c, { t: .05, f: 120, g: .07, d: .4, a: .05, type: "sawtooth" }); TONE(c, { t: .85, f: 988, g: .05, d: .06, a: .002, type: "square" }); }];
// a sheet of paper: a broad hiss that swells and falls, with a few crisp flecks in it
const PAPER = (c, { d, g, lo, hi, flecks }) => {
  HIT(c, { f: lo, f2: hi, q: .7, g, d: d * .32, a: d * .38, wob: .55 });
  for (let i = 0; i < flecks; i++) HIT(c, { t: r(.05, .9) * d, f: r(2200, 5200), q: 1.4, g: g * r(.25, .7), d: r(.004, .012) });
};
export const TERMINAL_KITS = [["clack", "Clack"], ["thock", "Thock"], ["blip", "Blip"]];
// name: [seconds, variants, draw]
const VOICES = {
  // Clack: a spring that buckles, sharp and metallic. Thock: a deep, padded key. Blip: the machine answers with a small, soft tone.
  clack: {
    key: [.18, 8, (c) => { const p = r(.95, 1.05); HIT(c, { f: 3600 * p, q: 2.2, g: .30, d: .003 }); HIT(c, { t: .007, f: 1500 * p, q: 1.6, g: .28, d: .007 }); TONE(c, { t: .007, f: 260 * p, f2: 170, g: .16, d: .014 }); TONE(c, { t: .006, f: 2450 * p, g: .03, d: .03 }); HIT(c, { t: r(.05, .075), f: 2900, q: 2, g: .08, d: .003 }); }],
    space: [.2, 4, (c) => { HIT(c, { f: 1100, q: 1.2, g: .28, d: .01 }); TONE(c, { t: .002, f: 170, f2: 110, g: .3, d: .022 }); HIT(c, { t: .07, f: 1800, q: 2, g: .07, d: .004 }); }],
    enter: [.24, 3, (c) => { HIT(c, { f: 1500, q: 1.2, g: .34, d: .009 }); TONE(c, { t: .004, f: 140, f2: 85, g: .4, d: .03 }); HIT(c, { t: .085, f: 1900, q: 2, g: .1, d: .005 }); }],
    back: [.18, 4, (c) => { HIT(c, { f: 2700, q: 2, g: .26, d: .004 }); TONE(c, { t: .005, f: 210, f2: 150, g: .15, d: .014 }); }],
    turn: RELAY, open: POWER,
  },
  thock: {
    key: [.2, 8, (c) => { const p = r(.93, 1.07); HIT(c, { f: 620 * p, q: .9, g: .42, d: .007, a: .0015, type: "lowpass" }); TONE(c, { f: 205 * p, f2: 128 * p, g: .34, d: .020, a: .0015 }); TONE(c, { t: .001, f: 410 * p, g: .05, d: .012 }); HIT(c, { t: r(.06, .08), f: 900, q: .8, g: .07, d: .005, type: "lowpass" }); }],
    space: [.24, 4, (c) => { HIT(c, { f: 420, q: .8, g: .42, d: .011, a: .002, type: "lowpass" }); TONE(c, { f: 142, f2: 92, g: .42, d: .030, a: .002 }); HIT(c, { t: .085, f: 700, q: .8, g: .07, d: .006, type: "lowpass" }); }],
    enter: [.28, 3, (c) => { HIT(c, { f: 520, q: .8, g: .46, d: .012, a: .0015, type: "lowpass" }); TONE(c, { f: 128, f2: 78, g: .5, d: .036, a: .002 }); HIT(c, { t: .1, f: 800, q: .8, g: .09, d: .007, type: "lowpass" }); }],
    back: [.18, 4, (c) => { HIT(c, { f: 760, q: .9, g: .32, d: .006, a: .0015, type: "lowpass" }); TONE(c, { f: 235, f2: 165, g: .22, d: .015, a: .0015 }); }],
    turn: [.5, 4, (c) => { for (let i = 0, t = 0; i < 3; i++, t += r(.05, .066)) { TONE(c, { t, f: r(120, 150), f2: 82, g: .30, d: .020, a: .002 }); HIT(c, { t, f: 500, q: .8, g: .2, d: .009, type: "lowpass" }); } }], open: POWER,
  },
  // Blip's notes are few and related, so fast writing sounds like murmur and never like a tune
  blip: {
    key: [.14, 8, (c) => { const f = [523, 587, 659, 587, 523, 494][Math.floor(r(0, 6))] * r(.995, 1.005); TONE(c, { f, g: .13, d: .013, a: .003, type: "triangle" }); TONE(c, { f: f * 2, g: .018, d: .008, a: .003 }); HIT(c, { f: 1300, q: 1, g: .05, d: .003 }); }],
    space: [.14, 4, (c) => { TONE(c, { f: 392 * r(.995, 1.005), g: .11, d: .013, a: .003, type: "triangle" }); HIT(c, { f: 900, q: 1, g: .05, d: .004 }); }],
    enter: [.34, 3, (c) => { TONE(c, { f: 523, g: .13, d: .020, a: .003, type: "triangle" }); TONE(c, { t: .07, f: 784, g: .12, d: .034, a: .003, type: "triangle" }); }],
    back: [.16, 4, (c) => TONE(c, { f: 440, f2: 330, g: .12, d: .020, a: .003, type: "triangle" })],
    turn: [.5, 4, (c) => { const up = [392, 494, 587, 784], n = 3 + Math.floor(r(0, 2)); for (let i = 0; i < n; i++) TONE(c, { t: i * .045, f: up[i], g: .10, d: .016, a: .003, type: "triangle" }); }], open: POWER,
  },
  // The Almanac's: a pen on paper, a leaf turned over, a match (the pen makes no sound between words)
  candle: {
    key: [.2, 8, (c) => { const d = r(.018, .03); HIT(c, { f: r(2600, 3600), f2: r(3400, 4800), q: 1.1, g: .20, d, a: .008, wob: .8 }); if (Math.random() < .4) HIT(c, { t: d * 1.6, f: r(3800, 5200), q: 2, g: .08, d: .008, a: .004 }); }],
    enter: [.5, 3, (c) => { TONE(c, { f: r(1900, 2150), g: .05, d: .03 }); TONE(c, { t: .012, f: 3300, g: .025, d: .02 }); HIT(c, { t: .09, f: 700, q: .8, g: .06, d: .03, type: "lowpass" }); }],
    back: [.3, 4, (c) => HIT(c, { f: r(1500, 1900), f2: 2600, q: .9, g: .13, d: .045, a: .02, wob: .8 })],
    turn: [.9, 3, (c) => { PAPER(c, { d: .42, g: .26, lo: 900, hi: 2300, flecks: 7 }); TONE(c, { t: .33, f: 120, f2: 70, g: .10, d: .035 }); }],
    open: [1.8, 1, (c) => { HIT(c, { f: 3200, f2: 1500, q: .6, g: .3, d: .09, a: .02, wob: .4 }); HIT(c, { t: .2, f: 500, f2: 260, q: .5, g: .22, d: .28, a: .08, type: "lowpass", wob: .5 }); }],
  },
};
const TRIM = { clack: .5, thock: .4, blip: .7, candle: .55 };      // so that changing the keyboard never changes how loud it is
// the fan: a 4 s loop, 40 dB under a key
const FAN = (c) => { const n = c.sampleRate * 4, b = c.createBuffer(1, n, c.sampleRate), x = b.getChannelData(0); for (let i = 0; i < n; i++) x[i] = Math.random() * 2 - 1; const s = c.createBufferSource(), k = c.createBiquadFilter(), e = c.createGain(); s.buffer = b; k.type = "lowpass"; k.frequency.value = 340; e.gain.value = .05; s.connect(k).connect(e).connect(c.destination); s.start(); };
const RATE = 48000;
const render = (sec, draw) => { const c = new OfflineAudioContext(1, Math.ceil(sec * RATE), RATE); draw(c); return c.startRendering(); };

const state = { on: false, vol: .5, kit: "clack", room: false };
const bank = {}, last = {};
let ctx = null, out, fan = null, hum = null, live = 0, keyAt = 0, awake = false;
function load(kit) {
  return (bank[kit] ||= Promise.all(Object.entries(VOICES[kit]).map(async ([name, [sec, n, draw]]) =>
    [name, await Promise.all(Array.from({ length: n }, () => render(sec, draw)))])).then((all) => (bank[kit].ready = Object.fromEntries(all))));
}
// A browser lets a page make sound only once a key was pressed or something clicked: the sound output is opened then,
// with the keys already drawn, so with sound on from last time it is that first key that is heard. (Esc and the keys
// that only change others don't count for the browser.)
const FIRST = ["keydown", "pointerdown"];
const wake = () => {
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  for (const t of FIRST) removeEventListener(t, wake, true);
  awake = true; tune();
};
for (const t of FIRST) addEventListener(t, wake, true);
document.addEventListener("visibilitychange", () => tune());
function tune() {
  const on = state.on && !document.hidden;
  if (state.on) load(state.kit);
  if (!awake || (!on && !ctx)) return;
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: "interactive", sampleRate: RATE }); out = ctx.createGain();
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -9; lim.ratio.value = 8; lim.attack.value = .002; lim.release.value = .08;
    out.connect(lim).connect(ctx.destination);
  }
  clearTimeout(tune.rest);
  if (on) ctx.resume(); else tune.rest = setTimeout(() => ctx.suspend(), 1600);      // silent: the sound output sleeps too
  out.gain.setTargetAtTime(on ? state.vol * state.vol * 1.6 : 0, ctx.currentTime, .02);
  const want = on && state.room;
  if (want && !hum) {
    const h = hum = { g: ctx.createGain() };
    h.g.gain.value = 0; h.g.gain.setTargetAtTime(.5, ctx.currentTime, .6);
    (fan ||= render(4, FAN)).then((b) => {
      if (hum !== h) return;
      h.s = ctx.createBufferSource(); h.s.buffer = b; h.s.loop = true; h.s.connect(h.g).connect(out); h.s.start();
    });
  } else if (!want && hum) {
    const h = hum; hum = null;
    h.g.gain.setTargetAtTime(0, ctx.currentTime, .25); setTimeout(() => h.s?.stop(), 1500);
  }
}
// { on, vol (0 to 1), kit (an id of TERMINAL_KITS), room (the fan) }, any of them; resolves once the keys can be played
export function setSound(p) {
  Object.assign(state, p);
  if (!VOICES[state.kit]) state.kit = "clack";
  tune();
  return state.on ? load(state.kit) : Promise.resolve();
}
// name: key space enter back turn open. soft: a held key's repeats
export function play(name, { soft = false, gain = 1 } = {}) {
  const kit = state.kit, all = bank[kit]?.ready?.[name];
  if (!state.on || !ctx || !all) return;
  const now = performance.now(), typed = name === "key" || name === "space" || name === "back";
  if (typed) {
    const gap = now - keyAt;
    if (gap < (soft ? 80 : 24)) return;
    keyAt = now;
    if (gap < 90) gain *= .72 + .28 * gap / 90;        // a fast run sits under a single key
  }
  if (live > 10) return;
  const id = kit + name;
  let i = Math.floor(Math.random() * all.length);
  if (all.length > 1 && i === last[id]) i = (i + 1) % all.length;
  last[id] = i;
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = all[i]; s.playbackRate.value = typed ? r(.96, 1.04) : r(.985, 1.015);
  g.gain.value = TRIM[kit] * gain * (soft ? .4 : 1) * r(.8, 1.12);
  s.connect(g).connect(out); live++; s.onended = () => live--; s.start();
}
