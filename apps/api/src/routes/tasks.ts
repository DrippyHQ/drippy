import { trashTrees, trash, restoreTree } from '../data/trash.ts';
import type { FastifyInstance } from 'fastify';
import { and, or, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z, ZodError } from 'zod';
import {
  createTaskSchema,
  missingRequired,
  normalizeTaskKey,
  taskListLinkSchema,
  bulkTaskSchema,
  bulkDeleteSchema,
  updateTaskSchema,
  validateFieldValue,
  nextDueDate,
  anchorRecurrence,
  type FieldType,
  type Permission,
} from '@drippy/shared';
import { access, parse } from '../server.ts';
import { activity, attachments, comments, lists, members, personalTasks, spaces, statuses, taskLists, tasks } from '../db/schema.ts';
import { between, atEnd } from '../lib/position.ts';
import { HttpError, badRequest, forbidden, notFound } from '../lib/errors.ts';
import { listMeta, matchStatus, remapTaskStatuses } from '../data/meta.ts';
import { record } from '../data/activity.ts';
import { mentionedUserIds, notify } from '../data/notifications.ts';
import { addFollowers, followerIds } from '../data/followers.ts';
import { dependenciesOf, openBlockerCounts } from '../data/dependencies.ts';
import { timeTotals } from '../data/time.ts';
import { giveKeys, rekeyAfterMove, taskIdForKey } from '../data/taskkeys.ts';
import { ancestorIds, descendantsOf } from '../data/subtasks.ts';
import { checkTagIds } from '../data/tags.ts';
import type { Access } from '../data/access.ts';
import type { Scoped } from '../data/scoped.ts';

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

