"""Moving the cursor moves nothing else: what decides a line's height, and where j and k go, never asks where the cursor is."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
read = lambda path: (ROOT / path).read_text(encoding="utf-8")


class Steady(unittest.TestCase):
    def test_a_blank_line_is_as_tall_with_the_cursor_on_it(self):
        src = read("src/app.js")
        build = src[src.index("function buildPreview("):src.index("const preview = ")]
        at = build.index('"cm-blank')
        branch = build[build.rindex("} else if (", 0, at):at]
        code = re.sub(r"//.*", "", branch)
        self.assertIn("!t.trim()", code)
        for word in ("editing", "focus", "picked", "inPick", "selection"):
            self.assertNotIn(word, code)

    def test_both_styles_share_one_rule_for_the_gap(self):
        page, tube = read("static/style.css"), read("static/terminal.css")
        for name in (".cm-blank", ".cm-para {"):
            self.assertNotIn(name, tube)
        self.assertIn(".cm-line.cm-para { padding-top: var(--gap); }", page)
        self.assertIn(".sample p + p { margin-top: var(--blank); }", page)       # Settings shows the same gap
        self.assertRegex(page, r"--blank: max\(var\(--gap\), ")                  # never too low for the cursor

    def test_only_the_edge_of_a_card_leads_out_of_it(self):
        src = read("src/app.js")
        step = src[src.index("function nextScreenPos("):src.index("const goalX")]
        self.assertNotIn("=== off ? null", step)
        self.assertIn("?? doc.line(next).from", step)

    def test_a_paragraph_gap_of_nothing_is_kept(self):
        self.assertIn("t[k] === 0 ? 0 :", read("src/app.js"))


if __name__ == "__main__":
    unittest.main()
