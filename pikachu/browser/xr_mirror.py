"""A bounded, local-only live preview of the headset's virtual scene."""

from __future__ import annotations

import json
import threading
import time
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

PAGE = Path(__file__).with_name("xr_mirror.html")
MAX_FRAME = 512 * 1024


class MirrorState:
    def __init__(self):
        self.lock = threading.Lock()
        self.frame = b""
        self.sequence = 0
        self.received = 0.0
        self.immersive_received = 0.0
        self.mode = "desktop"
        self.interest_until = 0.0

    def publish(self, frame: bytes, immersive: bool = False):
        if (
            not 0 < len(frame) <= MAX_FRAME
            or not frame.startswith(b"\xff\xd8")
            or not frame.endswith(b"\xff\xd9")
        ):
            raise ValueError("Expected a bounded JPEG frame")
        with self.lock:
            now = time.time()
            if not immersive and now - self.immersive_received < 2:
                return
            if immersive:
                self.immersive_received = now
            self.frame = frame
            self.sequence += 1
            self.received = now
            self.mode = "xr" if immersive else "desktop"

    def watch(self):
        with self.lock:
            self.interest_until = time.monotonic() + 3

    def latest(self):
        with self.lock:
            return self.frame

    def status(self):
        with self.lock:
            return {
                "watching": time.monotonic() < self.interest_until,
                "sequence": self.sequence,
                "received": self.received,
                "age": time.time() - self.received if self.received else None,
                "mode": self.mode,
            }


class MirrorHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, state: MirrorState, **kwargs):
        self.state = state
        super().__init__(*args, **kwargs)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in ("/", "/index.html"):
            self.send_bytes(PAGE.read_bytes(), "text/html; charset=utf-8")
        elif path in ("/status", "/watch"):
            if path == "/watch":
                self.state.watch()
            self.send_bytes(json.dumps(self.state.status()).encode(), "application/json")
        elif path == "/frame":
            frame = self.state.latest()
            self.send_bytes(frame, "image/jpeg", status=200 if frame else 204)
        else:
            self.send_error(404)

    def send_bytes(self, body: bytes, content_type: str, *, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def make_mirror(state: MirrorState, host: str, port: int):
    return ThreadingHTTPServer((host, port), partial(MirrorHandler, state=state))
