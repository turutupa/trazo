// The page of Lists (DIARY/kept.md) as its parts, and two windows' pages joined. One plain file: "# Films" starts a list,
// what follows is that list's, and what stands before the first of them is in no list ("loose"). A smaller heading ("## ")
// is a line of its list. Plain text in, plain text out: nothing of the page (tests/kept.mjs runs it in node).
//
// A part is { name, head: its "# " line as written, text: its lines, tail: the blank lines after them }; the loose text is
// one too, without name and head. tail is null where not even the end of the line before is there. So a file taken apart
// and put together again (parse, compose) is the same file, letter for letter.
import { merge as mergeLines } from "./merge.js";

const NAME = /^# +(\S.*)$/;
export const isName = (line) => NAME.test(line);
export const looseText = () => ({ loose: true, text: "", tail: null });
function cut(lines) {
  if (!lines.length) return { text: "", tail: null };
  let n = lines.length;
  while (n > 1 && !lines[n - 1].trim()) n--;
  const text = lines.slice(0, n).join("\n");
  return { text, tail: lines.join("\n").slice(text.length) };
}
export function parse(text) {
  const lines = text.split("\n"), at = [];
  lines.forEach((l, i) => { if (NAME.test(l)) at.push(i); });
  return {
    loose: { ...looseText(), ...cut(lines.slice(0, at[0] ?? lines.length)) },
    lists: at.map((i, k) => ({ name: NAME.exec(lines[i])[1].trim(), head: lines[i], ...cut(lines.slice(i + 1, at[k + 1] ?? lines.length)) })),
  };
}
const body = (p) => (p.text || p.tail != null ? [p.text + (p.tail ?? "")] : []);
export const compose = (page) => [...body(page.loose), ...page.lists.flatMap((l) => [l.head, ...body(l)])].join("\n");
// a blank line after a part, when it has none (the next list's name does not stick to its last line)
export function apart(p) {
  if (p.text) { if (!p.tail) p.tail = "\n"; } else if (p.tail == null && !p.loose) p.tail = "";
}

const words = (l) => l.text.split("\n").filter((t) => t.trim());
// how much two lists have in common, 0 to 1
function alike(a, b) {
  const A = words(a), B = words(b), n = new Map();
  let both = 0;
  for (const l of A) n.set(l, (n.get(l) || 0) + 1);
  for (const l of B) if (n.get(l) > 0) { both++; n.set(l, n.get(l) - 1); }
  return both / Math.max(A.length, B.length, 1);
}
// Which list of A each list of B is: by its name (the second of two that share one is the second there too), and one with
// another name by its lines (it was renamed). A map from B's to A's
export function pair(A, B) {
  const to = new Map(), left = new Set(A), named = new Map(), nth = new Map();
  for (const a of A) { if (!named.has(a.name)) named.set(a.name, []); named.get(a.name).push(a); }
  for (const b of B) { const n = nth.get(b.name) || 0, a = named.get(b.name)?.[n]; nth.set(b.name, n + 1); if (a) { to.set(b, a); left.delete(a); } }
  for (const b of B) {
    if (to.has(b)) continue;
    let best = null, most = 0;
    for (const a of left) { const n = alike(a, b); if (n > most) { most = n; best = a; } }
    if (best && most >= 0.5) { to.set(b, best); left.delete(best); }
  }
  const rest = B.filter((b) => !to.has(b)), [a] = left;
  if (left.size === 1 && rest.length === 1 && A.length === B.length && !words(a).length && !words(rest[0]).length) to.set(rest[0], a);
  return to;
}
// The page takes the text `to` (what another window wrote): each list stays the object it was. Gives the texts that
// changed, [part, text], for the caller to write where they are shown.
export function renew(page, to) {
  const next = parse(to), was = pair(page.lists, next.lists), texts = [];
  const take = (p, n) => {
    // (blank lines at the end of what is being written stay the text's, not the space after it)
    const all = n.text + (n.tail ?? ""), more = all.startsWith(p.text) && !all.slice(p.text.length).trim() && p.text.length > n.text.length;
    p.tail = more ? all.slice(p.text.length) : n.tail;
    if (!more && p.text !== n.text) texts.push([p, n.text]);
    return p;
  };
  take(page.loose, next.loose);
  page.lists = next.lists.map((n) => { const p = was.get(n); return p ? Object.assign(take(p, n), { name: n.name, head: n.head }) : n; });
  return texts;
}

