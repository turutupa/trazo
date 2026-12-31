"""Saving (src/saver.js, and the order of writes in server.py).

The server's part by itself: writes are written in the order of their numbers, a window that opens fences off what was
sent before it, another diary's write is refused, and a write without a number is written as it comes.

The saver with the server's own functions, a made-up clock and a made-up network (tests/saver.mjs, no page): a few
thousand randomized runs with fixed seeds must all hold, and with each rule of the saver or the server taken out in turn
the same runs must fail. TRAZO_SAVER_RUNS says how many (the long version is `node tests/saver.mjs --runs 20000`).
That part is skipped where node is missing."""
import importlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
DAY = "2026-12-21"
RUNS = os.environ.get("TRAZO_SAVER_RUNS", "3000")


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.diary = Path(self.tmp.name) / "diary"
        self.diary.mkdir()
        os.environ["DIARY_DIR"] = str(self.diary)
        os.environ["TRAZO_HOME"] = str(Path(self.tmp.name) / "home")
        os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"
        import server
        self.s = importlib.reload(server)

    def tearDown(self):
        self.tmp.cleanup()

    def day(self):
        p = self.diary / DAY[:4] / f"{DAY}.md"
        return p.read_text(encoding="utf-8") if p.exists() else None

    def serve(self):
        self.s.H.log_message = lambda *a: None
        srv = ThreadingHTTPServer(("127.0.0.1", 0), self.s.H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return f"http://127.0.0.1:{srv.server_address[1]}"

    def call(self, url, method="GET", body=None, headers=None):
        req = urllib.request.Request(url, method=method, data=body, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())


class Order(Base):
    def test_a_late_write_of_a_day_is_not_written(self):
        self.assertEqual(self.s.put_day(DAY, "newer", 7), (200, {"ok": True}))
        self.assertEqual(self.s.put_day(DAY, "older", 5), (409, {"overtaken": 7}))
        self.assertEqual(self.day(), "newer")
        self.assertEqual(self.s.put_day(DAY, "newest", 8)[0], 200)
        self.assertEqual(self.day(), "newest")

    def test_a_late_deletion_of_a_day_does_not_remove_it(self):
        # (review 3, as before: the day emptied, that write held up, the undo written first)
        self.s.put_day(DAY, "Tea", 1)
        self.assertEqual(self.s.put_day(DAY, "Tea", 3)[0], 200)
        self.assertEqual(self.s.put_day(DAY, "", 2)[0], 409)
        self.assertEqual(self.day(), "Tea")

    def test_each_day_has_its_own_order(self):
        self.s.put_day(DAY, "one", 9)
        self.assertEqual(self.s.put_day("2026-12-20", "another day", 4)[0], 200)

    def test_a_write_without_a_number_is_written_as_it_comes(self):
        self.s.put_day(DAY, "numbered", 9)
        self.assertEqual(self.s.put_day(DAY, "by hand"), (200, {"ok": True}))
        self.assertEqual(self.day(), "by hand")
        self.assertEqual(self.s.put_day(DAY, "older", 8)[0], 409)        # (and it changes no order)

    def test_a_window_that_opens_fences_off_what_was_sent_before(self):
        self.s.put_day(DAY, "as the new window read it", 3)
        self.s.opened(10)
        self.assertEqual(self.s.put_day(DAY, "from the window that closed", 6), (409, {"overtaken": 10}))
        self.assertEqual(self.s.put_kept({"text": "# A\n", "base": "", "seq": 6}), (409, {"overtaken": 10}))
        self.assertEqual(self.day(), "as the new window read it")
        self.assertEqual(self.s.put_day(DAY, "from the new window", 11)[0], 200)

    def test_the_lists_are_written_in_order_too(self):
        code, a = self.s.put_kept({"text": "# A\n- one\n", "base": "", "seq": 5})
        self.assertEqual(code, 200)
        self.assertEqual(self.s.put_kept({"text": "# A\n", "base": "", "seq": 4}), (409, {"overtaken": 5}))
        # (a write on another page than the file's is told what is there, and its number is remembered all the same)
        code, b = self.s.put_kept({"text": "# A\n- two\n", "base": "", "seq": 8})
        self.assertEqual((code, b["text"], b["version"]), (409, "# A\n- one\n", a["version"]))
        self.assertEqual(self.s.put_kept({"text": "# A\n- late\n", "base": a["version"], "seq": 7}), (409, {"overtaken": 8}))
        self.assertEqual(self.s.read_kept()[0], "# A\n- one\n")

    def test_another_diarys_write_is_refused(self):
        self.s.put_day(DAY, "mine", 1, self.s.DIARY_ID)
        self.assertEqual(self.s.put_day(DAY, "another diary's", 2, "0123456789ab")[0], 412)
        self.assertEqual(self.day(), "mine")
        self.assertEqual(self.s.put_kept({"text": "# Books\n- Dune\n", "base": "", "seq": 3, "diary": "0123456789ab"})[0], 412)
        self.assertFalse((self.diary / "kept.md").exists())
        self.assertEqual(self.s.put_kept({"text": "# Books\n- Dune\n", "base": "", "seq": 3, "diary": self.s.DIARY_ID})[0], 200)
        self.assertEqual(self.s.put_day(DAY, "mine again", 2, self.s.DIARY_ID)[0], 200)       # (the refused one changed no order)

    def test_a_number_that_is_none_is_a_bad_request(self):
        for seq in ("7", -1, 1.5, True):
            self.assertEqual(self.s.put_kept({"text": "x", "base": "", "seq": seq})[0], 400, seq)

    def test_over_the_wire(self):
        url = self.serve()
        code, r = self.call(url + "/api/days?limit=1")
        self.assertEqual((code, r["diary"]), (200, self.s.DIARY_ID))
        put = lambda text, **h: self.call(f"{url}/api/day/{DAY}", "PUT", text.encode(), h)
        self.assertEqual(put("newer", **{"x-cw-seq": "7", "x-cw-diary": self.s.DIARY_ID}), (200, {"ok": True}))
        self.assertEqual(put("older", **{"x-cw-seq": "5"}), (409, {"overtaken": 7}))
        self.assertEqual(put("other", **{"x-cw-seq": "9", "x-cw-diary": "0123456789ab"})[0], 412)
        self.assertEqual(put("bad", **{"x-cw-seq": "nine"})[0], 400)
        self.assertEqual(self.day(), "newer")
        self.assertEqual(self.call(url + "/api/days?limit=1", headers={"x-cw-seq": "20"})[0], 200)                  # (a window opens)
        self.assertEqual(put("sent before it", **{"x-cw-seq": "12"}), (409, {"overtaken": 20}))
        self.assertEqual(put("sent after it", **{"x-cw-seq": "21"}), (200, {"ok": True}))
        self.assertEqual(put("no number")[0], 200)
        self.assertEqual(self.day(), "no number")


@unittest.skipUnless(shutil.which("node"), "needs node")
class Versions(Base):
    """A day open in two windows: a write names the version it was written from."""
    def test_another_windows_words_are_not_written_over(self):
        s = self.s
        code, a = s.put_day(DAY, "Tea", 1, None, "")
        self.assertEqual((code, a["version"]), (200, s.day_there(DAY)[1]))
        b = s.put_day(DAY, "Tea\nfrom the other", 2, None, a["version"])[1]
        self.assertEqual(s.put_day(DAY, "Tea\nfrom this one", 3, None, a["version"]), (409, {"text": "Tea\nfrom the other", "version": b["version"]}))
        self.assertEqual(self.day(), "Tea\nfrom the other")
        self.assertEqual(s.put_day(DAY, "", 4, None, a["version"])[0], 409)        # (nor taken away)
        self.assertEqual(s.put_day(DAY, "Tea\nboth", 5, None, b["version"])[0], 200)
        # a day taken away meanwhile, and one that came to be
        self.assertEqual(s.put_day(DAY, "", 6)[0], 200)
        self.assertEqual(s.put_day(DAY, "Tea\nboth, more", 7, None, b["version"]), (409, {"text": "", "version": ""}))
        self.assertEqual(s.put_day(DAY, "Tea", 8, None, "")[0], 200)
        self.assertEqual(s.put_day(DAY, "Coffee", 9, None, "")[0], 409)

    def test_its_own_writes_not_answered_yet_are_no_other_windows(self):
        s = self.s
        first = s.put_day(DAY, "T", 1, None, "")[1]["version"]
        self.assertEqual(s.put_day(DAY, "Te", 2, None, first)[0], 200)
        self.assertEqual(s.put_day(DAY, "Tea", 3, None, first, (2,))[0], 200)
        self.assertEqual(s.put_day(DAY, "Tea", 4, None, first)[0], 409)
        s.put_day(DAY, "the other's", 5)
        self.assertEqual(s.put_day(DAY, "Teas", 6, None, first, (2, 3))[0], 409)
        # another editor changed the file after this window's write
        self.assertEqual(s.put_day(DAY, "mine", 7)[0], 200)
        s.day_path(DAY).write_text("by hand", encoding="utf-8")
        self.assertEqual(s.put_day(DAY, "mine, more", 8, None, first, (7,))[0], 409)

    def test_over_the_wire(self):
        base = self.serve()
        s, day = self.s, f"{base}/api/day/{DAY}"
        self.assertEqual(self.call(day), (200, {"text": "", "version": "", "diary": s.DIARY_ID}))
        code, got = self.call(day, "PUT", b"Tea", {"x-cw-seq": "1", "x-cw-base": "-"})
        self.assertEqual((code, self.call(day)[1]["version"]), (200, got["version"]))
        self.assertEqual(self.call(day, "PUT", b"Teas", {"x-cw-seq": "2", "x-cw-base": "-", "x-cw-after": "1"})[0], 200)
        self.assertEqual(self.call(day, "PUT", b"Coffee", {"x-cw-seq": "3", "x-cw-base": got["version"]}), (409, {"text": "Teas", "version": s.day_there(DAY)[1]}))
        self.assertEqual(self.call(f"{base}/api/days?limit=3")[1]["days"][0]["version"], s.day_there(DAY)[1])
        for head in ({"x-cw-base": "x"}, {"x-cw-base": "-", "x-cw-after": "1;2"}, {"x-cw-base": "-", "x-cw-after": "1,"}):
            self.assertEqual(self.call(day, "PUT", b"no", {"x-cw-seq": "4", **head})[0], 400)
        self.assertEqual(self.day(), "Teas")


class Runs(unittest.TestCase):
    def sim(self, *args):
        done = subprocess.run(["node", str(ROOT / "tests/saver.mjs"), *args], capture_output=True, text=True, encoding="utf-8", timeout=300)
        self.assertIn(done.returncode, (0, 1), done.stderr[-3000:])
        return json.loads(done.stdout.strip().splitlines()[-1]), done.stderr

    def test_the_runs_hold(self):
        got, said = self.sim("--runs", RUNS)
        self.assertEqual(got["failed"], 0, said[-6000:])
        self.assertEqual(got["runs"], int(RUNS))

    def test_without_any_one_rule_the_runs_fail(self):
        rules, _ = self.sim("--rules")
        self.assertGreaterEqual(len(rules), 21)
        for rule, says in rules.items():
            with self.subTest(rule):
                # (a copy read in that the storage does not let the window replace is rare in the runs, 1 in 100,000:
                # the one run that has it)
                runs = ("--from", "64149", "--runs", "1") if rule == "copy-stale" else ("--runs", RUNS)
                got, _ = self.sim(*runs, "--quiet", "--without", rule)
                self.assertGreater(got["failed"], 0, f"nothing failed when {says}")

    def test_the_join(self):
        got, _ = self.sim("--join")
        for j in got:
            with self.subTest(j["name"]):
                self.assertEqual(j["got"], j["want"])


if __name__ == "__main__":
    unittest.main()
