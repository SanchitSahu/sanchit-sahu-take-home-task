import { parseCalendarDay } from '../domain/calendar.ts';
import type { Dataset } from '../domain/types.ts';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const integer = (value: unknown) => number(value) && Number.isSafeInteger(value) && Number(value) >= 0;
const nullableText = (value: unknown) => value === null || text(value);
const nullableNumber = (value: unknown) => value === null || number(value);
const strings = (value: unknown) => Array.isArray(value) && value.every(text);
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));

function correction(value: unknown) {
  return value === null || (object(value)
    && ['id', 'recordId', 'reason'].every((key) => text(value[key]))
    && ['cost_usd', 'service', 'contribution'].includes(String(value.field))
    && value.state === 'applied' && 'before' in value && 'after' in value);
}

function calendar(value: unknown) {
  if (value === null) return true;
  if (!object(value)) return false;
  const expected = parseCalendarDay(value.date);
  return expected !== null && value.weekday === expected.weekday && value.dayName === expected.dayName && value.isWeekend === expected.isWeekend;
}

export function isDataset(value: unknown): value is Dataset {
  if (!object(value) || !['ready', 'invalid'].includes(String(value.status))
    || !['sourceRevision', 'ruleVersion', 'referenceVersion', 'detectedAt'].every((key) => text(value[key]))
    || 'review' in value || !timestamp(value.detectedAt) || !Array.isArray(value.records) || !Array.isArray(value.issues) || !Array.isArray(value.priceReferences)) return false;

  const recordsValid = value.records.every((record: unknown) => {
    if (!object(record) || 'review' in record || !text(record.id) || !integer(record.sourceIndex) || !('original' in record)
      || !calendar(record.calendar) || !nullableText(record.duplicateOf) || typeof record.identityResolved !== 'boolean'
      || !strings(record.issueIds) || !object(record.effective) || !object(record.eligibility)) return false;
    const effective = record.effective;
    const eligibility = record.eligibility;
    return ['date', 'service', 'region'].every((key) => nullableText(effective[key]))
      && ['requests', 'errors', 'p95_ms', 'cost_usd'].every((key) => nullableNumber(effective[key]))
      && ['requests', 'errorRate', 'latency', 'cost'].every((key) => typeof eligibility[key] === 'boolean');
  });
  const issuesValid = value.issues.every((issue: unknown) => object(issue)
    && ['id', 'rule', 'ruleVersion', 'description', 'detectedAt', 'metricImpact'].every((key) => text(issue[key]))
    && ['validation', 'pricing', 'identity', 'duplicate', 'coverage', 'ordering'].includes(String(issue.category))
    && ['info', 'warning', 'error'].includes(String(issue.severity))
    && ['awaiting-acknowledgement', 'unresolved', 'informational'].includes(String(issue.reviewState))
    && ['originalService', 'effectiveService', 'region'].every((key) => nullableText(issue[key]))
    && timestamp(issue.detectedAt) && strings(issue.recordIds) && strings(issue.affectedFields)
    && calendar(issue.calendar) && object(issue.evidence) && correction(issue.correction));
  const referencesValid = value.priceReferences.every((reference: unknown) => object(reference)
    && ['id', 'service', 'region'].every((key) => text(reference[key]))
    && strings(reference.recordIds) && integer(reference.sampleCount)
    && ['usdPer1000', 'minimum', 'maximum', 'tolerance'].every((key) => number(reference[key])));
  return recordsValid && issuesValid && referencesValid;
}

export async function fetchDataset(signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<Dataset> {
  const response = await fetcher('/api/data', { signal });
  const body: unknown = await response.json();
  if (!isDataset(body)) throw new Error('The server returned an unexpected data response.');
  if (!response.ok && body.status !== 'invalid') throw new Error(`Data request failed (HTTP ${response.status}).`);
  return body;
}
