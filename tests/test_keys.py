"""Keys, focus and moving through the diary, in the page itself: a headless browser (tests/timeline.mjs, the timeline's
driver) works a throwaway copy of the app with a made-up diary of 200 days. Where the focus goes back to after Settings
over Lists, the older days loading while the cursor waits for them, vim's day commands in Lists, the mode's word at the
foot beside "Lists" in every style and size, a tag page's dates, Ctrl+D across days not loaded yet and out of a table,
Emacs' Ctrl+H, and "- " typed into a point already begun. Then (review 2) a day's undo while its save is slow, a refused
save as the window is left, a space after a mark written before, ]D in a table in Lists, a new day at midnight that has
words already, a tag page's far day while it loads, k again and again while older days load, Emacs' Ctrl+H in a cell.
Skipped where node, its packages or a browser are missing (as test_writing.py); CANDLEWICK_TEST_PORT names the server's
port (a free one otherwise).
python3 -B -m unittest discover -s tests -p test_keys.py"""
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
from datetime import date, timedelta
from pathlib import Path

from test_dates import diary_days
from test_writing import ESBUILD, ROOT, browser

TODAY = date.today().isoformat()
TEXT = "@ 21:40\nOn {d} the river was high.\n\nA second paragraph, long enough to take a few lines on the page, so that the cards have some height as real days do.\n"
TABLE = "Before the table.\n\n| Fruit | Count |\n| --- | --- |\n| pears | 2 |\n| plums | 3 |\n\nAfter the table.\n"
KEPT = "# Books\n- Dune\n- Emma\n- Ulysses\n- Walden\n"      # (a word for each run that writes in Lists)
STYLES = ("terminal", "modern", "almanac", "upland", "loom")
WIDTHS = (420, 760, 980, 1300)
DT = "document.documentElement.hasAttribute('data-dt')"
KV = "viewOf(document.querySelector('.kp-sheet'))"
OPEN = "!!document.querySelector('.kp-sheet.on') && !!document.activeElement?.closest?.('.kp-sheet')"
WHERE = "(document.activeElement?.closest?.('.kp-sheet') ? 'lists' : onDay() || 'none')"
DISK = "fetch('/api/kept').then((r) => r.json()).then((r) => r.text)"
# the mode's word at the foot and "Lists" beside it: [the mode, where its letters end, where "Lists" starts and ends, whether
# "Lists" is seen, where the right side of the bar starts]
FOOT = ("(() => { const m = document.querySelector('#mode'), w = document.querySelector('#bar .kp-word'), r = document.createRange(); "
        "r.selectNodeContents(m); const t = m.textContent ? r.getBoundingClientRect().right : m.getBoundingClientRect().left, b = w.getBoundingClientRect(); "
        "return [m.textContent, t, b.left, b.right, b.width > 0 && getComputedStyle(w).visibility !== 'hidden' && getComputedStyle(w).display !== 'none', "
        "document.querySelector('#bar .right').getBoundingClientRect().left]; })()")
MODES = [("normal", "<Esc>"), ("insert", "i"), ("visual", "<Esc>v"), ("visual line", "<Esc>V"), ("visual block", "<Esc><C-v>"), ("replace", "<Esc>R")]


def day_view(d):
    return f"viewOf(document.querySelector('section.entries[data-date=\"{d}\"] .day'))"


def disk(d):
    """A day's file as the server has it now (null when there is none)."""
    after = (date.fromisoformat(d) + timedelta(days=1)).isoformat()
    return f"fetch('/api/days?around={d}&before={after}&limit=1').then((r) => r.json()).then((r) => (r.days.find((x) => x.date === '{d}') || {{}}).text ?? null)"


def add_line(view, line):
    """A line put at the end of an editor's text as if it had been there (no key typed), the cursor at its end."""
    return (f"(v => {{ const n = v.state.doc.length; v.focus(); v.dispatch({{ changes: {{ from: n, insert: {json.dumps(chr(10) + line)} }}, "
            f"selection: {{ anchor: n + {len(line) + 1} }} }}); return 1; }})({view})")


