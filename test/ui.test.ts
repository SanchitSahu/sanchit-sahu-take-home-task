import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { loadDataset } from '../server/data.ts';
import { unavailableDataset } from '../src/domain/dataset.ts';
import type { DashboardProps } from '../src/Dashboard.tsx';
import { fetchDataset, isDataset } from '../src/ui/data.ts';
import { dashboardModel, issuesForFilters, sparklineSegments, trendValues } from '../src/ui/view-model.ts';
import { applyReviewAction, deriveReviewDataset, initialSession, type ReviewController } from '../src/review/session.ts';
import { count, latency, money, rate } from '../src/ui/format.ts';

const baseline = await loadDataset();
// Server-rendered tests need transforms, not a shared WebSocket listener.
const vite = await createServer({ configFile: false, plugins: [react()], appType: 'custom', server: { middlewareMode: true, watch: null, hmr: false, ws: false } });
after(() => vite.close());
const { Dashboard } = await vite.ssrLoadModule('/src/Dashboard.tsx') as { Dashboard: ComponentType<DashboardProps> };

test('dashboard renders correct totals, source issues, and original/displayed comparisons', () => {
  const before = JSON.stringify(baseline);
  const html = renderToStaticMarkup(createElement(Dashboard, { dataset: baseline, filters: {}, onFiltersChange() {} }));
  for (const text of ['44,817,354', '0.38%', '$16,990.56', 'Cost sign corrected', '-$130.28', '$130.28',
    'Payments-API', 'web-gateway', 'Friday, 2026-10-09', 'Monday, 2026-10-19', 'Original', 'Displayed', 'Metric use']) {
    assert.ok(html.includes(text), text);
  }
  assert.equal((html.match(/class="service"/g) ?? []).length, 8);
  assert.equal((html.match(/class="issue"/g) ?? []).length, 6);
  assert.ok(!html.includes('Undo fix'));
  assert.ok(!html.includes('Acknowledge fix'));
  assert.equal(JSON.stringify(baseline), before);
});

test('rendering a service/weekend selection shows only matching daily observations and issues', () => {
  const html = renderToStaticMarkup(createElement(Dashboard, {
    dataset: baseline, filters: { service: 'search', days: 'weekends' }, onFiltersChange() {},
  }));
  assert.equal((html.match(/class="service"/g) ?? []).length, 1);
  assert.equal((html.match(/<time /g) ?? []).length, 8);
  assert.ok(html.includes('Saturday'));
  assert.ok(html.includes('Sunday'));
  assert.equal((html.match(/class="issue"/g) ?? []).length, 0);
  assert.ok(!html.includes('NaN'));
});

test('view model uses shared filtered metrics and exposes search daily deterioration', () => {
  const model = dashboardModel(baseline, { service: 'search', days: 'weekdays' });
  assert.equal(model.metrics.coverage.observations, 22);
  assert.equal(model.services.length, 1);
  assert.equal(model.services[0]!.metrics.daily.at(-1)!.p95_ms, 1389);
  assert.equal(model.issues.length, 1);
  assert.equal(model.issues[0]!.rule, 'negative-cost');
});

test('source-wide, undated, and unassigned findings remain inspectable under filters', () => {
  const source = unavailableDataset('source', 'Unavailable').issues[0]!;
  const unassigned = { ...source, id: 'unassigned', effectiveService: 'unknown', calendar: null };
  const filtered = issuesForFilters([source, unassigned], { service: 'auth-api', days: 'weekdays' });
  assert.equal(filtered.length, 2);
  assert.equal(issuesForFilters(baseline.issues, { days: 'weekends' })[0]?.rule, 'unordered-input');
});

test('trend rendering separates missing observations and handles empty, single, and flat series', () => {
  assert.equal(sparklineSegments([10, 12, null, 16, 20]).length, 2);
  assert.deepEqual(sparklineSegments([null, null]), []);
  assert.equal(sparklineSegments([10]).length, 1);
  const flat = sparklineSegments([10, 10]);
  assert.ok(!flat[0]!.includes('NaN'));
  assert.ok(!flat[0]!.includes('Infinity'));
});

