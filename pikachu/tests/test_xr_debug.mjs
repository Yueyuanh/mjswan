import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const base = process.env.PIKACHU_TEST_URL || 'https://127.0.0.1:8443/';
const logs = new URL('../.cache/xr_logs/', import.meta.url);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox'],
});
try {
  // The server's TLS certificate is checked separately with its CA. This context
  // isolates collector behavior from the machine's browser certificate store.
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const xr = new EventTarget();
    xr.isSessionSupported = async (mode) => mode === 'immersive-vr';
    xr.requestSession = async (mode) => {
      if (mode === 'immersive-ar') throw new DOMException('AR unavailable', 'NotSupportedError');
      const session = new EventTarget();
      session.environmentBlendMode = 'opaque';
      session.visibilityState = 'visible';
      session.inputSources = [{ handedness: 'left', targetRayMode: 'tracked-pointer', profiles: [], hand: new Map([
        ['wrist', {}], ['index-finger-tip', {}],
      ]) }];
      session.requestReferenceSpace = async () => new EventTarget();
      session.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now(), {
        getViewerPose: () => ({ transform: { position: { x: 0, y: 1.6, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }),
        getJointPose: () => ({}),
      }), 16);
      window.testSession = session;
      return session;
    };
    Object.defineProperty(navigator, 'xr', { value: xr });
  });
  await page.route(base, (route) => route.fulfill({
    contentType: 'text/html', body: '<html><head><script src="/__xr_debug/client.js"></script></head><body>Collector fixture</body></html>',
  }));
  let failUpload = true;
  await page.route('**/__xr_debug/events', async (route) => {
    if (failUpload) { failUpload = false; await route.abort(); }
    else await route.continue();
  });
  await page.goto(base);
  await page.evaluate(async () => {
    console.warn('xr-debug-smoke');
    const circular = {}; circular.self = circular;
    console.log(circular);
    window.dispatchEvent(new CustomEvent('pikachu-fetch-state', { detail: { phase: 'idle', reason: 'navigation stalled' } }));
    await navigator.xr.requestSession('immersive-vr');
    try { await navigator.xr.requestSession('immersive-ar'); } catch { /* Logged by collector. */ }
  });
  await page.getByRole('button', { name: 'Mark video sync' }).click();
  const prefix = (await page.locator('span').innerText()).match(/XR logs ([a-f0-9]{8})/)[1];
  let events;
  await assert.doesNotReject(async () => {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const name = (await readdir(logs)).find((file) => file.startsWith(prefix));
      if (name) {
        events = (await readFile(new URL(name, logs), 'utf8')).trim().split('\n').map((line) => JSON.parse(line).event);
        if (events.some((event) => event.type === 'xr.sample')) return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Collector did not upload XR samples after retry');
  });
  for (const type of ['page.start', 'console.warn', 'pikachu-fetch-state', 'xr.start', 'xr.request.error', 'video.sync', 'xr.sample']) {
    assert.ok(events.some((event) => event.type === type), `Missing ${type}`);
  }
  const sample = JSON.parse(events.find((event) => event.type === 'xr.sample').data);
  assert.equal(sample.inputs[0].wristTracked, true);
  assert.equal(sample.viewer.position.y, 1.6);
  assert.equal(JSON.parse(events.find((event) => event.type === 'pikachu-fetch-state').data).reason, 'navigation stalled');
  await page.evaluate(() => window.testSession.dispatchEvent(new Event('end')));
  assert.deepEqual(errors, []);
  console.log(`XR diagnostics, circular console data, rejected AR, video marker and upload retry passed (${prefix}).`);
} finally {
  await browser.close();
}