// Two windows: `mine` and `theirs`, both written from `base`. Line by line (src/merge.js), unless one of them moved,
// renamed or deleted a list: then list by list. The order is the one that was changed (mine, when both were); a list
// deleted on one side and written in on the other stays; every list's lines are joined with its own.
export function merge(base, mine, theirs) {
  if (mine === base || theirs === mine) return theirs;
  if (theirs === base) return mine;
  const B = parse(base), M = parse(mine), T = parse(theirs), m = pair(B.lists, M.lists), t = pair(B.lists, T.lists);
  const inM = new Set(m.values()), inT = new Set(t.values()), both = (b) => inM.has(b) && inT.has(b);
  const order = B.lists.filter(both), as = (X, x) => { const o = X.lists.map((l) => x.get(l)).filter((b) => b && both(b)); return o.every((b, i) => b === order[i]); };
  const moved = !as(M, m), renamed = [...m, ...t].some(([l, b]) => l.name !== b.name);
  if (!moved && as(T, t) && !renamed && order.length === B.lists.length) return mergeLines(base, mine, theirs);

  const turned = (x) => new Map([...x].map(([l, b]) => [b, l])), ofM = turned(m), ofT = turned(t), twin = new Map(), out = new Map();
  for (const l of T.lists) if (!t.has(l)) { const n = M.lists.find((x) => !m.has(x) && x.name === l.name && !twin.has(x)); if (n) twin.set(n, l); }
  const mineOf = turned(twin), keyM = (l) => m.get(l) || l, keyT = (l) => t.get(l) || mineOf.get(l) || l;
  const changed = (l, b) => l.text !== b.text || l.head !== b.head;
  for (const b of B.lists) {
    const x = ofM.get(b), y = ofT.get(b);
    if (x && y) out.set(b, { head: x.head !== b.head ? x.head : y.head, text: mergeLines(b.text, x.text, y.text) });
    else if (x || y) { const l = x || y; if (changed(l, b)) out.set(b, { head: l.head, text: l.text }); }
  }
  for (const l of M.lists) if (!m.has(l)) out.set(l, { head: l.head, text: twin.has(l) ? mergeLines("", l.text, twin.get(l).text) : l.text });
  for (const l of T.lists) if (!t.has(l) && !mineOf.has(l)) out.set(l, { head: l.head, text: l.text });

  const M2 = M.lists.map(keyM), T2 = T.lists.map(keyT), [first, other] = moved ? [M2, T2] : [T2, M2], seq = first.filter((k) => out.has(k));
  other.forEach((k, i) => {
    if (!out.has(k) || seq.includes(k)) return;
    let n = i - 1;
    while (n >= 0 && !seq.includes(other[n])) n--;
    seq.splice(n < 0 ? 0 : seq.indexOf(other[n]) + 1, 0, k);
  });
  const page = { loose: { ...looseText(), text: mergeLines(B.loose.text, M.loose.text, T.loose.text) }, lists: seq.map((k) => ({ ...out.get(k), tail: null })) };
  const parts = [page.loose, ...page.lists];
  for (const p of parts.slice(0, -1)) apart(p);
  if ((mine.endsWith("\n") || theirs.endsWith("\n")) && parts.at(-1).tail == null) parts.at(-1).tail = parts.at(-1).text ? "\n" : "";
  return compose(page);
}
