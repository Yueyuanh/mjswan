import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/harness-wrist.html');
  await page.waitForFunction(() => (window as any).__wristLab?.panel.root.visible);
});

test('right tracking loss releases movement while the left-hand menu stays visible', async ({ page }) => {
  const result = await page.evaluate(() => {
    const lab = (window as any).__wristLab;
    const { panel, renderer, right, tip, start } = lab;
    renderer.setAnimationLoop(null);
    (document.querySelector('#guide') as HTMLInputElement).checked = true;
    start();
    panel.update();
    const radius = panel.mesh.scale.x;
    const place = (z: number) => {
      tip.position.set(0, 0.144, z).applyMatrix4(panel.root.matrixWorld);
      tip.updateMatrixWorld(); panel.update();
    };
    place(0.07); place(0);
    right.visible = false; panel.update();
    const lost = { visible: panel.root.visible, last: lab.calls.at(-1) };
    right.visible = true; panel.update();
    const recovered = { open: panel.open, radius: panel.mesh.scale.x, guide: panel.guide.visible };
    place(0.07); place(0);
    right.dispatchEvent({ type: 'disconnected' });
    panel.update();
    return { radius, lost, recovered, afterRightLoss: { open: panel.open, visible: panel.root.visible, last: lab.calls.at(-1) } };
  });
  expect(result.radius).toBe(0.18);
  expect(result.lost).toEqual({ visible: true, last: ['forward', false] });
  expect(result.recovered).toEqual({ open: true, radius: 0.18, guide: true });
  expect(result.afterRightLoss).toEqual({ open: true, visible: true, last: ['forward', false] });
});

test('smooths wrist noise and freezes the menu during touch while following the observer rig', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { panel, renderer, wrist, tip, start } = (window as any).__wristLab;
    renderer.setAnimationLoop(null);
    start();
    const original = wrist.position.x;
    let now = performance.now();
    panel.update(undefined, now);
    const positions = [];
    for (let i = 0; i < 60; i++) {
      wrist.position.x = original + (i % 2 ? 0.01 : -0.01);
      wrist.updateMatrixWorld(); panel.update(undefined, now += 16);
      positions.push(panel.root.position.x);
    }
    const span = Math.max(...positions) - Math.min(...positions);
    tip.position.set(0, 0.144, 0.07).applyMatrix4(panel.root.matrixWorld);
    tip.updateMatrixWorld(); panel.update(undefined, now += 16);
    tip.position.set(0, 0.144, 0).applyMatrix4(panel.root.matrixWorld);
    tip.updateMatrixWorld(); panel.update(undefined, now += 16);
    const before = panel.root.position.clone();
    wrist.position.x += 0.03;
    wrist.updateMatrixWorld(); panel.update(undefined, now += 16);
    const heldDrift = before.distanceTo(panel.root.position);
    const rig = wrist.parent.parent;
    rig.position.x += 0.5;
    rig.updateMatrixWorld(true);
    panel.update(undefined, now += 16);
    return { span, heldDrift, rigMotion: panel.root.position.x - before.x, held: panel.action };
  });
  expect(result.span).toBeLessThan(0.004);
  expect(result.heldDrift).toBeLessThan(0.00001);
  expect(result.rigMotion).toBeCloseTo(0.5, 5);
  expect(result.held).toBe('forward');
});

test('a finger appearing in the plane or coming from behind cannot press a button', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { panel, renderer, right, tip, calls } = (window as any).__wristLab;
    renderer.setAnimationLoop(null);
    right.visible = false; panel.update();
    const place = (z: number) => {
      tip.position.set(0, 0.144, z).applyMatrix4(panel.root.matrixWorld);
      tip.updateMatrixWorld(); panel.update();
    };
    right.visible = true;
    place(0);
    const appearing = [...calls];
    place(-0.07); place(0);
    const behind = [...calls];
    place(0.07); place(0);
    const front = [...calls];
    tip.visible = false; panel.update();
    return { appearing, behind, front, lost: calls.at(-1) };
  });
  expect(result.appearing).toEqual([]);
  expect(result.behind).toEqual([]);
  expect(result.front).toEqual([['forward', true]]);
  expect(result.lost).toEqual(['forward', false]);
});

