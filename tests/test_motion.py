"""Gentle motion (src/motion.js, Settings → Look) in the real page, headless: off unless chosen, and then nothing of it
runs; on, the style's scene and the gesture at the date from day to day, which leave nothing behind; the system's reduced
motion, a hidden window, another window in use and writing; fifty changes of style; the switch's row in every style.
tests/motion.mjs drives the page."""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ESBUILD = ROOT / "node_modules/esbuild/lib/main.js"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_writing import browser  # noqa: E402

# The app as it would be without motion at all: the same page, with a motion.js that does nothing
NO_MOTION = """export const MOTION_KEY = "diary.motion";
export function motion() { const no = () => {}; return { update: no, show: no, running: () => "", edited: no, crossed: no, jumped: no }; }
"""
WORDS = ["The house is quiet. The oven is doing most of the work.", "I put a candle in the window, as we used to.",
         "Snow, but only the kind that apologises and leaves.", "Finished the last thing on the list at four and closed the laptop like a book.",
         "Tea, the blue cup, the good chair."]


class Diary:
    """A diary of a few made-up days, the app built from src (or with motion taken out) and its server on a free port."""

    def __init__(self, tmp, name, without_motion=False):
        self.dir = Path(tmp) / name
        app, src = self.dir / "app", ROOT / "src"
        shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
        for f in ("server.py", "ai_engine.py", "catalog.json"):
            shutil.copy(ROOT / f, app)
        if without_motion:
            src = self.dir / "src"
            shutil.copytree(ROOT / "src", src)
            (src / "motion.js").write_text(NO_MOTION, encoding="utf-8")
        build = {"entryPoints": [str(src / "app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022",
                 "nodePaths": [str(ESBUILD.parents[2])]}          # (the packages beside esbuild, for a copy of src outside the checkout)
        subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});',
                       text=True, check=True, timeout=60)
        # today, yesterday in two entries, and four days before
        today = date.today()
        for back in (0, 1, 2, 3, 4, 6):
            d = today - timedelta(days=back)
            text = "\n\n".join(WORDS[(back + i) % len(WORDS)] for i in range(3))
            if back == 1:
                text += "\n\n@ 21:40\nOne more thought before bed: the days have been small lately, and I like the size of them."
            f = self.dir / "diary" / d.strftime("%Y") / f"{d.isoformat()}.md"
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(text + "\n", encoding="utf-8")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.home = self.dir / "home"
        env = {**os.environ, "DIARY_DIR": str(self.dir / "diary"), "TRAZO_HOME": str(self.home), "PORT": str(self.port), "HOST": "127.0.0.1",
               "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
        self.server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/", timeout=2).close()
                break
            except OSError:
                time.sleep(.1)

    def run(self, cases):
        done = subprocess.run(["node", str(ROOT / "tests/motion.mjs"), browser(), f"http://127.0.0.1:{self.port}"], input=json.dumps(cases),
                              capture_output=True, text=True, encoding="utf-8", timeout=320)        # (motion.mjs gives up before that)
        if done.returncode:
            raise AssertionError(done.stderr)
        return json.loads(done.stdout)

    def stop(self):
        self.server.kill()
        self.server.wait()


def needs_browser(cls):
    return unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")(cls)


STYLES = ["modern", "terminal", "almanac", "upland", "loom"]
LOOKS = [("terminal", "light"), ("terminal", "dark"), ("modern", "light"), ("modern", "dark"), ("loom", "light"), ("loom", "dark"),
         ("almanac", "light"), ("almanac", "dark"), ("upland", "light")]
GESTURE = {"terminal", "modern", "loom", "almanac"}          # (Upland has no gesture at the date)
HOLDS = {"terminal", "almanac", "upland", "loom"}                            # scenes with rest(on): held still while another window is in use (Terminal: its default kind of screen)


@needs_browser
class Motion(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        real, bare = Diary(cls.tmp.name, "real"), Diary(cls.tmp.name, "bare", without_motion=True)
        cls.addClassCleanup(real.stop)
        cls.addClassCleanup(bare.stop)
        # first a settings file from before motion: nothing of it is written, and the page is opened and walked through
        cls.walk = real.run([["walk", {"fresh": True}]])[0]
        cls.prefs_after_walk = json.loads((real.home / "prefs.json").read_text(encoding="utf-8"))
        cls.bare = bare.run([["walk", {"fresh": True}]])[0]
        got = real.run([["on", {"style": s, "tone": t}] for s, t in LOOKS])
        cls.on = {f"{s} {t}": got.pop(0) for s, t in LOOKS}
        cases = [["reduced"], ["toggle"], ["leaks"]]
        cases += [["rows", {"width": w}] for w in (420, 760, 1300)]
        cases += [["cross", {"style": s}] for s in sorted(GESTURE)]
        cases += [["cross", {"style": "terminal", "keys": "plain", "down": "<Down>"}], ["cross", {"style": "terminal", "keys": "emacs", "down": "<C-n>"}]]
        cases += [["said", {"style": s, "width": w}] for s in STYLES for w in (420, 760)]
        got = real.run(cases)
        cls.reduced, cls.toggle, cls.leaks = got.pop(0), got.pop(0), got.pop(0)
        cls.rows = {w: got.pop(0) for w in (420, 760, 1300)}
        cls.cross = {s: got.pop(0) for s in sorted(GESTURE)}
        cls.cross["plain"], cls.cross["emacs"] = got.pop(0), got.pop(0)
        cls.said = {(s, w): got.pop(0) for s in STYLES for w in (420, 760)}
        cls.released = real.run([["released"]])[0]
        cls.measured = dict(zip(("almanac", "upland"), real.run([["measured", {"style": s}] for s in ("almanac", "upland")])))
        cls.hidden = dict(zip(("almanac", "upland"), real.run([["measured", {"style": s, "tag": True}] for s in ("almanac", "upland")])))
        cls.scheme = dict(zip(("almanac", "terminal", "upland"), real.run([["scheme", {"style": s}] for s in ("almanac", "terminal", "upland")])))
        cls.topics = dict(zip((420, 520, 760, 1300), real.run([["topics", {"width": w}] for w in (420, 520, 760, 1300)])))

    # ---- off: nothing
    def test_off_unless_chosen(self):
        start, end = self.walk["start"], self.walk["end"]
        self.assertEqual([start["running"], start["motion"], end["motion"], end["mo"], end["highlights"]], ["", False, False, 0, 0])
        self.assertNotIn("diary.motion", self.prefs_after_walk)          # (opening the page writes nothing of it)

    def test_off_adds_nothing(self):
        # the same walk (jumps, j and k over day edges, { and }, a word typed and undone) with motion off and with no motion at
        # all: the same listeners listening, timers waiting, nodes and animations, and the same calls while the page is still
        for when in ("start", "end"):
            for what in ("listeners", "kinds", "timeouts", "intervals", "nodes", "animations", "mo", "highlights"):
                self.assertEqual(self.walk[when][what], self.bare[when][what], f"{when} {what}")
        self.assertEqual(self.walk["idle"], self.bare["idle"])
        self.assertEqual(self.walk["reach"], [])                          # no rule of motion.css reaches anything on the page

    # ---- on
    def test_on_runs_the_scene(self):
        for look, r in self.on.items():
            with self.subTest(look):
                style = look.split()[0]
                self.assertTrue(r["first"]["motion"])
                self.assertTrue(r["first"]["running"].startswith(style + ","))
                self.assertEqual(r["errors"], [])

    def test_a_jump_to_another_day_has_its_gesture_and_leaves_nothing(self):
        for look, r in self.on.items():
            with self.subTest(look):
                gesture = look.split()[0] in GESTURE
                self.assertEqual(r["jump"], [gesture, [0, 0]])         # [d: shown, then nothing left of it
                self.assertEqual(r["back"], [gesture, [0, 0]])         # ]d

    def test_a_hidden_window_stops_it(self):
        for look, r in self.on.items():
            with self.subTest(look):
                self.assertEqual([r["hidden"]["running"], r["hidden"]["motion"], r["hidden"]["mo"], r["hidden"]["highlights"]], ["", False, 0, 0])
                self.assertEqual(r["shown"]["running"], r["first"]["running"])

    def test_another_window_in_use_holds_it_still(self):
        # (a scene that keeps a picture to hold is held still and kept: test_motion_almanac.py, test_motion_upland.py, and
        # for Terminal's kinds of screen test_screens.py; the others are stopped, and start again with the focus)
        for look, r in self.on.items():
            with self.subTest(look):
                if look.split()[0] in HOLDS:
                    self.assertEqual(r["away"]["running"], r["first"]["running"])
                    if look.startswith("upland"):
                        self.assertGreater(r["away"]["mo"], 0)
                else:
                    self.assertEqual([r["away"]["running"], r["away"]["mo"], r["away"]["animations"]], ["", 0, 0])
                self.assertEqual(r["again"]["running"], r["first"]["running"])

    def test_writing_quiets_it(self):
        for look, r in self.on.items():
            with self.subTest(look):
                self.assertEqual([r["before"], r["typing"]], [False, True])

    def test_reduced_motion_wins(self):
        self.assertEqual([self.reduced["now"]["running"], self.reduced["now"]["motion"]], ["", False])
        self.assertEqual(self.reduced["sw"], ["false", True, "Off: your system asks for less motion"])

    def test_the_switch_is_kept(self):
        t = self.toggle
        self.assertEqual([t["first"][0]["running"], t["first"][1]], ["", "false"])
        self.assertTrue(t["turned"][0]["running"].startswith("terminal,"))
        self.assertEqual([t["turned"][1], t["disk"]], [["true", "on"], "on"])
        self.assertEqual([t["back"][0]["running"], t["back"][0]["motion"], t["back"][1], t["diskBack"]], ["", False, "off", "off"])

    def test_fifty_changes_leave_nothing(self):
        before, after = self.leaks["before"], self.leaks["after"]
        self.assertEqual(self.leaks["errors"], [])
        self.assertEqual(after["running"], before["running"])
        for what in ("listeners", "kinds", "intervals", "nodes", "mo", "highlights"):
            self.assertEqual(after[what], before[what], what)
        self.assertLessEqual(after["timeouts"], before["timeouts"])
        self.assertLessEqual(after["animations"], before["animations"])

    # ---- from day to day with j and k
    def test_j_into_another_day_has_the_gesture_and_within_a_day_none(self):
        for keys, r in self.cross.items():
            with self.subTest(keys):
                self.assertEqual(r["day"], [True, [0, 0]])
                self.assertEqual(r["same"], [False, [0, 0]])
                if r["hop"] is not None:
                    self.assertEqual(r["hop"], [True, [0, 0]])          # } as well
                self.assertEqual(r["errors"], [])

    # ---- Settings → Look
    def test_the_row_is_in_the_same_place_in_every_style(self):
        for width, styles in self.rows.items():
            with self.subTest(width=width):
                first = styles["modern"]
                for style, r in styles.items():
                    self.assertEqual([r["title"], r["sw"]], [first["title"], first["sw"]], style)
                    self.assertEqual(r["role"], "switch")
                    self.assertGreaterEqual(r["size"], 14)
                    self.assertGreaterEqual(r["title"][0], r["pane"][0])
                    self.assertLessEqual(max(r["sw"][2], r["why"][2]), r["pane"][2])
                    if r["sound"]:                                       # directly above the Sound row
                        self.assertGreater(r["sound"][1], r["title"][3])
                        self.assertLess(r["sound"][1] - r["title"][3], 60)
                        if width >= 760:                                 # (a window 900 high: the whole row is seen, clear of the foot)
                            self.assertLessEqual(r["sound"][3], r["seen"], style)

    def test_at_rest_only_what_is_near_the_window_is_measured(self):
        # (a reader gone back a year has hundreds of days on the page: those far from the window are not looked into)
        for style, r in self.measured.items():
            with self.subTest(style):
                self.assertEqual(r["errors"], [])
                self.assertGreater(r["farOff"], 10)                   # (there are days far from the window)
                self.assertGreater(r["near"], 0)                      # (and the words near it are measured)
                self.assertEqual(r["far"], 0)

    def test_at_rest_the_days_not_shown_are_not_measured(self):
        # (a tag page stands in place of the days, which are not shown: the scene does not look into them at all)
        for style, r in self.hidden.items():
            with self.subTest(style):
                self.assertEqual(r["errors"], [])
                self.assertEqual([r["near"], r["far"]], [0, 0])

    def test_a_card_taken_away_takes_its_glow_with_it(self):
        # (the Terminal's scene kept the layers of its glow, and with them the card's editor, until it stopped)
        r = self.released
        self.assertEqual([r["made"], r["glowed"], r["gone"], r["errors"]], [3, 3, 3, []])
        self.assertEqual(r["kept"], 0)

    def test_auto_light_or_dark_draws_the_scene_again_in_the_new_tone(self):
        for style, r in self.scheme.items():
            with self.subTest(style):
                self.assertEqual(r["errors"], [])
                for tone in ("light", "dark"):
                    when = "back" if tone == "light" else "dark"
                    self.assertEqual(r[when][0], tone)
                    self.assertTrue(r[when][1].startswith(f"{style},{tone},"), r[when])

    def test_the_topics_fit_with_no_bar_and_clear_of_the_close_chip(self):
        for width, panes in self.topics.items():
            for pane, r in panes.items():
                with self.subTest(width=width, pane=pane):
                    self.assertEqual([r["over"], r["bar"]], [0, 0])
                    self.assertEqual(r["names"], ["Look", "Sound", "AaText", "Keys", "The quiet AI"])          # (the glyphs are not read out)
                    self.assertEqual(r["chosen"], f"tab-{pane}")
                    for tab in r["tabs"]:
                        self.assertGreaterEqual(tab[0], r["sheet"][0])
                        self.assertLessEqual(tab[2], r["sheet"][2])
                        clear = tab[2] <= r["close"][0] or tab[0] >= r["close"][2] or tab[3] <= r["close"][1] or tab[1] >= r["close"][3]
                        self.assertTrue(clear, (tab, r["close"]))
                    # (no tab moves as another opens; where their names show, the open one's is a little bolder: 1px)
                    for tab, first in zip(r["tabs"], panes["look"]["tabs"]):
                        for a, b in zip(tab, first):
                            self.assertLessEqual(abs(a - b), 0 if width <= 600 else 1)
                    # (Text: the sample of your words is as wide as the font tiles and the rows under it, as Look's picture is)
                    if pane == "text":
                        self.assertEqual([s[0] for s in r["sides"]], ["sample", "fonts", "sliders", "writing"])
                        self.assertEqual({tuple(s[1:]) for s in r["sides"]}, {tuple(r["sides"][1][1:])}, r["sides"])

    def test_while_writing_is_in_text_with_what_was_saved(self):
        for width, panes in self.topics.items():
            with self.subTest(width=width):
                self.assertEqual(panes["text"]["writing"], {"seen": ["35", "35% down", "Instant"], "cut": 0,
                    "resets": [False, True, False], "after": ["50", "Smooth", True], "saved": 50})

    def test_off_is_said_only_while_it_is_off(self):
        # on, nothing beside the switch says "off" (the Terminal names its kind of screen there), and nothing moves
        for (style, width), r in self.said.items():
            with self.subTest(style=style, width=width):
                for when in ("off", "back"):
                    self.assertEqual([r[when]["seen"], r[when]["told"]], ["Off unless you like it"] * 2, when)
                if style == "terminal":
                    self.assertEqual([r["on"]["seen"], r["on"]["told"]], ["On since 1957"] * 2)
                elif style == "loom":
                    self.assertEqual([r["on"]["seen"], r["on"]["told"]], ["The sun through a window"] * 2)
                    self.assertEqual([r["on"]["row"], r["on"]["next"]], [r["off"]["row"], r["off"]["next"]])
                else:
                    self.assertEqual([r["on"]["seen"], r["on"]["told"]], ["", ""])
                    self.assertEqual([r["on"]["row"], r["on"]["next"]], [r["off"]["row"], r["off"]["next"]])
                self.assertEqual([r["back"]["row"], r["back"]["next"]], [r["off"]["row"], r["off"]["next"]])


if __name__ == "__main__":
    unittest.main()
