# Standing transition alignment

## Task and provenance

Fix intermittent collapse after standing, align the browser with native sim2sim and
sim2sim_gate, and synchronize the validated build to pikachu_xr.

- Workspace mjlab base_commit: 513e1beb17c9c9c8210d5384100a80c956e6e1e2.
- Native mjlab_pikachu base_commit: d97086f32f65b816792ba127c4594fdab9ef4292.
- mjswan base_commit: acc5edd0c54018b0a14be0ac5dffd5fa0e6d0ff9.
- spec_read: mjlab/spec/agent-defaults.md, git-management.md,
  evaluation-report.md, governance.md; mjlab_pikachu/spec/agent-defaults.md,
  git-management.md, evaluation-report.md, training-task.md,
  simulation-safety.md, pre-train-corpus.md. Also read workspace
  mjlab/spec/experiment-logging.md and video-recording.md.
- Existing dirty browser/XR work is preserved. This is a control integration fix
  using existing pilot models, with no training or corpus promotion.
- User instructions exclude checksum verification and full test suites.
  Validation uses numeric inference, native control replay, actual browser physics,
  post-transition holding and command response.

## Baseline reproduction

Deterministic MuJoCo WASM, dt 0.02 s, ground friction 0.8, seed 0xc0ffee,
no skin, no XR, down requested at step 150, up at step 700, 1800 total steps.
Browser orchestrator automatic performances and automatic recovery disabled to
isolate transition/idle behavior. Actual damping protection stays enabled.

- Four-policy gate alone: final height 0.22477 m, upright projection 0.999994.
- With current browser orchestrator: up completed at step 1096; biped idle
  entered at 1115; posture safety latched at step 1567, height 0.1404 m.
  Final height 0.12508 m, upright projection 0.2552.
- Trace: ignored pikachu/.cache/standup_baseline.json.

## Fix and native alignment

- Run command preemption and deferred preparation in ControlStepHook.beforeStep,
  before observation collection advances GateReference. This removes an unintended
  transition step before leaving idle/motion.
- Reset standing hold during every up frame and at the endpoint, matching native
  GatedController. The biped teacher therefore cannot pull toward an old anchor.
- Keep the native up realignment/settling flow, removing the extra browser up brake.
- A moving-crawl entry still failed with tracking error 2.045 rad. Increasing the
  settling wait alone also failed. Preparing the crawl-idle pose for two seconds
  before the existing realignment completed the transition. Both native consumers
  now use this shared preparation, configured by standup_realign.pose_hold_s.
- Native implementation commit: 6a7333d (pushed to robot/pikachu-v038).
- Existing model weights and safety thresholds are used. Numeric inference on
  five browser extended models matches native exports exactly over 32 inputs each.

## Verification

Browser protocol standup-alignment-v1 uses deterministic paused-engine control
steps, MuJoCo WASM and the actual composed ONNX, friction 0.8 and dt 0.02 s.
Each case runs 44–60 seconds and includes a complete down/up. Automatic recovery
is off so a fall cannot be hidden by self-recovery. Safety remains enabled.

Ten cases pass: stationary hold, each of six deterministic automatic biped skill
selections, two down/up cycles, post-up forward-and-stop, and moving crawl to up.
All complete without a latch or physics divergence. Every up frame has an invalid
standing anchor, followed by post-up capture. Holding height stays above 0.18 m
and upright projection above 0.8. Automatic skills intentionally vary height;
stand-idle final heights are about 0.21 m, matching the native idle behavior.
The forward-and-stop case moves 0.7891 m along X during its eight-second command.

| Native consumer, moving crawl entry | Duration (s) | Final height (m) | Upright projection | Latches |
| --- | ---: | ---: | ---: | ---: |
| sim2sim | 44 | 0.210421 | 0.999940 | 0 |
| sim2sim_gate | 44 | 0.210631 | 0.999947 | 0 |

Focused checks: 21 Vitest cases; five Python gate/observation parity checks;
compiled GateReference state/anchor regression; native pose-preparation regression;
TypeScript check and scoped ESLint; actual site Safety/FSM UI interaction.
No full suite or digest verification was run. Earlier partial matrix attempts
interrupted by Vite reload or a concurrently rebuilding dist directory are retained
in session history; the final matrix runs against a completed, unchanged build.

Raw browser traces: pikachu/.cache/standup_alignment.json. Native traces:
pikachu/.cache/standup_native_moving_candidate.json. Summary:
pikachu/gate/standup_alignment.json. The original failure is retained in
pikachu/.cache/standup_alignment_moving_failure.json.

