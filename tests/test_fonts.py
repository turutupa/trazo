"""The list of installed fonts: read from font files on Windows, from fontconfig elsewhere, never in the way."""
import importlib
import json
import os
import shutil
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
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from test_writing import browser  # noqa: E402


def sfnt(names, fixed=False, panose_mono=False, base=0, weight=400, width=5, style=0, kind=2, cmap=None, axis=None):
    """A small font file with only the tables the list reads. names: [(name id, language, text)]; cmap: the table's
    bytes; axis: (lightest, heaviest) for a variable font."""
    strings, records = b"", b""
    for name_id, lang, text in names:
        raw = text.encode("utf-16-be")
        records += struct.pack(">6H", 3, 1, lang, name_id, len(raw), len(strings))
        strings += raw
    name = struct.pack(">HHH", 0, len(names), 6 + len(records)) + records + strings
    post = struct.pack(">IIhhI", 0x00030000, 0, 0, 0, 1 if fixed else 0) + b"\0" * 16
    os2 = struct.pack(">HhHH", 4, 0, weight, width) + b"\0" * 24 + bytes([kind, 0, 5, 9 if panose_mono else 3, 0, 0, 0, 0, 0, 0]) \
        + b"\0" * 20 + struct.pack(">H", style) + b"\0" * 20
    tables = [(b"OS/2", os2), (b"name", name), (b"post", post)]
    if cmap is not None:
        tables.append((b"cmap", cmap))
    if axis:
        tables.append((b"fvar", struct.pack(">8H", 1, 0, 16, 2, 2, 20, 0, 0) + struct.pack(">4s3iHH", b"opsz", 8 << 16, 12 << 16, 72 << 16, 0, 256)
                       + struct.pack(">4s3iHH", b"wght", axis[0] << 16, 400 << 16, axis[1] << 16, 0, 257)))
    head = struct.pack(">IHHHH", 0x00010000, len(tables), 0, 0, 0)
    offset, dirs, body = base + 12 + 16 * len(tables), b"", b""
    for tag, data in tables:
        dirs += tag + struct.pack(">III", 0, offset + len(body), len(data))
        body += data
    return head + dirs + body


def cmap4(*ranges, platform=3, encoding=1):
    """A character map with these (first, last) characters."""
    ranges = [*ranges, (0xFFFF, 0xFFFF)]
    n = len(ranges)
    sub = struct.pack(">7H", 4, 16 + 8 * n, 0, 2 * n, 0, 0, 0) + struct.pack(f">{n}H", *(b for _, b in ranges)) + b"\0\0" \
        + struct.pack(f">{n}H", *(a for a, _ in ranges)) + b"\0\0" * 2 * n
    return struct.pack(">HHHHI", 0, 1, platform, encoding, 12) + sub


