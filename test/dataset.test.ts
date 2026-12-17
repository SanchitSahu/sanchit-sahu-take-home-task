import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { buildDataset } from '../src/domain/dataset.ts';
import { parseCalendarDay } from '../src/domain/calendar.ts';
import { calculateMetrics } from '../src/domain/metrics.ts';
import { comparePrice } from '../src/domain/pricing.ts';

const sourceUrl = new URL('../data/service-usage.json', import.meta.url);
const sourceText = await readFile(sourceUrl, 'utf8');
const revision = createHash('sha256').update(sourceText).digest('hex');
const detectedAt = '2026-12-17T12:00:00.000Z';
const baseline = buildDataset(sourceText, revision, detectedAt);
const fixture = () => JSON.parse(sourceText) as Record<string, unknown>[];
const build = (rows: unknown) => buildDataset(JSON.stringify(rows), 'fixture', detectedAt);

test('source-derived baseline preserves all originals and stable identities', async () => {
  const originals = fixture();
  assert.equal(baseline.status, 'ready');
  assert.equal(baseline.records.length, 241);
  for (const record of baseline.records) {
    assert.deepEqual(record.original, originals[record.sourceIndex]);
    assert.equal(record.id, `${revision}:${record.sourceIndex}`);
    assert.notStrictEqual(record.original, record.effective);
  }
  const repeat = buildDataset(sourceText, revision, detectedAt);
  assert.deepEqual(repeat, baseline);
  assert.equal(createHash('sha256').update(await readFile(sourceUrl)).digest('hex'), revision);
});

test('calibration excludes corrected entries and duplicate copies and matches documented medians', () => {
  const expected = [
    ['auth-api', 30, 0.229857], ['payments-api', 30, 0.993685], ['search', 29, 0.496615],
    ['notifications', 30, 0.087953], ['reports', 30, 4.564937], ['media-resize', 30, 1.378966],
    ['web-gateway', 29, 0.242024], ['ledger', 30, 0.879038],
  ] as const;
  assert.equal(baseline.priceReferences.reduce((sum, reference) => sum + reference.sampleCount, 0), 238);
  for (const [service, count, median] of expected) {
    const reference = baseline.priceReferences.find((entry) => entry.service === service)!;
    assert.equal(reference.sampleCount, count);
    assert.ok(Math.abs(reference.usdPer1000 - median) < 0.00000051, service);
    assert.equal(reference.tolerance, 0.10);
    assert.equal(reference.recordIds.length, count);
    for (const id of reference.recordIds) {
      const record = baseline.records.find((entry) => entry.id === id)!;
      assert.equal(record.duplicateOf, null);
      assert.equal(baseline.issues.some((issue) => issue.correction?.recordId === id), false);
    }
  }
});

test('both inferred corrections retain original evidence and suppression prevents double counting', () => {
  const sign = baseline.issues.find((issue) => issue.rule === 'negative-cost')!;
  assert.equal(sign.correction?.before, -130.28);
  assert.equal(sign.correction?.after, 130.28);
  assert.equal(sign.evidence.costDelta, 260.56);
  assert.equal(sign.calendar?.dayName, 'Friday');
  assert.equal(sign.reviewState, 'awaiting-acknowledgement');

  const label = baseline.issues.find((issue) => issue.rule === 'service-identity')!;
  assert.equal(label.originalService, 'Payments-API');
  assert.equal(label.effectiveService, 'web-gateway');
  assert.equal(label.correction?.after, 'web-gateway');
  assert.equal(label.calendar?.dayName, 'Monday');
  assert.deepEqual(label.evidence.candidates, ['web-gateway']);
  const supporting = label.evidence.supportingMeasurements as { measurements: { field: string; actual: number; minimum: number; maximum: number }[] };
  assert.deepEqual(supporting.measurements.find((entry) => entry.field === 'requests'), {
    field: 'requests', actual: 588035, minimum: 335464, maximum: 677548, withinRange: true,
  });
  assert.equal(baseline.issues.filter((issue) => issue.rule === 'exact-duplicate').length, 1);
  assert.equal(baseline.issues.length, 6);
});

