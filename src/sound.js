// The sound of typing, in every style (Settings → Sound), and the Terminal's fan, which is the room's and goes by itself.
// Six keyboards and a pen, a jump to another day, the set switching on. The keyboards are recordings (who made them, and
// under which licence: static/sounds/CREDITS.md), cut into single movements of a key: the press as the key goes down, the
// return as it comes up, several takes of each. A keyboard is one small file, and src/takes.js says where each take begins.
// Nothing is loaded until sound is on. The pen on paper, and the leaf that is turned, are drawn in src/pen.js.
import { TAKES } from "./takes.js";
import { drawPen, penWire, playPen } from "./pen.js";

export const KITS = [["clack", "Spring", "An old IBM"], ["thock", "Thock", "Deep and padded"], ["hush", "Hush", "Soft and light"], ["flat", "Flat", "A laptop, close by"],
  ["felt", "Felt", "Dark and muffled"], ["wood", "Wood", "A wooden piece"], ["pen", "Pen", "A nib on paper"]];
const OLD = { blip: "hush", candle: "pen" };              // what is gone, still named in saved settings
export const kitOf = (id, own = "clack") => OLD[id] || (KITS.some(([k]) => k === id) ? id : own);
// where the recordings are
export const files = { clack: "/sounds/clack.flac", thock: "/sounds/thock.flac", hush: "/sounds/hush.flac",
  flat: "/sounds/flat.flac", felt: "/sounds/felt.flac", wood: "/sounds/wood.flac", set: "/sounds/set.flac", fan: "/sounds/fan.flac" };
// how loud each is, so that changing the keyboard never changes the volume; up: the returns, beside the presses
export const TRIM = { clack: { key: .75, up: .4 }, thock: { key: .6, up: 1 }, hush: { key: .77, up: .5 },
  flat: { key: .44, up: .75 }, felt: { key: .44, up: .9 }, wood: { key: .57, up: .85 }, set: { key: .4 } };
const PLACE = ["turn", "open"];                           // what is the style's own, whatever is typed with
const RATE = 48000, r = (a, b) => a + Math.random() * (b - a);

const state = { on: false, vol: .5, kit: "clack", place: "set", room: false, roomVol: .5 };
const bank = {}, bags = {}, down = new Map();
let ctx = null, out, wet, pen, air, hum = null, keyAt = 0, awake = false;
const load = (name) => (bank[name] ||= fetch(files[name]).then((a) => (a.ok ? a.arrayBuffer() : Promise.reject(new Error(`${files[name]}: ${a.status}`))))
  .then((b) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(b)).then((b) => (bank[name].ready = b))
  .catch((e) => { delete bank[name]; console.warn("sound:", e.message); }));      // silent now, asked for again next time
const pens = () => state.kit === "pen", leaves = () => state.place === "paper";
const ready = () => Promise.all([pens() ? 0 : load(state.kit), leaves() ? 0 : load("set"), pens() || leaves() ? drawPen() : 0]);

// A browser lets a page make sound only once a key was pressed or something clicked: the sound output is opened then,
// with the keys already decoded, so with sound on from last time it is that first key that is heard. (Esc and the keys
// that only change others don't count for the browser.)
const FIRST = ["keydown", "pointerdown"];
const wake = () => {
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  for (const t of FIRST) removeEventListener(t, wake, true);
  awake = true; tune();
};
for (const t of FIRST) addEventListener(t, wake, true);
document.addEventListener("visibilitychange", () => tune());
addEventListener("blur", () => down.clear());             // a key let go of somewhere else is not heard here

// The desk the keyboard stands on: a few early reflections and a short, dark tail, the same for every sound, a little
// different in each ear. It is what makes separate takes one keyboard.
function desk(c) {
  const n = Math.round(c.sampleRate * .16), b = c.createBuffer(2, n, c.sampleRate);
  for (const ch of [0, 1]) {
    const x = b.getChannelData(ch); let seed = 11 + ch * 97, lp = 0;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1;
    for (let i = Math.round(c.sampleRate * .004); i < n; i++) { const t = i / c.sampleRate, k = Math.min(.9, .32 + t * 4); lp += (rnd() - lp) * (1 - k); x[i] = lp * .014 * Math.exp(-t / .028); }
    for (const [ms, g] of ch ? [[3.4, .037], [7.9, -.023], [13.1, .017], [19.7, .01]] : [[2.7, .037], [8.8, .023], [11.9, -.017], [21.3, .01]]) x[Math.round(ms * c.sampleRate / 1000)] += g;
  }
  return b;
}
// Several keys at once only bend a little at the very top: no compressor, which would answer 6 ms late and breathe.
function bend() {
  const x = new Float32Array(4097), knee = .7;
  for (let i = 0; i < x.length; i++) { const v = i / 2048 - 1, a = Math.abs(v); x[i] = Math.sign(v) * (a < knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee)) * .95); }
  return x;
}
function wire(c, to) {
  const g = c.createGain(), lim = c.createWaveShaper(), wet = c.createConvolver();
  lim.curve = bend(); wet.normalize = false; wet.buffer = desk(c);
  g.connect(lim).connect(to); wet.connect(g);
  return [g, wet];
}
function tune() {
  const on = state.on && !document.hidden, want = state.room && !document.hidden;
  if (state.on) ready();
  if (!on) down.clear();
  if (!awake || (!on && !want && !ctx)) return;
  if (!ctx) { ctx = new AudioContext({ latencyHint: "interactive", sampleRate: RATE }); [out, wet] = wire(ctx, ctx.destination); pen = penWire(ctx); air = ctx.createGain(); air.gain.value = 0; air.connect(ctx.destination); }
  clearTimeout(tune.rest);
  if (on || want) ctx.resume(); else tune.rest = setTimeout(() => ctx.suspend(), 1600);      // silent: the sound output sleeps too
  for (const g of [out, pen]) g.gain.setTargetAtTime(on ? state.vol * state.vol * 1.6 : 0, ctx.currentTime, .02);
  if (want) air.gain.setTargetAtTime(state.roomVol * state.roomVol * 1.6, ctx.currentTime, .02);
  if (want && !hum) {
    const h = hum = { g: ctx.createGain() };
    h.g.gain.value = 0; h.g.connect(air);
    load("fan").then((b) => {
      if (hum !== h || !b) return;
      h.g.gain.setTargetAtTime(.02, ctx.currentTime, .9);
      h.s = ctx.createBufferSource(); h.s.buffer = b; h.s.loop = true; h.s.connect(h.g); h.s.start();
    });
  } else if (!want && hum) {
    const h = hum; hum = null;
    h.g.gain.setTargetAtTime(0, ctx.currentTime, .25); setTimeout(() => h.s?.stop(), 1500);
  }
}
// { on, vol (0 to 1), kit (an id of KITS), place (what turn and open sound like: set or paper), room (the fan), roomVol },
// any of them; resolves once the keys can be played
export function setSound(p) {
  Object.assign(state, p); state.kit = kitOf(state.kit);
  tune();
  return state.on ? ready() : Promise.resolve();
}

