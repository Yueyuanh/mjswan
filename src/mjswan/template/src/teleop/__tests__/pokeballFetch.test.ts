import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MjswanEngine, MjswanEngineState } from '../../engine';
import type { XrFetchConfig } from '../../core/xr/fetchTool';
import { installPokeballFetch } from '../pokeballFetch';

let config: XrFetchConfig;
let remove: () => void;
let engine: MjswanEngine;
let scene = 'Gated posture transition';
let reference = false;
let loading = false;
let cancels = 0;
let values: Record<string, number>;
const ids = ['twist:lin_vel_x', 'twist:lin_vel_y', 'twist:ang_vel_z'];

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  scene = 'Gated posture transition';
  reference = loading = false; cancels = 0;
  values = Object.fromEntries([...ids.map((id) => [id, 0]), ['posture:biped', 1]]);
  const listeners = new Set<(state: MjswanEngineState) => void>();
  engine = {
    getState: () => ({ phase: 'running', loading, error: null, commandValues: values,
      commands: ids.map((id) => ({ id, min: -0.5, max: 0.8 })) }),
    subscribe: (listener: (state: MjswanEngineState) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    commands: { set: (id: string, value: number) => { values[id] = value; for (const listener of listeners) listener(engine.getState()); } },
    reset: vi.fn(),
    xr: {
      recenter: vi.fn(),
      setFetchTool: async (next: XrFetchConfig | null) => { if (next) config = next; },
      cancelFetch: () => { cancels++; config.onState?.('idle', 'manual'); config.onDrive(0, 0); },
    },
  } as unknown as MjswanEngine;
  remove = installPokeballFetch(engine, () => 'Pikachu V038 Pilot', () => scene, () => reference, '/');
});
afterEach(() => { remove(); vi.unstubAllGlobals(); });

it('excludes reference, loading and posture transitions', () => {
  expect(config.canRun()).toBe(true);
  reference = true; expect(config.canRun()).toBe(false); reference = false;
  loading = true; expect(config.canRun()).toBe(false); loading = false;
  config.onState?.('held');
  window.dispatchEvent(new CustomEvent('pikachu-gate-progress', { detail: { target: 0, phase: 1 } }));
  expect(config.canRun()).toBe(false); expect(cancels).toBe(1);
  window.dispatchEvent(new Event('pikachu-gate-reset'));
  expect(config.canRun()).toBe(true);
});

it('respects command and crawl limits without cancelling its own writes', () => {
  config.onState?.('flying'); config.onDrive(3, -3);
  expect(ids.map((id) => values[id])).toEqual([0.8, 0, -0.5]);
  expect(config.bodyFrame()).toEqual([0, 0, 0, 1]);
  values['posture:biped'] = 0;
  expect(config.bodyFrame()[2]).toBeCloseTo(Math.sin(0.7));
  config.onDrive(3, 3);
  expect(ids.map((id) => values[id])).toEqual([0.5, 0, 0.5]);
  expect(cancels).toBe(0);
});

it('releases automation when the operator changes a velocity', () => {
  config.onState?.('chasing'); config.onDrive(0.3, 0.1);
  engine.commands.set(ids[0], 0.15);
  expect(cancels).toBe(1);
  expect(ids.map((id) => values[id])).toEqual([0, 0, 0]);
});


it('routes reset and view shortcuts to the engine and preserves reference playback', () => {
  config.onReset(); expect(engine.reset).toHaveBeenCalledTimes(1);
  reference = true; config.onReset(); expect(engine.reset).toHaveBeenCalledTimes(1);
  config.onRecenter(); expect(engine.xr.recenter).toHaveBeenCalledTimes(1);
});


it('uses the crawl navigation frame in the standalone crawl scene', () => {
  delete values['posture:biped']; scene = 'Quadruped crawling';
  expect(config.canRun()).toBe(true);
  expect(config.bodyFrame()[2]).toBeCloseTo(Math.sin(0.7));
  config.onDrive(3, 3);
  expect(ids.map((id) => values[id])).toEqual([0.5, 0, 0.5]);
});
