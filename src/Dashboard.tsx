import { SERVICES, type Dataset, type MetricFilters } from './domain/types.ts';
import { dashboardModel, trendValues } from './ui/view-model.ts';
import { count, latency, money, rate, shortDate } from './ui/format.ts';
import { Issues } from './ui/Issues.tsx';
import { Sparkline } from './ui/Sparkline.tsx';
import type { ReviewController } from './review/session.ts';
import { ReviewPanel } from './ui/ReviewPanel.tsx';

export interface DashboardProps {
  dataset: Dataset;
  filters: MetricFilters;
  onFiltersChange: (filters: MetricFilters) => void;
  review?: ReviewController;
}

export function Dashboard({ dataset, filters, onFiltersChange, review }: DashboardProps) {
  const { metrics, services, issues } = dashboardModel(dataset, filters);
  const { coverage, totals } = metrics;
  const recordLookup = new Map(dataset.records.map((record) => [record.id, record]));
  const adjusted = issues.filter((issue) => issue.correction?.state === 'applied').length;

  return <>
    <div className="page-heading" id="overview"><div><p className="eyebrow">Your morning overview</p><h1>Service usage</h1><p className="muted">Traffic, reliability, and spend. With the data behind every number.</p></div><div className="period"><span>Observation period</span><strong>01–30 October 2026</strong></div></div>
    {review && <ReviewPanel controller={review} />}
    <div className="filter-bar">
      <label>Service<select value={filters.service ?? 'all'} onChange={(event) => onFiltersChange(event.target.value === 'all' ? { days: filters.days ?? 'all' } : { ...filters, service: event.target.value })}>
        <option value="all">All services</option>{SERVICES.map(({ service }) => <option key={service} value={service}>{service}</option>)}
      </select></label>
      <fieldset className="day-filter"><legend>Days</legend><div className="segments">{([['all', 'All days'], ['weekdays', 'Weekdays'], ['weekends', 'Weekends']] as const).map(([value, label]) => <button type="button" key={value} aria-pressed={(filters.days ?? 'all') === value} onClick={() => onFiltersChange({ ...filters, days: value })}>{label}</button>)}</div></fieldset>
      <p className="filter-context">{services.length} {services.length === 1 ? 'service' : 'services'}<span aria-hidden="true"> · </span>{coverage.expectedDates} calendar dates</p>
    </div>

    <section className="metric-grid" aria-label="Summary metrics">
      <article className="metric-card"><p className="metric-label">Total requests<span aria-hidden="true">↗</span></p><p className="metric-value">{count(totals.requests)}</p><p className="metric-description">{count(coverage.requestsObservations)} valid observations</p></article>
      <article className="metric-card"><p className="metric-label">Error rate<span aria-hidden="true">∿</span></p><p className="metric-value">{rate(totals.errorRate)}</p><p className="metric-description">{count(totals.errors)} errors · weighted by requests</p></article>
      <article className="metric-card spend-card"><p className="metric-label">Total spend<span aria-hidden="true">$</span></p><p className="metric-value">{money(totals.cost_usd)}</p><p className="metric-description">USD · {count(coverage.costObservations)} priced observations</p></article>
    </section>

    <div className="coverage-panel" aria-label="Data coverage">
      <div className="coverage-heading"><span className="coverage-icon" aria-hidden="true">◌</span><div><strong>{count(coverage.observations)} / {count(coverage.expectedObservations)} observations</strong><span className="small muted">{coverage.datesWithData} / {coverage.expectedDates} dates represented</span></div></div>
      <div className="coverage-stat"><strong>{coverage.latencyObservations} / {coverage.observations}</strong><span>p95 available</span></div>
      <div className="coverage-stat"><strong>{coverage.suppressedDuplicates}</strong><span>duplicate suppressed</span></div>
      <div className="coverage-stat"><strong>{coverage.sourceGaps}</strong><span>source gaps</span></div>
      <div className="coverage-stat"><strong>{coverage.unresolvedRecords}</strong><span>unresolved entries</span></div>
      <a className="quality-link" href="#data-quality">{issues.length} findings <span aria-hidden="true">↗</span></a>
    </div>
    {review && (coverage.excludedDates > 0 || coverage.excludedEntries > 0 || coverage.heldRecords > 0) && <p className="small section-note">{coverage.excludedDates} dates excluded · {coverage.excludedEntries} explicit entry exclusions · {coverage.heldRecords} undo holds · {coverage.includedCalendarDates} calendar dates included. Counts can overlap; source gaps are reported separately.</p>}

    <section id="daily-usage" className="section">
      <div className="section-heading"><div><p className="eyebrow">Daily service usage</p><h2>See the shape of the month.</h2><p className="muted">Expand a service for dated measurements. Each trend uses its own scale; gaps stay missing.</p></div><span className="section-count">{services.length} {services.length === 1 ? 'service' : 'services'}</span></div>
      <div className="service-list">
        <div className="service-columns" aria-hidden="true"><span>Service / region</span><span>Requests</span><span>Period error rate / daily trend</span><span>Latest daily p95 / trend</span><span>Spend (USD)</span></div>
        {services.map(({ service, region, metrics: serviceMetrics }) => {
          const latest = serviceMetrics.daily.at(-1);
          return <details className="service" key={service} open={filters.service === service}>
            <summary>
              <span className="service-name"><span className="service-mark" aria-hidden="true">{service.slice(0, 1).toUpperCase()}</span><span><strong>{service}</strong><span className="small muted">{region}</span></span></span>
              <span className="summary-number"><span className="mobile-label">Requests</span>{count(serviceMetrics.totals.requests)}</span>
              <span className="trend-cell"><span className="mobile-label">Period error rate</span><strong>{rate(serviceMetrics.totals.errorRate)}</strong><Sparkline values={trendValues(serviceMetrics.daily, filters, 'errorRate')} label={`${service} daily error rate in chronological order, from ${rate(serviceMetrics.daily[0]?.errorRate ?? null)} to ${rate(latest?.errorRate ?? null)}`} kind="errors" /></span>
              <span className="trend-cell"><span className="mobile-label">Latest daily p95</span><strong>{latency(latest?.p95_ms ?? null)}</strong><Sparkline values={trendValues(serviceMetrics.daily, filters, 'p95_ms')} label={`${service} daily p95 latency in chronological order, from ${latency(serviceMetrics.daily[0]?.p95_ms ?? null)} to ${latency(latest?.p95_ms ?? null)}`} kind="latency" /></span>
              <span className="summary-number spend-number"><span className="mobile-label">Spend (USD)</span>{money(serviceMetrics.totals.cost_usd)}<span className="chevron" aria-hidden="true">⌄</span></span>
            </summary>
            <div className="service-body">
              <p className="small muted">{serviceMetrics.coverage.observations} / {serviceMetrics.coverage.expectedObservations} observations · Latest included date: {latest?.date ?? 'Unavailable'}. Error rates are daily; p95 values are not combined across dates.</p>
              {serviceMetrics.daily.length === 0 ? <p className="empty-state">No valid daily measurements are available for this selection. See data quality for missing or unresolved entries.</p> : <div className="table-scroll" tabIndex={0} role="region" aria-label={`Daily measurements for ${service}`}>
                <table className="daily-table"><caption className="sr-only">Daily measurements for {service} in {region}, ordered by date</caption><thead><tr><th scope="col">Date / weekday</th><th scope="col">Requests</th><th scope="col">Errors</th><th scope="col">Error rate</th><th scope="col">Daily p95</th><th scope="col">Cost (USD)</th><th scope="col">Data status</th></tr></thead>
                  <tbody>{serviceMetrics.daily.map((row) => {
                    const record = recordLookup.get(row.recordId)!;
                    const related = dataset.issues.filter((issue) => record.issueIds.includes(issue.id));
                    const corrected = related.some((issue) => issue.correction?.recordId === row.recordId && issue.correction.state === 'applied');
                    const status = corrected ? 'Adjusted' : row.p95_ms === null ? 'p95 unavailable' : related.length ? 'Reported' : 'Valid';
                    return <tr key={row.recordId} className={row.isWeekend ? 'weekend-row' : ''}>
                      <th scope="row"><time dateTime={row.date}>{shortDate(row.date)}</time><span className="small muted">{row.dayName}{row.isWeekend ? ' · Weekend' : ''}</span></th>
                      <td>{count(row.requests)}</td><td>{count(row.errors)}</td><td>{rate(row.errorRate)}</td><td>{latency(row.p95_ms)}</td><td>{money(row.cost_usd)}</td>
                      <td><span className={`row-status ${status === 'Valid' ? 'valid' : 'reported'}`} title={related.map((issue) => issue.description).join(' ')}>{status}</span></td>
                    </tr>;
                  })}</tbody></table>
              </div>}
            </div>
          </details>;
        })}
      </div>
      <p className="small muted section-note">Error-rate trends are amber; latency trends are green. Expand a row for exact daily values. High error rates or latency remain visible as observations.</p>
    </section>

    <div className="quality-context"><span className="quality-symbol" aria-hidden="true">≋</span><p><strong>{adjusted} applied {adjusted === 1 ? 'adjustment' : 'adjustments'} in this selection.</strong> Their original values, reasoning, and metric effects are available below.</p><a href="#data-quality">Inspect findings <span aria-hidden="true">↓</span></a></div>
    <Issues issues={issues} dataset={dataset} {...(review ? { review } : {})} />

    <details className="pricing-reference"><summary><strong>Pricing reference</strong><span className="small muted">Dataset-derived medians · ±10% tolerance</span><span className="chevron" aria-hidden="true">⌄</span></summary>
      <p className="small muted">Built from {count(dataset.priceReferences.reduce((sum, reference) => sum + reference.sampleCount, 0))} eligible original observations. References stay fixed when filters change. Comparisons allow half a cent for billing rounding.</p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Pricing reference values"><table><thead><tr><th scope="col">Service</th><th scope="col">Region</th><th scope="col">Base USD / 1,000 requests</th><th scope="col">Reference observations</th></tr></thead><tbody>{dataset.priceReferences.map((reference) => <tr key={reference.id}><th scope="row">{reference.service}</th><td>{reference.region}</td><td>${reference.usdPer1000.toFixed(6)}</td><td>{reference.sampleCount}</td></tr>)}</tbody></table></div>
      <p className="small muted">These are provisional consistency checks inferred from this dataset. They are not a contracted price list.</p>
    </details>
    <footer className="page-footer"><span>Original source preserved. {review ? 'Decisions reset on reload.' : 'Read-only review.'}</span><details><summary>Source details</summary><dl><dt>Source revision</dt><dd>{dataset.sourceRevision}</dd><dt>Rules</dt><dd>{dataset.ruleVersion}</dd><dt>Reference version</dt><dd>{dataset.referenceVersion}</dd></dl></details></footer>
  </>;
}
