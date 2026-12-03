# XR interaction validation

## Scope and provenance

- Task: `pikachu-site-xr-interaction-20261203`.
- Source `base_commit`: `beda7aca7ae89b709d18edf0b49b82f97b7cb43b` on `pikachu_site`.
- Published-site baseline: `075c12c5c3d8f30a17a654cbd0ba370617701ace` on `gh/pikachu_site`.
- mjlab `base_commit`: `513e1beb17c9c9c8210d5384100a80c956e6e1e2`.
- `spec_read`: `spec/agent-defaults.md`, `spec/git-management.md`.
- Frontend Node 24.19.0, Playwright 1.61.1, Wrangler 4.170.0.

This is a frontend-only refresh over the existing released content. The manifest,
every ONNX, robot MJZ, VRM, plugin and hosting configuration are byte-identical to
the baseline. No policy export, training, model-corpus change or policy promotion
is part of this work. XR bodies and contact filters are applied only to the loaded
viewer model. Existing scene-to-scene collision filter results are preserved.

## Implemented behavior

VR capability detection opens the WebXR settings and a Chinese beginner tutorial,
and enables available hand tracking once. A later manual switch change is respected.
Entering VR remains a user action. The left-wrist radial panel and Chinese spatial
tutorial open on first wrist acquisition. Wrist buttons remain English, as requested.
The guide is dismissible, and the webpage can show it again.

The right hand operates the menu by direct touch or XR session selection, including
Vision Pro transient pointers beyond the two persistent hand inputs. Center X closes,
the page name cycles Robot/View/Actions, and Stop clears movement. Direction buttons
are held controls, with immediate release on tracking loss, input removal, blur,
session end or closing. Robot velocity uses the existing keyboard ramp and limits.

Opaque VR starts 0.9 m in front of the tracked robot. View controls move the observer;
Actions includes recenter, lower/raise view, reset and exit. Grounding limits head
clearance, and recenter releases holds before moving. These operations move the
virtual observer and do not alter the headset's room boundary.

Actions also offers Skin view, calling the same callback as keyboard X. It cycles
beside, skin only, Xray and robot only; the saved desktop choice returns on exit.

Hands now contact the robot's existing collision shapes, including its `0/1` masks.
Contact plus pinch enables a physical weld hold; release or palm tracking loss drops
the object. Menu interaction parks the right physics hand. The skin aligns with the
robot in XR, while desktop placement and camera return after exit. Reference playback
remains kinematic: leave Enable Reference off for physical interaction.

The webpage uses translucent glass surfaces, system fonts, rounded controls and
CSS background blur with dark and reduced-transparency variants. The XR menu and
guide use translucent gradients and highlights to avoid adding a scene-blur render
pass to the headset. Chinese is limited to tutorial/help text; radial controls stay English.

## Local evidence

Commands run from `src/mjswan/template`, with `.nodeenv/bin` first in PATH:

```sh
npm run typecheck
npm run lint
npm test
PW_CHROMIUM_PATH=/usr/bin/google-chrome npx playwright test --workers=1
```

- TypeScript and ESLint pass.
- Unit tests: 1,179 pass, one pre-existing skip, across 92 files.
- Browser engine tests: 16 pass, including desktop rendering, scene switching,
  pointer interaction, preview handles, XR lifecycle and wrist-menu gestures.
- The wrist test checks reversed hand indices, a third transient pointer, direct
  touch, release, page switching, center close, ignored left-hand selection,
  tracking loss and automatic guide/menu opening after delayed tracking.
- Collision tests check every original pair in a mixed-mask scene, visual and
  hand exclusions, body masks, a 2 kg masked load and loss-of-tracking release.

From the repository root, against the staged site and the local Vite harness:

```sh
PIKACHU_TEST_URL=http://127.0.0.1:8098/ src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_versions.mjs
PIKACHU_TEST_URL=http://127.0.0.1:8098/ src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_reference.mjs
PIKACHU_TEST_URL=http://127.0.0.1:8098/ src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_onboarding.mjs
PIKACHU_SITE_DIR=pikachu/.cache/xr_site src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_physics.mjs
```

Version/skin/reference restoration, keyboard crawl driving and posture transitions
pass. The default V038 standing root height is approximately 0.2246 m, and its
post-transition height is 0.2248 m. Reference playback pause/play, manual selection,
auto-advance and restoring the gate pass. Onboarding checks VR detection, Chinese
help, automatic hands, expanded settings, manual override, reopening and rendered
glass properties. The latter caught and corrected a production CSS prefix-order
issue that initially left Chromium without actual backdrop blur.

The physical integration test loads the exact released robot and policy in the
browser engine, rebuilds with hands and verifies policy observations still run.
It then stops policy stepping and suspends the robot clear of the floor to isolate
hand contact, pushing and lifting. It is not an active-policy disturbance evaluation.

| Robot | Mass | Torso contacts | Push | Lift | Held height gain | Release |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| V038 Pilot | 12.32965 kg | 6 | 0.0183 m | 0.2787 m | 0.2375 m | Pass |
| V0375 | 10.15761 kg | 6 | 0.0235 m | 0.3051 m | 0.2480 m | Pass |

Both runs keep finite state and retain their policy observation widths (65 and 59).
Exact gated-scene MJZ SHA-256:

- V038: `138e0ddc46c58e79d4006df724d20c8d5b3172df157384ac1aaf96854e94e13d`.
- V0375: `1f93d4ecab784c6f5ad20bc1a8836b898d3dff91a4e0e1ded5d363a968421acd`.

The candidate static commit must also pass `make site-check SITE_REF=<commit>`;
the pre-push hook reruns that check against the exact outgoing commit. Its report
is `pikachu/.cache/cloudflare-pre-push.json`. It checks Wrangler's real upload
scanner, oversized Git metadata exclusion, asset references, plugin hash and browser
startup before publication. See the [Cloudflare incident record](cloudflare_build_failures_20261203.md).

## Limits and headset checks

No physical Vision Pro is attached to this workspace. Local XR inputs are scripted
poses/events, while collision and lift tests use real MuJoCo WASM and released models.
Real pinch recognition, two-hand comfort, wrist placement, eye-directed selection,
text legibility and room-boundary behavior still need a headset trial. A successful
scripted torso lift does not establish a comfortable human hugging gesture.

The avatar remains a render skin. Contact occurs on the robot's physical collision
shapes, which need not match the skin's silhouette or hair. Reference mode pauses
physics. Existing V038 Pilot policy qualification limits remain in force; this change
does not turn the pilot into a newly qualified locomotion policy.

Vision Pro input follows [WebKit's natural-input guidance](https://webkit.org/blog/15162/introducing-natural-input-for-webxr-in-apple-vision-pro/):
selection events belong to the session, and transient selection rays are separate
from persistent hand poses. No continuous eye-tracking API is used.
