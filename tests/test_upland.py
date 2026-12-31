"""Upland (Settings → Look): its words can be read on every part of the sky and on the hills, its rules touch no other style,
and its birds, its seasons and its light are worked out right."""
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

from test_almanac import mix
from test_look import ROOT, contrast, read
from test_writing import ESBUILD, browser

DUSKS = ["northern", "lastlight", "spruce", "umber"]
VIEWS = ["pines", "moor", "coast", "valley", "tarn"]
HILLS = ("f1", "f1b", "f2", "f2b", "f3", "f3b")
# Moor's and Coast's drawing (sha256, first 16 hex) at a few widths, and the trees of Pinewood's middle and near hills that
# stand after their first outline, as they were drawn before Valley and Tarn came (commit 99babc0), with the sun at 86 % of
# the width and the gradients named "ft"
WIDTHS = (420, 760, 980, 1300, 1900)
BEFORE = {
    "moor 420": "1ca4cdb27cb4d7f0", "coast 420": "6c06e18ee550598d", "pines 2 420": "de63e0dfe4c1bc2a", "pines 3 420": "b84e11fabac79d42",
    "moor 760": "f09b89699e7237ab", "coast 760": "0d53ebc4e5266da7", "pines 2 760": "d45ce2ed6b8b95c3", "pines 3 760": "99ebafaf4e072e87",
    "moor 980": "0383e7b78ff33565", "coast 980": "a2016feb8e55afd1", "pines 2 980": "ddffaa2ad9a7814f", "pines 3 980": "8509ce85c843398e",
    "moor 1300": "9fbdb4938424851e", "coast 1300": "33446016296d9462", "pines 2 1300": "e80fddad9cae5b59", "pines 3 1300": "9ed5bf08a439225a",
    "moor 1900": "6f8c16e83bdfd6b8", "coast 1900": "4e30e042653eacb9", "pines 2 1900": "a35a2fe28a25ce10", "pines 3 1900": "c42e2ee56e5dd0d6",
}
# every point of every outline in a drawing, in its own coordinates (what stands in a group moved elsewhere is left out)
POINTS = """((svg) => {
  const ARGS = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, Z: 0 }, out = [];
  for (const [, d] of svg.replace(/<g transform[^>]*>.*?<\\/g>/gs, "").matchAll(/ d="([^"]+)"/g)) {
    const t = d.match(/[a-zA-Z]|-?(?:\\d+\\.?\\d*|\\.\\d+)/g);
    let x = 0, y = 0, sx = 0, sy = 0, c = "M", i = 0;
    while (i < t.length) {
      if (/[a-zA-Z]/.test(t[i])) { c = t[i++]; if (/z/i.test(c)) { x = sx; y = sy; continue; } }
      const C = c.toUpperCase(), rel = c !== C, n = t.slice(i, i + ARGS[C]).map(Number); i += ARGS[C];
      if (C === "H") x = rel ? x + n[0] : n[0];
      else if (C === "V") y = rel ? y + n[0] : n[0];
      else for (let k = 0; k < n.length; k += 2) { const p = [rel ? x + n[k] : n[k], rel ? y + n[k + 1] : n[k + 1]]; if (k + 2 < n.length) out.push(p); else [x, y] = p; }
      out.push([x, y]);
      if (C === "M") { sx = x; sy = y; c = rel ? "l" : "L"; }
    }
  }
  return out;
})"""


def colours():
    """{light, northern, lastlight, spruce, umber: {name: colour}} as static/upland.css gives them, in winter."""
    out = {look: {} for look in ["light", *DUSKS]}
    for dark, dusk, body in re.findall(r'^:is\(html, \.upl-pv\)\[data-style="upland"\](\[data-tone="dark"\])?(?:\[data-dusk="(\w+)"\])? \{([^}]*)\}', read("static/upland.css"), re.M):
        for look in [dusk] if dusk else DUSKS if dark else out:
            out[look].update(re.findall(r"--([\w-]+): (#\w{6})", body))
    return out


