// Two windows on Notes (src/kept.js): each save names the page it was based on; when another window saved since, the two
// are joined here, line by line: what either added stays, what either took away goes, and the same addition made on both
// sides comes once. Plain text in, plain text out: nothing of the page (tests/kept.mjs runs it in node).

// For each line of a: where it is in b (-1: not there), by their longest common run of lines.
export function matchLines(a, b) {
  const map = new Array(a.length).fill(-1);
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) { map[s] = s; s++; }
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) { map[a.length - 1 - e] = b.length - 1 - e; e++; }
  const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e), n = A.length, m = B.length, w = m + 1;
  if (!n || !m) return map;
  if (n * m > 4e6) {        // (a page far longer than anyone keeps: equal lines in order are enough)
    for (let i = 0, j = 0; i < n; i++) { const k = B.indexOf(A[i], j); if (k >= 0) { map[s + i] = s + k; j = k + 1; } }
    return map;
  }
  const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (A[i] === B[j]) { map[s + i] = s + j; i++; j++; } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++; else j++;
  }
  return map;
}
// A day's words (src/saver.js, dayMerge): a line is a paragraph there, and one that was written on in is still that
// paragraph. So before the lines are joined, each line that a side changed is put as it is now into the texts that still
// have it as it was; one that both changed, in two different places of it or one going on from the other, is one line.
// One that both changed in the same place stays as both have it.
export function mergeText(base, mine, theirs) {
  if (mine === base || theirs === mine) return theirs;
  if (theirs === base) return mine;
  const B = base.split("\n"), M = mine.split("\n"), T = theirs.split("\n"), mm = matchLines(B, M), tm = matchLines(B, T), mp = rewritten(B, M, mm), tp = rewritten(B, T, tm);
  B.forEach((l, i) => {
    const m = mm[i] >= 0 ? mm[i] : mp[i], t = tm[i] >= 0 ? tm[i] : tp[i];
    if (m < 0 || t < 0) return;
    const now = M[m] === l ? T[t] : T[t] === l ? M[m] : bothIn(l, M[m], T[t]);
    if (now != null) B[i] = M[m] = T[t] = now;
  });
  return merge(B.join("\n"), M.join("\n"), T.join("\n"));
}
// where two lines are the same from the start, and from the end
function alike(a, b) {
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return [s, e];
}
// for each line of B that is not in X as it was: the line of X it became, -1 for none
function rewritten(B, X, map) {
  const to = new Array(B.length).fill(-1);
  for (let i = 0, j = 0; i <= B.length; i++) {
    if (i < B.length && map[i] < 0) continue;
    const end = i < B.length ? map[i] : X.length;
    let from = i;
    while (from > 0 && map[from - 1] < 0) from--;
    let k = j, any = false;
    for (let b = from; b < i; b++) {
      if (!B[b].trim()) continue;
      for (let x = k; x < end; x++) { const [s, e] = alike(B[b], X[x]); if ((s + e) * 2 >= B[b].length) { to[b] = x; k = x + 1; any = true; break; } }
    }
    if (!any && i - from === end - j) for (let b = from; b < i; b++) if (B[b].trim() && X[j + b - from].trim()) to[b] = j + b - from;
    j = end + 1;
  }
  return to;
}
// a line that both changed: with both changes, null when they are in the same place
function bothIn(l, m, t) {
  if (m === t || m.startsWith(t)) return m;
  if (t.startsWith(m)) return t;
  const [ms, me] = alike(l, m), [ts, te] = alike(l, t);
  if ((ms + me) * 2 < l.length || (ts + te) * 2 < l.length || ms === ts) return null;
  const [a, as, ae, b, bs, be] = ms < ts ? [m, ms, me, t, ts, te] : [t, ts, te, m, ms, me];
  if (l.length - ae > bs) return null;
  return a.slice(0, a.length - ae) + l.slice(l.length - ae, bs) + b.slice(bs, b.length - be) + l.slice(l.length - be);
}
const HEAD = /^#{1,3} /;
export function merge(base, mine, theirs) {
  if (mine === base || theirs === mine) return theirs;
  if (theirs === base) return mine;
  // (the end of the last line is no line of its own: one side's would else come to stand between the two sides' points.
  // The joined text ends as the side that changed its end does)
  const ends = (t) => t.endsWith("\n"), lines = (t) => (ends(t) ? t.slice(0, -1) : t).split("\n");
  const last = (ends(base) ? ends(mine) && ends(theirs) : ends(mine) || ends(theirs)) ? "\n" : "";
  const B = lines(base), M = lines(mine), T = lines(theirs), mm = matchLines(B, M), tm = matchLines(B, T), out = [];
  const same = (x, y) => x.length === y.length && x.every((l, i) => l === y[i]);
  let pb = 0, pm = 0, pt = 0;
  // the name of the list a line is in (the heading above it on its own side): the same point added under two different
  // names is two points, not one made twice
  const under = (X, i) => { while (i >= 0 && !/^#{1,3} /.test(X[i])) i--; return i < 0 ? "" : X[i]; };
  const count = (X, l) => X.reduce((n, x) => n + (x === l), 0);
  // a side's lines up to its first new heading (the points it added to the list above), and the rest; blank lines before
  // that heading go with it
  const lead = (X) => {
    let h = X.findIndex((l) => /^#{1,3} /.test(l));
    if (h < 0) return [X, []];
    while (h > 0 && !X[h - 1].trim()) h--;
    return [X.slice(0, h), X.slice(h)];
  };
  // the name of the list that began in these lines (X, a side's lines between two that stayed) and that line k is in:
  // null for a line above the first of them; blank lines before a name go with it
  const began = (X, k) => {
    if (!X[k].trim()) { let n = k; while (n < X.length && !X[n].trim()) n++; if (n < X.length && HEAD.test(X[n])) return X[n]; }
    for (let i = k; i >= 0; i--) if (HEAD.test(X[i])) return X[i];
    return null;
  };
  // the lines between two that are still where they were on both sides
  const part = (b, m, t) => {
    const Bs = B.slice(pb, b), Ms = M.slice(pm, m), Ts = T.slice(pt, t);
    if (same(Ms, Bs)) return out.push(...Ts);
    if (same(Ts, Bs) || same(Ms, Ts)) return out.push(...Ms);
    // Lines are counted, not only looked for (the same line may stand there twice): of a line theirs has, as many go as
    // mine took away of it; of a line mine has, those beyond the base's are its additions, and one that theirs added too
    // under the same name comes once
    const gone = new Map(), seen = new Map(), added = [], Tk = [], Mk = [];
    for (const l of new Set(Bs)) gone.set(l, Math.max(0, count(Bs, l) - count(Ms, l)));
    Ts.forEach((l, j) => {
      const n = (seen.get(l) || 0) + 1;
      seen.set(l, n);
      if (gone.get(l) > 0) return void gone.set(l, gone.get(l) - 1);
      Tk.push(l);
      // (an addition of theirs only when theirs has more of it than the base in all: a line theirs only moved here is
      // none, and a point mine added that is equal to it is mine's own, not the same addition made twice)
      if (n > count(Bs, l) && count(T, l) > count(B, l)) added.push([l, under(T, pt + j)]);
    });
    seen.clear();
    Ms.forEach((l, k) => {
      const n = (seen.get(l) || 0) + 1;
      seen.set(l, n);
      if (n <= count(Bs, l)) return;
      const twin = added.findIndex(([x, h]) => x === l && h === under(M, pm + k));
      if (twin >= 0) added.splice(twin, 1); else Mk.push([l, began(Ms, k)]);
    });
    // What each side added to the list above comes before any list the other began (theirs, then mine). A point of
    // mine under a list that began here stays under that list's name: at the end of that list where theirs began it
    // too, else after theirs with its own name
    const [t0, t1] = lead(Tk), m0 = [], m1 = [];
    for (const [l, h] of Mk) {
      const at = h == null ? -1 : t1.indexOf(h);
      if (h == null) m0.push(l);
      else if (at < 0) m1.push(l);
      else {
        let e = at + 1;
        while (e < t1.length && !HEAD.test(t1[e])) e++;
        while (e > at + 1 && !t1[e - 1].trim()) e--;
        t1.splice(e, 0, l);
      }
    }
    // (a list of mine that began after a blank line still does: that line was theirs too, and came with their list)
    const lone = m1.length && HEAD.test(m1[0]) && !(Ms[Ms.indexOf(m1[0]) - 1] ?? "x").trim() && (t1.at(-1) ?? m0.at(-1) ?? t0.at(-1) ?? out.at(-1));
    if (lone && lone.trim()) m1.unshift("");
    out.push(...t0, ...m0, ...t1, ...m1);
  };
  for (let i = 0; i < B.length; i++) {
    if (mm[i] < 0 || tm[i] < 0) continue;
    part(i, mm[i], tm[i]); out.push(B[i]);
    pb = i + 1; pm = mm[i] + 1; pt = tm[i] + 1;
  }
  part(B.length, M.length, T.length);
  return out.join("\n") + (out.length && out.some((l) => l) ? last : "");
}
