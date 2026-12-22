// Blocks inside a day: photos, quotes, links and tags, plus the ⋯ popover menu they share.
// Everything stays plain markdown on disk:
//   photo   ![The weir, just before four.](2026-12-20/weir.jpg)   (Small: ![…](2026-12-20/weir.jpg "small"))
//   quote   > The river is everywhere at the same time…   /   > — Hesse, Siddhartha
//   link    https://…   or   [the tide tables](https://…)
//   tag     #walks
import { EditorView, Decoration, ViewPlugin, WidgetType, keymap } from "@codemirror/view";
import { StateField, Prec, EditorState } from "@codemirror/state";
import { Vim, getCM } from "@replit/codemirror-vim";

// The app fills this in at start: dateOf(view), toast(msg), openDayAt(date, lineText), shownText(line),
// longDate(d), today(), usesVim(), keysMode(), remeasure(), daysEl.
export const host = {};

const ICON = {
  more: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>',
  cap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M5 7h14M5 12h10M5 17h7"/></svg>',
  swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h13l-3-3M20 15H7l3 3"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 16 16 8M9 8h7v7"/></svg>',
};
const inVimNormal = (view) => host.usesVim() && !getCM(view)?.state?.vim?.insertMode;
function toInsert(view) {
  if (!host.usesVim()) return;
  const cm = getCM(view);
  if (cm && !cm.state.vim?.insertMode) Vim.handleKey(cm, "i", "mapping");
}

// ---------------- the ⋯ popover menu ----------------
// A small custom menu in the diary's colours (never a native popup). Arrows or j / k move, Enter picks, Esc closes;
// an item's own key (shown on the right) also picks it. A segmented row (Small | Full width) switches with ← → or h l.
// items: { icon, label, key, hot: [event keys], run, quiet } | "sep" | { group } | { seg: [[value, label]…], value, pick }
let openPop = null;
export function popMenu(anchor, items, { onClose, label = "More" } = {}) {
  openPop?.close(false);
  const el = document.createElement("div");
  el.className = "cw-menu"; el.setAttribute("role", "menu"); el.setAttribute("aria-label", label); el.tabIndex = -1;
  const rows = [];
  for (const it of items) {
    if (it === "sep") { const s = document.createElement("div"); s.className = "sep"; el.append(s); continue; }
    if (it.group) { const g = document.createElement("div"); g.className = "grp"; g.textContent = it.group; el.append(g); continue; }
    if (it.seg) {
      const box = document.createElement("div"); box.className = "seg2"; box.setAttribute("role", "radiogroup");
      box.setAttribute("aria-label", it.label || "");
      const row = { el: box, seg: it, value: it.value };
      for (const [v, l] of it.seg) {
        const b = document.createElement("span"); b.setAttribute("role", "menuitemradio"); b.textContent = l; b.dataset.v = v;
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => pickSeg(row, v);
        box.append(b);
      }
      rows.push(row); el.append(box); continue;
    }
    const r = document.createElement("div");
    r.className = "it" + (it.quiet ? " quiet" : ""); r.setAttribute("role", "menuitem");
    r.innerHTML = it.icon || "";
    const t = document.createElement("span"); t.className = "l"; t.textContent = it.label; r.append(t);
    if (it.key) { const k = document.createElement("span"); k.className = "k"; k.textContent = it.key; r.append(k); }
    const row = { el: r, it };
    r.onmousedown = (e) => e.preventDefault();
    r.onclick = () => choose(row);
    r.onmousemove = () => mark(rows.indexOf(row));
    rows.push(row); el.append(r);
  }
  let cur = 0, closed = false;
  const paintSeg = (row) => { for (const b of row.el.children) b.classList.toggle("on", b.dataset.v === String(row.value)); };
  function pickSeg(row, v) { row.value = v; paintSeg(row); row.seg.pick(v); mark(rows.indexOf(row)); }
  function mark(i) {
    cur = (i + rows.length) % rows.length;
    rows.forEach((r, j) => r.el.classList.toggle("on", j === cur));
  }
  function close(refocus) {
    if (closed) return;
    closed = true; openPop = null; el.remove();
    removeEventListener("mousedown", outside, true); removeEventListener("scroll", onScroll, true); removeEventListener("resize", onScroll);
    onClose?.(refocus);
  }
  function choose(row) {
    if (row.seg) { const o = row.seg.seg.map((s) => s[0]); pickSeg(row, o[(o.indexOf(row.value) + 1) % o.length]); return; }
    close(false); row.it.run();
  }
  const outside = (e) => { if (!el.contains(e.target)) close(false); };
  const onScroll = (e) => { if (!el.contains(e.target)) close(true); };
  el.addEventListener("keydown", (e) => {
    const row = rows[cur], k = e.key;
    e.stopPropagation();
    if (k === "ArrowDown" || k === "j" || (e.ctrlKey && k === "n")) { e.preventDefault(); mark(cur + 1); }
    else if (k === "ArrowUp" || k === "k" || (e.ctrlKey && k === "p")) { e.preventDefault(); mark(cur - 1); }
    else if (row?.seg && (k === "ArrowLeft" || k === "h" || k === "ArrowRight" || k === "l")) {
      e.preventDefault();
      const o = row.seg.seg.map((s) => s[0]), d = k === "ArrowLeft" || k === "h" ? -1 : 1;
      pickSeg(row, o[Math.min(o.length - 1, Math.max(0, o.indexOf(row.value) + d))]);
    } else if (k === "Enter" || k === " ") { e.preventDefault(); if (row) choose(row); }
    else if (k === "Escape" || (e.ctrlKey && k === "g")) { e.preventDefault(); close(true); }
    else if (k === "Tab") { e.preventDefault(); close(true); }
    else {
      const hit = rows.find((r) => r.it?.hot?.some((h) => h.toLowerCase() === k.toLowerCase()));
      if (hit) { e.preventDefault(); choose(hit); }
    }
  });
  el.addEventListener("focusout", (e) => { if (!el.contains(e.relatedTarget)) setTimeout(() => { if (!el.contains(document.activeElement)) close(false); }, 0); });
  for (const r of rows) if (r.seg) paintSeg(r);
  el.style.visibility = "hidden";
  document.body.append(el);
  const a = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  const left = Math.min(Math.max(8, a.right + 28 - w), innerWidth - w - 8);
  const top = a.bottom + 6 + h > innerHeight - 8 ? Math.max(8, a.top - h - 6) : a.bottom + 6;
  el.style.left = `${left}px`; el.style.top = `${top}px`; el.style.visibility = "";
  mark(0);
  el.focus({ preventScroll: true });
  addEventListener("mousedown", outside, true); addEventListener("scroll", onScroll, true); addEventListener("resize", onScroll);
  openPop = { close, el };
  return openPop;
}
// the 30 px rounded "more" button every block uses
export function moreButton(extra = "") {
  const b = document.createElement("button");
  b.type = "button"; b.className = `cw-more ${extra}`.trim(); b.setAttribute("aria-label", "More");
  b.setAttribute("aria-haspopup", "menu"); b.tabIndex = -1; b.innerHTML = ICON.more;
  return b;
}

