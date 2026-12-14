import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, type TimeEntry } from '../lib/api.ts';
import { keys, useSession } from '../lib/queries.ts';
import { parseDuration } from '@drippy/shared';

function durationLabel(seconds: number) {
  if (seconds <= 0) return '0m';
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const secs = seconds % 60;
  return `${hours ? `${hours}h ` : ''}${minutes ? `${minutes}m ` : ''}${hours || minutes ? '' : `${secs}s`}`.trim();
}

export function TimeTrackingPanel({ ws, taskId, canEdit, canManageMembers, enabled }: { ws: string; taskId: string; canEdit: boolean; canManageMembers: boolean; enabled: boolean }) {
  const qc = useQueryClient();
  const session = useSession();
  const [now, setNow] = useState(Date.now());
  const [duration, setDuration] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const queryKey = [...keys.task(ws, taskId), 'time'];
  const query = useQuery({ queryKey, queryFn: () => get<{ entries: TimeEntry[]; totalSeconds: number }>(`/w/${ws}/tasks/${taskId}/time`) });
  const entries = query.data?.entries ?? [];
  const active = entries.find((e) => e.userId === session.data?.user.id && e.startedAt && !e.endedAt);

  useEffect(() => {
    if (!entries.some((e) => e.startedAt && !e.endedAt)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [entries]);

  async function mutate(path: string, body?: unknown, method: 'POST' | 'DELETE' = 'POST'): Promise<boolean> {
    setError('');
    try {
      if (method === 'DELETE') await del(path);
      else await post(path, body ?? {});
      await qc.invalidateQueries({ queryKey });
      await qc.invalidateQueries({ queryKey: keys.task(ws, taskId) });
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  async function addManual() {
    try {
      const minutes = parseDuration(duration);
      if (!minutes) throw new Error('Enter a duration greater than zero');
      if (await mutate(`/w/${ws}/tasks/${taskId}/time-entries`, { durationSeconds: minutes * 60, description })) {
        setDuration('');
        setDescription('');
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const totalSeconds = (query.data?.totalSeconds ?? 0) + entries.reduce((sum, e) => {
    if (e.startedAt && !e.endedAt) return sum + Math.max(0, Math.floor((now - new Date(e.startedAt).getTime()) / 1000));
    return sum;
  }, 0);

  if (!enabled && entries.length === 0) return null;

  return (
    <section className="panel-section time-tracking">
      <div className="time-heading"><h3>Time tracked</h3><b>{durationLabel(totalSeconds) || '0m'}</b></div>
      {canEdit && (enabled || active) && <div className="timer-actions">
        {active ? <button className="btn small primary" onClick={() => mutate(`/w/${ws}/tasks/${taskId}/timer/stop`)}>■ Stop timer · {durationLabel(Math.max(0, Math.floor((now - new Date(active.startedAt!).getTime()) / 1000)))}</button> : enabled ? <button className="btn small" onClick={() => mutate(`/w/${ws}/tasks/${taskId}/timer/start`)}>▶ Start timer</button> : null}
      </div>}
      {canEdit && enabled && <div className="manual-time-form">
        <input aria-label="Time spent" placeholder="Time, e.g. 1h 30m" value={duration} onChange={(e) => setDuration(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addManual()} />
        <input aria-label="Work description" placeholder="What did you work on?" value={description} onChange={(e) => setDescription(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addManual()} />
        <button className="btn small" disabled={!duration.trim()} onClick={() => void addManual()}>Add time</button>
      </div>}
      {error && <p className="error small">{error}</p>}
      {query.error && <p className="error small">{(query.error as Error).message}</p>}
      {entries.length > 0 && <div className="time-entry-list">{entries.map((entry) => {
        const seconds = entry.startedAt && !entry.endedAt ? Math.max(0, Math.floor((now - new Date(entry.startedAt).getTime()) / 1000)) : entry.durationSeconds;
        return <div className="time-entry" key={entry.id}>
          <span className="time-entry-icon">{entry.startedAt && !entry.endedAt ? '◉' : '◷'}</span>
          <span className="grow"><b>{entry.user?.name ?? 'Former member'}</b>{entry.description && <span className="muted"> · {entry.description}</span>}</span>
          <span className="mono small">{durationLabel(seconds)}</span>
          {canEdit && (entry.userId === session.data?.user.id || canManageMembers) && (!entry.startedAt || entry.endedAt) && <button className="icon-btn" title="Delete time entry" onClick={() => mutate(`/w/${ws}/time-entries/${entry.id}`, undefined, 'DELETE')}>×</button>}
        </div>;
      })}</div>}
    </section>
  );
}
