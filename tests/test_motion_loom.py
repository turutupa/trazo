"""Loom's gentle motion (src/motion-loom.js) and its rain (src/rain.js) in the real page, headless: each of the three moves
under the words, holds still while something is written or another window is in use, and leaves nothing behind; the
quietest text reads well over it at every hour; the choice, its own row and the rain's sound in Settings.
tests/motion.mjs drives the page."""
import json
import re
import shutil
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from test_motion import Diary, needs_browser

ROOT = Path(__file__).resolve().parent.parent
HOURS = [3, 6.9, 7.6, 9, 12, 15, 16.5, 17.2, 21]
# lightAt and sunTimes alone, without a page
ALONE = """
const src = require("fs").readFileSync(process.argv[1], "utf8"), from = src.indexOf("// ---------------- the hour"), to = src.indexOf("const lit =");
const helpers = src.match(/const smooth = .*/)[0];
const run = new Function(helpers + src.slice(from, to).replace(/export /g, "") + "; return { sunTimes, lightAt };")();
const day = (m, d) => new Date(2026, m - 1, d, 12), h = [0, 3, 6, 8, 10, 12, 14, 16, 18, 21, 23.99];
const many = []; for (let i = 0; i < 24 * 60; i++) many.push(run.lightAt(i / 60,day(12, 29), .5));
console.log(JSON.stringify({ winter: run.sunTimes(day(12, 21)), summer: run.sunTimes(day(6, 21)), spring: run.sunTimes(day(3, 20)),
  hours: Object.fromEntries(h.map((x) => [x, run.lightAt(x, day(3, 20), 1)])), dim: run.lightAt(0, day(3, 20), 0).strength, many }));
"""


@unittest.skipUnless(shutil.which("node"), "needs node")
class TheHour(unittest.TestCase):
    def alone(self, zone):
        import os
        done = subprocess.run(["node", "-e", ALONE, str(ROOT / "src/motion-loom.js")], capture_output=True, text=True, encoding="utf-8", timeout=30, env={**os.environ, "TZ": zone})
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def test_the_sun_keeps_the_seasons(self):
        r = self.alone("America/New_York")
        long = lambda k: r[k][1] - r[k][0]
        self.assertAlmostEqual(long("winter"), 9.2, delta=.3)
        self.assertAlmostEqual(long("summer"), 14.8, delta=.3)
        self.assertAlmostEqual(long("spring"), 12, delta=.2)
        self.assertAlmostEqual(sum(r["winter"]) / 2, 12, delta=.01)
        self.assertAlmostEqual(sum(r["summer"]) / 2, 13, delta=.01)              # (summer time)

    def test_the_south_has_its_summer_in_december(self):
        r = self.alone("Australia/Sydney")
        self.assertGreater(r["winter"][1] - r["winter"][0], 14)
        self.assertLess(r["summer"][1] - r["summer"][0], 10)

    def test_the_light_goes_from_side_to_side_and_never_jumps(self):
        r = self.alone("Europe/Madrid")
        h = r["hours"]
        self.assertLess(h["8"]["side"], 0)
        self.assertGreater(h["16"]["side"], 0)
        self.assertTrue(h["0"]["moon"] and h["23.99"]["moon"] and not h["12"]["moon"])
        self.assertGreater(h["0"]["strength"], r["dim"])                        # a full moon gives more than a new one
        self.assertGreater(r["dim"], .3)
        for a, b in zip(r["many"], r["many"][1:]):
            if a["moon"] == b["moon"]:
                self.assertLess(abs(a["side"] - b["side"]), .02)
            else:                                                                # it changes sides unseen, between the two
                self.assertLess(max(a["strength"], b["strength"]), .06)
            self.assertLess(abs(a["strength"] - b["strength"]), .065)           # (a minute apart)


