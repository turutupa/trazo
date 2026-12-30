"""How soon the page follows a cursor that is only moved (Settings → Text → "Follow the cursor"), in the real page:
the lines it keeps in sight for each choice, with the arrows and with vim, in a low window too; a held key in even steps;
a click, which moves nothing; into the next day; and the setting itself. tests/timeline.mjs drives the page."""
import datetime as dt
import json
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_motion import Diary, ROOT, needs_browser  # noqa: E402
from test_writing import browser  # noqa: E402

LONG = "\n".join(f"Line {i} of a long day." for i in range(70)) + "\n"
# where the cursor's line is in the room the window leaves the page: [lines above it, lines below it, scrollY, and the first
# two counted to the bar and not only to where the page has faded out, which is how the middle is meant]
AT = """(() => { const v = viewOf(document.activeElement.closest(".day")), c = v.coordsAtPos(v.state.selection.main.head), l = v.defaultLineHeight, m = (c.top + c.bottom) / 2,
  [a, b, c1, c2] = { terminal: [70, 110, 54, 74], upland: [56, 156, 56, 122], modern: [40, 96, 40, 44] }[document.documentElement.dataset.style], over = (t) => (m - l / 2 - t) / l, under = (t) => (innerHeight - t - m - l / 2) / l;
  return [over(a), under(b), scrollY, over(c1), under(c2)]; })()"""
END = "(() => { const v = viewOf(document.querySelector('section.entries[data-date=\"' + shownDays().at(-1) + '\"] .day')); v.focus(); v.dispatch({ selection: { anchor: v.state.doc.line(v.state.doc.lines - 9).from }, scrollIntoView: true }); return true; })()"
MID = "(() => { const v = viewOf(document.querySelector('section.entries[data-date=\"' + shownDays().at(-2) + '\"] .day')); v.focus(); v.dispatch({ selection: { anchor: v.state.doc.line(35).from }, scrollIntoView: true }); return true; })()"
# a key held down: 18 presses a frame or two apart, and the most the page went from one frame to the next, and the least room under the cursor in between
HOLD = """(async (key, code, vk) => { const steps = [], low = []; let y = scrollY, on = true; const drawn = new MessageChannel(), see = () => drawn.port2.postMessage(0); drawn.port1.onmessage = () => { steps.push(Math.abs(scrollY - y)); y = scrollY; const v = viewOf(document.activeElement.closest('.day')), c = v.coordsAtPos(v.state.selection.main.head); low.push((innerHeight - 44 - c.bottom) / v.defaultLineHeight); if (on) requestAnimationFrame(see); }; requestAnimationFrame(see);
  for (let i = 0; i < 18; i++) { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, code, keyCode: vk, repeat: i > 0, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 33)); }
  await new Promise((r) => setTimeout(r, 500)); on = false; return [Math.max(...steps), Math.min(...low)]; })"""


