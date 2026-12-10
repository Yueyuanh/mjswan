import type { MjswanEngine, ScenePose } from '../engine';

export interface SyncContent {
  project: string;
  scene: string;
  skin: string | null;
  beside: boolean;
  xray: boolean;
  skybox: string;
}
export interface PosePacket { type: 'pose'; source: string; content: SyncContent; state: ScenePose; sequence?: number }

declare global {
  interface Window {
    __pikachuXrSync?: { url: string; source: string };
    __pikachuXrSyncViewer?: boolean;
  }
}

/** Network transport belongs to the local host; the engine only snapshots poses. */
export function installXrSync(engine: MjswanEngine, content: () => SyncContent): () => void {
  const bridge = window.__pikachuXrSync;
  if (!bridge) return () => {};
  let socket: WebSocket | null = null, retry = 0, disposed = false, wanted = false;
  const connect = () => {
    if (disposed) return;
    socket = new WebSocket(bridge.url);
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { type: string; active: boolean };
      if (message.type === 'demand') wanted = message.active;
    };
    socket.onclose = () => { wanted = false; if (!disposed) retry = window.setTimeout(connect, 2000); };
    socket.onerror = () => socket?.close();
  };
  connect();
  const timer = window.setInterval(() => {
    if (!wanted || !socket || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 32768 || engine.getState().loading) return;
    const state = engine.readScenePose();
    if (!state || (document.visibilityState === 'hidden' && !state.immersive)) return;
    const packet: PosePacket = { type: 'pose', source: bridge.source, content: content(), state };
    socket.send(JSON.stringify(packet));
  }, 1000 / 30);
  return () => { disposed = true; window.clearInterval(timer); window.clearTimeout(retry); socket?.close(); };
}
