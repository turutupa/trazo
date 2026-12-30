"""Terminal's kinds of screen (src/motion-screen.js, Settings → Look, beside the Gentle motion switch) in the real page,
headless: the light lies behind the letters, which stay where they are and as easy to read; it holds still while he writes,
in another window and under Settings; nothing of it is left when it is over; nothing flashes; the picker.
tests/screens.mjs drives the page."""
import json
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_motion import Diary, ROOT, needs_browser  # noqa: E402
from test_writing import browser  # noqa: E402

KINDS = ["retro", "shelter", "monitor"]
TONES = ["dark", "light"]
WIDTHS = [420, 760, 1300]
HEARTS = (420, 860, 1300)          # (too small for it, beside the words, in the middle)
NOTHING = [0, False, "", 0]          # layers, data-screen, --row, animations


class Screens(Diary):
    def run(self, cases):
        done = subprocess.run(["node", str(ROOT / "tests/screens.mjs"), browser(), f"http://127.0.0.1:{self.port}"], input=json.dumps(cases),
                              capture_output=True, text=True, encoding="utf-8", timeout=320)        # (screens.mjs gives up before that)
        if done.returncode:
            raise AssertionError(done.stderr)
        return json.loads(done.stdout)


@needs_browser
class KindsOfScreen(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        # four diaries side by side, since each case takes its time (a pause in writing is four seconds)
        jobs = [[["kind", {"screen": k, "tone": t}] for k in KINDS] for t in TONES]
        jobs.append([["contrast", {"tone": t}] for t in TONES] + [["reduced"], ["first"]] + [["signs", {"screen": k}] for k in KINDS])
        jobs.append([["picker", {"width": w}] for w in WIDTHS] + [["heart", {"width": w}] for w in HEARTS] + [["flash", {"screen": k, "tone": t}] for k in KINDS for t in TONES])
        diaries = []
        for i in range(len(jobs)):
            diaries.append(Screens(cls.tmp.name, f"d{i}"))
            cls.addClassCleanup(diaries[-1].stop)
        with ThreadPoolExecutor(len(jobs)) as pool:
            dark, light, reading, rest = pool.map(lambda d, j: d.run(j), diaries, jobs)
        cls.kinds = {**{f"{k} dark": r for k, r in zip(KINDS, dark)}, **{f"{k} light": r for k, r in zip(KINDS, light)}}
        cls.contrast = dict(zip(TONES, reading))
        cls.reduced, cls.first = reading[2:4]
        cls.signs = dict(zip(KINDS, reading[4:]))
        cls.picker = dict(zip(WIDTHS, rest))
        cls.heart = dict(zip(HEARTS, rest[3:]))
        cls.flash = dict(zip([f"{k} {t}" for k in KINDS for t in TONES], rest[6:]))

    def each(self):
        return [(name.split()[0], r) for name, r in self.kinds.items()]

    # ---- the letters
    def test_the_letters_do_not_move(self):
        for kind, r in self.each():
            self.assertEqual([r["shown"], r["letters"], r["errors"]], [kind, True, []])

    def test_the_light_is_behind_the_letters(self):
        for _, r in self.each():
            self.assertTrue(r["behind"])
            self.assertEqual(r["over"], "fl")          # over them only the unsteadiness, a hundredth or two

    def test_as_easy_to_read_as_the_soft_screen(self):
        for tone, all_ in self.contrast.items():
            for name, (kind, least, who) in all_.items():
                glow, screen = name.split()
                with self.subTest(f"{tone} {name}"):
                    self.assertEqual(kind, screen)
                    if screen == "soft":
                        continue
                    self.assertGreaterEqual(least, 4.5, who)
                    self.assertGreaterEqual(least, .95 * all_[f"{glow} soft"][1], who)

    def test_nothing_flashes(self):
        for name, (least, most) in self.flash.items():
            with self.subTest(name):
                self.assertGreater(most, least)
                self.assertLess(most - least, .03)

    def test_the_picture_is_steady_with_signs_by_its_date(self):
        # (its light once lay in today's frame, before the moon's drawing, and took the colour of the word Today)
        for kind, r in self.signs.items():
            with self.subTest(kind):
                self.assertTrue(r["moon"])
                self.assertEqual(r["inside"], r["all"])
                self.assertLess(r["light"], 8)

    # ---- when it moves
    def test_it_moves_on_its_own_beat(self):
        for _, r in self.each():
            self.assertTrue(r["moves"])
            self.assertEqual(r["held"], 0)             # none is left to the browser, which would draw at sixty a second for it

    def test_it_holds_still_while_he_writes(self):
        for kind, r in self.each():
            self.assertFalse(r["writing"])
            self.assertEqual(r["passes"], "" if kind == "retro" else "0")
            self.assertTrue(r["after"])
            self.assertEqual(r["kept"], [True, False])          # and in Kept

    def test_it_holds_still_in_another_window_and_under_settings(self):
        for kind, r in self.each():
            self.assertEqual(r["away"], [False, {"retro": 1, "shelter": 2, "monitor": 3}[kind]])
            self.assertTrue(r["again"])
            self.assertFalse(r["settings"])

    def test_drawn_again_it_goes_on(self):
        for _, r in self.each():
            self.assertEqual([r["wakes"], r["goesOn"]], [0, True])

    def test_nothing_is_left(self):
        for _, r in self.each():
            for when in ("offLeft", "hidden", "modern", "off"):
                self.assertEqual(r[when], NOTHING, when)
            self.assertGreater(r["back"], 0)
        self.assertEqual(self.reduced, {"left": NOTHING, "hidden": True})

    # ---- the picker
    def test_shelter_unless_chosen(self):
        self.assertEqual(self.first, [NOTHING, "shelter"])

    def test_picking_one_turns_motion_on_and_is_kept(self):
        words = {"Soft": "A flaw at times", "Retro": "Rows and a glow", "Shelter": "On since 1957", "Monitor": "Heart and sweep"}
        for width, r in self.picker.items():
            with self.subTest(width=width):
                before = r["before"]
                self.assertEqual([before["shown"], before["on"], before["chosen"], before["words"], before["inPicture"]], [True, "false", None, "Off unless you like it", 0])
                for name, p in r["picks"].items():
                    kind, seen = name.lower(), None if name == "Soft" else name.lower()
                    self.assertEqual([p["on"], p["chosen"], p["words"], p["disk"]], ["true", name, words[name], ["on", kind]])
                    self.assertEqual([p["page"], p["picture"], p["inPicture"] > 0], [seen, seen, bool(seen)])
                    self.assertEqual([p["wakes"], p["wakesLeft"]], [1 if seen else 0, 0])          # the picture opens from a line, once
                self.assertEqual([r["off"]["on"], r["off"]["page"], r["off"]["inPicture"], r["closed"]], ["false", None, 0, 0])

    def test_no_row_moves_and_it_fits(self):
        for width, r in self.picker.items():
            for name, p in {"before": r["before"], **r["picks"], "off": r["off"]}.items():
                with self.subTest(width=width, name=name):
                    self.assertEqual(p["rows"], r["before"]["rows"])
                    self.assertEqual(p["cut"], 0)
                    self.assertGreaterEqual(min(p["sizes"]), 14)
                    self.assertGreaterEqual(p["picker"][0], p["sw"][2])
                    self.assertLessEqual(p["picker"][2], p["pane"][2])
                    left, top, right, bottom = p["wordsBox"]
                    self.assertLessEqual(right, p["pane"][2])
                    self.assertTrue(left >= p["picker"][2] or bottom <= p["picker"][1])

    def test_only_in_terminal(self):
        for r in self.picker.values():
            self.assertEqual(r["others"], {s: [True, 0] for s in ("modern", "almanac", "upland", "loom")})

    def test_the_heart_is_clear_of_the_words(self):
        for width, (place, said) in self.heart.items():
            with self.subTest(width=width):
                self.assertEqual(said, "hidden")
                if width == 420:
                    self.assertIsNone(place)
                    continue
                self.assertGreater(min(place[:2]), 8)
                if width == 1300:
                    self.assertLess(abs(place[2]), 1)


if __name__ == "__main__":
    unittest.main()
