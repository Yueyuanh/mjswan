# Local XR debugging

WebXR source changes belong on `pikachu_xr`. Its static release branch is
`gh/pikachu_xr`. The debug server serves the existing `pikachu/dist/` over HTTPS
and writes diagnostics to `pikachu/.cache/xr_logs/`. Rebuild after changing
frontend source, using the README's build command. The collector is injected
in memory; refreshing the page picks up collector changes.

This workflow uses Vision Pro and Linux. Safari Web Inspector requires a Mac,
as described in [Apple's inspection guide](https://developer.apple.com/documentation/safari-developer-tools/inspecting-visionos).

## Trusted HTTPS

Connect the headset and computer to the same LAN. Guest Wi-Fi with client
isolation can block the connection. WebXR requires a secure context: use HTTPS
with a certificate trusted by the headset. Find the LAN address with `hostname -I`.

The working environment has a local CA and a certificate for `192.168.0.28` and
localhost under `pikachu/.cache/xr_tls/`. Certificates and private keys remain
in this ignored directory. For a fresh setup, generate them with OpenSSL:

```sh
mkdir -p pikachu/.cache/xr_tls/public
# Create the CA once. Reuse it when renewing the server certificate.
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout pikachu/.cache/xr_tls/ca-key.pem \
  -out pikachu/.cache/xr_tls/ca.pem -days 3650 \
  -subj '/CN=Pikachu XR Local Debug CA' \
  -addext 'basicConstraints=critical,CA:TRUE' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign'

# Replace the LAN IP below with the computer's current address.
openssl req -newkey rsa:2048 -nodes \
  -keyout pikachu/.cache/xr_tls/server-key.pem \
  -out pikachu/.cache/xr_tls/server.csr -subj '/CN=Pikachu XR Debug' \
  -addext 'subjectAltName=IP:192.168.0.28,IP:127.0.0.1,DNS:localhost' \
  -addext 'basicConstraints=critical,CA:FALSE' \
  -addext 'keyUsage=critical,digitalSignature,keyEncipherment' \
  -addext 'extendedKeyUsage=serverAuth'
openssl x509 -req -in pikachu/.cache/xr_tls/server.csr \
  -CA pikachu/.cache/xr_tls/ca.pem -CAkey pikachu/.cache/xr_tls/ca-key.pem \
  -CAcreateserial -copy_extensions copy -days 365 \
  -out pikachu/.cache/xr_tls/server.pem
openssl x509 -in pikachu/.cache/xr_tls/ca.pem -outform DER \
  -out pikachu/.cache/xr_tls/public/pikachu-xr-ca.cer
chmod 600 pikachu/.cache/xr_tls/*key.pem
```

Changing the LAN IP requires renewing the server certificate. Replacing the CA
also requires reinstalling it on the headset and replacing any old certificate
profile. Temporarily start the certificate setup page:

```sh
uv run --no-sync python -m pikachu.browser.xr_setup
```

On Vision Pro, enter `<LAN-IP>:8444` in Safari and press the certificate installation
button. Allow the profile download, then open Settings, Profile Downloaded, Install.
The server builds the profile from the current public certificate and serves it as
`application/x-apple-aspen-config`. Install within eight minutes of downloading;
otherwise download it again. Enable full trust for
**Pikachu XR Local Debug CA** in Settings, General, About, Certificate Trust
Settings. Search Settings for the profile or certificate if labels differ on
the installed visionOS version. Return to the setup page and use its XR link, then
stop the HTTP setup server when finished. If installation is prohibited, record the
exact message and check device management restrictions.
Share only the public certificate; keep private keys on Linux.
[Apple's certificate guide](https://support.apple.com/guide/deployment/depb5eff8914/web)
describes certificate installation and trust on Apple devices.

## Capture diagnostics

```sh
uv run --no-sync python -m pikachu.browser.xr_debug \
  --cert pikachu/.cache/xr_tls/server.pem \
  --key pikachu/.cache/xr_tls/server-key.pem
```

Open `https://<LAN-IP>:8443/`. No query parameter is required; the local server
always injects the log collector. Keep the `https://` scheme when entering the
address, or use the setup page's link. The lower-left status shows the
session ID, queued events, dropped events and upload failures. Every page load
starts a new UUID-named JSONL log. Diagnostics include browser and build details,
console output, unhandled errors, VR/AR support and request failures, visibility,
select/squeeze events, gate progress, head pose and wrist/fingertip tracking
availability. Pose and tracking samples run twice per second.

Events contain client UTC, monotonic elapsed time and a sequence number, alongside
server receipt UTC. Uploads retry after network failures, buffering up to 512
events in memory. Check sequence gaps and the dropped count after an outage.
A lost acknowledgement can produce repeated sequence numbers. Closing or crashing
the page can lose pending events; received logs remain on disk. Release bundles
may remove console calls; runtime errors and the collector's XR events are still
recorded. Watch a session on Linux:

```sh
tail -f pikachu/.cache/xr_logs/<session-id>.jsonl
```

## Live frontend development

Keep the HTTPS server running on port 8443, then run from the repository root:

```sh
src/mjswan/template/.nodeenv/bin/node pikachu/browser/xr_dev.mjs
```

Open `https://<LAN-IP>:8445/`. This uses the existing template Vite config and
certificate, serves current frontend source with HMR, and proxies the manifest,
robot data, runtime plugins and diagnostic endpoints to port 8443. The proxy
verifies the backend CA and preserves the frontend Host for same-origin log writes.
CSS and accepting JavaScript modules can update in place; engine edits can trigger
reloads, rebuild the simulation and end XR. Release held objects and exit XR before
saving interaction changes. Re-enter after the update. Runtime plugin source and
robot data still use the build workflow; new projects require restarting this server.
Collector script edits need a page refresh. Python server edits need a restart.
File watching polls at 300 ms because this workstation has exhausted its inotify
quota. Production builds and releases continue to use the static workflow.

Repeating the startup command checks the existing server's HTTPS status endpoint
before initializing Vite. A matching repository, site directory and backend port
prints the running URL and exits successfully. Other port occupants or mismatched
configurations produce a concise error and remain untouched.

## Record and align the headset view

1. Start **Record My View** from Vision Pro Control Center.
2. Press **Mark video sync** on the webpage. Its UTC timestamp appears in the
   video and in the log's `video.sync` event.
3. Enter XR, reproduce the issue, then exit XR. Press the marker again if useful.
4. Wait for queued events to reach zero, stop recording, and transfer the clip
   from Photos to Linux. Keep it beside the session log.

The collector records events and tracking. System recording captures the composed
headset view, including any room imagery the system includes. The webpage has no
passthrough camera video recorder. The result depends on session mode, browser
support and device recording rules. Logs record `environmentBlendMode` and AR
request results to make these conditions visible. Check a short clip on the
headset before a longer session.
See [Apple's recording guide](https://support.apple.com/guide/apple-vision-pro/tan1527c9e00/visionos).

## Live preview on Linux

For pose synchronization, open `https://localhost:8447/` on the computer and refresh
the headset's usual 8443/8445 page. Start the independent service from the repo root:

```sh
env -u VIRTUAL_ENV uv run --project ../mjlab_pikachu --no-sync python -m pikachu.browser.xr_sync
```

This uses the sibling environment's existing `websockets` dependency and the same
certificate. The computer loads the same model and skin, then receives qpos, left-eye
world/projection matrices, ball, landing marker, paths, pulses, handoff label and sky
selection over WSS. Its simulation stays paused and loads no policy. The observer can
follow the left eye or switch to mouse-controlled orbit viewing. Follow mode preserves
the eye aspect ratio. Updates are capped at 30 Hz; slow sends skip poses and each
observer keeps at most one pending update. Closing observers stops pose publishing.
Hand menus and finger overlays are not included. Close the 8446 viewer while testing
pose synchronization to avoid also capturing JPEGs. The scene uses virtual backgrounds.

The debug command also opens `http://localhost:8446/`, or
`http://<LAN-IP>:8446/` from another computer on the LAN. Refresh the headset's
8443/8445 page after updating the app. Opening the viewer starts demand-driven
JPEG uploads, with only the newest frame retained in memory. Closing the viewer
expires demand within a few seconds and stops capture. Slow uploads skip frames;
they never queue screenshots or control the robot.

During XR, the preview renders the same live scene from the left eye's world pose
and projection, at up to 8 fps and 640 px. Robot motions, props and sky changes
come from the headset's running scene. Desktop mode previews the scene camera.
The viewer labels the active source as XR left eye or desktop. Observer movement,
turning and recentering carry into the preview; capture preserves the XR eye's
rig-composed world matrix. Fast head movement can show latency at this capture rate.
The WebXR compositor's room imagery is not available to this capture path.
Apple's native passthrough recording capability requires a dedicated entitlement:
[Passthrough in screen capture](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.screen-capture.include-passthrough).
System view recording remains the path for a composed headset video.

The preview port serves only its UI, current image and status. Uploads use the
existing HTTPS origin-checked diagnostic server. Images do not enter the JSONL
logs or site assets. `--mirror-port 0` disables the HTTP preview, and
`--mirror-port 8448` chooses another port; 8447 is reserved for pose synchronization.

## Release and focused checks

```sh
uv run --no-sync python -m pikachu.browser.build_release --branch gh/pikachu_xr
uv run --no-sync pytest pikachu/tests/test_xr_debug.py pikachu/tests/test_build_release.py -q
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_xr_debug.mjs
uv run --no-sync pytest pikachu/tests/test_xr_mirror.py -q
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_mirror.mjs
env -u VIRTUAL_ENV uv run --project ../mjlab_pikachu --no-sync python -m pytest pikachu/tests/test_xr_sync.py -q
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_sync.mjs
```

The mirror browser check expects exclusive use of the viewer for its demand-expiry
assertion. Add `--capture-only` while a headset or another viewer is in use to check
XR camera poses, pixels and render-state restoration without publishing test frames.

The Node check expects the HTTPS debug server on port 8443. Simulated XR exercises
collection, rejected AR requests, video markers and upload retry. Its browser
context skips certificate validation. Check the LAN certificate separately with
`curl --cacert pikachu/.cache/xr_tls/ca.pem https://<LAN-IP>:8443/`.
Actual headset rendering, gestures and recording require a device check.

Release preparation uses `pikachu/.cache/xr_release/`. It never commits, pushes
or changes hosting settings. Both static branches use the existing pre-push
publication checks. The collector and captured logs stay outside released files.
