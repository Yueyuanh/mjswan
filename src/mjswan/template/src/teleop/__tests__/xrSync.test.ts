import { afterEach, expect, it, vi } from 'vitest';
import type { MjswanEngine } from '../../engine';
import { installXrSync } from '../xrSync';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('sends poses only with viewer demand, skips buffered traffic and stops on teardown', async () => {
  vi.useFakeTimers();
  const send = vi.fn(), close = vi.fn();
  const sockets: WebSocket[] = [];
  class WebSocket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    onmessage?: (event: { data: string }) => void;
    send = send;
    close = close;
    constructor() { sockets.push(this); }
  }
  vi.stubGlobal('WebSocket', WebSocket);
  vi.stubGlobal('window', { setInterval, clearInterval, setTimeout, clearTimeout,
    __pikachuXrSync: { url: 'wss://localhost:8447/publish', source: 'test' } });
  vi.stubGlobal('document', { visibilityState: 'visible' });
  const readScenePose = vi.fn(() => ({ qpos: [1], immersive: false }));
  const engine = { readScenePose, getState: () => ({ loading: false }) } as unknown as MjswanEngine;
  const content = () => ({ project: 'pikachu', scene: 'gate', skin: null, beside: false, xray: false, skybox: 'black' });
  const stop = installXrSync(engine, content);
  const socket = sockets[0];
  await vi.advanceTimersByTimeAsync(200);
  expect(readScenePose).not.toHaveBeenCalled();
  socket.onmessage!({ data: JSON.stringify({ type: 'demand', active: true }) });
  await vi.advanceTimersByTimeAsync(34);
  expect(JSON.parse(send.mock.calls[0][0])).toMatchObject({ type: 'pose', source: 'test', state: { qpos: [1] } });
  socket.bufferedAmount = 40000;
  const count = send.mock.calls.length;
  await vi.advanceTimersByTimeAsync(1000); expect(send).toHaveBeenCalledTimes(count);
  stop(); socket.bufferedAmount = 0;
  await vi.advanceTimersByTimeAsync(1000); expect(send).toHaveBeenCalledTimes(count);
  expect(close).toHaveBeenCalledTimes(1);
});
