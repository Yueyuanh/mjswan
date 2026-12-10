"""Serve a built Pikachu site over HTTPS and collect headset diagnostics locally."""

from __future__ import annotations

import argparse
import gzip
import io
import json
import os
import re
import ssl
import threading
from datetime import UTC, datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from pikachu.browser.xr_mirror import MAX_FRAME, MirrorState, make_mirror

HERE = Path(__file__).resolve().parents[1]
PREFIX = "/__xr_debug/"
CLIENT = Path(__file__).with_name("xr_debug.js")
MAX_BODY = 64 * 1024
COMPRESSIBLE = {".js", ".css", ".json", ".wasm", ".onnx", ".obj", ".xml", ".svg"}
MAX_COMPRESS = 32 * 1024 * 1024


class DebugHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(
        self, *args, directory: Path, logs: Path, lock, mirror: MirrorState, **kwargs
    ):
        self.logs = logs
        self.write_lock = lock
        self.mirror = mirror
        super().__init__(*args, directory=str(directory), **kwargs)

    def end_headers(self):
        path = urlsplit(self.path).path
        self.send_header(
            "Cache-Control",
            "no-store"
            if path in ("/", "/index.html") or path.startswith(PREFIX)
            else "no-cache",
        )
        super().end_headers()

    def send_head(self):
        path = Path(self.translate_path(self.path))
        if not path.is_file():
            return super().send_head()
        try:
            stream = path.open("rb")
        except OSError:
            self.send_error(404)
            return None
        try:
            stat = os.fstat(stream.fileno())
            # Metadata validators catch same-second rebuilds without reading asset bytes.
            etag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
            compressible = path.suffix.lower() in COMPRESSIBLE
            unchanged = self.headers.get("If-None-Match") == etag
            self.send_response(304 if unchanged else 200)
            self.send_header("ETag", etag)
            self.send_header("Last-Modified", self.date_time_string(stat.st_mtime))
            if compressible:
                self.send_header("Vary", "Accept-Encoding")
            if unchanged:
                self.end_headers()
                stream.close()
                return None
            size = stat.st_size
            encodings = [
                entry.strip().split(";")
                for entry in self.headers.get("Accept-Encoding", "").split(",")
            ]
            accepts_gzip = any(
                parts[0] == "gzip"
                and not any(
                    re.fullmatch(r"\s*q=0(?:\.0*)?\s*", option) for option in parts[1:]
                )
                for parts in encodings
            )
            if accepts_gzip and compressible and 1024 <= size <= MAX_COMPRESS:
                compressed = gzip.compress(stream.read(), compresslevel=3, mtime=0)
                if len(compressed) < size:
                    stream.close()
                    stream = io.BytesIO(compressed)
                    size = len(compressed)
                    self.send_header("Content-Encoding", "gzip")
                else:
                    stream.seek(0)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Content-Length", str(size))
            self.end_headers()
            return stream
        except BaseException:
            stream.close()
            raise

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == PREFIX + "client.js":
            self.send_bytes(CLIENT.read_bytes(), "text/javascript; charset=utf-8")
        elif path == PREFIX + "mirror/status":
            self.send_bytes(json.dumps(self.mirror.status()).encode(), "application/json")
        elif path in ("/", "/index.html"):
            html = (Path(self.directory) / "index.html").read_text()
            # Load before the app so startup errors and XR requests are captured.
            html = html.replace(
                "<head>", '<head><script src="/__xr_debug/client.js"></script>', 1
            )
            self.send_bytes(html.encode(), "text/html; charset=utf-8")
        elif path.startswith(PREFIX):
            self.send_error(404)
        else:
            super().do_GET()

    def send_bytes(self, data: bytes, content_type: str):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        path = urlsplit(self.path).path
        if path not in (PREFIX + "events", PREFIX + "mirror/frame"):
            self.send_error(404)
            return
        origin = urlsplit(self.headers.get("Origin", ""))
        if origin.scheme != "https" or origin.netloc != self.headers.get("Host"):
            self.send_error(403, "Same-origin HTTPS required")
            return
        if path == PREFIX + "mirror/frame":
            if self.headers.get_content_type() != "image/jpeg":
                self.send_error(415)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_FRAME:
                    self.send_error(413)
                    return
                self.mirror.publish(
                    self.rfile.read(size), self.headers.get("X-Pikachu-XR") == "1"
                )
            except ValueError:
                self.send_error(400)
                return
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BODY:
                self.send_error(413)
                return
            payload = json.loads(self.rfile.read(size))
            session = payload["session"]
            events = payload["events"]
            if not isinstance(session, str) or not re.fullmatch(
                r"[a-f0-9-]{36}", session
            ):
                raise ValueError("Invalid session id")
            if not isinstance(events, list) or not 1 <= len(events) <= 32:
                raise ValueError("Invalid event batch")
            if any(not isinstance(event, dict) for event in events):
                raise ValueError("Invalid event")
        except (ValueError, KeyError, TypeError, UnicodeError):
            self.send_error(400)
            return
        received = datetime.now(UTC).isoformat(timespec="milliseconds")
        with self.write_lock:
            with (self.logs / f"{session}.jsonl").open("a") as stream:
                for event in events:
                    stream.write(
                        json.dumps({"received": received, "event": event}) + "\n"
                    )
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()


def make_server(
    directory: Path, logs: Path, cert: Path, key: Path, *, host: str, port: int,
    mirror: MirrorState | None = None,
):
    if not (directory / "index.html").is_file():
        raise ValueError(f"No built site at {directory}")
    if logs.resolve().is_relative_to(directory.resolve()):
        raise ValueError("Logs must be outside the served site directory")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    logs.mkdir(parents=True, exist_ok=True)
    handler = partial(
        DebugHandler, directory=directory, logs=logs, lock=threading.Lock(),
        mirror=mirror or MirrorState(),
    )
    server = ThreadingHTTPServer((host, port), handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=HERE / "dist")
    parser.add_argument("--logs", type=Path, default=HERE / ".cache/xr_logs")
    parser.add_argument("--cert", type=Path, required=True)
    parser.add_argument("--key", type=Path, required=True)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8443)
    parser.add_argument(
        "--mirror-port", type=int, default=8446,
        help="HTTP live preview port (0 disables)",
    )
    args = parser.parse_args()
    mirror = MirrorState()
    preview = make_mirror(mirror, args.host, args.mirror_port) if args.mirror_port else None
    server = make_server(
        args.site.resolve(),
        args.logs.resolve(),
        args.cert,
        args.key,
        host=args.host,
        port=args.port,
        mirror=mirror,
    )
    print(f"XR debug HTTPS listening on {args.host}:{server.server_port}", flush=True)
    print(f"Logs: {args.logs.resolve()}", flush=True)
    if preview:
        threading.Thread(target=preview.serve_forever, daemon=True).start()
        print(f"XR virtual scene preview: http://<LAN-IP>:{preview.server_port}/", flush=True)
    print(
        "Open https://<LAN-IP>:<port>/ on the headset. Logs are enabled automatically.",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if preview:
            preview.shutdown()
            preview.server_close()


if __name__ == "__main__":
    main()
