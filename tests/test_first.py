"""The first start (src/first.js) in the real page, headless: only a new diary asks which look to keep, on its own page, and
goes on asking until one is kept. tests/first.mjs drives the page."""
import json
import re
import subprocess
import unittest
from pathlib import Path

from test_motion import needs_browser

ROOT = Path(__file__).resolve().parent.parent


class Words(unittest.TestCase):
    def test_the_app_opens_a_new_diary_in_the_same_look(self):
        self.assertIn('"diary.style", "upland"', (ROOT / "static/index.html").read_text(encoding="utf-8"))
        app = (ROOT / "desktop/src/main.rs").read_text(encoding="utf-8")
        self.assertRegex(app, r'if new_diary\(\) \{\s*return "upland";')
        new = app[app.index("fn new_diary()"):app.index("fn style()")]
        for sign in ('"prefs.json"', '"DIARY_DIR"', '"kept.md"', "is_ascii_digit"):        # (as is_new in server.py: no choices, no notes, no days)
            self.assertIn(sign, new)

    def test_the_choice_is_kept_with_the_others(self):
        self.assertRegex((ROOT / "server.py").read_text(encoding="utf-8"), r'PREF_KEYS = \([^)]*"diary\.begun"\)')
        self.assertRegex((ROOT / "src/app.js").read_text(encoding="utf-8"), r"PREF_KEYS = .*BEGUN\]")

    def test_the_page_says_where_a_new_diary_is_marked(self):
        self.assertEqual(len(re.findall(r'<html lang="en">', (ROOT / "static/index.html").read_text(encoding="utf-8"))), 1)


@needs_browser
class FirstStart(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        done = subprocess.run(["node", str(ROOT / "tests/first.mjs")], capture_output=True, text=True, encoding="utf-8", timeout=150)
        if done.returncode or not done.stdout.strip():
            raise AssertionError(done.stderr or "nothing found")
        cls.got = json.loads(done.stdout)

    def test_a_new_diary_asks_on_its_own_page(self):
        g = self.got
        self.assertTrue(g["up"])
        self.assertEqual({k: g["first"][k] for k in ("look", "keep", "motion", "typing", "foot", "inPage")},
                         {"look": "upland", "keep": "Keep Upland", "motion": "on", "typing": True, "foot": "0", "inPage": True})
        self.assertEqual(g["begun"], "choosing")
        self.assertEqual(g["errors"], [])

    def test_the_keys_go_through_the_looks_until_there_are_words(self):
        g = self.got
        self.assertEqual((g["arrow"]["look"], g["arrow"]["keep"], g["tab"]), ("loom", "Keep Loom", "loom"))
        self.assertTrue(g["back"]["inPage"])
        self.assertEqual((g["words"]["look"], g["words"]["text"].split("\n")[0]), ("loom", "Rain at the window."))

    def test_the_words_stand_still_while_the_look_changes(self):
        each = self.got["each"]
        self.assertEqual({k: v["look"] for k, v in each.items()}, {k: k for k in each})
        tops = [v["top"] for v in each.values()]
        self.assertLessEqual(max(tops) - min(tops), 1, tops)
        self.assertFalse(any(v["covered"] or v["scroll"] for v in each.values()))
        self.assertTrue(all(v["inPage"] and v["text"].startswith("Rain at the window.") for v in each.values()))

    def test_what_is_written_stays_in_sight_above_the_tray(self):
        self.assertEqual({k: v for k, v in self.got["seen"].items() if not v["ok"]}, {})
        self.assertEqual(len(self.got["seen"]), 16)

    def test_words_that_cannot_be_saved_are_said_in_the_tray(self):
        self.assertTrue(self.got["unsaved"])

    def test_closed_before_choosing_it_asks_again_and_loses_nothing(self):
        g = self.got
        self.assertEqual((g["still"]["motion"], g["still"]["typing"]), ("off", False))
        self.assertTrue(g["againUp"])
        self.assertEqual((g["again"]["look"], g["again"]["motion"], g["again"]["typing"]), ("almanac", "off", False))
        self.assertIn("Rain at the window.", g["again"]["text"])

    def test_the_look_that_is_kept_stays_and_it_never_asks_again(self):
        g = self.got
        self.assertEqual((g["kept"]["tray"], g["kept"]["foot"], g["kept"]["inPage"], g["said"]), (False, "1", True, "You can change all of this in Settings."))
        self.assertEqual((g["disk"]["diary.begun"], g["disk"]["diary.style"], g["file"].strip()), ("yes", "almanac", "Rain at the window."))
        self.assertEqual((g["after"]["look"], g["after"]["tray"], g["newAfter"]), ("almanac", False, False))

    def test_a_diary_that_is_not_new_is_left_as_it_is(self):
        g = self.got
        for name, style in (("withDays", "modern"), ("withPrefs", "modern"), ("withBrowser", "loom")):
            with self.subTest(name):
                self.assertEqual((g[name]["tray"], g[name]["look"], g[name]["motion"], g[name]["typing"], g[name]["foot"]), (False, style, None, None, "1"))

    def test_with_reduced_motion_it_begins_still(self):
        g = self.got
        self.assertEqual((g["calm"]["motion"], g["calm"]["typing"]), ("off", False))
        self.assertEqual((g["calmAlive"]["motion"], g["calmAlive"]["typing"]), ("off", True))


if __name__ == "__main__":
    unittest.main()
