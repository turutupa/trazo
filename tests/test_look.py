"""The look (Settings → Look): both pages set it before anything is drawn, it is kept on disk, and every glow of the
Terminal can be read."""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
read = lambda path: (ROOT / path).read_text(encoding="utf-8")


def glows():
    """{(tone, glow): {name: colour}} as static/terminal.css gives them: amber light first, the others over it."""
    css, out = read("static/terminal.css"), {}
    for sel, body in re.findall(r'^:is\(html, \.set-pv\)\[data-style="terminal"\]([^{]*)\{([^}]*)\}', css, re.M):
        tone = (re.search(r'data-tone="(\w+)"', sel) or [0, "light"])[1]
        glow = (re.search(r'data-glow="(\w+)"', sel) or [0, "amber"])[1]
        under = out.get((tone, "amber")) or out.get(("light", "amber"), {})
        out[tone, glow] = {**under, **dict(re.findall(r"--([\w-]+): (#\w{6})", body))}
    return out


def contrast(a, b):
    def light(c):
        v = [int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        r, g, b = (x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in v)
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    hi, lo = sorted((light(a), light(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


class Look(unittest.TestCase):
    def test_it_is_set_before_the_styles_load(self):
        for page in ("static/index.html", "desktop/ui/index.html"):
            head = read(page).split("<style", 1)[0].split('rel="stylesheet"', 1)[0]
            for name in ("theme", "style", "tone", "glow"):
                self.assertRegex(head, rf"\b{name}\b", f"{page} does not set data-{name} first")

    def test_it_is_kept_on_disk(self):
        import server
        for key in ("diary.theme", "diary.style", "diary.terminal"):
            self.assertIn(key, server.PREF_KEYS)
            self.assertIn(f'"{key}"', read("src/app.js"))

    def test_the_colours_of_modern(self):
        css = read("static/style.css")
        light, dark, auto = {}, {}, {}
        for sel, body in re.findall(r"^ *([^{}\n]*)\{([^{}]*)\}", css, re.M):
            for want, out in ((":root, html[data-theme=\"light\"]", light), ('html[data-theme="dark"], ', dark), ('html[data-theme="auto"]', auto)):
                if sel.strip().startswith(want):
                    out.update(re.findall(r"--([\w-]+): ([^;]+);", body))
        self.assertEqual(dark, auto)              # the same evening, chosen or followed
        self.assertEqual(set(light) - {"serif", "sans"}, set(dark))
        for name, c in (("light", light), ("dark", dark)):
            for ink, grounds in {"ink0": "card-today card tint sel pop", "past0": "card tint sel pop", "muted": "paper card card-today tint pop well",
                                 "accent": "paper card card-today pop", "tag": "tint", "on-accent": "accent"}.items():
                for g in grounds.split():
                    self.assertGreaterEqual(contrast(c[ink], c[g]), 4.5, f"{name}: --{ink} on --{g}")

    def test_the_block_cursor_is_as_wide_as_its_letter(self):
        rules = re.findall(r"([^{}]*\.cm-fat-cursor[^{}]*)\{([^}]*)\}", read("static/terminal.css"))
        self.assertTrue(rules)
        for sel, body in rules:
            if "width" in body:      # wider than an i or an l, it would hide the next letter
                self.assertIn(".cw-no-letter", sel)

    def test_a_change_of_look_reaches_every_window_and_keeps_the_place(self):
        src = read("src/app.js")
        heard = re.search(r'addEventListener\("storage",.*', src).group(0)
        for key in ("diary.style", "diary.theme", "diary.terminal"):
            self.assertIn(f'"{key}"', heard)
        self.assertIn("showLook()", heard)
        show = src[src.index("function showLook()"):src.index('addEventListener("storage"')]
        # what is in view is noted before the page is laid out anew, and never the card last written in
        self.assertLess(show.index("spotInView()"), show.index("applyLook()"))
        self.assertIn("keepPlace(spot", show)
        self.assertNotIn("landing(", show)
        # stored at once: of two choices in the same moment the last one wins
        switch = src[src.index("function switchLook("):src.index("function showLook()")]
        self.assertLess(switch.index("setPref(key, v)"), switch.index("startViewTransition"))

    def test_a_terminal_heading_moves_nothing_when_its_marks_show(self):
        css = read("static/terminal.css")
        body = lambda sel: re.search(re.escape(sel) + r" \{([^}]*)\}", css).group(1)
        # the room of the # marks is kept free with and without them, so the words break at the same places
        self.assertIn("padding: 0 var(--hm) 0 0 !important", body(".cm-line.cm-h"))
        raw = body(".cm-line.cm-h.cm-h-raw")
        self.assertIn("padding: 0 0 0 var(--hm) !important", raw)
        self.assertIn("text-indent: calc(-1 * var(--hm))", raw)
        self.assertRegex(body(".cm-h-mark"), r"[; ]width: var\(--hm\)")

    def test_a_date_without_room_in_its_frame_is_shortened(self):
        self.assertIn("attr(data-short)", read("static/terminal.css"))
        self.assertIn("dataset.short = compactDate(date)", read("src/app.js"))

    def test_every_rule_of_the_terminal_asks_for_it(self):
        css = re.sub(r"/\*.*?\*/", "", read("static/terminal.css"), flags=re.S)
        tops, depth, at = [], 0, 0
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
            self.assertTrue('data-style="terminal"' in sel or sel.startswith("@media"), sel)

    def test_text_is_readable_in_every_glow(self):
        looks = glows()
        self.assertEqual(len(looks), 8)
        for look, c in looks.items():
            for text, grounds in {"ink0": ("desk", "desk2", "tint", "sel"), "past0": ("desk", "desk2", "tint", "sel"),
                                  "muted": ("desk", "desk2", "tint"), "accent": ("desk", "desk2", "tint"),
                                  "on-accent": ("accent", "muted")}.items():
                for ground in grounds:
                    self.assertGreaterEqual(contrast(c[text], c[ground]), 4.5, f"{look}: {text} on {ground}")


if __name__ == "__main__":
    unittest.main()
