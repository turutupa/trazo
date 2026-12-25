"""The list of installed monospaced fonts: read from font files on Windows, from fontconfig elsewhere, never in the way."""
import importlib
import json
import os
import struct
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def sfnt(names, fixed=False, panose_mono=False, base=0):
    """A small font file with only the tables the list reads. names: [(name id, language, text)]"""
    strings, records = b"", b""
    for name_id, lang, text in names:
        raw = text.encode("utf-16-be")
        records += struct.pack(">6H", 3, 1, lang, name_id, len(raw), len(strings))
        strings += raw
    name = struct.pack(">HHH", 0, len(names), 6 + len(records)) + records + strings
    post = struct.pack(">IIhhI", 0x00030000, 0, 0, 0, 1 if fixed else 0) + b"\0" * 16
    os2 = b"\0" * 32 + bytes([2, 0, 5, 9 if panose_mono else 3, 0, 0, 0, 0, 0, 0]) + b"\0" * 40
    tables = [(b"OS/2", os2), (b"name", name), (b"post", post)]
    head = struct.pack(">IHHHH", 0x00010000, len(tables), 0, 0, 0)
    offset, dirs, body = base + 12 + 16 * len(tables), b"", b""
    for tag, data in tables:
        dirs += tag + struct.pack(">III", 0, offset + len(body), len(data))
        body += data
    return head + dirs + body


