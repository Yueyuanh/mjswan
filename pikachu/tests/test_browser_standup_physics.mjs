import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const site = path.resolve(process.env.PIKACHU_SITE_DIR || 'pikachu/dist');
const cases = [
  { name: 'stand-hold', auto: false, steps: 2400 },
  ...Array.from({ length: 6 }, (_, skill) => ({ name: `auto-biped-${skill + 1}`, auto: true, skill, steps: 2400 })),
  { name: 'repeated-cycle', auto: false, steps: 3000, repeat: true },
  { name: 'up-then-walk', auto: false, steps: 2200, walk: true },
  { name: 'crawl-drive-to-up', auto: false, steps: 2400, crawlDrive: true },
  ...['KeyW', 'KeyS', 'KeyA', 'KeyQ'].map(key => ({ name: `keyboard-${key}-to-up`, auto: false, steps: 2200, key })),
].filter(item => !process.env.PIKACHU_STANDUP_CASES || process.env.PIKACHU_STANDUP_CASES.split(',').includes(item.name));
assert.ok(cases.length, 'select at least one standup case');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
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
      const engine = window.__engine; engine.pause();
      const { parseManifest } = await import('/src/manifest/index.ts');
      const { V038PilotController } = await import('/src/teleop/v038Orchestrator.ts');
      const catalog = parseManifest(await (await fetch('/gate-site/manifest.json')).text(),
        file => async () => (await fetch('/gate-site/' + file)).arrayBuffer());
      const plugins = await import('/gate-site/' + catalog.pluginsPath);
      const scene = catalog.projects.find(p => p.id === 'pikachu_v038_pilot').scenes.find(s => s.id === 'gated_posture_transition');
      const input = await scene.buildScene({ policy: scene.policies[0].id, skin: null, splat: null });
      input.plugins = plugins; input.policy.plugins = plugins; input.startPaused = true;
      await engine.loadScene(input); engine.setGroundFriction(0.8);
      const controller = await V038PilotController.create('/gate-site/');
      for (let i = 0; i < 1000 && !controller.snapshot().fsm.ready; i++) await new Promise(resolve => setTimeout(resolve, 10));
      if (!controller.snapshot().fsm.ready) throw new Error('Extended policies did not load');
      controller.setAutoIdle(item.auto); controller.setAutoRecovery(false);
      if (item.auto) controller.pickRandomSkill = group => group === 'biped' ? item.skill : 0;
      engine.setControlStepHook(controller);
      let keyRoot;
      if (item.key) {
        const React = (await import('/node_modules/.vite/deps/react.js')).default;
        const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
        const { useKeyboardTeleop } = await import('/src/teleop/keyboardTeleop.ts');
        const engineRef = { current: engine };
        function Keyboard() {
          const [state, setState] = React.useState(engine.getState());
          React.useEffect(() => engine.subscribe(setState), []);
          useKeyboardTeleop(engineRef, state.commands, state.commandValues, 'Pikachu V038 Pilot');
          return null;
        }
        const host = document.createElement('div'); document.body.append(host);
        keyRoot = createRoot(host); keyRoot.render(React.createElement(Keyboard));
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const runtime = engine.runtime, trace = [];
      for (let i = 0; i < item.steps; i++) {
        if (i === 150 || (item.repeat && i === 1550)) engine.commands.set('posture:biped', 0);
        if (item.key && i === 600) {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: item.key }));
          await new Promise(resolve => setTimeout(resolve, 900));
        }
        if (i === 700 || (item.repeat && i === 2100)) {
          if (item.key) {
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
            await new Promise(resolve => setTimeout(resolve, 100));
          } else engine.commands.set('posture:biped', 1);
        }
        if (item.key && i === 710) window.dispatchEvent(new KeyboardEvent('keydown', { code: item.key, repeat: true }));
        if (item.key && i % 50 === 0) await new Promise(resolve => setTimeout(resolve, 45));
        if (item.crawlDrive && i >= 600 && i < 700) engine.commands.set('twist:lin_vel_x', 0.15);
        if (item.walk && i >= 1300 && i < 1700) engine.commands.set('twist:lin_vel_x', 0.1 * Math.min(1, (i - 1300) / 40));
        if (item.walk && i === 1700) engine.commands.set('twist:lin_vel_x', 0);
        await runtime.beginControlStep();
        const gate = window.__pikachuGate;
        const diverged = runtime.executeSimulationSteps(0, runtime.decimation);
        await runtime.endControlStep(diverged);
        const snapshot = controller.snapshot(), q = runtime.mjData.qpos;
        trace.push({ i, time: runtime.mjData.time, z: q[2], x: q[0], y: q[1],
          upright: 1 - 2 * (q[4] ** 2 + q[5] ** 2), phase: gate.phase, direction: gate.direction,
          stage: gate.stage, state: snapshot.fsm.state, note: snapshot.fsm.note,
          hold_valid: gate.observation[64], latched: snapshot.safety.latched, reason: snapshot.safety.reason,
          skill: snapshot.fsm.activeSkillCode, commands: item.key ? { ...engine.getState().commandValues } : undefined, diverged });
        if (diverged || snapshot.safety.latched) break;
      }
      keyRoot?.unmount();
      controller.dispose(); engine.setControlStepHook(null);
      return { ...item, trace };
    }, item);
    const up = result.trace.find(row => row.i > 700 && row.direction === 1);
    const complete = up && result.trace.find(row => row.i > up.i && row.direction === 0 && row.phase >= 1 - 1e-6);
    const afterUp = complete ? result.trace.filter(row => row.i >= complete.i + 50 && (!item.repeat || row.i < 1550 || row.i > 2500)) : [];
    const summary = { name: item.name, up_step: up?.i, completed_step: complete?.i,
      final_height_m: result.trace.at(-1).z, final_upright: result.trace.at(-1).upright,
      min_hold_height_m: afterUp.length ? Math.min(...afterUp.map(row => row.z)) : null,
      min_hold_upright: afterUp.length ? Math.min(...afterUp.map(row => row.upright)) : null,
      latch: result.trace.find(row => row.latched)?.reason ?? null,
      completed_steps: result.trace.length,
      up_anchor_valid_frames: result.trace.filter(row => row.direction === 1 && row.hold_valid !== 0).length,
      walk_dx_m: item.walk ? result.trace[1699]?.x - result.trace[1299]?.x : null };
    results.push({ ...summary, trace: result.trace });
    console.log(JSON.stringify(summary));
  }
  const report = process.env.PIKACHU_STANDUP_REPORT || 'pikachu/.cache/standup_alignment.json';
  await fs.mkdir(path.dirname(report), { recursive: true });
  await fs.writeFile(report, JSON.stringify({ protocol: 'standup-alignment-v1', dt: 0.02, friction: 0.8, seed: '0xc0ffee', results, errors }, null, 2) + '\n');
  assert.deepEqual(errors, []);
  for (const result of results) {
    assert.ok(result.completed_step, `${result.name}: up transition did not finish`);
    assert.equal(result.up_anchor_valid_frames, 0, `${result.name}: stale stand anchor during up`);
    if (result.name === 'up-then-walk') assert.ok(result.walk_dx_m > 0.4, 'post-up forward command must move the robot');
    assert.equal(result.latch, null, `${result.name}: ${result.latch}`);
    assert.ok(result.min_hold_height_m > 0.18, `${result.name}: height ${result.min_hold_height_m}`);
    assert.ok(result.min_hold_upright > 0.8, `${result.name}: upright ${result.min_hold_upright}`);
    assert.equal(result.completed_steps, cases.find(item => item.name === result.name).steps);
  }
} finally { await browser.close(); }