// ---------------- photos ----------------
const PHOTO = /^!\[((?:\\.|[^\\\]])*)\]\((\d{4}-\d{2}-\d{2}\/[a-z0-9][a-z0-9-]*\.(?:jpg|png|gif|webp|avif))(\s+"small")?\)\s*$/;
const unescapeAlt = (s) => s.replace(/\\([\\[\]])/g, "$1");
const escapeAlt = (s) => s.replace(/\s+/g, " ").trim().replace(/[\\[\]]/g, "\\$&");
const photoMd = (alt, path, small) => `![${escapeAlt(alt)}](${path}${small ? ' "small"' : ""})`;
const photoUrl = (path) => `/api/photo/${path}`;
const aspects = new Map();       // photo path → width / height, so a redrawn photo keeps its height at once

// Photo lines → groups: one photo, or two Small ones one after the other (they sit side by side).
function scanPhotos(doc) {
  const groups = [];
  let prev = null;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n), m = PHOTO.exec(line.text);
    if (!m) { prev = null; continue; }
    const it = { from: line.from, to: line.to, alt: unescapeAlt(m[1]), path: m[2], small: !!m[3],
      altFrom: line.from + 2, altTo: line.from + 2 + m[1].length };
    if (it.small && prev && prev.items.length === 1 && prev.items[0].small) { prev.items.push(it); prev.to = it.to; prev = null; }
    else { const g = { from: it.from, to: it.to, items: [it] }; groups.push(g); prev = g; }
  }
  return groups;
}
// A photo is selected while the cursor rests on its line: at the start of the group (the first photo) or at its end
// (the second of a pair; a single photo either way).
function selIndex(g, sel) {
  if (sel.ranges.length > 1 || !sel.main.empty) return -1;
  const h = sel.main.head;
  return h === g.from ? 0 : h === g.to ? g.items.length - 1 : -1;
}
function photoDecos(groups, sel) {
  return Decoration.set(groups.map((g) => Decoration.replace({
    widget: new PhotoWidget(g.items.map(({ alt, path, small }) => ({ alt, path, small })), selIndex(g, sel)), block: true,
  }).range(g.from, g.to)));
}
const photoField = StateField.define({
  create: (s) => { const groups = scanPhotos(s.doc); return { groups, deco: photoDecos(groups, s.selection) }; },
  update(v, tr) {
    if (!tr.docChanged && !tr.selection) return v;
    const groups = tr.docChanged ? scanPhotos(tr.state.doc) : v.groups;
    return { groups, deco: photoDecos(groups, tr.state.selection) };
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.atomicRanges.of((view) => view.state.field(f).deco)],
});
const groupAt = (state, pos) => state.field(photoField, false)?.groups.find((g) => g.from === pos || (pos > g.from && pos <= g.to)) || null;
export function selectedPhoto(state) {
  for (const g of state.field(photoField, false)?.groups || []) {
    const i = selIndex(g, state.selection);
    if (i >= 0) return { g, i, it: g.items[i] };
  }
  return null;
}
// A cursor placed inside a photo's markdown (vim's l / h, a click) rests on the photo instead.
const photoCursor = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged || tr.selection.ranges.length > 1 || !tr.selection.main.empty) return tr;
  const head = tr.selection.main.head;
  const g = tr.startState.field(photoField, false)?.groups.find((x) => head > x.from && head < x.to);
  if (!g) return tr;
  const forward = head > tr.startState.selection.main.head;
  return [tr, { selection: { anchor: forward ? g.to : g.from }, sequential: true }];
});
function groupDom(view, g) {
  for (const el of view.contentDOM.querySelectorAll(".cw-photos")) {
    try { if (view.posAtDOM(el) === g.from) return el; } catch { /* not in this view */ }
  }
  return null;
}

