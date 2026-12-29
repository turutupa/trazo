"""Earlier versions, kept by the server (server.py, "earlier versions"): what was in a day's file or kept.md before a
write took something away or removed it, and writes that were not put in the file. Made-up text in a temporary folder,
the server's own functions, a made-up clock."""
import importlib
import os
import stat
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(os.environ.get("CANDLEWICK_ROOT") or Path(__file__).resolve().parent.parent)
sys.path.insert(0, str(ROOT))
DAY = "2026-12-21"
OTHER = "0123456789ab"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.diary = Path(self.tmp.name) / "diary"
        self.diary.mkdir()
        self.home = Path(self.tmp.name) / "home"
        os.environ["DIARY_DIR"] = str(self.diary)
        os.environ["CANDLEWICK_HOME"] = str(self.home)
        os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"
        import server
        self.s = importlib.reload(server)
        self.now = time.mktime((2026, 12, 21, 10, 0, 0, 0, 0, -1))
        self.s.clock = lambda: self.now

    def day(self, d=DAY):
        p = self.diary / d[:4] / f"{d}.md"
        return p.read_text(encoding="utf-8") if p.exists() else None

    def versions(self, name=DAY, diary=None):
        """[(the file's name, its text)] of what was kept of a file, oldest first."""
        folder = self.home / "earlier" / (diary or self.s.DIARY_ID) / name
        return [(p.name, p.read_text(encoding="utf-8")) for p in sorted(folder.glob("*.md"))] if folder.is_dir() else []

    def texts(self, *a, **k):
        return [t for _, t in self.versions(*a, **k)]


class Kept(Base):
    def test_a_removed_day_is_kept(self):
        self.s.put_day(DAY, "Tea\nMilk\n")
        self.assertEqual(self.s.put_day(DAY, "")[0], 200)
        self.assertIsNone(self.day())
        self.assertEqual(self.versions(), [("2026-12-21 10.00.00.md", "Tea\nMilk\n")])
        # (nothing of it in the diary's folder)
        self.assertEqual([p.name for p in self.diary.rglob("*") if p.is_file()], [])

    def test_words_added_keep_nothing(self):
        self.s.put_day(DAY, "Tea\n")
        self.s.put_day(DAY, "Tea\nMilk\n")
        self.s.put_day(DAY, "Tea and a slice of cake\nMilk\n")          # (a line that grew)
        self.s.put_day(DAY, "Milk\n\nTea and a slice of cake\n")        # (the same lines in another order)
        self.assertEqual(self.versions(), [])

    def test_a_line_taken_away_is_kept_once_in_half_a_minute(self):
        self.s.put_day(DAY, "one\ntwo\nthree\nfour\nfive\nsix\nseven\n")
        self.s.put_day(DAY, "one\ntwo\nthree\nfour\nfive\nsix\n")
        self.assertEqual(self.texts(), ["one\ntwo\nthree\nfour\nfive\nsix\nseven\n"])
        self.now += 5
        self.s.put_day(DAY, "one\ntwo\nthree\nfour\nfive\n")            # (one line more, so soon: not kept)
        self.assertEqual(len(self.versions()), 1)
        self.now += 5
        self.s.put_day(DAY, "one\ntwo\nthree\n")                        # (more than a line: kept)
        self.assertEqual(self.texts()[1:], ["one\ntwo\nthree\nfour\nfive\n"])
        self.now += 31
        self.s.put_day(DAY, "one\ntwo\n")                               # (half a minute later: kept)
        self.assertEqual(self.texts()[2:], ["one\ntwo\nthree\n"])

    def test_most_of_a_day_gone_is_kept_however_soon(self):
        self.s.put_day(DAY, "one two three\nfour\n")
        self.s.put_day(DAY, "one two three\n")
        self.now += 1
        self.s.put_day(DAY, "one\n")
        self.assertEqual(self.texts(), ["one two three\nfour\n", "one two three\n"])

    def test_the_same_text_removed_again_is_kept_once(self):
        for _ in range(3):
            self.s.put_day(DAY, "Tea\n")
            self.s.put_day(DAY, "")
            self.now += 60
        self.assertEqual(self.texts(), ["Tea\n"])

    def test_the_lists_are_kept(self):
        _, a = self.s.put_kept({"text": "# Home\n- milk\n- tea\n", "base": ""})
        _, b = self.s.put_kept({"text": "# Home\n- milk\n- tea\n- bread\n", "base": a["version"]})
        self.assertEqual(self.versions("kept"), [])
        self.assertEqual(self.s.put_kept({"text": "# Home\n", "base": b["version"]})[0], 200)
        self.assertEqual(self.texts("kept"), ["# Home\n- milk\n- tea\n- bread\n"])

    def test_a_day_changed_by_another_program_is_kept_when_the_page_writes_over_it(self):
        # (review 4, "as before": the page had Tea, the file was changed elsewhere to Coffee, the page saves Tea!)
        self.s.put_day(DAY, "Tea\n")
        (self.diary / DAY[:4] / f"{DAY}.md").write_text("Coffee and a long talk\n", encoding="utf-8")
        self.assertEqual(self.s.put_day(DAY, "Tea!\n")[0], 200)
        self.assertEqual(self.day(), "Tea!\n")
        self.assertEqual(self.texts(), ["Coffee and a long talk\n"])

    def test_two_long_texts_are_compared_quickly(self):
        # (twelve windows saving 4000 lines each at once must not wait on each other for seconds)
        old = "".join(f"start\nline {i}\n" for i in range(4000))
        new = "".join(f"start\nrow {i} of them\n" for i in range(4000))
        t = time.perf_counter()
        for _ in range(10):
            self.assertEqual(self.s.taken(old, new), (4000, True))
        self.assertLess(time.perf_counter() - t, 2)

    def test_only_the_user_may_read_them(self):
        self.s.put_day(DAY, "Tea\n")
        self.s.put_day(DAY, "")
        if os.name != "posix":
            self.skipTest("the modes of files are a POSIX matter")
        folder = self.home / "earlier" / self.s.DIARY_ID / DAY
        for p in (self.home / "earlier", folder.parent, folder):
            self.assertEqual(stat.S_IMODE(p.stat().st_mode), 0o700, p)
        self.assertEqual(stat.S_IMODE(next(folder.iterdir()).stat().st_mode), 0o600)


