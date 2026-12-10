import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, type Member, type TimeEntry } from '../lib/api.ts';
import { formatClock, formatDuration, parseDuration, taskTimeKey, useElapsed, useTimer } from '../lib/time.ts';

/**
 * Time on one task: a start/stop timer, time logged by hand, and the total.
 * Only workspace members see it; client guests don't.
 */
export function TimeTracking({ ws, taskId, members, myId, canManageAll }: { ws: string; taskId: string; members: Member[]; myId?: string; canManageAll: boolean }) {
  const qc = useQueryClient();
  const { timer, start, stop } = useTimer(ws);
  const q = useQuery({
    queryKey: taskTimeKey(ws, taskId),
    queryFn: () => get<{ entries: TimeEntry[]; totalSeconds: number }>(`/w/${ws}/tasks/${taskId}/time`),
  });
  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [spentOn, setSpentOn] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [error, setError] = useState('');

  const runningHere = timer?.taskId === taskId;
  const elapsed = useElapsed(runningHere ? timer.startedAt : null);
  const nameOf = (id: string | null) => members.find((m) => m.userId === id)?.name ?? 'Former member';
  const refresh = () => {
    qc.invalidateQueries({ queryKey: taskTimeKey(ws, taskId) });
    qc.invalidateQueries({ queryKey: ['ws', ws, 'tasks'] });
  };

  async function add() {
    const minutes = parseDuration(amount);
    if (!minutes) return setError('Type a time like 45m, 1h 30m or 1:30 (up to 24 hours).');
    setError('');
    await post(`/w/${ws}/tasks/${taskId}/time`, { minutes, spentOn, note: note.trim() || undefined });
    setAdding(false);
    setAmount('');
    setNote('');
    refresh();
  }
  const remove = (id: string) => del(`/w/${ws}/time/${id}`).then(refresh);

  const entries = q.data?.entries ?? [];
  // The server's total counts a running timer up to when it answered; keep it ticking here.
  const stopped = entries.filter((e) => !e.running).reduce((s, e) => s + (e.seconds ?? 0), 0);
  const othersRunning = entries.filter((e) => e.running && !(runningHere && e.userId === myId));
  const total = stopped + (runningHere ? elapsed : 0) + othersRunning.reduce((s, e) => s + Math.max(0, Math.floor((Date.now() - new Date(e.startedAt!).getTime()) / 1000)), 0);

  return (
    <section className="panel-section">
      <h3>
        Time {total > 0 && <span className="muted small">{formatDuration(total)} total</span>}
      </h3>
      <div className="time-actions">
        {runningHere ? (
          <button className="btn small timer-on" onClick={stop}>
            ■ Stop {formatClock(elapsed)}
          </button>
        ) : (
          <button className="btn small" onClick={() => start(taskId)} title={timer ? `Stops the timer on "${timer.task.title}"` : undefined}>
            ▶ Start timer
          </button>
        )}
        {!adding && (
          <button className="btn small ghost" onClick={() => setAdding(true)}>
            + Add time
          </button>
        )}
      </div>
      {adding && (
        <div className="time-add">
          <input autoFocus placeholder="1h 30m" value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Time spent" />
          <input type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} aria-label="Day" />
          <input className="grow" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <button className="btn small primary" onClick={add}>
            Add
          </button>
          <button className="btn small ghost" onClick={() => (setAdding(false), setError(''))}>
            Cancel
          </button>
          {error && <p className="error small">{error}</p>}
        </div>
      )}
      {entries.map((e) => (
        <div key={e.id} className="time-entry">
          <span className="time-amount">{e.running ? 'running' : formatDuration(e.seconds ?? 0)}</span>
          <span className="muted small">
            {nameOf(e.userId)} · {new Date(`${e.spentOn}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
          </span>
          <span className="ellipsis grow small">{e.note}</span>
          {!e.running && (e.userId === myId || canManageAll) && (
            <button className="icon-btn" title="Remove" aria-label="Remove this time" onClick={() => remove(e.id)}>
              ×
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

/** The running timer, shown in the sidebar and the phone top bar; tap the title to open the task. */
export function TimerPill({ ws, onOpen }: { ws: string; onOpen: (listId: string, taskId: string) => void }) {
  const { timer, stop } = useTimer(ws);
  const elapsed = useElapsed(timer?.startedAt);
  if (!timer) return null;
  return (
    <div className="timer-pill">
      <button className="timer-task ellipsis" onClick={() => onOpen(timer.task.listId, timer.task.id)} title={timer.task.title}>
        <span className="timer-dot" /> {formatClock(elapsed)} · {timer.task.title}
      </button>
      <button className="icon-btn" onClick={stop} title="Stop timer" aria-label="Stop timer">
        ■
      </button>
    </div>
  );
}
