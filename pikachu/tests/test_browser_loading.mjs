import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const base = process.env.PIKACHU_TEST_URL || 'https://localhost:8443/';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${base}?pikachu_debug=1`);
  await page.waitForFunction(() => window.__mjswanReady || window.__mjswanError, undefined, { timeout: 90000 });
  const result = await page.evaluate(() => ({
    ready: window.__mjswanReady,
    resources: performance.getEntriesByType('resource').map((r) => ({
      path: new URL(r.name).pathname, start: r.startTime, end: r.responseEnd, initiator: r.initiatorType,
    })),
  }));
  assert.equal(result.ready, true, 'the selected policy and scene must finish loading');
  const model = result.resources.find((r) => r.path.endsWith('/scene.mjz'));
  const policy = result.resources.find((r) => /\/policy\/.*\.onnx$/.test(r.path));
  const skin = result.resources.find((r) => r.path.endsWith('.vrm'));
  assert.ok(model && policy && skin, 'exercise a scene with policy and skin');
  assert.ok(policy.start < model.end, 'policy downloads overlap the model download');
  assert.ok(skin.start < model.end, 'skin downloads overlap the model download');
  const wasm = result.resources.filter((r) => r.initiator !== 'script' && /\/ort-wasm[^/]*\.wasm$/.test(r.path));
  assert.equal(wasm.length, 1, 'ORT consumes the preloaded WASM without downloading it twice');
  assert.ok(wasm[0].start < model.start, 'ORT download begins before scene assembly');
  await page.waitForFunction(() => window.__pikachuGate?.time > 1, undefined, { timeout: 90000 });
  assert.deepEqual(errors, []);
  console.log('Parallel model/policy/skin downloads, single early ORT download and running policy passed.');
} finally {
  await browser.close();
}
