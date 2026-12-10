import { afterEach, expect, it, vi } from 'vitest';
import type { MjswanEngine } from '../../engine';
import { installXrMirror } from '../xrMirror';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('captures only on demand, never queues slow frames and stops on teardown', async () => {
  vi.useFakeTimers();
  let active = false;
  let finish!: (blob: Blob) => void;
  const publish = vi.fn(async () => {});
  vi.stubGlobal('window', { setInterval, clearInterval, __pikachuXrMirror: { get active() { return active; }, publish } });
  vi.stubGlobal('document', { visibilityState: 'visible' });
  const captureThumbnail = vi.fn(() => new Promise<Blob>((resolve) => { finish = resolve; }));
  const engine = { captureThumbnail, getState: () => ({ loading: false, xrSessions: [] }) } as unknown as MjswanEngine;
  const stop = installXrMirror(engine);
  await vi.advanceTimersByTimeAsync(1000); expect(captureThumbnail).not.toHaveBeenCalled();
  active = true;
  await vi.advanceTimersByTimeAsync(1000); expect(captureThumbnail).toHaveBeenCalledTimes(1);
  finish(new Blob(['frame'])); await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenCalledTimes(1);
  stop(); await vi.advanceTimersByTimeAsync(1000);
  expect(captureThumbnail).toHaveBeenCalledTimes(1);
});

it('leaves hosted builds without a local bridge idle', () => {
  vi.stubGlobal('window', {});
  const captureThumbnail = vi.fn();
  installXrMirror({ captureThumbnail } as unknown as MjswanEngine)();
  expect(captureThumbnail).not.toHaveBeenCalled();
});

it('keeps a visible immersive session capturable when its HTML document is hidden', async () => {
  vi.useFakeTimers();
  let immersive = false;
  const publish = vi.fn(async () => {});
  vi.stubGlobal('window', { setInterval, clearInterval, __pikachuXrMirror: { active: true, publish } });
  vi.stubGlobal('document', { visibilityState: 'hidden' });
  const captureThumbnail = vi.fn(async () => new Blob(['frame']));
  const engine = { captureThumbnail, getState: () => ({ loading: false, xrSessions: [{ active: immersive }] }) } as unknown as MjswanEngine;
  const stop = installXrMirror(engine);
  await vi.advanceTimersByTimeAsync(125); expect(captureThumbnail).not.toHaveBeenCalled();
  immersive = true;
  await vi.advanceTimersByTimeAsync(125); expect(publish).toHaveBeenCalledTimes(1);
  stop();
});
