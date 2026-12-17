import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

function App() {
  const [status, setStatus] = useState('Connecting to the API…');

  useEffect(() => {
    const controller = new AbortController();

    async function checkConnection() {
      try {
        const response = await fetch('/api/health', { signal: controller.signal });
        const body: unknown = await response.json();
        if (!response.ok || typeof body !== 'object' || body === null
          || !('status' in body) || body.status !== 'ok') {
          throw new Error('Unexpected health response');
        }
        if (!controller.signal.aborted) setStatus('API connected.');
      } catch {
        if (!controller.signal.aborted) setStatus('Unable to connect to the API. Reload to retry.');
      }
    }

    void checkConnection();
    return () => controller.abort();
  }, []);

  return (
    <main>
      <p className="eyebrow">Operations</p>
      <h1>Service usage dashboard</h1>
      <p>The application foundation is ready. Metrics and data review will follow.</p>
      <p role="status">{status}</p>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Application root is missing');

createRoot(root).render(<StrictMode><App /></StrictMode>);
