"""Loom (Settings → Look): its words can be read on the cloth, its rules touch no other style, and the figure of a day counts
that day."""
import json
import re
import subprocess
import tempfile
import unittest

from test_look import ROOT, contrast, read

DYES = ["madder", "indigo", "walnut"]


def colours():
    """{(light|dark, dye): {name: colour}} as static/loom.css and the opening block give them."""
    out = {(tone, dye): {} for tone in ("light", "dark") for dye in DYES}
    for path in ("static/loom.css", "static/index.html"):
        for dark, dye, body in re.findall(r'^\s*(?::is\(html, \.lm-pv\)|html)\[data-style="loom"\](\[data-tone="dark"\])?(?:\[data-dye="(\w+)"\])? \{([^}]*)\}', read(path), re.M):
            for (tone, d), c in out.items():
                if (tone == "dark" or not dark) and dye in ("", d):
                    c.update(re.findall(r"--([\w-]+): (#\w{6})", body))
    return out


def mix(a, b, part):
    """color-mix(in srgb, a, b part)"""
    return "#" + "".join(f"{round(int(a[i:i + 2], 16) * (1 - part) + int(b[i:i + 2], 16) * part):02x}" for i in (1, 3, 5))


def run(script):
    with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
        f.write(script)
        f.flush()
        out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
    if out.returncode:
        raise AssertionError(out.stderr)
    return json.loads(out.stdout)


def node(script):
    """What the script prints, with everything src/loom.js exports at hand as L."""
    return run(f"""globalThis.MutationObserver = class {{}}; globalThis.document = {{ documentElement: {{ style: {{}} }} }};
      const L = await import({json.dumps((ROOT / "src/loom.js").as_uri())}); console.log(JSON.stringify({script}));""")


