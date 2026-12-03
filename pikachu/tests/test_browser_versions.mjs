import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 960}});
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${process.env.PIKACHU_TEST_URL || 'http://127.0.0.1:8096/'}?pikachu_debug=1`);
  const version = page.getByRole('textbox', {name: 'Robot version', exact: true});
  const scene = page.getByRole('textbox', {name: 'Scene', exact: true});
  const reference = page.getByLabel('Enable Reference');
  await version.waitFor({timeout: 90000});
  assert.equal(await version.inputValue(), 'Pikachu V038 Pilot');
  assert.ok((await version.boundingBox()).y < (await scene.boundingBox()).y);
  await page.getByLabel('Skin springs', {exact: true}).waitFor({timeout: 90000});
  assert.equal(await page.getByLabel('Skin springs', {exact: true}).isChecked(), false);
  await page.waitForFunction(() => window.__pikachuGate?.time > 1, {timeout: 90000});
  const pilot = await page.evaluate(() => window.__pikachuGate);
  assert.ok(pilot.rootPos.every(Number.isFinite));
  assert.equal(pilot.observation.length, 65);
  assert.ok(pilot.rootPos[2] > 0.18 && pilot.rootPos[2] < 0.28, `Pilot standing height: ${pilot.rootPos[2]}`);
  // XR's Skin view calls this same X-key callback, including its serialized skin loads.
  await page.locator('canvas').first().click({position: {x: 400, y: 150}});
  for (const [enabled, beside] of [[true, false], [true, false], [false, false], [true, true]]) {
    await page.keyboard.press('x');
    await page.waitForFunction(({enabled, beside}) =>
      document.querySelector('#skin-enabled')?.checked === enabled &&
      document.querySelector('#skin-beside')?.checked === beside, {enabled, beside});
  }
  await page.getByLabel('Skin springs', {exact: true}).waitFor({timeout: 90000});
  await page.getByLabel('Skin skeleton', {exact: true}).click();
  await page.screenshot({path: '/tmp/pikachu_site_v038.png'});
  await page.getByRole('button', {name: '切换四足'}).click();
  await page.waitForFunction(() => window.__pikachuGate?.phase === 0, {timeout: 90000});
  assert.deepEqual(await page.locator('[role="slider"]').evaluateAll(sliders =>
    sliders.slice(0, 3).map(slider => [Number(slider.getAttribute('aria-valuemin')), Number(slider.getAttribute('aria-valuemax'))])),
  [[-0.5, 0.5], [-0.5, 0.5], [-0.5, 0.5]]);
  await page.getByRole('button', {name: '切换双足'}).click();
  await page.waitForFunction(() => window.__pikachuGate?.phase === 1, {timeout: 90000});
  const upTime = await page.evaluate(() => window.__pikachuGate.time);
  await page.waitForFunction(time => window.__pikachuGate?.time > time + 1, upTime, {timeout: 90000});
  const up = await page.evaluate(() => window.__pikachuGate);
  const [, qx, qy] = up.rootQuat;
  assert.ok(up.rootPos[2] > 0.18, `V038 post-transition standing height: ${up.rootPos[2]}`);
  assert.ok(1 - 2 * (qx * qx + qy * qy) > 0.8, `V038 post-transition orientation: ${up.rootQuat}`);
  await page.getByRole('button', {name: '切换四足'}).click();
  await page.waitForFunction(() => window.__pikachuGate?.phase === 0, {timeout: 90000});
  await page.locator('canvas').first().click({position: {x: 400, y: 150}});
  await page.keyboard.down('w');
  await page.waitForFunction(() => Number(document.querySelector('input[inputmode="decimal"]')?.value) > 0.35);
  await page.keyboard.up('w');
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.__pikachuGate?.phase === 1, {timeout: 90000});
  await reference.click();
  await page.getByRole('textbox', {name: 'Motion', exact: true}).waitFor({timeout: 90000});
  await version.click();
  await page.getByRole('option', {name: 'Pikachu V0375', exact: true}).click();
  await page.waitForFunction(() => document.querySelector('#robot-version-select')?.value === 'Pikachu V0375');
  await page.getByRole('button', {name: '切换四足'}).waitFor({timeout: 90000});
  assert.equal(await reference.isChecked(), false);
  await reference.click();
  await page.getByRole('textbox', {name: 'Motion', exact: true}).waitFor({timeout: 90000});
  await page.screenshot({path: '/tmp/pikachu_site_v0375_reference.png'});
  await version.click();
  await page.getByRole('option', {name: 'Pikachu V038 Pilot', exact: true}).click();
  await page.getByRole('button', {name: '切换四足'}).waitFor({timeout: 90000});
  assert.equal(await reference.isChecked(), false);
  await scene.click();
  await page.getByRole('option', {name: 'Quadruped crawling', exact: true}).click();
  await page.waitForFunction(() => document.querySelector('#policy-select')?.value === 'Quadruped crawling');
  await page.getByLabel('Skin springs', {exact: true}).waitFor({timeout: 90000});
  assert.deepEqual(await page.locator('[role="slider"]').evaluateAll(sliders =>
    sliders.slice(0, 3).map(slider => [Number(slider.getAttribute('aria-valuemin')), Number(slider.getAttribute('aria-valuemax'))])),
  [[-0.5, 0.5], [-0.5, 0.5], [-0.5, 0.5]]);
  assert.deepEqual(errors, []);
  console.log(`Robot versions, V1 skin, reference and switch restoration passed; V038 root height ${pilot.rootPos[2].toFixed(4)} m, post-transition ${up.rootPos[2].toFixed(4)} m.`);
} finally {
  await browser.close();
}
