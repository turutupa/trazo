// ---------------- the look: light or dark, and the style (Settings → Look) ----------------
// The styles: Modern, the paper cards; Terminal, the same diary on a lit tube with a glow of its own and, if asked,
// sound; Almanac, an engraved plate with the evening sky in it (src/almanac.js);
// Upland, a landscape at the foot of an open sky (src/upland.js); and Loom, one long piece of plain cloth (src/loom.js).
// What is chosen stands on <html> as data-theme, data-style, data-tone ("auto" worked out to light or dark), data-glow,
// data-night, data-dusk and data-dye, first set by the script in index.html before anything is drawn; each style's own
// sheet (static/terminal.css and so on) reads them. (And data-bydate, what stands by the dates: src/bydate.js.)
import { setSound, kitOf } from "./sound.js";
import { setRain } from "./rain.js";
import { showAlmanac, EDGES } from "./almanac.js";
import { showUpland, VIEWS, DUSKS } from "./upland.js";
import { showLoom, ground, DYES } from "./loom.js";
import { showByDate } from "./bydate.js";
import { SCREENS } from "./motion-screen.js";
import { WEAVES } from "./motion-loom.js";
import { besideTray } from "./first.js";

export const GLOWS = [["amber", "Amber"], ["copper", "Copper"], ["cream", "Cream"], ["green", "Green"]];
export const NIGHTS = [["midnight", "Midnight"], ["verdigris", "Verdigris"], ["ink", "Ink"]];
const root = document.documentElement.dataset;
export const systemDark = matchMedia("(prefers-color-scheme: dark)");
export const terminal = () => root.style === "terminal";
export const almanac = () => root.style === "almanac";
export const upland = () => root.style === "upland";
export const loom = () => root.style === "loom";
const FRAMED = ["terminal", "almanac", "upland", "loom"];
export const framed = () => FRAMED.includes(root.style);   // the page stands in a frame, and moves the way that suits one
export const themeChoice = () => localStorage.getItem("diary.theme") || "auto";
export const styleChoice = () => { const s = localStorage.getItem("diary.style"); return FRAMED.includes(s) ? s : "modern"; };

function stored(key) {
  try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch { return {}; }     // broken value: defaults
}
const volume = (v) => (Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0.5);
// How the Terminal is set: { glow, room (the fan), roomVol, screen (its kind, seen with gentle motion on) }. on, vol and kit are
// from when only Terminal and Almanac could be heard, each with a sound of its own: they are kept until typing is set anew.
export function loadTerminal() {
  const t = stored("diary.terminal");
  return { glow: GLOWS.some(([g]) => g === t.glow) ? t.glow : "amber", on: t.on === true, vol: volume(t.vol),
    room: t.room === true && ("roomVol" in t || t.on === true), roomVol: volume(t.roomVol ?? t.vol),        // (the fan went with the keys)
    kit: typeof t.kit === "string" ? t.kit : "clack",
    screen: SCREENS.some(([s]) => s === t.screen) ? t.screen : "shelter" };
}
// How the Almanac is set: { edge (what runs round it), night (its colours in the dark) } (on, vol: as the Terminal's)
export function loadAlmanac() {
  const t = stored("diary.almanac");
  return { edge: EDGES.some(([e]) => e === t.edge) ? t.edge : "year", night: NIGHTS.some(([n]) => n === t.night) ? t.night : "midnight", on: t.on === true, vol: volume(t.vol) };
}
// How Upland is set: { view (what lies at the foot of the window), night (its colours in the dark) }
export function loadUpland() {
  const t = stored("diary.upland");
  return { view: VIEWS.some(([v]) => v === t.view) ? t.view : "pines", night: DUSKS.some(([n]) => n === t.night) ? t.night : "northern" };
}
// How the Loom is set: { dye (of the wool in it), move (what moves with gentle motion on), sun (its light follows the time
// of day), on (the rain is heard), vol }
export function loadLoom() {
  const t = stored("diary.loom");
  return { dye: DYES.some(([d]) => d === t.dye) ? t.dye : "madder", move: WEAVES.some(([m]) => m === t.move) ? t.move : "light", sun: t.sun === true, on: t.on === true, vol: volume(t.vol) };
}

