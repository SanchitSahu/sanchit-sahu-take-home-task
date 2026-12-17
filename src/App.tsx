import { useEffect, useState } from 'react';
import { Dashboard } from './Dashboard.tsx';
import type { Dataset, MetricFilters } from './domain/types.ts';
import { fetchDataset } from './ui/data.ts';
import { Issues } from './ui/Issues.tsx';

type LoadState = { status: 'loading' } | { status: 'loaded'; dataset: Dataset } | { status: 'error'; message: string };

export function App() {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [filters, setFilters] = useState<MetricFilters>({ days: 'all' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: 'loading' });
    void fetchDataset(controller.signal).then((dataset) => {
      if (!controller.signal.aborted) setLoad({ status: 'loaded', dataset });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setLoad({ status: 'error', message: error instanceof Error ? error.message : 'Data could not be loaded.' });
    });
    return () => controller.abort();
  }, [attempt]);

  const ready = load.status === 'loaded' && load.dataset.status === 'ready';
  return <>
    <header className="app-header"><div className="header-inner"><a className="brand" href="#overview" aria-label="Usage operations overview"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><strong>usage<span> / operations</span></strong></a>
      {ready && <nav aria-label="Dashboard sections"><a href="#overview">Overview</a><a href="#daily-usage">Daily usage</a><a href="#data-quality">Data quality <span>{load.dataset.issues.length}</span></a></nav>}
      <span className="mode-badge"><span aria-hidden="true">◉</span> Read-only</span>
    </div></header>
    <main>
      {load.status === 'loading' && <div className="load-state" role="status"><span className="loading-mark" aria-hidden="true" /><p className="eyebrow">Preparing your overview</p><h1>Loading service data…</h1><p className="muted">Checking the source and its displayed corrections.</p></div>}
      {load.status === 'error' && <div className="load-state error-state" role="alert"><p className="eyebrow">Connection unavailable</p><h1>We couldn’t load your data.</h1><p>{load.message}</p><p className="muted">Check that the local server is running, then try again.</p><button className="primary-button" type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></div>}
      {load.status === 'loaded' && load.dataset.status === 'invalid' && <><div className="load-state error-state" role="alert"><p className="eyebrow">Source unavailable</p><h1>Metrics can’t be calculated.</h1><p>Inspect the source issue below. After fixing the source, restart the local server and reload this page.</p><button className="primary-button" type="button" onClick={() => setAttempt((value) => value + 1)}>Retry data request</button></div><Issues issues={load.dataset.issues} dataset={load.dataset} /></>}
      {load.status === 'loaded' && ready && <Dashboard dataset={load.dataset} filters={filters} onFiltersChange={setFilters} />}
    </main>
  </>;
}
