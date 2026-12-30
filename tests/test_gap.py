"""Enter, the first letter and Backspace on an empty line, in the page itself: a headless browser (tests/timeline.mjs) writes in
a throwaway copy of the app with a made-up diary, and after every key the place of every line is read. The rule (src/gap.js):
the first letter on a line just opened, and taking it out again, moves nothing; every Enter takes the cursor down a line and
every Backspace takes that back; undo, redo and moving about leave everything where it was.
Skipped where node, its packages or a browser are missing (as test_writing.py)."""
import json
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_motion import Diary, ROOT, needs_browser  # noqa: E402
from test_writing import browser  # noqa: E402

LONG = "Words that go on for long enough to need a second row on the page, as a real paragraph in a diary does, and a few more."
# what is there (| is the cursor)
PLACES = {
    "at the end": f"First.\n\n{LONG}|",
    "on a last line without words": "First.\n|",
    "words below":"First.|\nSecond.\nThird.",
    "a blank line, then words below": "First.|\n\nSecond.",
    "before words": "First.\n|Second.",
    "before words after a blank line": "First.\n\n|Second.",
    "in the middle of a sentence": "Some wo|rds here.\nThird.",
    "in the middle of bold words": "First.\n**some bo|ld words** here",
    "after a list": "- one|\nThird.",
    "after a quote": "First.\n> said|\nThird.",
    "after a heading": "# Title|\nThird.",
    "after a feeling": "> [!feel] calm|\nThird.",
}
E, X, B = "<CR>", "x", "<BS>"
KEYS = {
    "plain": {"write": [E, X, B] * 4 + [B] * 4, "undo": [E, X, B, E, X, *["<C-z>"] * 4, *["<C-y>"] * 4], "move": [E, E, E, "<Up>", "<Up>", "<Up>", "<Down>", "<Down>"]},
    "emacs": {},
    "vim": {"write": ["o", X, B, "<Esc>", "o", X, B, B], "over": ["O", X, B, "<Esc>"], "undo": ["o", "<Esc>", "o", X, "<Esc>", "u", "u", "<C-r>", "<C-r>"], "move": ["o", "<Esc>", "k", "j"]},
}
PHOTO = "![](2026-12-20/a.jpg)"
# what is there, the keys, and the words after them: every newline is one the keys wrote or took, also when they are replayed
WORDS = {
    "plain": {
        "Backspace under a photo": (f"{PHOTO}\n\n|B", [B], f"{PHOTO}\n|B"),
        "back into an old blank line": ("A\n|\nB", [E, B], "A\n|\nB"),
        "redo, then back": ("A|", [E, E, "<C-z>", "<C-y>", B], "A\n|"),
        "two Enters and words": ("A|\nB", [E, E, X], "A\n\nx|\nB"),
        "bold and out of it, then undo": ("A|\nB", [E, "<C-b>", B, "<C-z>"], "A|\nB"),
    },
    "vim": {
        ".": ("|A\nB", ["i", E, B, X, "<Esc>", "G", "0", "."], "xA\n|xB"),
        "a macro": ("|A\nB", ["q", "a", "i", E, B, X, "<Esc>", "q", "G", "0", "@", "a"], "xA\n|xB"),
        "a count": ("|A", ["3", "o", E, B, X, "<Esc>"], "A\nx\nx\n|x"),
        "r Enter": ("A\n|BC", ["r", E], "A\n\n|BC"),         # (outside insert mode Enter is the page's own: r does not get it)
        "a block": ("A\n|B\nC", ["<C-v>", "j", "I", E], "A\n\n|B\n\nC"),
        "V j from a line opened over a blank one": ("|A\n\nB\nC", ["o", "<Esc>", "V", "j", "d"], "A\n|B\nC"),
        "V j over a line opened between words": ("|A\nB\nC", ["o", "<Esc>", "g", "g", "V", "j", "d"], "|C"),
    },
    "emacs": {},
}
# what is there, and keys whose last one moves nothing
STILL = {
    "plain": {
        "a letter after bold and out of it": ("A|\nB", [E, "<C-b>", B, X]),
        "a letter where the line over it was taken out": ("A\nB|\nC", [E, "<S-Left>", "<S-Left>", B, X]),
    },
    "vim": {},
    "emacs": {"a letter on the line Ctrl+O opened": ("A|\nB", ["<C-o>", "<C-n>", X])},
}
# (the look, the paragraph gap, the keys)
RUNS = [("modern", .7, "plain"), ("modern", .7, "vim"), ("modern", .3, "plain"), ("modern", 0, "plain"), ("upland", .7, "plain"), ("terminal", 1.5, "plain"), ("loom", .3, "vim"), ("almanac", 2, "plain"), ("modern", .7, "emacs")]
# each line's top (its words', not its box's), the height of all of them, the middle of the cursor's row, a line's height
SEE = """window.card = () => viewOf(document.querySelector(".day.today"));
window.see = () => { const v = card(); v.measure(); const all = v.contentDOM.getBoundingClientRect(), { doc, selection: { main: { head } } } = v.state, at = v.coordsAtPos(head, 1);
  const tops = [...v.contentDOM.querySelectorAll(":scope > .cm-line")].map((l) => l.getBoundingClientRect().top + parseFloat(getComputedStyle(l).paddingTop) - all.top);
  return { text: doc.sliceString(0, head) + "|" + doc.sliceString(head), at: [...tops, all.height], y: (at.top + at.bottom) / 2 - all.top, L: parseFloat(getComputedStyle(v.scrollDOM).lineHeight) }; };
window.kept = () => card().state.values.find((f) => f?.done && f.undone).done.reduce((n, e) => n + (e.effects?.length || 0), 0);
window.start = (s) => { const v = card(), at = s.indexOf("|"); v.focus(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: s.replace("|", "") } }); v.dispatch({ selection: { anchor: at } }); return see(); }; true"""


