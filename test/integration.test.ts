import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, test, type TestContext } from 'node:test';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { createApp } from '../server/app.ts';
import { loadDataset } from '../server/data.ts';
import { buildDataset, unavailableDataset } from '../src/domain/dataset.ts';
import { calculateMetrics } from '../src/domain/metrics.ts';
import { fetchDataset } from '../src/ui/data.ts';
import { applyReviewAction, deriveReviewDataset, initialSession, type ReviewAction, type ReviewCommand, type ReviewController } from '../src/review/session.ts';
import type { DashboardProps } from '../src/Dashboard.tsx';
import type { DataIssue, Dataset } from '../src/domain/types.ts';

// Server-rendered tests need transforms, not a shared WebSocket listener.
const vite = await createServer({ configFile: false, plugins: [react()], appType: 'custom', server: { middlewareMode: true, watch: null, hmr: false, ws: false } });
after(() => vite.close());
const { Dashboard } = await vite.ssrLoadModule('/src/Dashboard.tsx') as { Dashboard: ComponentType<DashboardProps> };
const { Issues } = await vite.ssrLoadModule('/src/ui/Issues.tsx') as { Issues: ComponentType<{ issues: DataIssue[]; dataset: Dataset; review?: ReviewController }> };

async function startApi(t: TestContext, loader = loadDataset) {
  const server = createApp(undefined, loader);
  const requests: string[] = [];
  server.on('request', (request) => requests.push(`${request.method} ${request.url}`));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  const fetcher: typeof fetch = (input, init) => {
    assert.equal(input, '/api/data');
    return fetch(`${url}${String(input)}`, init);
  };
  return { requests, url, fetcher };
}

test('HTTP baseline survives client review, filtered rendering, and a fresh-page reset unchanged', async (t) => {
  const api = await startApi(t);
  const baseline = await fetchDataset(new AbortController().signal, api.fetcher);
  const original = JSON.stringify(baseline);
  const sign = baseline.issues.find((issue) => issue.rule === 'negative-cost')!;
  const label = baseline.issues.find((issue) => issue.rule === 'service-identity')!;
  let session = initialSession(baseline);
  function act(type: ReviewAction, issueId = sign.id, extra: Partial<ReviewCommand> = {}) {
    session = applyReviewAction(baseline, session, {
      type, issueId, reason: 'Integration review', at: '2026-12-17T14:00:00Z', ...extra,
    });
    assert.equal(session.error, null);
  }
  act('undo');
  act('exclude-entry', sign.id, { recordId: sign.correction!.recordId });
  act('exclude-date', sign.id, { date: '2026-10-09' });
  assert.equal(calculateMetrics(deriveReviewDataset(baseline, session)).coverage.observations, 232);
  act('restore-date', sign.id, { date: '2026-10-09' });
  act('restore-entry', sign.id, { recordId: sign.correction!.recordId });
  assert.equal(calculateMetrics(deriveReviewDataset(baseline, session)).coverage.observations, 239);
  act('reapply');
  act('acknowledge');
  act('exclude-date', sign.id, { date: '2026-10-09' });
  act('undo', label.id);

  const view = deriveReviewDataset(baseline, session);
  const review: ReviewController = { baseline, session, filters: { service: 'web-gateway' }, dispatch() {} };
  const html = renderToStaticMarkup(createElement(Dashboard, { dataset: view, filters: review.filters, onFiltersChange() {}, review }));
  assert.equal((html.match(/<time /g) ?? []).length, 28);
  assert.ok(html.includes('Held after undo'));
  assert.ok(html.includes('Session history'));
  assert.ok(html.includes('Integration review'));
  assert.equal(calculateMetrics(view).coverage.observations, 231);
  assert.deepEqual(api.requests, ['GET /api/data'], 'Review and rendering must not send requests');
  assert.equal(JSON.stringify(baseline), original);

  const reloaded = await fetchDataset(new AbortController().signal, api.fetcher);
  assert.deepEqual(reloaded, baseline, 'Server cached baseline never receives UI decisions');
  const fresh = initialSession(reloaded);
  assert.equal(calculateMetrics(deriveReviewDataset(reloaded, fresh)).coverage.observations, 240);
  assert.deepEqual(fresh.history, []);
  assert.deepEqual(fresh.undoneCorrectionIds, []);
  assert.deepEqual(fresh.excludedEntryIds, []);
  assert.deepEqual(fresh.excludedDates, []);
  assert.deepEqual(fresh.acknowledgedIssueIds, []);
  assert.deepEqual(api.requests, ['GET /api/data', 'GET /api/data']);
});

test('HTTP source failure remains inspectable and acknowledgeable without enabling metrics', async (t) => {
  const invalid = unavailableDataset('invalid', 'Source could not be read.');
  const api = await startApi(t, async () => invalid);
  const baseline = await fetchDataset(new AbortController().signal, api.fetcher);
  const session = applyReviewAction(baseline, initialSession(baseline), {
    type: 'acknowledge', issueId: baseline.issues[0]!.id, reason: 'Investigating source', at: '2026-12-17T14:00:00Z',
  });
  const view = deriveReviewDataset(baseline, session);
  const review: ReviewController = { baseline, session, filters: {}, dispatch() {} };
  const html = renderToStaticMarkup(createElement(Issues, { issues: view.issues, dataset: view, review }));
  assert.ok(html.includes('Source could not be read.'));
  assert.ok(html.includes('Acknowledged'));
  assert.ok(html.includes('Only acknowledgement is available while the source is invalid.'));
  const response = await fetch(`${api.url}/api/metrics`);
  assert.equal(response.status, 503);
  assert.ok(!('totals' in await response.json()));
  assert.equal((await fetchDataset(new AbortController().signal, api.fetcher)).issues[0]!.reviewState, 'unresolved');
});

test('HTTP empty source renders explicit gaps and unavailable totals without zero-valued usage', async (t) => {
  const api = await startApi(t, async () => buildDataset('[]', 'empty'));
  const baseline = await fetchDataset(new AbortController().signal, api.fetcher);
  assert.equal(baseline.status, 'ready');
  const review: ReviewController = { baseline, session: initialSession(baseline), filters: {}, dispatch() {} };
  const view = deriveReviewDataset(baseline, review.session);
  const metrics = calculateMetrics(view);
  assert.deepEqual(metrics.totals, { requests: null, errors: null, errorRate: null, cost_usd: null });
  assert.equal(metrics.coverage.sourceGaps, 240);
  const html = renderToStaticMarkup(createElement(Dashboard, { dataset: view, filters: {}, onFiltersChange() {}, review }));
  assert.ok(html.includes('No valid daily measurements are available'));
  assert.ok(html.includes('Unavailable'));
  assert.ok(!html.includes('NaN'));
  assert.equal((html.match(/<time /g) ?? []).length, 0);
});
