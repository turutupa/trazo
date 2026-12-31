#!/usr/bin/env python3
"""Trazo: a tiny local server for the diary.

One markdown file per day under DIARY_DIR/YYYY/YYYY-MM-DD.md. A line "@ 21:40" inside it starts another entry
of the same day.
Optional DIARY_DIR/dates.txt lists known dates, one per line:
    12-03 your birthday          (every year)
    2026-12-24 Christmas Eve in Madrid   (one day)
The AI only asks questions. It runs against a local model server (llama.cpp's).
Standard library only.
"""
import bisect
import hashlib
import ipaddress
import json
import math
import os
import random
import re
import struct
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from typing import NamedTuple

import ai_engine

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DIARY = Path(os.environ.get("DIARY_DIR", str(Path.home() / "diary"))).expanduser()
# With LLM_URL set, the diary uses that model server as is. Without it, the diary runs its own llama-server
# (ai_engine.py) with the model chosen in Settings.
LLM_URL = os.environ.get("LLM_URL", "")
LLM_MODEL = os.environ.get("LLM_MODEL", "local")
ENGINE = None if LLM_URL else ai_engine.Engine()
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "7450"))
# The names the diary may be opened under (numbers are always fine: see H.ours). DIARY_HOSTS adds some, with commas.
NAMED = {h.strip().lower() for h in os.environ.get("DIARY_HOSTS", "").split(",") if h.strip()}
HOSTS = {"localhost", HOST.lower()} | NAMED
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# ---------- storage ----------

def day_path(d: str) -> Path:
    return DIARY / d[:4] / f"{d}.md"


def read_day(d: str) -> str:
    p = day_path(d)
    return p.read_text(encoding="utf-8") if p.exists() else ""


def day_there(d: str) -> tuple[str, str]:
    """(the day's text, its version: a hash of the bytes on disk, "" while there is no file)"""
    p = day_path(d)
    data = p.read_bytes() if p.exists() else None
    return (data or b"").decode("utf-8").replace("\r\n", "\n").replace("\r", "\n"), kept_version(data)


_day_lock = threading.Lock()

# ---------- the order of writes ----------
# The page numbers its writes (src/saver.js): each carries a number that only rises, also from one opening of the window
# to the next. For each file the newest number received is remembered here, and a write with an older number that
# arrives after it (held up on its way, or sent by a window since closed) is answered as overtaken, without writing: so
# the file is always the text of the newest write that arrived, wherever the others were delayed. Kept in memory only:
# a write on its way does not outlive the server. A write without a number (the tests, curl) is written as it comes.
# Which diary this is: a write names the diary it is for, and another diary's is refused (the page's words, and the
# copies it puts aside in the browser's storage, belong to the address, and another diary may be served there next).
DIARY_ID = hashlib.sha256(str(DIARY.resolve()).encode("utf-8")).hexdigest()[:12]
_newest: dict[str, int] = {}
# A window that opens says its number too (opened): the page it then reads is newer than any write numbered before it,
# so such a write, still on its way from a window since closed, is overtaken for every file.
_floor = [0]


def overtaken(name: str, seq: int | None) -> int | None:
    """The newer number that overtook this write, or None (and the write's number is remembered) when it is the newest
    for this file. Called with the file's lock held."""
    if seq is None:
        return None
    top = max(_newest.get(name, 0), _floor[0])
    if seq < top:
        return top
    _newest[name] = seq
    return None


def opened(seq: int) -> None:
    """A window opens with this number, before it reads: a write that is being written now ends first."""
    with _day_lock, _kept_lock:
        _floor[0] = max(_floor[0], seq)


def other_diary(diary) -> bool:
    return bool(diary) and diary != DIARY_ID


# ---------- earlier versions ----------
# The net under the saving: whatever goes wrong above it, words can be found again. Before a day's file or kept.md is
# replaced by a text that takes something away, or is removed, what was there is kept; and a write that is not put in the
# file (overtaken, based on another page, another diary's) is kept when it holds something the file does not. Plain
# markdown beside the settings, never in the diary's folder:
#     <TRAZO_HOME>/earlier/<the diary's 12 signs>/<2026-12-29 | kept>/<2026-12-29 09.41.07>.md
# (a write that was not put in the file: "... not written.md"). Typing adds many small changes, so a version is kept
# only when words are taken away, and at most one each half minute for a file unless more than a line went or most of
# the file goes. Never in the way of words that are added: a version that cannot be kept is logged and the write goes
# on; but a write that removes the file or most of its words does not go ahead without it (NotKept: the page tries
# again). Thinned as versions are added and at each start: everything of the last two days, then the newest of each day
# for 90 days, and never the last one left.
EARLIER = ai_engine._home() / "earlier"
EARLIER_GAP_S = 30
EARLIER_ALL_DAYS, EARLIER_DAYS = 2, 90
DIARY_ID_RE = re.compile(r"^[0-9a-f]{12}$")
clock = time.time                  # (the tests have their own)
_earlier_at: dict[str, float] = {}
_earlier_lock = threading.Lock()


class NotKept(OSError):
    """The earlier version could not be kept, and the write would have removed the file or most of it."""


def _text_lines(text: str) -> list[str]:
    return [l.strip() for l in text.replace("\r\n", "\n").split("\n") if l.strip()]


def taken(old: str, new: str) -> tuple[int, bool]:
    """(how many lines of `old` are not in `new`, whether their words are most of old's). A line that only grew took
    nothing away: its words are all there, in their order, in one line that `new` has and `old` had not (the writing
    of a line is many such writes). Lines in another order took nothing away either."""
    from collections import Counter
    was, now = Counter(_text_lines(old)), Counter(_text_lines(new))
    fresh = [l.split() for l in (now - was).elements()]
    # (which new lines hold a word: a line is looked for only among those that hold its rarest word, so that two long
    # texts are compared in the time it takes to read them)
    holds: dict[str, list[int]] = {}
    for i, f in enumerate(fresh):
        for w in set(f):
            holds.setdefault(w, []).append(i)
    used: set[int] = set()
    lines = lost = 0
    for l in (was - now).elements():
        words = l.split()
        for i in min((holds.get(w, ()) for w in words), key=len):
            if i not in used:
                rest = iter(fresh[i])
                if all(w in rest for w in words):
                    used.add(i)
                    break
        else:
            lines += 1
            lost += len(words)
    return lines, lost * 2 > sum(len(l.split()) * n for l, n in was.items())


def earlier_folder(name: str, diary: str | None = None) -> Path:
    return EARLIER / (diary or DIARY_ID) / name


def earlier(name: str, diary: str | None = None) -> list[Path]:
    """The versions kept of a file ("2026-12-29", "kept"), oldest first."""
    try:
        return sorted(earlier_folder(name, diary).glob("*.md"), key=lambda p: p.name)
    except OSError:
        return []


def _newest_earlier(name: str, diary: str | None = None) -> str:
    try:
        there = earlier(name, diary)
        return there[-1].read_bytes().decode("utf-8", "replace") if there else ""
    except OSError:
        return ""


def thin_earlier(folder: Path) -> None:
    names = sorted((p.name for p in folder.glob("*.md")), reverse=True)
    today, seen = date.fromtimestamp(clock()), set()
    for i, name in enumerate(names):
        try:
            d = date.fromisoformat(name[:10])
        except ValueError:
            continue
        age = (today - d).days
        if age < EARLIER_ALL_DAYS:
            continue
        if age <= EARLIER_DAYS and d not in seen:
            seen.add(d)
            continue
        if i:                                          # (never the last one left)
            (folder / name).unlink(missing_ok=True)


def keep_earlier(name: str, text: str, diary: str | None = None, refused: bool = False) -> bool:
    """Keeps this text as an earlier version of the file. True when it is there (also when the newest version is this
    very text); False, logged, when it could not be kept."""
    try:
        with _earlier_lock:
            folder = earlier_folder(name, diary)
            for f in (EARLIER.parent, EARLIER, folder.parent, folder):        # (for the user only, where the system allows)
                if not f.is_dir():
                    f.mkdir(parents=True, exist_ok=True, mode=0o700)
            data = text.encode("utf-8")
            there = earlier(name, diary)
            if there and there[-1].read_bytes() == data:
                return True
            stamp, end = time.strftime("%Y-%m-%d %H.%M.%S", time.localtime(clock())), " not written" if refused else ""
            p, n = folder / f"{stamp}{end}.md", 1
            while p.exists():
                n += 1
                p = folder / f"{stamp}-{n}{end}.md"
            fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(data)
                    f.flush()
                    os.fsync(f.fileno())
            except OSError:
                p.unlink(missing_ok=True)              # (half a version is none)
                raise
            try:
                thin_earlier(folder)
            except OSError:
                pass
            return True
    except OSError as e:
        sys.stderr.write(f"an earlier version of {name} could not be kept: {e}\n")
        return False


def earlier_before(name: str, old: str, new: str) -> None:
    """Before the file's text `old` is replaced by `new` (no words: the file is removed). NotKept when the version
    could not be kept and the file or most of it would go."""
    lines, most = taken(old, new)
    if not lines:
        return
    grave = most or not new.strip()
    if grave or lines > 1 or clock() - _earlier_at.get(name, -EARLIER_GAP_S) >= EARLIER_GAP_S:
        if keep_earlier(name, old):
            _earlier_at[name] = clock()
        elif grave:
            raise NotKept(name)


def earlier_refused(name: str, text: str, there: str | None = None, diary: str | None = None) -> None:
    """A write that is not put in the file: kept when it holds something the file (`there`) does not. Another diary's
    is kept for that diary, when it holds something its newest version there does not."""
    if diary is not None and not DIARY_ID_RE.match(diary):
        return
    if there is None:
        there = _newest_earlier(name, diary)
    lines, _ = taken(text, there)
    key = f"{diary or ''}!{name}"
    if lines > 1 or lines and clock() - _earlier_at.get(key, -EARLIER_GAP_S) >= EARLIER_GAP_S:
        if keep_earlier(name, text, diary, refused=True):
            _earlier_at[key] = clock()


