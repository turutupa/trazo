"""Kept, the one page for what stays (DIARY/kept.md, src/kept.js): its routes, its safe and guarded save, and that it is
never a day. The page itself is driven in a headless browser (tests/kept.mjs), in a throwaway copy of the app with a
made-up diary; that part is skipped where node, its packages or a browser are missing."""
import importlib
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

TODAY = "2026-12-21"
KEPT = ("# Words I like\n- zephyrine, the quiet wind over the orchard #lanterns\n- gloaming\n\n"
        "# Films to see\n- [ ] Paterson\n- [x] Columbus [15 Dec](2026-12-15.md)\n")
# a day that reads like the page above: any question built on it must not have come from kept.md
DAY = ("Walked to the orchard after work and stood a long time in the cold, listening to the wind in the trees. "
       "My sister called about the weekend and we laughed about the old car.")


def write(diary: Path, d: str, text: str):
    p = diary / d[:4] / f"{d}.md"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.diary = Path(self.tmp.name) / "diary"
        self.diary.mkdir()
        os.environ["DIARY_DIR"] = str(self.diary)
        os.environ["TRAZO_HOME"] = str(Path(self.tmp.name) / "home")
        os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"     # never called: call_llm is mocked
        import server
        self.s = importlib.reload(server)
        self.s._nudged.clear()

    def tearDown(self):
        self.tmp.cleanup()

    def serve(self):
        self.s.H.log_message = lambda *a: None       # (a fresh copy of the module each test: nothing else is changed)
        srv = ThreadingHTTPServer(("127.0.0.1", 0), self.s.H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return f"http://127.0.0.1:{srv.server_address[1]}"

    def call(self, url, method="GET", body=None):
        req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())