class Fonts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        env = mock.patch.dict(os.environ, {"DIARY_DIR": str(self.dir / "diary"), "LLM_URL": "http://127.0.0.1:9/"})
        env.start()
        self.addCleanup(env.stop)
        import server
        self.s = importlib.reload(server)

    def font(self, name, data):
        p = self.dir / name
        p.write_bytes(data)
        return p

    def test_reads_family_and_pitch_from_the_file(self):
        f = self.font("a.ttf", sfnt([(1, 0x409, "Fira Code Light"), (16, 0x407, "Fira Kode"), (16, 0x409, "Fira Code")], fixed=True))
        self.assertEqual(self.s.font_monos(f), ["Fira Code"])
        self.assertEqual(self.s.font_monos(self.font("b.ttf", sfnt([(1, 0x409, "Old Mono")], panose_mono=True))), ["Old Mono"])
        self.assertEqual(self.s.font_monos(self.font("c.ttf", sfnt([(1, 0x409, "Georgia")]))), [])

    def test_reads_every_font_of_a_collection(self):
        one = sfnt([(1, 0x409, "MS Gothic")], fixed=True, base=20)
        two = sfnt([(1, 0x409, "MS PGothic")], base=20 + len(one))
        f = self.font("g.ttc", struct.pack(">4sIIII", b"ttcf", 0x10000, 2, 20, 20 + len(one)) + one + two)
        self.assertEqual(self.s.font_monos(f), ["MS Gothic"])

    def test_a_damaged_font_in_a_collection_does_not_hide_the_others(self):
        one = sfnt([(1, 0x409, "MS Gothic")], fixed=True, base=20)
        f = self.font("g.ttc", struct.pack(">4sIIII", b"ttcf", 0x10000, 2, 9_000_000, 20) + one)
        self.assertEqual(self.s.font_monos(f), ["MS Gothic"])

    def test_a_name_table_built_to_be_slow_is_read_quickly(self):
        count = 60_000                               # every record a name, all of them over the same long blank text
        records = struct.pack(">6H", 3, 1, 0x409, 16, 65_534, 0) * count
        table = struct.pack(">HHH", 0, count, 65_535) + records + b"\0" * 100_000
        t0 = time.monotonic()
        self.assertEqual(self.s._family_name(table), "")
        self.assertLess(time.monotonic() - t0, 0.5)

    def windows(self, machine, user):
        hives = {"HKLM": machine, "HKCU": user}

        class Key(list):
            def __enter__(self): return self
            def __exit__(self, *a): return False

        def open_key(hive, path):
            if hives[hive] is None:
                raise FileNotFoundError(path)
            return Key(hives[hive])
        reg = types.SimpleNamespace(HKEY_LOCAL_MACHINE="HKLM", HKEY_CURRENT_USER="HKCU", OpenKey=open_key,
                                    QueryInfoKey=lambda k: (0, len(k), 0), EnumValue=lambda k, i: k[i])
        return mock.patch.dict(sys.modules, {"winreg": reg}), mock.patch.object(self.s.sys, "platform", "win32"), \
            mock.patch.dict(os.environ, {"WINDIR": str(self.dir)})

    def listed(self, patches):
        with patches[0], patches[1], patches[2]:
            return self.s.mono_fonts()

    def test_windows_reads_both_registry_lists_and_skips_what_it_cannot_read(self):
        (self.dir / "Fonts").mkdir()
        self.font("Fonts/consola.ttf", sfnt([(1, 0x409, "Consolas")], fixed=True))
        self.font("Fonts/consolab.ttf", sfnt([(1, 0x409, "Consolas")], fixed=True))
        self.font("Fonts/arial.ttf", sfnt([(1, 0x409, "Arial")]))
        self.font("Fonts/broken.ttf", b"\0\1\0\0\xff\xff")
        own = self.font("mine.otf", sfnt([(1, 0x409, "JetBrains Mono")], fixed=True))
        machine = [("Consolas (TrueType)", "consola.ttf", 1), ("Consolas Bold (TrueType)", "consolab.ttf", 1), ("Arial (TrueType)", "arial.ttf", 1),
                   ("Broken (TrueType)", "broken.ttf", 1), ("Gone (TrueType)", "gone.ttf", 1), ("Courier 10", "coure.fon", 1), ("Odd", 7, 4)]
        user = [("JetBrains Mono (TrueType)", str(own), 1), ("Far (TrueType)", r"\\server\share\far.ttf", 1), ("Far too", "//server/share/far.ttf", 1)]
        read, seen = self.s.font_monos, []
        spy = mock.patch.object(self.s, "font_monos", side_effect=lambda p: seen.append(str(p)) or read(p))
        spy.start()
        self.addCleanup(spy.stop)
        self.assertEqual(self.listed(self.windows(machine, user)), ["Consolas", "JetBrains Mono"])
        self.assertFalse([p for p in seen if "server" in p])      # never waits for another computer

    def test_windows_without_a_list_for_this_user(self):
        (self.dir / "Fonts").mkdir()
        self.font("Fonts/consola.ttf", sfnt([(1, 0x409, "Consolas")], fixed=True))
        self.assertEqual(self.listed(self.windows([("Consolas", "consola.ttf", 1)], None)), ["Consolas"])

    def linux(self, **run):
        return mock.patch.object(self.s.sys, "platform", "linux"), mock.patch("shutil.which", return_value="/usr/bin/fc-list"), \
            mock.patch("subprocess.run", **run)

    def test_fontconfig_keeps_the_monospaced_ones_sorted_once(self):
        out = "Ubuntu Mono\t100\nubuntu sans\t\nCousine\t100\nCousine\t100\nSerif\t0\nBad\x07Name\t100\n.Hidden\t100\n".encode()
        run = mock.Mock(return_value=types.SimpleNamespace(stdout=out))
        p = self.linux(new=run)
        with p[0], p[1], p[2]:
            self.assertEqual(self.s.mono_fonts(), ["Cousine", "Ubuntu Mono"])
            self.s.mono_fonts()
        self.assertEqual(run.call_count, 1)          # kept for a minute

    def test_no_fontconfig_or_a_slow_one_gives_an_empty_list(self):
        with mock.patch.object(self.s.sys, "platform", "linux"), mock.patch("shutil.which", return_value=None):
            self.assertEqual(self.s.mono_fonts(), [])
        self.s._fonts_seen = None
        p = self.linux(side_effect=subprocess.TimeoutExpired("fc-list", 5))
        with p[0], p[1], p[2]:
            self.assertEqual(self.s.mono_fonts(), [])

    def test_served_as_json(self):
        srv = self.s.ThreadingHTTPServer(("127.0.0.1", 0), self.s.H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        with mock.patch.object(self.s, "_fontconfig_monos", return_value=['Say "Hi" Mono', "<b>Mono"]), \
                mock.patch.object(self.s.sys, "platform", "linux"):
            with urllib.request.urlopen(f"http://127.0.0.1:{srv.server_port}/api/fonts") as r:
                self.assertEqual(json.load(r), {"fonts": ["<b>Mono", 'Say "Hi" Mono']})


if __name__ == "__main__":
    unittest.main()