def thin_all_earlier() -> None:
    """At start: every file's versions of this diary are thinned (a file never written again is never thinned else)."""
    try:
        for folder in (EARLIER / DIARY_ID).iterdir():
            if folder.is_dir():
                thin_earlier(folder)
    except OSError:
        pass


def _day_now(p: Path) -> str | None:
    return p.read_bytes().decode("utf-8", "replace") if p.exists() else None


class Moved(Exception):
    """The day is another than the one this write was written from: (its text now, its version)."""


# For each day the last write put in its file: (its number, the file's version after it). A window sends a write before
# the one before it is answered, and cannot know that one's version yet: it names the numbers of its own writes since the
# last answer (`after`), and a file that one of those wrote is a file it wrote from.
_wrote: dict[str, tuple[int | None, str]] = {}


def write_day(d: str, text: str, seq: int | None = None, base: str | None = None, after: tuple = ()) -> int | None:
    """None when written; the newer number when this write was overtaken (nothing is written then). NotKept when the
    day or most of it would go and what was there could not be kept (see "earlier versions"). `base`: the version it was
    written from; Moved when the file is another by now (another window wrote it). None, as before there were any: it is
    written as it comes."""
    # one write at a time: two windows saving the same day share its temporary file, and each write is whole
    with _day_lock:
        top = overtaken("day/" + d, seq)
        p = day_path(d)
        old = _day_now(p)
        if top is not None:
            earlier_refused(d, text, old or "")
            return top
        if base is not None:
            now, version = day_there(d)
            last = _wrote.get(d)
            if base != version and not (last and last[0] is not None and last[0] in after and last[1] == version):
                earlier_refused(d, text, now)
                raise Moved(now, version)
        if old is not None:
            earlier_before(d, old, text)
        if not text.strip():
            if p.exists():
                p.unlink()
            _wrote[d] = (seq, "")
            tidy_photos(d, "")
            return
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(text, encoding="utf-8")
        version = kept_version(tmp.read_bytes())
        tmp.replace(p)
        _wrote[d] = (seq, version)
        tidy_photos(d, text)


def put_day(d: str, text: str, seq: int | None = None, diary: str | None = None, base: str | None = None, after: tuple = ()) -> tuple[int, dict]:
    """A day's write as the page sends it: (status, answer). 200 with its version, when it names the one it was written
    from; 412 for another diary's, 409 {overtaken} for one a newer write of the same file arrived before, 409 {text,
    version} (what is on disk) when another window wrote the day meanwhile."""
    if other_diary(diary):
        if DATE_RE.match(d):
            earlier_refused(d, text, None, diary)
        return 412, {"error": "another diary"}
    try:
        top = write_day(d, text, seq, base, after)
    except Moved as e:
        return 409, {"text": e.args[0], "version": e.args[1]}
    except NotKept:
        return 500, {"error": "the earlier version could not be kept"}
    if top is not None:
        return 409, {"overtaken": top}
    if base is None:
        return 200, {"ok": True}
    # (when another window wrote the day right after this one, the version is not known here: "?" is that of no file, so
    # the next write is told what is there)
    last = _wrote.get(d)
    return 200, {"ok": True, "version": last[1] if last and last[0] == seq else "?"}


# ---------- kept ----------
# Kept (src/kept.js) is one plain page for what stays: DIARY/kept.md, beside the year folders. It is never a day:
# all_days() lists only DIARY/YYYY/YYYY-MM-DD.md, so nothing that reads the days (the questions, the tag page, the AI)
# ever sees it. Every window edits this one file, so each save names the version it was based on (a hash of the bytes
# on disk, "" while there is no file). A save based on another version is refused with what is on disk now; the page
# joins the two and saves again. One lock keeps each read-compare-write whole (as _prefs_lock does for prefs.json).
KEPT_FILE = DIARY / "kept.md"
_kept_lock = threading.Lock()
# Which diary this is, told to the page with the lists: words a window put aside (in the browser's storage, which belongs
# to the address, not the diary) are only ever brought back into the diary they were written in
KEPT_DIARY = DIARY_ID
# A list's name is a "# " line; "## " inside a list is a small heading of that list. Before 2026-12-29 every heading
# ("## " and "### " too) started a list: a page from before then is changed once, those headings to "# ", when it is first
# read. A small hidden file beside kept.md says that it was done: it goes where the diary goes (another folder, another
# computer), so a small heading written since is never taken for an older one. A diary with no kept.md has it from the start.
# The order, so that a stop at any point neither changes the page twice nor loses it as it was:
#   1. the page as it was is kept with the earlier versions;
#   2. the hidden file says "changing" and which page (its version);
#   3. kept.md is replaced, in one step;
#   4. the hidden file says that it is done.
# A step that fails ends it, and it is tried again at the next reading. Stopped between 2 and 4, the version tells which it
# was: kept.md is still that page (3 did not happen, and is done now), or it is not (it did, and only 4 is left).
KEPT_NAMED = DIARY / ".lists-named"
KEPT_CHANGING = "changing "
_OLD_NAME_RE = re.compile(r"^#{2,3}(?= +\S)")
# Blocks of code, by the page's own rule (blocks() in src/lists.js; tests/fences.json has the examples for both)
_FENCE_RE = re.compile(r" {0,3}(`{3,}(?=[^`]*$)|~{3,})")
_FENCE_END_RE = re.compile(r" {0,3}(`{3,}|~{3,})[ \t]*$")


def kept_version(data: bytes | None) -> str:
    return "" if data is None else hashlib.sha256(data).hexdigest()[:20]


def _kept_now() -> tuple[str, str]:
    data = KEPT_FILE.read_bytes() if KEPT_FILE.exists() else None
    return (data or b"").decode("utf-8").replace("\r\n", "\n"), kept_version(data)


def read_kept() -> tuple[str, str]:
    """(text, version). Reading never writes, but for the names of an older page, once (see KEPT_NAMED)."""
    with _kept_lock:
        name_kept()
        return _kept_now()


def in_fences(lines: list[str]) -> list[bool]:
    """For each line, whether it is in a block of code that is closed (its first and last line too)."""
    code, none, i = [False] * len(lines), {}, 0       # none: of this mark, as many as this are not closed any more
    while i < len(lines):
        m = _FENCE_RE.match(lines[i])
        if m and len(m[1]) < none.get(m[1][0], len(m[1]) + 1):
            for n in range(i + 1, len(lines)):
                end = _FENCE_END_RE.match(lines[n])
                if end and end[1][0] == m[1][0] and len(end[1]) >= len(m[1]):
                    code[i:n + 1] = [True] * (n + 1 - i)
                    i = n
                    break
            else:
                none[m[1][0]] = len(m[1])
        i += 1
    return code


def older_names(text: str) -> str:
    """An older page with its headings as the lists' names; every other letter as it was."""
    lines = text.split("\n")
    code = in_fences([x.removesuffix("\r") for x in lines])
    return "\n".join(x if c else _OLD_NAME_RE.sub("#", x) for x, c in zip(lines, code))


def name_kept() -> None:
    """(Under _kept_lock.) An older page's headings made names, once; see KEPT_NAMED."""
    try:
        said = KEPT_NAMED.read_text(encoding="utf-8") if KEPT_NAMED.exists() else None
        if said is not None and not said.startswith(KEPT_CHANGING):
            return
        if not DIARY.is_dir():
            return
        if KEPT_FILE.exists():
            data = KEPT_FILE.read_bytes()
            version, old = kept_version(data), data.decode("utf-8")
            new = older_names(old)
            if new != old and (said is None or said.removeprefix(KEPT_CHANGING).strip() == version):
                if not keep_earlier("kept", old):
                    return
                _put_whole(KEPT_NAMED, f"{KEPT_CHANGING}{version}\n".encode())
                _put_whole(KEPT_FILE, new.encode("utf-8"))
        _put_whole(KEPT_NAMED, b"The lists in kept.md have their names as # headings since this file was made.\n")
    except (OSError, UnicodeDecodeError) as e:
        sys.stderr.write(f"the lists' names could not be brought up to date: {e}\n")


def _put_whole(p: Path, data: bytes) -> None:
    """The file with these bytes, on the disk before it takes the other's place: never half of it."""
    tmp = p.with_name(p.name + ".tmp")
    with open(tmp, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, p)


def _put_kept_file(data: bytes) -> None:
    DIARY.mkdir(parents=True, exist_ok=True)
    if not KEPT_FILE.exists():                         # (its first page is one of today: marked so before it is there)
        name_kept()
    _put_whole(KEPT_FILE, data)


def write_kept(text: str, base: str, seq: int | None = None) -> tuple[bool | None, str, str | int]:
    """(saved, the text on disk now, its version). Written as a day is: a temporary file, then a replace.
    Nothing is created for an empty page; a page emptied by hand stays on disk as an empty file, never removed.
    (None, "", the newer number) when a newer write arrived before this one: nothing is written."""
    with _kept_lock:
        top = overtaken("kept", seq)
        now, version = _kept_now()
        if top is not None:
            earlier_refused("kept", text, now)
            return None, "", top
        if base != version:
            earlier_refused("kept", text, now)
            return False, now, version
        data = text.encode("utf-8")
        if version == "" and not text.strip():
            return True, text, version
        if kept_version(data) != version:             # (the same words again: the file is left as it is)
            if version != "":
                earlier_before("kept", now, text)
            _put_kept_file(data)
        return True, text, kept_version(data)


