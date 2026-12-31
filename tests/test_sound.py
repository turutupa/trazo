"""The sounds of typing: the recordings are there, credited, small and served; nothing loads while sound is off; a key
sounds as it goes down and as it comes up, and never the same twice in a row (tests/sound.mjs runs src/sound.js)."""
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
SOUNDS = ROOT / "static/sounds"


def samples(flac: Path) -> tuple[int, int]:
    """(samples a second, samples in all) as the file's own header says"""
    b = flac.read_bytes()[:42]
    assert b[:4] == b"fLaC"
    n = int.from_bytes(b[18:26], "big")
    return n >> 44, n & (1 << 36) - 1


@unittest.skipUnless(shutil.which("node"), "needs node")
class Sound(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        done = subprocess.run(["node", str(ROOT / "tests/sound.mjs")], capture_output=True, text=True, encoding="utf-8", timeout=60)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.r = json.loads(done.stdout)

    def test_the_recordings_are_there_small_and_credited(self):
        credits = (SOUNDS / "CREDITS.md").read_text(encoding="utf-8")
        self.assertEqual({f"/sounds/{p.name}" for p in SOUNDS.glob("*.flac") if not p.name.startswith("rain-")}, set(self.r["files"].values()))
        for name, url in self.r["files"].items():
            file = SOUNDS / url.rsplit("/", 1)[1]
            self.assertLess(file.stat().st_size, 400_000, file.name)
            rows = [line for line in credits.splitlines() if line.startswith(f"| `{file.name}`")]
            self.assertTrue(rows, f"{file.name} is not in CREDITS.md")
            for row in rows:
                self.assertRegex(row, r"https://\S+.*\[CC(0| BY) \d\.0\]")
            rate, total = samples(file)
            self.assertEqual(rate, 48000 if name in self.r["takes"] else 12000, file.name)   # the dark fan needs no more
            for takes in self.r["takes"].get(name, {}).values():
                for start, long in takes:
                    self.assertGreater(long, 48 * 40)
                    self.assertLessEqual(start + long, total, file.name)

    def test_the_server_names_them_as_sound(self):
        import server
        self.assertEqual(server.TYPES[".flac"], "audio/flac")

    def test_every_keyboard_goes_down_and_comes_up(self):
        for kit in self.r["kits"]:
            takes = self.r["takes"][kit]
            self.assertGreaterEqual(len(takes["key"]), 16, kit)
            self.assertGreaterEqual(len(takes["key.up"]), 8, kit)
            for big in ("space", "enter", "back"):
                self.assertGreaterEqual(len(takes[big]), 2, f"{kit}: {big}")

    def test_a_keyboard_that_is_gone_still_loads(self):
        self.assertEqual(self.r["old"], ["hush", "pen", "thock", "clack"])
        self.assertEqual(self.r["own"], "wood")                        # (a style where nothing was chosen has its own)

    def test_nothing_loads_or_sounds_while_it_is_off(self):
        self.assertEqual(self.r["off"], [0, 0])
        self.assertEqual(sorted(self.r["asked"]), ["/sounds/clack.flac", "/sounds/set.flac"])      # only the chosen one, once

    def test_down_and_up(self):
        r = self.r
        self.assertEqual((r["press"], r["lift"], r["twice"]), (["key"], ["key.up"], 0))
        self.assertEqual((r["held"], r["blur"]), (0, 0))                # a held key's repeats; a key let go of elsewhere
        self.assertEqual((r["together"], r["apart"]), (3, ["key.up"] * 3))
        self.assertEqual(r["alone"], ["space", "space.up"])
        self.assertEqual(r["turn"], ["turn"])

    def test_the_pen(self):
        # a stroke, nothing for a space, the end of a line, a leaf; nothing when the key comes up, and no recording asked for
        self.assertEqual(self.r["pen"], [0, ["drawn"] * 3])

    def test_the_leaf_and_the_fan_go_by_themselves(self):
        self.assertEqual(self.r["mixed"], ["/sounds/wood.flac"] * 2 + ["drawn"])         # down, up, and a leaf is turned
        self.assertEqual(self.r["fan"], [["/sounds/fan.flac"], ["/sounds/fan.flac"]])    # no key is heard, nor loaded

    def test_no_take_comes_back_soon(self):
        for kit, near in self.r["near"].items():
            self.assertGreaterEqual(near, 8, kit)

    def test_hear_it_types_a_phrase(self):
        list_ = self.r["phrase"]
        self.assertEqual(list_[-1][1], "enter")
        self.assertTrue(all(a[0] < b[0] for a, b in zip(list_, list_[1:])))
        self.assertLess(list_[-1][0], 5000)
        self.assertTrue(all(re.fullmatch(r"Key[A-Z]|Space|Comma|Enter", k[3]) for k in list_))


KEYS = {"vim": ("k", "j"), "plain": ("<Up>", "<Down>"), "emacs": ("<C-p>", "<C-n>")}


@unittest.skipUnless(shutil.which("node"), "needs node")
class TurnSound(unittest.TestCase):
    """j and k (the arrows, Ctrl+P and Ctrl+N) over a card's edge into another day turn the page as { and } do, once;
    into the next entry of the same day it is only the key that is heard, down and up. With gentle motion on or off alike. (In the real page: tests/motion.mjs.)"""

    @classmethod
    def setUpClass(cls):
        import tempfile
        from test_motion import ESBUILD, Diary, browser
        if not (ESBUILD.exists() and browser()):
            raise unittest.SkipTest("needs npm's packages and a browser")
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        diary = Diary(cls.tmp.name, "turn")
        cls.addClassCleanup(diary.stop)
        cases = [["sound", {"keys": k, "up": up, "down": down, "motion": m}] for m in (False, True) for k, (up, down) in KEYS.items()]
        got = diary.run(cases)
        cls.heard = {(m, k): got.pop(0) for m in (False, True) for k in KEYS}

    def test_once_into_another_day_and_never_within_one(self):
        for (motion, keys), heard in self.heard.items():
            with self.subTest(keys=keys, motion=motion):
                # [up into yesterday, up into yesterday's first entry, down into today, down into yesterday's last entry]
                self.assertEqual(heard, [1, 2, 1, 2])



# every sound that is started from here on is counted
COUNT = """(() => { window.heard = 0; for (const c of [AudioBufferSourceNode, AudioScheduledSourceNode]) { const f = c.prototype.start;
  if (Object.hasOwn(c.prototype, "start")) c.prototype.start = function (...a) { window.heard++; return f.apply(this, a); }; } return true; })()"""


class Deleting(unittest.TestCase):
    """In the real page (tests/timeline.mjs drives it): what deletes a whole word or line is heard as Backspace is, in vim's
    insert mode and with the usual keys; the same keys in vim's normal mode are not, nor is any other shortcut."""
    @classmethod
    def setUpClass(cls):
        from test_motion import Diary
        from test_writing import ESBUILD, browser
        if not (shutil.which("node") and ESBUILD.exists() and browser()):
            raise unittest.SkipTest("needs node, npm's packages and a browser")
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        diary = Diary(cls.tmp.name, "deleting")
        cls.addClassCleanup(diary.stop)

        def run(keys, style, begin, cases):
            steps = [{"js": COUNT}, {"js": "put(shownDays().at(-1), true)"}, *([{"keys": begin}] if begin else []), {"keys": "one two three four five", "after": 1500}]
            for name, before, press in cases:
                steps += [*([{"keys": before, "after": 300}] if before else []), {"js": "textOf(shownDays().at(-1)).length", "name": f"{name} was"}, {"js": "window.heard = 0"},
                          {"keys": press, "after": 200}, {"js": "[window.heard, textOf(shownDays().at(-1)).length]", "name": name}]
            return {"address": f"http://127.0.0.1:{diary.port}", "keys": keys, "width": 980, "height": 712, "steps": steps,
                    "prefs": {"diary.style": style, f"diary.{style}": json.dumps({"on": True})}}
        runs = [run("vim", "terminal", "A", [("back", "", "<BS>"), ("word", "", "<C-w>"), ("line", "", "<C-u>"), ("normal", "a b<Esc>", "<C-w>")]),
                run("plain", "terminal", "", [("back", "", "<BS>"), ("word", "", "<C-BS>"), ("bold", "", "<C-b>")]),
                run("vim", "almanac", "A", [("back", "", "<BS>"), ("word", "", "<C-w>")])]
        done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps(runs), capture_output=True, text=True,
                              encoding="utf-8", timeout=200)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.saw = json.loads(done.stdout)

    def test_deleting_a_word_or_a_line_is_heard_as_backspace_is(self):
        for saw, names in zip(self.saw, (("back", "word", "line"), ("back", "word"), ("back", "word"))):
            for name in names:
                heard, length = saw[name]
                self.assertLess(length, saw[f"{name} was"], name)
                self.assertGreater(heard, 0, name)

    def test_nothing_else_with_ctrl_is(self):
        self.assertEqual(self.saw[0]["normal"], [0, self.saw[0]["normal was"]])
        self.assertEqual(self.saw[1]["bold"][0], 0)


