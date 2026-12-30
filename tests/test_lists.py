"""The lists page (src/kept.js) by mouse alone: found by the word at the foot, browsed from the rows of all lists,
a new list begun and let go again, the first time, and "Keep this" in the ⋯ of a table or a photo. The page is driven in
a headless browser (tests/lists.mjs), in a throwaway copy of the app with a made-up diary; skipped where node, its
packages or a browser are missing. The file, its guard and the keys are test_kept.py's."""
import base64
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
sys.path.insert(0, str(ROOT / "tests"))
from test_writing import browser  # noqa: E402

ESBUILD = ROOT / "node_modules/esbuild/lib/main.js"
LISTS = ("# Quotes\n- It was the right blue all along.\n\n# Films to see\n- [ ] Paterson\n- [x] Columbus\n\n"
         "# For the cottage\n- A second kettle\n- Wool blanket, the grey one\n")
DAY = ("The house is quiet.\n\n| Day | Sleep |\n| --- | ----: |\n| Mon |   6 h |\n| Tue |   7 h |\n\n"
       "![The weir at four]({d}/weir.png)\n\nA last line.\n")
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Page(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(tmp.cleanup)
        app, diary, today = Path(tmp.name) / "app", Path(tmp.name) / "diary", time.strftime("%Y-%m-%d")
        shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
        for name in ("server.py", "ai_engine.py", "catalog.json"):
            shutil.copy(ROOT / name, app)
        build = {"entryPoints": [str(ROOT / "src/app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022"}
        subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});',
                       text=True, check=True, timeout=60)
        photos = diary / today[:4] / today
        photos.mkdir(parents=True)
        (photos / "weir.png").write_bytes(PNG)
        (diary / today[:4] / f"{today}.md").write_text(DAY.replace("{d}", today), encoding="utf-8")
        (diary / "kept.md").write_text(LISTS, encoding="utf-8")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = {**os.environ, "DIARY_DIR": str(diary), "TRAZO_HOME": f"{tmp.name}/home", "PORT": str(port), "HOST": "127.0.0.1",
               "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
        server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.addClassCleanup(lambda: (server.kill(), server.wait()))
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).close()
                break
            except OSError:
                time.sleep(.1)
        done = subprocess.run(["node", str(ROOT / "tests/lists.mjs"), browser(), f"http://127.0.0.1:{port}", str(diary), today],
                              capture_output=True, text=True, encoding="utf-8", timeout=450)      # (it has grown: about 4 minutes when the whole suite runs beside it)
        if done.returncode:
            raise AssertionError(done.stderr + done.stdout[-3000:])
        cls.got = json.loads(done.stdout)

    def check(self, name):
        self.assertIn(name, self.got, "the driver did not get to it")
        ok, *more = self.got[name]
        self.assertTrue(ok, f"{name}: {more}")

    def test_the_word_at_the_foot_in_every_style(self): self.check("word")
    def test_a_long_message_keeps_to_one_line(self): self.check("long-message")
    def test_settings_fit_a_narrow_window(self): self.check("narrow-settings")
    def test_what_gives_way_in_a_small_window(self): self.check("small-window")
    def test_its_tooltip_names_the_key(self): self.check("tip")
    def test_questions_off_opens_the_ai_settings(self): self.check("questions-off")
    def test_open_browse_and_close_by_mouse(self): self.check("browse")
    def test_its_words_end_above_uplands_view(self): self.check("above-the-view")
    def test_the_lines_begin_clear_under_the_name(self): self.check("one-name")
    def test_a_rows_menu_clear_of_the_page_edge(self): self.check("menu-edge")
    def test_the_timeline_lies_over_the_page(self): self.check("under-timeline")
    def test_a_new_list_in_vim(self): self.check("new-vim")
    def test_a_new_list_with_plain_keys(self): self.check("new-plain")
    def test_a_new_list_with_emacs_keys(self): self.check("new-emacs")
    def test_undo_takes_a_new_list_away(self): self.check("undo")
    def test_another_window_saves_meanwhile(self): self.check("two")
    def test_more_lists_than_room(self): self.check("many")
    def test_the_first_time(self): self.check("first")
    def test_keep_from_a_table_and_a_photo(self): self.check("keep")
    def test_keep_goes_into_an_empty_point(self): self.check("keep-in-empty")
    def test_no_errors_in_the_page(self): self.assertNotIn("errors", self.got)


if __name__ == "__main__":
    unittest.main()
