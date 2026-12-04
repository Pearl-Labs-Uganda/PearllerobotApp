"""Browser control socket, and the opt-in phone remote on the local Wi-Fi.

The main Launch Lab server listens on this computer only. Phone control needs a
second, small server that the phone can reach on the local network. It is off until
the user turns it on from Drive, serves nothing but the remote page and the control
socket, and only accepts a phone that brings the pairing code shown on screen (in the
QR code). Turning it off, or stopping Drive, ends the pairing.
"""

from __future__ import annotations

import asyncio
import contextlib
import hmac
import logging
import re
import secrets
import socket
import threading
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse

from . import web_control

logger = logging.getLogger(__name__)

LOCAL_ORIGIN = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$")


def origin_allowed(origin: str | None, extra: list[str] | tuple[str, ...] = ()) -> bool:
    """Only Launch Lab's own pages may drive the arm.

    Browsers do not apply CORS to WebSockets, so without this check any website open
    in another tab could connect to the local control socket.
    """
    if not origin:
        return True  # not a browser (tests, scripts on this computer)
    return bool(LOCAL_ORIGIN.match(origin)) or origin in extra


async def serve_control_socket(websocket: WebSocket) -> None:
    """Relay control messages to the active controller and stream its state back."""
    await websocket.accept()

    async def send_state() -> None:
        while True:
            ctrl = web_control.active()
            await websocket.send_json({"type": "state", **ctrl.snapshot()} if ctrl else {"type": "idle"})
            await asyncio.sleep(0.1)

    sender = asyncio.create_task(send_state())
    try:
        while True:
            message = await websocket.receive_json()
            if not isinstance(message, dict):
                continue
            reply = web_control.apply_message(message)
            if reply.get("type") == "error":
                await websocket.send_json(reply)
    except (WebSocketDisconnect, RuntimeError):
        pass
    except Exception as exc:  # malformed JSON and the like: drop this client only
        logger.warning("Control socket closed: %s", exc)
    finally:
        sender.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await sender
        # Whoever held the controls is gone: hold the arm where it is.
        ctrl = web_control.active()
        if ctrl is not None:
            ctrl.stop()


def lan_address() -> str | None:
    """This computer's address on the local network (no packet is sent)."""
    with contextlib.suppress(OSError), socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("10.255.255.255", 1))
        address = s.getsockname()[0]
        if not address.startswith("127."):
            return address
    with contextlib.suppress(OSError):
        address = socket.gethostbyname(socket.gethostname())
        if not address.startswith("127."):
            return address
    return None


def _free_port(start: int) -> int:
    for port in range(start, start + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("0.0.0.0", port))
            except OSError:
                continue
            return port
    raise OSError("No free port for the phone remote.")


class RemoteServer:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._server: Any = None
        self._thread: threading.Thread | None = None
        self.token: str | None = None
        self.port: int | None = None
        self.address: str | None = None

    def status(self) -> dict[str, Any]:
        running = self._thread is not None and self._thread.is_alive()
        url = f"http://{self.address}:{self.port}/?code={self.token}" if running and self.address else None
        return {"running": running, "url": url, "address": self.address, "port": self.port}

    def start(self, preferred_port: int = 8790) -> dict[str, Any]:
        import uvicorn

        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return {"success": True, **self.status()}
            address = lan_address()
            if address is None:
                return {
                    "success": False,
                    "message": "This computer isn't on a network the phone can reach. Join the same Wi-Fi as the phone.",
                }
            self.token = secrets.token_urlsafe(12)
            self.address = address
            self.port = _free_port(preferred_port)
            config = uvicorn.Config(
                build_remote_app(self), host="0.0.0.0", port=self.port, log_level="warning", access_log=False
            )
            self._server = uvicorn.Server(config)
            self._thread = threading.Thread(target=self._server.run, name="phone-remote", daemon=True)
            self._thread.start()
        logger.info("Phone remote listening on %s:%s", address, self.port)
        return {"success": True, **self.status()}

    def stop(self) -> dict[str, Any]:
        with self._lock:
            server, thread = self._server, self._thread
            self._server = self._thread = None
            self.token = None
        if server is not None:
            server.should_exit = True
        if thread is not None:
            thread.join(timeout=5)
        ctrl = web_control.active()
        if ctrl is not None:
            ctrl.stop()
        return {"success": True, "running": False}

    def code_ok(self, code: str | None) -> bool:
        return bool(self.token and code and hmac.compare_digest(code, self.token))


