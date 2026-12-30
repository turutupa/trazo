"""Vim's block mode and the bold/italic keys in the page itself: a headless browser presses the keys (tests/page.mjs), in a
throwaway copy of the app with an empty diary. Skipped where node, its packages or a browser are missing; TRAZO_BROWSER
names one that is not found by itself."""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ESBUILD = ROOT / "node_modules/esbuild/lib/main.js"


def browser():
    named = os.environ.get("TRAZO_BROWSER")
    if named:
        return named
    for name in ("google-chrome", "chromium", "chromium-browser", "chrome", "msedge"):
        if shutil.which(name):
            return shutil.which(name)
    places = [*sorted((Path.home() / ".cache/ms-playwright").glob("chromium-*/chrome-linux*/chrome"), reverse=True),
              *(Path(os.environ.get(v, "/none")) / p for v in ("PROGRAMFILES", "PROGRAMFILES(X86)")
                for p in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe")),
              Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")]
    return next((str(p) for p in places if p.exists()), None)


TABLE = "| a | b |\n| --- | --- |\n| c **d** | e |"
PHOTO = "![Dusk](2026-01-02/dot.png)"
LINES = "|one aa\ntwo bb\nsix cc"
SMILE = "\U0001F600"
# what is there (| is the cursor), the keys, what it becomes
BLOCK = {
    "d": (LINES, "<C-v>jjld", "|e aa\no bb\nx cc"),
    "c": (LINES, "<C-v>jjlcQ<Esc>", "|Qe aa\nQo bb\nQx cc"),
    "I, then one cursor": (LINES, "<C-v>jjIab<Esc>iz<Esc>", "|zabone aa\nabtwo bb\nabsix cc"),
    "I beside a bullet": ("- |one\na\nb", "<C-v>jIxyz<BS><Esc>", "- |xyone\naxy\nb"),
    "A fills a short line": ("|one aa\ntw\nsix cc", "<C-v>jjlllA!<Esc>", "|one !aa\ntw  !\nsix !cc"),
    "Backspace joins no lines": (LINES, "<C-v>jjIa<BS><BS><Esc>", "|one aa\ntwo bb\nsix cc"),
    "p puts a column": (LINES, "<C-v>jjly$p", "one aa|on\ntwo bbtw\nsix ccsi"),
    "p from a register with a name": ("|start\nother\nlast", 'l<C-v>lj"aygg0p', "s|tatart\nothther\nlast"),
    "photos and tables are left alone": (f"|one aa\n{PHOTO}\n{TABLE}\n---\nsix cc", "<C-v>6jld", f"|e aa\n{PHOTO}\n{TABLE}\n---\nx cc"),
    "all of it is one step for undo": (LINES, "<C-v>jjlcQQ<Esc>u", "|one aa\ntwo bb\nsix cc"),
    "Esc at once in A, then x, takes a whole emoji": (f"|{SMILE}ab {SMILE} cd\n{SMILE}ab {SMILE} cd", "<C-v>lllljA<Esc>x", f"{SMILE}ab | cd\n{SMILE}ab {SMILE} cd"),
    "one cursor after undo": (LINES, "<C-v>jjIx<Esc><C-z>", "|one aa\ntwo bb\nsix cc"),
    "no menu for a / on every line": ("|one\ntwo", "<C-v>jI/<CR>x<Esc>", "|/\nxone\n/\nxtwo"),
    "r over half an emoji": (f"|a{SMILE}b", "2rx", "x|xb"),
    "x on an emoji at the end": (f"|a {SMILE}", "A<Esc>x", "a| "),
    "vd on an emoji": (f"ab |{SMILE} cd", "vd", "ab | cd"),
    "a block of emoji": (f"|{SMILE} tired\n{SMILE} happy", "<C-v>jd", "| tired\n happy"),
    "a block of one emoji": (f"ab |{SMILE} cd", "<C-v>d", "ab | cd"),
}
LONG = "A paragraph long enough to wrap over several rows of the window. " * 6
# Shift+V, then j and k: a paragraph each, however many rows it has, and not the blank line drawn as the gap between two
WHOLE = {
    "j takes the next paragraph": (f"|{LONG}\n\n{LONG}\n\nsix", "Vjd", "|\nsix"),
    "from the middle of one": (f"{LONG}|{LONG}\n\ntwo\n\nsix", "Vjd", "|\nsix"),
    "k gives it back": (f"|{LONG}\n\n{LONG}\n\nsix", "Vjkd", f"|\n{LONG}\n\nsix"),
    "k upwards": (f"one\n\n{LONG}\n\n|{LONG}\n\nsix", "Vkd", "one\n\n|\nsix"),
    "with a count": (f"|{LONG}\n\ntwo\n\n{LONG}\n\nsix", "V2jd", "|\nsix"),
    "lines right under each other": ("|one\ntwo\nsix", "Vjd", "|six"),
    "a blank line that can be seen": ("|one\n\n\nsix", "Vjd", "|six"),
    "the last blank line": ("|one\n", "Vjd", "|"),
}
# (Settings → Show marks: Near the cursor. Without marks: test_never_marks.py)
FORMAT = {
    "bold, off and on": ("|one two", "viw<C-b>viw<C-b>viw<C-b>", "**|one** two"),
    "table lines are never marked": (f"|one\n{TABLE}\n\n{PHOTO}\n---\ntwo", "VG<C-b>", f"**|one**\n{TABLE}\n\n{PHOTO}\n---\n**two**"),
    "a key held down acts once": ("|one two", "a<Held-C-b><Esc>", "**|one** two"),
    "a step of its own for undo": ("|one", "A<C-b>x<Esc>u", "**one|**"),
    "headings among other lines stay": ("|# Head\ntext", "Vj<C-b>", "# Head\n**|text**"),
    ". writes the marks again": ("|\nx", "ia <C-b>big<C-b> ok<Esc>+.", "a **big** ok\na **big** o|kx"),
    "a macro keeps what came before the key": ("o|ne\ntwo", "qaizz<C-b>yy<Esc>q+l@a", "**ozzyyne**\ntzzy|ywo"),
    "an accent stays on its letter": ("|cafe\u0301 au lait", "viw<C-b>", "**|cafe\u0301** au lait"),
    "Enter after the last styled word": ("|", "i<C-b>really good<CR>next<Esc>", "**really good**\nnex|t"),
    "Enter between styled words": ("**a *|bc* d**", "a<CR>x<Esc>", "**a *b***\n***|xc* d**"),
    "Enter before them": ("*|*good**", "a<CR>x<Esc>", "\n**|xgood**"),
    "Enter in the middle of a mark": ("one |**good**", "a<CR>x<Esc>", "one \n|x**good**"),
    "Enter in a list": ("- [x] **on|e**", "a<CR>x<Esc>", "- [x] **one**\n- [ ] |x"),
    "Enter in a quote": ("> ~~o|ne~~", "a<CR>x<Esc>", "> ~~on~~\n> ~~|xe~~"),
    "Enter is one step for undo": ("**on|e**", "i<CR><Esc>u", "**on|e**"),
    ". of an Enter in styled words": ("**ol|d**\n**old**", "a<CR>new<Esc>+llll.", "**old**\nnew\n**old**\nne|w"),
    "a macro with one": ("|\nz", "qai<C-b>ab<CR>cd<Esc>q+@a", "**ab**\ncd\n**ab**\nc|dz"),
    "Esc in an empty pair": ("|hello ", "A<C-b><Esc>", "hello| "),
    "moving away from one": ("|one \ntwo", "A<C-b><Down>x<Esc>", "one \ntwo|x"),
    "Backspace in one": ("|one ", "A<C-b><BS>x<Esc>", "one |x"),
    ". after one": ("|a\nb", "A <C-b><Esc>+.", "a \nb| "),
    "Backspace after Enter, then .": ("**a|b** c\n**ab** c", "i<CR><BS>x<Esc>+lll.", "**axb** c\n**a|xb** c"),
    "undo after ct* and Esc": ("a **|bold words** c", "ct*<Esc>u", "a **|bold words** c"),
    "~ passes an emoji": (f"|a{SMILE}bc", "~~~", f"A{SMILE}B|c"),
    "Enter with a count": ("**a|b**", "2i<CR><Esc>", "**a**\n\n*|*b**"),
    ". after p of two lines": ("**a|b**\nQ1\nQ2\n**ab** c", "+vjyggllpG0ll.", "**aQ1\nQb**\nQ1\nQ2\n**a|Q1\nQb** c"),
    "marks typed by hand stay": ("a *|**", "i*<Esc>", "a *|***"),
}
PLAIN = {
    "Enter after the last styled word": ("**good|** x", "<CR>a", "**good**\na|x"),
    "Enter between styled words": ("- *go|od*", "<CR>a", "- *go*\n- *a|od*"),
    "Enter in an empty pair": ("a |", "<C-b><CR>x", "a \nx|"),
    "Backspace in one": ("a |", "<C-b>b<BS><BS>c", "a c|"),
    "moving away from one": ("a |\nb", "<C-b><Down>x", "a \nbx|"),
    "Backspace after Enter": ("so **really| good** day", "<CR><BS>", "so **really|good** day"),
    "Backspace after Enter in a list": ("- ***on|e* two**", "<CR><BS>", "- ***on|e* two**"),
    "Backspace after Enter, one step for undo": ("> **on|e**", "<CR><BS><C-z>", "> **on**\n> **|e**"),
    "Backspace before other words takes no single star": ("one\n**|two**", "<BS>x", "onex|**two**"),
    "undo after the last bold letter goes": ("a **b|** c\nd", "<BS><Down><C-z>", "a **b|** c\nd"),
    "redo of new bold words": ("a |\nb", "<C-b>big<C-z><Down><C-y>", "a **big**|\nb"),
}

DAY = "\n".join(f"Line {i} of a long day." for i in range(40))
LINE = {"vim": [(DAY + "|", "ix", True), ("|one two", "<Esc>", "left")], "plain": [(DAY + "|", "x", True), (DAY + "|", "<CR><CR>x", True), (DAY + "|\n" + DAY, "x", "moved"), ("- [ ] bread\n" + DAY + "|", "x", "tick"),
                                                                                       (DAY + "|", "<CR><CR>/", {"menu": 712}), (DAY + "|", "<CR><CR>/", {"menu": 440}),
    # (the line 30 % down the window: at the end of what is written it comes to the middle, further up it stays)
    (DAY + "|", "x", "high"), (DAY + "|\n" + DAY, "x", "high")]}


def serve(cls):
    """A throwaway copy of the app with an empty diary, for one class of tests; its address."""
    cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
    cls.addClassCleanup(cls.tmp.cleanup)
    app = Path(cls.tmp.name) / "app"
    shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
    for name in ("server.py", "ai_engine.py", "catalog.json"):
        shutil.copy(ROOT / name, app)
    build = {"entryPoints": [str(ROOT / "src/app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022", "ignoreAnnotations": True}
    subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});',
                   text=True, check=True, timeout=60)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "DIARY_DIR": f"{cls.tmp.name}/diary", "TRAZO_HOME": f"{cls.tmp.name}/home", "PORT": str(port), "HOST": "127.0.0.1",
           "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
    server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    cls.addClassCleanup(lambda: (server.kill(), server.wait()))
    for _ in range(100):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).close()
            break
        except OSError:
            time.sleep(.1)
    return f"http://127.0.0.1:{port}"


