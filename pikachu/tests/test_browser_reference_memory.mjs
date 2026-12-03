import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';
const site = path.resolve(process.env.PIKACHU_SITE_DIR || 'pikachu/.cache/site_release');
const origin = process.env.PIKACHU_ENGINE_URL || 'http://127.0.0.1:5178';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'],
});
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
await page.addInitScript(() => {
  const xr = new EventTarget();
  xr.isSessionSupported = async (mode) => mode === 'immersive-vr';
  Object.defineProperty(navigator, 'xr', { value: xr, configurable: true });
});
try {
  await page.route('**/xr-site/**', async (route) => {
    const relative = new URL(route.request().url()).pathname.slice('/xr-site/'.length);
    const file = path.resolve(site, decodeURIComponent(relative));
    assert.ok(file.startsWith(site + path.sep));
    await route.fulfill({ path: file, ...(file.endsWith('.js') ? { contentType: 'application/javascript' } : {}) });
  });
  await page.goto(`${origin}/harness-interaction.html`);
  await page.waitForFunction(() => window.__ready, undefined, { timeout: 90000 });
  // Use the shipped model, policy and skin, with the same auto-enabled hands as Safari.
  const output = [];
  const scenes = Array.from({ length: 3 }, () => ['gated_posture_transition', 'reference']).flat();
  for (const name of scenes) {
    const data = await page.evaluate(async (name) => {
      const engine = window.__engine;
      const { parseManifest } = await import('/src/manifest/index.ts');
      const text = await (await fetch('/xr-site/manifest.json')).text();
      const catalog = parseManifest(text, (file) => async () => (await fetch('/xr-site/' + file)).arrayBuffer());
      const plugins = await import('/xr-site/' + catalog.pluginsPath);
      const scene = catalog.projects[0].scenes.find((scene) => scene.id === name);
      engine.xr.setHandTracking(true);
      const input = await scene.buildScene({
        policy: scene.policies[0]?.id ?? null, skin: scene.skins[0]?.id ?? null, splat: null,
      });
      input.plugins = plugins;
      if (input.policy) input.policy.plugins = plugins;
      input.startPaused = true;
      await engine.loadScene(input);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const runtime = engine.runtime, model = runtime.mjModel, state = runtime.mjData;
      return {
        name, wasmBytes: state.qpos.buffer.byteLength, modelBytes: Number(model.nbuffer),
        arenaBytes: Number(state.narena), maxArenaBytes: Number(state.maxuse_arena),
        dataBytes: Number(state.nbuffer), nbody: model.nbody, nv: model.nv,
        renderMemory: runtime.renderer.info.memory, jsBytes: performance.memory?.usedJSHeapSize,
      };
    }, name);
    output.push(data);
    if (output.length > 1) assert.deepEqual(data.renderMemory, output[0].renderMemory, 'Scene resources accumulated across Reference switches');
  }
  assert.deepEqual(errors, []);
  const report = process.env.PIKACHU_MEMORY_REPORT || 'pikachu/.cache/reference-memory-report.json';
  await mkdir(path.dirname(report), { recursive: true });
  await writeFile(report, JSON.stringify({ output, errors }, null, 2));
  console.log(`Reference switching retains ${output[0].renderMemory.geometries} geometries and ${output[0].renderMemory.textures} textures across ${output.length} loads. MuJoCo WASM buffer: ${Math.round(output.at(-1).wasmBytes / 1048576)} MiB. Report: ${report}`);
} finally {
  await browser.close();
}
