"""The timeline's dates on the server: /api/dates lists every written day from one walk of the folders (and nothing that
is not a day), a month's first words come as plain words, and /api/days pages around a day far back (`around`, `after`,
`before`) with `prev` and `next` telling the page where its stretches join. Nothing here writes a diary file.
python3 -B -m unittest discover -s tests -p test_dates.py"""
import importlib
import json
import os
import random
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def diary_days(n, seed=7, end=None):
    """n written days ending yesterday-ish, with gaps of one to nine days between some of them (the same every run)."""
    rnd = random.Random(seed)
    d = end or date.today() - timedelta(days=1)
    out = []
    while len(out) < n:
        out.append(d.isoformat())
        d -= timedelta(days=1 if rnd.random() < 0.6 else rnd.randint(2, 9))
    return sorted(out)


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.diary = Path(self.tmp.name) / "diary"
        self.diary.mkdir()
        os.environ["DIARY_DIR"] = str(self.diary)
        os.environ["TRAZO_HOME"] = str(Path(self.tmp.name) / "home")       # (earlier versions are kept there)
        os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"   # never called here
        import server
        self.s = importlib.reload(server)
        self.srv = self.s.ThreadingHTTPServer(("127.0.0.1", 0), self.s.H)
        self.srv.RequestHandlerClass.log_message = lambda *a: None
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def write(self, days, text=lambda d: f"@ 21:40\nOn {d} I walked.\n"):
        for d in days:
            p = self.diary / d[:4] / f"{d}.md"
            p.parent.mkdir(exist_ok=True)
            p.write_text(text(d), encoding="utf-8")

    def get(self, path):
        try:
            with urllib.request.urlopen(self.base + path, timeout=10) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def files(self):
        """Every file in the diary with its size and change time, to show that nothing was written."""
        return {str(p): (p.stat().st_size, p.stat().st_mtime_ns) for p in self.diary.rglob("*") if p.is_file()}


class List(Base):
    def test_every_written_day_for_9_200_and_1200(self):
        for n in (9, 200, 1200):
            with self.subTest(n=n):
                for p in self.diary.rglob("*.md"):
                    p.unlink()
                days = diary_days(n, seed=n)
                self.write(days)
                code, r = self.get("/api/dates")
                self.assertEqual(code, 200)
                self.assertEqual(r["dates"], days)
                self.assertEqual(r["today"], date.today().isoformat())

    def test_only_days_are_listed(self):
        self.write(["2025-03-14", "2026-01-02"])
        (self.diary / "kept.md").write_text("A kept line.\n")
        (self.diary / "dates.txt").write_text("03-14 Ana\n")
        (self.diary / "2026" / "notes.md").write_text("not a day\n")
        (self.diary / "2026" / "2026-01-03.md.bak").write_text("a copy\n")
        (self.diary / "2026" / "2026-02-31.md").write_text("no such day\n")
        (self.diary / "2026" / "2025-07-01.md").write_text("in the wrong year's folder\n")
        (self.diary / "2026" / "2026-01-02").mkdir()                       # a day's photo folder
        (self.diary / "2026" / "2026-01-02" / "2026-01-05.md").write_text("deeper\n")
        (self.diary / ".trash" / "2026-01-04").mkdir(parents=True)
        (self.diary / ".trash" / "2026-01-04.md").write_text("thrown away\n")
        (self.diary / "kept").mkdir()
        (self.diary / "kept" / "2026-01-06.md").write_text("not a year folder\n")
        code, r = self.get("/api/dates")
        self.assertEqual(r["dates"], ["2025-03-14", "2026-01-02"])

    def test_no_diary_folder_yet(self):
        self.diary.rmdir()
        self.assertEqual(self.get("/api/dates")[1]["dates"], [])

    def test_1200_days_are_listed_quickly_without_reading_them(self):
        self.write(diary_days(1200, seed=3))
        self.get("/api/dates")                                             # the disk cache, as on a second open
        opened = []
        real = Path.read_text
        Path.read_text = lambda p, *a, **k: opened.append(p) or real(p, *a, **k)
        try:
            took = []
            for _ in range(5):
                t = time.perf_counter()
                code, r = self.get("/api/dates")
                took.append(time.perf_counter() - t)
        finally:
            Path.read_text = real
        self.assertEqual(len(r["dates"]), 1200)
        self.assertEqual(opened, [])
        # measured here about 3 ms with the round trip; a few tens of ms is the budget
        self.assertLess(min(took), 0.05, took)

    def test_opening_writes_nothing(self):
        days = diary_days(40)
        self.write(days, lambda d: f"# {d}\n\n@ 08:15\n**Rain.** Then sun.\n")
        (self.diary / "kept.md").write_text("A kept line.\n")
        before = self.files()
        self.get("/api/dates")
        for m in sorted({d[:7] for d in days}):
            self.get(f"/api/dates?month={m}")
        self.get("/api/days?limit=10")
        self.get(f"/api/days?around={days[5]}&limit=9")
        self.get(f"/api/days?after={days[3]}&before={days[30]}&limit=10")
        self.assertEqual(self.files(), before)


