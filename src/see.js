// ---------------- a photo by itself ----------------
// In a day a tall photo is drawn no higher than most of the window (static/style.css, .cw-photo .frame). Here it is seen
// whole over the page: first all of it, then, with a click or Enter, as large as it is, to scroll. Esc, Space or a click
// beside it goes back to where the cursor was.
export function seePhoto(src, alt) {
  const el = document.createElement("dialog"), img = document.createElement("img"), hint = document.createElement("p");
  el.className = "cw-see"; el.setAttribute("aria-label", alt || "A photo"); el.tabIndex = -1;
  img.src = src; img.alt = alt || "A photo"; img.draggable = false;
  el.append(img, hint);
  const more = () => el.classList.contains("large") || img.naturalWidth > img.clientWidth + 1;       // is there more of it to see?
  const say = () => {
    const large = el.classList.contains("large");
    el.classList.toggle("more", more());
    hint.textContent = `${large ? "Click to see all of it · " : more() ? "Click to see it larger · " : ""}Esc goes back`;
  };
  // the spot that was clicked (or the top) stays under the pointer
  const turn = (e) => {
    if (!more()) return;
    const was = img.getBoundingClientRect(), y = e ? (e.clientY - was.top) / was.height : 0;
    el.classList.toggle("large");
    const now = img.getBoundingClientRect();
    if (el.classList.contains("large")) el.scrollTop += now.top + now.height * y - (e ? e.clientY : 24);
    say();
  };
  img.onload = say;
  el.onclick = (e) => { if (e.target === img) turn(e); else el.close(); };
  el.onkeydown = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    e.stopPropagation();
    const by = { j: 80, k: -80, ArrowDown: 80, ArrowUp: -80, PageDown: innerHeight * .85, PageUp: -innerHeight * .85, Home: -1e6, End: 1e6 }[e.key];
    if (by) el.scrollBy(0, by);
    else if (e.key === "Enter") turn();
    else if (e.key === "Escape" || e.key === " " || e.key === "q") el.close();
    else return;
    e.preventDefault();
  };
  el.onclose = () => el.remove();        // (the focus goes back to the day by itself)
  document.body.append(el);
  el.showModal(); el.focus({ preventScroll: true });
  if (img.complete) say();
}