def build_remote_app(remote: RemoteServer) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/", response_class=HTMLResponse)
    def remote_page(code: str | None = None) -> HTMLResponse:
        if not remote.code_ok(code):
            return HTMLResponse(_EXPIRED_PAGE, status_code=403)
        return HTMLResponse(_REMOTE_PAGE)

    @app.websocket("/ws/control")
    async def control(websocket: WebSocket, code: str | None = None) -> None:
        if not remote.code_ok(code):
            await websocket.close(code=4403)
            return
        await serve_control_socket(websocket)

    return app


remote_server = RemoteServer()


_STYLE = """
:root{color-scheme:dark;--bg:#0B1628;--glass:rgba(22,40,68,.62);--edge:rgba(255,255,255,.10);--ink:#EAF2F8;--muted:#9FB3C2;--orange:#EF8633;--navy:#002D5B;--sky:#6EAADC}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;height:100%;background:radial-gradient(80% 50% at 50% 0%,rgba(110,170,220,.18),transparent 70%),var(--bg);color:var(--ink);
font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:520px;margin:0 auto;padding:max(16px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom))}
.glass{background:var(--glass);backdrop-filter:blur(24px) saturate(150%);-webkit-backdrop-filter:blur(24px) saturate(150%);border:1px solid var(--edge);border-radius:28px}
h1{font-size:22px;margin:4px 4px 2px;letter-spacing:-.01em}
p{margin:0 4px;color:var(--muted)}
"""

