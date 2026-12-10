import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const base = process.env.PIKACHU_TEST_URL || 'http://127.0.0.1:8096/';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: true });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(`${base}?pikachu_debug=1`);
  await page.waitForFunction(() => window.__mjswanReady || window.__mjswanError, undefined, { timeout: 90000 });
  const ready = await page.evaluate(() => window.__mjswanReady);
  assert.equal(ready, true, 'scene and policy must load');

  // Verify Safety, Smart Control, FSM sidebar sections and floating FSM HUD appear.
  await page.getByText('安全检测 · RULES v1').waitFor({ timeout: 30000 });
  await page.getByText('智能控制 · 表演与自救').waitFor({ timeout: 30000 });
  await page.getByText('状态机 · FSM 可视化').waitFor({ timeout: 30000 });
  await page.getByText('状态机 · FSM 实时流向').waitFor({ timeout: 30000 });
  await page.getByText('快捷键提示', { exact: true }).waitFor({ timeout: 30000 });

  // Turn on floating safety monitor too and verify all 3 top-left cards stack with zero overlap.
  await page.getByLabel('悬浮监看').click();
  await page.getByText('安全围栏 · 实时监看').waitFor({ timeout: 10000 });
  const boxes = await page.evaluate(() => {
    const labels = ['快捷键提示', '状态机 · FSM 实时流向', '安全围栏 · 实时监看'];
    return labels.map((text) => {
      const el = Array.from(document.querySelectorAll('.glass-panel')).find((n) => n.textContent?.includes(text));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { text, top: r.top, bottom: r.bottom };
    });
  });
  assert.ok(boxes.every(Boolean), 'all three floating HUD cards must be rendered');
  assert.ok(boxes[0].bottom <= boxes[1].top + 1, `teleop (${boxes[0].bottom}) must not overlap FSM (${boxes[1].top})`);
  assert.ok(boxes[1].bottom <= boxes[2].top + 1, `FSM (${boxes[1].bottom}) must not overlap safety (${boxes[2].top})`);

  // Verify each card can be closed individually.
  await page.getByRole('button', { name: '关闭快捷键提示' }).click();
  await page.getByRole('button', { name: '关闭安全监看悬浮窗' }).click();
  await page.getByRole('button', { name: '关闭状态机悬浮窗' }).click();

  // Wait for extended ONNX models to finish loading (enters 双足待机 or 已就绪).
  await page.waitForFunction(
    () => !document.body.innerText.includes('正在加载 V038 扩展模型'),
    undefined,
    { timeout: 60000 },
  );
  await page.waitForFunction(() => window.__pikachuGate?.time > 1.0, undefined, { timeout: 60000 });

  // Test biped -> crawl transition does not false-trip safety fence.
  await page.keyboard.press('KeyF');
  await page.waitForFunction(
    () => window.__pikachuGate && window.__pikachuGate.phase < 0.7,
    undefined,
    { timeout: 30000 },
  );
  const trippedDuringDown = await page.evaluate(() => document.body.innerText.includes('阻尼锁存'));
  assert.equal(trippedDuringDown, false, 'transition_down must not false-trip the safety fence');

  // Test manual damping -> latched -> reset clears latch.
  await page.getByRole('button', { name: '立即阻尼' }).click();
  await page.getByText(/阻尼锁存/).first().waitFor({ timeout: 10000 });

  await page.getByRole('button', { name: '重置并解除锁存' }).click();
  await page.getByText('安全监测中').first().waitFor({ timeout: 10000 });

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
  console.log('V038 Safety (incl. transition_down), Smart Control, stacked HUD & close buttons passed.');
} finally {
  await browser.close();
}
