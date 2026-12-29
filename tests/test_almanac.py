"""Almanac (Settings → Look): its words can be read on every part of the sky, its rules touch no other style, and its moon,
year and frame are worked out right."""
import json
import re
import subprocess
import tempfile
import unittest

from test_look import ROOT, contrast, read


def colours():
    """{light, midnight, verdigris, ink: {name: colour}} as static/almanac.css and the opening block give them."""
    out = {"light": {}, "midnight": {}, "verdigris": {}, "ink": {}}
    for path in ("static/almanac.css", "static/index.html"):
        for dark, night, body in re.findall(r'^\s*:is\(html, \.alm-pv\)\[data-style="almanac"\](\[data-tone="dark"\])?(?:\[data-night="(\w+)"\])? \{([^}]*)\}', read(path), re.M):
            for look in [night] if night else ["midnight", "verdigris", "ink"] if dark else ["light"]:
                out[look].update(re.findall(r"--([\w-]+): (#\w{6})", body))
    return out


def mix(a, b, part):
    """color-mix(in srgb, a, b part)"""
    return "#" + "".join(f"{round(int(a[i:i + 2], 16) * (1 - part) + int(b[i:i + 2], 16) * part):02x}" for i in (1, 3, 5))


def node(script):
    """What the script prints, with everything src/almanac.js exports at hand as A."""
    with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
        f.write(f"""globalThis.matchMedia = () => ({{ matches: false }}); globalThis.ResizeObserver = class {{}};
          const A = await import({json.dumps((ROOT / "src/almanac.js").as_uri())}); console.log(JSON.stringify({script}));""")
        f.flush()
        out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
    if out.returncode:
        raise AssertionError(out.stderr)
    return json.loads(out.stdout)


