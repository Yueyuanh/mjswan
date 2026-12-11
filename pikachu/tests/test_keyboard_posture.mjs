import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.goto(`${process.env.PIKACHU_HARNESS_URL || 'http://127.0.0.1:5178'}/harness-interaction.html`);
  await page.waitForFunction(() => window.__ready, undefined, { timeout: 60000 });
  await page.evaluate(async () => {
    const React = (await import('/node_modules/.vite/deps/react.js')).default;
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
    const { useKeyboardTeleop } = await import('/src/teleop/keyboardTeleop.ts');
    const values = { 'twist:lin_vel_x': 0, 'twist:lin_vel_y': 0, 'twist:ang_vel_z': 0, 'posture:biped': 0 };
    const commands = Object.keys(values).map(id => ({ id, type: 'slider', min: -0.5, max: 0.5 }));
    const engineRef = { current: { commands: { set: (id, value) => { values[id] = value; } }, getState: () => ({ xrSessions: [] }) } };
    window.__keys = values;
    function Probe() { window.__teleop = useKeyboardTeleop(engineRef, commands, values, 'Pikachu V038 Pilot'); return null; }
    const host = document.createElement('div'); document.body.append(host);
    createRoot(host).render(React.createElement(Probe));
  });
  await page.waitForFunction(() => window.__teleop?.available);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__keys['twist:lin_vel_x'] > 0.3);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(250);
  const stopped = await page.evaluate(() => ({ ...window.__keys, held: [...window.__teleop.held] }));
  assert.deepEqual(stopped.held, [], 'F must release drive keys before deferred posture preparation');
  assert.equal(stopped['twist:lin_vel_x'], 0, 'held W must not resume acceleration after F');
  assert.equal(stopped['posture:biped'], 1);
  await page.keyboard.down('KeyW'); // Native key repeat while the physical key remains held.
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => window.__keys['twist:lin_vel_x']), 0);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__keys['twist:lin_vel_x'] > 0.1);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => window.__keys['twist:lin_vel_x']), 0, 'F also stops the release ramp');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('pikachu-posture-prepare', { detail: { active: true } })));
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__keys['twist:lin_vel_x']), 0, 'preparation locks drive input for buttons too');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('pikachu-gate-progress', { detail: { target: 0, phase: 0 } })));
  assert.equal(await page.evaluate(() => window.__teleop.transitioning), true, 'an idle gate must not unlock preparation');
  await page.keyboard.up('KeyW');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('pikachu-posture-prepare', { detail: { active: false } })));
  console.log('Keyboard F releases held drive keys, ignores repeats, stops ramps and permits a fresh press.');
} finally { await browser.close(); }
