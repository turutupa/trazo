"""By the date (Settings → Look): what stands beside a day's date, a choice of its own in every style. The choices and
their names, what is kept and what a missing or broken value gives, the moon, the sun and the count of known days, and
in the real page: every heading in every style with every choice, the days loaded later, a choice made in Settings, and
the row in Settings."""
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
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from test_look import ROOT, read
from test_writing import ESBUILD, browser

SIGNS = {"almanac": ["moon", "sun", "count", "words"], "upland": ["birds", "moon", "count", "words"], "loom": ["rings", "moon", "count", "words"],
         "terminal": ["moon", "count", "words", "size"], "modern": ["moon", "count", "words"]}
# each by itself, and nothing; and with them two together, and all of them
CHOICES = {s: [*names, "none"] for s, names in SIGNS.items()}
TOGETHER = {s: [f"{names[0]} words", " ".join(names)] for s, names in SIGNS.items()}
NAMES = {"moon": "Moon", "sun": "Sun", "count": "Day", "words": "Words", "size": "Size", "birds": "Birds", "rings": "Rings"}
# what each style shows until something else is chosen: what it always showed
FIRST = {"almanac": "moon", "upland": "birds", "loom": "rings", "terminal": "none", "modern": "none"}
FIRST_LIST = {s: [] if v == "none" else [v] for s, v in FIRST.items()}
WHY = {"moon": "As it stood that day", "sun": "How high it stood at noon", "count": "The day of the year", "birds": "One more each day written",
       "words": "Written that day", "size": "As a file on disk", "rings": "The dyed ones count the day", "none": "Nothing beside the date"}
# the style's own rows, the last of which stands just before "By the date" in Settings
OWN = {"terminal": "Glow", "almanac": "The edge", "upland": "The view", "loom": "Dye", "modern": "Detail"}


def node(script, stored=None, style="modern"):
    """What the script prints, with src/bydate.js at hand as B (and src/almanac.js as A), on a made-up page in this style
    with this stored as "diary.bydate"."""
    with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
        f.write(f"""const store = {json.dumps({} if stored is None else {"diary.bydate": stored})};
          globalThis.document = {{ documentElement: {{ dataset: {{ style: {json.dumps(style)} }}, style: {{}} }}, querySelectorAll: () => [] }};
          globalThis.localStorage = {{ getItem: (k) => store[k] ?? null, setItem: (k, v) => {{ store[k] = String(v); }} }};
          globalThis.addEventListener = () => {{}}; globalThis.devicePixelRatio = 1;
          globalThis.matchMedia = () => ({{ matches: false, addEventListener() {{}} }}); globalThis.ResizeObserver = class {{}}; globalThis.MutationObserver = class {{}};
          const B = await import({json.dumps((ROOT / "src/bydate.js").as_uri())}), A = await import({json.dumps((ROOT / "src/almanac.js").as_uri())});
          console.log(JSON.stringify({script}));""")
        f.flush()
        out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
    if out.returncode:
        raise AssertionError(out.stderr)
    return json.loads(out.stdout)


