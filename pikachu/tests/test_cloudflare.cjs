const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { test, beforeEach, afterEach } = require('node:test');
const { loadWrangler, validateConfig, validateReferences } = require('../browser/check_cloudflare.cjs');

const wrangler = loadWrangler();
let site;
let plugin;
beforeEach(() => {
  site = fs.mkdtempSync(path.join(os.tmpdir(), 'pikachu_asset_test_'));
  fs.mkdirSync(path.join(site, '.git/objects/pack'), { recursive: true });
  const gitPack = path.join(site, '.git/objects/pack/oversized.pack');
  fs.closeSync(fs.openSync(gitPack, 'w'));
  fs.truncateSync(gitPack, 26 * 1024 ** 2);
  fs.mkdirSync(path.join(site, 'assets'));
  const code = 'export const observations = {};\n';
  plugin = `assets/plugins-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.js`;
  fs.writeFileSync(path.join(site, plugin), code);
  fs.writeFileSync(path.join(site, '.assetsignore'), '.git\n.wrangler\nwrangler.jsonc\n.assetsignore\n');
  fs.writeFileSync(path.join(site, 'wrangler.jsonc'), JSON.stringify({ name: 'test', compatibility_date: '2026-11-23', assets: { directory: '.' }, previews: {} }));
  fs.writeFileSync(path.join(site, 'index.html'), `<script type="module" src="./${plugin}"></script>`);
  fs.writeFileSync(path.join(site, 'manifest.json'), JSON.stringify({ uses_custom_js: true, plugins: plugin, projects: [] }));
});
afterEach(() => fs.rmSync(site, { recursive: true, force: true }));

test('an explicit empty previews block and excluded Git pack pass', async () => {
  validateConfig(site, wrangler);
  const assets = await wrangler.scanSite(site);
  assert.equal(Object.keys(assets).length, 3);
  assert.equal(validateReferences(site, assets).plugin, plugin);
});

test('missing previews is rejected', () => {
  const file = path.join(site, 'wrangler.jsonc');
  const config = JSON.parse(fs.readFileSync(file));
  delete config.previews;
  fs.writeFileSync(file, JSON.stringify(config));
  assert.throws(() => validateConfig(site, wrangler), /Missing required previews/);
});

test('the real uploader rejects an exposed Git pack', async () => {
  fs.writeFileSync(path.join(site, '.assetsignore'), 'wrangler.jsonc\n');
  await assert.rejects(wrangler.scanSite(site), /Asset too large/);
});

test('an oversized public asset is rejected even when Git is excluded', async () => {
  const file = path.join(site, 'assets/too-large.wasm');
  fs.closeSync(fs.openSync(file, 'w'));
  fs.truncateSync(file, 26 * 1024 ** 2);
  await assert.rejects(wrangler.scanSite(site), /Asset too large/);
});

test('a missing plugin cannot pass validation', async () => {
  fs.unlinkSync(path.join(site, plugin));
  const assets = await wrangler.scanSite(site);
  assert.throws(() => validateReferences(site, assets), /ENOENT/);
});

test('ignore rules cannot silently exclude a referenced plugin', async () => {
  fs.appendFileSync(path.join(site, '.assetsignore'), `${plugin}\n`);
  const assets = await wrangler.scanSite(site);
  assert.throws(() => validateReferences(site, assets), /Missing or excluded site asset/);
});

test('a different plugin cannot be substituted under an old content hash', async () => {
  fs.appendFileSync(path.join(site, plugin), '// changed\n');
  const assets = await wrangler.scanSite(site);
  assert.throws(() => validateReferences(site, assets), /Plugin content does not match/);
});
