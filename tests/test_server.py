"""What the server does with requests that are not as the page sends them: a body cut off in the middle, a length that
is missing or wrong, dates that do not exist, and a page of another site posting to this port. None of them may change
a day, the settings or Kept. Made-up text in a temporary folder; the requests are written by hand on a socket, since
no client library would send them."""
import importlib
import json
import os
import socket
import sys
import tempfile
import threading
import unittest
import urllib.request
from unittest import mock
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

DAY = "2026-12-21"
TEXT = "Walked to the orchard after work.\nThe wind was in the trees.\n"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.diary = Path(self.tmp.name) / "diary"
        self.diary.mkdir()
        os.environ["DIARY_DIR"] = str(self.diary)
        os.environ["TRAZO_HOME"] = str(Path(self.tmp.name) / "home")
        os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"     # never called
        import server
        self.s = importlib.reload(server)
        self.s.H.log_message = lambda *a: None
        srv = ThreadingHTTPServer(("127.0.0.1", 0), self.s.H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        self.port = srv.server_address[1]
        self.file = self.diary / DAY[:4] / f"{DAY}.md"
        self.file.parent.mkdir(parents=True)
        self.file.write_text(TEXT, encoding="utf-8")

    def send(self, method, path, headers=(), body=b"", half=True, host=None):
        """One request, written as given; the sending side is then closed (`half`), as a cut connection is.
        Returns (status, the answer's body as JSON or None)."""
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as c:
            head = "".join(f"{k}: {v}\r\n" for k, v in headers)
            named = "".join(f"Host: {h}\r\n" for h in ([f"127.0.0.1:{self.port}"] if host is None else host))
            c.sendall(f"{method} {path} HTTP/1.1\r\n{named}{head}\r\n".encode() + body)
            if half:
                c.shutdown(socket.SHUT_WR)
            got = b""
            while True:
                part = c.recv(65536)
                if not part:
                    break
                got += part
        top, _, rest = got.partition(b"\r\n\r\n")
        try:
            answer = json.loads(rest)
        except ValueError:
            answer = None
        return int(top.split()[1]), answer

    def day(self):
        return self.file.read_text(encoding="utf-8") if self.file.exists() else None


class Bodies(Base):
    def test_a_whole_body_is_written(self):
        new = "All of it arrived.\n".encode()
        self.assertEqual(self.send("PUT", f"/api/day/{DAY}", [("Content-Length", len(new))], new)[0], 200)
        self.assertEqual(self.day(), "All of it arrived.\n")

    def test_a_body_cut_short_does_not_replace_the_day(self):
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 100)], b"Hello")
        self.assertEqual(code, 400)
        self.assertEqual(self.day(), TEXT)

    def test_a_body_that_never_came_does_not_remove_the_day(self):
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 100)], b"")
        self.assertEqual(code, 400)
        self.assertEqual(self.day(), TEXT)

    def test_no_length_does_not_remove_the_day(self):
        code, _ = self.send("PUT", f"/api/day/{DAY}")
        self.assertEqual(code, 411)
        self.assertEqual(self.day(), TEXT)

    def test_a_length_that_is_no_number_or_negative_is_refused(self):
        for n in ("-1", "abc", ""):
            code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", n)], b"Everything after this, to the end.")
            self.assertEqual(code, 400, n)
            self.assertEqual(self.day(), TEXT, n)

    def test_two_lengths_that_differ_do_not_remove_the_day(self):
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 0), ("Content-Length", 5)], b"hello")
        self.assertEqual(code, 400)
        self.assertEqual(self.day(), TEXT)
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 5), ("Content-Length", 0)], b"hello")
        self.assertEqual(code, 400)
        self.assertEqual(self.day(), TEXT)

    def test_a_length_must_be_plain_digits(self):
        for n in ("-0", "+5", "0x5", "5_0", "5.0"):
            code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", n)], b"hello")
            self.assertEqual(code, 400, n)
            self.assertEqual(self.day(), TEXT, n)

    def test_a_body_sent_in_chunks_is_refused_whole(self):
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 0), ("Transfer-Encoding", "chunked")], b"5\r\nhello\r\n0\r\n\r\n")
        self.assertEqual(code, 400)
        self.assertEqual(self.day(), TEXT)

    def test_an_emptied_day_sent_whole_is_removed(self):
        self.assertEqual(self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 0)])[0], 200)
        self.assertIsNone(self.day())

    def test_bytes_that_are_not_text_are_refused(self):
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 2)], b"\xff\xfe")
        self.assertEqual(code, 400)
        self.assertEqual(self.day(), TEXT)

    def test_too_large_is_still_too_large(self):
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", 2_000_001)], b"x")
        self.assertEqual(code, 413)
        self.assertEqual(self.day(), TEXT)

    def test_settings_cut_short_or_with_a_negative_length_change_nothing(self):
        whole = json.dumps({"diary.motion": "on"}).encode()
        for headers, body in (([("Content-Length", len(whole) + 20)], whole), ([("Content-Length", -1)], whole)):
            code, _ = self.send("POST", "/api/prefs", headers, body)
            self.assertEqual(code, 400)
            self.assertEqual(self.s.load_prefs(), {})

    def test_kept_cut_short_or_with_a_negative_length_is_not_saved(self):
        whole = json.dumps({"text": "# Films\n- Dune\n", "base": ""}).encode()
        for n in (len(whole) + 20, -1):
            code, _ = self.send("PUT", "/api/kept", [("Content-Length", n)], whole)
            self.assertEqual(code, 400)
            self.assertFalse((self.diary / "kept.md").exists())

    def test_a_photo_with_a_negative_length_is_refused(self):
        code, _ = self.send("POST", f"/api/photo/{DAY}", [("Content-Length", -1), ("X-Filename", "a.png")], b"\x89PNG\r\n\x1a\n" + b"0" * 64)
        self.assertEqual(code, 400)
        self.assertFalse((self.diary / DAY[:4] / DAY).exists())