test('metrics match independently calculated totals and disclose partial latency coverage', () => {
  const metrics = calculateMetrics(baseline);
  assert.equal(metrics.totals.requests, 44_817_354);
  assert.equal(metrics.totals.errors, 168_255);
  assert.equal(metrics.totals.errorRate, 168_255 / 44_817_354);
  assert.ok(Math.abs(metrics.totals.cost_usd! - 16_990.56) < 0.0000001);
  assert.deepEqual(metrics.coverage, {
    expectedObservations: 240, observations: 240, expectedDates: 30, datesWithData: 30,
    includedCalendarDates: 30, excludedDates: 0, excludedEntries: 0, heldRecords: 0,
    sourceGaps: 0, suppressedDuplicates: 1, unresolvedRecords: 0,
    requestsObservations: 240, errorRateObservations: 240, costObservations: 240, latencyObservations: 238,
  });
  assert.equal(metrics.daily.filter((row) => row.p95_ms === null).length, 2);
  assert.equal('p95_ms' in metrics.totals, false, 'daily p95 values must not become a combined p95');
});

test('weekday/weekend and service filters partition contributions without recalibrating prices', () => {
  const references = JSON.stringify(baseline.priceReferences);
  const weekdays = calculateMetrics(baseline, { days: 'weekdays' });
  const weekends = calculateMetrics(baseline, { days: 'weekends' });
  assert.equal(weekdays.coverage.expectedObservations, 176);
  assert.equal(weekends.coverage.expectedObservations, 64);
  assert.equal(weekdays.totals.requests! + weekends.totals.requests!, 44_817_354);
  assert.ok(weekends.daily.every((row) => row.isWeekend && row.weekday >= 6));
  assert.ok(weekdays.daily.every((row) => !row.isWeekend && row.weekday <= 5));
  const search = calculateMetrics(baseline, { service: 'search' });
  assert.equal(search.daily.length, 30);
  assert.equal(search.daily[0]?.date, '2026-10-01');
  assert.equal(search.daily.at(-1)?.date, '2026-10-30');
  assert.equal(search.daily.find((row) => row.date === '2026-10-20')?.p95_ms, 225);
  assert.equal(search.daily.at(-1)?.p95_ms, 1389);
  assert.ok(search.daily.at(-1)!.errorRate! > search.daily[0]!.errorRate!);
  assert.equal(JSON.stringify(baseline.priceReferences), references);
});

test('calendar parsing rejects impossible or ambiguous dates and uses calendar weekdays', () => {
  for (const value of ['2026-02-30', '2026-13-01', '2026-10-1', '10/01/2026', '0000-01-01', '', null]) {
    assert.equal(parseCalendarDay(value), null);
  }
  assert.equal(parseCalendarDay('2024-02-29')?.dayName, 'Thursday');
  assert.deepEqual(parseCalendarDay('2026-10-25'), { date: '2026-10-25', weekday: 7, dayName: 'Sunday', isWeekend: true });
  assert.ok(baseline.records.every((record, index, rows) => index === 0
    || rows[index - 1]!.calendar!.date <= record.calendar!.date));
});

test('weekday derivation is independent of machine timezone', () => {
  const results = ['Pacific/Honolulu', 'Pacific/Kiritimati'].map((TZ) => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e',
      "import {parseCalendarDay} from './src/domain/calendar.ts'; console.log(JSON.stringify(parseCalendarDay('2026-10-25')));"],
    { cwd: new URL('..', import.meta.url), env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout) as unknown;
  });
  assert.deepEqual(results[0], results[1]);
});

