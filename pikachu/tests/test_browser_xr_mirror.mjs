import assert from 'node:assert/strict';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

async function checkLivePreview(context, errors) {
  const viewer = await context.newPage();
  await viewer.goto('http://localhost:8446/', { waitUntil: 'domcontentloaded' });
  const source = await context.newPage();
  source.on('pageerror', (error) => errors.push(error.message));
  await source.goto(process.env.PIKACHU_TEST_URL || 'https://localhost:8445/');
  await source.waitForFunction(() => window.__mjswanReady, undefined, { timeout: 90000 });
  await viewer.waitForFunction(() => document.getElementById('view').naturalWidth > 0, undefined, { timeout: 30000 });
  const initial = await viewer.evaluate(async () => ({
    status: await (await fetch('/status')).json(), width: document.getElementById('view').naturalWidth,
  }));
  await source.keyboard.down('w'); await source.waitForTimeout(1800); await source.keyboard.up('w');
  let live = await viewer.evaluate(async () => (await fetch('/status')).json());
  const deadline = Date.now() + 30000;
  while (live.sequence <= initial.status.sequence + 2 && Date.now() < deadline) {
    await viewer.waitForTimeout(300);
    live = await viewer.evaluate(async () => (await fetch('/status')).json());
  }
  assert.ok(initial.width <= 640 && initial.width > 0);
  assert.ok(live.sequence > initial.status.sequence + 2, JSON.stringify(live));
  await viewer.screenshot({ path: 'pikachu/.cache/xr-live-mirror.png' });
  await viewer.close();
  await source.waitForFunction(() => !window.__pikachuXrMirror.active, undefined, { timeout: 12000 });
  const stopped = await source.evaluate(async () => (await (await fetch('/__xr_debug/mirror/status')).json()).sequence);
  await source.waitForTimeout(1000);
  const after = await source.evaluate(async () => (await (await fetch('/__xr_debug/mirror/status')).json()).sequence);
  assert.ok(after - stopped <= 1, 'closing the viewer stops frame capture and upload');
  await source.close();
  return { liveFrames: live.sequence - initial.status.sequence, width: initial.width, stopped, after };
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1100, height: 800 } });
  const errors = [];
  const preview = process.argv.includes('--capture-only') ? null : await checkLivePreview(context, errors);

  const lab = await context.newPage();
  lab.on('pageerror', (error) => errors.push(error.message));
  await lab.goto('https://localhost:8445/harness-interaction.html');
  await lab.waitForFunction(() => window.__ready);
  const capture = await lab.evaluate(async () => {
    const engine = window.__engine, r = engine.runtime, THREE = window.__mjswanThree;
    await r.stop(); r.renderer.setAnimationLoop(null);
    const scene = new THREE.Scene();
    for (const [x, color] of [[-1, 0xff0000], [1, 0x00ff00]]) {
      const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color }));
      cube.position.set(x, 0, -2); scene.add(cube);
    }
    const eye = new THREE.PerspectiveCamera(40, 1.25, 0.01, 100); eye.position.set(-1, 0, 0);
    const renderer = r.renderer, xr = renderer.xr, previousScene = r.scene, previousCamera = xr.getCamera;
    const target = new THREE.WebGLRenderTarget(16, 16);
    const center = async (blob) => {
      const image = await createImageBitmap(blob), canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0); image.close();
      return Array.from(ctx.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data);
    };
    r.scene = scene; xr.isPresenting = true; xr.enabled = true; xr.getCamera = () => ({ cameras: [eye] });
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.8;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    xr.enabled = false; renderer.setRenderTarget(null); renderer.setScissorTest(false); renderer.render(scene, eye);
    const expected = new Uint8Array(4), canvas = renderer.domElement;
    renderer.getContext().readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1,
      renderer.getContext().RGBA, renderer.getContext().UNSIGNED_BYTE, expected);
    eye.position.x = 1; renderer.render(scene, eye);
    const expectedGreen = new Uint8Array(4);
    renderer.getContext().readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1,
      renderer.getContext().RGBA, renderer.getContext().UNSIGNED_BYTE, expectedGreen);
    eye.position.x = -1; eye.updateMatrixWorld(true);
    xr.enabled = true;
    renderer.setRenderTarget(target); renderer.setViewport(2, 3, 11, 9); renderer.setScissor(1, 2, 8, 7); renderer.setScissorTest(true);
    try {
      const red = await center(await engine.captureThumbnail({ maxDim: 128 }));
      const render = renderer.render;
      renderer.render = () => { throw new Error('Preview render failure'); };
      let rejected = false;
      try { await engine.captureThumbnail({ maxDim: 128 }); }
      catch (error) { rejected = error.message === 'Preview render failure'; }
      finally { renderer.render = render; }
      const restoredOnError = rejected && renderer.getRenderTarget() === target && xr.enabled && renderer.getScissorTest();
      eye.position.x = 1; eye.updateMatrixWorld(true);
      const green = await center(await engine.captureThumbnail({ maxDim: 128 }));
      const worldViews = [];
      const worldScene = new THREE.Scene();
      worldScene.matrixAutoUpdate = false;
      const marker = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial({ color: 0xff0000 }));
      marker.position.z = -2; worldScene.add(marker);
      const rig = new THREE.Group(), reference = new THREE.PerspectiveCamera();
      for (const [name, position, yaw] of [
        ['head tracking', [0, 0, 0], 0],
        ['translated rig', [4, 0.25, -3], 0],
        ['turned rig', [0, 0, 0], 1.1],
        ['recentered rig', [-2, -0.2, 5], -2.4],
      ]) {
        rig.position.fromArray(position); rig.rotation.y = yaw; rig.updateMatrixWorld(true);
        eye.position.set(-0.032, 1.6, 0.05); eye.rotation.set(-0.12, 0.18, 0);
        eye.updateMatrix();
        // Match WebXRManager: unparented eye with a rig-composed world matrix.
        eye.matrixWorld.multiplyMatrices(rig.matrixWorld, eye.matrix);
        eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
        eye.projectionMatrix.elements[8] = 0.12;
        eye.projectionMatrix.elements[9] = -0.08;
        eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
        const eyeWorld = eye.matrixWorld.clone(), eyeInverse = eye.matrixWorldInverse.clone();
        eyeWorld.decompose(reference.position, reference.quaternion, reference.scale);
        reference.projectionMatrix.copy(eye.projectionMatrix);
        reference.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
        worldScene.matrix.copy(eyeWorld); worldScene.updateMatrixWorld(true);
        xr.enabled = false; renderer.setRenderTarget(null); renderer.setScissorTest(false);
        renderer.setViewport(0, 0, canvas.width, canvas.height);
        renderer.render(worldScene, reference);
        const expectedWorld = new Uint8Array(4);
        renderer.getContext().readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1,
          renderer.getContext().RGBA, renderer.getContext().UNSIGNED_BYTE, expectedWorld);
        xr.enabled = true; renderer.setRenderTarget(target);
        renderer.setViewport(2, 3, 11, 9); renderer.setScissor(1, 2, 8, 7); renderer.setScissorTest(true);
        r.scene = worldScene;
        const pixel = await center(await engine.captureThumbnail({ maxDim: 128 }));
        worldViews.push({ name, pixel, expected: Array.from(expectedWorld),
          posePreserved: eye.matrixWorld.equals(eyeWorld) && eye.matrixWorldInverse.equals(eyeInverse) });
      }
      marker.geometry.dispose(); marker.material.dispose();
      return { red, green, expected: Array.from(expected), expectedGreen: Array.from(expectedGreen), worldViews, restoredOnError, viewport: renderer.getViewport(new THREE.Vector4()).toArray(),
        scissor: renderer.getScissor(new THREE.Vector4()).toArray(), restored: renderer.getRenderTarget() === target && xr.enabled && renderer.getScissorTest(), glError: renderer.getContext().getError() };
    } finally {
      xr.isPresenting = false; xr.getCamera = previousCamera; r.scene = previousScene;
      renderer.setRenderTarget(null); renderer.setScissorTest(false); target.dispose();
    }
  });
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(capture.red[i] - capture.expected[i]) < 6, JSON.stringify(capture));
    assert.ok(Math.abs(capture.green[i] - capture.expectedGreen[i]) < 6, JSON.stringify(capture));
  }
  for (const view of capture.worldViews) {
    assert.equal(view.posePreserved, true, `${view.name}: capture changed the headset's camera`);
    assert.ok(view.expected[0] > 200 && view.expected[1] < 10, JSON.stringify(view));
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(view.pixel[i] - view.expected[i]) < 6, JSON.stringify(view));
  }
  assert.deepEqual(capture.viewport, [2, 3, 11, 9]); assert.deepEqual(capture.scissor, [1, 2, 8, 7]);
  assert.equal(capture.restored, true); assert.equal(capture.glError, 0);
  assert.equal(capture.restoredOnError, true);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ preview, capture, errors }));
} finally { await browser.close(); }
