import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  createTaskSchema,
  missingRequired,
  normalizeTaskKey,
  taskListLinkSchema,
  updateTaskSchema,
  validateFieldValue,
  type FieldType,
  type Permission,
} from '@drippy/shared';
import { access, parse } from '../server.ts';
import { activity, comments, lists, members, statuses, taskLists, tasks } from '../db/schema.ts';
import { between, atEnd } from '../lib/position.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { listMeta, remapTaskStatuses } from '../data/meta.ts';
import { record } from '../data/activity.ts';
import type { Access } from '../data/access.ts';
import type { Scoped } from '../data/scoped.ts';
import { giveKeys, rekeyAfterMove, taskIdForKey } from '../data/taskkeys.ts';
import { daysBetween, describeLinks, finishedById, openBlockers, shiftDate, visibleTaskIds, waitingOn } from '../data/links.ts';

const idParam = z.object({ id: z.uuid() });
type TaskRow = typeof tasks.$inferSelect;

/**
 * Members need the permission; guests need an editable share on the List
 * (their role decides nothing else about tasks).
 */
export function requireTaskWrite(a: Access, listId: string, perm: Permission) {
  if (a.isGuest) {
    if (perm === 'tasks.delete') throw forbidden();
    a.requireList(listId, 'edit');
  } else {
    a.requireList(listId, 'read');
    a.require(perm);
  }
}

/** A task the caller can see: its home List, or any List it also appears in. */
export async function loadTask(a: Access, id: string): Promise<TaskRow> {
  const task = await a.ws.one(tasks, eq(tasks.id, id));
  if (!task) throw notFound('Task not found');
  if (a.canSeeList(task.listId)) return task;
  const links = await a.ws.select(taskLists, { where: eq(taskLists.taskId, id) });
  if (links.some((l) => a.canSeeList(l.listId))) return task;
  throw notFound('Task not found');
}

async function cleanCustomValues(
  meta: Awaited<ReturnType<typeof listMeta>>,
  incoming: Record<string, unknown>,
  current: Record<string, unknown> = {},
) {
  const fields = new Map(meta.fields.map((f) => [f.id, f]));
  const out = { ...current };
  for (const [fieldId, raw] of Object.entries(incoming)) {
    const field = fields.get(fieldId);
    if (!field) throw badRequest(`Unknown field ${fieldId}`);
    let value: unknown;
    try {
      value = validateFieldValue(field.type as FieldType, field.config, raw);
    } catch {
      throw badRequest(`Invalid value for "${field.name}"`);
    }
    if (value === null) delete out[fieldId];
    else out[fieldId] = value;
  }
  return out;
}

/** Refuses the change when a required field (of the task's List) has no value. */
function requireFilled(meta: Awaited<ReturnType<typeof listMeta>>, values: Record<string, unknown>, when: string) {
  if (!meta.drips.custom_fields) return;
  const missing = missingRequired(meta.fields, values);
  if (missing.length) throw badRequest(`Fill in ${missing.map((f) => `"${f.name}"`).join(', ')} ${when}`);
}

/**
 * A task can't be finished (moved to a done or closed status) while a task
 * blocking it is still open. Tasks the caller can't see are not named.
 */
async function requireUnblocked(a: Access, meta: Awaited<ReturnType<typeof listMeta>>, taskId: string, statusId: string) {
  if (!meta.drips.dependencies) return;
  const category = meta.statuses.find((s) => s.id === statusId)?.category;
  if (category !== 'done' && category !== 'closed') return;
  const open = (await openBlockers(a.ws, [taskId])).get(taskId) ?? [];
  if (!open.length) return;
  const visible = await visibleTaskIds(a, open);
  const named = open.filter((b) => visible.has(b.id)).map((b) => (b.taskKey ? `${b.taskKey} "${b.title}"` : `"${b.title}"`));
  const hidden = open.length - named.length;
  if (hidden) named.push(hidden === 1 ? "1 task you can't see" : `${hidden} tasks you can't see`);
  throw conflict(`Blocked by ${open.length === 1 ? 'an open task' : `${open.length} open tasks`}: ${named.join(', ')}. Finish ${open.length === 1 ? 'it' : 'them'} first.`);
}

/**
 * Moves the due dates of every unfinished task waiting on `taskId` (directly
 * or through others) by `days`. Tasks without a due date are left alone.
 */
