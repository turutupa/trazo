// "Cursor while writing: Smooth" (Settings → Keys): the writing cursor glides to where it goes instead of jumping.
//
// CodeMirror draws the cursor as one element in a layer and moves it by setting its left and top (it keeps the element
// between updates, but also moves it for a new font, a resize or a line that grew above). A CSS transition would glide
// for all of those, and would fall behind a held key by restarting on every letter. So the element always sits at its
// true place, and only a move the writer made (a key, typed text, a click) plays a short animation from the old place to
// the new one, about as long as the time since the last move at most, so it is never more than a letter behind.
import { ViewPlugin } from "@codemirror/view";

const GLIDE = 90, FAR = 170;  // ms, for a move to the next letter and for one across the card
const REACH = 420;            // px: a longer way is only shown from this far, so it never turns into a streak
const FRAME = 16;             // the glide starts one frame in, so the cursor leaves with the letter, not after it
const EASE_OUT = "cubic-bezier(.22, .61, .36, 1)";
const JUST_NOW = 200;         // ms: a change this soon after a key press or typed text came from it

// The last key, typed text or click: a move right after one is the writer's own.
let typedAt = -1e9, pointedAt = -1e9;
for (const t of ["keydown", "beforeinput", "compositionupdate"]) document.addEventListener(t, () => { typedAt = performance.now(); }, true);
document.addEventListener("pointerdown", () => { pointedAt = performance.now(); }, true);
const byWriter = () => performance.now() - Math.max(typedAt, pointedAt) < JUST_NOW;

// on(): the choice is Smooth (and motion is welcome). mode(view): "line" (standard keys, vim's insert mode), "block"
// (emacs and vim's other modes, whose cursor is a block drawn in a layer of its own). look(view): anything that changes when the card is drawn in another font.
export const smoothCaret = ({ on, mode, look }) => ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.mode = mode(view); this.look = look(view);
    this.from = null;         // where the cursor was seen before the changes now on their way to the screen
    this.run = null;          // the glide under way: { anim, el, to }
    this.movedAt = -1e9; this.focusedAt = -1e9;
    this.onFocus = () => { this.focusedAt = performance.now(); this.stop(); };
    view.contentDOM.addEventListener("focus", this.onFocus);
    this.drawn = { key: this, read: () => {}, write: () => (this.from ? this.glide() : this.settle()) };
  }
  update(u) {
    const m = mode(u.view), l = look(u.view), same = l === this.look, moved = u.docChanged || u.selectionSet;
    const was = moved && same && !this.from ? this.place() : null;     // read while the old cursor is still the one drawn
    this.mode = m; this.look = l;
    if (!same) this.stop();                          // a new font: the cursor simply is where it belongs
    else if (!moved) { if (u.geometryChanged && this.run) u.view.requestMeasure(this.drawn); }
    else if (!u.view.hasFocus || !byWriter() || performance.now() - this.focusedAt < 60 || !on()) this.stop();
    else {
      if (!this.from) this.from = was;
      // runs after the cursor layers' own drawing in the same frame: they asked for theirs earlier in this update
      if (this.from) u.view.requestMeasure(this.drawn);
    }
  }
  el() {
    const layer = this.mode === "block" ? ".cm-vimCursorLayer" : ".cm-cursorLayer:not(.cm-vimCursorLayer)";
    const all = this.view.scrollDOM.querySelectorAll(`:scope > ${layer} > *`);
    return all.length === 1 ? all[0] : null;            // several cursors at once stay as they are
  }
  // where the cursor is seen right now: its true place, plus what is left of a glide under way
  place() {
    const el = this.el();
    if (!el) return null;
    const p = { x: parseFloat(el.style.left), y: parseFloat(el.style.top), h: parseFloat(el.style.height) || 20 };
    if (this.run?.el === el) { const t = new DOMMatrix(getComputedStyle(el).transform); p.x += t.m41; p.y += t.m42; }
    return p;
  }
  glide() {
    const from = this.from;
    this.stop();
    const el = this.el();
    if (!el) return;
    let dx = from.x - parseFloat(el.style.left), dy = from.y - parseFloat(el.style.top);
    const way = Math.hypot(dx, dy);
    if (!(way >= 0.5)) return;
    if (way > REACH) { dx *= REACH / way; dy *= REACH / way; }
    const now = performance.now(), since = now - this.movedAt;
    this.movedAt = now;
    const full = GLIDE + (FAR - GLIDE) * Math.min(1, way / REACH);      // the eye needs a little longer for a longer way
    // A held key: each step lasts until just after the next one starts, from wherever the cursor is seen by then, so the
    // steps join into one even motion, at most a letter behind.
    const ms = Math.max(2 * FRAME, Math.min(full, since + FRAME));
    const anim = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
      { duration: ms, easing: since < GLIDE ? "linear" : EASE_OUT });
    anim.currentTime = FRAME;
    const run = this.run = { anim, el, to: el.style.left + el.style.top };
    el.classList.add("cw-gliding");
    anim.onfinish = () => { if (this.run === run) this.stop(); };
  }
  // the page changed by itself during a glide: if that moved the cursor, it goes there at once
  settle() { if (this.run && this.run.el.style.left + this.run.el.style.top !== this.run.to) this.stop(); }
  stop() {
    this.from = null;
    const run = this.run; this.run = null;
    if (run) { run.anim.cancel(); run.el.classList.remove("cw-gliding"); }
  }
  destroy() { this.stop(); this.view.contentDOM.removeEventListener("focus", this.onFocus); }
});
