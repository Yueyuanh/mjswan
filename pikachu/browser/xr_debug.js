/* Injected only by the local HTTPS debug server, never included in site releases. */
(() => {
  const sessionId = crypto.randomUUID();
  const syncUrl = new URL(location.href);
  syncUrl.protocol = 'wss:'; syncUrl.port = '8447'; syncUrl.pathname = '/publish'; syncUrl.search = ''; syncUrl.hash = '';
  window.__pikachuXrSync = { url: syncUrl.href, source: sessionId };
  const queue = [];
  let seq = 0;
  let dropped = 0;
  let sending = false;
  let status;
  let lastError = '';
  let mirrorWanted = false;
  let mirrorXr = false;
  let mirrorSession = null;
  window.__pikachuXrMirror = {
    get active() { return mirrorWanted && (!mirrorSession || mirrorSession.visibilityState === 'visible'); },
    async publish(frame) {
      const response = await fetch('/__xr_debug/mirror/frame', {
        method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Pikachu-XR': mirrorXr ? '1' : '0' },
        body: frame, signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`XR preview: HTTP ${response.status}`);
    },
  };
  const mirrorStatus = async () => {
    try {
      const response = await fetch('/__xr_debug/mirror/status', { cache: 'no-store' });
      mirrorWanted = response.ok && (await response.json()).watching;
    } catch { mirrorWanted = false; }
  };
  const serialize = (value) => {
    try {
      return JSON.stringify(value, (_key, item) => item instanceof Error
        ? { name: item.name, message: item.message, stack: item.stack } : item).slice(0, 3000);
    } catch { return String(value).slice(0, 3000); }
  };
  const record = (type, data = null) => {
    if (queue.length >= 512) { queue.shift(); dropped++; }
    queue.push({ seq: ++seq, utc: new Date().toISOString(), ms: performance.now(), type, data: serialize(data) });
  };
  const flush = async () => {
    if (sending || !queue.length) return;
    sending = true;
    const batch = queue.splice(0, 8);
    try {
      const response = await fetch('/__xr_debug/events', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: sessionId, events: batch }), keepalive: true,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      lastError = '';
    } catch (error) {
      lastError = String(error);
      queue.unshift(...batch);
      if (queue.length > 512) { dropped += queue.length - 512; queue.splice(0, queue.length - 512); }
    } finally {
      sending = false;
      if (status) status.textContent = `XR logs ${sessionId.slice(0, 8)} | queued ${queue.length} | dropped ${dropped}${lastError ? ' | upload failed' : ''}`;
    }
  };
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[level].bind(console);
    console[level] = (...args) => { original(...args); record(`console.${level}`, args); };
  }
  window.addEventListener('error', (event) => record('error', {
    message: event.message, file: event.filename, line: event.lineno, stack: event.error?.stack,
    resource: event.target?.src || event.target?.href,
  }), true);
  window.addEventListener('unhandledrejection', (event) => record('unhandledrejection', event.reason));
  document.addEventListener('visibilitychange', () => { record('page.visibility', document.visibilityState); void flush(); });
  window.addEventListener('pagehide', () => { record('page.hide'); void flush(); });
  for (const type of ['pikachu-gate-reset', 'pikachu-gate-brake', 'pikachu-fetch-state']) {
    window.addEventListener(type, (event) => record(type, event.detail));
  }
  let lastGate = 0;
  window.addEventListener('pikachu-gate-progress', (event) => {
    if (performance.now() - lastGate < 500) return;
    lastGate = performance.now();
    record(event.type, event.detail);
  });
  record('page.start', {
    userAgent: navigator.userAgent, secureContext: isSecureContext, xrAvailable: !!navigator.xr,
    path: location.pathname, query: location.search,
  });
  const inputInfo = (input) => ({
    hand: input.handedness, mode: input.targetRayMode, profiles: input.profiles,
    joints: input.hand?.size ?? 0,
  });
  if (navigator.xr) {
    const requestSession = navigator.xr.requestSession.bind(navigator.xr);
    navigator.xr.requestSession = async (mode, options) => {
      record('xr.request', { mode, options });
      let session;
      try { session = await requestSession(mode, options); }
      catch (error) { record('xr.request.error', error); throw error; }
      record('xr.start', {
        mode, blend: session.environmentBlendMode, visibility: session.visibilityState,
        enabledFeatures: session.enabledFeatures,
      });
      mirrorXr = true;
      mirrorSession = session;
      let ended = false;
      session.addEventListener('end', () => { ended = true; mirrorXr = false; mirrorSession = null; record('xr.end'); void flush(); });
      session.addEventListener('visibilitychange', () => record('xr.visibility', session.visibilityState));
      session.addEventListener('inputsourceschange', () => record('xr.inputs', Array.from(session.inputSources, inputInfo)));
      for (const type of ['selectstart', 'selectend', 'select', 'squeezestart', 'squeezeend']) {
        session.addEventListener(type, (event) => record(`xr.${type}`, inputInfo(event.inputSource)));
      }
      // Observe existing tracking without changing the app's reference space or frame loop.
      void session.requestReferenceSpace('local').then((space) => {
        space.addEventListener('reset', () => record('xr.reference.reset'));
        let previous = 0;
        const sample = (time, frame) => {
          if (ended) return;
          if (time - previous >= 500) {
            previous = time;
            try {
              const pose = frame.getViewerPose(space);
              const inputs = Array.from(session.inputSources, (input) => ({
                ...inputInfo(input),
                wristTracked: input.hand ? !!frame.getJointPose(input.hand.get('wrist'), space) : false,
                indexTracked: input.hand ? !!frame.getJointPose(input.hand.get('index-finger-tip'), space) : false,
              }));
              record('xr.sample', {
                viewer: pose ? { position: pose.transform.position, orientation: pose.transform.orientation } : null,
                inputs,
              });
            } catch (error) { record('xr.sample.error', error); }
          }
          session.requestAnimationFrame(sample);
        };
        if (!ended) session.requestAnimationFrame(sample);
      }).catch((error) => record('xr.reference.error', error));
      return session;
    };
    for (const mode of ['immersive-vr', 'immersive-ar']) {
      void navigator.xr.isSessionSupported(mode).then(
        (supported) => record('xr.support', { mode, supported }),
        (error) => record('xr.support.error', { mode, error }),
      );
    }
  }
  window.addEventListener('DOMContentLoaded', () => {
    record('build', document.querySelector('meta[name="mjswan-build-date"]')?.content);
    const panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;bottom:8px;left:8px;z-index:2147483647;background:#182330;color:white;padding:8px;border-radius:8px;font:12px system-ui;max-width:90vw';
    status = document.createElement('span');
    status.textContent = `XR logs ${sessionId.slice(0, 8)} | connecting`;
    const marker = document.createElement('button');
    marker.textContent = 'Mark video sync';
    marker.style.marginLeft = '8px';
    marker.onclick = () => {
      const utc = new Date().toISOString();
      record('video.sync', { utc });
      marker.textContent = utc;
      void flush();
    };
    panel.append(status, marker);
    document.body.append(panel);
  });
  window.setInterval(() => { void flush(); }, 1000);
  void mirrorStatus();
  window.setInterval(() => { void mirrorStatus(); }, 1000);
})();