class Loom(unittest.TestCase):
    def test_it_is_kept_and_heard_like_the_other_choices(self):
        import server
        self.assertIn("diary.loom", server.PREF_KEYS)
        src = read("src/app.js")
        self.assertIn('"diary.loom"', re.search(r'addEventListener\("storage",.*', src).group(0))
        self.assertIn('"diary.loom"', re.search(r"PREF_KEYS = .*", src).group(0))

    def test_every_rule_asks_for_it(self):
        css = re.sub(r"/\*.*?\*/", "", read("static/loom.css"), flags=re.S)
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
            self.assertTrue('[data-style="loom"]' in sel or sel.startswith("@media"), sel)
        for body in re.findall(r"@media[^{]*\{\s*([^{]*)\{", css):
            self.assertIn('[data-style="loom"]', body)

    def test_no_rule_looks_inside_the_page_or_a_day(self):
        """A :has() on the body or on a day makes the browser look again on every key, in every style."""
        self.assertNotRegex(read("static/loom.css"), r"(?:body|html|#days|\.entries|\.day):has\(")

    def test_text_is_readable_in_every_dye(self):
        for (tone, dye), c in colours().items():
            shade = (0.09, "#462400") if tone == "light" else (0.38, "#140600")       # the light over the cloth, at its darkest (--light)
            cloth = {"the cloth": c["yarn"], "the cloth in the corner": mix(c["yarn"], shade[1], shade[0]), "the page's colour": c["desk"], "the bare warp": c["o-warp"]}
            pole = "#000000" if tone == "light" else "#ffffff"
            inks = {"ink": c["ink0"], "ink, strong": mix(c["ink0"], pole, 0.65), "ink, soft": mix(c["ink0"], c["desk"], 0.2),
                    "past": c["past0"], "past, soft": mix(c["past0"], c["desk"], 0.15), "muted": c["muted"], "accent": c["accent"], "voice": c["voice"]}
            for name, ink in inks.items():
                for where, ground in {**cloth, "leaf": c["leaf"], "a dyed band": mix(c["yarn"], c["wool"], 0.13)}.items():
                    if where == "the cloth in the corner" and tone == "dark":
                        continue            # (darker than the cloth: only easier to read there)
                    self.assertGreaterEqual(contrast(ink, ground), 4.5, f"{tone} {dye}: {name} on {where}")
            for name in ("ink", "ink, soft", "past", "past, soft"):
                self.assertGreaterEqual(contrast(inks[name], c["sel"]), 4.5, f"{tone} {dye}: {name} on a selection")
            for text, ground in (("ink0", "chosen"), ("muted", "chosen"), ("accent", "chosen"), ("muted", "tint"), ("accent", "tint"), ("tag", "tint"),
                                 ("on-accent", "accent"), ("bzink", "bz1"), ("bzink", "o-warp")):
                self.assertGreaterEqual(contrast(c[text], c[ground]), 4.5, f"{tone} {dye}: {text} on {ground}")

    def test_the_dye_is_one_of_three_and_is_there_from_the_first_paint(self):
        look, app, rust = read("src/look.js"), read("src/app.js"), read("desktop/src/main.rs")
        self.assertEqual(node("L.DYES.map(([d]) => d)"), DYES)
        # whatever is stored, only one of the three comes out, and choosing one keeps the rest
        load = re.search(r"export function loadLoom\(\) \{.*?\n\}", look, re.S).group(0).replace("export ", "")
        self.assertEqual(run(f"let stored; const WEAVES = [], volume = () => .5, DYES = {json.dumps([[d] for d in DYES])}; {load} console.log(JSON.stringify([{{}}, {{ dye: 'indigo' }}, {{ dye: 'plaid' }}, {{ dye: 7 }}].map((t) => {{ stored = () => t; return loadLoom().dye; }})));"),
                         ["madder", "indigo", "madder", "madder"])
        self.assertIn("{ ...loadLoom(), dye: v }", app)
        self.assertIn('chosen("diary.loom", "dye", &["madder", "indigo", "walnut"])', rust)
        # both pages know it before anything is drawn
        web, desktop = read("static/index.html"), read("desktop/ui/index.html")
        self.assertIn('JSON.parse(get("diary.loom")).dye || "madder"', web[:web.index("</script>")])
        self.assertIn('window.__cwDye || "madder"', desktop[:desktop.index("</script>")])
        self.assertIn('"loom"', web[:web.index("</script>")])
        # the title bar, the browser's bar and what the cloth lies on are one colour; the window's first colour is the bare warp
        for (tone, dye), c in colours().items():
            self.assertEqual(node(f"L.ground('{dye}')")[tone == "dark"], c["bz1"])
            self.assertIn("0x" + c["bz1"][1:], rust)
        for tone in ("light", "dark"):
            warp = colours()[tone, "madder"]["o-warp"]
            self.assertIn(f"(0x{warp[1:3]}, 0x{warp[3:5]}, 0x{warp[5:]})", rust)

    def test_the_rings_of_a_day_add_up_to_it(self):
        rings = node("Array.from({ length: 31 }, (_, i) => L.ringsOf(i + 1))")
        self.assertEqual([sum(r) for r in rings], list(range(1, 32)))
        self.assertEqual(len({tuple(r) for r in rings}), 31)

    def test_the_words_keep_clear_of_the_fades(self):
        """Where the cursor may go (src/look.js) lies inside what the cloth leaves uncovered (static/loom.css)."""
        css, look = read("static/loom.css"), read("src/look.js")
        # the veil begins 4 px above the window and ends 4 px below it
        top = int(re.search(r"--cut: linear-gradient\(#000 \d+px, transparent (\d+)px", css).group(1)) - 4
        low = int(re.search(r"--foot: (\d+)px", css).group(1)) + int(re.search(r"transparent calc\(100% - var\(--foot\) - (\d+)px\)", css).group(1)) - 4
        margins = re.search(r"margins: \{ top: (\d+), bottom: (\d+) \}", look[look.index("LOOM = "):])
        self.assertGreaterEqual(int(margins.group(1)), top)
        self.assertGreaterEqual(int(margins.group(2)), low)
        self.assertIn(f"scroll-padding: {margins.group(1)}px 0 {margins.group(2)}px", css)

    def test_the_thread_of_the_opening_stays_at_the_edge_of_the_cloth(self):
        """One number moves both, or the browser may draw them a frame apart."""
        web = read("static/index.html")
        start = web.index("/* The Loom style:")
        block = web[start:web.index("</style>", start)]
        self.assertIn("clip-path: inset(var(--o-y) 0 0)", block)
        self.assertIn("top: var(--o-y)", block)
        self.assertEqual(re.findall(r"@keyframes (\S+)", block), ["o-weave"])

    def test_it_leaves_nothing_behind(self):
        src = read("src/loom.js")
        away = src[src.index("} else {", src.index("export function showLoom(")):]
        for undone in ('removeEventListener("scroll"', 'removeEventListener("resize"', "grown.disconnect()", "of parts) el.remove()", "root.removeProperty(name)", ".day h2 .lm-fig"):
            self.assertIn(undone, away)

    def test_it_has_no_sound(self):
        self.assertIn('box.classList.toggle("away", !framed() || loom()); box.inert = !framed() || loom();', read("src/app.js"))
        self.assertIn("{ on: terminal() && t.on,", read("src/look.js"))

    def test_nothing_is_loaded_from_elsewhere(self):
        for path in ("static/loom.css", "src/loom.js"):
            for url in re.findall(r"https?://[^\s\"')]+", read(path)):
                self.assertTrue(url.startswith("http://www.w3.org/"), url)


if __name__ == "__main__":
    unittest.main()
