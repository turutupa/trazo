"""The app's name: folders of its earlier names are taken over once, whole, and never over what is already there; the mark is
the same everywhere. In a made-up home folder."""
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Folders(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)

    def write(self, folder, text):
        (self.home / folder).mkdir()
        (self.home / folder / "prefs.json").write_text(text, encoding="utf-8")

    def start(self, **more):
        env = {k: v for k, v in os.environ.items() if k not in ("TRAZO_HOME", "CANDLEWICK_HOME", "QD_HOME")}
        env.update({"HOME": str(self.home), "USERPROFILE": str(self.home)}, **more)
        code = "import ai_engine; print(ai_engine.HOME)"
        return Path(subprocess.check_output([sys.executable, "-c", code], cwd=ROOT, env=env, text=True).strip())

    def test_the_folder_of_the_earlier_name_moves_whole(self):
        for old in (".candlewick", ".quiet-diary"):
            with self.subTest(old):
                self.write(old, old)
                self.assertEqual(self.start(), self.home / ".trazo")
                self.assertEqual((self.home / ".trazo/prefs.json").read_text(encoding="utf-8"), old)
                self.assertFalse((self.home / old).exists())
                (self.home / ".trazo").rename(self.home / f"done{old}")

    def test_never_over_a_folder_that_is_there(self):
        self.write(".trazo", "new")
        self.write(".candlewick", "old")
        self.start()
        self.assertEqual((self.home / ".trazo/prefs.json").read_text(encoding="utf-8"), "new")
        self.assertEqual((self.home / ".candlewick/prefs.json").read_text(encoding="utf-8"), "old")

    def test_the_earlier_setting_still_counts(self):
        self.assertEqual(self.start(CANDLEWICK_HOME=str(self.home / "mine")), self.home / "mine")


class Mark(unittest.TestCase):
    def test_the_opening_and_the_icon_are_the_same_stroke(self):
        """What brand/mark.py draws is what the pages and the icon carry."""
        sys.path.insert(0, str(ROOT / "brand"))
        import mark
        self.assertEqual((ROOT / "static/icon.svg").read_text(encoding="utf-8"), mark.icon())
        page = (ROOT / "static/index.html").read_text(encoding="utf-8")
        pts, w = mark.way(), mark.widths(mark.way())
        self.assertIn(mark.outline(pts[:2 * mark.N + 6], w[:2 * mark.N + 6]), page)

    def test_every_look_has_its_full_stop(self):
        page = (ROOT / "static/index.html").read_text(encoding="utf-8")
        for look, stop in {"modern": "dot", "terminal": "block", "almanac": "star", "upland": "sun", "loom": "ring"}.items():
            self.assertRegex(page, rf'data-style="{look}"\] #opening \.stop\.{stop} \{{ display: block')
            self.assertEqual(len(re.findall(f'class="stop {stop}"', page)), 1)


if __name__ == "__main__":
    unittest.main()
