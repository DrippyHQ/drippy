import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { del, get, post, type TaskLink, type TaskSearchHit } from '../lib/api.ts';

const GROUPS: { kind: TaskLink['kind']; label: string; empty: string }[] = [
  { kind: 'blocked_by', label: 'Waiting on', empty: 'Nothing is blocking this task.' },
  { kind: 'blocking', label: 'Blocking', empty: 'No tasks are waiting on this one.' },
  { kind: 'related', label: 'Related', empty: '' },
];

/** The task panel's links: what this task waits on, what waits on it, and related tasks. */
export function Dependencies({
  ws,
  taskId,
  links,
  canEdit,
  onChanged,
}: {
  ws: string;
  taskId: string;
  links: TaskLink[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState<TaskLink['kind'] | null>(null);
  const open = links.filter((l) => l.kind === 'blocked_by' && !l.task?.finished).length;
  const remove = (id: string) => del(`/w/${ws}/task-links/${id}`).then(onChanged, (e) => alert((e as Error).message));
  const add = (kind: TaskLink['kind'], other: string) =>
    post(`/w/${ws}/tasks/${taskId}/links`, { kind, taskId: other }).then(
      () => (setAdding(null), onChanged()),
      (e) => alert((e as Error).message),
    );

  return (
    <section className="panel-section deps">
      <h3>
        Dependencies {open > 0 && <span className="badge blocked">Blocked by {open}</span>}
      </h3>
      {GROUPS.map((g) => {
        const rows = links.filter((l) => l.kind === g.kind);
        if (!rows.length && g.kind === 'related') return null;
        return (
          <div key={g.kind} className="dep-group">
            <div className="muted small">{g.label}</div>
            {!rows.length && <div className="muted small">{g.empty}</div>}
            {rows.map((l) => (
              <div key={l.id} className={`dep ${l.task?.finished ? 'finished' : ''}`}>
                {l.task ? (
                  <Link to={`/w/${ws}/l/${l.task.listId}?task=${l.task.id}`} className="ellipsis">
                    {l.task.taskKey && <span className="task-key">{l.task.taskKey}</span>} {l.task.title}
                  </Link>
                ) : (
                  <span className="muted ellipsis">A task you can't see</span>
                )}
                {l.task?.finished && <span className="muted small">done</span>}
                {canEdit && (
                  <button className="icon-btn" title="Remove link" onClick={() => remove(l.id)}>
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
        );
      })}
      {canEdit &&
        (adding ? (
          <div className="dep-add">
            <select value={adding} onChange={(e) => setAdding(e.target.value as TaskLink['kind'])}>
              <option value="blocked_by">Waiting on…</option>
              <option value="blocking">Blocking…</option>
              <option value="related">Related to…</option>
            </select>
            <TaskPicker ws={ws} exclude={[taskId, ...links.map((l) => l.task?.id ?? '')]} onPick={(id) => add(adding, id)} onCancel={() => setAdding(null)} />
          </div>
        ) : (
          <button className="btn small ghost" onClick={() => setAdding('blocked_by')}>
            + Add dependency
          </button>
        ))}
    </section>
  );
}

/** Finds a task by ID (MKT-42) or words in its title. */
function TaskPicker({ ws, exclude, onPick, onCancel }: { ws: string; exclude: string[]; onPick: (id: string) => void; onCancel: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<TaskSearchHit[]>([]);
  useEffect(() => {
    if (!q.trim()) return setHits([]);
    let live = true;
    const t = setTimeout(() => {
      get<{ tasks: TaskSearchHit[] }>(`/w/${ws}/tasks/search?q=${encodeURIComponent(q.trim())}`).then(
        (r) => live && setHits(r.tasks.filter((h) => !exclude.includes(h.id))),
        () => live && setHits([]),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, ws, exclude.join()]);
  return (
    <div className="task-picker">
      <input autoFocus placeholder="Task name or ID" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
      {hits.length > 0 && (
        <ul className="picker-list">
          {hits.map((h) => (
            <li key={h.id}>
              <button onClick={() => onPick(h.id)}>
                {h.taskKey && <span className="task-key">{h.taskKey}</span>} {h.title}
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim() && !hits.length && <div className="muted small">No matching tasks.</div>}
      <button className="btn small ghost" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
