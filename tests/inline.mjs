// node inline.mjs [how many] [seed]: lines of markdown taken apart and put together (src/inline.js), a few known ones and
// then as many made-up ones as asked. Prints {check: [what went wrong…]} for test_inline.py; an empty list is a pass.
// (what a line's links are is known to blocks.js, which expects a page around it: here is as much of one as it asks for)
const stub = () => {}, el = () => ({ dataset: {}, style: { setProperty: stub }, classList: { contains: () => false, add: stub, toggle: stub }, addEventListener: stub, append: stub, setAttribute: stub, getContext: () => ({}) });
await Promise.all(["@codemirror/view", "@codemirror/state", "@codemirror/commands", "@replit/codemirror-vim"].map((m) => import(m)));
class Watch { observe() {} disconnect() {} }
Object.assign(globalThis, { window: globalThis, addEventListener: stub, devicePixelRatio: 1, innerWidth: 1000, innerHeight: 800, ResizeObserver: Watch, IntersectionObserver: Watch, MutationObserver: Watch, matchMedia: () => ({ matches: false, addEventListener: stub }),
  document: { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, createElementNS: el, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null } });
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem: stub, removeItem: stub }, configurable: true });
const I =await import("../src/inline.js"), { parseMarks } = await import("../src/marks.js"), { linkSpans } = await import("../src/blocks.js");
const [N = "20000", SEED = "7"] = process.argv.slice(2);
let s = +SEED;
const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const one = (a) => a[Math.floor(rnd() * a.length)], int = (n) => Math.floor(rnd() * n);
const out = {}, wrong = (name, ...what) => { const w = (out[name] ||= []); if (w.length < 8) w.push(what.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("  |  ")); };
for (const k of ["known", "source", "stable", "words", "kinds", "edits", "styles", "typed", "near", "pieces", "leads"]) out[k] = [];
const shown = ({ text, runs }) => { let at = 0, o = ""; for (const r of runs) { o += text.slice(at, r.from) + `<${[r.bits & 1 && "b", r.bits & 2 && "i", r.bits & 4 && "s", r.bits & 8 && "c"].filter(Boolean).join("")}:${text.slice(r.from, r.to)}>`; at = r.to; } return o + text.slice(at); };

