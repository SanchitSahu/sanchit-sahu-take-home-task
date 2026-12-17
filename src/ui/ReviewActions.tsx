import { useState } from 'react';
import type { DataIssue } from '../domain/types.ts';
import { calculateMetrics } from '../domain/metrics.ts';
import { parseCalendarDay } from '../domain/calendar.ts';
import { actionLabels, actionUnavailable, applyReviewAction, deriveReviewDataset, issueDates,
  type ReviewAction, type ReviewCommand, type ReviewController } from '../review/session.ts';
import { count, money, rate } from './format.ts';

type Totals = ReturnType<typeof calculateMetrics>['totals'];

export function MetricEffect({ before, after, beforeCount, afterCount, title }: {
  before: Totals | null; after: Totals | null; beforeCount: number | null; afterCount: number | null; title: string;
}) {
  return <div className="metric-effect"><h4>{title}</h4>{before && after ? <dl>
    <div><dt>Requests</dt><dd>{count(before.requests)} → {count(after.requests)}</dd></div>
    <div><dt>Error rate</dt><dd>{rate(before.errorRate)} → {rate(after.errorRate)}</dd></div>
    <div><dt>Spend</dt><dd>{money(before.cost_usd)} → {money(after.cost_usd)}</dd></div>
    <div><dt>Observations</dt><dd>{count(beforeCount)} → {count(afterCount)}</dd></div>
  </dl> : <p className="small muted">Metrics remain unavailable for this source.</p>}</div>;
}