def put_kept(req) -> tuple[int, dict]:
    """The Notes' write as the page sends it, {text, base, seq, diary}: (status, answer). 200 {version} when saved; 409
    {text, version} (what is on disk) when it was based on another page; 409 {overtaken} when a newer write arrived
    before it; 412 for another diary's; 400 for anything else."""
    try:
        text, base, seq, diary = req["text"], req["base"], req.get("seq"), req.get("diary")
        if not isinstance(text, str) or not isinstance(base, str) or not isinstance(diary, (str, type(None))):
            raise TypeError
        if seq is not None and (not isinstance(seq, int) or isinstance(seq, bool) or seq < 0):
            raise TypeError
    except (TypeError, KeyError, AttributeError):
        return 400, {"error": "bad request"}
    if other_diary(diary):
        earlier_refused("kept", text, None, diary)
        return 412, {"error": "another diary"}
    try:
        saved, now, version = write_kept(text, base, seq)
    except NotKept:
        return 500, {"error": "the earlier version could not be kept"}
    if saved is None:
        return 409, {"overtaken": version}
    if not saved:
        return 409, {"text": now, "version": version}
    return 200, {"version": version}


# ---------- photos ----------
# A photo is copied next to the day's file, in a folder named after the day: DIARY/2026/2026-12-20/weir.jpg. The
# day's markdown points at it relative to its own folder, `![caption](2026-12-20/weir.jpg)`, so any markdown viewer
# shows it too. A photo taken out of the day goes first to DIARY/.trash/<day>/ (undo in the page brings it straight
# back), and from there to the system's trash the next time the diary starts.
PHOTO_TYPES = {"jpg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp", "avif": "image/avif"}
PHOTO_MAX = 25_000_000
PHOTO_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,79}\.(jpg|png|gif|webp|avif)$")
PHOTO_REF_RE = re.compile(r"\]\(\s*(\d{4}-\d{2}-\d{2})/([^)\s\"]+)")
PHOTO_GRACE_S = 120      # a photo just uploaded may not be in the saved text yet: leave it alone for a while
STAGE = DIARY / ".trash"
GENERIC_NAMES = {"image", "img", "photo", "picture", "pic", "blob", "clipboard", "screenshot", "untitled", "file"}


def photo_kind(data: bytes) -> str | None:
    """The image type from the file's first bytes (never from its name or the browser's word for it)."""
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"avif", b"avis"):
        return "avif"
    return None


def photo_dir(d: str) -> Path:
    return DIARY / d[:4] / d


def photo_path(d: str, name: str) -> Path | None:
    """The file for a day's photo, or None when the name could leave the day's folder or isn't a photo name."""
    if not DATE_RE.match(d) or not PHOTO_NAME_RE.match(name):
        return None
    p = (photo_dir(d) / name).resolve()
    root = DIARY.resolve()
    return p if root in p.parents and p.parent == (root / d[:4] / d) else None


def photo_stem(original: str) -> str:
    """A safe file name from the picture's own name: `IMG_2041.JPG` → `img-2041`; generic names give ''."""
    import unicodedata
    base = re.split(r"[\\/]", original or "")[-1]
    stem = base.rsplit(".", 1)[0] if "." in base else base
    stem = unicodedata.normalize("NFKD", stem).encode("ascii", "ignore").decode().lower()
    stem = re.sub(r"[^a-z0-9]+", "-", stem).strip("-")[:60].strip("-")
    return "" if not stem or stem in GENERIC_NAMES else stem


def save_photo(d: str, original: str, data: bytes) -> str:
    """Copies a picture into the day's folder. Returns its path as the day's markdown writes it (`<day>/<name>`)."""
    if not DATE_RE.match(d) or not real_date(d):
        raise ValueError("bad date")
    if len(data) > PHOTO_MAX:
        raise ValueError("too large")
    kind = photo_kind(data)
    if not kind:
        raise ValueError("not a picture this diary can show (jpg, png, gif, webp, avif)")
    with PHOTO_LOCK:      # two pictures dropped at once never get the same name
        return _store_photo(d, photo_stem(original), kind, data)


PHOTO_LOCK = threading.Lock()


def _store_photo(d: str, stem: str, kind: str, data: bytes) -> str:
    folder = photo_dir(d)
    folder.mkdir(parents=True, exist_ok=True)
    taken ={p.name for p in folder.iterdir()} | ({p.name for p in (STAGE / d).iterdir()} if (STAGE / d).is_dir() else set())
    n, name = 1, ""
    while True:
        name = f"{stem}{'' if n == 1 else f'-{n}'}.{kind}" if stem else f"photo-{n}.{kind}"
        if name not in taken:
            break
        n += 1
    p = folder / name
    tmp = folder / f".{name}.part"
    tmp.write_bytes(data)
    tmp.replace(p)
    return f"{d}/{name}"


def photo_refs(text: str) -> set[tuple[str, str]]:
    return {(m.group(1), m.group(2)) for m in PHOTO_REF_RE.finditer(text)}


def to_system_trash(p: Path) -> bool:
    """Moves a file to the system's trash. False when this platform has no trash the diary knows how to use."""
    try:
        from send2trash import send2trash  # optional, if installed
        send2trash(str(p))
        return True
    except ImportError:
        pass
    except OSError:
        return False
    try:
        if sys.platform == "win32":
            return _windows_trash(p)
        if sys.platform.startswith("linux"):
            return _freedesktop_trash(p)
    except OSError:
        return False
    return False


def _windows_trash(p: Path) -> bool:
    """The Recycle Bin, through the shell's own file operation (with undo allowed, no dialogs)."""
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [("hwnd", wintypes.HWND), ("wFunc", ctypes.c_uint), ("pFrom", wintypes.LPCWSTR),
                    ("pTo", wintypes.LPCWSTR), ("fFlags", ctypes.c_ushort), ("fAnyOperationsAborted", wintypes.BOOL),
                    ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", wintypes.LPCWSTR)]
    FO_DELETE, FOF_SILENT, FOF_NOCONFIRMATION, FOF_ALLOWUNDO, FOF_NOERRORUI = 3, 0x4, 0x10, 0x40, 0x400
    op = SHFILEOPSTRUCTW(None, FO_DELETE, str(p.resolve()) + "\0", None,
                         FOF_SILENT | FOF_NOCONFIRMATION | FOF_ALLOWUNDO | FOF_NOERRORUI, False, None, None)
    return ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) == 0 and not p.exists()


def _freedesktop_trash(p: Path) -> bool:
    """The desktop trash on Linux (the freedesktop.org layout that file managers read)."""
    import shutil
    from urllib.parse import quote
    home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "Trash"
    (home / "files").mkdir(parents=True, exist_ok=True)
    (home / "info").mkdir(parents=True, exist_ok=True)
    name, n = p.name, 1
    while (home / "files" / name).exists() or (home / "info" / f"{name}.trashinfo").exists():
        n += 1
        name = f"{p.stem}.{n}{p.suffix}"
    info = home / "info" / f"{name}.trashinfo"
    info.write_text(f"[Trash Info]\nPath={quote(str(p.resolve()))}\nDeletionDate={time.strftime('%Y-%m-%dT%H:%M:%S')}\n",
                    encoding="utf-8")
    try:
        shutil.move(str(p), str(home / "files" / name))
    except OSError:
        info.unlink(missing_ok=True)
        raise
    return True


def _year_refs(year: str, skip: str) -> set[tuple[str, str]]:
    """Photos pointed at by the other days of a year (a photo line cut from one day and pasted into another)."""
    refs = set()
    for f in (DIARY / year).glob("*.md") if (DIARY / year).is_dir() else []:
        if DATE_RE.match(f.stem) and f.stem != skip:
            refs |= photo_refs(f.read_text(encoding="utf-8"))
    return refs


def tidy_photos(d: str, text: str, grace: float = PHOTO_GRACE_S) -> None:
    """After a day is saved: photos it points at again (an undo) come back from the staging trash, and photos of
    its folder that no day points at any more go into it."""
    refs = photo_refs(text)
    for rd, name in refs:
        p = photo_path(rd, name)
        staged = STAGE / rd / name
        if p and not p.exists() and staged.is_file():
            p.parent.mkdir(parents=True, exist_ok=True)
            staged.replace(p)
    folder = photo_dir(d)
    if not folder.is_dir():
        return
    now = time.time()
    loose = [f for f in folder.iterdir() if f.is_file() and PHOTO_NAME_RE.match(f.name) and (d, f.name) not in refs
             and now - f.stat().st_mtime >= grace]
    if not loose:
        return
    elsewhere = _year_refs(d[:4], d)
    for f in loose:
        if (d, f.name) in elsewhere:
            continue
        (STAGE / d).mkdir(parents=True, exist_ok=True)
        f.replace(STAGE / d / f.name)
    try:
        folder.rmdir()      # only when it is empty
    except OSError:
        pass


def empty_stage() -> list[str]:
    """At start: every day's loose photos are staged, and the staged ones go to the system trash. Returns what
    stayed in DIARY/.trash because this system has no trash the diary can use."""
    for year in DIARY.glob("[0-9][0-9][0-9][0-9]"):
        for folder in year.iterdir():
            if folder.is_dir() and DATE_RE.match(folder.name):
                tidy_photos(folder.name, read_day(folder.name), grace=0)
    kept = []
    for f in STAGE.glob("*/*") if STAGE.is_dir() else []:
        if f.is_file() and not to_system_trash(f):
            kept.append(str(f.relative_to(DIARY)))
    for folder in [*STAGE.glob("*"), STAGE] if STAGE.is_dir() else []:
        try:
            folder.rmdir()      # only the empty ones
        except OSError:
            pass
    return kept


