import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const base = process.env.PIKACHU_TEST_URL || 'https://127.0.0.1:8445/';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && /shader|WebGLProgram|VALIDATE_STATUS/i.test(message.text())) errors.push(message.text()); });
  await page.goto(base);
  await page.waitForFunction(() => window.__mjswanReady || window.__mjswanError, undefined, { timeout: 90000 });
  assert.equal(await page.evaluate(() => !!window.__mjswanError), false);
  await page.getByRole('button', { name: 'Skybox', exact: true }).click();
  await page.getByRole('textbox', { name: 'Background', exact: true }).click();
  await page.getByRole('option', { name: 'Meadow', exact: true }).click();
  await page.getByRole('status').filter({ hasText: /^Meadow$/ }).waitFor();
  await page.screenshot({ path: 'pikachu/.cache/xr-meadow-ground.png', timeout: 30000 });

  await page.goto(new URL('harness-interaction.html', base).href);
  await page.waitForFunction(() => window.__ready, undefined, { timeout: 90000 });
  const result = await page.evaluate(async () => {
    const engine = window.__engine;
    engine.pause();
    const runtime = engine.runtime;
    await runtime.stop();
    const THREE = globalThis.__mjswanThree;
    const options = await (await fetch('/skybox/index.json')).json();
    const qpos = Array.from(runtime.mjData.qpos);
    const lights = runtime.lights.map((light) => light.intensity);
    let floor;
    runtime.mujocoRoot.traverse((object) => { if (!floor && object.userData.isGroundPlane) floor = object; });
    const checker = floor.material;
    const counts = [];
    const select = async (id) => {
      const sky = options.find((option) => option.id === id);
      await engine.graphics.setBackground(sky.path ? async () => (await fetch(`/skybox/${sky.path}`)).arrayBuffer() : null);
      await new Promise((resolve) => setTimeout(resolve, 100));
    };
    for (const sky of options) {
      await select(sky.id);
      if (sky.path) {
        if (!runtime.scene.background.isTexture) throw new Error(`Missing panorama: ${sky.id}`);
        if (!floor.material.userData.photoGround || floor.material.map !== runtime.scene.background) throw new Error(`Photo floor missing: ${sky.id}`);
        counts.push(runtime.renderer.info.memory.textures);
      }
    }
    await select('black');
    const restoredChecker = floor.material === checker;
    await select('Miramar');
    const { installXrTeleop } = await import('/src/teleop/xrTeleop.ts');
    const remove = installXrTeleop(engine, () => 'Pikachu V038 Pilot', () => false, () => {}, { options, select: (id) => { window.__skySelection = select(id); } });
    const panel = runtime.wristPanel;
    runtime.camera.fov = 80; runtime.camera.updateProjectionMatrix();
    const left = runtime.renderer.xr.getHand(1);
    left.visible = true;
    left.dispatchEvent({ type: 'connected', data: { handedness: 'left' } });
    for (const [name, x, y] of [['wrist', -0.25, 0], ['index-finger-phalanx-proximal', -0.224, 0.075], ['pinky-finger-phalanx-proximal', -0.276, 0.075]]) {
      const node = new THREE.Object3D();
      node.position.copy(runtime.camera.localToWorld(new THREE.Vector3(x, -0.25 + y, -0.62)));
      node.updateMatrixWorld(); left.joints[name] = node;
    }
    const session = Object.assign(new EventTarget(), { visibilityState: 'visible', inputSources: [] });
    panel.referenceSpace = () => ({});
    panel.attach(session); panel.update();
    const offset = runtime.camera.worldToLocal(panel.root.position.clone()).toArray();
    const click = (x, y) => {
      const origin = panel.root.localToWorld(new THREE.Vector3(x, y, 0.6));
      const pose = new THREE.Object3D(); pose.position.copy(origin); pose.quaternion.copy(panel.root.quaternion); pose.updateMatrix();
      const source = { handedness: 'right', targetRaySpace: {} };
      const frame = { getPose: () => ({ transform: { matrix: pose.matrix.elements } }) };
      for (const type of ['selectstart', 'selectend']) session.dispatchEvent(Object.assign(new Event(type), { inputSource: source, frame }));
      panel.update();
    };
    click(0, 0);
    for (let i = 0; i < 3; i++) click(0, 0.0756);
    const skyPage = panel.config.pages[panel.page];
    if (skyPage.label !== 'Sky 1/2') throw new Error(`Wrong page: ${skyPage.label}`);
    click(0, -0.144);
    await window.__skySelection;
    const image = runtime.scene.background.image;
    click(0, 0);
    const folded = !panel.open && panel.mesh.scale.x === 0.045;
    click(0, 0);
    const expanded = panel.open && panel.mesh.scale.x === 0.18;
    runtime.passthrough.enter(); runtime.background.setHidden(true);
    const transparent = runtime.scene.background === null;
    const arFloor = floor.material === checker;
    runtime.passthrough.exit(); runtime.background.setHidden(false);
    const restored = runtime.scene.background.image === image;
    const photoFloor = floor.material.userData.photoGround && floor.material.map === runtime.scene.background;
    window.__skyboxTest = { panel, runtime, remove };
    return { options: options.map((sky) => sky.id), counts, offset, folded, expanded, transparent, restored, restoredChecker, arFloor, photoFloor,
      unchangedPhysics: JSON.stringify(qpos) === JSON.stringify(Array.from(runtime.mjData.qpos)),
      unchangedLights: JSON.stringify(lights) === JSON.stringify(runtime.lights.map((light) => light.intensity)) };
  });
  assert.equal(result.options.length, 9);
  assert.ok(result.counts.every((count, i) => i === 0 || count <= result.counts[i - 1]), `Textures grew: ${result.counts}`);
  assert.ok(result.offset[0] < -0.2, `Menu did not stay on the left: ${result.offset}`);
  for (const key of ['folded', 'expanded', 'transparent', 'restored', 'restoredChecker', 'arFloor', 'photoFloor', 'unchangedPhysics', 'unchangedLights']) assert.equal(result[key], true, key);
  await page.screenshot({ path: 'pikachu/.cache/xr-pokeball-menu.png' });
  await page.evaluate(() => { window.__skyboxTest.remove(); window.__skyboxTest.panel.attach(null); });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
