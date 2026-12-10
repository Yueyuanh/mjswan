import type { MjswanEngine } from '../engine';
import type { FetchPhase } from '../core/xr/fetchTool';
import { crawlLimits } from './crawlLimits';
import { isEditableElement } from './keys';

const AXES = ['twist:lin_vel_x', 'twist:lin_vel_y', 'twist:ang_vel_z'] as const;

/** Pikachu names, command ranges and asset URLs belong to the host. */
export function installPokeballFetch(engine: MjswanEngine, project: () => string | null,
  scene: () => string | null, reference: () => boolean, base: string): () => void {
  let phase: FetchPhase = 'idle';
  let transitioning = false;
  let writing = false;
  let disposed = false;
  const expected = [0, 0, 0];
  const isPikachu = () => !disposed && !!project()?.startsWith('Pikachu');
  const automatic = () => !['idle', 'held'].includes(phase);
  const crawling = () => (engine.getState().commandValues['posture:biped'] ??
    (scene() === 'Quadruped crawling' ? 0 : 1)) < 0.5;
  const drive = (forward: number, turn: number) => {
    const state = engine.getState();
    writing = true;
    try {
      for (const [i, id] of AXES.entries()) {
        const descriptor = state.commands.find((command) => command.id === id);
        if (!descriptor) continue;
        const limit = crawling() ? crawlLimits(project())[1] : Infinity;
        const desired = i === 0 ? forward : i === 2 ? turn : 0;
        expected[i] = Math.max(Math.max(descriptor.min ?? 0, -limit), Math.min(descriptor.max ?? 0, limit, desired));
        engine.commands.set(id, expected[i]);
      }
    } finally { writing = false; }
  };
  const cancel = () => engine.xr.cancelFetch();
  const progress = (event: Event) => {
    const { target, phase: value } = (event as CustomEvent<{ target: number; phase: number }>).detail;
    transitioning = Math.abs(target - value) >= 1e-6;
    if (transitioning && phase !== 'idle') cancel();
  };
  const reset = () => { transitioning = false; cancel(); };
  const key = (event: KeyboardEvent) => {
    if (isEditableElement(event.target instanceof Element ? event.target : null)) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyF', 'KeyR', 'Escape'].includes(event.code)) cancel();
  };
  const unsubscribe = engine.subscribe((state) => {
    if (!automatic() || writing) return;
    if (state.loading || state.phase !== 'running' || state.error ||
      AXES.some((id, i) => Math.abs((state.commandValues[id] ?? 0) - expected[i]) > 1e-5)) cancel();
  });
  window.addEventListener('pikachu-gate-progress', progress);
  window.addEventListener('pikachu-gate-reset', reset);
  window.addEventListener('keydown', key);
  const bytes = (name: string) => async () => {
    const response = await fetch(new URL(`pokeball/${name}`, new URL(base, location.href)));
    if (!response.ok) throw new Error(`Pokeball ${name}: HTTP ${response.status}`);
    return response.arrayBuffer();
  };
  void engine.xr.setFetchTool({
    model: bytes('pokeball.obj'), texture: bytes('pokeball_albedo.png'),
    rootBody: 'robot/base_link', carryBody: 'robot/head_yaw_link',
    pitchJoint: 'robot/head_pitch_joint', yawJoint: 'robot/head_yaw_joint',
    // The native crawl stance pitches the root by 1.4 radians.
    bodyFrame: () => crawling() ? [0, 0, Math.sin(0.7), Math.cos(0.7)] : [0, 0, 0, 1],
    canRun: () => {
      const state = engine.getState();
      return isPikachu() && !reference() && !transitioning &&
        !state.loading && !state.error && state.phase === 'running' && AXES.every((id) => state.commands.some((c) => c.id === id));
    },
    onDrive: drive,
    onReset: () => { if (isPikachu() && !reference() && !engine.getState().loading) engine.reset(); },
    onRecenter: () => { if (isPikachu() && !engine.getState().loading) engine.xr.recenter(); },
    onState: (next, reason) => {
      const wasAutomatic = automatic();
      phase = next;
      if (!wasAutomatic && automatic()) drive(0, 0);
      console.info('[Pikachu fetch]', next, reason ?? '');
      window.dispatchEvent(new CustomEvent('pikachu-fetch-state', { detail: { phase: next, reason } }));
    },
  }).catch((error: unknown) => { if (!disposed) console.error('[Pikachu fetch] Asset loading failed:', error); });
  return () => {
    disposed = true; unsubscribe();
    window.removeEventListener('pikachu-gate-progress', progress);
    window.removeEventListener('pikachu-gate-reset', reset);
    window.removeEventListener('keydown', key);
    void engine.xr.setFetchTool(null);
  };
}
