"""Photos and tags on the server: upload, serving, names that can't leave the diary, the trash, tag search.
python3 -m unittest discover tests"""
import importlib
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

DAY = "2026-12-20"
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 32


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.diary = Path(self.tmp.name) / "diary"
        self.diary.mkdir()
        os.environ["DIARY_DIR"] = str(self.diary)
        os.environ["CANDLEWICK_HOME"] = str(Path(self.tmp.name) / "home")       # (earlier versions are kept there)
        os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"   # never called here
        # the Linux trash goes to a scratch folder, never the real one
        self.env = mock.patch.dict(os.environ, {"XDG_DATA_HOME": str(Path(self.tmp.name) / "xdg")})
        self.env.start()
        import server
        self.s = importlib.reload(server)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def age(self, p: Path, seconds=600):
        t = time.time() - seconds
        os.utime(p, (t, t))


class Names(Base):
    def test_stem_from_original_name(self):
        self.assertEqual(self.s.photo_stem("IMG_2041.JPG"), "img-2041")
        self.assertEqual(self.s.photo_stem("C:\\Users\\me\\Pictures\\Weir at dusk.jpeg"), "weir-at-dusk")
        self.assertEqual(self.s.photo_stem("../../etc/passwd"), "passwd")
        self.assertEqual(self.s.photo_stem("café.png"), "cafe")
        self.assertEqual(self.s.photo_stem("image.png"), "")       # the browser's name for a pasted picture
        self.assertEqual(self.s.photo_stem(""), "")

    def test_save_names_and_collisions(self):
        self.assertEqual(self.s.save_photo(DAY, "weir.jpg", JPEG), f"{DAY}/weir.jpg")
        self.assertEqual(self.s.save_photo(DAY, "weir.jpg", JPEG), f"{DAY}/weir-2.jpg")
        self.assertEqual(self.s.save_photo(DAY, "image.png", PNG), f"{DAY}/photo-1.png")
        self.assertEqual(self.s.save_photo(DAY, "", PNG), f"{DAY}/photo-2.png")
        # the extension comes from the bytes, not the name
        self.assertEqual(self.s.save_photo(DAY, "river.gif", WEBP), f"{DAY}/river.webp")
        self.assertTrue((self.diary / "2026" / DAY / "weir.jpg").is_file())

    def test_rejects_non_pictures_and_big_files(self):
        with self.assertRaises(ValueError):
            self.s.save_photo(DAY, "x.jpg", b"<svg xmlns='http://www.w3.org/2000/svg'/>")
        with self.assertRaises(ValueError):
            self.s.save_photo("../2026", "x.jpg", JPEG)
        with mock.patch.object(self.s, "PHOTO_MAX", 10):
            with self.assertRaises(ValueError):
                self.s.save_photo(DAY, "x.jpg", JPEG)

    def test_photo_path_stays_inside_the_day_folder(self):
        for name in ["../2026-12-20.md", "..", ".hidden.jpg", "a/b.jpg", "a\\b.jpg", "x.md", "X.JPG", "x.jpg/..", ""]:
            self.assertIsNone(self.s.photo_path(DAY, name), name)
        for d in ["2026-12-2", "../2026-12-20", "2026-12-20/.."]:
            self.assertIsNone(self.s.photo_path(d, "x.jpg"), d)
        self.assertEqual(self.s.photo_path(DAY, "weir.jpg"), (self.diary / "2026" / DAY / "weir.jpg").resolve())


class Trash(Base):
    def setUp(self):
        super().setUp()
        self.p = self.diary / "2026" / DAY / "weir.jpg"
        self.s.save_photo(DAY, "weir.jpg", JPEG)
        self.age(self.p)

    def test_kept_while_the_day_points_at_it(self):
        self.s.write_day(DAY, f"Walked.\n![The weir.]({DAY}/weir.jpg)\n")
        self.assertTrue(self.p.is_file())

    def test_removed_photo_is_staged_and_undo_brings_it_back(self):
        self.s.write_day(DAY, "Walked.\n")
        staged = self.diary / ".trash" / DAY / "weir.jpg"
        self.assertFalse(self.p.exists())
        self.assertTrue(staged.is_file())
        self.s.write_day(DAY, f"Walked.\n![The weir.]({DAY}/weir.jpg \"small\")\n")   # undo in the page
        self.assertTrue(self.p.is_file())
        self.assertFalse(staged.exists())

    def test_a_fresh_upload_is_left_alone(self):
        self.s.save_photo(DAY, "new.jpg", JPEG)        # uploaded, its line not saved yet
        self.s.write_day(DAY, "Walked.\n")
        self.assertTrue((self.diary / "2026" / DAY / "new.jpg").is_file())

    def test_moved_to_another_day_is_kept(self):
        self.s.write_day("2026-12-21", f"![]({DAY}/weir.jpg)\n")
        self.s.write_day(DAY, "Walked.\n")
        self.assertTrue(self.p.is_file())

    def test_emptied_day_stages_its_photos(self):
        self.s.write_day(DAY, f"![x]({DAY}/weir.jpg)")
        self.s.write_day(DAY, "")
        self.assertTrue((self.diary / ".trash" / DAY / "weir.jpg").is_file())

    def test_start_sends_staged_photos_to_the_system_trash(self):
        self.s.write_day(DAY, "Walked.\n")
        kept = self.s.empty_stage()
        if sys.platform.startswith("linux"):
            self.assertEqual(kept, [])
            trash = Path(os.environ["XDG_DATA_HOME"]) / "Trash"
            self.assertTrue((trash / "files" / "weir.jpg").is_file())
            info = (trash / "info" / "weir.jpg.trashinfo").read_text()
            self.assertIn("Path=", info)
            self.assertIn("weir.jpg", info)
            self.assertFalse((self.diary / ".trash").exists())

    def test_without_a_system_trash_photos_stay_in_the_diary_trash(self):
        self.s.write_day(DAY, "Walked.\n")
        with mock.patch.object(self.s, "to_system_trash", return_value=False):
            kept = self.s.empty_stage()
        self.assertEqual(kept, [str(Path(".trash") / DAY / "weir.jpg")])
        self.assertTrue((self.diary / ".trash" / DAY / "weir.jpg").is_file())

    def test_start_also_stages_loose_photos(self):
        self.s.write_day(DAY, "No photo here.\n")      # staged already by the save, then put back by hand
        self.p.parent.mkdir(parents=True, exist_ok=True)
        (self.diary / ".trash" / DAY / "weir.jpg").replace(self.p)
        with mock.patch.object(self.s, "to_system_trash", return_value=True) as t:
            self.s.empty_stage()
        t.assert_called_once()


