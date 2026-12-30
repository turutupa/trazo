"""One day open in two windows (tests/two_windows.mjs): what each wrote is kept, where it was written.
python3 -B -m unittest discover -s tests -p test_two_windows.py"""
import json
import shutil
import subprocess
import unittest

from test_writing import ESBUILD, ROOT, browser


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class TwoWindows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        done = subprocess.run(["node", str(ROOT / "tests/two_windows.mjs"), browser()], capture_output=True, text=True, encoding="utf-8", timeout=240)
        lines = done.stdout.strip().splitlines()
        cls.got = json.loads(lines[-1]) if lines else {"broke": done.stderr[-3000:]}

    def check(self, name):
        self.assertIn(name, self.got, self.got.get("broke"))
        self.assertTrue(self.got[name][0], json.dumps(self.got[name][1:], ensure_ascii=False)[:4000])

    def test_words_and_the_private_mark(self): self.check("words-vim")
    def test_words_and_the_private_mark_with_plain_keys(self): self.check("words-plain")
    def test_a_new_entry_and_words_in_another(self): self.check("entries")
    def test_an_entry_taken_away(self): self.check("entry-gone")
    def test_the_join(self): self.check("joins")
    def test_answers_that_come_late(self): self.check("late")
    def test_undo_cursor_and_repeat_are_its_own(self): self.check("own-steps")
    def test_undo_leaves_the_private_mark(self): self.check("private-undo")
    def test_words_above_a_first_entry_with_a_time(self): self.check("above-the-first")
    def test_both_at_once(self): self.check("at-once")
    def test_a_write_without_a_version(self): self.check("no-version")

    def test_no_errors_in_the_page(self):
        self.assertNotIn("errors", self.got)
        self.assertNotIn("broke", self.got)


if __name__ == "__main__":
    unittest.main()
