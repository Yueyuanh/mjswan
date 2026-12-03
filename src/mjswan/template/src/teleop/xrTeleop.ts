import type { MjswanEngine, XrMove, XrPanelConfig } from '../engine';
import { crawlLimits } from './crawlLimits';
import { XR_GUIDE } from './xrGuide';

const AXES = ['twist:lin_vel_x', 'twist:lin_vel_y', 'twist:ang_vel_z'] as const;
const ROBOT: Record<string, readonly [number, number]> = {
  forward: [0, 1], back: [0, -1], left: [1, 1], right: [1, -1],
  turnLeft: [2, 1], turnRight: [2, -1],
};

/** The SPA owns command names and ranges; the engine only draws generic buttons. */
export function installXrTeleop(
  engine: MjswanEngine,
  project: () => string | null,
  reference: () => boolean,
  cycleSkin: () => void = () => {},
): () => void {
  let held: string | null = null;
  let transitioning = false;
  const speeds = [0, 0, 0];
  const stop = () => {
    held = null;
    speeds.fill(0);
    for (const id of AXES) {
      if (engine.getState().commands.some((command) => command.id === id)) engine.commands.set(id, 0);
    }
    engine.xr.move({ forward: 0, right: 0, turn: 0 });
  };
  const progress = (event: Event) => {
    const { target, phase } = (event as CustomEvent<{ target: number; phase: number }>).detail;
    transitioning = Math.abs(target - phase) >= 1e-6;
    if (transitioning && held) stop();
  };
  const reset = () => { transitioning = false; };
  window.addEventListener('pikachu-gate-progress', progress);
  window.addEventListener('pikachu-gate-reset', reset);

  const buttons = (prefix: string) => [
    { id: `${prefix}forward`, label: 'Forward' },
    { id: `${prefix}turnRight`, label: 'Turn R' },
    { id: `${prefix}right`, label: 'Right' },
    prefix ? { id: 'near', label: 'Near robot' } : { id: 'crawl', label: 'Crawl' },
    { id: `${prefix}back`, label: 'Back' },
    prefix ? { id: 'reset', label: 'Reset' } : { id: 'biped', label: 'Biped' },
    { id: `${prefix}left`, label: 'Left' },
    { id: `${prefix}turnLeft`, label: 'Turn L' },
  ];
  const panel: XrPanelConfig = {
    recenterOnEntry: true,
    openOnEntry: true,
    guide: XR_GUIDE,
    pages: [
      { label: 'Robot', buttons: buttons('') },
      { label: 'View', buttons: buttons('view:') },
      { label: 'Actions', buttons: [
        { id: 'near', label: 'Near robot' }, { id: 'skin', label: 'Skin view' },
        { id: 'reset', label: 'Reset' }, { id: 'view:down', label: 'Lower view' },
        { id: 'exit', label: 'Exit VR' }, { id: 'view:up', label: 'Raise view' }, null, null,
      ] },
    ],
    onAction: (id, pressed) => {
      if (!pressed) { if (id === held) stop(); return; }
      stop();
      if (id === 'stop') return;
      if (id === 'skin') { cycleSkin(); return; }
      if (id === 'near') { engine.xr.recenter(); return; }
      if (id === 'exit') { void engine.xr.exit().catch(console.warn); return; }
      if (id === 'reset') { if (!reference()) engine.reset(); return; }
      if (reference() || transitioning) {
        if (!id.startsWith('view:')) return;
      }
      if (id === 'biped' || id === 'crawl') {
        if (engine.getState().commands.some((command) => command.id === 'posture:biped')) {
          engine.commands.set('posture:biped', id === 'biped' ? 1 : 0);
        }
        return;
      }
      held = id;
      if (id.startsWith('view:')) {
        if (id === 'view:up' || id === 'view:down') {
          engine.xr.move({ forward: 0, right: 0, turn: 0, up: id === 'view:up' ? 1 : -1 });
          return;
        }
        const axis = ROBOT[id.slice(5)];
        if (!axis) return;
        const input: XrMove = { forward: 0, right: 0, turn: 0 };
        if (axis[0] === 0) input.forward = axis[1];
        if (axis[0] === 1) input.right = -axis[1];
        if (axis[0] === 2) input.turn = -axis[1];
        engine.xr.move(input);
      }
    },
  };
  engine.xr.setPanel(panel);
  let active = false;
  const unsubscribe = engine.subscribe((state) => {
    const next = state.xrSessions.some((session) => session.active);
    const changed = next !== active;
    active = next;
    if (changed || (state.loading && held)) stop();
  });
  const timer = window.setInterval(() => {
    if (!held || held.startsWith('view:')) return;
    if (!engine.getState().xrSessions.some((session) => session.active) || reference() || transitioning) {
      stop(); return;
    }
    const axis = ROBOT[held];
    if (!axis) return;
    const state = engine.getState();
    const crawl = (state.commandValues['posture:biped'] ?? 1) < 0.5;
    for (const [i, id] of AXES.entries()) {
      const command = state.commands.find((entry) => entry.id === id && entry.type === 'slider');
      if (!command) continue;
      const limits = crawl ? crawlLimits(project()) : [-Infinity, Infinity];
      const lo = Math.max(command.min ?? 0, limits[0]);
      const hi = Math.min(command.max ?? 0, limits[1]);
      const target = i === axis[0] ? 0.75 * (axis[1] > 0 ? hi : lo) : 0;
      const step = 0.75 * Math.max(Math.abs(lo), Math.abs(hi)) * 0.04 / 0.8;
      speeds[i] += Math.sign(target - speeds[i]) * Math.min(Math.abs(target - speeds[i]), step);
      engine.commands.set(id, speeds[i]);
    }
  }, 40);
  return () => {
    window.clearInterval(timer);
    unsubscribe();
    window.removeEventListener('pikachu-gate-progress', progress);
    window.removeEventListener('pikachu-gate-reset', reset);
    engine.xr.setPanel(null);
  };
}
