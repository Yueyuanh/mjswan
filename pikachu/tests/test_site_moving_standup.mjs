import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const base = process.env.PIKACHU_TEST_URL || 'http://127.0.0.1:8098/';
const output = process.env.PIKACHU_SITE_REPORT || 'pikachu/.cache/priority_site_interaction.json';
const entries = ['keyboard', 'posture-button', 'startup-button'].filter(name =>
  !process.env.PIKACHU_TEST_CASES || process.env.PIKACHU_TEST_CASES.split(',').includes(name));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
try {
  for (const entry of entries) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '?pikachu_debug=1');
    await page.waitForFunction(() => window.__mjswanReady, undefined, { timeout: 90000 });
    await page.getByText('智能控制 · 表演与自救', { exact: true }).waitFor({ timeout: 60000 });
    await page.waitForFunction(() => !document.body.innerText.includes('正在加载 V038 扩展模型'), undefined, { timeout: 60000 });
    for (const label of ['闲置自动表演 (3s→动作→冷却)', '急停后自动倒地自救 (Recovery→Getup)']) {
      const checkbox = page.getByLabel(label, { exact: true });
      if (await checkbox.isChecked()) await checkbox.uncheck();
    }
    await page.waitForFunction(() => window.__pikachuGate?.time > 2, undefined, { timeout: 60000 });
    await page.locator('canvas').first().click({ position: { x: 400, y: 150 } });
    await page.keyboard.press('KeyF');
    await page.waitForFunction(() => window.__pikachuGate?.phase === 0, undefined, { timeout: 90000 });
    const down = await page.evaluate(() => window.__pikachuGate.time);
    await page.waitForFunction(t => window.__pikachuGate.time > t + 2, down, { timeout: 60000 });
    await page.locator('canvas').first().click({ position: { x: 400, y: 150 } });
    const start = await page.evaluate(() => ({ ...window.__pikachuGate }));
    await page.keyboard.down('KeyW');
    await page.waitForFunction(t => window.__pikachuGate.time > t + 4, start.time, { timeout: 60000 });
    const driven = await page.evaluate(() => ({ ...window.__pikachuGate }));
    assert.ok(Math.hypot(driven.rootPos[0] - start.rootPos[0], driven.rootPos[1] - start.rootPos[1]) > 0.1,
      `${entry}: the entry must actually be moving`);
    await page.evaluate(() => {
      window.__standupTrace = [];
      window.__standupPrepare = [];
      window.addEventListener('pikachu-posture-prepare', event => window.__standupPrepare.push({ time: window.__pikachuGate.time, ...event.detail }));
      window.addEventListener('pikachu-gate-progress', () => {
        const gate = window.__pikachuGate;
        if (gate) window.__standupTrace.push({ ...gate, observation: undefined });
      });
    });
    if (entry === 'keyboard') await page.keyboard.press('KeyF');
    else await page.getByRole('button', { name: entry === 'posture-button' ? '切换双足' : '开机到双足', exact: true }).click();
    await page.waitForFunction(t => window.__pikachuGate.time > t + 20, driven.time, { timeout: 120000 });
    const result = await page.evaluate(() => {
      const gate = window.__pikachuGate;
      return { time_s: gate.time, height_m: gate.rootPos[2],
        upright: 1 - 2 * (gate.rootQuat[1] ** 2 + gate.rootQuat[2] ** 2), phase: gate.phase,
        damped: document.body.innerText.includes('阻尼锁存'),
        build: document.querySelector('meta[name="mjswan-build-date"]')?.content,
        preparation: window.__standupPrepare, trace: window.__standupTrace };
    });
    results.push({ entry, ...result, errors });
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, JSON.stringify({ base, results }, null, 2) + '\n');
    assert.deepEqual(errors, []);
    assert.ok(result.phase >= 1 - 1e-6 && result.height_m > 0.18 && result.upright > 0.8 && !result.damped, entry);
    assert.equal(result.preparation.filter(event => event.active).length, 1, 'one latched request per entry');
    assert.equal(result.preparation.at(-1).active, false);
    await page.screenshot({ path: output.replace(/\.json$/, `_${entry}.png`) });
    console.log(JSON.stringify({ entry, ...result, trace: undefined }));
    await page.keyboard.up('KeyW');
    await page.close();
  }
} finally { await browser.close(); }