test('Exit requires a continuous one-second hold and tracking loss cancels it', async ({ page }) => {
  const result = await page.evaluate(() => {
    const lab = (window as any).__wristLab;
    const { panel, renderer, source, session, right } = lab;
    renderer.setAnimationLoop(null);
    const placeRay = (x: number, y: number, type: string) => {
      const pose = panel.root.matrixWorld.clone();
      const point = panel.root.position.clone().set(x, y, 0.6).applyMatrix4(panel.root.matrixWorld);
      pose.setPosition(point);
      const frame = { getPose: () => ({ transform: { matrix: pose.elements } }) };
      session.dispatchEvent(Object.assign(new Event(type), { inputSource: source, frame }));
      return frame;
    };
    panel.page = 2; panel.paint();
    let frame = placeRay(0, -0.144, 'selectstart');
    const started = panel.holdStarted;
    panel.update(frame, started + 200);
    placeRay(0, -0.144, 'selectend');
    panel.update(frame, started + 1500);
    const short = lab.calls.filter(([id, pressed]: [string, boolean]) => id === 'exit' && pressed).length;
    frame = placeRay(0, -0.144, 'selectstart');
    right.visible = false; panel.update(frame, panel.holdStarted + 600);
    right.visible = true; panel.update(frame, performance.now());
    panel.update(frame, performance.now() + 2000);
    const lost = lab.calls.filter(([id, pressed]: [string, boolean]) => id === 'exit' && pressed).length;
    frame = placeRay(0, -0.144, 'selectstart');
    panel.update(frame, panel.holdStarted + 1001);
    return { short, lost, exits: lab.calls.filter(([id, pressed]: [string, boolean]) => id === 'exit' && pressed).length, visible: panel.root.visible };
  });
  expect(result).toEqual({ short: 0, lost: 0, exits: 1, visible: false });
});

test('desktop mouse operates both touch and transient-pointer previews', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const location = async (x: number, y: number) => page.evaluate(({ x, y }) => {
    const { panel, camera, renderer } = (window as any).__wristLab;
    const point = panel.root.position.clone().set(x, y, 0).applyMatrix4(panel.root.matrixWorld).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: rect.x + (point.x + 1) * rect.width / 2, y: rect.y + (1 - point.y) * rect.height / 2 };
  }, { x, y });
  for (const mode of ['pinch', 'touch']) {
    await page.locator('#restart').click();
    await page.locator('#input-mode').selectOption(mode);
    const point = await location(0, 0.144);
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await expect.poll(() => page.evaluate(() => (window as any).__wristLab.calls.at(-1))).toEqual(['forward', true]);
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => (window as any).__wristLab.calls.at(-1))).toEqual(['forward', false]);
  }
  await page.locator('#jitter').check();
  await page.locator('#lose-left').click();
  await expect.poll(() => page.evaluate(() => (window as any).__wristLab.left.visible)).toBe(false);
  expect(await page.evaluate(() => (window as any).__wristLab.panel.root.visible)).toBe(false);
  await expect.poll(() => page.evaluate(() => (window as any).__wristLab.left.visible)).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as any).__wristLab.panel.root.visible)).toBe(true);
  await page.screenshot({ path: '/tmp/pikachu-wrist-lab.png' });
  expect(errors).toEqual([]);
});