# the page's saves of days (not /api/days): {hold: DAY_PUT} keeps them waiting
DAY_PUT = r"/api/day/\d"
# the window closed: what it sends as it goes is sent, and nothing it would send after (its saves never arrive)
CLOSED = "(dispatchEvent(new Event('pagehide')), window.__f0 ||= window.fetch, window.fetch = (u, o) => (o && o.method === 'PUT' ? new Promise(() => {}) : __f0(u, o)), 1)"
# the next save of a day is refused (500), the ones after it go
REFUSE = ("(window.__f0 ||= window.fetch, window.refuse = 1, window.fetch = (u, o) => (o && o.method === 'PUT' && String(u).startsWith('/api/day/') && window.refuse-- > 0 "
          "? Promise.resolve(new Response('no', { status: 500 })) : __f0(u, o)), 1)")
# the page's clock a day on, and the page told it is seen again
MIDNIGHT = ("(() => { const R = window.__R = Date; window.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + 864e5); } "
            "static now() { return R.now() + 864e5; } }; document.dispatchEvent(new Event('visibilitychange')); return 1; })()")
# window listeners for touchstart (one for each watch that waits for days) as they are added and taken off
LISTENERS = ("(() => { const on = new Set(), a = window.addEventListener, r = window.removeEventListener; window.watches = () => on.size; "
             "window.addEventListener = function (t, f, ...x) { if (t === 'touchstart') on.add(f); return a.call(this, t, f, ...x); }; "
             "window.removeEventListener = function (t, f, ...x) { if (t === 'touchstart') on.delete(f); return r.call(this, t, f, ...x); }; return 1; })()")
SHOPPING = "\n# Shopping\n\n| Fruit | Count |\n| --- | --- |\n| pears | 2 |\n"
TOMORROW = (date.today() + timedelta(days=1)).isoformat()


