import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadDataset } from '../server/data.ts';
import { calculateMetrics } from '../src/domain/metrics.ts';
import { unavailableDataset } from '../src/domain/dataset.ts';
import { applyReviewAction, deriveReviewDataset, initialSession, sessionForDataset, type ReviewAction, type ReviewCommand, type ReviewSession } from '../src/review/session.ts';

const baseline = await loadDataset();
const sign = baseline.issues.find((issue) => issue.rule === 'negative-cost')!;
const label = baseline.issues.find((issue) => issue.rule === 'service-identity')!;
const duplicate = baseline.issues.find((issue) => issue.rule === 'exact-duplicate')!;
const missing = baseline.issues.find((issue) => issue.rule === 'missing-latency')!;
const at = '2026-12-17T14:00:00.000Z';
const metrics = (session: ReviewSession) => calculateMetrics(deriveReviewDataset(baseline, session));

function act(session: ReviewSession, type: ReviewAction, issueId: string, values: Partial<ReviewCommand> = {}) {
  const next = applyReviewAction(baseline, session, { type, issueId, reason: 'Local review', at, ...values });
  assert.equal(next.error, null);
  return next;
}

test('acknowledgement changes review status without changing eligibility or metrics', () => {
  const initial = initialSession(baseline);
  const next = act(initial, 'acknowledge', sign.id);
  assert.deepEqual(metrics(next), metrics(initial));
  assert.equal(deriveReviewDataset(baseline, next).issues.find((issue) => issue.id === sign.id)?.reviewState, 'acknowledged');
  const latency = act(next, 'acknowledge', missing.id);
  const record = deriveReviewDataset(baseline, latency).records.find((entry) => entry.id === missing.recordIds[0])!;
  assert.equal(record.eligibility.latency, false);
  assert.equal(record.effective.p95_ms, null);
  assert.equal(latency.history[0]!.actor, 'local operator');
  assert.equal(latency.history[0]!.command.at, at);
});

test('undo sign restores the original value but holds the whole entry out of every metric', () => {
  const session = act(initialSession(baseline), 'undo', sign.id);
  const view = deriveReviewDataset(baseline, session);
  const record = view.records.find((entry) => entry.id === sign.correction!.recordId)!;
  assert.equal(record.effective.cost_usd, -130.28);
  assert.equal(record.review?.undoHold, true);
  assert.deepEqual(record.eligibility, { requests: false, errorRate: false, latency: false, cost: false });
  const result = metrics(session);
  assert.equal(result.totals.requests, 44_817_354 - 273_809);
  assert.ok(Math.abs(result.totals.cost_usd! - (16_990.56 - 130.28)) < 1e-7);
  assert.equal(result.coverage.observations, 239);
  assert.equal(result.coverage.heldRecords, 1);
  assert.equal(result.coverage.sourceGaps, 0);
  assert.equal(view.issues.find((entry) => entry.id === sign.id)?.reviewState, 'unresolved');
  assert.equal(view.issues.find((entry) => entry.id === sign.id)?.correction?.state, 'undone');
});

test('undo label retains report scope and holds without merging traffic into payments', () => {
  const session = act(initialSession(baseline), 'undo', label.id);
  const view = deriveReviewDataset(baseline, session);
  const record = view.records.find((entry) => entry.id === label.correction!.recordId)!;
  assert.equal(record.effective.service, 'Payments-API');
  const gateway = calculateMetrics(view, { service: 'web-gateway' });
  assert.equal(gateway.coverage.observations, 29);
  assert.equal(gateway.coverage.heldRecords, 1);
  assert.equal(view.issues.find((issue) => issue.id === label.id)?.effectiveService, 'web-gateway');
  assert.deepEqual(calculateMetrics(view, { service: 'payments-api' }).totals,
    calculateMetrics(baseline, { service: 'payments-api' }).totals);
});

test('undo duplicate suppression never double-counts the retained valid copy', () => {
  const session = act(initialSession(baseline), 'undo', duplicate.id);
  const record = deriveReviewDataset(baseline, session).records.find((entry) => entry.id === duplicate.correction!.recordId)!;
  assert.equal(record.duplicateOf, null);
  assert.equal(record.review?.undoHold, true);
  assert.equal(metrics(session).coverage.observations, 240);
  assert.deepEqual(metrics(session).totals, calculateMetrics(baseline).totals);
});