@needs_browser
class LoomMotion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        jobs = {"weave": [["weave", {"move": "light"}], ["weave", {"move": "light", "sun": True, "tone": "dark"}], ["weave", {"move": "draught"}], ["weave", {"move": "rain", "tone": "dark"}]],
                "light": [["reads", {"tone": "light", "dye": d, "hours": HOURS}] for d in ("madder", "indigo", "walnut")],
                "dark": [["reads", {"tone": "dark", "dye": d, "hours": HOURS}] for d in ("madder", "indigo", "walnut")],
                "weaves": [["weaves", {"width": w}] for w in (420, 760, 980)]}
        homes = {k: Diary(cls.tmp.name, k) for k in jobs}
        for d in homes.values():
            cls.addClassCleanup(d.stop)
        with ThreadPoolExecutor(4) as pool:
            got = dict(zip(jobs, pool.map(lambda k: homes[k].run(jobs[k]), jobs)))
        cls.weave = dict(zip(("light", "light by the clock", "draught", "rain"), got["weave"]))
        cls.reads = {(t, d): r for t in ("light", "dark") for d, r in zip(("madder", "indigo", "walnut"), got[t])}
        cls.weaves = dict(zip((420, 760, 980), got["weaves"]))

    def test_each_moves_under_the_words_and_leaves_nothing(self):
        for name, r in self.weave.items():
            with self.subTest(name):
                self.assertEqual(r["errors"], [])
                self.assertTrue(r["first"]["running"].startswith("loom,"))
                self.assertEqual(r["first"]["mo"], 2 if name == "draught" else 1)
                self.assertTrue(r["under"])
                self.assertTrue(r["rest"])
                self.assertEqual([r["off"]["running"], r["off"]["mo"], r["off"]["motion"]], ["", 0, False])

    def test_it_holds_still_while_he_writes_or_is_elsewhere(self):
        for name, r in self.weave.items():
            with self.subTest(name):
                self.assertEqual([r["writing"], r["after"], r["away"], r["again"]], [False, True, False, True])
                self.assertLess(r["frames"], 5)                                 # nothing is drawn while he writes

    def test_the_quietest_text_reads_at_every_hour(self):
        for (tone, dye), r in self.reads.items():
            self.assertEqual(r.pop("errors"), [])
            self.assertEqual(len(r), 3 + len(HOURS))
            for what, least in r.items():
                with self.subTest(tone=tone, dye=dye, what=what):
                    self.assertGreaterEqual(round(least, 2), 4.45)

    def test_the_choice_and_its_row(self):
        for width, r in self.weaves.items():
            with self.subTest(width=width):
                self.assertEqual(r["errors"], [])
                off = r["off"]
                self.assertEqual([off["names"], off["picked"], off["running"], off["title"], off["motion"] or None], [["Light", "Draught", "Rain"], [], "", None, None])
                self.assertEqual([r["light"]["picked"], r["light"]["motion"], r["light"]["title"], bool(r["light"]["sun"]), r["light"]["kept"]["sun"]], [["Light"], "on", "Time of day", True, False])
                self.assertTrue(r["light"]["running"].endswith("light,false") and r["sun"]["running"].endswith("light,true"))
                self.assertTrue(r["sun"]["kept"]["sun"])
                self.assertEqual([r["draught"]["picked"], r["draught"]["title"], r["draught"]["sun"], r["draught"]["sound"]], [["Draught"], None, None, None])
                self.assertEqual([r["rain"]["title"], bool(r["rain"]["sound"]), r["rain"]["sun"], r["rain"]["kept"]["on"]], ["Sound", True, None, False])
                self.assertTrue(r["rain"]["kept"]["sun"])                       # (what was chosen for the light is still there)
                for when in ("light", "sun", "draught", "rain", "playing"):     # nothing moves, whatever is picked
                    self.assertEqual([r[when]["picker"], r[when]["picture"]], [off["picker"], off["picture"]], when)
                    self.assertLessEqual(r[when]["picker"][2], r[when]["pane"][1])

    def test_the_rain_is_heard_only_if_asked_and_while_it_is_there(self):
        for width, r in self.weaves.items():
            with self.subTest(width=width):
                self.assertEqual([r["rain"]["rain"]["asked"], r["rain"]["rain"]["clock"]], [[], ""])
                self.assertTrue(r["heard"]["kept"]["on"])
                p = r["playing"]["rain"]
                self.assertEqual([p["playing"], sorted(p["asked"]), p["clock"]], [True, ["drops", "far", "pane"], "running"])
                self.assertGreater(p["gain"], .05)
                self.assertEqual(r["louder"]["kept"]["vol"], .8)
                self.assertEqual([r["hidden"]["playing"], r["hidden"]["clock"]], [False, "suspended"])
                self.assertTrue(r["shown"]["playing"])
                self.assertFalse(r["dry"]["playing"])


class RainFiles(unittest.TestCase):
    def test_they_are_small_and_credited(self):
        sounds = ROOT / "static/sounds"
        credits = (sounds / "CREDITS.md").read_text(encoding="utf-8")
        for name in re.findall(r'"/sounds/([\w.-]+)"', (ROOT / "src/rain.js").read_text(encoding="utf-8")):
            self.assertLess((sounds / name).stat().st_size, 900_000, name)
            rows = [line for line in credits.splitlines() if line.startswith(f"| `{name}`")]
            self.assertTrue(rows, name)
            for row in rows:
                self.assertRegex(row, r"https://\S+.*\[CC0 1\.0\]")


if __name__ == "__main__":
    unittest.main()
