import { useState } from 'react';
import type { DataIssue, Dataset, UsageRecord } from '../domain/types.ts';
import { count, displayValue, humanize } from './format.ts';
import type { ReviewController } from '../review/session.ts';
import { ReviewActions } from './ReviewActions.tsx';

export const reviewLabels = {
  'awaiting-acknowledgement': 'Awaiting review', unresolved: 'Unresolved', informational: 'Information',
  acknowledged: 'Acknowledged',
};

const titles: Record<string, string> = {
  'negative-cost': 'Cost sign corrected', 'service-identity': 'Service identity checked',
  'exact-duplicate': 'Duplicate contribution suppressed', 'missing-latency': 'Daily latency unavailable',
  'unordered-input': 'Source dates reordered', 'missing-coverage': 'Expected observation missing',
  'unit-price-anomaly': 'Cost outside the reference band', 'invalid-source': 'Source data unavailable',
};

function Evidence({ value, field = '', depth = 0 }: { value: unknown; field?: string; depth?: number }) {
  if (value === null || typeof value !== 'object') {
    const pricingKeys = ['expectedCost', 'lowerCost', 'upperCost', 'actualCost', 'costDelta'];
    let rendered = displayValue(value, field);
    if (typeof value === 'number' && pricingKeys.includes(field)) rendered = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(value);
    if (typeof value === 'number' && field === 'deviationPercent') rendered = `${value.toFixed(2)}%`;
    if (typeof value === 'number' && /[Uu]sd[Pp]er1000/.test(field)) rendered = `$${value.toFixed(6)} / 1,000 requests`;
    return <span className="evidence-value">{rendered}</span>;
  }
  if (depth > 3) return <pre className="raw-values">{JSON.stringify(value, null, 2)}</pre>;
  if (Array.isArray(value)) return <ul className="evidence-list">{value.map((item, index) => <li key={index}><Evidence value={item} field={field} depth={depth + 1} /></li>)}</ul>;
  const entries = Object.entries(value);
  const measurement = 'field' in value && typeof value.field === 'string' ? value.field : '';
  return <dl className="evidence-grid">{entries.map(([key, item]) => (
    <div key={key}><dt>{humanize(key)}</dt><dd><Evidence value={item}
      field={measurement && ['actual', 'minimum', 'maximum'].includes(key) ? measurement : key} depth={depth + 1} /></dd></div>
  ))}</dl>;
}

const fields = [
  ['date', 'Date'], ['service', 'Service'], ['region', 'Region'], ['requests', 'Requests'],
  ['errors', 'Errors'], ['p95_ms', 'Daily p95'], ['cost_usd', 'Cost'],
] as const;

