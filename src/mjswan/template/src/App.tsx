import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import ControlPanel, { motionOptions } from './ControlPanel';
import { theme } from './AppTheme';
import { LoadingProvider, useLoading } from './contexts/LoadingContext';
import { Loader } from './components/Loader';
import { fetchWithProgress, type DownloadUpdate } from './loading_progress';
import { signalReady, signalError } from './core/utils/readySignal';
import { createEngine } from './engine';
import type { CommandDescriptor, EnginePlugins, MjswanEngine, MjswanEngineState, SceneInput, SkinInput } from './engine';
import { parseManifest, sanitizeName, type Catalog, type ProjectCatalog, type ByteSource } from './manifest';
import type { MdpHandlers } from './ControlPanel/MdpSection';
import { TeleopHud } from './teleop/TeleopHud';
import { useKeyboardTeleop } from './teleop/keyboardTeleop';
import { isEditableElement } from './teleop/keys';
import { nextSkinView, type SkinView } from './teleop/skinView';
import { installXrTeleop } from './teleop/xrTeleop';
import { installPokeballFetch } from './teleop/pokeballFetch';
import { installXrMirror } from './teleop/xrMirror';
import { installXrSync, type SyncContent } from './teleop/xrSync';
import { useSkyboxes } from './teleop/useSkyboxes';
import { useV038Controller } from './teleop/useV038Controller';
import { V038FloatingHud } from './ControlPanel/FsmSection';
import {
  applyUrlState,
  DEBUG_PARAM,
  MANIFEST_PARAM,
  PANEL_PARAM,
  pluginModuleUrl,
  POLICY_PARAM,
  PROJECT_PARAM,
  SCENE_PARAM,
  SKIN_PARAM,
  XRAY_PARAM,
} from './urlState';
import './App.css';

/** The engine's Debug Viz switch that `?xray=` keeps. */
const XRAY_SWITCH = 'xray';

/** Stable empties, so the teleop hook does not see a new array every render. */
const NO_COMMANDS: readonly CommandDescriptor[] = [];
const NO_VALUES: Readonly<Record<string, number>> = {};

function besideSkin(input: SkinInput): SkinInput {
  const offset = input.config.offset ?? [0, 0, 0];
  return { ...input, config: { ...input.config, hide_robot: false, hide_tendons: false, offset: [offset[0], offset[1] + 0.7, offset[2]] } };
}

function paramFlag(param: string): boolean {
  return new URLSearchParams(window.location.search).get(param) !== '0';
}

/** Lazy fetch of a build-relative asset path against the SPA base URL. */
function makeByteSource(base: string, report: (update: DownloadUpdate) => void): ByteSource {
  return (relPath) => async () => {
    const url = `${base}${relPath}`.replace(/([^:])\/{2,}/g, '$1/');
    return fetchWithProgress(url, report);
  };
}

async function loadCatalog(base: string, report: (update: DownloadUpdate) => void): Promise<Catalog> {
  const params = new URLSearchParams(window.location.search);
  const override = params.get(MANIFEST_PARAM);
  const manifestUrl = override
    ? new URL(override, window.location.href).toString()
    : `${base}manifest.json`.replace(/([^:])\/{2,}/g, '$1/');
  const bytes = await fetchWithProgress(manifestUrl, report, { cache: 'no-store' });
  return parseManifest(new TextDecoder().decode(bytes), makeByteSource(base, report));
}

/**
 * Resolve a `?project=` / `?scene=` / `?policy=` / `?skin=` value against the entries'
 * ids. The query is sanitized too, so a hand-typed display name still lands, but nothing
 * matches on the raw name.
 */
function pickById<T extends { id: string }>(
  items: T[],
  query: string | null,
  fallback: T | undefined,
): T | undefined {
  if (!query) return fallback;
  const wanted = sanitizeName(query);
  if (!wanted) return fallback;
  return items.find((i) => i.id === wanted) ?? fallback;
}

