import asyncio
import json
from types import SimpleNamespace

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve

from pikachu.browser.xr_sync import PoseHub, http_response, valid_packet


def packet(immersive=False):
    return {"type": "pose", "source": "test", "content": {"project": "pikachu", "scene": "gate"},
            "state": {"qpos": [0, 0, 1, 1, 0, 0, 0], "immersive": immersive,
                      "view": {"world": [1] * 16, "projection": [1] * 16}, "fetch": None}}


def test_latest_pose_replaces_pending_frames_and_xr_takes_priority():
    hub = PoseHub()
    desktop, headset, viewer = object(), object(), object()
    hub.publishers.update((desktop, headset))
    queue = hub.viewers[viewer] = asyncio.Queue(maxsize=1)
    for _ in range(100):
        assert hub.publish(headset, json.dumps(packet(True)))
    assert queue.qsize() == 1
    assert json.loads(queue.get_nowait())["sequence"] == 100
    assert not hub.publish(desktop, json.dumps(packet()))
    hub.publishers.remove(headset)
    assert hub.publish(desktop, json.dumps(packet()))
    invalid = packet()
    invalid["state"]["view"]["world"] = [float("nan")] * 16
    assert not valid_packet(invalid)
    assert not hub.publish(desktop, "not json")
    assert hub.sequence == 101


def test_watch_connections_control_demand_and_leave_no_sender_tasks():
    async def check():
        hub = PoseHub()
        async with serve(hub.handle, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            async with connect(f"ws://127.0.0.1:{port}/publish") as source:
                assert json.loads(await source.recv())["active"] is False
                async with connect(f"ws://127.0.0.1:{port}/watch") as observer:
                    assert json.loads(await source.recv())["active"] is True
                    await source.send(json.dumps(packet(True)))
                    pose = json.loads(await asyncio.wait_for(observer.recv(), 2))
                    assert pose["state"]["immersive"] is True
                    assert pose["sequence"] == 1
                assert json.loads(await asyncio.wait_for(source.recv(), 2))["active"] is False
            assert not hub.viewers
    asyncio.run(check())


def test_static_observer_has_no_publisher_and_cannot_serve_private_files(tmp_path):
    site = tmp_path / "site"
    site.mkdir()
    (site / "index.html").write_text("<head></head><body>viewer</body>")
    (site / "app.js").write_text("const pose = 'robot';" * 100)
    (tmp_path / "server-key.pem").write_text("private")
    hub = PoseHub()
    request = lambda path: SimpleNamespace(path=path, headers={"Accept-Encoding": "gzip"})
    root = http_response(site, hub, request("/"))
    assert b"__pikachuXrSyncViewer=true" in root.body
    assert b"xr_debug/client.js" not in root.body
    asset = http_response(site, hub, request("/app.js"))
    assert asset.headers["Content-Encoding"] == "gzip"
    assert int(asset.headers["Content-Length"]) == len(asset.body)
    assert http_response(site, hub, request("/%2e%2e/server-key.pem")).status_code == 404
    assert http_response(site, hub, request("/missing")).status_code == 404
