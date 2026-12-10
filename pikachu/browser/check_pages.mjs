import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '../../src/mjswan/template/node_modules/playwright/index.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

async function checkPages(site) {
  const prefix = '/pikachu_xr/';
  const manifest = JSON.parse(await fs.readFile(path.join(site, 'manifest.json'), 'utf8'));
  const refs = new Set(['index.html', 'manifest.json', '.nojekyll', manifest.plugins, 'pokeball/pokeball.obj', 'pokeball/pokeball_albedo.png', 'skybox/index.json']);
  const walk = (value, base) => {
    if (Array.isArray(value)) value.forEach(item => walk(item, base));
    else if (value && typeof value === 'object') Object.values(value).forEach(item => walk(item, base));
    else if (typeof value === 'string' && /\.(onnx|mjz|mjb|vrm|glb|npz|wasm|js)$/.test(value) && !/^https?:/.test(value)) refs.add(`${base}/${value}`);
  };
  for (const project of manifest.projects) for (const scene of project.scenes) walk(scene, `${project.id}/${scene.id}`);
  const html = await fs.readFile(path.join(site, 'index.html'), 'utf8');
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) refs.add(match[1].replace(/^\.\//, ''));
  const skies = JSON.parse(await fs.readFile(path.join(site, 'skybox/index.json'), 'utf8'));
  for (const sky of skies.skies ?? skies) if (sky.path) refs.add(`skybox/${sky.path}`);
  for (const ref of refs) {
    assert.ok(!ref.startsWith('/') && !ref.split('/').includes('..'), ref);
    assert.ok((await fs.stat(path.join(site, ref))).isFile(), ref);
  }
  for (const file of await fs.readdir(site, {recursive:true})) {
    assert.ok(!/\.(pem|key|jsonl)$/.test(file) && !file.split('/').includes('.cache'), file);
    const stat = await fs.stat(path.join(site, file));
    if (stat.isFile()) assert.ok(stat.size < 100 * 1024 ** 2, `Oversized asset: ${file}`);
  }
  const mime = {'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2'};
  const server = http.createServer(async (req,res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (!pathname.startsWith(prefix)) {res.writeHead(404).end(); return;}
      const relative = pathname.slice(prefix.length) || 'index.html';
      if (relative.split('/').includes('..')) {res.writeHead(400).end(); return;}
      const file = path.join(site, relative);
      res.setHeader('Content-Type', mime[path.extname(file)] ?? 'application/octet-stream');
      res.end(await fs.readFile(file));
    } catch {res.writeHead(404).end();}
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${prefix}`;
  const browser = await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:960}});
    const errors=[];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response',response=>{if(response.status()>=400) errors.push(`${response.status()} ${response.url()}`);});
    await page.goto(url+'?pikachu_debug=1');
    await page.waitForFunction(()=>window.__mjswanReady || window.__mjswanError,undefined,{timeout:90000});
    assert.equal(await page.evaluate(()=>!!window.__mjswanReady),true);
    await page.waitForFunction(()=>window.__pikachuGate?.time>1,undefined,{timeout:90000});
    await page.getByRole('textbox',{name:'Robot version',exact:true}).waitFor();
    const loaded = await page.evaluate(async () => {
      const paths=['manifest.json','skybox/index.json','skybox/meadow.jpg','pokeball/pokeball.obj','pokeball/pokeball_albedo.png'];
      return await Promise.all(paths.map(async p=>({path:p,status:(await fetch(p)).status})));
    });
    assert.ok(loaded.every(item=>item.status===200),JSON.stringify(loaded));
    assert.deepEqual(errors,[]);
    await page.screenshot({path:path.join(ROOT, 'pikachu/.cache/xr-pages-subpath.png')});
    const result={result:'passed',prefix,references:refs.size,loaded,errors};
    await fs.writeFile(path.join(ROOT, 'pikachu/.cache/xr-pages-check.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result));
  } finally {await browser.close(); await new Promise(resolve=>server.close(resolve));}

}

const { values } = parseArgs({ options: { ref: { type: 'string', default: 'gh/pikachu_xr' } } });
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'pikachu_pages_'));
try {
  const archive = path.join(temporary, 'site.tar');
  const site = path.join(temporary, 'site');
  await fs.mkdir(site);
  execFileSync('git', ['archive', '--format=tar', '--output', archive, values.ref], { cwd: ROOT });
  execFileSync('tar', ['-xf', archive, '-C', site]);
  await checkPages(site);
} finally { await fs.rm(temporary, { recursive: true, force: true }); }