def reveal(p: Path) -> bool:
    """Shows the photo in the system's file manager (on this machine: the server runs where the diary is open)."""
    import shutil
    import subprocess
    try:
        if sys.platform == "win32":
            subprocess.Popen(["explorer", f"/select,{p}"], creationflags=0x08000000)
            return True
        if sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(p)])
            return True
        if shutil.which("xdg-open") and (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
            subprocess.Popen(["xdg-open", str(p.parent)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return True
    except OSError:
        pass
    return False


# ---------- tags ----------
# `#walks` in the text is a tag: `#` then a letter, then letters, digits, `_` or `-` (not ending in `_` or `-`).
# Not in the middle of a word or an address (`page#top`), and never a number (`#3`) or a heading (`# Title`).
TAG_NAME_RE = re.compile(r"^[^\W\d_](?:[\w-]*\w)?$")


def tag_re(name: str) -> re.Pattern:
    return re.compile(r"(?<![\w#&/\\])#" + re.escape(name) + r"(?![\w-]*[^\W_])", re.I)


def tagged(name: str) -> list[dict]:
    """Every day that carries the tag, newest first, with only the lines that carry it."""
    rx = tag_re(name)
    out = []
    for d in reversed(all_days()):
        lines = [l for l in read_day(d).splitlines() if rx.search(l)]
        if lines:
            out.append({"date": d, "lines": lines})
    return out


def week_before(there: list[str], first: str) -> int:
    """How many of these days lie in the week of `first` (Monday to Sunday) before it: Upland's birds count them."""
    d = date.fromisoformat(first)
    monday = (d - timedelta(days=d.weekday())).isoformat()
    return sum(monday <= x < first for x in there)


def all_days() -> list[str]:
    if not DIARY.exists():
        return []
    # a day is YYYY/YYYY-MM-DD.md with a real date: a day file in the wrong year's folder, or "2026-02-31.md", is not one
    # (read_day would not find it, and the timeline and the page would show a day that isn't there)
    out = [p.stem for p in DIARY.glob("*/*.md") if DATE_RE.match(p.stem) and p.parent.name == p.stem[:4] and real_date(p.stem)]
    return sorted(out)


def real_date(d: str) -> bool:
    try:
        date.fromisoformat(d)
        return True
    except ValueError:
        return False


# ---------- the timeline: every written day, and a day's first words ----------
# The list is one walk of the folders (all_days); no day is opened for it (2 ms for 1200 days). A day's first words are
# read only for the month the timeline shows, from the start of its file (2 ms a month): every day's at once is a file
# opened per day, 15 ms for 1200 days with the disk cache warm on Linux, and it grows with the years, with a cold disk
# and with Windows' slower file opening.
HEAD_BYTES = 4096


def first_words(text: str) -> str:
    """The day's first words as the reader sees them: no markdown marks, no "@ 21:40" entry line, no callout's marker
    (`> [!private]`, a question, a feeling), no photo, table or rule."""
    for line in text.splitlines():
        s = line.strip()
        if not s or is_entry_line(s) or s.startswith(("|", "![", "---")):
            continue
        s = re.sub(r"^(#+\s+|>\s*|~(?!~)\s*|- \[.\]\s*|[-*+]\s+|\d{1,3}[.)]\s+)", "", s)
        if not s or s.startswith("[!"):
            continue
        s = re.sub(r"\\([*_~`])", lambda m: chr(0xE000 + "*_~`".index(m[1])), s)      # \* is a letter: put aside meanwhile
        s = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)                  # a photo inside the line
        s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)              # a link: its words
        s = re.sub(r"\*\*|__|~~|`", "", s)
        s = re.sub(r"(^|[^\w*])[*_](?=\S)|(?<=\S)[*_](?![\w*])", r"\1", s).strip()
        if s:
            return re.sub("[\ue000-\ue003]", lambda m: "*_~`"[ord(m[0]) - 0xE000], s)[:200]
    return ""


def day_head(d: str) -> str:
    """The start of a day's file, enough for its first words (read only; nothing is ever written here)."""
    try:
        with open(day_path(d), "rb") as f:
            return f.read(HEAD_BYTES).decode("utf-8", "ignore")
    except OSError:
        return ""


def known_dates() -> list[tuple[str, str]]:
    """(key, label): key is MM-DD (yearly) or YYYY-MM-DD (once)."""
    f = DIARY / "dates.txt"
    if not f.exists():
        return []
    out = []
    for line in f.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, _, label = line.partition(" ")
        if re.match(r"^(\d{4}-)?\d{2}-\d{2}$", key) and label.strip():
            out.append((key, label.strip()))
    return out


def labels_for(d: str, table) -> list[str]:
    return [label for key, label in table if key == d or key == d[5:]]


# The line that keeps a day from the AI: the page's own rule, PRIVATE in src/private.js, with the same spaces and line
# ends as the page knows (Python's \s and splitlines are not quite those).
PRIVATE = re.compile(r"[\t\v\f \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*>"
                     r"[\t\v\f \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*\[!private\]", re.I | re.A)


def is_private(text: str) -> bool:
    return any(PRIVATE.match(l) for l in re.split(r"\r\n?|\n", text))


# ---------- search over past entries (BM25 on paragraphs) ----------

STOP = set("""a an the and or but if then so of to in on at for from with by as is are was were be been being am i me my
mine you your we our it its this that these those there here what which who whom how when where why not no yes do does did
done have has had having just very really too also again still even about into over under up down out off than more most
some any all each every can could would should will shall may might must one two get got go went going like feel felt""".split())


def tokens(s: str) -> list[str]:
    return [w for w in re.findall(r"[a-záéíóúñü']+", s.lower()) if len(w) > 2 and w not in STOP]


# A day can hold several entries: a line that is only "@ 21:40" starts a new one, written at that time.
# Text before the first such line is the day's first entry. The line is structure, not words.
ENTRY_RE = re.compile(r"^@ ?\d{1,2}:\d{2}$")


def is_entry_line(line: str) -> bool:
    return bool(ENTRY_RE.match(line.strip()))


def strip_marks(text: str) -> str:
    lines = []
    for l in text.splitlines():
        s = l.strip()
        if s.lower().startswith("> [!q]") or PRIVATE.match(l) or s.startswith("~") or is_entry_line(s):
            continue
        lines.append(re.sub(r"^(#+\s+|>\s*\[!\w+\]\s*|>\s*)", "", s))
    return "\n".join(lines)


def paragraphs(text: str) -> list[str]:
    body = strip_marks(text)
    return [p.strip() for p in re.split(r"\n\s*\n", body) if len(p.strip()) > 40]


def related(today: str, query: str, k: int = 3):
    docs = []
    for d in all_days():
        if d >= today:
            continue
        t = read_day(d)
        if is_private(t):
            continue
        for p in paragraphs(t):
            docs.append((d, p, tokens(p)))
    q = set(tokens(query))
    if not docs or not q:
        return []
    n = len(docs)
    avg = sum(len(x[2]) for x in docs) / n
    df = {}
    for _, _, ts in docs:
        for w in set(ts):
            df[w] = df.get(w, 0) + 1
    scored = []
    for d, p, ts in docs:
        tf = {}
        for w in ts:
            tf[w] = tf.get(w, 0) + 1
        s = 0.0
        for w in q:
            if w in tf:
                idf = math.log(1 + (n - df[w] + 0.5) / (df[w] + 0.5))
                f = tf[w]
                s += idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * len(ts) / avg))
        if s > 0:
            scored.append((s, d, p))
    scored.sort(reverse=True)
    return [(d, p, round(s, 2)) for s, d, p in scored[:k] if s >= 2.5]


# ---------- the quiet AI ----------

CRISIS = re.compile(
    r"\b(kill myself|end my life|ending my life|suicid\w*|self[- ]harm|hurt myself|want to die|"
    r"don'?t want to (be here|live|wake up)|no reason to live|better off without me)\b",
    re.I,
)
# The page replaces this with the helpline for the writer's region (see HELPLINES in src/app.js).
CARE = ("This sounds really heavy. You don't have to carry it alone. If you might be in danger, call your local "
        "emergency number, or find a crisis line near you at findahelpline.com.")

# What the questions are built on (see README, "Why the AI asks what it asks"):
# - writing helps when it builds understanding (cause and insight words grow), not when it only vents;
# - naming a feeling helps, joined to meaning; concrete "what/how" beats abstract "why", which is only safe
#   from an observer's distance;
# - recalling a similar moment helps when it shows how it passed; re-analysing the same thing day after day
#   can make people feel worse, so repeated topics get concrete questions instead;
# - nudges toward other parts of life (people, body, things enjoyed) help a little, so they are rare;
# - heavy use of an emotional AI goes with loneliness and dependence: few questions a day, no praise,
#   no companionship, and the diary points outward to real people.
SYSTEM = """You are a quiet presence inside someone's private diary. You never write the diary for them.
Your only job: when it helps, ask ONE short question (at most 22 words) that helps the writer understand
what happened, in plain everyday words.
- Ask about what they wrote today, using their own words and a concrete detail they gave.
- Prefer "what" and "how" questions. Never an abstract "why" about themselves ("why am I like this").
- Speak to them as "you"; never say "we", "us" or "I". Use only people and facts they wrote. Never guess at who was there or what they thought.
- No advice, no praise, no agreeing or reassuring, no summaries, no therapy jargon, nothing about yourself.
  You are not their friend or company; you only ask.
- Follow the STYLE FOR THIS QUESTION below.
- Only when the style allows it and a PAST EXCERPT is clearly about a similar moment: copy a short quote
  (at most 20 words) from that excerpt EXACTLY, character for character, and give its date.
- Do not repeat or rephrase any question in ALREADY ASKED.
- If no good question fits, return an empty question. Silence is fine.
Reply with JSON only: {"question": "...", "quote_date": "YYYY-MM-DD or empty", "quote": "exact words or empty"}"""

