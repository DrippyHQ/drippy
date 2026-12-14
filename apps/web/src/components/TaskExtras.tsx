import { useEffect, useState } from 'react';
import type { Task } from '../lib/api.ts';
import { usePersonal, useWork, localDay } from '../lib/work.ts';
import { useCreateTask } from '../lib/taskMutations.ts';

export function TaskExtras({ ws, task, canCreate, open }: { ws: string; task: Task; canCreate: boolean; open: (id: string) => void }) {
  const { id } = task;
  const create = useCreateTask(ws, task.listId);
  const { mutate, isPending } = usePersonal(ws);
  const current = useWork(ws).data?.find((t) => t.id === id);
  const [date, setDate] = useState('');
  useEffect(() => {
    mutate({ id, opened: true });
  }, [id, mutate, ws]);
  const duplicate = () => {
    const { listId, parentTaskId, description, assigneeIds, dueDate, priority, timeEstimate, tagIds, customValues } = task;
    create.mutate(
      {
        listId,
        parentTaskId,
        title: ('Copy of ' + task.title).slice(0, 500),
        description,
        assigneeIds,
        dueDate,
        priority,
        timeEstimate,
        tagIds,
        customValues,
        checklist: task.checklist.map(({ text }) => ({ text, done: false })),
      },
      { onSuccess: (r) => open(r.task.id) },
    );
  };
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return (
    <div className="work-tools">
      <button className="btn small ghost" disabled={isPending} aria-pressed={!!current?.favorite} onClick={() => mutate({ id, favorite: !current?.favorite })}>
        {current?.favorite ? '★ Favorite' : '☆ Favorite'}
      </button>
      {canCreate && (
        <button className="btn small ghost" title="Copy task details and reset checklist" disabled={create.isPending} onClick={duplicate}>
          Duplicate
        </button>
      )}
      <details key={current?.remindAt ?? 'none'}>
        <summary className="btn small">{current?.remindAt ? 'Reminder · ' + new Date(current.remindAt).toLocaleString() : 'Remind me'}</summary>
        <div className="work-tools">
          <button className="btn small" onClick={() => mutate({ id, remindAt: tomorrow.toISOString() })}>
            Tomorrow at 9 AM
          </button>
          <input aria-label="Reminder time" type="datetime-local" min={localDay() + 'T00:00'} value={date} onChange={(e) => setDate(e.target.value)} />
          <button
            className="btn small primary"
            disabled={!date || Date.parse(date) <= Date.now() || isPending}
            onClick={() => mutate({ id, remindAt: new Date(date).toISOString() })}
          >
            Set
          </button>
          {current?.remindAt && (
            <button className="btn small" onClick={() => mutate({ id, remindAt: null })}>
              Clear
            </button>
          )}
          <small className="muted">Private reminder in Drippy, in your local time.</small>
        </div>
      </details>
    </div>
  );
}

export function Checklist({ items, disabled, save }: { items: Task['checklist']; disabled: boolean; save: (items: Task['checklist']) => void }) {
  const [text, setText] = useState('');
  if (!items.length && disabled) return null;
  return (
    <section className="panel-section">
      <h3>
        Checklist · {items.filter((i) => i.done).length}/{items.length}
      </h3>
      {items.map((item, i) => (
        <div className="work-tools" key={i}>
          <label className="grow">
            <input
              type="checkbox"
              checked={item.done}
              disabled={disabled}
              onChange={() => save(items.map((v, j) => (j === i ? { ...v, done: !v.done } : v)))}
            />{' '}
            {item.done ? <s>{item.text}</s> : item.text}
          </label>
          {!disabled && (
            <button className="icon-btn" aria-label={'Remove ' + item.text} onClick={() => save(items.filter((_, j) => j !== i))}>
              ×
            </button>
          )}
        </div>
      ))}
      {!disabled && items.length < 200 && (
        <form
          className="work-tools"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) {
              save([...items, { text: text.trim(), done: false }]);
              setText('');
            }
          }}
        >
          <input className="grow" placeholder="Add checklist item" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn small" disabled={!text.trim()}>
            Add
          </button>
        </form>
      )}
    </section>
  );
}
