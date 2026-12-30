// What gentle motion costs at rest, and on each key: node cost.mjs <browser> <address> [style] [tone] [width] [seconds] [dpr] [rounds] [view] [screen]
// e.g. node tests/cost.mjs "$(which chromium)" http://127.0.0.1:8000 terminal dark 980 10 2 10
// (view: Upland's, pines moor coast valley or tarn, "" for none; rounds 0: only at rest)
// screen: Terminal's kind of screen (retro, shelter, monitor). Motion is then on throughout: "off" is the soft screen and
// "on" the kind, so that extra is what the kind itself costs. Without it the Terminal is measured with the soft screen.
// A headless browser draws without the graphics chip, so whole-window changes cost far more here than in the app's window. With it, on Linux:
//   BROWSER_ARGS="--enable-gpu --ignore-gpu-blocklist --use-gl=angle --use-angle=vulkan" node tests/cost.mjs …
// It opens the diary (a running one: point it at a test server, never at your own diary) in vim mode, and in that one page:
//  - at rest, for `seconds` each with motion off and on (0: not measured):
//      main: the share of the page's main thread that was busy (Performance.getMetrics: TaskDuration over the wall time),
//      tree: the share of one core the browser used in all (every process of it: /proc/<pid>/stat, Linux only; else null);
//  - keys, in `rounds` rounds; each round has a block with motion off and a block with motion on (turned with the switch
//    itself, in the order off on, on off, … so that neither always comes second), and each block presses keys that only
//    move the cursor in vim's normal mode (l w h j k, six times) and then types a few words in insert mode. The keys come
//    every GAP ms, about as fast as a quick writer types. The text and the cursor are set again before every block.
// A key's cost is read from the browser's own trace (the DevTools protocol's Tracing domain, not the wall clock): the main
// thread's time in every task from the one that handles its keydown to the start of the next key, at most WINDOW ms. That is
// the key itself (script, the editor's update, the scene) and the frame it causes (style, layout, paint). Thread time is
// used, so that a busy machine does not count; the wall time is given too.
// Prints JSON: { rest: { off, on, extra }, keys: { move, type, h, l, w, j, k, letter, space: { … } }, … }, where each kind of
// key has, for off and on: n, trim (the mean of the middle 80% of the keys: the figure to judge by), median, mean, p90 (ms
// of the main thread for one key), own (ms in the key's task alone), forced (style recalculations and layouts inside the
// key's own task, a mean count per key), passes and elements (how many style recalculations there were for the key, and
// how many elements they looked at, a mean per key), style/layout/paint (median ms), wall (median ms); and extra: trim on
// less off, its 95% interval (bootstrap), the same for median and mean, and per round (the difference of the two blocks'
// trims, as [lowest, median, highest]). move and type also have block: each block's keys
// taken together (all of the main thread's time from the first key to the end of the last, over the number of keys, so
// work a key leaves for later is counted too), as off, on, extra (the mean of the rounds' differences), its 95% interval
// and the rounds' differences [lowest, median, highest]. Shares are in % of one core.
// On a machine with cores of two kinds, pin it to one kind (Linux: taskset -c <cpus> node tests/cost.mjs …): the
// browser's threads then always run on the same kind of core, and the spread is smaller.
// TRAZO_COST_TEXT names a file of markdown to be measured with in place of the made-up text below (it needs "about six",
// where the cursor moves, and "leaves.", where words are typed); TRAZO_COST_MARKS is Settings → Show marks, never or near;
// TRAZO_COST_NOTE=1: it is written in the first of the notes (the diary needs one) in place of the day.
// Nothing but node and the browser is needed. The settings it opens with are written to that diary's server.
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
const [exe, address, style = "terminal", tone = "light", width = "980", seconds = "10", dpr = "2", rounds = "10", view = "", screen = ""] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), TICK = 100;   // (Linux counts process time in 1/100 s)
const GAP = 120, WINDOW = 120, SETTLE = 1000;   // ms: from one key to the next; how long after a key its cost is counted at most; after the text is set
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "trazo-cost-"));
const browser = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--password-store=basic",
  ...(process.platform === "linux" ? ["--no-sandbox"] : []), ...(process.env.BROWSER_ARGS || "").split(" ").filter(Boolean), "about:blank"], { stdio: "ignore", detached: process.platform !== "win32" });
