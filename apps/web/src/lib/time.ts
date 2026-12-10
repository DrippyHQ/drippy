import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, type RunningTimer } from './api.ts';

/** 5400 → "1h 30m"; under a minute → "0m". */
export function formatDuration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const h = Math.floor(m / 60);
  return h ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`;
}

/** A running clock: 754 → "12:34", 3754 → "1:02:34". */
export function formatClock(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** Minutes from what people type: "90", "1h 30m", "1.5h", "1:30", "45m". Null if it doesn't read. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  let minutes: number;
  const clock = /^(\d+):(\d{1,2})$/.exec(t);
  if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2]);
  else if (/^\d+$/.test(t)) minutes = Number(t);
  else {
    const m = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?|s)?)?)?$/.exec(t);
    if (!m || (!m[1] && !m[2])) return null;
    minutes = Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
  }
  minutes = Math.round(minutes);
  return minutes >= 1 && minutes <= 24 * 60 ? minutes : null;
}

export const timerKey = (ws: string) => ['ws', ws, 'timer'] as const;
// Under the task's own key, so live updates that refresh a task refresh its time too.
export const taskTimeKey = (ws: string, taskId: string) => ['ws', ws, 'task', taskId, 'time'] as const;

/** The signed-in person's running timer in this workspace, and ways to start and stop it. */
export function useTimer(ws: string) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: timerKey(ws), queryFn: () => get<{ timer: RunningTimer | null }>(`/w/${ws}/timer`).then((r) => r.timer) });
  const refresh = (taskIds: (string | undefined)[]) => {
    qc.invalidateQueries({ queryKey: timerKey(ws) });
    for (const id of taskIds) if (id) qc.invalidateQueries({ queryKey: taskTimeKey(ws, id) });
    qc.invalidateQueries({ queryKey: ['ws', ws, 'tasks'] });
  };
  return {
    timer: q.data ?? null,
    start: async (taskId: string) => {
      const before = q.data?.taskId;
      await post(`/w/${ws}/tasks/${taskId}/timer`);
      refresh([before, taskId]);
    },
    stop: async () => {
      const before = q.data?.taskId;
      await del(`/w/${ws}/timer`);
      refresh([before]);
    },
  };
}

/** Seconds since a time, ticking once a second. */
export function useElapsed(since: string | null | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  return since ? Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000)) : 0;
}
