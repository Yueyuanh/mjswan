"""Exercise HTTPS diagnostic ingestion and keep captured logs outside static files."""

import gzip
import json
import os
import ssl
import subprocess
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from pikachu.browser.xr_debug import make_server


@pytest.fixture
def debug_site(tmp_path):
    site = tmp_path / "site"
    site.mkdir()
    (site / "index.html").write_text("<html><head></head><body>Robot</body></html>")
    (site / "model.mjz").write_bytes(b"model")
    cert, key = tmp_path / "cert.pem", tmp_path / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=DNS:localhost",
        ],
        check=True,
        capture_output=True,
    )
    logs = tmp_path / "logs"
    server = make_server(site, logs, cert, key, host="127.0.0.1", port=0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"https://localhost:{server.server_port}"
    context = ssl.create_default_context(cafile=str(cert))

    def request(
        path, data=None, origin=base, content_type="application/json", headers=None
    ):
        headers = {"Origin": origin, "Content-Type": content_type, **(headers or {})}
        return urlopen(
            Request(base + path, data=data, headers=headers), context=context
        )

    yield request, site, logs, cert, key
    server.shutdown()
    server.server_close()
    thread.join()


def test_injects_diagnostics_without_changing_build(debug_site):
    request, site, _, _, _ = debug_site
    with request("/") as response:
        assert b"/__xr_debug/client.js" in response.read()
        assert response.headers["Cache-Control"] == "no-store"
    assert "__xr_debug" not in (site / "index.html").read_text()
    with request("/__xr_debug/client.js") as response:
        assert b"xr.sample" in response.read()
    with request("/model.mjz") as response:
        assert response.read() == b"model"


def test_persists_events_and_hides_logs(debug_site):
    request, _, logs, _, _ = debug_site
    session = "12345678-abcd-abcd-abcd-123456789012"
    events = [{"seq": 1, "type": "xr.start", "utc": "2026-12-07T00:00:00Z"}]
    payload = json.dumps({"session": session, "events": events}).encode()
    with request("/__xr_debug/events", payload) as response:
        assert response.status == 204
    recorded = json.loads((logs / f"{session}.jsonl").read_text())
    assert recorded["event"] == events[0]
    assert recorded["received"]
    with pytest.raises(HTTPError, match="404"):
        request(f"/__xr_debug/{session}.jsonl")


def test_revalidates_assets_and_detects_same_second_rebuild(debug_site):
    request, site, *_ = debug_site
    with request("/model.mjz") as response:
        assert response.headers["Cache-Control"] == "no-cache"
        etag = response.headers["ETag"]
        modified = response.headers["Last-Modified"]
        assert response.read() == b"model"
    with pytest.raises(HTTPError) as error:
        request("/model.mjz", headers={"If-None-Match": etag})
    assert error.value.code == 304
    assert error.value.headers["ETag"] == etag
    # A rebuild can keep both the file size and the second-level timestamp.
    asset = site / "model.mjz"
    before = asset.stat()
    asset.write_bytes(b"newer")
    os.utime(asset, ns=(before.st_atime_ns, before.st_mtime_ns + 1))
    with request(
        "/model.mjz", headers={"If-None-Match": etag, "If-Modified-Since": modified}
    ) as response:
        assert response.status == 200
        assert response.headers["ETag"] != etag
        assert response.read() == b"newer"


@pytest.mark.parametrize("suffix", ["wasm", "json", "js", "onnx", "obj"])
def test_compresses_assets_without_changing_decoded_bytes(debug_site, suffix):
    request, site, *_ = debug_site
    data = b"compressible asset bytes\n" * 2048
    (site / f"asset.{suffix}").write_bytes(data)
    with request(f"/asset.{suffix}", headers={"Accept-Encoding": "br, gzip"}) as response:
        assert response.headers["Content-Encoding"] == "gzip"
        assert response.headers["Vary"] == "Accept-Encoding"
        encoded = response.read()
        assert len(encoded) == int(response.headers["Content-Length"])
        assert len(encoded) < len(data)
        assert gzip.decompress(encoded) == data
    with request(
        f"/asset.{suffix}", headers={"Accept-Encoding": "gzip;q=0, identity"}
    ) as response:
        assert response.headers.get("Content-Encoding") is None
        assert response.read() == data


@pytest.mark.parametrize(
    ("payload", "origin", "content_type", "code"),
    [
        (b"{}", "https://other.example", "application/json", 403),
        (b"{}", None, "text/plain", 415),
        (b"x" * 65537, None, "application/json", 413),
        (b'{"session":"../../escape","events":[{}]}', None, "application/json", 400),
        (b"[]", None, "application/json", 400),
    ],
)
def test_rejects_invalid_ingestion(debug_site, payload, origin, content_type, code):
    request, _, logs, _, _ = debug_site
    kwargs = {"content_type": content_type}
    if origin:
        kwargs["origin"] = origin
    with pytest.raises(HTTPError) as error:
        request("/__xr_debug/events", payload, **kwargs)
    assert error.value.code == code
    assert list(logs.iterdir()) == []


def test_refuses_logs_inside_public_site(debug_site):
    _, site, _, cert, key = debug_site
    with pytest.raises(ValueError, match="outside"):
        make_server(site, site / "logs", cert, key, host="127.0.0.1", port=0)


def test_accepts_preview_frames_without_recording_them_in_logs(debug_site):
    request, _, logs, *_ = debug_site
    frame = b'\xff\xd8' + b'preview' * 32 + b'\xff\xd9'
    with request('/__xr_debug/mirror/frame', frame, content_type='image/jpeg') as response:
        assert response.status == 204
    with request('/__xr_debug/mirror/status') as response:
        status = json.loads(response.read())
        assert status['sequence'] == 1
        assert status['watching'] is False
        assert status['mode'] == 'desktop'
        assert response.headers['Cache-Control'] == 'no-store'
    assert list(logs.iterdir()) == []


@pytest.mark.parametrize(
    ('body', 'content_type', 'code'),
    [(b'invalid', 'image/jpeg', 400), (b'x' * 524289, 'image/jpeg', 413),
     (b'{}', 'application/json', 415)],
    ids=['invalid-jpeg', 'oversize', 'wrong-mime'],
)
def test_rejects_invalid_preview_frames(debug_site, body, content_type, code):
    request, *_ = debug_site
    with pytest.raises(HTTPError) as error:
        request('/__xr_debug/mirror/frame', body, content_type=content_type)
    assert error.value.code == code
