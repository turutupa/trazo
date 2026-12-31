"""Lines put in and taken away at the page's end, in the real page and in every style: neither the words nor what lies behind
them (the Almanac's sky, still and in motion) goes on in a bump. tests/timeline.mjs drives the page."""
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

STYLES = ("almanac", "terminal", "loom", "upland", "modern")
# after each frame's own work: the time, where today's date stands, and how far the sky and the depths of stars have gone
WATCH = """(() => { const at = (n) => { const m = getComputedStyle(n).transform; return m === "none" ? 0 : new DOMMatrix(m).f; }, date = document.querySelector(".day.today h2"), log = window.log = [], c = new MessageChannel();
  const see = () => { c.port2.postMessage(0); requestAnimationFrame(see); };
  c.port1.onmessage = () => log.push([performance.now(), date.getBoundingClientRect().top, ...[...document.querySelectorAll("#desk .sky, .mo-almanac-depth")].map(at)]);
  requestAnimationFrame(see); return true; })()"""
# [the way the words went in all, the most they went in the time of one frame, the most anything behind them did]. (The sky
# goes round: a step of a whole round is none.)
MOST = """(() => { let words = 0, behind = 0, all = 0; for (let i = 1; i < log.length; i++) { const [a, b] = [log[i - 1], log[i]], frames = Math.max(1, (b[0] - a[0]) / 16.7);
  all += Math.abs(b[1] - a[1]); words = Math.max(words, Math.abs(b[1] - a[1]) / frames); for (let k = 2; k < b.length; k++) { const d = Math.abs(b[k] - a[k]); if (d < 500) behind = Math.max(behind, d / frames); } }
  log.length = 0; return [all, words, behind]; })()"""


@needs_browser
class Glide(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        diaries = [Diary(cls.tmp.name, name) for name in ("glide", "glide too")]        # (the choices are kept with the diary)
        for diary in diaries:
            cls.addClassCleanup(diary.stop)
        runs, cls.names = [], []
        for style in STYLES:
            for caret, motion in (("smooth", "on"), ("instant", "off")):
                steps = [{"keys": "Go", "after": 200}, {"keys": "<CR>".join("abcdefghijklmnopqrstuvwxyz"), "after": 1300}, {"js": WATCH}]
                for name, keys in (("taken", "<BS>"), ("put", "<CR>")):
                    steps += [{"js": "(log.length = 0, true)"}, *[{"keys": keys * 2, "after": 400}] * 3, {"wait": 500}, {"js": MOST, "name": name}]
                runs.append({"address": f"http://127.0.0.1:{diaries[len(runs) // 5].port}", "keys": "vim", "width": 1280, "height": 800, "steps": [{"js": "put(shownDays().at(-1), true)"}, {"wait": 500}, *steps],
                             "prefs": {"diary.style": style, "diary.theme": "dark", "diary.motion": motion, "diary.text": json.dumps({"caret": caret})}})
                cls.names.append((style, caret))

        def drive(part):
            done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps(part), capture_output=True, text=True, encoding="utf-8", timeout=400)
            if done.returncode:
                raise AssertionError(done.stderr)
            return json.loads(done.stdout)
        with ThreadPoolExecutor(2) as two:                 # (two windows, side by side)
            got = [saw for part in two.map(drive, (runs[:5], runs[5:])) for saw in part]
        cls.saw = dict(zip(cls.names, got))

    def test_what_lies_behind_never_jumps(self):
        for (style, caret), saw in self.saw.items():
            for name in ("taken", "put"):
                with self.subTest(style=style, caret=caret, lines=name):
                    self.assertGreater(saw[name][0], 40)           # (the page did move)
                    self.assertLess(saw[name][2], 12)

    def test_with_a_smooth_cursor_the_words_glide_too(self):
        for (style, caret), saw in self.saw.items():
            if caret == "smooth":
                with self.subTest(style=style):
                    self.assertLess(saw["taken"][1], 34)


if __name__ == "__main__":
    unittest.main()
