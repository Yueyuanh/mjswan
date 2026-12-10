import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(new URL('harness-interaction.html', process.env.PIKACHU_TEST_URL || 'https://127.0.0.1:8445/').href);
  await page.waitForFunction(() => window.__ready, undefined, { timeout: 90000 });
  const hints = await page.evaluate(async () => {
    const engine = window.__engine, runtime = engine.runtime, THREE = globalThis.__mjswanThree;
    engine.pause(); await runtime.stop(); runtime.renderer.setAnimationLoop(null);
    const { XrFetchTool } = await import('/src/core/xr/fetchTool.ts');
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#122133');
    scene.add(new THREE.HemisphereLight(0xdcefff, 0x34475a, 3));
    const light = new THREE.DirectionalLight(0xffffff, 3); light.position.set(2, 4, 3); scene.add(light);
    const grid = new THREE.GridHelper(6, 30, 0x405c73, 0x24394c); scene.add(grid);
    const rig = new THREE.Group(), camera = new THREE.PerspectiveCamera(50, 1280 / 900, 0.01, 30);
    camera.position.set(0, 1.3, 0.3); rig.add(camera); scene.add(rig);
    const hand = new THREE.Group(); hand.position.set(0.08, 1.15, -0.4); scene.add(hand);
    const back = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0)));
    hand.quaternion.copy(back); camera.lookAt(hand.position); scene.updateMatrixWorld(true);
    const material = new THREE.MeshStandardMaterial({ color: 0x7fa4c4, roughness: 0.65 });
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.009, 0.066), material); hand.add(palm);
    const points = {
      wrist: [-0.044, 0, 0], 'index-finger-phalanx-proximal': [0.036, 0, 0.026],
      'middle-finger-phalanx-proximal': [0.036, 0, 0], 'ring-finger-phalanx-proximal': [0.036, 0, -0.012],
      'pinky-finger-phalanx-proximal': [0.036, 0, -0.026], 'index-finger-tip': [0.1, 0, 0.026],
      'middle-finger-tip': [0.115, 0, 0], 'ring-finger-tip': [0.105, 0, -0.015],
      'pinky-finger-tip': [0.09, 0, -0.03], 'thumb-tip': [0.03, 0.01, 0.055],
    };
    for (const [name, point] of Object.entries(points)) {
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8), material);
      joint.position.fromArray(point); hand.add(joint);
      if (!name.endsWith('-tip') || name === 'thumb-tip') continue;
      const knuckle = points[name.replace('-tip', '-phalanx-proximal')];
      const start = new THREE.Vector3(...knuckle), end = new THREE.Vector3(...point), delta = end.clone().sub(start);
      const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.0065, delta.length(), 10), material);
      finger.position.copy(start).lerp(end, 0.5); finger.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()); hand.add(finger);
    }
    const phases = [];
    const tool = new XrFetchTool({
      model: async () => (await fetch('/pokeball/pokeball.obj')).arrayBuffer(),
      texture: async () => (await fetch('/pokeball/pokeball_albedo.png')).arrayBuffer(),
      rootBody: '', carryBody: '', pitchJoint: '', yawJoint: '', bodyFrame: () => [0, 0, 0, 1],
      canRun: () => true, onDrive: () => {}, onReset: () => {}, onRecenter: () => {},
      onState: (phase, reason) => phases.push({ phase, reason }),
    }, { ground: () => 0, robot: () => ({ position: new THREE.Vector3(-0.2, 0.225, -1),
      quaternion: new THREE.Quaternion(), carry: new THREE.Vector3(-0.2, 0.4, -1), upright: true, speed: 0, angularSpeed: 0 }) });
    await tool.load(); scene.add(tool.root);
    const session = Object.assign(new EventTarget(), { visibilityState: 'visible', inputSources: ['right', 'left'].map((side) => ({
      handedness: side, hand: new Map(Object.keys(points).map((name) => [name, `${side}:${name}`])),
    })) });
    const state = { gap: 0.06, left: 'absent', tipsMissing: false };
    const frame = { getJointPose: (space) => {
      const [side, name] = space.split(':');
      if (side === 'left') {
        if (state.left === 'absent') return null;
        return { transform: { position: state.left === 'near' ? tool.ball.position.clone() : new THREE.Vector3(-1, 1.2, 0) } };
      }
      if (state.tipsMissing && ['ring-finger-tip', 'pinky-finger-tip'].includes(name)) return null;
      const local = name === 'thumb-tip' ? [0.115, 0, state.gap] :
        name === 'ring-finger-tip' ? [0.115, 0.027, state.gap] :
        name === 'pinky-finger-tip' ? [0.088, 0, state.gap] : points[name];
      return { transform: { position: hand.localToWorld(new THREE.Vector3(...local)) } };
    } };
    const tick = (count = 1, dt = 1 / 60) => {
      for (let i = 0; i < count; i++) {
        scene.updateMatrixWorld(true); tool.update(frame, session, {}, rig, camera, dt, true);
      }
    };
    const render = () => { scene.updateMatrixWorld(true); runtime.renderer.render(scene, camera); };
    tick(40); render();
    const names = tool.hints.root.children.filter((child) => child.isSprite && child.visible).map((sprite) => sprite.name);
    const initial = { visible: tool.hints.root.visible, names };
    window.__throwLab = { tool, hand, camera, back, state, tick, render, phases, runtime, THREE };
    return initial;
  });
  assert.equal(hints.visible, true);
  assert.deepEqual(hints.names, ['Select', 'Ball / Throw', 'Reset view', 'Reset']);
  await page.screenshot({ path: 'pikachu/.cache/xr-finger-hints.png' });
  const pressing = await page.evaluate(() => {
    const { tool, state, tick, render } = window.__throwLab;
    state.gap = 0.01; tick(6); render();
    const root = tool.root.getObjectByName('Right-hand gesture feedback');
    const tip = root.getObjectByName('middle-finger-tip');
    const ring = root.children[root.children.indexOf(tip) + 1];
    return { color: tip.material.color.getHex(), progress: ring.geometry.drawRange.count / (48 * 6), visible: root.visible };
  });
  assert.equal(pressing.visible, true); assert.ok(pressing.progress > 0 && pressing.progress < 1);
  assert.notEqual(pressing.color, 0xd7e8f5); assert.notEqual(pressing.color, 0x55ffad);
  await page.screenshot({ path: 'pikachu/.cache/xr-pinch-progress.png' });
  await page.evaluate(() => { const { state, tick } = window.__throwLab; state.gap = 0.06; tick(2); });
  const palm = await page.evaluate(() => {
    const lab = window.__throwLab;
    const { tool, hand, camera, state, tick, render, THREE } = lab;
    tick(160); const expired = !tool.hints.root.visible;
    camera.lookAt(-2, 1, 0); tick(30); camera.lookAt(hand.position); tick(24);
    const repeated = tool.hints.root.visible;
    hand.quaternion.identity(); camera.position.set(0.1, 1.6, -0.12); camera.lookAt(hand.position);
    tick(10); const hiddenOnPalm = !tool.hints.root.visible;
    state.gap = 0.01; tick(12);
    const expected = hand.position.clone().add(new THREE.Vector3(0, 0.048, 0));
    const meshCenter = new THREE.Box3().setFromObject(tool.ball).getCenter(new THREE.Vector3());
    render();
    return { expired, repeated, hiddenOnPalm, phase: tool.state, offsetError: tool.ball.position.distanceTo(expected),
      modelCenterError: meshCenter.distanceTo(expected) };
  });
  assert.equal(palm.expired, true); assert.equal(palm.repeated, true); assert.equal(palm.hiddenOnPalm, true);
  assert.equal(palm.phase, 'held'); assert.ok(palm.offsetError < 1e-6); assert.ok(palm.modelCenterError < 1e-6);
  await page.screenshot({ path: 'pikachu/.cache/xr-ball-palm.png' });
  const result = await page.evaluate(() => {
    const { tool, hand, state, tick, phases } = window.__throwLab;
    state.left = 'far'; tick(12); state.left = 'near'; tick();
    const dismissed = tool.state === 'idle' && !tool.ball.visible;
    state.left = 'far'; state.gap = 0.06; tick(3); state.gap = 0.01; tick(12);
    const recalled = tool.state === 'held';
    state.tipsMissing = true; tick(3);
    const keptVisible = tool.ball.visible;
    for (let i = 0; i < 4; i++) { hand.position.x += 0.035; tick(1, 1 / 30); }
    tick(2, 1 / 30); state.gap = 0.038; tick(2, 1 / 30);
    const thrown = tool.state === 'flying';
    const speed = tool.flight?.velocity.length();
    return { dismissed, recalled, keptVisible, thrown, speed, phases };
  });
  assert.equal(result.dismissed, true); assert.equal(result.recalled, true); assert.equal(result.keptVisible, true);
  assert.equal(result.thrown, true); assert.ok(result.speed > 0.65 && result.speed < 2.5, JSON.stringify(result));
  assert.deepEqual(errors, []);
  await fs.writeFile('pikachu/.cache/xr-throw-check.json', JSON.stringify({ hints, palm, ...result, errors }, null, 2) + '\n');
  console.log(JSON.stringify({ hints, palm, ...result, errors }));
} finally { await browser.close(); }
