import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    const xr = new EventTarget();
    xr.isSessionSupported = async (mode) => mode === 'immersive-vr';
    // This check stays outside a session; spatial gestures have their own E2E harness.
    xr.requestSession = async () => { throw new Error('Unexpected session request'); };
    Object.defineProperty(navigator, 'xr', { value: xr, configurable: true });
  });
  const base = process.env.PIKACHU_TEST_URL || 'http://127.0.0.1:8098/';
  await page.goto(`${base}?pikachu_debug=1`);
  const guide = page.getByRole('dialog', { name: 'VR 新手教程' });
  await guide.waitFor({ timeout: 90000 });
  const content = await guide.innerText();
  for (const phrase of ['左手手背', '拇指碰中指', '拇指碰小指', '拇指碰无名指', '翻回来恢复成小球']) assert.ok(content.includes(phrase), phrase);
  await page.waitForFunction(() => window.__pikachuGate?.time > 1, undefined, { timeout: 90000 });
  await page.screenshot({ path: '/tmp/pikachu-xr-onboarding.png' });
  await guide.getByRole('button', { name: '我明白了', exact: true }).click();
  const hands = page.getByLabel('Hand tracking', { exact: true });
  await hands.waitFor({ state: 'visible' });
  assert.equal(await hands.isChecked(), true, 'VR detection enables hands and expands WebXR');
  await hands.uncheck();
  await page.waitForTimeout(1200);
  assert.equal(await hands.isChecked(), false, 'the user can override the initial default');
  await page.getByRole('button', { name: '查看 VR 教程', exact: true }).click();
  await guide.waitFor({ state: 'visible' });
  assert.equal(await guide.isVisible(), true);
  await guide.getByRole('button', { name: '我明白了', exact: true }).click();
  const material = await page.locator('.glass-panel').evaluate((element) => ({
    blur: getComputedStyle(element).backdropFilter,
    radius: getComputedStyle(element).borderRadius,
  }));
  assert.match(material.blur, /blur/);
  assert.equal(material.radius, '22px');
  await page.keyboard.press('w');
  assert.deepEqual(errors, []);
  console.log('VR detection, beginner guide, automatic hands, expanded WebXR and user override passed.');
} finally {
  await browser.close();
}