@needs_browser
class Gap(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)

        def go(run):
            style, para, mode = run
            name = f"{style}-{para}-{mode}"
            diary = Diary(cls.tmp.name, name)
            cls.addClassCleanup(diary.stop)
            steps = [{"js": SEE}]
            for place, text in PLACES.items():
                for what, keys in KEYS[mode].items():
                    steps += [{"keys": "<Esc><Esc>", "after": 0}] if mode == "vim" else []
                    steps += [{"js": f"start({json.dumps(text)})", "name": f"{place}/{what}/0"}, {"wait": 520 if what == "undo" else 0}]
                    for i, k in enumerate(keys, 1):          # (typed at once a letter is one step for undo with what came before)
                        steps += [{"wait": 510 if what == "undo" and k in (E, X, "o") else 0}, {"keys": k, "after": 10}, {"js": "see()", "name": f"{place}/{what}/{i}"}]
            for what, (text, keys, _) in WORDS[mode].items():
                steps += [{"keys": "<Esc><Esc>", "after": 0}] if mode == "vim" else []
                steps += [{"js": f"start({json.dumps(text)})", "name": f"{what}/0"}, {"wait": 520}, *({"keys": k, "after": 10} for k in keys), {"js": "see()", "name": f"{what}/1"}]
            for what, (text, keys) in STILL[mode].items():
                steps += [{"js": f"start({json.dumps(text)})"}, *({"keys": k, "after": 10} for k in keys[:-1]), {"js": "see()", "name": f"{what}/0"}, {"keys": keys[-1], "after": 10}, {"js": "see()", "name": f"{what}/1"}]
            steps += [{"keys": "<Esc><Esc>"}] if mode == "vim" else []
            if mode == "plain":      # what undo keeps of the opened lines, for a word typed under one
                steps += [{"js": "start('A|\\nB')"}, {"keys": E}, {"js": "(card().dispatch({ selection: { anchor: card().state.doc.length } }), kept())", "name": "kept0"}, {"keys": "letters" * 6}, {"js": "kept()", "name": "kept1"}]
            # an old day's look: these are the words of a day read from its file, and what is saved of a line left empty
            steps += [{"js": "start('One.\\n\\nTwo.|')", "name": "old"}, {"keys": "A<CR><Esc>" if mode == "vim" else E}, {"js": "see().text", "name": "left"}]
            # and in Notes, whose lines have no gap but whose blank lines are lower in some looks
            steps += [{"js": "([...document.querySelectorAll('#bar .kp-word')].find((b) => b.textContent === 'Notes').click(), true)"}, {"wait": 900},
                      {"keys": "o" if mode == "vim" else E, "after": 400}, {"keys": "Bits<CR>", "after": 700},
                      {"js": "window.card = () => viewOf(document.querySelector('.kp-ed')); start('First.|\\nThird.')", "name": "notes0"}]
            for i, k in enumerate((E, X, B, B), 1):
                steps += [{"keys": k, "after": 10}, {"js": "see()", "name": f"notes{i}"}]
            if mode == "plain":      # leaving a note takes its last newline out, past what undo keeps of the opened lines
                steps += [{"js": "start('A|')"}, {"wait": 520}, {"keys": E}, {"keys": E}, {"wait": 600}, {"keys": B, "after": 100}, {"keys": "<Esc>", "after": 900},
                          {"js": "!document.querySelector('.kp-ed').offsetHeight", "name": "left the note"}]
            out = Path(cls.tmp.name) / f"{name}.json"
            with open(out, "w", encoding="utf-8") as f:       # (a pipe would lose the end of so much)
                done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], stdout=f, stderr=subprocess.PIPE, text=True, encoding="utf-8", timeout=300,
                                      input=json.dumps([{"address": f"http://127.0.0.1:{diary.port}", "keys": mode, "prefs": {"diary.style": style, "diary.text": json.dumps({"para": para})}, "steps": steps}]))
            if done.returncode:
                raise AssertionError(done.stderr)
            return json.loads(out.read_text(encoding="utf-8"))[0]
        with ThreadPoolExecutor(4) as pool:
            cls.got = dict(zip(RUNS, pool.map(go, RUNS)))

    def each(self, *what):
        """(the keys so far, what was seen before the last of them and after it, all that was seen before) of every step"""
        for run, saw in self.got.items():
            for place in PLACES:
                for w, keys in KEYS[run[2]].items():
                    if w in what:
                        seen = [saw[f"{place}/{w}/{i}"] for i in range(len(keys) + 1)]
                        for i, k in enumerate(keys):
                            self.now = f"{run}, {place}: {''.join(keys[:i + 1])} from {seen[i]['text']!r}"
                            yield k, seen[i], seen[i + 1], seen[:i + 1]

    def still(self, a, b):
        self.assertEqual(len(a["at"]), len(b["at"]), self.now)
        self.assertLessEqual(max(abs(p - q) for p, q in zip(a["at"], b["at"])), .5, (self.now, a["at"], b["at"]))

    def test_the_first_letter_moves_nothing_and_nor_does_taking_it_out(self):
        n = 0
        for k, a, b, _ in self.each("write", "over"):
            if (k == X or (k == B and "x|" in a["text"])) and "- " not in a["text"].split("|")[0].split("\n")[-1]:
                self.still(a, b)
                n += 1
        self.assertGreater(n, 300)

    def test_every_enter_goes_down_and_every_backspace_back(self):
        for k, a, b, past in self.each("write"):
            lines = a["text"].count("\n") - b["text"].count("\n")
            if k in (E, "o") and lines:
                self.assertGreater(b["y"] - a["y"], .6 * a["L"], self.now)
            if k == B and lines:
                self.assertGreater(a["y"] - b["y"], .6 * a["L"], self.now)
                was = [p for p in past if p["text"] == b["text"]]       # (as it was on the way down)
                if was:
                    self.still(was[-1], b)

    def test_backspace_gives_back_the_words_as_they_were(self):
        for run in (("modern", .7, "plain"), ("upland", .7, "plain")):
            for place in ("at the end", "words below", "before words", "before words after a blank line", "in the middle of a sentence", "after a heading"):
                with self.subTest(run, place=place):
                    self.assertEqual(self.got[run][f"{place}/write/16"]["text"], PLACES[place])

    def test_every_newline_is_one_the_keys_wrote(self):
        for run, saw in self.got.items():
            for what, (_, _, words) in WORDS[run[2]].items():
                with self.subTest(run, what=what):
                    self.assertEqual(saw[f"{what}/1"]["text"], words)
            if run[2] == "vim":      # both lines of a block, and the one under r Enter, are seen to go down
                (a, b, c, _), after = saw["a block/0"]["at"], saw["a block/1"]["at"]
                L = saw["a block/0"]["L"]
                self.assertGreater(after[2] - b, .6 * L, run)
                self.assertGreater(after[4] - after[2] - (c - b), .6 * L, run)
                self.assertGreater(saw["r Enter/1"]["at"][2] - saw["r Enter/0"]["at"][1], .6 * L, run)

    def test_the_last_key_moves_nothing(self):
        for run, saw in self.got.items():
            for what in STILL[run[2]]:
                with self.subTest(run, what=what):
                    self.now = f"{run}, {what}"
                    self.assertIn("x", saw[f"{what}/1"]["text"])
                    self.still(saw[f"{what}/0"], saw[f"{what}/1"])

    def test_a_note_can_be_left_after_lines_were_taken_out(self):
        for run, saw in self.got.items():
            if run[2] == "plain":
                self.assertTrue(saw["left the note"], run)

    def test_undo_keeps_nothing_for_a_letter(self):
        for run, saw in self.got.items():
            if run[2] == "plain":
                self.assertEqual(saw["kept0"], saw["kept1"], run)

    def test_undo_and_redo_bring_the_lines_back_where_they_were(self):
        n = 0
        for k, _, b, past in self.each("undo"):
            was = [p for p in past if p["text"].replace("|", "") == b["text"].replace("|", "")]
            if k in ("<C-z>", "<C-y>", "u", "<C-r>") and was:
                self.still(was[-1], b)
                n += 1
        self.assertGreater(n, 200)

    def test_moving_about_moves_nothing(self):
        for k, a, b, _ in self.each("move"):
            if k not in (E, "o"):
                self.still(a, b)

    def test_in_notes_too_the_first_letter_moves_nothing(self):
        for run, saw in self.got.items():
            with self.subTest(run):
                self.now = f"{run}, Notes"
                before, opened, letter, taken, back = (saw[f"notes{i}"] for i in range(5))
                self.assertEqual([opened["text"], letter["text"], back["text"]], ["First.\n|\nThird.", "First.\nx|\nThird.", "First.|\nThird."])
                self.still(opened, letter)
                self.still(letter, taken)
                self.still(before, back)

    def test_an_old_day_and_what_is_written_of_an_empty_line(self):
        for (style, para, mode), saw in self.got.items():
            with self.subTest(style, para=para, mode=mode):
                first, _, second, _ = saw["old"]["at"]
                line = saw["old"]["L"]
                gap = para * 19 if style == "modern" else para / .7 * line
                self.assertAlmostEqual(second - first, line + (max(gap, 19 * .5) if gap else line), delta=1.1)
                self.assertEqual(saw["left"], "One.\n\nTwo.\n|")       # one Enter is one newline


if __name__ == "__main__":
    unittest.main()
