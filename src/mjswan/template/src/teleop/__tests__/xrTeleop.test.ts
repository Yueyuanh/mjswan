import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MjswanEngine, XrPanelConfig } from '../../engine';
import { installXrTeleop } from '../xrTeleop';
import { nextSkinView, type SkinView } from '../skinView';

let panel: XrPanelConfig;
let remove: () => void;
let reference = false;
let active = true;
let values: Record<string, number>;
const move = vi.fn();
const recenter = vi.fn();
let skin: SkinView;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }));
  values = { 'posture:biped': 0 };
  active = true;
  reference = false;
  skin = { enabled: true, beside: true, xray: false };
  move.mockClear(); recenter.mockClear();
  const ids = ['twist:lin_vel_x', 'twist:lin_vel_y', 'twist:ang_vel_z', 'posture:biped'];
  const engine = {
    subscribe: () => () => {},
    getState: () => ({
      commands: ids.map((id) => ({ id, type: 'slider', min: -1, max: 1 })),
      commandValues: values,
      xrSessions: [{ active }],
    }),
    commands: { set: (id: string, value: number) => { values[id] = value; } },
    xr: { setPanel: (config: XrPanelConfig) => { panel = config; }, move, recenter },
  } as unknown as MjswanEngine;
  remove = installXrTeleop(engine, () => 'Pikachu V038 Pilot', () => reference,
    () => { skin = nextSkinView(skin); });
});

afterEach(() => { remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('ramps to the same crawl limit as keyboard teleop, then stops on release', () => {
  panel.onAction('forward', true);
  vi.advanceTimersByTime(400);
  expect(values['twist:lin_vel_x']).toBeCloseTo(0.1875);
  vi.advanceTimersByTime(1000);
  expect(values['twist:lin_vel_x']).toBeCloseTo(0.375);
  panel.onAction('forward', false);
  expect(values['twist:lin_vel_x']).toBe(0);
});

it('stops on session end and cannot move the robot in reference mode', () => {
  panel.onAction('forward', true);
  vi.advanceTimersByTime(400);
  active = false;
  vi.advanceTimersByTime(40);
  expect(values['twist:lin_vel_x']).toBe(0);
  active = true; reference = true;
  panel.onAction('forward', true);
  vi.advanceTimersByTime(1000);
  expect(values['twist:lin_vel_x']).toBe(0);
});

it('allows observer movement in reference mode and stops it on release', () => {
  reference = true;
  panel.onAction('view:left', true);
  expect(move).toHaveBeenLastCalledWith({ forward: 0, right: -1, turn: 0 });
  panel.onAction('view:left', false);
  expect(move).toHaveBeenLastCalledWith({ forward: 0, right: 0, turn: 0 });
  panel.onAction('near', true);
  expect(recenter).toHaveBeenCalledOnce();
});

it('zeroes drive commands before switching posture and blocks them during a transition', () => {
  panel.onAction('forward', true);
  vi.advanceTimersByTime(400);
  panel.onAction('biped', true);
  expect(values['twist:lin_vel_x']).toBe(0);
  expect(values['posture:biped']).toBe(1);
  window.dispatchEvent(new CustomEvent('pikachu-gate-progress', { detail: { target: 1, phase: 0.4 } }));
  panel.onAction('forward', true);
  vi.advanceTimersByTime(400);
  expect(values['twist:lin_vel_x']).toBe(0);
});

it('offers the keyboard skin cycle on Actions, including while reference playback is active', () => {
  expect(panel.pages.find((page) => page.label === 'Actions')?.buttons.some((button) => button?.id === 'skin')).toBe(true);
  reference = true;
  const initial = { ...skin };
  const views = [];
  for (let i = 0; i < 4; i++) {
    panel.onAction('skin', true);
    views.push({ ...skin });
    panel.onAction('skin', false);
    expect(skin).toEqual(views[views.length - 1]);
  }
  expect(views).toEqual([
    { enabled: true, beside: false, xray: false },
    { enabled: true, beside: false, xray: true },
    { enabled: false, beside: false, xray: false },
    initial,
  ]);
});

it('requires a one-second hold for the immersive exit button', () => {
  const exit = panel.pages.flatMap((page) => page.buttons).find((button) => button?.id === 'exit');
  expect(exit?.holdSeconds).toBe(1);
});
