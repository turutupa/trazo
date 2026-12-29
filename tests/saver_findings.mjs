// node saver_findings.mjs [browser]: the findings of review 3 (REVIEW3-read 1 to 6, the two "as before") and of review 4
// (REVIEW4-read 1 to 4), and the earlier versions kept under the saving (net-), each played in
// the real page in vim and in plain keys, as the reviewer wrote the steps, through tests/saver_proxy.mjs (which holds,
// refuses, loses or delays the page's writes). Each judges only what a person could see: the words on the page, the file
// on disk, the word "Saved". Prints {check: [ok, what was seen…]} for test_saver_findings.py. SAVER_ONLY=a,b runs a few.
// Every check has a diary, a server and an address of its own (so the browser's storage at that address is its own), in
// one browser; a closing is the tab sent to about:blank (pagehide, keepalive requests go out), an opening the address
// loaded again in the same profile.
import fs from "fs";
import path from "path";
import { buildApp, startServer, startBrowser, makeDiary, readKept, readDay, dayFile, writeOutside, cleanup, wait, TMP } from "./saver_page.mjs";
import { startProxy } from "./saver_proxy.mjs";

const out = {}, only = process.env.SAVER_ONLY?.split(",");
const SHOP = "# Shop\n- tea\n- milk\n", THREE = "One line of the morning.\nTwo swallows on the wire.\nThree letters came.";
let app, B, T, made = 0;
setTimeout(() => { console.error("the page did not answer in time"); console.log(JSON.stringify(out)); cleanup(); process.exit(1); }, 1000 * (process.env.CANDLEWICK_PAGE_SECONDS || 900));

// a diary of its own, its server, the proxy before it, and the page opened through it (Lists opened when asked; `before`
// is given the diary and its server, before the page opens)
async function fresh(mode, { today = "Tea", kept = SHOP, lists = false, before = null, home } = {}) {
  const diary = makeDiary(path.join(TMP, `diary-${++made}`), today, kept);
  const srv = await startServer(app, diary, home), px = await startProxy(srv.port);
  if (before) await before(diary, srv);
  T.toasts.length = 0;
  await T.open(px.address, mode);
  if (lists && !(await T.lists())) throw new Error("Lists did not open");
  return { diary, srv, px, mode };
}
async function done(c) { await T.close(); await c.px.close(); await c.srv.stop(); }
const until = async (f, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(25)) if (f()) return true; return false; };
const states = (px) => px.log.map((e) => `${e.kind}:${e.state}:${JSON.stringify(e.body.length > 60 ? e.body.slice(0, 60) + "…" : e.body)}`);

// ---- keys, as a person presses them in each mode
// the end of the day's first line, and words written there
async function dayAppend(mode, s) {
  await T.run(() => cursorTo("day", 1, true));
  if (mode === "vim") { await T.normal(); await T.press(`A${s}<Esc>`); } else await T.press(s);
}
// a whole line taken away: vim dd; plain, the line selected (End, Shift+Home) and deleted, and the line break with it
async function deleteLine(mode, which, n) {
  const [at, lines] = await T.run((w, k) => { cursorTo(w, k, true); const { doc, selection } = (w === "day" ? dayV() : keptV()).state; return [doc.lineAt(selection.main.head).number, doc.lines]; }, which, n);
  if (mode === "vim") { await T.normal(); await T.press("dd"); } else await T.press("<End><S-Home><BS>" + (at > 1 ? "<BS>" : lines > 1 ? "<Del>" : ""));
}
async function undo(mode, which) {
  await T.run((w) => (w === "day" ? dayV() : keptV()).focus(), which);
  if (mode === "vim") { await T.normal(); await T.press("u"); } else await T.press("<C-z>");
}
// a line written after the last line of Lists with words (vim o; plain End and Enter, which carries a list's "- " on)
async function keptAfterLast(mode, vimKeys, plainKeys) {
  await T.run(() => { const L = keptText().split("\n"); let n = L.length; while (n > 1 && !L[n - 1].trim()) n--; return cursorTo("kept", n, true); });
  if (mode === "vim") { await T.normal(); await T.press(vimKeys); } else await T.press(plainKeys);
}
const blurAndBack = () => T.run(() => { dispatchEvent(new Event("blur")); dispatchEvent(new Event("focus")); });
// another day than today: its cards' words (null when the page does not show it), and the cursor at the end of its first
const dayOn = (d) => T.run((d) => { const s = document.querySelector(`section.entries[data-date="${d}"]`); return s ? [...s.querySelectorAll(".cm-content")].map((c) => viewOf(c).state.doc.toString()).join("\n\n") : null; }, d);
const toDayEnd = (d) => T.run((d) => { const v = viewOf(document.querySelector(`section.entries[data-date="${d}"] .cm-content`)); v.focus(); v.dispatch({ selection: { anchor: v.state.doc.length } }); return v.state.doc.toString(); }, d);
// today's cards as the page shows them: [time or null, words]
const todayCards = () => T.run(() => [...document.querySelector(".day.today").closest("section.entries").querySelectorAll("article.day")]
  .map((a) => [a.querySelector(".entry-time")?.textContent ?? null, viewOf(a.querySelector(".cm-content")).state.doc.toString()]));
