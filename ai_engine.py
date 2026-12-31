"""The diary's own local AI: hardware check, model catalog, downloads and a managed llama-server.

Everything lives under TRAZO_HOME (default ~/.trazo): models/, llama/ (the llama.cpp build),
settings.json, prefs.json. The folder of an earlier name (~/.candlewick, ~/.quiet-diary) is moved there once.
llama-server starts when the diary is open and an AI model is chosen, and stops when the diary has been
closed for a couple of minutes (no pings) or after `idle_minutes` without a question, to free GPU memory.
Standard library only.
"""
import atexit
import ctypes
import json
import os
import platform
import secrets
import shutil
import subprocess
import threading
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
def _home() -> Path:
    env = os.environ.get("TRAZO_HOME") or os.environ.get("CANDLEWICK_HOME") or os.environ.get("QD_HOME")
    if env:
        return Path(env).expanduser()
    home = Path.home() / ".trazo"
    for old in (Path.home() / ".candlewick", Path.home() / ".quiet-diary"):       # the app's earlier names, newest first
        if not home.exists() and old.is_dir():
            try:
                old.rename(home)       # same drive: instant, models included
            except OSError:
                return old             # in use or not movable: keep using it
    return home


HOME = _home()
MODELS = HOME / "models"
ENGINE = HOME / "llama"
SETTINGS_FILE = HOME / "settings.json"
LLAMA_PORT = int(os.environ.get("QD_LLAMA_PORT", "7460"))
CLOSED_AFTER_S = 150          # no ping from any open diary window for this long: the diary was closed
NO_WINDOW = 0x08000000 if os.name == "nt" else 0
UA = {"User-Agent": "trazo"}


def catalog() -> dict:
    return json.loads((ROOT / "catalog.json").read_text(encoding="utf-8"))


# ---------------- hardware ----------------

def _ram_gb() -> float:
    try:
        if os.name == "nt":
            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            m = MS()
            m.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return round(m.ullTotalPhys / 2**30, 1)
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemTotal"):
                return round(int(line.split()[1]) / 2**20, 1)
    except Exception:
        pass
    return 0.0


def _run(cmd, timeout=10) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, creationflags=NO_WINDOW).stdout
    except Exception:
        return ""


_HW = None


def _nvidia(out: str, ram_gb: float) -> dict:
    """Parse nvidia-smi's "name, MiB" line. GPUs that share system memory (DGX Spark, some laptops) report
    "[N/A]": count three quarters of the RAM as theirs, leaving the rest for the system."""
    name, mib = out.splitlines()[0].rsplit(",", 1)
    mib = mib.strip()
    if mib.isdigit():
        return {"gpu": "nvidia", "gpu_name": name.strip(), "vram_gb": round(int(mib) / 1024, 1)}
    return {"gpu": "nvidia", "gpu_name": name.strip(), "vram_gb": round(ram_gb * 0.75, 1), "unified": True}


def hardware() -> dict:
    """GPU kind, name and memory (GB), plus system RAM. Cached for the process."""
    global _HW
    if _HW:
        return _HW
    hw = {"gpu": "none", "gpu_name": "", "vram_gb": 0.0, "ram_gb": _ram_gb()}
    out = _run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]).strip()
    if out and "," in out:
        hw.update(_nvidia(out, hw["ram_gb"]))
    elif os.name == "nt":
        # Other cards: dedicated memory from the display driver's registry entry (AdapterRAM caps at 4 GB).
        ps = ("Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' "
              "-ErrorAction SilentlyContinue | ForEach-Object { \"$($_.DriverDesc)|$($_.'HardwareInformation.qwMemorySize')\" }")
        best = ("", 0)
        for line in _run(["powershell", "-NoProfile", "-Command", ps]).splitlines():
            name, _, size = line.partition("|")
            if size.strip().isdigit() and int(size) > best[1]:
                best = (name.strip(), int(size))
        if best[1] >= 2 * 2**30:
            hw.update(gpu="vulkan", gpu_name=best[0], vram_gb=round(best[1] / 2**30, 1))
    _HW = hw
    return hw


