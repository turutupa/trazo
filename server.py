#!/usr/bin/env python3
"""Candlewick: a tiny local server for the diary.

One markdown file per day under DIARY_DIR/YYYY/YYYY-MM-DD.md. A line "@ 21:40" inside it starts another entry
of the same day.
Optional DIARY_DIR/dates.txt lists known dates, one per line:
    12-03 your birthday          (every year)
    2026-12-24 Christmas Eve in Madrid   (one day)
The AI only asks questions. It runs against an OpenAI-compatible local model server.
Standard library only.
"""
import json
import math
import os
import random
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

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
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# ---------- storage ----------

def day_path(d: str) -> Path:
    return DIARY / d[:4] / f"{d}.md"


def read_day(d: str) -> str:
    p = day_path(d)
    return p.read_text(encoding="utf-8") if p.exists() else ""


def write_day(d: str, text: str) -> None:
    p = day_path(d)
    if not text.strip():
        if p.exists():
            p.unlink()
        return
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(p)


def all_days() -> list[str]:
    if not DIARY.exists():
        return []
    out = [p.stem for p in DIARY.glob("*/*.md") if DATE_RE.match(p.stem)]
    return sorted(out)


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


def is_private(text: str) -> bool:
    return any(l.strip().lower().startswith("> [!private]") for l in text.splitlines())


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
        if s.lower().startswith("> [!q]") or s.lower().startswith("> [!private]") or s.startswith("~") or is_entry_line(s):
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
    "distance": "Help them see it from a little distance: how it might look a month from now, or what a kind "
                "friend watching would understand about how they were doing (about them, not about the room). "
                "A 'why' is allowed only in that observer form. No quote.",
    "past": "Connect to the most similar PAST EXCERPT to give perspective. Ask how that earlier moment eased or "
            "ended, or what helped then, and whether that could help now. Do NOT ask how they felt back then. "
            "Prefer quoting the part where it eased or what helped. Quote it exactly, with its date.",
    "outward": "Turn gently outward: the people in it (who else was there, who they might tell), or one small "
               "thing they might do next. Never ask about trivial details like objects, furniture or steps. "
               "No quote.",
    "loop": "They have written about this same thing on several recent days. Do NOT ask them to analyse it "
            "again or ask what it means or why. Ask one concrete question about the present moment or about "
            "something else in their day, or return an empty question. No quote.",
}
MAX_QUESTIONS_PER_DAY = 4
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


def pick_style(today: str, text: str, body: str, focus: str, asked: list[str], rel) -> tuple[str, str] | None:
    """(style name, instruction) for the next question, or None for silence."""
    if len(asked) >= MAX_QUESTIONS_PER_DAY:
        return None
    if circling(today, focus or body):
        return "loop", STYLES["loop"]
    if asked and not _nudged.get(today) and random.random() < NUDGE_CHANCE:
        topic = absent_topic(today, body)
        if topic:
            _nudged[today] = True
            return "nudge", (f"If it fits naturally after what they wrote, ask lightly about {topic}, which they "
                             "have not written about lately. If it would feel abrupt, return an empty question. "
                             "No quote.")
    named = "> [!feel]" in text.lower()   # they already named the feeling: skip straight to meaning
    order = (["meaning"] if named else ["feeling", "meaning"]) + ["past" if rel else "distance", "outward"]
    name = order[len(asked) % len(order)]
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
    req = urllib.request.Request(url, data=body, headers={"content-type": "application/json"})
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


