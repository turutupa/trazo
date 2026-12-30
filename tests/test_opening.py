"""The opening page: the app's own and the diary's must look the same, and the diary must not wait for the AI. In the app its
stroke waits until the window can be seen, and it always stays long enough to be watched (tests/opening.mjs)."""
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

from test_motion import Diary, browser, needs_browser

ROOT = Path(__file__).resolve().parent.parent


def block(path):
    m = re.search(r"<!-- opening:.*?<!-- /opening -->", (ROOT / path).read_text(encoding="utf-8"), re.S)
    return m and m.group(0)


class Opening(unittest.TestCase):
    def test_both_pages_carry_the_same_block(self):
        shell = block("desktop/ui/index.html")
        self.assertTrue(shell)
        self.assertEqual(shell, block("static/index.html"))

    def test_the_app_writes_errors_into_the_block(self):
        self.assertIn("getElementById('opening-msg')", (ROOT / "desktop/src/main.rs").read_text(encoding="utf-8"))

    def test_the_app_and_the_page_use_the_same_words(self):
        app, page = (ROOT / "desktop/src/main.rs").read_text(encoding="utf-8"), block("static/index.html")
        for word in ("__cwHold", "__cwGo"):
            self.assertIn(word, app)
            self.assertIn(word, page)
        self.assertIn('url.scheme() == "trazo"', app)
        self.assertIn('url.path() == "painted-diary"', app)
        self.assertIn('trazo:painted-${shell ? "shell" : "diary"}', page)

    def test_the_window_opens_unseen(self):
        app = (ROOT / "desktop/src/main.rs").read_text(encoding="utf-8")
        self.assertIn(".visible(false)", app)
        app = app[app.index("            // Open, but seen through"):]
        steps = [app.index(s) for s in ("win::cloak(h, true);", "let _ = win.show();", "win::see_through(h, 0);", "win::cloak(h, false);")]
        self.assertEqual(steps, sorted(steps))

    def test_the_days_do_not_wait_for_the_ai_settings(self):
        src = (ROOT / "src/app.js").read_text(encoding="utf-8")
        start = src[src.index("async function start()"):src.index("async function opened()")]
        self.assertNotRegex(start, r"await[^;]*loadSettings")

    def test_the_end_of_today_stays_in_view_while_photos_load(self):
        src = (ROOT / "src/app.js").read_text(encoding="utf-8")
        start = src[src.index("async function start()"):src.index("async function opened()")]
        self.assertRegex(start, r'focusCard\(today, "end", true\)[\s\S]*keepPlace\(\(\) => landing\([\w.]+, "end"\)')
        keep = src[src.index("function keepPlace("):src.index("function spotInView()")]
        self.assertIn("ResizeObserver", keep)
        self.assertIn("watchTakeoverFn", keep)        # and never pulls a page the writer has moved


@needs_browser
class InTheApp(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        diary = Diary(cls.tmp.name, "opening")
        cls.addClassCleanup(diary.stop)
        done = subprocess.run(["node", str(ROOT / "tests/opening.mjs"), browser(), f"http://127.0.0.1:{diary.port}"], capture_output=True, text=True,
                              encoding="utf-8", timeout=100)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.saw = json.loads(done.stdout)

    def test_the_stroke_waits_until_the_window_is_seen(self):
        for name in ("app", "late", "reload"):
            with self.subTest(name):
                saw = self.saw[name]
                self.assertEqual(saw["unseen"], {"held": True, "at": "1px", "days": True})        # nothing written yet, the days ready behind it
                self.assertEqual(saw["said"], ["trazo:painted-diary"])                            # said once
                self.assertFalse(saw["then"]["held"])
        self.assertTrue(0 < float(self.saw["app"]["then"]["at"][:-2]) < 1, self.saw["app"]["then"])         # it is being written now

    def test_a_mark_already_written_is_never_taken_away(self):
        first = self.saw["written=1700"]["first"]
        self.assertFalse(first["held"], "the mark waits for a word nobody will say")
        self.assertLess(abs(float(first["at"].replace("px", ""))), .01, "the mark is not there from the start")

    def test_it_stays_long_enough_and_no_longer(self):
        for name, least in (("app", 2100), ("late", 1100), ("reload", 900)):
            with self.subTest(name):
                stayed = self.saw[name]["left"] - self.saw[name]["go"]
                self.assertGreaterEqual(stayed, least + 200)
                self.assertLess(stayed, least + 900)
        self.assertGreaterEqual(self.saw["browser"]["left"], 2300)
        self.assertLess(self.saw["browser"]["left"], 4000)


if __name__ == "__main__":
    unittest.main()
