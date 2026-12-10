import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && /shader|WebGLProgram|VALIDATE_STATUS/i.test(message.text())) errors.push(message.text()); });
  await page.goto(new URL('harness-interaction.html?pikachu_debug=1', process.env.PIKACHU_TEST_URL || 'https://127.0.0.1:8445/').href);
  await page.waitForFunction(() => window.__ready, undefined, { timeout: 90000 });
  const result = await page.evaluate(async ({ crawl, standalone }) => {
    const engine = window.__engine, runtime = engine.runtime, THREE = globalThis.__mjswanThree;
    const { parseManifest } = await import('/src/manifest/index.ts');
    const catalog = parseManifest(await (await fetch('/manifest.json')).text(),
      (file) => async () => (await fetch('/' + file)).arrayBuffer());
    const plugins = await import('/' + catalog.pluginsPath);
    const scene = catalog.projects.find((project) => project.id === 'pikachu_v038_pilot').scenes
      .find((scene) => scene.id === (standalone ? 'quadruped_crawling' : 'gated_posture_transition'));
    const input = await scene.buildScene({ policy: scene.policies[0].id, skin: null, splat: null });
    input.plugins = plugins; input.policy.plugins = plugins; input.startPaused = true;
    engine.xr.setHandTracking(true);
    await engine.loadScene(input);
    await runtime.stop();
    runtime.renderer.setAnimationLoop(null);
    // Advance the real policy explicitly, without a competing wall-clock simulation loop.
    runtime.startLoop = async () => {};
    engine.play();
    const phases = [], trace = [];
    window.addEventListener('pikachu-fetch-state', (event) => phases.push(event.detail));
    const { installPokeballFetch } = await import('/src/teleop/pokeballFetch.ts');
    const installTool = engine.xr.setFetchTool;
    let ready;
    engine.xr.setFetchTool = (config) => { ready = installTool(config); return ready; };
    installPokeballFetch(engine, () => 'Pikachu V038 Pilot', () => standalone ? 'Quadruped crawling' : 'Gated posture transition', () => false, '/');
    await ready;
    engine.xr.setFetchTool = installTool;
    const tool = runtime.fetchTool;
    const { installXrTeleop } = await import('/src/teleop/xrTeleop.ts');
    let skyChange;
    installXrTeleop(engine, () => 'Pikachu V038 Pilot', () => false, () => {}, {
      options: [{ id: 'Meadow', label: 'Meadow', path: 'meadow.jpg' }],
      select: () => { skyChange = engine.graphics.setBackground(async () => (await fetch('/skybox/meadow.jpg')).arrayBuffer()); },
    });
    const panel = runtime.wristPanel;
    const bounds = new THREE.Box3().setFromObject(tool.ball).getSize(new THREE.Vector3()).toArray();
    const rig = new THREE.Group(), camera = new THREE.PerspectiveCamera(65, 1.5, 0.01, 100);
    camera.position.set(-1.2, 1.6, 0); camera.lookAt(0, 1.6, 0); rig.add(camera); rig.updateMatrixWorld(true);
    const session = Object.assign(new EventTarget(), { visibilityState: 'visible', inputSources: [
      { handedness: 'right', hand: new Map(['thumb-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip', 'wrist', 'index-finger-tip', 'index-finger-phalanx-proximal', 'middle-finger-phalanx-proximal', 'ring-finger-phalanx-proximal', 'pinky-finger-phalanx-proximal'].map((name) => [name, name])) },
    ] });
    let gap = 0.06, handX = -0.85, handY = 1.1, handZ = 0.3;
    const frame = { getJointPose: (name) => {
      const local = {
        wrist: [-0.044, 0, 0], 'index-finger-phalanx-proximal': [0.036, 0, 0.026],
        'middle-finger-phalanx-proximal': [0.036, 0, 0], 'ring-finger-phalanx-proximal': [0.036, 0, -0.012],
        'pinky-finger-phalanx-proximal': [0.036, 0, -0.026], 'index-finger-tip': [0.1, 0, 0.026],
        'thumb-tip': [0.1, 0, gap], 'middle-finger-tip': [0.1, 0, 0],
        'ring-finger-tip': [0.1, 0.027, gap], 'pinky-finger-tip': [0.073, 0, gap],
      };
      return { transform: { position: new THREE.Vector3(...local[name]).add(new THREE.Vector3(handX, handY, handZ)) } };
    } };
    const tick = async (count = 1) => {
      for (let i = 0; i < count; i++) {
        tool.update(frame, session, {}, rig, camera, 0.02, true);
        runtime.handMocap.update(runtime.mjModel, runtime.mjData);
        await runtime.beginControlStep();
        const diverged = runtime.executeSimulationSteps(0, runtime.decimation);
        await runtime.endControlStep(diverged);
        if (diverged) throw new Error('Physics diverged');
      }
    };
    await tick(50);
    if (crawl && !standalone) {
      engine.commands.set('posture:biped', 0);
      for (let i = 0; i < 600; i++) {
        await tick();
        if (window.__pikachuGate?.phase === 0) break;
      }
      if (window.__pikachuGate?.phase !== 0) throw new Error('Crawl transition did not finish: ' + JSON.stringify(window.__pikachuGate));
      await tick(100);
    }
    const contactMemory = { before: runtime.mjData.qpos.buffer.byteLength };
    for (let i = 0; i < 12000; i++) runtime.handMocap.update(runtime.mjModel, runtime.mjData);
    contactMemory.after = runtime.mjData.qpos.buffer.byteLength;
    const baseline = { root: Array.from(runtime.mjData.qpos.slice(0, 7)),
      terms: runtime.actionManager.terms.map((term) => ({ type: term.controlType, active: term.active,
        addresses: term.qposAdr, processed: Array.from(term.processed) })) };
    gap = 0.01; await tick(12);
    if (tool.state !== 'held') throw new Error(`Summon failed: ${JSON.stringify({ phases: phases.slice(-5), root: baseline.root, robot: runtime.fetchRobot(runtime.fetchConfig), gate: window.__pikachuGate, commands: engine.getState().commandValues, canRun: runtime.fetchConfig.canRun() })}`);
    await tick(100);
    const joint = (name) => runtime.mujoco.mj_name2id(runtime.mjModel, runtime.mujoco.mjtObj.mjOBJ_JOINT.value, 'robot/' + name);
    const head = ['head_pitch_joint', 'head_yaw_joint'].map((name) => {
      const id = joint(name), adr = runtime.mjModel.jnt_qposadr[id];
      const term = runtime.actionManager.terms[0], i = term.qposAdr.indexOf(adr);
      return { name, angle: runtime.mjData.qpos[adr], anchor: runtime.fetchHeadAnchor.get(id), target: term.processed[i], bias: term.encoderBias[i],
        control: term.ctrlAdr[i], kp: term.kp[i], kd: term.kd[i],
        range: Array.from(runtime.mjModel.jnt_range.slice(id * 2, id * 2 + 2)) };
    });
    gap = 0.06; handZ = 0; await tick(8); gap = 0.01; await tick(12);
    for (let i = 0; i < 5; i++) { handX += 0.14; handY += 0.05; await tick(); }
    gap = 0.06; handX += 0.14; handY += 0.05; await tick(3);
    if (tool.state !== 'flying') throw new Error(`Throw failed: ${JSON.stringify(phases)}`);
    const landing = tool.flight.landing.toArray();
    let menuPreservedFetch = false, carryError = 0, travelled = 0, maxDeviation = 0, maxAway = 0;
    let returnStart = null, returnEnd = null;
    const carryBody = runtime.mujoco.mj_name2id(runtime.mjModel, runtime.mujoco.mjtObj.mjOBJ_BODY.value, 'robot/head_yaw_link');
    for (let i = 0; i < 4500 && tool.state !== 'handoff' && tool.state !== 'idle'; i++) {
      await tick();
      if (tool.state === 'returning') {
        const current = runtime.fetchRobot(runtime.fetchConfig).position;
        if (!returnStart) returnStart = current.clone();
        if (returnEnd) travelled += Math.hypot(current.x - returnEnd.x, current.z - returnEnd.z);
        const direction = tool.returnPoint.clone().sub(returnStart).setY(0).normalize();
        const delta = current.clone().sub(returnStart).setY(0);
        maxDeviation = Math.max(maxDeviation, Math.abs(direction.x * delta.z - direction.z * delta.x));
        maxAway = Math.max(maxAway, -direction.dot(delta));
        returnEnd = current.clone();
        camera.rotation.y += 0.01; rig.updateMatrixWorld(true);
      }
      if (['returning', 'aligning', 'handoff'].includes(tool.state)) {
        const aboveHead = new THREE.Vector3(runtime.mjData.xpos[carryBody * 3], runtime.mjData.xpos[carryBody * 3 + 2] + 0.28,
          -runtime.mjData.xpos[carryBody * 3 + 1]);
        carryError = Math.max(carryError, tool.ball.position.distanceTo(aboveHead));
      }
      if (tool.state === 'chasing' && !menuPreservedFetch) {
        panel.press('close'); panel.press('page'); panel.press('close'); panel.press('close');
        panel.config.onAction('sky:Meadow', true);
        await skyChange;
        panel.config.onAction('skin', true);
        panel.config.onAction('view:left', true); panel.config.onAction('view:left', false);
        menuPreservedFetch = tool.state === 'chasing' && tool.ball.visible;
        if (!menuPreservedFetch) throw new Error('Menu cancelled fetch or hid the ball');
      }
      if (i % 25 === 0) trace.push({ i, phase: tool.state, root: Array.from(runtime.mjData.qpos.slice(0, 3)),
        command: Array.from(runtime.commandManager.getCommand('twist')) });
    }
    const completed = tool.state === 'handoff';
    const robot = runtime.fetchRobot(runtime.fetchConfig);
    const fromOwner = robot.position.clone().sub(camera.position).setY(0);
    const facing = new THREE.Vector3(1, 0, 0).applyQuaternion(robot.quaternion).setY(0).normalize();
    const handoff = { position: robot.position.toArray(), facing: facing.dot(fromOwner.clone().normalize().negate()),
      distance: fromOwner.length(), speed: robot.speed, angularSpeed: robot.angularSpeed };
    const returnRoute = { travelled, maxDeviation, maxAway, direct: returnStart && returnEnd ? returnStart.distanceTo(returnEnd) : 0 };
    if (completed) {
      await tick(25);
      const matrix = new THREE.Matrix4().makeTranslation(tool.handoffLabel.position.x, tool.handoffLabel.position.y, tool.handoffLabel.position.z + 1);
      session.dispatchEvent(Object.assign(new Event('selectstart'), {
        inputSource: { handedness: 'right', targetRaySpace: {} },
        frame: { session, getPose: () => ({ transform: { matrix: matrix.elements } }) },
      }));
      await tick();
    }
    runtime.camera.position.set(-1.5, 1.5, 2.5); runtime.camera.lookAt(0.5, 0.5, 0);
    runtime.controls.target.set(0.5, 0.5, 0);
    runtime.render();
    const final = tool.state;
    panel.config.onAction('stop', true);
    const stoppedBall = { visible: tool.ball.visible, y: tool.ball.position.y };
    return { crawl, handoff, carryError, returnRoute, bounds, baseline, contactMemory, menuPreservedFetch, stoppedBall, landing, head, completed, final, phases, trace };
  }, { crawl: process.env.PIKACHU_TEST_POSTURE === 'crawl', standalone: process.env.PIKACHU_TEST_SCENE === 'crawl' });
  await fs.mkdir('pikachu/.cache', { recursive: true });
  await fs.writeFile(`pikachu/.cache/xr_fetch_physics${result.crawl ? '_crawl' : ''}.json`, JSON.stringify(result, null, 2) + '\n');
  await page.screenshot({ path: `pikachu/.cache/xr-fetch${result.crawl ? '-crawl' : ''}.png`, timeout: 30000 });
  assert.ok(result.bounds.every((size) => size > 0.085 && size < 0.1), `Model dimensions: ${result.bounds}`);
  assert.ok(result.contactMemory.after - result.contactMemory.before < 2 * 1024 * 1024, `Contact memory grew: ${JSON.stringify(result.contactMemory)}`);
  for (const joint of result.head) assert.ok(joint.angle >= joint.range[0] && joint.angle <= joint.range[1], JSON.stringify(joint));
  assert.ok(result.head[1].angle < -0.05, `Head did not follow the lateral ball: ${result.head[1].angle}`);
  assert.ok(Math.hypot(result.landing[0] + 1.2, result.landing[2]) <= 4.701);
  assert.ok(result.completed, `Fetch did not complete: ${JSON.stringify(result.phases)}`);
  assert.ok(result.handoff.facing > Math.cos(0.22), JSON.stringify(result.handoff));
  assert.ok(result.handoff.distance > 0.35 && result.handoff.distance < 0.75, JSON.stringify(result.handoff));
  assert.ok(result.carryError < 0.06, `Above-head attachment error: ${result.carryError}`);
  assert.ok(result.returnRoute.maxDeviation < 0.35 && result.returnRoute.maxAway < 0.35, JSON.stringify(result.returnRoute));
  assert.ok(result.handoff.speed < 0.1 && result.handoff.angularSpeed < 0.18, JSON.stringify(result.handoff));
  assert.equal(result.final, 'held');
  assert.equal(result.menuPreservedFetch, true);
  assert.equal(result.stoppedBall.visible, true);
  assert.ok(Math.abs(result.stoppedBall.y - 0.045) < 1e-4);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ crawl: result.crawl, handoff: result.handoff, carryError: result.carryError, returnRoute: result.returnRoute, bounds: result.bounds, contactMemory: result.contactMemory, landing: result.landing, head: result.head, phases: result.phases, errors }));
} finally { await browser.close(); }