class PhotoWidget extends WidgetType {
  constructor(items, sel) { super(); this.items = items; this.sel = sel; this.key = JSON.stringify(items); }
  eq(o) { return o.key === this.key && o.sel === this.sel; }
  updateDOM(dom) {
    if (dom.__key !== this.key) return false;
    [...dom.querySelectorAll(".cw-photo")].forEach((f, i) => f.classList.toggle("sel", i === this.sel));
    return true;
  }
  toDOM(view) {
    const box = document.createElement("div");
    box.__key = this.key;
    const pair = this.items.length > 1;
    box.className = "cw-photos" + (pair ? " pair" : this.items[0].small ? " small" : "");
    this.items.forEach((it, i) => {
      const fig = document.createElement("figure");
      fig.className = "cw-photo" + (i === this.sel ? " sel" : "");
      const frame = document.createElement("div"); frame.className = "frame";
      const img = document.createElement("img");
      img.alt = it.alt || "A photo"; img.draggable = false; img.decoding = "async";
      if (aspects.has(it.path)) img.style.aspectRatio = String(aspects.get(it.path));
      let tries = 0;
      img.onload = () => { aspects.set(it.path, img.naturalWidth / img.naturalHeight); img.style.aspectRatio = ""; view.requestMeasure(); };
      // a photo brought back by undo may reach the server's folder a moment after its line: try again shortly
      img.onerror = () => {
        if (tries++ < 3) setTimeout(() => { img.src = `${photoUrl(it.path)}?r=${Date.now()}`; }, 900);
        else { frame.classList.add("missing"); frame.dataset.path = it.path; view.requestMeasure(); }
      };
      img.src = photoUrl(it.path);
      const more = moreButton("chip");
      more.setAttribute("aria-label", "Photo menu");
      more.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
      more.onclick = (e) => { e.stopPropagation(); const g = groupAt(view.state, view.posAtDOM(box)); if (g) { selectPhoto(view, g, i); photoMenu(view, g, i); } };
      frame.append(img, more);
      fig.append(frame);
      if (it.alt) { const cap = document.createElement("figcaption"); cap.textContent = it.alt; fig.append(cap); }
      fig.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || e.target.closest(".cw-cap-input, .cw-more")) return;
        e.preventDefault();
        const g = groupAt(view.state, view.posAtDOM(box));
        if (!g) return;
        selectPhoto(view, g, i);
        if (e.target.closest("figcaption")) editCaption(view, g, i);      // a click on the caption edits it
      });
      box.append(fig);
    });
    return box;
  }
  ignoreEvent() { return true; }
}
function selectPhoto(view, g, i) {
  view.focus();
  view.dispatch({ selection: { anchor: i === 0 ? g.from : g.to }, scrollIntoView: true, userEvent: "select" });
}
function current(view, g, i) {
  const ng = view.state.field(photoField).groups.find((x) => x.from === g.from) || null;
  return ng && ng.items[i] ? { g: ng, it: ng.items[i] } : null;
}
// Enter on a photo: its caption turns into a field in the same place and style. Enter there writes it and goes on
// to the line under the photo; Esc writes it and stays on the photo.
export function editCaption(view, g, i) {
  const dom = groupDom(view, g);
  const fig = dom?.querySelectorAll(".cw-photo")[i];
  if (!fig) return false;
  let cap = fig.querySelector("figcaption");
  if (!cap) { cap = document.createElement("figcaption"); fig.append(cap); view.requestMeasure(); }
  const input = document.createElement("input");
  input.className = "cw-cap-input"; input.type = "text"; input.value = g.items[i].alt;
  input.placeholder = "Add a caption"; input.setAttribute("aria-label", "Caption");
  input.spellcheck = true;
  cap.replaceChildren(input);
  fig.classList.add("editing");
  let done = false;
  const finish = (how) => {
    if (done) return;
    done = true;
    const val = input.value.replace(/\s+/g, " ").trim();
    fig.classList.remove("editing");
    if (val) cap.textContent = val; else { cap.remove(); view.requestMeasure(); }
    const c = current(view, g, i);
    if (!c) return;
    if (c.it.alt !== val) view.dispatch({ changes: { from: c.it.altFrom, to: c.it.altTo, insert: escapeAlt(val) }, userEvent: "input" });
    if (how === "stay") return;
    const n = current(view, g, i);
    view.focus();
    if (how === "back") { view.dispatch({ selection: { anchor: i === 0 ? n.g.from : n.g.to } }); return; }
    const doc = view.state.doc, end = n.g.to;
    if (end >= doc.length) view.dispatch({ changes: { from: end, insert: "\n" }, selection: { anchor: end + 1 }, scrollIntoView: true });
    else view.dispatch({ selection: { anchor: end + 1 }, scrollIntoView: true });
    toInsert(view);
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); finish("next"); }
    else if (e.key === "Escape") { e.preventDefault(); finish("back"); }
  });
  input.addEventListener("blur", () => finish("stay"));
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  return true;
}
function removePhoto(view, g, i) {
  const c = current(view, g, i);
  if (!c) return;
  const doc = view.state.doc, line = doc.lineAt(c.it.from);
  const range = line.number < doc.lines ? { from: line.from, to: line.to + 1 } : line.number > 1 ? { from: line.from - 1, to: line.to } : { from: line.from, to: line.to };
  view.dispatch({ changes: range, selection: { anchor: range.from }, scrollIntoView: true, userEvent: "delete" });
  view.focus();
  host.toast("Photo removed · Ctrl+Z brings it back");
}
function setPhoto(view, g, i, patch) {
  const c = current(view, g, i);
  if (!c) return;
  const it = { ...c.it, ...patch };
  view.dispatch({ changes: { from: c.it.from, to: c.it.to, insert: photoMd(it.alt, it.path, it.small) }, userEvent: "input" });
}
async function copyImage(path) {
  try {
    const blob = await (await fetch(photoUrl(path))).blob();
    let png = blob;
    if (blob.type !== "image/png") {      // the clipboard takes PNG everywhere
      const bmp = await createImageBitmap(blob);
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      png = await new Promise((r) => c.toBlob(r, "image/png"));
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    host.toast("Photo copied");
  } catch { host.toast("Could not copy the photo"); }
}
async function revealPhoto(path) {
  try {
    const r = await (await fetch("/api/photo/reveal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) })).json();
    if (!r.ok) host.toast(`The photo is in the diary folder: ${path.slice(0, 4)}/${path}`);
  } catch { host.toast("Could not open the folder"); }
}
function pickFile(onFile) {
  const f = document.createElement("input");
  f.type = "file"; f.accept = "image/jpeg,image/png,image/gif,image/webp,image/avif";
  f.onchange = () => { if (f.files[0]) onFile(f.files[0]); };
  f.click();
}
export function photoMenu(view, g, i) {
  const dom = groupDom(view, g), fig = dom?.querySelectorAll(".cw-photo")[i], chip = fig?.querySelector(".cw-more");
  if (!chip) return false;
  const it = g.items[i];
  // the photo keeps its ring while its menu is open, also when a size change draws it anew
  const mark = () => {
    const c = current(view, g, i), f = c && groupDom(view, c.g)?.querySelectorAll(".cw-photo")[i];
    f?.classList.add("menu-open"); f?.querySelector(".cw-more")?.classList.add("open");
  };
  mark();
  popMenu(chip, [
    { icon: ICON.cap, label: "Edit caption", key: "Enter", run: () => { const c = current(view, g, i); if (c) editCaption(view, c.g, i); } },
    { group: "Size" },
    { seg: [["small", "Small"], ["full", "Full width"]], label: "Size", value: it.small ? "small" : "full",
      pick: (v) => { setPhoto(view, g, i, { small: v === "small" }); mark(); } },
    "sep",
    { icon: ICON.swap, label: "Replace…", run: () => pickFile(async (file) => {
      try { const path = await upload(host.dateOf(view), file); setPhoto(view, g, i, { path }); } catch (e) { host.toast(e.message); }
    }) },
    { icon: ICON.copy, label: "Copy image", run: () => copyImage(it.path) },
    { icon: ICON.folder, label: "Show in folder", run: () => revealPhoto(it.path) },
    "sep",
    { icon: ICON.trash, label: "Remove photo", key: "Del", hot: ["Delete", "Backspace"], quiet: true, run: () => removePhoto(view, g, i) },
  ], {
    label: "Photo",
    onClose: (refocus) => {
      for (const el of view.contentDOM.querySelectorAll(".cw-photo.menu-open")) el.classList.remove("menu-open");
      for (const el of view.contentDOM.querySelectorAll(".cw-more.open")) el.classList.remove("open");
      if (refocus) view.focus();
    },
  });
  return true;
}
async function upload(date, file) {
  const r = await fetch(`/api/photo/${date}`, { method: "POST", body: file,
    headers: { "x-filename": encodeURIComponent(file.name || ""), "content-type": "application/octet-stream" } });
  let j = {};
  try { j = await r.json(); } catch { /* not JSON */ }
  if (!r.ok || !j.path) throw new Error(j.error || "The photo could not be added");
  return j.path;
}
const isImage = (f) => /^image\/(jpeg|png|gif|webp|avif)$/.test(f.type) || /\.(jpe?g|png|gif|webp|avif)$/i.test(f.name || "");
// Adds pictures as lines of their own at `at` (before or after a line, or the cursor's line), then opens the
// caption of the last one.
async function addPhotos(view, files, at) {
  const imgs = [...files].filter(isImage);
  if (!imgs.length) { if (files.length) host.toast("Only pictures can go in (jpg, png, gif, webp, avif)"); return false; }
  const date = host.dateOf(view);
  if (!date) return false;
  let paths;
  try { paths = await Promise.all(imgs.map((f) => upload(date, f))); } catch (e) { host.toast(e.message); return false; }
  const md = paths.map((p) => photoMd("", p, false)).join("\n");
  const doc = view.state.doc;
  let insert, pos;
  if (!at) {
    const line = doc.lineAt(view.state.selection.main.head);
    at = line.text.trim() ? { pos: line.to, after: true } : { pos: line.from, empty: line };
  }
  if (at.empty) { pos = at.empty.from; insert = md; view.dispatch({ changes: { from: at.empty.from, to: at.empty.to, insert } }); }
  else if (at.after) { pos = at.pos + 1; insert = `\n${md}`; view.dispatch({ changes: { from: at.pos, insert } }); }
  else { pos = at.pos; insert = `${md}\n`; view.dispatch({ changes: { from: at.pos, insert } }); }
  const lastLine = view.state.doc.lineAt(pos + md.length);
  const g = groupAt(view.state, lastLine.from);
  if (!g) return true;
  const i = g.items.findIndex((x) => x.from === lastLine.from);
  selectPhoto(view, g, Math.max(0, i));
  requestAnimationFrame(() => { const c = current(view, g, Math.max(0, i)); if (c) editCaption(view, c.g, Math.max(0, i)); });
  return true;
}
// The slash menu's Photo row picks a file and hands it here: it goes in like a pasted picture, at the cursor.
window.candlewickAddPhoto = (view, file) => addPhotos(view, [file]);

// While a picture is dragged over a day, the card gets a faint accent outline and a line shows the gap it will drop
// into. Nothing moves until it is dropped.
let dropLine = null, dropTimer = 0, dropAt = null;
function dropTarget(e) {
  const day = e.target?.closest?.(".day");
  const ed = day?.querySelector(".cm-editor");
  const view = ed && EditorView.findFromDOM(ed);
  if (!view) return null;
  const doc = view.state.doc;
  const blk = view.lineBlockAtHeight(e.clientY - view.documentTop);
  const before = e.clientY < view.documentTop + (blk.top + blk.bottom) / 2;
  const y = view.documentTop + (before ? blk.top : blk.bottom);
  const line = doc.lineAt(before ? blk.from : blk.to);
  const at = !line.text.trim() && doc.length ? { empty: line } : before ? { pos: blk.from } : { pos: blk.to, after: true };
  if (!doc.length) at.empty = doc.line(1);
  return { day, view, y, at };
}
function hideDrop() {
  dropLine?.remove(); dropLine = null; dropAt = null;
  for (const d of document.querySelectorAll(".day.cw-drop")) d.classList.remove("cw-drop");
}
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); e.stopPropagation();      // also keeps CodeMirror's own text drop cursor away
  clearTimeout(dropTimer); dropTimer = setTimeout(hideDrop, 150);
  const t = dropTarget(e);
  if (!t) { hideDrop(); e.dataTransfer.dropEffect = "none"; return; }
  e.dataTransfer.dropEffect = "copy";
  for (const d of document.querySelectorAll(".day.cw-drop")) if (d !== t.day) d.classList.remove("cw-drop");
  t.day.classList.add("cw-drop");
  if (!dropLine || dropLine.parentNode !== t.day) {
    dropLine?.remove();
    dropLine = document.createElement("div"); dropLine.className = "cw-dropline"; dropLine.setAttribute("aria-hidden", "true");
    dropLine.innerHTML = "<span>Drop to add here</span>";
    t.day.append(dropLine);
  }
  dropLine.style.top = `${t.y - t.day.getBoundingClientRect().top}px`;
  dropAt = t;
}, true);
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); e.stopPropagation();
  const t = dropTarget(e) || dropAt;
  hideDrop();
  if (t) addPhotos(t.view, e.dataTransfer.files, t.at);
}, true);

