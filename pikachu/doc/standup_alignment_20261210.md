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
