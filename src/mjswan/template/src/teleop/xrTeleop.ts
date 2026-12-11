import type { MjswanEngine, XrMove, XrPanelConfig } from '../engine';
import { crawlLimits } from './crawlLimits';
import { XR_GUIDE } from './xrGuide';
import { XR_TELEOP_PAGES, skyboxPages, type SkyboxOption } from './xrPages';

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
  skybox?: { options: readonly SkyboxOption[]; select(id: string): void },
): () => void {
  let held: string | null = null;
  let transitioning = false;
  let preparing = false;
  let gateMoving = false;
  const speeds = [0, 0, 0];
  const zeroRobot = () => {
    for (const id of AXES) {
      if (engine.getState().commands.some((command) => command.id === id)) engine.commands.set(id, 0);
    }
  };
  const stop = () => {
    const driving = held !== null && !held.startsWith('view:');
    held = null;
    speeds.fill(0);
    if (driving) zeroRobot();
    engine.xr.move({ forward: 0, right: 0, turn: 0 });
  };
  const progress = (event: Event) => {
    const { target, phase } = (event as CustomEvent<{ target: number; phase: number }>).detail;
    gateMoving = Math.abs(target - phase) >= 1e-6;
    transitioning = preparing || gateMoving;
    if (transitioning && held) stop();
  };
  const preparation = (event: Event) => {
    preparing = (event as CustomEvent<{ active: boolean }>).detail.active;
    transitioning = preparing || gateMoving;
    if (transitioning && held) stop();
  };
  const reset = () => { preparing = false; gateMoving = false; transitioning = false; };
  window.addEventListener('pikachu-posture-prepare', preparation);
  window.addEventListener('pikachu-gate-progress', progress);
  window.addEventListener('pikachu-gate-reset', reset);

  const panel: XrPanelConfig = {
    recenterOnEntry: true,
    openOnEntry: false,
    guide: XR_GUIDE,
    pages: [...XR_TELEOP_PAGES, ...skyboxPages(skybox?.options ?? [])],
    onAction: (id, pressed) => {
      if (!pressed) { if (id === held) stop(); return; }
      if (held) stop();
      if (id === 'stop') { engine.xr.cancelFetch(); zeroRobot(); return; }
      if (id.startsWith('sky:')) { skybox?.select(id.slice(4)); return; }
      if (id === 'skin') { cycleSkin(); return; }
      if (id === 'near') { engine.xr.recenter(); return; }
      if (id === 'exit') { void engine.xr.exit().catch(console.warn); return; }
      if (id === 'reset') { if (!reference()) { engine.xr.cancelFetch(); engine.reset(); } return; }
      if (reference() || transitioning) {
        if (!id.startsWith('view:')) return;
      }
      if (id === 'biped' || id === 'crawl') {
        engine.xr.cancelFetch(); zeroRobot();
        if (engine.getState().commands.some((command) => command.id === 'posture:biped')) {
          engine.commands.set('posture:biped', id === 'biped' ? 1 : 0);
        }
        return;
      }
      if (ROBOT[id]) { engine.xr.cancelFetch(); zeroRobot(); }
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
    if (held && (changed || state.loading)) stop();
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
    if (held) stop();
    window.removeEventListener('pikachu-posture-prepare', preparation);
    window.removeEventListener('pikachu-gate-progress', progress);
    window.removeEventListener('pikachu-gate-reset', reset);
    engine.xr.setPanel(null);
  };
}