function AppContent() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [initialSceneReady, setInitialSceneReady] = useState(false);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [sceneName, setSceneName] = useState<string | null>(null);
  const [policyName, setPolicyName] = useState<string | null>(null);
  const [motionName, setMotionName] = useState<string | null>(null);
  const [splatName, setSplatName] = useState<string | null>(null);
  const [skinName, setSkinName] = useState<string | null>(null);
  const [skinEnabled, setSkinEnabled] = useState(true);
  const [skinBeside, setSkinBeside] = useState(() => new URLSearchParams(window.location.search).get(XRAY_PARAM) !== '1');
  const lastSkinRef = useRef<string | null>(null);
  const skinQueueRef = useRef<Promise<void>>(Promise.resolve());
  const skinRequestRef = useRef(0);
  const [debugVisEnabled, setDebugVisEnabled] = useState(() => paramFlag(DEBUG_PARAM));
  const [panelVisible, setPanelVisible] = useState(() => paramFlag(PANEL_PARAM));
  const [showTeleopHud, setShowTeleopHud] = useState(true);
  const [groundFriction, setGroundFriction] = useState(0.8);
  const [xray, setXray] = useState(() => new URLSearchParams(window.location.search).get(XRAY_PARAM) === '1');
  const viewRef = useRef({ enabled: true, beside: new URLSearchParams(window.location.search).get(XRAY_PARAM) !== '1', xray: new URLSearchParams(window.location.search).get(XRAY_PARAM) === '1' });
  const [engineState, setEngineState] = useState<MjswanEngineState | null>(null);
  const [referenceEnabled, setReferenceEnabled] = useState(false);
  const [referenceNames, setReferenceNames] = useState<string[]>([]);
  const [referenceName, setReferenceName] = useState<string | null>(null);
  const [referencePlaying, setReferencePlaying] = useState(true);
  const referenceSwitch = useRef(false);
  const referenceActive = useRef(false);
  const gateSnapshot = useRef<MjswanEngineState | null>(null);
  const referenceElapsed = useRef(0);


  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MjswanEngine | null>(null);
  const xrProjectRef = useRef(projectName);
  xrProjectRef.current = projectName;
  const xrSceneRef = useRef(sceneName);
  xrSceneRef.current = sceneName;
  const xrWasActive = useRef(false);
  const xrPreviousHands = useRef(false);
  const xrHandDefaultApplied = useRef(false);
  const xrDesktopSkin = useRef<SkinView | null>(null);
  const xrCycleSkin = useRef<() => void>(() => {});
  const teleop = useKeyboardTeleop(
    engineRef,
    engineState?.commands ?? NO_COMMANDS,
    engineState?.commandValues ?? NO_VALUES,
    projectName,
  );
  const mdpHandlers = useMemo<MdpHandlers>(
    () => ({
      onTermination: (name, patch) => engineRef.current?.mdp.terminations.set(name, patch),
      onEvent: (name, enabled) => engineRef.current?.mdp.events.set(name, { enabled }),
      onTrigger: (name) => engineRef.current?.mdp.events.trigger(name),
      onClear: () => engineRef.current?.mdp.clear(),
    }),
    [],
  );
  // Author custom-MDP terms (trusted contexts only). Passed to both scene and
  // policy inputs; the engine registers each kind at the relevant load.
  const pluginsRef = useRef<EnginePlugins | null>(null);
  const { showLoading, hideLoading, setLoadingMessage, progress } = useLoading();

  useEffect(() => {
    if (!error) return;
    engineRef.current?.dispose();
    engineRef.current = null;
    setEngineState(null);
    hideLoading();
    signalError();
  }, [error, hideLoading]);

  const base = import.meta.env.BASE_URL || '/';
  const liveEngine = engineRef.current;
  useEffect(() => {
    if (liveEngine) return installXrMirror(liveEngine);
  }, [liveEngine]);
  const hasPikachu = Boolean(catalog?.projects.some((p) => p.id.startsWith('pikachu_')));
  useEffect(() => {
    if (!liveEngine || !hasPikachu) return;
    return installPokeballFetch(liveEngine, () => xrProjectRef.current, () => xrSceneRef.current, () => referenceActive.current, base);
  }, [liveEngine, hasPikachu, base]);
  const skybox = useSkyboxes(liveEngine, Boolean(catalog?.projects.some((p) => p.id.startsWith('pikachu_'))), base);
  const syncContent = useRef<SyncContent>(null!);
  syncContent.current = { project: sanitizeName(projectName ?? ''),
    scene: referenceEnabled ? 'reference' : sanitizeName(sceneName ?? ''),
    skin: skinEnabled && skinName ? sanitizeName(skinName) : null,
    beside: skinBeside, xray: xray && (engineState?.debugVisEnabled ?? true), skybox: skybox.value };
  useEffect(() => {
    if (liveEngine) return installXrSync(liveEngine, () => syncContent.current);
  }, [liveEngine]);
  useEffect(() => {
    if (!liveEngine) return;
    return installXrTeleop(liveEngine, () => xrProjectRef.current, () => referenceActive.current,
      () => xrCycleSkin.current(), { options: skybox.options, select: skybox.select });
  }, [liveEngine, skybox.options, skybox.select]);

  const withPlugins = useCallback((input: SceneInput): SceneInput => {
    const plugins = pluginsRef.current;
    if (!plugins) return input;
    input.plugins = plugins;
    if (input.policy) input.policy.plugins = plugins;
    return input;
  }, []);

  // ── load the catalog + pick the initial selection from the URL query ──────
  useEffect(() => {
    showLoading('Loading…');
    let cancelled = false;
    loadCatalog(base, progress.download)
      .then(async (cat) => {
        if (cancelled) return;
        // Trusted-only: load the author plugin ESM before the first scene so the
        // engine has the custom terms at registration time.
        const url = pluginModuleUrl(base, cat.pluginsPath, window.location.search, window.location.href);
        if (url) {
          pluginsRef.current = (await import(/* @vite-ignore */ url)) as EnginePlugins;
        }
        if (cancelled) return;
        progress.stage(1, 'Starting physics engine…');
        const params = new URLSearchParams(window.location.search);
        const project = pickById(cat.projects, params.get(PROJECT_PARAM), cat.projects[0]);
        const scene = pickById(project?.scenes ?? [], params.get(SCENE_PARAM), project?.scenes[0]);
        const policy = scene
          ? pickById(scene.policies, params.get(POLICY_PARAM), scene.policies.find((p) => p.default) ?? scene.policies[0])
          : undefined;
        const motion = policy?.motions.find((m) => m.default) ?? policy?.motions[0];
        // An empty `?skin=` is the menu's None.
        const skinId = params.get(SKIN_PARAM);
        setSkinEnabled(skinId !== '');
        viewRef.current.enabled = skinId !== '';
        const skin = skinId === '' ? undefined : pickById(scene?.skins ?? [], skinId, scene?.skins[0]);
        setCatalog(cat);
        setProjectName(project?.name ?? null);
        setSceneName(scene?.name ?? null);
        setPolicyName(policy?.name ?? null);
        setMotionName(motion?.name ?? null);
        setSplatName(scene?.splats[0]?.name ?? null);
        setSkinName(skin?.name ?? null);
        lastSkinRef.current = skin?.name ?? null;
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        hideLoading();
        signalError();
      });
    return () => { cancelled = true; };
  }, []);

  const project = useMemo(
    () => catalog?.projects.find((p) => p.name === projectName) ?? catalog?.projects[0] ?? null,
    [catalog, projectName],
  );

  const sceneEntry = useMemo(
    () => project?.scenes.find((s) => s.name === sceneName) ?? null,
    [project, sceneName],
  );

  const v038Active = Boolean(
    project?.id === 'pikachu_v038_pilot' &&
    sceneEntry?.name === 'Gated posture transition' &&
    !referenceEnabled,
  );
  const v038 = useV038Controller(liveEngine, v038Active, base, progress.download, setError);

  const handleGroundFrictionChange = useCallback((mu: number) => {
    setGroundFriction(mu);
    engineRef.current?.setGroundFriction(mu);
  }, []);

  useEffect(() => {
    if (liveEngine && v038Active) {
      liveEngine.setGroundFriction(groundFriction);
    }
  }, [liveEngine, v038Active, groundFriction]);

  // ── create the engine once, load the initial scene, subscribe to state ────
  useEffect(() => {
    const container = containerRef.current;
    if (!catalog || !sceneEntry || !container) {
      return;
    }
    const preload = sceneEntry.policies.length ? document.createElement('link') : null;
    if (preload) {
      preload.rel = 'preload';
      preload.as = 'fetch';
      preload.type = 'application/wasm';
      preload.crossOrigin = 'anonymous';
      preload.href = ortWasmUrl;
      document.head.append(preload);
    }
    let disposed = false;
    (async () => {
      showLoading('Loading MuJoCo…');
      const engine = await createEngine(container, {
        multithreaded: __MUJOCO_MT__,
      });
      if (disposed) {
        engine.dispose();
        return;
      }
      engineRef.current = engine;
      engine.subscribe(setEngineState);
      // Set once: the engine keeps it across scene and policy loads.
      engine.debugVis.setEnabled(debugVisEnabled);
      try {
        progress.stage(2, 'Downloading robot and policy assets…');
        setLoadingMessage('Loading scene…');
        const input = await sceneEntry.buildScene({
          policy: sceneEntry.policies.find((p) => p.name === policyName)?.id ?? null,
          splat: sceneEntry.splats.find((s) => s.name === splatName)?.id ?? null,
          skin: sceneEntry.skins.find((s) => s.name === skinName)?.id ?? null,
        });
        if (input.skin && viewRef.current.beside) input.skin = besideSkin(input.skin);
        await engine.loadScene(withPlugins(input));
        if (motionName) await engine.setMotion(motionName);
        setInitialSceneReady(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        hideLoading();
        signalError();
      }
    })().catch((err) => {
      if (disposed) return;
      setError(err instanceof Error ? err.message : String(err));
      hideLoading();
      signalError();
    });
    return () => {
      disposed = true;
      preload?.remove();
      engineRef.current?.dispose();
      engineRef.current = null;
    };
    // Recreate only when the catalog itself changes; scene switches are verbs.
  }, [catalog]);

  // ── mirror engine loading state into the overlay ──────────────────────────
  useEffect(() => {
    if (!engineState) return;
    if (!initialSceneReady) {
      if (engineState.loadingProgress) progress.stage(2 + engineState.loadingProgress.completed,
        engineState.loadingMessage ?? 'Preparing scene…');
    }
    if (engineState.loading) {
      showLoading(engineState.loadingMessage ?? 'Loading…');
    } else if (!engineState.error && initialSceneReady && (!v038Active || v038?.snapshot.fsm.ready)) {
      hideLoading();
    }
    if (engineState.error) {
      setError(engineState.error.message);
      hideLoading();
      signalError();
    }
  }, [engineState, showLoading, hideLoading, initialSceneReady, v038Active, v038?.snapshot.fsm.ready, progress]);

  useEffect(() => {
    if (!initialSceneReady) return;
    const failure = v038?.snapshot.fsm.loadError;
    if (failure) { setError(failure); hideLoading(); signalError(); return; }
    if (v038Active && !v038?.snapshot.fsm.ready) {
      progress.stage(6, 'Preparing actions and recovery controls…');
      return;
    }
    progress.stage(7, 'Ready');
    hideLoading();
    signalReady();
  }, [initialSceneReady, v038Active, v038?.snapshot.fsm.ready, v038?.snapshot.fsm.loadError, progress, hideLoading]);

  // ── mirror the live selection into the address bar ────────────────────────
  // Not a write per call site: each one pins whatever its own closure still holds.
  useEffect(() => {
    if (!catalog) return;
    // URL values are ids, but the UI state holds display names, so look each one up.
    const proj = catalog.projects.find((p) => p.name === projectName);
    const scene = proj?.scenes.find((s) => s.name === sceneName);
    const skins = scene?.skins ?? [];
    const search = applyUrlState(window.location.search, {
      // Pin ?project only once more than one exists (single-project builds stay clean).
      project: catalog.projects.length > 1 ? (proj?.id ?? null) : null,
      scene: scene?.id ?? null,
      policy: scene?.policies.find((p) => p.name === policyName)?.id ?? null,
      skin: skins.length ? (skins.find((s) => s.name === skinName)?.id ?? '') : null,
      panel: panelVisible,
      debug: debugVisEnabled,
      xray: xray && skins.length > 0,
    });
    const url = `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', url);
  }, [catalog, projectName, sceneName, policyName, skinName, panelVisible, debugVisEnabled, xray]);

  // The engine lists the switch only while a skin hides the robot: set it each time it
  // appears, so `?xray=1` holds from the first skin that has it.
  const xrayListed = engineState?.debugVis.some((d) => d.id === XRAY_SWITCH) ?? false;
  useEffect(() => {
    if (xrayListed) engineRef.current?.debugVis.set(XRAY_SWITCH, xray);
  }, [xray, xrayListed]);

  const loadScene = useCallback(async (scene: ProjectCatalog['scenes'][number]) => {
    const engine = engineRef.current;
    if (!engine) return;
    const policy = scene.policies.find((p) => p.default) ?? scene.policies[0];
    const motion = policy?.motions.find((m) => m.default) ?? policy?.motions[0];
    const splat = scene.splats[0] ?? null;
    const skin = skinEnabled ? (scene.skins.find((s) => s.name === lastSkinRef.current) ?? scene.skins[0] ?? null) : null;
    setSceneName(scene.name);
    setPolicyName(policy?.name ?? null);
    setMotionName(motion?.name ?? null);
    setSplatName(splat?.name ?? null);
    setSkinName(skin?.name ?? null);
    if (skin) lastSkinRef.current = skin.name;
    showLoading(`Loading scene "${scene.name}"…`);
    try {
      skinRequestRef.current++;
      await skinQueueRef.current;
      const input = await scene.buildScene({ policy: policy?.id, splat: splat?.id ?? null, skin: skin?.id ?? null });
      if (input.skin && skinBeside) input.skin = besideSkin(input.skin);
      await engine.loadScene(withPlugins(input));
      if (motion) await engine.setMotion(motion.name);
    } catch (err) {
      console.error('Failed to load scene:', err);
    } finally {
      hideLoading();
    }
  }, [showLoading, hideLoading, withPlugins, skinBeside, skinEnabled]);

  const referenceScene = project?.name.startsWith('Pikachu ')
    ? project.scenes.find((scene) => scene.name === 'Reference') : undefined;
  const referenceBase = `${base}reference/${project?.id}/`;
  useEffect(() => {
    let cancelled = false;
    setReferenceNames([]);
    setReferenceName(null);
    if (!referenceScene) return;
    fetch(`${referenceBase}index.json`).then((response) => {
      if (!response.ok) throw new Error(`Reference library: ${response.status}`);
      return response.json() as Promise<string[]>;
    }).then((names) => {
      if (cancelled) return;
      setReferenceNames(names);
      setReferenceName(names.includes('stand_idle') ? 'stand_idle' : names[0] ?? null);
    }).catch((error) => { if (!cancelled) console.error('Reference library failed:', error); });
    return () => { cancelled = true; };
  }, [referenceBase, referenceScene]);

  const switchReference = useCallback(async (enabled: boolean) => {
    const engine = engineRef.current;
    if (!engine || !referenceScene || !sceneEntry || referenceSwitch.current) return;
    referenceSwitch.current = true;
    const camera = engine.camera.get();
    const viewState = engine.getState();
    showLoading(enabled ? 'Loading reference…' : 'Restoring robot control…');
    try {
      if (enabled) {
        gateSnapshot.current = engine.getState();
        const skin = skinEnabled ? (referenceScene.skins.find((s) => s.name === skinName) ?? referenceScene.skins[0]) : undefined;
        const input = await referenceScene.buildScene({ skin: skin?.id ?? null });
        if (input.skin && skinBeside) input.skin = besideSkin(input.skin);
        input.startPaused = true;
        await engine.loadScene(withPlugins(input));
        referenceActive.current = true;
        setReferenceEnabled(true);
        referenceElapsed.current = 0;
        setReferencePlaying(true);
      } else {
        referenceActive.current = false;
        setReferenceEnabled(false);
        await loadScene(sceneEntry);
      }
      engine.camera.set(camera);
      engine.camera.setTracking(viewState.camera.tracking);
      engine.graphics.set(viewState.graphics);
    } catch (error) {
      console.error('Reference mode switch failed:', error);
      referenceActive.current = false;
      setReferenceEnabled(false);
      await loadScene(sceneEntry);
    } finally {
      referenceSwitch.current = false;
      hideLoading();
    }
  }, [referenceScene, sceneEntry, skinEnabled, skinName, skinBeside, showLoading, hideLoading, withPlugins, loadScene]);

  useEffect(() => {
    if (!referenceEnabled || !referenceName) return;
    let cancelled = false;
    let animation = 0;
    let start = 0;
    type Frame = { root_pos: number[]; root_quat: number[]; joint_pos: Record<string, number> };
    fetch(`${referenceBase}${encodeURIComponent(referenceName)}.json`).then((response) => {
      if (!response.ok) throw new Error(`Reference motion: ${response.status}`);
      return response.json() as Promise<{ fps: number; keyframes: Frame[] }>;
    }).then((clip) => {
      if (cancelled || !clip.keyframes.length || !(clip.fps > 0)) return;
      const draw = (time: number) => {
        if (cancelled || !referenceActive.current) return;
        if (!start) start = time - referenceElapsed.current;
        if (referencePlaying) referenceElapsed.current = time - start;
        const frame = Math.floor(referenceElapsed.current * clip.fps / 1000);
        if (referencePlaying && frame >= clip.keyframes.length) {
          const index = referenceNames.indexOf(referenceName);
          const next = referenceNames[(index + 1) % referenceNames.length];
          referenceElapsed.current = 0;
          if (next && next !== referenceName) {
            setReferenceName(next);
            return;
          }
          start = time;
        }
        engineRef.current?.setKinematicPose(clip.keyframes[Math.min(frame, clip.keyframes.length - 1)]);
        if (referencePlaying) animation = requestAnimationFrame(draw);
      };
      animation = requestAnimationFrame(draw);
    }).catch((error) => console.error('Reference motion failed:', error));
    return () => { cancelled = true; cancelAnimationFrame(animation); };
  }, [referenceBase, referenceEnabled, referenceName, referenceNames, referencePlaying]);

  const handleSceneChange = useCallback(async (value: string | null) => {
    const scene = project?.scenes.find((s) => s.name === value);
    if (scene) await loadScene(scene);
  }, [project, loadScene]);

  const handleProjectChange = useCallback(async (value: string | null) => {
    const next = catalog?.projects.find((p) => p.name === value);
    if (!next) return;
    if (referenceSwitch.current) return;
    referenceActive.current = false;
    setReferenceEnabled(false);
    referenceElapsed.current = 0;
    gateSnapshot.current = null;
    setProjectName(next.name);
    if (next.scenes[0]) await loadScene(next.scenes[0]);
  }, [catalog, loadScene]);

  const handlePolicyChange = useCallback(async (value: string | null) => {
    const engine = engineRef.current;
    const policy = sceneEntry?.policies.find((p) => p.name === value) ?? null;
    setPolicyName(value);
    const motion = policy?.motions.find((m) => m.default) ?? policy?.motions[0];
    setMotionName(motion?.name ?? null);
    if (!engine) return;
    showLoading(value ? `Loading policy "${value}"…` : 'Clearing policy…');
    try {
      const input = policy ? await policy.build() : null;
      if (input && pluginsRef.current) input.plugins = pluginsRef.current;
      await engine.setPolicy(input);
      if (motion) await engine.setMotion(motion.name);
    } catch (err) {
      console.error('Failed to load policy:', err);
    } finally {
      hideLoading();
    }
  }, [sceneEntry, showLoading, hideLoading]);

  const handleMotionChange = useCallback(async (value: string | null) => {
    const engine = engineRef.current;
    const previous = motionName;
    setMotionName(value);
    if (!engine) return;
    showLoading(value === null ? 'Clearing motion…' : `Loading motion "${value}"…`);
    try {
      const accepted = await engine.setMotion(value);
      if (!accepted && value !== null) setMotionName(previous);
    } catch (err) {
      console.error('Failed to load motion:', err);
    } finally {
      hideLoading();
    }
  }, [motionName, showLoading, hideLoading]);

  const handleSplatChange = useCallback(async (value: string | null) => {
    const engine = engineRef.current;
    const splat = value === null ? null : sceneEntry?.splats.find((s) => s.name === value) ?? null;
    setSplatName(value);
    if (!engine || (value !== null && !splat)) return;
    showLoading(value === null ? 'Removing splat…' : `Loading splat "${value}"…`);
    try {
      await engine.setSplat(splat ? await splat.build() : null);
    } catch (err) {
      console.error('Failed to load splat:', err);
    } finally {
      hideLoading();
    }
  }, [sceneEntry, showLoading, hideLoading]);

  const handleSkinChange = useCallback((value: string | null, beside = viewRef.current.beside) => {
    const engine = engineRef.current;
    const activeScene = referenceEnabled ? referenceScene : sceneEntry;
    const skin = value === null ? null : activeScene?.skins.find((s) => s.name === value) ?? null;
    setSkinName(value);
    setSkinEnabled(value !== null);
    if (value !== null) lastSkinRef.current = value;
    const request = ++skinRequestRef.current;
    if (!engine || (value !== null && !skin)) return;
    skinQueueRef.current = skinQueueRef.current.then(async () => {
      if (request !== skinRequestRef.current) return;
      showLoading(value === null ? 'Removing skin…' : `Loading skin "${value}"…`);
      try {
        const input = skin ? await skin.build() : null;
        if (request !== skinRequestRef.current) return;
        await engine.setSkin(input && beside ? besideSkin(input) : input);
        if (request === skinRequestRef.current) engine.debugVis.set(XRAY_SWITCH, viewRef.current.xray);
      } catch (err) {
        console.error('Failed to load skin:', err);
      } finally {
        hideLoading();
      }
    });
  }, [sceneEntry, referenceScene, referenceEnabled, showLoading, hideLoading]);

  const xrActive = engineState?.xrSessions.some((session) => session.active) ?? false;
  const vrAvailable = engineState?.xrSessions.some((session) => session.id === 'vr') ?? false;
  const xrHandsAvailable = engineState?.handTracking?.available ?? false;
  useEffect(() => {
    if (!vrAvailable) xrHandDefaultApplied.current = false;
    if (vrAvailable && xrHandsAvailable && !xrHandDefaultApplied.current) {
      xrHandDefaultApplied.current = true;
      engineRef.current?.xr.setHandTracking(true);
    }
  }, [vrAvailable, xrHandsAvailable]);
  const setSkinView = useCallback((enabled: boolean, beside: boolean, through: boolean) => {
    const previous = viewRef.current;
    viewRef.current = { enabled, beside, xray: through };
    setSkinBeside(beside);
    setXray(through);
    if (through && !debugVisEnabled) {
      setDebugVisEnabled(true);
      engineRef.current?.debugVis.setEnabled(true);
    }
    if (!enabled && skinName) lastSkinRef.current = skinName;
    const value = enabled ? (skinName ?? sceneEntry?.skins.find((s) => s.name === lastSkinRef.current)?.name ?? sceneEntry?.skins[0]?.name ?? null) : null;
    if (enabled !== previous.enabled || (enabled && beside !== previous.beside)) handleSkinChange(value, beside);
    else engineRef.current?.debugVis.set(XRAY_SWITCH, through);
  }, [debugVisEnabled, handleSkinChange, sceneEntry, skinName]);

  const cycleSkinView = useCallback(() => {
    if (!sceneEntry?.skins.length) return;
    const next = nextSkinView(viewRef.current);
    setSkinView(next.enabled, next.beside, next.xray);
  }, [sceneEntry, setSkinView]);
  xrCycleSkin.current = cycleSkinView;

  useEffect(() => {
    if (xrWasActive.current === xrActive) return;
    xrWasActive.current = xrActive;
    if (xrActive) {
      xrDesktopSkin.current = { ...viewRef.current };
      // Keep the XR view state consistent with the skin's physical alignment.
      const view = viewRef.current;
      if (view.enabled && view.beside) setSkinView(true, false, view.xray);
    } else {
      const view = xrDesktopSkin.current;
      xrDesktopSkin.current = null;
      if (view) setSkinView(view.enabled, view.beside, view.xray);
      engineRef.current?.xr.setHandTracking(xrPreviousHands.current);
    }
  }, [xrActive, setSkinView]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'KeyX' || event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || !sceneEntry?.skins.length) return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (isEditableElement(target) && !(target instanceof HTMLInputElement && target.type === 'checkbox')) return;
      event.preventDefault();
      cycleSkinView();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sceneEntry, cycleSkinView]);

  const handleDebugVisChange = useCallback((id: string, enabled: boolean) => {
    if (id === XRAY_SWITCH) {
      setSkinView(true, enabled ? false : viewRef.current.beside, enabled);
      return;
    }
    engineRef.current?.debugVis.set(id, enabled);
  }, [setSkinView]);

  const handleDebugVisEnabledChange = useCallback((enabled: boolean) => {
    setDebugVisEnabled(enabled);
    if (!enabled && viewRef.current.xray) {
      viewRef.current.xray = false;
      setXray(false);
    }
    engineRef.current?.debugVis.setEnabled(enabled);
  }, []);

  const handleCameraFeedAttach = useCallback(
    (id: string, canvas: HTMLCanvasElement) =>
      engineRef.current?.cameraFeeds.attach(id, canvas) ?? (() => {}),
    [],
  );

  const handlePanelVisibleChange = useCallback((visible: boolean) => {
    setPanelVisible(visible);
  }, []);

  const options = useCallback(
    <T extends { name: string }>(items: T[]) => items.map((i) => ({ value: i.name, label: i.name })),
    [],
  );

  if (error) {
    return (
      <MantineProvider theme={theme} defaultColorScheme="auto">
        <div className="app">
          <div className="hud hud-error">
            <h1 className="hud-title">mjswan</h1>
            <p className="hud-message">{error}</p>
            <button type="button" onClick={() => window.location.reload()}>Reload page</button>
          </div>
        </div>
      </MantineProvider>
    );
  }

  return (
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <div className="app">
        <Loader />
        {panelVisible && teleop.available && showTeleopHud && !v038 && (
          <TeleopHud
            held={teleop.held}
            vx={teleop.vx}
            vy={teleop.vy}
            vz={teleop.vz}
            hasPosture={teleop.hasPosture}
            biped={teleop.biped}
            transitioning={teleop.transitioning}
            onClose={() => setShowTeleopHud(false)}
          />
        )}
        {panelVisible && v038 && (
          <V038FloatingHud
            visible={panelVisible}
            teleopCard={
              teleop.available && showTeleopHud ? (
                <TeleopHud
                  held={teleop.held}
                  vx={teleop.vx}
                  vy={teleop.vy}
                  vz={teleop.vz}
                  hasPosture={teleop.hasPosture}
                  biped={teleop.biped}
                  transitioning={teleop.transitioning}
                  embedded
                  onClose={() => setShowTeleopHud(false)}
                />
              ) : null
            }
            fsm={v038.snapshot.fsm}
            safety={v038.snapshot.safety}
            showFsm={v038.showFloatingFsm}
            showSafety={v038.showFloatingSafety}
            onCloseFsm={() => v038.setShowFloatingFsm(false)}
            onCloseSafety={() => v038.setShowFloatingSafety(false)}
          />
        )}
        {catalog && sceneEntry && (
          <ControlPanel
            skybox={skybox.options.length ? skybox : undefined}
            v038={v038}
            showTeleopHud={showTeleopHud}
            onShowTeleopHudChange={setShowTeleopHud}
            groundFriction={groundFriction}
            onGroundFrictionChange={handleGroundFrictionChange}
            visible={panelVisible}
            onVisibleChange={handlePanelVisibleChange}
            projects={options(catalog.projects)}
            projectValue={project?.name ?? null}
            projectLabel={project?.name ?? ''}
            onProjectChange={handleProjectChange}
            scenes={options((project?.scenes ?? []).filter((s) => s.id !== referenceScene?.id))}
            sceneValue={sceneName}
            onSceneChange={handleSceneChange}
            splats={options(sceneEntry.splats)}
            splatSection={sceneEntry.splatSection}
            splatValue={splatName}
            onSplatChange={handleSplatChange}
            splatConfig={(() => {
              const s = sceneEntry.splats.find((x) => x.name === splatName);
              return s ? { name: s.name, control: s.control, ...s.transform } : null;
            })()}
            onCalibrateSplat={(scale, xOffset, yOffset, zOffset, roll, pitch, yaw) =>
              engineRef.current?.calibrateSplat({ scale, xOffset, yOffset, zOffset, roll, pitch, yaw })
            }
            policies={options(sceneEntry.policies)}
            policyValue={policyName}
            onPolicyChange={handlePolicyChange}
            motions={motionOptions(sceneEntry.policies.find((p) => p.name === policyName)?.motions ?? [])}
            motionValue={motionName}
            onMotionChange={handleMotionChange}
            skins={options(sceneEntry.skins)}
            skinValue={skinName}
            onSkinChange={(value) => {
              viewRef.current.enabled = value !== null;
              handleSkinChange(value);
            }}
            skinBeside={skinBeside}
            onSkinEnabledChange={(enabled) => {
              setSkinView(enabled, enabled ? viewRef.current.beside : false, false);
            }}
            onSkinBesideChange={(enabled) => {
              setSkinView(true, enabled, false);
            }}
            commandsEnabled={!!policyName && !referenceEnabled}
            commands={(referenceEnabled ? gateSnapshot.current?.commands : engineState?.commands) ? [...(referenceEnabled ? gateSnapshot.current!.commands : engineState!.commands)] : []}
            commandValues={(referenceEnabled ? gateSnapshot.current?.commandValues : engineState?.commandValues) ?? {}}
            onCommandChange={(id, value) => engineRef.current?.commands.set(id, value)}
            onCommandTrigger={(id) => engineRef.current?.commands.trigger(id)}
            events={engineState?.events ? [...engineState.events] : []}
            mdp={engineState?.mdp}
            mdpHandlers={mdpHandlers}
            debugVis={engineState?.debugVis ? [...engineState.debugVis] : []}
            onDebugVisChange={handleDebugVisChange}
            debugVisEnabled={debugVisEnabled}
            onDebugVisEnabledChange={handleDebugVisEnabledChange}
            cameraFeeds={engineState?.cameraFeeds ? [...engineState.cameraFeeds] : []}
            onCameraFeedAttach={handleCameraFeedAttach}
            onCameraFrustumChange={(id, shown) => engineRef.current?.cameraFeeds.setFrustum(id, shown)}
            viewerGui={catalog.viewerGui}
            camera={engineState?.camera}
            onCameraTrackingChange={(enabled) => engineRef.current?.camera.setTracking(enabled)}
            onCameraFovyChange={(fovy) => engineRef.current?.camera.set({ fovy })}
            graphics={engineState?.graphics}
            sceneGraphics={sceneEntry.graphics}
            graphicsAvailable={engineState?.graphicsAvailable}
            onGraphicsChange={(input) => engineRef.current?.graphics.set(input)}
            onGraphicsReset={() => engineRef.current?.graphics.reset()}
            interactions={engineState?.interactions ? [...engineState.interactions] : []}
            interactionMode={engineState?.interactionMode ?? 'pull'}
            interactionParams={engineState?.interactionParams ?? {}}
            onInteractionModeChange={(mode) => engineRef.current?.interaction.setMode(mode)}
            onInteractionParamChange={(mode, name, value) =>
              engineRef.current?.interaction.setParam(mode, name, value)
            }
            xrSessions={engineState?.xrSessions ? [...engineState.xrSessions] : []}
            handTracking={engineState?.handTracking ?? null}
            onXrSessionPress={(id, active) => {
              const xr = engineRef.current?.xr;
              if (!xr) return;
              if (!active) {
                xrPreviousHands.current = engineRef.current?.getState().handTracking?.enabled ?? false;
                xr.setHandTracking(true);
              }
              (active ? xr.exit() : xr.enter(id)).catch((err: unknown) => {
                if (!active) xr.setHandTracking(xrPreviousHands.current);
                console.warn('[WebXR] session failed:', err);
              });
            }}
            onHandTrackingChange={(enabled) => engineRef.current?.xr.setHandTracking(enabled)}
            onReset={() => engineRef.current?.reset()}
            credits={{
              scene: sceneEntry.name,
              project: project?.name ?? '',
              credits: sceneEntry.credits,
              work: project?.work,
              skins: sceneEntry.skins.map(({ id, name }) => ({ id, name })),
              skin: sceneEntry.skins.find((s) => s.name === skinName)?.id ?? null,
            }}
          />
        )}
        <div ref={containerRef} className="viewer" />
      </div>
    </MantineProvider>
  );
}

function App() {
  return (
    <LoadingProvider>
      <AppContent />
    </LoadingProvider>
  );
}

export default App;
