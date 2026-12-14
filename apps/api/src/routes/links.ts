import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ilike, inArray, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { createTaskLinkSchema, normalizeTaskKey, taskSearchSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { taskLinks, tasks } from '../db/schema.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { listMeta } from '../data/meta.ts';
import { record } from '../data/activity.ts';
import { describeLinks, visibleTaskIds, wouldLoop } from '../data/links.ts';
import { taskIdForKey } from '../data/taskkeys.ts';
import { loadTask, requireTaskWrite } from './tasks.ts';

const idParam = z.object({ id: z.uuid() });

export function linkRoutes(app: FastifyInstance) {
  /** A task's links: blocked by, blocking, related. */
  app.get('/w/:ws/tasks/:id/links', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    await loadTask(a, id);
    return { links: await describeLinks(a, id) };
  });

  /**
   * Links this task to another one the caller can see. `blocked_by`: the
   * other task blocks this one; `blocking`: this one blocks the other.
   */
  app.post('/w/:ws/tasks/:id/links', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const body = parse(createTaskLinkSchema, req.body);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.edit');
    const other = await loadTask(a, body.taskId);
    if (other.id === task.id) throw badRequest('A task cannot be linked to itself');
    const meta = await listMeta(a.ws, task.listId);
    if (!meta.drips.dependencies) throw badRequest('Turn on the Dependencies Drip for this Space first');

    const [fromTaskId, toTaskId, kind] =
      body.kind === 'blocked_by'
        ? [other.id, task.id, 'blocks' as const]
        : body.kind === 'blocking'
          ? [task.id, other.id, 'blocks' as const]
          : ([task.id, other.id].sort() as [string, string]).concat('relates') as [string, string, 'relates'];

    const existing = await a.ws.one(taskLinks, and(eq(taskLinks.fromTaskId, fromTaskId), eq(taskLinks.toTaskId, toTaskId), eq(taskLinks.kind, kind))!);
    if (existing) return { link: existing };
    if (kind === 'blocks' && (await wouldLoop(a.ws, fromTaskId, toTaskId)))
      throw conflict('That would make the tasks wait on each other in a loop');

    const link = await a.ws.insert(taskLinks, { fromTaskId, toTaskId, kind, createdBy: a.userId });
    await record(a, { objectType: 'task', objectId: task.id, action: 'linked_task', change: { kind: body.kind, taskId: other.id } }, 'task');
    await record(a, { objectType: 'task', objectId: other.id, action: 'linked_task', change: { kind: mirror(body.kind), taskId: task.id } }, 'task');
    return { link };
  });

  /** Removes a link. Needs edit rights on one of the two tasks, and sight of it. */
  app.delete('/w/:ws/task-links/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const link = await a.ws.one(taskLinks, eq(taskLinks.id, id));
    if (!link) throw notFound();
    const ends = await a.ws.select(tasks, { where: inArray(tasks.id, [link.fromTaskId, link.toTaskId]) });
    const visible = await visibleTaskIds(a, ends);
    if (!visible.size) throw notFound();
    const editable = ends.filter((t) => visible.has(t.id)).some((t) => {
      try {
        requireTaskWrite(a, t.listId, 'tasks.edit');
        return true;
      } catch {
        return false;
      }
    });
    if (!editable) throw forbidden();
    await a.ws.delete(taskLinks, eq(taskLinks.id, id));
    for (const t of ends) await record(a, { objectType: 'task', objectId: t.id, action: 'unlinked_task', change: { linkId: id } }, 'task');
    return { ok: true };
  });

  /** Tasks the caller can see, by task ID or by words in the title. For pickers. */
  app.get('/w/:ws/tasks/search', async (req) => {
    const a = await access(req);
    const { q, limit } = parse(taskSearchSchema, req.query);
    const visibleLists = a.visibleListIds ? [...a.visibleListIds] : null;
    if (visibleLists && !visibleLists.length) return { tasks: [] };
    const inView: SQL | undefined = visibleLists ? inArray(tasks.listId, visibleLists) : undefined;

    const found: (typeof tasks.$inferSelect)[] = [];
    const key = normalizeTaskKey(q);
    if (key) {
      const byKey = await taskIdForKey(a.ws, key);
      if (byKey) found.push(...(await a.ws.select(tasks, { where: and(eq(tasks.id, byKey), inView) })));
    }
    const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const byTitle = await a.ws.select(tasks, {
      where: and(or(ilike(tasks.title, pattern), ilike(tasks.taskKey, pattern)), inView),
      orderBy: [desc(tasks.updatedAt)],
      limit,
    });
    for (const t of byTitle) if (!found.some((f) => f.id === t.id)) found.push(t);
    return {
      tasks: found.slice(0, limit).map((t) => ({ id: t.id, title: t.title, taskKey: t.taskKey, listId: t.listId, statusId: t.statusId, parentTaskId: t.parentTaskId })),
    };
  });
}

function mirror(kind: 'blocked_by' | 'blocking' | 'related') {
  return kind === 'blocked_by' ? 'blocking' : kind === 'blocking' ? 'blocked_by' : 'related';
}