function RecordComparison({ record }: { record: UsageRecord }) {
  const original = record.original !== null && typeof record.original === 'object' && !Array.isArray(record.original)
    ? record.original as Record<string, unknown> : {};
  function metricUse(field: string) {
    if (record.review?.undoHold) return 'Held after undo';
    if (record.review?.entryExcluded || record.review?.dateExcluded) return 'Excluded';
    if (record.duplicateOf) return 'Suppressed';
    if (!record.identityResolved) return 'Excluded';
    const eligible = field === 'requests' ? record.eligibility.requests
      : field === 'errors' ? record.eligibility.errorRate : field === 'p95_ms' ? record.eligibility.latency
        : field === 'cost_usd' ? record.eligibility.cost : null;
    return eligible === null ? 'Scope' : eligible ? 'Included' : 'Unavailable';
  }
  return <div className="record-comparison">
    <h4>Source entry {record.sourceIndex + 1}{record.duplicateOf ? ' · duplicate suppressed' : ''}</h4>
    <div className="table-scroll" tabIndex={0} role="region" aria-label={`Original and displayed values for source entry ${record.sourceIndex + 1}`}>
      <table className="comparison-table"><thead><tr><th scope="col">Field</th><th scope="col">Original</th><th scope="col">Displayed</th><th scope="col">Metric use</th></tr></thead>
        <tbody>{fields.map(([field, label]) => <tr key={field}>
          <th scope="row">{label}</th><td>{displayValue(original[field], field)}</td>
          <td className={original[field] !== record.effective[field] ? 'changed-value' : ''}>{displayValue(record.effective[field], field)}</td>
          <td className="muted">{metricUse(field)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <details className="source-record"><summary>Original source record</summary><pre className="raw-values">{JSON.stringify(record.original, null, 2)}</pre></details>
  </div>;
}

function IssueDetail({ issue, dataset, review }: { issue: DataIssue; dataset: Dataset; review?: ReviewController }) {
  const records = dataset.records.filter((record) => issue.recordIds.includes(record.id));
  const detected = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(issue.detectedAt));
  return <div className="issue-detail">
    <p>{issue.description}</p>
    <dl className="issue-meta">
      <div><dt>Observation date</dt><dd>{issue.calendar ? `${issue.calendar.dayName}, ${issue.calendar.date}` : 'Date unavailable'}</dd></div>
      <div><dt>Service / region</dt><dd>{issue.effectiveService ?? 'Source-wide'}{issue.region ? ` / ${issue.region}` : ''}</dd></div>
      <div><dt>Detected</dt><dd>{detected} UTC</dd></div>
      <div><dt>Review status</dt><dd>{reviewLabels[issue.reviewState]}</dd></div>
    </dl>
    {issue.correction && <div className="correction-box">
      <p className="eyebrow">{issue.correction.state === 'undone' ? 'Fix undone · original value restored' : 'Applied to the displayed data'}</p>
      <p className="correction-values"><span>{displayValue(issue.correction.state === 'undone' ? issue.correction.after : issue.correction.before, issue.correction.field)}</span><span aria-label="changed to">→</span><strong>{displayValue(issue.correction.state === 'undone' ? issue.correction.before : issue.correction.after, issue.correction.field)}</strong></p>
      <p>{issue.correction.reason}</p>
    </div>}
    <div className="impact-box"><h4>Detection / correction impact</h4><p>{issue.metricImpact}</p>
      {records.some((record) => record.review?.entryExcluded || record.review?.dateExcluded || record.review?.undoHold) && <p className="action-warning">One or more affected entries are currently excluded or held. Their current metric use is shown in the comparisons below.</p>}
    </div>
    {Object.keys(issue.evidence).length > 0 && <details className="evidence-details"><summary>Detection evidence and pricing comparison</summary><Evidence value={issue.evidence} /></details>}
    {records.map((record) => <RecordComparison key={record.id} record={record} />)}
    {review && <ReviewActions issue={issue} controller={review} />}
    {review?.session.history.some((event) => event.command.issueId === issue.id) && <p className="small section-note"><a href="#session-history">See this finding’s actions in session history</a></p>}
  </div>;
}

export function Issues({ issues, dataset, review: controller }: { issues: DataIssue[]; dataset: Dataset; review?: ReviewController }) {
  const [severity, setSeverity] = useState('all');
  const [review, setReview] = useState('all');
  const visible = issues.filter((issue) => (severity === 'all' || severity === issue.severity) && (review === 'all' || review === issue.reviewState));
  return <section id="data-quality" className="section">
    <div className="section-heading"><div><p className="eyebrow">Data quality</p><h2>Know what changed.</h2><p className="muted">Inspect the findings, applied adjustments, and their effect on your numbers.</p></div><span className="section-count">{count(issues.length)} findings</span></div>
    <div className="issue-toolbar">
      <label>Severity<select value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="all">All severities</option><option value="error">Error</option><option value="warning">Warning</option><option value="info">Information</option></select></label>
      <label>Review status<select value={review} onChange={(event) => setReview(event.target.value)}><option value="all">All statuses</option>{Object.entries(reviewLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <p className="small muted">{visible.length} of {issues.length} matching findings · newest observation first</p>
    </div>
    <div className="issue-list">
      {visible.length === 0 && <p className="empty-state">No findings match these filters.</p>}
      {visible.map((issue) => <details className="issue" key={issue.id}>
        <summary><span className={`severity-dot ${issue.severity}`} aria-hidden="true" /><span className="issue-title"><strong>{titles[issue.rule] ?? humanize(issue.rule)}{issue.correction?.state === 'undone' ? ' · fix undone' : ''}</strong><span className="small muted">{issue.calendar ? `${issue.calendar.dayName}, ${issue.calendar.date}` : 'Date unavailable'} · {issue.effectiveService ?? 'Source-wide'}</span></span>
          <span className={`badge ${issue.severity}`}>{issue.severity === 'info' ? 'Information' : humanize(issue.severity)}</span><span className="review-label">{reviewLabels[issue.reviewState]}</span><span className="chevron" aria-hidden="true">⌄</span></summary>
        <IssueDetail issue={issue} dataset={dataset} {...(controller ? { review: controller } : {})} />
      </details>)}
    </div>
    <p className="small muted section-note">{controller ? 'Review decisions and history apply to this page session and reset on reload.' : 'Read-only review.'} Applied adjustments affect displayed metrics; original source records are preserved.</p>
  </section>;
}