test('reapply restores eligibility only when no explicit exclusion remains and requires fresh review', () => {
  let session = act(initialSession(baseline), 'acknowledge', sign.id);
  session = act(session, 'undo', sign.id);
  session = act(session, 'exclude-entry', sign.id, { recordId: sign.correction!.recordId });
  session = act(session, 'reapply', sign.id);
  assert.equal(metrics(session).coverage.heldRecords, 0);
  assert.equal(metrics(session).coverage.observations, 239);
  assert.equal(deriveReviewDataset(baseline, session).issues.find((issue) => issue.id === sign.id)?.reviewState, 'awaiting-acknowledgement');
  session = act(session, 'restore-entry', sign.id, { recordId: sign.correction!.recordId });
  assert.deepEqual(metrics(session).totals, calculateMetrics(baseline).totals);
  assert.equal(session.history.length, 5);
});

test('date exclusion applies across every service and restoring it preserves entry exclusions and holds', () => {
  let session = act(initialSession(baseline), 'exclude-entry', sign.id, { recordId: sign.correction!.recordId });
  session = act(session, 'exclude-date', sign.id, { date: '2026-10-09' });
  const excluded = metrics(session);
  assert.equal(excluded.coverage.observations, 232);
  assert.equal(excluded.coverage.expectedObservations, 240);
  assert.equal(excluded.coverage.includedCalendarDates, 29);
  assert.equal(excluded.coverage.excludedDates, 1);
  assert.equal(excluded.coverage.sourceGaps, 0);
  const view = deriveReviewDataset(baseline, session);
  for (const record of view.records.filter((entry) => entry.calendar?.date === '2026-10-09')) {
    assert.equal(record.review?.dateExcluded, true);
    assert.ok(Object.values(record.eligibility).every((value) => value === false));
  }
  session = act(session, 'undo', sign.id);
  session = act(session, 'restore-date', sign.id, { date: '2026-10-09' });
  assert.equal(metrics(session).coverage.observations, 239);
  session = act(session, 'restore-entry', sign.id, { recordId: sign.correction!.recordId });
  assert.equal(metrics(session).coverage.observations, 239, 'Undo hold still applies after explicit exclusions are removed');
  session = act(session, 'reapply', sign.id);
  assert.equal(metrics(session).coverage.observations, 240);
});

test('restoring an entry cannot override an excluded date', () => {
  let session = act(initialSession(baseline), 'exclude-date', sign.id, { date: '2026-10-09' });
  session = act(session, 'exclude-entry', sign.id, { recordId: sign.correction!.recordId });
  session = act(session, 'restore-entry', sign.id, { recordId: sign.correction!.recordId });
  assert.equal(metrics(session).coverage.observations, 232);
  assert.equal(metrics(session).coverage.excludedEntries, 0);
  assert.equal(metrics(session).coverage.excludedDates, 1);
});

test('filtering never changes decisions, reference prices, or the source gap population', () => {
  const session = act(initialSession(baseline), 'exclude-date', sign.id, { date: '2026-10-09' });
  const view = deriveReviewDataset(baseline, session);
  const before = JSON.stringify(session);
  assert.equal(calculateMetrics(view, { service: 'auth-api' }).coverage.observations, 29);
  assert.equal(calculateMetrics(view, { service: 'search', days: 'weekends' }).coverage.excludedDates, 0);
  assert.equal(JSON.stringify(session), before);
  assert.strictEqual(view.priceReferences, baseline.priceReferences);
});

test('reprocessing preserves same-source decisions and independent page sessions start from the baseline', () => {
  let session = act(initialSession(baseline), 'undo', sign.id);
  session = act(session, 'exclude-date', sign.id, { date: '2026-10-09' });
  session = act(session, 'acknowledge', label.id);
  assert.strictEqual(sessionForDataset(structuredClone(baseline), session), session);
  const reload = initialSession(baseline);
  assert.deepEqual(reload.history, []);
  assert.deepEqual(reload.excludedDates, []);
  assert.deepEqual(reload.undoneCorrectionIds, []);
  assert.deepEqual(reload.acknowledgedIssueIds, []);
  assert.equal(metrics(reload).coverage.observations, 240);
  assert.equal(deriveReviewDataset(baseline, reload).issues.find((issue) => issue.id === sign.id)?.correction?.state, 'applied');
  assert.deepEqual(sessionForDataset({ ...baseline, ruleVersion: 'new-rules' }, session).history, []);
  assert.throws(() => deriveReviewDataset({ ...baseline, sourceRevision: 'other' }, session), /different source/);
});

