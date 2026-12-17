import { parseCalendarDay } from './calendar.ts';
import { EXPECTED_DATES, SERVICES, type Dataset, type MetricFilters, type UsageRecord } from './types.ts';

export function matchesFilters(record: UsageRecord, filters: MetricFilters) {
  return (!filters.service || (record.review?.scopeService ?? record.effective.service) === filters.service)
    && (filters.days === undefined || filters.days === 'all'
      || (record.calendar !== null && record.calendar.isWeekend === (filters.days === 'weekends')));
}

function total(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0);
}

export function calculateMetrics(dataset: Dataset, filters: MetricFilters = {}) {
  if (dataset.status !== 'ready') throw new Error('Metrics unavailable for an invalid source.');
  const selected = dataset.records.filter((record) => matchesFilters(record, filters));
  const requests = selected.filter((record) => record.eligibility.requests);
  const errors = selected.filter((record) => record.eligibility.errorRate);
  const costs = selected.filter((record) => record.eligibility.cost);
  const latencies = selected.filter((record) => record.eligibility.latency);
  const rateRequests = total(errors.map((record) => record.effective.requests!));
  const errorCount = total(errors.map((record) => record.effective.errors!));
  const expectedDates = EXPECTED_DATES.filter((date) => filters.days === undefined || filters.days === 'all'
    || parseCalendarDay(date)!.isWeekend === (filters.days === 'weekends'));
  const services = SERVICES.filter((entry) => !filters.service || entry.service === filters.service);
  const daily = selected.filter((record) => record.calendar && !record.duplicateOf && record.identityResolved
    && !record.review?.entryExcluded && !record.review?.dateExcluded && !record.review?.undoHold)
    .map((record) => ({
      recordId: record.id, ...record.calendar!, service: record.effective.service!, region: record.effective.region!,
      requests: record.eligibility.requests ? record.effective.requests : null,
      errors: record.eligibility.errorRate ? record.effective.errors : null,
      errorRate: record.eligibility.errorRate && record.effective.requests! > 0
        ? record.effective.errors! / record.effective.requests! : null,
      p95_ms: record.eligibility.latency ? record.effective.p95_ms : null,
      cost_usd: record.eligibility.cost ? record.effective.cost_usd : null,
    }));
  const sourceGaps = dataset.issues.filter((issue) => issue.rule === 'missing-coverage'
    && (!filters.service || issue.effectiveService === filters.service)
    && expectedDates.includes(issue.calendar!.date)).length;
  return {
    sourceRevision: dataset.sourceRevision,
    referenceVersion: dataset.referenceVersion,
    filters: { service: filters.service ?? null, days: filters.days ?? 'all' },
    totals: {
      requests: total(requests.map((record) => record.effective.requests!)),
      errors: errorCount,
      errorRate: rateRequests !== null && rateRequests > 0 && errorCount !== null ? errorCount / rateRequests : null,
      cost_usd: total(costs.map((record) => record.effective.cost_usd!)),
    },
    coverage: {
      expectedObservations: expectedDates.length * services.length,
      observations: daily.length,
      expectedDates: expectedDates.length,
      includedCalendarDates: expectedDates.filter((date) => !dataset.review?.excludedDates.includes(date)).length,
      excludedDates: expectedDates.filter((date) => dataset.review?.excludedDates.includes(date)).length,
      excludedEntries: selected.filter((record) => record.review?.entryExcluded).length,
      heldRecords: selected.filter((record) => record.review?.undoHold).length,
      datesWithData: new Set(daily.map((row) => row.date)).size,
      sourceGaps,
      suppressedDuplicates: selected.filter((record) => record.duplicateOf).length,
      unresolvedRecords: selected.filter((record) => !record.duplicateOf && (!record.identityResolved || record.review?.undoHold)).length,
      requestsObservations: requests.length,
      errorRateObservations: errors.length,
      costObservations: costs.length,
      latencyObservations: latencies.length,
    },
    daily,
  };
}
