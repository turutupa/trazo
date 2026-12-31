// node sound.mjs: runs src/sound.js with a pretended browser and prints, as JSON, what it loaded and played (test_sound.py)
const heard = [], asked = [], listeners = {}, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const param = () => ({ value: 0, setTargetAtTime() {} }), node = (more = {}) => ({ connect: (to) => to, gain: param(), pan: param(), ...more });
class Ctx {
  constructor(o) { this.sampleRate = o.sampleRate || 48000; this.currentTime = 0; this.destination = node(); }
  createGain() { return node(); } createWaveShaper() { return node(); } createConvolver() { return node(); } createStereoPanner() { return node(); }
  createDynamicsCompressor() { return node({ threshold: param(), ratio: param(), attack: param(), release: param() }); }
  createBuffer(n, length) { const d = [new Float32Array(length), new Float32Array(length)]; return { getChannelData: (i) => d[i] }; }
  createBufferSource() { return node({ playbackRate: param(), start(at, from, long) { heard.push([this.buffer.file, from === undefined ? null : Math.round(from * 48000), at || 0, long]); }, stop() {} }); }
  resume() {} suspend() {}
}
globalThis.AudioContext = Ctx;
const time = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
const part = () => ({ connect: (to) => to, gain: time(), frequency: time(), Q: time(), start() {}, stop() {} });
globalThis.OfflineAudioContext = class {
  constructor() { this.sampleRate = 48000; this.destination = part(); }
  async decodeAudioData(file) { return { file }; } async startRendering() { return { file: "drawn" }; }
  createBuffer(n, length) { const d = new Float32Array(length); return { getChannelData: () => d }; }
  createBufferSource() { return part(); } createBiquadFilter() { return part(); } createGain() { return part(); } createOscillator() { return part(); }
};
globalThis.fetch = async (file) => { asked.push(file); return { ok: true, arrayBuffer: async () => file }; };
globalThis.document = { hidden: false, addEventListener() {} };
globalThis.addEventListener = (t, f) => (listeners[t] ||= []).push(f);
globalThis.removeEventListener = (t, f) => { listeners[t] = listeners[t].filter((x) => x !== f); };
const say = (t) => (listeners[t] || []).slice().forEach((f) => f());
const S = await import("../src/sound.js"), { TAKES } = await import("../src/takes.js");
const which = (kit, from) => Object.entries(TAKES[kit]).find(([, l]) => l.some(([a]) => a === from))?.[0];
const names = (kit) => heard.splice(0).map(([, from]) => which(kit, from));
const out = { kits: S.KITS.map(([k]) => k).filter((k) => k !== "pen"), files: S.files, takes: TAKES, old: ["blip", "candle", "thock", "nonsense"].map((k) => S.kitOf(k)), own: S.kitOf(undefined, "wood") };
await S.setSound({ on: false, kit: "thock", vol: .5, room: false }); say("keydown"); S.play("key", { code: "KeyA" }); S.lift("KeyA");
out.off = [asked.length, heard.length];
await S.setSound({ on: true, kit: "clack", room: false }); out.asked = asked.splice(0); say("keydown");
S.play("key", { code: "KeyA" }); out.press = names("clack"); S.lift("KeyA"); out.lift = names("clack"); S.lift("KeyA"); out.twice = heard.length;
S.play("key", { code: "KeyB" }); names("clack"); S.play("key", { code: "KeyB", soft: true }); out.held = heard.length;
say("blur"); S.lift("KeyB"); out.blur = heard.length;
for (const c of ["KeyA", "KeyS", "KeyD"]) S.play("key", { code: c }); out.together = names("clack").length;
for (const c of ["KeyA", "KeyS", "KeyD"]) S.lift(c); out.apart = names("clack");
S.play("space"); out.alone = names("clack");
S.play("turn"); out.turn = names("set");
out.near = {};
for (const kit of out.kits) {
  await S.setSound({ kit }); heard.length = 0; const last = [];
  for (let i = 0; i < 400; i++) { S.play("key", { code: "KeyF" }); last.push(heard.pop()[1]); say("blur"); }
  out.near[kit] = Math.min(...last.map((v, i) => { const j = last.indexOf(v, i + 1); return j < 0 ? 1e9 : j - i; }));
}
asked.length = heard.length = 0; await S.setSound({ kit: "pen", place: "paper" });
for (const k of ["key", "space", "enter", "turn"]) S.play(k, { code: "KeyA" }); S.lift("KeyA");
out.pen = [asked.length, heard.map(([file]) => file)];
// a keyboard where a leaf is turned, and the fan alone
await S.setSound({ kit: "wood" }); asked.length = heard.length = 0; S.play("key"); S.play("turn"); out.mixed = heard.splice(0).map(([file]) => file);
await S.setSound({ on: false, room: true }); await wait(5); S.play("key"); out.fan = [asked.splice(0), heard.splice(0).map(([file]) => file)];
out.phrase = S.phrase();
await wait(0); console.log(JSON.stringify(out)); process.exit(0);