async function rescheduleWaiting(a: Access, taskId: string, days: number): Promise<string[]> {
  if (!days) return [];
  const ids = [...(await waitingOn(a.ws, taskId))];
  if (!ids.length) return [];
  const rows = await a.ws.select(tasks, { where: inArray(tasks.id, ids) });
  const finished = await finishedById(a.ws, rows);
  const moved: string[] = [];
  for (const t of rows) {
    if (!t.dueDate || finished.get(t.id)) continue;
    const dueDate = shiftDate(t.dueDate, days);
    await a.ws.update(tasks, eq(tasks.id, t.id), { dueDate, updatedAt: new Date() });
    await record(a, { objectType: 'task', objectId: t.id, action: 'rescheduled', change: { dueDate, days, because: taskId } }, 'task');
    moved.push(t.id);
  }
  return moved;
}

async function checkAssignees(ws: Scoped, ids: string[] | undefined) {
  if (!ids?.length) return;
  const found = await ws.select(members, { where: inArray(members.userId, ids) });
  if (found.length !== new Set(ids).size) throw badRequest('Assignees must be members of this workspace');
}

/** Position from neighbours in the same List: after `afterId`, before `beforeId`. */
async function positionFor(ws: Scoped, listId: string, afterId?: string | null, beforeId?: string | null, parentTaskId?: string | null) {
  const posOf = async (id: string | null | undefined) => {
    if (!id) return null;
    const t = await ws.one(tasks, and(eq(tasks.id, id), eq(tasks.listId, listId))!);
    return t?.position ?? null;
  };
  if (afterId || beforeId) return between(await posOf(afterId), await posOf(beforeId));
  const [last] = await ws.select(tasks, {
    where: and(eq(tasks.listId, listId), parentTaskId ? eq(tasks.parentTaskId, parentTaskId) : isNull(tasks.parentTaskId)),
    orderBy: [desc(tasks.position)],
    limit: 1,
  });
  return atEnd(last?.position);
}