def ask(today: str, text: str, focus: str, asked: list[str]) -> dict:
    if is_private(text):
        return {"kind": "none"}
    if CRISIS.search(text):
        return {"kind": "care", "text": CARE}
    body = strip_marks(text).strip()
    focus = "\n".join(l for l in focus.splitlines() if not is_entry_line(l))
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
    style = pick_style(today, text, body, focus, asked, rel)
    if not style:
        return {"kind": "none"}
    name, instruction = style
    past = "\n\n".join(f"[{d}] {p}" for d, p, _ in rel) if name == "past" else "(none)"
    user = (f"TODAY ({today}):\n{body[-3000:]}\n\nTHE PART BEING WRITTEN NOW:\n{(focus or body)[-800:]}\n\n"
            f"PAST EXCERPTS:\n{past}\n\nSTYLE FOR THIS QUESTION:\n{instruction}\n\nALREADY ASKED:\n"
            + ("\n".join(asked[-8:]) or "(none)"))
    t0 = time.monotonic()
    out = parse_json(call_llm([{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]))
    if ENGINE and ENGINE.model_id:
        ENGINE.timed(ENGINE.model_id, time.monotonic() - t0)
    q = (out.get("question") or "").strip()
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


# ---------- http ----------

TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2"}


# The page's own choices (text, look, how many questions have shown their key hints) are kept here on disk, so
# they survive a new browser profile or the move to the desktop app. Only these keys, as short strings.
PREF_KEYS = ("diary.text", "diary.theme", "diary.whisperHints", "diary.keys", "diary.adaptive")
PREFS_FILE = ai_engine.HOME / "prefs.json"


def load_prefs() -> dict:
    try:
        p = json.loads(PREFS_FILE.read_text(encoding="utf-8"))
        return {k: v for k, v in p.items() if k in PREF_KEYS and isinstance(v, str)}
    except (OSError, ValueError, AttributeError):
        return {}


def save_prefs(patch: dict) -> dict:
    if not isinstance(patch, dict):
        raise TypeError("prefs must be an object")
    p = load_prefs()
    for k, v in patch.items():
        if k in PREF_KEYS and isinstance(v, str) and len(v) <= 2000:
            p[k] = v
    PREFS_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = PREFS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(p, indent=1), encoding="utf-8")
    os.replace(tmp, PREFS_FILE)
    return p


class H(BaseHTTPRequestHandler):
    server_version = "candlewick"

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

    def body(self):
        n = int(self.headers.get("content-length") or 0)
        if n > 2_000_000:
            raise ValueError("too large")
        return self.rfile.read(n)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/days":
            return self.days()
        if path == "/api/settings":
            if not ENGINE:
                return self.send(200, {"external": True, "model": LLM_MODEL})
            return self.send(200, ENGINE.status())
        if path == "/api/prefs":
            return self.send(200, load_prefs())
        if path == "/" or path == "/index.html":
            path = "/index.html"
        f = (STATIC / path.lstrip("/")).resolve()
        if STATIC in f.parents and f.is_file():
            return self.send(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))
        self.send(404, {"error": "not found"})

    def days(self):
        qs = dict(p.split("=", 1) for p in (self.path.split("?", 1)[1:] or [""])[0].split("&") if "=" in p)
        before = qs.get("before") or (date.today() + timedelta(days=1)).isoformat()
        limit = max(1, min(50, int(qs.get("limit", "10"))))
        days = [d for d in all_days() if d < before][-limit:]
        table = known_dates()
        out = []
        for d in days:
            out.append({"date": d, "text": read_day(d), "labels": labels_for(d, table)})
        # labels for every day in the span, so empty special days can show between cards
        span = {}
        if days:
            cur = date.fromisoformat(days[0])
            end = date.fromisoformat(before) - timedelta(days=1)
            while cur <= end:
                ls = labels_for(cur.isoformat(), table)
                if ls:
                    span[cur.isoformat()] = ls
                cur += timedelta(days=1)
        today = date.today().isoformat()
        older = bool(days) and any(d < days[0] for d in all_days())
        self.send(200, {"today": today, "todayLabels": labels_for(today, table), "days": out,
                        "spanLabels": span, "older": older})

    def do_PUT(self):
        m = re.match(r"^/api/day/(\d{4}-\d{2}-\d{2})$", self.path)
        if not m:
            return self.send(404, {"error": "not found"})
        try:
            text = self.body().decode("utf-8")
        except ValueError:
            return self.send(413, {"error": "too large"})
        write_day(m.group(1), text)
        self.send(200, {"ok": True})

    def do_POST(self):
        if self.path in ("/api/ping", "/api/settings", "/api/models/delete", "/api/download/cancel",
                         "/api/ai/sleep", "/api/ai/wake"):
            return self.settings_post()
        if self.path == "/api/prefs":
            try:
                return self.send(200, save_prefs(json.loads(self.body() or b"{}")))
            except (ValueError, TypeError):
                return self.send(400, {"error": "bad prefs"})
        if self.path != "/api/ask":
            return self.send(404, {"error": "not found"})
        try:
            req = json.loads(self.body() or b"{}")
            d = req.get("date", "")
            if not DATE_RE.match(d):
                return self.send(400, {"error": "bad date"})
            self.send(200, ask(d, req.get("text", ""), req.get("focus", ""), list(req.get("asked", []))))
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
    srv = ThreadingHTTPServer((HOST, PORT), H)
    print(f"candlewick on http://{HOST}:{PORT}  diary={DIARY}  model={LLM_MODEL}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