// ---------------- quotes: "> " lines (not the "> [!feel]" callouts) ----------------
const QUOTE = /^>(?!\s*\[!)\s?/;
class QuoteMark extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement("span"); s.className = "cw-qmark"; s.textContent = ">"; s.setAttribute("aria-hidden", "true"); return s; }
}
const quoteMark = Decoration.replace({ widget: new QuoteMark() });
// The cursor never rests inside the hidden "> " (Home, clicks and vim's 0 land on the words).
const quoteCursor = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged || tr.selection.ranges.length > 1 || !tr.selection.main.empty) return tr;
  const head = tr.selection.main.head, line = tr.newDoc.lineAt(head), m = QUOTE.exec(line.text);
  if (!m || head >= line.from + m[0].length) return tr;
  return [tr, { selection: { anchor: line.from + m[0].length }, sequential: true }];
});
// Enter continues a quote; Enter on an empty "> " line ends it (like lists).
function quoteEnter(view) {
  if (inVimNormal(view)) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head), m = QUOTE.exec(line.text);
  if (!m || sel.head < line.from + m[0].length) return false;
  if (!line.text.slice(m[0].length).trim()) {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: "" }, userEvent: "delete" });
    return true;
  }
  const insert = "\n> ";
  view.dispatch({ changes: { from: sel.head, insert }, selection: { anchor: sel.head + insert.length }, scrollIntoView: true, userEvent: "input" });
  return true;
}
// Backspace right after the hidden "> " turns the line back into plain text.
function quoteBackspace(view) {
  if (inVimNormal(view)) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head), m = QUOTE.exec(line.text);
  if (!m || sel.head !== line.from + m[0].length) return false;
  view.dispatch({ changes: { from: line.from, to: line.from + m[0].length }, userEvent: "delete" });
  return true;
}