export function ReviewActions({ issue, controller }: { issue: DataIssue; controller: ReviewController }) {
  const { baseline, session, filters, dispatch } = controller;
  const [action, setAction] = useState<ReviewAction | ''>('');
  const [recordId, setRecordId] = useState(issue.correction?.recordId ?? issue.recordIds[0] ?? '');
  const dates = issueDates(baseline, issue);
  const [date, setDate] = useState(issue.calendar?.date ?? dates[0] ?? '');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const entries = baseline.records.filter((record) => issue.recordIds.includes(record.id));
  function targetFor(type: ReviewAction) {
    let targetRecord = recordId;
    let targetDate = date;
    if (type.endsWith('-entry') && actionUnavailable(baseline, session, { type, issueId: issue.id, recordId, date })) {
      targetRecord = entries.find((record) => !actionUnavailable(baseline, session, { type, issueId: issue.id, recordId: record.id, date }))?.id ?? recordId;
    }
    if (type.endsWith('-date') && actionUnavailable(baseline, session, { type, issueId: issue.id, recordId, date })) {
      targetDate = dates.find((value) => !actionUnavailable(baseline, session, { type, issueId: issue.id, recordId, date: value })) ?? date;
    }
    return { recordId: targetRecord, date: targetDate };
  }
  const excluding = action === 'exclude-date' || action === 'exclude-entry';
  const command: ReviewCommand | null = action ? {
    type: action, issueId: issue.id, reason, at: new Date().toISOString(),
    ...(action.endsWith('-entry') ? { recordId } : {}), ...(action.endsWith('-date') ? { date } : {}),
  } : null;
  const unavailable = command ? actionUnavailable(baseline, session, command) : null;
  const preview = command && !unavailable ? applyReviewAction(baseline, session, {
    ...command, reason: excluding && !reason.trim() ? 'Preview only' : reason,
  }) : null;
  const event = preview?.error ? null : preview?.history.at(-1);
  const before = baseline.status === 'ready' ? calculateMetrics(deriveReviewDataset(baseline, session), filters) : null;
  const after = preview && !preview.error && baseline.status === 'ready'
    ? calculateMetrics(deriveReviewDataset(baseline, preview), filters) : null;
  const dateEntries = baseline.records.filter((record) => record.calendar?.date === date);

  return <div className="review-actions">
    <h4>Review this finding</h4><p className="small muted">Decisions affect this page session only. Reloading restores the initial source-derived view.</p>
    <form onSubmit={(submit) => {
      submit.preventDefault();
      if (!command || unavailable || (excluding && !reason.trim()) || (action === 'exclude-date' && !confirmed)) return;
      dispatch({ ...command, at: new Date().toISOString() });
      setAction(''); setReason(''); setConfirmed(false);
    }}>
      <div className="action-fields"><label>Action<select value={action} onChange={(change) => {
        const value = change.target.value as ReviewAction | '';
        if (value) { const target = targetFor(value); setRecordId(target.recordId); setDate(target.date); }
        setAction(value); setConfirmed(false);
      }}>
        <option value="">Choose an action</option>
        {(Object.keys(actionLabels) as ReviewAction[]).map((type) => {
          const blocked = actionUnavailable(baseline, session, { type, issueId: issue.id, ...targetFor(type) });
          const label = type === 'acknowledge' ? (issue.correction ? 'Acknowledge fix' : 'Acknowledge issue') : actionLabels[type];
          return <option key={type} value={type} disabled={blocked !== null}>{label}{blocked ? ` — ${blocked}` : ''}</option>;
        })}
      </select></label>
      {action.endsWith('-entry') && <label>Specific source entry<select value={recordId} onChange={(change) => setRecordId(change.target.value)}>
        {entries.map((record) => <option key={record.id} value={record.id}>Entry {record.sourceIndex + 1} · {record.effective.service ?? 'Unassigned'} · {record.calendar?.date ?? 'Undated'}</option>)}
      </select></label>}
      {action.endsWith('-date') && <label>Entire observation date<select value={date} onChange={(change) => { setDate(change.target.value); setConfirmed(false); }}>{dates.map((value) => <option key={value} value={value}>{parseCalendarDay(value)?.dayName}, {value} · all services and regions</option>)}</select></label>}
      </div>
      {command && <>
        {unavailable && <p className="action-warning" role="status">{unavailable}</p>}
        <label className="reason-field">Reason {excluding ? '(required)' : '(optional)'}<textarea value={reason} onChange={(change) => setReason(change.target.value)} maxLength={500} required={excluding} rows={2} placeholder={excluding ? 'Explain why this observation should be excluded.' : 'Add a note for this session’s history.'} /></label>
        {action === 'acknowledge' && <p className="small muted">Acknowledgement records awareness. It does not change eligibility, clear exclusions, or validate missing measurements.</p>}
        {action === 'undo' && <p className="action-warning">The original value will be displayed, and the affected entry will be held out of every metric until its fix is reapplied.</p>}
        {action.endsWith('-date') && <p className="action-warning">This date applies across all services and regions, including those hidden by the current filters. {dateEntries.length} source entries are on this date.</p>}
        {action.startsWith('restore-') && <p className="small muted">Restoration removes only this explicit exclusion. Other entry exclusions, date exclusions, missing fields, and undo holds remain in effect.</p>}
        {event && <div className="action-preview"><p className="eyebrow">Before → after</p><MetricEffect title="All services, all days" before={event.before.totals} after={event.after.totals} beforeCount={event.before.observations} afterCount={event.after.observations} />
          {(filters.service || (filters.days && filters.days !== 'all')) && before && after && <MetricEffect title="Current filter selection" before={before.totals} after={after.totals} beforeCount={before.coverage.observations} afterCount={after.coverage.observations} />}
        </div>}
        {action === 'exclude-date' && <label className="confirm-scope"><input type="checkbox" required checked={confirmed} onChange={(change) => setConfirmed(change.target.checked)} />Exclude {parseCalendarDay(date)?.dayName}, {date} across all services and regions.</label>}
        <button type="submit" className="primary-button" disabled={Boolean(unavailable) || (excluding && !reason.trim()) || (action === 'exclude-date' && !confirmed)}>Apply to this session</button>
        <button type="button" className="secondary-button" onClick={() => { setAction(''); setReason(''); setConfirmed(false); }}>Cancel</button>
      </>}
    </form>
  </div>;
}
