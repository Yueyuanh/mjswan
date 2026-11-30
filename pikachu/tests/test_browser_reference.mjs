import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({viewport: {width: 1440, height: 960}});
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
try {
  await page.route(/\/reference\/(stand_idle|stand_wave)\.json$/, (route) => route.fulfill({
    json: { fps: 30, keyframes: [
      { root_pos: [0, 0, 0.22], root_quat: [0, 0, 0, 1], joint_pos: {} },
      { root_pos: [0, 0, 0.22], root_quat: [0, 0, 0, 1], joint_pos: {} },
    ] },
  }));
  await page.goto(process.env.PIKACHU_TEST_URL || 'http://127.0.0.1:8094/');
  const checkbox = page.getByLabel('Enable Reference');
  await checkbox.waitFor({timeout: 90000});
  const posture = page.getByRole('button', {name: '切换四足'});
  await posture.waitFor({timeout: 90000});
  assert.ok((await checkbox.boundingBox()).y > (await posture.boundingBox()).y);
  await page.screenshot({path: '/tmp/pikachu_reference_gate.png'});
  await checkbox.click();
  await page.getByRole('textbox', {name: 'Motion', exact: true}).waitFor({timeout: 90000});
  await page.getByRole('button', {name: 'Pause', exact: true}).waitFor();
  await page.getByRole('textbox', {name: 'Motion', exact: true}).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((input) => input.value === 'stand_look_around'), {timeout: 30000});
  await page.waitForTimeout(500);
  await page.screenshot({path: '/tmp/pikachu_reference_enabled.png'});
  assert.equal(await checkbox.isChecked(), true);
  await page.getByRole('button', {name: 'Pause', exact: true}).click();
  await page.getByRole('button', {name: 'Play', exact: true}).click();
  await page.getByRole('textbox', {name: 'Motion', exact: true}).click();
  const nextMotion = page.waitForResponse((response) => response.url().endsWith('/reference/stand_to_crawl.json') && response.ok());
  await page.getByRole('option', {name: 'stand_to_crawl', exact: true}).click();
  await nextMotion;
  await page.waitForTimeout(1000);
  await page.getByRole('textbox', {name: 'Motion', exact: true}).click();
  await page.getByRole('option', {name: 'stand_wave', exact: true}).click();
  await page.waitForFunction(() => [...document.querySelectorAll('input')].some((input) => input.value === 'crawl_idle'), {timeout: 30000});
  await checkbox.click();
  await posture.waitFor({state: 'visible', timeout: 90000});
  await page.waitForTimeout(1500);
  assert.deepEqual(errors, []);
  console.log('Reference library auto-advance, pause/play, manual selection and gate restore passed');
} finally {
  await browser.close();
}
