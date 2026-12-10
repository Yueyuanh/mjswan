/** HTTPS Vite development frontend, sharing the static XR server's data and logs. */
import { readFileSync } from 'node:fs';
import { Agent, get } from 'node:https';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const template = path.join(root, 'src/mjswan/template');
const cache = path.join(root, 'pikachu/.cache/xr_tls');
const { values } = parseArgs({ options: {
  port: { type: 'string', default: '8445' },
  'backend-port': { type: 'string', default: '8443' },
  site: { type: 'string', default: path.join(root, 'pikachu/dist') },
  cert: { type: 'string', default: path.join(cache, 'server.pem') },
  key: { type: 'string', default: path.join(cache, 'server-key.pem') },
  ca: { type: 'string', default: path.join(cache, 'ca.pem') },
} });

const agent = new Agent({ ca: readFileSync(values.ca) });
const port = Number(values.port);
const backendPort = Number(values['backend-port']);
const site = path.resolve(values.site);

function probeExisting() {
  return new Promise((resolve, reject) => {
    const request = get(`https://127.0.0.1:${port}/__xr_dev/status`, { agent }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
        if (body.length > 16384) request.destroy(new Error('Unexpected status response'));
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          const status = JSON.parse(body);
          if (response.statusCode !== 200 || status.kind !== 'pikachu-xr-dev'
            || status.root !== root || status.site !== site || status.backendPort !== backendPort) {
            throw new Error('Different service or configuration');
          }
          resolve(status);
        } catch (error) { reject(error); }
      });
    });
    request.setTimeout(2000, () => request.destroy(new Error('Status request timed out')));
    request.on('error', (error) => error.code === 'ECONNREFUSED' ? resolve(null) : reject(error));
  });
}

try {
  const existing = await probeExisting();
  if (existing) {
    console.log('XR hot-update service is already running. Reuse it:');
    console.log(`  ${existing.urls.network[0] || existing.urls.local[0]}`);
    console.log('Source changes continue to update automatically.');
    agent.destroy();
    process.exit(0);
  }
} catch (error) {
  console.error(`Port ${port} is occupied or its service could not be verified: ${error.message}`);
  console.error(`Inspect it with: ss -ltnp '( sport = :${port} )'`);
  agent.destroy();
  process.exit(1);
}

const require = createRequire(path.join(template, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const manifest = JSON.parse(readFileSync(path.join(site, 'manifest.json'), 'utf8'));
const upstream = {
  target: `https://127.0.0.1:${backendPort}`,
  agent,
  // Preserve the frontend Host so log ingestion can verify the browser's Origin.
  changeOrigin: false,
};
const routes = [
  '/manifest.json', '/__xr_debug/', '/reference/', '/skybox/', '/pokeball/', '/v038_pilot/', '/assets/plugins',
  ...manifest.projects.map((project) => `/${project.id}/`),
];

const server = await createServer({
  root: template,
  configFile: path.join(template, 'vite.config.ts'),
  base: '/',
  clearScreen: false,
  plugins: [{
    name: 'pikachu-xr-dev-logs',
    configureServer(vite) {
      vite.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== '/__xr_dev/status') return next();
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify({ kind: 'pikachu-xr-dev', root, site, backendPort, urls: vite.resolvedUrls }));
      });
    },
    transformIndexHtml() {
      return [{ tag: 'script', attrs: { src: '/__xr_debug/client.js' }, injectTo: 'head-prepend' }];
    },
  }],
  server: {
    host: '0.0.0.0',
    port,
    strictPort: true,
    // This workstation has exhausted its inotify watch quota.
    watch: { usePolling: true, interval: 300, ignored: ['**/__tests__/**', '**/public/fixtures/**', '**/e2e/**'] },
    https: { cert: readFileSync(values.cert), key: readFileSync(values.key) },
    proxy: Object.fromEntries(routes.map((route) => [route, upstream])),
  },
});
try {
  await server.listen();
} catch (error) {
  await server.close();
  agent.destroy();
  console.error(error.message);
  process.exit(1);
}
server.printUrls();
console.log(`XR live development: https://<LAN-IP>:${values.port}/`);
console.log(`Keep the HTTPS data/log server running on port ${values['backend-port']}.`);
const close = async () => { await server.close(); agent.destroy(); process.exit(0); };
process.once('SIGINT', close);
process.once('SIGTERM', close);
