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

## Local wrist stability and Reference memory follow-up

This follow-up starts from source `8ee5e1861eaa7c95be405ef6850a5f084c20629b`
and includes the reviewed sidebar improvements. Its SPA build is promoted to
`gh/pikachu_site` after the exact-commit deployment gate.

Tracking dropout previously called the same reset as closing the menu, changing a
36 cm open disk into a 9 cm launcher on reacquisition. Dropout now hides the panel,
releases held input and preserves its page, open state and guide. Wrist poses are
filtered, and the target stays fixed relative to the observer rig during operation.
Direct touch needs an approach from the front. `Hold Exit` requires a continuous
one-second hold, cancelled by release, target loss or tracking loss.

Run the desktop preview from `src/mjswan/template`:

```sh
PATH="$PWD/.nodeenv/bin:$PATH" npm run dev -- --port 5178 --strictPort
```

Open `http://localhost:5178/harness-wrist.html`. Mouse input uses the production
panel and SPA page definitions. It supports direct-touch and transient-selection
input, wrist noise, eye distance and tracking dropout. It does not reproduce real
eye tracking, visionOS system gestures or headset comfort. The full local Pikachu
site is staged separately at `http://localhost:8098/`.

Reference switching also exposed an existing renderer resource leak: the runtime
removed the old scene root without disposing its geometries, materials, textures
and light shadows. There is no scene cache to free them later. Scene switches,
hand-model rebuilds and shutdown now release scene-owned resources, including the
original skybox while passthrough hides it. Other UI objects stay alive.

The memory probe loads the shipped V038 model, policy and skin, with hand tracking
enabled, alternating the gated and Reference scenes for six loads in Chromium.
It pauses physics to isolate scene allocation. No physical XR session is created.

| Metric | Before cleanup | After cleanup |
| --- | --- | --- |
| Rendered geometry resources across six loads | 40, 67, 94, 121, 148, 175 | 34 throughout |
| Texture resources | 14, 16, 18, 20, 22, 24 | 12 throughout |
| MuJoCo WASM buffer | 511 MiB initially, 729 MiB after first Reference load | Same, then stable |
| Browser errors | None | None |

WASM buffer capacity is not total browser process memory. GPU allocations, policy
inference, JavaScript and browser overhead are separate. Chromium measurements do
not establish Safari's device-specific memory budget or resolve every Safari OOM.
The earlier 2 GB message was a generic allocation-failure message, not a measurement.
The message now distinguishes this build's 2 GB ceiling from earlier device allocation
failure and retains the original error as its cause.

The wrist and guide canvas pixel buffers total 7.52 MiB before GPU copies and
mipmaps (1024 x 1024 x 4 plus 1280 x 720 x 4 bytes). They use generated canvas art,
not downloaded bitmap assets. The release worktree's content is approximately
94 MiB, including both robot versions and their Reference libraries. All 52 model,
policy, skin, manifest and plugin files checked against the release remain identical.

Validation for this local follow-up:

- SPA build, TypeScript and ESLint pass.
- Unit tests: 1,182 pass and one existing skip across 93 files.
- Browser XR lifecycle, existing wrist gestures and seven stability/hold-preview
  tests: 18 pass. Both mouse touch and transient input verify real one-second holds.
- Full-site version/skin switching, keyboard crawl controls, posture transitions
  and automatic hand/tutorial behavior pass.
- Full-site Reference pause/play, clip selection, auto-advance and gate restoration pass.
- The repeatable allocation regression passes:

```sh
PIKACHU_SITE_DIR=pikachu/.cache/sidebar_ui/site \
  src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_reference_memory.mjs
```

The report is `pikachu/.cache/reference-memory-report.json`. Original before/after
measurements and preview screenshots are retained locally in `pikachu/.cache/wrist_ui/`.
This refresh does not export or promote policies. Publication retains the previous
release's hashed scripts for already-open tabs and preserves all hosting settings,
models, policies, skins and runtime plugins. The static commit records its source
commit, and the pre-push gate validates that exact static commit before upload.