test('price tolerance includes half-cent boundaries and rejects values immediately outside', () => {
  const reference = { ...baseline.priceReferences[0]!, usdPer1000: 1 };
  assert.equal(comparePrice(100_000, 89.995, reference).withinTolerance, true);
  assert.equal(comparePrice(100_000, 110.005, reference).withinTolerance, true);
  assert.equal(comparePrice(100_000, 89.9949, reference).withinTolerance, false);
  assert.equal(comparePrice(100_000, 110.0051, reference).withinTolerance, false);
  assert.equal(comparePrice(0, 0, reference).withinTolerance, false);
});

test('negative amounts outside the price band stay unresolved rather than becoming positive', () => {
  const rows = fixture();
  rows.find((row) => row.service === 'search' && row.date === '2026-10-09')!.cost_usd = -999;
  const data = build(rows);
  const issue = data.issues.find((entry) => entry.rule === 'negative-cost')!;
  const record = data.records.find((entry) => entry.id === issue.recordIds[0])!;
  assert.equal(issue.correction, null);
  assert.equal(record.effective.cost_usd, -999);
  assert.equal(record.eligibility.cost, false);
  assert.equal(record.eligibility.requests, true);
  assert.equal(calculateMetrics(data).coverage.costObservations, 239);
});

test('positive price anomalies are reported without inventing a replacement', () => {
  const rows = fixture();
  rows.find((row) => row.service === 'search' && row.date === '2026-10-10')!.cost_usd = 999;
  const data = build(rows);
  const issue = data.issues.find((entry) => entry.rule === 'unit-price-anomaly')!;
  const record = data.records.find((entry) => entry.id === issue.recordIds[0])!;
  assert.equal(issue.correction, null);
  assert.equal(record.effective.cost_usd, 999);
  assert.equal(record.eligibility.cost, false);
  assert.equal(record.eligibility.errorRate, true);
  assert.equal(data.priceReferences.some((reference) => reference.recordIds.includes(record.id)), false);
});

test('ambiguous service evidence and competing claims never cause automatic relabeling', () => {
  const row = { date: '2026-10-01', region: 'ap-south-1', requests: 100, errors: 1, p95_ms: 10, cost_usd: 1 };
  const ambiguous = build([{ ...row, service: 'auth-api' }, { ...row, service: 'web-gateway' },
    { ...row, date: '2026-10-02', service: 'unknown' }]);
  const issue = ambiguous.issues.find((entry) => entry.rule === 'service-identity')!;
  assert.deepEqual(issue.evidence.candidates, ['auth-api', 'web-gateway']);
  assert.equal(issue.correction, null);

  const rows = fixture();
  const other = rows.find((entry) => entry.date === '2026-10-19' && entry.service === 'auth-api')!;
  Object.assign(other, rows.find((entry) => entry.service === 'Payments-API'), { service: 'unknown' });
  const competing = build(rows).issues.filter((entry) => entry.rule === 'service-identity');
  assert.equal(competing.length, 2);
  assert.ok(competing.every((entry) => entry.correction === null && entry.evidence.competingClaim === true));
});

test('case variants are not blindly merged into an existing service', () => {
  const rows = fixture();
  const suspect = rows.find((row) => row.service === 'Payments-API')!;
  Object.assign(suspect, rows.find((row) => row.service === 'payments-api' && row.date === '2026-10-19'), { service: 'Payments-API' });
  const data = build(rows);
  const issue = data.issues.find((entry) => entry.rule === 'service-identity')!;
  assert.equal(issue.correction, null);
  assert.equal(data.records.find((row) => row.id === issue.recordIds[0])?.effective.service, 'Payments-API');
  assert.equal(calculateMetrics(data).coverage.unresolvedRecords, 1);
});

