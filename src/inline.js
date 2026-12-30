// A line of markdown as its words and their styles, and back: "a **b**" is "a b" with a bold b. Only text in and out (no
// editor: styles.js has that side), read by the same rules as everywhere else (marks.js).
//
// The one rule: what is written reads back as the same words with the same styles, and a line that can not keep to it is
// not taken apart: it stays the text it is in the file, marks and all. The same for a line that would be another kind of
// line without its marks (**# Title**, **@ 9:00**).
import { MARK, escapable, parseMarks } from "./marks.js";
import { QUOTE, isPhoto, linkSpans as links_, tagSpans } from "./blocks.js";
import { cleanMarks } from "./clean.js";
import { PRIVATE } from "./private.js";

export const STRONG = 1, EM = 2, STRIKE = 4, CODE = 8;
export const BITS = { strong: STRONG, em: EM, strike: STRIKE, code: CODE };
const KINDS = ["strike", "strong", "em"];
const linkSpans = (text) => links_(text, true);       // (all of this is for marks that are never shown, also while that is being switched off)
const LONG = 20000;            // a line longer than this in the file is left as it is (as the page leaves it undrawn)

// ---------------- the kinds of line ----------------
export const ENTRY = /^@ ?(\d{1,2}:\d{2})\s*$/;        // a line that is only a time starts the next entry of a day
export const TASK = /^(\s*)- \[( |x|X)\]\s?/;
export const NOTE = /^~(?!~)\s*/;             // a note under the date (not ~~struck~~ words)
export const CALLOUT = /^(?:\s*(?=>\s*\[!private))?>\s*\[!(feel|memory|q|private)\]\s?/i;       // (a private line as src/private.js knows it)
export const LIST = /^(\s*)([-*+]|\d{1,3}[.)]|[a-z][.)])(\s+)/;
// Without marks one space ends a heading's and a note's: a further one is of the words, where it can be seen, and a ~ is a
// letter until its space. (src/lines.js hides the same)
const HEAD = /^#{1,3}\s/, WRITTEN = /^~(?!~)\s/;
export const headOf = (t) => (cleanMarks() ? HEAD : /^#{1,3}\s+/).exec(t);
export const noteOf = (t) => (cleanMarks() ? WRITTEN : NOTE).exec(t);
const PAUSE = /^-{3,}\s*$/, ROW = /^ {0,3}\|/, FENCE = /^ {0,3}(?:`{3,}[^`]*$|~{3,})/;
// { kind, start: where its own words begin, -1 for a line whose text is never styled }
export function kindOf(t) {
  if (!t.trim()) return { kind: "blank", start: 0 };
  const p = PRIVATE.exec(t);               // (its mark is no word: nothing styles it, or the day would not be private any more)
  if (p) return { kind: "private", start: p[0].length };
  if (ROW.test(t)) return { kind: "row", start: -1 };
  if (isPhoto(t)) return { kind: "photo", start: -1 };
  if (ENTRY.test(t)) return { kind: "entry", start: -1 };
  if (PAUSE.test(t)) return { kind: "pause", start: -1 };
  if (FENCE.test(t)) return { kind: "fence", start: -1 };
  let m = CALLOUT.exec(t);
  if (m) { const kind = m[1].toLowerCase(); return { kind, start: kind === "memory" ? -1 : m[0].length }; }
  for (const [kind, re] of [["quote", QUOTE], ["task", TASK], ["list", LIST], ["head", HEAD], ["note", WRITTEN]]) {
    if ((m = re.exec(t))) return { kind, start: m[0].length };
  }
  return { kind: "text", start: 0 };
}
const sameKind = (a, b) => { const x = kindOf(a), y = kindOf(b); return x.kind === y.kind && x.start === y.start && a.slice(0, x.start) === b.slice(0, y.start); };

