#!/usr/bin/env python
"""Entry point for `lerobot-launch-lab`.

Serves the Launch Lab UI and its API from one local process (default
http://127.0.0.1:8000) and opens it in the browser. If Launch Lab is already
running, it opens that one instead of starting a second. `--dev` runs the Vite
dev server from launch-lab-ui/ on :8080 next to an auto-reloading API instead.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import uvicorn

DEFAULT_PORT = 8000
PORT_SEARCH_SPAN = 20
DEV_UI_PORT = 8080
UI_SOURCE = Path(__file__).resolve().parents[4] / "launch-lab-ui"
# Returned by GET /health, so a running Launch Lab can be told apart from anything
# else that happens to hold the port.
HEALTH_APP_ID = "launch-lab"


def _port_free(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((host, port))
            return True
        except OSError:
            return False


def _configured_host_and_port() -> tuple[str, int]:
    """Loopback by default: this API drives real motors, so it is not offered to the LAN
    unless LAUNCH_LAB_HOST says so."""
    host = os.environ.get("LAUNCH_LAB_HOST") or "127.0.0.1"
    return host, int(os.environ.get("LAUNCH_LAB_PORT") or DEFAULT_PORT)


def resolve_host_and_port() -> tuple[str, int]:
    """The configured host and port, or the next free port when that one is taken."""
    host, preferred = _configured_host_and_port()
    for port in range(preferred, preferred + PORT_SEARCH_SPAN):
        if _port_free(host, port):
            if port != preferred:
                print(f"Port {preferred} is busy; using {port} instead.")
            return host, port
    return host, preferred


def _browser_url(host: str, port: int) -> str:
    # 0.0.0.0 / :: are bind addresses, not destinations a browser can open.
    return f"http://{'127.0.0.1' if host in ('0.0.0.0', '::') else host}:{port}/"


def running_instance_url(host: str, preferred: int) -> str | None:
    """The URL of a Launch Lab already serving on one of the ports it would pick, if any.

    Only ports that are taken are asked, so a free port costs a bind instead of a
    connection attempt (a refused one takes about a second on Windows)."""
    # Loopback only: a system proxy must not see, or answer for, these requests.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for port in range(preferred, preferred + PORT_SEARCH_SPAN):
        if _port_free(host, port):
            continue
        url = _browser_url(host, port)
        try:
            with opener.open(f"{url}health", timeout=2) as response:
                health = json.load(response)
        except (OSError, ValueError):
            continue
        if isinstance(health, dict) and health.get("app") == HEALTH_APP_ID:
            return url
    return None


def _open_browser_later(url: str) -> None:
    def _open() -> None:
        time.sleep(1.2)
        webbrowser.open(url)

    threading.Thread(target=_open, daemon=True).start()


def _run_dev(host: str, port: int, open_browser: bool) -> None:
    npm = shutil.which("npm")
    if npm is None:
        sys.exit("--dev needs Node.js 22+ (npm on PATH) to run the Vite dev server.")
    if not (UI_SOURCE / "node_modules").is_dir():
        subprocess.run([npm, "install"], cwd=UI_SOURCE, check=True)
    vite = subprocess.Popen([npm, "run", "dev"], cwd=UI_SOURCE)
    if open_browser:
        _open_browser_later(f"http://localhost:{DEV_UI_PORT}/")
    try:
        uvicorn.run(
            "lerobot.robots.launch_lab.server:app",
            host=host,
            port=port,
            reload=True,
            reload_dirs=[str(Path(__file__).parent)],
        )
    finally:
        vite.terminate()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="lerobot-launch-lab", description=__doc__)
    parser.add_argument("--dev", action="store_true", help="Run the Vite dev server with hot reload.")
    parser.add_argument("--no-browser", action="store_true", help="Do not open a browser tab.")
    args = parser.parse_args(argv)

    open_browser = not args.no_browser and os.environ.get("LAUNCH_LAB_OPEN_BROWSER", "1").lower() not in {
        "0",
        "false",
        "no",
    }

    if not args.dev:
        running = running_instance_url(*_configured_host_and_port())
        if running:
            print(f"Launch Lab is already running at {running}")
            if open_browser:
                webbrowser.open(running)
            return

    host, port = resolve_host_and_port()

    if args.dev:
        _run_dev(host, port, open_browser)
        return

    from lerobot.robots.launch_lab.server import app

    url = _browser_url(host, port)
    print(f"Launch Lab is running at {url}  (Ctrl+C to stop)")
    if open_browser:
        _open_browser_later(url)
    uvicorn.run(app, host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
