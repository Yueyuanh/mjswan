/** Check repeated startup and leave unrelated services in control of their port. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, get } from 'node:http';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../browser/xr_dev.mjs', import.meta.url));
const run = (args = []) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [script, ...args]);
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  child.on('error', reject);
  child.on('close', (code) => resolve({ code, output }));
});

const repeated = await run();
assert.equal(repeated.code, 0, repeated.output);
assert.match(repeated.output, /already running/);
assert.match(repeated.output, /https:\/\//);
assert.doesNotMatch(repeated.output, /Re-optimizing|Error:|node_modules\/vite/);

const differentConfig = await run(['--backend-port', '18443']);
assert.equal(differentConfig.code, 1);
assert.match(differentConfig.output, /Different service or configuration/);

const other = createServer((_request, response) => response.end('Other service'));
await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
try {
  const port = String(other.address().port);
  const occupied = await run(['--port', port]);
  assert.equal(occupied.code, 1);
  assert.match(occupied.output, /occupied or its service could not be verified/);
  assert.doesNotMatch(occupied.output, /node_modules\/vite/);
  const body = await new Promise((resolve, reject) => {
    get(`http://127.0.0.1:${port}`, (response) => {
      let data = '';
      response.on('data', (chunk) => { data += chunk; });
      response.on('end', () => resolve(data));
    }).on('error', reject);
  });
  assert.equal(body, 'Other service');
} finally { await new Promise((resolve) => other.close(resolve)); }
console.log('Repeated startup reuses XR service; configuration conflicts and unrelated ports remain protected.');
