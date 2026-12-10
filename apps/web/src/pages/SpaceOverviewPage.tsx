import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api.ts';
import { useTree, useWsId } from '../lib/queries.ts';
import { PRIORITY_META } from '../lib/viewlogic.ts';

interface Overview {
  space: { id: string; name: string; color: string };
  today: string;
  totals: { total: number; open: number; done: number; overdue: number; dueThisWeek: number; noDueDate: number; unassigned: number };
  byStatus: { name: string; color: string; category: 'todo' | 'active' | 'done'; count: number }[];
  byPriority: { priority: keyof typeof PRIORITY_META | null; count: number }[];
  byAssignee: { userId: string; name: string; open: number; overdue: number }[];
}

/** The caller's own date, so "overdue" means what it means to them. */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A Space at a glance: simple counts and bars. Members only. */
export function SpaceOverviewPage() {
  const ws = useWsId();
  const spaceId = useParams().space!;
  const tree = useTree(ws);
  const q = useQuery({
    queryKey: ['ws', ws, 'overview', spaceId],
    queryFn: () => get<Overview>(`/w/${ws}/spaces/${spaceId}/overview?today=${localToday()}`),
  });
  if (q.error) return <div className="empty">{(q.error as Error).message}</div>;
  if (!q.data) return <div className="center muted">Loading…</div>;
  const o = q.data;
  const t = o.totals;
  const spaceLists = tree.data?.lists.filter((l) => l.spaceId === spaceId && !l.archived) ?? [];

  return (
    <div className="settings overview">
      <h1>{o.space.name}</h1>
      <p className="muted">
        Top-level tasks in this Space's {spaceLists.length} {spaceLists.length === 1 ? 'List' : 'Lists'}.
      </p>

      <div className="tiles">
        <Tile label="Open" value={t.open} />
        <Tile label="Overdue" value={t.overdue} tone={t.overdue ? 'danger' : undefined} />
        <Tile label="Due in the next 7 days" value={t.dueThisWeek} />
        <Tile label="Done" value={t.done} />
      </div>

      <section className="card-box">
        <h2>Tasks by status</h2>
        {o.byStatus.length === 0 ? (
          <p className="muted small">No tasks yet.</p>
        ) : (
          <Bars rows={o.byStatus.map((s) => ({ key: `${s.category}:${s.name}`, label: s.name, value: s.count, color: s.color }))} />
        )}
      </section>

      <section className="card-box">
        <h2>Open tasks per person</h2>
        {o.byAssignee.length === 0 ? (
          <p className="muted small">Nobody has open tasks.</p>
        ) : (
          <Bars
            rows={o.byAssignee.map((p) => ({
              key: p.userId,
              label: p.name,
              value: p.open,
              note: p.overdue ? `${p.overdue} overdue` : undefined,
            }))}
          />
        )}
        <p className="muted small">
          {t.unassigned} open {t.unassigned === 1 ? 'task has' : 'tasks have'} nobody assigned · {t.noDueDate} without a due date
        </p>
      </section>

      {o.byPriority.some((p) => p.priority) && (
        <section className="card-box">
          <h2>Open tasks by priority</h2>
          <Bars
            rows={[...o.byPriority]
              .sort((a, b) => (a.priority ? PRIORITY_META[a.priority].rank : 9) - (b.priority ? PRIORITY_META[b.priority].rank : 9))
              .map((p) => ({
                key: p.priority ?? 'none',
                label: p.priority ? PRIORITY_META[p.priority].label : 'No priority',
                value: p.count,
                color: p.priority ? PRIORITY_META[p.priority].color : 'var(--line)',
              }))}
          />
        </section>
      )}

      {spaceLists.length > 0 && (
        <section className="card-box">
          <h2>Lists</h2>
          <ul className="plain">
            {spaceLists.map((l) => (
              <li key={l.id}>
                <Link to={`/w/${ws}/l/${l.id}`}>{l.name}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: 'danger' }) {
  return (
    <div className={`tile${tone ? ` ${tone}` : ''}`}>
      <span className="tile-value">{value}</span>
      <span className="tile-label">{label}</span>
    </div>
  );
}

/**
 * Horizontal bars, one per row, each named and numbered in text so colour never
 * carries the meaning alone. The longest bar fills the track.
 */
function Bars({ rows }: { rows: { key: string; label: string; value: number; color?: string; note?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.key} title={`${r.label}: ${r.value}${r.note ? ` (${r.note})` : ''}`}>
          <span className="bar-label ellipsis">{r.label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(r.value / max) * 100}%`, ...(r.color ? { background: r.color } : {}) }} />
          </span>
          <span className="bar-value">
            {r.value}
            {r.note && <span className="danger small"> · {r.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
