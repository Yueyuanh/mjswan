/** Exercise live CSS/JS updates without editing the user's application sources. */
import assert from 'node:assert/strict';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const base = process.env.PIKACHU_TEST_URL || 'https://127.0.0.1:8445/';
const template = new URL('../../src/mjswan/template/', import.meta.url);
const name = `xr-hmr-probe-${process.pid}`;
const css = new URL(`${name}.css`, template);
const js = new URL(`${name}.js`, template);
const logs = new URL('../.cache/xr_logs/', import.meta.url);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const moduleCode = (value) => `
export const value = '${value}';
if (import.meta.hot) import.meta.hot.accept((module) => {
  document.documentElement.dataset.xrHmrProbe = module.value;
});
`;
try {
  await writeFile(css, ':root { --xr-hmr-probe: before; }', { flag: 'wx' });
  await writeFile(js, moduleCode('before'), { flag: 'wx' });
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  const errors = [];
  const updates = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
    try { updates.push(JSON.parse(String(payload))); } catch { /* Ignore non-JSON frames. */ }
  }));
  await page.goto(base);
  await page.waitForFunction(() => window.__mjswanReady || window.__mjswanError, undefined, { timeout: 90000 });
  assert.equal(await page.evaluate(() => !!window.__mjswanError), false);
  await page.evaluate(async (probe) => {
    await import(`/${probe}.css`);
    const module = await import(`/${probe}.js`);
    document.documentElement.dataset.xrHmrProbe = module.value;
    window.xrHmrPageMarker = 'same-page';
  }, name);
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--xr-hmr-probe').trim() === 'before');
  await writeFile(css, ':root { --xr-hmr-probe: after; }');
  await writeFile(js, moduleCode('after'));
  await page.waitForFunction(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--xr-hmr-probe').trim() === 'after'
    && document.documentElement.dataset.xrHmrProbe === 'after', undefined, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.xrHmrPageMarker), 'same-page');
  assert.ok(updates.some((message) => message.type === 'update'), 'HMR WebSocket delivers updates');
  const status = page.locator('span').filter({ hasText: /^XR logs / });
  await page.waitForFunction(() => Array.from(document.querySelectorAll('span')).some((span) => /^XR logs .*queued 0/.test(span.textContent)), undefined, { timeout: 15000 });
  const prefix = (await status.innerText()).match(/XR logs ([a-f0-9]{8})/)[1];
  const filename = (await readdir(logs)).find((file) => file.startsWith(prefix));
  assert.ok(filename, 'Development frontend forwards logs to the local collector');
  const records = (await readFile(new URL(filename, logs), 'utf8')).trim().split('\n').map((line) => JSON.parse(line).event);
  assert.ok(records.some((event) => event.type === 'page.start'));
  assert.deepEqual(errors, []);
  console.log(`HTTPS app loading, CSS/JS hot updates, retained page and log forwarding passed (${prefix}).`);
} finally {
  await browser.close();
  await Promise.all([unlink(css), unlink(js)]);
}