class Almanac(unittest.TestCase):
    def test_it_is_kept_and_heard_like_the_other_choices(self):
        import server
        self.assertIn("diary.almanac", server.PREF_KEYS)
        src = read("src/app.js")
        self.assertIn('"diary.almanac"', re.search(r'addEventListener\("storage",.*', src).group(0))
        self.assertIn('"diary.almanac"', re.search(r"PREF_KEYS = .*", src).group(0))

    def test_every_rule_asks_for_it(self):
        css = re.sub(r"/\*.*?\*/", "", read("static/almanac.css"), flags=re.S)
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
            self.assertTrue('[data-style="almanac"]' in sel or sel.startswith("@media"), sel)
        for body in re.findall(r"@media[^{]*\{\s*([^{]*)\{", css):
            self.assertIn('[data-style="almanac"]', body)

    def test_text_is_readable_on_every_part_of_the_sky(self):
        for tone, c in colours().items():
            # the light at the horizon, at its strongest behind the status bar
            sky = {"top": c["sky1"], "middle": c["sky2"], "low": c["desk"], "horizon": mix(c["desk"], c["sky3"], 0.8)}
            if tone == "ink":                       # an ember low in the darkest night (--ember)
                sky["horizon"] = mix(sky["horizon"], c["accent"], .1)
            pole = "#000000" if tone == "light" else "#ffffff"
            inks = {"ink": c["ink0"], "ink, strong": mix(c["ink0"], pole, 0.65), "ink, soft": mix(c["ink0"], c["desk"], 0.2),
                    "past": c["past0"], "past, soft": mix(c["past0"], c["desk"], 0.15), "muted": c["muted"], "accent": c["accent"], "voice": c["voice"]}
            for name, ink in inks.items():
                for where, ground in {**sky, "leaf": c["leaf"]}.items():
                    self.assertGreaterEqual(contrast(ink, ground), 4.5, f"{tone}: {name} on {where}")
            # a tag and a word in code stand on a thin wash of the frame's copper, whatever the sky is there
            for where, ground in sky.items():
                for name in ("ink0", "past0", "tag", "accent"):
                    self.assertGreaterEqual(contrast(c[name], mix(ground, c["run"], .14)), 4.5, f"{tone}: {name} on its wash, {where}")
            for name in ("ink", "ink, soft", "past", "past, soft"):
                self.assertGreaterEqual(contrast(inks[name], c["sel"]), 4.5, f"{tone}: {name} on a selection")
            for text, ground in (("ink0", "chosen"), ("muted", "chosen"), ("accent", "chosen"), ("muted", "tint"), ("accent", "tint"), ("tag", "tint"),
                                 ("on-accent", "accent"), ("bzink", "bz1"), ("accent", "bz1")):
                self.assertGreaterEqual(contrast(c[text], c[ground]), 4.5, f"{tone}: {text} on {ground}")

    def test_the_night_is_one_of_three_and_is_there_from_the_first_paint(self):
        look, app, rust = read("src/look.js"), read("src/app.js"), read("desktop/src/main.rs")
        nights = re.findall(r'\["(\w+)",', re.search(r"NIGHTS = (.*);", look).group(1))
        self.assertEqual(nights, ["midnight", "verdigris", "ink"])
        # whatever is stored, only one of the three comes out, and choosing one keeps the rest
        load = "const EDGES = [['year']], volume = (v) => v;" + re.search(r"const (NIGHTS = .*;)", look).group(0) + look[look.index("export function loadAlmanac"):look.index("export function applyLook")].replace("export ", "")
        with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
            f.write(f"let stored; {load} console.log(JSON.stringify([{{}}, {{ night: 'ink' }}, {{ night: 'noon' }}, {{ night: 7 }}].map((t) => {{ stored = () => t; return loadAlmanac().night; }})));")
            f.flush()
            out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
        self.assertEqual(out.stdout.strip(), '["midnight","ink","midnight","midnight"]', out.stderr)
        self.assertIn("{ ...loadAlmanac(), night: v }", app)
        self.assertIn("night: a.night });", look)
        self.assertIn('chosen("diary.almanac", "night", &["midnight", "verdigris", "ink"])', rust)
        # both pages know it before anything is drawn, and give each night the same frame and cover
        web, desktop = read("static/index.html"), read("desktop/ui/index.html")
        self.assertIn('JSON.parse(get("diary.almanac")).night || "midnight"', web[:web.index("</script>")])
        self.assertIn('window.__cwNight || "midnight"', desktop[:desktop.index("</script>")])
        rules = re.findall(r'\[data-night="(\w+)"\](?: #opening)? \{ (--[\w-]+: #\w{6});', web)
        self.assertEqual(rules, re.findall(r'\[data-night="(\w+)"\](?: #opening)? \{ (--[\w-]+: #\w{6});', desktop))
        self.assertEqual(len(rules), 4)
        # the window's own colours and the browser's bar are the frame's
        for night, c in colours().items():
            if night != "light":
                self.assertIn(c["bz1"], look)
                self.assertIn("0x" + c["bz1"][1:], rust)

    def test_the_moon_of_known_days(self):
        # by the published tables (UTC)
        days = {"2000-01-21": "Full moon", "2024-02-16": "First quarter", "2024-03-03": "Last quarter", "2026-01-03": "Full moon", "2026-01-18": "New moon",
                "2026-08-12": "New moon", "2026-08-28": "Full moon", "2026-12-24": "Full moon", "2026-12-23": "", "2026-12-25": "", "2024-02-29": ""}
        self.assertEqual(node(f"{json.dumps(list(days))}.map(A.phaseName)"), list(days.values()))
        # each phase is named on one day only: 12 or 13 of each in a year
        names = node("Array.from({ length: 365 }, (_, i) => A.phaseName(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)))")
        for name in ("New moon", "First quarter", "Full moon", "Last quarter"):
            self.assertIn(names.count(name), (12, 13))

    def test_where_a_day_stands_on_the_edge(self):
        year = node('["2026-01-01", "2026-12-31", "2024-02-29", "2024-12-31", "2027-01-01"].map((d) => A.place("year", d))')
        self.assertAlmostEqual(year[0]["at"], 1 / 365)
        self.assertEqual([year[1]["at"], year[3]["at"]], [1, 1])
        self.assertAlmostEqual(year[2]["at"], 60 / 366)
        self.assertEqual([y["on"] for y in year], [0, 11, 1, 11, 0])
        self.assertNotEqual(year[1]["key"], year[4]["key"])              # a new year is a new edge
        self.assertEqual(node('["2024-02-29", "2026-02-28", "2026-03-31"].map((d) => A.place("month", d).at)'), [1, 1, 1])
        self.assertEqual(node('["2024-02-01", "2026-02-01", "2026-04-01"].map((d) => A.around("month", d).labels.length)'), [29, 28, 30])
        self.assertEqual(node('["2024-05-01", "2026-05-01"].map((d) => A.around("year", d).days.length)'), [365, 364])

    def test_a_name_stands_in_its_own_month(self):
        """Each month says where it begins and ends, so that its name can go to the middle of its longer straight piece."""
        for q, short, long, a, b in node('A.around("year", "2024-12-28").labels'):
            self.assertTrue(a < q < b, long)
            self.assertEqual(short, long[0])

    def test_the_seasons(self):
        self.assertEqual(node('["12-01", "02-29", "03-01", "05-31", "06-01", "09-01", "11-30"].map((d) => A.season("2024-" + d))'), [0, 0, 1, 1, 2, 3, 3])

    def test_the_stars_are_calm(self):
        """The sky behind the words has only small round points: no four-pointed star, none larger than a point and a
        half, none brighter than .6; the figures' own stars are points too, and they and their lines are faint."""
        for w in (760, 980, 1300, 1600):
            with self.subTest(width=w):
                sky = node(f"A.strip({w}, 720)")
                specks = re.findall(r'<g class="st( big)?" opacity="([\d.]+)"><circle cx="[\d.]+" cy="[\d.]+" r="([\d.]+)"/></g>', sky)
                self.assertGreater(len(specks), 20)
                self.assertEqual(len(specks), sky.count('class="st'))          # every star a single round point
                self.assertLessEqual(max(float(o) for _, o, _ in specks), .6)
                self.assertLessEqual(max(float(r) for _, _, r in specks), 1.35)
                self.assertEqual(re.findall(r'<path class="(?!cl")[^"]*"', sky), [])   # no path but a figure's lines
                figure = [float(r) for r in re.findall(r'<circle class="sg" cx="[\d.]+" cy="[\d.]+" r="([\d.]+)"/>', sky)]
                self.assertEqual(len(figure), sky.count('class="sg"'))
                self.assertEqual(bool(figure), w > 1080)                     # the figures only where there is room for them
                if figure:
                    self.assertLessEqual(max(figure), 2.3)
        css = read("static/almanac.css")
        rules = css[css.index(":is(.skies, .alm-pv .gr) {"):]
        self.assertIn(".sg { opacity: .6; }", rules)
        self.assertRegex(rules, r"\.cl \{[^}]*opacity: \.34; \}")
        self.assertIn('&[data-tone="light"] .st.big { opacity: .5; }', css)

    def test_the_words_keep_clear_of_the_frame(self):
        """Where the cursor may go (src/look.js) lies inside what the sky leaves uncovered (static/almanac.css)."""
        css, look = read("static/almanac.css"), read("src/look.js")
        top, low = (int(re.search(rf"--{v}: (\d+)px", css).group(1)) + 32 for v in ("vt", "vb"))
        edge = look[look.index("ALMANAC = "):]
        margins = re.search(r"margins: \{ top: (\d+), bottom: (\d+) \}", edge)
        self.assertGreaterEqual(int(margins.group(1)), top)
        self.assertGreaterEqual(int(margins.group(2)), low)
        self.assertIn(f"scroll-padding: {margins.group(1)}px 0 {margins.group(2)}px", css)

    def test_it_leaves_nothing_behind(self):
        src = read("src/almanac.js")
        away = src[src.index("} else {", src.index("export function showAlmanac(")):]
        for undone in ('removeEventListener("scroll"', 'removeEventListener("resize"', "grows.disconnect()", "delete window.__cwAlmanac", "of ground) el.remove()", ".moon, .ph"):
            self.assertIn(undone, away)

    def test_no_rule_looks_inside_the_page_or_a_day(self):
        """A :has() on the body or on a day makes the browser look again on every key, in every style."""
        self.assertNotRegex(read("static/almanac.css"), r"(?:body|html|#days|\.entries|\.day):has\(")

    def test_nothing_is_loaded_from_elsewhere(self):
        for path in ("static/almanac.css", "src/almanac.js"):
            for url in re.findall(r"https?://[^\s\"')]+", read(path)):
                self.assertTrue(url.startswith("http://www.w3.org/"), url)


if __name__ == "__main__":
    unittest.main()
