"""Moving the cursor moves nothing else: what decides a line's height, and where j and k go, never asks where the cursor is."""
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
read = lambda path: (ROOT / path).read_text(encoding="utf-8")


class Steady(unittest.TestCase):
    def test_a_blank_line_is_as_tall_with_the_cursor_on_it(self):
        src = read("src/app.js")
        rule = src[src.index("function blankLines("):src.index("function buildPreview(")]
        self.assertIn("blankLines(doc)", rule)                   # it is given the words and nothing else
        for word in ("editing", "focus", "picked", "inPick", "selection", "view"):
            self.assertNotIn(word, re.sub(r"//.*", "", rule))
        self.assertIn("if (cls) b.add(line.from, line.from, lineDeco(cls));", src)

    def test_the_first_letter_on_a_new_line_moves_nothing(self):
        """The rule itself, run on runs of blank lines: the line written next is as tall before its first letter as after."""
        src = read("src/app.js")
        rule = src[src.index("function blankLines("):src.index("function buildPreview(")]
        script = """
          const plainLine = (t) => !!t.trim() && !/^[#>]/.test(t), QUOTE = /^> /, feelCard = () => null;
          const docOf = (ls) => ({ lines: ls.length, line: (n) => ({ text: ls[n - 1] }) });
          const L = 31, G = 72;
          const tops = (ls) => { const f = blankLines(docOf(ls)); let y = 0; return ls.map((t, i) => {
            const c = t ? (i && (plainLine(ls[i - 1]) || QUOTE.test(ls[i - 1])) ? "cm-para" : "") : f(i + 1), at = y + (c === "cm-para" ? G : 0);
            y += c === "cm-para" ? G + L : c ? G : L; return at; }).concat(y); };
          const bad = [];
          for (const above of ["Words.", "## Heading", "> quote"]) for (let n = 1; n <= 7; n++) for (const below of [[], ["More."]]) {
            if (below.length && n === 1) continue;             // one blank line between two texts is only their gap
            const ls = [above, ...Array(n).fill(""), ...below], at = below.length ? n - 1 : n, was = tops(ls);
            ls[at] = "x"; const now = tops(ls);
            if (was[at] !== now[at] || was.at(-1) !== now.at(-1)) bad.push([above, n, below.length]);
          }
          console.log(JSON.stringify(bad));
        """
        with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
            f.write(rule + script); f.flush()
            out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
        self.assertEqual(out.stdout.strip(), "[]", out.stderr)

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

    def test_a_selection_over_a_link_leaves_it_short(self):
        src = read("src/blocks.js")
        ends = src[src.index("function openAt("):src.index("function buildBlocks(")]
        self.assertIn("vim.visualLine ? [at(vim.sel.anchor)]", ends)       # V: only where it began
        self.assertIn("const inside = open.some((p) => p > a && p < z);", src)

    def test_marks_take_no_room(self):
        src, css = read("src/app.js"), read("static/style.css")
        marks = src[src.index("function inlineMarks("):src.index("// Where a line's own words start")]
        self.assertIn("mdMark(z - a, open, editing)", marks)      # there on every line, seen on the one being written
        self.assertNotIn("hide", marks)
        self.assertIn("--hang: calc(var(--n) * var(--adv) * 1ch)", css)
        self.assertIn("letter-spacing: calc((var(--adv) - 1) * 1ch)", css)
        self.assertIn("margin-left: calc(-1 * var(--hang))", css)

    def test_vims_line_floats_over_the_page(self):
        self.assertRegex(read("static/style.css"), r"\.cm-panels-bottom \{ position: fixed;")

    def test_the_lit_date_is_the_cursors_day_until_the_wheel(self):
        src = read("src/app.js")
        self.assertIn("terminal() && !byHand && focusedEntry()", src)
        self.assertIn("pin = null; byHand = true;", src)


if __name__ == "__main__":
    unittest.main()