class Refused(Base):
    def test_an_overtaken_write_with_words_the_file_lacks_is_kept(self):
        # (review 4, finding 1: the day removed, a window opens, the undo arrives after it)
        self.s.put_day(DAY, "Tea", 1)
        self.s.put_day(DAY, "", 2)
        self.s.opened(10)
        self.assertEqual(self.s.put_day(DAY, "Tea", 3), (409, {"overtaken": 10}))
        self.assertIsNone(self.day())
        self.assertEqual(self.versions(), [("2026-12-21 10.00.00.md", "Tea")])       # (kept when it was removed: not twice)
        # (a first entry that never reached the file, sent before a window opened)
        self.assertEqual(self.s.put_day("2026-12-20", "A first line", 4)[0], 409)
        self.assertEqual(self.versions("2026-12-20"), [("2026-12-21 10.00.00 not written.md", "A first line")])

    def test_an_overtaken_write_that_holds_nothing_more_is_not_kept(self):
        self.s.put_day(DAY, "Tea\nMilk\n", 5)
        self.assertEqual(self.s.put_day(DAY, "Tea\n", 4)[0], 409)
        self.assertEqual(self.s.put_day(DAY, "", 3)[0], 409)
        self.assertEqual(self.versions(), [])

    def test_a_write_of_the_lists_based_on_another_page_is_kept(self):
        self.s.put_kept({"text": "# A\n- one\n", "base": "", "seq": 5})
        code, _ = self.s.put_kept({"text": "# A\n- two\n", "base": "", "seq": 8})
        self.assertEqual(code, 409)
        self.assertEqual(self.versions("kept"), [("2026-12-21 10.00.00 not written.md", "# A\n- two\n")])
        self.assertEqual(self.s.put_kept({"text": "# A\n- late\n- later\n", "base": "", "seq": 7})[0], 409)      # (overtaken)
        self.assertEqual(self.texts("kept")[-1], "# A\n- late\n- later\n")

    def test_another_diarys_write_is_kept_for_that_diary(self):
        self.assertEqual(self.s.put_day(DAY, "Private appointment\n", 2, OTHER)[0], 412)
        self.assertEqual(self.s.put_kept({"text": "# Books\n- Dune\n", "base": "", "seq": 3, "diary": OTHER})[0], 412)
        self.assertEqual(self.texts(diary=OTHER), ["Private appointment\n"])
        self.assertEqual(self.texts("kept", diary=OTHER), ["# Books\n- Dune\n"])
        self.assertEqual(self.versions(), [])
        self.assertIsNone(self.day())
        # (tried again every few seconds with the same words: once)
        self.now += 40
        self.s.put_day(DAY, "Private appointment\n", 4, OTHER)
        self.assertEqual(len(self.versions(diary=OTHER)), 1)

    def test_a_diarys_name_that_is_no_name_keeps_nothing(self):
        for name in ("../../../x", "0123456789AB", "x" * 12, ".."):
            self.assertEqual(self.s.put_day(DAY, "words\n", 2, name)[0], 412)
        self.assertEqual([p for p in Path(self.tmp.name).rglob("*.md")], [])


