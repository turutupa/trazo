"""The server's own functions for tests/saver.mjs: python3 saver_server.py <pipe in> <pipe out>. One JSON line in, one out.
Two made-up diaries ("a" and "b": the same address may serve another diary another time), each with its own copy of
server.py's module, in a temporary folder that is removed at the end.

  ["reset", {"day": text, "kept": text or null}, [rules taken out]]   both diaries start so; the order of writes forgotten
  ["restart"]                                  the server's memory (the order of writes) is lost
  ["opened", which, seq]                       a window opens with this number
  ["day", which, date, text, seq, diary]       put_day      -> [status, answer]
  ["kept", which, {text, base, seq, diary}]    put_kept     -> [status, answer]
  ["read", which, date]                        -> [the day's text, the lists' text, their version, whether kept.md is there]
  ["outside", which, text]                     kept.md written by another hand
  ["earlier", name]                            -> the texts of the earlier versions kept of diary a's file ("kept", a date)
Rules that can be taken out, to see that the runs find the mistake: "order" (a late write is written), "diary" (another
diary's write is written), "opening" (a window that opens says no number), "net" (no earlier version is kept).
CANDLEWICK_ROOT: another checkout's server.py (an older one keeps no earlier versions: "earlier" answers none).
In the runs every version is kept (the half minute between two is none): that rule is tested in tests/test_earlier.py."""
import importlib.util
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(os.environ.get("CANDLEWICK_ROOT") or Path(__file__).resolve().parent.parent)
sys.path.insert(0, str(ROOT))
tmp = Path(tempfile.mkdtemp(prefix="candlewick-saver-", dir="/dev/shm" if os.path.isdir("/dev/shm") else None))
os.environ["CANDLEWICK_HOME"] = str(tmp / "home")
os.environ["LLM_URL"] = "http://127.0.0.1:9/v1/chat/completions"       # never called


def load(which):
    (tmp / which).mkdir()
    os.environ["DIARY_DIR"] = str(tmp / which)
    spec = importlib.util.spec_from_file_location("server_" + which, ROOT / "server.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


S = {w: load(w) for w in ("a", "b")}
REAL = {w: (S[w].overtaken, S[w].other_diary, getattr(S[w], "keep_earlier", None)) for w in S}
DATE = "2026-12-29"
NET = all(k for _, _, k in REAL.values())       # (this server.py keeps earlier versions)


WITHOUT = []


def reset(start, without):
    WITHOUT[:] = without
    for w, s in S.items():
        s._newest.clear()
        s._floor[0] = 0
        s.overtaken, s.other_diary = REAL[w][:2]
        if NET:
            shutil.rmtree(s.EARLIER, ignore_errors=True)
            s._earlier_at.clear()
            s.EARLIER_GAP_S = 0
            s.keep_earlier = (lambda *a, **k: True) if "net" in without else REAL[w][2]
        if "order" in without:
            s.overtaken = lambda name, seq: None
        if "diary" in without:
            s.other_diary = lambda diary: False
        p = s.day_path(DATE)
        if start["day"].strip():
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(start["day"], encoding="utf-8")
        elif p.exists():
            p.unlink()
        if start["kept"] is None:
            if s.KEPT_FILE.exists():
                s.KEPT_FILE.unlink()
        else:
            s.KEPT_FILE.write_bytes(start["kept"].encode("utf-8"))
    return [S["a"].DIARY_ID, S["b"].DIARY_ID]


def answer(m):
    op = m[0]
    if op == "reset":
        return reset(m[1], m[2])
    if op == "restart":
        for s in S.values():
            s._newest.clear()
            s._floor[0] = 0
        return True
    if op == "opened":
        if "opening" not in WITHOUT:
            S[m[1]].opened(m[2])
        return True
    if op == "earlier":
        return [p.read_text(encoding="utf-8") for p in S["a"].earlier(m[1])] if NET else []
    s = S[m[1]]
    if op == "day":
        return s.put_day(m[2], m[3], m[4], m[5])
    if op == "kept":
        return s.put_kept(m[2])
    if op == "read":
        text, version = s.read_kept()
        return [s.read_day(m[2]), text, version, s.KEPT_FILE.exists()]
    if op == "outside":
        s.KEPT_FILE.write_bytes(m[2].encode("utf-8"))
        return True
    raise ValueError(op)


def main():
    try:
        with open(sys.argv[1], "r", encoding="utf-8") as fin, open(sys.argv[2], "w", encoding="utf-8") as fout:
            for line in fin:
                fout.write(json.dumps(answer(json.loads(line))) + "\n")
                fout.flush()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
