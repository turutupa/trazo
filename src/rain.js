// What is heard of Loom's rain (Settings → Look → Gentle motion → Rain, Sound): off unless asked for, and only while the
// rain is on the page (src/motion-loom.js says so). All of it is recordings (who made them, and under which licence:
// static/sounds/CREDITS.md): the rain outside, as it is heard through a closed window; the patter on the pane, nearer; and
// single drops, one when a drop on the page begins to run, from the side it is on. The first two go round and round, each
// in a time of its own, so together they do not come back to the same place for a long while, and each swells and falls a
// little by itself. Nothing is loaded until it is to be heard.
import { DROPS, LOOPS } from "./rain-takes.js";

export const files = { far: "/sounds/rain-far.ogg", pane: "/sounds/rain-pane.ogg", drops: "/sounds/rain-drops.flac" };
const RATE = 48000, IN = 1.6, OUT = .45;                       // s: how slowly it comes and goes (time constants)
const LEVEL = { far: [.36, .5], pane: [.8, 1.05], drop: [.2, .45] };            // how loud each is, from and to: the glass in front
const LONG = 6500;                                              // ms without a drop on the page before one is heard anyway (he writes, and it stands still)
const r = (a, b) => a + Math.random() * (b - a);

const state = { on: false, vol: .5, seen: false }, bank = {};
let ctx = null, out, parts = null, turn = 0, late = 0, sleep = 0, fell = 0, awake = false, before = -1;
const load = (name) => (bank[name] ||= fetch(files[name]).then((a) => (a.ok ? a.arrayBuffer() : Promise.reject(new Error(`${files[name]}: ${a.status}`))))
  .then((b) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(b))
  .catch((e) => { delete bank[name]; console.warn("rain:", e.message); }));      // silent now, asked for again next time

// (a browser lets a page make sound only once a key was pressed or something clicked, as in src/sound.js)
const FIRST = ["keydown", "pointerdown"];
const wake = () => {
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  listen(false); awake = true; tune();
};
let listening = false;
function listen(on) { if (on === listening) return; listening = on; for (const t of FIRST) (on ? addEventListener : removeEventListener)(t, wake, true); }

function tune() {
  const on = state.on && state.seen;
  if (on && !awake) { if (navigator.userActivation?.hasBeenActive) awake = true; else return listen(true); }
  if (!on) listen(false);
  if (!on && !ctx) return;
  if (!ctx) { ctx = new AudioContext({ latencyHint: "playback", sampleRate: RATE }); out = ctx.createGain(); out.gain.value = 0; out.connect(ctx.destination); }
  clearTimeout(sleep);
  if (on) { ctx.resume(); if (!parts) begin(); } else sleep = setTimeout(end, OUT * 6000);
  out.gain.setTargetAtTime(on ? state.vol * state.vol * 1.8 : 0, ctx.currentTime, on ? IN : OUT);
}
async function begin() {
  const mine = parts = {}, [far, pane, drops] = await Promise.all(["far", "pane", "drops"].map(load));
  if (parts !== mine) return;
  if (!far || !pane) { parts = null; return; }
  for (const [name, buffer] of [["far", far], ["pane", pane]]) {
    const g = ctx.createGain(), s = ctx.createBufferSource(), [from, to] = LOOPS[name];
    g.gain.value = (LEVEL[name][0] + LEVEL[name][1]) / 2;
    Object.assign(s, { buffer, loop: true, loopStart: from, loopEnd: to }); s.connect(g).connect(out); s.start(0, r(from, to));
    mine[name] = { g, s };
  }
  mine.drops = drops; swell(); wait();
}
// both swell and fall, slowly and each in its own time
function swell() {
  for (const name of ["far", "pane"]) parts[name].g.gain.setTargetAtTime(r(...LEVEL[name]), ctx.currentTime, r(2.5, 5));
  turn = setTimeout(swell, r(6000, 13000));
}
const wait = () => { late = setTimeout(() => { if (performance.now() - fell > LONG) drip(r(-1, 1)); wait(); }, r(2500, 5500)); };
function end() {
  clearTimeout(turn); clearTimeout(late);
  for (const name of ["far", "pane"]) parts?.[name]?.s.stop();
  parts = null; ctx.suspend();                                 // silent: the sound output sleeps too
}

// One drop on the glass; side: -1 to 1, where on the window. Never the same one twice in a row
export function drip(side = 0) {
  if (!state.on || !state.seen || !parts?.drops) return;
  fell = performance.now();
  let i = Math.floor(Math.random() * (DROPS.length - 1)); if (i >= before) i++; before = i;
  const [from, long] = DROPS[i], s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
  s.buffer = parts.drops; s.playbackRate.value = r(.9, 1.08); g.gain.value = r(...LEVEL.drop); p.pan.value = side * .45;
  s.connect(g).connect(p).connect(out); s.start(0, from / RATE, long / RATE);
}
// { on, vol (0 to 1) }, as chosen
export function setRain(p) { Object.assign(state, p); tune(); }
// the rain is on the page, or no longer. (Its scene starts again when the window's size changes: that is not heard)
let gone = 0;
export function rainSeen(on) {
  clearTimeout(gone);
  if (on) { state.seen = true; tune(); } else gone = setTimeout(() => { state.seen = false; tune(); }, 200);
}
// what the tests read
window.__cwRain = () => ({ ...state, playing: !!parts?.far, gain: out?.gain.value ?? 0, clock: ctx?.state ?? "", asked: Object.keys(bank) });
