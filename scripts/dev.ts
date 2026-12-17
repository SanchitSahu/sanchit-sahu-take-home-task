import { createServer, type ViteDevServer } from 'vite';
import { createApp } from '../server/app.ts';
import { readPort } from '../server/config.ts';

const port = readPort(process.env.PORT);
const api = createApp();
let vite: ViteDevServer | undefined;

async function closeServers() {
  await vite?.close();
  api.close();
  api.closeAllConnections();
}

try {
  await new Promise<void>((resolve, reject) => {
    api.once('error', reject);
    api.listen(port, '127.0.0.1', () => {
      api.off('error', reject);
      resolve();
    });
  });
  // Avoid temporary config bundles triggering Node's watch mode on every startup.
  vite = await createServer({ configLoader: 'native' });
  await vite.listen();
  console.log(`Read-only API: http://127.0.0.1:${port}`);
  vite.printUrls();
  process.once('SIGINT', () => { void closeServers(); });
  process.once('SIGTERM', () => { void closeServers(); });
} catch (error) {
  await closeServers();
  console.error('Unable to start development servers:', error);
  process.exitCode = 1;
}
