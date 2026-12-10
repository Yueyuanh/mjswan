"""Keep live preview bounded, read-only and independent from diagnostic log files."""

import threading
from urllib.error import HTTPError
from urllib.request import urlopen

import pytest

from pikachu.browser.xr_mirror import MirrorState, make_mirror


def test_keeps_only_latest_frame_and_prioritizes_immersive_headset(monkeypatch):
    now = 100.0
    monkeypatch.setattr('pikachu.browser.xr_mirror.time.time', lambda: now)
    state = MirrorState()
    first, second = b'\xff\xd8first\xff\xd9', b'\xff\xd8second\xff\xd9'
    for _ in range(100):
        state.publish(first)
    state.publish(second, immersive=True)
    state.publish(first)
    assert state.frame == second
    assert state.status()['sequence'] == 101
    assert state.status()['mode'] == 'xr'
    now += 3
    state.publish(first)
    assert state.frame == first
    assert state.status()['mode'] == 'desktop'


def test_serves_latest_frame_and_viewer_demand_without_exposing_other_files():
    state = MirrorState()
    frame = b'\xff\xd8preview\xff\xd9'
    state.publish(frame)
    server = make_mirror(state, '127.0.0.1', 0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f'http://127.0.0.1:{server.server_port}'
    try:
        with urlopen(base + '/') as response:
            assert '实时预览' in response.read().decode()
        with pytest.raises(HTTPError, match='404'):
            urlopen(base + '/server-key.pem')
        assert state.status()['watching'] is False
        with urlopen(base + '/watch') as response:
            assert response.status == 200
        assert state.status()['watching'] is True
        with urlopen(base + '/frame') as response:
            assert response.headers['Content-Type'] == 'image/jpeg'
            assert response.read() == frame
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_viewer_interest_expires_without_background_frames(monkeypatch):
    now = 10.0
    monkeypatch.setattr('pikachu.browser.xr_mirror.time.monotonic', lambda: now)
    state = MirrorState()
    assert state.status()['watching'] is False
    state.watch()
    assert state.status()['watching'] is True
    now += 4
    assert state.status()['watching'] is False