@unittest.skipUnless(shutil.which("node") and ESBUILD.exists() and browser(), "needs node, npm's packages and a browser")
class Keys(unittest.TestCase):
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
        cls.days = diary_days(200, seed=3)
        cls.diary = diary = tmp / "diary"
        for k, d in enumerate(cls.days):
            p = diary / d[:4] / f"{d}.md"
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(TABLE if d == cls.days[-1] else TEXT.format(d=d) + ("We took a #walk.\n" if k % 40 == 0 else ""), encoding="utf-8")
        (diary / TODAY[:4]).mkdir(parents=True, exist_ok=True)
        (diary / TODAY[:4] / f"{TODAY}.md").write_text("Today a #walk too.\n", encoding="utf-8")
        (diary / "kept.md").write_text(KEPT, encoding="utf-8")
        port = int(os.environ.get("CANDLEWICK_TEST_PORT", 0)) or cls.free()
        env = {**os.environ, "DIARY_DIR": str(diary), "CANDLEWICK_HOME": str(tmp / "home"), "PORT": str(port), "HOST": "127.0.0.1",
               "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
        server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.addClassCleanup(lambda: (server.kill(), server.wait()))
        cls.address = f"http://127.0.0.1:{port}"
        for _ in range(100):
            try:
                urllib.request.urlopen(cls.address + "/", timeout=2).close()
                break
            except OSError:
                time.sleep(.1)
        if server.poll() is not None:
            raise AssertionError(f"the test server could not start on port {port}")
        runs = cls.plan()
        done = subprocess.run(["node", str(ROOT / "tests/timeline.mjs"), browser()], input=json.dumps([r for _, r in runs]),
                              capture_output=True, text=True, encoding="utf-8", timeout=600)
        if done.returncode:
            raise AssertionError(done.stderr)
        cls.got = dict(zip([name for name, _ in runs], json.loads(done.stdout)))

    @staticmethod
    def free():
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]

    @classmethod
    def plan(cls):
        start = [{"js": "fetch('/api/dates').then((r) => r.json()).then((r) => (window.list = [...r.dates.filter((d) => d < r.today), r.today], list.length))"}]
        runs = []

        def run(name, keys, steps, **more):
            runs.append((name, {"address": cls.address, "keys": keys, "steps": start + steps, **more}))

        def at(word, k=2, end=False):
            """The cursor in Lists k letters into a word, or at the end of its line; gives where it is."""
            pos = f"(s => s.indexOf('\\n', s.indexOf('{word}')))(v.state.doc.toString())" if end else f"v.state.doc.toString().indexOf('{word}') + {k}"
            return f"(v => (v.focus(), v.dispatch({{ selection: {{ anchor: {pos} }} }}), v.state.selection.main.head))({KV})"
        dune = at("Dune")
        # Settings opened and closed while writing in Lists: the cursor comes back to Lists, where it was
        run("settings over lists", "plain", [
            {"js": "put(list.at(-1), true)"}, {"keys": "<C-k>"}, {"until": OPEN, "name": "opened"}, {"js": dune, "name": "at"},
            {"keys": "<C-,>", "after": 600}, {"js": "document.querySelector('#settings').open", "name": "settings"},
            {"keys": "<Esc>", "after": 900},
            {"js": f"[{WHERE}, {KV}.state.selection.main.head, !!document.querySelector('.kp-sheet.on')]", "name": "back"},
            {"keys": "zz", "after": 300}, {"js": f"[{KV}.state.doc.toString(), textOf('{TODAY}')]", "name": "typed"}])
        # k on the first line of the first loaded day while the page is already loading older days by itself: the cursor
        # waits for them (the page must not freeze), then goes to the day before
        run("older while loading", "vim", [
            {"hold": r"/api/days\?before="}, {"js": "scrollTo(0, 0), 1"},
            {"until": "asked.some((u) => u.includes('before='))", "ms": 3000, "name": "loading"},
            {"js": "window.first = shownDays()[0]; put(first, false)"}, {"keys": "<Esc>k", "after": 300},
            {"js": "[onDay(), first]", "name": "waiting"}, {"release": True, "name": "held"},
            {"until": "onDay() === list[list.indexOf(first) - 1]", "ms": 5000, "name": "moved"}])
        # vim's day commands in Lists: :w saves at once, ]d [d ]D and g? leave the cursor in Lists
        run("vim in lists", "vim", [
            # (Lists opens in normal mode here; Escape there would close it)
            {"js": "put(list.at(-1), true)"}, {"keys": "<Esc><C-k>"}, {"until": OPEN, "name": "opened"},
            {"js": at("Emma")}, {"keys": "x", "after": 30}, {"js": f"[{KV}.state.doc.toString(), document.querySelector('#mode').textContent]", "name": "x"},
            {"keys": ":w<CR>", "after": 150}, {"js": DISK, "name": "saved"},
            *[s for k in ("]d", "[d", "]D", "g?") for s in ({"keys": k, "after": 500}, {"js": f"[{WHERE}, !!document.querySelector('.kp-sheet.on')]", "name": k})]])
        # the mode's word at the foot in each style and size: it ends before "Lists", which stays where it is
        for style in STYLES:
            for w in WIDTHS:
                steps = [{"js": "put(list.at(-1), true)"}]
                for mode, keys in MODES:
                    steps += [{"keys": keys, "after": 250}, {"js": FOOT, "name": mode}]
                run(f"foot {style} {w}", "vim", steps + [{"keys": "<Esc>"}], width=w, height=712, prefs={"diary.style": style})
        # a tag page's results show their dates
        run("tag page", "plain", [
            {"js": f"(v => (v.focus(), v.dispatch({{ selection: {{ anchor: v.state.doc.toString().indexOf('#walk') + 2 }} }}), 1))({day_view(TODAY)})"},
            {"keys": "<C-CR>"}, {"until": "!!document.querySelector('#tagpage .hit')", "name": "opened"}, {"wait": 400},
            {"js": "[...document.querySelectorAll('#tagpage .hit .dt')].map((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); "
                   "return [s.visibility, s.opacity, s.position, r.height > 0 && r.width > 0, e.querySelector('b').textContent]; })", "name": "dates"}])
        # Ctrl+D, Ctrl+U and ]D in a table leave it, as { and } do
        table = cls.days[-1]
        into = [{"js": f"(v => (v.focus(), v.dispatch({{ selection: {{ anchor: 0 }} }}), 1))({day_view(table)})"}, {"keys": "<Esc>jj", "after": 300},
                {"js": "!!document.activeElement?.closest?.('.c')"}]
        run("table pages", "vim", [
            *into[:2], {**into[2], "name": "in table d"}, {"keys": "<C-d>", "after": 500}, {"js": "[onDay(), !!document.activeElement?.closest?.('.c')]", "name": "ctrl-d"},
            *into[:2], {**into[2], "name": "in table u"}, {"keys": "<C-u>", "after": 500}, {"js": "[onDay(), !!document.activeElement?.closest?.('.c')]", "name": "ctrl-u"},
            *into[:2], {**into[2], "name": "in table D"}, {"keys": "]D", "after": 500}, {"js": "[onDay(), !!document.activeElement?.closest?.('.c')]", "name": "]D"}])
        # Ctrl+D from the last day above a seam: the days missing there come first, and the cursor goes to the next one
        far = cls.days[30]
        run("page over a seam", "vim", [
            {"js": "put(list.at(-1), true)"}, {"keys": "<Esc>gt"}, {"until": DT}, {"keys": f"{int(far[8:])} {['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'][int(far[5:7]) - 1]} {far[:4]}<CR>"},
            {"until": f"onDay() === '{far}'", "ms": 8000, "name": "landed"}, {"wait": 1200},
            {"hold": r"/api/days\?"}, {"js": "window.S = seamNow(); put(S.after, true); S", "name": "seam"},
            {"keys": "<Esc><C-d>", "after": 400}, {"js": "onDay()", "name": "at key"}, {"release": True, "name": "held"},
            {"until": "onDay() === list[list.indexOf(S.after) + 1]", "ms": 5000, "name": "next"}, {"js": "onDay()", "name": "on"}])
        # Emacs: Ctrl+H deletes backwards, in a day and in Lists
        run("emacs ctrl-h", "emacs", [
            {"js": "put(list.at(-1), true)"}, {"keys": " abc<C-h>", "after": 200}, {"js": f"textOf('{TODAY}')", "name": "day"},
            {"js": "document.querySelector('#bar .kp-word').click(), 1"}, {"until": "!!document.querySelector('.kp-sheet.on')"},
            {"js": at("Ulysses", end=True)}, {"keys": "abc<C-h>", "after": 200}, {"js": f"{KV}.state.doc.toString()", "name": "lists"}])
        # "- [ ] " typed into a point Enter has just begun is a task, in a day and in Lists
        run("mark typed", "plain", [
            {"js": "put(list.at(-1), true)"}, {"keys": "<CR>- one<CR>- [ ] kettle", "after": 200}, {"js": f"textOf('{TODAY}')", "name": "day"},
            {"keys": "<C-k>"}, {"until": OPEN},
            {"js": at("Walden", end=True)}, {"keys": "<CR>- [ ] kettle", "after": 200}, {"js": f"{KV}.state.doc.toString()", "name": "lists"}])
        # ---- review 2
        days = cls.days
        # A day's words undone while the save that held them is slow: the undo is saved when that save ends (vim: o, a
        # word, Esc, uu (o's new line is an undo of its own); plain: a word, Ctrl+Z)
        for keys, d, write, undo in (("vim", days[-2], "<Esc>oRegret<Esc>", "uu"), ("plain", days[-3], " Regret", "<C-z>")):
            run(f"undo while saving {keys}", keys, [
                {"js": disk(d), "name": "before"}, {"js": f"put('{d}', {'false' if keys == 'vim' else 'true'})"},
                {"keys": write, "after": 50}, {"hold": DAY_PUT}, {"wait": 1000},
                {"keys": undo, "after": 1200}, {"js": f"textOf('{d}')", "name": "page"},
                {"release": True, "name": "held"}, {"wait": 2500}, {"js": disk(d), "name": "after"}])
        # A day emptied (vim ggdG, plain Ctrl+A and Backspace), its save held, the emptying undone, the window closed at
        # once: what goes as it closes is the undo
        for keys, d, empty, undo in (("vim", days[-4], "<Esc>ggdG", "u"), ("plain", days[-5], "<C-a><BS>", "<C-z>")):
            run(f"undo and close {keys}", keys, [
                {"js": disk(d), "name": "before"}, {"js": f"put('{d}', true)"},
                {"keys": empty, "after": 50}, {"hold": DAY_PUT}, {"wait": 1000}, {"js": f"textOf('{d}')", "name": "emptied"},
                {"keys": undo, "after": 100}, {"js": CLOSED},
                {"release": True, "name": "held"}, {"wait": 2000}, {"js": disk(d), "name": "after"}])
        # The save sent as the window is left is refused once (a 500): it is tried again
        for keys, d, write in (("plain", days[-6], " Kept"), ("vim", days[-7], "<Esc>A Kept<Esc>")):
            run(f"refused on leaving {keys}", keys, [
                {"js": f"put('{d}', true)"}, {"js": REFUSE}, {"keys": write, "after": 100},
                {"js": "(dispatchEvent(new Event('blur')), 1)"}, {"wait": 4500}, {"js": disk(d), "name": "after"}])
        # A space after a mark written before (not one Enter has just begun) is only a space, in a day and in Lists; in a
        # point Enter has just begun "- " is the point's mark, "[ ] " in a task one task
        marks = ("- [x] -", "- [ ] -", "- -")
        # (in Lists vim's Escape in normal mode would close it: there the space is typed from normal mode, as it opens)
        for keys, space, there in (("plain", " ", " "), ("vim", "<Esc>A <Esc>", "A <Esc>")):
            steps = [{"js": "put(list.at(-1), true)"}]
            for m in marks:
                steps += [{"js": add_line(day_view(TODAY), m)}, {"keys": space, "after": 100}]
            steps += [{"js": f"textOf('{TODAY}')", "name": "day"}]
            if keys == "plain":
                steps += [{"js": add_line(day_view(TODAY), "1. one")}, {"keys": "<CR>- six<CR><CR>- [ ] one<CR>[ ] two", "after": 200},
                          {"js": f"textOf('{TODAY}')", "name": "fresh"}]
            steps += [{"keys": "<C-k>" if keys == "plain" else "<Esc><C-k>"}, {"until": OPEN}]
            for m in marks:
                steps += [{"js": add_line(KV, m)}, {"keys": there, "after": 100}]
            steps += [{"js": f"{KV}.state.doc.toString()", "name": "lists"}]
            run(f"marks written before {keys}", keys, steps)
        # vim ]D in a table in Lists over the page: the cursor stays in Lists, and the dd after it deletes there, not in today
        run("table in lists", "vim", [
            {"js": "put(list.at(-1), true)"}, {"js": f"textOf('{TODAY}')", "name": "today"}, {"keys": "<Esc><C-k>"}, {"until": OPEN, "name": "opened"},
            {"js": f"(v => {{ v.dispatch({{ changes: {{ from: v.state.doc.length, insert: {json.dumps(SHOPPING)} }} }}); v.focus(); "
                   f"v.dispatch({{ selection: {{ anchor: v.state.doc.toString().indexOf('# Shopping') }} }}); return 1; }})({KV})"},
            {"keys": "jj", "after": 300}, {"js": "[!!document.activeElement?.closest?.('.c'), !!document.activeElement?.closest?.('.kp-sheet')]", "name": "in table"},
            {"keys": "]D", "after": 500}, {"js": WHERE, "name": "]D"},
            {"keys": "dd", "after": 300}, {"js": f"[textOf('{TODAY}'), {WHERE}, !!document.querySelector('.kp-sheet.on')]", "name": "dd"}], width=980, height=712)
        # Midnight: the new day's file has words already (written in another window): its card has them, and nothing is
        # written over them; and he was writing in a day further back: the cursor stays there
        for keys, d in (("plain", days[-8]), ("vim", days[-9])):
            run(f"midnight {keys}", keys, [
                {"js": f"fetch('/api/day/{TOMORROW}', {{ method: 'PUT', body: 'Written elsewhere.\\n' }}).then((r) => r.ok)", "name": "written"},
                {"js": f"put('{d}', false)", "name": "on"}, {"js": MIDNIGHT},
                {"until": f"!!document.querySelector('section.entries[data-date=\"{TOMORROW}\"]')", "ms": 5000, "name": "new day"},
                {"wait": 300}, {"js": f"[onDay(), textOf('{TOMORROW}')]", "name": "after"}, {"wait": 1500}, {"js": disk(TOMORROW), "name": "disk"},
                {"js": f"(window.Date = __R, fetch('/api/day/{TOMORROW}', {{ method: 'PUT', body: '' }}).then((r) => r.ok))", "name": "cleaned"}])
        # A day far back opened from a tag page, its days slow to come: what he types meanwhile goes where he was, whole
        # (each run has a line of its own with the tag: the words typed in the one before are in its tag)
        for keys, write in (("plain", "xyz"), ("vim", "ixyz<Esc>")):
            run(f"tag page far {keys}", keys, [
                {"js": f"(v => {{ const n = v.state.doc.length, t = '\\nAgain a #walk here.'; v.focus(); "
                       f"v.dispatch({{ changes: {{ from: n, insert: t }}, selection: {{ anchor: n + t.indexOf('#walk') + 2 }} }}); return 1; }})({day_view(TODAY)})"},
                {"keys": "<Esc>"} if keys == "vim" else {"wait": 50}, {"js": f"textOf('{TODAY}')", "name": "before"},
                {"keys": "gx" if keys == "vim" else "<C-CR>"}, {"until": "!!document.querySelector('#tagpage .hit')", "name": "opened"}, {"wait": 300},
                {"keys": "G", "after": 100}, {"hold": r"/api/days\?around="}, {"keys": "<CR>", "after": 300},
                {"keys": write, "after": 200}, {"js": f"[{WHERE}, textOf('{TODAY}')]", "name": "during"},
                {"release": True, "name": "held"},
                {"until": f"!!document.querySelector('section.entries[data-date=\"{days[0]}\"]')", "ms": 5000, "name": "landed"},
                {"wait": 500}, {"js": f"[{WHERE}, textOf('{TODAY}')]", "name": "after"}])
        # k again and again on the first loaded day while older days are slow to come: one watch waits, not one a k
        run("k again and again", "vim", [
            {"js": LISTENERS}, {"hold": r"/api/days\?before="}, {"js": "scrollTo(0, 0), 1"},
            {"until": "asked.some((u) => u.includes('before='))", "ms": 3000, "name": "loading"},
            {"js": "window.first = shownDays()[0]; put(first, false); window.w0 = watches(); 1"}, {"keys": "<Esc>"},
            # (a key every 60 ms, as a hand presses them: pressed faster than the page's timers run, k's waits would only
            # begin after the last k)
            *[{"keys": "k", "after": 60}] * 20, {"wait": 300}, {"js": "[watches() - w0, onDay() === first]", "name": "waiting"},
            {"release": True, "name": "held"}, {"until": "onDay() === list[list.indexOf(first) - 1]", "ms": 5000, "name": "moved"},
            {"wait": 300}, {"js": "watches() - w0", "name": "after"}])
        # Emacs: Ctrl+H in a table's cell deletes backwards, as in the text
        run("emacs ctrl-h in a cell", "emacs", [
            {"js": f"(v => (v.focus(), v.dispatch({{ selection: {{ anchor: 0 }} }}), 1))({day_view(table)})"}, {"keys": "<Down><Down>", "after": 300},
            {"js": "!!document.activeElement?.closest?.('.c')", "name": "in cell"}, {"keys": "<C-e>abc<C-h>", "after": 400},
            {"js": "document.activeElement?.closest?.('.c')?.textContent", "name": "cell"}])
        # a day longer than 64 KiB in bytes (not in letters) when the window is left: it is saved at once all the same
        # (the last run: it leaves today long)
        run("long day left", "plain", [
            {"js": f"(v => (v.focus(), v.dispatch({{ changes: {{ from: v.state.doc.length, insert: '界'.repeat(25000) }}, userEvent: 'input' }}), "
                   f"dispatchEvent(new Event('blur')), 1))({day_view(TODAY)})"},
            {"wait": 1500},
            {"js": f"fetch('/api/days?around={TODAY}&limit=1').then((r) => r.json()).then((r) => r.days[0].text.length)", "name": "on disk"}])
        return runs

    def test_nothing_waited_for_ran_out(self):
        for name, got in self.got.items():
            self.assertEqual(got["missed"], [], name)

    def test_settings_gives_the_focus_back_to_lists(self):
        got = self.got["settings over lists"]
        self.assertTrue(got["opened"])
        self.assertTrue(got["settings"])
        self.assertEqual(got["back"], ["lists", got["at"], True])
        lists, today = got["typed"]
        self.assertIn("- Duzzne", lists)
        self.assertEqual(today, "Today a #walk too.\n")

    def test_k_waits_for_the_older_days_already_loading(self):
        got = self.got["older while loading"]
        self.assertTrue(got["loading"])
        on, first = got["waiting"]
        self.assertEqual(on, first)
        self.assertGreaterEqual(got["held"], 1)
        self.assertTrue(got["moved"])

    def test_vims_day_commands_in_lists(self):
        got = self.got["vim in lists"]
        self.assertTrue(got["opened"])
        self.assertIn("- Ema\n", got["x"][0], got["x"])
        self.assertIn("- Ema\n", got["saved"])         # :w saved at once, before the save after a pause would have
        for k in ("]d", "[d", "]D", "g?"):
            self.assertEqual(got[k], ["lists", True], k)

    def test_the_mode_ends_before_lists_and_lists_stays(self):
        for style in STYLES:
            for w in WIDTHS:
                got = self.got[f"foot {style} {w}"]
                with self.subTest(style=style, width=w):
                    lefts = []
                    for mode, _ in MODES:
                        said, end, left, right, seen, edge = got[mode]
                        self.assertEqual(said, mode.upper())
                        self.assertTrue(seen, mode)
                        self.assertLessEqual(end, left - 6, (mode, end, left))     # never touching
                        self.assertLessEqual(right, edge, mode)
                        lefts.append(left)
                    self.assertLess(max(lefts) - min(lefts), .5, lefts)          # "Lists" does not hop

    def test_a_tag_pages_dates_are_seen(self):
        got = self.got["tag page"]
        self.assertTrue(got["opened"])
        self.assertGreaterEqual(len(got["dates"]), 2)
        for vis, opacity, position, shown, said in got["dates"]:
            self.assertEqual((vis, opacity, position, shown), ("visible", "1", "static", True), said)
            self.assertTrue(said)

    def test_page_keys_leave_a_table(self):
        got, table = self.got["table pages"], self.days[-1]
        for k, want in (("d", "ctrl-d"), ("u", "ctrl-u"), ("D", "]D")):
            self.assertTrue(got[f"in table {k}"], k)
            on, still = got[want]
            self.assertFalse(still, want)
            self.assertEqual(on, TODAY if want != "ctrl-u" else self.days[-2], want)

    def test_a_page_down_over_a_seam_lands_on_the_next_day(self):
        got = self.got["page over a seam"]
        self.assertTrue(got["landed"])
        self.assertTrue(got["seam"])
        self.assertEqual(got["at key"], got["seam"]["after"])
        self.assertGreaterEqual(got["held"], 1)
        self.assertTrue(got["next"], got["on"])

    def test_emacs_ctrl_h_deletes_backwards(self):
        got = self.got["emacs ctrl-h"]
        self.assertEqual(got["day"], "Today a #walk too.\n ab")
        self.assertIn("- Ulyssesab\n", got["lists"])

    def test_a_mark_typed_into_a_new_point_is_that_point(self):
        got = self.got["mark typed"]
        self.assertRegex(got["day"], r"- one\n *- \[ \] kettle$")      # (indented as the line above it, if it was)
        self.assertIn("- Walden\n- [ ] kettle", got["lists"])
        self.assertNotIn("- - ", got["day"] + got["lists"])

    # ---- review 2
    def test_an_undo_while_a_slow_save_goes_is_saved(self):
        for keys in ("vim", "plain"):
            got = self.got[f"undo while saving {keys}"]
            with self.subTest(keys):
                self.assertIn("the river was high", got["before"])
                self.assertNotIn("Regret", got["page"])
                self.assertIn("high.\n\nA second", got["page"])     # (undone whole, its new line too)
                self.assertGreaterEqual(got["held"], 1)          # (the save of "Regret" was on its way)
                self.assertIsNotNone(got["after"])
                self.assertNotIn("Regret", got["after"])
                self.assertIn("the river was high", got["after"])

    def test_an_undo_sent_as_the_window_closes(self):
        for keys in ("vim", "plain"):
            got = self.got[f"undo and close {keys}"]
            with self.subTest(keys):
                self.assertIn("the river was high", got["before"])
                self.assertNotIn("the river was high", got["emptied"])
                self.assertGreaterEqual(got["held"], 1)
                self.assertIsNotNone(got["after"])
                self.assertIn("the river was high", got["after"])

    def test_a_save_refused_as_the_window_is_left_is_tried_again(self):
        for keys in ("plain", "vim"):
            with self.subTest(keys):
                self.assertIn("high", self.got[f"refused on leaving {keys}"]["after"] or "")
                self.assertIn(" Kept", self.got[f"refused on leaving {keys}"]["after"] or "")

    def test_a_space_after_a_mark_written_before_is_a_space(self):
        for keys in ("plain", "vim"):
            got = self.got[f"marks written before {keys}"]
            with self.subTest(keys):
                self.assertTrue(got["day"].endswith("\n- [x] - \n- [ ] - \n- - "), got["day"][-60:])
                self.assertTrue(got["lists"].endswith("\n- [x] - \n- [ ] - \n- - "), got["lists"][-60:])
        # a point Enter has just begun: "- " typed after a number is a point, "[ ] " typed into a new task one task
        fresh = self.got["marks written before plain"]["fresh"]
        self.assertTrue(fresh.endswith("\n1. one\n- six\n- [ ] one\n- [ ] two"), fresh[-60:])

    def test_vims_today_in_a_table_in_lists_stays_in_lists(self):
        got = self.got["table in lists"]
        self.assertTrue(got["opened"])
        self.assertEqual(got["in table"], [True, True])
        self.assertEqual(got["]D"], "lists")
        today, where, shown = got["dd"]
        self.assertEqual(today, got["today"])             # nothing deleted from the diary
        self.assertEqual([where, shown], ["lists", True])

    def test_a_new_day_at_midnight_keeps_its_words_and_the_cursor_its_day(self):
        for keys, d in (("plain", self.days[-8]), ("vim", self.days[-9])):
            got = self.got[f"midnight {keys}"]
            with self.subTest(keys):
                self.assertTrue(got["written"])
                self.assertEqual(got["on"], d)
                self.assertTrue(got["new day"])
                on, text = got["after"]
                self.assertEqual(on, d)                       # he was writing there: he stays
                self.assertIn("Written elsewhere.", text)
                self.assertEqual(got["disk"], "Written elsewhere.\n")
                self.assertTrue(got["cleaned"])

    def test_words_typed_while_a_tag_pages_day_comes_stay_whole(self):
        for keys in ("plain", "vim"):
            got = self.got[f"tag page far {keys}"]
            with self.subTest(keys):
                self.assertTrue(got["opened"])
                before = got["before"]
                for when in ("during", "after"):
                    where, text = got[when]
                    self.assertEqual(where, TODAY, when)
                    self.assertTrue(any(text == before[:k] + "xyz" + before[k:] for k in range(len(before) + 1)), (when, text))
                self.assertGreaterEqual(got["held"], 1)
                self.assertTrue(got["landed"])

    def test_one_watch_waits_for_older_days_however_often_k_is_pressed(self):
        got = self.got["k again and again"]
        self.assertTrue(got["loading"])
        waiting, still = got["waiting"]
        self.assertTrue(still)
        self.assertLessEqual(waiting, 2)
        self.assertGreaterEqual(got["held"], 1)
        self.assertTrue(got["moved"])
        self.assertLessEqual(got["after"], 0)

    def test_emacs_ctrl_h_deletes_backwards_in_a_cell(self):
        got = self.got["emacs ctrl-h in a cell"]
        self.assertTrue(got["in cell"])
        self.assertEqual(got["cell"], "Fruitab")

    def test_a_long_day_is_saved_at_once_when_the_window_is_left(self):
        self.assertGreater(self.got["long day left"]["on disk"], 25000)


if __name__ == "__main__":
    unittest.main()
