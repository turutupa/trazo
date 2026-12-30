"""Settings → Show marks: Never, in the page itself: a headless browser writes with real keys (tests/page.mjs). What is seen
holds no marks, what is saved does. Each case: the markdown there is (| the cursor), the keys, the words that are seen
then (| the cursor), and their markdown. Skipped where node, its packages or a browser are missing."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
from page_app import serve  # noqa: E402
from test_writing import ESBUILD, browser  # noqa: E402

PLAIN = {
    "bold": ("a |", "**hey** you", "a hey you|", "a **hey** you"),
    "italic, struck, code": ("|", "*it* ~~no~~ `x y` _u_ __b__.", "it no x y u b.|", "*it* ~~no~~ `x y` *u* **b**."),
    "both": ("|", "***hey***!", "hey!|", "***hey***!"),
    "one style in another": ("|", "**a *b* c**", "a b c|", "**a *b* c**"),
    "numbers and names stay": ("|", "2*3*4 snake_case_name a_b", "2*3*4 snake_case_name a_b|", "2*3*4 snake_case_name a_b"),
    "in code a sign is a letter": ("|", "`a *b* c`", "a *b* c|", "`a *b* c`"),
    "not in an address": ("|", "https://x.org/*a* b", "https://x.org/*a* b|", "https://x.org/*a* b"),
    "not where the line would be another": ("|", "**# T**", "**# T**|", "**# T**"),
    "not in a table's line": ("|", "| **x**", "| **x**|", "| **x**"),
    "undo gives the marks back": ("|", "a **hey**<C-z>", "a **hey**|", "a \\**hey**"),
    "and redo takes them again": ("|", "a **hey**<C-z><C-y>", "a hey|", "a **hey**"),
    "Backspace too": ("|", "a **hey**<BS>", "a **hey**|", "a \\**hey**"),
    "then they are letters": ("|", "**hey**<BS> you", "**hey** you|", "\\**hey** you"),
    "a mark typed anew counts": ("|", "**hey**<BS><BS>*", "hey|", "**hey**"),
    "Backspace later is Backspace": ("|", "**hey**x<BS><BS>", "he|", "**he**"),
    "a letter in the middle": ("**he|y**", "x", "hex|y", "**hexy**"),
    "a letter at the end": ("**hey|** you", "x", "heyx| you", "**heyx** you"),
    "Ctrl+B there ends it": ("**hey|** you", "<C-b>x", "heyx| you", "**hey**x you"),
    "bold from here": ("a |", "<C-b>big day<C-b> ok", "a big day ok|", "a **big day** ok"),
    "a word": ("say he|llo", "<C-b>", "say he|llo", "say **hello**"),
    "a word, off": ("say **he|llo you**", "<C-b>", "say he|llo you", "say hello **you**"),
    "moving away forgets it": ("a |\nc", "<C-b><Down>x", "a \ncx|", "a \ncx"),
    "italics need the whole word": ("*so good|* x", "<C-i>d", "so goodd| x", "*so goodd* x"),
    "Enter at the end": ("**good|** x", "<CR>a", "good\na|x", "**good**\nax"),
    "Enter in the middle": ("- *go|od*", "<CR>a", "- go\n- a|od", "- *go*\n- *aod*"),
    "Enter and back": ("so **real|ly good** day", "<CR><BS>", "so real|ly good day", "so **really good** day"),
    "undo of a letter taken": ("a **b|** c", "<BS><C-z>", "a b| c", "a **b** c"),
    "undo of a whole line": ("one\n_two_ and __three__|", "<S-Home><BS><C-z>", "one\n|two and three", "one\n_two_ and __three__"),
    "a line nobody touches stays": ("_a_ \\*b*\n|c", "x", "a *b*\nx|c", "_a_ \\*b*\nxc"),
    "a backslash is a letter": ("|", "C:\\x \\ y", "C:\\x \\ y|", "C:\\x \\ y"),
    "a style goes on over a space": ("**hey|**", " you", "hey you|", "**hey you**"),
    "the same words, styled, are an edit": ("|hey", "<C-b>", "|hey", "**hey**"),
}


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Never(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(tmp.cleanup)
        address = serve(cls, tmp.name)
        cases = {"plain md": [c[:2] for c in PLAIN.values()]}
        done = subprocess.run(["node", str(ROOT / "tests/page.mjs"), browser(), address], input=json.dumps(cases), capture_output=True, text=True, encoding="utf-8",
                              timeout=230, env={**os.environ, "TRAZO_PAGE_SECONDS": "220"})
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.got = json.loads(done.stdout)

    def check(self, cases, got):
        self.assertEqual(len(cases), len(got))
        for (name, (text, keys, *want)), (seen, cursors, md) in zip(cases.items(), got):
            with self.subTest(name, text=text, keys=keys):
                self.assertEqual([seen, md, cursors], [*want, 1])

    def test_writing(self):
        self.check(PLAIN, self.got["plain md"])


if __name__ == "__main__":
    unittest.main()
