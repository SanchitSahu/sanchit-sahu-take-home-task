import { calculateMetrics } from '../domain/metrics.ts';
import { SERVICES, type DataIssue, type Dataset, type MetricFilters } from '../domain/types.ts';

export function issuesForFilters(issues: DataIssue[], filters: MetricFilters) {
  return issues.filter((issue) => {
    // Source-level and unassigned findings remain visible even when metrics are filtered.
    const serviceMatches = !filters.service || !SERVICES.some((entry) => entry.service === issue.effectiveService)
      || issue.effectiveService === filters.service;
    const dayMatches = !issue.calendar || !filters.days || filters.days === 'all'
      || issue.calendar.isWeekend === (filters.days === 'weekends');
    return serviceMatches && dayMatches;
  }).sort((a, b) => (b.calendar?.date ?? '9999').localeCompare(a.calendar?.date ?? '9999') || a.id.localeCompare(b.id));
}

export function dashboardModel(dataset: Dataset, filters: MetricFilters) {
  const metrics = calculateMetrics(dataset, filters);
  return {
    metrics,
    issues: issuesForFilters(dataset.issues, filters),
    services: SERVICES.filter((entry) => !filters.service || entry.service === filters.service).map((entry) => ({
      ...entry, metrics: calculateMetrics(dataset, { ...filters, service: entry.service }),
    })),
  };
}

export function sparklineSegments(values: (number | null)[], width = 120, height = 30): string[] {
  const present = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (present.length === 0) return [];
  const minimum = Math.min(...present);
  const range = Math.max(...present) - minimum;
  const segments: string[] = [];
  let points: string[] = [];
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      if (points.length > 0) segments.push(points.join(' '));
      points = [];
      return;
    }
    const x = values.length === 1 ? width / 2 : 3 + index / (values.length - 1) * (width - 6);
    const y = range === 0 ? height / 2 : height - 3 - (value - minimum) / range * (height - 6);
    points.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  });
  if (points.length > 0) segments.push(points.join(' '));
  return segments;
}