// ---------------- styles as runs [{ from, to, bits }] and as one number for each character ----------------
export function toBits(length, runs, by = 0) {
  const b = new Uint8Array(length);
  for (const r of runs) b.fill(r.bits, Math.max(0, r.from - by), Math.max(0, r.to - by));
  return b;
}
export function toRuns(bits, by = 0) {
  const out = [];
  for (let i = 0; i < bits.length;) {
    let j = i + 1;
    while (j < bits.length && bits[j] === bits[i]) j++;
    if (bits[i]) out.push({ from: i + by, to: j + by, bits: bits[i] });
    i = j;
  }
  return out;
}
export const sameRuns = (a, b) => a.length === b.length && a.every((r, i) => r.from === b[i].from && r.to === b[i].to && r.bits === b[i].bits);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const none = (bits) => bits.every((x) => !x);
const SIGN = /[*_~`]/;

// ---------------- reading ----------------
// The words of a line's own text (after a bullet or a #) and their styles: { text, bits }; null when its links would not
// be the same without the marks.
function readBody(md) {
  if (!SIGN.test(md)) return { text: md, bits: new Uint8Array(md.length) };
  const links = linkSpans(md), { spans, code, escapes } = parseMarks(md, links);
  if (!spans.length && !code.length && !escapes.length) return { text: md, bits: new Uint8Array(md.length) };
  const gone = new Uint8Array(md.length), styles = new Uint8Array(md.length);
  for (const { a, z, n, kind } of spans) { gone.fill(1, a, a + n); gone.fill(1, z - n, z); for (let i = a + n; i < z - n; i++) styles[i] |= BITS[kind]; }
  for (const { a, z } of code) { gone[a] = gone[z - 1] = 1; for (let i = a + 1; i < z - 1; i++) styles[i] |= CODE; }
  for (const { a, n } of escapes) gone.fill(1, a, a + Math.ceil(n / 2));
  let text = "", to = 0, l = 0;
  const bits = new Uint8Array(md.length), at = [];
  for (let i = 0; i < md.length;) {
    if (i === links[l]?.from) { at.push(to); l++; }
    if (gone[i]) { i++; continue; }
    let z = i;
    while (z < md.length && !gone[z] && (z === i || z !== links[l]?.from)) bits[to++] = styles[z++];
    text += md.slice(i, z); i = z;
  }
  const now = linkSpans(text);
  if (now.length !== links.length || now.some((x, i) => x.from !== at[i] || x.to - x.from !== links[i].to - links[i].from)) return null;
  return { text, bits: bits.slice(0, to) };
}
const plain = (text) => ({ text, runs: [] });
function apart(md) {
  if (!SIGN.test(md) || md.length > LONG) return plain(md);
  const { start } = kindOf(md);
  if (start < 0) return plain(md);
  const r = readBody(md.slice(start));
  if (!r) return plain(md);
  const text = md.slice(0, start) + r.text;
  return text === md ? plain(md) : sameKind(text, md) ? { text, runs: toRuns(r.bits, start) } : plain(md);
}
// One line of a file: { text, runs }. A line that is left as it is has no runs, and its text is the line.
export const readLine = remember((md) => {
  const r = apart(md);
  return r.text === md || writeLine(r.text, r.runs) !== null ? r : plain(md);
}, (md) => md);
// Whether a line stands on the page as it does in the file, marks and all: letters put into it are markdown too
export function isRaw(text) {
  if (!SIGN.test(text)) return false;
  if (text.length > LONG) return true;
  if (readLine(text).text !== text) return false;
  const body = text.slice(Math.max(0, kindOf(text).start)), { spans, code, escapes } = parseMarks(body, linkSpans(body));
  return !!(spans.length || code.length || escapes.length);
}
// A piece out of the middle of a line, where nothing it starts with is a bullet or a #
export function readPiece(md) {
  const r = md.length > LONG ? null : readBody(md);
  return r && writeBody(r.text, r.bits) !== null ? { text: r.text, runs: toRuns(r.bits) } : plain(md);
}

// ---------------- writing ----------------
// The text in pieces that marks can stand between: letters of one look, a sign or a backslash, a piece of code, a link.
// Null when a style ends inside a letter, a link or code.
const LETTERS = /[^*_~`\\]+/y;
const halved = (text, i) => i > 0 && /[\udc00-\udfff]/.test(text[i] || "") && /[\ud800-\udbff]/.test(text[i - 1]);      // (between the two halves of a sign)
function units(text, bits) {
  const links = linkSpans(text), us = [];
  for (let i = 0, l = 0; i < text.length;) {
    let z, solid = null;
    if (links[l]?.from === i) { z = links[l].to; solid = "link"; if (bits[i] & CODE) return null; }
    else if (bits[i] & CODE) { solid = "code"; z = i + 1; while (z < text.length && bits[z] === bits[i]) z++; if (bits[z] & CODE || halved(text, z) || halved(text, i)) return null; }
    else {
      LETTERS.lastIndex = i;
      z = LETTERS.test(text) ? Math.min(LETTERS.lastIndex, links[l]?.from ?? Infinity) : i + 1;
      for (let k = i + 1; k < z; k++) if (bits[k] !== bits[i]) { z = k; break; }
      const c = text.charCodeAt(z);
      if (c >= 0x300 && bits[z] !== bits[i] && !/\s/.test(text[z - 1]) && ((c >= 0xdc00 && c <= 0xdfff) || /^\p{M}/u.test(text.slice(z, z + 2)))) return null;
    }
    if (solid === "link") for (let k = i + 1; k < z; k++) if (bits[k] !== bits[i]) return null;
    const s = text.slice(i, z);
    us.push({ s, bits: bits[i], solid });
    if (solid === "link") l++;
    i = z;
  }
  return us;
}
// Their marks put between them, nested in one of the orders that are possible.
function marked(us, order, em) {
  const out = [], stack = [], lasts = (k, b) => { let n = k; while (n < us.length && us[n].bits & b) n++; return n; };
  const mark = (kind) => out.push({ s: kind === "em" ? em : MARK[kind], mark: true });
  for (let k = 0; k <= us.length; k++) {
    const need = us[k] ? us[k].bits & ~CODE : 0;
    while (stack.some((s) => !(need & BITS[s]))) mark(stack.pop());
    const news = order.filter((s) => need & BITS[s] && !stack.includes(s));
    if (news.length > 1) { const ends = new Map(news.map((s) => [s, lasts(k, BITS[s])])); news.sort((x, y) => ends.get(y) - ends.get(x)); }
    for (const s of news) { mark(s); stack.push(s); }
    if (!us[k]) break;
    if (us[k].solid === "code") out.push({ s: "`" + us[k].s + "`", code: true });
    else out.push({ s: us[k].s, sign: !us[k].solid && SIGN.test(us[k].s[0]) });
  }
  return out;
}
// The marks and letters as one text, with a backslash before the signs in `esc` and those doubled that stand before a sign.
// at: which of `ts` each place of the text is.
function spelled(ts, esc) {
  let md = "", back = 0;
  const at = [];
  ts.forEach((t, i) => {
    const more = ts[i + 1], next = t.s[1] ?? (esc.has(i + 1) ? "\\" : more?.s[0]);
    if (back && SIGN.test(t.s[0]) && (esc.has(i) || escapable(t.s[0], next))) { md += "\\".repeat(back); }
    if (esc.has(i)) md += "\\";
    at[md.length] = i;
    md += t.s;
    back = t.s === "\\" ? back + 1 : 0;
  });
  return { md, at };
}
const canEscape = (ts, esc, i) => ts[i].s[0] !== "~" || (ts[i + 1]?.s[0] === "~" && !esc.has(i + 1));
const writeBody = remember((text, bits) => {
  const us = units(text, bits);
  if (!us) return null;
  const right = (md) => { const r = readBody(md); return !!r && r.text === text && same(r.bits, bits); };
  if (none(bits) && right(text)) return text;
  const tries = none(bits) ? [[KINDS, "*"]] : [[KINDS, "*"], [["strike", "em", "strong"], "*"], [["em", "strong", "strike"], "*"], [KINDS, "_"], [["em", "strong", "strike"], "_"]];
  for (const [order, em] of tries) {
    const ts = marked(us, order, em), esc = new Set(), signs = ts.flatMap((t, i) => (t.sign ? [i] : []));
    // a letter that would be taken for part of the mark beside it
    for (const i of signs) if ([ts[i - 1], ts[i + 1]].some((m) => m && (m.mark || m.code) && m.s[0] === ts[i].s) && canEscape(ts, esc, i)) esc.add(i);
    const beside = [...esc];
    for (let n = 0; ; n++) {
      const { md, at } = spelled(ts, esc);
      if (right(md)) {
        for (const i of beside.length > 12 ? [] : beside) { esc.delete(i); if (!right(spelled(ts, esc).md)) esc.add(i); }
        return spelled(ts, esc).md;
      }
      // the first letter that is read as a mark is one no more
      const { spans, code } = parseMarks(md, linkSpans(md)), taken = [];
      for (const s of spans) for (let k = 0; k < s.n; k++) taken.push(s.a + k, s.z - s.n + k);
      for (const c of code) taken.push(c.a, c.z - 1);
      const i = taken.sort((a, b) => a - b).map((p) => at[p]).find((k) => ts[k]?.sign && !esc.has(k) && canEscape(ts, esc, k));
      if (i !== undefined && n < 40) { esc.add(i); continue; }
      const left = signs.toReversed().filter((k) => !esc.has(k) && canEscape(ts, esc, k));
      if (!left.length) break;
      for (const k of left) if (canEscape(ts, esc, k)) esc.add(k);
    }
  }
  return null;
}, (text, bits) => `${text}\n${keyOf(bits)}`);
const keyOf = (bits) => (none(bits) ? "" : toRuns(bits).map((r) => `${r.from},${r.to},${r.bits}`).join(" "));