export function taskRoutes(app: FastifyInstance) {
  /** Every task in a List (with subtasks), plus tasks linked into it. */
  app.get('/w/:ws/lists/:id/tasks', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    await a.loadList(id, 'read');
    const home = await a.ws.select(tasks, { where: eq(tasks.listId, id), orderBy: [tasks.position] });
    const links = await a.ws.select(taskLists, { where: eq(taskLists.listId, id), orderBy: [taskLists.position] });
    const linked = links.length ? await a.ws.select(tasks, { where: inArray(tasks.id, links.map((l) => l.taskId)) }) : [];
    const linkPos = new Map(links.map((l) => [l.taskId, l.position]));
    const counts = home.length
      ? await a.ws.raw
          .select({ taskId: comments.taskId })
          .from(comments)
          .where(a.ws.inWs(comments, inArray(comments.taskId, home.map((t) => t.id))))
      : [];
    const commentCount = new Map<string, number>();
    for (const c of counts) commentCount.set(c.taskId, (commentCount.get(c.taskId) ?? 0) + 1);
    // How many open tasks each one waits on, for the "Blocked" badge.
    const blockers = await openBlockers(a.ws, [...home, ...linked].map((t) => t.id));
    const blockedBy = (id: string) => blockers.get(id)?.length ?? 0;
    return {
      tasks: [
        ...home.map((t) => ({ ...t, linked: false, commentCount: commentCount.get(t.id) ?? 0, blockedBy: blockedBy(t.id) })),
        ...linked.map((t) => ({ ...t, position: linkPos.get(t.id) ?? t.position, linked: true, commentCount: 0, blockedBy: blockedBy(t.id) })),
      ],
    };
  });

  /** Finds a task by its ID ("MKT-42"), current or old. */
  app.get('/w/:ws/tasks/key/:key', async (req) => {
    const a = await access(req);
    const { key } = parse(z.object({ key: z.string().max(40) }), req.params);
    const normal = normalizeTaskKey(key);
    const taskId = normal ? await taskIdForKey(a.ws, normal) : null;
    if (!taskId) throw notFound('Task not found');
    return { task: await loadTask(a, taskId) };
  });

  /** One task with its subtasks, comments, history and the Lists it is in. */
  app.get('/w/:ws/tasks/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    const [subtasks, commentRows, history, links, taskLinkViews] = await Promise.all([
      a.ws.select(tasks, { where: eq(tasks.parentTaskId, id), orderBy: [tasks.position] }),
      a.ws.select(comments, { where: eq(comments.taskId, id), orderBy: [comments.createdAt] }),
      a.ws.select(activity, {
        where: and(eq(activity.objectType, 'task'), eq(activity.objectId, id)),
        orderBy: [desc(activity.createdAt)],
        limit: 50,
      }),
      a.ws.select(taskLists, { where: eq(taskLists.taskId, id) }),
      describeLinks(a, id),
    ]);
    return {
      task,
      links: taskLinkViews,
      subtasks,
      comments: commentRows,
      activity: history,
      alsoInListIds: links.map((l) => l.listId).filter((l) => a.canSeeList(l)),
    };
  });

  app.post('/w/:ws/tasks', async (req) => {
    const a = await access(req);
    const body = parse(createTaskSchema, req.body);
    requireTaskWrite(a, body.listId, 'tasks.create');
    const meta = await listMeta(a.ws, body.listId);

    const parentTaskId = body.parentTaskId ?? null;
    if (parentTaskId) {
      if (!meta.drips.subtasks) throw badRequest('Subtasks are turned off in this Space');
      const parent = await a.ws.one(tasks, eq(tasks.id, parentTaskId));
      if (!parent || parent.listId !== body.listId) throw badRequest('Parent task must be in the same List');
      if (parent.parentTaskId) throw badRequest('Subtasks cannot have their own subtasks');
    }
    const statusId = body.statusId ?? meta.statuses.find((s) => s.category !== 'closed')?.id;
    if (!statusId || !meta.statuses.some((s) => s.id === statusId)) throw badRequest('Status does not belong to this List');
    await checkAssignees(a.ws, body.assigneeIds);
    const customValues = await cleanCustomValues(meta, body.customValues ?? {});
    requireFilled(meta, customValues, 'to create a task here');

    const task = await a.ws.insert(tasks, {
      listId: body.listId,
      parentTaskId,
      title: body.title,
      description: body.description ?? '',
      statusId,
      priority: body.priority ?? null,
      dueDate: body.dueDate ?? null,
      timeEstimate: body.timeEstimate ?? null,
      assigneeIds: body.assigneeIds ?? [],
      customValues,
      position: await positionFor(a.ws, body.listId, body.afterId, body.beforeId, parentTaskId),
      createdBy: a.userId,
    });
    await giveKeys(a.ws, meta.list.spaceId, [task.id]);
    const created = (await a.ws.one(tasks, eq(tasks.id, task.id)))!;
    await record(a, { objectType: 'task', objectId: task.id, action: 'created', change: { title: task.title } }, 'task');
    return { task: created };
  });

  app.patch('/w/:ws/tasks/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const body = parse(updateTaskSchema, req.body);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.edit');

    const moving = body.listId && body.listId !== task.listId;
    const listId = moving ? body.listId! : task.listId;
    if (moving) {
      if (task.parentTaskId) throw badRequest('Move the parent task instead');
      requireTaskWrite(a, listId, 'tasks.edit');
    }
    const meta = await listMeta(a.ws, listId);

    const patch: Partial<typeof tasks.$inferInsert> = { updatedAt: new Date() };
    const change: Record<string, unknown> = {};
    for (const k of ['title', 'description', 'priority', 'dueDate', 'timeEstimate', 'assigneeIds'] as const) {
      if (body[k] !== undefined) {
        (patch as Record<string, unknown>)[k] = body[k];
        change[k] = body[k];
      }
    }
    if (body.assigneeIds) await checkAssignees(a.ws, body.assigneeIds);
    if (body.statusId) {
      if (!meta.statuses.some((s) => s.id === body.statusId)) throw badRequest('Status does not belong to this List');
      patch.statusId = body.statusId;
      change.statusId = body.statusId;
    } else if (moving && !meta.statuses.some((s) => s.id === task.statusId)) {
      // Closest match in the new List: same name, then same category (a closed task stays closed).
      const old = await a.ws.one(statuses, eq(statuses.id, task.statusId));
      patch.statusId = (
        meta.statuses.find((s) => old && s.name.toLowerCase() === old.name.toLowerCase()) ??
        meta.statuses.find((s) => old && s.category === old.category) ??
        meta.statuses[0]!
      ).id;
    }
    if (body.customValues) {
      patch.customValues = await cleanCustomValues(meta, body.customValues, task.customValues);
      change.customValues = body.customValues;
    }
    if (patch.statusId && patch.statusId !== task.statusId && body.statusId) {
      requireFilled(meta, patch.customValues ?? task.customValues, 'before changing the status');
      await requireUnblocked(a, meta, id, patch.statusId);
    }
    if (moving) {
      patch.listId = listId;
      change.listId = listId;
    }
    if (moving || body.afterId !== undefined || body.beforeId !== undefined) {
      patch.position = await positionFor(a.ws, listId, body.afterId, body.beforeId, task.parentTaskId);
    }

    const fromSpaceId = moving ? (await a.ws.one(lists, eq(lists.id, task.listId)))?.spaceId : undefined;
    const updated = await a.ws.tx(async (ws) => {
      const [row] = await ws.update(tasks, eq(tasks.id, id), patch);
      if (moving) {
        // Subtasks travel with their parent.
        const subs = await ws.update(tasks, eq(tasks.parentTaskId, id), { listId });
        await ws.delete(taskLists, and(eq(taskLists.taskId, id), eq(taskLists.listId, listId))!);
        // A new Space means new task IDs (or none); the old ones keep resolving.
        if (fromSpaceId !== meta.list.spaceId) {
          await rekeyAfterMove(ws, meta.list.spaceId, [id, ...subs.map((s) => s.id)]);
          return (await ws.one(tasks, eq(tasks.id, id)))!;
        }
      }
      return row!;
    });
    if (moving) {
      // Subtasks may now carry statuses from the old List.
      await remapTaskStatuses(a.ws, [listId]);
    }
    if (Object.keys(change).length) {
      await record(a, { objectType: 'task', objectId: id, action: 'updated', change }, 'task');
    } else {
      await record(a, { objectType: 'task', objectId: id, action: 'moved' }, 'task');
    }
    const rescheduled =
      body.dueDate && task.dueDate && body.dueDate !== task.dueDate && meta.drips.dependencies && meta.dripSettings.dependencies.reschedule
        ? await rescheduleWaiting(a, id, daysBetween(task.dueDate, body.dueDate))
        : [];
    return { task: updated, rescheduled };
  });

  app.delete('/w/:ws/tasks/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.delete');
    await a.ws.delete(tasks, eq(tasks.id, id));
    await record(a, { objectType: 'task', objectId: id, action: 'deleted', change: { title: task.title } }, 'task');
    return { ok: true };
  });

  /** Shows a task in another List too (the "Tasks in several Lists" Drip). */
  app.post('/w/:ws/tasks/:id/lists', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const { listId } = parse(taskListLinkSchema, req.body);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.edit');
    requireTaskWrite(a, listId, 'tasks.edit');
    if (listId === task.listId) throw badRequest('The task already lives in this List');
    if (task.parentTaskId) throw badRequest('Subtasks stay with their parent');
    const target = await a.ws.one(lists, eq(lists.id, listId));
    if (!target) throw notFound('List not found');
    const meta = await listMeta(a.ws, listId);
    if (!meta.drips.multi_list) throw badRequest('Turn on the "Tasks in several Lists" Drip for that Space first');
    const [last] = await a.ws.select(taskLists, { where: eq(taskLists.listId, listId), orderBy: [desc(taskLists.position)], limit: 1 });
    const existing = await a.ws.one(taskLists, and(eq(taskLists.taskId, id), eq(taskLists.listId, listId))!);
    if (!existing) await a.ws.insert(taskLists, { taskId: id, listId, position: atEnd(last?.position) });
    await record(a, { objectType: 'task', objectId: id, action: 'linked', change: { listId } }, 'task');
    return { ok: true };
  });

  app.delete('/w/:ws/tasks/:id/lists/:listId', async (req) => {
    const a = await access(req);
    const { id, listId } = parse(z.object({ id: z.uuid(), listId: z.uuid() }), req.params);
    const task = await loadTask(a, id);
    requireTaskWrite(a, listId, 'tasks.edit');
    const removed = await a.ws.delete(taskLists, and(eq(taskLists.taskId, task.id), eq(taskLists.listId, listId))!);
    if (!removed.length) throw notFound();
    await record(a, { objectType: 'task', objectId: id, action: 'unlinked', change: { listId } }, 'task');
    return { ok: true };
  });
}