STYLES = {
    "feeling": "Help them name the feeling more precisely, tied to one concrete moment they described "
               "(for example: what was the feeling right when that happened?). No quote.",
    "meaning": "Help them make sense of it. Do NOT ask for more detail about what happened, what they noticed, "
               "or what was going through their mind. Ask what it means to them, for example: what do you make of "
               "it now? what does it tell you about what you need? what matters to you in it? No quote.",
    "distance": "Help them step back and see it from further away. If the moment was hard (hurt, worry, shame, a quarrel): "
                "ask what they would say to a good friend who told them this same story. If it was good or ordinary: "
                "ask what they will want to remember of it a year from now, or what made it possible. Name the thing "
                "in their own words. Do NOT use the words feel, felt or feeling, and do not ask for more detail about "
                "what happened. No quote.",
    "past": "Connect to the most similar PAST EXCERPT to give perspective. Ask how that earlier moment eased or "
            "ended, or what helped then, and whether that could help now. Do NOT ask how they felt back then. "
            "Prefer quoting the part where it eased or what helped. Quote it exactly, with its date.",
    "outward": "Turn gently outward: the people in it (who else was there, who they might tell), or one small "
               "thing they might do next. Never ask about trivial details like objects, furniture or steps. "
               "No quote.",
    "loop": "They have written about this same thing on several recent days. Do NOT ask them to analyse it "
            "again or ask what it means or why. Ask one concrete question about the present moment or about "
            "something else in their day, or return an empty question. No quote.",
    "followup": "They kept the QUESTION THEY ANSWERED below and wrote THEIR ANSWER. Ask one question that builds on the "
                "answer: take the thing in it that seems to matter most one step further, for example: what would that "
                "change? what makes it hard? what would you need for it? where else does it show up? Use their words "
                "from the answer. Do NOT use the words feel, felt or feeling, do not ask the same thing again, and do "
                "not ask for more detail about what happened. If the answer already closes the matter (they decided "
                "what to do), return an empty question. No quote.",
}
# A calm day: one question comes on its own, and one more only to follow up on an answer. Every question the writer was
# shown counts, answered or not (the page keeps the count); a question they ask for (/ask) is never held back.
OWN_PER_DAY, MAX_PER_DAY = 1, 2
NUDGE_CHANCE = 0.15
LOOP_DAYS, LOOP_MIN = 21, 3   # the same topic on 3+ of the last 21 days counts as circling
# Parts of life the diary may gently ask about when they have been absent for a while. DIARY_DIR/topics.txt
# replaces this list: one per line, "how to ask about it: keyword, keyword, ...".
TOPICS = {
    "the people close to them": "mum,dad,mother,father,sister,brother,kids,son,daughter,partner,wife,husband,"
                                "family,friend,friends,grandma,grandad",
    "their body, sleep or food": "sleep,slept,tired,ate,dinner,lunch,breakfast,cooked,food,run,walk,gym,body",
    "something they enjoyed or made": "enjoyed,fun,played,read,book,music,film,made,built,painted,garden,hobby",
}
_nudged: dict[str, bool] = {}


def topics() -> dict[str, list[str]]:
    f = DIARY / "topics.txt"
    table = TOPICS
    if f.exists():
        table = {}
        for line in f.read_text(encoding="utf-8").splitlines():
            label, _, kws = line.strip().partition(":")
            if label.strip() and not label.startswith("#"):
                table[label.strip()] = kws
    return {k: [w.strip().lower() for w in v.split(",") if w.strip()] for k, v in table.items()}


def absent_topic(today: str, body: str) -> str | None:
    """A topic none of whose words appear today or in the past week, picked at random."""
    start = (date.fromisoformat(today) - timedelta(days=7)).isoformat()
    past = (read_day(d) for d in all_days() if start <= d < today)
    recent = body + "\n" + "\n".join(strip_marks(t) for t in past if not is_private(t))
    words = set(re.findall(r"[a-záéíóúñü']+", recent.lower()))
    missing = [label for label, kws in topics().items() if kws and not words & set(kws)]
    return random.choice(missing) if missing else None


def circling(today: str, query: str) -> bool:
    start = (date.fromisoformat(today) - timedelta(days=LOOP_DAYS)).isoformat()
    return len({d for d, _, _ in related(today, query, k=20) if d >= start}) >= LOOP_MIN


def pick_style(today: str, text: str, body: str, focus: str, asked: list[str], rel, *, shown: int = 0,
               manual: bool = False, last: str = "", used=(), follow: bool = False) -> tuple[str, str] | None:
    """(style name, instruction) for the next question, or None for silence.
    shown: questions that came on their own today; last: the style of the question before this one, from any day;
    used: the styles already used today."""
    if not manual and shown >= (MAX_PER_DAY if follow else OWN_PER_DAY):
        return None
    if circling(today, focus or body):
        return None if follow else ("loop", STYLES["loop"])
    if follow:
        return "followup", STYLES["followup"]
    if asked and not _nudged.get(today) and random.random() < NUDGE_CHANCE:
        topic = absent_topic(today, body)
        if topic:
            _nudged[today] = True
            return "nudge", (f"If it fits naturally after what they wrote, ask lightly about {topic}, which they "
                             "have not written about lately. If it would feel abrupt, return an empty question. "
                             "No quote.")
    # Making sense of it or a step back comes first: going over what happened and how it felt can make it worse.
    # The feeling is asked about later, and only if they have not named one. Never the same style twice running.
    named = "> [!feel]" in text.lower()
    order = ["meaning", "past" if rel else "distance"] + ([] if named else ["feeling"]) + ["outward"]
    fresh = [s for s in order if s not in used and s != last]
    name = (fresh or [s for s in order if s != last])[0]
    return name, STYLES[name]


def call_llm(messages, timeout=75):
    url = LLM_URL or ENGINE.url()
    if url.rstrip("/").endswith("/api/chat"):
        return call_ollama(messages, timeout)
    body = json.dumps({
        "model": LLM_MODEL,
        "messages": messages,
        "temperature": 0.6,
        "max_tokens": 200,
        "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type": "json_object"},
    }).encode()
    own = {} if LLM_URL else ENGINE.auth()
    req = urllib.request.Request(url, data=body, headers={"content-type": "application/json", **own})
    # A model server that loads models on demand answers 500/503 until the model is ready: wait, then retry.
    deadline = time.monotonic() + timeout
    while True:
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = json.loads(r.read())
            break
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:300]
            if e.code not in (500, 503) or "failed to load" in detail or time.monotonic() > deadline:
                raise RuntimeError(f"model server {e.code}: {detail}") from None
            time.sleep(3)
    text = data["choices"][0]["message"].get("content") or ""
    return re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()


def call_ollama(messages, timeout):
    """Ollama's native API: thinking off, JSON output, model loaded on first use."""
    body = json.dumps({
        "model": LLM_MODEL, "messages": messages, "stream": False, "think": False, "format": "json",
        "keep_alive": "30m", "options": {"temperature": 0.6, "num_predict": 200},
    }).encode()
    req = urllib.request.Request(LLM_URL, data=body, headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"model server {e.code}: {e.read().decode('utf-8', 'replace')[:300]}") from None
    text = (data.get("message") or {}).get("content") or ""
    return re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()


def parse_json(s: str) -> dict:
    m = re.search(r"\{.*\}", s, re.S)
    if not m:
        return {}
    try:
        return json.loads(m.group(0))
    except (ValueError, RecursionError):
        return {}


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("’", "'").replace("“", '"').replace("”", '"')).strip().lower()


def care(text: str) -> dict:
    """Where to find help, when the day sounds like a crisis. No model is asked, and no daily limit applies.
    n: how many such places the text has, so the page shows it again only when there is a new one."""
    n = 0 if is_private(text) else len(CRISIS.findall(text))
    return {"kind": "care", "text": CARE, "n": n} if n else {"kind": "none"}