// One line written: its markdown, or null where no markdown says exactly this. (What `fit` gives can always be written.)
export function writeLine(text, runs) {
  if (text.length > LONG) return runs.length ? null : text;
  const md = written(text, runs);
  return md !== null && md !== text && md.length > LONG ? null : md;
}
// The same, however long it comes out
function written(text, runs) {
  if (!runs.length && !SIGN.test(text)) return text;
  const { start } = kindOf(text);
  if (!runs.length && text.length <= LONG && readLine(text).text === text) return text;
  if (start < 0) return runs.length ? null : text;
  if (runs.some((r) => r.from < start)) return null;
  const body = writeBody(text.slice(start), toBits(text.length - start, runs, start));
  return body === null ? null : sameKind(text.slice(0, start) + body, text) ? text.slice(0, start) + body : null;
}
// A piece of a line, to be read with readPiece. Its styles are cut where it is; those that can not be written are let go.
export function writePiece(text, runs) {
  const bits = toBits(text.length, runs);
  return writeBody(text, bits) ?? writeBody(text, fitted(text, bits, 0, 0, text.length, (b) => writeBody(text, b) !== null)) ?? text;
}
// Whether the styles of a line reach over what makes it another kind of line (a time, a #, a bullet)
export function overMark(text, bits) {
  const { start } = kindOf(text);
  for (let i = start < 0 ? text.length : start; i-- > 0;) if (bits[i] && !/\s/.test(text[i])) return true;
  return false;
}
// The markdown of a line where it can not be shown without: with its marks as letters it stays what it was. That is one
// with styled words that come to its start and would be a time, a title or a bullet there, one too long to be read, and one
// in a block of code.
export const withMarks = (text, bits) => (overMark(text, bits) ? null : written(text, toRuns(bits))) ?? writePiece(text, toRuns(bits));
export const tooLong = (text, runs) => text.length > LONG || (text.length * 8 > LONG && (written(text, runs)?.length ?? 0) > LONG);