def rate_models() -> list[dict]:
    """Catalog models with fit, reason and the one recommended for this machine."""
    hw = hardware()
    timings = load_settings().get("timings", {})
    out = []
    for m in catalog()["models"]:
        on_gpu = hw["vram_gb"] >= m["min_vram_gb"]
        on_cpu = m.get("cpu_ok", False) and hw["ram_gb"] >= m.get("min_ram_gb", 8)
        r = {k: m[k] for k in ("id", "name", "line", "size_gb", "min_vram_gb")}
        r["label"] = m.get("label", m["name"])
        # depth: how thoughtful its questions are, 0..1, set by hand in the catalog (from model size and public
        # benchmarks, not measured on this diary). secs: seconds per question, only once timed on this PC.
        r["depth"] = m.get("depth", 0.5)
        t = timings.get(m["id"])
        r["secs"] = round(t["avg"], 1) if t and t.get("n", 0) >= 3 else None
        r.update(fits=on_gpu or on_cpu, runs_on="graphics card" if on_gpu else "processor" if on_cpu else "",
                 installed=(MODELS / m["file"]).exists(), recommended=False, reason="")
        if not r["fits"]:
            have = f"this PC has {hw['vram_gb']:g} GB" if hw["vram_gb"] else "no graphics card was found"
            r["reason"] = f"Needs a graphics card with {m['min_vram_gb']:g} GB; {have}."
        out.append(r)
    pick = next((r for r in out if r["runs_on"] == "graphics card"), None) or next((r for r in out if r["fits"]), None)
    if pick:
        pick["recommended"] = True
    return out


# ---------------- settings ----------------