class NeverInTheWay(Base):
    def block(self):
        """The folder for earlier versions cannot be made: a file stands where it would be."""
        self.home.mkdir(exist_ok=True)
        (self.home / "earlier").write_text("in the way", encoding="utf-8")
        self.s.sys = type("quiet", (), {"stderr": type("e", (), {"write": staticmethod(self.said.append)}), "platform": sys.platform})
        self.addCleanup(setattr, self.s, "sys", sys)

    def setUp(self):
        super().setUp()
        self.said = []

    def test_words_added_are_written(self):
        self.s.put_day(DAY, "one\ntwo\nthree\nfour\n")
        self.block()
        self.assertEqual(self.s.put_day(DAY, "one\ntwo\nthree\nfour\nfive\n")[0], 200)
        self.assertEqual(self.said, [])

    def test_a_line_taken_away_is_written_and_logged(self):
        self.s.put_day(DAY, "one\ntwo\nthree\nfour\n")
        self.block()
        self.assertEqual(self.s.put_day(DAY, "one\ntwo\nthree\n")[0], 200)
        self.assertEqual(self.day(), "one\ntwo\nthree\n")
        self.assertEqual(len(self.said), 1)
        self.assertIn("could not be kept", self.said[0])

    def test_a_day_is_not_removed_without_its_version(self):
        self.s.put_day(DAY, "one\ntwo\nthree\nfour\n")
        self.block()
        code, answer = self.s.put_day(DAY, "")
        self.assertEqual(code, 500)
        self.assertEqual(self.day(), "one\ntwo\nthree\nfour\n")
        self.assertEqual(self.s.put_day(DAY, "one\n")[0], 500)          # (most of it)
        self.assertEqual(self.day(), "one\ntwo\nthree\nfour\n")

    def test_the_lists_are_not_emptied_without_their_version(self):
        _, a = self.s.put_kept({"text": "# Home\n- milk\n- tea\n", "base": ""})
        self.block()
        self.assertEqual(self.s.put_kept({"text": "", "base": a["version"]})[0], 500)
        self.assertEqual(self.s.read_kept()[0], "# Home\n- milk\n- tea\n")
        self.assertEqual(self.s.put_kept({"text": "# Home\n- milk\n- tea\n- bread\n", "base": a["version"]})[0], 200)

    def test_an_overtaken_write_is_answered_all_the_same(self):
        self.s.put_day(DAY, "newer", 7)
        self.block()
        self.assertEqual(self.s.put_day(DAY, "older words", 5), (409, {"overtaken": 7}))


class Thinned(Base):
    def test_all_of_two_days_then_one_a_day_then_none_but_the_last(self):
        folder = self.home / "earlier" / self.s.DIARY_ID / DAY
        folder.mkdir(parents=True)
        names = ["2026-12-21 09.00.00.md", "2026-12-21 08.00.00.md", "2026-12-20 23.00.00.md", "2026-12-20 07.00.00.md",
                 "2026-12-19 22.00.00.md", "2026-12-19 21.00.00 not written.md", "2026-12-19 06.00.00.md",
                 "2026-10-01 12.00.00.md", "2026-10-01 11.00.00.md", "2026-09-22 10.00.00.md",       # (90 days before)
                 "2026-09-21 10.00.00.md", "2025-01-01 10.00.00.md", "notes of mine.md"]
        for n in names:
            (folder / n).write_text(n, encoding="utf-8")
        self.s.thin_earlier(folder)
        self.assertEqual(sorted(p.name for p in folder.iterdir()), sorted([
            "2026-12-21 09.00.00.md", "2026-12-21 08.00.00.md", "2026-12-20 23.00.00.md", "2026-12-20 07.00.00.md",
            "2026-12-19 22.00.00.md", "2026-10-01 12.00.00.md", "2026-09-22 10.00.00.md", "notes of mine.md"]))

    def test_the_last_one_left_stays(self):
        folder = self.home / "earlier" / self.s.DIARY_ID / "kept"
        folder.mkdir(parents=True)
        for n in ("2024-03-01 10.00.00.md", "2024-02-01 10.00.00.md"):
            (folder / n).write_text(n, encoding="utf-8")
        self.s.thin_all_earlier()
        self.assertEqual([p.name for p in folder.iterdir()], ["2024-03-01 10.00.00.md"])

    def test_a_new_version_thins_its_folder(self):
        self.now -= 10 * 86400
        self.s.put_day(DAY, "one\ntwo\nthree\nfour\n")
        self.s.put_day(DAY, "one\ntwo\n")
        self.now += 60
        self.s.put_day(DAY, "")
        self.assertEqual(len(self.versions()), 2)
        self.now += 10 * 86400
        self.s.put_day(DAY, "new\n")
        self.s.put_day(DAY, "")
        self.assertEqual(self.texts(), ["one\ntwo\n", "new\n"])


if __name__ == "__main__":
    unittest.main()
