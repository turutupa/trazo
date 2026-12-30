// Which letters of a text are those of the text it takes the place of, so that they keep how they look (styles.js). Only text
// in and out. A map: for each letter of `now` its place in `old`, -1 for one that is new; null when they are other words.
export function whence(old, now) { return rows(old, now) || inTurn(old, now) || oneForOne(old, now); }

// The same lines in another order, or fewer of them (:sort): of two that read the same, the first stays the first
function rows(old, now) {
  if (!old.includes("\n")) return null;
  const at = new Map(), map = new Int32Array(now.length).fill(-1);
  let p = 0;
  for (const l of old.split("\n")) { if (l) { if (!at.has(l)) at.set(l, []); at.get(l).push(p); } p += l.length + 1; }
  p = 0;
  for (const l of now.split("\n")) {
    const from = l ? at.get(l)?.shift() : 0;
    if (from === undefined) return null;
    for (let i = 0; i < l.length; i++) map[p + i] = from + i;
    p += l.length + 1;
  }
  return map;
}
// The same letters one after the other, in capitals or not, with other blanks between them (gu, ~, J, gq). A letter can
// become two: ß is SS
const blank = (c) => /\s/.test(c);
const turned = (c) => (/[a-z]/i.test(c) ? String.fromCharCode(c.charCodeAt(0) + (/[a-m]/i.test(c) ? 13 : -13)) : c);
function inTurn(old, now) {
  const map = new Int32Array(now.length).fill(-1);
  let i = 0, k = 0, rot = null;
  while (i < old.length || k < now.length) {
    if (i < old.length && old[i] === now[k]) { map[k++] = i++; continue; }
    if (k < now.length && blank(now[k])) { k++; continue; }
    if (i < old.length && blank(old[i])) { i++; continue; }
    if (i >= old.length || k >= now.length) return null;
    const c = String.fromCodePoint(old.codePointAt(i)), n = String.fromCodePoint(now.codePointAt(k));
    let as = [c.toUpperCase(), c.toLowerCase()].find((x) => now.startsWith(x, k));
    if (!as && n.toUpperCase() === c.toUpperCase()) as = n;            // (a Greek s at a word's end)
    if (!as && rot !== false && turned(c) === n) { as = n; rot = true; }        // (g?)
    if (!as) return null;
    for (let j = 0; j < as.length; j++) map[k++] = i + Math.min(j, c.length - 1);
    i += c.length;
  }
  return map;
}
// One sign for every letter (r)
function oneForOne(old, now) {
  const map = new Int32Array(now.length), [c] = now.replaceAll("\n", "");
  let k = 0;
  if (!c || c.length > 1) return null;
  for (let i = 0; i < old.length; k++) {
    if (now[k] !== (old[i] === "\n" ? "\n" : c)) return null;
    map[k] = i; i += String.fromCodePoint(old.codePointAt(i)).length;
  }
  return k === now.length ? map : null;
}
