#!/usr/bin/env python3
"""Quiet diary: a tiny local server.

One markdown file per day under DIARY_DIR/YYYY/YYYY-MM-DD.md.
Optional DIARY_DIR/dates.txt lists known dates, one per line:
    12-03 your birthday          (every year)
    2026-12-24 Christmas Eve in Madrid   (one day)
The AI only asks questions. It runs against an OpenAI-compatible local model server.
Standard library only.
"""
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DIARY = Path(os.environ.get("DIARY_DIR", str(Path.home() / "diary"))).expanduser()
LLM_URL = os.environ.get("LLM_URL", "http://127.0.0.1:8091/v1/chat/completions")
LLM_MODEL = os.environ.get("LLM_MODEL", "qwen3.8-27b")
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


def strip_marks(text: str) -> str:
    lines = []
    for l in text.splitlines():
        s = l.strip()
        if s.lower().startswith("> [!q]") or s.lower().startswith("> [!private]") or s.startswith("~"):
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
CARE = ("This sounds really heavy. You don't have to carry it alone: if you might be in danger, "
        "please reach a crisis line now (988 in the US, or your local emergency number).")

SYSTEM = """You are a quiet presence inside someone's private diary. You never write the diary for them.
Your only job: when it helps, ask ONE short, warm question (at most 25 words) that helps the writer understand
what happened and get it out of their system.
- Prefer "what" questions (what helped, what mattered most, what would you tell a friend) over "why" questions.
- Ask about what they wrote today, in their own words. No advice, no praise, no summaries, no therapy jargon.
- If one of the PAST EXCERPTS is clearly about a similar moment, you may connect to it. Then copy a short quote
  (at most 20 words) from that excerpt EXACTLY, character for character, and give its date.
- Do not repeat or rephrase any question in ALREADY ASKED.
- If nothing useful comes to mind, return an empty question.
Reply with JSON only: {"question": "...", "quote_date": "YYYY-MM-DD or empty", "quote": "exact words or empty"}"""


def call_llm(messages, timeout=75):
    body = json.dumps({
        "model": LLM_MODEL,
        "messages": messages,
        "temperature": 0.6,
        "max_tokens": 200,
        "chat_template_kwargs": {"enable_thinking": False},
        "response_format": {"type": "json_object"},
    }).encode()
    req = urllib.request.Request(LLM_URL, data=body, headers={"content-type": "application/json"})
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
    if len(tokens(body)) < 8:
        return {"kind": "none"}
    rel = related(today, focus or body)
    past = "\n\n".join(f"[{d}] {p}" for d, p, _ in rel) or "(none)"
    user = (f"TODAY ({today}):\n{body[-3000:]}\n\nTHE PART BEING WRITTEN NOW:\n{(focus or body)[-800:]}\n\n"
            f"PAST EXCERPTS:\n{past}\n\nALREADY ASKED:\n" + ("\n".join(asked[-8:]) or "(none)"))
    out = parse_json(call_llm([{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]))
    q = (out.get("question") or "").strip()
    if not q:
        return {"kind": "none"}
    res = {"kind": "question", "question": q[:300]}
    qd, quote = (out.get("quote_date") or "").strip(), (out.get("quote") or "").strip().strip('"“”')
    # Verbatim rule: show a quote only if it really appears in that day's entry.
    if DATE_RE.match(qd) and quote and qd < today:
        src = read_day(qd)
        if not is_private(src) and norm(quote) in norm(src) and len(quote.split()) <= 25:
            res.update(quote_date=qd, quote=quote)
    return res


# ---------- http ----------

TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2"}


class H(BaseHTTPRequestHandler):
    server_version = "quiet-diary"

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


def main():
    DIARY.mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer((HOST, PORT), H)
    print(f"quiet diary on http://{HOST}:{PORT}  diary={DIARY}  model={LLM_MODEL}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