test('nonidentical key conflicts are excluded and removed from calibration', () => {
  const rows = fixture();
  const original = rows.find((row) => row.service === 'payments-api' && row.date === '2026-10-12')!;
  rows.push({ ...original, errors: 281 });
  const data = build(rows);
  const issue = data.issues.find((entry) => entry.rule === 'conflicting-key')!;
  assert.equal(issue.recordIds.length, 2);
  for (const id of issue.recordIds) assert.equal(data.records.find((row) => row.id === id)?.identityResolved, false);
  assert.equal(data.priceReferences.find((entry) => entry.service === 'payments-api')?.sampleCount, 29);
  assert.equal(calculateMetrics(data).coverage.sourceGaps, 1);
});

test('exact duplicate detection ignores object key order and compares unexpected fields', () => {
  const rows = fixture();
  rows.push(Object.fromEntries(Object.entries(rows[0]!).reverse()));
  assert.equal(calculateMetrics(build(rows)).coverage.suppressedDuplicates, 2);
  rows[rows.length - 1]!.extra = 'different';
  const data = build(rows);
  assert.equal(calculateMetrics(data).coverage.suppressedDuplicates, 1);
  assert.ok(data.issues.some((issue) => issue.rule === 'conflicting-key'));
});

test('invalid error counts do not dilute error rate with an unmatched denominator', () => {
  const rows = fixture();
  rows[0]!.errors = 999_999;
  const data = build(rows);
  const metrics = calculateMetrics(data);
  assert.equal(metrics.totals.requests, 44_817_354);
  assert.equal(metrics.totals.errorRate, (168_255 - 263) / (44_817_354 - 179_502));
  assert.equal(metrics.coverage.errorRateObservations, 239);
  assert.equal(metrics.coverage.costObservations, 240);
});

test('invalid field types, missing fields, invalid identities, and zero requests are reported', () => {
  const rows = fixture();
  Object.assign(rows[0]!, { requests: '179502', errors: -1, p95_ms: 0, cost_usd: '39.13' });
  Object.assign(rows[1]!, { date: '2026-02-30', region: '' });
  delete rows[2]!.p95_ms;
  Object.assign(rows[3]!, { requests: 0, errors: 0, cost_usd: 0 });
  const data = build(rows);
  const rules = new Set(data.issues.map((issue) => issue.rule));
  for (const rule of ['invalid-requests', 'invalid-errors', 'invalid-latency', 'invalid-cost', 'invalid-date', 'invalid-region', 'missing-latency', 'zero-requests']) {
    assert.ok(rules.has(rule), rule);
  }
  const zero = data.records.find((record) => record.sourceIndex === 3)!;
  assert.equal(zero.eligibility.cost, false);
  assert.equal(zero.eligibility.requests, true);
  assert.equal(calculateMetrics(data).daily.find((record) => record.recordId === zero.id)?.errorRate, null);
  const malformed = build([null, 2, []]);
  assert.equal(malformed.issues.filter((issue) => issue.rule === 'invalid-record').length, 3);
});

test('unknown regions do not borrow another region price reference', () => {
  const rows = fixture();
  rows[0]!.region = 'unknown-region';
  const data = build(rows);
  const record = data.records.find((entry) => entry.sourceIndex === 0)!;
  assert.equal(record.eligibility.cost, false);
  assert.equal(record.eligibility.requests, true);
  assert.ok(data.issues.some((issue) => issue.rule === 'missing-price-reference' && issue.recordIds.includes(record.id)));
});

test('empty and invalid sources never produce fabricated zero metrics', () => {
  for (const text of ['not json', '{}', 'null']) {
    const data = buildDataset(text, 'invalid', detectedAt);
    assert.equal(data.status, 'invalid');
    assert.equal(data.issues[0]?.rule, 'invalid-source');
    assert.throws(() => calculateMetrics(data), /Metrics unavailable/);
  }
  const empty = build([]);
  const metrics = calculateMetrics(empty);
  assert.deepEqual(metrics.totals, { requests: null, errors: null, errorRate: null, cost_usd: null });
  assert.equal(metrics.coverage.sourceGaps, 240);
  assert.deepEqual(metrics.daily, []);
});
