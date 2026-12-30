// Bold, italic, struck and code in one line of text: where the marks are, and how to put them on or take them off.
// Only text in and out (no editor), so what the page draws (app.js) and what the keys write (format.js) always agree.
export const MARK = { strong: "**", em: "*", strike: "~~" };
const BIT = { strong: 1, em: 2, strike: 4 }, KINDS = ["strike", "strong", "em"];

const LETTER = /\p{L}/u, WORD = /[\p{L}\p{N}]/u, ACCENT = /\p{M}/u;
const blank = (c) => c === undefined || /\s/.test(c);

// The marks of a line, nested as in markdown: spans { a, z, n: how long each mark is, kind } and code { a, z }.
// `links` are the line's links (linkSpans); their addresses are never marks. While someone writes at `at`, a mark closes
// there after a space too, or the bold would go off between any two words.
export function parseMarks(text, links = [], at = -1) {
  const { code, escapes } = codeAndEscapes(text, links), spans = [], runs = [];
  const solid = [...code, ...links.map((l) => ({ a: l.from, z: l.to }))].sort((x, y) => x.a - y.a);
  for (let i = 0, s = 0, e = 0; i < text.length;) {
    while (solid[s] && solid[s].z <= i) s++;
    if (solid[s] && solid[s].a <= i) { i = solid[s].z; continue; }
    while (escapes[e] && escapes[e].a < i) e++;
    if (escapes[e]?.a === i) { i += escapes[e].n + (escapes[e].letter ? 1 : 0); continue; }
    const c = text[i];
    if (c !== "*" && c !== "_" && c !== "~") { i++; continue; }
    let j = i + 1;
    while (text[j] === c && !(solid[s]?.a <= j)) j++;
    const opens = !blank(text[j]), closes = !blank(text[i - 1]) || (i === at && i > 0 && !(opens && WORD.test(text[j])));
    runs.push({ c, a: i, z: j, len: j - i, lo: i, hi: j, opens, closes });
    i = j;
  }
  let open = [];
  for (const r of runs) {
    while (r.closes && r.hi > r.lo) {
      let k = open.length - 1;
      while (k >= 0 && !pairs(text, open[k], r)) k--;
      if (k < 0) break;
      const o = open[k], n = size(o, r);
      spans.push({ a: o.hi - n, z: r.lo + n, n, kind: r.c === "~" ? "strike" : n === 2 ? "strong" : "em" });
      o.hi -= n; r.lo += n;
      open.length = o.hi > o.lo ? k + 1 : k;       // whatever opened in between was never closed: plain characters
    }
    if (r.opens && r.hi > r.lo) open.push(r);
  }
  return { spans, code, escapes };
}
// Where the pieces of code are, and the backslashes that stand right before a sign a mark could be made of: { a, n: how
// many they are, letter: the sign after them is a letter }. An odd number of them makes the sign a letter; two of them are
// one that is shown. Everywhere else, and in code and links, a backslash is a letter like any other.
function codeAndEscapes(text, links) {
  const code = [], escapes = [], ticks = text.includes("`");
  if (!ticks && !text.includes("\\")) return { code, escapes };
  for (let i = 0, l = 0, from = 0; i < text.length; i++) {
    while (links[l] && links[l].to <= i) l++;
    const c = text[i], inLink = links[l] && links[l].from <= i;
    if (c === "\\" && !inLink) {
      let j = i + 1;
      while (text[j] === "\\") j++;
      if (escapable(text[j], text[j + 1])) {
        const letter = (j - i) % 2 === 1;
        escapes.push({ a: i, n: j - i, letter });
        i = letter ? j : j - 1;
      } else i = j - 1;
    } else if (c === "`" && i >= from) {
      const z = text.indexOf("`", i + 1) + 1;
      if (!z) { from = text.length; continue; }
      if (z === i + 2) continue;
      if (links.some((k) => i < k.to && z > k.from)) from = z; else { code.push({ a: i, z }); i = z - 1; }
    }
  }
  return { code, escapes };
}
// (one ~ alone is never a mark)
export const escapable = (c, next) => c === "*" || c === "_" || c === "`" || (c === "~" && next === "~");
const size =(o, r) => Math.min(2, o.hi - o.lo, r.hi - r.lo);
function pairs(text, o, r) {
  if (o.c !== r.c) return false;
  const n = size(o, r);
  if (o.c === "~") return n === 2;
  if ((o.closes || r.opens) && (o.len + r.len) % 3 === 0 && (o.len % 3 || r.len % 3)) return false;     // (markdown's own rule)
  if (n === 2) return true;
  // one * or _ next to a letter or a number is most often not a mark: 2*3*4, snake_case, f*** this s*** …
  const before = text[o.a - 1] ?? " ", after = text[r.z] ?? " ";
  if (!WORD.test(before) && !WORD.test(after)) return true;
  // … but part of one word can be in italics
  return o.c === "*" && [before, after].every((c) => LETTER.test(c) || !WORD.test(c)) && !/\s/.test(text.slice(o.z, r.a));
}
// The line cut into pieces, each one mark or text of one look: [{ a, z, cls }], cls null for the marks themselves
// (`open`: the mark before the words, not the one after them; `of`: the piece with its marks, [a, z]).
export function markPieces(text, links, at) {
  const { spans, code } = parseMarks(text, links, at);
  const cuts = new Set(), marks = [];
  for (const { a, z, n } of [...spans, ...code.map((c) => ({ ...c, n: 1 }))]) {
    for (const p of [a, a + n, z - n, z]) cuts.add(p);
    marks.push([a, { open: true, of: [a, z] }], [z - n, { open: false, of: [a, z] }]);
  }
  const ps = [...cuts].sort((x, y) => x - y), out = [], isMark = new Map(marks);
  const turns = new Map(), on = { code: 0, em: 0, strike: 0, strong: 0 };       // where each style starts and stops
  const turn = (p, kind, by) => (turns.get(p) || turns.set(p, []).get(p)).push([kind, by]);
  for (const { a, z, n, kind } of spans) { turn(a + n, kind, 1); turn(z - n, kind, -1); }
  for (const { a, z } of code) { turn(a + 1, "code", 1); turn(z - 1, "code", -1); }
  for (let i = 0; i + 1 < ps.length; i++) {
    const a = ps[i], z = ps[i + 1];
    for (const [kind, by] of turns.get(a) || []) on[kind] += by;
    if (isMark.has(a)) { out.push({ a, z, cls: null, ...isMark.get(a) }); continue; }
    const cls = Object.keys(on).filter((k) => on[k]).map((k) => `cm-${k}`).join(" ");
    if (cls) out.push({ a, z, cls });
  }
  return out;
}
// A sign with a backslash before it is a letter, and shown without: put out of the way while marks are taken out of a text
// in other ways than parseMarks', and then back. (server.py, first_words, does the same)
const SIGNS = "*_~`";
export const hideSigns = (text) => text.replace(/\\([*_~`])/g, (_, c) => String.fromCharCode(0xe000 + SIGNS.indexOf(c)));
export const showSigns = (text) => text.replace(/[\ue000-\ue003]/g, (c) => SIGNS[c.charCodeAt(0) - 0xe000]);
// The text without its marks.
export function unmarked(text, links) {
  let out = "", at = 0;
  for (const p of markPieces(text, links)) if (p.cls === null) { out += text.slice(at, p.a); at = p.z; }
  return out + text.slice(at);
}

// ---------------- putting marks on and taking them off ----------------
// The line as its characters, each with the styles it has (bits). The marks are the gaps between them. A piece of code
// and a link are one character: they are marked whole or not at all.
function charsOf(text, links, at) {
  const { spans, code } = parseMarks(text, links, at);
  const skip = new Uint8Array(text.length + 1), bits = new Uint8Array(text.length + 1);
  for (const { a, z, n, kind } of spans) {
    for (let i = 0; i < n; i++) skip[a + i] = skip[z - 1 - i] = 1;
    for (let i = a + n; i < z - n; i++) bits[i] |= BIT[kind];
  }
  const solid = new Map([...code.map((c) => [c.a, { z: c.z, solid: "code" }]), ...links.map((l) => [l.from, { z: l.to, solid: l.named ? "link" : "address" }])]);
  const cs = [];
  for (let i = 0; i < text.length;) {
    if (skip[i]) { i++; continue; }
    const s = solid.get(i);
    let z = s ? s.z : i + String.fromCodePoint(text.codePointAt(i)).length;
    if (!s && !blank(text[i])) while (text.charCodeAt(z) >= 0x300 && !skip[z] && ACCENT.test(text[z])) z++;    // an accent typed as its own character
    cs.push({ a: i, z, bits: bits[i], ws: !s && blank(text[i]), solid: s?.solid });
    i = z;
  }
  return { cs, spans };
}
// The characters in from…to that a mark can go on, as [first, last]; null when there are none. Spaces at the ends stay
// out; a tag or a link is taken whole. A place inside code or an address is no place for marks.
function reach(cs, tags, from, to) {
  for (const t of tags) if (t.from < to && t.to > from) { from = Math.min(from, t.from); to = Math.max(to, t.to); }
  let i = cs.findIndex((c) => c.z > from && c.a < to), j = cs.findLastIndex((c) => c.z > from && c.a < to);
  while (i >= 0 && i <= j && cs[i].ws) i++;
  while (j >= i && i >= 0 && cs[j].ws) j--;
  if (i < 0 || i > j) return null;
  if (i === j && (cs[i].solid === "address" || (cs[i].solid === "code" && (from > cs[i].a || to < cs[i].z)))) return null;
  return [i, j];
}
// Which part of a line a key acts on: { targets, on: every word of it has the style already } or null.
export function look(line, ranges, kind) {
  const { cs } = charsOf(line.text, line.links), targets = ranges.map(([f, t]) => reach(cs, line.tags, f, t)).filter(Boolean);
  if (!targets.length) return null;
  return { on: targets.every(([i, j]) => cs.slice(i, j + 1).every((c) => c.ws || c.bits & BIT[kind])) };
}
// Puts a style on (or takes it off) the text in `ranges` of a line { text, links, tags }. Returns { changes, spots:
// where each range's words are, in the old text }, or null when nothing there can take it.
export function restyle(line, ranges, kind, on, at) {
  const { text, links, tags } = line, was = charsOf(text, links, at), bit = BIT[kind];
  const targets = ranges.map(([f, t]) => reach(was.cs, tags, f, t)).filter(Boolean);
  if (!targets.length) return null;
  // Written as markdown and read again, the words must have exactly these styles. Where they would not (part of a word
  // to part of another in italics), whole words are taken, then all up to the nearest spaces.
  const words = targets.map(([i, j]) => [wordAt(was.cs, text, i)?.[0] ?? i, wordAt(was.cs, text, j)?.[1] ?? j]);
  const chunks = targets.map(([i, j]) => { while (i && !was.cs[i - 1].ws) i--; while (was.cs[j + 1]?.ws === false) j++; return [i, j]; });
  for (const ts of [targets, words, chunks]) {
    for (const [order, apart] of [[KINDS], [["strike", "em", "strong"]], [["em", "strong", "strike"]], [KINDS, true]]) {
      const changes = write(text, was, ts, bit, on, order, apart);
      if (changes) return { changes, spots: ts.map(([i, j]) => [was.cs[i].a, was.cs[j].z]) };
    }
  }
  return null;

  function write(text, { cs, spans }, ts, bit, on, order, apart) {
    const bits = cs.map((c) => c.bits);
    for (const [i, j] of ts) for (let k = i; k <= j; k++) bits[k] = on ? bits[k] | bit : bits[k] & ~bit;
    // a space has a style only between two words that have it (`apart`: that have all the same ones)
    for (let k = 0; k < cs.length; k++) {
      if (!cs[k].ws) continue;
      let l = k; while (l < cs.length && cs[l].ws) l++;
      const b = k ? bits[k - 1] : 0, n = l < cs.length ? bits[l] : 0, both = apart && b !== n ? 0 : b & n;
      for (; k < l; k++) bits[k] &= both;
    }
    // only the marks at and around the targets are written anew
    const parts = ts.map(([i, j]) => ({ a: cs[i].a, z: cs[j].z }));
    for (const p of parts) for (let more = true; more;) {
      more = false;
      for (const s of spans) if (s.a <= p.z && s.z >= p.a && (s.a < p.a || s.z > p.z)) { p.a = Math.min(p.a, s.a); p.z = Math.max(p.z, s.z); more = true; }
    }
    const inPart = (c) => !!c && parts.some((p) => c.a >= p.a && c.z <= p.z);
    const lasts = (k, b) => { let n = k; while (n < cs.length && inPart(cs[n]) && bits[n] & b) n++; return n; };
    const changes = [], stack = [];
    let next = "", done = 0;
    for (let k = 0; k <= cs.length; k++) {
      const here = inPart(cs[k]), gap = [k ? cs[k - 1].z : 0, cs[k]?.a ?? text.length];
      if (here || inPart(cs[k - 1])) {
        const need = here ? bits[k] : 0;
        let ins = "";
        while (stack.some((s) => !(need & BIT[s]))) ins += MARK[stack.pop()];
        const news = order.filter((s) => need & BIT[s] && !stack.includes(s)).sort((x, y) => lasts(k, BIT[y]) - lasts(k, BIT[x]));
        for (const s of news) { ins += MARK[s]; stack.push(s); }
        if (ins !== text.slice(...gap)) { changes.push({ from: gap[0], to: gap[1], insert: ins }); next += text.slice(done, gap[0]) + ins; done = gap[1]; }
      }
    }
    next += text.slice(done);
    const shift = (p) => changes.reduce((n, c) => (c.to <= p ? n + c.insert.length - (c.to - c.from) : n), p);
    const now = charsOf(next, links.map((l) => ({ ...l, from: shift(l.from), to: shift(l.from) + l.to - l.from }))).cs;
    return now.length === cs.length && now.every((c, k) => c.ws || c.bits === bits[k]) ? changes : null;
  }
}
// The word around character i, as [first, last]; an apostrophe inside it belongs to it.
function wordAt(cs, text, i) {
  const letter = (k) => !!cs[k] && !cs[k].solid && /^[\p{L}\p{M}\p{N}]/u.test(text.slice(cs[k].a, cs[k].z));
  const inside = (k) => letter(k) || (!!cs[k] && !cs[k].solid && /['’_]/.test(text[cs[k].a]) && letter(k - 1) && letter(k + 1));
  if (!inside(i)) return null;
  let a = i, z = i;
  while (inside(a - 1)) a--;
  while (inside(z + 1)) z++;
  return [a, z];
}

// How long the marks are on each side of p when there is nothing between them (**|**), else 0.
export function emptyPair(text, p, spans) {
  let m = 0;
  const same = () => /[*~]/.test(text[p + m] || "") && text[p + m] === text[p - 1 - m];
  if (!same()) return 0;
  spans ||= parseMarks(text).spans;
  const used = (i) => spans.some((s) => (i >= s.a && i < s.a + s.n) || (i < s.z && i >= s.z - s.n));
  while (same() && !used(p + m) && !used(p - 1 - m)) m++;
  return m;
}
// The styled words p is in, those of the inside first (its marks not included).
export function wordsAt(text, links, p) {
  return parseMarks(text, links, p).spans.filter((s) => p >= s.a + s.n && p <= s.z - s.n).sort((x, y) => y.a - x.a);
}
// A new line at p inside styled words: { left, right: the two lines, each with its own marks and none around nothing,
// open: how long the marks are that the second one starts with, from: where the first of the styles began }, or null where
// p is not in such words.
export function splitMarks(text, links, p) {
  const at = p;
  for (const s of parseMarks(text, links, p).spans) {        // (in the middle of a mark: before or after all of it)
    if (p > s.a && p < s.a + s.n) p = s.a;
    if (p > s.z - s.n && p < s.z) p = s.z;
  }
  const inside = wordsAt(text, links, p);
  let left = text.slice(0, p), right = text.slice(p), open = 0;
  for (const { a, z, n } of inside) {
    const words = left.slice(a + n), rest = right.slice(0, right.length - (text.length - z + n)), after = text.slice(z);
    const w = left.trimEnd().length, b = rest.length - rest.trimStart().length;
    left = words.trim() ? left.slice(0, w) + text.slice(z - n, z) + left.slice(w) : left.slice(0, a) + words;
    right = rest.trim() ? rest.slice(0, b) + text.slice(a, a + n) + rest.slice(b) + text.slice(z - n, z) + after : rest + after;
    open = rest.trim() ? open + n : 0;
  }
  return inside.length || p !== at ? { left, right, open, from: inside.length ? inside.at(-1).a : p } : null;
}

// The marks a text starts and ends with: the spans, those around the most words first.
function outer(text, links) {
  const { spans } = parseMarks(text, links), first = [], last = [];
  for (let p = 0, s; (s = spans.find((x) => x.a === p)); p += s.n) first.push(s);
  for (let p = text.length, s; (s = spans.find((x) => x.z === p)); p -= s.n) last.push(s);
  return { first, last };
}
const length = (spans) => spans.reduce((n, s) => n + s.n, 0);
export const openLength = (text, links) => length(outer(text, links).first);
// The reverse of splitMarks: two lines made one, where a style the first ends with goes on in the second. Returns { n: how
// long the marks are that go, at the end of the first and at the start of the second, gap: the spaces after the former },
// or null when no style does, or the words would not keep theirs.
export function joinMarks(above, below, linksOf) {
  const up = above.trimEnd(), gap = above.length - up.length, { last } = outer(up, linksOf(up)), { first } = outer(below, linksOf(below));
  const looks = (text) => charsOf(text, linksOf(text)).cs.filter((c) => !c.ws).map((c) => c.bits).join(), was = [looks(above), looks(below)].join();
  const kinds = (spans) => spans.map((s) => s.kind).sort().join();
  for (let k = Math.min(first.length, last.length); k > 0; k--) {
    if (kinds(first.slice(0, k)) !== kinds(last.slice(0, k))) continue;
    const n = length(first.slice(0, k)), text = up.slice(0, -n) + above.slice(up.length) + below.slice(n);
    const two = splitMarks(text, linksOf(text), above.length - n);         // (a link cut in two is one again)
    if (looks(text) === was || (two?.left === above && two.right === below)) return { n, gap };
  }
  return null;
}

// What a key does with the cursor at p and nothing selected: { changes, caret (in the new text) }, or null for nothing.
export function atCaret(line, p, kind) {
  const { text, links, tags } = line, mark = MARK[kind], bit = BIT[kind];
  const { cs, spans } = charsOf(text, links, p);
  const style = (from, to, on) => {
    const r = restyle(line, [[from, to]], kind, on, p);
    if (!r) return null;
    const [a, z] = r.spots[0];
    // the cursor stays at its letter: at the end of the words before the marks that close, else after those that open
    const stick = p >= z ? map(r.changes, z, -1) + (p > z ? past(r.changes, z, p) : 0) : map(r.changes, Math.max(p, a), 1);
    return { changes: r.changes, caret: stick };
  };
  for (const c of cs) {
    if (c.solid === "code" && p > c.a && p < c.z) return null;
    if (c.solid === "address" && p >= c.a && p <= c.z) return null;
    if (c.solid === "link" && p >= c.a && p < c.z) {
      if (p > c.a + 1 + links.find((l) => l.from === c.a).label.length) return null;
      return style(c.a, c.z, !(c.bits & bit));
    }
  }

  // an empty pair around the cursor, one style or several: takes this one out, or puts it in too
  const m = emptyPair(text, p, spans);
  for (let i = 0; i < m;) {
    let j = i; while (j < m && text[p + j] === text[p + i]) j++;
    const has = text[p + i] === "~" ? (j - i >= 2 ? ["strike"] : []) : [[], ["em"], ["strong"], ["strong", "em"]][Math.min(j - i, 3)];
    if (has.includes(kind)) {
      const n = mark.length;
      return { changes: [{ from: p - i - n, to: p - i, insert: "" }, { from: p + i, to: p + i + n, insert: "" }], caret: p - n };
    }
    i = j;
  }

  // at the end of marked words: out past the marks, or back in
  const right = cs.findIndex((c) => c.a >= p), r = right < 0 ? cs.length : right, left = cs[r - 1];
  const start = left ? left.z : 0;
  const ends = spans.filter((s) => s.z - s.n >= start && s.z <= (cs[r]?.a ?? text.length) && s.a < start).sort((x, y) => x.z - y.z);
  if (m === 0 && ends.some((s) => s.kind === kind) && p <= ends.at(-1).z) {
    const stops = [{ pos: start, in: ends.map((s) => s.kind) }];
    ends.forEach((s, i) => {
      const o = ends[i + 1];
      // ***both***: either style can be the one that ends first
      if (o && s.n + o.n === 3 && o.a + o.n === s.a && text[s.a] === text[o.a]) stops.push({ pos: s.z - s.n + o.n, in: ends.slice(i).filter((e) => e !== o).map((e) => e.kind) });
      stops.push({ pos: s.z, in: ends.slice(i + 1).map((e) => e.kind) });
    });
    stops.sort((x, y) => x.pos - y.pos);
    const now = stops.findLast((s) => s.pos <= p), inside = now.in.includes(kind);
    const others = (s) => s.in.filter((k) => k !== kind).join();
    const to = stops.filter((s) => s.in.includes(kind) !== inside && (inside ? s.pos > now.pos : s.pos < now.pos));
    const stop = to.find((s) => others(s) === others(now)) || (inside ? to[0] : to.at(-1));
    // spaces written last go out with the cursor
    let w = start; while (w > 0 && blank(text[w - 1])) w--;
    const spaces = inside ? text.slice(w, start) : "";
    return { changes: spaces ? [{ from: w, to: start, insert: "" }, { from: stop.pos, to: stop.pos, insert: spaces }] : [], caret: stop.pos };
  }

  // inside marked words: all of them lose the style
  const hasIt = (k) => !!cs[k] && !!(cs[k].bits & bit);
  const k = hasIt(r - 1) && (hasIt(r) || p <= start) ? r - 1 : hasIt(r) && (p > start || !left || !WORD.test(text.slice(left.a, left.z))) ? r : -1;
  if (k >= 0) {
    let a = k, z = k;
    while (hasIt(a - 1)) a--;
    while (hasIt(z + 1)) z++;
    return style(cs[a].a, cs[z].z, false);
  }
  // on a tag or a word, its ends included
  const tag = tags.find((t) => p >= t.from && p <= t.to), word = wordAt(cs, text, r) || wordAt(cs, text, r - 1);
  if (tag) return style(tag.from, tag.to, true);
  if (word) return style(cs[word[0]].a, cs[word[1]].z, true);
  // nowhere in particular: a pair to write in
  return { changes: [{ from: p, to: p, insert: mark + mark }], caret: p + mark.length };
}
// Where a place in the old text is after the changes; at an insertion, before it (side -1) or after it (side 1).
function map(changes, pos, side) {
  let n = pos;
  for (const c of changes) {
    if (c.to < pos || (c.to === pos && side > 0)) n += c.insert.length - (c.to - c.from);
    else if (c.from < pos) n += (side > 0 ? c.insert.length : 0) - (pos - c.from);
  }
  return n;
}
// A cursor that was already past the closing marks stays past them: how many characters that is.
function past(changes, z, p) {
  const c = changes.find((x) => x.from === z);
  return c ? c.insert.length : p - z;
}