class Moving(unittest.TestCase):
    """The keys that only move, in the real page: heard in Terminal, down and up, at half the loudness of writing; a held
    key once; not in Almanac, and not for a key that is no movement."""
    @classmethod
    def setUpClass(cls):
        from test_motion import Diary
        from test_writing import ESBUILD, browser
        if not (shutil.which("node") and ESBUILD.exists() and browser()):
            raise unittest.SkipTest("needs node, npm's packages and a browser")
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        diary = Diary(cls.tmp.name, "moving")
        cls.addClassCleanup(diary.stop)
        # the loudness each sound starts with, kept beside the count
        gains = """(() => { window.loud = []; const f = AudioParam.prototype, d = Object.getOwnPropertyDescriptor(f, "value"), g = AudioContext.prototype.createBufferSource;
          AudioContext.prototype.createBufferSource = function () { const s = g.call(this), c = s.connect; s.connect = function (to) { if (to.gain) setTimeout(() => window.loud.push(d.get.call(to.gain))); return c.apply(this, arguments); }; return s; }; return true; })()"""
        key = lambda k, code, repeat="false", kind="keydown": f"document.activeElement.dispatchEvent(new KeyboardEvent('{kind}', {{key: '{k}', code: '{code}', repeat: {repeat}, bubbles: true, cancelable: true}}))"

        def run(keys, style, begin, cases):
            steps = [{"js": COUNT}, {"js": gains}, {"js": "put(shownDays().at(-1), true)"}, {"keys": begin, "after": 1500}]
            for name, press in cases:
                steps += [{"js": "(window.heard = 0, window.loud = [], true)"}, {**press, "after": 300}, {"wait": 300}, {"js": "[window.heard, Math.max(0, ...window.loud)]", "name": name}]
            return {"address": f"http://127.0.0.1:{diary.port}", "keys": keys, "width": 980, "height": 712, "steps": steps,
                    "prefs": {"diary.style": style, f"diary.{style}": json.dumps({"on": True})}}
        held = {"js": f"({key('h', 'KeyH')}, {', '.join([key('h', 'KeyH', 'true')] * 5)}, new Promise((r) => setTimeout(() => r({key('h', 'KeyH', kind='keyup')}), 100)))"}
        shift = {"js": f"({key('Shift', 'ShiftLeft')}, {key('Shift', 'ShiftLeft', kind='keyup')})"}
        vim = [("write", {"keys": "x"}), ("esc", {"keys": "<Esc>"}), *((k, {"keys": k}) for k in "hljkwb0"), ("delete", {"keys": "x"}), ("held", held), ("shift", shift)]
        runs = [run("vim", "terminal", "Aone two three<CR>four five six", vim), run("plain", "terminal", "one two", [("up", {"keys": "<Up>"}), ("write", {"keys": "x"})]),
                run("vim", "almanac", "Aone two three", [("esc", {"keys": "<Esc>"}), ("h", {"keys": "h"})])]
        done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps(runs), capture_output=True, text=True, encoding="utf-8", timeout=120)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.vim, cls.plain, cls.almanac = json.loads(done.stdout)

    def test_every_key_in_the_text_once_down_and_up(self):
        for name in ["write", "esc", *"hljkwb0", "delete"]:
            with self.subTest(name):
                self.assertEqual(self.vim[name][0], 2)
        self.assertEqual((self.plain["up"][0], self.plain["write"][0]), (2, 2))

    def test_moving_is_softer_than_writing(self):
        for name in ["esc", *"hljkwb0", "delete"]:
            self.assertLess(self.vim[name][1], self.vim["write"][1] * .75, name)
            self.assertGreater(self.vim[name][1], 0, name)

    def test_a_held_key_is_heard_once_and_shift_never(self):
        self.assertEqual(self.vim["held"][0], 2)
        self.assertEqual(self.vim["shift"][0], 0)

    def test_the_pen_is_silent_when_nothing_is_written(self):
        self.assertEqual((self.almanac["esc"][0], self.almanac["h"][0]), (0, 0))


