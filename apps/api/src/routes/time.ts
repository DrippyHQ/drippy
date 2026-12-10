import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { createTimeEntrySchema, updateTimeEntrySchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { tasks, timeEntries } from '../db/schema.ts';
import type { Access } from '../data/access.ts';
import { forbidden, notFound } from '../lib/errors.ts';
import { record } from '../data/activity.ts';
import { loadTask } from './tasks.ts';

const idParam = z.object({ id: z.uuid() });
type Entry = typeof timeEntries.$inferSelect;

/** Time tracking is for the team: client guests neither see nor log time. */
function requireMember(a: Access) {
  if (a.isGuest) throw forbidden('Time tracking is for workspace members');
}

const today = () => new Date().toISOString().slice(0, 10);
const elapsed = (from: Date) => Math.max(0, Math.round((Date.now() - from.getTime()) / 1000));

function present(e: Entry) {
  return { ...e, running: e.seconds === null };
}

/** The task's entries, newest first, and the total in seconds (a running timer counts up to now). */
async function timeFor(a: Access, taskId: string) {
  const rows = await a.ws.select(timeEntries, { where: eq(timeEntries.taskId, taskId), orderBy: [desc(timeEntries.spentOn), desc(timeEntries.createdAt)] });
  const totalSeconds = rows.reduce((sum, e) => sum + (e.seconds ?? (e.startedAt ? elapsed(e.startedAt) : 0)), 0);
  return { entries: rows.map(present), totalSeconds };
}

/** The caller's running timer with its task's title and List, or null. */
async function runningTimer(a: Access) {
  const [row] = await a.ws.raw
    .select({ entry: timeEntries, title: tasks.title, listId: tasks.listId })
    .from(timeEntries)
    .innerJoin(tasks, and(eq(tasks.workspaceId, timeEntries.workspaceId), eq(tasks.id, timeEntries.taskId)))
    .where(a.ws.inWs(timeEntries, and(eq(timeEntries.userId, a.userId), isNull(timeEntries.seconds))))
    .limit(1);
  return row ? { ...present(row.entry), task: { id: row.entry.taskId, title: row.title, listId: row.listId } } : null;
}

/** Stops the caller's running timer, if any, and records the time on its task. */
async function stopTimer(a: Access) {
  const running = await a.ws.one(timeEntries, and(eq(timeEntries.userId, a.userId), isNull(timeEntries.seconds))!);
  if (!running) return null;
  const seconds = elapsed(running.startedAt!);
  const [stopped] = await a.ws.update(timeEntries, eq(timeEntries.id, running.id), { seconds });
  await record(a, { objectType: 'task', objectId: running.taskId, action: 'time_logged', change: { entryId: running.id, seconds } }, 'task');
  return stopped!;
}

/** An entry the caller may change: their own, or anyone's for people who manage members. */
async function loadOwnEntry(a: Access, id: string) {
  const entry = await a.ws.one(timeEntries, eq(timeEntries.id, id));
  if (!entry) throw notFound('Time entry not found');
  await loadTask(a, entry.taskId);
  if (entry.userId !== a.userId && !a.can('members.manage')) throw forbidden('You can only change your own time');
  return entry;
}

export function timeRoutes(app: FastifyInstance) {
  app.get('/w/:ws/tasks/:id/time', async (req) => {
    const a = await access(req);
    requireMember(a);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    return timeFor(a, task.id);
  });

  /** Logs time by hand. */
  app.post('/w/:ws/tasks/:id/time', async (req) => {
    const a = await access(req);
    requireMember(a);
    const { id } = parse(idParam, req.params);
    const body = parse(createTimeEntrySchema, req.body);
    const task = await loadTask(a, id);
    const entry = await a.ws.insert(timeEntries, {
      taskId: task.id,
      userId: a.userId,
      spentOn: body.spentOn ?? today(),
      seconds: body.minutes * 60,
      note: body.note ?? '',
    });
    await record(a, { objectType: 'task', objectId: task.id, action: 'time_logged', change: { entryId: entry.id, seconds: entry.seconds } }, 'task');
    return timeFor(a, task.id);
  });

  /** Starts a timer on the task, stopping the caller's other timer first. */
  app.post('/w/:ws/tasks/:id/timer', async (req) => {
    const a = await access(req);
    requireMember(a);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    const current = await runningTimer(a);
    if (current?.taskId === task.id) return { timer: current };
    await stopTimer(a);
    await a.ws.insert(timeEntries, { taskId: task.id, userId: a.userId, spentOn: today(), startedAt: new Date() });
    return { timer: await runningTimer(a) };
  });

  /** The caller's running timer, for the bar at the top of the app. */
  app.get('/w/:ws/timer', async (req) => {
    const a = await access(req);
    if (a.isGuest) return { timer: null };
    return { timer: await runningTimer(a) };
  });

  app.delete('/w/:ws/timer', async (req) => {
    const a = await access(req);
    requireMember(a);
    const stopped = await stopTimer(a);
    return { stopped: stopped ? present(stopped) : null };
  });

  app.patch('/w/:ws/time/:id', async (req) => {
    const a = await access(req);
    requireMember(a);
    const { id } = parse(idParam, req.params);
    const body = parse(updateTimeEntrySchema, req.body);
    const entry = await loadOwnEntry(a, id);
    await a.ws.update(timeEntries, eq(timeEntries.id, entry.id), {
      ...(body.minutes !== undefined && entry.seconds !== null ? { seconds: body.minutes * 60 } : {}),
      ...(body.spentOn !== undefined ? { spentOn: body.spentOn } : {}),
      ...(body.note !== undefined ? { note: body.note } : {}),
    });
    return timeFor(a, entry.taskId);
  });

  app.delete('/w/:ws/time/:id', async (req) => {
    const a = await access(req);
    requireMember(a);
    const { id } = parse(idParam, req.params);
    const entry = await loadOwnEntry(a, id);
    await a.ws.delete(timeEntries, eq(timeEntries.id, entry.id));
    await record(a, { objectType: 'task', objectId: entry.taskId, action: 'time_removed', change: { entryId: entry.id, seconds: entry.seconds } }, 'task');
    return timeFor(a, entry.taskId);
  });
}