async function stop(failed) {
  try { if (process.platform === "win32") browser.kill(); else process.kill(-browser.pid, "SIGKILL"); } catch { /* gone already */ }
  await wait(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the browser still has it */ }
  if (failed) { console.error(failed); process.exit(1); }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
setTimeout(() => stop("it took too long"), 1000 * (2 * +seconds + 60 * +rounds + 240));

// CPU time (s) of the browser and every process under it
function treeTime() {
  if (process.platform !== "linux") return null;
  const all = new Map();
  for (const pid of fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try { const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8"), f = s.slice(s.lastIndexOf(")") + 2).split(" "); all.set(+pid, { ppid: +f[1], t: (+f[11] + +f[12]) / TICK }); } catch { /* gone */ }
  }
  const mine = (pid) => { for (let p = pid; p > 1; p = all.get(p)?.ppid ?? 0) if (p === browser.pid) return true; return false; };
  let t = 0; for (const [pid, p] of all) if (mine(pid)) t += p.t; return t;
}

// made-up text: the cursor moves in the long fifth paragraph (it wraps at every width), and words are typed at the end of the third
const TEXT = process.env.TRAZO_COST_TEXT ? fs.readFileSync(process.env.TRAZO_COST_TEXT, "utf8").trimEnd() : ["The house is quiet. The oven is doing most of the work.", "I put a candle in the window, as we used to, and it changed the whole room.",
  "Snow, but only the kind that apologises and leaves.", "Finished the last thing on the list at four and closed the laptop like a book.",
  "It is about six kilometres if you go straight and about nine if you follow the river, and I followed the river. The path was empty except for one man with a very small dog.",
  "Tea, the blue cup, the good chair."].join("\n\n");
const MOVE_AT = ["about six", 3], TYPE_AT = ["leaves.", 7], MOVES = ["l", "w", "h", "j", "k"], WORDS = "quiet morning by the window ";
const GROUPS = { move: (k) => /^move /.test(k), type: (k) => /^type [a-z]$/.test(k) };

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r3 = (x) => (x == null ? null : +x.toFixed(3));
// the mean of the middle 80%: a key's frames fall 6 or 7 to its window as the screen's beat comes, which makes the median
// jump between the two, and now and then the browser cleans up its memory in one key's time, which pulls the mean
const trim = (a) => { const s = [...a].sort((x, y) => x - y), k = Math.floor(s.length / 10); return mean(s.slice(k, s.length - k)); };
// the same draws every time, so that the interval of one measurement can be worked out again
let seed = 1; const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
function interval(a, b, f = trim, n = 1000) {
  const d = []; for (let i = 0; i < n; i++) { const pa = a.map(() => a[(rand() * a.length) | 0]), pb = b.map(() => b[(rand() * b.length) | 0]); d.push(f(pb) - f(pa)); }
  return [r3(pct(d, .025)), r3(pct(d, .975))];
}

let failed = null, result = {};
try {
  let port;
  for (let i = 0; i < 150 && !port; i++) { await wait(100); try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { /* not up yet */ } }
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page");
  const ws = new WebSocket(tab.webSocketDebuggerUrl), asked = new Map(), trace = [];
  let traced = null;
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) asked.get(m.id)(m); else if (m.method === "Tracing.dataCollected") { for (const e of m.params.value) trace.push(e); } else if (m.method === "Tracing.tracingComplete") traced?.();
  };
  let id = 0;
  const send = (method, params = {}) => new Promise((r, no) => { asked.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (f, ...args) => { const r = await send("Runtime.evaluate", { expression: `(${f})(...${JSON.stringify(args)})`, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const VK = { Esc: ["Escape", 27], BS: ["Backspace", 8], " ": [" ", 32, " ", "Space"] };
  const pressed = [];       // every keydown sent, in order: [what it was for ("move l", "type w", or the key), motion on, round]
  const press = async (k, on = null, round = -1, what = k) => {
    const [key, code, text, name] = VK[k] || [k, k.toUpperCase().charCodeAt(0), k, "Key" + k.toUpperCase()], c = name || key;
    pressed.push([what, on, round]);
    await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, windowsVirtualKeyCode: code, code: c, text });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code, code: c });
  };
  const busy = async () => (await send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value;
  await send("Runtime.enable"); await send("Page.enable"); await send("Performance.enable", { timeDomain: "threadTicks" }).catch(() => send("Performance.enable"));
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: +width, height: 900, deviceScaleFactor: +dpr, mobile: false });

  // (without a kind of screen asked for, the Terminal is measured with the soft one: the afterglow alone)
  const prefs = { "diary.style": style, "diary.theme": tone, "diary.keys": "vim", "diary.motion": "off", "diary.marks": process.env.TRAZO_COST_MARKS || "never", "diary.terminal": JSON.stringify({ screen: "soft" }), ...(view && { "diary.upland": JSON.stringify({ view, night: "northern" }) }) };
  await fetch(`${address}/api/prefs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(prefs) });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `for (const [k, v] of Object.entries(${JSON.stringify(prefs)})) localStorage.setItem(k, v); window.__cwStart = Date.now() - 6000;` });   // (and no opening scene)
  await send("Page.navigate", { url: `${address}/?cost` });
  for (let i = 0; i < 100; i++) { await wait(100); if (await run(() => !document.querySelector("#opening") && !!document.querySelector(".day.today .cm-content")).catch(() => false)) break; }
  if (process.env.TRAZO_COST_NOTE) for (const what of [".kp-word", ".kp-row:not(.kp-new)"]) { await run((s) => document.querySelector(s).click(), what); await wait(1000); }
  await press("Esc"); await wait(3000);      // (the page settles: fonts, pictures)
  // motion on or off with the switch in Settings, as he would; it answers at once
  // With a kind of screen asked for, motion stays on and "off" is the soft screen: the kind is written where the page
  // keeps it, and the switch turned off and on again starts the scene anew with it.
  const motion = async (on) => {
    if (screen) {
      const kind = on ? screen : "soft";
      await run((kind) => {
        const sw = document.getElementById("motion-on"), runs = () => document.documentElement.hasAttribute("data-motion"), t = JSON.parse(localStorage.getItem("diary.terminal") || "{}");
        if (t.screen !== kind) { localStorage.setItem("diary.terminal", JSON.stringify({ ...t, screen: kind })); if (runs()) sw.click(); }
        if (!runs()) sw.click();
      }, kind);
      const now = await run(() => window.__cwMotion.running());
      if (!now.split(",").includes(kind)) throw new Error(`the screen did not turn ${kind}: ${now}`);
      return;
    }
    await run((want) => { if (document.documentElement.hasAttribute("data-motion") !== want) document.getElementById("motion-on").click(); }, on);
    const now = await run(() => window.__cwMotion.running());
    if (!!now !== on) throw new Error(`motion did not turn ${on ? "on" : "off"}`);
  };
  // today's card: the made-up text, the cursor at `at`, the editor focused (in normal mode: the caller has pressed Esc)
  const set = (at) => run((text, [word, n], where) => {
    const c = document.querySelector(where), v = c.cmTile?.view || c.cmView?.view || c.cmTile?.root?.view; v.focus();
    if (window.trazoMd) trazoMd.set(v, text); else if (v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
    v.dispatch({ selection: { anchor: v.state.doc.toString().indexOf(word) + n } });
  }, TEXT, at, process.env.TRAZO_COST_NOTE ? ".kp-sheet .cm-content" : ".day.today .cm-content");

  // ---- at rest
  result.rest = {};
  if (+seconds > 0) {
    for (const on of [false, true]) {
      await motion(on); await wait(2000);
      const b0 = await busy(), c0 = treeTime(), t0 = performance.now();
      await wait(+seconds * 1000);
      const wall = (performance.now() - t0) / 1000;
      result.rest[on ? "on" : "off"] = { main: +((await busy() - b0) / wall * 100).toFixed(2), tree: c0 == null ? null : +((treeTime() - c0) / wall * 100).toFixed(2) };
    }
    result.rest.extra = Object.fromEntries(["main", "tree"].map((k) => [k, result.rest.on[k] == null ? null : +(result.rest.on[k] - result.rest.off[k]).toFixed(3)]));
  }

  // ---- keys
  if (+rounds > 0) {
  const paced = async (k, on, round, what) => { const t = performance.now(); await press(k, on, round, what); const left = GAP - (performance.now() - t); if (left > 0) await wait(left); };
  // (TRAZO_COST_SAME=1: motion stays off in both blocks, so that what the measure tells apart by chance alone is seen)
  async function block(on, round) {
    await motion(on && !process.env.TRAZO_COST_SAME);
    await press("Esc"); await set(MOVE_AT); await wait(SETTLE);
    for (let i = 0; i < 6; i++) for (const k of MOVES) await paced(k, on, round, "move " + k);
    await set(TYPE_AT); await wait(SETTLE);
    await paced("i", on, round); await wait(300);
    for (const k of WORDS) await paced(k, on, round, "type " + k);
    await press("Esc", on, round); await wait(SETTLE);
  }
  await block(false, -1); await block(true, -1);       // (once unmeasured, so that both are measured warm)
  const first = pressed.length;
  await send("Tracing.start", { categories: "toplevel,devtools.timeline", transferMode: "ReportEvents" });
  for (let r = 0; r < +rounds; r++) for (const on of r % 2 ? [true, false] : [false, true]) await block(on, r);
  await new Promise((r) => { traced = r; send("Tracing.end"); });
  await motion(false);

  // ---- reading the trace
  const names = new Map(); for (const e of trace) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args.name);
  const downs = trace.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown" && names.get(`${e.pid}:${e.tid}`) === "CrRendererMain").sort((a, b) => a.ts - b.ts);
  if (!downs.length) throw new Error("no keydown in the trace");
  const { pid, tid } = downs[0], mine = trace.filter((e) => e.pid === pid && e.tid === tid);
  // (some events come as a begin and an end: made into one with its duration)
  const open = [], spans = [];
  for (const e of mine.sort((a, b) => a.ts - b.ts)) {
    if (e.ph === "X") spans.push(e); else if (e.ph === "B") open.push(e);
    else if (e.ph === "E") { for (let i = open.length - 1; i >= 0; i--) if (open[i].name === e.name) { const b = open.splice(i, 1)[0]; spans.push({ ...b, ph: "X", dur: e.ts - b.ts, tdur: e.tts != null && b.tts != null ? e.tts - b.tts : undefined }); break; } }
  }
  spans.sort((a, b) => a.ts - b.ts);
  const tops = []; let end = -1;       // the main thread's tasks, outermost only
  for (const e of spans) if (e.cat.split(",").includes("toplevel") && e.ts >= end) { tops.push(e); end = e.ts + e.dur; }
  const marks = pressed.slice(first);
  if (downs.length !== marks.length) throw new Error(`${downs.length} keydowns in the trace, ${marks.length} keys pressed`);
  // (the last of a sorted list that starts at or before ts)
  const at = (list, ts) => { let lo = 0, hi = list.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list[m].ts <= ts) lo = m; else hi = m - 1; } return lo; };
  const named = new Map(); for (const e of spans) { if (!named.has(e.name)) named.set(e.name, []); named.get(e.name).push(e); }
  const within = (name, a, b) => { const list = named.get(name) || [], out = []; for (let i = at(list, a); i < list.length && list[i].ts < b; i++) if (list[i].ts >= a && list[i].ts + list[i].dur <= b) out.push(list[i]); return out; };
  const task = (ts) => tops[at(tops, ts)];
  const keys = downs.map((d, i) => {
    const own = task(d.ts), from = own.ts, next = downs[i + 1] ? task(downs[i + 1].ts).ts : Infinity, to = Math.min(from + WINDOW * 1000, next);
    const all = []; for (let j = at(tops, from); j < tops.length && tops[j].ts < to; j++) if (tops[j].ts >= from) all.push(tops[j]);
    const sum = (f) => all.reduce((s, e) => s + f(e), 0) / 1000;
    const part = (...n) => n.reduce((s, x) => s + within(x, from, to).reduce((t, e) => t + e.dur, 0), 0) / 1000;
    const [key, on, round] = marks[i];
    const styles = within("UpdateLayoutTree", from, to);
    return { key, on, round, from, cpu: sum((e) => e.tdur ?? e.dur), wall: sum((e) => e.dur), own: (own.tdur ?? own.dur) / 1000,
      passes: styles.length, elements: styles.reduce((s, e) => s + (e.args?.elementCount || 0), 0),
      forced: within("UpdateLayoutTree", own.ts, own.ts + own.dur).length + within("Layout", own.ts, own.ts + own.dur).length,
      style: part("UpdateLayoutTree"), layout: part("Layout"), paint: part("Paint", "PrePaint", "Layerize", "UpdateLayer") };
  });
  const sides = (pick) => [false, true].map((on) => keys.filter((k) => k.on === on && pick(k.key)));
  // A block's keys together: all the main thread's time from its first key until GAP after its last, over the number of
  // keys. Whatever a key leaves for later is in it too, and how many frames fall into one key's window matters less.
  const together = (phase, on, r) => {
    const ks = keys.filter((k) => k.on === on && k.round === r && k.key.startsWith(phase + " ")); if (!ks.length) return null;
    const from = ks[0].from, to = ks.at(-1).from + GAP * 1000; let t = 0;
    for (let j = at(tops, from); j < tops.length && tops[j].ts < to; j++) if (tops[j].ts >= from) t += tops[j].tdur ?? tops[j].dur;
    return t / 1000 / ks.length;
  };
  const blocks = (phase) => {
    const off = [], on = [], d = [];
    for (let r = 0; r < +rounds; r++) { const a = together(phase, false, r), b = together(phase, true, r); if (a == null || b == null) continue; off.push(a); on.push(b); d.push(b - a); }
    if (!d.length) return null;
    const draws = []; for (let i = 0; i < 2000; i++) draws.push(mean(d.map(() => d[(rand() * d.length) | 0])));
    return { off: r3(mean(off)), on: r3(mean(on)), extra: r3(mean(d)), interval: [r3(pct(draws, .025)), r3(pct(draws, .975))], rounds: [r3(Math.min(...d)), r3(median(d)), r3(Math.max(...d))] };
  };
  const sum = (pick, phase) => {
    const [off, on] = sides(pick); if (!off.length) return null;
    const one = (a) => ({ n: a.length, trim: r3(trim(a.map((k) => k.cpu))), median: r3(median(a.map((k) => k.cpu))), mean: r3(mean(a.map((k) => k.cpu))), p90: r3(pct(a.map((k) => k.cpu), .9)),
      own: r3(median(a.map((k) => k.own))), forced: r3(mean(a.map((k) => k.forced))), passes: r3(mean(a.map((k) => k.passes))), elements: r3(mean(a.map((k) => k.elements))),
      style: r3(median(a.map((k) => k.style))), layout: r3(median(a.map((k) => k.layout))),
      paint: r3(median(a.map((k) => k.paint))), wall: r3(median(a.map((k) => k.wall))) });
    const per = []; for (let r = 0; r < +rounds; r++) { const a = off.filter((k) => k.round === r), b = on.filter((k) => k.round === r); if (a.length && b.length) per.push(trim(b.map((k) => k.cpu)) - trim(a.map((k) => k.cpu))); }
    const o = one(off), n = one(on);
    return { off: o, on: n, extra: { trim: r3(n.trim - o.trim), interval: interval(off.map((k) => k.cpu), on.map((k) => k.cpu)), median: r3(n.median - o.median), mean: r3(n.mean - o.mean),
      own: r3(n.own - o.own), forced: r3(n.forced - o.forced), rounds: per.length ? [r3(Math.min(...per)), r3(median(per)), r3(Math.max(...per))] : null },
      ...(phase && { block: blocks(phase) }) };
  };
  if (process.env.TRAZO_COST_KEYS) fs.writeFileSync(process.env.TRAZO_COST_KEYS, JSON.stringify(keys));     // (every key, for a closer look)
  result.keys = { move: sum(GROUPS.move, "move"), type: sum(GROUPS.type, "type") };
  for (const k of MOVES) result.keys[k] = sum((x) => x === "move " + k);
  result.keys.space = sum((x) => x === "type  ");
  }
  Object.assign(result, { style, tone, width: +width, dpr: +dpr, seconds: +seconds, rounds: +rounds, gap: GAP, window: WINDOW, ...(view && { view }), ...(screen && { screen }) });
  await send("Browser.close").catch(() => {});
} catch (e) { failed = e; }
await stop(failed);
console.log(JSON.stringify(result));
process.exit(0);