STYLES = ("modern", "terminal", "almanac", "upland", "loom")
OWN = {"modern": "Flat", "terminal": "Spring", "almanac": "Pen", "upland": "Wood", "loom": "Felt"}


class EveryStyle(unittest.TestCase):
    """Typing in the real page: one switch for all the styles, each with a sound of its own to begin with and what is chosen
    in it kept; and Settings → Sound, whose controls stand in the same places whatever the style, and never run out of it."""
    @classmethod
    def setUpClass(cls):
        from test_motion import Diary
        from test_writing import ESBUILD, browser
        if not (shutil.which("node") and ESBUILD.exists() and browser()):
            raise unittest.SkipTest("needs node, npm's packages and a browser")
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        diary = Diary(cls.tmp.name, "every")
        cls.addClassCleanup(diary.stop)
        at = """(() => { const at = (s) => { const n = document.querySelector(s), b = n.getBoundingClientRect(); return b.height && getComputedStyle(n).visibility === "visible" ? [b.left, b.top, b.right, b.bottom].map(Math.round) : null; }, pane = document.querySelector("#pane-sound");
          return { typing: ["#sound-on", "#volume", "#hear", "#kit", "#kit-why", "#room-title", "#room-name", "#room-why"].map(at), room: ["#room-on", "#room-volume"].map(at), name: document.querySelector("#room-name").textContent, on: document.querySelector("#sound-on").ariaChecked,
            kit: document.querySelector('#kit [aria-checked="true"] b').textContent, wide: pane.scrollWidth - pane.clientWidth, cut: [...document.querySelectorAll("#kit button, #kit b, #kit .d, #pane-sound .note")].filter((n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== "inline").length, kept: JSON.parse(localStorage.getItem("diary.typing") || "null") }; })()"""
        # (the fan and the rain too are sounds that start: they are off here)
        open_ = [{"js": "(document.querySelector('#open-settings').click(), true)"}, {"wait": 400}, {"js": "(document.querySelector('#tab-sound').click(), true)"}, {"wait": 500}]

        def run(style, prefs, steps, width=980):
            return {"address": f"http://127.0.0.1:{diary.port}", "keys": "plain", "width": width, "height": 760, "prefs": {"diary.style": style, **prefs}, "steps": steps}
        on = {"diary.typing": json.dumps({"on": True, "vol": .5})}
        typed = [{"js": COUNT}, {"js": "put(shownDays().at(-1), true)"}, {"keys": "one", "after": 1500}, {"js": "(window.heard = 0, true)"}, {"keys": "x", "after": 400}, {"js": "window.heard", "name": "key"}]
        pick = [*open_, {"js": at, "name": "was"}, {"js": "([...document.querySelectorAll('#kit button')].find((b) => b.textContent.startsWith('Thock')).click(), true)"}, {"wait": 300}, {"js": at, "name": "picked"}]
        runs = [run(s, on, typed) for s in STYLES] + [run(s, {"diary.typing": ""}, pick) for s in STYLES] + [run(s, on, [*open_, {"js": at, "name": "was"}], 700) for s in STYLES]
        # who had the Almanac's sound on, or the Terminal's with its fan, has typing on; and a fan that waited for the keys stays off
        old = {"diary.typing": "", "diary.terminal": json.dumps({"on": True, "vol": .8, "kit": "blip", "room": True})}
        runs += [run("terminal", old, [*open_, {"js": at, "name": "was"}, {"js": "document.querySelector('#room-on').ariaChecked", "name": "fan"}]), run("loom", {"diary.typing": "", "diary.terminal": "", "diary.almanac": json.dumps({"on": True, "vol": .3})}, [*open_, {"js": at, "name": "was"}, {"js": "document.querySelector('#volume').value", "name": "vol"}]),
                 run("terminal", {"diary.typing": "", "diary.almanac": "", "diary.terminal": json.dumps({"on": False, "room": True})}, [*open_, {"js": at, "name": "was"}, {"js": "document.querySelector('#room-on').ariaChecked", "name": "fan"}])]
        done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps(runs), capture_output=True, text=True, encoding="utf-8", timeout=300)
        if done.returncode:
            raise AssertionError(done.stderr)
        got = json.loads(done.stdout)
        cls.typed, cls.pane, cls.low, cls.old = dict(zip(STYLES, got)), dict(zip(STYLES, got[5:])), dict(zip(STYLES, got[10:])), got[15:]

    def test_typing_is_heard_in_every_style(self):
        for style, saw in self.typed.items():
            self.assertEqual(saw["key"], 1 if style == "almanac" else 2, style)       # (a key goes down and comes up; a pen only writes)

    def test_each_begins_with_its_own_and_keeps_what_is_chosen(self):
        for style, saw in self.pane.items():
            with self.subTest(style=style):
                self.assertEqual([saw["was"]["on"], saw["was"]["kit"]], ["false", OWN[style]])
                self.assertEqual([saw["picked"]["on"], saw["picked"]["kit"], saw["picked"]["kept"]["kits"][style]], ["true", "Thock", "thock"])

    def test_everything_stands_where_it_stood(self):
        for runs in (self.pane, self.low):
            first = runs["modern"]["was"]
            for style, saw in runs.items():
                with self.subTest(style=style):
                    for now in (saw["was"], saw.get("picked", saw["was"])):
                        self.assertEqual([b[:2] for b in now["typing"]], [b[:2] for b in first["typing"]])
                        self.assertEqual([now["wide"], now["cut"]], [0, 0])
                    self.assertEqual([saw["was"]["name"], bool(saw["was"]["room"][0])], {"terminal": ["Fan", True], "loom": ["Rain", True]}.get(style, ["None", False]))

    def test_what_was_chosen_before_is_kept(self):
        terminal, almanac, waiting = self.old
        self.assertEqual([terminal["was"]["on"], terminal["was"]["kit"], terminal["fan"]], ["true", "Hush", "true"])
        self.assertEqual([almanac["was"]["on"], almanac["was"]["kit"], almanac["vol"]], ["true", "Felt", "30"])
        self.assertEqual([waiting["was"]["on"], waiting["fan"]], ["false", "false"])


if __name__ == "__main__":
    unittest.main()