// ---- known lines: the file, what is seen, what is written when it is touched (the file itself, unless said) ----
for (const [md, see, write = md] of [
  ["a **b** c", "a <b:b> c"], ["*it*", "<i:it>"], ["***both***", "<bi:both>", "***both***"], ["__b__ and _i_", "<b:b> and <i:i>", "**b** and *i*"],
  ["~~gone~~", "<s:gone>"], ["`x * y`", "<c:x * y>"], ["**a *b* c**", "<b:a ><bi:b><b: c>"], ["2*3*4", "2*3*4"], ["snake_case_name", "snake_case_name"],
  ["un*believ*able", "un<i:believ>able"], ["- **b**", "- <b:b>"], ["# T *i*", "# T <i:i>"], ["> **q**", "> <b:q>"], ["> [!private] **x**", "> [!private] <b:x>"],
  // another kind of line without its marks: left alone
  ["**@ 9:00**", "**@ 9:00**"], ["**# Title**", "**# Title**"], ["**> [!private]**", "**> [!private]**"], ["*- x*", "*- x*"], ["**1.** one", "**1.** one"],
  ["- **[ ] x**", "- **[ ] x**"], ["~~~x~~", "~~~x~~"], ["| **x** | y |", "| **x** | y |"], ["```**x**", "```**x**"], ["** **", "** **"], ["` `", "` `"],
  ["> **[!private]** x", "> **[!private]** x"], ["  **> [!private]**", "  **> [!private]**"], [">[!Private] *x*", ">[!Private] <i:x>"], ["  > [!private] **x**", "  > [!private] <b:x>"], ["**~** x", "**~** x"], ["@ **9:00**", "@ **9:00**"], ["-**-**-", "-**-**-"],
  // links are one thing
  ["**[a b](https://x.org/a_b)** c", "<b:[a b](https://x.org/a_b)> c"], ["[**a**](https://x.org)", "[**a**](https://x.org)"], ["https://x.org/_a_", "https://x.org/_a_"],
  ["**https://x.org/y** z", "<b:https://x.org/y> z"],
  // backslashes
  ["\\*a*", "*a*"], ["\\**a**", "**a**"], ["\\\\*a*", "\\<i:a>"], ["\\\\\\*a*", "\\*a*"], ["C:\\dir\\_x", "C:\\dir_x", "C:\\dir_x"], ["a \\ b", "a \\ b"], ["`a\\`", "<c:a\\>"],
  ["\\`x`", "`x`"], ["\\~~x~~", "~~x~~"], ["\\~x", "\\~x"], ["**a\\\\**", "<b:a\\>"],
]) {
  const r = I.readLine(md);
  if (shown(r) !== see) wrong("known", md, "seen as", shown(r), "not", see);
  if (I.writeLine(r.text, r.runs) !== write) wrong("known", md, "written as", I.writeLine(r.text, r.runs), "not", write);
}
// a mark typed: the text with the cursor at |, and what is seen then ("" for nothing)
for (const [typed, see] of [
  ["**hey**|", "<b:hey>"], ["**hey*|", ""], ["*hey*|", "<i:hey>"], ["***hey**|", ""], ["***hey***|", "<bi:hey>"], ["~~x~~|", "<s:x>"], ["~x~|", ""], ["`x`|", "<c:x>"], ["__x__|", "<b:x>"], ["__x_|", ""],
  ["_x_|", "<i:x>"], ["snake_case_|", ""], ["2*3*|", ""], ["**hey **|", ""], ["****|", ""], ["``|", ""], ["**# T**|", ""], ["**@ 9:00**|", ""], ["| **x**|", ""], ["`a **b** c`|", "<c:a **b** c>"],
  ["**a** and *b*|", "**a** and <i:b>"], ["a **b**|c", "a <b:b>c"], ["- **b**|", "- <b:b>"], ["https://x.org/*a*|", ""], ["**[a](https://x.org)**|", "<b:[a](https://x.org)>"], ["say **a b** or *c d*|", "say **a b** or <i:c d>"],
  // marks that close together and did not open together; nothing is a mark in code that is being written
  ["*abc *def**|", "<i:abc def>"], ["**one *two***|", "<b:one ><bi:two>"], ["**one *two**|", ""], ["`__init__|", ""], ["`__init__`|", "<c:__init__>"], ["don`t **so**|", "don`t <b:so>"], ["a ` b **so**|", "a ` b <b:so>"],
]) {
  const p = typed.indexOf("|", typed.startsWith("| ") ? 2 : 0), text = typed.slice(0, p) + typed.slice(p + 1), r = apply({ text, runs: [] }, p);
  if ((r ? shown(r) : "") !== see) wrong("typed", typed, "gives", r ? shown(r) : "nothing", "not", see);
}
function apply({ text, runs }, p) {
  const c = I.closed(text, runs, p);
  if (!c) return null;
  let now = text;
  for (const [f, t] of c.cuts.toReversed()) { if (/[^*_~`]/.test(now.slice(f, t))) wrong("typed", "a letter is taken", text, now.slice(f, t)); now = now.slice(0, f) + now.slice(t); }
  const bits = new Uint8Array(now.length), was = I.toBits(text.length, runs);
  bits.set(was.slice(0, c.from), 0); bits.set(c.bits, c.from); bits.set(was.slice(p), c.from + c.bits.length);
  return { text: now, runs: I.toRuns(bits) };
}

// ---- made-up lines ----
const WORDS = ["a", "hey", "you", "Lena's", "42", "7:30", "café", "e\u0301te\u0301", "\u{1F33F}", "snake_case", "2*3", "x", "I", "don’t", "9:00", "mañana"];
const SIGNS = ["*", "**", "***", "_", "__", "~", "~~", "~~~", "`", "``", "```", "\\", "\\\\", "\\*", "\\_", "\\`", "****"];
const REST = [" ", " ", " ", " ", "  ", ".", ",", "!", "?", "(", ")", "-", "—", "|", "\t", ":", ">", "#", "@ 9:00", "[ ]", "[!private]", "[", "](", "]"];
const THINGS = ["#tag", "#two-words", "https://x.org/a_b_c", "https://en.wikipedia.org/wiki/A_(b)", "[a b](https://x.org)", "[*a*](https://x.org/x_y_)", "[a](2026-12-20.md)", "http://a.b/**"];
const START = ["", "", "", "", "- ", "  * ", "1. ", "# ", "### ", "> ", "> [!feel] ", "> [!private] ", "- [ ] ", "- [x] ", "~ ", "~", "| ", "a) ", "@ ", "---", "```", "~~~", "![a", "    "];
const word = () => (rnd() < 0.12 ? one(THINGS) : one(WORDS));
function line() {
  let t = one(START), n = 1 + int(9);
  if (rnd() < 0.4) {            // well-formed words, most of the time marked properly
    while (n--) { const m = one(["", "", "", "*", "**", "***", "_", "__", "~~", "`", "**~~", "*~~"]); t += m + Array.from({ length: 1 + int(3) }, word).join(" ") + [...m].reverse().join("") + one([" ", " ", " ", ", ", ""]); }
    return t;
  }
  while (n--) t += rnd() < 0.42 ? one(SIGNS) : rnd() < 0.55 ? word() : one(REST);
  return t;
}
const same = (a, b) => a.text === b.text && I.sameRuns(a.runs, b.runs);
const near = (md) => { const { spans, code } = parseMarks(md, linkSpans(md)); return spans.length + code.length; };
let styledLines = 0, raw = 0, widened = 0, put = 0, wrote = 0;
for (let n = 0; n < +N; n++) {
  const md = line(), r = I.readLine(md);
  if (r.runs.length) styledLines++; else if (r.text === md && near(md)) raw++;
  // the words are the line's own, some signs and backslashes gone, and nothing else
  let k = 0;
  for (const c of md) if (r.text.startsWith(c, k)) k += c.length; else if (!"*_~`\\".includes(c)) { wrong("words", md, r.text); break; }
  if (k !== r.text.length) wrong("words", md, r.text);
  const a = I.kindOf(md), b = I.kindOf(r.text);
  if (a.kind !== b.kind || a.start !== b.start) wrong("kinds", md, r.text);
  const w = I.writeLine(r.text, r.runs);
  if (w === null || !same(I.readLine(w), r)) wrong("stable", md, shown(r), w, w === null ? "" : shown(I.readLine(w)));
  else if (I.writeLine(...Object.values(I.readLine(w))) !== w) wrong("source", md, w);
  // letters exactly as they stand, whatever they look like
  const w2 = I.writeLine(md, []);
  if (w2 === null || !same(I.readLine(w2), { text: md, runs: [] })) wrong("words", "as letters", md, w2, w2 === null ? "" : shown(I.readLine(w2)));

  // edits: letters go, letters come, styles go on and off at random, and what comes out can always be written
  let { text } = r, bits = I.toBits(text.length, r.runs);
  for (let e = 0; e < 3; e++) {
    const f = int(text.length + 1), t = Math.min(text.length, f + int(4)), ins = one(["", "", "x", " ", "*", "`", "\\", "wor", "~", "_", "e\u0301", "| ", "# ", "[", "https://x.org/a"]);
    const by = one([0, 0, bits[f - 1] || 0, bits[f] || 0, int(16)]), nb = new Uint8Array(text.length - (t - f) + ins.length);
    nb.set(bits.slice(0, f)); nb.fill(by, f, f + ins.length); nb.set(bits.slice(t), f + ins.length);
    text = text.slice(0, f) + ins + text.slice(t);
    bits = I.fit(text, nb, f, f + ins.length);
    if (nb.some((x, i) => (bits[i] & ~x) && !/\s/.test(text[i]))) widened++;
    const w3 = I.writeLine(text, I.toRuns(bits));
    if (w3 === null || !same(I.readLine(w3), { text, runs: I.toRuns(bits) })) wrong("edits", text, shown({ text, runs: I.toRuns(bits) }), w3, w3 === null ? "" : shown(I.readLine(w3)));
    // a style on some words, or off
    const { start } = I.kindOf(text), a = int(text.length + 1), z = a + int(12), target = start < 0 ? null : I.reach(text, bits, start, a, Math.min(z, text.length)), bit = one([1, 2, 4]), on = rnd() < 0.7;
    if (target) {
      put++;
      const now = I.restyled(text, bits, [target], bit, on);
      if (now) {
        wrote++; bits = now;
        const runs = I.toRuns(now), w4 = I.writeLine(text, runs);
        if (w4 === null || !same(I.readLine(w4), { text, runs })) wrong("styles", text, shown({ text, runs }), w4);
        if (on && !I.styled(text, now, [target], bit)) wrong("styles", "not on", text, target);
      }
    }
    // a sign written at the end of a word closes a mark, or not, and either can be written
    const p = int(text.length + 1), sign = one(["*", "_", "~", "`"]), typed = text.slice(0, p) + sign + text.slice(p), tb = new Uint8Array(typed.length);
    tb.set(bits.slice(0, p)); tb.set(bits.slice(p), p + 1);
    const done = apply({ text: typed, runs: I.toRuns(I.fit(typed, tb, p, p + 1)) }, p + 1);
    if (done) { const w5 = I.writeLine(done.text, done.runs); if (w5 === null || !same(I.readLine(w5), done)) wrong("typed", typed, shown(done), w5); }
    // a piece cut out anywhere
    const x = int(text.length + 1), y = x + int(text.length + 1 - x), cut = { text: text.slice(x, y), runs: I.toRuns(bits.slice(x, y)) }, back = I.readPiece(I.writePiece(cut.text, cut.runs));
    if (back.text !== cut.text) wrong("pieces", text, cut.text, I.writePiece(cut.text, cut.runs), back.text);
  }
}
// what a line begins with is the same to the styles, to the cursor (src/lines.js) and to the page that draws it
const { hiddenIn } = await import("../src/lines.js"), LEAD = ["private", "feel", "q", "quote", "head", "note"];
for (let n = 0; n < N; n++) {
  const t = Array.from({ length: 1 + int(6) }, () => one(["#", "##", "~", "~~", ">", "> ", " ", "\t", "\u00a0", "[!private]", "[!PRIVATE]", "[!feel]", "[!Q] ", "[!memory]", "[!other]", "- ", "-", "---", "1. ", "[ ] ", "|", "a", "**", "@ 9:00", "```", "![a](b.png)"])).join("");
  const { kind, start } = I.kindOf(t), { lead, pause } = hiddenIn(t), drawn = kind === "head" ? I.headOf(t) : kind === "note" ? I.noteOf(t) : null;
  if (lead !== (LEAD.includes(kind) ? start : 0) || pause !== (kind === "pause") || (["head", "note"].includes(kind) ? drawn?.[0].length !== start : kind === "text" && (I.headOf(t) || I.noteOf(t)))) wrong("leads", t, kind, start, lead);
}
// near mode reads the same marks as ever, but for the escaped ones
for (let n = 0; n < 2000; n++) { const md = line().replaceAll("\\", ""); if (/`/.test(md)) continue; if (JSON.stringify(parseMarks(md, linkSpans(md)).escapes) !== "[]") wrong("near", md); }
// the time a very long line takes
const long = Array.from({ length: 900 }, (_, i) => (i % 9 ? "word" : "**bold** *it*")).join(" "), t0 = performance.now(), L = I.readLine(long), lb = I.toBits(L.text.length, L.runs);
for (let i = 0; i < 20; i++) I.fit(L.text + "x".repeat(i + 1), Uint8Array.from([...lb, ...new Uint8Array(i + 1)]), L.text.length, L.text.length + 1);
out.long = [Math.round((performance.now() - t0) / 21 * 100) / 100, long.length];
out.seen = { lines: +N, styled: styledLines, leftAlone: raw, widened, put, wrote };
console.log(JSON.stringify(out, null, 1));