// The next take: a shuffled bag, and what was heard lately never comes first in the new one
function take(file, name) {
  const all = TAKES[file][name], id = file + name, was = bags[id] || { left: [], late: [] };
  if (!was.left.length) {
    const keep = all.length < 4 ? Math.min(1, all.length - 1) : Math.ceil(all.length / 2), late = was.late.slice(-keep);
    const mix = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const fresh = mix(all.map((_, i) => i).filter((i) => !late.includes(i)));
    // the late ones go back in behind at least `keep` others
    was.left = [...fresh, ...mix(late)]; was.late = [];
  }
  const i = was.left.shift(); was.late.push(i); bags[id] = was;
  return all[i];
}
// where a key stands from left (-1) to right (1): it is heard a touch from there
const ROWS = ["`1234567890-=", "qwertyuiop[]\\", "asdfghjkl;'", "zxcvbnm,./"], AT = { Backspace: 1, Enter: 1, Delete: 1, Space: -.05 };
const place = (code = "") => AT[code] ?? (() => { const c = code.replace(/^(Key|Digit)/, "").toLowerCase(), k = c.length === 1 && ROWS.find((w) => w.includes(c)); return k ? (k.indexOf(c) + ROWS.indexOf(k) * .4) / 6 - 1 : 0; })();
function sound(file, name, gain, pan, at = 0, rate = 1) {
  const b = bank[file]?.ready;
  if (!b || !ctx) return;
  const [from, long] = take(file, name), s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
  s.buffer = b; s.playbackRate.value = rate; g.gain.value = gain; p.pan.value = pan * .14;
  s.connect(g).connect(p); p.connect(out); p.connect(wet);
  s.start(at && ctx.currentTime + at, from / RATE, long / RATE);
}
const up = (k, at) => { const all = TAKES[k.kit], n = all[`${k.name}.up`] ? `${k.name}.up` : "key.up"; sound(k.kit, n, TRIM[k.kit].key * TRIM[k.kit].up * k.gain * r(.86, 1.08), k.pan, at, k.rate); };

// name: key space enter back turn open. code: the key's own (event.code), whose return is then heard at lift(code);
// without one the key comes up by itself a moment later. soft: a held key's repeats, silent as on a real keyboard.
export function play(name, { soft = false, gain = 1, code } = {}) {
  if (!state.on || !ctx) return;
  if (PLACE.includes(name) ? leaves() : pens()) return playPen(ctx, pen, name, { soft, gain });
  if (soft) return;
  if (PLACE.includes(name)) return sound("set", name, TRIM.set.key * gain * r(.9, 1.05), 0);
  if (!TAKES[state.kit][name]) return;
  const now = performance.now(), gap = now - keyAt; keyAt = now;
  if (gap < 160) gain *= .8 + .2 * gap / 160;              // a fast run is played with a lighter hand
  const k = { kit: state.kit, name, gain: gain * r(.9, 1.08), pan: place(code), rate: r(.994, 1.006), at: now };
  sound(k.kit, name, TRIM[k.kit].key * k.gain, k.pan, 0, k.rate);
  if (code) down.set(code, k); else up(k, r(.075, .115));
}
// the key comes up (a very short tap still takes its 35 ms)
export function lift(code) {
  const k = down.get(code);
  if (!k) return;
  down.delete(code);
  if (state.on && ctx) up(k, Math.max(0, .035 - (performance.now() - k.at) / 1000));
}
// A few words as someone would type them, Enter, and a jump to another day: [ms since the last key, name, ms held, code]
const PHRASE = "the rain stopped, and";
export function phrase() {
  let t = 0, was = "";
  const list = [...PHRASE].map((c) => {
    const pair = /^(th|he|in|an|nd|er|ra|st|to|op)$/.test(was + c); t += was === " " ? r(120, 175) : c === " " ? r(85, 115) : c === was ? r(135, 155) : pair ? r(68, 95) : r(95, 145);
    if (was === ",") t += r(140, 200); was = c;
    return [t, c === " " ? "space" : "key", r(70, 118), c === " " ? "Space" : c === "," ? "Comma" : `Key${c.toUpperCase()}`];
  });
  list.push([t + r(280, 340), "enter", r(95, 125), "Enter"]);
  return list;
}