Reproduce from the mjswan root, with the template Vite interaction harness on 5178:

```sh
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_standup_physics.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_gate_reference.mjs
```

Source/assets needed by the current XR app are carried into pikachu_xr. The static
build is prepared on gh/pikachu_xr and checked under the /pikachu_xr/ URL prefix.
Native checks use the existing runtime builders with semantic ONNX contract checks;
the checkpoint digest comparison is omitted under the user's instruction.
Physical-headset and disturbance testing remain outside this nominal control fix.


## Publication and live check

- Native code: 6a7333d, pushed to Yueyuanh/mjlab_pikachu robot/pikachu-v038.
- XR source integration: b303e869, pushed to Yueyuanh/mjswan pikachu_xr.
- Static release: 6109ca50, pushed to Yueyuanh/pikachu_xr gh/pikachu_xr.
- Live URL: https://yueyuanh.github.io/pikachu_xr/.
- Build date: 2026-12-11 00:26:19 Asia/Shanghai.
- The committed static release passed the Pages subpath check: 70 required
  references, no browser errors, policy startup and the expected robot controls.
- Fresh HTTPS retrieval confirmed the release summary's source b303e869 and
  pose_hold_s=2.0 in the live orchestrator configuration.
- Local bundled UI, with the V1 skin, completed down/up and 12 further simulation
  seconds of holding: height 0.211423 m, upright 0.999972, no damping or page errors.
- The same full interaction against the live site passed: simulation time 30.62 s,
  height 0.211499 m, upright 0.999975, no damping or page errors. This uses actual
  keyboard commands and normal physics, with reference playback off.
- SSH port 22 was unavailable; the authorized pushes used GitHub SSH on port 443
  without changing repository remote URLs.
- Both source working trees and the static release checkout are clean.

Live UI result: pikachu/gate/standup_live_validation.json. The screenshot remains
an ignored local artifact at pikachu/.cache/standup_site_verified.png.


## Follow-up: moving keyboard F, 2026-12-11

The earlier test wrote velocity values directly and missed a held keyboard key.
F zeroed the speed but retained W/S/A/D/Q/E. Deferred crawl preparation held the
phase at zero, so the normal gate-progress release had not yet fired. The next
keyboard tick resumed acceleration and canceled the pending up request. Native
sim2sim's keyboard stop already clears its held set.

- Follow-up base_commit: 1f836cf0ed1532f67dd2f39a3564b3d53878fc4a.
- Native base_commit: 6a7333dc942ec0f93efa8e7792355f0ada608450.
- spec_read: workspace mjlab/spec/agent-defaults.md, git-management.md,
  evaluation-report.md, experiment-logging.md, video-recording.md,
  evaluation-curves.md; native equivalents plus simulation-safety.md,
  governance.md and templates/run-readme.md.
- F now releases keys synchronously, before writing the posture request. This
  matches the native keyboard transport; actor weights and safety remain intact.
- The focused keyboard regression fails against the previous key handler and
  passes with the release fix, including key repeat and release-ramp behavior.
- Actual keyboard hook plus MuJoCo physics: W, S, A and Q held through F all
  complete up and 44 seconds of replay without damping or stale stand anchors.
- Actual bundled App, skin enabled, W held for four simulation seconds before F:
  the old build resumed 0.375 m/s crawling and canceled up. The corrected build
  completed up, final height 0.211505 m, upright projection 0.999982, no damping.
- Raw browser evidence: pikachu/.cache/keyboard_standup_candidate.json and
  moving_keyboard_baseline.json; summary: pikachu/gate/keyboard_standup_validation.json.
- An early recording attempt was interrupted during browser replay. The final
  four-case replay ran against a complete fixed build and passed all four cases.
- Native full telemetry, force-induced recovery videos and actuator analysis are
  recorded under mjlab_pikachu/logs/rsl_rl/pikachu_v038/sim2sim-gate/standup-lifecycle/.
  Their protocol and results are reported separately from the browser regressions.

## Exclusive crawl preparation correction, 2026-12-11

The user reproduced lost keyboard and button requests while steady crawl and crawl idle alternated. The requested sequence supersedes the earlier idle-pose workaround: immediately preempt to steady CRAWL, own vx=0.05 for exactly 1.00 s, stop and settle, then Up. Velocity input no longer clears pending Up. Keyboard, posture buttons and startup buttons share this preparation; keyboard/XR drive locks cover preparation as well as the transition.

