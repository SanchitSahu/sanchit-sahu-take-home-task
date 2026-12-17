import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../server/app.ts';

async function startServer(t: TestContext, staticRoot?: string) {
  const server = createApp(staticRoot);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolveClose, reject) => {
    server.close((error) => error ? reject(error) : resolveClose());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}

test('health endpoint works without a UI build and rejects mutation methods', async (t) => {
  const url = await startServer(t);
  const response = await fetch(`${url}/api/health`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'ok' });

  const head = await fetch(`${url}/api/health`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const mutation = await fetch(`${url}/api/health`, { method });
    assert.equal(mutation.status, 405);
    assert.equal(mutation.headers.get('allow'), 'GET, HEAD');
  }
});

test('serves built UI assets without exposing repository files', async (t) => {
  const fixturePrefix = join(resolve(tmpdir()), 'service-dashboard-test-');
  const staticRoot = await mkdtemp(fixturePrefix);
  t.after(async () => {
    assert.ok(resolve(staticRoot).startsWith(fixturePrefix));
    await rm(staticRoot, { recursive: true, force: true });
  });
  await mkdir(join(staticRoot, 'assets'));
  await writeFile(join(staticRoot, 'index.html'), '<!doctype html><title>Dashboard</title>');
  await writeFile(join(staticRoot, 'assets', 'index-test.js'), 'console.log("dashboard");');
  await writeFile(join(staticRoot, 'assets', 'index-test.css'), 'body { margin: 0; }');
  const url = await startServer(t, staticRoot);

  const index = await fetch(`${url}/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type') ?? '', /text\/html/);
  assert.match(await index.text(), /Dashboard/);

  for (const [filename, contentType] of [['index-test.js', 'text/javascript'], ['index-test.css', 'text/css']] as const) {
    const asset = await fetch(`${url}/assets/${filename}`);
    assert.equal(asset.status, 200);
    assert.ok(asset.headers.get('content-type')?.startsWith(contentType));
    assert.equal(await asset.text(), await readFile(join(staticRoot, 'assets', filename), 'utf8'));
  }

  const head = await fetch(`${url}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');

  for (const pathname of ['/api/missing', '/data/service-usage.json', '/.env', '/package.json', '/assets/%2e%2e%5cpackage.json', '/assets/missing.js']) {
    const missing = await fetch(`${url}${pathname}`);
    assert.equal(missing.status, 404, pathname);
  }
});

test('reports an unavailable UI build without breaking the API', async (t) => {
  const url = await startServer(t, join(import.meta.dirname, 'nonexistent-build'));
  const response = await fetch(`${url}/`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'UI build unavailable. Run npm run build.' });
  assert.equal((await fetch(`${url}/api/health`)).status, 200);
});
