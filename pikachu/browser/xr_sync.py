"""Serve a local WebSocket pose observer with the existing Pikachu scene assets."""

from __future__ import annotations

import argparse
import asyncio
import gzip
import json
import math
import mimetypes
import ssl
import time
from http import HTTPStatus
from pathlib import Path
from urllib.parse import unquote, urlsplit

from websockets.asyncio.server import serve
from websockets.datastructures import Headers
from websockets.exceptions import ConnectionClosed
from websockets.http11 import Response

HERE = Path(__file__).resolve().parents[1]
MAX_PACKET = 128 * 1024


def valid_packet(packet):
    def numbers(value, length=None):
        return (
            isinstance(value, list)
            and (length is None or len(value) == length)
            and len(value) <= 4096
            and all(type(n) in (int, float) and math.isfinite(n) for n in value)
        )

    if not isinstance(packet, dict) or packet.get("type") != "pose":
        return False
    content, state = packet.get("content"), packet.get("state")
    if not isinstance(content, dict) or not isinstance(state, dict):
        return False
    if not all(isinstance(content.get(key), str) for key in ("project", "scene")):
        return False
    view = state.get("view")
    return (
        isinstance(view, dict)
        and numbers(state.get("qpos"))
        and numbers(view.get("world"), 16)
        and numbers(view.get("projection"), 16)
        and type(state.get("immersive")) is bool
    )


class PoseHub:
    def __init__(self):
        self.publishers = set()
        self.viewers = {}
        self.latest = None
        self.received = 0.0
        self.xr_received = 0.0
        self.owner = None
        self.sequence = 0
        self.packet_bytes = 0

    async def demand(self):
        message = json.dumps({"type": "demand", "active": bool(self.viewers)})
        await asyncio.gather(
            *(self.send(publisher, message) for publisher in tuple(self.publishers))
        )

    @staticmethod
    async def send(socket, message):
        try:
            await asyncio.wait_for(socket.send(message), timeout=1)
        except (ConnectionClosed, TimeoutError):
            await socket.close()

    def publish(self, socket, raw):
        try:
            packet = json.loads(raw)
        except (ValueError, TypeError):
            return False
        if not valid_packet(packet):
            return False
        now = time.monotonic()
        if not packet["state"]["immersive"] and self.owner in self.publishers and now - self.xr_received < 3:
            return False
        if packet["state"]["immersive"]:
            self.xr_received = now
            self.owner = socket
        packet["sequence"] = self.sequence + 1
        try:
            encoded = json.dumps(packet, separators=(",", ":"), allow_nan=False)
        except ValueError:
            return False
        self.sequence += 1
        self.latest = encoded
        self.received = now
        self.packet_bytes = len(self.latest.encode())
        for queue in self.viewers.values():
            if queue.full():
                queue.get_nowait()
            queue.put_nowait(self.latest)
        return True

    async def handle(self, socket):
        if socket.request.path == "/publish":
            self.publishers.add(socket)
            try:
                await self.send(socket, json.dumps({"type": "demand", "active": bool(self.viewers)}))
                async for message in socket:
                    if self.viewers:
                        self.publish(socket, message)
            finally:
                self.publishers.discard(socket)
        else:
            queue = asyncio.Queue(maxsize=1)
            self.viewers[socket] = queue
            if self.latest:
                queue.put_nowait(self.latest)
            await self.demand()
            async def deliver():
                while True:
                    await self.send(socket, await queue.get())
            sender = asyncio.create_task(deliver())
            try:
                await socket.wait_closed()
            finally:
                sender.cancel()
                self.viewers.pop(socket, None)
                await asyncio.gather(sender, return_exceptions=True)
                await self.demand()

    def status(self):
        return {"publishers": len(self.publishers), "viewers": len(self.viewers),
                "sequence": self.sequence, "packetBytes": self.packet_bytes,
                "age": time.monotonic() - self.received if self.received else None}


def response(status, body, content_type):
    return Response(status, HTTPStatus(status).phrase,
                    Headers({"Content-Type": content_type, "Content-Length": str(len(body)),
                             "Cache-Control": "no-store"}), body)


def http_response(site, hub, request):
    path = urlsplit(request.path).path
    if path == "/__xr_sync/status":
        return response(200, json.dumps(hub.status()).encode(), "application/json")
    target = (site / unquote(path).lstrip("/")).resolve()
    if not target.is_relative_to(site):
        return response(404, b"Not found", "text/plain")
    if path in ("/", "/index.html"):
        html = (site / "index.html").read_text().replace(
            "<head>", "<head><script>window.__pikachuXrSyncViewer=true;</script>", 1)
        return response(200, html.encode(), "text/html; charset=utf-8")
    if not target.is_file():
        return response(404, b"Not found", "text/plain")
    body = target.read_bytes()
    mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    result = response(200, body, mime)
    if target.suffix in (".js", ".css", ".json", ".wasm", ".obj") and "gzip" in request.headers.get("Accept-Encoding", ""):
        compressed = gzip.compress(body, compresslevel=1, mtime=0)
        if len(compressed) < len(body):
            result.body = compressed
            del result.headers["Content-Length"]
            result.headers["Content-Length"] = str(len(compressed))
            result.headers["Content-Encoding"] = "gzip"
            result.headers["Vary"] = "Accept-Encoding"
    return result


async def run(args):
    site = args.site.resolve()
    hub = PoseHub()
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(args.cert, args.key)
    actual_port = args.port

    async def request(socket, request):
        if request.headers.get("Upgrade", "").lower() == "websocket":
            origin = urlsplit(request.headers.get("Origin", ""))
            host = urlsplit("https://" + request.headers.get("Host", "")).hostname
            if (request.path not in ("/publish", "/watch") or origin.scheme != "https"
                    or origin.hostname != host or origin.port not in (8443, 8445, actual_port)):
                return response(403, b"Origin or endpoint rejected", "text/plain")
            return None
        return await asyncio.to_thread(http_response, site, hub, request)

    async with serve(hub.handle, args.host, args.port, ssl=context, process_request=request,
                     max_size=MAX_PACKET, max_queue=2, write_limit=32768,
                     compression=None, close_timeout=1) as server:
        port = server.sockets[0].getsockname()[1]
        actual_port = port
        print(f"XR pose observer: https://<LAN-IP>:{port}/", flush=True)
        await server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=HERE / "dist")
    parser.add_argument("--cert", type=Path, default=HERE / ".cache/xr_tls/server.pem")
    parser.add_argument("--key", type=Path, default=HERE / ".cache/xr_tls/server-key.pem")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8447)
    try:
        asyncio.run(run(parser.parse_args()))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
