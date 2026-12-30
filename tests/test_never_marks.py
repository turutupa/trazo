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
VIM = {
    "bold": ("a |", "i**hey** you<Esc>", "a hey yo|u", "a **hey** you"),
    "undo gives the marks back": ("|", "i**hey**<Esc>u", "|**hey**", "\\**hey**"),
    "undo twice takes it all": ("|a", "ibc **hey**<Esc>uu", "|a", "a"),
    ". writes it again": ("|\nb", "iso **hey** you<Esc>j0.", "so hey you\nso hey yo|ub", "so **hey** you\nso **hey** youb"),
    "a count too": ("|", "3i*ha* <Esc>", "ha ha ha| ", "*ha* *ha* *ha* "),
    "a macro too": ("|a\nb", "qqi**x** <Esc>j0q@q", "x a\n|x b", "**x** a\n**x** b"),
    "Backspace gives the marks back": ("|", "i**hey**<BS>.<Esc>", "**hey**|.", "\\**hey**."),
    "ciw in bold": ("so **go|od** x", "ciwbad<Esc>", "so ba|d x", "so **bad** x"),
    "ciw where only a part is": ("so **go**|od x", "ciwbad<Esc>", "so ba|d x", "so bad x"),
    "cw, then plain": ("**|hey you**", "cwbye<Esc>", "by|e you", "**bye you**"),
    "r and ~": ("**|hey** *you*", "rj~", "J|ey you", "**Jey** *you*"),
    "gU over styles": ("|a **b *c*** d", "gU$", "|A B C D", "A **B *C*** D"),
    "J": ("**he|y**\n  *you*", "J", "hey| you", "**hey** *you*"),
    ">>": ("**he|y** a", ">>", "  |hey a", "  **hey** a"),
    "x and p": ("**|hey** you", "xp", "e|hy you", "**ehy** you"),
    "dd and p": ("a\n|so **hey** _you_\nb", "ddp", "a\nb\n|so hey you", "a\nb\nso **hey** _you_"),
    "a word to a plain place": ("**h|ey** you", "yiw$p", "hey youhe|y", "**hey** you**hey**"),
    "three times": ("*|a* b", "yl$3p", "a baa|a", "*a* b*aaa*"),
    "a named register, added to": ("*a* **|b** c", "\"ayl0\"Ayl$\"ap", "a b cb|a", "*a* **b** c**b***a*"),
    "the register before the last": ("**|a** b\nc\nd", "yyjddk\"0p", "a b\n|a b\nd", "**a** b\n**a** b\nd"),
    "a numbered one": ("**|a**\n*b*\nc", "dddd\"2p", "c\n|a", "c\n**a**"),
    "a small one": ("**|a**b\nc", "xjyl0\"-p", "b\nc|a", "b\nc**a**"),
    "p over a selection, and the words from there": ("**|a** *b*", "ylwvp$p", "a a|b", "**a** **a***b*"),
    "a column": ("**|ab** x\n*cd* y", "<C-v>jld$p", " x|ab\n ycd", " x**ab**\n y*cd*"),
    "a macro of words that are cut": ("**|ab** x\n**cd** y", "qqx$p0jq@q", "b xa\n|d yc", "**b** x**a**\n**d** y**c**"),
    "a visual change": ("so **|hey you** x", "vecbye<Esc>", "so by|e you x", "so **bye you** x"),
    "bold in visual mode": ("|hey you", "ve<C-b>", "|hey you", "**hey** you"),
    "and again with .": ("|hey you", "ve<C-b>w.", "hey |you", "**hey** **you**"),
    "bold in insert mode": ("|", "i<C-b>hey<C-b> you<Esc>0", "|hey you", "**hey** you"),
    "and with .": ("|\n", "i<C-b>hey<C-b> you<Esc>j.", "hey you\nhey yo|u", "**hey** you\n**hey** you"),
    ":s": ("**h|ey** hey", ":s/hey/bye/g<CR>", "bye |bye", "**bye** bye"),
    "o is plain": ("**he|y**", "oa<Esc>", "hey\n|a", "**hey**\na"),
    "A at a bold end": ("**he|y**", "A you<Esc>", "hey yo|u", "**hey you**"),
    "Ctrl+R": ("*|a* b", "yl$a<C-r>\"<Esc>", "a b|a", "*a* b*a*"),
    "a block written on": ("**|ab**\ncd", "<C-v>jIx<Esc>", "|xab\nxcd", "**xab**\nxcd"),
    "marks written on a block": ("a |b\na c", "<C-v>jI**x** <Esc>", "a |x b\na x c", "a **x** b\na **x** c"),
    "a block changed": ("**|ab** x\n**cd** y", "<C-v>jlcq<Esc>", "|q x\nq y", "**q** x\n**q** y"),
}
EMACS = {
    "bold": ("a |", "**hey** you", "a hey you|", "a **hey** you"),
    "C-k and C-y": ("so |*hey* you\n", "<C-k><Down><C-y>", "so \nhey you|", "so \n*hey* you"),
    "C-k twice": ("|*hey* you\n**b**", "<C-k><C-k><Down><C-y>", "bhey you\n|", "**b***hey* you\n"),
}


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Never(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(tmp.cleanup)
        address = serve(cls, tmp.name)
        cases = {f"{mode} md": [c[:2] for c in of.values()] for mode, of in (("plain", PLAIN), ("vim", VIM), ("emacs", EMACS))}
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

    def test_vim(self):
        self.check(VIM, self.got["vim md"])

    def test_emacs(self):
        self.check(EMACS, self.got["emacs md"])


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Page(unittest.TestCase):
    def test_the_page(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addClassCleanup(tmp.cleanup)
        address = serve(type(self), tmp.name)
        done = subprocess.run(["node", str(ROOT / "tests/never_marks.mjs"), browser(), address, f"{tmp.name}/diary"], capture_output=True, text=True, encoding="utf-8", timeout=int(os.environ.get("TRAZO_PAGE_SECONDS", 400)) + 20)
        self.assertEqual(done.returncode, 0, done.stderr + done.stdout)
        got = json.loads(done.stdout.splitlines()[-1])
        self.assertTrue(got)
        for name, (ok, *seen) in got.items():
            with self.subTest(name):
                self.assertTrue(ok is True, json.dumps(seen, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    unittest.main()
