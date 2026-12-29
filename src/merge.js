// Two windows on Lists (src/kept.js): each save names the page it was based on; when another window saved since, the two
// are joined here, line by line: what either added stays, what either took away goes, and the same addition made on both
// sides comes once. Plain text in, plain text out: nothing of the page (tests/kept.mjs runs it in node).

// For each line of a: where it is in b (-1: not there), by their longest common run of lines.
function matchLines(a, b) {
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
export function merge(base, mine, theirs) {
  if (mine === base || theirs === mine) return theirs;
  if (theirs === base) return mine;
  const B = base.split("\n"), M = mine.split("\n"), T = theirs.split("\n"), mm = matchLines(B, M), tm = matchLines(B, T), out = [];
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
      if (n > count(Bs, l)) added.push([l, under(T, pt + j)]);
    });
    seen.clear();
    Ms.forEach((l, k) => {
      const n = (seen.get(l) || 0) + 1;
      seen.set(l, n);
      if (n <= count(Bs, l)) return;
      const twin = added.findIndex(([x, h]) => x === l && h === under(M, pm + k));
      if (twin >= 0) added.splice(twin, 1); else Mk.push(l);
    });
    // what each side added to the list above comes before any list the other began (theirs, then mine)
    const [t0, t1] = lead(Tk), [m0, m1] = lead(Mk);
    out.push(...t0, ...m0, ...t1, ...m1);
  };
  for (let i = 0; i < B.length; i++) {
    if (mm[i] < 0 || tm[i] < 0) continue;
    part(i, mm[i], tm[i]); out.push(B[i]);
    pb = i + 1; pm = mm[i] + 1; pt = tm[i] + 1;
  }
  part(B.length, M.length, T.length);
  return out.join("\n");
}
