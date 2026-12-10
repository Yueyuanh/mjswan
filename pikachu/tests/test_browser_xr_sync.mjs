import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const env = { ...process.env }; delete env.VIRTUAL_ENV;
const service = spawn('uv', ['run', '--project', '../mjlab_pikachu', '--no-sync', 'python',
  '-m', 'pikachu.browser.xr_sync', '--host', '127.0.0.1', '--port', '0'], { env, detached: true });
let logs = '';
service.stderr.on('data', (chunk) => { logs += chunk; });
const port = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`Observer startup timed out: ${logs}`)), 15000);
  service.stdout.on('data', (chunk) => {
    logs += chunk;
    const match = logs.match(/https:\/\/<LAN-IP>:(\d+)\//);
    if (match) { clearTimeout(timer); resolve(Number(match[1])); }
  });
  service.once('exit', () => { clearTimeout(timer); reject(new Error(logs)); });
});
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1200, height: 850 } });
  const source = await context.newPage(), errors = [];
  source.on('pageerror', (error) => errors.push(error.message));
  await source.goto('https://localhost:8445/harness-interaction.html');
  await source.waitForFunction(() => window.__ready);
  const initial = await source.evaluate(async (port) => {
    const engine = window.__engine, runtime = engine.runtime, THREE = window.__mjswanThree;
    const { parseManifest } = await import('/src/manifest/index.ts');
    const catalog = parseManifest(await (await fetch('/manifest.json')).text(),
      (file) => async () => (await fetch('/' + file)).arrayBuffer());
    const project = catalog.projects.find((entry) => entry.id === 'pikachu_v038_pilot');
    const scene = project.scenes.find((entry) => entry.id === 'gated_posture_transition');
    const input = await scene.buildScene({ policy: null, skin: null, splat: null });
    input.policy = null; input.startPaused = true; await engine.loadScene(input);
    runtime.renderer.setAnimationLoop(null);
    const { installPokeballFetch } = await import('/src/teleop/pokeballFetch.ts');
    let loaded;
    const setFetchTool = engine.xr.setFetchTool;
    engine.xr.setFetchTool = (config) => loaded = setFetchTool(config);
    installPokeballFetch(engine, () => project.name, () => scene.name, () => false, '/');
    await loaded;
    const tool = runtime.fetchTool;
    tool.ball.visible = true; tool.ball.position.set(0.5, 0.6, -0.5);
    tool.marker.visible = true; tool.marker.position.set(0.5, 0.012, -0.5);
    tool.route.geometry.setFromPoints([new THREE.Vector3(0, 0.02, 0), new THREE.Vector3(0.5, 0.02, -0.5)]);
    tool.route.visible = true;
    const eye = new THREE.PerspectiveCamera(65, 1.2, 0.01, 100);
    eye.position.set(-1.5, 1.2, 1.6); eye.lookAt(0, 0.4, 0); eye.updateMatrixWorld(true);
    runtime.renderer.xr.isPresenting = true;
    runtime.renderer.xr.getCamera = () => ({ cameras: [eye] });
    engine.captureThumbnail = () => { throw new Error('Pose synchronization attempted an image capture'); };
    const content = { project: project.id, scene: scene.id, skin: scene.skins[0]?.id ?? null,
      beside: false, xray: false, skybox: 'Meadow' };
    window.__pikachuXrSync = { url: `wss://localhost:${port}/publish`, source: 'browser-pose-test' };
    const { installXrSync } = await import('/src/teleop/xrSync.ts');
    let snapshots = 0;
    const read = engine.readScenePose.bind(engine);
    engine.readScenePose = () => { snapshots++; return read(); };
    const stop = installXrSync(engine, () => content);
    window.__poseSource = { engine, runtime, eye, tool, read, stop, snapshots: () => snapshots };
    return read();
  }, port);
  const viewer = await context.newPage(), policies = [];
  viewer.on('pageerror', (error) => errors.push(error.message));
  viewer.on('request', (request) => { if (/\.onnx(?:\?|$)/.test(request.url())) policies.push(request.url()); });
  await viewer.goto(`https://localhost:${port}/`);
  await viewer.waitForFunction(() => {
    const engine = window.__pikachuXrObserver?.engine;
    return engine && !engine.getState().loading && engine.readScenePose()?.fetch?.ball.visible;
  }, undefined, { timeout: 90000 });
  const compare = async (expected, follow) => {
    await viewer.waitForFunction(({ expected, follow }) => {
      const actual = window.__pikachuXrObserver.engine.readScenePose();
      const near = (a, b) => a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) < 1e-6);
      return near(actual.qpos, expected.qpos) && near(actual.fetch.ball.position, expected.fetch.ball.position)
        && (!follow || near(actual.view.world, expected.view.world));
    }, { expected, follow }, { timeout: 15000 });
    return viewer.evaluate(() => {
      const engine = window.__pikachuXrObserver.engine;
      return { phase: engine.getState().phase, pose: engine.readScenePose(),
        skin: !!engine.runtime.skin, running: engine.runtime.running };
    });
  };
  await compare(initial, true);
  const moved = await source.evaluate(() => {
    const lab = window.__poseSource, pose = lab.read();
    pose.qpos[0] += 0.35; lab.engine.applyScenePose(pose, false);
    lab.tool.ball.position.x += 0.4;
    lab.eye.position.x += 0.25; lab.eye.rotation.y += 0.2; lab.eye.updateMatrixWorld(true);
    return lab.read();
  });
  const synced = await compare(moved, true);
  assert.equal(synced.phase, 'paused'); assert.equal(synced.running, false); assert.equal(synced.skin, true);
  assert.deepEqual(synced.pose.fetch.route, moved.fetch.route);
  await viewer.screenshot({ path: 'pikachu/.cache/xr-pose-observer.png' });
  await viewer.getByRole('button', { name: '切换自由观察', exact: true }).click();
  const freeCamera = await viewer.evaluate(() => window.__pikachuXrObserver.engine.readScenePose().view.world);
  const further = await source.evaluate(() => {
    const lab = window.__poseSource, pose = lab.read();
    pose.qpos[0] += 0.2; lab.engine.applyScenePose(pose, false);
    lab.eye.position.z += 0.6; lab.eye.updateMatrixWorld(true);
    return lab.read();
  });
  const free = await compare(further, false);
  free.pose.view.world.forEach((value, i) => assert.ok(Math.abs(value - freeCamera[i]) < 1e-6,
    JSON.stringify({ actual: free.pose.view.world, expected: freeCamera })));
  await viewer.getByRole('button', { name: '切换跟随头显', exact: true }).click();
  await compare(further, true);
  await viewer.close(); await source.waitForTimeout(500);
  const stopped = await source.evaluate(() => window.__poseSource.snapshots());
  await source.waitForTimeout(500);
  const after = await source.evaluate(() => window.__poseSource.snapshots());
  assert.equal(stopped, after);
  assert.deepEqual(policies, []); assert.deepEqual(errors, []);
  console.log(JSON.stringify({ synced: true, paused: synced.phase, skin: synced.skin,
    freeView: true, stopped, after, policyDownloads: policies.length,
    packetBytes: JSON.stringify(moved).length, errors }));
} finally {
  await browser.close(); process.kill(-service.pid, 'SIGTERM');
}