@unittest.skipUnless(shutil.which("node"), "needs node")
class ByTheDate(unittest.TestCase):
    def test_the_choices_of_every_style_and_their_names(self):
        self.assertEqual(node("Object.fromEntries(Object.entries(B.SIGNS).map(([s, l]) => [s, l.map(([v]) => v)]))"), SIGNS)
        for style, pairs in node("B.SIGNS").items():
            self.assertEqual(pairs, [[v, NAMES[v]] for v in SIGNS[style]], style)
        self.assertEqual(node("B.WHY"), WHY)

    def test_what_is_missing_broken_or_unknown_is_the_style_s_first(self):
        for stored in (None, "", "{", "null", "[]", '"moon"', "7", '{"terminal": "sun", "almanac": "birds", "upland": 3, "loom": null, "modern": "Moon", "other": "moon"}'):
            self.assertEqual(node("B.loadByDate()", stored), FIRST_LIST, stored)
        for style, first in FIRST_LIST.items():
            self.assertEqual(node("B.byDate()", None, style), first, style)

    def test_each_style_keeps_its_own(self):
        stored = '{"terminal": "count", "upland": "moon", "almanac": "nonsense"}'
        self.assertEqual(node("B.loadByDate()", stored), {**FIRST_LIST, "terminal": ["count"], "upland": ["moon"]})
        # choosing for one style leaves the others as they were, and keeps no name that is not one of theirs
        self.assertEqual(json.loads(node('B.choose("loom", "rings")', stored)), {"terminal": "count", "upland": "moon", "loom": "none"})
        self.assertEqual(json.loads(node('B.choose("almanac", "sun")', "{")), {"almanac": "moon sun"})

    def test_several_stand_together_and_each_is_turned_on_and_off_by_itself(self):
        def chosen(style, v, stored):
            return json.loads(node(f'B.choose({json.dumps(style)}, {json.dumps(v)})', json.dumps(stored)))[style]
        # always kept in the order of the row, whatever was turned on first
        self.assertEqual(chosen("loom", "words", {}), "rings words")
        self.assertEqual(chosen("loom", "moon", {"loom": "rings words"}), "rings moon words")
        self.assertEqual(chosen("loom", "rings", {"loom": "rings moon words"}), "moon words")
        self.assertEqual(chosen("loom", "words", {"loom": "words"}), "none")
        self.assertEqual(chosen("loom", "words", {"loom": "none"}), "words")
        # a name the style does not have is passed over, and the rest of what is stored still counts
        self.assertEqual(node('B.byDate("loom")', '{"loom": "words sun rings"}'), ["rings", "words"])
        # and a list of dates has room for one mark: the first of them
        self.assertIn("bd-pm", node('B.signOn("2024-12-15")', '{"terminal": "moon count words"}', "terminal"))
        self.assertEqual(node('B.signOn("2024-12-15")', '{"terminal": "count words"}', "terminal"), "")

    def test_the_day_of_the_year(self):
        got = node('["2024-01-01", "2024-02-29", "2024-03-01", "2024-12-31", "2026-12-24", "2026-12-31"].map(B.dayOfYear)')
        self.assertEqual(got, [[1, 366], [60, 366], [61, 366], [366, 366], [358, 365], [365, 365]])
        self.assertEqual(node('B.dayOfYear("2024-02-29")', None, "almanac"), node('B.dayOfYear("2024-02-29")', None, "terminal"))

    def test_how_high_the_sun_stood_at_noon(self):
        # from 0 at midwinter to 1 at midsummer, a half at the equinoxes
        got = dict(zip(["midsummer", "midwinter", "spring", "autumn", "29 Feb"], node('["2024-06-20", "2024-12-21", "2024-03-20", "2024-09-22", "2024-02-29"].map(B.sunHeight)')))
        self.assertGreater(got["midsummer"], .999)
        self.assertLess(got["midwinter"], .001)
        self.assertAlmostEqual(got["spring"], .5, delta=.01)
        self.assertAlmostEqual(got["autumn"], .5, delta=.01)
        self.assertTrue(.2 < got["29 Feb"] < .5)
        # and the sun of Almanac stands high in June and low in December
        sun = node('["2024-06-20", "2024-12-21"].map((d) => +B.signOn(d).match(/class="bd-sb" cy="([-\\d.]+)"/)[1])', '{"almanac": "sun"}', "almanac")
        self.assertLess(sun[0], sun[1])

    def test_the_moon_of_known_days(self):
        # full moons on 15 December 2024 and 24 December 2026, new moons on 1 December 2024 and 9 December 2026
        self.assertEqual(node('["2024-12-15", "2026-12-24", "2024-12-01", "2026-12-09", "2024-02-29"].map(A.phaseName)'), ["Full moon", "Full moon", "New moon", "New moon", ""])
        # Upland and Modern: the lit part is the whole disc at the full moon, and nothing at the new moon
        full, new, half = node('["2024-12-15", "2024-12-01", "2024-03-17"].map(B.signOn)', '{"modern": "moon"}')
        self.assertIn('<circle r="8.5" class="bd-fl"/>', full)
        self.assertNotIn("bd-fl", new)
        self.assertRegex(half, r'<path class="bd-fl" d="M0 -8.5A8.5 8.5 0 0 1 0 8.5A')
        # Terminal: all of its 11 by 11 pixels lit at the full moon, and none at the new moon
        lit = node('["2024-12-15", "2024-12-01"].map((d) => B.signOn(d).match(/<rect [^>]*\\/>/g).map((r) => /opacity="0.2"/.test(r) ? 0 : 1))', '{"terminal": "moon"}', "terminal")
        self.assertEqual(sum(lit[0]), len(lit[0]))
        self.assertEqual(sum(lit[1]), 0)

    def test_the_sign_for_a_list_of_dates(self):
        """signOn(iso): the small sign of a day for the style and choice that are on (for the timeline)."""
        for style, choices in CHOICES.items():
            for c in choices:
                if c in ("count", "words", "size", "none", "birds") or style == "loom":
                    continue
                got = node('B.signOn("2024-12-15")', json.dumps({style: c}), style)
                self.assertTrue(got.startswith("<"), (style, c))
                self.assertNotIn("Full moon", got)          # (no room for names in a list)
        for style, c in (("terminal", "count"), ("terminal", "words"), ("terminal", "size"), ("loom", "words"), ("terminal", "none"), ("upland", "birds"), ("almanac", "count"), ("modern", None)):
            self.assertEqual(node('B.signOn("2024-12-15")', json.dumps({style: c} if c else {}), style), "", (style, c))

    def test_it_is_kept_and_heard_like_the_other_choices(self):
        import server
        self.assertIn("diary.bydate", server.PREF_KEYS)
        app = read("src/app.js")
        self.assertRegex(app, r'PREF_KEYS = .*"diary\.bydate"')
        self.assertRegex(app, r'addEventListener\("storage", .*"diary\.bydate".*showLook\(\)')
        # every heading is dressed when it is made, and all of them again after every change of the look
        header = app[app.index("function header("):app.index("\n}\n", app.index("function header("))]
        self.assertIn("dressSign(h);", header)
        look = read("src/look.js")
        self.assertIn("showByDate();", look[look.index("export function applyLook"):])
        page = read("static/index.html")
        self.assertLess(page.index('href="/loom.css"'), page.index('href="/bydate.css"'))
        self.assertEqual(page.count('class="seg bd-seg"'), 3)

    def test_its_rules_look_inside_no_page_or_day(self):
        """A :has() on the body or on a day makes the browser look again on every key, in every style."""
        self.assertNotRegex(read("static/bydate.css"), r"(?:body|html|#days|\.entries|\.day)[^\s{,]*:has\(")
        for url in re.findall(r"https?://[^\s\"')]+", read("static/bydate.css") + read("src/bydate.js")):
            self.assertTrue(url.startswith("http://www.w3.org/"), url)


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class ByTheDateInThePage(unittest.TestCase):
    """The real page, headless (tests/bydate.mjs), with made-up days of 2024: a leap day, the solstices, a full and a new
    moon, the last day of the year, and more days than the page loads at first."""
    DAYS = ("2024-02-29", "2024-03-20", "2024-06-20", "2024-09-30", "2024-10-07", "2024-11-04", "2024-11-11", "2024-11-18", "2024-11-25",
            "2024-12-01", "2024-12-09", "2024-12-15", "2024-12-21", "2024-12-24", "2024-12-31")
    LATER = DAYS[:5]          # (the page loads the last ten at first)

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        app, diary = Path(cls.tmp.name) / "app", Path(cls.tmp.name) / "diary"
        shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
        for name in ("server.py", "ai_engine.py", "catalog.json"):
            shutil.copy(ROOT / name, app)
        for day in cls.DAYS:
            (diary / day[:4]).mkdir(parents=True, exist_ok=True)
            (diary / day[:4] / f"{day}.md").write_text(f"A made-up line of the {day}.\n\nAnd another, long enough to wrap once in a narrow window.\n", encoding="utf-8")
        build = {"entryPoints": [str(ROOT / "src/app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022"}
        subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});',
                       text=True, check=True, timeout=60)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = {**os.environ, "DIARY_DIR": str(diary), "TRAZO_HOME": f"{cls.tmp.name}/home", "PORT": str(port), "HOST": "127.0.0.1",
               "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
        server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.addClassCleanup(lambda: (server.kill(), server.wait()))
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).close()
                break
            except OSError:
                time.sleep(.1)
        done = subprocess.run(["node", str(ROOT / "tests/bydate.mjs"), browser(), f"http://127.0.0.1:{port}"],
                              capture_output=True, text=True, encoding="utf-8", timeout=300)        # (bydate.mjs gives up before that, and takes its browser along)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.got = json.loads(done.stdout)

    def heads(self, style, choice, tag="760"):
        got = self.got["heads"][f"{style} {choice} {tag}"]
        return got["on"], {h["id"]: h for h in got["heads"]}

    def test_the_marks_stand_in_the_order_of_their_names(self):
        for style, saw in self.got["order"].items():
            with self.subTest(style=style):
                self.assertEqual(saw, [["own", "other", "date"]] * 2)
        self.assertEqual(set(self.got["order"]), {"loom", "almanac"})

    def test_with_nothing_stored_each_style_shows_what_it_always_showed(self):
        for style, first in FIRST.items():
            for tag in ("760", "420 large"):
                on, heads = self.heads(style, "stored nothing", tag)
                self.assertEqual(on, first, style)
                self.assertEqual(heads, self.heads(style, first, tag)[1], style)

    def test_a_choice_never_moves_a_heading_or_its_date(self):
        for style, choices in CHOICES.items():
            for tag in ("760", "420 large"):
                _, first = self.heads(style, choices[0], tag)
                self.assertGreater(len(first), 5)
                for c in choices[1:] + TOGETHER[style]:
                    _, heads = self.heads(style, c, tag)
                    self.assertEqual(heads.keys(), first.keys(), (style, c, tag))
                    # (where a mark stood before the date, in Almanac and Loom, the date comes to the edge of the words
                    # when it is gone, as in the preview: it moves along its line, never up or down. The one pixel
                    # allowed: Almanac's fine line, which in a narrow window with the largest text has no room after
                    # today's date and drops under it as a row of 1px when the moon stands first; without the moon it
                    # has room, and that row is not there)
                    for at, h in heads.items():
                        for i, (a, b) in enumerate(zip((h["top"], h["height"], h["date"][0], h["date"][2]), (first[at]["top"], first[at]["height"], first[at]["date"][0], first[at]["date"][2]))):
                            # (Upland writes the date shorter where what is chosen needs the room; its line stays where it is)
                            if style == "upland" and i > 1:
                                continue
                            self.assertAlmostEqual(a, b, delta=1.01 if (style, tag) == ("almanac", "420 large") and i < 3 else 0.11, msg=(style, c, tag, at, i))
                        if style not in ("almanac", "loom"):
                            self.assertEqual(h["date"][1], first[at]["date"][1], (style, c, tag, at))
                for c in choices + TOGETHER[style]:
                    for at, h in self.heads(style, c, tag)[1].items():
                        self.assertFalse(h["over"], f"{style} {c} {tag}: the signs of {at} run out of its heading, over the date or over each other")

    def test_every_heading_shows_what_is_chosen_and_only_that(self):
        drawn = {("almanac", "moon"): (None, "moon"), ("almanac", "sun"): ("bd-sun", None), ("upland", "birds"): (None, "ubirds"), ("upland", "moon"): ("bd-fm", None),
                 ("loom", "rings"): (None, "lm-fig"), ("loom", "moon"): ("bd-wm", None), ("terminal", "moon"): ("bd-pm", None), ("modern", "moon"): ("bd-fm", None)}
        for style, choices in CHOICES.items():
            for c in choices:
                on, heads = self.heads(style, c)
                self.assertEqual(on, c, style)
                for at, h in heads.items():
                    # (today, the last one, has nothing written: it has no words and no size)
                    if c == "none" or (c in ("words", "size") and at == list(heads)[-1]):
                        self.assertEqual((h["signs"], h["marks"], h["text"]), ([], [], ""), (style, at))
                        continue
                    sign, mark = drawn.get((style, c), ("bd-ct bd-w" if c == "words" else "bd-ct", None))
                    # (and beside the moon of Terminal and Upland, its name on the day it is new, half or full)
                    self.assertEqual([s for s in h["signs"] if s != "bd-ph"], [sign] if sign else [], (style, c, at))
                    if mark:
                        self.assertTrue(all(mark in m for m in h["marks"]), (style, c, at))
                    else:
                        self.assertEqual(h["marks"], [], (style, c, at))
                # the first marks of Almanac, Upland and Loom are there on their days (the birds only by days of one week)
                if mark := drawn.get((style, c), (None, None))[1]:
                    self.assertTrue(any(h["marks"] for h in heads.values()), (style, c))

    def test_the_words_have_their_place_beside_whatever_else_is_chosen(self):
        """With all of them on, there may be no room for every one; the words are the last to go."""
        for style in SIGNS:
            alone = {at: h["text"] for at, h in self.heads(style, "words")[1].items()}
            self.assertEqual(sum(bool(t) for t in alone.values()), len(alone) - 1, style)          # (today is empty)
            for c in TOGETHER[style]:
                on, heads = self.heads(style, c)
                self.assertEqual(on, c, style)
                for at, h in heads.items():
                    self.assertIn(alone[at], h["text"], (style, c, at))
            # two together: the style's own mark stands there just as it does alone
            first, two = self.heads(style, SIGNS[style][0])[1], self.heads(style, TOGETHER[style][0])[1]
            for at in first:
                self.assertEqual(two[at]["marks"], first[at]["marks"], (style, at))
                self.assertEqual([s for s in two[at]["signs"] if s not in ("bd-ct bd-w", "bd-ph")], [s for s in first[at]["signs"] if s != "bd-ph"], (style, at))

    def test_the_moon_and_the_count_of_known_days_in_the_page(self):
        heads = self.heads("terminal", "moon")[1]
        self.assertEqual(heads["d-2024-12-15"]["text"], "Full moon")
        self.assertEqual(heads["d-2024-12-01"]["text"], "New moon")
        self.assertEqual(heads["d-2024-12-21"]["text"], "")
        self.assertEqual(self.heads("upland", "moon")[1]["d-2024-12-15"]["text"], "Full moon")
        self.assertEqual(self.heads("modern", "count")[1]["d-2024-12-31"]["text"], "Day 366 of 366")
        self.assertEqual(self.heads("terminal", "count")[1]["d-2024-12-31"]["text"], "366/366")
        self.assertEqual(self.heads("almanac", "count")[1]["d-2024-11-04"]["text"], "Day 309 of 366")

    def test_the_days_loaded_later_are_dressed_too(self):
        later = {h["id"]: h for h in self.got["later"]}
        for day in self.LATER:
            self.assertIn(f"d-{day}", later)
        self.assertEqual(later["d-2024-02-29"]["text"], "060/366")
        for at, h in later.items():
            self.assertEqual(h["signs"], ["bd-ct"], at)

    def test_chosen_in_settings_it_shows_at_once_and_is_kept(self):
        p = self.got["picked"]
        self.assertEqual((p["before"], p["names"]), ("none", ["Moon", "Day", "Words", "Size"]))
        self.assertEqual(p["checks"], ["group", "checkbox"])
        c = p["count"]
        self.assertEqual((c["on"], c["why"]), ("count", "The day of the year"))
        self.assertEqual(c["counted"], c["heads"])
        self.assertEqual(c["editor"], "kept")            # (the days' editors are not made again)
        self.assertEqual(json.loads(c["stored"]), {"terminal": "count"})
        self.assertEqual(json.loads(p["server"]), {"terminal": "count"})
        self.assertRegex(c["picture"], r"^\d{3}/36[56]$")  # (the larger picture shows it on today's date)
        self.assertEqual(p["both"], {"on": "moon count", "why": WHY["moon"], "checked": ["Moon", "Day"]})      # (the one last turned on)
        self.assertEqual(p["one"], {"on": "moon", "why": WHY["moon"], "checked": ["Moon"]})
        self.assertEqual((p["none"]["on"], p["none"]["why"], p["none"]["shown"], p["none"]["editor"]), ("none", WHY["none"], 0, "kept"))

    def test_the_row_stands_in_the_same_place_in_every_style(self):
        for w in (420, 760, 1300):
            lefts = set()
            for style in CHOICES:
                row = self.got["settings"][f"{style} {w}"]
                at = f"{style} {w}"
                self.assertEqual((row["segs"], row["label"]), (1, "By the date"), at)
                self.assertEqual(row["before"], OWN[style], at)
                self.assertEqual(row["after"], "Gentle motion", at)     # (the other row every style has follows it)
                self.assertGreaterEqual(row["room"], 0, at)
                self.assertEqual(row["names"], [[NAMES[c], True] for c in SIGNS[style]], at)
                self.assertGreaterEqual(row["smallest"], 14, at)
                self.assertEqual(row["why"], WHY[FIRST[style]], at)
                self.assertFalse(row["titled"], at)
                lefts.add(row["left"])
            self.assertEqual(len(lefts), 1, w)


