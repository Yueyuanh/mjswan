const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { execFileSync, spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');

const ROOT = path.resolve(__dirname, '../..');
const TOOLING = path.join(ROOT, 'pikachu/cloudflare');

function loadWrangler() {
  const filename = require.resolve('wrangler', { paths: [TOOLING] });
  const pkg = JSON.parse(fs.readFileSync(path.resolve(filename, '../../package.json'), 'utf8'));
  assert.equal(pkg.version, '4.170.0', 'Review the scanner adapter before changing Wrangler versions');
  const instance = new Module(filename, module);
  instance.filename = filename;
  instance.paths = Module._nodeModulePaths(path.dirname(filename));
  // This pinned uploader validates sizes and ignore rules where deploy --dry-run does not.
  instance._compile(fs.readFileSync(filename, 'utf8') +
    '\nmodule.exports.scanSite = (dir) => { init_assets$1(); return buildAssetManifest(dir); };\n', filename);
  return instance.exports;
}

function validateConfig(site, wrangler) {
  const config = wrangler.unstable_readConfig({ config: path.join(site, 'wrangler.jsonc') });
  assert.ok(config.previews && typeof config.previews === 'object', 'Missing required previews block');
  assert.ok(config.assets?.directory, 'Missing assets directory');
  assert.equal(path.resolve(site, config.assets.directory), site, 'Assets must point at the static site root');
}

function validateReferences(site, assets) {
  const included = new Set(Object.keys(assets).map(name => name.replace(/^\//, '')));
  const required = new Set(['index.html', 'manifest.json']);
  const manifest = JSON.parse(fs.readFileSync(path.join(site, 'manifest.json'), 'utf8'));
  const add = (name) => {
    assert.ok(!path.isAbsolute(name) && !name.split('/').includes('..'), `Unsafe asset path: ${name}`);
    required.add(name.replace(/^\.\//, ''));
  };
  const walk = (value, base) => {
    if (Array.isArray(value)) value.forEach(item => walk(item, base));
    else if (value && typeof value === 'object') Object.values(value).forEach(item => walk(item, base));
    else if (typeof value === 'string' && /\.(onnx|mjz|mjb|vrm|glb|npz|wasm|js)$/.test(value) && !/^https?:/.test(value)) {
      add(`${base}/${value}`);
    }
  };
  if (manifest.uses_custom_js) assert.ok(manifest.plugins, 'Custom policies need a plugin module');
  if (manifest.plugins) {
    add(manifest.plugins);
    const plugin = fs.readFileSync(path.join(site, manifest.plugins));
    const hash = /plugins-([a-f0-9]{16})\.js$/.exec(manifest.plugins)?.[1];
    if (hash) assert.equal(createHash('sha256').update(plugin).digest('hex').slice(0, 16), hash, 'Plugin content does not match its filename');
  }
  for (const project of manifest.projects ?? []) {
    for (const scene of project.scenes ?? []) walk(scene, `${project.id}/${scene.id}`);
  }
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) add(match[1]);
  for (const name of required) assert.ok(included.has(name), `Missing or excluded site asset: ${name}`);
  for (const name of included) {
    assert.ok(!name.split('/').some(part => ['.git', '.github', '.wrangler'].includes(part)), `Internal file would be uploaded: ${name}`);
  }
  return { plugin: manifest.plugins, references: required.size };
}

async function browserSmoke(url, plugin) {
  const { chromium } = require(require.resolve('playwright', { paths: [TOOLING] }));
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH }
      : fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome' } : {}),
    headless: true,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    const plugins = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('response', response => {
      if (response.url().includes('/assets/plugins-')) plugins.push({
        url: response.url(), status: response.status(), type: response.headers()['content-type'],
      });
    });
    await page.goto(`${url}?pikachu_debug=1`);
    await page.getByRole('textbox', { name: 'Robot version', exact: true }).waitFor({ timeout: 90000 });
    await page.getByLabel('Skin springs', { exact: true }).waitFor({ timeout: 90000 });
    await page.waitForFunction(() => window.__pikachuGate?.time > 1, undefined, { timeout: 90000 });
    assert.ok(plugins.some(item => item.url === new URL(plugin, url).href && item.status === 200 && /javascript/.test(item.type)), 'Plugin was not loaded as JavaScript');
    assert.deepEqual(errors, [], 'Browser startup errors');
    return { result: 'passed', plugins };
  } finally {
    await browser.close();
  }
}

async function localBrowser(site, plugin) {
  const server = spawn('uv', ['run', '--no-sync', 'python', '-u', '-m', 'http.server', '0', '--bind', '127.0.0.1', '--directory', site], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const url = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Local HTTP server did not start')), 20000);
      server.on('error', error => { clearTimeout(timeout); reject(error); });
      server.on('exit', code => { clearTimeout(timeout); reject(new Error(`Local HTTP server exited: ${code}`)); });
      server.stdout.on('data', chunk => {
        const port = /port (\d+)/.exec(String(chunk))?.[1];
        if (port) { clearTimeout(timeout); resolve(`http://127.0.0.1:${port}/`); }
      });
      server.stderr.resume();
    });
    return await browserSmoke(url, plugin);
  } finally {
    server.kill();
  }
}

async function check(ref, reportPath) {
  if (reportPath) fs.rmSync(reportPath, { force: true });
  const commit = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: ROOT, encoding: 'utf8' }).trim();
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pikachu_cloudflare_'));
  const site = path.join(temporary, 'site');
  try {
    execFileSync('git', ['clone', '--no-local', '--no-checkout', ROOT, site], { stdio: 'pipe' });
    execFileSync('git', ['checkout', '--detach', commit], { cwd: site, stdio: 'pipe' });
    const sentinel = path.join(site, '.git/objects/pack/cloudflare-regression.pack');
    fs.closeSync(fs.openSync(sentinel, 'w'));
    fs.truncateSync(sentinel, 26 * 1024 ** 2);
    const wrangler = loadWrangler();
    validateConfig(site, wrangler);
    const assets = await wrangler.scanSite(site);
    const references = validateReferences(site, assets);
    const browser = await localBrowser(site, references.plugin);
    const result = { result: 'passed', ref, commit, wrangler: '4.170.0', ordinaryClone: true, gitPackSentinelBytes: 26 * 1024 ** 2,
      assets: Object.keys(assets).length, maxAssetBytes: Math.max(...Object.values(assets).map(asset => asset.size)), ...references, browser,
      scope: 'Local configuration, real upload scanner, references and browser startup. Cloud authentication and deployment are not tested.' };
    if (reportPath) {
      fs.mkdirSync(path.dirname(path.resolve(reportPath)), { recursive: true });
      fs.writeFileSync(reportPath, JSON.stringify(result, null, 2) + '\n');
    }
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

module.exports = { loadWrangler, validateConfig, validateReferences, browserSmoke, check };
if (require.main === module) {
  const { values } = parseArgs({ options: { ref: { type: 'string', default: 'gh/pikachu_site' }, report: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) console.log('Usage: node pikachu/browser/check_cloudflare.cjs [--ref COMMIT_OR_BRANCH] [--report FILE]');
  else check(values.ref, values.report).catch(error => { console.error(error.message); process.exitCode = 1; });
}
