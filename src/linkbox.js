// "Edit link": the words and the address of a link, in a small box under it (Ctrl+., vim's g., or Edit in the note that
// shows over a link). Enter keeps, Esc leaves it as it was, and the cursor is back where it was, in the same key mode.
import { getCM } from "@replit/codemirror-vim";
import { edges, framed } from "./look.js";
import { closeMenu } from "./popover.js";
import { linkAt, wholeLink } from "./lines.js";
import { linkSpans, siteName } from "./blocks.js";

let open = null;                 // closes the one that is open
export const closeLinkBox = () => open?.(false);

// The link as it is written: an address alone when its words are only its site's name.
// (`alone` is false where the words after it would be read as part of the address)
export function linkText(words, address, alone = true) {
  const said = words.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  let url = address.trim().replace(/\s/g, "%20");
  if (!url) return said;
  url = /^https?:\/\//i.test(url) ? url.replace(/^https?/i, (s) => s.toLowerCase()) : `https://${url.replace(/^[a-z]*:?\/\//i, "")}`;
  return alone && (!said || said === siteName(url)) ? url : `[${said || siteName(url)}](${url.replace(/\)/g, "%29")})`;
}

export function editLink(view, link, by) {
  closeMenu(); open?.(false);
  const was = view.state.sliceDoc(link.from, link.to), el = document.createElement("form"), anchor = () => (by?.isConnected ? by.getBoundingClientRect() : view.coordsAtPos(link.from));
  el.className = "block-menu link-box"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Edit link");
  const field = (label, value) => {
    const l = document.createElement("label"), s = document.createElement("span"), i = document.createElement("input");
    s.textContent = label; i.type = "text"; i.value = value; i.spellcheck = label === "Words"; i.autocomplete = "off";
    l.append(s, i); el.append(l);
    return i;
  };
  const words = field("Words", link.label), address = field("Address", link.url);
  const foot = document.createElement("p"); foot.className = "keys";
  foot.innerHTML = "<span><kbd>Enter</kbd>keep</span><span><kbd>Esc</kbd>leave as it was</span>";
  el.append(foot);
  let done = false;
  const close = (back = true) => {
    if (done) return;
    done = true; open = null;
    el.remove();
    removeEventListener("scroll", place, true); removeEventListener("resize", place); document.removeEventListener("mousedown", outside, true);
    if (back) view.focus();
    document.dispatchEvent(new Event("blockmenuclose"));
  };
  const keep = () => {
    // (the day may have changed under the box, from another window: only the same link is written over)
    const { state } = view, here = link.from <= state.doc.length && linkAt(state, link.from);
    const said = words.value !== link.label, went = address.value !== link.url;
    close();
    if (!here || state.sliceDoc(here.from, here.to) !== was || !(said || went)) return;
    // (an address without words of its own keeps showing its site, the new one's)
    const line = state.doc.lineAt(here.from), a = here.from - line.from, asked = [said || link.named ? words.value : "", address.value];
    let text = linkText(...asked);
    const next = linkSpans(line.text.slice(0, a) + text + line.text.slice(here.to - line.from));
    if ((link.named && !said && text) || (/^https?:/i.test(text) && (line.text[here.to - line.from] === "[" || !next.some((s) => s.from === a && s.to === a + text.length)))) text = linkText(...asked, false);
    if (text === was) return;
    const vim = getCM(view)?.state.vim, at = vim && !vim.insertMode ? here.from : here.from + text.length;
    view.dispatch({ changes: { from: here.from, to: here.to, insert: text }, selection: { anchor: at }, userEvent: "input", annotations: linkSpans(text).length ? wholeLink : [], scrollIntoView: true });
  };
  function place() {
    const a = anchor();
    if (!a) return close();
    const h = el.offsetHeight, w = el.offsetWidth, edge = edges().pop;
    let top = a.bottom + 8;
    if (top + h > innerHeight - edge.menu && a.top - 8 - h > edge.top) top = a.top - 8 - h;
    if (framed()) top = Math.max(edge.top, Math.min(top, innerHeight - edge.menu - h));
    el.style.top = `${Math.round(top)}px`;
    el.style.left = `${Math.round(Math.max(edge.side, Math.min(a.left - 12, innerWidth - w - edge.side)))}px`;
  }
  function outside(e) { if (!el.contains(e.target)) close(false); }
  el.onsubmit = (e) => { e.preventDefault(); keep(); };
  el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); keep(); }
    else if (e.key === "Tab") { e.preventDefault(); const to = document.activeElement === words ? address : words; to.focus(); to.select(); }
  });
  document.body.append(el);
  place();
  addEventListener("scroll", place, true); addEventListener("resize", place); document.addEventListener("mousedown", outside, true);
  words.focus({ preventScroll: true }); words.select();
  open = close;
  return true;
}