_EXPIRED_PAGE = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Launch Lab remote</title>
<style>{_STYLE}</style></head><body><main><div class="glass" style="padding:24px;margin-top:40px">
<h1>This pairing has ended</h1><p>On the computer, open Drive, choose Phone and scan the new code.</p>
</div></main></body></html>"""

_REMOTE_PAGE = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<meta name="theme-color" content="#0B1628"><title>Launch Lab remote</title>
<style>{_STYLE}
.bar{{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;margin-bottom:12px}}
.dot{{width:10px;height:10px;border-radius:50%;background:#6b7a88;display:inline-block;margin-right:8px}}
.dot.on{{background:var(--orange);box-shadow:0 0 0 4px rgba(239,134,51,.2)}}
.rows{{padding:8px}}
.row{{display:grid;grid-template-columns:1fr 64px 64px;align-items:center;gap:8px;padding:6px 8px}}
.row span{{font-weight:600}} .row small{{display:block;color:var(--muted);font-weight:400;font-variant-numeric:tabular-nums}}
button{{font:inherit;color:var(--ink);border:1px solid var(--edge);background:rgba(255,255,255,.06);border-radius:999px;height:56px;
touch-action:none;user-select:none;-webkit-user-select:none;font-size:22px;font-weight:600}}
button:active,button.held{{background:var(--orange);color:var(--navy);border-color:transparent}}
.speed{{display:flex;align-items:center;gap:12px;padding:14px 16px;margin-top:12px}}
input[type=range]{{flex:1;accent-color:var(--orange);height:32px}}
.stop{{width:100%;margin-top:12px;height:64px;background:#C93C3C;border:none;font-size:18px;color:#fff}}
</style></head><body><main>
<div class="glass bar"><div><h1>Launch Lab remote</h1><p id="status"><span class="dot"></span>Connecting…</p></div></div>
<div class="glass rows" id="rows"></div>
<div class="glass speed"><span>Speed</span><input id="speed" type="range" min="10" max="100" value="35"><span id="speedv">35%</span></div>
<button class="stop" id="stop">Stop the arm</button>
</main><script>
const JOINTS=[["shoulder_pan","Shoulder pan"],["shoulder_lift","Shoulder lift"],["elbow_flex","Elbow"],["wrist_flex","Wrist flex"],["wrist_roll","Wrist roll"],["gripper","Gripper"]];
const code=new URLSearchParams(location.search).get("code");
const rows=document.getElementById("rows"), statusEl=document.getElementById("status");
const held={{}}; let ws, timer;
JOINTS.forEach(([k,label])=>{{const r=document.createElement("div");r.className="row";
r.innerHTML=`<span>${{label}}<small id="v-${{k}}">–</small></span><button data-j="${{k}}" data-d="-1" aria-label="${{label}} minus">${{k==="gripper"?"Close":"−"}}</button><button data-j="${{k}}" data-d="1" aria-label="${{label}} plus">${{k==="gripper"?"Open":"+"}}</button>`;
if(k==="gripper"){{r.querySelectorAll("button").forEach(b=>b.style.fontSize="16px")}} rows.appendChild(r)}});
function send(m){{if(ws&&ws.readyState===1)ws.send(JSON.stringify(m))}}
function pump(){{const j={{}};for(const k in held)j[k]=held[k];if(Object.keys(j).length)send({{type:"velocity",joints:j}})}}
rows.addEventListener("pointerdown",e=>{{const b=e.target.closest("button");if(!b)return;e.preventDefault();b.setPointerCapture(e.pointerId);
b.classList.add("held");held[b.dataset.j]=Number(b.dataset.d);pump();clearInterval(timer);timer=setInterval(pump,80);if(navigator.vibrate)navigator.vibrate(8)}});
const release=e=>{{const b=e.target.closest("button");if(!b)return;b.classList.remove("held");delete held[b.dataset.j];
if(!Object.keys(held).length){{clearInterval(timer);send({{type:"stop"}})}}}};
["pointerup","pointercancel","pointerleave"].forEach(t=>rows.addEventListener(t,release));
const sp=document.getElementById("speed"), spv=document.getElementById("speedv");
sp.addEventListener("input",()=>{{spv.textContent=sp.value+"%";send({{type:"speed",value:sp.value/100}})}});
document.getElementById("stop").addEventListener("click",()=>{{for(const k in held)delete held[k];clearInterval(timer);send({{type:"stop"}})}});
document.addEventListener("visibilitychange",()=>{{if(document.hidden){{for(const k in held)delete held[k];clearInterval(timer);send({{type:"stop"}})}}}});
function connect(){{ws=new WebSocket(`ws://${{location.host}}/ws/control?code=${{encodeURIComponent(code)}}`);
ws.onmessage=e=>{{const m=JSON.parse(e.data);if(m.type==="state"){{statusEl.innerHTML='<span class="dot on"></span>Driving the follower';
for(const [k] of JOINTS){{const v=m.command[k];document.getElementById("v-"+k).textContent=k==="gripper"?Math.round(v)+"%":Math.round(v)+"°"}}
if(document.activeElement!==sp){{sp.value=Math.round(m.speed*100);spv.textContent=sp.value+"%"}}}}
else if(m.type==="idle"){{statusEl.innerHTML='<span class="dot"></span>Waiting: start Drive with Phone on the computer'}}
else if(m.type==="error"){{statusEl.innerHTML='<span class="dot"></span>'+m.message}}}};
ws.onclose=e=>{{statusEl.innerHTML='<span class="dot"></span>'+(e.code===4403?"This pairing has ended. Scan the new code.":"Reconnecting…");
if(e.code!==4403)setTimeout(connect,1500)}}}}
connect();
</script></body></html>"""
