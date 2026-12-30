"""The timeline in the page itself: a headless browser (tests/timeline.mjs) opens it by its keys and by the pointer, types
dates, jumps to a day years back and reads on from there, in a throwaway copy of the app with made-up diaries of 9, 200
and 1200 days. Skipped where node, its packages or a browser are missing (as test_writing.py); TRAZO_BROWSER names one
that is not found by itself, TRAZO_TEST_PORT the first of three ports for the servers (free ones otherwise)."""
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
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

from test_dates import diary_days
from test_writing import ESBUILD, ROOT, browser

TODAY = date.today().isoformat()
MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
TEXT = "@ 21:40\nOn {d} the **river** was high.\n\nA second paragraph, long enough to take a few lines on the page, so that the cards have some height as real days do.\n"
# a few dates.txt lines: a yearly one, and once-only ones that fall in the gaps the made-up diary has
LABELS = "03-14 Ana's birthday\n10-02 The move\n"
DT = "document.documentElement.hasAttribute('data-dt')"
STATE = "[shownDays(), [...document.querySelectorAll('#days .seam')].map((s) => [s.dataset.after, s.dataset.before])]"
GAPS = ("[...document.querySelectorAll('#days > p.gap:not(.seam)')].map((g) => [g.previousElementSibling?.dataset.date, "
        "g.nextElementSibling?.dataset.date, g.textContent])")
BIRDS = "Object.fromEntries([...document.querySelectorAll('#days > .entries')].map((s) => [s.dataset.date, s.querySelector('.ubirds')?.dataset.n]))"


def typed(d):
    """A date as someone types it: 3 jan 2018."""
    return f"{int(d[8:])} {MON[int(d[5:7]) - 1][:3].lower()} {d[:4]}"


def said(d):
    """How the timeline reads a day out: Wednesday, 3 January 2018."""
    x = date.fromisoformat(d)
    return f"{WEEK[x.weekday()]}, {x.day} {MON[x.month - 1]} {d[:4]}"


def far_jump(far, opener):
    """Opens the timeline with a key, types the day, Enter: the page lands on it. Keeps what was fetched for it."""
    return [{"keys": opener}, {"until": DT, "name": "opened"},
            {"js": "window.mark = asked.length"},
            {"keys": typed(far)}, {"js": "document.querySelector('.dt-s').getAttribute('aria-valuetext')", "name": "chosen"},
            {"keys": "<CR>"}, {"until": f"onDay() === '{far}'", "ms": 8000, "name": "landed"}, {"wait": 1200},
            {"js": "asked.slice(mark).filter((u) => u.startsWith('/api/days'))", "name": "fetched"},
            {"js": "shownDays().length", "name": "loaded"},
            {"js": f"(r => r.top + r.height / 2)(document.querySelector('section.entries[data-date=\"{far}\"]').getBoundingClientRect())", "name": "centre"},
            {"js": DT, "name": "still open"}]


def walk(key, down, name):
    """The cursor at the edge of a stretch, the days past its seam held back by the server: the key waits for them, then
    goes to the next written day. at key: where the cursor was and the seams there were as the key went down."""
    edge = "put(S.after, true)" if down else "put(S.before, false)"
    want = "list[list.indexOf(S.after) + 1]" if down else "list[list.indexOf(S.before) - 1]"
    return [{"wait": 700}, {"hold": r"/api/days\?"}, {"js": f"window.S = seamNow(); {edge}; watch(); S", "name": f"{name} seam"},
            {"keys": key, "after": 400}, {"js": "[atKey.on, atKey.seams, onDay()]", "name": f"{name} at key"},
            {"release": True, "name": f"{name} held"},
            {"until": f"onDay() === {want}", "ms": 5000, "name": f"{name} landed"}, {"js": STATE, "name": f"{name} state"}]


