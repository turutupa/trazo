// "Cursor while writing: Smooth" (Settings → Keys): the writing cursor glides to where it goes instead of jumping.
//
// CodeMirror draws the cursor as one element in a layer and moves it by setting its left and top (it keeps the element
// between updates, but also moves it for a new font, a resize or a line that grew above). A CSS transition would glide
// for all of those, and would fall behind a held key by restarting on every letter. So the element always sits at its
// true place, and only a move made with the keyboard plays a short animation from the old place to the new one, never
// longer than the time since the last move, so each glide is over when the next letter arrives.
import { ViewPlugin } from "@codemirror/view";

const GLIDE = 90;             // ms, for a single move
const FRAME = 16;             // the glide starts one frame in, so the cursor leaves with the letter, not after it
const EASE_OUT = "cubic-bezier(.22, .61, .36, 1)";
const JUST_NOW = 200;         // ms: a change this soon after a key press or typed text came from it

// Keys and typed text on one side, the pointer on the other: whichever came last says who is moving the cursor.
let typedAt = -1e9, pointedAt = -1e9;
for (const t of ["keydown", "beforeinput", "compositionupdate"]) document.addEventListener(t, () => { typedAt = performance.now(); }, true);
document.addEventListener("pointerdown", () => { pointedAt = performance.now(); }, true);
const byKeyboard = () => performance.now() - typedAt < JUST_NOW && typedAt > pointedAt;

// on(): the choice is Smooth (and motion is welcome). mode(view): "line" (standard keys, vim's insert mode), "block"
// (emacs, whose cursor is a block drawn in a layer of its own), or "" when the cursor is not one that glides (vim's
// other modes). look(view): anything that changes when the card is drawn in another font.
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
    const m = mode(u.view), l = look(u.view), same = m === this.mode && l === this.look;
    this.mode = m; this.look = l;
    const moved = u.docChanged || u.selectionSet;
    if (!same) this.stop();                          // a new font or another mode: the cursor simply is where it belongs
    else if (!moved) { if (u.geometryChanged && this.run) u.view.requestMeasure(this.drawn); }
    else if (!m || !u.view.hasFocus || !byKeyboard() || performance.now() - this.focusedAt < 60
      || u.transactions.some((tr) => tr.isUserEvent("select.pointer")) || !on()) this.stop();
    else {
      if (!this.from) this.from = this.place();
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
    const dx = from.x - parseFloat(el.style.left), dy = from.y - parseFloat(el.style.top);
    if (!(Math.hypot(dx, dy) >= 0.5)) return;
    const now = performance.now(), since = now - this.movedAt;
    this.movedAt = now;
    // To another line only straight up or down, and only to a near one. Enter in the middle of a line, a word that
    // wraps and long jumps land at once: a swoop across the text would only draw the eye to the wrong place.
    const h = Math.max(from.h, parseFloat(el.style.height) || 0);
    // (Straight, but for the few px by which the letters of two lines never quite line up.)
    if (Math.abs(dy) > h * 0.3 && (Math.abs(dx) > h * 0.35 || Math.abs(dy) > h * 3)) return;
    const ms = Math.max(2 * FRAME, Math.min(GLIDE, since * 0.9));
    const anim = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
      { duration: ms, easing: ms < GLIDE / 2 ? "linear" : EASE_OUT });     // held keys: one even motion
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
