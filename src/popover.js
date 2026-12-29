// ---------------- the ⋯ menu of a block (tables, photos…) ----------------
// A small menu that floats by its anchor: custom and in the diary's colours, never a native popup. It lives in a
// fixed layer on top of the page, so nothing on the page moves when it opens. Arrows (or j k, Ctrl+N Ctrl+P) move,
// Enter or an item's key picks, Esc, Tab or a click elsewhere closes it. Focus goes back where it was.
//
// items, in order:
//   { label, key, hot, icon, muted, disabled, action }  a row; `key` is shown on the right and, when it is one
//                                                       letter, also picks the row; `hot` lists more keys that do
//                                                       (e.g. ["Delete", "Backspace"] for a row shown as "Del")
//   { group }                                           a small label over the rows that follow
//   { seg: [[value, label]…], value, pick, label }      a segmented switch (Small | Full width): ← → or h l change
//                                                       it, Enter steps to the next value; the menu stays open
//   "sep"                                               a thin rule between groups

import { edges, framed } from "./look.js";

let current = null;     // the open menu: { el, close }

// "Keep this", the same row in every block's menu; how it is done (src/kept.js) is filled in by app.js. `words` are what
// the block has to keep ("" for none: the row is there, but off). No row where there is no day to keep from.
let keeper = null;
export function keepHost(h) { keeper = h; }
export const keepRow = (view, words, anchor) => (keeper?.can(view) ? [{ label: "Keep this", disabled: !words, action: () => keeper.keep(view, words, anchor()),
  icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5h10v15l-5-3.5-5 3.5z"/></svg>' }] : []);

export const menuOpen = () => !!current;
export function closeMenu() { current?.close(); }

const ICON_MORE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>';
// the 30 px rounded ⋯ button every block uses; `extra` adds a class for where it sits (e.g. "chip" on a photo)
export function moreButton(label = "More", extra = "") {
  const b = document.createElement("button");
  b.type = "button"; b.className = `block-more ${extra}`.trim(); b.tabIndex = -1;
  b.setAttribute("aria-label", label); b.setAttribute("aria-haspopup", "menu");
  b.innerHTML = ICON_MORE;
  return b;
}

export function openMenu(anchor, items, { label = "Menu", onClose } = {}) {
  closeMenu();
  const back = document.activeElement;
  const el = document.createElement("div");
  el.className = "block-menu";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", label);
  el.tabIndex = -1;
  const rows = [];        // { it, r } for a row, { seg, r, value } for a switch
  for (const it of items) {
    if (it === "sep") { const s = document.createElement("div"); s.className = "sep"; s.setAttribute("role", "separator"); el.append(s); continue; }
    if (it.group) { const g = document.createElement("div"); g.className = "grp"; g.textContent = it.group; el.append(g); continue; }
    if (it.seg) {
      const box = document.createElement("div");
      box.className = "seg2"; box.setAttribute("role", "radiogroup"); box.setAttribute("aria-label", it.label || "");
      box.id = `block-menu-${rows.length}`;
      const row = { seg: it, r: box, value: it.value };
      for (const [v, l] of it.seg) {
        const b = document.createElement("span");
        b.setAttribute("role", "menuitemradio"); b.textContent = l; b.dataset.v = v;
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => setSeg(row, v);
        box.append(b);
      }
      box.onmousemove = () => mark(rows.indexOf(row));
      el.append(box);
      rows.push(row);
      paintSeg(row);
      continue;
    }
    const r = document.createElement("div");
    r.className = "it" + (it.muted ? " quiet" : "") + (it.disabled ? " off" : "");
    r.setAttribute("role", "menuitem");
    r.id = `block-menu-${rows.length}`;
    if (it.disabled) r.setAttribute("aria-disabled", "true");
    r.innerHTML = it.icon || "";
    r.append(it.label);
    if (it.key) { const k = document.createElement("span"); k.className = "k"; k.textContent = it.key; r.append(k); }
    r.onmousedown = (e) => e.preventDefault();
    r.onmousemove = () => { if (!it.disabled) mark(rows.findIndex((x) => x.it === it)); };
    r.onclick = () => pick(it);
    el.append(r);
    rows.push({ it, r });
  }
  function paintSeg(row) {
    for (const b of row.r.children) {
      const on = b.dataset.v === String(row.value);
      b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on));
    }
  }
  function setSeg(row, v) {
    if (row.value === v) return;
    row.value = v; paintSeg(row); row.seg.pick(v);
    mark(rows.indexOf(row));
    requestAnimationFrame(() => { if (!closed) place(); });     // the block may have changed size under the menu
  }
  let on = -1;
  const usable = rows.map((x, i) => (x.it?.disabled ? -1 : i)).filter((i) => i >= 0);
  function mark(i) {
    if (on >= 0) rows[on].r.classList.remove("on");
    on = i;
    if (on >= 0) { rows[on].r.classList.add("on"); el.setAttribute("aria-activedescendant", rows[on].r.id); }
  }
  function step(d) {
    if (!usable.length) return;
    const at = usable.indexOf(on);
    mark(usable[(at + d + usable.length) % usable.length]);
  }
  // in a menu that scrolls (a short window), the marked row in sight
  function show() {
    const r = rows[on]?.r;
    if (r) el.scrollTop = Math.max(r.offsetTop + r.offsetHeight + 6 - el.clientHeight, Math.min(el.scrollTop, r.offsetTop - 6));
  }
  let closed = false;
  function close(refocus = true) {
    if (closed) return;
    closed = true;
    current = null;
    el.remove();
    removeEventListener("scroll", place, true);
    removeEventListener("resize", place);
    document.removeEventListener("mousedown", outside, true);
    if (refocus && back && back.isConnected) back.focus({ preventScroll: true });
    onClose?.(refocus);
    // whoever let focus go to the menu (a card's adaptive font) can see where it went after it
    document.dispatchEvent(new Event("blockmenuclose"));
  }
  function pick(it) {
    if (!it || it.disabled) return;
    close(true);
    it.action?.();
  }
  function choose(row) {
    if (!row) return;
    if (row.seg) { const vs = row.seg.seg.map((s) => s[0]); setSeg(row, vs[(vs.indexOf(row.value) + 1) % vs.length]); return; }
    pick(row.it);
  }
  el.addEventListener("keydown", (e) => {
    const k = e.key, row = rows[on];
    if (k === "ArrowDown" || k === "j" || (e.ctrlKey && k === "n")) step(1);
    else if (k === "ArrowUp" || k === "k" || (e.ctrlKey && k === "p")) step(-1);
    else if (row?.seg && (k === "ArrowLeft" || k === "h" || k === "ArrowRight" || k === "l")) {
      const vs = row.seg.seg.map((s) => s[0]), d = k === "ArrowLeft" || k === "h" ? -1 : 1;
      setSeg(row, vs[Math.min(vs.length - 1, Math.max(0, vs.indexOf(row.value) + d))]);
    }
    else if (k === "Home") mark(usable[0] ?? -1);
    else if (k === "End") mark(usable.at(-1) ?? -1);
    else if (k === "Enter" || k === " ") choose(row);
    else if (k === "Escape" || k === "Tab" || (e.ctrlKey && k === "g")) close(true);
    else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const lk = k.toLowerCase();
      const hit = rows.find((x) => x.it && !x.it.disabled && (x.it.hot?.some((h) => h.toLowerCase() === lk)
        || (k.length === 1 && x.it.key?.length === 1 && x.it.key.toLowerCase() === lk)));
      if (!hit) return;
      pick(hit.it);
    } else return;
    show();
    e.preventDefault(); e.stopPropagation();
  });
  // the menu hangs under its anchor, right edges together; when the footer is in the way it opens upward instead.
  // `anchor` may be a function, for a block that redraws itself while its menu is open (a photo changing size).
  function place() {
    const an = typeof anchor === "function" ? anchor() : anchor;
    if (!an?.isConnected) { close(false); return; }
    const a = an.getBoundingClientRect(), h = el.offsetHeight, w = el.offsetWidth, edge = edges().pop;
    let top = a.bottom + 6;
    if (top + h > innerHeight - edge.menu && a.top - 6 - h > edge.top) top = a.top - 6 - h;
    if (framed()) top = Math.max(edge.top, Math.min(top, innerHeight - edge.menu - h));     // never under the bezel or the bar
    el.style.top = `${Math.round(top)}px`;
    el.style.left = `${Math.round(Math.max(edge.side, Math.min(a.right - w, innerWidth - w - edge.side)))}px`;
  }
  function outside(e) { if (!el.contains(e.target)) close(!e.target.closest?.("[contenteditable], .cm-content")); }
  document.body.append(el);
  place();
  mark(usable[0] ?? -1);
  addEventListener("scroll", place, true);
  addEventListener("resize", place);
  document.addEventListener("mousedown", outside, true);
  el.focus({ preventScroll: true });
  current = { el, close };
  return current;
}

// Ctrl+. (and vim's g.) open the ⋯ menu of the block under the cursor. Each kind of block adds a finder that opens
// its own menu and returns true when the cursor is in one of its blocks.
const finders = [];
export function addBlockMenu(find) { finders.push(find); }
export function openBlockMenu(view) { return finders.some((f) => f(view)); }