function requireFilled(meta: Awaited<ReturnType<typeof listMeta>>, values: Record<string, unknown>, when: string) {
  if (!meta.drips.custom_fields) return;
  const missing = missingRequired(meta.fields, values);
  if (missing.length) throw badRequest(`Fill in ${missing.map((f) => `"${f.name}"`).join(', ')} ${when}`);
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

/**
 * A repeating task was just finished: create the next one (with fresh copies
 * of its subtasks) due on the next date, and move the rule to it, so
 * reopening and finishing the old task again does not create a second copy.
 */
async function createNextOccurrence(a: Access, task: TaskRow, meta: Awaited<ReturnType<typeof listMeta>>) {
  const today = new Date().toISOString().slice(0, 10);
  const rule = anchorRecurrence(task.recurrence!, task.dueDate ?? today);
  const open = meta.statuses.find((s) => s.category !== 'done' && s.category !== 'closed') ?? meta.statuses[0]!;
  const position = await positionFor(a.ws, task.listId);
  const next = await a.ws.tx(async (ws) => {
    // Take the rule off the finished task first. If the task was finished twice at
    // once (a double click, two people), only the request that clears it goes on.
    const cleared = await ws.update(tasks, and(eq(tasks.id, task.id), isNotNull(tasks.recurrence))!, { recurrence: null });
    if (!cleared.length) return null;
    const created = await ws.insert(tasks, {
      listId: task.listId,
      title: task.title,
      description: task.description,
      checklist: task.checklist.map(({text}) => ({text, done:false})),
      statusId: open.id,
      priority: task.priority,
      dueDate: nextDueDate(task.dueDate, rule, today),
      assigneeIds: task.assigneeIds,
      customValues: task.customValues,
      tagIds: task.tagIds,
      recurrence: rule,
      timeEstimate: task.timeEstimate,
      position,
      createdBy: a.userId,
    });
    // Fresh copies of the whole subtask tree, parents before children.
    const subs = await descendantsOf(ws, task.id);
    const copyOf = new Map<string, string>([[task.id, created.id]]);
    for (const s of subs) {
      const copy = await ws.insert(tasks, {
        listId: task.listId,
        parentTaskId: copyOf.get(s.parentTaskId!) ?? created.id,
        title: s.title,
        description: s.description,
        checklist: s.checklist.map(({text}) => ({text, done:false})),
        statusId: open.id,
        priority: s.priority,
        assigneeIds: s.assigneeIds,
        customValues: s.customValues,
        tagIds: s.tagIds,
        position: s.position,
        createdBy: a.userId,
      });
      copyOf.set(s.id, copy.id);
    }
    await giveKeys(ws, meta.list.spaceId, [...copyOf.values()]);
    return ws.one(tasks, eq(tasks.id, created.id));
  });
  if (!next) return null;
  await record(a, { objectType: 'task', objectId: next.id, action: 'created', change: { title: next.title, repeatsFrom: task.id } }, 'task');
  await record(a, { objectType: 'task', objectId: task.id, action: 'recurred', change: { nextTaskId: next.id, dueDate: next.dueDate } }, 'task');
  await addFollowers(a.ws, next.id, await followerIds(a.ws, task.id));
  return next;
}

function tagsFor(meta: Awaited<ReturnType<typeof listMeta>>, tagIds: string[]) {
  if (tagIds.length && !meta.drips.tags) throw badRequest('Tags are turned off in this Space');
  return checkTagIds(meta.tags.map((t) => t.id), tagIds);
}

type ListMeta = Awaited<ReturnType<typeof listMeta>>;
type MetaOf = (listId: string) => Promise<ListMeta>;

/** listMeta, remembered for one request, so a bulk change reads each List's settings once. */
function metaMemo(ws: Scoped): MetaOf {
  const seen = new Map<string, Promise<ListMeta>>();
  return (listId) => {
    if (!seen.has(listId)) seen.set(listId, listMeta(ws, listId));
    return seen.get(listId)!;
  };
}

/** One task update with every rule applied: the single PATCH and the bulk route both use it. */
async function updateTask(a: Access, id: string, body: z.infer<typeof updateTaskSchema>, metaOf: MetaOf = metaMemo(a.ws)) {
  const task = await loadTask(a, id);
  requireTaskWrite(a, task.listId, 'tasks.edit');

  const moving = body.listId && body.listId !== task.listId;
  const listId = moving ? body.listId! : task.listId;
  if (moving) {
    if (task.parentTaskId && body.parentTaskId !== null) throw badRequest('Move the parent task instead, or make this a top-level task first');
    requireTaskWrite(a, listId, 'tasks.edit');
  }
  const meta = await metaOf(listId);
  const parentTaskId = body.parentTaskId === undefined ? task.parentTaskId : body.parentTaskId;
  const reparenting = body.parentTaskId !== undefined && body.parentTaskId !== task.parentTaskId;
  if (reparenting && parentTaskId) {
    if (!meta.drips.subtasks) throw badRequest('Subtasks are turned off in this Space');
    if (parentTaskId === id) throw badRequest('A task cannot be its own subtask');
    const parent = await a.ws.one(tasks, eq(tasks.id, parentTaskId));
    if (!parent || parent.listId !== listId) throw badRequest('Parent task must be in the same List');
    if ((await ancestorIds(a.ws, parent)).includes(id)) throw badRequest('A task cannot go under one of its own subtasks');
    if (body.recurrence ?? task.recurrence) throw badRequest('Repeating tasks cannot be subtasks; stop it repeating first');
    const links = await a.ws.select(taskLists, { where: eq(taskLists.taskId, id) });
    if (links.length) throw badRequest('Subtasks stay with their parent; remove this task from its other Lists first');
  }

  const patch: Partial<typeof tasks.$inferInsert> = { updatedAt: new Date() };
  const change: Record<string, unknown> = {};
  if (body.recurrence && parentTaskId) throw badRequest('Subtasks cannot repeat; make the parent task repeat');
  if (body.tagIds) {
    patch.tagIds = tagsFor(meta, body.tagIds);
    change.tagIds = patch.tagIds;
  } else if (moving && meta.list.spaceId !== (await metaOf(task.listId)).list.spaceId) {
    // Tags belong to a Space: keep only the ones the new Space has.
    patch.tagIds = task.tagIds.filter((t) => meta.tags.some((x) => x.id === t));
  }
  if (reparenting) {
    patch.parentTaskId = parentTaskId;
    change.parentTaskId = parentTaskId;
  }
  for (const k of ['checklist', 'title', 'description', 'priority', 'dueDate', 'timeEstimate', 'assigneeIds', 'recurrence'] as const) {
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
    // Keep the task where it was: a status with the same name, then the same category (Closed stays Closed).
    const old = await a.ws.one(statuses, eq(statuses.id, task.statusId));
    patch.statusId = matchStatus(old ?? undefined, meta.statuses).id;
  }
  if (body.customValues) {
    patch.customValues = await cleanCustomValues(meta, body.customValues, task.customValues);
    change.customValues = body.customValues;
  }
  if (body.statusId && body.statusId !== task.statusId) {
    const values = patch.customValues ?? task.customValues;
    requireFilled(meta, values, 'before changing the status');
  }
  if (moving) {
    patch.listId = listId;
    change.listId = listId;
  }
  if (moving || reparenting || body.afterId !== undefined || body.beforeId !== undefined) {
    patch.position = await positionFor(a.ws, listId, body.afterId, body.beforeId, parentTaskId);
  }

  const updated = await a.ws.tx(async (ws) => {
    const [row] = await ws.update(tasks, eq(tasks.id, id), patch);
    if (moving) {
      // Subtasks, at every depth, travel with their parent.
      const subs = await descendantsOf(ws, id);
      if (subs.length) {
        // One statement for the whole tree; tags the new Space lacks fall off.
        const keep = meta.tags.length ? sql`array[${sql.join(meta.tags.map((t) => sql`${t.id}::uuid`), sql`, `)}]` : sql`'{}'::uuid[]`;
        await ws.update(tasks, inArray(tasks.id, subs.map((x) => x.id)), {
          listId,
          tagIds: sql`array(select t from unnest(${tasks.tagIds}) t where t = any(${keep}))` as never,
        });
      }
      await ws.delete(taskLists, and(eq(taskLists.taskId, id), eq(taskLists.listId, listId))!);
      const fromSpaceId = (await ws.one(lists, eq(lists.id, task.listId)))!.spaceId;
      if (fromSpaceId !== meta.list.spaceId) await rekeyAfterMove(ws, meta.list.spaceId, [id, ...subs.map((s) => s.id)]);
    }
    return (await ws.one(tasks, eq(tasks.id, row!.id)))!;
  });
  if (moving) {
    // Subtasks may now carry statuses from the old List.
    await remapTaskStatuses(a.ws, [listId]);
  }
  const newlyMentioned = body.description !== undefined ? mentionedUserIds(body.description).filter((u) => !mentionedUserIds(task.description).includes(u)) : [];
  const newlyAssigned = body.assigneeIds ? updated.assigneeIds.filter((u) => !task.assigneeIds.includes(u)) : [];
  const statusChanged = updated.statusId !== task.statusId && body.statusId !== undefined;
  await addFollowers(a.ws, id, [...newlyAssigned, ...newlyMentioned]);
  await notify(a, updated, [
    { kind: 'mentioned', userIds: newlyMentioned },
    { kind: 'assigned', userIds: newlyAssigned },
    ...(statusChanged
      ? [{
          kind: 'status_changed' as const,
          userIds: await followerIds(a.ws, id),
          data: { statusName: meta.statuses.find((s) => s.id === updated.statusId)?.name },
        }]
      : []),
  ]);
  if (Object.keys(change).length) {
    await record(a, { objectType: 'task', objectId: id, action: 'updated', change }, 'task');
  } else {
    await record(a, { objectType: 'task', objectId: id, action: 'moved' }, 'task');
  }
  const category = (statusId: string) => meta.statuses.find((s) => s.id === statusId)?.category;
  const finished = statusChanged && ['done', 'closed'].includes(category(updated.statusId) ?? '') && !['done', 'closed'].includes(category(task.statusId) ?? '');
  if (finished && updated.recurrence && !updated.parentTaskId) {
    const next = await createNextOccurrence(a, updated, meta);
    return next ? { task: { ...updated, recurrence: null }, nextTask: next } : { task: { ...updated, recurrence: null } };
  }
  return { task: updated };
}

type BulkResult = { id: string; ok: true; task?: TaskRow; nextTask?: TaskRow } | { id: string; ok: false; status: number; error: string };

function failure(id: string, err: unknown): BulkResult {
  if (err instanceof HttpError && err.status < 500) return { id, ok: false, status: err.status, error: err.message };
  if (err instanceof ZodError) return { id, ok: false, status: 400, error: err.message };
  throw err;
}

/** A set of ids with some added and some taken away, order kept. */
function merge(current: string[], add: string[] = [], remove: string[] = []) {
  const out = current.filter((x) => !remove.includes(x));
  for (const x of add) if (!out.includes(x) && !remove.includes(x)) out.push(x);
  return out;
}

export function taskRoutes(app: FastifyInstance) {
  app.get('/w/:ws/my-work', async (req) => {
    const a = await access(req);
    const { ws, userId } = a;
    const recent = ws.raw
      .select({ id: personalTasks.taskId })
      .from(personalTasks)
      .where(ws.inWs(personalTasks, and(eq(personalTasks.userId, userId), isNotNull(personalTasks.openedAt))))
      .orderBy(desc(personalTasks.openedAt))
      .limit(15);
    const mine = sql<boolean>`${tasks.assigneeIds} @> array[${userId}::uuid]`;
    const rows = await ws.raw
      .select({
        id: tasks.id,
        title: tasks.title,
        listId: tasks.listId,
        list: lists.name,
        space: spaces.name,
        dueDate: tasks.dueDate,
        priority: tasks.priority,
        estimate: tasks.timeEstimate,
        category: statuses.category,
        mine,
        favorite: personalTasks.favorite,
        openedAt: personalTasks.openedAt,
        focusDate: personalTasks.focusDate,
        remindAt: personalTasks.remindAt,
      })
      .from(tasks)
      .innerJoin(lists, ws.inWs(lists, eq(lists.id, tasks.listId)))
      .innerJoin(spaces, ws.inWs(spaces, eq(spaces.id, lists.spaceId)))
      .innerJoin(statuses, ws.inWs(statuses, eq(statuses.id, tasks.statusId)))
      .leftJoin(personalTasks, ws.inWs(personalTasks, and(eq(personalTasks.taskId, tasks.id), eq(personalTasks.userId, userId))))
      .where(
        ws.inWs(
          tasks,
          and(
            eq(lists.archived, false),
            eq(spaces.archived, false),
            a.visibleListIds ? inArray(tasks.listId, [...a.visibleListIds]) : undefined,
            or(
              and(mine, inArray(statuses.category, ['todo', 'active'])),
              eq(personalTasks.favorite, true),
              isNotNull(personalTasks.remindAt),
              sql`${personalTasks.focusDate} >= current_date - 1`,
              inArray(tasks.id, recent),
            ),
          ),
        ),
      )
      .orderBy(tasks.dueDate, tasks.title);
    const blockers = await openBlockerCounts(
      a,
      rows.map((t) => t.id),
    );
    return { tasks: rows.map((t) => ({ ...t, blocked: !!blockers.get(t.id) })) };
  });

  app.patch('/w/:ws/tasks/:id/personal', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    await loadTask(a, id);
    const { opened, ...fields } = parse(
      z
        .object({
          favorite: z.boolean().optional(),
          focusDate: z.iso.date().nullable().optional(),
          remindAt: z.iso
            .datetime()
            .transform((s) => new Date(s))
            .nullable()
            .optional(),
          opened: z.literal(true).optional(),
        })
        .strict()
        .refine((v) => Object.keys(v).length > 0),
      req.body,
    );
    const values = opened ? { ...fields, openedAt: new Date() } : fields;
    await a.ws.raw
      .insert(personalTasks)
      .values({ workspaceId: a.workspaceId, userId: a.userId, taskId: id, ...values })
      .onConflictDoUpdate({
        target: [personalTasks.taskId, personalTasks.userId],
        set: values,
        setWhere: a.ws.inWs(personalTasks, eq(personalTasks.userId, a.userId)),
      });
    return { ok: true };
  });

  app.get('/w/:ws/trash', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw forbidden();
    a.require('tasks.delete');
    return { tasks: await trash(a.ws) };
  });

  app.post('/w/:ws/trash/:id/restore', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw forbidden();
    a.require('tasks.delete');
    const { id } = parse(idParam, req.params);
    await restoreTree(a.ws, id);
    await record(a, { objectType: 'task', objectId: id, action: 'restored' }, 'task');
    return { ok: true };
  });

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
    const allIds = [...home, ...linked].map((t) => t.id);
    const blockers = await openBlockerCounts(a, allIds);
    const time = await timeTotals(a, allIds);
    const extra = (id: string) => ({ openBlockers: blockers.get(id) ?? 0, timeSeconds: time.get(id) ?? 0 });
    return {
      tasks: [
        ...home.map((t) => ({ ...t, linked: false, commentCount: commentCount.get(t.id) ?? 0, ...extra(t.id) })),
        ...linked.map((t) => ({ ...t, position: linkPos.get(t.id) ?? t.position, linked: true, commentCount: 0, ...extra(t.id) })),
      ],
    };
  });

  app.get('/w/:ws/tasks/key/:key', async (req) => {
    const a = await access(req);
    const { key } = parse(z.object({ key: z.string().max(40) }), req.params);
    const normalized = normalizeTaskKey(key);
    const taskId = normalized ? await taskIdForKey(a.ws, normalized) : null;
    if (!taskId) throw notFound('Task not found');
    return { task: await loadTask(a, taskId) };
  });

  /** One task with its subtasks, comments, history and the Lists it is in. */
  app.get('/w/:ws/tasks/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    const [subtasks, commentRows, history, links, files, deps] = await Promise.all([
      a.ws.select(tasks, { where: eq(tasks.parentTaskId, id), orderBy: [tasks.position] }),
      a.ws.select(comments, { where: eq(comments.taskId, id), orderBy: [comments.createdAt] }),
      a.ws.select(activity, {
        where: and(eq(activity.objectType, 'task'), eq(activity.objectId, id)),
        orderBy: [desc(activity.createdAt)],
        limit: 50,
      }),
      a.ws.select(taskLists, { where: eq(taskLists.taskId, id) }),
      a.ws.select(attachments, { where: eq(attachments.taskId, id), orderBy: [attachments.createdAt] }),
      dependenciesOf(a, id),
    ]);
    return {
      task,
      subtasks,
      comments: commentRows,
      activity: history,
      alsoInListIds: links.map((l) => l.listId).filter((l) => a.canSeeList(l)),
      attachments: files.map(({ storageKey: _k, ...f }) => f),
      ...deps,
    };
  });

  app.post('/w/:ws/tasks', async (req) => {
    const a = await access(req);
    const body = parse(createTaskSchema, req.body);
    requireTaskWrite(a, body.listId, 'tasks.create');
    const meta = await listMeta(a.ws, body.listId);

    const parentTaskId = body.parentTaskId ?? null;
    if (parentTaskId && body.recurrence) throw badRequest('Subtasks cannot repeat; make the parent task repeat');
    if (parentTaskId) {
      if (!meta.drips.subtasks) throw badRequest('Subtasks are turned off in this Space');
      const parent = await a.ws.one(tasks, eq(tasks.id, parentTaskId));
      if (!parent || parent.listId !== body.listId) throw badRequest('Parent task must be in the same List');
    }
    const tagIds = body.tagIds?.length ? tagsFor(meta, body.tagIds) : [];
    const statusId = body.statusId ?? meta.statuses.find((s) => s.category !== 'closed')?.id;
    if (!statusId || !meta.statuses.some((s) => s.id === statusId)) throw badRequest('Status does not belong to this List');
    await checkAssignees(a.ws, body.assigneeIds);

    const customValues = await cleanCustomValues(meta, body.customValues ?? {});
    requireFilled(meta, customValues, 'to create a task here');
    const task = await a.ws.insert(tasks, {
      listId: body.listId,
      parentTaskId,
      title: body.title,
      checklist: body.checklist ?? [],
      description: body.description ?? '',
      statusId,
      priority: body.priority ?? null,
      dueDate: body.dueDate ?? null,
      timeEstimate: body.timeEstimate ?? null,
      assigneeIds: body.assigneeIds ?? [],
      customValues,
      tagIds,
      recurrence: body.recurrence ?? null,
      position: await positionFor(a.ws, body.listId, body.afterId, body.beforeId, parentTaskId),
      createdBy: a.userId,
    });
    await giveKeys(a.ws, meta.list.spaceId, [task.id]);
    const created = (await a.ws.one(tasks, eq(tasks.id, task.id)))!;
    await record(a, { objectType: 'task', objectId: task.id, action: 'created', change: { title: task.title } }, 'task');
    await addFollowers(a.ws, task.id, [a.userId, ...task.assigneeIds, ...mentionedUserIds(task.description)]);
    await notify(a, task, [
      { kind: 'mentioned', userIds: mentionedUserIds(task.description) },
      { kind: 'assigned', userIds: task.assigneeIds },
    ]);
    return { task: created };
  });

  app.patch('/w/:ws/tasks/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    return updateTask(a, id, parse(updateTaskSchema, req.body));
  });

  /**
   * One change for many tasks in a single request. Each task goes through the
   * same rules as PATCH; refusals are reported per task and the rest still save.
   */
  app.post('/w/:ws/tasks/bulk', async (req) => {
    const a = await access(req);
    const body = parse(bulkTaskSchema, req.body);
    const metaOf = metaMemo(a.ws);
    const rows = await a.ws.select(tasks, { where: inArray(tasks.id, body.ids) });
    const byId = new Map(rows.map((t) => [t.id, t]));
    const results: BulkResult[] = [];
    for (const id of new Set(body.ids)) {
      const task = byId.get(id);
      try {
        if (!task) throw notFound('Task not found');
        const each: z.infer<typeof updateTaskSchema> = { ...body.set };
        if (body.addAssigneeIds || body.removeAssigneeIds) each.assigneeIds = merge(task.assigneeIds, body.addAssigneeIds, body.removeAssigneeIds);
        if (body.addTagIds || body.removeTagIds) each.tagIds = merge(task.tagIds, body.addTagIds, body.removeTagIds);
        const out = await updateTask(a, id, each, metaOf);
        results.push({ id, ok: true, task: out.task, ...(out.nextTask ? { nextTask: out.nextTask } : {}) });
      } catch (err) {
        results.push(failure(id, err));
      }
    }
    return { results };
  });

  /** Deletes many tasks (and their subtasks) in one statement, after checking each. */
  app.post('/w/:ws/tasks/bulk-delete', async (req) => {
    const a = await access(req);
    const { ids } = parse(bulkDeleteSchema, req.body);
    const allowed: TaskRow[] = [];
    const results: BulkResult[] = [];
    for (const id of new Set(ids)) {
      try {
        const task = await loadTask(a, id);
        requireTaskWrite(a, task.listId, 'tasks.delete');
        allowed.push(task);
        results.push({ id, ok: true });
      } catch (err) {
        results.push(failure(id, err));
      }
    }
    const roots = allowed.length ? await trashTrees(a.ws, allowed.map(t => t.id)) : [];
    if (allowed.length) {
      for (const t of allowed) await record(a, { objectType: 'task', objectId: t.id, action: 'deleted', change: { title: t.title } }, 'task');
    }
    return { results, roots };
  });

  app.delete('/w/:ws/tasks/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.delete');
    await trashTrees(a.ws, [id]);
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