// ---------------- links ----------------
const MDLINK = /(?<!!)\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
const BARE = /\bhttps?:\/\/[^\s<>"'`]+/g;
// Every link in a line of text: { from, to, url, label, named } (offsets in the line).
export function linkSpans(text) {
  const out = [];
  MDLINK.lastIndex = 0;
  for (let m; (m = MDLINK.exec(text));) out.push({ from: m.index, to: m.index + m[0].length, url: m[2], label: m[1], named: true });
  BARE.lastIndex = 0;
  for (let m; (m = BARE.exec(text));) {
    let url = m[0];
    // trailing punctuation belongs to the sentence; a closing bracket only when the address has no opening one
    while (/[.,;:!?'")\]]$/.test(url) && !(url.endsWith(")") && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length)) url = url.slice(0, -1);
    const from = m.index, to = from + url.length;
    if (to - from > 8 && !out.some((s) => from < s.to && to > s.from)) out.push({ from, to, url, label: siteName(url), named: false });
  }
  return out.sort((a, b) => a.from - b.from);
}
export function siteName(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}
// Opens an address in the default browser (the desktop app sends new windows to the system browser).
export function openUrl(url) {
  if (!/^https?:\/\//i.test(url)) return;
  window.open(url, "_blank", "noopener,noreferrer");
}
let tip = null, tipTimer = 0;
function showTip(el, url) {
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => {
    hideTip();
    tip = document.createElement("div"); tip.className = "cw-tip"; tip.setAttribute("role", "tooltip");
    const u = document.createElement("div"); u.className = "u"; u.textContent = url;
    const k = document.createElement("div"); k.className = "keys";
    const a = document.createElement("span"); a.textContent = "Click opens it in your browser";
    const b = document.createElement("span"); const kb = document.createElement("kbd");
    kb.textContent = host.usesVim() ? "gx" : "Ctrl+Enter"; b.append(kb, " from the keys");
    k.append(a, b); tip.append(u, k);
    tip.style.visibility = "hidden"; document.body.append(tip);
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = `${Math.max(8, Math.min(r.left - 12, innerWidth - w - 8))}px`;
    tip.style.top = `${r.bottom + 8 + h > innerHeight - 8 ? r.top - h - 8 : r.bottom + 8}px`;
    tip.style.visibility = "";
  }, 280);
}
function hideTip() { clearTimeout(tipTimer); tip?.remove(); tip = null; }
addEventListener("scroll", hideTip, { passive: true, capture: true });
class LinkWidget extends WidgetType {
  constructor(label, url) { super(); this.label = label; this.url = url; }
  eq(o) { return o.label === this.label && o.url === this.url; }
  toDOM() {
    const a = document.createElement("span");
    a.className = "cw-link"; a.setAttribute("role", "link"); a.dataset.url = this.url;
    a.textContent = this.label; a.insertAdjacentHTML("beforeend", ICON.out);
    a.onmousedown = (e) => { if (e.button === 0) e.preventDefault(); };
    a.onclick = (e) => { e.preventDefault(); hideTip(); openUrl(this.url); };
    a.onmouseenter = () => showTip(a, this.url);
    a.onmouseleave = hideTip;
    return a;
  }
  ignoreEvent(e) { return e.type !== "dragstart"; }
}
const linkRaw = Decoration.mark({ class: "cw-link-raw" }), linkBracket = Decoration.mark({ class: "cw-link-b" });
function linkAt(state, pos) {
  const line = state.doc.lineAt(pos);
  return linkSpans(line.text).map((s) => ({ ...s, from: s.from + line.from, to: s.to + line.from })).find((s) => pos >= s.from && pos <= s.to) || null;
}
// The arrow keys step into a link's address (it opens up while the cursor is inside), not over it.
function intoLink(dir) {
  return (view) => {
    const sel = view.state.selection.main;
    if (!sel.empty || inVimNormal(view)) return false;
    const l = linkAt(view.state, sel.head);
    if (!l || (dir < 0 ? sel.head !== l.to : sel.head !== l.from)) return false;
    view.dispatch({ selection: { anchor: sel.head + dir }, scrollIntoView: true, userEvent: "select" });
    return true;
  };
}

// ---------------- tags ----------------
export const TAG = /(?<![\p{L}\p{N}_#&/\\])#(\p{L}(?:[\p{L}\p{N}_-]*[\p{L}\p{N}])?)/gu;
function tagSpans(text, links) {
  const out = [];
  TAG.lastIndex = 0;
  for (let m; (m = TAG.exec(text));) {
    const from = m.index, to = from + m[0].length;
    if (!links.some((s) => from < s.to && to > s.from)) out.push({ from, to, name: m[1] });
  }
  return out;
}
function tagAt(state, pos) {
  const line = state.doc.lineAt(pos);
  const t = tagSpans(line.text, linkSpans(line.text)).find((s) => pos >= line.from + s.from && pos <= line.from + s.to);
  return t ? t.name : null;
}
const tagMarks = new Map();
const tagMark = (name) => tagMarks.get(name) || (tagMarks.set(name, Decoration.mark({ class: "cw-tag", attributes: { "data-tag": name } })), tagMarks.get(name));
const tagHash = Decoration.mark({ class: "cw-tag-hash" });

// ---------------- the line decorations for quotes, links and tags ----------------
function buildBlocks(view) {
  const decos = [], doc = view.state.doc;
  const focus = view.hasFocus, sel = view.state.selection;
  const head = sel.main.head, headLine = doc.lineAt(head).number;
  const quoted = (n) => n >= 1 && n <= doc.lines && QUOTE.test(doc.line(n).text);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = doc.lineAt(pos), t = line.text;
      pos = line.to + 1;
      if (PHOTO.test(t)) continue;
      const q = QUOTE.exec(t);
      if (q) {
        // the quote block this line is in, to know its first and last line and whether the cursor is inside it
        let a = line.number, z = line.number;
        while (quoted(a - 1)) a--;
        while (quoted(z + 1)) z++;
        const editing = focus && headLine >= a && headLine <= z;
        const src = line.number === z && line.number > a && /^—\s/.test(t.slice(q[0].length));
        const cls = ["cw-quote", line.number === a && "cw-q-first", line.number === z && "cw-q-last", editing && "cw-q-edit",
          editing && line.number === headLine && "cw-q-cur", src && "cw-q-src"].filter(Boolean).join(" ");
        decos.push(Decoration.line({ class: cls }).range(line.from));
        decos.push(quoteMark.range(line.from, line.from + q[0].length));
      } else if (t.trim() && quoted(line.number - 1)) {
        decos.push(Decoration.line({ class: "cm-para" }).range(line.from));     // the usual paragraph gap after a quote
      }
      if (line.length > 4000) continue;
      const links = linkSpans(t);
      for (const l of links) {
        const a = line.from + l.from, z = line.from + l.to;
        const inside = focus && sel.ranges.some((r) => (r.empty ? r.head > a && r.head < z : r.from < z && r.to > a));
        if (inside) {
          decos.push(linkRaw.range(a, z));
          if (l.named) {
            decos.push(linkBracket.range(a, a + 1));
            const mid = a + 1 + l.label.length;
            decos.push(linkBracket.range(mid, mid + 2), linkBracket.range(z - 1, z));
          }
        } else decos.push(Decoration.replace({ widget: new LinkWidget(l.label, l.url) }).range(a, z));
      }
      for (const s of tagSpans(t, links)) {
        decos.push(tagMark(s.name).range(line.from + s.from, line.from + s.to));
        decos.push(tagHash.range(line.from + s.from, line.from + s.from + 1));
      }
    }
  }
  return Decoration.set(decos, true);
}
const blocksPreview = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = buildBlocks(v); }
  update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) this.decorations = buildBlocks(u.view); }
}, { decorations: (v) => v.decorations });

