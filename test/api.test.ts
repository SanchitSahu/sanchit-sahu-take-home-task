import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadDataset } from '../server/data.ts';
import { buildDataset } from '../src/domain/dataset.ts';
import type { Dataset } from '../src/domain/types.ts';

async function startApi(t: TestContext, loader = loadDataset) {
  const server = createApp(undefined, loader);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}

test('data and metrics routes share one read-only baseline across requests and filters', async (t) => {
  let loads = 0;
  const url = await startApi(t, async () => { loads++; return loadDataset(); });
  const response = await fetch(`${url}/api/data`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const baseline = await response.json() as Dataset;
  assert.equal(baseline.records.length, 241);
  assert.equal(baseline.priceReferences.reduce((sum, reference) => sum + reference.sampleCount, 0), 238);
  assert.equal(baseline.issues.length, 6);

  const metricsResponse = await fetch(`${url}/api/metrics?service=search&days=weekends`);
  assert.equal(metricsResponse.status, 200);
  const metrics = await metricsResponse.json() as {
    sourceRevision: string; referenceVersion: string;
    coverage: { observations: number }; daily: { service: string; isWeekend: boolean }[];
  };
  assert.equal(metrics.sourceRevision, baseline.sourceRevision);
  assert.equal(metrics.referenceVersion, baseline.referenceVersion);
  assert.equal(metrics.coverage.observations, 8);
  assert.ok(metrics.daily.every((row) => row.service === 'search' && row.isWeekend));

  const repeat = await fetch(`${url}/api/data`);
  assert.deepEqual(await repeat.json(), baseline);
  const head = await fetch(`${url}/api/data`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal((await fetch(`${url}/api/data`, { method })).status, 405);
    assert.equal((await fetch(`${url}/api/metrics`, { method })).status, 405);
  }
  assert.equal(loads, 1);
});

test('metric route rejects invalid, duplicate, and unsupported query parameters', async (t) => {
  const url = await startApi(t);
  for (const query of ['service=unknown', 'service=', 'days=Monday', 'days=', 'days=all&days=all',
    'service=search&service=auth-api', 'unexpected=value']) {
    const response = await fetch(`${url}/api/metrics?${query}`);
    assert.equal(response.status, 400, query);
    assert.ok('error' in await response.json());
  }
});

test('invalid or unavailable source returns inspectable issues and blocks metrics', async (t) => {
  const invalid = buildDataset('{invalid', 'invalid-source');
  const url = await startApi(t, async () => invalid);
  const response = await fetch(`${url}/api/data`);
  assert.equal(response.status, 503);
  const data = await response.json() as Dataset;
  assert.equal(data.status, 'invalid');
  assert.equal(data.issues[0]?.rule, 'invalid-source');
  const metrics = await fetch(`${url}/api/metrics`);
  assert.equal(metrics.status, 503);
  assert.ok(!('totals' in await metrics.json()));
  assert.equal((await fetch(`${url}/api/health`)).status, 200);

  const missing = await loadDataset(new URL('./nonexistent-data.json', import.meta.url));
  assert.equal(missing.status, 'invalid');
  assert.match(missing.issues[0]!.description, /ENOENT/);
  assert.ok(!missing.issues[0]!.description.includes(import.meta.dirname));
});
