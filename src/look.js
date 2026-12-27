// ---------------- the look: light or dark, and the style (Settings → Look) ----------------
// Two styles: Modern, the paper cards, and Terminal, the same diary on a lit tube with a glow of its own and, if asked,
// sound. What is chosen stands on <html> as data-theme, data-style, data-tone ("auto" worked out to light or dark) and
// data-glow, first set by the script in index.html before anything is drawn; static/terminal.css reads them.
import { setSound } from "./sound.js";

export const GLOWS = [["amber", "Amber"], ["copper", "Copper"], ["cream", "Cream"], ["green", "Green"]];
const root = document.documentElement.dataset;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
export const terminal = () => root.style === "terminal";
export const themeChoice = () => localStorage.getItem("diary.theme") || "auto";
export const styleChoice = () => (localStorage.getItem("diary.style") === "terminal" ? "terminal" : "modern");

// How the Terminal is set: { glow, on (sound), vol, kit (the keyboard heard), room (the fan) }
export function loadTerminal() {
  let t = {};
  try { t = JSON.parse(localStorage.getItem("diary.terminal") || "{}") || {}; } catch { /* broken value: defaults */ }
  return { glow: GLOWS.some(([g]) => g === t.glow) ? t.glow : "amber", on: t.on === true, room: t.room === true,
    vol: Number.isFinite(t.vol) ? Math.min(Math.max(t.vol, 0), 1) : 0.5, kit: typeof t.kit === "string" ? t.kit : "clack" };
}

export function applyLook() {
  const t = loadTerminal(), theme = themeChoice(), dark = theme === "dark" || (theme === "auto" && systemDark.matches);
  Object.assign(root, { theme, style: styleChoice(), tone: dark ? "dark" : "light", glow: t.glow });
  window.__cwBezel?.();
  document.querySelector('meta[name="theme-color"]').content = terminal() ? (dark ? "#40382E" : "#EADFCE") : dark ? "#1C1A17" : "#F2EEE6";
  setSound({ on: terminal() && t.on, vol: t.vol, kit: t.kit, room: t.room });
}
systemDark.addEventListener("change", applyLook);

// The room the window's edges take from the page, in px. In Modern: the soft fade at the top, the footer and its fade.
// In Terminal: the bezel all around and the status bar above its lower edge.
const MODERN = {
  top: 40, bar: 44, foot: 96,             // what the page keeps clear of when it moves: top, the footer, the footer and its fade
  slack: 40,                              // a card this much shorter than the room is centred in it
  margins: { top: 40, bottom: 96 },       // and when the cursor moves
  pop: { top: 8, side: 8, bottom: 52, menu: 56, tip: 8, ask: 20 },   // and what opens over the page (menu, tip: at the bottom; ask: at the top)
};
const TERMINAL = {
  top: 54, bar: 74, foot: 126, slack: 108, margins: { top: 70, bottom: 110 }, pop: { top: 30, side: 32, bottom: 80, menu: 80, tip: 80, ask: 30 },
};
export const edges = () => (terminal() ? TERMINAL : MODERN);
