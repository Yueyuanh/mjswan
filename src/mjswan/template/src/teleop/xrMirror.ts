import type { MjswanEngine } from '../engine';

declare global {
  interface Window {
    __pikachuXrMirror?: { readonly active: boolean; publish(frame: Blob): Promise<void> };
  }
}

/** The local diagnostic script supplies transport; published apps have no bridge. */
export function installXrMirror(engine: MjswanEngine): () => void {
  const bridge = window.__pikachuXrMirror;
  if (!bridge) return () => {};
  let disposed = false, sending = false, failed = false;
  const timer = window.setInterval(() => {
    const state = engine.getState();
    const immersive = state.xrSessions.some((session) => session.active);
    if (disposed || sending || !bridge.active || state.loading ||
      (document.visibilityState === 'hidden' && !immersive)) return;
    sending = true;
    void engine.captureThumbnail({ maxDim: 640, quality: 0.65 }).then(async (blob) => {
      if (!disposed) await bridge.publish(blob);
      failed = false;
    }).catch((error: unknown) => {
      if (!failed && !disposed) console.warn('[Pikachu mirror]', error);
      failed = true;
    }).finally(() => { sending = false; });
  }, 125);
  return () => { disposed = true; window.clearInterval(timer); };
}
