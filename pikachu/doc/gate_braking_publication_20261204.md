# V038 braking control validation and publication

## Scope and provenance

The user requested stopping on a down command, waiting for measured motion to settle,
then changing posture, and explicitly authorized pushing the source and deploying
`gh/pikachu_site` after successful checks.

- Source `base_commit`: `ea35fd4e19adbe52f05a20dbf7b1ed6511413eba`, branch `pikachu_site`.
- Static-site baseline: `c73aed6d`, branch `gh/pikachu_site`.
- Workspace mjlab `base_commit`: `513e1beb17c9c9c8210d5384100a80c956e6e1e2`.
- Native Pikachu source: `2c7f4d7`, including control fix `2427e34`.
- `spec_read`: workspace `mjlab/spec/agent-defaults.md`, `git-management.md`,
  `evaluation-report.md`, `viewer-appearance.md`, `governance.md`.
  Also read workspace AGENTS and CONVENTIONS, mjswan AGENTS and CONTEXT,
  and `context/frontend.md`, `build.md`, `ci.md`, `package-layout.md`.
- The source and release worktrees were initially clean. Development stays on
  `pikachu_site`; this task does not merge into `main` or modify other release branches.
- Existing V038 Pilot and V0375 actors and composed ONNX policies are reused.
  No policy export, training, model promotion or robot-asset edit is included.

The source already contained an unpublished moving-entry brake in `5083de38`.
This release additionally removes the stationary-entry shortcut and rejects invalid
root quaternions. The framework design description is maintained in `context/frontend.md`.

## Validation protocol and results

All physical cases use the current built site with its V038 Pilot four-policy gate,
MuJoCo WASM and ONNX Runtime Web, without a skin or XR session. The engine is paused
and stepped deterministically at 0.02 s per control cycle. Each case starts from a
fresh scene, warms up for 100 cycles, ramps the requested twist over 40 cycles,
and requests crawl at cycle 250. Cases run 750 cycles; the roundtrip requests biped
at cycle 550 and runs 1050 cycles. No reference-pose playback is used.

`pikachu/tests/test_browser_gate_brake_physics.mjs` asserts that the command is zero,
phase stays at one and direction at zero throughout braking, every sample in the
final 0.3 s meets measured speed/rotation/tilt limits, and braking lasts at least
0.6 s. It verifies finite simulation state and completion at the intended endpoint.

| Case | Requested twist (m/s, m/s, rad/s) | Braking (s) | Speed at first down step (m/s) | Angular speed (rad/s) | Final height (m) |
| --- | --- | ---: | ---: | ---: | ---: |
| Forward | 0.6, 0, 0 | 1.18 | 0.01441 | 0.05833 | 0.21866 |
| Fast forward | 0.8, 0, 0 | 1.14 | 0.02620 | 0.11184 | 0.21889 |
| Backward | -0.45, 0, 0 | 0.68 | 0.00176 | 0.08416 | 0.21893 |
| Lateral | 0, 0.35, 0 | 0.74 | 0.03005 | 0.06400 | 0.21904 |
| Turn | 0, 0, 0.5 | 0.64 | 0.00487 | 0.11332 | 0.21871 |
| Idle | 0, 0, 0 | 0.62 | 0.00001 | 0.00024 | 0.21886 |
| Idle roundtrip | 0, 0, 0 | 0.62 | 0.00001 | 0.00024 | 0.22475, biped |

The original V038 crawl task's `fell_over` function was applied offline to all rows
at the crawl endpoint. It detected zero fallen rows in all seven cases; endpoint
minimum heights ranged from 0.21403 to 0.21486 m. The original function compares
crawl orientation error and root height, preserving normal quadruped forward tilt.
Trace files are ignored local artifacts in `pikachu/.cache/gate_brake/`:
`release_20261204.json` and `release_native_criterion_20261204.json`.

Native sim2sim evidence from the same session used the existing pilot ONNX actors,
CPU MuJoCo, friction 0.8 and the same measured braking limits. From a 0.6 m/s walk,
the down request at 3.5 s waited until 4.44 s; measured entry speed was 0.02712 m/s,
angular speed 0.09239 rad/s and stability duration 0.30 s. The 12 s replay completed
in stationary crawl without an emergency latch. A separate walk-stop replay held
height 0.22466 m and tilt 0.38 degrees. The native task record is
`mjlab_pikachu/doc/sim2sim_stop_and_brake_20261204.md` in the sibling checkout.

Additional checks:

- Thirteen targeted Vitest cases for braking and XR command handling passed.
- Built-plugin integration passed: actor selection during braking, zero commands,
  blocked slider writes, stationary waiting, timeout cancellation and V0375 timing.
- The actual webpage walking-to-crawl test passed, including the braking notice,
  held-key rejection, fresh-key rearming, biped return and persistent timeout notice.
  Observed braking duration was 1.16 s, with no browser errors.
- The existing V0375 browser regression passed: crawl height 0.22296 m, final biped
  height 0.22785 m and upright projection 0.99862, with no browser errors.