class Tags(Base):
    def test_tag_lines_newest_first(self):
        self.s.write_day("2026-12-17", "A short one at lunch. #walks\nNothing else.\n")
        self.s.write_day("2026-12-20", "Long way by the river. #Walks\n#walking is another tag\n")
        self.s.write_day("2026-12-21", "See https://x.org/page#walks and #walks-and-talks and issue #3\n")
        days = self.s.tagged("walks")
        self.assertEqual([d["date"] for d in days], ["2026-12-20", "2026-12-17"])
        self.assertEqual(days[0]["lines"], ["Long way by the river. #Walks"])


class Http(Base):
    def setUp(self):
        super().setUp()
        self.srv = self.s.ThreadingHTTPServer(("127.0.0.1", 0), self.s.H)
        self.srv.RequestHandlerClass.log_message = lambda *a: None
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        super().tearDown()

    def req(self, method, path, data=None, headers=None):
        r = urllib.request.Request(self.base + path, data=data, method=method, headers=headers or {})
        try:
            with urllib.request.urlopen(r, timeout=5) as res:
                return res.status, res.headers, res.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    def test_upload_and_serve(self):
        code, _, body = self.req("POST", f"/api/photo/{DAY}", JPEG, {"x-filename": "Weir%20at%20dusk.JPG"})
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body), {"path": f"{DAY}/weir-at-dusk.jpg"})
        code, h, body = self.req("GET", f"/api/photo/{DAY}/weir-at-dusk.jpg")
        self.assertEqual((code, h["content-type"], body), (200, "image/jpeg", JPEG))

    def test_upload_refuses_other_files(self):
        code, _, _ = self.req("POST", f"/api/photo/{DAY}", b"#!/bin/sh\necho hi\n", {"x-filename": "x.jpg"})
        self.assertEqual(code, 415)
        with mock.patch.object(self.s, "PHOTO_MAX", 10):
            code, _, _ = self.req("POST", f"/api/photo/{DAY}", JPEG, {"x-filename": "x.jpg"})
        self.assertEqual(code, 413)
        code, _, _ = self.req("POST", "/api/photo/2026-12-20/x", JPEG)
        self.assertEqual(code, 404)

    def test_serving_never_leaves_the_day_folder(self):
        self.s.write_day(DAY, "secret words")
        (self.diary / "2026" / DAY).mkdir(parents=True, exist_ok=True)
        for p in [f"/api/photo/{DAY}/..%2F{DAY}.md", f"/api/photo/{DAY}/%2e%2e%2f%2e%2e%2fdates.txt",
                  f"/api/photo/{DAY}/../{DAY}.md", "/api/photo/2026/2026-12-20.md", f"/api/photo/{DAY}/..%5C{DAY}.md",
                  f"/api/photo/{DAY}/{DAY}.md"]:
            code, _, body = self.req("GET", p)
            self.assertEqual(code, 404, p)
            self.assertNotIn(b"secret", body)

    def test_reveal_checks_the_path(self):
        self.req("POST", f"/api/photo/{DAY}", JPEG, {"x-filename": "weir.jpg"})
        with mock.patch.object(self.s, "reveal", return_value=True) as rv:
            code, _, body = self.req("POST", "/api/photo/reveal", json.dumps({"path": f"{DAY}/weir.jpg"}).encode())
            self.assertEqual((code, json.loads(body)), (200, {"ok": True}))
            code, _, _ = self.req("POST", "/api/photo/reveal", json.dumps({"path": f"{DAY}/../../x.jpg"}).encode())
            self.assertEqual(code, 404)
        rv.assert_called_once()

    def test_tag_endpoint(self):
        self.s.write_day(DAY, "By the river. #walks\n")
        code, _, body = self.req("GET", "/api/tag?name=walks")
        self.assertEqual((code, json.loads(body)["days"]), (200, [{"date": DAY, "lines": ["By the river. #walks"]}]))
        self.assertEqual(self.req("GET", "/api/tag?name=3")[0], 400)
        self.assertEqual(self.req("GET", "/api/tag?name=a%2Fb")[0], 400)


if __name__ == "__main__":
    unittest.main()
