// Settings → Show marks: "never" (what a mark means is drawn, the mark itself is not seen again) or "near" (it shows while
// the cursor is by it). Every part of the page asks here.
export const MARKS_KEY = "diary.marks";
const read = () => globalThis.localStorage?.getItem(MARKS_KEY) !== "near";
let clean = read();
const told = new Set();
export const cleanMarks = () => clean;
// fn(clean) is called when the setting has changed; gives back a function that stops it.
export function onCleanMarks(fn) { told.add(fn); return () => told.delete(fn); }
// The stored choice may be another one now: looks, and tells the others.
export function applyMarks() {
  const now = read();
  if (now === clean) return;
  clean = now;
  for (const fn of told) fn(clean);
}