// ---------------- styles that can be written ----------------
// The styles nearest to `bits` that this line can have. Where markdown can not say them (part of a word to part of another
// in italics), those at from…to take the whole word, then all up to the nearest spaces, and only then go.
export function fit(text, bits, from = 0, to = text.length) {
  if (none(bits)) return bits;
  const { start } = kindOf(text);
  if (start < 0 || text.length > LONG) return new Uint8Array(text.length);
  return fitted(text, bits, start, from, to, (b) => writeLine(text, toRuns(b)) !== null);
}
function fitted(text, was, start, from, to, can) {
  const links = linkSpans(text.slice(start)).map((l) => ({ from: l.from + start, to: l.to + start }));
  const bits = tidy(text, was, start, links);
  if (can(bits)) return bits;
  const grow = [word, chunk], all = stretches(bits);
  const near = all.filter((s) => s.bit !== CODE && s.a <= to && s.z >= from);
  for (const g of grow) {
    const b = bits.slice();
    for (const s of near) put(b, ...g(text, s.a, s.z), s.bit);
    const t = tidy(text, b, start, links);
    if (can(t)) return t;
  }
  // All the others at once, as they were; where that can not be, half of them, and so on: a line may have hundreds, and each
  // try reads all of it. Then those at the change, one by one.
  let done = new Uint8Array(text.length), tries = 300;
  const add = (list, g = (t, a, z) => [a, z]) => {
    const b = done.slice();
    for (const s of list) put(b, ...g(text, s.a, s.z), s.bit);
    const t = tidy(text, b, start, links);
    return tries-- > 0 && can(t) && !!(done = t);
  };
  const one = (s) => add([s]) || (s.bit !== CODE && grow.some((g) => add([s], g)));
  const some = (list) => {
    if (!list.length || add(list)) return;
    if (list.length === 1) { one(list[0]); return; }
    const half = list.length >> 1;
    some(list.slice(0, half)); some(list.slice(half));
  };
  const at = new Set(near);
  some(all.filter((s) => !at.has(s)));
  near.forEach(one);
  return done;
}
const put = (bits, a, z, bit) => { for (let i = a; i < z; i++) bits[i] |= bit; };
// every style by itself: { a, z, bit }, from left to right
function stretches(bits) {
  const out = [];
  for (const bit of [STRONG, EM, STRIKE, CODE]) {
    for (let i = 0; i < bits.length;) {
      if (!(bits[i] & bit)) { i++; continue; }
      let z = i;
      while (z < bits.length && bits[z] & bit) z++;
      out.push({ a: i, z, bit }); i = z;
    }
  }
  return out.sort((x, y) => x.a - y.a || y.z - x.z);
}
const WORDY = /[\p{L}\p{M}\p{N}]/u;
export function word(text, a, z) {
  const inside = (i) => i >= 0 && i < text.length && (WORDY.test(text[i]) || /[\ud800-\udfff]/.test(text[i]) || (/['’_]/.test(text[i]) && WORDY.test(text[i - 1] || "") && WORDY.test(text[i + 1] || "")));
  if (inside(a)) while (inside(a - 1)) a--;
  if (inside(z - 1)) while (inside(z)) z++;
  return [a, z];
}
export function chunk(text, a, z) {
  while (a > 0 && !/\s/.test(text[a - 1])) a--;
  while (z < text.length && !/\s/.test(text[z])) z++;
  return [a, z];
}
// No style on a bullet, on the space at its end, on half a link or half a letter; no code in a link; a ` ends the code it is in.
function tidy(text, was, start, links) {
  const bits = was.slice(), blank = (i) => /\s/.test(text[i]);
  bits.fill(0, 0, start);
  for (const l of links) { let b = 0; for (let i = l.from; i < l.to; i++) b |= bits[i]; bits.fill(b & ~CODE, l.from, l.to); }
  for (let i = start; i < text.length; i++) {
    if (bits[i] & CODE) {
      let z = i, all = 0;
      while (z < text.length && bits[z] & CODE && text[z] !== "`") all |= bits[z++];
      if (halved(text, z)) z++;
      if (halved(text, i)) i--;
      bits.fill(all, i, z);
      if (text[z] === "`" && bits[z] & CODE) { let k = z; while (k < text.length && bits[k] & CODE) bits[k++] &= ~CODE; }
      i = Math.max(i, z - 1);
      continue;
    }
    // (an accent or the second half of a sign goes with its letter)
    if (i > start && !(bits[i - 1] & CODE) && !blank(i - 1) && (/[\udc00-\udfff]/.test(text[i]) || /^\p{M}/u.test(text.slice(i, i + 2)))) bits[i] = bits[i - 1];
  }
  for (let i = start; i < text.length;) {
    if (!blank(i) || bits[i] & CODE) { i++; continue; }
    let z = i;
    while (z < text.length && blank(z) && !(bits[z] & CODE)) z++;
    const both = (i > start ? bits[i - 1] : 0) & (z < text.length ? bits[z] : 0) & ~CODE;
    for (; i < z; i++) bits[i] &= both;
  }
  return bits;
}

// ---------------- putting a style on ----------------
// What a key acts on in from…to: the words there, without the spaces at the ends; a tag, a link and code whole. Null for
// nothing to style, and for a place inside code or an address.
export function reach(text, bits, start, from, to) {
  const body = text.slice(start), links = linkSpans(body), tags = tagSpans(body, links);
  from = Math.max(from, start); to = Math.min(to, text.length);
  for (const t of tags) if (t.from + start < to && t.to + start > from) { from = Math.min(from, t.from + start); to = Math.max(to, t.to + start); }
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  if (from >= to) return null;
  const whole = [...links.map((l) => ({ a: l.from + start, z: l.to + start, part: l.named })), ...stretches(bits).filter((s) => s.bit === CODE).map((s) => ({ ...s, part: false }))];
  for (const { a, z, part } of whole) {
    if (a >= to || z <= from) continue;
    if (!part && from >= a && to <= z && (from > a || to < z)) return null;
    from = Math.min(from, a); to = Math.max(to, z);
  }
  return [from, to];
}
// Whether all the words of `targets` have the style
export const styled = (text, bits, targets, bit) => targets.every(([a, z]) => { for (let i = a; i < z; i++) if (!(bits[i] & bit) && !/\s/.test(text[i])) return false; return true; });
// The line's styles with one more, or one less, on `targets`, or null when nothing there can take it. Where the words alone
// can not have it (see fit), whole words are taken, then all up to the nearest spaces.
export function restyled(text, was, targets, bit, on) {
  for (const g of [(t, a, z) => [a, z], word, chunk]) {
    const bits = was.slice();
    for (const t of targets) { const [a, z] = g(text, ...t); for (let i = a; i < z; i++) bits[i] = on ? bits[i] | bit : bits[i] & ~bit; }
    const { start } = kindOf(text), now = tidy(text, bits, start, linkSpans(text.slice(start)).map((l) => ({ from: l.from + start, to: l.to + start })));
    if (writeLine(text, toRuns(now)) !== null && targets.every((t) => !on || styled(text, now, [t], bit))) return now;
  }
  return null;
}

// ---------------- the marks someone types ----------------
// The sign just written before p closes a mark: { from, cuts: the marks that go, each by itself, [from, to], bits: how the
// letters between them look then, from `from` to p }, or null. Only marks that stand there as letters count, and only those
// that end here: any other stays what it is. Behind an opening ` nothing is a mark until it is closed: that is code.
export function closed(text, runs, p) {
  const c = text[p - 1], { start } = kindOf(text);
  if (start < 0 || p <= start || !SIGN.test(c) || text[p] === c) return null;
  const body = text.slice(start), q = p - start, bits = toBits(body.length, runs, start);
  if (bits[q - 1] & CODE) return null;
  const links = linkSpans(body), code = stretches(bits).filter((s) => s.bit === CODE).map((s) => ({ from: s.a, to: s.z }));
  const solid = [...links, ...code].sort((x, y) => x.from - y.from), read = parseMarks(body, solid);
  let a, z, n = 0, cuts, spans;
  if (c !== "`" && openTick(body, q, solid, read.code)) return null;
  if (c === "`") {
    const s = read.code.find((x) => x.z === q);
    if (!s || body[s.a - 1] === "`") return null;
    a = s.a; z = q; cuts = [[a, a + 1], [z - 1, z]];
  } else {
    const ends = read.spans.filter((s) => s.z <= q && s.z > q - 3 && body.slice(s.z, q) === c.repeat(q - s.z)).sort((x, y) => x.z - y.z);
    for (const s of ends) { n += s.n; a = s.a; z = s.z; }
    let long = 0;
    while (body[q - 1 - long] === c) long++;
    // (not the first of two that close, nor when more of them stand before the words)
    if (!n || z !== q || long !== n || body[a - 1] === c) return null;
    spans = ends;
    cuts = ends.flatMap((s) => [[s.a, s.a + s.n], [s.z - s.n, s.z]]).sort((x, y) => x[0] - y[0]);
  }
  // (code looks one way from end to end)
  const next = [], all = spans ? 0 : bits.slice(a + 1, z - 1).reduce((x, y) => x & y, 15) | CODE;
  let words = "";
  for (let i = a, k = 0; i < q; i++) {
    if (i >= cuts[k]?.[0]) { i = cuts[k++][1] - 1; continue; }
    words += body[i];
    next.push(spans ? spans.reduce((b, s) => (i > s.a && i < s.z ? b | BITS[s.kind] : b), bits[i]) : all);
  }
  const now = text.slice(0, start + a) + words + text.slice(p), look = new Uint8Array(now.length);
  look.set(toBits(start + a, runs), 0); look.set(next, start + a); look.set(toBits(text.length - p, runs, p), start + a + words.length);
  if (!sameKind(now, text) || writeLine(now, toRuns(look)) === null) return null;
  return { from: start + a, cuts: cuts.map(([f, t]) => [f + start, t + start]), bits: Uint8Array.from(next) };
}
// Whether a ` before q has begun a piece of code that is not closed yet. (Not one alone among spaces, or in a word: don`t)
function openTick(body, q, solid, code) {
  for (let i = body.indexOf("`"); i >= 0 && i < q; i = body.indexOf("`", i + 1)) {
    if (/\s|`/.test(body[i + 1] ?? " ") || WORDY.test(body[i - 1] || "") || solid.some((s) => i >= s.from && i < s.to)) continue;
    if (!code.some((s) => i >= s.a && i < s.z && s.z <= q)) return true;
  }
  return false;
}

// The last few thousand answers, for lines that are read or written again unchanged
function remember(f, key) {
  const known = new Map();
  return (...args) => {
    const k = key(...args);
    if (known.has(k)) return known.get(k);
    const v = f(...args);
    if (known.size > 4000) known.clear();
    known.set(k, v);
    return v;
  };
}
