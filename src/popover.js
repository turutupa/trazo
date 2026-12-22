// ---------------- the ⋯ menu of a block (tables, photos…) ----------------
// A small menu that floats by its anchor: custom and in the diary's colours, never a native popup. It lives in a
// fixed layer on top of the page, so nothing on the page moves when it opens. Arrows (or j k, Ctrl+N Ctrl+P) move,
// Enter or an item's letter picks, Esc, Tab or a click elsewhere closes it. Focus goes back where it was.
//
// items: [{ label, key, icon, muted, disabled, action }] or "sep" for a thin rule between groups.

let current = null;     // the open menu: { el, close }

export const menuOpen = () => !!current;
export function closeMenu() { current?.close(); }

export function openMenu(anchor, items, { label = "Menu", onClose } = {}) {
  closeMenu();
  const back = document.activeElement;
  const el = document.createElement("div");
  el.className = "block-menu";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", label);
  el.tabIndex = -1;
  const rows = [];
  for (const it of items) {
    if (it === "sep") { const s = document.createElement("div"); s.className = "sep"; s.setAttribute("role", "separator"); el.append(s); continue; }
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
  let on = -1;
  const usable = rows.map((x, i) => (x.it.disabled ? -1 : i)).filter((i) => i >= 0);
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
    onClose?.();
  }
  function pick(it) {
    if (!it || it.disabled) return;
    close(true);
    it.action?.();
  }
  el.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowDown" || k === "j" || (e.ctrlKey && k === "n")) step(1);
    else if (k === "ArrowUp" || k === "k" || (e.ctrlKey && k === "p")) step(-1);
    else if (k === "Home") mark(usable[0] ?? -1);
    else if (k === "End") mark(usable.at(-1) ?? -1);
    else if (k === "Enter" || k === " ") pick(rows[on]?.it);
    else if (k === "Escape" || k === "Tab" || (e.ctrlKey && k === "g")) close(true);
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const hit = rows.find((x) => x.it.key && x.it.key.toLowerCase() === k.toLowerCase());
      if (!hit) return;
      pick(hit.it);
    } else return;
    e.preventDefault(); e.stopPropagation();
  });
  // the menu hangs under its anchor, right edges together; when the footer is in the way it opens upward instead
  function place() {
    if (!anchor.isConnected) { close(false); return; }
    const a = anchor.getBoundingClientRect(), h = el.offsetHeight, w = el.offsetWidth;
    let top = a.bottom + 6;
    if (top + h > innerHeight - 56 && a.top - 6 - h > 8) top = a.top - 6 - h;
    el.style.top = `${Math.round(top)}px`;
    el.style.left = `${Math.round(Math.max(8, Math.min(a.right - w, innerWidth - w - 8)))}px`;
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
