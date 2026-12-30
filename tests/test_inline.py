"""A line of markdown as words and styles, and back (src/inline.js), in node: tests/inline.mjs. INLINE_LINES=200000 for more."""
import json
import os
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


@unittest.skipUnless(shutil.which("node") and (ROOT / "node_modules/@codemirror/view").exists(), "needs node and npm's packages")
class Lines(unittest.TestCase):
    def test_lines_keep_their_words(self):
        done = subprocess.run(["node", "tests/inline.mjs", os.environ.get("INLINE_LINES", "15000")], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=280)
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        got = json.loads(done.stdout)
        (each, _), seen = got.pop("long"), got.pop("seen")
        for name, wrong in got.items():
            with self.subTest(name):
                self.assertEqual(wrong, [])
        self.assertGreater(seen["styled"], seen["lines"] / 5)
        self.assertLess(each, 40, "ms for one key in a line of 5000 letters")


if __name__ == "__main__":
    unittest.main()
