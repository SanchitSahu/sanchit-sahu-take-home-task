import { calculateMetrics } from '../domain/metrics.ts';
import type { DataIssue, Dataset, MetricFilters } from '../domain/types.ts';

export type ReviewAction = 'acknowledge' | 'undo' | 'reapply' | 'exclude-entry' | 'restore-entry' | 'exclude-date' | 'restore-date';
export const actionLabels: Record<ReviewAction, string> = {
  acknowledge: 'Acknowledge', undo: 'Undo fix', reapply: 'Reapply fix',
  'exclude-entry': 'Exclude entry', 'restore-entry': 'Restore entry',
  'exclude-date': 'Exclude entire date', 'restore-date': 'Restore date',
};

export interface ReviewCommand {
  type: ReviewAction;
  issueId: string;
  recordId?: string;
  date?: string;
  reason: string;
  at: string;
}

interface DecisionSnapshot {
  undoneCorrectionIds: string[];
  acknowledgedIssueIds: string[];
  excludedEntryIds: string[];
  excludedDates: string[];
  totals: ReturnType<typeof calculateMetrics>['totals'] | null;
  observations: number | null;
}

export interface ReviewEvent {
  sequence: number;
  actor: 'local operator';
  command: ReviewCommand;
  affectedRecordIds: string[];
  before: DecisionSnapshot;
  after: DecisionSnapshot;
}

export interface ReviewSession {
  baselineKey: string;
  undoneCorrectionIds: string[];
  acknowledgedIssueIds: string[];
  excludedEntryIds: string[];
  excludedDates: string[];
  history: ReviewEvent[];
  error: string | null;
}

export interface ReviewController {
  baseline: Dataset;
  session: ReviewSession;
  filters: MetricFilters;
  dispatch: (command: ReviewCommand) => void;
}

export const baselineKey = (dataset: Dataset) => `${dataset.sourceRevision}:${dataset.ruleVersion}:${dataset.referenceVersion}`;

export function initialSession(dataset: Dataset): ReviewSession {
  return { baselineKey: baselineKey(dataset), undoneCorrectionIds: [], acknowledgedIssueIds: [],
    excludedEntryIds: [], excludedDates: [], history: [], error: null };
}

export function sessionForDataset(dataset: Dataset, current: ReviewSession | null): ReviewSession {
  return current?.baselineKey === baselineKey(dataset) ? current : initialSession(dataset);
}

export function issueDates(dataset: Dataset, issue: DataIssue) {
  return [...new Set([issue.calendar?.date, ...dataset.records
    .filter((record) => issue.recordIds.includes(record.id)).map((record) => record.calendar?.date)]
    .filter((date): date is string => date !== undefined))].sort();
}

export function deriveReviewDataset(baseline: Dataset, session: ReviewSession): Dataset {
  if (session.baselineKey !== baselineKey(baseline)) throw new Error('Review session belongs to a different source or rule version.');
  const corrections = baseline.issues.flatMap((issue) => issue.correction ? [issue.correction] : []);
  const held = new Set(corrections.filter((correction) => session.undoneCorrectionIds.includes(correction.id)).map((correction) => correction.recordId));
  return {
    ...baseline,
    review: { excludedDates: [...session.excludedDates], excludedEntryIds: [...session.excludedEntryIds], heldRecordIds: [...held] },
    records: baseline.records.map((record) => {
      const effective = { ...record.effective };
      let duplicateOf = record.duplicateOf;
      for (const correction of corrections) {
        if (correction.recordId !== record.id || !session.undoneCorrectionIds.includes(correction.id)) continue;
        if (correction.field === 'service' && typeof correction.before === 'string') effective.service = correction.before;
        if (correction.field === 'cost_usd' && typeof correction.before === 'number') effective.cost_usd = correction.before;
        if (correction.field === 'contribution') duplicateOf = null;
      }
      const review = {
        scopeService: record.effective.service,
        baselineContributor: !record.duplicateOf && record.identityResolved,
        entryExcluded: session.excludedEntryIds.includes(record.id),
        dateExcluded: record.calendar !== null && session.excludedDates.includes(record.calendar.date),
        undoHold: held.has(record.id),
      };
      const excluded = review.entryExcluded || review.dateExcluded || review.undoHold;
      return { ...record, effective, duplicateOf, review,
        eligibility: excluded ? { requests: false, errorRate: false, latency: false, cost: false } : { ...record.eligibility } };
    }),
    issues: baseline.issues.map((issue) => {
      const undone = issue.correction !== null && session.undoneCorrectionIds.includes(issue.correction.id);
      return {
        ...issue,
        correction: issue.correction ? { ...issue.correction, state: undone ? 'undone' as const : 'applied' as const } : null,
        reviewState: undone ? 'unresolved' as const : session.acknowledgedIssueIds.includes(issue.id) ? 'acknowledged' as const : issue.reviewState,
        metricImpact: undone ? 'Fix undone. The original displayed value is restored, and this entry is held out of every metric until the fix is reapplied. Other exclusions continue to apply.' : issue.metricImpact,
      };
    }),
  };
}