// ---------------- keys ----------------
// Ctrl+Enter (vim: gx) opens the link or the tag under the cursor.
export function openAtCaret(view) {
  const head = view.state.selection.main.head;
  const l = linkAt(view.state, head);
  if (l) { openUrl(l.url); return true; }
  const t = tagAt(view.state, head);
  if (t) { openTagPage(t, view); return true; }
  return false;
}
// Ctrl+. (vim: g.) opens the ⋯ menu of the block under the cursor.
export function blockMenu(view) {
  const s = selectedPhoto(view.state);
  return s ? photoMenu(view, s.g, s.i) : false;
}
const photoKeys = (run) => (view) => { const s = selectedPhoto(view.state); return !!s && run(view, s); };
const blockKeys = Prec.highest(keymap.of([
  { key: "Enter", run: photoKeys((v, s) => editCaption(v, s.g, s.i)) },
  { key: "Delete", run: photoKeys((v, s) => (removePhoto(v, s.g, s.i), true)) },
  { key: "Backspace", run: photoKeys((v, s) => (removePhoto(v, s.g, s.i), true)) },
  { key: "Mod-.", run: blockMenu },
  { key: "Mod-Enter", run: openAtCaret },
  { key: "Enter", run: quoteEnter },
  { key: "Backspace", run: quoteBackspace },
  { key: "ArrowLeft", run: intoLink(-1) },
  { key: "ArrowRight", run: intoLink(1) },
  { key: "Ctrl-b", run: (v) => host.keysMode() === "emacs" && intoLink(-1)(v) },
  { key: "Ctrl-f", run: (v) => host.keysMode() === "emacs" && intoLink(1)(v) },
]));
Vim.defineAction("openAtCaret", (cm) => { openAtCaret(cm.cm6); });
Vim.defineAction("blockMenu", (cm) => { blockMenu(cm.cm6); });
Vim.mapCommand("gx", "action", "openAtCaret", {}, { context: "normal" });
Vim.mapCommand("g.", "action", "blockMenu", {}, { context: "normal" });

