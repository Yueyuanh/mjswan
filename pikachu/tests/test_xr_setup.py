"""Check certificate profile delivery and prevent access to other local files."""

import plistlib
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from pikachu.browser.xr_setup import make_server


def test_setup_page_and_profile(tmp_path):
    ca = tmp_path / "ca.cer"
    ca.write_bytes(b"public certificate")
    (tmp_path / "private-key.pem").write_text("private key")
    server = make_server(ca, host="127.0.0.1", port=0, xr_port=8450)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_port}"
    try:
        with urlopen(base) as response:
            page = response.read().decode()
            assert 'href="/install.mobileconfig"' in page
            assert 'href="https://127.0.0.1:8450/"' in page
        with urlopen(base + "/install.mobileconfig") as response:
            assert (
                response.headers["Content-Type"] == "application/x-apple-aspen-config"
            )
            assert response.headers["Cache-Control"] == "no-store"
            content = response.read()
            profile = plistlib.loads(content)
        assert profile["PayloadType"] == "Configuration"
        assert len(profile["PayloadContent"]) == 1
        root = profile["PayloadContent"][0]
        assert root["PayloadType"] == "com.apple.security.root"
        assert root["PayloadContent"] == ca.read_bytes()
        with urlopen(
            Request(base + "/install.mobileconfig", method="HEAD")
        ) as response:
            assert int(response.headers["Content-Length"]) == len(content)
            assert response.read() == b""
        for path in ("/private-key.pem", "/../private-key.pem", "/ca.cer"):
            with pytest.raises(HTTPError, match="404"):
                urlopen(base + path)
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
