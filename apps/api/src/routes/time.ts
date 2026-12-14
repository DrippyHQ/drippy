import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createTimeEntrySchema, startTimerSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { taskLists, timeEntries, users } from '../db/schema.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { listMeta } from '../data/meta.ts';
import { record } from '../data/activity.ts';
import { loadTask, requireTaskWrite } from './tasks.ts';

const idParam = z.object({ id: z.uuid() });

async function requireTimeWrite(a: Awaited<ReturnType<typeof access>>, task: { id: string; listId: string }) {
  if (!a.isGuest || a.canSeeList(task.listId)) {
    requireTaskWrite(a, task.listId, 'tasks.edit');
    return;
  }
  const links = await a.ws.select(taskLists, { where: eq(taskLists.taskId, task.id) });
  const editable = links.find((link) => a.editableListIds?.has(link.listId));
  if (!editable) {
    a.requireList(task.listId, 'edit');
    return;
  }
  a.requireList(editable.listId, 'edit');
}

export function timeRoutes(app: FastifyInstance) {
  app.get('/w/:ws/tasks/:id/time', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    const [rows, totals] = await Promise.all([a.ws.raw
      .select({ entry: timeEntries, user: users })
      .from(timeEntries)
      .innerJoin(users, eq(users.id, timeEntries.userId))
      .where(and(a.ws.inWs(timeEntries), eq(timeEntries.taskId, id)))
      .orderBy(desc(timeEntries.createdAt))
      .limit(200),
      a.ws.raw.select({ total: sql<number>`coalesce(sum(${timeEntries.durationSeconds}), 0)::int` })
        .from(timeEntries)
        .where(and(a.ws.inWs(timeEntries), eq(timeEntries.taskId, id))),
    ]);
    return { entries: rows.map(({ entry, user }) => ({ ...entry, user: { id: user.id, name: user.name } })), totalSeconds: totals[0]?.total ?? 0 };
  });

  app.post('/w/:ws/tasks/:id/time-entries', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    await requireTimeWrite(a, task);
    if (!(await listMeta(a.ws, task.listId)).drips.time_tracking) throw badRequest('Time tracking is turned off in this Space');
    const body = parse(createTimeEntrySchema, req.body);
    const entry = await a.ws.insert(timeEntries, { taskId: id, userId: a.userId, ...body, startedAt: null, endedAt: null });
    await record(a, { objectType: 'task', objectId: id, action: 'time_logged', change: { entryId: entry.id, durationSeconds: entry.durationSeconds } }, 'task');
    return { entry };
  });

  app.post('/w/:ws/tasks/:id/timer/start', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    await requireTimeWrite(a, task);
    if (!(await listMeta(a.ws, task.listId)).drips.time_tracking) throw badRequest('Time tracking is turned off in this Space');
    const { description } = parse(startTimerSchema, req.body ?? {});
    const active = await a.ws.one(timeEntries, and(eq(timeEntries.userId, a.userId), sql`${timeEntries.startedAt} is not null`, isNull(timeEntries.endedAt))!);
    if (active) throw conflict('Stop your running timer before starting another');
    let entry;
    try {
      entry = await a.ws.insert(timeEntries, { taskId: id, userId: a.userId, description, durationSeconds: 0, startedAt: new Date(), endedAt: null });
    } catch (err) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === '23505') throw conflict('Stop your running timer before starting another');
      throw err;
    }
    await record(a, { objectType: 'task', objectId: id, action: 'timer_started', change: { entryId: entry.id } }, 'task');
    return { entry };
  });

  app.post('/w/:ws/tasks/:id/timer/stop', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    await requireTimeWrite(a, task);
    const active = await a.ws.one(timeEntries, and(eq(timeEntries.taskId, id), eq(timeEntries.userId, a.userId), sql`${timeEntries.startedAt} is not null`, isNull(timeEntries.endedAt))!);
    if (!active) throw notFound('No running timer for this task');
    const endedAt = new Date();
    const durationSeconds = Math.max(1, Math.floor((endedAt.getTime() - active.startedAt!.getTime()) / 1000));
    const [entry] = await a.ws.update(timeEntries, and(eq(timeEntries.id, active.id), isNull(timeEntries.endedAt))!, { endedAt, durationSeconds });
    if (!entry) throw conflict('This timer has already been stopped');
    await record(a, { objectType: 'task', objectId: id, action: 'timer_stopped', change: { entryId: entry.id, durationSeconds } }, 'task');
    return { entry };
  });

  app.delete('/w/:ws/time-entries/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const entry = await a.ws.one(timeEntries, eq(timeEntries.id, id));
    if (!entry) throw notFound('Time entry not found');
    const task = await loadTask(a, entry.taskId);
    await requireTimeWrite(a, task);
    if (entry.userId !== a.userId && !a.can('members.manage')) throw notFound('Time entry not found');
    if (entry.startedAt && !entry.endedAt) throw badRequest('Stop the timer before deleting this entry');
    await a.ws.delete(timeEntries, eq(timeEntries.id, id));
    await record(a, { objectType: 'task', objectId: task.id, action: 'time_deleted', change: { entryId: id } }, 'task');
    return { ok: true };
  });
}
