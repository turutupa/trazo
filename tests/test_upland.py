"""Upland (Settings → Look): its words can be read on every part of the sky and on the hills, its rules touch no other style,
and its birds, its seasons and its light are worked out right."""
import json
import re
import subprocess
import tempfile
import unittest

from test_almanac import mix
from test_look import ROOT, contrast, read

DUSKS = ["northern", "lastlight", "spruce", "umber"]
HILLS = ("f1", "f1b", "f2", "f2b", "f3", "f3b")


def colours():
    """{light, northern, lastlight, spruce, umber: {name: colour}} as static/upland.css gives them, in winter."""
    out = {look: {} for look in ["light", *DUSKS]}
    for dark, dusk, body in re.findall(r'^:is\(html, \.upl-pv\)\[data-style="upland"\](\[data-tone="dark"\])?(?:\[data-dusk="(\w+)"\])? \{([^}]*)\}', read("static/upland.css"), re.M):
        for look in [dusk] if dusk else DUSKS if dark else out:
            out[look].update(re.findall(r"--([\w-]+): (#\w{6})", body))
    return out


def node(script, tz="Europe/Madrid"):
    """What the script prints, with everything src/upland.js exports at hand as U."""
    with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
        f.write(f"""process.env.TZ = {json.dumps(tz)}; const U = await import({json.dumps((ROOT / "src/upland.js").as_uri())}); console.log(JSON.stringify({script}));""")
        f.flush()
        out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
    if out.returncode:
        raise AssertionError(out.stderr)
    return json.loads(out.stdout)


