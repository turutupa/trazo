"""Start the diary server if needed, then open the diary as an Edge app window.

Run with pythonw (no console). `--server-only` just makes sure the server runs (used at GlazeWM startup).
Settings live in SETTINGS below; the server reads them from the environment.
"""
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SETTINGS = {
    "DIARY_DIR": str(Path.home() / "diary"),
    "PORT": "7450",
}  # the AI model is chosen in the diary's Settings (Ctrl+, or :settings)
PORT = int(SETTINGS["PORT"])
NO_WINDOW = 0x08000000
DETACHED = 0x00000008


def listening() -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", PORT)) == 0


def start_server() -> None:
    if listening():
        return
    env = {**os.environ, **SETTINGS}
    log = open(HERE / "server.log", "ab")
    subprocess.Popen([sys.executable, str(HERE / "server.py")], cwd=HERE, env=env, stdout=log, stderr=log,
                     stdin=subprocess.DEVNULL, creationflags=NO_WINDOW | DETACHED, close_fds=True)
    for _ in range(50):
        if listening():
            return
        time.sleep(0.1)


def main() -> None:
    start_server()
    if "--server-only" not in sys.argv:
        edge = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe"
        # Its own Edge profile: the diary runs as a separate Edge process, never mixed with the browser's windows.
        profile = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "quiet-diary" / "edge"
        subprocess.Popen([str(edge) if edge.exists() else "msedge", f"--app=http://127.0.0.1:{PORT}/",
                          f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check"],
                         creationflags=NO_WINDOW, close_fds=True)


if __name__ == "__main__":
    main()
