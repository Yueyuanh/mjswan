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
const selectSky = vi.fn();
const cancelFetch = vi.fn();
let skin: SkinView;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }));
  values = { 'posture:biped': 0, 'twist:lin_vel_x': 0, 'twist:lin_vel_y': 0, 'twist:ang_vel_z': 0 };
  active = true;
  reference = false;
  skin = { enabled: true, beside: true, xray: false };
  move.mockClear(); recenter.mockClear();
  selectSky.mockClear();
  cancelFetch.mockClear();
  const ids = ['twist:lin_vel_x', 'twist:lin_vel_y', 'twist:ang_vel_z', 'posture:biped'];
  const engine = {
    subscribe: () => () => {},
    getState: () => ({
      commands: ids.map((id) => ({ id, type: 'slider', min: -1, max: 1 })),
      commandValues: values,
      xrSessions: [{ active }],
    }),
    commands: { set: (id: string, value: number) => { values[id] = value; } },
    xr: { setPanel: (config: XrPanelConfig) => { panel = config; }, move, recenter, cancelFetch },
  } as unknown as MjswanEngine;
  remove = installXrTeleop(engine, () => 'Pikachu V038 Pilot', () => reference,
    () => { skin = nextSkinView(skin); }, {
      options: ['black', 'FishPond', 'Footballfield', 'Footballfield2', 'Meadow', 'Sorsele', 'Sorsele2', 'Sorsele3', 'Miramar']
        .map((id) => ({ id, label: id, path: id === 'black' ? null : `${id}.jpg` })), select: selectSky,
    });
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

it('offers every native sky including black and changes skies during reference playback', () => {
  const skies = panel.pages.filter((page) => page.label.startsWith('Sky'));
  expect(skies.map((page) => page.buttons.length)).toEqual([8, 1]);
  expect(skies.flatMap((page) => page.buttons).map((button) => button?.id)).toContain('sky:Miramar');
  reference = true;
  panel.onAction('sky:Meadow', true);
  panel.onAction('sky:Meadow', false);
  expect(selectSky).toHaveBeenCalledExactlyOnceWith('Meadow');
  expect(values['twist:lin_vel_x']).toBe(0);
});

it('preserves autonomous velocities while browsing skies, skins and observer controls', () => {
  values['twist:lin_vel_x'] = 0.3;
  for (const id of ['sky:Meadow', 'skin', 'near', 'view:left']) {
    panel.onAction(id, true); panel.onAction(id, false);
    expect(values['twist:lin_vel_x']).toBe(0.3);
  }
  expect(cancelFetch).not.toHaveBeenCalled();
  panel.onAction('stop', true);
  expect(cancelFetch).toHaveBeenCalledOnce();
  expect(values['twist:lin_vel_x']).toBe(0);
});


it('keeps held robot input locked throughout crawl standup preparation', () => {
  panel.onAction('forward', true);
  vi.advanceTimersByTime(400);
  window.dispatchEvent(new CustomEvent('pikachu-posture-prepare', { detail: { active: true } }));
  window.dispatchEvent(new CustomEvent('pikachu-gate-progress', { detail: { target: 0, phase: 0 } }));
  panel.onAction('forward', true);
  vi.advanceTimersByTime(1000);
  expect(values['twist:lin_vel_x']).toBe(0);
  window.dispatchEvent(new CustomEvent('pikachu-posture-prepare', { detail: { active: false } }));
  window.dispatchEvent(new CustomEvent('pikachu-gate-progress', { detail: { target: 1, phase: 1 } }));
  panel.onAction('forward', true);
  vi.advanceTimersByTime(400);
  expect(values['twist:lin_vel_x']).toBeGreaterThan(0);
});