class Dates(Base):
    def get(self, path):
        return self.send("GET", path, half=False)

    def test_a_limit_that_is_no_number(self):
        code, r = self.get("/api/days?limit=abc")
        self.assertEqual(code, 400)
        self.assertIn("error", r)

    def test_dates_that_do_not_exist(self):
        for q in ("before=2026-13-45", "after=2026-02-31", "around=2026-00-10"):
            code, r = self.get(f"/api/days?{q}")
            self.assertEqual(code, 400, q)
            self.assertIn("error", r, q)

    def test_a_month_that_does_not_exist(self):
        self.assertEqual(self.get("/api/dates?month=2026-13")[0], 400)
        self.assertEqual(self.get("/api/dates?month=2026-12")[0], 200)

    def test_a_day_that_does_not_exist_is_not_written(self):
        body = b"On a day that is not one.\n"
        code, _ = self.send("PUT", "/api/day/2026-02-31", [("Content-Length", len(body))], body)
        self.assertEqual(code, 400)
        self.assertFalse((self.diary / "2026" / "2026-02-31.md").exists())

    def test_a_far_date_asks_for_no_more_labels_than_the_diary_spans(self):
        asked = []
        real = self.s.labels_for
        self.s.labels_for = lambda d, table: (asked.append(d), real(d, table))[1]
        self.addCleanup(setattr, self.s, "labels_for", real)
        code, r = self.get("/api/days?before=9999-12-31&limit=1")
        self.assertEqual(code, 200)
        self.assertEqual([d["date"] for d in r["days"]], [DAY])
        self.assertLess(len(asked), 1500, "a label was looked up for each day up to the year 9999")

    def test_real_dates_still_answer(self):
        code, r = self.get(f"/api/days?around={DAY}&limit=9")
        self.assertEqual(code, 200)
        self.assertEqual([d["date"] for d in r["days"]], [DAY])