class Words(Base):
    def test_a_months_first_words_are_plain(self):
        texts = {
            "2025-03-01": "@ 21:40\n**Rain** all day, and _wet_ feet.\n",
            "2025-03-02": "> [!private]\n> Only for me.\n",
            "2025-03-03": "# The weir\n\nA long walk.\n",
            "2025-03-04": "![The weir.](2025-03-04/weir.jpg \"small\")\n\n| a | b |\n|---|---|\n| 1 | 2 |\nAfter the table.\n",
            "2025-03-05": "- [x] buy bread\n- [ ] call Ana\n",
            "2025-03-06": "~ Tired but glad.\n",
            "2025-03-07": "> [!q] What was the best of it?\n> The light on the [river](https://x.org).\n",
            "2025-03-08": "@ 07:00\n\n\n",
            "2025-03-09": "1. first `thing`\n2. second\n",
            "2025-03-10": "---\n~~gone~~ and *here*\n",
            "2025-03-11": "\\*so* and **5 \\* 3**\n",
        }
        self.write(texts, lambda d: texts[d])
        self.write(["2025-02-28", "2025-04-01"])
        code, r = self.get("/api/dates?month=2025-03")
        self.assertEqual(code, 200)
        self.assertEqual(r["words"], {
            "2025-03-01": "Rain all day, and wet feet.",
            "2025-03-02": "Only for me.",
            "2025-03-03": "The weir",
            "2025-03-04": "After the table.",
            "2025-03-05": "buy bread",
            "2025-03-06": "Tired but glad.",
            "2025-03-07": "The light on the river.",
            "2025-03-08": "",
            "2025-03-09": "first thing",
            "2025-03-10": "gone and here",
            "2025-03-11": "*so and 5 * 3",
        })

    def test_words_are_read_from_the_start_of_the_file_only(self):
        self.write(["2025-05-05"], lambda d: "\n" * 5000 + "Too far down.\n")
        self.write(["2025-05-06"], lambda d: "Short and sweet, é ü.\n" + "x" * 20000)
        r = self.get("/api/dates?month=2025-05")[1]["words"]
        self.assertEqual(r["2025-05-05"], "")
        self.assertEqual(r["2025-05-06"], "Short and sweet, é ü.")

    def test_a_long_first_line_is_cut(self):
        self.write(["2025-05-07"], lambda d: "word " * 100)
        self.assertEqual(len(self.get("/api/dates?month=2025-05")[1]["words"]["2025-05-07"]), 200)

    def test_bad_month(self):
        for q in ["2025-3", "2025", "../2025-03", "2025-03-01"]:
            self.assertEqual(self.get(f"/api/dates?month={q}")[0], 400, q)