The one-second preparation alone still exposed a browser hip tracking failure around Up phase 0.63 (2.145 rad). Longer zero-speed settling and entry blending failed to resolve it. Up reference speed 0.8 completed the same physics replay with peak tracking 1.162 rad; 0.6 also completed at 0.980 rad. The shared native YAML supplies 0.8 to the browser, gated native runtime and plain sim2sim held reference command. Safety limits remain unchanged. V6 multi-entry and native telemetry evidence is recorded separately from the old 2 s idle-pose protocol.

base_commit: mjswan e563b31f; native validation source a619715; workspace mjlab 513e1beb17c9c9c8210d5384100a80c956e6e1e2. spec_read: agent-defaults, git-management, governance, simulation-safety, experiment-logging, evaluation-report, evaluation-curves, video-recording and run-readme template in the native spec directory; workspace AGENTS/CONVENTIONS and mjswan AGENTS/CONTEXT/context/frontend. Existing actors are retained. Hash checks and full-suite hooks are omitted by explicit user instruction.

The subsequent post-up walking check selects playback 0.6: it completes Up with peak tracking about 0.98 rad and advances 0.783 m during 8 s at vx=0.1. The 0.8 candidate advances only 0.024 m in that window. Protocol v7 records the selected 0.6 rate and retains all earlier failed/slow-response candidates. Up takes approximately 8.37 s; preparation remains exactly 1.00 s at vx=0.05.

Browser fixed-physics validation completed 19 cases (12 input/cycle/walk cases plus all six biped automatic skills and a duplicate-request case). All complete Up, command vx=0.05 for 50 control steps, avoid idle/motion during preparation and keep safety unlatched. The repeated stale-drive case writes another direct Up during preparation, exercising the request latch. The full native v8 matrix uses source fc3f8e3 and removes the inherited training command resampling timer. CSV analysis follows the user's Metrics CSV Dashboard flat-table contract, preserving names, units, missing gait values and measured samples.

A physical browser push/recovery check exposed an additional completion path: Getup returning to CRAWL with no pending Up kept the final vx=0.05 command after its timer expired. Both runtimes now consume a next-frame stop latch. The browser physical 120 N / 0.4 s push triggered a 71.245 degree attitude stop, automatically recovered to CRAWL, issued exactly 50 small-step samples and remained at zero velocity command afterwards. A repeated held-input Up case retained its exact 50-sample preparation. The final native fall batch repeats standing pushes and moving-crawl pushes after this correction.

## Completed correction and delivery

Native E07 validation completed 28 verification cases with 28 passes and 57,100
unique samples. Four earlier fall cases remain explicit comparisons because
their recovery retained vx=0.05. The final batch passes all six physical
fall/recovery cases: four standing push directions and two lateral pushes while
crawling. Plain sim2sim and sim2sim_gate Up timing agrees within one control step.
Full CSVs contain 426 columns for all 23 joints and root, IMU, foot, force and
controller state. All 53 video segments pass recording checks, with 41 covering
verification cases and 12 preserving comparisons.

The actual Metrics CSV Dashboard imported a 1000-sample segment, 442 plotted
series, 23 joints, all 23 assignments from motor_selection.json, and its matching
20 s 1280x720 video. The final HTML report rendered all 36 images without browser
errors and embeds the 53 original video segments. Its motor report separates
simulation effort limits from user-provided rated torque references and records
RMS, peaks, tracking errors, power and time above the reference.

The final bundle dated 2026-12-11T04:55:57+00:00 includes the standalone recovery
stop fix and passes an actual held-W to keyboard-F transition. Both exact static
release refs passed check_pages, including all 70 relative asset references and
browser policy startup under the XR repository path. Release commits:
gh/pikachu_site bd8ff807ba36f379b1487e981c63759122e2f8e2;
gh/pikachu_xr dda99e0d85a519072e47754474976644bf30f549.
The release uses the existing pilot actors, native runtime cb1e5e7 and browser
runtime 194f3c27. Existing hosting configuration and Worker variables are retained.
The Cloudflare pre-push hook includes prohibited digest checks, so publication
uses the exact-ref Pages startup checks, asset size checks and real UI evidence
as its documented replacement. Source-only checks remain scoped to this change.

Evidence entry in the native checkout:
`logs/rsl_rl/pikachu_v038/sim2sim-gate/standup-lifecycle/3-pilot/E07-R02-26-12-11/report/html/index.html`.
Its sibling findings.md summarizes the observed failures; config/publication.json
records public build verification and production deployment identity.
