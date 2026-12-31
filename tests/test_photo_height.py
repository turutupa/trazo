"""A tall photo is drawn no higher than most of the window, never cropped, and is seen whole by itself (src/see.js), in the
real page, headless. tests/see.mjs drives the page."""
import json
import subprocess
import unittest
from pathlib import Path

from test_motion import needs_browser

ROOT = Path(__file__).resolve().parent.parent


@needs_browser
class PhotoHeight(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        done = subprocess.run(["node", str(ROOT / "tests/see.mjs")], capture_output=True, text=True, encoding="utf-8", timeout=120)
        if done.returncode or not done.stdout.strip():
            raise AssertionError(done.stderr or "nothing found")
        cls.got = json.loads(done.stdout)

    def test_no_photo_is_higher_than_most_of_the_window_or_cropped(self):
        self.assertEqual(len(self.got["sizes"]), 6)
        for name, now in self.got["sizes"].items():
            with self.subTest(name):
                # (a photo well below the window may not be drawn yet)
                tall, wide = ([p for p in now["photos"] if (p["ratio"] < 1) == low] for low in (True, False))
                self.assertTrue(tall and wide)
                for p in tall:        # (the lines round it are within the height)
                    self.assertAlmostEqual(p["h"], now["window"] * .6 - 5, delta=6)
                    self.assertAlmostEqual(p["ratio"], .2, delta=.01)
                for p in wide:        # as wide as before
                    self.assertAlmostEqual(p["w"], p["room"], delta=4)
                    self.assertAlmostEqual(p["ratio"], 2.4, delta=.03)

    def test_a_click_on_a_short_drawn_photo_shows_all_of_it(self):
        g = self.got
        self.assertEqual((g["opened"]["open"], g["opened"]["whole"], g["opened"]["large"]), (True, True, False))
        self.assertIn("Click to see it larger", g["opened"]["hint"])
        self.assertEqual((g["large"]["large"], g["large"]["w"], g["large"]["wide"]), (True, 900, True))
        self.assertGreater(g["scrolled"]["scroll"], g["large"]["scroll"])
        self.assertEqual(g["closed"], {"open": False, "inDay": True, "sel": True})

    def test_space_shows_any_photo_and_a_click_only_picks_one_that_is_whole(self):
        g = self.got
        self.assertTrue(g["space"]["open"] and g["wideSpace"]["open"])
        self.assertFalse(g["beside"]["open"] or g["wide"]["open"] or g["wideBack"]["open"])
        self.assertTrue(g["wide"]["sel"])

    def test_nothing_in_the_day_changes(self):
        self.assertEqual((self.got["file"], self.got["errors"]), (self.got["was"], []))


if __name__ == "__main__":
    unittest.main()