// Typing, one choice for every style: { on, vol, kit (what is typed with in this style), kits (chosen, by style) }. Each
// style begins with a sound that suits it. Who had sound on in Terminal or Almanac has it on now, as loud as it was.
export const OWN_KIT = { modern: "flat", terminal: "clack", almanac: "pen", upland: "wood", loom: "felt" };
export function loadTyping() {
  let t = stored("diary.typing");
  if (!("on" in t)) { const c = loadTerminal(), a = loadAlmanac(), was = !c.on && a.on ? a : c; t = { on: was.on, vol: was.vol, kits: { terminal: c.kit } }; }
  const kits = t.kits && typeof t.kits === "object" ? t.kits : {}, style = styleChoice();
  return { on: t.on === true, vol: volume(t.vol), kits, kit: kitOf(kits[style], OWN_KIT[style]) };
}

export function applyLook() {
  const t = loadTerminal(), a = loadAlmanac(), theme = themeChoice(), dark = theme === "dark" || (theme === "auto" && systemDark.matches);
  const l = loadLoom();
  Object.assign(root, { theme, style: styleChoice(), tone: dark ? "dark" : "light", glow: t.glow, night: a.night });
  const u = loadUpland();
  root.dusk = u.night; root.dye = l.dye;
  showAlmanac(almanac(), a.edge);
  showUpland(upland(), u.view);
  showLoom(loom(), l.dye, root.tone);
  showByDate();
  window.__cwBezel?.();
  document.querySelector('meta[name="theme-color"]').content = {
    terminal: ["#EADFCE", "#40382E"], almanac: ["#EBDFCE", { midnight: "#0A0F1A", verdigris: "#0A1213", ink: "#0D0B0A" }[a.night]], modern: ["#F2EEE6", "#1C1A17"],
    upland: ["#E7DAD2", { northern: "#0F1719", lastlight: "#17151D", spruce: "#101716", umber: "#1B1613" }[u.night]],
    loom: ground(l.dye),
  }[root.style][+dark];
  const y = loadTyping();
  setSound({ on: y.on, vol: y.vol, kit: y.kit, place: terminal() ? "set" : "paper", room: terminal() && t.room, roomVol: t.roomVol });
  setRain({ on: loom() && l.on, vol: l.vol });
}
systemDark.addEventListener("change", applyLook);

// The room the window's edges take from the page, in px. In Modern: the soft fade at the top, the footer and its fade.
// In Terminal: the bezel all around and the status bar above its lower edge. In Almanac: the engraved edge, and the page's
// own fade inside it.
const MODERN = {
  top: 40, bar: 44, foot: 96,             // what the page keeps clear of when it moves: top, the footer, the footer and its fade
  slack: 40,                              // a card this much shorter than the room is centred in it
  margins: { top: 40, bottom: 96 },       // and when the cursor moves
  pop: { top: 8, side: 8, bottom: 52, menu: 56, tip: 8, ask: 20 },   // and what opens over the page (menu, tip: at the bottom; ask: at the top)
};
const TERMINAL = {
  top: 54, bar: 74, foot: 126, slack: 108, margins: { top: 70, bottom: 110 }, pop: { top: 30, side: 32, bottom: 80, menu: 80, tip: 80, ask: 30 },
  day: { top: 36, low: 8 },               // the least a day's frame keeps from the top of the window and from the status bar
};
const ALMANAC = {
  top: 80, bar: 92, foot: 130, slack: 160, margins: { top: 88, bottom: 126 }, pop: { top: 48, side: 48, bottom: 90, menu: 90, tip: 90, ask: 50 },
  day: { top: 80, low: 34 },
};
// Upland: a thin band of sky at the top, and the hills. rest: where a day that is jumped to begins, so that the line over
// it is in sight too. (The quiet AI's question lies in the page, so it keeps clear of the fades: menu, ask.)
const UPLAND = {
  top: 56, rest: 104, bar: 122, foot: 154, slack: 182, margins: { top: 56, bottom: 156 }, pop: { top: 12, side: 16, bottom: 60, menu: 150, tip: 60, ask: 44 },
  day: { top: 56, low: 34 },
};
// (and where Upland's view is one of the mountains, which stand higher)
const WALLS = { ...UPLAND, bar: 172, foot: 204, slack: 232, margins: { top: 56, bottom: 206 }, pop: { ...UPLAND.pop, menu: 198 } };
// In Loom: the title bar's shadow and the end of the cloth, with the page's own fade before each.
const LOOM = {
  top: 40, bar: 80, foot: 118, slack: 130, margins: { top: 54, bottom: 118 }, pop: { top: 14, side: 14, bottom: 60, menu: 60, tip: 60, ask: 20 },
  day: { top: 64, low: 30 },
};
const ROOMS = { terminal: TERMINAL, almanac: ALMANAC, upland: UPLAND, loom: LOOM };
export const edges = () => besideTray(root.walls ? WALLS : ROOMS[root.style] || MODERN);
