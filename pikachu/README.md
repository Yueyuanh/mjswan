# Pikachu browser site

`pikachu_site` is the primary development branch. Reviewed changes are
squash-merged into `main`. `gh/pikachu_site` holds the static files at its
root for GitHub Pages and Cloudflare. Existing publication branches remain unchanged.
Preparing a release is local; pushing or changing hosting settings is a separate,
explicit publication step.

WebXR work uses `pikachu_xr`, branched from `pikachu_site`. Its static release
branch is `gh/pikachu_xr`, branched from `gh/pikachu_site`. Prepare XR release
files with `python -m pikachu.browser.build_release --branch gh/pikachu_xr`;
the separate checkout is `pikachu/.cache/xr_release/`. These are local branches
until explicitly pushed. Continue WebXR changes on `pikachu_xr`.

The Chinese [Pikachu XR guide](../XR_README.md) covers headset controls, LAN
setup, diagnostics, view recording and XR release preparation.

## Repository map

| Path | Purpose |
| --- | --- |
| `browser/` | Site construction, browser controls, skins and release tooling |
| `gate/` | Policy composition and recorded validation summaries |
| `models/` | Tracked provenance manifests and ignored local ONNX files |
| `tests/` | Focused browser and deployment checks |
| `vrm/` | Character assets and Blender tooling |
| `doc/` | Build and deployment incident evidence |
| `dist/` | Ignored local static build; release files belong to `gh/pikachu_site` |
| `.cache/` | Ignored previews, diagnostics, size inventories and release worktree |

`vrm/blender/VMC_Link_Reforged/` is an independent local Git checkout. It remains
in place and is ignored by this repository; manage its changes inside that checkout.

