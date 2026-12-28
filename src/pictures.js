// The larger pictures of Modern and Terminal in Settings → Look (the other looks draw theirs in their own files).
// Drawn anew only when the day or the width changes; the colours follow by themselves, from static/style.css and terminal.css.
const TEXT = "<p>The house is quiet.</p><p>I put a candle in the window.</p>";
const when = ([was, now]) => `<div class="when"><span><b>${was[0]}</b>${was[1]}</span><span class="on"><b>${now[0]}</b>Today</span></div>`;

// today's card on the page, and the foot of the one before it
export function modernPicture(box, date, days) {
  const key = [date, days].join();
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = `<div class="card was"><p>Snow, but only the kind that apologises and leaves.</p></div>
    <div class="card"><b>${date}<i> · Today</i></b>${TEXT}</div>${when(days)}`;
}

// the set: a day's frame on the glass, and the casing round it, drawn for this width
export function terminalPicture(box, date, days) {
  const w = box.clientWidth, h = box.clientHeight, key = [w, h, date, days].join();
  if (!w || box.dataset.key === key) return;
  box.dataset.key = key;
  const l = 15, r = w - 15, t = 14, b = h - 28, c = 15, m = w / 2, y = (t + b) / 2;
  const hole = `M${l + c} ${t}Q${m} ${t - 5} ${r - c} ${t}Q${r} ${t} ${r} ${t + c}Q${r + 4} ${y} ${r} ${b - c}Q${r} ${b} ${r - c} ${b}Q${m} ${b + 5} ${l + c} ${b}Q${l} ${b} ${l} ${b - c}Q${l - 4} ${y} ${l} ${t + c}Q${l} ${t} ${l + c} ${t}Z`;
  box.innerHTML = `<div class="page"><b><span>${date}</span><i>Today</i></b>${TEXT.replace("window.", "window.<u></u>")}</div>${when(days)}<div class="glass"></div>
    <svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs><linearGradient id="set-face" x2="0" y2="1"><stop stop-color="var(--bz1)"/><stop offset=".85" stop-color="var(--bz2)"/><stop offset="1" stop-color="var(--bz3)"/></linearGradient></defs>
      <path fill="url(#set-face)" fill-rule="evenodd" d="M0 0H${w}V${h}H0Z${hole}"/><path d="${hole}" fill="none" stroke="var(--bzline)" stroke-width="1.5"/><text x="${l + 8}" y="${h - 9}">Candlewick</text><circle cx="${r - 10}" cy="${h - 13}" r="2.500" fill="var(--bzlamp)"/></svg>`;
}
