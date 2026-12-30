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
# two links side by side, words against a link, odd letters and addresses
BESIDE = {
    "vim": {
        "cw takes the link and not the word after it": ("|[a](https://a.example)tomorrow", "cwX<Esc>", "|Xtomorrow"),
        "dW takes one of two": ("|[a](https://a.example)[b](https://b.example)c", "dW", "|[b](https://b.example)c"),
        "diw too": ("|[a](https://a.example)[b](https://b.example)c", "wdiw", "[a](https://a.example)|c"),
        "daw on an empty line goes no further than the next word": ("> |\nb[a](https://a.example) c", "daw", "> |[a](https://a.example) c"),
        "b and ge stop at each": ("[a](https://a.example)[b](https://b.example)c |d", "gegex", "[a](https://a.example)|c d"),
        "case, where a letter becomes two": ("|[ß](https://a.example/Path) ß", "g~~", "|[SS](https://a.example/Path) SS"),
        "case, on two links put there a moment ago": ("|x [a](https://a.example/P)[b](https://b.example/Q)", "yypg~~", "x [a](https://a.example/P)[b](https://b.example/Q)\n|X [A](https://a.example/P)[B](https://b.example/Q)"),
        "capitals in an address": ("|foo https://EXAMPLE.COM/path foo", ":%s/foo/bar/g<CR>/example<CR>x", "bar | bar"),
        ":s after x is a step of its own": ("|abc\nabc", "x:%s/c/X/<CR>u", "b|c\nabc"),
        ":g after x too, and one step": ("|abc\nabc", "x:g/c/s/c/X/<CR>u", "b|c\nabc"),
        ":v reads a link's words": ("|a\n[tide](https://a.example)", ":v/tide/d<CR>", "|[tide](https://a.example)"),
        ":g after one with nothing to change": ("|ab\ncd", ":g/ab/s/x/y/<CR>:%s/.*/z&/<CR>ggdGiab<CR>cd<Esc>:g/ab/d<CR>", "c|d"),
        "2p of an address": ("|https://a.example/b c", "yl$2p", "https://a.example/b c[a.example](https://a.example/b)|https://a.example/b"),
        ". after words against an address": ("https://a.example/b| c", "ix<Esc>wa <Esc>.", "[a.example](https://a.example/b)x c | "),
        "V upwards, and p at the end of the day": ("one\nt|wo", "yyVkp", "|two"),
        "g. on the second": ("|[a](https://a.example)[b](https://b.example)", "lg.new<CR>", "[a](https://a.example)|[new](https://b.example)"),
    },
    "plain": {
        "Ctrl+. on the second": ("|[a](https://a.example)[b](https://b.example)", "<Right><C-Dot>new<CR>", "[a](https://a.example)[new](https://b.example)|"),
        "Ctrl+. and nothing changed": ("|[a.example](https://a.example/)tail", "<C-Dot><CR>", "|[a.example](https://a.example/)tail"),
        "words changed to the site's name": ("|[a](https://a.example/)tail", "<C-Dot>a.example<CR>", "[a.example](https://a.example/)|tail"),
        "a pause cut and put after words is a line": ("---|\nab", "<S-Home><C-x><Down><End><C-v>", "\nab\n---|"),
        "lines put before a pause leave it a line": ("ab|\ncd\n---", "<S-Down><S-End><C-x><Down><Home><C-v>", "ab\n\ncd\n|---"),
        "and with a link right after it": ("|[b](https://a.example/)[c](https://c.example/)", "<C-Dot>a.example<CR>", "[a.example](https://a.example/)|[c](https://c.example/)"),
        "an address up to the link after it": ("|https://a.example/[c](https://c.example/)", "<Right>x", "[a.example](https://a.example/)x|[c](https://c.example/)"),
        "a pasted address is whole": ("https://a.example/|", "<S-Left><C-x><C-v>tomorrow x", "[a.example](https://a.example/)tomorrow x|"),
        "pasted over words with a link among them": ("a [b](https://a.example)c https://b.example/|", "<S-Left><C-x><S-Home><C-v>", "[a bc ](https://b.example/)|"),
        "pasted over a line's words, and its mark stays": ("## a|\nhttps://b.example/", "<Down><S-Home><C-x><C-Home><C-S-End><S-Left><C-v>", "## [a](https://b.example/)|\n"),
        "also after Left and Right": ("https://a.example/|", "<S-Left><C-x><C-v><Left><Right>x", "[a.example](https://a.example/)x|"),
    },
}
BESIDE["emacs"] = {"Ctrl+T changes places with a link": ("a|[b](https://a.example)c", "<C-t>", "[b](https://a.example)a|c"), "and leaves a mark alone": ("a\n# |bc", "<C-t>", "a\n# |bc")}
# A day stays private under every key but those that delete its line on purpose (more in tests/test_private.py)
P = "> [!private]"
PRIVATE = {
    "vim": {
        "dw on the word before": (f"a |one\n{P}\nb", "dw", f"a| \n{P}\nb"),
        "and what it took": (f"a |one\n{P}\nb", "dwp", f"a on|e\n{P}\nb"),
        "d}": (f"o|ne\n{P}\nb\n\nc", "d}", f"|o\n{P}\n\nc"),
        "dG": (f"one\nt|wo\n{P}\nb", "dG", f"one\n{P}|"),
        "J": (f"on|e\n{P} two\nb", "J", f"on|e\n{P} two\nb"),
        "cc": (f"one\n{P} |two", "ccx<Esc>", f"one\n{P} |x"),
        "V and p": (f"|one\n{P}\nb", "yyjVp", f"one\n{P}|one\nb"),
        ":g finds no empty line there": (f"|a\n\n{P}\nb", ":g/^ *$/d<CR>", f"|a\n{P}\nb"),
        ":v": (f"|a\n{P}\ntide", ":v/tide/d<CR>", f"{P}|\ntide"),
        ":d": (f"|a\n{P}\nb", ":%d<CR>", f"{P}|"),
        ":s": (f"|a\n{P} b", ":%s/.*/x/<CR>", f"x\n{P} |x"),
        "dd": (f"a\n{P}|\nb", "dd", "a\n|b"),
        "dd above another one, and p": (f"|{P} a\n{P} b\nc", "ddp", f"{P} b\n{P} |a\nc"),
        "dd below another one": (f"a\n{P} a\n{P} |b", "dd", f"a\n{P} |a"),
        "2dd and .": (f"|a\n{P}\nb\n{P}\nc\nd", "2ddj.", "b\n|d"),
        "V and d": (f"a\n{P}|\nb", "Vd", "a\n|b"),
        "dd, undone": (f"a\n{P}|\nb", "ddu", f"a\n{P}|\nb"),
        "V and Delete": (f"a\n{P}|\nb", "V<Del>", "a|\nb"),
        "v and X too": (f"a\n{P} on|e\nb", "vX", f"a\n{P} |\nb"),
        "v and D, on a part of it": (f"a\n{P} on|e\nb", "vD", f"a\n{P} |\nb"),
    },
    "plain": {
        "Backspace": (f"|{P}\nb", "<C-Home><BS><C-BS>", f"{P}|\nb"),
        "Delete": (f"a|\n{P}\nb", "<Del><C-Del>", f"a|\n{P}\nb"),
        "typed over": (f"a|\n{P}\nb", "<C-a>x", f"x\n{P}|"),
        "selected and deleted": (f"a|\n{P}\nb", "<S-Down><S-End><Del>", "a|\nb"),
        "an address pasted over its mark, before words": (f"https://b.example/|\n{P} ab", "<S-Home><C-x><Down><C-S-Home><C-v>", f"[b.example](https://b.example/)\n{P} |ab"),
        "all of the day": (f"a|\n{P}\nb", "<C-a><Del>", "|"),
        "made readable, and its words stay": (f"{P} a\n|", "/private<CR>", "a\n|"),
    },
    "emacs": {
        "Ctrl+K": (f"a|\n{P}\nb", "<C-k>", f"a|\n{P}\nb"),
        "Ctrl+D": (f"a|\n{P}\nb", "<C-d>", f"a|\n{P}\nb"),
        "Ctrl+H": (f"a\n{P}|\nb", "<C-h>", f"a\n{P}|\nb"),
    },
}
# Bold and the like on such lines and beside links, by the markdown that is saved
T = "[tide](https://a.example/P)"
STYLED = {
    "vim md": {
        "capitals": (f"|a **b {T} c** d", "gU$", "A **B [TIDE](https://a.example/P) C** D"),
        "capitals like a register's": ("*|AB* **ab**", "yewgUw", "*AB* **AB**"),
        "~": (f"**|{T}** b", "~", "**[TIDE](https://a.example/P)** b"),
        "r": (f"so **|{T}** b", "rx", "so **x** b"),
        "r over styled words": ("# |a **b**", "Vrx", "# xx**x**"),
        "2r over links side by side": ("**|[a](https://a.org)**[b](https://b.org) end", "2rx", "**x**x end"),
        "r over a block with a link": ("**|[x](https://a.org)**\nb", "<C-v>jrz", "**z**\nz"),
        ":s changes the places of two links alike": ("|**[x](https://a.org)** [x](https://b.org)", ":s/(.*) (.*)/$2 $1/<CR>", "[x](https://b.org) **[x](https://a.org)**"),
        "cw": (f"so **|{T}** b", "cwx<Esc>", "so **x** b"),
        "g.": (f"so **|{T}** b", "g.new<CR>", "so **[new](https://a.example/P)** b"),
        "2p of a bold address": ("|**https://a.example/b** c", "yl$2p", "**https://a.example/b** c**[a.example](https://a.example/b)https://a.example/b**"),
        "a block": ("|**ab** c\n*de* f", "<C-v>jly$p", "**ab** c**ab**\n*de* f*de*"),
        ":s from the first word": ("# |**red** blue", ":s/^(\\w+) (\\w+)/$2 $1/<CR>", "# blue **red**"),
        ":s of a bold link's words": (f"|so **{T}**", ":s/tide/sea/<CR>", "so **[sea](https://a.example/P)**"),
        "J": ("# **|a**\n> *b*", "J", "# **a** *b*"),
        "V and Ctrl+B on a private line": ("> [!private] |a b\nc", "V<C-b>", "> [!private] **a b**\nc"),
        ":sort": ("**|b**\n> [!private] *a*\na", ":sort<CR>", "> [!private] *a*\na\n**b**"),
        "dd and P": ("a\n> [!private] **|b**\nc", "ddkP", "> [!private] **b**\na\nc"),
        "dw before a private line, and p": ("a **|one**\n> [!private]", "dwp", "a **one**\n> [!private]"),
    },
    "plain md": {
        "marks written after a heading's": ("# |", "**a** b", "# **a** b"),
        "after a note's": ("~ |", "*a*", "~ *a*"),
        "a quote's": ("> |", "**a**", "> **a**"),
        "a feeling's": ("> [!feel] |", "**a**", "> [!feel] **a**"),
        "a private line's": ("> [!private] |", "**a**", "> [!private] **a**"),
        "a bullet": ("- |", "**a**", "- **a**"),
        "a box": ("- [ ] |", "**a**", "- [ ] **a**"),
        "Backspace at the first letter": ("ab\n# **|one** x", "<BS>", "ab\n**one** x"),
        "in a feeling": ("> [!feel] **|one**\n> *two*", "<BS>", "**one**\n*two*"),
        "Enter in a heading's bold word": ("# **on|e** x", "<CR>", "# **on**\n**e** x"),
        "in a list": ("- **on|e** x", "<CR>", "- **on**\n- **e** x"),
        "in a quote": ("> **on|e** x", "<CR>", "> **on**\n> **e** x"),
        "bold words that come to a line's start stay words": ("> **|# T** x", "<BS>", "**# T** x"),
        "and come after others": ("a|\n> **- x**", "<Del>", "a**- x**"),
        "out of bold again, and one step back": ("# a|", "<CR><C-b><BS><C-z>", "# a"),
        "a letter before a link in bold": (f"so **see| {T} now**", "x", f"so **seex {T} now**"),
        "bold over a link and words": ("|see [a](https://a.example/a_b_c) now", "<S-End><C-b>", "**see [a](https://a.example/a_b_c) now**"),
        "a letter after a bold address": ("**https://a.example/b** |c", "<Left>x", "**[a.example](https://a.example/b)x** c"),
        "a plain one": ("**https://a.example/b** |c", "<Left><C-b>x", "**[a.example](https://a.example/b)**x c"),
        "a bold one after a plain address": ("https://a.example/b| c", "<C-b>x", "[a.example](https://a.example/b)**x** c"),
        "the box": (f"a **|{T}** b", "<C-Dot>*new*<CR>", "a **[*new*](https://a.example/P)** b"),
        "the box, and no address": (f"a **|{T}** b", "<C-Dot>*new*<Tab><BS><CR>", "a **\\*new\\*** b"),
        "over a letter and an address beside it": ("https://b.example/|\nb**https://www.a.example/x**", "<S-Left><C-x><Down><Home><S-End><C-v>", "\n[ba.example](https://b.example/)"),
        "an address pasted over bold words": ("https://a.example/a_b*c|\n**tide** x", "<S-Left><C-x><Down><Home><C-S-Right><C-v>", "\n**[tide](https://a.example/a_b*c)** x"),
        "a backslash before an address": ("a\\https://a.example/b| c", "x", "a\\[a.example](https://a.example/b)x c"),
        "a star before a link": (f"\\*|{T} b*", "x", f"\\*x{T} b*"),
    },
    "emacs md": {"Ctrl+T": ("**a|**[b](https://a.example/)", "<C-t>", "[b](https://a.example/)**a**")},
}
NEAR = {"vim near": {"the mark shows": ("# |one", "", "# |one")}, "plain near": {"a link's text shows": (f"see |{LINK}", "<Right><Right>", f"see [t|{LINK[2:]}")}}


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Lines(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        address, asked = serve(cls), {}
        for part in (MARKS, PAUSE, LINKS, BESIDE, PRIVATE, STYLED, NEAR):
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

    def test_links_beside_others(self):
        self.check(BESIDE)

    def test_a_private_day_stays_private(self):
        self.check(PRIVATE)

    def test_styles_beside_marks_and_links(self):
        for mode, cases in STYLED.items():
            for name, (text, keys, want) in cases.items():
                with self.subTest(mode=mode, case=name):
                    _, cursors, md, _ = self.got[mode][text, keys]
                    self.assertEqual((md, cursors), (want, 1))

    def test_near_the_cursor(self):
        self.check(NEAR, hidden=False)
        self.assertEqual(self.got["vim near"]["# |one", ""][2], ["# one"])
        self.assertIn("https:", self.got["plain near"][f"see |{LINK}", "<Right><Right>"][2][0])


if __name__ == "__main__":
    unittest.main()