- Three release preparation tests passed. TypeScript type checking and scoped ESLint passed.
- Four focused hosting regressions passed: missing previews, exposed oversized Git
  pack, oversized public asset and missing plugin. No full test suite was run.

Reproduction, from the mjswan root:

```sh
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_gate_reference.mjs
PIKACHU_TEST_URL=http://127.0.0.1:8099/ src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_gate_brake.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_gate_brake_physics.mjs
```

The physical test uses the existing Vite interaction harness on port 5178 and loads
`pikachu/dist` through Playwright routes. The UI tests use a static server on port 8099.
Both profiles were freshly built through `pikachu.browser.main.build` with the cached
models, skipping `ensure_models` under the user's instruction against hash verification.

The same instruction overrides checksum comparisons in the standard publication gate.
For this task, its ordinary clone, hosting configuration, actual Wrangler upload scanner,
asset references and Chromium startup checks are run with only the plugin digest
comparison omitted. The standard pre-push hook is replaced for this single site push
by those recorded checks; no repository hook configuration is changed. The local report
explicitly records the omission. Cache-key and asset-name generation remain part of
the build. Full-suite and checksum checks are intentionally skipped, not reported as passed.

These are fixed-scenario control and deployment checks. Previous pilot limitations,
random disturbances and physical-headset validation remain outside this release.

## Publication

Source implementation `099b32d2` and static release `93e34d8f` were pushed to
GitHub branches `pikachu_site` and `gh/pikachu_site`. A remote branch read confirmed
both commits. HTTPS had no stored push credentials; the existing GitHub SSH login
was used without changing the configured remote URL.

The committed static release passed the ordinary-clone publication check: 111
uploadable assets, 58 required references, largest asset 13,961,845 bytes, and the
expected plugin loaded with HTTP 200 and JavaScript MIME in a fresh browser. The
report names release commit `93e34d8f838533d3a4d7c95879f8eede8184320e` and explicitly
records the user-directed checksum omission.

The live host initially remained on the previous plugin after the Git push; the
new plugin URL returned 404. The first live braking test timed out waiting for the
new braking notice on that old release. This is retained as an unsuccessful live
verification and is not counted among the passing local UI tests. The local
Cloudflare CLI had no authenticated account. Device login was requested so direct
deployment and a fresh live verification can continue.

## Build-date follow-up

The user requested a fresh Cloudflare login and a build date near the bottom of
the sidebar, then specified that the date must be above Reset. Source
`base_commit` for this follow-up is `38b6bbbb`. The workspace mjlab HEAD remains
`513e1beb17c9c9c8210d5384100a80c956e6e1e2`. Re-read workspace AGENTS, CONVENTIONS,
`spec/agent-defaults.md`, the commit/push sections of `spec/git-management.md`,
the scope of `spec/viewer-appearance.md`, mjswan AGENTS, and `context/frontend.md`,
`build.md`, `ci.md`. No training or robot control was changed in this follow-up.

`pikachu.browser.main.build` stamps each complete site build with a UTC ISO date
in the host HTML. The shared sidebar reads that tag and displays the build date
above Reset in Asia/Shanghai, including seconds and the UTC+8 label. This stamp
updates when the site is built, including with a reused frontend, and stays fixed
on page reload. The final local build is `2026-12-04T10:40:35+00:00`, shown as
`Build date: 2026-12-04 18:40:35 (UTC+8)`.

Scoped Python Ruff and format checks, TypeScript checking, ESLint and
`git diff --check` passed. A real Chrome page configured for America/Los_Angeles
confirmed the Shanghai display, position before the final Reset button, unchanged
date after reload, and a 600 px viewport without date overflow. Desktop and narrow
screenshots were inspected locally. The rebuilt page's walking-to-crawl and biped
return regression passed with 1.06 s braking and no browser errors.

Cloudflare device login succeeded after the user completed it. The existing
`mjswan` Worker was confirmed through its deployment list. The final source/site
commits and direct deployment result are recorded after publication below.

## Final publication

- Source implementation: `88ffb57f`; static release: `e06392df` on `gh/pikachu_site`.
  Both branches were pushed and confirmed through a remote branch read.
- The final committed site passed the ordinary-clone upload scanner, 58 asset
  references and fresh Chromium startup, with 111 uploadable assets. The user-directed
  checksum omission is retained in the local publication report.
- Direct `wrangler deploy` to the existing `mjswan` Worker succeeded, preserving
  environment variables. It uploaded 15 changed assets and reused 96 existing assets.
  Cloudflare version: `36001751-7571-47fd-a96c-559b4b06d6cd`.
- The production URL `https://pikachu.robotics2202.xyz/` returned the expected
  frontend and HTML build stamp. A fresh production browser confirmed the date
  `2026-12-04 18:40:35 (UTC+8)` above Reset, unchanged on reload, and fitting the
  600 px viewport, with no page errors.
- The production walking-to-crawl browser regression passed, including the braking
  notice, release/repress handling, return to biped and persistent cancellation
  notice. Observed braking was 0.94 s and no browser errors were recorded. This
  completes the live verification that had been blocked on the previous release.
