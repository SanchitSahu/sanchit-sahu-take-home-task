import { actionLabels, type ReviewController } from '../review/session.ts';
import { MetricEffect } from './ReviewActions.tsx';
import { parseCalendarDay } from '../domain/calendar.ts';

export function ReviewPanel({ controller }: { controller: ReviewController }) {
  const { baseline, session, dispatch } = controller;
  const heldIds = baseline.issues.flatMap((issue) => issue.correction && session.undoneCorrectionIds.includes(issue.correction.id) ? [issue.correction.recordId] : []);
  const records = baseline.records.filter((record) => session.excludedEntryIds.includes(record.id) || heldIds.includes(record.id));
  return <section className="review-panel" aria-label="Session decisions">
    <div className="session-notice"><strong>Local review · session only</strong><span>Reviewer: local operator. Reloading clears decisions and history, then reapplies the initial fixes.</span></div>
    {session.error && <p className="action-warning" role="alert">{session.error}</p>}
    {(session.excludedDates.length > 0 || records.length > 0) && <div className="active-decisions">
      <h3>Active exclusions and holds</h3><p className="small muted">These apply across filters. Entry and date exclusions can overlap; restoring one does not clear the others.</p>
      <ul>
        {session.excludedDates.map((date) => {
          const event = [...session.history].reverse().find((entry) => entry.command.type === 'exclude-date' && entry.command.date === date)!;
          return <li key={date}><div><strong>{parseCalendarDay(date)?.dayName}, {date} · all services and regions</strong><p>{event.command.reason}</p></div><button type="button" className="secondary-button" onClick={() => dispatch({ type: 'restore-date', issueId: event.command.issueId, date, reason: 'Restore this date; retain other exclusions and holds.', at: new Date().toISOString() })}>Restore date</button></li>;
        })}
        {records.map((record) => {
          const event = [...session.history].reverse().find((entry) => entry.command.type === 'exclude-entry' && entry.command.recordId === record.id);
          const held = heldIds.includes(record.id);
          return <li key={record.id}><div><strong>Entry {record.sourceIndex + 1} · {record.effective.service ?? 'Unassigned'} · {record.calendar?.date ?? 'Undated'}</strong><p>{session.excludedEntryIds.includes(record.id) ? `Entry excluded: ${event?.command.reason ?? ''}` : ''}{held ? ' Fix undone: unresolved hold remains until reapplication.' : ''}</p></div>
            {event && session.excludedEntryIds.includes(record.id) && <button type="button" className="secondary-button" onClick={() => dispatch({ type: 'restore-entry', issueId: event.command.issueId, recordId: record.id, reason: 'Restore this entry; retain other exclusions and holds.', at: new Date().toISOString() })}>Restore entry</button>}
            {held && <a href="#data-quality" className="small">Reapply in finding details</a>}
          </li>;
        })}
      </ul>
    </div>}
    {session.history.length > 0 && <details className="session-history" id="session-history"><summary>Session history · {session.history.length} {session.history.length === 1 ? 'action' : 'actions'}</summary>
      <p className="small muted">Newest action first. This history is held in this page’s memory and is lost on reload.</p>
      <ol>{[...session.history].reverse().map((event) => <li key={event.sequence}>
        <details><summary><strong>{actionLabels[event.command.type]}{event.command.date ? ` · ${event.command.date}` : ''}</strong><span>{event.actor} · {new Date(event.command.at).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC</span></summary>
          <p>{event.command.reason}</p><p className="small muted">Affected source entries: {event.affectedRecordIds.length ? event.affectedRecordIds.map((id) => (baseline.records.find((record) => record.id === id)?.sourceIndex ?? -1) + 1).join(', ') : 'Source-wide finding'}</p>
          <MetricEffect title="Global metric effect" before={event.before.totals} after={event.after.totals} beforeCount={event.before.observations} afterCount={event.after.observations} />
          <p className="small muted">Undone fixes: {event.before.undoneCorrectionIds.length} → {event.after.undoneCorrectionIds.length} · Acknowledged findings: {event.before.acknowledgedIssueIds.length} → {event.after.acknowledgedIssueIds.length} · Entry exclusions: {event.before.excludedEntryIds.length} → {event.after.excludedEntryIds.length} · Date exclusions: {event.before.excludedDates.length} → {event.after.excludedDates.length}</p>
        </details>
      </li>)}</ol>
    </details>}
  </section>;
}