def rgb(css):
    """"rgb(194, 170, 144)" as "#c2aa90"."""
    return "#" + "".join(f"{int(v):02x}" for v in re.findall(r"\d+", css)[:3])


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
        self.assertEqual(node("[U.DUSKS, U.VIEWS].map((l) => l.map(([k]) => k))"), [DUSKS, VIEWS])
        self.assertEqual(node("U.VIEWS.map(([, name]) => name)"), ["Pinewood", "Moor", "Coast", "Valley", "Tarn"])
        # whatever is stored, only names that there are come out, and choosing one keeps the other
        load = look[look.index("export function loadUpland"):look.index("export function applyLook")].replace("export ", "")
        got = node("(() => { const { VIEWS, DUSKS } = U; let stored; " + load + " return [{}, { night: 'umber' }, { night: 'noon', view: 'coast' }, { night: 7, view: 'city' }, { view: 'tarn' }, { view: 'valley', night: 'spruce' }].map((t) => { stored = () => t; return loadUpland(); }); })()")
        self.assertEqual(got, [{"view": "pines", "night": "northern"}, {"view": "pines", "night": "umber"}, {"view": "coast", "night": "northern"}, {"view": "pines", "night": "northern"},
                               {"view": "tarn", "night": "northern"}, {"view": "valley", "night": "spruce"}])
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

    def test_the_line_being_written_keeps_clear_of_the_sky_and_the_haze(self):
        """Where the cursor may go (src/look.js) lies inside what the sky leaves uncovered (static/upland.css)."""
        css, look = read("static/upland.css"), read("src/look.js")
        top, low = int(re.search(r"--vt: (\d+)px", css).group(1)) + 34, int(re.search(r"--vb: \d+px; --vm: \d+px; --vh: (\d+)px", css).group(1))
        margins = re.search(r"margins: \{ top: (\d+), bottom: (\d+) \}", look[look.index("UPLAND = "):])
        self.assertGreaterEqual(int(margins.group(1)), top)
        self.assertGreaterEqual(int(margins.group(2)), low)
        self.assertIn(f"scroll-padding: {margins.group(1)}px 0 {margins.group(2)}px", css)

    def test_lists_in_the_high_views_fades_a_line_whole(self):
        """Notes' words end higher in Valley and Tarn, over a leaf that runs on behind the rock: their fade is a line tall
        (48 px, more than a heading's 36) and runs to the very end, so that the last line is dimmed whole and not cut in half
        where a short fade had already ended."""
        rule = re.search(r'html\[data-style="upland"\]\[data-walls\] \.kp-scroll \{ bottom: 130px; -webkit-mask: (linear-gradient\([^;]*\)); mask: (linear-gradient\([^;]*\)); \}', read("static/kept.css"))
        self.assertIsNotNone(rule)
        self.assertEqual(rule.group(1), rule.group(2))
        tall = re.fullmatch(r"linear-gradient\(var\(--kp-top\), #000 calc\(100% - (\d+)px\), transparent\)", rule.group(1))
        self.assertIsNotNone(tall, rule.group(1))
        self.assertGreaterEqual(int(tall.group(1)), 48)

    def test_the_line_being_written_keeps_clear_of_the_mountains(self):
        """A mountain stands higher than a hill. The words that scroll on go behind it; the line being written stays above it."""
        css, look = read("static/upland.css"), read("src/look.js")
        cap = int(re.search(r"export const CAP = (\d+);", read("src/mountains.js")).group(1))
        haze, pad = map(int, re.search(r'\[data-walls\] \{ --vm: \d+px; --vh: (\d+)px; scroll-padding: 56px 0 (\d+)px;', css).groups())
        low = int(re.search(r"const WALLS = .*margins: \{ top: 56, bottom: (\d+) \}", look).group(1))
        self.assertLess(cap, low)
        self.assertGreaterEqual(low, haze)
        self.assertEqual(pad, low)
        self.assertIn("(root.walls ? WALLS : ROOMS[root.style] || MODERN)", look)
        # and nothing that is drawn over the words' column stands higher than the line being written may go. Beside them, where
        # the window is wide, a wall may rise higher: that it does is checked too
        got = node("""[420, 760, 980, 1300, 1600, 1900, 2560].flatMap((w) => [712, 900].flatMap((h) => U.VIEWS.map(([v]) => {
          const side = Math.max(0, (w - 720) / 2), left = side + (w <= 560 ? 36 : 58), right = w - side - (w <= 560 ? 78 : Math.max(52, 100 - side));
          const P = %s(U.foot(w, v, Math.round(right + 35), "ft", Math.round(side + 4), Math.round(Math.min(400, h * .38) / 10) * 10));
          return [v, w, h, Math.round(Math.max(...P.filter(([x]) => x > left && x < right).map(([, y]) => U.H - y))), Math.round(Math.max(...P.map(([, y]) => U.H - y)))];
        })))""" % POINTS)
        for view, w, h, over, top in got:
            self.assertLess(over, low, f"{view} at {w}x{h}")
        tall = {(v, w): top for v, w, h, _, top in got if h == 900}
        self.assertGreater(tall["valley", 1300], low)
        self.assertGreater(tall["tarn", 1300], low)

    def test_a_page_at_its_end_goes_on_to_the_new_end_in_the_mountains(self):
        """The words end higher in a mountain view. Switched to from the hills, the page scrolls on, or what stands last on it
        would be left in the haze. Everywhere else a switch of view moves nothing."""
        src = read("src/app.js")
        body = src[src.index("function showLook() {"):src.index("// chosen in another window of the diary")]
        run = """((was, now, y) => {
          const root = { ...was }, document = { documentElement: { dataset: root } }, scrollY = y, went = [];
          const scrollRange = () => 1000 + (root.walls ? 48 : 0), spotInView = () => () => "spot", keepPlace = (place) => went.push(place()), applyLook = () => { delete root.walls; Object.assign(root, now); };
          const no = () => {}, renderLook = no, renderKeys = no, gapLabel = no, stopGlide = no, buildRail = no, requestAnimationFrame = no, allViews = () => [], move = { update: no }, first = null; let pin;
          %s
          return [showLook(), went];
        })""" % body
        hills, wall, other = '{ style: "upland" }', '{ style: "upland", walls: "1" }', '{ style: "loom" }'
        got = node("[%s].map((a) => (%s)(...a))" % (", ".join(f"[{a}, {b}, {y}]" for a, b, y in [(hills, wall, 1000), (hills, wall, 300), (hills, hills, 1000), (wall, hills, 1048), (wall, wall, 1048), (other, wall, 1000), (other, hills, 1000)]), run))
        self.assertEqual(got, [[False, [1048]], [False, ["spot"]], [False, []], [False, []], [False, []], [True, [1048]], [True, ["spot"]]])

    def test_the_views_are_drawn_whole_at_every_width(self):
        """Every number in the drawing is one, no two gradients share a name, every gradient it uses is there, and it is no
        heavier than four times the Pinewood."""
        got = node("U.VIEWS.map(([v]) => [380, 420, 760, 980, 1300, 1900, 2560].map((w) => { const s = U.foot(w, v, w - 100, 'x', Math.max(0, (w - 720) / 2), 340), ids = [...s.matchAll(/ id=\"(\\w+)\"/g)].map((m) => m[1]); return [v, w, /NaN|undefined|Infinity/.test(s), ids.length - new Set(ids).size, [...s.matchAll(/url\\(#(\\w+)\\)/g)].filter((m) => !ids.includes(m[1])).length, s.length, s.startsWith('<svg class=\"hills')]; })).flat()")
        pines = {w: n for v, w, *_, n, _ in got if v == "pines"}
        self.assertEqual({v for v, *_ in got}, set(VIEWS))
        for view, w, broken, twice, missing, size, hills in got:
            self.assertEqual((broken, twice, missing, hills), (False, 0, 0, True), f"{view} at {w}")
            self.assertLess(size, 4 * pines[w], f"{view} at {w}")

    def test_moor_and_coast_are_drawn_as_before_and_pinewood_only_grows_denser(self):
        """Moor and Coast are the same drawing, number for number. Pinewood keeps every tree it had, and its far ridge and its
        middle and near hills now carry woods of their own, drawn into their outlines."""
        got = node("""await (async () => { const { createHash } = await import("crypto"), h = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16), out = {}, edges = {};
          for (const w of %s) { const sx = Math.round(w * .86);
            for (const v of ["moor", "coast"]) out[`${v} ${w}`] = h(U.foot(w, v, sx, "ft"));
            const ds = [...U.foot(w, "pines", sx, "ft").matchAll(/<path d="([^"]*)" fill="url\\(#ft([123])\\)"/g)];
            for (const [, d, i] of ds) { edges[`${i} ${w}`] = d.slice(0, d.indexOf("H-6Z")).split("L").length; if (i !== "1") out[`pines ${i} ${w}`] = h(d.slice(d.indexOf("H-6Z") + 4)); } }
          return [out, edges]; })()""" % list(WIDTHS))
        before, edges = got
        self.assertEqual(before, BEFORE)
        for w in WIDTHS:
            for i in "123":
                # (a bare outline has a point every 6 px, and every tree in it adds a handful)
                self.assertGreater(edges[f"{i} {w}"], 2 * (w / 6 + 3), f"hill {i} at {w}")

    def test_the_last_light_lies_lower_than_the_words(self):
        """--ember is brighter than words can stand on: it has all but run out where the haze begins to
        lie on them (--vh)."""
        css = read("static/upland.css")
        half, up = map(int, re.search(r"radial-gradient\(ellipse 620px (\d+)px at [^,]*calc\(100% - (\d+)px\), var\(--ember\)", css).groups())
        begin = int(re.search(r"--vh: (\d+)px", css).group(1))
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
                       "of ground) el.remove()", '".ubirds")', "delete root().dataset.season", "delete root().dataset.lit", "delete root().dataset.walls"):
            self.assertIn(undone, away)

    def test_no_rule_looks_inside_the_page_or_a_day(self):
        """A :has() on the body or on a day makes the browser look again on every key, in every style."""
        self.assertNotRegex(read("static/upland.css"), r"(?:body|html|#days|\.entries|\.day)[^\s{,]*:has\(")

    def test_nothing_is_loaded_from_elsewhere(self):
        for path in ("static/upland.css", "src/upland.js", "src/mountains.js"):
            for url in re.findall(r"https?://[^\s\"')]+", read(path)):
                self.assertTrue(url.startswith("http://www.w3.org/"), url)


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class UplandInThePage(unittest.TestCase):
    """The real page, headless (tests/upland.mjs): made-up days, every view at four window sizes, and every night."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        app, diary = Path(cls.tmp.name) / "app", Path(cls.tmp.name) / "diary"
        shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
        for name in ("server.py", "ai_engine.py", "catalog.json"):
            shutil.copy(ROOT / name, app)
        # (more than a window of words, so that the page has an end to scroll to)
        for day in ("2025-11-03", "2025-11-04", "2025-11-06", "2025-11-07"):
            (diary / day[:4]).mkdir(parents=True, exist_ok=True)
            (diary / day[:4] / f"{day}.md").write_text("\n\n".join(f"A made-up line {i} of the {day}, long enough to wrap once in a narrow window." for i in range(6)) + "\n", encoding="utf-8")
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
        done = subprocess.run(["node", str(ROOT / "tests/upland.mjs"), browser(), f"http://127.0.0.1:{port}"],
                              capture_output=True, text=True, encoding="utf-8", timeout=120)        # (upland.mjs gives up before that, and takes its browser along)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.got = json.loads(done.stdout)

    def test_every_view_is_drawn_and_the_words_end_clear_of_it(self):
        css = read("static/upland.css")
        hills, walls = (int(re.search(at, css).group(1)) for at in (r"\n  scroll-padding: 56px 0 (\d+)px", r"\[data-walls\] \{[^}]*scroll-padding: 56px 0 (\d+)px"))
        self.assertEqual(len(self.got["ends"]), 20)
        for at, end in self.got["ends"].items():
            mountain = at.split()[0] in ("valley", "tarn")
            self.assertEqual((end["walls"], end["drawn"]), ("1", "hills walls") if mountain else ("", "hills"), at)
            self.assertEqual(end["wide"], int(at.split()[1]), at)
            # at the end of the page the last words stand clear of the land, though on the way there they went behind it
            self.assertGreaterEqual(end["gap"], walls if mountain else hills, at)

    def test_the_flying_birds_are_dark_at_night_and_the_birds_by_the_dates_light(self):
        birds = self.got["birds"]
        self.assertEqual(len(birds), 4 + 4 * 4)
        for at, b in birds.items():
            if at.startswith("light"):
                # by day the flying birds are the birds by the dates
                self.assertEqual(b["flying"], b["bird"], at)
            else:
                # at night they are the darkest of the land in that night and season, darker than any of the sky
                self.assertEqual(b["flying"], b["f3b"], at)
                self.assertLess(contrast(rgb(b["flying"]), "#000000"), contrast(rgb(b["sky"]), "#000000"), at)
            # and the birds by the dates keep their own colour, light at night
            self.assertEqual(b["dates"], b["bird"], at)
            if at.startswith("dark"):
                self.assertGreater(contrast(rgb(b["dates"]), rgb(b["sky"])), 4.5, at)
        self.assertEqual({b["dates"] for at, b in birds.items() if at.startswith("dark")}, {"rgb(194, 170, 144)"})

    def test_the_five_views_fit_in_their_row_in_settings(self):
        for w, row in self.got["settings"].items():
            self.assertTrue(row["shown"], w)
            self.assertGreaterEqual(row["room"], 0, w)
            self.assertEqual(row["names"], [[name, True] for name in ("Pinewood", "Moor", "Coast", "Valley", "Tarn")], w)


if __name__ == "__main__":
    unittest.main()