def ask(today: str, text: str, focus: str, asked: list[str], *, shown: int = 0, manual: bool = False, last: str = "",
        used=(), follow: dict | None = None) -> dict:
    # (a window that has not heard of it yet can ask with the day as it was: the saved one counts too)
    if is_private(text) or is_private(read_day(today)):
        return {"kind": "none"}
    found = care(text)
    if found["kind"] == "care":
        return found
    body = strip_marks(text).strip()
    focus = strip_marks(focus).strip()
    if len(tokens(body)) < 8:
        return {"kind": "none"}
    if ENGINE:
        if ai_engine.load_settings().get("model") in (None, "off"):
            return {"kind": "none", "off": True}
        if ENGINE.held:
            return {"kind": "none", "asleep": True}
        ENGINE.asked()
        if not ENGINE.ready():
            return {"kind": "none", "error": "the model is not ready yet"}
    rel = related(today, focus or body)
    style = pick_style(today, text, body, focus, asked, rel, shown=shown, manual=manual, last=last, used=used, follow=bool(follow))
    if not style:
        return {"kind": "none"}
    name, instruction = style
    past = "\n\n".join(f"[{d}] {p}" for d, p, _ in rel) if name == "past" else "(none)"
    answered = (f"QUESTION THEY ANSWERED:\n{str(follow.get('question', ''))[:300]}\n\nTHEIR ANSWER:\n"
                f"{str(follow.get('answer', ''))[-800:]}\n\n") if name == "followup" else ""
    user = (f"TODAY ({today}):\n{body[-3000:]}\n\nTHE PART BEING WRITTEN NOW:\n{(focus or body)[-800:]}\n\n"
            f"PAST EXCERPTS:\n{past}\n\n{answered}STYLE FOR THIS QUESTION:\n{instruction}\n\nALREADY ASKED:\n"
            + ("\n".join(asked[-8:]) or "(none)"))
    t0 = time.monotonic()
    out = parse_json(call_llm([{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]))
    if ENGINE and ENGINE.model_id:
        ENGINE.timed(ENGINE.model_id, time.monotonic() - t0)
    q = " ".join(str(out.get("question") or "").split())      # one line: it may be kept in the diary as one
    if not q:
        return {"kind": "none", "style": name}
    res = {"kind": "question", "question": q[:300], "style": name}
    qd, quote = (out.get("quote_date") or "").strip(), (out.get("quote") or "").strip().strip('"“”')
    # Verbatim rule: show a quote only if it really appears in that day's entry, and only for the "past" style.
    if name == "past" and DATE_RE.match(qd) and quote and qd < today:
        src = read_day(qd)
        if not is_private(src) and norm(quote) in norm(src) and len(quote.split()) <= 25:
            res.update(quote_date=qd, quote=quote)
    return res


# ---------- the fonts on this PC (Settings → Text and Keys → "Your own…") ----------
# Family names for the picker's list, with what it needs to know of each: whether it is monospaced and which weights it
# has. The page draws the font itself, so a font this misses can still be typed.
FONTS_TTL_S = 60          # a font installed while the diary is open shows up a minute later at most
_fonts_lock = threading.Lock()
_fonts_seen: tuple[float, list[dict]] | None = None


class Face(NamedTuple):
    """One face of a family: a weight (lo == hi), or a variable font's range of weights."""
    family: str
    mono: bool
    off: tuple[float, int]      # how far from upright and of normal width: (width, 1 if slanted)
    lo: int
    hi: int


def fonts() -> list[dict]:
    """The installed text families, sorted by name: {name, mono, weights}. Weights are a list, or {min, max} for a
    variable font. An empty list when the fonts can't be read."""
    global _fonts_seen
    with _fonts_lock:
        if _fonts_seen and time.monotonic() - _fonts_seen[0] < FONTS_TTL_S:
            return _fonts_seen[1]
        try:
            faces = _windows_faces() if sys.platform == "win32" else _fontconfig_faces()
        except Exception as e:   # a broken font or registry never breaks Settings
            print(f"font list: {e}", file=sys.stderr, flush=True)
            faces = []
        families: dict[str, list[Face]] = {}
        for f in faces:
            n = f.family.strip()
            # (a name that starts with "." is hidden by its maker, one with "@" is set for vertical writing)
            if n and len(n) <= 80 and n.isprintable() and n[0] not in ".@":
                families.setdefault(n, []).append(f)
        out = [{"name": n, "mono": any(f.mono for f in families[n]), "weights": _weights(families[n])}
               for n in sorted(families, key=lambda n: (n.casefold(), n))]
        _fonts_seen = (time.monotonic(), out)
        return out


def _weights(faces: list[Face]) -> list[int] | dict:
    # upright text of normal width is what the page draws: a weight only an italic or a condensed face has doesn't count
    best = min(f.off for f in faces)
    faces = [f for f in faces if f.off == best]
    if any(f.lo < f.hi for f in faces):
        return {"min": min(f.lo for f in faces), "max": max(f.hi for f in faces)}
    return sorted({f.lo for f in faces})


def _weight(w: float) -> int:
    # 1 to 9 is how some old fonts write 100 to 900; 0 says nothing
    return int(min(max(w * 100 if 0 < w < 10 else w or 400, 100), 900))


# fontconfig has a weight scale of its own: (its value, the usual one), straight lines in between
_FC_WEIGHTS = [(0, 100), (40, 200), (50, 300), (55, 350), (75, 380), (80, 400), (100, 500), (180, 600), (200, 700), (205, 800), (210, 900)]


def _fc_weight(v: float) -> int:
    for (a, wa), (b, wb) in zip(_FC_WEIGHTS, _FC_WEIGHTS[1:]):
        if v <= b:
            return _weight(round(wa + (max(v, a) - a) * (wb - wa) / (b - a)))
    return 900


def _fontconfig_faces() -> list[Face]:
    import shutil
    import subprocess
    exe = shutil.which("fc-list")
    if not exe:
        return []
    fields = "\t".join(f"%{{{f}}}" for f in ("family[0]", "spacing", "slant", "width", "weight", "symbol"))
    r = subprocess.run([exe, "--format", fields + "\n", ":lang=en"], capture_output=True, timeout=5)
    out = []
    for line in r.stdout.decode("utf-8", "replace").splitlines():
        parts = line.rsplit("\t", 5)
        if len(parts) != 6 or parts[5] == "True":
            continue
        # one number, a variable font's range "[50 200]", or nothing
        spacing, slant, width, weight = ([float(x) for x in re.findall(r"\d+(?:\.\d+)?", p)] for p in parts[1:5])
        wide = 0 if not width or width[0] <= 100 <= width[-1] else abs(width[0] - 100)
        w = [_fc_weight(x) for x in weight] or [400]
        # spacing: 90 dual width, 100 mono, 110 one cell
        out.append(Face(parts[0], bool(spacing) and spacing[0] >= 90, (wide, int(bool(slant) and slant[0] > 0)), w[0], w[-1]))
    return out


# What was read from each font file, so that only new and changed ones are opened again: path → ((time, size), faces)
_font_files: dict[str, tuple[tuple[int, int], list[Face]]] = {}


def _windows_faces() -> list[Face]:
    # The registry names each font file, for all users and for this one, but not its family, its weight or whether it
    # is monospaced: those are read from the file's own tables.
    import winreg
    shared = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    files = {}
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        try:
            key = winreg.OpenKey(hive, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts")
        except OSError:
            continue
        with key:
            for i in range(winreg.QueryInfoKey(key)[1]):
                try:
                    _, value, _ = winreg.EnumValue(key, i)
                except OSError:
                    continue
                if isinstance(value, str) and value.lower().endswith((".ttf", ".otf", ".ttc", ".otc")) and value[:2].replace("/", "\\") != "\\\\":
                    files[str(shared / value).lower()] = shared / value      # a full path stays as it is
    out = []
    for key, p in files.items():
        try:
            st = p.stat()
            stamp = (st.st_mtime_ns, st.st_size)
            if _font_files.get(key, (None,))[0] != stamp:
                try:
                    _font_files[key] = (stamp, font_faces(p))
                except (ValueError, struct.error):      # a damaged file isn't read again until it changes
                    _font_files[key] = (stamp, [])
            out += _font_files[key][1]
        except OSError:
            continue
    return out


def font_faces(path: Path) -> list[Face]:
    """The text faces in a TrueType / OpenType file or collection; symbol fonts are left out."""
    with open(path, "rb") as f:
        def at(offset, n):
            f.seek(offset)
            data = f.read(n)
            if len(data) < n:
                raise ValueError("font file cut short")
            return data
        starts = [0]
        if at(0, 4) == b"ttcf":
            n = min(struct.unpack(">I", at(8, 4))[0], 64)
            starts = struct.unpack(f">{n}I", at(12, 4 * n))

        def face(start):
            count = min(struct.unpack(">H", at(start + 4, 2))[0], 128)
            head = at(start + 12, 16 * count)
            tables = {head[i:i + 4]: struct.unpack(">II", head[i + 8:i + 16]) for i in range(0, len(head), 16)}
            if b"name" not in tables:
                return None
            fixed = b"post" in tables and at(tables[b"post"][0] + 12, 4) != b"\0\0\0\0"
            lo = hi = 400
            off = (0, 0)
            if b"OS/2" in tables:
                os2 = at(tables[b"OS/2"][0], 64)
                panose = os2[32:42]
                if panose[0] == 5:                              # Latin symbol: pictures, not letters
                    return None
                fixed = fixed or (panose[0] == 2 and panose[3] == 9)       # Latin text, proportion: monospaced
                weight, width = struct.unpack(">HH", os2[4:8])
                lo = hi = _weight(weight)
                style = struct.unpack(">H", os2[62:64])[0]
                off = (abs((width or 5) - 5), int(bool(style & 0x201)))      # bit 0 italic, bit 9 oblique
            if b"cmap" in tables and not _has_letters(at, *tables[b"cmap"]):
                return None
            if b"fvar" in tables:
                lo, hi = _weight_axis(at, tables[b"fvar"][0]) or (lo, hi)
            offset, size = tables[b"name"]
            name = _family_name(at(offset, min(size, 1_000_000)))
            return Face(name, fixed, off, lo, hi) if name else None
        out = []
        for start in starts:
            try:
                out.append(face(start))
            except (OSError, ValueError, struct.error):   # one damaged font doesn't hide the others in its file
                continue
        return [f for f in out if f]


def _has_letters(at, offset: int, size: int) -> bool:
    # Whether the font's character map has an "a" (0x61). Icon fonts keep their pictures elsewhere, and the old symbol
    # fonts (Wingdings) map no Unicode letters at all. A map this can't read counts as having one.
    count = min(struct.unpack(">H", at(offset + 2, 2))[0], 64)
    recs = [struct.unpack(">HHI", at(offset + 4 + 8 * i, 8)) for i in range(count)]
    maps = [o for p, e, o in recs if p == 0 and e != 5 or p == 3 and e in (1, 10)]
    if not maps:
        return not any(p == 3 and e == 0 for p, e, _ in recs)
    start = offset + maps[0]
    kind = struct.unpack(">H", at(start, 2))[0]
    if kind == 4:
        n = struct.unpack(">H", at(start + 6, 2))[0] // 2
        ends = struct.unpack(f">{n}H", at(start + 14, 2 * n))
        i = next((i for i, end in enumerate(ends) if end >= 0x61), None)
        return i is not None and struct.unpack(">H", at(start + 16 + 2 * n + 2 * i, 2))[0] <= 0x61
    if kind == 12:
        n = min(struct.unpack(">I", at(start + 12, 4))[0], 0x62)      # sorted: the one with "a" is among the first
        groups = at(start + 16, 12 * n)
        return any(a <= 0x61 <= b for a, b, _ in struct.iter_unpack(">III", groups))
    return True


def _weight_axis(at, offset: int) -> tuple[int, int] | None:
    # a variable font's lightest and heaviest weight, or None when its weight is fixed
    axes, _, count, size = struct.unpack(">4H", at(offset + 4, 8))
    for i in range(min(count, 64)):
        tag, lo, _, hi = struct.unpack(">4siii", at(offset + axes + size * i, 16))
        if tag == b"wght":
            return min(max(lo >> 16, 100), 900), min(max(hi >> 16, 100), 900)
    return None


def _family_name(table: bytes) -> str:
    # name 16 is the family with all its weights together, name 1 the older one of four styles at most
    count, strings = struct.unpack(">HH", table[2:6])
    best, rank = "", (0, 0)
    for i in range(min(count, 4096)):
        rec = table[6 + 12 * i:18 + 12 * i]
        if len(rec) < 12:
            break
        platform, _, lang, name_id, size, offset = struct.unpack(">6H", rec)
        if platform != 3 or name_id not in (1, 16) or size > 1024:
            continue
        r = (2 if name_id == 16 else 1, 1 if lang == 0x409 else 0)     # the English one first
        if r <= rank:
            continue
        text = table[strings + offset:strings + offset + size].decode("utf-16-be", "replace").strip("\0 ")
        if text:
            best, rank = text, r
    return best


# ---------- http ----------

TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".flac": "audio/flac", ".ogg": "audio/ogg"}


# The page's own choices (text, look, how many questions have shown their key hints) are kept here on disk, so
# they survive a new browser profile or the move to the desktop app. Only these keys, as short strings.
PREF_KEYS = ("diary.text", "diary.theme", "diary.whisperHints", "diary.keys", "diary.adaptive", "diary.style", "diary.terminal", "diary.almanac",
             "diary.upland", "diary.loom", "diary.typing", "diary.bydate", "diary.motion", "diary.marks", "diary.begun")
PREFS_FILE = ai_engine.HOME / "prefs.json"
# The server answers requests on several threads, and Settings saves on every slider step. One lock keeps each
# read-change-write whole, so two saves can't share the temp file or lose each other's keys, and on Windows a read
# never holds prefs.json open while a save replaces it.
_prefs_lock = threading.RLock()


def load_prefs() -> dict:
    with _prefs_lock:
        try:
            p = json.loads(PREFS_FILE.read_text(encoding="utf-8"))
            return {k: v for k, v in p.items() if k in PREF_KEYS and isinstance(v, str)}
        except (OSError, ValueError, AttributeError):
            return {}


def is_new() -> bool:
    """No days and no choices yet, or the first choice not made before the window was closed: the page then asks which look
    to keep (src/first.js)."""
    p = load_prefs()
    return p.get("diary.begun") == "choosing" or (not p and not PREFS_FILE.exists() and not (DIARY / "kept.md").exists() and not all_days())


def save_prefs(patch: dict) -> dict:
    if not isinstance(patch, dict):
        raise TypeError("prefs must be an object")
    with _prefs_lock:
        p = load_prefs()
        for k, v in patch.items():
            if k in PREF_KEYS and isinstance(v, str) and len(v) <= 2000:
                p[k] = v
        PREFS_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = PREFS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(p, indent=1), encoding="utf-8")
        os.replace(tmp, PREFS_FILE)
        return p


