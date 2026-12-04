import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const site = path.resolve(process.env.PIKACHU_SITE_DIR || 'pikachu/dist');
const cases = [
  { name: 'forward', twist: [0.6, 0, 0] },
  { name: 'fast-forward', twist: [0.8, 0, 0] },
  { name: 'backward', twist: [-0.45, 0, 0] },
  { name: 'lateral', twist: [0, 0.35, 0] },
  { name: 'turn', twist: [0, 0, 0.5] },
  { name: 'idle', twist: [0, 0, 0] },
  { name: 'idle-roundtrip', twist: [0, 0, 0], upAt: 550 },
];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const results = [], errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/gate-site/**', async route => {
    const file = path.resolve(site, decodeURIComponent(new URL(route.request().url()).pathname.slice('/gate-site/'.length)));
    assert.ok(file.startsWith(site + path.sep));
    await route.fulfill({ path: file, ...(file.endsWith('.js') ? { contentType: 'application/javascript' } : {}) });
  });
  await page.goto(`${process.env.PIKACHU_HARNESS_URL || 'http://127.0.0.1:5178'}/harness-interaction.html?pikachu_debug=1`);
  await page.waitForFunction(() => window.__ready, undefined, { timeout: 90000 });
  for (const item of cases) {
    const result = await page.evaluate(async item => {
      const engine = window.__engine;
      const { parseManifest } = await import('/src/manifest/index.ts');
      const catalog = parseManifest(await (await fetch('/gate-site/manifest.json')).text(),
        file => async () => (await fetch('/gate-site/' + file)).arrayBuffer());
      const plugins = await import('/gate-site/' + catalog.pluginsPath);
      const scene = catalog.projects.find(project => project.id === 'pikachu_v038_pilot').scenes
        .find(scene => scene.id === 'gated_posture_transition');
      const input = await scene.buildScene({ policy: scene.policies[0].id, skin: null, splat: null });
      input.plugins = plugins; input.policy.plugins = plugins; input.startPaused = true;
      await engine.loadScene(input);
      const runtime = engine.runtime, trace = [];
      for (let i = 0; i < (item.upAt ? 1050 : 750); i++) {
        if (i >= 100 && i < 250) {
          for (const [axis, id] of ['lin_vel_x', 'lin_vel_y', 'ang_vel_z'].entries()) {
            engine.commands.set('twist:' + id, item.twist[axis] * Math.min(1, (i - 100) / 40));
          }
        }
        if (i === 250) engine.commands.set('posture:biped', 0);
        if (i === item.upAt) engine.commands.set('posture:biped', 1);
        await runtime.beginControlStep();
        const gate = window.__pikachuGate;
        const measured = {
          speed: Math.hypot(...gate.rootLinVel.slice(0, 2)),
          angular: Math.hypot(...gate.rootAngVel),
          upright: 1 - 2 * (gate.rootQuat[1] ** 2 + gate.rootQuat[2] ** 2),
        };
        const diverged = runtime.executeSimulationSteps(0, runtime.decimation);
        await runtime.endControlStep(diverged);
        if (diverged) throw new Error('Physics diverged');
        trace.push({ i, time: gate.time, phase: gate.phase, direction: gate.direction, stage: gate.stage,
          ...measured, z: runtime.mjData.qpos[2], q: Array.from(runtime.mjData.qpos.slice(3, 7)),
          twist: Array.from(runtime.commandManager.getCommand('twist')) });
      }
      return { ...item, trace };
    }, item);
    const request = result.trace[250];
    assert.equal(request.phase, 1);
    assert.equal(request.direction, 0);
    assert.equal(request.stage, 'braking');
    const firstDown = result.trace.slice(250).find(row => row.phase < 1);
    assert.ok(firstDown, `${item.name}: down transition did not start`);
    const braking = result.trace.slice(250, firstDown.i);
    assert.ok(braking.every(row => row.phase === 1 && row.direction === 0 && row.twist.every(value => value === 0)));
    assert.ok(firstDown.time - request.time >= 0.6 - 1e-6);
    const stable = result.trace.filter(row => row.i >= 250 && row.i <= firstDown.i && row.time >= firstDown.time - 0.3 - 1e-6);
    assert.ok(stable.at(-1).time - stable[0].time >= 0.3 - 1e-6);
    assert.ok(stable.every(row => row.speed <= 0.06 && row.angular <= 0.2 && row.upright >= Math.cos(Math.PI / 9)));
    assert.ok(result.trace.every(row => Number.isFinite(row.z) && row.q.every(Number.isFinite)));
    const last = result.trace.at(-1);
    assert.equal(last.phase, item.upAt ? 1 : 0);
    assert.ok(last.z > 0.19, `${item.name}: unexpected final height ${last.z}`);
    if (item.upAt) assert.ok(last.upright > 0.8);
    const summary = { name: item.name, braking_s: firstDown.time - request.time,
      first_down_speed_m_s: firstDown.speed, first_down_angular_rad_s: firstDown.angular,
      final_height_m: last.z, final_phase: last.phase };
    console.log(JSON.stringify(summary));
    results.push({ ...summary, trace: result.trace });
  }
  assert.deepEqual(errors, []);
  const report = process.env.PIKACHU_BRAKE_REPORT || 'pikachu/.cache/gate_brake/release_20261204.json';
  await fs.mkdir(path.dirname(report), { recursive: true });
  await fs.writeFile(report, JSON.stringify({ dt: 0.02, request_step: 250, cases, results, errors }, null, 2) + '\n');
} finally {
  await browser.close();
}
