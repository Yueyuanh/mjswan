import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const file = process.env.PIKACHU_METRICS_CSV;
assert.ok(file, 'PIKACHU_METRICS_CSV must select a recorded CSV segment');
const output = process.env.PIKACHU_DASHBOARD_REPORT || 'pikachu/.cache/priority_dashboard_import.json';
const base = process.env.PIKACHU_DASHBOARD_URL || 'http://127.0.0.1:8009/';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + 'scripts/plot_logs/metrics_csv_dashboard.html?csv=' + encodeURIComponent(file));
  await page.waitForFunction(() => typeof DATA !== 'undefined' && DATA?.time?.length === 1000, undefined, { timeout: 60000 });
  await page.waitForFunction(() => Number.isFinite(document.querySelector('#sync-video')?.duration), undefined, { timeout: 30000 });
  await page.evaluate(() => { const video = document.querySelector('#sync-video'); video.pause(); video.currentTime = 3; });
  await page.waitForFunction(() => document.querySelector('#sync-video')?.readyState >= 2, undefined, { timeout: 30000 });
  if (process.env.PIKACHU_MOTOR_CONFIG) {
    await page.locator('#motor-config-input').setInputFiles(path.resolve(process.env.PIKACHU_MOTOR_CONFIG));
    await page.waitForFunction(() => Object.keys(MOTOR_OVERRIDES).length === 23, undefined, { timeout: 10000 });
  }
  const result = await page.evaluate(() => {
    const video = document.querySelector('#sync-video');
    return { motor_assignments: Object.keys(MOTOR_OVERRIDES).length, samples: DATA.time.length, metrics: Object.keys(DATA.values).length,
      joints: Object.keys(DATA.values).filter(key => key.startsWith('joint_position_rad/')).length,
      video: video.getAttribute('src'), duration_s: video.duration, video_width: video.videoWidth, video_height: video.videoHeight };
  });
  assert.equal(result.joints, 23);
  if (process.env.PIKACHU_MOTOR_CONFIG) assert.equal(result.motor_assignments, 23);
  assert.ok(result.metrics >= 420);
  assert.ok(Math.abs(result.duration_s - 20) < 0.05);
  assert.equal(result.video_width, 1280);
  assert.equal(result.video_height, 720);
  assert.ok(result.video.includes(path.basename(file, '.csv') + '.mp4'));
  assert.deepEqual(errors, []);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await page.screenshot({ path: output.replace(/\.json$/, '.png') });
  await fs.writeFile(output, JSON.stringify({ file, ...result, errors }, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
