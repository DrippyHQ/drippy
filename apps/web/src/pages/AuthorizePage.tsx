import { useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Logo } from '../components/Logo.tsx';
import { ApiError, get, post } from '../lib/api.ts';

interface Info {
  client: { name: string };
  redirectHost: string;
  localApp: boolean;
  workspaces: { id: string; name: string; allowed: boolean; reason: string | null }[];
}

/**
 * /oauth/authorize: an AI assistant such as Claude asks to work in one of
 * your workspaces (the MCP server's OAuth consent page).
 */
export function AuthorizePage() {
  const { search, pathname } = useLocation();
  const params = Object.fromEntries(new URLSearchParams(search));
  const info = useQuery({ queryKey: ['oauth', search], queryFn: () => get<Info>(`/oauth/authorize${search}`), retry: false });
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (info.error instanceof ApiError && info.error.status === 401) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;

  async function answer(allow: boolean) {
    setBusy(true);
    setError('');
    try {
      const { redirectTo } = await post<{ redirectTo: string }>(allow ? '/oauth/authorize' : '/oauth/deny', { ...params, workspace_id: chosen });
      window.location.assign(redirectTo);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const d = info.data;
  const usable = d?.workspaces.filter((w) => w.allowed) ?? [];
  const chosen = picked || usable[0]?.id || '';
  return (
    <div className="auth">
      <div className="auth-card">
        <Logo size={36} />
        {info.isLoading && <p className="muted">Loading…</p>}
        {info.error && <p className="error">{(info.error as Error).message}</p>}
        {d && (
          <>
            <h1>Connect {d.client.name} to Drippy</h1>
            <p className="muted">
              {d.client.name} will be able to see and change what you can in the workspace you pick: search, read and update tasks, comment, and log
              time, as you.
            </p>
            {d.workspaces.length === 0 && <p className="error">You are not in any workspace yet.</p>}
            <div className="consent-choices">
            {d.workspaces.map((w) => (
              <label key={w.id} style={{ opacity: w.allowed ? 1 : 0.6 }}>
                <input type="radio" name="ws" disabled={!w.allowed} checked={chosen === w.id} onChange={() => setPicked(w.id)} />
                <span>
                  {w.name}
                  {w.reason && <span className="small muted"> · {w.reason}</span>}
                </span>
              </label>
            ))}
            </div>
            <p className="small muted">
              You will go back to <b>{d.redirectHost}</b>.
              {d.localApp && ' That is an app on this computer: only continue if you just started connecting it yourself.'} You can disconnect it any time in
              Settings → Integrations → API tokens.
            </p>
            {error && <p className="error">{error}</p>}
            <div className="row gap">
              <button className="btn primary" disabled={!chosen || busy} onClick={() => answer(true)}>
                Allow
              </button>
              <button className="btn" disabled={busy} onClick={() => answer(false)}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