test('display formatting preserves zero and distinguishes unavailable values', () => {
  assert.equal(count(0), '0');
  assert.equal(rate(0), '0.00%');
  assert.equal(money(0), '$0.00');
  assert.equal(latency(null), 'Unavailable');
});

test('API response validation rejects malformed nested values before rendering', () => {
  assert.equal(isDataset(baseline), true);
  assert.equal(isDataset(null), false);
  const malformed = structuredClone(baseline) as unknown as Record<string, unknown>;
  malformed.records = [{ ...baseline.records[0], eligibility: { requests: 'yes' } }];
  assert.equal(isDataset(malformed), false);
  assert.equal(isDataset({ ...baseline, detectedAt: 'not-a-date' }), false);
  assert.equal(isDataset({ ...baseline, issues: [{ ...baseline.issues[0], correction: { state: 'bad' } }] }), false);
});

test('data loading accepts inspectable source errors and rejects malformed responses', async () => {
  const controller = new AbortController();
  const success: typeof fetch = async (input, init) => {
    assert.equal(input, '/api/data');
    assert.equal(init?.signal, controller.signal);
    return new Response(JSON.stringify(baseline));
  };
  assert.equal((await fetchDataset(controller.signal, success)).sourceRevision, baseline.sourceRevision);
  const invalid = unavailableDataset('invalid', 'Source is invalid.');
  const unavailable: typeof fetch = async () => new Response(JSON.stringify(invalid), { status: 503 });
  assert.equal((await fetchDataset(controller.signal, unavailable)).status, 'invalid');
  const malformed: typeof fetch = async () => new Response('{"wrong":"shape"}');
  await assert.rejects(fetchDataset(controller.signal, malformed), /unexpected data response/);
  const networkError: typeof fetch = async () => { throw new Error('Network unavailable'); };
  await assert.rejects(fetchDataset(controller.signal, networkError), /Network unavailable/);
});

test('review dashboard renders action choices, active exclusions, current coverage, and session history', () => {
  const issue = baseline.issues.find((entry) => entry.rule === 'negative-cost')!;
  const session = applyReviewAction(baseline, initialSession(baseline), {
    type: 'exclude-date', issueId: issue.id, date: '2026-10-09', reason: 'Unreliable collection day', at: '2026-12-17T14:00:00Z',
  });
  const view = deriveReviewDataset(baseline, session);
  const review: ReviewController = { baseline, session, filters: {}, dispatch() {} };
  const html = renderToStaticMarkup(createElement(Dashboard, { dataset: view, filters: {}, onFiltersChange() {}, review }));
  for (const text of ['Local review', 'local operator', 'Unreliable collection day', 'Restore date', 'Undo fix',
    'Acknowledge fix', 'Friday, 2026-10-09', 'all services and regions', 'Session history', 'Excluded']) {
    assert.ok(html.includes(text), text);
  }
  assert.equal((html.match(/<time /g) ?? []).length, 232);
  assert.equal((html.match(/class="issue"/g) ?? []).length, 6, 'Excluded findings remain inspectable');
  assert.equal(isDataset(view), false, 'Network decoder accepts initial baselines rather than session overlays');
});

test('undone and acknowledged findings render their current state without making invalid fields valid', () => {
  const issue = baseline.issues.find((entry) => entry.rule === 'negative-cost')!;
  const session = applyReviewAction(baseline, initialSession(baseline), { type: 'undo', issueId: issue.id, reason: '', at: '2026-12-17T14:00:00Z' });
  const view = deriveReviewDataset(baseline, session);
  const review: ReviewController = { baseline, session, filters: { service: 'search' }, dispatch() {} };
  const html = renderToStaticMarkup(createElement(Dashboard, { dataset: view, filters: review.filters, onFiltersChange() {}, review }));
  assert.ok(html.includes('Fix undone'));
  assert.ok(html.includes('Held after undo'));
  assert.ok(html.includes('Reapply fix'));
  assert.ok(html.includes('Reapply the fix before acknowledging it.'));
  assert.equal((html.match(/<time /g) ?? []).length, 29);
  const values = trendValues(dashboardModel(view, { service: 'search' }).metrics.daily, {}, 'errorRate');
  assert.equal(values.length, 30);
  assert.equal(values[8], null);
  assert.equal(sparklineSegments(values).length, 2);
});
