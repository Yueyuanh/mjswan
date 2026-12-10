import { test, expect } from '@playwright/test';

test('left-hand-back menu handles touch, transient pointers and input tracking loss', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/harness-interaction.html');
  await page.waitForFunction(() => window.__ready, undefined, { timeout: 90000 });
  await page.evaluate(async () => {
    const engine = window.__engine as any;
    engine.pause();
    const runtime = engine.runtime;
    const panel = runtime.wristPanel;
    const THREE = (globalThis as any).__mjswanThree;
    const left = runtime.renderer.xr.getHand(1);
    const right = runtime.renderer.xr.getHand(0);
    left.visible = right.visible = true;
    // Reversed controller indices ensure handedness, not list position, chooses a wrist.
    left.dispatchEvent({ type: 'connected', data: { handedness: 'left' } });
    right.dispatchEvent({ type: 'connected', data: { handedness: 'right' } });
    const joint = (hand: any, name: string, pos: number[]) => {
      const node = new THREE.Object3D();
      node.position.fromArray(pos);
      node.updateMatrixWorld();
      hand.joints[name] = node;
      return node;
    };
    joint(left, 'wrist', [-0.2, 1.2, 0]);
    joint(left, 'index-finger-phalanx-proximal', [-0.174, 1.275, 0]);
    joint(left, 'pinky-finger-phalanx-proximal', [-0.226, 1.275, 0]);
    const tip = joint(right, 'index-finger-tip', [1, 1, 1]);
    joint(left, 'index-finger-tip', [-0.3, 1.3, 0]);
    runtime.camera.position.set(0, 1.5, 0.7);
    runtime.camera.lookAt(-0.2, 1.27, 0);
    runtime.camera.updateMatrixWorld();
    runtime.cameraTracking = false;
    runtime.controls.update = () => false;
    const calls: Array<[string, boolean]> = [];
    engine.xr.setPanel({ pages: [
      { label: 'Robot', buttons: ['Forward', 'Turn R', 'Right', 'Crawl', 'Back', 'Biped', 'Left', 'Turn L']
        .map((label, i) => ({ id: i === 0 ? 'forward' : String(i), label })) },
      { label: 'View', buttons: [{ id: 'view', label: 'Forward' }] },
    ], onAction: (id: string, pressed: boolean) => calls.push([id, pressed]) });
    const session = Object.assign(new EventTarget(), { visibilityState: 'visible', inputSources: [] });
    panel.referenceSpace = () => ({});
    panel.attach(session);
    panel.update();
    const place = (x: number, y: number, z = 0) => {
      tip.position.copy(panel.root.localToWorld(new THREE.Vector3(x, y, z)));
      tip.updateMatrixWorld();
      panel.update();
    };
    const click = (source: any, x: number, y: number, type = 'selectstart') => {
      const origin = panel.root.localToWorld(new THREE.Vector3(x, y, 0.6));
      const pose = new THREE.Object3D();
      pose.position.copy(origin);
      pose.quaternion.copy(panel.root.quaternion);
      pose.updateMatrix();
      const frame = { getPose: () => ({ transform: { matrix: pose.matrix.elements } }) };
      const event = Object.assign(new Event(type), { inputSource: source, frame });
      session.dispatchEvent(event);
      return frame;
    };
    (window as any).__wrist = { panel, calls, place, click, session, left, right, tip };
  });
  expect(await page.evaluate(() => (window as any).__wrist.panel.root.visible)).toBe(true);
  await page.evaluate(() => {
    const { place } = (window as any).__wrist;
    place(0, 0); // open
    place(0, 0, 0.1); // withdraw
    place(0, 0.144); // forward
  });
  expect(await page.evaluate(() => (window as any).__wrist.calls)).toEqual([['forward', true]]);
  await page.screenshot({ path: '/tmp/pikachu-xr-wrist-panel.png' });
  await page.evaluate(() => {
    const { place } = (window as any).__wrist;
    place(0, 0.144, 0.1);
    place(0, 0.0756); // next page
    place(0, 0, 0.1);
  });
  expect(await page.evaluate(() => (window as any).__wrist.calls)).toEqual([
    ['forward', true], ['forward', false],
  ]);
  await page.evaluate(() => {
    const { click, session, left, right } = (window as any).__wrist;
    const source = { handedness: 'right', targetRayMode: 'transient-pointer', targetRaySpace: {} };
    session.inputSources = [left, right, source];
    click(source, 0, 0.144);
  });
  expect(await page.evaluate(() => (window as any).__wrist.calls.slice(-1))).toEqual([['view', true]]);
  await page.evaluate(() => {
    const { session } = (window as any).__wrist;
    session.dispatchEvent(Object.assign(new Event('inputsourceschange'), { removed: [session.inputSources[2]] }));
  });
  expect(await page.evaluate(() => (window as any).__wrist.calls.slice(-1))).toEqual([['view', false]]);
  await page.evaluate(() => {
    const { panel, click, calls } = (window as any).__wrist;
    const left = { handedness: 'left', targetRaySpace: {} };
    click(left, 0, 0); // a left-hand click cannot close the panel
    if (!panel.open) throw new Error('Left hand operated the right-hand menu');
    const right = { handedness: 'right', targetRaySpace: {} };
    click(right, 0, 0);
    click(right, 0, 0, 'selectend');
    if (panel.open) throw new Error('Center cross did not close');
    if (calls.some(([id]: [string, boolean]) => id === 'stop')) throw new Error('Browsing sent an explicit Stop');
    click(right, 0, 0);
    click(right, 0, 0, 'selectend');
    panel.update();
  });
  await page.evaluate(() => {
    const { panel, place, right } = (window as any).__wrist;
    place(0, 0.144);
    right.visible = false;
    panel.update();
  });
  expect(await page.evaluate(() => (window as any).__wrist.panel.root.visible)).toBe(true);
  expect(await page.evaluate(() => (window as any).__wrist.calls.slice(-1))).toEqual([['view', false]]);
  await page.evaluate(async () => {
    const { XR_GUIDE } = await import('/src/teleop/xrGuide.ts');
    const engine = window.__engine as any;
    const { panel, session, left, right } = (window as any).__wrist;
    right.visible = true;
    engine.xr.setPanel({ pages: panel.config.pages, openOnEntry: true,
      guide: XR_GUIDE, onAction: () => {} });
    engine.runtime.camera.fov = 80;
    engine.runtime.camera.updateProjectionMatrix();
    panel.attach(session);
    left.visible = false;
    panel.update();
    if (panel.root.visible) throw new Error('Missing left hand left a floating menu');
    left.visible = true;
    panel.update();
    if (!panel.open || !panel.guide.visible) throw new Error('VR did not open the menu and guide');
  });
  await page.screenshot({ path: '/tmp/pikachu-xr-guide.png' });
  await page.evaluate(() => {
    const { panel, click } = (window as any).__wrist;
    const source = { handedness: 'right', targetRaySpace: {} };
    click(source, 0, 0.365);
    if (panel.guide.visible || !panel.open) throw new Error('Guide dismiss closed the controls');
  });
  expect(errors).toEqual([]);
});