test('invalid or inapplicable actions do not change decisions or create history', () => {
  const initial = initialSession(baseline);
  const commands: ReviewCommand[] = [
    { type: 'undo', issueId: missing.id, reason: '', at },
    { type: 'reapply', issueId: sign.id, reason: '', at },
    { type: 'restore-date', issueId: sign.id, date: '2026-10-09', reason: '', at },
    { type: 'exclude-entry', issueId: sign.id, recordId: label.correction!.recordId, reason: 'Not related', at },
    { type: 'exclude-date', issueId: sign.id, date: '2026-10-10', reason: 'Not related', at },
    { type: 'exclude-date', issueId: sign.id, date: '2026-10-09', reason: '   ', at },
    { type: 'acknowledge', issueId: sign.id, reason: 'x'.repeat(501), at },
    { type: 'acknowledge', issueId: sign.id, reason: '', at: 'invalid' },
  ];
  for (const command of commands) {
    const rejected = applyReviewAction(baseline, initial, command);
    assert.ok(rejected.error);
    assert.deepEqual(rejected.history, []);
    assert.deepEqual(rejected.excludedDates, []);
    assert.deepEqual(rejected.undoneCorrectionIds, []);
  }
  const undone = act(initial, 'undo', sign.id);
  assert.ok(applyReviewAction(baseline, undone, { type: 'acknowledge', issueId: sign.id, reason: '', at }).error);
});

test('history preserves reason, affected scope, and before/after decisions and metrics without mutating originals', () => {
  const original = JSON.stringify(baseline);
  const initial = initialSession(baseline);
  const session = act(initial, 'exclude-date', sign.id, { date: '2026-10-09', reason: '  Unreliable collection day  ' });
  const event = session.history[0]!;
  assert.equal(event.command.reason, 'Unreliable collection day');
  assert.equal(event.affectedRecordIds.length, 8);
  assert.equal(event.before.observations, 240);
  assert.equal(event.after.observations, 232);
  assert.deepEqual(event.before.excludedDates, []);
  assert.deepEqual(event.after.excludedDates, ['2026-10-09']);
  deriveReviewDataset(baseline, session);
  assert.equal(JSON.stringify(baseline), original);
  assert.deepEqual(initial.history, []);
});

test('invalid source can be acknowledged without enabling metrics or entry/date actions', () => {
  const invalid = unavailableDataset('invalid', 'Invalid source.');
  const initial = initialSession(invalid);
  const issueId = invalid.issues[0]!.id;
  const session = applyReviewAction(invalid, initial, { type: 'acknowledge', issueId, reason: '', at });
  assert.equal(session.error, null);
  assert.equal(session.history[0]!.after.totals, null);
  assert.equal(deriveReviewDataset(invalid, session).issues[0]!.reviewState, 'acknowledged');
  assert.ok(applyReviewAction(invalid, initial, { type: 'exclude-date', issueId, date: '2026-10-09', reason: 'Exclude', at }).error);
});

test('multiple undone fixes on one entry retain a hold until every fix is reapplied', () => {
  const extra = { ...label, id: 'extra-label-fix', recordIds: [...sign.recordIds], correction: {
    ...label.correction!, id: 'extra-label-correction', recordId: sign.correction!.recordId,
    before: 'original-label', after: 'search',
  } };
  const data = { ...baseline, issues: [...baseline.issues, extra] };
  let session = initialSession(data);
  for (const issueId of [sign.id, extra.id]) session = applyReviewAction(data, session, { type: 'undo', issueId, reason: '', at });
  session = applyReviewAction(data, session, { type: 'reapply', issueId: sign.id, reason: '', at });
  const record = deriveReviewDataset(data, session).records.find((entry) => entry.id === sign.correction!.recordId)!;
  assert.equal(record.review?.undoHold, true);
  assert.equal(record.eligibility.requests, false);
  session = applyReviewAction(data, session, { type: 'reapply', issueId: extra.id, reason: '', at });
  assert.equal(deriveReviewDataset(data, session).records.find((entry) => entry.id === record.id)?.eligibility.requests, true);
});

test('review transitions make no network requests and do not recalibrate source references', (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Review action attempted a network request'); });
  const references = JSON.stringify(baseline.priceReferences);
  let session = act(initialSession(baseline), 'undo', sign.id);
  session = act(session, 'reapply', sign.id);
  session = act(session, 'acknowledge', sign.id);
  session = act(session, 'exclude-entry', sign.id, { recordId: sign.correction!.recordId });
  session = act(session, 'restore-entry', sign.id, { recordId: sign.correction!.recordId });
  session = act(session, 'exclude-date', sign.id, { date: '2026-10-09' });
  session = act(session, 'restore-date', sign.id, { date: '2026-10-09' });
  assert.equal(JSON.stringify(baseline.priceReferences), references);
  assert.equal(metrics(session).coverage.observations, 240);
});
