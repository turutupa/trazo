"""Upland's gentle motion (src/motion-upland.js) in the real page, headless: in each of the five views the trees sway, the
light breathes, the Valley's fall comes down and birds go by, dark at night; nothing of it when motion is off; held still
while another window is in use and while he writes; stopped when the window is hidden; nothing left after it stops, also
after its view has been changed while it moved; held at its beginning it is the drawing itself, to the pixel.
tests/motion.mjs drives the page. It takes a few minutes: run it through the job queue."""
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_motion import Diary, needs_browser  # noqa: E402

VIEWS = ["pines", "moor", "coast", "valley", "tarn"]
# what moves in each view, by the class of its sheets: plants, and the light that breathes (the hut's lamp on the hills;
# on the mountains the glow of the climbers' lantern or the tent, and the light in it); the fall only in the Valley. (The
# Coast has grass and no tall trees: stands only)
PLANTS = {"pines": ["stand", "tree"], "moor": ["stand", "tree"], "coast": ["stand"], "valley": ["stand", "tree"], "tarn": ["stand", "tree"]}
LIGHT = {"pines": ["lamp"], "moor": ["lamp"], "coast": ["lamp"], "valley": ["glow"], "tarn": ["glow", "dim"]}


@needs_browser
class UplandMotion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        # Upland with motion off, walked through, against the same page with no motion at all
        off = {"prefs": {"diary.style": "upland", "diary.upland": '{"view":"valley","night":"northern"}'}}
        looks = [(v, tone) for tone in ("light", "dark") for v in VIEWS]
        parts = {"walk": [["walk", off]], "bare": [["walk", off]], "views": [["upviews"]]}
        for i in range(0, 10, 5):
            parts[f"on {i}"] = [["upland", {"view": v, "tone": tone}] for v, tone in looks[i:i + 5]]
            parts[f"still {i}"] = [["upstill", {"view": v, "tone": tone}] for v, tone in looks[i:i + 5]]

        # (each part in a diary and a browser of its own, a few at the same time)
        def part(name):
            diary = Diary(cls.tmp.name, name.replace(" ", ""), without_motion=name == "bare")
            try:
                return diary.run(parts[name])
            finally:
                diary.stop()
        with ThreadPoolExecutor(4) as pool:
            got = dict(zip(parts, pool.map(part, parts)))
        cls.walk, cls.bare, cls.views = got["walk"][0], got["bare"][0], got["views"][0]
        cls.on, cls.still = ({f"{v} {tone}": r for (v, tone), r in zip(looks, got[f"{kind} 0"] + got[f"{kind} 5"], strict=True)} for kind in ("on", "still"))

    # ---- off: nothing
    def test_off_adds_nothing(self):
        for when in ("start", "end"):
            for what in ("listeners", "kinds", "timeouts", "intervals", "nodes", "animations", "mo", "highlights"):
                self.assertEqual(self.walk[when][what], self.bare[when][what], f"{when} {what}")
        self.assertEqual(self.walk["idle"], self.bare["idle"])
        self.assertEqual(self.walk["reach"], [])

    # ---- on
    def test_it_runs_in_every_view(self):
        for look, r in self.on.items():
            with self.subTest(look):
                self.assertTrue(r["first"]["running"].startswith("upland,"))
                self.assertTrue(r["first"]["motion"])
                self.assertEqual(r["errors"], [])

    def test_the_trees_sway_and_the_light_breathes(self):
        for look, r in self.on.items():
            view = look.split()[0]
            with self.subTest(look):
                for kind in PLANTS[view] + LIGHT[view] + ["mist", "puff"] * (view in ("pines", "moor", "coast")):
                    self.assertIn(kind, r["moved"], kind)
                    self.assertGreater(r["moved"][kind][1], 0, kind)          # some of them have moved in 1.5 s
                if view in ("pines", "moor"):                                 # nearly all the plants on the hills (a few small ones hardly lean)
                    total, changed = r["moved"]["stand"]
                    self.assertGreater(changed, total * .6)

    def test_the_valleys_fall_comes_down(self):
        for tone in ("light", "dark"):
            r = self.on[f"valley {tone}"]
            self.assertEqual(r["moved"]["threads"], [1, 1])
            self.assertIn("spray", r["moved"])
        for look, r in self.on.items():
            if not look.startswith("valley"):
                self.assertNotIn("threads", r["moved"], look)

    def test_birds_go_by_dark_at_night_clear_of_the_words(self):
        for look, r in self.on.items():
            with self.subTest(look):
                b = r["birds"]
                self.assertTrue(b["flying"])
                self.assertTrue(b["clear"])
                if b["low"]:                                                # (over the dark hills themselves they are lighter than those)
                    self.assertTrue(look.endswith("dark"))
                    self.assertNotIn(b["wing"], (b["dark"], b["bird"]))
                else:
                    self.assertEqual(b["wing"], b["dark"] if look.endswith("dark") else b["bird"])
                self.assertEqual(b["dates"], b["bird"])                    # the birds by the dates keep their own colour
                self.assertEqual([b["underDates"], b["afterDates"]], ["hidden", "visible"])   # none behind the timeline of dates

    def test_another_window_in_use_holds_it_still(self):
        for look, r in self.on.items():
            with self.subTest(look):
                self.assertEqual(r["away"]["running"], r["first"]["running"])
                self.assertGreater(r["away"]["mo"], 0)
                self.assertEqual({k: v[1] for k, v in r["away"]["moved"].items()}, {k: 0 for k in r["away"]["moved"]})
                self.assertGreater(sum(v[1] for v in r["back"].values()), 0)   # and goes on when he is back

    def test_writing_holds_it_still(self):
        for look, r in self.on.items():
            with self.subTest(look):
                w = r["writing"]
                self.assertTrue(w["quiet"])
                self.assertEqual({k: v[1] for k, v in w["moved"].items()}, {k: 0 for k in w["moved"]})
                self.assertFalse(w["flying"])                                # the birds have faded into the distance
                self.assertGreater(sum(v[1] for v in r["after"].values()), 0)   # and when he has stopped a while it goes on

    def test_a_hidden_window_stops_it(self):
        for look, r in self.on.items():
            with self.subTest(look):
                self.assertEqual([r["hidden"]["running"], r["hidden"]["motion"], r["hidden"]["mo"], r["hiddenSvg"]], ["", False, 0, None])
                self.assertEqual(r["shown"]["running"], r["first"]["running"])

    # ---- held at its beginning it is the drawing
    def test_held_still_it_is_the_drawing(self):
        for look, r in self.still.items():
            with self.subTest(look):
                self.assertTrue(r["running"].startswith("upland,"))
                self.assertEqual(r["errors"], [])
                self.assertEqual(r["differ"], 0, f"{r['differ']} of {r['pixels']} pixels differ, by up to {r['most']}")

    # ---- nothing left
    def test_changing_the_view_while_it_moves_leaves_nothing(self):
        v = self.views
        self.assertEqual(v["errors"], [])
        self.assertEqual([s[:2] for s in v["seen"]], [[1, 1]] * 10)           # one drawing, one page of sheets, whatever the view
        self.assertEqual(v["grew"], {})
        for what in ("listeners", "kinds", "timeouts", "intervals", "nodes", "animations", "mo", "running"):
            self.assertEqual(v["after"][what], v["before"][what], what)
        self.assertIsNone(v["styled"])


if __name__ == "__main__":
    unittest.main()