def load_settings() -> dict:
    s = {"model": None, "idle_minutes": 30}
    try:
        s.update(json.loads(SETTINGS_FILE.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        pass
    return s


def save_settings(s: dict) -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    tmp = SETTINGS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(s, indent=2), encoding="utf-8")
    tmp.replace(SETTINGS_FILE)


# ---------------- downloads ----------------

class Downloads:
    """Background file downloads with progress, one per key."""

    def __init__(self):
        self.lock = threading.Lock()
        self.jobs: dict[str, dict] = {}
        self.cancelled: set[str] = set()

    def cancel(self, key) -> bool:
        with self.lock:
            if key in self.jobs and self.jobs[key]["state"] == "running":
                self.cancelled.add(key)
                return True
            return False

    def status(self, key):
        with self.lock:
            return dict(self.jobs[key]) if key in self.jobs else None

    def start(self, key, urls_dests, then=None):
        with self.lock:
            if key in self.jobs and self.jobs[key]["state"] == "running":
                return
            self.jobs[key] = {"state": "running", "done": 0, "total": 0, "error": ""}
            self.cancelled.discard(key)
        threading.Thread(target=self._run, args=(key, urls_dests, then), daemon=True).start()

    def _run(self, key, urls_dests, then):
        try:
            sizes = []
            for url, _ in urls_dests:
                req = urllib.request.Request(url, method="HEAD", headers=UA)
                with urllib.request.urlopen(req, timeout=30) as r:
                    sizes.append(int(r.headers.get("content-length") or 0))
            with self.lock:
                self.jobs[key]["total"] = sum(sizes)
            base = 0
            for (url, dest), size in zip(urls_dests, sizes):
                dest.parent.mkdir(parents=True, exist_ok=True)
                part = dest.with_name(dest.name + ".part")
                with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r, open(part, "wb") as f:
                    got = 0
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
                        got += len(chunk)
                        with self.lock:
                            self.jobs[key]["done"] = base + got
                            stop = key in self.cancelled
                        if stop:
                            break
                if key in self.cancelled:
                    part.unlink(missing_ok=True)
                    with self.lock:
                        self.jobs[key].update(state="cancelled")
                    return
                if size and got != size:
                    raise IOError(f"download incomplete ({got} of {size} bytes)")
                part.replace(dest)
                base += size or got
            if then:
                then()
            with self.lock:
                self.jobs[key]["state"] = "done"
        except Exception as e:  # shown in the settings panel
            with self.lock:
                self.jobs[key].update(state="error", error=str(e)[:200])


# ---------------- llama-server ----------------

class Engine:
    """Owns the llama-server process for the chosen model."""

    def __init__(self):
        self.lock = threading.RLock()
        self.proc = None
        self.model_id = None
        self.last_ping = 0.0
        self.last_ask = time.time()
        self.held = False              # put to sleep by hand
        # llama-server answers any page open in a browser, and it holds what was written: only who knows this may ask
        self.key = secrets.token_urlsafe(32)
        self.downloads = Downloads()
        threading.Thread(target=self._watchdog, daemon=True).start()
        atexit.register(self.stop)

    # --- install ---
    def kind(self) -> str:
        hw = hardware()
        return hw["gpu"] if hw["gpu"] in ("nvidia", "vulkan") else "cpu"

    def server_exe(self):
        name = "llama-server.exe" if os.name == "nt" else "llama-server"
        found = list(ENGINE.rglob(name)) if ENGINE.exists() else []
        if found:
            return found[0]
        on_path = shutil.which("llama-server")
        return Path(on_path) if on_path else None

    def _engine_files(self):
        c = catalog()["llama_cpp"]
        rel = c["release"]
        base = c["base_url"].format(release=rel)
        names = [n.format(release=rel) for n in c["windows"][self.kind()]]
        return [(base + n, ENGINE / "_zips" / n) for n in names]

    def _unzip(self):
        bin_dir = ENGINE / "bin"
        bin_dir.mkdir(parents=True, exist_ok=True)
        for z in (ENGINE / "_zips").glob("*.zip"):
            with zipfile.ZipFile(z) as zf:
                zf.extractall(bin_dir)
            z.unlink()

    # --- choose ---
    def select(self, model_id):
        """Pick a model (or 'off'): download what is missing, then (re)start llama-server."""
        s = load_settings()
        running = self.downloads.status("ai")
        if running and running["state"] == "running":
            raise ValueError("a download is running: cancel it first")
        self.previous = s.get("model")
        self.held = False
        s["model"] = model_id
        save_settings(s)
        if model_id in (None, "off"):
            self.stop()
            return
        m = next((m for m in catalog()["models"] if m["id"] == model_id), None)
        if not m:
            raise ValueError("unknown model")
        need = []
        if not self.server_exe():
            if os.name != "nt":
                raise RuntimeError("install llama.cpp (llama-server) on this system first")
            need += self._engine_files()
        if not (MODELS / m["file"]).exists():
            need.append((m["url"], MODELS / m["file"]))
        if need:
            def done():
                if any(str(d).endswith(".zip") for _, d in need):
                    self._unzip()
                self.restart()
            self.downloads.start("ai", need, then=done)
        else:
            self.restart()

    def cancel_download(self):
        """Stop the running download and go back to the model chosen before it."""
        if self.downloads.cancel("ai"):
            s = load_settings()
            s["model"] = getattr(self, "previous", None)
            save_settings(s)
            threading.Thread(target=self.ensure, daemon=True).start()

    def delete(self, model_id):
        if load_settings().get("model") == model_id:
            raise ValueError("that model is in use")
        m = next((m for m in catalog()["models"] if m["id"] == model_id), None)
        if m and (MODELS / m["file"]).exists():
            (MODELS / m["file"]).unlink()

    # --- run ---
    def url(self):
        return f"http://127.0.0.1:{LLAMA_PORT}/v1/chat/completions"

    def auth(self):
        return {"authorization": f"Bearer {self.key}"}

    def running(self):
        return self.proc is not None and self.proc.poll() is None

    def restart(self):
        with self.lock:
            self.stop()
            self.ensure()

    def ensure(self):
        """Start llama-server for the chosen model if it is installed and not running."""
        with self.lock:
            mid = load_settings().get("model")
            if self.held or mid in (None, "off") or (self.running() and self.model_id == mid):
                return
            if self.downloads.status("ai") and self.downloads.status("ai")["state"] == "running":
                return
            m = next((m for m in catalog()["models"] if m["id"] == mid), None)
            exe = self.server_exe()
            if not m or not exe or not (MODELS / m["file"]).exists():
                return
            self.stop()
            gpu = hardware()["vram_gb"] >= m["min_vram_gb"]
            cmd = [str(exe), "-m", str(MODELS / m["file"]), "--host", "127.0.0.1", "--port", str(LLAMA_PORT),
                   "-c", "8192", "-ngl", "99" if gpu else "0", "--jinja", "--no-webui"]
            log = open(HOME / "llama.log", "ab")
            self.proc = subprocess.Popen(cmd, stdout=log, stderr=log, stdin=subprocess.DEVNULL,
                                         env={**os.environ, "LLAMA_API_KEY": self.key},   # (a command line can be read by others)
                                         cwd=str(exe.parent), creationflags=NO_WINDOW)
            self.model_id = mid
            self.last_ask = time.time()
            self.warm = threading.Event()
            threading.Thread(target=self._warm_up, args=(self.proc, self.warm), daemon=True).start()

    def _warm_up(self, proc, done):
        """Send one tiny request once the model is loaded. The first request on a new graphics card can take
        minutes while the driver compiles GPU code (cached afterwards); this keeps that wait off the
        writer's first question."""
        end = time.time() + 900
        while time.time() < end and proc.poll() is None:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{LLAMA_PORT}/health", timeout=3) as r:
                    if r.status == 200:
                        break
            except Exception:
                pass
            time.sleep(0.5)
        body = json.dumps({"messages": [{"role": "user", "content": "Hi"}], "max_tokens": 4,
                           "chat_template_kwargs": {"enable_thinking": False}}).encode()
        req = urllib.request.Request(self.url(), data=body, headers={"content-type": "application/json", **self.auth()})
        try:
            urllib.request.urlopen(req, timeout=max(1, end - time.time())).close()
        except Exception:
            pass
        done.set()

    def stop(self):
        with self.lock:
            if self.proc and self.proc.poll() is None:
                self.proc.terminate()
                try:
                    self.proc.wait(10)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
            self.proc = None
            self.model_id = None

    def ready(self, wait_s=90) -> bool:
        """Wait until llama-server has loaded the model and answered its warm-up request."""
        self.ensure()
        warm = getattr(self, "warm", None)
        return bool(self.running() and warm and warm.wait(wait_s) and self.running())

    def ping(self, opened=False):
        """A diary window is open. On opening, warm the model up; later pings only keep it alive."""
        self.last_ping = time.time()
        if opened:
            self.held = False          # a fresh window wakes a model that was put to sleep by hand
            self.ensure()

    def sleep(self):
        """Put to sleep by hand: free the memory now and stay asleep until woken or the diary is opened again."""
        self.held = True
        self.stop()

    def wake(self):
        self.held = False
        self.ensure()

    def asked(self):
        self.last_ask = time.time()

    def timed(self, model_id, secs):
        """Keep a running average of seconds per question for a model, so Settings can say how quick it is here."""
        s = load_settings()
        t = s.setdefault("timings", {}).get(model_id, {"avg": 0.0, "n": 0})
        n = min(t["n"], 19) + 1
        t = {"avg": t["avg"] + (secs - t["avg"]) / n, "n": n}
        s["timings"][model_id] = t
        save_settings(s)

    def _watchdog(self):
        while True:
            time.sleep(15)
            if not self.running():
                continue
            idle = load_settings().get("idle_minutes") or 0
            closed = time.time() - self.last_ping > CLOSED_AFTER_S
            sleepy = idle and time.time() - self.last_ask > idle * 60
            if closed or sleepy:
                self.stop()

    # --- report ---
    def status(self) -> dict:
        s = load_settings()
        hw = hardware()
        d = self.downloads.status("ai")
        return {
            "hardware": hw,
            "models": rate_models(),
            "selected": s.get("model"),
            "idle_minutes": s.get("idle_minutes"),
            "engine": {"installed": bool(self.server_exe()), "running": self.running(), "model": self.model_id,
                       "warm": bool(self.running() and getattr(self, "warm", None) and self.warm.is_set()),
                       "held": self.held,
                       "kind": self.kind(), "platform": platform.system()},
            "download": d,
        }
