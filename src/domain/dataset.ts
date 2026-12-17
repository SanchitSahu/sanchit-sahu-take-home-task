import { parseCalendarDay } from './calendar.ts';
import { calibratePrice, comparePrice } from './pricing.ts';
import {
  EXPECTED_DATES, RULE_VERSION, SERVICES,
  type DataIssue, type Dataset, type PriceReference, type UsageRecord, type UsageValues,
} from './types.ts';

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function identifier(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function knownService(service: string | null) {
  return SERVICES.some((entry) => entry.service === service);
}

function recordKey(values: UsageValues): string {
  return JSON.stringify([values.date, values.service, values.region]);
}

// Compare source values independently of object key order, including unexpected fields.
function fingerprint(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(fingerprint).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort()
    .map((key) => `${JSON.stringify(key)}:${fingerprint(value[key])}`).join(',')}}`;
  return `${typeof value}:${JSON.stringify(String(value))}`;
}

function groupsByKey(records: UsageRecord[]) {
  const groups = new Map<string, UsageRecord[]>();
  for (const record of records) {
    if (!record.calendar || !record.effective.service || !record.effective.region || record.duplicateOf) continue;
    const key = recordKey(record.effective);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }
  return groups;
}

export function unavailableDataset(sourceRevision: string, description: string, detectedAt = new Date().toISOString()): Dataset {
  return {
    sourceRevision, ruleVersion: RULE_VERSION, referenceVersion: `${sourceRevision}:${RULE_VERSION}`,
    detectedAt, status: 'invalid', records: [], priceReferences: [],
    issues: [{
      id: `${sourceRevision}:${RULE_VERSION}:invalid-source`, rule: 'invalid-source', ruleVersion: RULE_VERSION,
      category: 'validation', severity: 'error', description, recordIds: [], affectedFields: [],
      calendar: null, originalService: null, effectiveService: null, region: null, detectedAt,
      reviewState: 'unresolved', correction: null, evidence: {}, metricImpact: 'Metrics are unavailable for this source.',
    }],
  };
}

export function buildDataset(text: string, sourceRevision: string, detectedAt = new Date().toISOString()): Dataset {
  let source: unknown;
  try { source = JSON.parse(text); }
  catch { return unavailableDataset(sourceRevision, 'Source is not valid JSON.', detectedAt); }
  if (!Array.isArray(source)) return unavailableDataset(sourceRevision, 'Source must be an array of daily service records.', detectedAt);

  const dataset: Dataset = {
    sourceRevision, ruleVersion: RULE_VERSION, referenceVersion: `${sourceRevision}:${RULE_VERSION}`,
    detectedAt, status: 'ready', records: [], issues: [], priceReferences: [],
  };
  const recordLookup = new Map<string, UsageRecord>();
  type IssueOptions = Partial<Omit<DataIssue, 'id' | 'rule' | 'ruleVersion' | 'description' | 'affectedFields' | 'detectedAt'>> & { key?: string };
  function report(rule: string, record: UsageRecord | null, fields: string[], description: string, options: IssueOptions = {}) {
    const { key, ...details } = options;
    const original = isObject(record?.original) ? record.original : {};
    const issue: DataIssue = {
      id: `${dataset.referenceVersion}:${rule}:${key ?? record?.sourceIndex ?? 'source'}:${fields.join('.')}`,
      rule, ruleVersion: RULE_VERSION, category: 'validation', severity: 'warning', description,
      recordIds: record ? [record.id] : [], affectedFields: fields, calendar: record?.calendar ?? null,
      originalService: identifier(original.service), effectiveService: record?.effective.service ?? null,
      region: record?.effective.region ?? null, detectedAt, reviewState: 'unresolved', correction: null,
      evidence: {}, metricImpact: 'Affected fields are omitted from dependent metrics.', ...details,
    };
    dataset.issues.push(issue);
    for (const id of issue.recordIds) recordLookup.get(id)?.issueIds.push(issue.id);
    return issue;
  }

  for (const [sourceIndex, original] of source.entries()) {
    const record: UsageRecord = {
      id: `${sourceRevision}:${sourceIndex}`, sourceIndex, original,
      effective: { date: null, service: null, region: null, requests: null, errors: null, p95_ms: null, cost_usd: null },
      calendar: null, duplicateOf: null, identityResolved: false,
      eligibility: { requests: false, errorRate: false, latency: false, cost: false }, issueIds: [],
    };
    dataset.records.push(record);
    recordLookup.set(record.id, record);
    if (!isObject(original)) {
      report('invalid-record', record, [], 'Record must be an object.', { severity: 'error' });
      continue;
    }
    record.calendar = parseCalendarDay(original.date);
    record.effective.date = record.calendar?.date ?? null;
    if (!record.calendar) report('invalid-date', record, ['date'], 'Date must be a real calendar date in YYYY-MM-DD form.', { severity: 'error' });
    for (const field of ['service', 'region'] as const) {
      record.effective[field] = identifier(original[field]);
      if (!record.effective[field]) report(`invalid-${field}`, record, [field], `${field} must be a nonempty string.`, { severity: 'error' });
    }
    for (const field of ['requests', 'errors'] as const) {
      const value = finiteNumber(original[field]);
      if (value !== null && Number.isSafeInteger(value) && value >= 0) record.effective[field] = value;
      else report(`invalid-${field}`, record, [field], `${field} must be a nonnegative safe integer.`, { severity: 'error' });
    }
    const { requests, errors } = record.effective;
    if (requests !== null && errors !== null && errors > requests) {
      record.effective.errors = null;
      report('errors-exceed-requests', record, ['requests', 'errors'], 'Errors exceed requests; this observation cannot contribute to error rate.', { severity: 'error' });
    }
    const latency = finiteNumber(original.p95_ms);
    if (original.p95_ms === null || original.p95_ms === undefined) {
      report('missing-latency', record, ['p95_ms'], 'Daily p95 latency is unavailable; other valid measurements remain usable.');
    } else if (latency === null || latency <= 0) {
      report('invalid-latency', record, ['p95_ms'], 'Present daily p95 latency must be a finite positive number.', { severity: 'error' });
    } else record.effective.p95_ms = latency;
    record.effective.cost_usd = finiteNumber(original.cost_usd);
    if (record.effective.cost_usd === null) report('invalid-cost', record, ['cost_usd'], 'Cost must be a finite number.', { severity: 'error' });
    record.identityResolved = Boolean(record.calendar && knownService(record.effective.service) && record.effective.region);
  }

  const seen = new Map<string, UsageRecord>();
  for (const record of dataset.records) {
    const signature = fingerprint(record.original);
    const retained = seen.get(signature);
    if (retained) {
      record.duplicateOf = retained.id;
      report('exact-duplicate', record, ['contribution'], 'Identical source record appears more than once; the first copy contributes.', {
        category: 'duplicate', recordIds: [retained.id, record.id], reviewState: 'awaiting-acknowledgement',
        correction: {
          id: `${record.id}:suppress-duplicate`, recordId: record.id, field: 'contribution', before: true, after: false,
          state: 'applied', reason: 'Suppress this exact duplicate without changing either source record.',
        }, evidence: { retainedRecordId: retained.id, suppressedValues: record.effective },
        metricImpact: 'Suppresses the duplicate contribution to requests, errors, spend, and latency observations.',
      });
    } else seen.set(signature, record);
  }

  // Conflicting known identities cannot be pricing references or inference evidence.
  for (const group of groupsByKey(dataset.records).values()) {
    if (group.length > 1) for (const record of group) record.identityResolved = false;
  }
  dataset.priceReferences = SERVICES.map(({ service, region }) =>
    calibratePrice(dataset.records, service, region, dataset.referenceVersion))
    .filter((reference): reference is PriceReference => reference !== null);
  const referenceFor = (record: UsageRecord) => dataset.priceReferences.find((reference) =>
    reference.service === record.effective.service && reference.region === record.effective.region);

  const occupied = new Set(groupsByKey(dataset.records).keys());
  const candidates = new Map<string, PriceReference[]>();
  function compareMeasurements(record: UsageRecord, reference: PriceReference) {
    const controls = reference.recordIds.map((id) => recordLookup.get(id)!);
    const measure = (row: UsageRecord) => ({
      requests: row.effective.requests,
      errorRate: row.effective.errors !== null && row.effective.requests !== null && row.effective.requests > 0
        ? row.effective.errors / row.effective.requests : null,
      latency: row.effective.p95_ms,
    });
    const observed = measure(record);
    const measurements = (Object.keys(observed) as (keyof typeof observed)[]).map((field) => {
      const value = observed[field];
      const values = controls.map((row) => measure(row)[field]).filter((item): item is number => item !== null);
      const minimum = values.length > 0 ? Math.min(...values) : null;
      const maximum = values.length > 0 ? Math.max(...values) : null;
      return {
        field, actual: value, minimum, maximum,
        withinRange: value === null ? null : minimum !== null && maximum !== null && value >= minimum && value <= maximum,
      };
    });
    return {
      measurements,
      agrees: (observed.errorRate !== null || observed.latency !== null)
        && measurements.every((measurement) => measurement.actual === null || measurement.withinRange),
    };
  }

  for (const record of dataset.records) {
    const values = record.effective;
    if (!record.calendar || !values.service || knownService(values.service) || !values.region || record.duplicateOf) continue;
    candidates.set(record.id, dataset.priceReferences.filter((reference) => {
      const target = recordKey({ ...values, service: reference.service });
      return reference.region === values.region && !occupied.has(target)
        && values.requests !== null && values.requests > 0 && values.cost_usd !== null && values.cost_usd > 0
        && comparePrice(values.requests, values.cost_usd, reference).withinTolerance
        && compareMeasurements(record, reference).agrees;
    }));
  }
  for (const record of dataset.records) {
    const matches = candidates.get(record.id);
    if (!matches) continue;
    const candidate = matches.length === 1 ? matches[0] : undefined;
    const competingClaim = candidate && dataset.records.some((other) => other.id !== record.id
      && other.effective.date === record.effective.date && other.effective.region === record.effective.region
      && candidates.get(other.id)?.some((match) => match.id === candidate.id));
    const before = record.effective.service;
    if (candidate && !competingClaim) {
      record.effective.service = candidate.service;
      record.identityResolved = true;
    }
    report('service-identity', record, ['service'], record.identityResolved
      ? 'Inferred service mislabel: price, traffic, error rate, and available latency agree with the unique missing service.'
      : 'Service identity is unresolved; available evidence does not establish a unique replacement.', {
      category: 'identity', severity: record.identityResolved ? 'warning' : 'error',
      reviewState: record.identityResolved ? 'awaiting-acknowledgement' : 'unresolved',
      correction: record.identityResolved ? {
        id: `${record.id}:service-label`, recordId: record.id, field: 'service', before,
        after: record.effective.service, state: 'applied', reason: 'Unique missing service matches unit price and supporting measurements.',
      } : null,
      evidence: { candidates: matches.map((reference) => reference.service), competingClaim: Boolean(competingClaim),
        requests: record.effective.requests, errors: record.effective.errors, p95_ms: record.effective.p95_ms,
        supportingMeasurements: candidate ? compareMeasurements(record, candidate) : null,
        missingObservation: candidate ? { date: record.effective.date, service: candidate.service, region: candidate.region } : null,
        pricing: candidate && record.effective.requests !== null && record.effective.cost_usd !== null
          ? comparePrice(record.effective.requests, record.effective.cost_usd, candidate) : null },
      metricImpact: record.identityResolved
        ? 'Attributes this observation to the inferred service; values are unchanged and no extra contribution is created.'
        : 'Unresolved service identity excludes this entry from all metrics.',
    });
  }

  for (const group of groupsByKey(dataset.records).values()) {
    if (group.length <= 1) continue;
    for (const record of group) record.identityResolved = false;
    report('conflicting-key', group[0]!, ['date', 'service', 'region'], 'Nonidentical observations have the same date/service/region key.', {
      category: 'identity', severity: 'error', recordIds: group.map((record) => record.id),
      metricImpact: 'All conflicting contributions are excluded until their identities are resolved.',
    });
  }

  for (const record of dataset.records) {
    if (record.duplicateOf) continue;
    const values = record.effective;
    const reference = referenceFor(record);
    const canPrice = record.identityResolved && reference && values.requests !== null && values.requests > 0;
    let costUsable = false;
    if (values.cost_usd !== null && values.cost_usd < 0) {
      const before = values.cost_usd;
      const comparison = canPrice ? comparePrice(values.requests!, Math.abs(before), reference) : null;
      const corrected = comparison?.withinTolerance === true;
      if (corrected) values.cost_usd = Math.abs(before);
      report('negative-cost', record, ['cost_usd'], corrected
        ? 'Inferred sign error: the positive magnitude matches this service\'s reference price band.'
        : 'Negative cost cannot be established as a sign error from the available price and identity evidence.', {
        category: 'pricing', severity: corrected ? 'warning' : 'error',
        reviewState: corrected ? 'awaiting-acknowledgement' : 'unresolved',
        correction: corrected ? { id: `${record.id}:cost-sign`, recordId: record.id, field: 'cost_usd',
          before, after: values.cost_usd, state: 'applied', reason: 'Magnitude fits the confirmed service price band; inferred sign error.' } : null,
        evidence: { comparison, costDelta: corrected ? values.cost_usd - before : null, limitation: 'Legitimate billing credits would require a different policy.' },
        metricImpact: corrected ? `Included spend increases by ${(values.cost_usd - before).toFixed(2)} USD relative to the original value.`
          : 'This cost is excluded; independently valid traffic and latency remain usable.',
      });
    }
    if (values.cost_usd !== null && values.cost_usd >= 0 && canPrice) {
      const comparison = comparePrice(values.requests!, values.cost_usd, reference);
      costUsable = comparison.withinTolerance;
      if (!costUsable) report('unit-price-anomaly', record, ['cost_usd'], 'Cost falls outside the service\'s provisional price band; no exact replacement can be inferred.', {
        category: 'pricing', evidence: { ...comparison, actualCost: values.cost_usd, requests: values.requests, baseUsdPer1000: reference.usdPer1000 },
        metricImpact: 'This suspect cost is omitted from spend; independently valid traffic and latency remain usable.',
      });
    }
    if (record.identityResolved && !reference) report('missing-price-reference', record, ['cost_usd'], 'No price reference exists for this service and region.', {
      category: 'pricing', metricImpact: 'Cost cannot be validated and is omitted from spend; other valid metrics remain usable.',
    });
    if (record.identityResolved && values.requests === 0) report('zero-requests', record, ['requests', 'cost_usd'], 'Unit price is undefined for zero requests; no unit-price correction is applied.', {
      category: 'pricing', metricImpact: 'Zero traffic is retained; spend is unavailable because the pricing check cannot be performed.',
    });
    if (record.identityResolved && reference && values.requests === null && values.cost_usd !== null) {
      report('pricing-unavailable', record, ['requests', 'cost_usd'], 'Invalid requests prevent validation of this cost against its unit-price reference.', { category: 'pricing' });
    }
    const usable = record.identityResolved && record.calendar !== null;
    record.eligibility = {
      requests: usable && values.requests !== null,
      errorRate: usable && values.requests !== null && values.errors !== null,
      latency: usable && values.p95_ms !== null,
      cost: usable && costUsable,
    };
  }

  let previous: UsageRecord | undefined;
  for (const record of dataset.records) {
    if (!record.calendar) continue;
    if (previous?.calendar && record.calendar.date < previous.calendar.date) {
      report('unordered-input', record, ['date'], 'Source dates move backward; the derived view is sorted by calendar date without changing observations.', {
        category: 'ordering', severity: 'info', reviewState: 'informational',
        evidence: { previousRecordId: previous.id, previousDate: previous.calendar.date, sourceIndex: record.sourceIndex },
        metricImpact: 'Changes display order only; measurement values and totals are unchanged.',
      });
    }
    previous = record;
  }

  const covered = new Set(dataset.records.filter((record) => record.identityResolved && !record.duplicateOf).map((record) => recordKey(record.effective)));
  for (const date of EXPECTED_DATES) {
    for (const { service, region } of SERVICES) {
      const key = JSON.stringify([date, service, region]);
      if (!covered.has(key)) report('missing-coverage', null, ['date', 'service', 'region'], 'Expected service/day observation is unavailable or has unresolved identity.', {
        key, category: 'coverage', calendar: parseCalendarDay(date), effectiveService: service, region,
        evidence: { date, service, region }, metricImpact: 'This gap reduces coverage; missing usage is not treated as zero.',
      });
    }
  }
  dataset.records.sort((a, b) => (a.effective.date ?? '\uffff').localeCompare(b.effective.date ?? '\uffff')
    || (a.effective.service ?? '').localeCompare(b.effective.service ?? '') || a.sourceIndex - b.sourceIndex);
  for (const issue of dataset.issues) {
    const affected = recordLookup.get(issue.recordIds[0] ?? '');
    if (affected) issue.effectiveService = affected.effective.service;
  }
  return dataset;
}