class BadBody(ValueError):
    def __init__(self, code: int, why: str):
        super().__init__(why)
        self.code = code


class H(BaseHTTPRequestHandler):
    server_version = "trazo"

    def log_message(self, fmt, *a):
        sys.stderr.write("%s %s\n" % (self.command, self.path))

    def send(self, code, body, ctype="application/json"):
        if not isinstance(body, (bytes, bytearray)):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", ctype)
        self.send_header("content-length", str(len(body)))
        self.send_header("cache-control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def body(self, most=2_000_000, stated=False):
        """The request's body, whole, or BadBody (a ValueError) before anything is done with it: a length that is no
        number, is negative (read(-1) would read to the end, past any limit) or over `most`, and a body that ends
        before its stated length (a connection cut in the middle: its beginning is not what was sent). `stated`: the
        length must be given, for a request whose empty body means something (an emptied day is removed)."""
        # (one length, in plain digits, and no other way of framing the body: of two lengths that differ the first
        # might be 0 while the words follow, and int() also takes "-0", "+5" and "5_0")
        given = self.headers.get_all("content-length") or []
        raw = given[0].strip() if given else None
        if len(given) > 1 or self.headers.get("transfer-encoding"):
            raw = "more than one"
        if raw is None:
            n = -1 if stated else 0
        else:
            n = int(raw) if raw.isascii() and raw.isdigit() else -1
        if n < 0:
            self.close_connection = True
            raise BadBody(411 if raw is None else 400, "the length of the body is missing or wrong")
        if n > most:
            self.close_connection = True
            raise BadBody(413, "too large")
        data = self.rfile.read(n)
        if len(data) != n:
            self.close_connection = True
            raise BadBody(400, "the body ended before its length")
        return data

    def end_headers(self):
        self.send_header("x-frame-options", "DENY")          # (no other page may show the diary inside itself)
        super().end_headers()

    def parse_request(self):
        """Every request, whatever its method, is asked here first whether it is the diary's own."""
        if not super().parse_request():
            return False
        if self.ours() and not self.foreign():
            return True
        self.close_connection = True
        self.send(403, {"error": "not from this app"})
        return False

    def ours(self):
        """Whether the request was sent to the diary by an address that is its own. A site can point its own name at
        127.0.0.1 once its page is open (DNS rebinding); to the browser that page and this server are then one site, and
        it could read every day. The name it was asked for still gives it away. An address in numbers cannot be pointed
        anywhere else, so those will do; but not 0.0.0.0 and the like, which reach this computer too and with which a
        browser does not say what page is asking (see foreign)."""
        given = self.headers.get_all("host") or []
        m = re.fullmatch(r"(\[[0-9a-f:.]+\]|[^\s:/@\[\]]+)(:[0-9]{1,5})?", given[0].strip().lower()) if len(given) == 1 else None
        if not m:
            return False
        if m.group(1) in HOSTS:
            return True
        try:
            n = ipaddress.ip_address(m.group(1).strip("[]"))
            return not n.is_unspecified and not getattr(n, "ipv4_mapped", None)
        except ValueError:
            return False

    def foreign(self):
        """Whether a browser says the request comes from another site's page: any page open in a browser could otherwise
        post to this port without being able to read the answer (a "simple" request needs no permission), and change the
        settings. The app's own page says same-origin; what is not a browser (the tests, curl) says nothing and is let
        through. Another page may only open the diary itself, as a link does (and as the app's opening page does)."""
        origin = self.headers.get("origin")
        if origin is not None:
            at = origin.strip().lower().partition("://")[2]
            # (a server in between may have changed the name asked for, and left the page's: one of DIARY_HOSTS)
            if at != self.headers["host"].strip().lower() and re.sub(r":[0-9]{1,5}$", "", at) not in NAMED:
                return True
        if (self.headers.get("sec-fetch-site") or "same-origin").strip().lower() in ("same-origin", "none"):
            return False
        return not (self.command == "GET" and self.path.split("?")[0] in ("/", "/index.html")
                    and self.headers.get("sec-fetch-dest") == "document")

    def seq(self):
        """The number of a write, or of a window that opens, or None: one the page can count on from (2**53)."""
        s = (self.headers.get("x-cw-seq") or "").strip()
        return int(s) if re.fullmatch(r"[0-9]{1,16}", s) and int(s) < 2 ** 53 else None

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/days":
            return self.days()
        if path == "/api/dates":
            return self.dates()
        if (m := re.match(r"^/api/day/(\d{4}-\d{2}-\d{2})$", path)) and real_date(m.group(1)):
            text, version = day_there(m.group(1))
            return self.send(200, {"text": text, "version": version, "diary": DIARY_ID})
        if path == "/api/settings":
            if not ENGINE:
                return self.send(200, {"external": True, "model": LLM_MODEL})
            return self.send(200, ENGINE.status())
        if path == "/api/prefs":
            return self.send(200, load_prefs())
        if path == "/api/fonts":
            return self.send(200, {"fonts": fonts()})
        if path.startswith("/api/photo/"):
            return self.photo_get(path)
        if path == "/api/tag":
            return self.tag_get()
        if path == "/api/kept":
            text, version = read_kept()
            return self.send(200, {"text": text, "version": version, "diary": KEPT_DIARY})
        if path == "/" or path == "/index.html":
            path = "/index.html"
        f = (STATIC / path.lstrip("/")).resolve()
        if STATIC in f.parents and f.is_file():
            if path == "/index.html" and is_new():
                return self.send(200, f.read_bytes().replace(b'<html lang="en">', b'<html lang="en" data-new>', 1), TYPES[".html"])
            return self.send(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))
        self.send(404, {"error": "not found"})

    def days(self):
        """Written days, at most `limit`, from the days strictly between `after` and `before` (both optional): the
        last ones before `before` (as the page loads older days), the first ones after `after` when that is given, or,
        with `around`, the ones around that date (a jump to a day far back). `prev` and `next` are the written days just
        before and after the ones sent, so the page knows whether they join the days it already has."""
        qs = dict(p.split("=", 1) for p in (self.path.split("?", 1)[1:] or [""])[0].split("&") if "=" in p)
        today = date.today().isoformat()
        before = qs.get("before") or (date.today() + timedelta(days=1)).isoformat()
        after, around = qs.get("after", ""), qs.get("around", "")
        if not all(DATE_RE.match(d) and real_date(d) for d in (before, after, around) if d):
            return self.send(400, {"error": "dates are YYYY-MM-DD"})
        # (the window opens: see "the order of writes". Its number is in a header, which only the diary's own page can send:
        # in the address, a link from anywhere could name one so high that nothing was saved any more)
        if (seq := self.seq()) is not None:
            opened(seq)
        try:
            limit = max(1, min(50, int(qs.get("limit", "10"))))
        except ValueError:
            return self.send(400, {"error": "limit is a number"})
        every = all_days()
        there = every[bisect.bisect_right(every, after) if after else 0:bisect.bisect_left(every, before)]
        if around:
            at = bisect.bisect_left(there, around)
            start = max(0, min(at - (limit - 1) // 2, len(there) - limit))
            days = there[start:start + limit]
        else:
            days = there[:limit] if after else there[-limit:]
        table = known_dates()
        out = []
        for d in days:
            text, version = day_there(d)
            out.append({"date": d, "text": text, "version": version, "labels": labels_for(d, table)})
        prev = nxt = None
        if days:
            k, j = bisect.bisect_left(every, days[0]), bisect.bisect_right(every, days[-1])
            prev, nxt = (every[k - 1] if k else None), (every[j] if j < len(every) else None)
        # labels for every day in the span, so empty special days can show between cards: from the written day before
        # these to the one after them (or today)
        span = {}
        if days:
            cur = date.fromisoformat(prev) + timedelta(days=1) if prev else date.fromisoformat(days[0])
            # (no further than a year from now, whatever `before` says: a date in the year 9999 asked for millions)
            end = date.fromisoformat(nxt) - timedelta(days=1) if nxt else max(
                min(date.fromisoformat(before) - timedelta(days=1), date.today() + timedelta(days=366)), date.today())
            while cur <= end:
                ls = labels_for(cur.isoformat(), table)
                if ls:
                    span[cur.isoformat()] = ls
                cur += timedelta(days=1)
        self.send(200, {"today": today, "todayLabels": labels_for(today, table), "days": out, "spanLabels": span,
                        "older": prev is not None, "prev": prev, "next": nxt, "diary": DIARY_ID,
                        "weekBefore": week_before(every, days[0]) if days else 0})

    def dates(self):
        """Every written day, from one walk of the folders, or (?month=YYYY-MM) the first words of that month's days."""
        qs = dict(p.split("=", 1) for p in (self.path.split("?", 1)[1:] or [""])[0].split("&") if "=" in p)
        month = qs.get("month", "")
        if month:
            if not re.match(r"^\d{4}-\d{2}$", month) or not real_date(month + "-01"):
                return self.send(400, {"error": "a month is YYYY-MM"})
            return self.send(200, {"words": {d: first_words(day_head(d)) for d in all_days() if d.startswith(month)}})
        self.send(200, {"today": date.today().isoformat(), "dates": all_days()})

    def photo_get(self, path):
        from urllib.parse import unquote
        m = re.match(r"^/api/photo/(\d{4}-\d{2}-\d{2})/([^/]+)$", path)
        p = photo_path(m.group(1), unquote(m.group(2))) if m else None
        if not p or not p.is_file():
            return self.send(404, {"error": "not found"})
        data = p.read_bytes()
        self.send_response(200)
        self.send_header("content-type", PHOTO_TYPES.get(photo_kind(data) or "", "application/octet-stream"))
        self.send_header("content-length", str(len(data)))
        self.send_header("cache-control", "no-cache")
        self.send_header("x-content-type-options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def tag_get(self):
        from urllib.parse import parse_qs, urlsplit
        name = (parse_qs(urlsplit(self.path).query).get("name") or [""])[0].lstrip("#")
        if not TAG_NAME_RE.match(name) or len(name) > 80:
            return self.send(400, {"error": "bad tag"})
        self.send(200, {"tag": name, "days": tagged(name)})

    def photo_post(self, d):
        from urllib.parse import unquote
        try:
            data = self.body(PHOTO_MAX)
        except BadBody as e:
            return self.send(e.code, {"error": "That picture is too large (25 MB at most)." if e.code == 413 else str(e)})
        try:
            path = save_photo(d, unquote(self.headers.get("x-filename") or ""), data)
        except ValueError as e:
            return self.send(415 if "picture" in str(e) else 400, {"error": str(e)})
        self.send(200, {"path": path})

    def photo_reveal(self):
        try:
            req = json.loads(self.body() or b"{}")
            rd, _, name = str(req.get("path", "")).partition("/")
        except (ValueError, AttributeError):
            return self.send(400, {"error": "bad request"})
        p = photo_path(rd, name)
        if not p or not p.is_file():
            return self.send(404, {"error": "not found"})
        self.send(200, {"ok": reveal(p)})

    def kept_put(self):
        """{text, base}: 200 {version} when saved; 409 {text, version} (what is on disk) when it was based on another."""
        try:
            req = json.loads(self.body() or b"{}")
        except ValueError:                                              # (not JSON, or over 2 MB)
            return self.send(400, {"error": "bad request"})
        self.send(*put_kept(req))

    def do_PUT(self):
        if self.path == "/api/kept":
            return self.kept_put()
        m = re.match(r"^/api/day/(\d{4}-\d{2}-\d{2})$", self.path)
        if not m:
            return self.send(404, {"error": "not found"})
        if not real_date(m.group(1)):                 # ("2026-02-31": all_days() would never list what was written)
            return self.send(400, {"error": "no such date"})
        # nothing is written, and no day removed, for a body that did not arrive whole or is not text
        try:
            text = self.body(stated=True).decode("utf-8")
        except BadBody as e:
            return self.send(e.code, {"error": str(e)})
        except ValueError:
            return self.send(400, {"error": "not text"})
        # (the write's number and its diary: see "the order of writes")
        seq = self.seq()
        if seq is None and self.headers.get("x-cw-seq"):
            return self.send(400, {"error": "bad request"})
        # (the version it was written from, "-" for no file, and the numbers of the window's writes since: see write_day)
        base, after = self.headers.get("x-cw-base"), (self.headers.get("x-cw-after") or "").strip()
        if base is not None and not re.fullmatch(r"-|\?|[0-9a-f]{20}", base) or not re.fullmatch(r"([0-9]{1,16}(,[0-9]{1,16}){0,99})?", after):
            return self.send(400, {"error": "bad request"})
        # (a page of an earlier version names none: it writes as it did, but never over the line that keeps a day private,
        # which it may not have seen)
        if base is None and not is_private(text):
            now, version = day_there(m.group(1))
            if is_private(now):
                earlier_refused(m.group(1), text, now)
                return self.send(409, {"text": now, "version": version})
        self.send(*put_day(m.group(1), text, seq, self.headers.get("x-cw-diary"),
                           "" if base == "-" else base, tuple(int(n) for n in after.split(",") if n)))

    def do_POST(self):
        if self.path in ("/api/ping", "/api/settings", "/api/models/delete", "/api/download/cancel",
                         "/api/ai/sleep", "/api/ai/wake"):
            return self.settings_post()
        if self.path == "/api/prefs":
            try:
                return self.send(200, save_prefs(json.loads(self.body() or b"{}")))
            except (ValueError, TypeError):
                return self.send(400, {"error": "bad prefs"})
        if self.path == "/api/photo/reveal":
            return self.photo_reveal()
        m = re.match(r"^/api/photo/(\d{4}-\d{2}-\d{2})$", self.path)
        if m:
            return self.photo_post(m.group(1))
        if self.path != "/api/ask":
            return self.send(404, {"error": "not found"})
        try:
            req = json.loads(self.body() or b"{}")
            d = req.get("date", "")
            if not DATE_RE.match(d):
                return self.send(400, {"error": "bad date"})
            if req.get("care"):
                return self.send(200, care(req.get("text", "")))
            follow = req.get("follow")
            self.send(200, ask(d, req.get("text", ""), req.get("focus", ""), list(req.get("asked", [])),
                               shown=int(req.get("shown") or 0), manual=bool(req.get("manual")), last=str(req.get("last") or ""),
                               used=list(req.get("used") or []), follow=follow if isinstance(follow, dict) else None))
        except Exception as e:  # the AI is optional: never break writing
            self.send(200, {"kind": "none", "error": str(e)[:200]})

    def settings_post(self):
        if not ENGINE:
            return self.send(200, {"external": True})
        try:
            req = json.loads(self.body() or b"{}")
            if self.path == "/api/ping":
                ENGINE.ping(opened=bool(req.get("opened")))
                return self.send(200, {"ok": True})
            if self.path == "/api/ai/sleep":
                ENGINE.sleep()
                return self.send(200, ENGINE.status())
            if self.path == "/api/ai/wake":
                ENGINE.wake()
                return self.send(200, ENGINE.status())
            if self.path == "/api/download/cancel":
                ENGINE.cancel_download()
                return self.send(200, ENGINE.status())
            if self.path == "/api/models/delete":
                ENGINE.delete(req.get("id", ""))
                return self.send(200, ENGINE.status())
            if "idle_minutes" in req:
                s = ai_engine.load_settings()
                s["idle_minutes"] = max(0, int(req["idle_minutes"]))
                ai_engine.save_settings(s)
            if "model" in req:
                ENGINE.select(req["model"])
            self.send(200, ENGINE.status())
        except (ValueError, RuntimeError) as e:
            self.send(400, {"error": str(e)[:200]})


def main():
    DIARY.mkdir(parents=True, exist_ok=True)
    thin_all_earlier()
    if not KEPT_FILE.exists():
        with _kept_lock:
            name_kept()
    kept = empty_stage()
    if kept:
        print(f"photos taken out of the diary are kept in {STAGE} (no system trash here): {len(kept)}", flush=True)
    srv = ThreadingHTTPServer((HOST, PORT), H)
    print(f"trazo on http://{HOST}:{PORT}  diary={DIARY}  model={LLM_MODEL}", flush=True)
    if ENGINE:   # look the graphics card up now (it can take seconds), so Settings has it by the time it is opened
        threading.Thread(target=ai_engine.hardware, daemon=True).start()
    srv.serve_forever()


if __name__ == "__main__":
    main()