class Routes(Base):
    def test_nothing_is_there_and_reading_creates_nothing(self):
        url = self.serve()
        self.assertEqual(self.call(url + "/api/kept"), (200, {"text": "", "version": "", "diary": self.s.KEPT_DIARY}))
        self.assertFalse((self.diary / "kept.md").exists())

    def test_it_says_which_diary_it_is(self):
        # the same diary (by another spelling of its folder) is the same one; another folder is another diary
        url = self.serve()
        here = self.call(url + "/api/kept")[1]["diary"]
        self.assertRegex(here, r"^[0-9a-f]{12}$")
        self.assertEqual(self.call(url + "/api/kept")[1]["diary"], here)
        os.environ["DIARY_DIR"] = str(self.diary / ".." / "diary")
        self.assertEqual(importlib.reload(self.s).KEPT_DIARY, here)
        other = Path(self.tmp.name) / "other"
        other.mkdir()
        os.environ["DIARY_DIR"] = str(other)
        self.assertNotEqual(importlib.reload(self.s).KEPT_DIARY, here)

    def test_an_empty_page_creates_no_file(self):
        url = self.serve()
        self.assertEqual(self.call(url + "/api/kept", "PUT", {"text": "\n", "base": ""})[0], 200)
        self.assertFalse((self.diary / "kept.md").exists())

    def test_written_and_read_back(self):
        url = self.serve()
        code, r = self.call(url + "/api/kept", "PUT", {"text": KEPT, "base": ""})
        self.assertEqual(code, 200)
        self.assertEqual((self.diary / "kept.md").read_text(encoding="utf-8"), KEPT)
        self.assertEqual(self.call(url + "/api/kept"), (200, {"text": KEPT, "version": r["version"], "diary": self.s.KEPT_DIARY}))

    def test_reading_never_rewrites_the_file(self):
        url = self.serve()
        f = self.diary / "kept.md"
        f.write_bytes(b"# Old\r\n- kept by hand\r\n")
        os.utime(f, (1_000_000_000, 1_000_000_000))
        code, r = self.call(url + "/api/kept")
        self.assertEqual(r["text"], "# Old\n- kept by hand\n")
        self.assertEqual((f.read_bytes(), f.stat().st_mtime), (b"# Old\r\n- kept by hand\r\n", 1_000_000_000))

    def test_older_headings_become_names_once_after_a_copy(self):
        # every heading was a list before the first screen; from then on "## " is a small heading inside one
        url, f = self.serve(), self.diary / "kept.md"
        old = "loose\r\n\r\n# A\r\n- one ## no\r\n## B\r\n- two\r\n### C é\r\n- three\r\n#### D\r\n##E".encode()
        f.write_bytes(old)
        new = old.replace(b"### C", b"# C").replace(b"\n## B", b"\n# B")
        r = self.call(url + "/api/kept")[1]
        self.assertEqual(f.read_bytes(), new)
        self.assertEqual(r["text"], new.decode().replace("\r\n", "\n"))
        copies = [p for p in (self.s.EARLIER / self.s.DIARY_ID / "kept").rglob("*") if p.is_file()]
        self.assertEqual([p.read_bytes() for p in copies], [old])
        # once: what is a small heading since stays one
        v = self.call(url + "/api/kept", "PUT", {"text": "# A\n## small\n- one\n", "base": r["version"]})
        self.assertEqual(v[0], 200)
        self.assertEqual(self.call(url + "/api/kept")[1]["text"], "# A\n## small\n- one\n")
        self.s = importlib.reload(self.s)
        self.assertEqual(self.s.read_kept()[0], "# A\n## small\n- one\n")

    OLD, NEW = "# A\n- one\n## B\n- two\n", "# A\n- one\n# B\n- two\n"

    def on(self, diary, home):
        """The server as it starts with this diary and this home."""
        os.environ["DIARY_DIR"], os.environ["TRAZO_HOME"] = str(diary), str(home)
        self.s = importlib.reload(self.s)
        return self.s

    def copies(self, home):
        return [p.read_text(encoding="utf-8") for p in sorted(Path(home).glob("earlier/*/kept/*.md"))]

    def test_older_headings_are_changed_once_wherever_the_diary_goes(self):
        tmp, home = Path(self.tmp.name), Path(self.tmp.name) / "home"
        (self.diary / "kept.md").write_text(self.OLD, encoding="utf-8")
        text, v = self.s.read_kept()
        self.assertEqual(text, self.NEW)
        now = "# A\n## small\n- one\n### smaller\n- two\n"
        self.assertTrue(self.s.write_kept(now, v)[0])
        moved = tmp / "Documents" / "diary"
        moved.parent.mkdir()
        self.diary.rename(moved)
        copied = tmp / "copied"
        shutil.copytree(moved, copied)
        for diary, h in ((moved, home), (moved, tmp / "another home"), (copied, tmp / "another computer")):
            self.assertEqual(self.on(diary, h).read_kept()[0], now)
            self.assertEqual((diary / "kept.md").read_text(encoding="utf-8"), now)

    def test_a_new_diary_has_no_older_headings(self):
        # nothing kept yet: marked at the first reading, at the first write, and when the server starts
        tmp, now = Path(self.tmp.name), "# A\n## small\n- one\n"
        self.assertEqual(self.s.read_kept(), ("", ""))
        (self.diary / "kept.md").write_text(now, encoding="utf-8")
        self.assertEqual(self.s.read_kept()[0], now)
        s = self.on(tmp / "written first", tmp / "home")
        self.assertTrue(s.write_kept(now, "")[0])
        self.assertEqual(s.read_kept()[0], now)
        s = self.on(tmp / "started", tmp / "home")
        with mock.patch.object(s, "ThreadingHTTPServer"):
            s.main()
        (tmp / "started" / "kept.md").write_text(now, encoding="utf-8")
        self.assertEqual(s.read_kept()[0], now)
        # (and one that has older lists when the server starts is not marked by that)
        s = self.on(tmp / "older", tmp / "home")
        (tmp / "older").mkdir()
        (tmp / "older" / "kept.md").write_text(self.OLD, encoding="utf-8")
        with mock.patch.object(s, "ThreadingHTTPServer"):
            s.main()
        self.assertEqual(s.read_kept()[0], self.NEW)

    def test_a_change_of_headings_stopped_at_any_point(self):
        # every write of it fails in turn, before or after it did its work, once or again and again; then it all works, and
        # small headings written since are left alone. At no time is the page as it was neither in the file nor kept
        tmp, f, runs = Path(self.tmp.name), None, 0
        for stop in range(8):
            for after in (False, True):
                for lasting in (False, True):
                    with self.subTest(stop=stop, after=after, lasting=lasting):
                        runs += 1
                        diary, home = tmp / f"d{runs}", tmp / f"h{runs}"
                        diary.mkdir()
                        f = diary / "kept.md"
                        f.write_text(self.OLD, encoding="utf-8")
                        s, real, n = self.on(diary, home), {"replace": os.replace, "fsync": os.fsync}, [0]

                        def failing(name):
                            def g(*a):
                                n[0] += 1
                                hit = n[0] - 1 == stop or (lasting and n[0] - 1 > stop)
                                if hit and not after:
                                    raise OSError("stopped")
                                real[name](*a)
                                if hit:
                                    raise OSError("stopped")
                            return g
                        for _ in range(2):
                            with mock.patch.object(s.os, "replace", failing("replace")), mock.patch.object(s.os, "fsync", failing("fsync")), \
                                    mock.patch.object(sys, "stderr"):
                                got = s.read_kept()[0]
                            self.assertIn(got, (self.OLD, self.NEW))
                            self.assertTrue(got == self.OLD or self.OLD in self.copies(home))
                            if got == self.OLD:
                                self.assertNotIn("have their names", (diary / ".lists-named").read_text() if (diary / ".lists-named").exists() else "")
                        s = self.on(diary, home)                      # (started again)
                        text, v = s.read_kept()
                        self.assertEqual(text, self.NEW)
                        self.assertEqual(set(self.copies(home)), {self.OLD})
                        now = self.NEW + "## small\n- three\n"
                        self.assertTrue(s.write_kept(now, v)[0])
                        self.assertEqual(self.on(diary, home).read_kept()[0], now)

    def test_stopped_after_the_change_and_written_in_since(self):
        # the page was replaced, the last step never came, and a small heading was written meanwhile
        f, mark = self.diary / "kept.md", self.diary / ".lists-named"
        f.write_text(self.OLD, encoding="utf-8")
        whole = self.s._put_whole

        def put(p, data):
            if p == mark and not data.startswith(b"changing"):
                raise OSError("stopped")
            whole(p, data)
        with mock.patch.object(self.s, "_put_whole", put), mock.patch.object(sys, "stderr"):
            text, v = self.s.read_kept()
            self.assertEqual(text, self.NEW)
            now = self.NEW + "## small\n- three\n"
            self.assertTrue(self.s.write_kept(now, v)[0])
            self.assertEqual(self.s.read_kept()[0], now)
        self.assertEqual(self.on(self.diary, Path(self.tmp.name) / "home").read_kept()[0], now)
        self.assertNotIn("changing", mark.read_text(encoding="utf-8"))

    def test_older_headings_stay_when_it_cannot_be_said_that_they_were_changed(self):
        f = self.diary / "kept.md"
        f.write_text(self.OLD, encoding="utf-8")
        (self.diary / ".lists-named.tmp").mkdir()              # (nothing can be written there)
        with mock.patch.object(sys, "stderr"):
            self.assertEqual(self.s.read_kept()[0], self.OLD)
        self.assertEqual(f.read_text(encoding="utf-8"), self.OLD)
        (self.diary / ".lists-named.tmp").rmdir()
        self.assertEqual(self.s.read_kept()[0], self.NEW)

    def test_the_hidden_file_is_nothing_of_the_diary(self):
        url = self.serve()
        write(self.diary, "2026-12-15", "Tea with #lanterns\n")
        (self.diary / "kept.md").write_text(self.OLD, encoding="utf-8")
        before = [self.s.all_days(), self.call(url + "/api/days?limit=20")]
        self.s.read_kept()
        self.assertEqual(sorted(p.name for p in self.diary.iterdir()), [".lists-named", "2026", "kept.md"])
        self.assertEqual([self.s.all_days(), self.call(url + "/api/days?limit=20")], before)
        for path in ("/.lists-named", "/api/photo/.lists-named", "/api/photo/2026-12-15/.lists-named", "/api/photo/2026-12-15/../../.lists-named", "/../.lists-named"):
            with self.assertRaises(urllib.error.HTTPError, msg=path) as e:
                urllib.request.urlopen(url + path, timeout=5)
            self.assertEqual(e.exception.code, 404, path)
        self.assertEqual(self.s.earlier(".lists-named"), [])

    def test_a_heading_in_a_block_of_code_is_none(self):
        # the page has the same examples (tests/fences.mjs)
        for x in json.loads((ROOT / "tests/fences.json").read_text(encoding="utf-8")):
            for end in ("\n", "\r\n"):
                with self.subTest(x["why"], end=end):
                    old = re.sub("^# ", "## ", x["text"], flags=re.M).replace("\n", end)
                    new = self.s.older_names(old)
                    self.assertEqual([y[2:].strip() for y in new.split("\n") if y.startswith("# ")], x["lists"])
                    self.assertEqual(re.sub("^#+ ", "# ", new, flags=re.M), x["text"].replace("\n", end))

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_blocks_of_code_are_the_same_to_the_page_and_the_server(self):
        dice = random.Random(11)
        marks = ["```", "```", "```sh", "````", "``` ", "   ```", "    ```", "~~~", "~~~~ x", "```a`", "- ```", "# A", "## b", "", "- one"]
        texts = ["\n".join(dice.choice(marks) for _ in range(dice.randrange(14))) for _ in range(4000)]
        texts += [x["text"] for x in json.loads((ROOT / "tests/fences.json").read_text(encoding="utf-8"))]
        done = subprocess.run(["node", str(ROOT / "tests/fences.mjs")], input=json.dumps(texts), capture_output=True, text=True, encoding="utf-8", timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        for t, page in zip(texts, json.loads(done.stdout), strict=True):
            self.assertEqual(self.s.in_fences(t.split("\n")), page, t)

    def test_a_long_page_of_marks_takes_no_time(self):
        started = time.monotonic()
        self.s.older_names("```sh\n" * 30000 + "~~~~ x\n" * 30000 + "## A\n")
        self.assertLess(time.monotonic() - started, 3)

    def test_older_headings_stay_when_no_copy_can_be_kept(self):
        url, f = self.serve(), self.diary / "kept.md"
        f.write_text("## A\n- one\n", encoding="utf-8")
        with mock.patch.object(self.s, "keep_earlier", return_value=False):
            self.assertEqual(self.call(url + "/api/kept")[1]["text"], "## A\n- one\n")
        self.assertEqual(f.read_text(encoding="utf-8"), "## A\n- one\n")
        self.assertEqual(self.call(url + "/api/kept")[1]["text"], "# A\n- one\n")         # (tried again at the next reading)

    def test_an_emptied_page_stays_as_an_empty_file(self):
        url = self.serve()
        v = self.call(url + "/api/kept", "PUT", {"text": KEPT, "base": ""})[1]["version"]
        code, r = self.call(url + "/api/kept", "PUT", {"text": "", "base": v})
        self.assertEqual(code, 200)
        self.assertEqual((self.diary / "kept.md").read_bytes(), b"")
        self.assertNotEqual(r["version"], "")

    def test_bad_requests(self):
        url = self.serve()
        for body in ({"text": "x"}, {"text": 3, "base": ""}, ["x"]):
            self.assertEqual(self.call(url + "/api/kept", "PUT", body)[0], 400)
        self.assertFalse((self.diary / "kept.md").exists())


class Guard(Base):
    def test_a_save_on_an_older_version_is_refused_with_what_is_there(self):
        url = self.serve()
        v1 = self.call(url + "/api/kept", "PUT", {"text": "# A\n- one\n", "base": ""})[1]["version"]
        v2 = self.call(url + "/api/kept", "PUT", {"text": "# A\n- one\n- two\n", "base": v1})[1]["version"]
        code, r = self.call(url + "/api/kept", "PUT", {"text": "# A\n- one\n- three\n", "base": v1})
        self.assertEqual((code, r), (409, {"text": "# A\n- one\n- two\n", "version": v2}))
        self.assertEqual((self.diary / "kept.md").read_text(encoding="utf-8"), "# A\n- one\n- two\n")

    def test_a_first_save_finds_a_page_another_window_began(self):
        url = self.serve()
        self.call(url + "/api/kept", "PUT", {"text": "- theirs\n", "base": ""})
        self.assertEqual(self.call(url + "/api/kept", "PUT", {"text": "- mine\n", "base": ""})[0], 409)

    def test_the_file_is_replaced_whole(self):
        url = self.serve()
        with mock.patch.object(self.s.os, "replace", wraps=os.replace) as rep:
            self.call(url + "/api/kept", "PUT", {"text": KEPT, "base": ""})
        (src, dst), _ = rep.call_args
        self.assertEqual((Path(src).name, Path(dst)), ("kept.md.tmp", self.diary / "kept.md"))
        self.assertFalse((self.diary / "kept.md.tmp").exists())

    def test_many_saves_at_once_keep_one_whole_history(self):
        # every save is based on the version it read: under the lock exactly one of each pair wins, and nothing is torn
        url = self.serve()
        v = self.call(url + "/api/kept", "PUT", {"text": "start\n", "base": ""})[1]["version"]
        out = []
        def put(i):
            out.append(self.call(url + "/api/kept", "PUT", {"text": f"start\nline {i}\n" * 2000, "base": v})[0])
        ts = [threading.Thread(target=put, args=(i,)) for i in range(12)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(sorted(out), [200] + [409] * 11)
        text = (self.diary / "kept.md").read_text(encoding="utf-8")
        self.assertEqual(len(set(text.splitlines())), 2)


class NeverADay(Base):
    def setUp(self):
        super().setUp()
        self.s.write_kept(KEPT * 3, "")
        write(self.diary, "2026-12-18", "A quiet day at home. #walks")

    def test_never_listed(self):
        self.assertEqual(self.s.all_days(), ["2026-12-18"])

    def test_never_sent_with_the_days(self):
        url = self.serve()
        r = self.call(url + "/api/days?limit=50")[1]
        self.assertEqual([d["date"] for d in r["days"]], ["2026-12-18"])
        self.assertNotIn("zephyrine", json.dumps(r))

    def test_never_tagged(self):
        self.assertEqual(self.s.tagged("lanterns"), [])
        self.assertEqual([d["date"] for d in self.s.tagged("walks")], ["2026-12-18"])

    def test_never_read_by_the_questions(self):
        self.assertEqual(self.s.related(TODAY, "zephyrine quiet wind orchard gloaming"), [])
        self.assertFalse(self.s.circling(TODAY, "zephyrine quiet wind orchard"))
        with mock.patch.object(self.s, "topics", return_value={"words": ["zephyrine"]}):
            self.assertEqual(self.s.absent_topic(TODAY, "nothing much"), "words")

    def test_never_sent_to_the_ai(self):
        sent = []
        def llm(messages, timeout=75):
            sent.append(json.dumps(messages))
            return '{"question": "What did the wind sound like?"}'
        with mock.patch.object(self.s, "call_llm", side_effect=llm), mock.patch.object(self.s.random, "random", return_value=0.99):
            for kw in ({}, {"manual": True, "last": "meaning"}, {"manual": True, "last": "distance"}):
                self.s.ask(TODAY, DAY, DAY, [], **kw)
        self.assertTrue(sent)
        for m in sent:
            self.assertNotIn("zephyrine", m)
            self.assertNotIn("Paterson", m)


ESBUILD = ROOT / "node_modules/esbuild/lib/main.js"


def browser():
    from test_writing import browser as find
    return find()


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Page(unittest.TestCase):
    """The page in a headless browser, in every key mode: see tests/kept.mjs for what each check does."""
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        app = Path(cls.tmp.name) / "app"
        shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
        for name in ("server.py", "ai_engine.py", "catalog.json"):
            shutil.copy(ROOT / name, app)
        build = {"entryPoints": [str(ROOT / "src/app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022"}
        subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});',
                       text=True, check=True, timeout=60)
        cls.diary = Path(cls.tmp.name) / "diary"
        today = time.strftime("%Y-%m-%d")
        y = time.strftime("%Y-%m-%d", time.localtime(time.time() - 2 * 86400))
        write(cls.diary, y, "Bread rose well this morning.\n\nSnow, but only the kind that apologises and leaves.")
        write(cls.diary, today, "The house is quiet.\n\n- [ ] call the plumber")
        (cls.diary / "kept.md").write_text("# Quotes\n- It was the right blue all along.\n\n# Films to see\n- [ ] Paterson\n- [x] Columbus\n\n"
                                           f"# For the cottage\n- Oil for the hinge [{y[8:].lstrip('0')} Dec]({y}.md)\n", encoding="utf-8")
        cls.dates = {"today": today, "before": y}
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = {**os.environ, "DIARY_DIR": str(cls.diary), "TRAZO_HOME": f"{cls.tmp.name}/home", "PORT": str(port), "HOST": "127.0.0.1",
               "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
        server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.addClassCleanup(lambda: (server.kill(), server.wait()))
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).close()
                break
            except OSError:
                time.sleep(.1)
        done = subprocess.run(["node", str(ROOT / "tests/kept.mjs"), browser(), f"http://127.0.0.1:{port}", str(cls.diary), json.dumps(cls.dates)],
                              capture_output=True, text=True, encoding="utf-8", timeout=290)
        if done.returncode:
            raise AssertionError(done.stderr + done.stdout[-3000:])
        cls.got = json.loads(done.stdout)

    def check(self, name):
        self.assertIn(name, self.got, "the driver did not get to it")
        ok, *more = self.got[name]
        self.assertTrue(ok, f"{name}: {more}")

    def test_closed_it_costs_nothing(self): self.check("closed")
    def test_open_and_close(self): self.check("open-close")
    def test_ctrl_h_and_ctrl_l_in_vim(self): self.check("hl-vim")
    def test_ctrl_h_and_ctrl_l_without_vim(self): self.check("hl-plain")
    def test_emacs_keeps_its_keys(self): self.check("hl-emacs")
    def test_all_lists_by_keyboard(self): self.check("all-lists")
    def test_keep_a_line(self): self.check("keep-line")
    def test_keep_words(self): self.check("keep-words")
    def test_keep_from_the_slash_menu(self): self.check("keep-slash")
    def test_the_day_is_not_saved_again(self): self.check("day-untouched")
    def test_tick_a_task(self): self.check("tick")
    def test_gx_goes_back_to_the_day(self): self.check("gx")
    def test_lists_with_braces(self): self.check("braces")
    def test_nothing_is_lost_at_once(self): self.check("quick")
    def test_nothing_is_lost_on_closing(self): self.check("close-window")
    def test_two_windows(self): self.check("two")
    def test_two_windows_left_unsaved_both_keep_their_words(self): self.check("left-behind")
    def test_keys_typed_while_kept_cannot_be_read_never_reach_the_day(self): self.check("read-fails")
    def test_ctrl_keys_while_kept_is_read_are_no_letters(self): self.check("early-ctrl")
    def test_the_same_point_under_two_names_is_kept_twice(self): self.check("merge-names")
    def test_an_undo_while_a_save_is_on_its_way_stays(self): self.check("undo-leaving")
    def test_a_page_above_64_kib_is_saved(self): self.check("big-page")
    def test_a_failed_save_puts_the_words_aside_at_once(self): self.check("failed-aside")
    def test_an_unknown_slash_word_in_the_lists(self): self.check("slash-unknown")
    def test_keep_leaves_the_indentation_of_the_day(self): self.check("keep-indent")
    def test_closed_while_writing_it_opens_in_normal_mode(self): self.check("insert-closed")
    def test_keep_into_the_second_of_two_lists_with_one_name(self): self.check("same-name")
    def test_no_cursor_stays_in_a_mark_that_is_no_longer_seen(self): self.check("marks-setting")
    def test_emacs_word_names_no_ctrl_k(self): self.check("emacs-word")
    def test_a_new_list_being_named_is_under_no_name(self): self.check("new-head")
    def test_writing_in_the_lists_quiets_the_scene(self): self.check("quiet-scene")
    def test_one_cursor(self): self.check("one-cursor")
    def test_not_counted(self): self.check("not-counted")
    def test_two_windows_joined(self): self.check("merge-cases")
    def test_closed_during_a_save_the_words_stay(self): self.check("closed-mid-save")
    def test_a_late_answer_keeps_newer_words_put_aside(self): self.check("answer-after-aside")
    def test_words_of_another_diary_are_left_alone(self): self.check("other-diary")
    def test_an_opening_given_up_sends_the_keys_to_the_day(self): self.check("give-up-opening")
    def test_keep_this_keeps_the_line_it_was_asked_on(self): self.check("keep-late")
    def test_closed_in_visual_mode_it_opens_in_normal_mode(self): self.check("visual-closed")
    def test_a_far_day_followed_keeps_the_focus_in_the_day(self): self.check("back-far")
    def test_no_errors_in_the_page(self): self.assertNotIn("errors", self.got)


if __name__ == "__main__":
    unittest.main()
