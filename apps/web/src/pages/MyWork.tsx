import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { get, post } from '../lib/api.ts';
import { useWorkspace, useWsId, useWsMutation } from '../lib/queries.ts';
import { formatDuration, useTimer } from '../lib/time.ts';
import { group, localDay, usePersonal, useWork, type WorkTask } from '../lib/work.ts';

function TaskLink({ ws, t }: { ws: string; t: WorkTask }) {
  return (
    <Link className="grow ellipsis" to={`/w/${ws}/l/${t.listId}?task=${t.id}`}>
      {t.title}
      <small className="muted ellipsis">
        {t.space} / {t.list}
      </small>
    </Link>
  );
}

export function Reminders({ ws }: { ws: string }) {
  const { data = [] } = useWork(ws);
  const { mutate } = usePersonal(ws);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(tick);
  }, []);
  const due = data.filter((t) => t.remindAt && Date.parse(t.remindAt) <= now);
  if (!due.length) return null;
  return (
    <aside className="work-alert" aria-live="polite">
      {due.map((t) => (
        <div className="work-row" key={t.id}>
          <strong>Reminder</strong>
          <TaskLink ws={ws} t={t} />
          <button className="btn small" onClick={() => mutate({ id: t.id, remindAt: new Date(Date.now() + 3600000).toISOString() })}>
            Snooze 1h
          </button>
          <button className="btn small ghost" onClick={() => mutate({ id: t.id, remindAt: null })}>
            Dismiss
          </button>
        </div>
      ))}
    </aside>
  );
}

function ClockButton({ ws, id }: { ws: string; id: string }) {
  const { timer, start, stop } = useTimer(ws);
  const running = timer?.taskId === id;
  return (
    <button
      className="btn small"
      title={running ? 'Stop timer' : timer ? 'Switch timer to this task' : 'Start timer'}
      onClick={() => void (running ? stop() : start(id)).catch((e) => alert(e.message))}
    >
      {running ? '■ Stop' : '▶ Start'}
    </button>
  );
}

export function MyWork() {
  const ws = useWsId();
  const guest = useWorkspace(ws).data?.me.isGuest;
  const work = useWork(ws);
  const { mutate } = usePersonal(ws);
  const [tab, setTab] = useState('Assigned');
  const today = localDay(new Date(work.dataUpdatedAt || Date.now()));
  if (work.error) return <div className="empty">{work.error.message}</div>;
  if (!work.data) return <div className="center muted">Loading…</div>;
  const all = work.data;
  const active = (t: WorkTask) => ['todo', 'active'].includes(t.category);
  const assigned = all.filter((t) => t.mine && active(t));
  const focus = all.filter((t) => t.focusDate === today && active(t));
  const due = assigned.filter((t) => t.dueDate === today);
  const sections: Record<string, WorkTask[]> =
    tab === 'Assigned'
      ? {
          "Today's focus": focus,
          ...Object.fromEntries(
            ['Overdue', 'Today', 'Upcoming', 'Waiting on others', 'No due date'].map((k) => [
              k,
              assigned.filter((t) => group(t, today) === k && !focus.includes(t)),
            ]),
          ),
        }
      : {
          Favorites: all.filter((t) => t.favorite),
          Recent: all
            .filter((t) => t.openedAt)
            .sort((a, b) => b.openedAt!.localeCompare(a.openedAt!))
            .slice(0, 15),
          Reminders: all.filter((t) => t.remindAt).sort((a, b) => a.remindAt!.localeCompare(b.remindAt!)),
        };
  const visible = Object.entries(sections).filter(([name]) => tab === 'Assigned' || name === tab);
  return (
    <div className="settings work">
      <div className="muted small">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
      <h1>My Work</h1>
      <div className="work-stats">
        {Object.entries({
          Open: assigned.length,
          Overdue: assigned.filter((t) => t.dueDate && t.dueDate < today).length,
          'Due today': due.length,
          'Estimated today': formatDuration(due.reduce((n, t) => n + (t.estimate ?? 0), 0) * 60),
        }).map(([label, n]) => (
          <div key={label}>
            <span className="muted small">{label}</span>
            <strong>{n}</strong>
          </div>
        ))}
      </div>
      <div className="work-tools">
        {['Assigned', 'Favorites', 'Recent', 'Reminders'].map((k) => (
          <button key={k} className={'btn small ' + (tab === k ? 'primary' : 'ghost')} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {k}
          </button>
        ))}
      </div>
      {visible.map(
        ([label, rows]) =>
          rows.length > 0 && (
            <section className="card-box" key={label}>
              <h2>
                {label} <span className="muted small">{rows.length}</span>
              </h2>
              {rows.map((t) => (
                <div className="work-row" key={t.id}>
                  <button
                    className="icon-btn"
                    aria-label={'Favorite ' + t.title}
                    aria-pressed={!!t.favorite}
                    onClick={() => mutate({ id: t.id, favorite: !t.favorite })}
                  >
                    {t.favorite ? '★' : '☆'}
                  </button>
                  <TaskLink ws={ws} t={t} />
                  {t.blocked && <span className="muted small">Blocked</span>}
                  <span className={t.dueDate && t.dueDate < today ? 'error small' : 'muted small'}>
                    {tab === 'Reminders' ? new Date(t.remindAt!).toLocaleString() : t.dueDate}
                  </span>
                  {active(t) && (
                    <button
                      className="btn small ghost"
                      aria-pressed={focus.includes(t)}
                      onClick={() => mutate({ id: t.id, focusDate: focus.includes(t) ? null : today })}
                    >
                      {focus.includes(t) ? 'Unpin' : 'Focus'}
                    </button>
                  )}
                  {!guest && <ClockButton ws={ws} id={t.id} />}
                </div>
              ))}
            </section>
          ),
      )}
      {!visible.some(([, r]) => r.length) && (
        <div className="empty">
          {tab === 'Assigned'
            ? 'No open assignments. Use Quick capture to add a task.'
            : tab === 'Recent'
              ? 'Open a task to see it here.'
              : tab === 'Favorites'
                ? 'Star a task to keep it here.'
                : 'Set a reminder from any task.'}
        </div>
      )}
    </div>
  );
}

export function TrashPage() {
  const ws = useWsId();
  const q = useQuery({
    queryKey: ['ws', ws, 'tasks', 'trash'],
    queryFn: () => get<{ tasks: { id: string; title: string; trashedAt: string }[] }>(`/w/${ws}/trash`),
  });
  const restore = useWsMutation(ws, (id: string) => post(`/w/${ws}/trash/${id}/restore`));
  return (
    <div className="settings work">
      <h1>Trash</h1>
      <p className="muted">Restore tasks with their subtasks, comments and files.</p>
      {(q.error || restore.error) && <p className="error">{(q.error || restore.error)?.message}</p>}
      {q.isLoading
        ? 'Loading…'
        : q.data?.tasks.length === 0
          ? 'Trash is empty.'
          : q.data?.tasks.map((t) => (
              <div className="work-row" key={t.id}>
                <strong className="grow ellipsis">{t.title}</strong>
                <span className="small muted">{new Date(t.trashedAt).toLocaleString()}</span>
                <button className="btn small" disabled={restore.isPending} onClick={() => restore.mutate(t.id)}>
                  Restore
                </button>
              </div>
            ))}
    </div>
  );
}
