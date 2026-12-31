// node first.mjs: the first start in the real page, headless (test_first.py starts this): prints what it found as JSON.
import fs from "fs";
import path from "path";
import { TMP, buildApp, cleanup, dayFile, localToday, makeDiary, startBrowser, startServer, wait } from "./saver_page.mjs";
const got = {};
try {
  const app = await buildApp(), { tab: T } = await startBrowser();
  const until = async (f, ...a) => { for (let i = 0; i < 160; i++) { if (await T.run(f, ...a).catch(() => 0)) return true; await wait(50); } return false; };
  const up = () => { const t = document.querySelector("#first.up"); return !!t && getComputedStyle(t).opacity === "1"; };
  const open = async (port, seed = {}) => {       // the page anew, in a browser that knows only `seed`
    await T.send("Page.navigate", { url: `http://127.0.0.1:${port}/icon.svg` }); await until((p) => location.port === p && document.readyState === "complete", String(port));
    if (seed) await T.run((s) => { localStorage.clear(); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, seed);
    await T.send("Page.navigate", { url: `http://127.0.0.1:${port}/` }); await until(() => location.pathname === "/" && !!document.querySelector(".day.today .cm-content") && !document.querySelector("#opening"));
  };
  const look = () => T.run(() => ({ look: document.documentElement.dataset.style, tray: !!document.querySelector("#first"), motion: localStorage.getItem("diary.motion"), typing: JSON.parse(localStorage.getItem("diary.typing") || "{}").on ?? null,
    keep: document.querySelector(".f-keep")?.textContent ?? null, foot: getComputedStyle(document.querySelector("#bar")).opacity, text: document.querySelector(".day.today .cm-content").innerText.trim(),
    top: Math.round(document.querySelector(".day.today .cm-line").getBoundingClientRect().top), scroll: scrollY, inPage: !!document.activeElement.closest(".day.today .cm-content") }));
  const key = async (k, vk) => { for (const type of ["rawKeyDown", "keyUp"]) await T.send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: vk }); };
  const type = async (t) => { for (const c of t) { await T.send("Input.dispatchKeyEvent", { type: "keyDown", key: c, text: c }); await T.send("Input.dispatchKeyEvent", { type: "keyUp", key: c }); } };
  const click = (s) => T.run((s) => document.querySelector(s).click(), s), swept = () => until(() => !("sweep" in document.documentElement.dataset));
  const prefs = (home) => { try { return JSON.parse(fs.readFileSync(path.join(home, "prefs.json"), "utf8")); } catch { return null; } };
  const saved = async (home, f) => { for (let i = 0; i < 80 && !f(prefs(home) || {}); i++) await wait(50); return prefs(home); };
  await T.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await T.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });

  // a new diary, from the first look to the one that is kept
  const home = path.join(TMP, "home-new"), diary = makeDiary(path.join(TMP, "new"), null, null), a = await startServer(app, diary, home);
  await open(a.port); got.up = await until(up); got.first = await look(); got.begun = (await saved(home, (p) => p["diary.begun"]))?.["diary.begun"];
  await key("ArrowRight", 39); await swept(); got.arrow = await look();
  await key("Tab", 9); got.tab = await T.run(() => document.activeElement.dataset.look); await key("Escape", 27); got.back = await look();
  await type("Rain at the window."); await key("ArrowLeft", 37); await wait(150); got.words = await look();
  got.each = {};
  for (const l of ["modern", "terminal", "almanac", "upland", "loom"]) {
    await click(`[data-look=${l}]`); await swept(); await wait(150);
    got.each[l] = { ...(await look()), covered: await T.run(() => document.querySelector(".day.today .cm-line").getBoundingClientRect().bottom > document.querySelector("#first").getBoundingClientRect().top) };
  }
  await click('[data-alive="0"]'); got.still = await look(); await click("[data-look=almanac]"); await swept();
  for (let i = 0; i < 100 && !fs.existsSync(dayFile(diary)); i++) await wait(50);
  await saved(home, (p) => p["diary.style"] === "almanac"); await wait(200);
  // closed before a look is kept: a window with nothing of its own gets it all from the disk
  await open(a.port); got.againUp = await until(up); got.again = await look();
  await click(".f-keep"); await until(() => !document.querySelector("#first")); await wait(550); got.kept = await look(); got.said = await T.run(() => document.querySelector("#status").textContent);
  got.disk = await saved(home, (p) => p["diary.begun"] === "yes"); got.file = fs.readFileSync(dayFile(diary), "utf8");
  await open(a.port, null); got.after = await look(); got.newAfter = await T.run(() => "new" in document.documentElement.dataset);

  // a day begun and closed before choosing, opened again days later: today is in sight, above the tray, whatever is chosen
  const back = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const seen = () => T.run(() => { const r = [...document.querySelectorAll(".day.today .cm-line")].at(-1).getBoundingClientRect(), t = document.querySelector("#first").getBoundingClientRect(); return { line: [Math.round(r.top), Math.round(r.bottom)], tray: Math.round(t.top), ok: r.top >= 0 && r.bottom <= t.top }; });
  const later = makeDiary(path.join(TMP, "later"), null, null), laterHome = path.join(TMP, "home-later"); fs.mkdirSync(laterHome);
  fs.writeFileSync(path.join(laterHome, "prefs.json"), '{"diary.begun":"choosing","diary.style":"upland","diary.motion":"on"}');
  for (const n of [2, 4]) { fs.mkdirSync(path.dirname(dayFile(later, back(n))), { recursive: true }); fs.writeFileSync(dayFile(later, back(n)), "One line of that day.\n\n".repeat(14)); }
  const l = await startServer(app, later, laterHome); await open(l.port); await until(up); await wait(300); got.seen = { "days later": await seen() };
  await click("[data-look=loom]"); await swept(); await wait(300); got.seen["days later, another look"] = await seen();
  await T.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false }); await wait(600); got.seen["days later, resized"] = await seen();
  // low windows, empty and with some lines
  const low = await startServer(app, makeDiary(path.join(TMP, "low"), null, null));
  for (const [w, h] of [[420, 420], [700, 500]]) {
    await T.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await open(low.port); await until(up);
    for (const s of ["modern", "terminal", "almanac", "upland", "loom"]) { await click(`[data-look=${s}]`); await swept(); await wait(200); got.seen[`${s} ${w}x${h}`] = await seen(); }
  }
  for (const words of ["One.", "Two.", "Three."]) { await type(words); await T.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" }); await T.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); }
  await wait(500);
  for (const s of ["terminal", "loom", "modern"]) { await click(`[data-look=${s}]`); await swept(); await wait(300); got.seen[`${s}, three lines`] = await seen(); }
  // words that cannot be saved are said in the tray, the footer being out of sight
  await low.stop(); await type("x"); got.unsaved = await until(() => /not saved/.test(document.querySelector(".f-ask").textContent));
  await T.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  // diaries that are not new
  const old = await startServer(app, makeDiary(path.join(TMP, "old"), "Words from before.\n", null)); await open(old.port); got.withDays = await look();
  const set = path.join(TMP, "home-set"); fs.mkdirSync(set); fs.writeFileSync(path.join(set, "prefs.json"), '{"diary.theme":"dark"}');
  const chosen = await startServer(app, makeDiary(path.join(TMP, "set"), null, null), set); await open(chosen.port); got.withPrefs = await look();
  const known = await startServer(app, makeDiary(path.join(TMP, "known"), null, null)); await open(known.port, { "diary.style": "loom" }); got.withBrowser = await look();
  // a system that asks for no motion begins still
  await T.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const calm = await startServer(app, makeDiary(path.join(TMP, "calm"), null, null)); await open(calm.port); await until(up); got.calm = await look();
  await click('[data-alive="1"]'); got.calmAlive = await look();
  got.errors = T.errors; got.today = localToday();
  console.log(JSON.stringify(got));
} finally { cleanup(); }
process.exit(0);