def cmap12(*ranges):
    sub = struct.pack(">HHIII", 12, 0, 16 + 12 * len(ranges), 0, len(ranges)) + b"".join(struct.pack(">III", a, b, 1) for a, b in ranges)
    return struct.pack(">HHHHI", 0, 1, 3, 10, 12) + sub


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

    def read(self, data, name="x.ttf"):
        return [(f.family, f.mono) for f in self.s.font_faces(self.font(name, data))]

    def test_reads_family_and_pitch_from_the_file(self):
        names = [(1, 0x409, "Fira Code Light"), (16, 0x407, "Fira Kode"), (16, 0x409, "Fira Code")]
        self.assertEqual(self.read(sfnt(names, fixed=True)), [("Fira Code", True)])
        self.assertEqual(self.read(sfnt([(1, 0x409, "Old Mono")], panose_mono=True)), [("Old Mono", True)])
        self.assertEqual(self.read(sfnt([(1, 0x409, "Georgia")])), [("Georgia", False)])

    def test_reads_weight_width_and_slant(self):
        def one(**k):
            f = self.s.font_faces(self.font("x.ttf", sfnt([(1, 0x409, "A")], **k)))[0]
            return f.lo, f.hi, f.off
        self.assertEqual(one(weight=700), (700, 700, (0, 0)))
        self.assertEqual(one(weight=350, width=3, style=1), (350, 350, (2, 1)))
        self.assertEqual(one(weight=0, width=0), (400, 400, (0, 0)))
        self.assertEqual(one(weight=7), (700, 700, (0, 0)))
        self.assertEqual(one(weight=1000), (900, 900, (0, 0)))
        self.assertEqual(one(axis=(300, 850)), (300, 850, (0, 0)))
        self.assertEqual(one(axis=(0, 900)), (100, 900, (0, 0)))

    def test_symbol_fonts_are_left_out(self):
        n = [(1, 0x409, "A")]
        self.assertEqual(self.read(sfnt(n, kind=5)), [])                                          # says so itself
        self.assertEqual(self.read(sfnt(n, cmap=cmap4((0xF020, 0xF0FF), encoding=0))), [])        # an old symbol font
        self.assertEqual(self.read(sfnt(n, cmap=cmap4((0x20, 0x20), (0xE700, 0xE900)))), [])      # icons
        self.assertEqual(self.read(sfnt(n, cmap=cmap12((0x20, 0x40), (0x1F300, 0x1F600)))), [])
        self.assertEqual(self.read(sfnt(n, cmap=cmap4((0x20, 0x7E), (0xA0, 0x17F)))), [("A", False)])
        self.assertEqual(self.read(sfnt(n, cmap=cmap12((0x20, 0x7E), (0x1F300, 0x1F600)))), [("A", False)])

    def test_reads_every_font_of_a_collection(self):
        one = sfnt([(1, 0x409, "MS Gothic")], fixed=True, base=20)
        two = sfnt([(1, 0x409, "MS PGothic")], base=20 + len(one))
        data = struct.pack(">4sIIII", b"ttcf", 0x10000, 2, 20, 20 + len(one)) + one + two
        self.assertEqual(self.read(data), [("MS Gothic", True), ("MS PGothic", False)])

    def test_a_damaged_font_in_a_collection_does_not_hide_the_others(self):
        one = sfnt([(1, 0x409, "MS Gothic")], fixed=True, base=20)
        self.assertEqual(self.read(struct.pack(">4sIIII", b"ttcf", 0x10000, 2, 9_000_000, 20) + one), [("MS Gothic", True)])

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
            return self.s.fonts()

    def test_windows_reads_both_registry_lists_and_skips_what_it_cannot_read(self):
        (self.dir / "Fonts").mkdir()
        self.font("Fonts/consola.ttf", sfnt([(1, 0x409, "Consolas")], fixed=True))
        self.font("Fonts/consolab.ttf", sfnt([(1, 0x409, "Consolas")], fixed=True, weight=700))
        self.font("Fonts/arial.ttf", sfnt([(1, 0x409, "Arial")]))
        self.font("Fonts/broken.ttf", b"\0\1\0\0\xff\xff")
        own = self.font("mine.otf", sfnt([(1, 0x409, "JetBrains Mono")], fixed=True, axis=(100, 800)))
        machine = [("Consolas (TrueType)", "consola.ttf", 1), ("Consolas Bold (TrueType)", "consolab.ttf", 1), ("Arial (TrueType)", "arial.ttf", 1),
                   ("Broken (TrueType)", "broken.ttf", 1), ("Gone (TrueType)", "gone.ttf", 1), ("Courier 10", "coure.fon", 1), ("Odd", 7, 4)]
        user = [("JetBrains Mono (TrueType)", str(own), 1), ("Far (TrueType)", r"\\server\share\far.ttf", 1), ("Far too", "//server/share/far.ttf", 1)]
        read, seen = self.s.font_faces, []
        spy = mock.patch.object(self.s, "font_faces", side_effect=lambda p: seen.append(str(p)) or read(p))
        spy.start()
        self.addCleanup(spy.stop)
        want = [{"name": "Arial", "mono": False, "weights": [400]}, {"name": "Consolas", "mono": True, "weights": [400, 700]},
                {"name": "JetBrains Mono", "mono": True, "weights": {"min": 100, "max": 800}}]
        self.assertEqual(self.listed(self.windows(machine, user)), want)
        self.assertFalse([p for p in seen if "server" in p])      # never waits for another computer
        # the next look opens only what changed
        self.s._fonts_seen = None
        seen.clear()
        self.font("Fonts/arial.ttf", sfnt([(1, 0x409, "Arial Neu")]))
        self.assertEqual(self.listed(self.windows(machine, user))[0]["name"], "Arial Neu")
        self.assertEqual([Path(p).name for p in seen], ["arial.ttf"])

    def test_windows_without_a_list_for_this_user(self):
        (self.dir / "Fonts").mkdir()
        self.font("Fonts/consola.ttf", sfnt([(1, 0x409, "Consolas")], fixed=True))
        self.assertEqual([f["name"] for f in self.listed(self.windows([("Consolas", "consola.ttf", 1)], None))], ["Consolas"])

    def test_only_upright_text_of_normal_width_counts_for_the_weights(self):
        face = self.s.Face
        self.assertEqual(self.s._weights([face("A", False, (0, 0), 400, 400), face("A", False, (0, 1), 700, 700), face("A", False, (2, 0), 300, 300)]), [400])
        self.assertEqual(self.s._weights([face("A", False, (0, 1), 700, 700), face("A", False, (0, 1), 400, 400)]), [400, 700])
        self.assertEqual(self.s._weights([face("A", False, (0, 0), 300, 600), face("A", False, (0, 0), 700, 700)]), {"min": 300, "max": 700})

    def linux(self, **run):
        return mock.patch.object(self.s.sys, "platform", "linux"), mock.patch("shutil.which", return_value="/usr/bin/fc-list"), \
            mock.patch("subprocess.run", **run)

    def test_fontconfig_groups_the_faces_of_each_family_once(self):
        out = ("Ubuntu Mono\t100\t0\t100\t80\tFalse\nubuntu sans\t\t0\t100\t80\tFalse\nCousine\t100\t0\t100\t200\tFalse\nCousine\t100\t0\t100\t80\tFalse\n"
               "Lato\t\t0\t100\t47.5\tFalse\nLato\t\t100\t100\t210\tFalse\nInter\t\t0\t[75 100]\t[0 210]\tFalse\nSerif\t0\t0\t100\t80\t\n"
               "Icons\t\t0\t100\t80\tTrue\nBad\x07Name\t100\t0\t100\t80\tFalse\n.Hidden\t100\t0\t100\t80\tFalse\n@Down\t\t0\t100\t80\tFalse\nodd line\n").encode()
        run = mock.Mock(return_value=types.SimpleNamespace(stdout=out))
        p = self.linux(new=run)
        with p[0], p[1], p[2]:
            got = self.s.fonts()
            self.s.fonts()
        self.assertEqual([(f["name"], f["mono"], f["weights"]) for f in got],
                         [("Cousine", True, [400, 700]), ("Inter", False, {"min": 100, "max": 900}), ("Lato", False, [275]), ("Serif", False, [400]),
                          ("Ubuntu Mono", True, [400]), ("ubuntu sans", False, [400])])
        self.assertEqual(run.call_count, 1)          # kept for a minute

    def test_no_fontconfig_or_a_slow_one_gives_an_empty_list(self):
        with mock.patch.object(self.s.sys, "platform", "linux"), mock.patch("shutil.which", return_value=None):
            self.assertEqual(self.s.fonts(), [])
        self.s._fonts_seen = None
        p = self.linux(side_effect=subprocess.TimeoutExpired("fc-list", 5))
        with p[0], p[1], p[2]:
            self.assertEqual(self.s.fonts(), [])

    def test_served_as_json(self):
        srv = self.s.ThreadingHTTPServer(("127.0.0.1", 0), self.s.H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        faces = [self.s.Face(n, m, (0, 0), 400, 400) for n, m in (('Say "Hi" Mono', True), ("<b>Serif", False))]
        with mock.patch.object(self.s, "_fontconfig_faces", return_value=faces), mock.patch.object(self.s.sys, "platform", "linux"):
            with urllib.request.urlopen(f"http://127.0.0.1:{srv.server_port}/api/fonts") as r:
                self.assertEqual(json.load(r), {"fonts": [{"name": "<b>Serif", "mono": False, "weights": [400]},
                                                          {"name": 'Say "Hi" Mono', "mono": True, "weights": [400]}]})


@unittest.skipUnless(shutil.which("node") and browser(), "needs node and a browser")
class Picker(unittest.TestCase):
    """The list itself, in a page of its own (tests/picker.mjs): the monospaced fonts stand together."""

    def test_monospaced_fonts_stand_together_and_the_keys_pass_over_headings(self):
        done = subprocess.run(["node", str(ROOT / "tests/picker.mjs"), browser()], capture_output=True, text=True, encoding="utf-8", timeout=90)
        self.assertEqual(done.returncode, 0, done.stderr)
        got, typed = json.loads(done.stdout), "Use \u201c%s\u201d"
        self.assertEqual(got["all"], ["# Monospaced", "Beta Mono", "Zed Mono", "# Regular", "Alto Serif", "> Beta Sans", "Monaco Text"])
        self.assertEqual(got["counts"], ["1/5 Monospaced", "2/5 Monospaced", "3/5 Regular", "4/5 Regular", "5/5 Regular"])
        order = ["Beta Mono", "Zed Mono", "Alto Serif", "Beta Sans", "Monaco Text"]
        self.assertEqual(got["down"], [*order, "Beta Mono"])
        self.assertEqual(got["up"], [*order[::-1]])
        self.assertEqual((got["end"], got["start"]), ("Monaco Text", "Beta Mono"))
        # the best match is lit wherever it stands, and a heading with nothing under it is left out
        self.assertEqual(got["search"], ["# Monospaced", "Beta Mono", "Zed Mono", "# Regular", "> Monaco Text", typed % "mon"])
        self.assertEqual(got["one"], ["# Regular", "> Alto Serif", typed % "alto"])
        self.assertEqual(got["none"], ["> " + typed % "nothing here"])
        self.assertEqual(got["picked"], "Beta Mono")
        self.assertEqual(got["mono"], ["> Beta Mono", "Zed Mono"])
        self.assertEqual(got["gone"], ["# Regular", "Alto Serif", "Beta Sans", "Monaco Text"])
        self.assertEqual((got["long"], got["longTop"]), ("Aa 25", ["Aa 10", True]))


if __name__ == "__main__":
    unittest.main()
