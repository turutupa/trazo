"""Moving the cursor moves nothing else: what decides a line's height, and where j and k go, never asks where the cursor is."""
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
read = lambda path: (ROOT / path).read_text(encoding="utf-8")


class Steady(unittest.TestCase):
    def test_a_blank_line_is_as_tall_with_the_cursor_on_it(self):
        gap = read("src/gap.js")
        rule = gap[gap.index("export function gapUnder("):gap.index("// ---------------- Enter and Backspace")]
        self.assertIn("blankLines(doc, opened)", rule)           # it is given the words and the lines opened to write on, and nothing else
        for word in ("editing", "focus", "picked", "inPick", "selection", "view"):
            self.assertNotIn(word, re.sub(r"//.*", "", rule))
        self.assertIn("if (cls) b.add(line.from, line.from, lineDeco(cls));", read("src/app.js"))

    def test_an_opened_line_is_drawn_as_it_will_be_with_words(self):
        """The rule itself, run on runs of blank lines (what Enter does with it: test_gap.py). Blank lines between texts:
        the first is the gap, the others are full lines. A line opened to write on, and the last of an entry, stand where
        they do with a letter on them, and so does everything under them."""
        gap = read("src/gap.js")
        rule = gap[gap.index("export function gapUnder("):gap.index("// ---------------- Enter and Backspace")].replace("export ", "")
        script = """
          const QUOTE = /^> /, feelCard = () => null, empty = (l) => !l.text.trim(), host = { plainLine: (t) => !!t.trim() && !/^[#>]/.test(t) };
          const docOf = (ls) => { let at = 0; const rows = ls.map((text) => { const from = at; at += text.length + 1; return { text, from }; }); return { lines: ls.length, line: (n) => rows[n - 1] }; };
          const L = 31, bad = [];
          // opened: the numbers of such lines
          const kinds = (ls, opened) => { const doc = docOf(ls), f = blankLines(doc, opened.map((n) => doc.line(n).from)); return ls.map((t, i) => (t ? "" : f(i + 1).split(" ")[0] || "line")); };
          for (const G of [0, 14, 72]) {
            const blank = G || L;                             // a gap of nothing: a blank line is a full line
            const tops = (ls, opened = []) => { const doc = docOf(ls), at = opened.map((n) => doc.line(n).from), k = kinds(ls, opened); let y = 0; return ls.map((t, i) => {
              const para = t ? i && !/^#/.test(t) && gapUnder(doc, i, at) : k[i] === "cm-para", here = y + (para ? G : 0);
              y = here + (k[i] === "cm-blank" ? blank : L); return here; }).concat(y); };
            for (const above of ["Words.", "## Heading", "> quote"]) for (let n = 1; n <= 6; n++) for (const below of [[], ["More.", "And more."], ["", "More."], ["# More"]]) {
              const ls = [above, ...Array(n).fill(""), ...below];
              const old = kinds([above, ...Array(n).fill(""), "More."], []).slice(1, -1).join();
              if (old !== "cm-blank" + ",line".repeat(n - 1)) bad.push(["between", above, n, old]);
              for (let k = 2; k <= n + 1; k++) {
                const with_ = [...ls]; with_[k - 1] = "x";
                if (tops(ls, [k]).join() !== tops(with_).join()) bad.push(["letter", G, above, n, below, k]);
              }
              if (!below.length) { const with_ = [...ls]; with_[n] = "x"; if (tops(ls).join() !== tops(with_).join()) bad.push(["the last line", G, above, n]); }
            }
          }
          console.log(JSON.stringify(bad));
        """
        with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
            f.write(rule + script); f.flush()
            out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
        self.assertEqual(out.stdout.strip(), "[]", out.stderr)
        self.assertIn(":root[data-no-gap] { --blank: var(--L); }", read("static/style.css"))
        self.assertIn('toggleAttribute("data-no-gap", !text.para)', read("src/app.js"))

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
        self.assertNotIn("hide", marks)                           # there on every line, seen or not
        self.assertIn("margin-left: calc(-1 * (var(--n) + var(--off)) * var(--adv)); margin-right: calc(var(--off) * var(--adv));", css)
        self.assertIn("letter-spacing: calc(var(--adv) - 1ch)", css)
        self.assertRegex(css, r"\.cm-md-off \{[^}]*color: transparent")

    def test_marks_show_only_around_the_piece_the_cursor_touches(self):
        src = read("src/app.js")
        marks = src[src.index("function inlineMarks("):src.index("// Where a line's own words start")].replace("export ", "")
        script = """
          import { markPieces } from "MARKS";
          const linkSpans = () => [], markOf = {}, Decoration = { mark: (o) => o }, mdMark = (cls, v) => ({ md: cls, ...v });
          const seen = (text, ...heads) => { const out = []; inlineMarks({ add: (a, z, d) => { if (d.md && !d.md.includes("cm-md-off")) out.push(text.slice(a, z) + a); } }, text, 0, heads, true); return out.join(" "); };
          const t = "a **bold** and *thin*, ***both***";
          console.log(JSON.stringify([seen(t), seen(t, 0), seen(t, 5), seen(t, 2), seen(t, 10), seen(t, 11), seen(t, 17), seen(t, 5, 17), seen("**a *b* c**", 3), seen("**a *b* c**", 6)]));
        """.replace("MARKS", (ROOT / "src/marks.js").as_uri())
        with tempfile.NamedTemporaryFile("w", suffix=".mjs") as f:
            f.write(script + marks); f.flush()
            out = subprocess.run(["node", f.name], capture_output=True, text=True, timeout=20)
        bold, thin = "**2 **8", "*15 *20"
        self.assertEqual(json.loads(out.stdout or "null"), ["", "", bold, bold, bold, "", thin, f"{bold} {thin}", "**0 **9", "**0 *4 *6 **9"], out.stderr)

    def test_vims_line_floats_over_the_page(self):
        self.assertRegex(read("static/style.css"), r"\.cm-panels-bottom \{ position: fixed;")

    def test_the_lit_date_is_the_cursors_day_until_the_wheel(self):
        src = read("src/app.js")
        self.assertIn("framed() && !byHand && focusedEntry()", src)
        self.assertIn("pin = null; byHand = true;", src)


if __name__ == "__main__":
    unittest.main()