class OtherSites(Base):
    PREFS = json.dumps({"diary.motion": "on", "diary.keys": "plain"}).encode()

    def post(self, site):
        headers = [("Content-Type", "text/plain"), ("Content-Length", len(self.PREFS))]
        if site:
            headers.append(("Sec-Fetch-Site", site))
        return self.send("POST", "/api/prefs", headers, self.PREFS)[0]

    def test_another_sites_page_cannot_change_the_settings(self):
        for site in ("cross-site", "same-site"):         # (another port of this machine is "same-site")
            self.assertEqual(self.post(site), 403, site)
            self.assertEqual(self.s.load_prefs(), {}, site)

    def test_another_sites_page_cannot_write_a_day_or_kept(self):
        body = b"Not his words.\n"
        code, _ = self.send("PUT", f"/api/day/{DAY}", [("Content-Length", len(body)), ("Sec-Fetch-Site", "cross-site")], body)
        self.assertEqual(code, 403)
        self.assertEqual(self.day(), TEXT)
        kept = json.dumps({"text": "# Not his\n", "base": ""}).encode()
        code, _ = self.send("PUT", "/api/kept", [("Content-Length", len(kept)), ("Sec-Fetch-Site", "cross-site")], kept)
        self.assertEqual(code, 403)
        self.assertFalse((self.diary / "kept.md").exists())

    def test_the_apps_own_page_and_what_is_no_browser_still_can(self):
        for site in ("same-origin", "none", ""):
            self.assertEqual(self.post(site), 200, site)
        self.assertEqual(self.s.load_prefs().get("diary.motion"), "on")

    def test_a_name_pointed_at_this_computer_reads_and_writes_nothing(self):
        """DNS rebinding: to the browser the page and this server are one site, so only the name it asks for tells."""
        put = [("Content-Length", 4)]
        bad = (["evil.test"], [f"evil.test:{self.port}"], ["127.0.0.1.evil.test"], ["localhost.evil.test:7450"], ["evil.test@127.0.0.1"],
               ["0.0.0.0:7450"], ["[::]"], ["[::ffff:127.0.0.1]:7450"], ["127.0.0.1", "evil.test"], ["[::1].evil.test"], ["localhost:7450:1"], [""], [])
        for host in bad:
            for method, path, headers, body in (("GET", f"/api/day/{DAY}", (), b""), ("GET", "/api/days?limit=10", (), b""), ("GET", "/", (), b""),
                                                ("GET", "/api/kept", (), b""), ("PUT", f"/api/day/{DAY}", put, b"Not."), ("POST", "/api/ping", (), b""),
                                                ("OPTIONS", "/api/prefs", (), b"")):
                self.assertEqual(self.send(method, path, headers, body, host=host), (403, {"error": "not from this app"}), (host, method, path))
        self.assertEqual(self.day(), TEXT)

    def test_its_own_addresses_are_answered(self):
        with mock.patch.dict(os.environ, {"DIARY_HOSTS": " Diary.home, other.home"}):
            importlib.reload(self.s)
        self.addCleanup(importlib.reload, self.s)
        put = [("Content-Length", 2), ("Sec-Fetch-Site", "same-origin")]                 # (through a server that asks as 127.0.0.1)
        for origin, code in (("https://diary.home", 200), ("https://diary.home:8443", 200), ("https://diary.home.evil.test", 403), ("http://localhost:1", 403)):
            self.assertEqual(self.send("POST", "/api/ping", put + [("Origin", origin)], b"{}")[0], code, origin)
        for host in ("127.0.0.1", f"127.0.0.1:{self.port}", "localhost:7450", "LocalHost", "[::1]:7450", "192.0.2.7:7450", "diary.home:7450"):
            code, r = self.send("GET", f"/api/day/{DAY}", host=[host])
            self.assertEqual((code, r and r["text"]), (200, TEXT), host)

    def test_another_sites_page_reads_nothing_and_may_only_open_the_diary(self):
        opened = [("Sec-Fetch-Site", "cross-site"), ("Sec-Fetch-Mode", "navigate"), ("Sec-Fetch-Dest", "document")]
        self.assertEqual(self.send("GET", "/", opened)[0], 200)                       # (a link; the app's own opening page)
        self.assertEqual(self.send("GET", "/?written=1600", opened)[0], 200)
        self.assertEqual(self.send("GET", "/", opened[:2] + [("Sec-Fetch-Dest", "iframe")])[0], 403)
        self.assertEqual(self.send("GET", f"/api/day/{DAY}", opened)[0], 403)

    def test_a_link_cannot_stop_the_saving(self):
        """A link to a site that sends the browser on to here says "none", as an address typed by hand does."""
        far = "1" + "0" * 24
        self.assertEqual(self.send("GET", f"/api/days?limit=1&seq={far}", [("Sec-Fetch-Site", "none")])[0], 200)
        self.assertEqual(self.send("GET", "/api/days?limit=1", [("X-Cw-Seq", far)])[0], 200)       # (nor a number no page can pass)
        put = [("Content-Length", 5), ("X-Cw-Seq", "1000")]
        self.assertEqual(self.send("PUT", f"/api/day/{DAY}", put, b"More\n")[0], 200)
        self.assertEqual(self.day(), "More\n")
        self.assertEqual(self.send("PUT", f"/api/day/{DAY}", [put[0], ("X-Cw-Seq", far)], b"Less\n")[0], 400)

    def test_the_origin_is_the_diarys_own(self):
        own, most = f"127.0.0.1:{self.port}", ("Content-Length", len(self.PREFS))
        self.s.PREFS_FILE.unlink(missing_ok=True)
        for origin in ("http://evil.test", "null", "", f"http://{own}.evil.test", "http://127.0.0.1:1", f"http://localhost:{self.port}"):
            self.assertEqual(self.send("POST", "/api/prefs", [("Origin", origin), most], self.PREFS)[0], 403, origin)
            self.assertEqual(self.s.load_prefs(), {}, origin)
        self.assertEqual(self.send("POST", "/api/prefs", [("Origin", f"http://{own}"), most], self.PREFS)[0], 200)

    def test_no_page_may_show_the_diary_inside_itself(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/prefs") as r:
            self.assertEqual(r.headers["x-frame-options"], "DENY")


class TwoAtOnce(Base):
    def test_many_saves_of_one_day_at_once_leave_one_of_them_whole(self):
        texts = [(f"Window {i}. " * 4000 + "\n") for i in range(8)]
        errors = []

        def save(t):
            try:
                for _ in range(15):
                    self.s.write_day(DAY, t)
            except Exception as e:                       # (without the lock: the shared temporary file is gone)
                errors.append(e)

        threads = [threading.Thread(target=save, args=(t,)) for t in texts]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        self.assertIn(self.day(), texts)
        self.assertEqual(list(self.file.parent.glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