class Upland(unittest.TestCase):
    def test_it_is_kept_and_heard_like_the_other_choices(self):
        import server
        self.assertIn("diary.upland", server.PREF_KEYS)
        src = read("src/app.js")
        self.assertRegex(src, r'PREF_KEYS = .*"diary\.upland"')
        self.assertRegex(src, r'addEventListener\("storage", .*"diary\.upland".*showLook\(\)')
        for page in ("static/index.html", "src/look.js", "desktop/src/main.rs"):
            self.assertIn('"upland"', read(page))

    def test_every_rule_asks_for_it(self):
        css = re.sub(r"/\*.*?\*/", "", read("static/upland.css"), flags=re.S)
        depth, at, tops = 0, 0, []
        for i, c in enumerate(css):
            if c == "{":
                if depth == 0:
                    tops.append(css[at:i].strip())
                depth += 1
            elif c == "}":
                depth -= 1
                at = i + 1
        self.assertEqual(depth, 0)
        for sel in tops:
            self.assertTrue('[data-style="upland"]' in sel or sel.startswith(("@media", "@keyframes u-")), sel)
        for body in re.findall(r"^@media[^{]*\{\s*([^{]*)\{", css, re.M):
            self.assertIn('[data-style="upland"]', body)

    def test_text_is_readable_on_every_part_of_the_sky(self):
        for look, c in colours().items():
            # --glow is the sun's light at its strongest, stronger than anywhere behind the words
            sky = {"top": c["s1"], "middle": c["s2"], "low": c["s3"], "light": c["glow"], "leaf": c["leaf"]}
            pole = "#000000" if look == "light" else "#ffffff"
            inks = {"ink": c["ink0"], "ink, strong": mix(c["ink0"], pole, 0.65), "ink, soft": mix(c["ink0"], c["desk"], 0.2),
                    "past": c["past0"], "past, soft": mix(c["past0"], c["desk"], 0.15), "muted": c["muted"], "accent": c["accent"], "voice": c["voice"]}
            for name, ink in inks.items():
                for where, ground in sky.items():
                    self.assertGreaterEqual(contrast(ink, ground), 4.5, f"{look}: {name} on {where}")
            for name in ("ink", "ink, soft", "past", "past, soft"):
                self.assertGreaterEqual(contrast(inks[name], c["sel"]), 4.5, f"{look}: {name} on a selection")
            for text, ground in (("ink0", "chosen"), ("muted", "chosen"), ("accent", "chosen"), ("muted", "tint"), ("accent", "tint"), ("tag", "tint"), ("on-accent", "accent")):
                self.assertGreaterEqual(contrast(c[text], c[ground]), 4.5, f"{look}: {text} on {ground}")

    def test_the_status_bar_is_readable_on_the_hill_in_every_season(self):
        foot = {look: c["foot-ink"] for look, c in colours().items()}
        rules = re.findall(r"^:is\(html, \.upl-pv\)([^{]*) \{([^}]*--f3: [^}]*)\}", read("static/upland.css"), re.M)
        self.assertEqual(len(rules), 10)          # winter to autumn, light and dark (spring and summer share theirs), and three nights
        for sel, body in rules:
            c = dict(re.findall(r"--(\w+): (#\w{6})", body))
            self.assertEqual(sorted(HILLS), sorted(set(c) & set(HILLS)), sel)
            for ground in ("f3", "f3b"):
                self.assertGreaterEqual(contrast(foot["northern" if "dark" in sel else "light"], c[ground]), 4.5, f"{sel}: {ground}")

    def test_the_night_is_one_of_four_and_is_there_from_the_first_paint(self):
        look, app, rust = read("src/look.js"), read("src/app.js"), read("desktop/src/main.rs")
        self.assertEqual(node("[U.DUSKS, U.VIEWS].map((l) => l.map(([k]) => k))"), [DUSKS, ["pines", "moor", "coast"]])
        # whatever is stored, only names that there are come out, and choosing one keeps the other
        load = look[look.index("export function loadUpland"):look.index("export function applyLook")].replace("export ", "")
        got = node("(() => { const { VIEWS, DUSKS } = U; let stored; " + load + " return [{}, { night: 'umber' }, { night: 'noon', view: 'coast' }, { night: 7, view: 'city' }].map((t) => { stored = () => t; return loadUpland(); }); })()")
        self.assertEqual(got, [{"view": "pines", "night": "northern"}, {"view": "pines", "night": "umber"}, {"view": "coast", "night": "northern"}, {"view": "pines", "night": "northern"}])
        self.assertIn("{ ...loadUpland(), night: v }", app)
        self.assertIn("{ ...loadUpland(), view: v }", app)
        self.assertIn('chosen("diary.upland", "night", &["northern", "lastlight", "spruce", "umber"])', rust)
        # both pages know it before anything is drawn, and give each night the same cover
        web, desktop = read("static/index.html"), read("desktop/ui/index.html")
        self.assertIn('JSON.parse(get("diary.upland")).night || "northern"', web[:web.index("</script>")])
        self.assertIn('window.__cwDusk || "northern"', desktop[:desktop.index("</script>")])
        covers = re.findall(r'\[data-dusk="(\w+)"\] #opening \{ --o-paper: #(\w{6});', web)
        self.assertEqual([n for n, _ in covers], DUSKS[1:])
        covers += re.findall(r'data-style="upland"\](?:\[data-tone="dark"\])? #opening \{ (--o)-paper: #(\w{6});', web)
        self.assertEqual(len(covers), 5)
        for _, paper in covers:                   # the app's window stands in the cover's colour before the page is there
            self.assertIn(", ".join(f"0x{paper[i:i + 2]}" for i in (0, 2, 4)), rust)
        # the title bar and the browser's bar are the top of the sky
        for c in colours().values():
            self.assertIn(c["s1"], look)
            self.assertIn("0x" + c["s1"][1:], rust)

    def test_the_birds_of_a_week(self):
        # Monday 21 to Sunday 27 December 2026, a day left out; then the next week, over the new year, and a leap day
        self.assertEqual(node('U.flocks(["2026-12-21", "2026-12-22", "2026-12-24", "2026-12-27", "2026-12-28", "2026-12-31", "2027-01-01", "2027-01-03", "2027-01-04"])'), [1, 2, 3, 4, 1, 2, 3, 4, 1])
        self.assertEqual(node('U.flocks(["2024-02-26", "2024-02-28", "2024-02-29", "2024-03-01", "2024-03-04"])'), [1, 2, 3, 4, 1])
        self.assertEqual(node("U.flocks([])"), [])
        # the first of these days is a Thursday, and two more of its week are written but not on the page yet
        self.assertEqual(node('U.flocks(["2026-12-24", "2026-12-27", "2026-12-28"], 2)'), [3, 4, 1])
        import server
        there = ["2026-12-18", "2026-12-20", "2026-12-21", "2026-12-23", "2026-12-24", "2026-12-27"]
        self.assertEqual([server.week_before(there, d) for d in there], [0, 1, 0, 1, 2, 3])
        self.assertIn("daysEl.dataset.weekBefore = r.weekBefore", read("src/app.js"))
        svg, say = node('U.birds("2026-12-23", 3)')
        self.assertEqual((svg.count("<path"), say), (9, "Three geese: the third day written that week"))      # (a body and two wings each)
        self.assertEqual(node('U.birds("2026-07-06", 1)')[1], "One swallow: the first day written that week")
        self.assertEqual(node('U.birds("2026-07-12", 7)')[1], "Seven swallows: the seventh day written that week")
        # the same flock every time, on every day of its week
        self.assertTrue(node('U.birds("2026-12-23", 3)[0] === U.birds("2026-12-26", 3)[0]'))

    def test_the_seasons(self):
        days = '["12-01", "02-29", "03-01", "05-31", "06-01", "09-01", "11-30"].map((d) => U.season("2024-" + d))'
        self.assertEqual(node(days), ["winter", "winter", "spring", "spring", "summer", "autumn", "autumn"])
        self.assertEqual(node(days, "Australia/Sydney"), ["summer", "summer", "autumn", "autumn", "winter", "spring", "spring"])

    def test_the_sun_of_known_days(self):
        # the length of the day by the published tables, to three minutes
        for at, iso, hours in (("[40.4, -3.7]", "2026-12-21", 9.28), ("[40.4, -3.7]", "2026-06-21", 15.07), ("[51.5, -0.1]", "2024-02-29", 10.88), ("[-33.9, 151.2]", "2026-12-21", 14.41)):
            self.assertAlmostEqual(node(f'U.lightOf("{iso}", {at})') / 3600, hours, delta=0.05, msg=iso)
        self.assertEqual(node('["2026-06-21", "2026-12-21"].map((d) => U.lightOf(d, [78, 15]))'), [86400, 0])
        # Madrid, 21 December: the sun sets at 17:51 (16:51 UTC) and rises at 8:34
        down = node('["07:25", "07:45", "12:00", "16:40", "17:00", "23:00"].map((t) => U.sunIsDown(Date.parse(`2026-12-21T${t}Z`), "2026-12-21", [40.4, -3.7]))')
        self.assertEqual(down, [True, False, False, False, True, True])

    def test_the_words_keep_clear_of_the_sky_and_the_hills(self):
        """Where the cursor may go (src/look.js) lies inside what the sky leaves uncovered (static/upland.css)."""
        css, look = read("static/upland.css"), read("src/look.js")
        top, low = (int(re.search(rf"--{v}: (\d+)px", css).group(1)) + 34 for v in ("vt", "vb"))
        margins = re.search(r"margins: \{ top: (\d+), bottom: (\d+) \}", look[look.index("UPLAND = "):])
        self.assertGreaterEqual(int(margins.group(1)), top)
        self.assertGreaterEqual(int(margins.group(2)), low)
        self.assertIn(f"scroll-padding: {margins.group(1)}px 0 {margins.group(2)}px", css)

    def test_the_last_light_lies_lower_than_the_words(self):
        """--ember is brighter than words can stand on: it has all but run out where they begin to fade (--vb + 34px)."""
        css = read("static/upland.css")
        half, up = map(int, re.search(r"radial-gradient\(ellipse 620px (\d+)px at [^,]*calc\(100% - (\d+)px\), var\(--ember\)", css).groups())
        begin = int(re.search(r"--vb: (\d+)px", css).group(1)) + 34
        self.assertIn("color-mix(in srgb, var(--ember) 18%, transparent) 75%, transparent)", css)
        left = 0.18 * max(0, 1 - (begin - up) / half) / 0.25
        self.assertLess(left, 0.06)
        for look, c in colours().items():
            for name in ("ink0", "past0", "muted", "accent"):
                self.assertGreaterEqual(contrast(c[name], mix(c["glow"], c["ember"], left)), 4.5, f"{look}: {name}")

    def test_the_seasons_go_over_into_each_other_only_while_somebody_reads(self):
        css, js = read("static/upland.css"), read("src/upland.js")
        self.assertRegex(css, r"prefers-reduced-motion: no-preference\) \{\s*#bezel\.turning \.hills")
        self.assertIn("#bezel:not(.turning) .hills :is(stop, path, .twigs) { transition: none; }", css)
        self.assertIn("if (turning && writes()) turned();", js)
        self.assertIn("!(writes() && performance.now() - typedAt < 2000)", js)

    def test_the_words_end_where_the_drawing_thinks_they_do(self):
        css, js = read("static/upland.css"), read("src/upland.js")
        self.assertIn("--in-r: max(52px, calc(100px - var(--side)))", css)
        self.assertRegex(css, r"max-width: 560px\) \{ html\[data-style=\"upland\"\] \{ --in-l: 36px; --in-r: 78px; \}")
        self.assertIn("w <= 560 ? 78 : Math.max(52, 100 - side)", js)

    def test_it_leaves_nothing_behind(self):
        src = read("src/upland.js")
        away = src[src.index("} else {", src.index("export function showUpland(")):]
        for undone in ("delete window.__cwUpland", "comes.disconnect()", "clearInterval(minute)", 'removeEventListener("keydown"', 'removeEventListener("focus"',
                       "of ground) el.remove()", '".ubirds")', "delete root().dataset.season", "delete root().dataset.lit"):
            self.assertIn(undone, away)

    def test_no_rule_looks_inside_the_page_or_a_day(self):
        """A :has() on the body or on a day makes the browser look again on every key, in every style."""
        self.assertNotRegex(read("static/upland.css"), r"(?:body|html|#days|\.entries|\.day)[^\s{,]*:has\(")

    def test_nothing_is_loaded_from_elsewhere(self):
        for path in ("static/upland.css", "src/upland.js"):
            for url in re.findall(r"https?://[^\s\"')]+", read(path)):
                self.assertTrue(url.startswith("http://www.w3.org/"), url)


if __name__ == "__main__":
    unittest.main()
