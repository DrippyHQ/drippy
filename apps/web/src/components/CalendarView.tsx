import { useState, type DragEvent } from 'react';
import { useSearchParams } from 'react-router';
import type { ListMeta, Task } from '../lib/api.ts';
import { useTaskRights } from '../lib/queries.ts';
import { useCreateTask, useUpdateTask } from '../lib/taskMutations.ts';
import { InlineInput } from './InlineInput.tsx';
import { NARROW, useMedia } from '../lib/useMedia.ts';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** YYYY-MM-DD in local time, the format of a task's due date. */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The six weeks (Monday first) that cover a month. */
function monthGrid(year: number, month: number) {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

/**
 * Tasks on a month calendar by due date. Drag a task to another day (or from
 * the "No due date" tray) to change its due date; click a day's + to add one.
 */
export function CalendarView({ ws, listId, meta, tasks }: { ws: string; listId: string; meta: ListMeta; tasks: Task[] }) {
  const [params, setParams] = useSearchParams();
  const rights = useTaskRights(listId);
  const update = useUpdateTask(ws, listId);
  const create = useCreateTask(ws, listId);
  const [adding, setAdding] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // A seven-column grid does not fit a phone: show the month as an agenda instead.
  const narrow = useMedia(NARROW);

  const today = iso(new Date());
  const [y, m] = (params.get('month') ?? today.slice(0, 7)).split('-').map(Number) as [number, number];
  const days = monthGrid(y, m - 1);
  const setMonth = (d: Date) => setParams((p) => (p.set('month', iso(d).slice(0, 7)), p));

  const byDay = new Map<string, Task[]>();
  const unscheduled: Task[] = [];
  for (const t of tasks) {
    if (!t.dueDate) unscheduled.push(t);
    else byDay.set(t.dueDate, [...(byDay.get(t.dueDate) ?? []), t]);
  }
  const statusOf = (t: Task) => meta.statuses.find((s) => s.id === t.statusId);
  const canMove = (t: Task) => rights.edit && !t.linked;
  const open = (id: string) => setParams((p) => (p.set('task', id), p));

  const drop = (e: DragEvent, dueDate: string | null) => {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData('text/drippy-task');
    const task = tasks.find((t) => t.id === id);
    if (task && task.dueDate !== dueDate) update.mutate({ id, dueDate });
  };

  const chip = (t: Task) => {
    const s = statusOf(t);
    return (
      <button
        key={t.id}
        className={`cal-task${s?.category === 'done' ? ' done' : ''}`}
        style={{ borderLeftColor: s?.color }}
        draggable={canMove(t)}
        onDragStart={(e) => e.dataTransfer.setData('text/drippy-task', t.id)}
        onClick={() => open(t.id)}
        title={t.title}
      >
        {t.title}
      </button>
    );
  };

  const monthName = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  return (
    <div className="calendar">
      <div className="cal-head">
        <button className="btn small" onClick={() => setMonth(new Date(y, m - 2, 1))} aria-label="Previous month">
          ←
        </button>
        <button className="btn small" onClick={() => setMonth(new Date())}>
          Today
        </button>
        <button className="btn small" onClick={() => setMonth(new Date(y, m, 1))} aria-label="Next month">
          →
        </button>
        <h2>{monthName}</h2>
      </div>
      <div className="cal-body">
        {narrow ? (
          <div className="cal-agenda">
            {days
              .filter((d) => d.getMonth() === m - 1 && (byDay.has(iso(d)) || iso(d) === today || adding === iso(d)))
              .map((d) => {
                const key = iso(d);
                return (
                  <section key={key} className={`cal-agenda-day${key === today ? ' today' : ''}`}>
                    <div className="cal-date">
                      <span>{d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                      {rights.create && (
                        <button className="icon-btn" title="Add a task on this day" onClick={() => setAdding(key)}>
                          +
                        </button>
                      )}
                    </div>
                    {byDay.get(key)?.map(chip)}
                    {adding === key && (
                      <InlineInput
                        placeholder="Task name"
                        onDone={(title) => {
                          setAdding(null);
                          if (title) create.mutate({ title, dueDate: key });
                        }}
                      />
                    )}
                  </section>
                );
              })}
            {!days.some((d) => d.getMonth() === m - 1 && byDay.has(iso(d))) && <p className="muted small">Nothing due this month.</p>}
          </div>
        ) : (
        <div className="cal-grid">
          {WEEKDAYS.map((d) => (
            <div key={d} className="cal-weekday">
              {d}
            </div>
          ))}
          {days.map((d) => {
            const key = iso(d);
            const inMonth = d.getMonth() === m - 1;
            return (
              <div
                key={key}
                className={`cal-day${inMonth ? '' : ' other'}${key === today ? ' today' : ''}${over === key ? ' over' : ''}`}
                onDragOver={(e) => rights.edit && (e.preventDefault(), setOver(key))}
                onDragLeave={() => setOver((o) => (o === key ? null : o))}
                onDrop={(e) => drop(e, key)}
              >
                <div className="cal-date">
                  <span>{d.getDate()}</span>
                  {rights.create && (
                    <button className="icon-btn" title="Add a task on this day" onClick={() => setAdding(key)}>
                      +
                    </button>
                  )}
                </div>
                {byDay.get(key)?.map(chip)}
                {adding === key && (
                  <InlineInput
                    placeholder="Task name"
                    onDone={(title) => {
                      setAdding(null);
                      if (title) create.mutate({ title, dueDate: key });
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
        )}
        <aside
          className={`cal-tray${over === 'none' ? ' over' : ''}`}
          onDragOver={(e) => rights.edit && (e.preventDefault(), setOver('none'))}
          onDragLeave={() => setOver((o) => (o === 'none' ? null : o))}
          onDrop={(e) => drop(e, null)}
        >
          <h3>No due date ({unscheduled.length})</h3>
          {rights.edit && !narrow && <p className="muted small">Drag onto a day to schedule.</p>}
          {unscheduled.map(chip)}
        </aside>
      </div>
    </div>
  );
}
