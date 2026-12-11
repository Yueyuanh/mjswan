# The frontend

`src/mjswan/template/`: TypeScript + React + Vite + three.js + mujoco-wasm, built by `Builder.build()` through `build/frontend.py` ([build.md](build.md)). Skins are in [skins.md](skins.md); what the traced graphs are is in [tracing.md](tracing.md).

## What the browser client does

- Loads the MuJoCo WASM module and steps physics on the main thread against real time, a physics step at a time so the screen gets the poses between two policy steps (`core/engine/controlStep.ts`, mjlab's viewer budget), and yields to the browser (`core/engine/yieldToBrowser.ts`).
- Runs the policy **and every traced MDP term body** via onnxruntime-web's CPU build (`onnxruntime-web/wasm`), all on wasm: the build with WebGPU kernels is a 26.5 MiB wasm, over the 25 MiB per file Cloudflare Pages serves, and for graphs this small WebGPU's upload and download round trip loses anyway. Every inference in the page goes through one queue (`core/onnx/runQueue.ts`): ORT-Web's wasm binding keeps a module-global active-run slot, so overlapping `run()` calls throw even across sessions.
- Renders via three.js (reflections, shadows, Gaussian Splat background).
- Supports WebXR (VR and passthrough AR) through `engine.xr`; the host draws the buttons. Tracked hands join the sim as bodies, compiled in at the next model build after the switch is turned on.
- Keyboard teleop (`src/teleop/`) for a scene whose MDP has a `twist` command: W/S, A/D and Q/E ramp each axis to 75% of its own limit (0.8 s), writing through `engine.commands.set` so the panel's sliders follow; opposing keys cancel an axis. F toggles the pikachu gate's `posture:biped` while it is idle, Z hides the panel, R resets, and a top-left HUD lists the keys while the panel is shown (Z hides both).

F releases held drive keys immediately when requesting a posture change, including
the deferred crawl preparation before the gate phase starts moving. Posture
transitions also clear held drive keys and ignore repeated keydown events; after
the transition a fresh press is required to move again. XR held actions also release
when the gate becomes busy. The host's V038 `GateReference` brakes under the full
biped actor before starting a biped-to-crawl transition. It holds phase at one and
direction at zero, requiring horizontal speed at most 0.06 m/s, angular speed at most
0.2 rad/s and upright tilt within 20 degrees for 0.3 s, with at least 0.6 s braking
to allow the native stand-hold anchor to capture. A five-second timeout cancels to
biped. Every down request observes the stability window, including a stationary
entry, and invalid or unnormalized root quaternions keep the brake engaged.
`GateTwist` shares per-runner busy state so later slider writes cannot reach
an actor during braking or transition. V038 posture requests and deferred settling
run in `ControlStepHook.beforeStep`, before observations advance the gate phase;
`onStep` selects and blends the resulting action after inference. Idle/motion
preemption therefore cannot advance a transition before its request is deferred.
Crawl-to-biped requests preempt idle or motion into steady CRAWL before velocity
commands are considered. Preparation exclusively commands vx=0.05 for 50 control
steps, then stops and checks the shared settle window. Stale velocity cannot cancel
the pending request; duplicate startup requests preserve its timer. No crawl-idle
pose hold is inserted. `pikachu-posture-prepare` locks and releases keyboard/XR
input alongside gate progress, including disposal and reset. The shared V038 YAML
sets Up reference playback to 0.6; Down retains its reference rate. Native gate
and plain sim2sim use that same Up rate. Realignment expiry schedules a stop on
the next control frame, retaining all 50 vx=0.05 samples even when Getup ends in
CRAWL without a pending Up. The browser has no extra up brake. During every up step and at its
handoff, `GateReference` resets stand hold before evaluating the biped teacher.
This mirrors native `GatedController`, so an old standing anchor cannot pull the
rising robot toward a previous location. V0375 retains its existing timing.
The sidebar shows braking and retains cancellation notices until another request
or reset. Fixed-physics replay covers post-up holding, every biped auto skill,
repeated transitions, crawl-to-up requests and post-up walking.
- Reads `manifest.json` to discover projects / scenes / MDPs / policies at runtime; `?project=` / `?scene=` / `?policy=` / `?skin=` take ids (`sanitizeName` = `name2id`, pinned by a shared case table: [document.md](document.md)).
- The skin controls default to showing the skin 0.7 m along world Y beside the robot. X cycles through side by side, skin alone, Xray and robot alone; skin loads are serialized so rapid switches settle on the latest choice. This changes only rendering, not physics.
- Shows the credits of the scene in view in the About dialog (the panel's logo, or `I`): `ControlPanel/CreditsPanel.tsx` lists the manifest's `credits` and `work`, then the engine's own license, fetching a `NOTICE` when the tab opens and a `LICENSE` when asked.

The V038 steady biped mode (including idle and walking) uses an independent
attitude rule from `safety.biped_attitude`; other modes retain the default rule.
Changing attitude rules clears only its debounce timer. Protection damping scales
the original derivative gains by `safety.damping.protection_scale`, without
changing force limits. Shutdown damping uses the original gains. Recovery and
restart restore the original PD parameters; repeated protection steps never
compound the damping multiplier. Native YAML supplies both configuration fields.

## Three layers

```
mjswan             the engine: createEngine. No React, no catalog, no manifest, no fetch.
mjswan/manifest    manifest.json + a byte source → a typed, lazy catalog. Framework-free.
React app          ControlPanel + Loader, a client of the two above. In-repo, built by
                   Python for standalone use and demos; not an npm export.
```

mjswan Cloud builds its own overlay on the first two. The React app is the reference client: it is what proves the engine API is sufficient, so a feature the app needs from the engine goes through the public API.

The SPA startup overlay shows completed preparation steps, decoded download bytes
and active files. `loading_progress.ts` observes only host-owned fetches and retains
no response bytes. Compressed Content-Length is never used as a decoded byte total.
Engine snapshots report completed scene phases after asset resolution, model build,
appearance and policy setup. V038 startup waits for the action/recovery controller
before signaling ready. Synchronous mesh compilation has no fractional progress;
the overlay names that step and advances only at actual completion boundaries.
The overlay reserves fixed rows for the message, filename, step list and hint,
including while those fields are empty. Its card uses a fixed height bounded by
the small viewport height; only the step list scrolls in short windows. Download
updates and compilation hints therefore leave the card's position and size steady.

Scene replacement retires outgoing ONNX sessions before compiling the next model.
V038 cancels unfinished downloads on disposal or failure, skips queued session
creation and releases sessions that finish after cancellation through the ORT queue.
The SPA disposes its engine on a fatal load error and offers a manual page reload.
The 2 GB allocation message describes the WASM build ceiling, not measured website
storage use. Browser storage, WASM allocations and XR render targets have separate
lifetimes; R2 placement does not change their client-side allocation sizes.

## The engine API (`src/engine/`)

The public boundary is bytes in, snapshot out (`engine/types.ts`):

- **The app owns the catalog; the engine runs one simulation.** MuJoCo holds one live model, so "several scenes, policies, splats, motions" is a catalog of loadable options, and the engine exposes verbs that match each switch's real cost: `loadScene` rebuilds the model; `setPolicy`, `setSplat`, `setSkin`, `setMotion` are live. The app knows whether it is switching scene or policy and picks the verb; the engine guarantees the cost. Next / previous are app one-liners over the catalog it holds.
- **It never fetches.** Content arrives as `Bytes` (an `ArrayBuffer`, or a lazy `() => Promise<ArrayBuffer>` loader, which keeps on-demand motion loading). `mjswan/manifest`'s `parseManifest(manifest, byteSource)` turns a `manifest.json` into a lazy catalog, refusing a `format` newer than it knows, and the app owns the fetching. There is no global `fetch` wrapper and no synthetic origin.
- **Overlap independent bytes.** `loadScene` resolves the selected model, policy (network and term graphs), splat (including its collider) and skin concurrently before serializing runtime changes. Motions stay lazy. The SPA preloads the CPU-only ORT WASM when the initial scene has policies, alongside MuJoCo initialization; the URL comes from the same upstream export as ORT's loader. Scenes without policies do not preload it. This adds no engine fetch or scene cache.
- **Instance-scoped, no module globals.** Command state and every per-scene object belong to the `MjswanEngine` instance, and `dispose()` frees exactly what that instance allocated (WASM module, GL context, loops, ONNX sessions, splat). Several engines on one page are supported, bounded by the browser's live WebGL contexts (about 16) and total WASM memory, a budget the host manages.
- **No engine-side scene cache.** A built scene cannot cross the app/engine boundary as data (`mjModel` / `mjData` are embind-bound to *this* engine's WASM module, the three.js resources to *this* GL context), and keeping several fights the non-shrinkable 2 GB WASM heap. The engine rebuilds on each `loadScene`; warm caching is the host's call, as retained bytes or as another engine instance.
- **OOM is the host's to handle.** The engine surfaces it (`loadScene` rejects with `WasmMemoryLimitError`, `state.error` is set) and never reloads the page, which is a host action like fullscreen.
- **Lifecycle**: `createEngine(element, options?)` is async and loads MuJoCo up front, so a host can subscribe and set the camera before the first scene loads. Options: `multithreaded` (a runtime option, importing `mujoco/mt`; needs COOP/COEP), `termSeed`, `handTracking`, `archive` (limits a host applies to a `.mjz` it did not build).
- **Two channels**: promises for request and result (`loadScene` / `setPolicy` / `setSplat` resolve or reject; `setMotion` returns whether it was accepted, so the app can revert its selection), and one immutable snapshot pushed through `subscribe` for state the engine originates (load progress, command values a reset or termination changed, auto-start, Debug Viz, events, what the MDP's terms did, interaction, XR, `termSeed`). A host renders it wholesale (`useSyncExternalStore`) and never demuxes an event taxonomy. The camera pose is deliberately not in it, since it changes every frame: read it with `camera.get()`.
- **Camera**: spherical, in MuJoCo coordinates as `ViewerConfig` is (raw three.js `position` is never exposed). `camera.set()` overwrites the pose, body tracking continues after it, and user drag is always live; `camera.frame()` re-fits to the scene; `camera.setTracking()` is mjviser's "Track camera".
- **Playback**: `play()` / `pause()` / `reset()` (not start / stop: `stop` reads as teardown, which is `dispose()`). `pause()` halts physics while rendering continues; `reset()` is first-class and leaves play / pause alone. Commands are read from the snapshot and written through `engine.commands.set(id, value)` / `trigger(id)`.
- The other namespaces: `graphics`, `debugVis`, `cameraFeeds`, `events`, `mdp`, `interaction`, `xr`, `preview`, and `pick`, plus `captureThumbnail` and `dispose`. `termSeed` goes in and comes back out, to re-run a recorded session (what that does and does not reproduce: [tracing.md](tracing.md)).
- A policy switch is an MDP switch: it restores the model fields the last MDP's events changed, reseeds the term PRNG and runs the new MDP's startup events ([document.md](document.md)).

Rejected for this API: additive controls on a React `mount()` (React stays in the engine's critical path and the CDN bundle); an engine that owns the catalog and next / previous (the app owns the assets, so it owns the catalog); a single opaque `load(everything)` with change detection (a reconciler the app does not need, since it already knows what it is switching).

## The step loop

The step loop follows mjlab's `ManagerBasedRlEnv.step` ordering exactly: forward → command → event → obs → action → physics → term → reset → forward, with **one** `mj_forward` per iteration (`runtime.ts`, `beginControlStep` / `endControlStep`). Do not "optimize" it into a forward after the substeps *and* after the reset. A traced command's update lands asynchronously, so a control step awaits the command manager before reading observations, as mjlab has it before the observation.

The reset chain mirrors `_reset_idx` (`core/engine/resetChain.ts`): `event(mode="reset")` → observation / action reset → command resample, all awaited in config order, then the termination reset. Writes are last-writer-wins by config order, so concurrency would make the result machine-dependent; events before commands is load-bearing, since both write `qpos`. Terminations are awaited every step, so a reset lands on the step it does in mjlab; other traced calls skip a frame rather than block it while a previous run is in flight.

## `src/core/`

`src/core/` mirrors mjlab's layout (`observation/`, `termination/`, `action/`, `event/`, `command/`) plus:

- `onnx/`: `session.ts` (caches split by lifetime), `runQueue.ts`, `graphRefs.ts`, `slotReader/` serving graph inputs from `mjModel` / `mjData` (`indexing.ts` resolves an entity's elements as mjlab's `EntityIndexing` does, `fields/` holds every `EntityData` property as a reader, one file per section of mjlab's `entity/data.py`, `model.ts` resolves an `mjModel` field's elements by name, and `index.ts` dispatches a slot by namespace), `raycast.ts` casting height-scan rays with `mj_ray`, `contact.ts`, and `camera.ts` serving a camera sensor's image, which `scene/sensorCamera.ts` renders with three.js on the layers `scene/layers.ts` assigns per geom group and `scene/cameraFeeds.ts` keeps for mjlab's Camera Feeds (each image for the host's canvases, and viser's frustum in the scene). Batch-1 tensor shapes stay inside `onnx/`; the managers deal in numbers and short arrays.
- `rng.ts` (xoshiro128\*\*, snapshot-able): the one PRNG behind every `rand` input, never `Math.random()`.
- `mdp/`: `operator.ts`, the operator's per-term overrides kept by name and the activity log behind `engine.mdp` (below).
- `policy/`, `scene/`, `xr/` (`handMocap.ts` injects a capsule per hand bone and writes `mocap_pos` / `mocap_quat`; `session.ts` builds each session's options and decides whether a scene can take the hands), and `engine/` (`runtime.ts` step loop and episode step counter, `controlStep.ts`, `yieldToBrowser.ts`, `resetChain.ts`, `viewer_config.ts`).

Each manager is native orchestration around ONNX term bodies:

- `FusedObservation` / `OnnxObservation` / `NativeObservation` / `HistoryObservation`;
- `FusedTermination` / `OnnxTermination` (awaited every step) and `TimeOutTermination` (a pre-format-4 document's native `time_out`);
- `OnnxEvent` + `triggers.ts` + `entityWrite.ts` + `modelWrite.ts` (`ModelFieldDefaults`, one per model; and `modelFieldDr.ts`, a pre-format-5 document's model-field descriptor);
- `OnnxCommand`;
- Action splits as mjlab's does: `ActionManager` runs each term's `process` once per control step (`applyAction.ts`'s native formulas, or a traced term's `OnnxActionProcess`, awaited) and its reset graphs in the reset chain; `applyAction` runs every substep, synchronous, with the ramp, hold, relative target, `commandDelay.ts` and the PD a motor needs. It contains no `await` and no ONNX call ([tracing.md](tracing.md)).

The panel's **Debug Viz** section is mjlab's folder (`core/debugViz/`): **Enabled** (`engine.debugVis.setEnabled`, the URL's `debug`) over one switch per drawing (`engine.debugVis.set`), all on by default as in mjlab's viewers; a drawing shows only while both are on. Command drawings come from each binding's `viz` ([mdp.md](mdp.md)).

## Graphics

`core/scene/graphics.ts` draws a scene as its `graphics` say (`graphicsSettings.ts` holds the settings free of three.js, for the manifest parser): the renderer's tone mapping, exposure and encoding (`applyToRenderer`; MuJoCo's `filmic` is three's custom operator), each geom's `rgba` decoded or as written (`setBaseColor`; the viewer's own fixed colours the same way, in the shader, through `colorAsRgba`), and the lights' shadow switches.

Its `SceneGraphics`, one per model, holds what MuJoCo's classic renderer adds: `mirror.ts` (the reflection, drawn into a texture before the frame and added in the surface's material), `haze.ts`, and the infinite planes of `plane.ts`, wider than the far plane, textured by `GL_OBJECT_PLANE` and moved under the viewer a texture period at a time. Under classic a cube or skybox texture is drawn as stored, as MuJoCo uploads it; under Filament an sRGB sky is decoded on the CPU (`linearCube`), since three tone maps no background it decodes in hardware.

Each loaded scene owns its root geometry, materials, textures and light shadows.
`releaseSceneGraphics` disposes them on every model rebuild, scene switch and final
shutdown; removing the root alone leaves renderer allocations alive. Shared resources
inside one root are disposed once, and the skybox belongs to `SceneGraphics`, including
while passthrough hides it. There is no scene cache. Allocation errors retain their
cause and describe this WASM build's 2 GB ceiling without claiming measured usage.

`asSensor` draws a camera sensor's pass as mujoco_warp reads the model: `rgba` as written, sRGB textures raw (a second upload), no reflection or haze, shadows by `use_shadows`, and the whole model, what the viewer hides included (`SeeThrough.asOwn` puts the robot back). `lights.ts` gives shadow maps MuJoCo's frustum, and `scene.ts` gives the model back the `stat.extent` the viewer's parked bodies stretch. The panel's **Graphics** section (`ControlPanel/GraphicsSection.tsx`) drives `engine.graphics` and copies the change as a `set_viewer` call; a host's override lasts until the next `loadScene`.

## Interaction, pick and preview

The SPA sidebar uses in-flow section buttons and fluid input rows. Its scroll area
only scrolls vertically, with content width inherited from the panel; fixed-width
children would overflow the glass border and add a horizontal scrollbar. The 24 rem
panel is clamped to viewport margins. Scroll height is measured after the header and
applied in CSS pixels so Mantine's root-font scaling does not shrink it a second time.

When the host HTML supplies a `mjswan-build-date` meta tag, the sidebar shows its
timestamp above Reset, formatted in Asia/Shanghai with seconds and an explicit
UTC+8 label. The Pikachu site stamps this tag for each complete site build, even
when the frontend bundle is reused; loading or refreshing a page preserves it.

### Frosted glass UI style

The UI uses Apple-inspired frosted glass: floating translucent surfaces, a cool
neutral palette, fine bright edges, restrained blue accents and soft depth.
`src/index.css` owns the surface treatments; `AppTheme.ts` owns component defaults
and typography. `core/xr/wristPanel.ts` paints the related immersive appearance.
These files are the implementation reference when reusing the style elsewhere.

| Element | Current values |
| --- | --- |
| Light panel | `linear-gradient(145deg, rgba(250,252,255,.88), rgba(237,244,253,.76))` |
| Dark panel | `linear-gradient(140deg, rgba(42,49,63,.82), rgba(27,33,46,.72))` |
| Panel blur | `blur(30px) saturate(160%)` |
| Tutorial blur | `blur(36px) saturate(150%)` |
| Light panel edge | `1px solid rgba(255,255,255,.62)` |
| Dark panel edge | `1px solid rgba(255,255,255,.20)` |
| Light panel shadow | `0 20px 60px rgba(22,35,60,.18)` plus a white inset top edge |
| Outer / section / input / button radius | `22px` / `14px` / `9px` / `12px` |
| Tutorial radius | `28px` |
| Light section / input fill | White at `.24` / `.56` alpha |
| Dark section / input fill | White at `.035` / `.065` alpha |
| Muted text, light / dark | `#58697d` / `#b4c0d2` |
| Accent | Mantine blue; `#3189ee` for visible keyboard focus |
| Button transition | Background and shadow, `150ms ease` |

**Composition and text.** Keep the content or 3D scene dominant, with controls in
one floating sidebar. Its width is `24rem`, clamped to viewport margins. Keep the
header outside the vertical scroller and use fluid rows with `min-width: 0`.
Use lightly tinted inset sections, minimal dividers and no nested drop shadows.
Section margins are `8px 10px`; section toggles use `10px 12px` padding. Prefer
system typography: `-apple-system`, `BlinkMacSystemFont`, `SF Pro Text`, `PingFang SC`,
`Microsoft YaHei`, Inter, sans-serif. Section labels are about `.8rem` at weight
600; tutorial titles are `27px`, weight 650, line-height 1.3. Compact controls use
short labels; Chinese instructions use full sentences and comfortable line spacing.

**State and interaction.** Use blue for the primary action, a subtle light fill on
hover, and a visible focus outline for keyboard operation. Communicate progress
with a fill and text, and preserve cancellation feedback until another request or
reset. Use warm warning colors for Stop and cancellation messages. Keep saturated
colors limited to meaningful actions and state. The existing reduced-transparency
mode replaces translucent surfaces with solid `#f0f4fa` or dark `#242c3b`.

**Immersive variant.** The menu is a Poké Ball disc with radius `.18m` open and
`.045m` folded. Its red upper half, white lower half, dark equator and circular
center button are painted by `core/xr/pokeball.ts` onto a CanvasTexture. Eight
outer sectors, page selection and Stop remain available when expanded. Labels
stay English and tutorial text stays Chinese. The center chevron folds or expands
the disc. DOM backdrop blur remains limited to webpage surfaces. Preserve the
physical size, input release rules and deliberate one-second Exit hold.

The following independent CSS reproduces the main light surface in another app.
Use semantic button and input elements inside it; preserve the host app's text and
focus colors. The class names are illustrative and do not require Mantine.

```css
:root {
  --glass-surface: linear-gradient(145deg, rgba(250,252,255,.88), rgba(237,244,253,.76));
  --glass-edge: rgba(255,255,255,.62);
  --glass-section: rgba(255,255,255,.24);
  --glass-input: rgba(255,255,255,.56);
  --glass-muted: #58697d;
}

.glass-surface {
  box-sizing: border-box;
  min-width: 0;
  border: 1px solid var(--glass-edge);
  border-radius: 22px;
  background: var(--glass-surface);
  -webkit-backdrop-filter: blur(30px) saturate(160%);
  backdrop-filter: blur(30px) saturate(160%);
  box-shadow: 0 20px 60px rgba(22,35,60,.18), inset 0 1px 0 rgba(255,255,255,.9);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", Inter, sans-serif;
}

.glass-section {
  min-width: 0;
  margin: 8px 10px;
  border: 1px solid rgba(90,115,145,.12);
  border-radius: 14px;
  background: var(--glass-section);
}

.glass-input {
  min-width: 0;
  border: 1px solid rgba(100,125,160,.2);
  border-radius: 9px;
  background: var(--glass-input);
}

@media (prefers-reduced-transparency: reduce) {
  .glass-surface {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: #f0f4fa;
  }
}
```

**Reusable design brief.** Build a calm Apple-inspired frosted glass interface with
cool off-white translucent panels, 30px backdrop blur, fine white borders, soft
shadows and 22px outer corners. Group controls into quieter 14px inset sections.
Use system fonts, dark readable text, restrained blue accents, clear focus states
and brief progress feedback. Keep the main content visible and scroll controls
vertically. Adapt the palette for dark mode. For XR, use a left-hand-back Poké Ball
menu with English labels, a center fold button, visible Stop and Chinese onboarding.

### Immersive left-hand menu

`engine.xr.setPanel` installs host-owned radial pages and press/release callbacks.
`core/xr/wristPanel.ts` anchors the disc three centimetres above the left hand back.
`wristPose.ts` derives either hand's frame from the wrist and index/pinky proximal knuckles,
without depending on a vendor's joint rotation convention. The dorsal normal must
face the head, with visibility hysteresis; a palm-facing or untracked left hand
hides it and releases input. Turning the palm toward the head also folds the menu
and dismisses its spatial guide, so turning back restores only the small ball. The SPA starts folded, with no head-relative fallback.
The center folds or expands it, and page switch and Stop remain inside. Right-index touch or session `selectstart`/`selectend` operates
them. Handedness comes from connected input sources, never controller indices.
Vision Pro transient pointers can follow the persistent hands in `inputSources`;
their target ray selects the dock without accessing continuous eye gaze. Input
tracking loss, input removal, session blur/end, folding and page changes release
held controls. The right physics hand parks while it operates the panel.

Session blur hides the panel while preserving its page, open state and guide.
Right tracking loss releases input while the left-hand menu remains visible. An 80 ms filter
smooths wrist motion; near a touch or during selection the menu stays fixed relative
to the observer rig. Wrist motion beyond 20 cm or 0.6 radians releases the selection. Virtual
locomotion moves it with the rig. Direct touch must approach from at least 4 cm in front of the panel;
appearing inside it or crossing from behind cannot press. `holdSeconds` delays a
button's callback and draws progress; release, target loss or tracking loss cancels
the hold. The SPA's `Hold Exit` requires one second.

`harness-wrist.html` is a development-only desktop preview of the same `WristPanel`
and SPA page definitions, with synthetic tracking loss, wrist noise, distance and
mouse-driven direct touch or transient selection. It does not simulate the headset
OS, eye tracking or robot physics and is excluded from the SPA build. Browser E2E
checks use it to exercise the actual input and pose state machine.

The SPA owns robot command names in `teleop/xrTeleop.ts`, using the keyboard's speed
fraction, ramp and crawl limits. Reference playback rejects physical robot commands.
Keyboard ramp writes stop during XR. `xr.move` moves the virtual observer, and
`xr.recenter` places it 0.9 m in front of the tracked body's heading in opaque VR.
The SPA requests physical hands on entry, aligns the skin with the robot for XR,
and restores desktop skin placement and the hand switch on exit. Observer height
offsets are bounded and terrain grounding keeps the eyes above the ground.

`HandMocap.bind` reserves an unused collision bit, adds it only to existing collision
geoms' affinities, and assigns it to hand types with zero affinity. It recomputes
the body filter masks too. This supports scenes with `contype=0, conaffinity=1`
without enabling visual geoms, hand self-contact or any new scene-to-scene pair.
Hands park outside a visible XR session. Pinching during contact arms the shared
grab weld; loss of the palm pose releases it. Recenter releases holds before moving
the rig, so a teleport cannot pull a held robot across the scene. These viewer-only
changes leave shipped models, policies and the desktop's original contact pairs intact.
`MjData.contact` returns an owned copy of the entire contact vector. Read one
snapshot per hand update and delete both its row handles and the vector in `finally`
blocks. Repeating the getter for every row leaks native memory during ordinary foot
contacts, eventually exhausting the 2 GB WASM heap. The hand tests and Pikachu fetch
browser test check 12,000 repeated contact updates with bounded memory.

On VR capability detection the SPA enables available hand tracking once, respecting
later manual changes, expands the WebXR section and shows a Chinese quick-start dialog.
Entering a session still requires the browser's user gesture. The folded menu only
appears on a tracked left hand back. Chinese onboarding stays available before entry;
the development harness can also request a hand-anchored spatial guide.
Button labels remain English. The sidebar and tutorial use system fonts, rounded
translucent surfaces and CSS backdrop blur (with dark and reduced-transparency variants);
XR canvases use generated artwork and edge highlights without a scene-blur render pass.

Actions includes `Skin view`, calling the same SPA callback as the X key: beside,
skin only, Xray and robot only. Entry starts XR in an aligned view with matching UI
state; exit restores the saved desktop view. Choosing beside inside XR deliberately
shows a separate avatar with no physics, while the robot retains its collision shapes.

### Pikachu sky backgrounds

`pikachu/skybox/` contains eight 4096 x 2048 panoramas converted from the native
`sim2sim_gate --v038` library with upstream `mjlab.viewer.viser.skybox.panorama`.
Field photographs retain Humus's CC BY 3.0 attribution; Miramar retains hipshot's
original attribution terms. `pikachu.browser.sync_skyboxes` regenerates images and
the catalog without changing policies. `pikachu.browser.main` copies the directory
into the static site; XR development proxies `/skybox/` to its data server.

The SPA fetches this catalog for Pikachu projects and owns selection through
`teleop/useSkyboxes.ts`. The desktop Skybox section and two immersive Sky pages
share that choice, defaulting to black. `engine.graphics.setBackground` receives
bytes or null for black. `SceneBackground` owns one selected texture across model
loads, rejects stale async loads, releases replaced textures and hides the override
for passthrough. SceneGraphics keeps its own original sky and uses haze only with
that sky. `photoGround.ts` shares the selected texture with ground-plane materials,
using the native viewer's world-anchored equirectangular projection from 1.6 m above
the plane origin. It draws photo colours with robot shadows, disables the model's
mirror for the photo floor, restores checker materials for Black/AR and temporarily
restores original materials for policy camera sensors. Material clones are disposed
on model replacement; the background owns the shared texture. Ground collision,
friction, lights and policy inputs are unchanged.

Two directories under `src/core/` are viewer-only, outside any MDP, and neither reaches Python, the manifest or the `.swn` document:

- `interaction/`: the pointer's view, pull, push and grab modes behind one `InteractionManager`, the only writer of `xfrc_applied`, and `pick.ts`, the `mj_ray` behind `engine.pick`. While the loop is halted, every mode but View reports unavailable (`unavailableReason`) and its presses go to the camera: each acts through the physics step, so a drag would draw an arrow and move nothing.
- `grab/`: `weldHold.ts`, the weld hold the pointer and the tracked hands share, each with its own trigger.

**`engine.pick(clientX, clientY)`** gives a host what lies under a point of the canvas, in client CSS pixels as a `PointerEvent` gives them, so the host need not copy the engine's camera projection. It casts **MuJoCo's** ray, not three.js's: it answers as the simulation would, for an infinite plane (drawn as a clip-space quad a three.js ray cannot meet) and a height field alike, and it sees nothing that is only drawn (the mode gizmos, the preview, a skin, a splat). It casts against the groups the viewer draws (0 to 2), so it never lands on a collision-only geom no one sees, and unlike the pointer modes it counts the world body's geoms, since the floor is where most things are put. A hit carries `point` and `normal` (MuJoCo world axes, the normal turned to face the camera), `geom`, `body`, and the geom itself: `name`, `type`, `size`, `rgba` as drawn, `pos` and `quat`.

**`engine.preview`** draws one primitive geom that is not in the model and is never simulated: `show({ type, size, pos, quat?, rgba?, handles?, replaces? })` with `type` one of `plane`, `sphere`, `capsule`, `ellipsoid`, `cylinder`, `box` and MuJoCo's `size` for it. It lives in `scene/preview.ts` and is built by the same code as the model's geoms (`scene/primitive.ts`), so what a host previews is what it would add. It is parented to the three.js scene, as the mode gizmos are: a scene load keeps it, `camera.frame()` does not frame it, the pointer modes skip it, and it casts a shadow. `show` again moves and reshapes it, rebuilding geometry only for a new type or size; `hide()` removes it.

- **Handles** (`scene/previewHandles.ts`, the math in MuJoCo's axes): `'size'` puts an arrow on each spatial size entry along the geom's own axes; dragging moves the face under it and the opposite face stays, and where the entry sets the height too (a sphere's or capsule's radius) the bottom stays, so a geom resting on something keeps resting there; a half-size stops at 5 mm. `'turn'` puts a ring about each of the geom's own axes; Shift snaps to 15 degrees. `'move'` puts an arrow along each *world* axis, since the position it changes is written in them. Handles are drawn a fixed size on screen and over everything; a press on a handle is the preview's (taken on the window's capture phase, before the pointer modes and the camera), any other press is theirs, so the camera still orbits while a geom is on show.
- `preview.onChange(listener)` reports the preview as a drag changes it, and once more with `done` on release. The engine changes only the preview: what to write to the model, and when, is the host's, so a geom is not simulated (and the model not rebuilt) while it is being sized.
- `preview.hit(x, y)` says whether the preview or a handle is under a point, since `pick` does not see the preview. `replaces: geom` hides the model's meshes for that geom while the preview stands in for it; the id belongs to the loaded model, so a scene load ends the stand-in.
- Hosts feature-detect by version: `pick` and `preview` arrive in 0.12.4; `hit`, `onChange`, `handles`, `replaces` and a hit's geom fields in 0.12.5; `handles: 'move'` in 0.12.6 (an older engine draws rings for it).
- Not done: a preview of a mesh or of several geoms, moving it by dragging its body, resizing or turning along the world's axes, any of this in XR.

### XR fetch prop

`engine.xr.setFetchTool(config)` accepts OBJ and PNG bytes, robot root/carry body and head joint
names, a posture-specific body-frame quaternion, and host callbacks for velocity
commands, availability, reset and recenter. The engine never
fetches prop assets or knows Pikachu command names. `teleop/pokeballFetch.ts` owns
those details, command bounds, gate/reference exclusions and manual cancellation.
`pikachu.browser.main` copies `assets/pokeball/` into `/pokeball/`; the XR dev server
proxies that directory. Menu opening, folding, page changes, sky/skin selection and
observer movement preserve automation and never write robot velocities. The panel
only releases its own held controls; explicit Stop, robot driving and posture/reset
requests call `xr.cancelFetch()`. That operator cancellation leaves a visible ball
on the ground, available to summon again. Scene/session teardown clears the prop.
Physical hand suppression for menu input does not disable the fetch tool's updates.

`core/xr/fetchMotion.ts` handles gesture dwell/hysteresis, filtered tracked release
velocity, bounded ballistic arcs and sampled ground routes. The right thumb/middle
pinch closes at 28 mm for 150 ms and releases at 36 mm for 30 ms. Release retains
recent swing velocity for 180 ms, including a short slowdown before the fingers
open; a 0.65 m/s horizontal speed gate and at least 55 mm of directed hand travel
within 280 ms preserve gentle opening and tracking jitter as a hold. Arming clears
earlier motion, so summoning cannot donate velocity to the throw. A more clearly
closed neighbouring finger blocks only new arming. Once armed, relaxed ring/pinky
fingers never erase the throw. Missing nonessential fingertips do not hide the ball.
Isolated thumb/pinky and thumb/ring pinches held for 600 ms reset simulation and
recenter the view respectively, including while paused. Reset shortcuts require
all relevant tips and a fresh opening before each action. Normal fetch cancellation
leaves their latch intact to prevent repeated resets. Tracking gaps and observer
teleports reset throw arming. Velocity uses palm movement in XR reference space,
rotated into the scene on release, excluding virtual observer locomotion.

The held ball rests 48 mm from the palm center toward its palm normal. Center and
orientation use wrist and proximal knuckles; metacarpal-base joints sit near the
wrist and are unsuitable as a palm center. The model's upper hemisphere follows
the palm normal, and summon rings stay small and parallel to the palm. A fresh
left fingertip/palm approach dismisses only a held ball after leaving an 11 cm
clearance. It clears the prop, allowing a new summon, and leaves in-flight fetches
alone. Initial overlap and tracking recovery cannot dismiss it immediately.
`handHints.ts` briefly labels the right fingers when the hand back faces the head
and lies near the view center. Labels attach to the tracked knuckles with short
leaders, fade after 2.2 s and require looking away for 350 ms before repeating.
Palm-facing, missing-hand or hidden sessions hide them. Textures and line buffers
are allocated once and disposed with the tool. Continuous eye tracking is unused.
`handFeedback.ts` overlays the tracked right thumb/middle/ring/pinky tip spheres,
with yellow partial dwell rings, green armed/completed gestures and a 500 ms red
rejected-release flash. It reads the gesture recognizers' own progress, remains
available after labels fade and hides immediately on tracking/session loss.
Sphere and ring resources live with the tool; no per-frame geometry is allocated.

The landing stays at least 1 m from the head's ground projection and within 4.7 m;
a 9 cm bounce adds no horizontal travel. A valid gentle outward release receives
enough horizontal speed for a 1.1 m throw, retaining its measured direction.
Near-owner landings and mostly vertical releases keep the ball in the palm.
`fetchTool.ts` draws the original 9 cm OBJ, flight arc, route, impact rings and a
clickable handoff cue. Navigation ramps forward/yaw commands and brakes near each
goal. Pickup and carrying hover over `robot/head_yaw_link`, at least 28 cm above
that body and, with a skin, 18 cm above its world bounds so the ears stay clear.
Handoff retains the hover position.
Return routes target 0.55 m from the observer along the pickup approach. This
direction stays fixed while the owner looks around; owner translation retargets
only after 10 cm. Straight validated routes steer toward their endpoint, with
zero forward command during large turns, and stop within 13 cm of the return goal.
A separate `aligning` phase
turns toward the observer, requiring heading error under 0.22 radians, horizontal
speed under 0.1 m/s and angular speed under 0.18 rad/s for 400 ms before handoff.
Moving away or changing heading withdraws the handoff before it accepts input.
The Pikachu host supplies a 1.4-radian body-frame pitch correction in crawl, including
the standalone crawling scene. Runtime uses that frame for heading and fall checks;
the native crawl stance intentionally tilts the root body. No robot joints are
rotated by this correction. It accepts only continuous gentle ground, stops on blocked routes, falls,
pause, session visibility loss, 7 s without progress or a 45 s navigation timeout.
Pickup is a visual attachment after stopping, not a learned grasp or a new physics
body. Existing policy weights, observations and robot collision geometry stay intact.

Held props aim only the configured pitch/yaw position-action targets, through the
actor's existing PD and effort limits. Targets are rate-limited, bounded by model
joint ranges with a margin, and kept near the actor's initial balanced head pose.
Target smoothing integrates from the previous target, because a target following
measured position would remove the PD error needed to support the head's weight.
The debug collector records fetch phase changes, rejected releases and left-touch dismissal reasons.

## Operator overrides: `engine.mdp`

A browser episode ends on the step a termination fires, as mjlab's does, and the reset puts the robot back before anyone sees why. `engine.mdp` lets whoever watches switch a termination or event term off, change what follows a termination's firing, or trigger an event by hand, and reports what each term did (`core/mdp/operator.ts`, driven from `runtime.ts`, `TerminationManager` and `EventManager`; `core/mdp/freezeTimer.ts` ends a timed freeze). A scene's `term_defaults` (`SceneHandle.set_term_defaults`, format 11) are where every term starts instead of mjlab's. The SPA's panel draws it in its **MDP** section (`ControlPanel/MdpSection.tsx`, between Scene and Graphics, folded at first): per termination a switch, a lamp beside the name while its condition holds, and Reset / Delay / Freeze, the wait typed in milliseconds into a box that fills as it runs (`∞ ms` for a freeze until reset); per event a switch (none for a manual term) and a trigger, off while a manual term's `disabled_when` schedule runs.

| | Off (`enabled: false`) | What follows a firing (`onFire`) | `trigger(name)` |
|---|---|---|---|
| termination | still evaluated and reported, never ends the episode | `'reset'`: at once, mjlab's. `{ delay: d }`, up to 60 s (`MAX_DELAY_S`): `d` of episode time after the condition turned true, whatever it does meanwhile. `'freeze'`: the simulation pauses on that step until a reset; `{ freeze: d }`, for `d` of wall time, then the reset and play | |
| reset event | no write at the reset; its `min_step_count_between_reset` gate is left as if it had not fired | | the write lands mid-episode: at once while paused, else at the end of the control step |
| interval event | the schedule stops: the same switch as `engine.events.setArmed` | | as a reset event's; the timer is left alone |
| manual event | no switch | | the same as `engine.events.fire` |

Startup events are not listed: they have run before anyone could reach them.

- **A delay or a freeze, never both**: `onFire` is one value. A held termination is latched at the step it fires: a condition that clears does not cancel it, turning the term off does, and a new delay re-times it from its firing. A freeze keeps the frame the term fired on until a reset ends it and plays: `play`, which lands the reset it owes, `reset()`, lifting the freeze (the term switched to a reset or a delay, or `clear()`), or a timed freeze's end, which calls `reset()` itself. The panel has no Play, so the last three are how its viewer resumes. A timed freeze counts wall time, since the episode clock stands still while paused; a new length is counted from when it froze, and a host's `pause()` cancels it. A freeze pauses only on a firing, so a held term switched to a freeze (or to a reset) resets on the next step. Off and a freeze combine: the simulation pauses where the term fires and plays on without a reset.
- **Triggers wait for the step's end while the loop runs** (`pendingTriggers`), where interval events write, after the reset chain; while paused they land at once. An event graph runs one call at a time, so a trigger still in flight when the reset chain fired the same term would drop the reset's write. A dropped call reports nothing (`OnnxEvent.fire` returns whether it ran).
- **One clock, episode time**: `episode_length_buf × timestep × decimation`, the counter the traced graphs read. It stands still while paused and runs slower than the wall clock when the browser falls behind, so a delay is the same simulated span on any machine.
- **Overrides are the viewer's, kept by name**: keyed by kind and term name for the engine's life, across resets, policy switches and model rebuilds, so turning `bad_orientation` off once holds for every checkpoint of a run. A name the loaded MDP lacks is kept for the next one that has it. A scene's `term_defaults` sit under them (`TermOverrides.setDefaults`): a term starts there, `engine.mdp.clear()` returns there, and a term is `changed` only while it differs from its default. Nothing the operator does reaches the document, the URL or the manifest. With no override and no default every verdict and every write lands when mjlab's would; the rollout parity test holds the terminations' verdicts to mjlab's.
- **Replay**: overrides change the trajectory, and an event switched off draws nothing from the term PRNG, so a recorded `termSeed` replays a session only with the same overrides.
- **What the terms did**: the snapshot's `mdp` carries each term's override and this episode's record (a termination's `active`, `firedAt` and `resetAt`; an event's `firedAt`), `pendingReset` (the soonest held reset), `frozenBy` (the term whose freeze paused the simulation, with `resumesAt` for a timed one) and `activity`, the last 32 things any term did, each with its episode, episode time and a sequence number to key on. The runtime notifies at most every 100 ms (`MDP_NOTIFY_MS`) and never inside a step, and keeps notifying while a reset is held, so a host's countdown moves.

Rejected: a delay on an event (no viewer question needs a write held past its trigger), a tracking command's motion seek, speed and stop, and turning the policy off. Observation noise and delay, and a viewer-set actuator delay, are not operations on a running MDP and stay out of `engine.mdp`.

## Builds

Multi-threaded mode (`Builder(mt=True)`) requires COOP/COEP headers; the builder writes a `_headers` file (Netlify / Cloudflare Pages / Vercel) and a service-worker script (required for GitHub Pages).

The template has three Vite build outputs, all written to `template/dist/`; `npm run build` runs all of them.

- **SPA** (`vite.config.ts`, `npm run build:spa`): the standalone app the Python `Builder` assembles. Entry `src/index.tsx`. Without `MJSWAN_MT=1`, `mujoco/mt` resolves to `src/engine/mujocoMtStub.ts`, so it ships one MuJoCo build. It writes `dist/THIRD_PARTY_LICENSES.md`, the license of every package in its bundle: the package's own `LICENSE`, or `licenses/<package>/LICENSE` for one that publishes none, and the build fails when neither exists. The library build bundles a subset of these packages and writes no list of its own, since it runs second into the same `dist/`.
- **Library** (`vite.lib.config.ts`, `npm run build:lib`): a single self-contained ESM `dist/mjswan.js` exposing `createEngine(element, options?)` (entry `src/engine/index.ts`), consumed by mjswan Cloud from a CDN. No React or Mantine. Every dependency is bundled (no bare imports) and the MuJoCo / ONNX WASM is emitted into `dist/assets/`, referenced via `new URL('./assets/x.wasm', import.meta.url)`. Vite lib mode force-inlines those WASM as base64; a `generateBundle` plugin extracts them back out, recognizing each by content digest so it keeps its upstream basename, as mjswan Cloud's loader expects. The SPA build names files the same way into the same directory, so identical bytes land on one path instead of shipping 40 MiB twice; only `mjswan.js` sits at the root, addressed from outside as the npm entry. `src/core/onnx/ortEnv.ts` points `ort.env.wasm.wasmPaths` at ORT's copy, so a host serving `dist/` fetches nothing third-party. `vite.wasm.ts` carries the sources and the ORT assumptions this rests on.
- **Manifest** (`vite.manifest.config.ts`): `dist/manifest.js`, the `mjswan/manifest` catalog parser as a standalone CDN-loadable ESM.

One npm package, `mjswan`, with subpath exports: `mjswan` (the engine), `mjswan/manifest` (the parser), and the TypeScript base classes below. No monorepo split.

## Plugins: custom TypeScript terms

A term that cannot be traced can be written as a TypeScript class and named by a `*Binding`'s `ts_src` ([mdp.md](mdp.md)). That code is author code, and the rules around it are about where it may run.

**Delivery: runtime plugins, never a rebuilt engine.** `build/frontend.py` bundles the author's terms with esbuild into a standalone ESM, `assets/plugins.js` beside the engine, exporting constructors grouped by kind: the `EnginePlugins` shape (`observations`, `terminations`, `events`, `commands`). The app imports it before the first scene and hands it to the engine with the content (`SceneInput.plugins` for scene-scoped events, `PolicyInput.plugins` for the rest), which registers them instance-scoped. They ride with the content that declares the terms, not with `createEngine`: one engine loads many scenes and switches policies live, so an engine-wide set would stop a `setPolicy` from bringing terms of its own. The engine bundle is never rebuilt, so the SPA stays project-independent and cacheable, and only a custom-TS build needs Node for this step. The plugin module's `import 'three'` resolves to `src/engine/plugin-three-shim.cjs`, which reads the engine's own three.js instance (`globalThis.__mjswanThree`, set in `src/engine/index.ts`), so `instanceof` and shared scene objects work across the two modules; the engine module must load first. The module ships with the engine, not in the document, which is why a custom-TS `.swn` cannot be served on its own ([document.md](document.md)).

**Imports: subpath exports to TypeScript source.** Author terms import base classes as `mjswan/observation`, `mjswan/event`, `mjswan/termination`, `mjswan/command`, `mjswan/math`, `mjswan/scene`, … (`package.json` `exports`, listed in `template/README.md`). These point at `.ts` source under `src/core/`, not compiled `.d.ts`, so:

- `src/core` must stay in the npm `files` array, or the subpath targets are missing from the published package;
- a consumer needs a bundler that handles TypeScript (Vite and esbuild do; plain `tsc` does not), and gets full IntelliSense from an ordinary `npm install -D mjswan`;
- a new public base class needs a subpath in `exports` and its file under `src/core/`, both in the template.

This is an npm self-reference: author code names the package it extends, never a path into it. An author outside the repository resolves the names through the installed package's `exports`; the plugin build resolves the same names by reading `exports` and passing each subpath to esbuild as an alias, so the map is never duplicated in Python.

Rejected: relative imports into the template (they resolve only inside it and break IntelliSense for authors outside the repository); a separate `@mjswan/types` package (a third package to keep in step with PyPI and npm releases, for nothing the self-reference does not give); a hand-maintained alias table in the Python build (it would drift from `exports`).

**Security: effects, not code.** The danger in author code is its *capabilities* (network, DOM, the host page's origin authority), not that it is code. Pure computation is safe however much of it there is; resource abuse (a loop that never ends) is a separate, budget-shaped problem, and correctness (NaNs) is not a security problem at all. A traced ONNX graph is data run by a fixed runtime, so it falls on the effect-free side. Arbitrary TypeScript does not, and whether a given script is effect-free is undecidable, so:

- Custom TS is a **permanent, trusted-only** capability, kept because it lets mjswan follow new research before mjswan can trace it. Local `mjswan view` / `serve`, mjlab use and the in-repo app load and register it.
- The manifest's top-level `uses_custom_js` lets a consumer enforce a no-author-code policy with one read. **mjswan Cloud rejects such builds** (`publish` refuses them locally first, [cloud.md](cloud.md)): it renders untrusted documents in one shared engine, where author code would run with the platform's origin authority.
- Rejected: sandboxing author code on Cloud as CodePen does. The threat is client-side (XSS-class, in a viewer's browser, never server-side), and CodePen's answer brings a permanent isolation burden (a separate origin, iframe sandbox, strict CSP, resource limits, ongoing vigilance) for something incidental to rendering a trained simulation. Also rejected: a QuickJS-in-WASM interpreter, a heavier trusted surface and slower per step. If Cloud ever needs arbitrary terms without an mjswan change, the structural route is author code compiled to a WASM module instantiated with an empty import object (it cannot name an effect, so one that needs one fails to instantiate) under a fuel and memory budget; nothing like it is built.

## Pikachu local XR diagnostics

The separate local `pikachu/browser/xr_sync.py` service uses the sibling
`mjlab_pikachu` environment's existing `websockets` package. HTTPS/WSS on 8447 serves
the built SPA with an observer flag, plus the same scene assets. It does not inject
the diagnostic publisher into the observer. Origin-checked `/publish` sockets relay
bounded JSON poses to `/watch`; each observer has one replaceable pending pose.
XR publishers take priority. Watcher connections control publisher demand and closing
all observers stops snapshots. Nothing is recorded or added to published assets.

The local collector supplies a WSS bridge and `teleop/xrSync.ts` sends `readScenePose`
at up to 30 Hz, skipping buffered sends. `App.tsx` supplies catalog selection and sky
metadata. The engine's transport-free pose API copies qpos, the existing left-eye
world/projection matrices and fetch-tool visuals. `applyScenePose` requires a paused
matching model, forwards its pose and refreshes render state. It runs no physics steps
or policy inference. The observer explicitly clears `buildScene`'s default policy
before loading, so it fetches no policy graphs. Skin/sky changes are serialized and
only the newest waiting packet is kept during loads. Follow mode preserves the eye's
projection with aspect-ratio letterboxing; free mode keeps OrbitControls available.
Disconnection preserves the last pose. Menus and finger overlays are outside this
observer's current payload; ball, marker, paths, pulses and handoff label are included.

Pikachu WebXR development uses `pikachu_xr`. Local headset diagnostics are owned
by `pikachu/browser/xr_debug.py` and `xr_debug.js`, outside the reusable engine.
The HTTPS server injects the collector into an existing build in memory, before
startup, and stores JSONL outside the served directory. Logging starts at the
bare HTTPS root, with no debug query parameter required. It observes XR session
requests and events, plus head pose and wrist/fingertip tracking availability at
2 Hz, without changing the app's reference space. Uploads use bounded batches,
same-origin JSON requests and a bounded retry queue. Client UTC, elapsed time,
sequence numbers and server receipt UTC support matching a system headset
recording to the log's video marker. System view recording owns passthrough video;
the collector captures no images. Keys and logs stay in ignored local cache paths.
See [the local debugging guide](../pikachu/doc/xr_debug.md).

The same debug process starts a read-only HTTP preview on port 8446
(`--mirror-port 0` disables it). `xr_mirror.py` retains only the newest bounded JPEG
in memory; `/watch` renews a three-second viewer lease and `/frame` reads that image.
The injected collector polls demand and provides `window.__pikachuXrMirror` only
locally. The SPA's `teleop/xrMirror.ts` uses `captureThumbnail` at up to 8 Hz and
640 px while demanded, with one capture/upload in flight. Closing the viewer
expires demand and stops capture. Failed uploads do not stop the scene. Active XR
frames take priority over desktop publishers. Images never enter diagnostic logs.

In XR, `captureThumbnail` lazily owns `xr/viewCapture.ts`'s reusable render target,
pixel buffer and canvas. It renders the same scene from the left eye's world pose
and projection with XR dispatch disabled, reads that target, and restores target,
viewport, scissor, shadow updating and XR state in `finally`. The compositor's
framebuffer and passthrough camera are never read. The target is disposed with the
engine. Normal desktop thumbnail behavior stays unchanged. The preview therefore
shows virtual scene motion and the XR viewpoint, not visionOS's camera composite.
Copy the eye's existing `matrixWorld` directly: WebXRManager composes the observer
rig into unparented eye cameras, so `getWorldPosition` / `getWorldQuaternion` would
rebuild their matrices without that rig and mutate the headset's camera state.
The viewer labels XR left-eye and desktop sources. The browser check covers rig
translation, rotation and recentering, asymmetric projection and unchanged eye matrices.
The private target uses three.js's `isXRRenderTarget` display-output convention
and the renderer's output color space, preserving per-material tone mapping and
encoding. The browser check compares it with direct display pixels and exercises
state restoration after a thrown render.

The debug server gzip-compresses compressible assets between 1 KiB and 32 MiB
only when their encoded size shrinks. ZIP models, photos and skin archives keep
their existing encoding. Static assets use `no-cache` plus weak metadata ETags
(nanosecond modification time and size), allowing 304 reuse while detecting
same-second rebuilds. The HTML entry and diagnostics keep `no-store`. There is no
retained Python asset cache or service worker. Port 8445 inherits these headers
for assets proxied from 8443; Vite continues to own source-module HMR.

`pikachu/browser/xr_setup.py` serves the HTTP setup entry on port 8444. Its root
page links to a CA-only installation profile and the HTTPS app. It builds the
profile from the current public DER certificate on startup and serves it with
Apple's configuration-profile MIME type, avoiding stale generated profiles and
manual filename entry. It exposes only the setup page and profile, with no file
directory serving or private-key access.

`pikachu/browser/xr_dev.mjs` runs the existing template Vite config over HTTPS on
port 8445 for live frontend work. It reuses local certificates and proxies the
manifest, project data, reference library, built plugins and diagnostic endpoints
to the static debug server on 8443. The proxy verifies the backend CA and preserves
the frontend Host for origin-checked log writes. Source modules use Vite HMR;
engine edits can reload the app and end XR. Runtime plugins and robot data keep
their build workflow. File watching polls every 300 ms because the workstation's
inotify quota is exhausted. No build output or policies are rewritten by this entry.
Repeated startup probes `/__xr_dev/status` over verified HTTPS before initializing
Vite. Matching root, data directory and backend port reuses the running service;
other occupants or configurations fail concisely. Port selection stays strict.

## Pikachu policy composition

`pikachu/gate/` composes the biped, crawl, down-transition and up-transition actors
into one ONNX policy. Each actor's normalized action becomes an absolute joint
target before native `gated_action` blends the targets. The browser advances one
robot simulation; `browser/gate_observation.ts` keeps the posture phase, reference
anchors and previous target used to construct the actors' observations. During a
transition, velocity commands and gait phase inputs are zeroed. The graph consumes
148 shared-state values for V0375 or 154 for V038 Pilot, including its stand-hold
channels. These custom bindings are delivered through the existing plugin system.

## Kinematic reference poses

`SceneInput.startPaused` loads a scene without starting the physics or policy loop.
`engine.setKinematicPose` writes a complete named reference pose to a paused model,
then forwards MuJoCo and refreshes the render snapshot. The root quaternion is xyzw.
The Pikachu site uses one catalog project per robot profile (V038 Pilot and V0375),
selected by Robot version at the top of the sidebar. Each project's Reference scene
uses its own robot model and `reference/<project-id>/` JSON library. Leaving reference
mode reloads that project's gate; changing version ends playback before loading the
new robot. Camera and skin display choices carry across the reference toggle.

V038 Pilot's browser binding mirrors native stand-hold anchor capture, timing and yaw
coordinates. Its gate adds six hold channels to the shared physical state, uses the
actual deterministic custom actor including residuals, follows each clip's duration,
and resets the hold anchor after an upward transition. V0375 retains its existing
observation layout and phase timing. Native qualification remains recorded separately
from browser compatibility checks; known pilot failures are not relabeled as passed.
V038 Pilot's composed gate uses native `sim2sim_gate.gating.gated_action` with
`endpoint_mix=0.5`, equivalent to `--v038-pilot --endpoint-mix 0.5`. During a
transition the endpoint weight is `0.5 * abs(2*p - 1)**2`; at rest the steady
endpoint output is used directly. V0375 keeps `endpoint_mix=1.0`. Gate cache keys
include the native gating implementation to invalidate exports when it changes.
The panel and keyboard share `teleop/crawlLimits.ts`: V038 Pilot uses +/-0.5 on
each crawl axis (m/s for translation, rad/s for yaw), including the standalone crawl
scene and gate binding. This user-selected preview range exceeds the native validated
ranges and needs new native validation before promotion. V0375 keeps +/-0.3.
Reference-library requests ignore stale responses after a robot version switch.
Pikachu builds use the sibling `mjlab_pikachu` checkout and its environment, with
`PYTHONPATH=src:../mjlab_pikachu/src` selecting both local source trees. The older
`../mjlab` checkout lacks V038 Pilot; pilot sync reports the loaded mjlab path and
the correct launch command if that module is missing.
