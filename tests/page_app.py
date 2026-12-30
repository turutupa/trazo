"""A throwaway copy of the app, built from src/ and served on a free port, for the tests that drive the page."""
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ESBUILD = ROOT / "node_modules/esbuild/lib/main.js"


def serve(case, tmp):
    """Starts it for the test class `case` (stopped with it) with the diary in tmp/diary; gives back its address."""
    app = Path(tmp) / "app"
    shutil.copytree(ROOT / "static", app / "static", ignore=shutil.ignore_patterns("app.js"))
    for name in ("server.py", "ai_engine.py", "catalog.json"):
        shutil.copy(ROOT / name, app)
    build = {"entryPoints": [str(ROOT / "src/app.js")], "outfile": str(app / "static/app.js"), "bundle": True, "format": "esm", "target": "es2022", "ignoreAnnotations": True}
    subprocess.run(["node", "--input-type=module", "-"], input=f'import esbuild from "{ESBUILD.as_uri()}"; await esbuild.build({json.dumps(build)});', text=True, check=True, timeout=60)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "DIARY_DIR": f"{tmp}/diary", "TRAZO_HOME": f"{tmp}/home", "PORT": str(port), "HOST": "127.0.0.1", "LLM_URL": "http://127.0.0.1:9/v1/chat/completions"}
    server = subprocess.Popen([sys.executable, "-B", "server.py"], cwd=app, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    case.addClassCleanup(lambda: (server.kill(), server.wait()))
    for _ in range(100):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).close()
            break
        except OSError:
            time.sleep(.1)
    return f"http://127.0.0.1:{port}"
