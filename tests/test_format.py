"""Bold, italic and struck text: what the keys write (src/marks.js, run in node) and which keys they are in each mode."""
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
read = lambda path: (ROOT / path).read_text(encoding="utf-8")

# each case: text with | (the cursor) or [ ] (a selection), then keys b i s, one after another
SCRIPT = """
import { atCaret, look, restyle, markPieces, unmarked } from "%s";
const KIND = { b: "strong", i: "em", s: "strike" };
const line = (text) => ({ text, links: [], tags: [] });
const write = (t, cs) => { let d = 0; for (const c of cs) { t = t.slice(0, c.from + d) + c.insert + t.slice(c.to + d); d += c.insert.length - (c.to - c.from); } return t; };
const out = CASES.map(([from, keys]) => {
  let t = from.replace(/[|[\\]]/g, ""), p = from.indexOf("|"), a = from.indexOf("["), z = from.indexOf("]") - 1;
  for (const k of keys) {
    const r = p >= 0 ? atCaret(line(t), p, KIND[k]) : restyle(line(t), [[a, z]], KIND[k], !look(line(t), [[a, z]], KIND[k]).on);
    if (!r) continue;
    t = write(t, r.changes); p = p >= 0 ? r.caret : p;
  }
  return p >= 0 ? t.slice(0, p) + "|" + t.slice(p) : t;
});
const drawn = DRAWN.map((t) => markPieces(t, []).filter((x) => x.cls).map((x) => `${x.cls.replace(/cm-/g, "")}: ${t.slice(x.a, x.z)}`));
console.log(JSON.stringify({ out, drawn, plain: DRAWN.map((t) => unmarked(t, [])) }));
"""


@unittest.skipUnless(shutil.which("node"), "needs node")
class Marks(unittest.TestCase):
    def run_js(self, cases=(), drawn=()):
        js = SCRIPT % (ROOT / "src/marks.js").as_uri()
        js = js.replace("CASES", json.dumps([list(c) for c in cases])).replace("DRAWN", json.dumps(list(drawn)))
        done = subprocess.run(["node", "--input-type=module", "-"], input=js, capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def test_what_the_keys_write(self):
        cases = {
            ("say he|llo", "b"): "say **he|llo**",
            ("say **he|llo**", "b"): "say he|llo",
            ("he|llo", "bis"): "~~***he|llo***~~",
            ("so |", "b"): "so **|**",
            ("so |", "bb"): "so |",
            ("so **big|** on", "b"): "so **big**| on",          # at the end: out past the marks
            ("so **big |**", "b"): "so **big** |",              # and a space written last goes along
            ("***both|***", "i"): "***both*|**",
            ("a `co|de` b", "b"): "a `co|de` b",
            ("say[ hello you ]now", "b"): "say **hello you** now",
            ("say [**hello**] now", "b"): "say hello now",
            ("say **[hello]** now", "b"): "say hello now",
            ("**one [two] three**", "b"): "**one** two **three**",
            ("[**one** two]", "b"): "**one two**",
            ("**one [two] three**", "i"): "**one *two* three**",
            ("un[believ]able", "i"): "un*believ*able",
            ("a[bc d]e f", "i"): "*abc de* f",                    # (a*bc d*e would not be read as italics)
        }
        got = self.run_js(cases)["out"]
        for (case, want), is_ in zip(cases.items(), got):
            self.assertEqual(is_, want, case)

    def test_what_is_drawn(self):
        drawn = {
            "***x***": (["em strong: x"], "x"),
            "*a**b*": (["em: a**b"], "a**b"),
            "**a *b* c**": (["strong: a ", "em strong: b", "strong:  c"], "a b c"),
            "*a* `*b*` ~~c~~": (["em: a", "code: *b*", "strike: c"], "a *b* c"),
            "2*3*4 snake_case_name f*ck this sh*t ** x **": ([], "2*3*4 snake_case_name f*ck this sh*t ** x **"),
        }
        got = self.run_js(drawn=drawn)
        for text, pieces, plain in zip(drawn, got["drawn"], got["plain"]):
            self.assertEqual((pieces, plain), drawn[text], text)

    def test_long_lines_stay_quick(self):
        text = "_a *b ~~c " * 1500 + "x* " * 1500
        js = f"""import {{ parseMarks }} from "{(ROOT / "src/marks.js").as_uri()}";
        const t = {json.dumps(text)}, at = performance.now(); parseMarks(t); console.log(performance.now() - at);"""
        done = subprocess.run(["node", "--input-type=module", "-"], input=js, capture_output=True, text=True)
        self.assertLess(float(done.stdout), 250)

    def test_a_line_with_very_many_marks_is_left_as_typed(self):
        """Drawing them all would slow every key down: past 200 styled words the line keeps its plain look."""
        src = read("src/app.js")
        marks = src[src.index("function inlineMarks("):src.index("// Where a line's own words start")]
        js = f"""import {{ markPieces }} from "{(ROOT / "src/marks.js").as_uri()}";
        const linkSpans = () => [], markOf = {{}}, Decoration = {{ mark: (o) => o }}, mdMark = () => ({{}});
        {marks}
        const drawn = (n) => {{ let k = 0; inlineMarks({{ add: () => k++ }}, "**b** ".repeat(n), 0, [], true); return k; }};
        const at = performance.now(); drawn(20000);
        console.log(JSON.stringify([drawn(150), drawn(250), performance.now() - at < 700]));"""
        done = subprocess.run(["node", "--input-type=module", "-"], input=js, capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(json.loads(done.stdout or "null"), [450, 0, True], done.stderr)


class Keys(unittest.TestCase):
    def test_vim_normal_mode_and_emacs_keep_their_own(self):
        src, app = read("src/format.js"), read("src/app.js")
        self.assertRegex(src, r'mapCommand\(key, "operator", "cwMark", \{ kind \}, \{ context: "visual" \}\)')
        self.assertIn('if (!vim.visualMode) return kind === "strike";', src)
        self.assertIn('mode === "emacs" && kind !== "strike"', src)
        self.assertIn('"Mod-i"', re.search(r"const VIM_OWNS = .*", app).group(0))
        # vim takes the last mapping first: ours must come after the page keys, or visual mode would page back
        self.assertGreater(app.index("\nvimFormatKeys();"), app.index('Vim.mapCommand("<C-b>"'))
