import { useCallback, useEffect, useState } from 'react';
import { APP_NAME, APP_VERSION } from '@devtrack/shared';
import { apiBaseUrl, formatUptime, repoUrl } from './lib/status';

type CheckState = 'checking' | 'up' | 'down';

interface HealthData {
  status: string;
  version: string;
  commit: string;
  uptimeSeconds: number;
  timestamp: string;
}

interface Snapshot {
  health: CheckState;
  ready: CheckState;
  healthData?: HealthData;
  readyMessage?: string;
  checkedAt?: string;
}

async function fetchJson<T>(url: string): Promise<{ ok: boolean; status: number; body: T }> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  const body = (await response.json()) as T;
  return { ok: response.ok, status: response.status, body };
}

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>({ health: 'checking', ready: 'checking' });
  const [refreshing, setRefreshing] = useState(false);

  const check = useCallback(async () => {
    setRefreshing(true);
    const base = apiBaseUrl();
    const checkedAt = new Date().toISOString();

    const healthPromise = fetchJson<{ data?: HealthData }>(`${base}/health`)
      .then(({ ok, body }) =>
        ok && body.data
          ? { state: 'up' as const, data: body.data }
          : { state: 'down' as const, data: undefined },
      )
      .catch(() => ({ state: 'down' as const, data: undefined }));

    const readyPromise = fetchJson<{
      data?: { status: string; checks: { database: string } };
      error?: { message?: string };
    }>(`${base}/ready`)
      .then(({ ok, body }) =>
        ok && body.data
          ? { state: 'up' as const, message: 'Database responded to SELECT 1.' }
          : {
              state: 'down' as const,
              message: body.error?.message ?? 'Readiness check failed.',
            },
      )
      .catch(() => ({ state: 'down' as const, message: 'API did not respond.' }));

    const [healthResult, readyResult] = await Promise.all([healthPromise, readyPromise]);

    setSnapshot({
      health: healthResult.state,
      ready: readyResult.state,
      healthData: healthResult.data,
      readyMessage: readyResult.message,
      checkedAt,
    });
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  const health = snapshot.health;
  const ready = snapshot.ready;

  return (
    <main className="shell">
      <header className="masthead">
        <div>
          <p className="eyebrow">DevTrack / Walking skeleton</p>
          <h1>Engineering work, tracked end to end.</h1>
        </div>
        <span className="step-pill">Step 2 of 20 · M0 Foundation</span>
      </header>

      <section className="intro" aria-labelledby="intro-heading">
        <h2 id="intro-heading">Live deployment check</h2>
        <p>
          This page is served by the production web build and calls the same-origin Express API,
          which runs a real query against Neon PostgreSQL. Interactive product screens arrive in
          later steps; this skeleton proves the full request path first.
        </p>
      </section>

      <section className="status-grid" aria-label="Service status" aria-live="polite">
        <article className="status-card">
          <div className="card-top">
            <span className="card-label">Web app</span>
            <span className="status status-up">
              <span className="dot" aria-hidden="true" />
              Live
            </span>
          </div>
          <p className="card-detail">Static Vite build served over HTTPS.</p>
        </article>

        <article className="status-card">
          <div className="card-top">
            <span className="card-label">API health</span>
            <span className={`status status-${health}`}>
              <span className="dot" aria-hidden="true" />
              {health === 'checking' ? 'Checking…' : health === 'up' ? 'Healthy' : 'Unavailable'}
            </span>
          </div>
          <p className="card-detail">
            {snapshot.healthData
              ? `v${snapshot.healthData.version} · commit ${snapshot.healthData.commit} · up ${formatUptime(snapshot.healthData.uptimeSeconds)}`
              : 'Waiting for /api/health.'}
          </p>
        </article>

        <article className="status-card">
          <div className="card-top">
            <span className="card-label">Database readiness</span>
            <span className={`status status-${ready}`}>
              <span className="dot" aria-hidden="true" />
              {ready === 'checking' ? 'Checking…' : ready === 'up' ? 'Ready' : 'Down'}
            </span>
          </div>
          <p className="card-detail">
            {snapshot.readyMessage ?? 'Running SELECT 1 through Prisma on /api/ready.'}
          </p>
        </article>
      </section>

      <div className="actions">
        <button type="button" className="button" onClick={() => void check()} disabled={refreshing}>
          {refreshing ? 'Checking…' : 'Re-check services'}
        </button>
        <a className="text-link" href={repoUrl()} target="_blank" rel="noreferrer">
          View source on GitHub
        </a>
      </div>

      <footer className="footer">
        <span>
          {APP_NAME} v{APP_VERSION}
        </span>
        <span>
          {snapshot.checkedAt
            ? `Last checked ${new Date(snapshot.checkedAt).toLocaleTimeString()}`
            : 'Not checked yet'}
        </span>
      </footer>
    </main>
  );
}