The reusable UI specification, design values and framework-independent CSS example
are in [Frosted glass UI style](../context/frontend.md#frosted-glass-ui-style).
Its implementation lives in `src/mjswan/template/src/index.css`, `AppTheme.ts`,
and `core/xr/wristPanel.ts`, relative to the repository root.

## Quick start

From the `mjswan` repository directory, build and open the browser app:

```sh
env -u VIRTUAL_ENV PYTHONPATH=src:../mjlab_pikachu/src \
  uv run --project ../mjlab_pikachu --no-sync \
  python -m pikachu.browser.main
```

## Robot versions

The sidebar's **Robot version** selector switches between **Pikachu V038 Pilot**
and **Pikachu V0375**. Each has a four-policy gate, independent biped and crawl
scenes, the Pikachu V1 skin, and a matching robot scene for reference playback.
Changing robot version exits reference mode and resets the selected robot's gate.

V038 Pilot uses the exact ONNX exports from `mjlab_pikachu`'s native
`sim2sim --v038-pilot` and `sim2sim_gate --v038-pilot` consumers. Its 87-value biped
input includes six stand-hold channels and the custom residual actor. Gate transitions
follow the native clip duration and reset the hold anchor after standing up.
The V038 gate uses `endpoint_mix=0.5`, matching this command run from `mjlab_pikachu`:
`uv run python -m mjlab.sim2sim_gate --v038-pilot --endpoint-mix 0.5`.
This halves the steady-policy weight during transitions, giving the transition actor
more control. Once the transition ends, the steady policy takes over fully.
V0375 keeps its existing mix of 1.0.
The 0.5 mix completed a 700-step native down/up smoke check and a browser down/up
check, returning to standing heights of 0.225 m and 0.2248 m respectively. Commands,
checksums and the validation scope are recorded in `gate/v038_pilot.json`.
The four original actor files, checkpoints, native reports and checksums are recorded
in `models/v038_pilot/manifest.json` and [gate/v038_pilot.json](gate/v038_pilot.json).
ONNX files stay local and are copied into the static build.

The V038 browser brake holds the full biped actor while the robot stops,
then starts the down clip after measured motion remains low. Every down request
observes the stability window, including stationary entry. It
cancels after five seconds if the robot does not settle. The sidebar shows the
braking stage, and held direction keys must be released and pressed again after
a posture switch. This keeps `endpoint_mix=0.5`, the clip playback speed and the
existing ONNX files. Current validation and publication evidence is recorded in
[the braking release record](doc/gate_braking_publication_20261204.md).
The earlier local preview evidence remains under `browser_brake_preview` in
`gate/v038_pilot.json`.

The XR build uses the native-aligned V038 orchestrator. Posture preemption and
settling run before gate observation/inference, and the standing anchor is reset
throughout up transitions. This fixes a reproduced post-up idle collapse. The
fixed replay results and reproduction commands are in
[the stand-up alignment record](doc/standup_alignment_20261210.md).

This is a user-requested **pilot simulation preview**. Native tests
completed eight scenarios and passed six: biped hold, crawl forward and down-cycle
passed in both consumers. The state-machine up-cycle failed the following walking
command, and the gate up-cycle lost upright posture. These failures are retained.
V0375 remains available for comparison; it also has previously recorded transition
and crawl limitations in [gate/provenance.json](gate/provenance.json).

## ONNX promotion

A new or updated ONNX policy must pass local native sim2sim validation before it is
promoted to this browser app or published website. Validate the exact exported file
with the intended robot and control configuration, and record its checksum, validation
command/configuration and result with the promotion. A changed ONNX, robot or control
configuration requires validation again. Export success, numerical parity tests and
reference motion playback alone do not satisfy this requirement. The current pilot
preview preserves its known failures and does not claim stable promotion.

## Local build and testing

Use the sibling `mjlab_pikachu` checkout containing the V038 pilot bundle, checkpoints,
ONNX exports, native validation reports and mocap references. Run the following
commands from the `mjswan` repository directory, or use the build-and-launch command
at the top of this page.

Use `../mjlab_pikachu`, since the older `../mjlab` checkout does not contain V038
Pilot. Unsetting `VIRTUAL_ENV` for this command avoids uv's active-environment warning;
the build intentionally uses `mjlab_pikachu/.venv`. `PYTHONPATH` selects the local
mjswan and Pikachu sources. To build and serve separately:

```sh
env -u VIRTUAL_ENV PYTHONPATH=src:../mjlab_pikachu/src \
  uv run --project ../mjlab_pikachu --no-sync \
  python -m pikachu.browser.main --build-only

env -u VIRTUAL_ENV PYTHONPATH=src:../mjlab_pikachu/src \
  uv run --project ../mjlab_pikachu --no-sync \
  python -m pikachu.browser.main --no-build --host 127.0.0.1 --port 8096 --no-open
```

The first command builds both versions into the ignored `pikachu/dist/` directory.
Pass `--version v038_pilot` or `--version v0375` to build just one profile.
The V0375 actor files must already be in `models/v0375/`; their pinned source hashes
are in its manifest. V038 pilot sync verifies the native reports, checkpoint and
export identities before copying its actors. Gate composition is cached by actor,
implementation and action-contract hashes.

The V1 skin settings are in `browser/avatar_skin_v1.py`. **Show skin**, **Side by side**,
**Skin skeleton** and **Skin springs** work with both robots. Ear springs start off.
X cycles skin views, W/S, A/D and Q/E drive the robot, F switches posture, and R resets.
Reference playback pauses robot physics and policy inference. It uses each robot's
own model and a separate bundled motion-library directory, with Play/Pause and
motion selection. It does not demonstrate policy behavior or physical feasibility.

V038 Pilot's local crawl controls use the requested +/-0.5 range on all three axes
(m/s for forward/lateral velocity, rad/s for yaw), in both the gate and standalone
crawl scene. The panel, keyboard and gate input clamp agree. This exceeds the native
validation ranges, so those reports do not qualify this configuration for promotion.

```sh
env -u VIRTUAL_ENV PYTHONPATH=src:../mjlab_pikachu/src \
  uv run --project ../mjlab_pikachu --no-sync \
  pytest pikachu/tests/test_gate_graph.py -q
node pikachu/tests/test_gate_reference.mjs
PIKACHU_TEST_URL=http://127.0.0.1:8096/ node pikachu/tests/test_browser_versions.mjs
PIKACHU_TEST_URL=http://127.0.0.1:8096/ node pikachu/tests/test_browser_reference.mjs
```

The browser checks verify loading, input contracts, version selection, skin controls,
reference playback and restoration. They do not establish robust locomotion or
hardware readiness. Reset is available after a fall.

## Prepare a publication branch locally

After reviewing the local build:

```sh
env -u VIRTUAL_ENV uv run --no-sync python -m pikachu.browser.build_release
```

This creates a local checkout of `gh/pikachu_site` at `pikachu/.cache/site_release/`,
replaces its static files from `pikachu/dist/`, and preserves hosting configuration.
It refuses to overwrite a dirty release checkout. It does not commit, push, or change
GitHub Pages or Cloudflare settings. Review that checkout before publishing.

Code changes are merged into `pikachu_site`; published files come from a fresh build
of that source. Hosting branch changes and cloud publication wait for explicit user
instructions. No training or model-corpus modification is part of this site build.

## Vision Pro demonstration

VR-capable devices automatically enable available hand tracking, expand WebXR and show
a Chinese beginner guide. Enter VR to start 0.9 m in front of the robot. Raise the
left hand with its back facing you to see a folded Poké Ball on the hand. Its
central button expands or folds the menu. Operate it with right-index touch or look
at a button and pinch with the right hand. Turning the palm toward the head or losing
left-hand tracking hides it and releases held controls. Turning the hand back restores
the folded ball. Nothing is anchored in front
of the head. Button labels stay English.
Hold a direction to move, release to stop; Stop also clears movement. Tap the page
name to cycle through Robot, View, Actions and the two Sky pages. Robot offers forward/back, sideways,
turning and biped/crawl. View moves the observer without walking in the room.
Actions offers Near robot, Lower/Raise view, Skin view, Reset and Exit VR. Skin view
cycles the same four modes as X: beside, skin only, Xray and robot only. Entering XR
starts with an aligned skin; leaving XR restores the previous desktop view.

The Sky pages and desktop Skybox section select black or the eight native
`sim2sim_gate --v038` backgrounds: FishPond, Footballfield, Footballfield2, Meadow,
Sorsele, Sorsele2, Sorsele3 and Miramar. Photographs cover both the sky and ground,
using the native viewer's world-anchored projection with robot shadows. Black
restores the checker floor. Lighting, collision geometry and friction stay unchanged;
passthrough hides both photographic surfaces while active.
Assets, licenses and regeneration instructions live in [skybox/](skybox/README.md).

The right thumb touching the middle finger for 150 ms summons the supplied `assets/pokeball/`
prop. A deliberate hand swing and release throws it along a bounded arc, landing
between 1 and 4.7 m from the observer. Mostly vertical releases, insufficient hand
travel and near-owner landings keep the ball held. A modest horizontal assist
gives gentle valid swings a visible arc. Impact rings and a ground route mark the target. The
existing biped or crawl policy walks to the ball and stops for a visual pickup. The
ball hovers above the robot's head during pickup, carrying and handoff, clearing
the skin's ears by 18 cm at its center. The robot targets 0.55 m from the observer and normally stops
about 0.6 to 0.7 m away, faces them and settles for
400 ms before presenting a clickable green `Take ball` cue. Moving away or turning
the robot away withdraws the cue until it approaches and aligns again. Holding the ball aims the
head within joint and balance bounds. The ball follows the palm center and normal;
release uses recent swing velocity and tolerates relaxed neighbouring fingers.
Touch a held ball with the left hand after approaching from outside to dismiss it
and allow a fresh summon. Looking at the right hand back briefly labels its fingers.
The return direction follows the pickup approach and stays fixed while looking
around. Right fingertip spheres and rings show actual pinch dwell in yellow,
armed/completed gestures in green and rejected throws in red.
Stop, manual commands, posture transitions,
reset and session loss cancel the sequence. Menu browsing, sky/skin selection and
observer movement preserve fetching. An explicit Stop or manual takeover leaves
the ball on the floor, ready to summon again. Pickup uses an attachment animation;
the prop has no new MuJoCo collision body or learned grasp controller. Full Chinese
instructions and diagnostic phase names are in [XR_README.md](../XR_README.md).
An isolated right thumb/pinky pinch held for 600 ms resets the simulation; thumb/ring
held for 600 ms recenters the view. Release before repeating either shortcut. View
recenter preserves fetching, and both shortcuts remain available while paused.

For pushing and lifting, leave Enable Reference off: reference playback pauses
physics. Touch the robot's torso to push; touch and pinch to hold, move the hand to
lift, and release the pinch to drop it. The avatar is aligned over the robot in XR;
contacts use the robot's physical collision shapes, including when a skin is visible.
Tracking loss releases a hold. Recenter releases held objects before moving the view.
Virtual movement does not change Vision Pro's room boundary or passthrough behavior.
Skin placement, keyboard driving and the desktop camera return after leaving XR.

The local test evidence and remaining headset checks are in
[the XR validation record](doc/xr_interaction_validation_20261203.md).

### LAN debugging with Vision Pro and Linux

Follow the [local XR debugging guide](doc/xr_debug.md) for trusted HTTPS,
logs saved on Linux, and headset recordings aligned with a video marker.

```sh
uv run --no-sync python -m pikachu.browser.xr_debug \
  --cert pikachu/.cache/xr_tls/server.pem \
  --key pikachu/.cache/xr_tls/server-key.pem
```

Open `https://<LAN-IP>:8443/` after installing and trusting the
local CA on the headset. Logging starts automatically, without query parameters.
JSONL logs are saved to `pikachu/.cache/xr_logs/`.
The server injects its collector into an existing build in memory and leaves
the static files unchanged. Use Vision Pro's system view recording for video.
Apple Safari Web Inspector requires a Mac; this collector works with Linux.
The same process opens `http://localhost:8446/` for a live virtual-scene preview
on the computer. Refresh the headset page once, then open the preview. It follows
the left-eye view during XR and transmits only while a viewer is present, at up to
8 fps and 640 px. It mirrors the headset's running scene.
The system passthrough camera composite is outside this browser preview.
Use `--mirror-port 0` to disable the preview server.

For WebSocket pose synchronization, run
`env -u VIRTUAL_ENV uv run --project ../mjlab_pikachu --no-sync python -m pikachu.browser.xr_sync`
and open `https://localhost:8447/` on the computer. Refresh the headset's 8443/8445
page. The observer loads the same model and skin, stays paused without a policy,
and follows the left eye or a mouse-controlled orbit view. Poses, ball effects,
paths and sky selection update at up to 30 Hz, without screenshot capture.
Closing observers stops pose publishing. See [XR_README.md](../XR_README.md).

For frontend hot updates, keep the debug server running and start
`src/mjswan/template/.nodeenv/bin/node pikachu/browser/xr_dev.mjs` from the repository
root. Open `https://<LAN-IP>:8445/` on the headset. Vite serves the live template
source and proxies robot assets and diagnostics to port 8443. Engine updates can
reload the page and end the XR session. Rebuild for runtime plugins or robot data
changes and for releases. See the [Chinese XR guide](../XR_README.md#开发时使用热更新).

## Cloudflare release checks

Install the local publishing checks once, then check every candidate release commit:

```sh
make site-check-install
make site-check
# Check another committed candidate without publishing it:
make site-check SITE_REF=<commit>
```

The install target enables a pre-push hook for this checkout, including its release
worktree. Pushes to `gh/pikachu_site` stop if the regression tests, upload scanner,
asset references or browser startup fail. The scanner uses the pinned Wrangler
version against an ordinary Git clone, including an oversized Git-pack sentinel;
it does not rely on `wrangler deploy --dry-run`. Chromium uses `CHROME_PATH`, the
system Google Chrome, or Playwright's installed Chromium. Node 24 from the frontend's
`.nodeenv` is used when available. The latest passing result, with its exact commit,
is written to `pikachu/.cache/cloudflare-pre-push.json`.

Cloudflare Workers Builds should use production branch `gh/pikachu_site`, repository
root, no build command, `npx wrangler deploy` for production and `npx wrangler preview`
for previews. The published `wrangler.jsonc` must contain `previews: {}` and the
published `.assetsignore` must exclude `.git` and local tooling metadata. The release
preparation step preserves both files. These settings do not use the source branch
as an already-built static site.

See [the failure record](doc/cloudflare_build_failures_20261203.md) for the observed
errors, their causes, fixes, regression coverage and validation limits. Local success
does not establish authenticated Cloudflare deployment or invalidate an old browser
tab's manifest. After publication, check a fresh page against that deployment.