class SaidOnce(unittest.TestCase):
    def test_the_loom_says_what_its_rings_count_once_under_by_the_date(self):
        # (as in the preview: Dye has no words of its own beside it, By the date's Rings says "The dyed ones count the day")
        dye = re.search(r'<span class="why" id="dye-why">([^<]*)</span>', read("static/index.html"))
        self.assertEqual(dye.group(1), "")
        self.assertIn('rings: "The dyed ones count the day"', read("src/bydate.js"))


# where the words by the date (Words, Day) end, and where the dates beside the page begin, the timeline shut or open
GAP = """(() => {
  const vis = (el) => { const s = getComputedStyle(el), q = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) > 0.05 && q.width > 0 && q.bottom > 0 && q.top < innerHeight; };
  const up = !!document.querySelector('.dt.up');
  const ct = [...document.querySelectorAll('#days .day h2 .bd-i')].filter(vis).map((e) => e.getBoundingClientRect());
  const side = [...document.querySelectorAll(up ? '.dt.up .dt-day > *, .dt.up .dt-day' : '#rail:not([hidden]) .date > :is(.num, .wd, .full)')].filter(vis).map((e) => e.getBoundingClientRect());
  const r = ct.length ? Math.max(...ct.map((q) => q.right)) : null, l = side.length ? Math.min(...side.map((q) => q.left)) : null;
  return { up, shown: ct.length, end: r && Math.round(r), gap: r && l ? Math.round(l - r) : null };
})()"""


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class BesideTheDates(unittest.TestCase):
    """The words by the date end a clear gap before the dates at the side, so that "29 words" never reads on into
    "28 Mon": in every style, at every width, with the timeline shut and open (tests/timeline.mjs drives the page)."""
    WIDTHS = (420, 760, 980, 1300)

    @staticmethod
    def choices(style):
        return ("words", "count", " ".join(SIGNS[style]))

    @classmethod
    def setUpClass(cls):
        from test_motion import Diary
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        # (a diary and a browser for each width, all at the same time)
        diaries = {w: Diary(cls.tmp.name, f"gap{w}") for w in cls.WIDTHS}
        for diary in diaries.values():
            cls.addClassCleanup(diary.stop)
        runs = {w: [] for w in cls.WIDTHS}
        for style in CHOICES:
            for choice in cls.choices(style):
                for w in cls.WIDTHS:
                    runs[w].append({"address": f"http://127.0.0.1:{diaries[w].port}", "keys": "vim", "width": w, "height": 712 if w == 980 else 900,
                                 "prefs": {"diary.style": style, "diary.bydate": json.dumps({style: choice})},
                                 "steps": [{"wait": 700}, {"name": "shut", "js": GAP}, {"keys": "<C-g>", "after": 900}, {"name": "open", "js": GAP}]})

        def drive(w):
            done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps(runs[w]), capture_output=True, text=True,
                                  encoding="utf-8", timeout=600)
            if done.returncode:
                raise AssertionError(done.stderr)
            tags = [(style, choice, w) for style in CHOICES for choice in cls.choices(style)]
            return dict(zip(tags, json.loads(done.stdout), strict=True))
        cls.saw = {}
        with ThreadPoolExecutor() as pool:
            for saw in pool.map(drive, cls.WIDTHS):
                cls.saw |= saw

    def test_a_clear_gap_before_the_dates(self):
        for (style, choice, w), saw in self.saw.items():
            with self.subTest(style=style, choice=choice, width=w):
                self.assertEqual(saw["missed"], [])
                self.assertEqual([saw["shut"]["up"], saw["open"]["up"]], [False, True])
                if w >= 760:
                    self.assertGreater(saw["shut"]["shown"], 0)
                for when in ("shut", "open"):
                    if saw[when]["gap"] is not None:
                        self.assertGreaterEqual(saw[when]["gap"], 24, when)


if __name__ == "__main__":
    unittest.main()