test('palm facing the viewer and left tracking loss hide the menu and release driving', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { panel, renderer, wrist, left, tip, calls } = (window as any).__wristLab;
    renderer.setAnimationLoop(null);
    const place = (z: number) => {
      tip.position.set(0, 0.144, z).applyMatrix4(panel.root.matrixWorld);
      tip.updateMatrixWorld(); panel.update();
    };
    place(0.07); place(0);
    wrist.rotation.y = Math.PI; wrist.updateMatrixWorld(true); panel.update();
    const palm = { visible: panel.root.visible, last: calls.at(-1) };
    wrist.rotation.y = 0; wrist.updateMatrixWorld(true); panel.update();
    const restored = { visible: panel.root.visible, open: panel.open, radius: panel.mesh.scale.x };
    panel.press('close'); panel.update();
    left.visible = false; panel.update();
    wrist.rotation.y = Math.PI; wrist.updateMatrixWorld(true);
    left.visible = true; panel.update();
    wrist.rotation.y = 0; wrist.updateMatrixWorld(true); panel.update();
    const recoveredFolded = !panel.open && panel.mesh.scale.x === 0.045;
    panel.press('close'); panel.update();
    place(0.07); place(0);
    left.visible = false; panel.update();
    const lost = { visible: panel.root.visible, last: calls.at(-1) };
    return { palm, restored, recoveredFolded, lost };
  });
  expect(result.palm).toEqual({ visible: false, last: ['forward', false] });
  expect(result.restored).toEqual({ visible: true, open: false, radius: 0.045 });
  expect(result.recoveredFolded).toBe(true);
  expect(result.lost).toEqual({ visible: false, last: ['forward', false] });
});

test('head movement leaves the menu on the hand and hand movement moves it', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { panel, renderer, wrist, camera } = (window as any).__wristLab;
    renderer.setAnimationLoop(null);
    const original = panel.root.position.clone();
    camera.position.x += 0.2; camera.updateMatrixWorld(true);
    panel.update(undefined, performance.now() + 100);
    const headDrift = panel.root.position.distanceTo(original);
    wrist.position.x -= 0.1; wrist.updateMatrixWorld(true);
    let now = performance.now() + 100;
    for (let i = 0; i < 30; i++) panel.update(undefined, now += 16);
    return { headDrift, handTravel: panel.root.position.x - original.x };
  });
  expect(result.headDrift).toBeLessThan(0.00001);
  expect(result.handTravel).toBeCloseTo(-0.1, 2);
});

for (const mode of ['pinch', 'touch']) {
  test(`desktop ${mode} exits only after a real continuous hold`, async ({ page }) => {
    await page.locator('#input-mode').selectOption(mode);
    const point = async (x: number, y: number) => page.evaluate(({ x, y }) => {
      const { panel, camera, renderer } = (window as any).__wristLab;
      const v = panel.root.position.clone().set(x, y, 0).applyMatrix4(panel.root.matrixWorld).project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      return { x: r.x + (v.x + 1) * r.width / 2, y: r.y + (1 - v.y) * r.height / 2 };
    }, { x, y });
    for (let i = 1; i <= 2; i++) {
      const target = await point(0, 0.0756);
      await page.mouse.move(target.x, target.y);
      await page.mouse.down();
      await expect.poll(() => page.evaluate(() => (window as any).__wristLab.panel.page)).toBe(i);
      await page.mouse.up();
      await expect.poll(() => page.evaluate(() => (window as any).__wristLab.panel.poking)).toBe(false);
    }
    const target = await point(0, -0.144);
    await page.mouse.move(target.x, target.y);
    await page.mouse.down();
    await expect.poll(() => page.evaluate(() => (window as any).__wristLab.panel.pendingAction)).toBe('exit');
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => (window as any).__wristLab.panel.pendingAction)).toBe(null);
    expect(await page.evaluate(() => (window as any).__wristLab.calls.some(([id]: [string]) => id === 'exit'))).toBe(false);
    await page.mouse.down();
    await expect.poll(() => page.evaluate(() => (window as any).__wristLab.panel.root.visible), { timeout: 4000 }).toBe(false);
    await page.mouse.up();
    expect(await page.evaluate(() => (window as any).__wristLab.calls.filter(([id, pressed]: [string, boolean]) => id === 'exit' && pressed).length)).toBe(1);
  });
}
