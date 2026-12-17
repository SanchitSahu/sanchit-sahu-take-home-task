import { sparklineSegments } from './view-model.ts';

export function Sparkline({ values, label, kind }: { values: (number | null)[]; label: string; kind: 'errors' | 'latency' }) {
  const segments = sparklineSegments(values);
  if (segments.length === 0) return <span className="muted small">Trend unavailable</span>;
  return (
    <svg className={`sparkline ${kind}`} viewBox="0 0 120 30" role="img" aria-label={label}>
      <title>{label}</title>
      {segments.map((points, index) => points.includes(' ')
        ? <polyline key={index} points={points} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
        : <circle key={index} cx={points.split(',')[0]} cy={points.split(',')[1]} r="2" fill="currentColor" />)}
    </svg>
  );
}
