// ---------------- What was written on a day, as its heading says it (By the date: Words and Size) ----------------
// The number of a day's words (the app's own count, the one in the footer) and the bytes of its text, all its entries
// together. They are taken from the days on the page, which have their text already: no request for any of them. A
// number by a date never ticks while its day is written in: it is taken again when the writer stops (they leave insert
// mode or the card, or pause), and kept until then, whatever else has the headings drawn again meanwhile.
const STILL_MS = 3000;          // a pause this long is a stop
// from src/app.js: day(date) → its record, words(day) → how many, count(text) → how many in a text (the same count),
// text(day) → its file, show(heading) → draws its sign
const host = { day: () => null, words: () => 0, count: () => 0, text: () => "", show: () => {} };
export const writtenHost = (h) => Object.assign(host, h);

const bytes = (text) => new TextEncoder().encode(text).length;
// { words, bytes } of a text that is no day's (the picture in Settings)
export const writtenIn = (text) => ({ words: host.count(text), bytes: bytes(text) });
// (a day with nothing in any entry has no size, though the time of an empty entry stands in its text)
const takeCount = (day) => ({ words: host.words(day), bytes: day.entries.some((e) => e.view.state.doc.toString().trim()) ? bytes(host.text(day)) : 0 });
// { words, bytes } of a date's day, as last taken; null while its card is still being made
export function writtenOn(date) {
  const day = host.day(date);
  return day?.entries.length ? (day.written ??= takeCount(day)) : null;
}
// taken again, and shown (also for a card just made: it has its number before it is first painted)
export function showWritten(day) {
  clearTimeout(day.stillTimer);
  day.changed = false; day.written = null;
  const h2 = day.el.querySelector("h2");
  if (h2) host.show(h2);
}
// the day's text has changed
export function wrote(day) {
  day.changed = true;
  clearTimeout(day.stillTimer);
  day.stillTimer = setTimeout(() => showWritten(day), STILL_MS);
}
// the writer has stopped
export const stoppedWriting = (day) => { if (day?.changed) showWritten(day); };

export const wordsSaid = (n) => `${n} word${n === 1 ? "" : "s"}`;
// Bytes as a directory listing shows them (ls -lh): 842, 1.2K, 14K. Rounded up, with one decimal under ten.
export function sizeSaid(bytes) {
  let n = bytes, unit = "";
  for (const u of ["K", "M", "G"]) { if (Math.ceil(n) < 1024) break; n /= 1024; unit = u; }
  if (!unit) return String(n);
  const tenths = Math.ceil(n * 10) / 10;
  return (tenths < 10 ? tenths.toFixed(1) : Math.ceil(n)) + unit;
}