class Paging(Base):
    def setUp(self):
        super().setUp()
        self.days = diary_days(200, seed=11)
        self.write(self.days)

    def page(self, **q):
        code, r = self.get("/api/days?" + "&".join(f"{k}={v}" for k, v in q.items()))
        self.assertEqual(code, 200, r)
        return r, [d["date"] for d in r["days"]]

    def test_newest_page_is_as_before(self):
        r, got = self.page(limit=10)
        self.assertEqual(got, self.days[-10:])
        self.assertEqual(r["prev"], self.days[-11])
        self.assertIsNone(r["next"])
        self.assertTrue(r["older"])

    def test_around_a_day_far_back(self):
        far = self.days[60]
        r, got = self.page(around=far, limit=9)
        self.assertEqual(got, self.days[56:65])
        self.assertEqual((r["prev"], r["next"]), (self.days[55], self.days[65]))
        self.assertTrue(r["older"])

    def test_around_a_day_with_nothing_written_lands_on_the_nearest(self):
        a, b = next((x, y) for x, y in zip(self.days, self.days[1:])
                    if date.fromisoformat(y) - date.fromisoformat(x) > timedelta(days=2) and x > self.days[20])
        gap = (date.fromisoformat(a) + timedelta(days=1)).isoformat()
        r, got = self.page(around=gap, limit=9)
        self.assertIn(a, got)
        self.assertIn(b, got)
        self.assertEqual(sorted(got), got)
        self.assertEqual(len(got), 9)

    def test_around_at_the_ends(self):
        r, got = self.page(around=self.days[1], limit=9)
        self.assertEqual(got, self.days[:9])
        self.assertIsNone(r["prev"])
        self.assertFalse(r["older"])
        self.assertEqual(r["next"], self.days[9])
        r, got = self.page(around="1990-01-01", limit=9)
        self.assertEqual(got, self.days[:9])
        r, got = self.page(around=self.days[-1], limit=9)
        self.assertEqual(got, self.days[-9:])
        self.assertIsNone(r["next"])

    def test_around_inside_a_stretch_the_page_has(self):
        """Between two stretches the page has: only the days strictly between them come."""
        lo, hi = self.days[50], self.days[56]
        r, got = self.page(around=self.days[53], after=lo, before=hi, limit=9)
        self.assertEqual(got, self.days[51:56])
        self.assertEqual((r["prev"], r["next"]), (lo, hi))

    def test_after_fills_a_seam_from_above(self):
        lo, hi = self.days[40], self.days[80]
        r, got = self.page(after=lo, before=hi, limit=10)
        self.assertEqual(got, self.days[41:51])
        self.assertEqual((r["prev"], r["next"]), (lo, self.days[51]))
        r, got = self.page(before=hi, limit=10)                            # and from below
        self.assertEqual(got, self.days[70:80])
        self.assertEqual((r["prev"], r["next"]), (self.days[69], hi))
        r, got = self.page(after=self.days[75], before=hi, limit=10)      # the last few: the seam closes
        self.assertEqual(got, self.days[76:80])
        self.assertEqual((r["prev"], r["next"]), (self.days[75], hi))

    def test_after_alone_runs_to_today(self):
        r, got = self.page(after=self.days[-4], limit=10)
        self.assertEqual(got, self.days[-3:])
        self.assertIsNone(r["next"])

    def test_paging_down_from_far_back_meets_every_day_once(self):
        r, got = self.page(around=self.days[30], limit=9)
        seen = list(got)
        while r["next"]:
            r, got = self.page(after=seen[-1], limit=10)
            seen += got
        r, got = self.page(before=seen[0], limit=10)
        while True:
            seen = got + seen
            if not r["older"]:
                break
            r, got = self.page(before=seen[0], limit=10)
        self.assertEqual(seen, self.days)

    def test_week_before_counts_the_whole_diary(self):
        """Upland's birds: the days of the same week before the first day sent, whether or not the page has them."""
        for i in range(20, 120):
            d = date.fromisoformat(self.days[i])
            monday = (d - timedelta(days=d.weekday())).isoformat()
            want = sum(monday <= x < self.days[i] for x in self.days)
            if want:
                r, got = self.page(around=self.days[i + 4], limit=9)
                self.assertEqual(got[0], self.days[i])
                self.assertEqual(r["weekBefore"], want)
                return
        self.fail("no day with others before it in its week")

    def test_labels_span_the_gaps_around_a_far_stretch(self):
        # an unwritten day after each written one from 53 to 63: the gap before the stretch, inside it and after it
        empty = {i: (date.fromisoformat(self.days[i]) + timedelta(days=1)).isoformat() for i in range(53, 64)}
        empty = {i: e for i, e in empty.items() if e not in self.days}
        self.assertTrue({53, 62} & set(empty) and set(range(54, 62)) & set(empty), "the made-up diary needs gaps here")
        (self.diary / "dates.txt").write_text("".join(f"{d} mark {d}\n" for d in self.days[50:60]) +
                                              "".join(f"{e} after {i}\n" for i, e in empty.items()))
        r, got = self.page(around=self.days[58], limit=9)
        self.assertEqual(got, self.days[54:63])
        for d in self.days[54:60]:
            self.assertIn(f"mark {d}", r["days"][self.days.index(d) - 54]["labels"])
        # every empty special day from the written day before these to the one after them, and none beyond
        for i, e in empty.items():
            self.assertEqual(r["spanLabels"].get(e), [f"after {i}"] if 53 <= i <= 62 else None, (i, e))

    def test_bad_dates(self):
        for q in ["around=2025-3-1", "after=x", "before=../2025-01-01", "around=2025-03-01%27"]:
            self.assertEqual(self.get(f"/api/days?{q}")[0], 400, q)


if __name__ == "__main__":
    unittest.main()
