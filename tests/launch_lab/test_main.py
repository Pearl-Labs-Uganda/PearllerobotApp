"""Starting Launch Lab when it's already running opens the running one.

Typing `PearllerobotApp` (or re-running the installer) while Launch Lab is open must not
start a second server next to the first: the two would fight over the arms' serial
ports, and the second would land on another port than the one the website links to.
"""

from __future__ import annotations

import json
import socket
import threading
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from lerobot.robots.launch_lab import main as launch_main


def _handler_for(health: dict | None) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (http.server's naming)
            if self.path != "/health" or health is None:
                self.send_error(404)
                return
            payload = json.dumps(health).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args: object) -> None:
            pass

    return Handler


@pytest.fixture
def serve() -> Iterator[Callable[[dict | None], int]]:
    """Start a throwaway HTTP server on a free loopback port; returns that port.
    `None` serves no /health at all, like a static file server."""
    servers: list[ThreadingHTTPServer] = []

    def start(health: dict | None) -> int:
        server = ThreadingHTTPServer(("127.0.0.1", 0), _handler_for(health))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
        return server.server_address[1]

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


LAUNCH_LAB_HEALTH = {"status": "ok", "app": launch_main.HEALTH_APP_ID}


def test_finds_a_running_launch_lab(serve: Callable[[dict | None], int]) -> None:
    port = serve(LAUNCH_LAB_HEALTH)
    assert launch_main.running_instance_url("127.0.0.1", port) == f"http://127.0.0.1:{port}/"


def test_finds_launch_lab_that_fell_back_to_a_later_port(serve: Callable[[dict | None], int]) -> None:
    port = serve(LAUNCH_LAB_HEALTH)
    assert launch_main.running_instance_url("127.0.0.1", port - 1) == f"http://127.0.0.1:{port}/"


def test_ignores_a_server_that_is_not_launch_lab(serve: Callable[[dict | None], int]) -> None:
    # The old 3D viewer's file server answered on :8000 with a bare directory listing.
    assert launch_main.running_instance_url("127.0.0.1", serve(None)) is None
    # Another FastAPI app with a generic /health is not Launch Lab either.
    assert launch_main.running_instance_url("127.0.0.1", serve({"status": "ok"})) is None


def test_nothing_running() -> None:
    assert launch_main.running_instance_url("127.0.0.1", _free_port()) is None


def test_main_opens_the_running_instance_instead_of_starting_another(
    monkeypatch: pytest.MonkeyPatch, serve: Callable[[dict | None], int]
) -> None:
    port = serve(LAUNCH_LAB_HEALTH)
    monkeypatch.setenv("LAUNCH_LAB_PORT", str(port))
    monkeypatch.setenv("LAUNCH_LAB_OPEN_BROWSER", "1")
    monkeypatch.delenv("LAUNCH_LAB_HOST", raising=False)
    opened: list[str] = []
    monkeypatch.setattr(launch_main.webbrowser, "open", opened.append)
    monkeypatch.setattr(launch_main.uvicorn, "run", lambda *a, **k: pytest.fail("started a second server"))

    launch_main.main([])

    assert opened == [f"http://127.0.0.1:{port}/"]
