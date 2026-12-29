"""Random runs of a person writing in the real page against the real server (tests/saver_browser.mjs), through the proxy
of tests/saver_proxy.mjs that holds, refuses, loses or delays the page's writes, with now and then an edit of kept.md from
another editor. After each run: the files hold what the editors show (A); "Saved" after :w was true (B); the editors'
words change only by the keys, and survive a closing (C); nothing typed, kept or added from outside is lost, misplaced or
brought back (D). See saver_browser.mjs for the steps and the checks.
In the suite a short version: SAVER_RUNS runs (20) from seed SAVER_SEED (1), SAVER_WORKERS browsers side by side (4).
The long version: SAVER_RUNS=300 SAVER_WORKERS=8, or node tests/saver_browser.mjs --runs 300 --workers 8; one run again:
node tests/saver_browser.mjs --seed N --runs 1 --show.
python3 -B -m unittest discover -s tests -p test_saver_browser.py"""
import json
import os
import shutil
import subprocess
import unittest

from test_writing import ESBUILD, ROOT, browser

RUNS = int(os.environ.get("SAVER_RUNS", 20))
SEED = int(os.environ.get("SAVER_SEED", 1))
WORKERS = int(os.environ.get("SAVER_WORKERS", 4))


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class RandomRuns(unittest.TestCase):
    def test_random_runs_lose_nothing(self):
        done = subprocess.run(["node", str(ROOT / "tests/saver_browser.mjs"), "--runs", str(RUNS), "--seed", str(SEED), "--workers", str(WORKERS),
                               "--browser", browser()], capture_output=True, text=True, encoding="utf-8", timeout=120 + RUNS * 40 // max(1, WORKERS))
        lines = done.stdout.strip().splitlines()
        self.assertTrue(lines and lines[-1].startswith("{"), done.stderr[-3000:] + done.stdout[-3000:])
        got = json.loads(lines[-1])
        self.assertIsNone(got["error"], got["error"])
        self.assertEqual(got["runs"], RUNS)
        self.assertEqual(got["broke"], [], "runs the driver could not finish")
        self.assertEqual(got["failed"], [], f"failed runs (by check: {got['by']}); each is played again with "
                         f"node tests/saver_browser.mjs --seed N --runs 1 --show\n" + "\n".join(lines[:-1])[-6000:])


if __name__ == "__main__":
    unittest.main()
