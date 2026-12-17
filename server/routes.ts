import { calculateMetrics } from '../src/domain/metrics.ts';
import { SERVICES, type Dataset, type MetricFilters } from '../src/domain/types.ts';
import { loadDataset } from './data.ts';

export interface ApiResponse {
  status: number;
  body: unknown;
}

type Route = (url: URL) => ApiResponse | Promise<ApiResponse>;

function parseFilters(params: URLSearchParams): MetricFilters | null {
  if ([...params.keys()].some((key) => !['service', 'days'].includes(key) || params.getAll(key).length !== 1)) return null;
  const service = params.get('service');
  const days = params.get('days') ?? 'all';
  if (service !== null && !SERVICES.some((entry) => entry.service === service)) return null;
  if (days !== 'all' && days !== 'weekdays' && days !== 'weekends') return null;
  return { ...(service === null ? {} : { service }), days };
}

export function createRoutes(loadData: () => Promise<Dataset> = loadDataset) {
  // Cache one baseline per server instance; requests and filters cannot recalibrate it.
  let baseline: Promise<Dataset> | undefined;
  const getBaseline = () => baseline ??= loadData();
  return new Map<string, Route>([
    ['/api/health', () => ({ status: 200, body: { status: 'ok' } })],
    ['/api/data', async () => {
      const data = await getBaseline();
      return { status: data.status === 'ready' ? 200 : 503, body: data };
    }],
    ['/api/metrics', async (url) => {
      const filters = parseFilters(url.searchParams);
      if (!filters) return { status: 400, body: { error: 'Expected optional service and days=all|weekdays|weekends, each at most once.' } };
      const data = await getBaseline();
      return data.status === 'ready'
        ? { status: 200, body: calculateMetrics(data, filters) }
        : { status: 503, body: { error: 'Metrics unavailable for this source.', issues: data.issues } };
    }],
  ]);
}
