import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

// Run against the Vite engine harness and the exact models/policies being published.
const site = path.resolve(process.env.PIKACHU_SITE_DIR || 'pikachu/.cache/site_release');
const origin = process.env.PIKACHU_ENGINE_URL || 'http://127.0.0.1:5178';
const manifest = JSON.parse(await readFile(path.join(site, 'manifest.json'), 'utf8'));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  for (const project of manifest.projects) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route('**/xr-site/**', async (route) => {
      const relative = new URL(route.request().url()).pathname.slice('/xr-site/'.length);
      const file = path.resolve(site, decodeURIComponent(relative));
      assert.ok(file.startsWith(`${site}${path.sep}`));
      await stat(file);
      await route.fulfill({ path: file, ...(file.endsWith('.js') ? { contentType: 'text/javascript' } : {}) });
    });
    await page.goto(`${origin}/harness-interaction.html?pikachu_debug=1`);
    await page.waitForFunction(() => window.__ready, undefined, { timeout: 90000 });
    await page.evaluate(async (projectId) => {
      const { parseManifest } = await import('/src/manifest/index.ts');
      const text = await (await fetch('/xr-site/manifest.json')).text();
      const catalog = parseManifest(text, (file) => async () => (await fetch(`/xr-site/${file}`)).arrayBuffer());
      const plugins = await import(`/xr-site/${catalog.pluginsPath}`);
      const project = catalog.projects.find((project) => project.id === projectId);
      const scene = project.scenes.find((scene) => scene.id === 'gated_posture_transition');
      const input = await scene.buildScene({ policy: scene.policies[0].id, skin: null, splat: null });
      input.plugins = plugins; input.policy.plugins = plugins;
      await window.__engine.loadScene(input);
      window.__engine.xr.setHandTracking(true);
      await window.__engine.runtime.rebuildModel(true);
    }, project.id);
    await page.waitForFunction(() => window.__pikachuGate?.time > 1, undefined, { timeout: 90000 });
    const result = await page.evaluate(async () => {
      const runtime = window.__engine.runtime;
      await runtime.stop();
      const model = runtime.mjModel, data = runtime.mjData, mj = runtime.mujoco;
      const hand = runtime.renderer.xr.getHand(0);
      const second = runtime.renderer.xr.getHand(1);
      hand.visible = true; second.visible = false;
      hand.joints = {};
      const set = (name, x, y, z) => {
        hand.joints[name] = { visible: true, getWorldPosition: (v) => v.set(x, z, -y) };
      };
      const body = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, 'robot/base_link');
      const torso = mj.mj_name2id(model, mj.mjtObj.mjOBJ_GEOM.value, 'robot/crawl_torso_collision');
      const height = data.xpos[body * 3 + 2];
      // Suspend the initial pose clear of the floor to isolate hand/robot contact.
      data.qpos[2] += 0.8;
      data.qvel.fill(0);
      mj.mj_forward(model, data);
      const center = Array.from(data.geom_xpos.slice(torso * 3, torso * 3 + 3));
      const y = center[1] - model.geom_size[torso * 3 + 1] - 0.017;
      const z = center[2];
      const pose = (dy, dz) => {
        set('wrist', center[0] - 0.045, y + dy, z + dz);
        set('index-finger-phalanx-proximal', center[0] + 0.045, y + dy, z + 0.015 + dz);
        set('pinky-finger-phalanx-proximal', center[0] + 0.04, y + dy, z - 0.015 + dz);
      };
      pose(0, 0);
      runtime.handMocap.update(model, data);
      mj.mj_forward(model, data);
      const handBodies = new Set(runtime.handMocap.bodyIds());
      const contacts = () => {
        let count = 0;
        for (let c = 0; c < data.ncon; c++) {
          const contact = data.contact.get(c);
          const a = model.geom_bodyid[contact.geom1], b = model.geom_bodyid[contact.geom2];
          if ((a === body && handBodies.has(b)) || (b === body && handBodies.has(a))) count++;
          contact.delete();
        }
        return count;
      };
      const initialContacts = contacts();
      const beforeY = data.xpos[body * 3 + 1];
      for (let i = 0; i < 12; i++) {
        pose(i * 0.001, 0);
        runtime.handMocap.update(model, data);
        mj.mj_step(model, data);
      }
      const pushed = data.xpos[body * 3 + 1] - beforeY;
      // Return to an identical, suspended pose before the grab test.
      mj.mj_resetDataKeyframe(model, data, 0);
      data.qpos[2] += 0.8;
      runtime.handMocap.park(data);
      hand.inputState.pinching = false;
      pose(0, 0);
      runtime.handMocap.update(model, data);
      mj.mj_forward(model, data);
      hand.inputState.pinching = true;
      runtime.handMocap.update(model, data);
      const grab = mj.mj_name2id(model, mj.mjtObj.mjOBJ_EQUALITY.value, 'mjswan_xr0_grab');
      const grabbed = data.eq_active[grab];
      const beforeZ = data.xpos[body * 3 + 2];
      for (let i = 1; i <= 100; i++) {
        pose(0, i * 0.003);
        runtime.handMocap.update(model, data);
        for (let j = 0; j < 2; j++) mj.mj_step(model, data);
      }
      const lifted = data.xpos[body * 3 + 2] - beforeZ;
      for (let i = 0; i < 50; i++) {
        pose(0, 0.3);
        runtime.handMocap.update(model, data);
        mj.mj_step(model, data);
      }
      const held = data.xpos[body * 3 + 2] - beforeZ;
      hand.visible = false;
      runtime.handMocap.update(model, data);
      const released = data.eq_active[grab] === 0;
      return {
        initialContacts, pushed, grabbed, lifted, held, released,
        finite: Array.from(data.qpos).every(Number.isFinite),
        mass: Array.from(model.body_mass).filter((_, i) => !handBodies.has(i)).reduce((a, b) => a + b, 0),
        policyObservationWidth: window.__pikachuGate.observation.length,
        originalHeight: height,
      };
    });
    console.log(JSON.stringify({ project: project.id, ...result }));
    assert.ok(result.initialContacts > 0, 'hand contacts reach the actual robot');
    assert.ok(result.pushed > 0.001, 'hand contact pushes the actual robot');
    assert.equal(result.grabbed, 1);
    assert.ok(result.lifted > 0.15, `robot lift: ${result.lifted}`);
    assert.ok(result.held > 0.15, `robot hold: ${result.held}`);
    assert.ok(result.released && result.finite);
    assert.deepEqual(errors, []);
    const model = await readFile(path.join(site, project.id, 'gated_posture_transition/scene.mjz'));
    console.log(`model_sha256=${createHash('sha256').update(model).digest('hex')}`);
    await page.close();
  }
} finally {
  await browser.close();
}
