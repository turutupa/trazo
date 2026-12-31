// node see.mjs [folder for pictures]: tall photos in the real page, headless (test_photo_height.py starts this): prints what it found as JSON.
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { TMP, buildApp, cleanup, dayFile, localToday, makeDiary, startBrowser, startServer, wait } from "./saver_page.mjs";
const out = process.argv[2], got = { sizes: {} };
// a png of stripes, w × h
function png(w, h) {
  const part = (name, data) => { const b = Buffer.concat([Buffer.from(name), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([len, b, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) { const c = Math.floor(y / 60) % 2 ? [226, 205, 176] : [138, 98, 66]; for (let x = 0; x < w; x++) rows.set(c, y * (w * 3 + 1) + 1 + x * 3); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", zlib.deflateSync(rows)), part("IEND", Buffer.alloc(0))]);
}
try {
  const app = await buildApp(), { tab: T } = await startBrowser(), today = localToday();
  const until = async (f, ...a) => { for (let i = 0; i < 120; i++) { if (await T.run(f, ...a).catch(() => 0)) return true; await wait(50); } return false; };
  const diary = makeDiary(path.join(TMP, "photos"), `Three pictures.\n\n![Tall](${today}/tall.png)\n\n![Wide](${today}/wide.png)\n\n![Both](${today}/tall.png "small")\n![Both](${today}/wide.png "small")\n\nThe end.\n`, null);
  const folder = path.join(path.dirname(dayFile(diary)), today); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "tall.png"), png(900, 4500)); fs.writeFileSync(path.join(folder, "wide.png"), png(1200, 500));
  got.was = fs.readFileSync(dayFile(diary), "utf8");
  const s = await startServer(app, diary), size = (w, h) => T.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  const shot = async (name) => { if (out) fs.writeFileSync(path.join(out, name + ".jpg"), Buffer.from((await T.send("Page.captureScreenshot", { format: "jpeg", quality: 85 })).data, "base64")); };
  const all = () => T.run(() => ({ window: innerHeight, column: Math.round(document.querySelector(".cw-photos").getBoundingClientRect().width), photos: [...document.querySelectorAll(".cw-photo img")].map((i) => { const r = i.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), ratio: +(r.width / r.height).toFixed(3), room: Math.round(i.closest("figure").clientWidth) }; }) }));
  const mouse = async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await T.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); await wait(250); };
  const key = async (k, vk, text) => { await T.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: k, code: k === " " ? "Space" : k, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) }); await T.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k === " " ? "Space" : k, windowsVirtualKeyCode: vk }); await wait(250); };
  const middle = async (n) => { await T.run((n) => document.querySelectorAll(".cw-photo .frame")[n].scrollIntoView({ block: "center" }), n); await wait(400); return T.run((n) => { const r = document.querySelectorAll(".cw-photo .frame")[n].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, n); };
  const view = () => T.run(() => { const d = document.querySelector("dialog.cw-see"); if (!d) return { open: false, inDay: !!document.activeElement.closest(".cm-content"), sel: !!document.querySelector(".cw-photo.sel") }; const r = d.querySelector("img").getBoundingClientRect();
    return { open: true, large: d.classList.contains("large"), whole: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, w: Math.round(r.width), h: Math.round(r.height), wide: d.scrollWidth <= d.clientWidth, scroll: d.scrollTop, hint: d.querySelector("p").textContent }; });
  await size(1280, 800); await T.send("Page.navigate", { url: `http://127.0.0.1:${s.port}/` });
  await until(() => !document.querySelector("#opening") && [...document.querySelectorAll(".cw-photo img")].length === 4 && [...document.querySelectorAll(".cw-photo img")].every((i) => i.naturalWidth));
  for (const style of ["modern", "terminal", "almanac", "upland", "loom"]) {
    await T.run((s) => { localStorage.setItem("diary.style", s); dispatchEvent(new StorageEvent("storage", { key: "diary.style" })); }, style); await wait(500);
    got.sizes[style] = await all(); await middle(0); await shot(`day-${style}`);
  }
  await size(700, 460); await wait(400); got.sizes["a low window"] = await all(); await size(1280, 800); await wait(400);
  await mouse(...(await middle(0))); got.opened = await view(); await shot("whole");
  await mouse(640, 300); got.large = await view(); await shot("large"); await key("j", 74, "j"); got.scrolled = await view();
  await key("Escape", 27); got.closed = await view();
  await key(" ", 32, " "); got.space = await view(); await mouse(8, 400); got.beside = await view();
  await mouse(...(await middle(1))); got.wide = await view(); await key(" ", 32, " "); got.wideSpace = await view(); await key(" ", 32, " "); got.wideBack = await view();
  await wait(600); got.file = fs.readFileSync(dayFile(diary), "utf8");
  got.errors = T.errors;
  console.log(JSON.stringify(got));
} finally { cleanup(); }
process.exit(0);