def press(address, cases, seconds=100):
    """What the cases became, by tests/page.mjs (which gives up before the time is over, and takes its browser along)."""
    done = subprocess.run(["node", str(ROOT / "tests/page.mjs"), browser(), address], input=json.dumps(cases), capture_output=True,
                          text=True, encoding="utf-8", timeout=seconds + 20, env={**os.environ, "TRAZO_PAGE_SECONDS": str(seconds)})
    if done.returncode:
        raise AssertionError(done.stderr)
    return json.loads(done.stdout)


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Writing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        address = serve(cls)
        cases = {"vim": [c[:2] for c in (*BLOCK.values(), *WHOLE.values())], "plain": [], "vim near": [c[:2] for c in FORMAT.values()], "plain near": [c[:2] for c in PLAIN.values()]}
        for mode, more in LINE.items():
            cases[mode] = [*cases[mode], *more]
        cls.got = press(address, cases)
        cls.line = {}
        for mode, more in LINE.items():
            cls.line[mode] = [case[2:] for case in cls.got[mode][-len(more):]]
            del cls.got[mode][-len(more):]

    def test_the_line_being_written_rests_in_the_middle(self):
        for where, in (self.line["vim"][0], *self.line["plain"][:2]):
            self.assertAlmostEqual(where, 50, delta=3)

    def test_a_line_above_the_middle_comes_down_to_it_only_at_the_end(self):
        end, inside = (w[0] for w in self.line["plain"][6:8])
        self.assertAlmostEqual(end, 50, delta=3)
        self.assertAlmostEqual(inside, 30, delta=3)

    def test_two_cards_never_show_a_cursor_at_once(self):
        self.assertEqual(self.line["vim"][1], [[True, False]])  # (the editor's own class goes a frame after the focus)

    def test_moving_the_cursor_takes_no_page_along(self):
        self.assertGreater(self.line["plain"][2][0], 54)       # (three lines on from a line on its way to the middle: it stays clear of the fade, and is not pulled to the middle)

    def test_the_slash_menu_opens_downwards(self):
        self.assertEqual(self.line["plain"][4:6], [[["down", True, True]], [["up", True, True]]])     # (up only where there is next to no room below)

    def test_a_box_ticked_elsewhere_moves_nothing(self):
        self.assertEqual(self.line["plain"][3], ["- [x] bread", 0])

    def check(self, cases, got):
        self.assertEqual(len(cases), len(got))
        for (name, (text, keys, want)), is_ in zip(cases.items(), got):
            with self.subTest(name, text=text, keys=keys):
                self.assertEqual(is_, [want, 1])          # (1: a single cursor is left)

    def test_vims_block(self):
        self.check(BLOCK, self.got["vim"][:len(BLOCK)])

    def test_the_format_keys_in_vim(self):
        self.check(FORMAT, self.got["vim near"])

    def test_whole_paragraphs_in_vim(self):
        self.check(WHOLE, self.got["vim"][len(BLOCK):])

    def test_the_format_keys_without_vim(self):
        self.check(PLAIN, self.got["plain near"])


if __name__ == "__main__":
    unittest.main()
