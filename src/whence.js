// Which letters of a text are those of the text it takes the place of, so that they keep how they look (styles.js). Only text
// in and out. A map: for each letter of `now` its place in `old`, -1 for one that is new; null when they are other words.
export function whence(old, now) { return rows(old, now) || inTurn(old, now) || oneForOne(old, now); }

// The signs that go and come between two texts, as changes to the first, which begins at `at`; all of it when too much is new
export function steps(old, now, at = 0) {
  let a = 0, z = 0;
  while (a < old.length && old[a] === now[a]) a++;
  while (z < Math.min(old.length, now.length) - a && old.at(-1 - z) === now.at(-1 - z)) z++;
  const x = old.slice(a, old.length - z), y = now.slice(a, now.length - z), all = [{ from: at + a, to: at + a + x.length, insert: y }], been = [];
  if (!x || !y) return x || y ? all : [];
  // (the shortest way from one to the other: v[k] is how far into x each path came that has taken k letters more out than in)
  const v = { 1: 0 };
  for (let d = 0, done = false; !done; d++) {
    if (d > 400) return all;
    been.push({ ...v });
    for (let k = -d; k <= d && !done; k += 2) {
      let i = k === -d || (k !== d && v[k - 1] < v[k + 1]) ? v[k + 1] : v[k - 1] + 1;
      while (i < x.length && i - k < y.length && x[i] === y[i - k]) i++;
      v[k] = i; done = i >= x.length && i - k >= y.length;
    }
  }
  const out = [];
  for (let d = been.length - 1, i = x.length, k = i - y.length; d > 0; d--) {
    const w = been[d], up = k === -d || (k !== d && w[k - 1] < w[k + 1]), p = up ? w[k + 1] : w[k - 1];
    out.unshift(up ? { from: at + a + p, insert: y[p - k - 1] } : { from: at + a + p, to: at + a + p + 1 });
    k += up ? 1 : -1;
  }
  return out;
}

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
