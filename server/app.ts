import { readFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRoutes } from './routes.ts';
import { loadDataset } from './data.ts';

const defaultStaticRoot = fileURLToPath(new URL('../dist/', import.meta.url));

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

export function createApp(staticRoot = defaultStaticRoot, loadData = loadDataset) {
  const routes = createRoutes(loadData);
  return createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      sendJson(response, 405, { error: 'Method not allowed' });
      return;
    }

    let url: URL;
    try { url = new URL(request.url ?? '/', 'http://127.0.0.1'); }
    catch {
      sendJson(response, 400, { error: 'Invalid request URL' });
      return;
    }
    const route = routes.get(url.pathname);
    if (route) {
      try {
        const result = await route(url);
        sendJson(response, result.status, result.body);
      } catch (error) {
        console.error('Unable to serve API response:', error);
        sendJson(response, 500, { error: 'Unable to serve API response' });
      }
      return;
    }
    const pathname = url.pathname;

    // Only built entry points are served; request paths never become arbitrary file paths.
    const asset = pathname?.match(/^\/assets\/([a-zA-Z0-9_-]+\.(js|css))$/);
    const filename = pathname === '/' ? 'index.html' : asset?.[1];
    if (!filename) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }

    const contentType = pathname === '/'
      ? 'text/html; charset=utf-8'
      : asset?.[2] === 'js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8';

    try {
      const contents = await readFile(pathname === '/'
        ? join(staticRoot, filename)
        : join(staticRoot, 'assets', filename));
      response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
      response.end(request.method === 'HEAD' ? undefined : contents);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        sendJson(response, pathname === '/' ? 503 : 404, {
          error: pathname === '/' ? 'UI build unavailable. Run npm run build.' : 'Not found',
        });
      } else {
        console.error('Unable to serve UI asset:', error);
        sendJson(response, 500, { error: 'Unable to serve UI asset' });
      }
    }
  });
}
