import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${process.env.PIKACHU_TEST_URL || 'http://127.0.0.1:8099/'}?pikachu_debug=1`);
  await page.waitForFunction(() => window.__pikachuGate?.time > 1, undefined, { timeout: 90000 });
  await page.locator('canvas').first().click({ position: { x: 400, y: 150 } });
  const started = await page.evaluate(() => window.__pikachuGate.time);
  await page.keyboard.down('w');
  await page.waitForFunction((time) => window.__pikachuGate.time > time + 3, started, { timeout: 30000 });
  await page.evaluate(() => {
    window.__brakeEvents = [];
    window.addEventListener('pikachu-gate-progress', (event) => {
      window.__brakeEvents.push({ ...event.detail, time: window.__pikachuGate?.time });
    });
  });
  await page.getByRole('button', { name: '切换四足', exact: true }).click();
  await page.getByText('正在减速，站稳后切换四足', { exact: true }).waitFor({ timeout: 10000 });
  const pending = await page.evaluate(() => window.__pikachuGate);
  assert.equal(pending.phase, 1);
  assert.equal(pending.direction, 0);
  assert.equal(pending.stage, 'braking');
  await page.screenshot({ path: '/tmp/pikachu-gate-braking.png' });
  await page.waitForFunction(() => window.__pikachuGate.phase === 0, undefined, { timeout: 45000 });
  await page.keyboard.down('w'); // A repeat of the held key must not resume walking.
  const finished = await page.evaluate(() => window.__pikachuGate.time);
  await page.waitForFunction((time) => window.__pikachuGate.time > time + 0.3, finished);
  await page.keyboard.up('w');
  assert.equal(await page.locator('input[inputmode="decimal"]').first().inputValue(), '0');
  const events = await page.evaluate(() => window.__brakeEvents);
  const brake = events.find((event) => event.stage === 'braking');
  const down = events.find((event) => event.phase < 1);
  assert.ok(brake && down && down.time - brake.time >= 0.59, 'transition must wait for braking');
  const downState = await page.evaluate(() => window.__pikachuGate);
  assert.ok(downState.rootPos.every(Number.isFinite));
  await page.getByRole('button', { name: '切换双足', exact: true }).click();
  await page.waitForFunction(() => window.__pikachuGate.phase === 1 && window.__pikachuGate.target === 1,
    undefined, { timeout: 45000 });
  await page.keyboard.down('w');
  await page.waitForFunction(() => Number(document.querySelector('input[inputmode="decimal"]').value) > 0.05);
  await page.keyboard.up('w');
  await page.waitForFunction(() => Number(document.querySelector('input[inputmode="decimal"]').value) === 0);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('pikachu-gate-progress', {
    detail: { target: 1, phase: 1, stage: 'cancelled', notice: '机器人未停稳，已取消切换。请先停止移动。' },
  })));
  const notice = page.getByRole('status').filter({ hasText: '机器人未停稳，已取消切换' });
  await notice.waitFor();
  const cancelledAt = await page.evaluate(() => window.__pikachuGate.time);
  await page.waitForFunction((time) => window.__pikachuGate.time > time + 0.2, cancelledAt);
  assert.equal(await notice.isVisible(), true, 'normal progress updates must not erase the cancellation notice');
  assert.deepEqual(errors, []);
  console.log(`Walking-to-crawl UI braking, held-key stop and crawl-to-biped return passed; braking ${Number(down.time - brake.time).toFixed(2)} s.`);
} finally {
  await browser.close();
}