@needs_browser
class Follow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        runs, names = [[], []], [[], []]

        def run(part, name, keys, follow, steps, style="modern", height=900):
            text = json.dumps({"follow": follow} if follow else {})
            runs[part].append({"keys": keys, "height": height, "prefs": {"diary.style": style, "diary.text": text}, "steps": steps})
            names[part].append(name)
        for part, (keys, down, up) in enumerate([("vim", "j", "k"), ("plain", "<Down>", "<Up>")]):
            moves = [{"js": MID}, {"wait": 500}, {"keys": down * 25, "after": 900}, {"js": AT, "name": "down"}, {"keys": up * 45, "after": 900}, {"js": AT, "name": "up"}]
            for f in ("edge", None, "earlier", "centre"):
                run(part, f"{keys} {f}", keys, f, moves)
            run(part, f"{keys} terminal", keys, None, moves, style="terminal")
            run(part, f"{keys} low", keys, "earlier", moves, height=420)
            # the end of today, where there is no page below: down to the last line, up a few and down again
            for name, f, style in (("end", "earlier", "modern"), ("end upland", "earlier", "upland"), ("end centre", "centre", "modern")):
                run(part, f"{keys} {name}", keys, f, [{"js": END}, {"wait": 500}, {"keys": down * 12, "after": 900}, {"js": AT, "name": "down"}, {"keys": up * 2, "after": 700}, {"js": AT, "name": "up"}, {"keys": down * 2, "after": 700}, {"js": AT, "name": "again"}], style=style)
            run(part, f"{keys} rest", keys, "earlier", [{"js": "(put(shownDays().at(-1), true), scrollTo(0, 1e7), true)"}, {"wait": 500}, {"js": AT, "name": "was"}, {"keys": up, "after": 700}, {"js": AT, "name": "up"}])
        k = lambda key, code, vk: f"{HOLD}({key!r}, {code!r}, {vk})"
        run(0, "held", "vim", None, [{"js": MID}, {"wait": 500}, {"keys": "j" * 14, "after": 900}, {"js": k("j", "KeyJ", 74), "name": "step"}, {"js": AT, "name": "down"}])
        line = "[...document.querySelectorAll('.cm-line')].filter((n) => { const b = n.getBoundingClientRect(); return b.top > 60 && b.top < 95; })[0]"
        run(1, "click", "plain", "centre", [{"js": MID}, {"wait": 500}, {"js": "scrollY", "name": "was"},
            {"js": f"(() => {{ const b = {line}.getBoundingClientRect(); window.spot = [b.left + 30, b.top + 12]; return true; }})()"},
            {"click": "window.spot"}, {"wait": 600}, {"js": "scrollY", "name": "now"}, {"js": AT, "name": "at"}])
        run(0, "cross", "vim", None, [{"js": "put(shownDays().at(-2), true)"}, {"wait": 700}, {"keys": "j" * 3, "after": 900}, {"js": "[onDay() === shownDays().at(-1)]", "name": "day"}, {"keys": "j" * 22, "after": 900}, {"js": AT, "name": "down"}])
        pick = "(() => { const b = [...document.querySelectorAll('#follow button')]; return [b.map((x) => x.textContent), b.findIndex((x) => x.getAttribute('aria-checked') === 'true'), document.querySelector('#follow-note').textContent, JSON.parse(localStorage.getItem('diary.text') || '{}').follow ?? null, b.some((x) => x.scrollWidth > x.clientWidth + 1)]; })()"
        run(1, "setting", "plain", None, [{"js": "(document.querySelector('#open-settings').click(), document.querySelector('#tab-text').click(), true)"}, {"wait": 500}, {"js": pick, "name": "first"},
            {"js": "([...document.querySelectorAll('#follow button')][3].click(), true)"}, {"wait": 300}, {"js": pick, "name": "then"}, {"js": "(document.querySelector('#text-reset').click(), true)"}, {"wait": 300}, {"js": pick, "name": "reset"}])

        run(1, "narrow", "plain", None, [{"js": "(document.querySelector('#open-settings').click(), document.querySelector('#tab-text').click(), true)"}, {"wait": 500}, {"js": pick, "name": "seen"}])
        runs[1][-1]["width"] = 400

        def go(part):
            diary = Diary(cls.tmp.name, f"follow{part}")
            cls.addClassCleanup(diary.stop)
            today = dt.date.today()
            for n in range(3):
                d = today - dt.timedelta(days=n)
                f = Path(cls.tmp.name) / f"follow{part}"
                for old in f.rglob(f"{d}.md"):
                    old.write_text(LONG, encoding="utf-8")
            done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps([{**r, "address": f"http://127.0.0.1:{diary.port}"} for r in runs[part]]),
                                  capture_output=True, text=True, encoding="utf-8", timeout=300)
            if done.returncode:
                raise AssertionError(done.stderr)
            return dict(zip(names[part], json.loads(done.stdout)))
        with ThreadPoolExecutor(2) as pool:
            cls.got = {k: v for r in pool.map(go, (0, 1)) for k, v in r.items()}

    def test_lines_in_sight(self):
        for keys in ("vim", "plain"):
            for name, least, most in ((None, 3.5, 5), ("earlier", 7.5, 9), ("terminal", 3.5, 5), ("edge", -1, 2.5)):
                with self.subTest(keys=keys, follow=name):
                    r = self.got[f"{keys} {name}"]
                    self.assertTrue(least <= r["down"][1] <= most, r["down"])
                    self.assertTrue(least <= r["up"][0] <= most, r["up"])
            r = self.got[f"{keys} centre"]
            for at in (r["down"], r["up"]):
                self.assertLess(abs(at[3] - at[4]), 1, at)

    def test_the_end_of_today_too(self):
        """As many clear lines under the cursor as over it, though there is no page left below."""
        for keys in ("vim", "plain"):
            for name in ("end", "end upland"):
                with self.subTest(keys=keys, look=name):
                    r = self.got[f"{keys} {name}"]
                    self.assertTrue(7.5 <= r["down"][1] <= 9, r["down"])
                    self.assertEqual(r["up"][2], r["down"][2])          # (up again inside that room: the page rests)
                    self.assertLess(abs(r["again"][2] - r["down"][2]), 2)
            at = self.got[f"{keys} end centre"]["down"]
            self.assertLess(abs(at[3] - at[4]), 1, at)
            r = self.got[f"{keys} rest"]
            self.assertEqual(r["was"][2], r["up"][2])                   # (going up from the last line pulls nothing)

    def test_a_low_window_keeps_room_to_move(self):
        for keys in ("vim", "plain"):
            r = self.got[f"{keys} low"]
            for near, far in ((r["down"][1], r["down"][0]), (r["up"][0], r["up"][1])):
                self.assertGreater(near, 1.5)
                self.assertGreater(far, near + 1)

    def test_a_held_key_goes_evenly(self):
        r = self.got["held"]
        self.assertGreater(r["down"][1], 3.5)
        self.assertLess(r["step"][0], 60)             # (never two lines at once)
        self.assertGreater(r["step"][1], 3)           # (and the cursor does not run ahead to the edge)

    def test_a_click_moves_nothing(self):
        r = self.got["click"]
        self.assertEqual(r["was"], r["now"])
        self.assertLess(r["at"][0], 3)

    def test_into_the_next_day(self):
        r = self.got["cross"]
        self.assertEqual(r["day"], [True])
        self.assertTrue(3.5 <= r["down"][1] <= 5, r["down"])

    def test_the_setting(self):
        r = self.got["setting"]
        self.assertEqual(r["first"][:2], [["Edge", "Early", "Earlier", "Centred"], 1])
        self.assertIn("four lines", r["first"][2])
        self.assertEqual([r["then"][1], r["then"][3]], [3, "centre"])
        self.assertIn("middle", r["then"][2])
        self.assertEqual(r["reset"][1], 1)
        self.assertFalse(r["first"][4])
        self.assertFalse(self.got["narrow"]["seen"][4])


if __name__ == "__main__":
    unittest.main()