FACTS = "(() => { const box = document.querySelector('.dt'), r = (q) => document.querySelector(q).getBoundingClientRect(), leaf = r('.dt-in'), p = document.querySelector('.day.today').getBoundingClientRect(), fonts = [...new Set([...box.querySelectorAll('.dt-c b, .dt-c p span, .dt-rows > div, .dt-h b, .dt-h span, .dt-d')].map((e) => getComputedStyle(e).fontFamily))], b = document.querySelector('.dt-c b'); return { beside: box.classList.contains('beside'), over: leaf.left < p.right - 1, edge: Math.max(...[...document.querySelectorAll('.dt-rows > div')].map((e) => e.getBoundingClientRect().right)) <= innerWidth, fits: b.scrollWidth <= b.clientWidth + 1, fonts, text: getComputedStyle(document.querySelector('.cm-scroller')).fontFamily, small: Math.min(...[...box.querySelectorAll('.dt-c b, .dt-c p span, .dt-rows > div, .dt-d')].map((e) => parseFloat(getComputedStyle(e).fontSize))) }; })()"
WORD = "((r) => [r.left + r.width / 2, r.top + r.height / 2])(document.querySelector('.dt-word').getBoundingClientRect())"


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Timeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(cls.tmp.cleanup)
        tmp = Path(cls.tmp.name)
        app = tmp / "app"
        shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
        for name in ("server.py", "ai_engine.py", "catalog.json"):
            shutil.copy(ROOT / name, app)
        build = {"entryPoints": [str(ROOT / "src/app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022"}
        subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});',
                       text=True, check=True, timeout=60)
        y = date.today()
        # (4: two days in a November and two in the December after it, a year back: a date typed there is read in the
        # month where the typing began)
        cls.days = {9: [(y - timedelta(days=k)).isoformat() for k in (13, 11, 10, 8, 6, 5, 3, 2, 1)],
                    200: diary_days(200, seed=200), 1200: diary_days(1200, seed=1200),
                    4: [f"{y.year - 1}-11-14", f"{y.year - 1}-11-30", f"{y.year - 1}-12-14", f"{y.year - 1}-12-29"]}
        cls.address, first = {}, int(os.environ.get("TRAZO_TEST_PORT", 0))
        for k, (n, days) in enumerate(cls.days.items()):
            diary = tmp / f"d{n}" / "diary"
            for d in days:
                p = diary / d[:4] / f"{d}.md"
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(TEXT.format(d=d), encoding="utf-8")
            (diary / "kept.md").write_text("A kept line.\n", encoding="utf-8")
            (diary / "dates.txt").write_text(LABELS + "".join(f"{(date.fromisoformat(a) + timedelta(days=1)).isoformat()} A day off\n"
                                                              for a, b in zip(days, days[1:]) if date.fromisoformat(b) - date.fromisoformat(a) > timedelta(days=3)), encoding="utf-8")
            port = first + k if first else cls.free()
            env = {**os.environ, "DIARY_DIR": str(diary), "TRAZO_HOME": str(tmp / f"d{n}" / "home"), "PORT": str(port), "HOST": "127.0.0.1",
                   "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
            server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            cls.addClassCleanup(lambda s=server: (s.kill(), s.wait()))
            cls.address[n] = f"http://127.0.0.1:{port}"
            for _ in range(100):
                try:
                    urllib.request.urlopen(cls.address[n] + "/", timeout=2).close()
                    break
                except OSError:
                    time.sleep(.1)
            # (a port already taken: the page would talk to whatever answers there)
            if server.poll() is not None:
                raise AssertionError(f"the test server could not start on port {port}")
        cls.diary = {n: tmp / f"d{n}" / "diary" for n in cls.days}
        cls.runs = cls.plan()
        # a browser for each diary, side by side: the runs on one diary follow each other, for they write in it
        def one(address):
            runs = [(name, r) for name, r in cls.runs if r["address"] == address]
            done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps([r for _, r in runs]),
                                  capture_output=True, text=True, encoding="utf-8", timeout=600)
            if done.returncode:
                raise AssertionError(done.stderr)
            return dict(zip([name for name, _ in runs], json.loads(done.stdout)))
        cls.got = {}
        with ThreadPoolExecutor(len(cls.address)) as pool:
            for got in pool.map(one, cls.address.values()):
                cls.got.update(got)

    @staticmethod
    def free():
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]

    @classmethod
    def plan(cls):
        d200, d1200, d9 = cls.days[200], cls.days[1200], cls.days[9]
        start = [{"js": "fetch('/api/dates').then((r) => r.json()).then((r) => (window.list = [...r.dates.filter((d) => d < r.today), r.today], list.length))"}]
        runs = []

        def run(name, n, keys, steps, **more):
            runs.append((name, {"address": cls.address[n], "keys": keys, "steps": start + steps, **more}))

        for n, far in ((200, d200[30]), (1200, d1200[60])):
            # gt, a day years back, then each of vim's ways between days across the seam its stretch has below, both ways
            run(f"vim {n}", n, "vim", [
                {"js": "put(list.at(-1), true)"}, {"js": f"[{BIRDS}, {GAPS}]", "name": "before"},
                *far_jump(far, "<Esc>gt"),
                {"js": f"[{BIRDS}, {GAPS}]", "name": "after"},
                *walk("]d", True, "]d"), *walk("[d", False, "[d"), *walk("}", True, "}"), *walk("{", False, "{"),
                *walk("j", True, "j"), *walk("k", False, "k"),
                # back to a day nearby that never left the page: it lands at the same height as the one far back
                {"keys": "<Esc>gt"}, {"until": DT}, {"keys": typed(cls.days[n][-6]) + "<CR>"},
                {"until": f"onDay() === '{cls.days[n][-6]}'", "ms": 5000}, {"wait": 1200},
                {"js": f"(r => r.top + r.height / 2)(document.querySelector('section.entries[data-date=\"{cls.days[n][-6]}\"]').getBoundingClientRect())", "name": "near centre"},
                {"js": STATE, "name": "end"}], prefs={"diary.style": "upland"})
        # Ctrl+G, a day far back, then reading on upwards to the first day and downwards to today
        run("read 200", 200, "plain", [
            {"js": "put(list.at(-1), true)"},
            *far_jump(d200[30], "<C-g>"),
            {"scroll": "top", "until": "shownDays()[0] === list[0]", "most": 150},
            {"wait": 800}, {"js": STATE, "name": "up"},
            {"scroll": "bottom", "until": "!document.querySelector('#days .seam')", "most": 300},
            {"wait": 800}, {"js": STATE, "name": "down"}, {"js": GAPS, "name": "gaps"}])
        # the same diary read straight up from today, for its gaps and labels
        run("straight 200", 200, "plain", [{"scroll": "top", "until": "shownDays()[0] === list[0]", "most": 300}, {"wait": 800},
                                           {"js": GAPS, "name": "gaps"}, {"js": STATE, "name": "state"}])
        run("straight birds 200", 200, "plain", [{"scroll": "top", "until": "shownDays()[0] === list[0]", "most": 300}, {"wait": 800},
                                                 {"js": BIRDS, "name": "birds"}], prefs={"diary.style": "upland"})
        run("up 1200", 1200, "plain", [
            {"js": "put(list.at(-1), true)"}, *far_jump(d1200[60], "<C-g>"),
            {"scroll": "top", "until": "shownDays()[0] === list[0]", "most": 150}, {"wait": 800}, {"js": STATE, "name": "up"},
            {"scroll": "bottom", "most": 40}, {"wait": 800}, {"js": STATE, "name": "down"}])
        run("down 1200", 1200, "plain", [
            {"js": "put(list.at(-1), true)"}, *far_jump(d1200[-150], "<C-g>"),
            {"scroll": "bottom", "until": "!document.querySelector('#days .seam')", "most": 300}, {"wait": 800}, {"js": STATE, "name": "down"}])
        # dates typed in their several ways, and what is written before and during a jump
        gap = next((date.fromisoformat(a) + timedelta(days=2)).isoformat() for a, b in zip(d1200[400:], d1200[401:])
                   if date.fromisoformat(b) - date.fromisoformat(a) > timedelta(days=5))
        d = date.fromisoformat(d1200[500])
        forms = [f"{d.isoformat()}", f"{d.day}/{d.month}/{d.year}", f"{d.day} {MON[d.month - 1].lower()} {d.year}", f"{d.day} {MON[d.month - 1][:3]} {d.year % 100:02d}", typed(gap)]
        typing = [{"js": "put(list.at(-1), true)"}, {"keys": "<C-g>"}, {"until": DT}]
        for k, f in enumerate(forms):
            typing += [{"keys": f}, {"js": "document.querySelector('.dt-s').getAttribute('aria-valuetext')", "name": f"form {k}"}, {"keys": "<Esc>"}]
        typing += [{"js": DT, "name": "open after esc"}, {"keys": "12x<BS><BS><BS>"}, {"js": "document.querySelector('.dt-h b').textContent", "name": "erased"},
                   {"keys": "<Esc>"}, {"js": f"[{DT}, onDay()]", "name": "closed"},
                   {"keys": "Before the jump."}, {"keys": "<C-g>"}, {"until": DT}, {"keys": typed(d1200[100])},
                   # (the day comes in the middle of a word: he went back to writing, so the move is given up)
                   {"hold": r"/api/days\?"}, {"keys": "<CR>"}, {"keys": " During it. Aft"},
                   {"js": f"[onDay(), textOf('{TODAY}')]", "name": "during"}, {"release": True, "name": "held"},
                   {"until": f"!!document.querySelector('section.entries[data-date=\"{d1200[100]}\"]')", "ms": 5000, "name": "landed"},
                   {"wait": 300}, {"keys": "er."}, {"wait": 2000},
                   {"js": f"[textOf('{TODAY}'), textOf('{d1200[100]}'), onDay()]", "name": "texts"},
                   # opened by the pointer resting on a date beside the page: writing goes on and closes it
                   {"js": "put(list.at(-1), true)"},
                   {"mouse": "(b => (r => [r.left + r.width / 2, r.top + r.height / 2])(b.getBoundingClientRect()))(document.querySelector('.rail .date.on') || document.querySelector('.rail .date'))", "after": 900},
                   {"js": f"[{DT}, document.activeElement.closest('section.entries')?.dataset.date]", "name": "pointer"},
                   {"keys": "xyz"}, {"js": f"[{DT}, textOf('{TODAY}')]", "name": "pointer typed"}, {"wait": 1500}]
        cls.gap, cls.forms_day = gap, d.isoformat()
        run("typing 1200", 1200, "plain", typing)
        # vim: a day far back whose answer comes late, while he has gone back to writing: A, "a", the day, "dd"
        late = d200[60]
        run("vim late", 200, "vim", [{"js": "put(list.at(-1), true)"}, {"keys": "<Esc>A Words.<Esc>"}, {"js": f"textOf('{TODAY}')", "name": "before"},
                                     {"keys": "gt"}, {"until": DT}, {"keys": typed(late)}, {"hold": r"/api/days\?"}, {"keys": "<CR>", "after": 200},
                                     {"keys": "A a", "after": 200}, {"release": True},
                                     {"until": f"!!document.querySelector('section.entries[data-date=\"{late}\"]')", "ms": 5000, "name": "landed"},
                                     {"wait": 300}, {"keys": "dd<Esc>"}, {"wait": 1500},
                                     {"js": f"[textOf('{TODAY}'), textOf('{late}'), onDay()]", "name": "after"}])
        # Escape while the first list of days is on its way, then writing
        run("escape while loading", 200, "plain", [{"js": "put(list.at(-1), true)"}, {"js": f"textOf('{TODAY}')", "name": "before"},
                                                   {"hold": r"/api/dates$"}, {"keys": "<C-g>", "after": 200}, {"keys": "<Esc>"}, {"keys": "abc", "after": 200},
                                                   {"js": f"[{DT}, textOf('{TODAY}')]", "name": "during"}, {"release": True, "name": "held"}, {"wait": 600},
                                                   {"js": f"[{DT}, textOf('{TODAY}'), onDay()]", "name": "after"}])
        # Enter while the first list of days is on its way, then writing at once: the keys after Enter go to the page where
        # he is, and the opening is given up (plain: Ctrl+G g Enter abc; vim: Ctrl+G g Enter iabc)
        for keys, write in (("plain", "abc"), ("vim", "iabc<Esc>")):
            run(f"enter while loading {keys}", 200, keys, [
                {"js": "put(list.at(-1), true)"}, {"keys": "<Esc>"} if keys == "vim" else {"wait": 100}, {"js": f"textOf('{TODAY}')", "name": "before"},
                {"hold": r"/api/dates$"}, {"keys": "<C-g>", "after": 200}, {"keys": "g<CR>"}, {"keys": write, "after": 200},
                {"js": f"[{DT}, textOf('{TODAY}'), onDay()]", "name": "during"}, {"release": True, "name": "held"}, {"wait": 800},
                {"js": f"[{DT}, textOf('{TODAY}'), onDay()]", "name": "after"}])
        # "14" typed on 29 December: 14 December, though "1" alone went to 30 November
        d4 = cls.days[4]
        run("a day of the month", 4, "plain", [{"js": "put(list.at(-1), true)"}, {"keys": "<C-g>"}, {"until": DT}, {"keys": typed(d4[3]) + "<CR>"},
                                              {"until": f"onDay() === '{d4[3]}'", "ms": 5000}, {"wait": 1200},
                                              {"keys": "<C-g>"}, {"until": DT, "name": "opened"},
                                              {"keys": "1"}, {"js": "document.querySelector('.dt-s').getAttribute('aria-valuetext')", "name": "1"},
                                              {"keys": "4"}, {"js": "document.querySelector('.dt-s').getAttribute('aria-valuetext')", "name": "14"},
                                              {"keys": "<Esc><Esc>"}])
        # Ctrl+G in Emacs stays Emacs' own; vim's Ctrl+G opens it as gt does
        run("emacs", 200, "emacs", [{"js": "put(list.at(-1), true)"}, {"keys": "<C-g>", "after": 500}, {"js": DT, "name": "ctrl-g"}])
        run("vim ctrl-g", 200, "vim", [{"js": "put(list.at(-1), true)"}, {"keys": "<Esc><C-g>"}, {"until": DT, "name": "opened"},
                                       {"keys": "<C-g>", "after": 300}, {"js": f"[{DT}, onDay()]", "name": "closed"}])
        # it goes when Settings opens and when the window changes size, and Ctrl+G is not heard while Settings is open
        run("closing", 200, "plain", [{"js": "put(list.at(-1), true)"}, {"keys": "<C-g>"}, {"until": DT},
                                      {"keys": "<C-,>", "after": 500}, {"js": f"[{DT}, document.querySelector('#settings').open]", "name": "settings"},
                                      {"keys": "<C-g>", "after": 400}, {"js": DT, "name": "over settings"},
                                      {"keys": "<C-,>", "after": 800}, {"js": "put(list.at(-1), true)"}, {"keys": "<C-g>"}, {"until": DT, "name": "again"},
                                      {"js": "dispatchEvent(new Event('resize')), 1"}, {"wait": 200}, {"js": f"[{DT}, onDay()]", "name": "resized"}])
        # the wheel turned over the dates beside the page moves them a day, as before, and the timeline does not open under it
        rail = "(b => (r => [r.left + r.width / 2, r.top + r.height / 2])(b.getBoundingClientRect()))(document.querySelector('.rail .date.on') || document.querySelector('.rail .date'))"
        run("rail wheel", 200, "plain", [{"js": "put(list.at(-1), true)"}, {"wait": 600}, {"js": "window.y0 = scrollY"},
                                         {"mouse": rail, "after": 150}, {"wheel": rail, "dy": -100, "after": 1200},
                                         {"js": f"[{DT}, scrollY < y0 - 50]", "name": "after"}])
        # a young diary: a line a day
        run("young", 9, "plain", [{"js": "put(list.at(-1), true)"}, *far_jump(d9[1], "<C-g>")[:2],
                                  {"js": "[document.querySelector('.dt').classList.contains('days'), document.querySelectorAll('.dt-day').length, document.querySelectorAll('.dt-day:not(.no)').length]", "name": "spine"},
                                  {"js": "window.mark = asked.length"}, {"keys": "<Up>" * 8 + "<CR>"},
                                  {"until": f"onDay() === '{d9[1]}'", "ms": 4000, "name": "landed"},
                                  {"js": "asked.slice(mark).filter((u) => u.startsWith('/api/days'))", "name": "fetched"}])
        run("not young", 200, "plain", [{"js": "put(list.at(-1), true)"}, {"keys": "<C-g>"}, {"until": DT},
                                        {"js": "[document.querySelector('.dt').classList.contains('days'), document.querySelectorAll('.dt-day').length]", "name": "spine"}])
        # "Days" in the bar: a click opens it, a click shuts it, and the page has the keys again; with Emacs keys too
        for keys in ("plain", "vim", "emacs"):
            run(f"word {keys}", 200, keys, [
                {"js": "put(list.at(-1), true)"}, {"click": WORD}, {"until": DT, "name": "opened"},
                {"js": "document.querySelector('.dt-word').getAttribute('aria-expanded')", "name": "said open"},
                {"click": WORD, "after": 400}, {"js": f"[{DT}, document.querySelector('.dt-word').getAttribute('aria-expanded'), !!document.activeElement.closest('.cm-editor'), onDay()]", "name": "shut"}])
        # a second click while the first list of days is on its way takes the opening back, and what is typed after it is written
        run("word twice", 200, "plain", [{"js": "put(list.at(-1), true)"}, {"js": f"textOf('{TODAY}')", "name": "before"}, {"hold": r"/api/dates$"},
                                         {"click": WORD, "after": 150}, {"click": WORD, "after": 150}, {"keys": "abc", "after": 200},
                                         {"release": True, "name": "held"}, {"wait": 600}, {"js": f"[{DT}, textOf('{TODAY}')]", "name": "after"}])
        # a click goes to the day under it, whatever the keys chose meanwhile; and the pointer resting on "Days" or at the
        # month's very edge does not shut it
        cell = "(b => (r => [r.left + r.width / 2, r.top + r.height / 2])(b.getBoundingClientRect()))(window.cell ||= [...document.querySelectorAll('.dt-d:not(.no):not(.out)')][0])"
        run("click under", 200, "plain", [{"js": "put(list.at(-1), true)"}, {"click": WORD}, {"until": DT}, {"wait": 300}, {"keys": "K", "after": 300}, {"mouse": cell, "after": 100},
                                          {"js": "document.querySelector('.dt-s').getAttribute('aria-valuetext').split('. ')[0]", "name": "under"}, {"keys": "<Right>", "after": 100},
                                          {"js": "document.querySelector('.dt-s').getAttribute('aria-valuetext').split('. ')[0]", "name": "moved on"},
                                          {"mouse": "(r => [r.left + 2, r.top + 60])(document.querySelector('.dt-leaf').getBoundingClientRect())", "after": 600}, {"js": DT, "name": "at the edge"},
                                          {"mouse": WORD, "after": 600}, {"js": DT, "name": "on Days"},
                                          {"mouse": cell, "after": 60}, {"keys": "<Right>", "after": 60}, {"click": cell}, {"until": "onDay() !== list.at(-1)", "ms": 5000}, {"js": "onDay()", "name": "went"}])
        # the words on the thread are their months, on their upper half too; Tab leaves it
        run("thread words", 200, "plain", [{"js": "put(list.at(-1), true)"}, {"click": WORD}, {"until": DT}, {"wait": 300},
                                           {"js": "window.words = [...document.querySelectorAll('.dt-y:not(.dt-now)')].map((e) => e.dataset.of)", "name": "months"},
                                           {"mouse": "(r => [r.left + 8, r.top + 4])(document.querySelectorAll('.dt-y')[1].getBoundingClientRect())", "after": 400},
                                           {"js": "[document.querySelector('.dt-y.on').dataset.of, list.find((d) => d >= words[1])]", "name": "chose"},
                                           {"js": "String(1 + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].indexOf(document.querySelector('.dt-h b').textContent))", "name": "month"},
                                           {"keys": "<Tab>", "after": 200}, {"js": DT, "name": "after tab"}])
        # where it stands and its letters: an old diary's month beside the page, over it where there is no margin, a young
        # diary's words always over it; the longest date fits, all of it in the writer's own letters
        for style in ("modern", "terminal", "almanac", "upland", "loom"):
            for n, w in ((1200, 1300), (1200, 900), (200, 1300), (200, 420), (9, 1300)):
                run(f"look {style} {n} {w}", n, "plain", [
                    {"js": "put(list.at(-1), true)"}, {"click": WORD}, {"until": DT}, {"wait": 400}, {"js": FACTS, "name": "facts"},
                    {"js": "document.querySelector('.dt-c b').textContent = 'Wednesday, 30 September'"}, {"js": FACTS, "name": "longest"}],
                    width=w, prefs={"diary.style": style, "diary.text": json.dumps({"font": "xenon"})})
        # what is chosen by the date (Settings → Look) stands beside the chosen day too, and its first words under it.
        # (The last run on this diary: the choice stays in its settings.)
        line = "[!!document.querySelector('.dt-c i svg.bd-fm'), document.querySelector('.dt-c p span').textContent, document.querySelectorAll('.dt-c p span').length]"
        run("sign", 9, "plain", [{"js": "put(list.at(-1), true)"}, {"keys": "<C-g>"}, {"until": DT}, {"keys": "<Up>", "after": 300}, {"js": line, "name": "line"}],
            prefs={"diary.bydate": json.dumps({"modern": "moon"})})
        return runs

    # ---- helpers
    def whole(self, n):
        return self.days[n] + [TODAY]

    def check_order(self, n, state):
        """No day doubled or missing: each day on the page is followed by the next written one, unless a seam is between."""
        shown, seams = state
        every = self.whole(n)
        self.assertEqual(len(shown), len(set(shown)))
        self.assertEqual(shown, sorted(shown))
        for a, b in zip(shown, shown[1:]):
            if [a, b] not in seams:
                self.assertEqual(every.index(b), every.index(a) + 1, (a, b))
        for a, b in seams:
            self.assertGreater(every.index(b), every.index(a) + 1, (a, b))

    def test_days_in_the_bar_opens_and_shuts_it(self):
        for keys in ("plain", "vim", "emacs"):
            with self.subTest(keys):
                got = self.got[f"word {keys}"]
                self.assertTrue(got["opened"])
                self.assertEqual(got["said open"], "true")
                self.assertEqual(got["shut"], [False, "false", True, TODAY])

    def test_a_second_click_while_the_dates_load(self):
        got = self.got["word twice"]
        self.assertEqual(got["held"], 1)
        self.assertEqual(got["after"], [False, got["before"] + "abc"])

    def test_a_click_goes_to_the_day_under_it(self):
        got = self.got["click under"]
        self.assertNotEqual(got["under"], got["moved on"])
        self.assertTrue(got["at the edge"])
        self.assertTrue(got["on Days"])
        self.assertEqual(said(got["went"]), got["under"])

    def test_the_words_on_the_thread_are_their_months(self):
        got = self.got["thread words"]
        self.assertEqual(got["chose"][0], got["months"][1])
        self.assertIn(got["chose"][1][5:7].lstrip("0") + "|", got["month"] + "|")
        self.assertFalse(got["after tab"])

    def test_where_it_stands_and_its_letters(self):
        for style in ("modern", "terminal", "almanac", "upland", "loom"):
            for n, w in ((1200, 1300), (1200, 900), (200, 1300), (200, 420), (9, 1300)):
                with self.subTest(style=style, days=n, width=w):
                    f, long = self.got[f"look {style} {n} {w}"]["facts"], self.got[f"look {style} {n} {w}"]["longest"]
                    self.assertEqual(f["fonts"], [f["text"]])
                    self.assertIn("Monaspace Xenon", f["text"])
                    self.assertGreaterEqual(f["small"], 14)
                    self.assertTrue(f["edge"], "its words go past the window's edge")
                    self.assertTrue(long["fits"], "the longest date is cut")
                    self.assertEqual(f["beside"], n > 9 and w == 1300)
                    self.assertEqual(f["over"], not f["beside"])

    def test_nothing_waited_for_ran_out(self):
        for name, got in self.got.items():
            self.assertEqual(got["missed"], [], name)

    # ---- the far jump
    def test_a_day_years_back_by_key_and_typed_date(self):
        for name, n, far in (("vim 200", 200, self.days[200][30]), ("vim 1200", 1200, self.days[1200][60]),
                             ("read 200", 200, self.days[200][30]), ("up 1200", 1200, self.days[1200][60])):
            with self.subTest(name):
                got = self.got[name]
                self.assertTrue(got["opened"])
                self.assertEqual(got["chosen"].split(". ")[0], said(far))
                self.assertTrue(got["landed"])
                self.assertFalse(got["still open"])
                # one request for the days around it; any more are the page reading on around it (10 days each)
                self.assertEqual(sum("around=" in u for u in got["fetched"]), 1, got["fetched"])
                self.assertLessEqual(len(got["fetched"]), 3, got["fetched"])
                self.assertLessEqual(got["loaded"], 40)
        self.assertLess(date.fromisoformat(TODAY) - date.fromisoformat(self.days[1200][60]), timedelta(days=365 * 12))
        self.assertGreater(date.fromisoformat(TODAY) - date.fromisoformat(self.days[1200][60]), timedelta(days=365 * 6))

    def test_it_lands_where_a_jump_nearby_lands(self):
        for n in (200, 1200):
            got = self.got[f"vim {n}"]
            self.assertAlmostEqual(got["centre"], got["near centre"], delta=2)

    def test_vims_ways_between_days_cross_the_seam(self):
        for n in (200, 1200):
            got = self.got[f"vim {n}"]
            for key in ("]d", "[d", "}", "{", "j", "k"):
                with self.subTest(n=n, key=key):
                    seam = got[f"{key} seam"]
                    self.assertTrue(seam)
                    on, seams, now = got[f"{key} at key"]
                    # as the key went down the days past the seam were not there yet, and the cursor waited for them
                    self.assertEqual(on, seam["after"] if key in ("]d", "}", "j") else seam["before"])
                    self.assertGreaterEqual(seams, 1)
                    self.assertEqual(now, on)
                    self.assertGreaterEqual(got[f"{key} held"], 1)
                    self.assertTrue(got[f"{key} landed"])
                    self.check_order(n, got[f"{key} state"])
            self.check_order(n, got["end"])

    def test_reading_on_from_far_back_meets_every_day_once(self):
        got = self.got["read 200"]
        self.check_order(200, got["up"])
        self.assertEqual(got["up"][0][0], self.days[200][0])
        self.assertEqual(got["down"], [self.whole(200), []])
        got = self.got["up 1200"]
        self.assertEqual(got["up"][0][0], self.days[1200][0])
        self.check_order(1200, got["up"])
        self.check_order(1200, got["down"])
        self.assertGreater(len(got["down"][0]), len(got["up"][0]))
        got = self.got["down 1200"]
        self.assertEqual(got["down"][1], [])
        shown = got["down"][0]
        self.assertEqual(shown, self.whole(1200)[self.whole(1200).index(shown[0]):])

    def test_gaps_and_labels_are_the_same_as_read_straight(self):
        straight = {(a, b): t for a, b, t in self.got["straight 200"]["gaps"]}
        self.assertEqual(self.got["straight 200"]["state"], [self.whole(200), []])
        self.assertTrue(any("A day off" in t for t in straight.values()))
        self.assertEqual({(a, b): t for a, b, t in self.got["read 200"]["gaps"]}, straight)
        # and right after the jump, at the edges of the stretch it made
        after = self.got["vim 200"]["after"][1]
        self.assertTrue(after)
        for a, b, t in after:
            self.assertEqual(straight.get((a, b)), t, (a, b))

    def test_uplands_birds_are_right_at_the_edges_of_a_stretch(self):
        straight = self.got["straight birds 200"]["birds"]
        self.assertEqual(len(straight), 201)
        for when in ("before", "after"):
            birds = self.got["vim 200"][when][0]
            self.assertTrue(birds)
            for d, n in birds.items():
                self.assertEqual(n, straight[d], (when, d))

    # ---- typing
    def test_typed_dates(self):
        got = self.got["typing 1200"]
        for k in range(4):
            self.assertEqual(got[f"form {k}"].split(". ")[0], said(self.forms_day), k)
        # a day nothing was written on: the written day nearest to it
        g = date.fromisoformat(self.gap)
        days = self.days[1200]
        near = min(days, key=lambda d: (abs((date.fromisoformat(d) - g).days), d > self.gap))
        self.assertEqual(got["form 4"].split(". ")[0], said(near))
        self.assertTrue(got["open after esc"])
        self.assertIn(got["erased"], MON)                 # typed away: the month is shown again
        self.assertEqual(got["closed"], [False, TODAY])

    def test_nothing_typed_is_lost_in_a_jump(self):
        got = self.got["typing 1200"]
        far = self.days[1200][100]
        on, text = got["during"]
        self.assertEqual(on, TODAY)                     # the cursor stays in its card until the day is there
        self.assertEqual(text, "Before the jump. During it. Aft")
        self.assertEqual(got["held"], 1)
        self.assertTrue(got["landed"])
        # he wrote on meanwhile: the day came onto the page, but the cursor stayed, and the rest of the word with it
        today, there, on = got["texts"]
        self.assertEqual(today, "Before the jump. During it. After.")
        self.assertEqual(on, TODAY)
        self.assertTrue(there.startswith("On "), there)
        saved = (self.diary[1200] / TODAY[:4] / f"{TODAY}.md").read_text(encoding="utf-8")
        self.assertIn("Before the jump. During it. After.", saved)
        self.assertEqual((self.diary[1200] / far[:4] / f"{far}.md").read_text(encoding="utf-8"), TEXT.format(d=far))

    def test_a_late_day_takes_no_vim_keys(self):
        """vim: gt to a day not loaded, its answer late; he presses A and types "a", the day comes, then "dd": the word ends
        "add" where he was, and the day far back keeps its first line."""
        got, far = self.got["vim late"], self.days[200][60]
        self.assertTrue(got["landed"])
        before = got["before"]
        today, there, on = got["after"]
        self.assertEqual(on, TODAY)
        self.assertEqual(today, before + " add")
        self.assertTrue(there.startswith("On "), there)
        self.assertEqual((self.diary[200] / far[:4] / f"{far}.md").read_text(encoding="utf-8"), TEXT.format(d=far))

    def test_escape_while_the_dates_load_lets_writing_go_on(self):
        """The first opening waits for the list of days; Escape meanwhile gives it up at once, and what is typed after it
        goes into the day (it was swallowed)."""
        got = self.got["escape while loading"]
        before = got["before"]
        self.assertEqual(got["during"], [False, before + "abc"])
        self.assertEqual(got["held"], 1)
        self.assertEqual(got["after"], [False, before + "abc", TODAY])

    def test_enter_while_the_dates_load_lets_writing_go_on(self):
        """The first opening waits for the list of days; Enter meanwhile ends the waiting at once: what is typed after it goes
        into the day he is on, every letter in order, and the opening is given up when the list comes (nothing jumps)."""
        for keys in ("plain", "vim"):
            got = self.got[f"enter while loading {keys}"]
            with self.subTest(keys):
                before = got["before"]
                for when in ("during", "after"):
                    shown, text, on = got[when]
                    self.assertFalse(shown, when)
                    self.assertEqual(on, TODAY, when)
                    self.assertTrue(any(text == before[:k] + "abc" + before[k:] for k in range(len(before) + 1)), (when, before, text))
                self.assertEqual(got["held"], 1)

    def test_a_day_of_the_month_is_read_in_the_month_it_was_begun_in(self):
        got, d4 = self.got["a day of the month"], self.days[4]
        self.assertTrue(got["opened"])
        self.assertEqual(got["1"].split(". ")[0], said(d4[1]))         # "1": 1 December, nearest 30 November
        self.assertEqual(got["14"].split(". ")[0], said(d4[2]))        # "14": 14 December, not 14 November

    def test_opened_by_the_pointer_writing_goes_on(self):
        got = self.got["typing 1200"]
        self.assertEqual(got["pointer"], [True, TODAY])
        shown, text = got["pointer typed"]
        self.assertFalse(shown)
        self.assertTrue(text.endswith("xyz"), text)

    def test_keys_in_each_mode(self):
        self.assertFalse(self.got["emacs"]["ctrl-g"])
        self.assertTrue(self.got["vim ctrl-g"]["opened"])
        self.assertEqual(self.got["vim ctrl-g"]["closed"], [False, TODAY])

    def test_it_closes_for_settings_and_a_new_size(self):
        got = self.got["closing"]
        self.assertEqual(got["settings"], [False, True])
        self.assertFalse(got["over settings"])
        self.assertTrue(got["again"])
        self.assertEqual(got["resized"], [False, TODAY])

    def test_the_wheel_over_the_dates_is_theirs(self):
        self.assertEqual(self.got["rail wheel"]["after"], [False, True])

    def test_a_young_diary_has_a_line_a_day(self):
        got = self.got["young"]
        self.assertEqual(got["spine"], [True, 14, 10])     # 13 days back to today, 9 written and today
        self.assertTrue(got["landed"])
        self.assertEqual(got["fetched"], [])                # all of it was on the page already
        self.assertEqual(self.got["not young"]["spine"][0], False)

    def test_the_days_sign_stands_beside_the_chosen_day(self):
        """The sign chosen by the date (here Modern's moon) is drawn beside the chosen day, and the day's first words still
        stand under its date: the sign has a span of its own, which must not be taken for theirs."""
        moon, words, spans = self.got["sign"]["line"]
        self.assertTrue(moon)
        self.assertTrue(words.strip())
        self.assertEqual(spans, 1)


if __name__ == "__main__":
    unittest.main()