// Typing while a photo is selected starts a new line under it (the photo's markdown is never split).
const photoTyping = EditorView.inputHandler.of((view, from, to, text) => {
  const s = selectedPhoto(view.state);
  if (!s || from !== to || inVimNormal(view)) return false;
  const at = s.g.to;
  view.dispatch({ changes: { from: at, insert: `\n${text}` }, selection: { anchor: at + 1 + text.length }, scrollIntoView: true, userEvent: "input.type" });
  return true;
});
const blockEvents = EditorView.domEventHandlers({
  paste(e, view) {
    const files = [...(e.clipboardData?.files || [])];
    if (files.some(isImage)) { e.preventDefault(); addPhotos(view, files); return true; }
    // a link pasted over selected words names it: [words](https://…)
    const text = (e.clipboardData?.getData("text/plain") || "").trim(), sel = view.state.selection.main;
    if (/^https?:\/\/\S+$/.test(text) && !sel.empty && view.state.selection.ranges.length === 1) {
      const words = view.state.sliceDoc(sel.from, sel.to);
      if (!words.includes("\n") && !/^https?:\/\//.test(words.trim())) {
        e.preventDefault();
        const md = `[${words.replace(/[[\]]/g, "")}](${text})`;
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: md }, selection: { anchor: sel.from + md.length }, userEvent: "input.paste" });
        return true;
      }
    }
    return false;
  },
  mousedown(e, view) {
    const t = e.target.closest?.(".cw-tag");
    if (!t || e.button !== 0 || e.shiftKey) return false;
    e.preventDefault();
    openTagPage(t.dataset.tag || t.closest("[data-tag]")?.dataset.tag, view);
    return true;
  },
});
// The editor shows no cursor of its own while a photo is selected: the ring on the photo is the cursor.
const photoCaret = EditorView.editorAttributes.compute([photoField], (s) => (selectedPhoto(s) ? { class: "cw-photo-on" } : {}));

export function blockExtensions() {
  return [blockKeys, photoTyping, photoField, photoCursor, photoCaret, quoteCursor, blocksPreview, blockEvents];
}

