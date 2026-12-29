"""Words and Size by the date (Settings → Look → By the date): the number of words written on a day, and in the Terminal
the size of its text. That it is the app's own count, that a day with nothing written shows nothing, that it never ticks
while its day is written in, and that nothing moves when it changes."""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

from test_look import ROOT, read
from test_writing import ESBUILD, browser


def node(script):
    """What the script prints, with src/written.js at hand as W."""
    with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
        f.write(f"const W = await import({json.dumps((ROOT / 'src/written.js').as_uri())}); console.log(JSON.stringify({script}));")
        f.flush()
        out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
    if out.returncode:
        raise AssertionError(out.stderr)
    return json.loads(out.stdout)


@unittest.skipUnless(shutil.which("node"), "needs node")
class HowItIsSaid(unittest.TestCase):
    def test_a_size_is_said_as_a_directory_listing_says_it(self):
        # (as ls -lh: rounded up, one decimal under ten)
        sizes = {1: "1", 842: "842", 1023: "1023", 1024: "1.0K", 1025: "1.1K", 1200: "1.2K", 10137: "9.9K", 10138: "10K", 14000: "14K",
                 1023 * 1024: "1023K", 1023 * 1024 + 1: "1.0M", 5 * 1024 * 1024: "5.0M"}
        self.assertEqual(node(f"{json.dumps(list(sizes))}.map(W.sizeSaid)"), list(sizes.values()))

    def test_words_have_their_unit(self):
        self.assertEqual(node("[1, 2, 142, 1234].map(W.wordsSaid)"), ["1 word", "2 words", "142 words", "1234 words"])

    def test_there_is_one_way_of_counting(self):
        app = read("src/app.js")
        self.assertEqual(app.count('.map(shownText).join("\\n").match('), 1)
        self.assertRegex(app, r"wordsToday = .*wordsSaid\(wordsOf\(cards\.get\(today\)\)\)")
        self.assertRegex(app, r"writtenHost\(\{.*words: wordsOf")


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class InThePage(unittest.TestCase):
    """The real page, headless (tests/words.mjs), with made-up days, more than the page loads at first."""
    MARKED = ("# A heading\n\nSome **bold** and *slanted* words, don't count the marks.\n\n- [x] bread\n- milk\n\n---\n\n@ 21:40\nA second entry, école.\n")
    LONG = "word " * 1500 + "end\n"
    DAYS = {"2024-03-01": MARKED, "2024-03-02": "Early.\n", **{f"2024-04-{n:02}": "Two words\n" for n in range(1, 10)},
            "2024-05-01": MARKED, "2024-05-02": LONG, "2024-05-03": "One\n", "2024-05-04": "---\n"}
    # a heading (2), a line (9), two list items (2), the second entry (4: without its time)
    MARKED_WORDS = "17 words"

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        app, diary = Path(cls.tmp.name) / "app", Path(cls.tmp.name) / "diary"
        shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
        for name in ("server.py", "ai_engine.py", "catalog.json"):
            shutil.copy(ROOT / name, app)
        (diary / "2024").mkdir(parents=True)
        for day, text in cls.DAYS.items():
            (diary / "2024" / f"{day}.md").write_bytes(text.encode())
        (diary / "kept.md").write_text("# Books\n\n- one that is on no day\n", encoding="utf-8")
        build = {"entryPoints": [str(ROOT / "src/app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022"}
        subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});',
                       text=True, check=True, timeout=60)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = {**os.environ, "DIARY_DIR": str(diary), "CANDLEWICK_HOME": f"{cls.tmp.name}/home", "PORT": str(port), "HOST": "127.0.0.1",
               "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
        server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.addClassCleanup(lambda: (server.kill(), server.wait()))
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).close()
                break
            except OSError:
                time.sleep(.1)
        done = subprocess.run(["node", str(ROOT / "tests/words.mjs"), browser(), f"http://127.0.0.1:{port}"],
                              capture_output=True, text=True, encoding="utf-8", timeout=220)        # (words.mjs gives up before that, and takes its browser along)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.got = json.loads(done.stdout)

    def test_the_words_of_a_day_all_its_entries_together(self):
        for style in ("terminal", "modern", "almanac", "upland", "loom"):
            days = self.got[f"{style} words"]["days"]
            self.assertEqual(days["2024-05-01"], self.MARKED_WORDS, style)
            self.assertEqual(days["2024-05-02"], "1501 words", style)
            self.assertEqual(days["2024-05-03"], "1 word", style)

    def test_the_size_of_a_day_s_text(self):
        days = self.got["terminal size"]["days"]
        self.assertEqual(days["2024-05-02"], "7.4K")              # 7504 bytes
        self.assertEqual(days["2024-05-01"], str(len(self.MARKED.encode())))
        self.assertEqual(days["2024-05-03"], "4")

    def test_a_day_with_nothing_written_shows_nothing(self):
        for name, got in self.got.items():
            if name.endswith((" words", " size")):
                self.assertEqual(got["today"]["says"], "", name)
        for choice in ("words", "size"):          # (and the Terminal's frame is whole there)
            self.assertEqual(self.got[f"terminal {choice}"]["today"]["edge"], 0, choice)
        self.assertEqual(self.got["terminal words"]["days"]["2024-05-04"], "")          # (a line of dashes has no word)
        self.assertRegex(self.got["terminal words"]["today"]["foot"], "^0 words today")

    def test_days_loaded_later_have_it_from_the_first_moment(self):
        for choice, says in (("words", self.MARKED_WORDS), ("size", str(len(self.MARKED.encode())))):
            got = self.got[f"terminal {choice}"]
            self.assertNotIn("2024-03-01", got["days"])
            self.assertEqual(got["came"]["2024-03-01"], says)
            # nothing was asked for but the pages of days, the same as for the day of the year
            self.assertEqual(set(got["asked"]), {"/api/days"})
            self.assertEqual(got["asked"], self.got["terminal count"]["asked"])

    def test_it_never_ticks_while_he_writes_and_changes_when_he_stops(self):
        for name, w in self.got["writing"].items():
            size = name.endswith("size")
            self.assertEqual(w["during"], [""], name)
            self.assertEqual(w["redrawn"]["says"], "", name)
            self.assertRegex(w["redrawn"]["foot"], "^3 words today", name)
            self.assertEqual(w["left"]["says"], "17" if size else "3 words", name)
            self.assertEqual(w["again"], ["17" if size else "3 words"], name)
            self.assertEqual(w["away"]["says"], "22" if size else "4 words", name)
            self.assertRegex(w["away"]["foot"], "^(4 words today|saving)", name)
            self.assertEqual(w["none"]["says"], "", name)

    def test_nothing_moves_when_it_changes(self):
        for name, w in self.got["writing"].items():
            self.assertEqual(w["left"]["at"], w["redrawn"]["at"], name)
            self.assertEqual(w["away"]["at"], w["before"]["at"], name)

    def test_a_pause_of_a_few_seconds_is_a_stop(self):
        p = self.got["pause"]
        self.assertEqual((p["during"], p["early"], p["more"], p["still"]["says"]), ([""], "", [""], ""))
        self.assertEqual(p["after"]["says"], "3 words")
        self.assertEqual(p["after"]["at"], p["still"]["at"])

    def test_it_is_the_footer_s_number_with_a_further_entry_too(self):
        p = self.got["pause"]
        self.assertEqual((p["entries"], p["both"]["says"]), (2, "4 words"))
        self.assertEqual(p["opened"]["says"], "4 words")
        self.assertEqual(re.match(r"\d+ words", p["opened"]["foot"])[0], p["opened"]["says"])

    def test_in_settings_the_count_of_before_is_day_and_picking_moves_nothing(self):
        s = self.got["settings"]
        self.assertEqual(s["on"], "Day")
        self.assertEqual({k: v["why"] for k, v in s["picked"].items()}, {"": "Nothing beside the date", "Moon": "As it stood that day", "Day": "The day of the year",
                         "Words": "Written that day", "Size": "As a file on disk"})
        rows = [v["rows"] for v in s["picked"].values()]
        self.assertGreater(len(rows[0]), 4)
        self.assertEqual(rows, [rows[0]] * 5)
        self.assertEqual((s["picked"]["Words"]["picture"], s["picked"]["Size"]["picture"]), ("11 words", "50"))


if __name__ == "__main__":
    unittest.main()
