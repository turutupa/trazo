"""Lines and links whose marks never show (src/lines.js, src/linkbox.js): real keys in the real page (tests/page.mjs), and
what can be read on it afterwards."""
import shutil
import unittest

from test_writing import ESBUILD, browser, press, serve

LINK, FEEL = "[the tides](https://tides.example/a)", "> [!feel] "

# the marks a line begins with: the cursor stays in the words, and a key does to them what it does to a plain line
MARKS = {
    "vim": {
        "0 goes to the first letter": ("# one t|wo", "0", "# |one two"),
        "h and X stop there": ("# |one", "hX", "# |one"),
        "b passes over the mark": ("ab\n~ |one", "b", "|ab\n~ one"),
        "w stops at the words, not the mark": (f"a|b\n{FEEL}one", "w", f"ab\n{FEEL}|one"),
        "cc writes new words": (FEEL + "one t|wo", "ccnew<Esc>", FEEL + "ne|w"),
        "d0 leaves the mark": ("> one |two", "d0", "> |two"),
        "dd takes all of the line": ("a\n# o|ne\nb", "dd", "a\n|b"),
        "J leaves no mark in the middle": ("# |one\n> two", "J", "# one| two"),
        "Ctrl+V and I write before the words": ("# |one\n# two", "<C-v>jIX<Esc>", "# |Xone\n# Xtwo"),
        ":s changes words alone, and ^ is where they begin": ("|one\n# one #", ":%s/^/X/<CR>:%s/#/Y/<CR>", "Xone\n# Xone |Y"),
        ">> moves the words in, and << back": ("# o|ne\n# two", ">>j>><<", "#   one\n# |two"),
        "V and p, and the line put back whole": ("# |one\ntwo", "jyykVpGp", "two\ntwo\n# |one"),
        "/ finds no mark": ("|a\n# one\nb # c", "/#<CR>", "a\n# one\nb |# c"),
        "Backspace at the words makes the line plain": ("ab\n# |one", "i<BS><Esc>", "ab\n|one"),
    },
    "plain": {
        "Home, and Left from it": ("ab\n# one|", "<Home><Left>", "ab|\n# one"),
        "Backspace makes it plain, then joins": ("ab\n# |one", "<BS><BS>", "ab|one"),
        "Backspace, undone": ("> |one", "<BS><C-z>", "> |one"),
        "a feeling goes from all of its lines": (FEEL + "|one\n> two", "<BS>", "|one\ntwo"),
        "Delete brings up the words alone": ("ab|\n# one", "<Del>", "ab|one"),
        "another size of heading": ("# |one", "### ", "### |one"),
        "a ~ is a letter until its space": ("|", "~a", "~a|"),
        "a further space can be seen": ("# |one", " ", "#  |one"),
        "Enter before the words": ("# |one", "<CR>", "\n# |one"),
    },
    "emacs": {"Ctrl+A": ("# one t|wo", "<C-a>x", "# x|one two"), "Ctrl+H": ("ab\n# |one", "<C-h>", "ab\n|one")},
}
# --- is one thing to stand on
PAUSE = {
    "vim": {
        "j and k stop on it": ("a|b\n---\ncd", "jjk", "ab\n|---\ncd"),
        "x takes it, however many times": ("ab\n|---\ncd\nef", "3x", "ab\n|cd\nef"),
        "cc writes in its place": ("ab\n|---\ncd", "ccx<Esc>", "ab\n|x\ncd"),
        "i writes under it": ("ab\n|---\ncd", "ix<Esc>", "ab\n---\n|x\ncd"),
        ". does it again": ("|---\nab\n---\ncd", "xj.", "ab\n|cd"),
    },
    "plain": {
        "arrows": ("ab|\n---\ncd", "<Right><Right>", "ab\n---\n|cd"),
        "Backspace": ("ab\n|---\ncd", "<BS>", "ab\n|cd"),
        "typed on, it stays": ("ab\n|---\ncd", "xy", "ab\n---\nxy|\ncd"),
    },
}
# a link is one step for the cursor, and one letter for vim
LINKS = {
    "vim": {
        "l and h": (f"see| {LINK} now", "lllh", f"see {LINK}| now"),
        "w and e": (f"|see {LINK} now", "wwbe", f"see {LINK} no|w"),
        "x": (f"see |{LINK} now", "x", "see | now"),
        "cw": (f"see |{LINK} now", "cwhere<Esc>", "see her|e now"),
        "r": (f"see |{LINK} now", "ra", "see |a now"),
        "p puts nothing inside it": (f"|a {LINK} b", "ylwp", f"a {LINK}|a b"),
        "a writes after it": (f"see |{LINK} now", "a!<Esc>", f"see {LINK}|! now"),
        "~ leaves its address": (f"see |{LINK}", "~", "see [THE TIDES](https://tides.example/a)|"),
        ":s changes its words": (f"|see {LINK}", ":s/tides/waves/<CR>:s/example/x/<CR>", "see |[the waves](https://tides.example/a)"),
        "n stops once at it": (f"|a\n{LINK} tides", "/tides<CR>n", f"a\n{LINK} |tides"),
        "a block takes the whole of it": (f"ab {LINK} b|a\nabababab", "<C-v>jd", "ab| \nabababab"),
        "words that come to stand after an address": ("|https://a.example/b cd", "wX", "[a.example](https://a.example/b)|cd"),
        "g. edits its words": (f"see |{LINK} now", "g.waves<CR>", "see |[waves](https://tides.example/a) now"),
        "Escape leaves it as it was, in the same mode": (f"see |{LINK} now", "g.waves<Esc>x", "see | now"),
    },
    "plain": {
        "Right and Left": (f"see |{LINK} now", "<Right>x<Left><Left>y", f"see y|{LINK}x now"),
        "Backspace, undone": (f"see {LINK}| now", "<BS><C-z>", f"see {LINK}| now"),
        "Delete": (f"see |{LINK} now", "<Del>", "see | now"),
        "two side by side": (f"{LINK}|\n{LINK}", "<Del>", f"{LINK}|{LINK}"),
        "a word written right after an address": ("https://a.example/b| c", "x", "[a.example](https://a.example/b)x| c"),
        "Shift+Right": (f"see |{LINK} now", "<S-Right><Del>", "see | now"),
        "typed, and then a space": ("|", f"{LINK} x<BS><BS><BS>", "|"),
        "an address, and Enter": ("|", "https://a.example/b<CR>x", "https://a.example/b\nx|"),
        "still being typed": ("|", "https://a.example/b<BS>c d", "https://a.example/c d|"),
        "Ctrl+. edits its address": (f"see |{LINK} now", "<C-Dot><Tab>new.example<CR>", "see [the tides](https://new.example)| now"),
    },
}
NEAR = {"vim near": {"the mark shows": ("# |one", "", "# |one")}, "plain near": {"a link's text shows": (f"see |{LINK}", "<Right><Right>", f"see [t|{LINK[2:]}")}}


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Lines(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        address, asked = serve(cls), {}
        for part in (MARKS, PAUSE, LINKS, NEAR):
            for mode, cases in part.items():
                asked.setdefault(mode, {}).update({c[:2]: None for c in cases.values()})
        got = press(address, {mode: [[*c, "seen"] for c in cases] for mode, cases in asked.items()}, 200)
        cls.got = {mode: dict(zip(cases, got[mode])) for mode, cases in asked.items()}

    def check(self, part, hidden=True):
        for mode, cases in part.items():
            for name, (text, keys, want) in cases.items():
                with self.subTest(mode=mode, case=name):
                    now, cursors, seen = self.got[mode][text, keys]
                    self.assertEqual((now, cursors), (want, 1))
                    if hidden:
                        self.assertNotRegex("\n".join(seen), r"(?m)^(#{1,3}|~|>|---)( |$)|\]\(|\[!|https:")

    def test_marks_at_the_start(self):
        self.check(MARKS)

    def test_pause(self):
        self.check(PAUSE)

    def test_links(self):
        self.check(LINKS)

    def test_near_the_cursor(self):
        self.check(NEAR, hidden=False)
        self.assertEqual(self.got["vim near"]["# |one", ""][2], ["# one"])
        self.assertIn("https:", self.got["plain near"][f"see |{LINK}", "<Right><Right>"][2][0])


if __name__ == "__main__":
    unittest.main()
