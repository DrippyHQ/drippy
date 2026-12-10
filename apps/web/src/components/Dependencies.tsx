import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { del, get, post, type DependencyRef } from '../lib/api.ts';
import { formatDue } from '../lib/viewlogic.ts';

interface Found {
  id: string;
  title: string;
  listName: string;
}

/** "Waiting on" and "Blocking" for one task, with a search to add a task it waits on. */
export function Dependencies({
  ws,
  taskId,
  blockedBy,
  blocking,
  canEdit,
  onChange,
}: {
  ws: string;
  taskId: string;
  blockedBy: DependencyRef[];
  blocking: DependencyRef[];
  canEdit: boolean;
  onChange: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const results = useQuery({
    queryKey: ['ws', ws, 'dep-search', q],
    queryFn: () => get<{ tasks: Found[] }>(`/w/${ws}/search?q=${encodeURIComponent(q)}`).then((r) => r.tasks),
    enabled: adding && q.trim().length > 1,
  });
  const taken = new Set([taskId, ...blockedBy.map((t) => t.id)]);

  async function add(id: string) {
    setError('');
    try {
      await post(`/w/${ws}/tasks/${taskId}/dependencies`, { dependsOnId: id });
      setAdding(false);
      setQ('');
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const remove = (id: string) => del(`/w/${ws}/tasks/${taskId}/dependencies/${id}`).then(onChange);

  const Row = ({ t, removable }: { t: DependencyRef; removable: boolean }) => (
    <div className={`dep ${t.done ? 'dep-done' : ''}`}>
      <span className="dep-mark" title={t.done ? 'Finished' : 'Not finished yet'}>
        {t.done ? '✓' : '○'}
      </span>
      <Link className="ellipsis grow" to={`/w/${ws}/l/${t.listId}?task=${t.id}`}>
        {t.title}
      </Link>
      {t.dueDate && <span className="muted small">{formatDue(t.dueDate)}</span>}
      {removable && (
        <button className="icon-btn" title="Remove" aria-label={`Stop waiting on ${t.title}`} onClick={() => remove(t.id)}>
          ×
        </button>
      )}
    </div>
  );

  const waiting = blockedBy.filter((t) => !t.done).length;
  if (!blockedBy.length && !blocking.length && !canEdit) return null;
  return (
    <section className="panel-section">
      <h3>
        Waiting on {waiting > 0 && <span className="dep-warn small">{waiting} not finished</span>}
      </h3>
      {blockedBy.map((t) => (
        <Row key={t.id} t={t} removable={canEdit} />
      ))}
      {canEdit &&
        (adding ? (
          <div className="dep-add">
            <input autoFocus placeholder="Search for a task…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setAdding(false)} />
            {results.data
              ?.filter((t) => !taken.has(t.id))
              .slice(0, 8)
              .map((t) => (
                <button key={t.id} className="menu-item" onClick={() => add(t.id)}>
                  {t.title} <span className="muted small">in {t.listName}</span>
                </button>
              ))}
            {error && <p className="error small">{error}</p>}
          </div>
        ) : (
          <button className="btn small ghost" onClick={() => setAdding(true)}>
            + Waiting on…
          </button>
        ))}
      {blocking.length > 0 && (
        <>
          <h3>Blocking</h3>
          {blocking.map((t) => (
            <Row key={t.id} t={t} removable={false} />
          ))}
        </>
      )}
    </section>
  );
}