// ---------------- the tag page: only the days that carry a tag ----------------
// Clicking a tag (or Ctrl+Enter / gx on it) turns the page into "#walks · 12 days since 2 November", newest first,
// each day reduced to the lines with the tag. ↑ ↓ (j k) move, Enter opens that day at the line, Esc comes back to
// the same scroll and cursor.
let tagState = null;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function dayMonth(d) {
  const [y, m, dd] = d.split("-").map(Number);
  return `${dd} ${MONTHS[m - 1]}${String(y) !== host.today().slice(0, 4) ? ` ${y}` : ""}`;
}
function ago(d) {
  const n = Math.round((Date.parse(host.today()) - Date.parse(d)) / 864e5);
  if (n <= 0) return "today";
  if (n === 1) return "yesterday";
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${Math.round(n / 7)} weeks ago`;
  if (n < 365) return `${Math.round(n / 30)} months ago`;
  const y = Math.round(n / 365);
  return y === 1 ? "a year ago" : `${y} years ago`;
}
// a line as the page shows it: markup hidden, links as their site, every tag drawn as a tag (this one picked out)
function hitLine(line, name) {
  const p = document.createElement("p");
  const t = host.shownText(line);
  const links = linkSpans(t), tags = tagSpans(t, links);
  const parts = [...links.map((l) => ({ ...l, kind: "link" })), ...tags.map((s) => ({ ...s, kind: "tag" }))].sort((a, b) => a.from - b.from);
  let at = 0;
  for (const s of parts) {
    p.append(t.slice(at, s.from));
    const el = document.createElement("span");
    if (s.kind === "link") { el.className = "cw-hit-link"; el.textContent = s.label; }
    else {
      el.className = "cw-tg" + (s.name.toLowerCase() === name.toLowerCase() ? " hl" : "");
      const i = document.createElement("i"); i.textContent = "#"; el.append(i, s.name);
    }
    p.append(el); at = s.to;
  }
  p.append(t.slice(at));
  return p;
}
export async function openTagPage(name, view) {
  if (!name) return;
  let data;
  try {
    const r = await fetch(`/api/tag?name=${encodeURIComponent(name)}`);
    if (!r.ok) return;
    data = await r.json();
  } catch { host.toast("Could not look up the tag"); return; }
  hideTip();
  if (!tagState) {
    const v = view || null;
    tagState = { scroll: scrollY, view: v, sel: v?.state.selection };
  }
  document.getElementById("tagpage")?.remove();
  const page = document.createElement("section");
  page.id = "tagpage"; page.className = "cw-tagpage"; page.tabIndex = -1;
  page.setAttribute("aria-label", `Days tagged #${name}`);
  const head = document.createElement("header"); head.className = "fhead";
  const title = document.createElement("div");
  const h = document.createElement("h2"); h.innerHTML = "<i>#</i>"; h.append(name);
  const sub = document.createElement("p"); sub.className = "sub2";
  const n = data.days.length;
  sub.textContent = n === 0 ? "No days carry this tag yet"
    : n === 1 ? `1 day · ${dayMonth(data.days[0].date)}` : `${n} days since ${dayMonth(data.days.at(-1).date)} · newest first`;
  title.append(h, sub);
  const back = document.createElement("button");
  back.type = "button"; back.className = "cw-back"; back.innerHTML = "All days <kbd>Esc</kbd>";
  back.onclick = () => closeTagPage(true);
  head.append(title, back);
  const list = document.createElement("div"); list.className = "hits"; list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", `Days tagged #${name}`);
  const hits = data.days.map((d, i) => {
    const el = document.createElement("article");
    el.className = "hit"; el.setAttribute("role", "option"); el.id = `hit-${i}`;
    const dt = document.createElement("div"); dt.className = "dt";
    const b = document.createElement("b"); b.textContent = host.longDate(d.date);
    const s = document.createElement("span"); s.textContent = ago(d.date); s.dataset.ago = s.textContent;
    dt.append(b, s); el.append(dt);
    for (const l of d.lines) el.append(hitLine(l, name));
    el.onmousedown = (e) => e.preventDefault();
    el.onclick = () => { select(i); openHit(i); };
    list.append(el);
    return el;
  });
  page.append(head, list);
  host.daysEl.after(page);
  document.documentElement.classList.add("cw-tagmode");
  let cur = 0;
  function select(i) {
    if (!hits.length) return;
    cur = Math.min(Math.max(i, 0), hits.length - 1);
    hits.forEach((el, j) => {
      el.classList.toggle("sel", j === cur); el.setAttribute("aria-selected", String(j === cur));
      const s = el.querySelector(".dt span"); s.textContent = j === cur ? "Enter to open this day" : s.dataset.ago;
    });
    list.setAttribute("aria-activedescendant", hits[cur].id);
    hits[cur].scrollIntoView({ block: "nearest" });
  }
  function openHit(i) {
    const d = data.days[i];
    closeTagPage(false);
    host.openDayAt(d.date, d.lines[0]);
  }
  page.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowDown" || k === "j" || (e.ctrlKey && k === "n")) { e.preventDefault(); select(cur + 1); }
    else if (k === "ArrowUp" || k === "k" || (e.ctrlKey && k === "p")) { e.preventDefault(); select(cur - 1); }
    else if (k === "Enter") { e.preventDefault(); if (hits.length) openHit(cur); }
    else if (k === "Escape" || (e.ctrlKey && k === "g")) { e.preventDefault(); closeTagPage(true); }
    else if (k === "Home" || k === "g") { e.preventDefault(); select(0); }
    else if (k === "End" || k === "G") { e.preventDefault(); select(hits.length - 1); }
  });
  scrollTo(0, 0);
  select(0);
  page.focus({ preventScroll: true });
}
// Back to all days: the same scroll and cursor as before (restore), or leave them to the day being opened.
export function closeTagPage(restore) {
  const page = document.getElementById("tagpage");
  if (!page) return;
  page.remove();
  document.documentElement.classList.remove("cw-tagmode");
  host.remeasure();
  const st = tagState; tagState = null;
  if (!restore || !st) return;
  scrollTo(0, st.scroll);
  const v = st.view;
  if (v && v.dom.isConnected) {
    v.focus();
    if (st.sel) v.dispatch({ selection: st.sel });
    requestAnimationFrame(() => scrollTo(0, st.scroll));
  }
}