export function actionUnavailable(baseline: Dataset, session: ReviewSession, command: Pick<ReviewCommand, 'type' | 'issueId' | 'recordId' | 'date'>): string | null {
  if (session.baselineKey !== baselineKey(baseline)) return 'The source or rule version has changed. Reload the review.';
  const issue = baseline.issues.find((entry) => entry.id === command.issueId);
  if (!issue) return 'Finding is unavailable in this source.';
  if (!Object.hasOwn(actionLabels, command.type)) return 'Unsupported review action.';
  if (baseline.status !== 'ready' && command.type !== 'acknowledge') return 'Only acknowledgement is available while the source is invalid.';
  const correction = issue.correction;
  const undone = correction !== null && session.undoneCorrectionIds.includes(correction.id);
  if (command.type === 'acknowledge') {
    if (undone) return 'Reapply the fix before acknowledging it.';
    return session.acknowledgedIssueIds.includes(issue.id) ? 'Already acknowledged in this session.' : null;
  }
  if (command.type === 'undo' || command.type === 'reapply') {
    if (!correction) return 'This finding has no inferred fix.';
    if (!baseline.records.some((record) => record.id === correction.recordId)) return 'The corrected entry is unavailable.';
    return command.type === 'undo' ? (undone ? 'Fix is already undone.' : null) : (undone ? null : 'Fix is already applied.');
  }
  if (command.type === 'exclude-entry' || command.type === 'restore-entry') {
    if (!command.recordId || !issue.recordIds.includes(command.recordId)
      || !baseline.records.some((record) => record.id === command.recordId)) return 'Choose a specific source entry affected by this finding.';
    const excluded = session.excludedEntryIds.includes(command.recordId);
    return command.type === 'exclude-entry' ? (excluded ? 'Entry is already explicitly excluded.' : null)
      : (excluded ? null : 'Entry has no explicit exclusion to restore.');
  }
  if (!command.date || !issueDates(baseline, issue).includes(command.date)) return 'Choose an observation date affected by this finding.';
  const excluded = session.excludedDates.includes(command.date);
  return command.type === 'exclude-date' ? (excluded ? 'Date is already excluded across all services.' : null)
    : (excluded ? null : 'Date has no explicit exclusion to restore.');
}

function decisionSnapshot(baseline: Dataset, session: ReviewSession): DecisionSnapshot {
  const metrics = baseline.status === 'ready' ? calculateMetrics(deriveReviewDataset(baseline, session)) : null;
  return { undoneCorrectionIds: [...session.undoneCorrectionIds], acknowledgedIssueIds: [...session.acknowledgedIssueIds],
    excludedEntryIds: [...session.excludedEntryIds], excludedDates: [...session.excludedDates],
    totals: metrics?.totals ?? null, observations: metrics?.coverage.observations ?? null };
}

export function applyReviewAction(baseline: Dataset, current: ReviewSession, input: ReviewCommand): ReviewSession {
  const unavailable = actionUnavailable(baseline, current, input);
  if (unavailable) return { ...current, error: unavailable };
  if (typeof input.reason !== 'string') return { ...current, error: 'Action reason must be text.' };
  const reason = input.reason.trim();
  if (reason.length > 500) return { ...current, error: 'Action reason must be at most 500 characters.' };
  if (input.type.startsWith('exclude-') && reason.length === 0) return { ...current, error: 'Exclusions require a nonempty reason.' };
  if (typeof input.at !== 'string' || !Number.isFinite(Date.parse(input.at))) return { ...current, error: 'Action timestamp is invalid.' };
  const command = { ...input, reason: reason || actionLabels[input.type] };
  const issue = baseline.issues.find((entry) => entry.id === command.issueId)!;
  const next: ReviewSession = { ...current, error: null };
  const remove = (values: string[], value: string) => values.filter((entry) => entry !== value);
  switch (command.type) {
    case 'acknowledge': next.acknowledgedIssueIds = [...current.acknowledgedIssueIds, issue.id]; break;
    case 'undo':
      next.undoneCorrectionIds = [...current.undoneCorrectionIds, issue.correction!.id];
      next.acknowledgedIssueIds = remove(current.acknowledgedIssueIds, issue.id);
      break;
    case 'reapply':
      next.undoneCorrectionIds = remove(current.undoneCorrectionIds, issue.correction!.id);
      next.acknowledgedIssueIds = remove(current.acknowledgedIssueIds, issue.id);
      break;
    case 'exclude-entry': next.excludedEntryIds = [...current.excludedEntryIds, command.recordId!]; break;
    case 'restore-entry': next.excludedEntryIds = remove(current.excludedEntryIds, command.recordId!); break;
    case 'exclude-date': next.excludedDates = [...current.excludedDates, command.date!].sort(); break;
    case 'restore-date': next.excludedDates = remove(current.excludedDates, command.date!); break;
  }
  const affectedRecordIds = command.type.endsWith('-date')
    ? baseline.records.filter((record) => record.calendar?.date === command.date).map((record) => record.id)
    : command.type.endsWith('-entry') ? [command.recordId!] : issue.correction ? [issue.correction.recordId] : [...issue.recordIds];
  next.history = [...current.history, { sequence: current.history.length + 1, actor: 'local operator', command,
    affectedRecordIds, before: decisionSnapshot(baseline, current), after: decisionSnapshot(baseline, next) }];
  return next;
}