// the server's today, and which diary it serves (its 12 signs)
const serverToday = async (port) => (await (await fetch(`http://127.0.0.1:${port}/api/dates`)).json()).today;
const serverDiary = async (port) => (await (await fetch(`http://127.0.0.1:${port}/api/days`)).json()).diary;
// every file under a folder, with its words: [[path, text]]
const filesUnder = (dir) => { try { return fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => fs.statSync(f).isFile()).map((f) => [f, fs.readFileSync(f, "utf8")]); } catch { return []; } };
// all of a day deleted: vim dG from its first line; plain, all selected and deleted
async function deleteAll(mode) {
  await T.run(() => cursorTo("day", 1, false));
  if (mode === "vim") { await T.normal(); await T.press("ggdG"); } else await T.press("<C-a><BS>");
}
// the day before the server's today
async function serverYesterday(port) {
  const today = await serverToday(port), d = new Date(today + "T12:00");
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function check(name, f) {
  if (only && !only.some((o) => name.startsWith(o))) return;
  try { out[name] = await f(); } catch (e) { out[name] = [false, "the check broke: " + String(e?.stack || e)]; try { await T.close(); } catch { /* */ } }
}

try {
  app = await buildApp();
  B = await startBrowser(process.argv[2] || undefined); T = B.tab;

  for (const mode of ["vim", "plain"]) {
    // 1. A day says "Saved" with its file deleted. Tea on disk; "!" written and its save sent (it writes Tea!, its answer
    // is late); the line deleted, the window left and come back to (the deletion goes as well, held); undone (Tea! again).
    // The two writes and their answers end in order before the undo's 0.7 s: Tea!, then the deletion. Then :w (vim).
    await check(`1-saved-but-deleted ${mode}`, async () => {
      const c = await fresh(mode), { px } = c;
      px.next("day", "answer");
      await dayAppend(mode, "!");
      const sent = await until(() => px.pending("day").length === 1, 2500);
      px.next("day", "hold");
      await deleteLine(mode, "day", 1);
      const deleted = await T.run(() => dayText());
      await blurAndBack();
      const held = await until(() => px.held.length === 2, 2000);
      await undo(mode, "day");
      const undone = await T.run(() => dayText());
      await px.release(0); await wait(60); await px.release(0);
      await wait(1500);
      let toast = null;
      if (mode === "vim") {
        await T.run(() => cursorTo("day", 1, true)); await T.normal();
        await T.press(":w<CR>");
        await until(() => T.toasts.length > 0, 3000);
        toast = T.toasts[0] && { said: T.toasts[0].text, page: T.toasts[0].day, file: readDay(c.diary) };
      }
      await px.settle(1500, 8000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      const ok = sent && held && deleted === "" && undone === "Tea!" && page === "Tea!" && file === "Tea!" && (!toast || toast.said !== "Saved" || toast.file === toast.page);
      return [ok, { deleted, undone, page, file, toast, writes: states(px) }];
    });

    // 2. Lists brings back a deletion that was refused and undone. "- tea" deleted, its save refused (500, the file
    // unchanged); undone, and the window closed at once (within 0.7 s); Lists opened again with the server working.
    await check(`2-refused-deletion-undone ${mode}`, async () => {
      const c = await fresh(mode, { lists: true }), { px } = c;
      px.next("kept", "refuse");
      await deleteLine(mode, "kept", 2);
      const deleted = await T.run(() => keptText());
      const refused = await until(() => px.log.some((e) => e.state === "refused"), 2500);
      await wait(150);
      await undo(mode, "kept");
      const undone = await T.run(() => keptText());
      await T.close();
      await T.open(px.address, mode); await T.lists();
      await px.settle(1500, 8000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      return [refused && undone === SHOP && page === SHOP && file === SHOP, { deleted, undone, page, file, writes: states(px) }];
    });

    // 3. A retry puts a point into the list before. "# Home / - milk"; a new list "Work" with "- file" written after it;
    // the server writes it, its answer is lost; "- call" written under Work before the retry, which is refused (409) and
    // joined.
    await check(`3-retry-moves-a-point ${mode}`, async () => {
      const c = await fresh(mode, { kept: "# Home\n- milk", lists: true }), { px } = c;
      const want = "# Home\n- milk\n\n# Work\n- file\n- call";
      px.next("kept", "drop");
      await T.press(mode === "vim" ? "oWork<CR>file<Esc>" : "oWork<CR>file");        // (New list, its name, its first point)
      const typed = await T.run(() => keptText());
      const lost = await until(() => px.log.some((e) => e.state === "lost"), 2500);
      const onDisk = readKept(c.diary);
      await keptAfterLast(mode, "o- call<Esc>", "<End><CR>call");
      const shown = await T.run(() => keptText());
      await px.settle(1500, 10000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      return [lost && typed === "# Home\n- milk\n\n# Work\n- file" && shown === want && page === want && file === want, { typed, onDisk, shown, page, file, writes: states(px) }];
    });

    // 4. Hiding Lists during a slow save defeats undo. "- tea" deleted, its save held before the server; the window hidden
    // (another save goes, held too); that other save let through first (tea deleted on disk); back, undone; then the first
    // save let through (refused, 409, and joined).
    await check(`4-hidden-slow-save-undo ${mode}`, async () => {
      const c = await fresh(mode, { lists: true }), { px } = c;
      px.next("kept", "hold");
      await deleteLine(mode, "kept", 2);
      const first = await until(() => px.held.length === 1, 2500);
      px.next("kept", "hold");
      await T.run(() => hide());
      const second = await until(() => px.held.length === 2, 2000);
      await px.release(1);
      const between = readKept(c.diary);
      await T.run(() => show());
      await undo(mode, "kept");
      const undone = await T.run(() => keptText());
      await px.release(0);
      await px.settle(1500, 10000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      return [first && second && undone === SHOP && page === SHOP && file === SHOP, { between, undone, page, file, writes: states(px) }];
    });

    // 5. An edit elsewhere defeats the recovery of an undo. "- tea" deleted, the server writes the deletion, its answer
    // late; undone, and the window closed; meanwhile "- bread" added to kept.md by another editor; Lists opened again.
    await check(`5-outside-edit-and-undo ${mode}`, async () => {
      const c = await fresh(mode, { lists: true }), { px } = c, file0 = path.join(c.diary, "kept.md");
      px.next("kept", "answer");
      await deleteLine(mode, "kept", 2);
      const written = await until(() => px.pending("kept").length === 1, 2500);
      await undo(mode, "kept");
      const undone = await T.run(() => keptText());
      await T.close();
      await until(() => !px.atServer.kept, 1000); await wait(300);
      const before = readKept(c.diary);
      writeOutside(file0, before + "- bread\n");
      await px.releaseAll();
      await T.open(px.address, mode); await T.lists();
      await px.settle(1500, 10000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      const all = (t) => typeof t === "string" && ["- tea", "- milk", "- bread"].every((l) => t.split("\n").includes(l));
      return [written && undone === SHOP && all(page) && all(file) && page === file, { before, undone, page, file, writes: states(px) }];
    });

    // 6. A retry writes into another diary. Two diaries, each with the same "# Books" page; in A "- Dune" added, its save
    // refused; before the retry the address serves diary B (the server started again on another diary).
    await check(`6-retry-into-another-diary ${mode}`, async () => {
      const c = await fresh(mode, { kept: "# Books\n- Emma\n", lists: true }), { px } = c;
      const other = makeDiary(path.join(TMP, `diary-${++made}`), "Tea", "# Books\n- Emma\n"), srvB = await startServer(app, other);
      px.next("kept", "refuse");
      await keptAfterLast(mode, "o- Dune<Esc>", "<End><CR>Dune");
      const typed = await T.run(() => keptText());
      const refused = await until(() => px.log.some((e) => e.state === "refused"), 2500);
      await c.srv.stop();
      px.target = srvB.port;
      await wait(4500);
      await px.settle(1500, 8000);
      const fileA = readKept(c.diary), fileB = readKept(other);
      await T.close(); await px.close(); await srvB.stop();
      return [refused && typed.includes("Dune") && fileB === "# Books\n- Emma\n", { typed, fileA, fileB, writes: states(px) }];
    });

    // as before (a): the last save of a day refused. Tea; "!" written and the window closed before the save's 0.7 s; the
    // saves sent as it closes refused (500: the window sends one as it is hidden and one as it goes, both refused).
    // Opened again with the server working: Tea! on the page and on disk.
    await check(`before-a-refused-closing-save ${mode}`, async () => {
      const c = await fresh(mode), { px } = c;
      px.every("day", "refuse");
      await dayAppend(mode, "!");
      const shown = await T.run(() => dayText());
      await T.close();
      const refused = await until(() => px.log.some((e) => e.state === "refused"), 2000);
      await wait(300);
      px.clear();
      await T.open(px.address, mode);
      await px.settle(1500, 8000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      return [refused && shown === "Tea!" && page === "Tea!" && file === "Tea!", { shown, page, file, writes: states(px) }];
    });

    // as before (b): a late deletion of a day after closing. Tea; the line deleted, that save held; undone, and the window
    // closed (the undo goes as it closes); the undo arrives first, the deletion last. The file must hold Tea (looked at
    // at once, and after the page is opened again).
    await check(`before-b-late-deletion ${mode}`, async () => {
      const c = await fresh(mode), { px } = c;
      px.next("day", "hold");
      await deleteLine(mode, "day", 1);
      const held = await until(() => px.held.length === 1, 2500);
      await undo(mode, "day");
      const undone = await T.run(() => dayText());
      await T.close();
      const restored = await until(() => px.log.some((e) => e.state === "answered" && e.body === "Tea"), 2000);
      await px.release(0);
      await wait(300);
      const atOnce = readDay(c.diary);
      await T.open(px.address, mode);
      await px.settle(1500, 8000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      return [held && restored && undone === "Tea" && page === "Tea" && file === "Tea", { undone, atOnce, page, file, writes: states(px) }];
    });

    // ---- REVIEW3-run, what is not one of the above
    // run BLOCKS 1: three lines; "Well. " written, its save answered 2.5 s late; dd on the second line while it goes; the
    // window left and come back to; u. Waited, then closed and opened again: the second line on disk all along
    await check(`run-1-slow-save-dd-leave-u ${mode}`, async () => {
      const c = await fresh(mode, { today: THREE }), { px } = c, want = "Well. " + THREE;
      px.next("day", "late", 2500);
      await T.run(() => cursorTo("day", 1, false));
      if (mode === "vim") { await T.normal(); await T.press("iWell. <Esc>"); } else await T.press("Well. ");
      const going = await until(() => px.pending("day").length === 1, 2500);
      await deleteLine(mode, "day", 2);
      await blurAndBack();
      await undo(mode, "day");
      const undone = await T.run(() => dayText());
      await wait(3000); await px.settle(1500, 8000);
      const open = { page: await T.run(() => dayText()), file: readDay(c.diary) };
      await T.close(); await T.open(px.address, mode); await px.settle(1500, 8000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      return [going && undone === want && open.page === want && open.file === want && page === want && file === want, { undone, open, page, file, writes: states(px) }];
    });
    // run BLOCKS 1, the second way: dd, the window left; leaving sends the day twice (blur, then hidden): the first is
    // refused, the second written; back, u. The line must come back on disk too
    await check(`run-1b-leave-twice-first-refused-u ${mode}`, async () => {
      const c = await fresh(mode, { today: THREE }), { px } = c;
      await deleteLine(mode, "day", 2);
      px.next("day", "hold");
      await T.run(() => dispatchEvent(new Event("blur")));
      const first = await until(() => px.held.length === 1, 1500);
      await T.run(() => hide());
      // (a saver that sends the day once as it is left, the write held being one that may outlive the window, has no
      // second write here: then the one write is refused, and the rest is the same)
      await until(() => px.log.filter((e) => e.kind === "day").length === 2 && !px.atServer.day, 1500);
      px.refuse(0);
      await T.run(() => { show(); dispatchEvent(new Event("focus")); });
      await undo(mode, "day");
      const undone = await T.run(() => dayText());
      await wait(3500); await px.settle(1500, 8000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      return [first && undone === THREE && page === THREE && file === THREE, { undone, page, file, writes: states(px) }];
    });
    // run WORSE 1: Lists, dd, the save written but its answer lost, u: the line must come back on disk too
    await check(`run-w1a-lost-answer-dd-u ${mode}`, async () => {
      const c = await fresh(mode, { lists: true }), { px } = c;
      px.next("kept", "drop");
      await deleteLine(mode, "kept", 2);
      const lost = await until(() => px.log.some((e) => e.state === "lost"), 2500);
      await undo(mode, "kept");
      const undone = await T.run(() => keptText());
      await wait(3500); await px.settle(1500, 8000);
      const open = { page: await T.run(() => keptText()), file: readKept(c.diary) };
      await T.close(); await T.open(px.address, mode); await T.lists(); await px.settle(1500, 8000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      return [lost && undone === SHOP && open.page === SHOP && open.file === SHOP && page === SHOP && file === SHOP, { undone, open, page, file, writes: states(px) }];
    });
    // run WORSE 1, written on in the same line: "- Stalker" saved, its answer lost; " by Tarkovsky" written after it; the
    // retry is refused (409) and joined: one line, "- Stalker by Tarkovsky", not two
    await check(`run-w1b-lost-answer-written-on ${mode}`, async () => {
      const c = await fresh(mode, { kept: "# Films\n- Arrival\n", lists: true }), { px } = c, want = "# Films\n- Arrival\n- Stalker by Tarkovsky\n";
      px.next("kept", "drop");
      await keptAfterLast(mode, "o- Stalker<Esc>", "<End><CR>Stalker");
      const lost = await until(() => px.log.some((e) => e.state === "lost"), 2500);
      await keptAfterLast(mode, "A by Tarkovsky<Esc>", "<End> by Tarkovsky");
      const shown = await T.run(() => keptText());
      await wait(3500); await px.settle(1500, 8000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      return [lost && shown === want && page === want && file === want, { shown, page, file, writes: states(px) }];
    });
    // run WORSE 2: Lists, "- bread" written (its save held, to be refused); dd on "- tea"; the window hidden (that save is
    // written); back, u; the held save refused: the retry is joined. Tea and bread both stay
    await check(`run-w2-refused-save-hidden-save-written ${mode}`, async () => {
      const c = await fresh(mode, { lists: true }), { px } = c, want = SHOP + "- bread\n";
      px.next("kept", "hold");
      await keptAfterLast(mode, "o- bread<Esc>", "<End><CR>bread");
      const held = await until(() => px.held.length === 1, 2500);
      await deleteLine(mode, "kept", 2);
      await T.run(() => hide());
      const hidden = await until(() => px.log.filter((e) => e.kind === "kept").length === 2 && !px.atServer.kept, 1500);
      await T.run(() => show());
      await undo(mode, "kept");
      const undone = await T.run(() => keptText());
      px.refuse(0);
      await wait(3500); await px.settle(1500, 8000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      return [held && hidden && undone === want && page === want && file === want, { undone, page, file, writes: states(px) }];
    });
    // run WORSE 3: Lists, coming back to the window reads the file again, and that answer is slow (2.5 s); a point written
    // and saved meanwhile: the old answer must not take it off the page
    await check(`run-w3-slow-reading-on-coming-back ${mode}`, async () => {
      const c = await fresh(mode, { lists: true }), { px } = c, want = SHOP + "- bread\n";
      px.next("read", "late", 2500);
      await T.run(() => dispatchEvent(new Event("focus")));
      const reading = await until(() => px.pending("read").length === 1, 1500);
      await keptAfterLast(mode, "o- bread<Esc>", "<End><CR>bread");
      const saved = await until(() => readKept(c.diary) === want, 2500);
      await until(() => !px.pending("read").length, 4000); await wait(300);
      const after = await T.run(() => keptText());
      await px.settle(1500, 6000);
      const page = await T.run(() => keptText()), file = readKept(c.diary);
      await done(c);
      return [reading && saved && after === want && page === want && file === want, { after, page, file, writes: states(px) }];
    });
    // run WORSE 4: a day's save hangs (held, never answered); a word written after it. While it still hangs (10 s), the
    // word must reach the disk. (Then the hanging save is let go without arriving.)
    await check(`run-w4-one-save-hangs ${mode}`, async () => {
      const c = await fresh(mode), { px } = c;
      px.next("day", "hold");
      await dayAppend(mode, "!");
      const hangs = await until(() => px.held.length === 1, 2500), since = Date.now();
      await wait(300);
      await dayAppend(mode, "?");
      const shown = await T.run(() => dayText());
      await wait(Math.max(0, since + 10500 - Date.now()));
      const meanwhile = readDay(c.diary), stillHangs = px.held.length >= 1;
      for (const h of [...px.held]) px.discard(h);
      await wait(3500); await px.settle(1500, 10000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      return [hangs && stillHangs && shown === "Tea!?" && meanwhile === "Tea!?" && page === file, { shown, meanwhile, page, file, writes: states(px) }];
    });
    // run AS BEFORE 1: a day, dd, the save written but its answer lost, u: the line must come back on disk too
    await check(`run-ab1-day-lost-answer-dd-u ${mode}`, async () => {
      const c = await fresh(mode, { today: THREE }), { px } = c;
      px.next("day", "drop");
      await deleteLine(mode, "day", 2);
      const lost = await until(() => px.log.some((e) => e.state === "lost"), 2500);
      await undo(mode, "day");
      const undone = await T.run(() => dayText());
      await wait(3500); await px.settle(1500, 8000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      return [lost && undone === THREE && page === THREE && file === THREE, { undone, page, file, writes: states(px) }];
    });

    // ---- REVIEW4-read
    // 1. A past day left missing. Yesterday's file holds Tea; the line deleted (vim dd; plain, all selected and deleted),
    // the deletion written (the file gone); undone, and the window closed at once, the saves sent as it closes held before
    // the server; opened again, its opening done, then the held saves let through. Yesterday is shown with Tea, and its
    // file holds Tea again.
    await check(`read4-1-missing-past-day ${mode}`, async () => {
      let y;
      const c = await fresh(mode, { today: null, before: async (diary, srv) => {
        y = await serverYesterday(srv.port);
        fs.mkdirSync(path.dirname(dayFile(diary, y)), { recursive: true }); fs.writeFileSync(dayFile(diary, y), "Tea");
      } }), { px } = c;
      const shown = await dayOn(y);
      await toDayEnd(y);
      if (mode === "vim") { await T.normal(); await T.press("dd"); } else await T.press("<C-a><BS>");
      const deleted = await dayOn(y);
      const gone = await until(() => readDay(c.diary, y) === null && !px.pending("day").length && !px.atServer.day, 3000);
      await wait(150);
      px.every("day", "hold");
      await T.run((d) => viewOf(document.querySelector(`section.entries[data-date="${d}"] .cm-content`)).focus(), y);
      if (mode === "vim") { await T.normal(); await T.press("u"); } else await T.press("<C-z>");
      const undone = await dayOn(y);
      await T.close();
      const held = await until(() => px.held.length >= 1, 2000);
      await wait(300);
      px.clear();
      const closed = readDay(c.diary, y);
      await T.open(px.address, mode);
      const opened = await dayOn(y);
      await px.releaseAll();
      await px.settle(1500, 8000);
      const page = await dayOn(y), file = readDay(c.diary, y);
      await done(c);
      return [shown === "Tea" && deleted === "" && gone && undone === "Tea" && held && page === "Tea" && file === "Tea",
        { yesterday: y, deleted, undone, closed, opened, page, file, writes: states(px), answers: px.log.map((e) => e.status) }];
    });

    // 2. A day's own other form. Today's Tea; in its one card a space, a new line, "@ 09:00", a new line and "Cake"
    // written after it, and the window closed before the save's 0.7 s; the saves sent as it closes are written, their
    // answers lost. Opened again: the file still reads Tea, then the 09:00 entry with Cake (no line moved, none twice), and
    // the page shows Tea in its first card and Cake in the 09:00 one. (The order of the words is judged, not the spaces.)
    await check(`read4-2-a-days-other-form ${mode}`, async () => {
      const c = await fresh(mode), { px } = c;
      px.every("day", "drop");
      await T.run(() => cursorTo("day", 1, true));
      if (mode === "vim") { await T.normal(); await T.press("A <CR>@ 09:00<CR>Cake<Esc>"); } else await T.press(" <CR>@ 09:00<CR>Cake");
      const typed = await T.run(() => dayText());
      await T.close();
      const lost = await until(() => px.log.some((e) => e.state === "lost") && !px.atServer.day && !px.pending("day").length, 2000);
      await wait(300);
      px.clear();
      const closed = readDay(c.diary);
      await T.open(px.address, mode);
      await px.settle(1500, 8000);
      const cards = await todayCards(), file = readDay(c.diary);
      await done(c);
      const lines = (file || "").split("\n").map((l) => l.trim()).filter(Boolean);
      const inOrder = lines.length === 3 && lines[0] === "Tea" && /^@ ?09:00$/.test(lines[1]) && lines[2] === "Cake";
      const onPage = cards.length === 2 && cards[0][0] === null && cards[0][1].trim() === "Tea" && cards[1][0] === "09:00" && cards[1][1].trim() === "Cake";
      return [typed === "Tea \n@ 09:00\nCake" && lost && closed === typed && inOrder && onPage, { typed, closed, file, cards, writes: states(px) }];
    });

    // 3. A window killed after an undo. Today's Tea; the line deleted, its save refused (500, the file unchanged); undone,
    // and the window killed at once: its page process crashed (Page.crash), so no blur, no pagehide, no timer runs, and no
    // write leaves it (the proxy's log is looked at). Opened again with the server working: Tea on disk and on the page.
    await check(`read4-3-killed-after-undo ${mode}`, async () => {
      const c = await fresh(mode), { px } = c;
      px.next("day", "refuse");
      await deleteLine(mode, "day", 1);
      const deleted = await T.run(() => dayText());
      const refused = await until(() => px.log.some((e) => e.state === "refused"), 2500);
      await wait(150);
      await undo(mode, "day");
      const undone = await T.run(() => dayText());
      const sentBefore = px.log.length;
      // (the crash is not answered, and the crashed tab answers nothing until it is sent somewhere: about:blank first)
      T.send("Page.crash").catch(() => null);
      await wait(1500);
      await Promise.race([T.send("Page.navigate", { url: "about:blank" }).catch(() => null), wait(5000)]);
      await wait(300);
      const sentAfter = px.log.length, before = readDay(c.diary);
      await T.open(px.address, mode);
      await px.settle(1500, 8000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      return [refused && deleted === "" && undone === "Tea" && sentAfter === sentBefore && before === "Tea" && page === "Tea" && file === "Tea",
        { deleted, undone, writesWhileKilled: sentAfter - sentBefore, before, page, file, writes: states(px) }];
    });

    // 4. Lists' first reading names another diary. Diary A with today's "Private appointment", Lists never opened; the
    // server started again at the same address on diary B (no kept.md); "Keep this" on A's line (vim Ctrl+Shift+K;
    // plain, "/keep" from the slash menu on the line under it, which keeps the line above). B gets no kept.md, A's is
    // as it was.
    await check(`read4-4-first-reading-another-diary ${mode}`, async () => {
      const c = await fresh(mode, { today: "Private appointment" }), { px } = c;
      const other = makeDiary(path.join(TMP, `diary-${++made}`), null, null), srvB = await startServer(app, other);
      await c.srv.stop();
      px.target = srvB.port;
      await T.run(() => cursorTo("day", 1, true));
      if (mode === "vim") { await T.normal(); await T.press("<C-S-K>"); } else { await T.press("<CR>/keep"); await wait(250); await T.press("<CR>"); }
      await wait(2500);
      await px.settle(1500, 8000);
      const lists = await T.run(() => keptText()), fileA = readKept(c.diary), fileB = readKept(other);
      await T.close(); await px.close(); await srvB.stop();
      return [fileB === null && fileA === SHOP, { lists, fileA, fileB, writes: states(px) }];
    });

    // ---- the net under the saving: earlier versions, beside the settings (<home>/earlier/<diary>/<day>/), never in the diary
    // net 1. Today's file holds Tea and Milk; all of it deleted in the page, the file removed by the server. One earlier
    // version of today is kept, holding both lines, and nothing in the diary's folder holds them.
    await check(`net-1-a-removed-day-is-kept ${mode}`, async () => {
      const home = path.join(TMP, `home-net-${made + 1}`);
      const c = await fresh(mode, { today: "Tea\nMilk", kept: null, home }), { px } = c;
      const today = await serverToday(c.srv.port), id = await serverDiary(c.srv.port);
      await deleteAll(mode);
      const deleted = await T.run(() => dayText());
      const removed = await until(() => readDay(c.diary) === null, 4000);
      await px.settle(1500, 8000);
      const kept = filesUnder(path.join(home, "earlier", String(id), today)).map(([f, t]) => [path.basename(f), t]);
      const inDiary = filesUnder(c.diary).filter(([, t]) => /Tea|Milk/.test(t)).map(([f]) => path.relative(c.diary, f));
      await done(c);
      const both = (t) => t.split("\n").includes("Tea") && t.split("\n").includes("Milk");
      return [deleted === "" && removed && kept.length === 1 && both(kept[0][1]) && !inDiary.length, { id, today, deleted, removed, kept, inDiary, writes: states(px) }];
    });

    // net 2. The same, but the earlier versions cannot be kept (a plain file stands where their folder would be made).
    // All of the day deleted in the page: the server refuses the write (500) and the page tries again; a few seconds
    // later the file still holds both lines, and the page does not say it is saved (the status says it is not; vim :w
    // does not say "Saved"). Undone: Tea and Milk on the page and on disk.
    await check(`net-2-no-removal-without-its-version ${mode}`, async () => {
      const home = path.join(TMP, `home-net-${made + 1}`), block = path.join(home, "earlier");
      const c = await fresh(mode, { today: "Tea\nMilk", kept: null, home }), { px } = c;
      const wasFolder = fs.existsSync(block) && fs.statSync(block).isDirectory();
      if (wasFolder) { await done(c); return [false, "earlier was a folder already; it was left as it is"]; }
      fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(block, "not a folder");
      await deleteAll(mode);
      const deleted = await T.run(() => dayText());
      const said = [];
      for (const end = Date.now() + 4000; Date.now() < end; await wait(200)) said.push(await T.run(() => document.querySelector("#status")?.textContent ?? ""));
      const meanwhile = readDay(c.diary), refused = px.log.filter((e) => e.kind === "day" && e.status === 500).length;
      let toast = null;
      if (mode === "vim") {
        T.toasts.length = 0;
        await T.run(() => cursorTo("day", 1, true)); await T.normal();
        await T.press(":w<CR>");
        await until(() => T.toasts.length > 0, 3000);
        toast = T.toasts[0]?.text ?? null;
      }
      const notSaved = said.some((s) => /not saved/i.test(s)) && toast !== "Saved";
      await undo(mode, "day");
      const undone = await T.run(() => dayText());
      await wait(3500); await px.settle(1500, 10000);
      const page = await T.run(() => dayText()), file = readDay(c.diary);
      await done(c);
      const statuses = [...new Set(said)];
      return [deleted === "" && meanwhile === "Tea\nMilk" && refused >= 1 && notSaved && undone === "Tea\nMilk" && page === "Tea\nMilk" && file === "Tea\nMilk",
        { deleted, meanwhile, refused, statuses, toast, undone, page, file, writes: states(px) }];
    });
  }
  if (T.errors.length) out.errors = [false, ...T.errors];
} catch (e) { console.error(e?.stack || e); out.broke = [false, String(e?.stack || e)]; }
B?.stop();
cleanup();
console.log(JSON.stringify(out));
process.exit(0);
