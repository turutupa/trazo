"""The Almanac's scene for gentle motion (src/motion-almanac.js) in the real page, headless: off, the Almanac adds nothing;
on, the sky in depth runs in place of the printed one and no star stands at a word; writing quiets it, another window
in use holds it still, a hidden window stops it; fifty changes of tone, and the switch turned off, leave nothing behind.
tests/motion.mjs drives the page (its "almanac" and "walk" cases); test_motion.py builds the diary."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_motion import Diary, needs_browser  # noqa: E402

PAGE = ("listeners", "kinds", "intervals", "nodes", "mo", "highlights")


@needs_browser
class AlmanacMotion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        real, bare = Diary(cls.tmp.name, "real"), Diary(cls.tmp.name, "bare", without_motion=True)
        cls.addClassCleanup(real.stop)
        cls.addClassCleanup(bare.stop)
        almanac = {"diary.style": "almanac", "diary.theme": "dark"}
        cls.walk, cls.bare = real.run([["walk", {"prefs": almanac}]])[0], bare.run([["walk", {"prefs": almanac}]])[0]
        looks = {"dark 980": {"tone": "dark", "dpr": 2},"light 1300": {"tone": "light", "width": 1300, "height": 900}, "dark 760": {"tone": "dark", "width": 760, "height": 900}}
        got = real.run([["almanac", a] for a in looks.values()] + [["almanac", {**a, "control": True}] for a in looks.values()])
        cls.runs = dict(zip(looks, got))
        cls.control = dict(zip(looks, got[len(looks):]))

    def test_off_the_almanac_adds_nothing(self):
        # the walk of test_motion.py in the Almanac, with motion off and with no motion at all
        for when in ("start", "end"):
            for what in ("listeners", "kinds", "timeouts", "intervals", "nodes", "animations", "mo", "highlights"):
                self.assertEqual(self.walk[when][what], self.bare[when][what], f"{when} {what}")
        self.assertEqual(self.walk["idle"], self.bare["idle"])
        self.assertEqual(self.walk["reach"], [])

    def test_on_the_sky_in_depth_runs_and_keeps_clear_of_the_words(self):
        for look, r in self.runs.items():
            with self.subTest(look):
                self.assertEqual([r["off"]["sky"]["host"], r["off"]["sky"]["skies"]], [0, "visible"])
                on, later = r["on"], r["later"]
                self.assertTrue(on["key"].startswith("almanac,"))
                self.assertEqual([on["host"], on["skies"]], [1, "hidden"])      # the printed sky gives way to it
                self.assertGreater(on["points"], 20)
                self.assertGreater(on["shown"], 10)
                self.assertTrue(on["moving"])                                  # the stars breathe
                self.assertTrue(all(b < a for a, b in zip(on["drift"][:3], later["drift"][:3])), [on["drift"], later["drift"]])   # every depth drifts by itself
                self.assertGreaterEqual(min(on["near"], later["near"]), 8)      # no star at a word
                self.assertEqual(r["errors"], [])

    def test_writing_quiets_it(self):
        for look, r in self.runs.items():
            with self.subTest(look):
                self.assertTrue(r["writing"]["quiet"])
                self.assertFalse(r["writing"]["moving"])                      # it has held its breath: nothing drifts or breathes
                self.assertEqual(r["writing"]["sky"]["host"], 1)
                self.assertTrue(r["written"]["moving"])                       # and breathes again once he stops

    def test_another_window_in_use_holds_it_still(self):
        for look, r in self.runs.items():
            with self.subTest(look):
                away, still, again = r["away"], r["stillAway"], r["again"]
                self.assertEqual([away["key"], away["host"]], [r["written"]["key"], 1])   # kept, not stopped
                self.assertEqual([away["running"], still["running"], away["moving"]], [0, 0, False])
                self.assertEqual(away["drift"], still["drift"])
                self.assertEqual(away["intervals"], r["written"]["intervals"] - 1)       # nothing looks at the page meanwhile
                self.assertEqual([again["key"], again["intervals"]], [r["written"]["key"], r["written"]["intervals"]])
                self.assertTrue(again["moving"])

    def test_a_hidden_window_stops_it(self):
        for look, r in self.runs.items():
            with self.subTest(look):
                self.assertEqual([r["hidden"]["key"], r["hidden"]["host"], r["hidden"]["running"], r["hidden"]["skies"]], ["", 0, 0, "visible"])
                self.assertEqual([r["shown"]["key"], r["shown"]["host"]], [r["on"]["key"], 1])

    def test_fifty_changes_of_tone_and_the_switch_leave_nothing(self):
        for look, r in self.runs.items():
            with self.subTest(look):
                self.assertEqual([r["tones"]["key"], r["tones"]["host"]], [r["on"]["key"], 1])
                before, after = r["off"], r["stopped"]
                self.assertEqual([after["sky"]["key"], after["sky"]["host"], after["sky"]["skies"]], ["", 0, "visible"])
                # what the page has grown by is what it grows by with the same steps and motion never turned on.
                # The page's own room under the days (#page-room, src/app.js pageRoom) is made once, with its one scroll
                # listener, whenever a change of height first needs it; with or without motion that falls inside these
                # steps or before them by chance, so it is left out of both sides
                c = self.control[look]
                room = lambda x: x["stopped"]["grew"].get("DIV.#page-room", 0)
                for what in PAGE:
                    if what == "kinds":
                        def grew(x):
                            was, now = x["off"]["now"]["kinds"], {**x["stopped"]["now"]["kinds"]}
                            now["window scroll"] = now.get("window scroll", 0) - room(x)
                            return {k: v - was.get(k, 0) for k, v in now.items() if v != was.get(k, 0)}
                        self.assertEqual(grew(r), grew(c), what)
                    else:
                        less = (lambda x: room(x)) if what in ("listeners", "nodes") else (lambda x: 0)
                        self.assertEqual(after["now"][what] - before["now"][what] - less(r), c["stopped"]["now"][what] - c["off"]["now"][what] - less(c), f"{what}: {after['grew']} / {c['stopped']['grew']}")
                own = lambda g: {k: v for k, v in g.items() if k != "DIV.#page-room"}
                self.assertEqual(own(after["grew"]), own(c["stopped"]["grew"]))
                self.assertLessEqual(after["now"]["timeouts"] - before["now"]["timeouts"], max(0, c["stopped"]["now"]["timeouts"] - c["off"]["now"]["timeouts"]))
                self.assertLessEqual(after["now"]["animations"], before["now"]["animations"])
                self.assertEqual(after["printed"], before["printed"])          # the printed sky and the frame as they were


if __name__ == "__main__":
    unittest.main()
