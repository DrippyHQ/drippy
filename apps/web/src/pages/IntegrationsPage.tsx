import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WEBHOOK_EVENTS } from '@drippy/shared';
import { del, get, patch, post } from '../lib/api.ts';
import { useCan, useWsId } from '../lib/queries.ts';

interface ApiToken {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}
interface Webhook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  failures: number;
  createdAt: string;
}
interface Delivery {
  id: string;
  event: string;
  state: 'pending' | 'delivered' | 'failed';
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  createdAt: string;
}

const when = (s: string | null) => (s ? new Date(s).toLocaleString() : 'never');

/** Shown once, with a copy button. */
function Secret({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  return (
    <div className="recovery">
      <p>
        <b>{label}</b> Copy it now; it won't be shown again.
      </p>
      <pre className="mono">{value}</pre>
      <div className="row gap">
        <button type="button" className="btn small" onClick={() => navigator.clipboard.writeText(value)}>
          Copy
        </button>
        <button type="button" className="btn small ghost" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

export function IntegrationsPage() {
  const ws = useWsId();
  const can = useCan();
  return (
    <div className="settings">
      <h1>Integrations</h1>
      <p className="muted">
        Connect Drippy to scripts and other apps (n8n, Make, Zapier, your own code) with the{' '}
        <a href="https://github.com/DrippyHQ/drippy/blob/main/docs/api.md" target="_blank" rel="noreferrer">
          REST API
        </a>{' '}
        and webhooks.
      </p>
      <ApiTokens ws={ws} />
      {can('integrations.manage') && <Webhooks ws={ws} />}
      {can('workspace.manage') && (
        <div className="card-box">
          <h2>Export your data</h2>
          <p className="muted small">
            Everything in this workspace as one JSON file: Spaces, Lists, tasks, comments, files' details, people and settings. API tokens, invites and
            webhook secrets are left out. To bring tasks in from Trello, Asana or ClickUp, open a List and choose Import.
          </p>
          <a className="btn small" href={`/api/w/${ws}/export`} download>
            Download workspace export
          </a>
        </div>
      )}
    </div>
  );
}

function ApiTokens({ ws }: { ws: string }) {
  const qc = useQueryClient();
  const key = ['ws', ws, 'api-tokens'];
  const tokens = useQuery({ queryKey: key, queryFn: () => get<{ apiTokens: ApiToken[] }>(`/w/${ws}/api-tokens`).then((r) => r.apiTokens) });
  const [name, setName] = useState('');
  const [days, setDays] = useState('');
  const [fresh, setFresh] = useState('');
  const [error, setError] = useState('');

  async function create(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const r = await post<{ token: string }>(`/w/${ws}/api-tokens`, { name, ...(days ? { expiresInDays: Number(days) } : {}) });
      setFresh(r.token);
      setName('');
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="card-box">
      <h2>Your API tokens</h2>
      <p className="muted small">
        A token acts as you, with your role, in this workspace only. Send it as <code>Authorization: Bearer drp_…</code>.
      </p>
      {fresh && <Secret label="Your new token." value={fresh} onDone={() => setFresh('')} />}
      {!!tokens.data?.length && (
        <table className="table">
          <tbody>
            {tokens.data.map((t) => (
              <tr key={t.id}>
                <td>
                  {t.name} <span className="muted small mono">{t.prefix}…</span>
                </td>
                <td className="muted small">Last used {when(t.lastUsedAt)}</td>
                <td className="muted small">{t.expiresAt ? `Expires ${new Date(t.expiresAt).toLocaleDateString()}` : 'No expiry'}</td>
                <td className="right">
                  <button
                    className="link small danger"
                    onClick={() =>
                      confirm(`Revoke "${t.name}"? Anything using it stops working.`) &&
                      del(`/w/${ws}/api-tokens/${t.id}`).then(() => qc.invalidateQueries({ queryKey: key }))
                    }
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="row gap wrap" onSubmit={create}>
        <input required placeholder="Name, e.g. n8n" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="">Never expires</option>
          <option value="30">Expires in 30 days</option>
          <option value="90">Expires in 90 days</option>
          <option value="365">Expires in a year</option>
        </select>
        <button className="btn">Create token</button>
      </form>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Webhooks({ ws }: { ws: string }) {
  const qc = useQueryClient();
  const key = ['ws', ws, 'webhooks'];
  const hooks = useQuery({ queryKey: key, queryFn: () => get<{ webhooks: Webhook[] }>(`/w/${ws}/webhooks`).then((r) => r.webhooks) });
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const [fresh, setFresh] = useState('');
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  async function create(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const r = await post<{ secret: string }>(`/w/${ws}/webhooks`, { url, events });
      setFresh(r.secret);
      setUrl('');
      setEvents([]);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="card-box">
      <h2>Webhooks</h2>
      <p className="muted small">
        Drippy POSTs a JSON event to your URL after each change, signed with the webhook's secret in the <code>Drippy-Signature</code> header. Failed
        deliveries are retried for about a day.
      </p>
      {fresh && <Secret label="The signing secret for your new webhook." value={fresh} onDone={() => setFresh('')} />}
      {hooks.data?.map((h) => (
        <div key={h.id} className="webhook">
          <div className="row gap">
            <span className={`status-dot`} style={{ background: h.active ? '#1f8a70' : '#c4413b' }} title={h.active ? 'On' : 'Off'} />
            <span className="grow ellipsis mono small" title={h.url}>
              {h.url}
            </span>
            <span className="muted small">{h.events.length ? `${h.events.length} event${h.events.length === 1 ? '' : 's'}` : 'All events'}</span>
            <button className="link small" onClick={() => setOpen(open === h.id ? null : h.id)}>
              {open === h.id ? 'Hide' : 'Deliveries'}
            </button>
            <button className="link small" onClick={() => post(`/w/${ws}/webhooks/${h.id}/ping`).then(() => setOpen(h.id))}>
              Ping
            </button>
            <button className="link small" onClick={() => patch(`/w/${ws}/webhooks/${h.id}`, { active: !h.active }).then(refresh)}>
              {h.active ? 'Turn off' : 'Turn on'}
            </button>
            <button
              className="link small"
              onClick={() =>
                confirm('Make a new signing secret? The old one stops working at once.') &&
                post<{ secret: string }>(`/w/${ws}/webhooks/${h.id}/secret`).then((r) => setFresh(r.secret))
              }
            >
              New secret
            </button>
            <button className="link small danger" onClick={() => confirm('Delete this webhook?') && del(`/w/${ws}/webhooks/${h.id}`).then(refresh)}>
              Delete
            </button>
          </div>
          {!h.active && h.failures > 0 && <p className="error small">Switched off after {h.failures} failed deliveries in a row.</p>}
          {open === h.id && <Deliveries ws={ws} id={h.id} />}
        </div>
      ))}
      <form className="col gap" onSubmit={create}>
        <div className="row gap">
          <input
            className="grow"
            type="url"
            required
            placeholder="https://n8n.example.com/webhook/…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button className="btn">Add webhook</button>
        </div>
        <details>
          <summary className="small">{events.length ? `${events.length} events chosen` : 'Every event (choose some instead)'}</summary>
          <div className="event-grid">
            {WEBHOOK_EVENTS.map((ev) => (
              <label key={ev} className="row gap small mono">
                <input
                  type="checkbox"
                  checked={events.includes(ev)}
                  onChange={(e) => setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))}
                />
                {ev}
              </label>
            ))}
          </div>
        </details>
      </form>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Deliveries({ ws, id }: { ws: string; id: string }) {
  const list = useQuery({
    queryKey: ['ws', ws, 'webhooks', id, 'deliveries'],
    queryFn: () => get<{ deliveries: Delivery[] }>(`/w/${ws}/webhooks/${id}/deliveries`).then((r) => r.deliveries),
    refetchInterval: 5000,
  });
  if (!list.data?.length) return <p className="muted small">No deliveries yet.</p>;
  return (
    <table className="table">
      <tbody>
        {list.data.map((d) => (
          <tr key={d.id}>
            <td className="mono small">{d.event}</td>
            <td className={d.state === 'failed' ? 'error small' : 'small'}>
              {d.state}
              {d.attempts > 1 && ` (${d.attempts} tries)`}
            </td>
            <td className="muted small">{d.lastError ?? (d.lastStatus ? `HTTP ${d.lastStatus}` : '')}</td>
            <td className="muted small right">{new Date(d.createdAt).toLocaleString()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
