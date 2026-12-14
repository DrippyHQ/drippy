import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Scoped } from './scoped.ts';
import { lists, spaces, taskKeys, tasks } from '../db/schema.ts';
import { spaceDrips } from './meta.ts';

/**
 * Task IDs ("MKT-42"). A Space with the Task IDs Drip on and a prefix
 * numbers its tasks from `next_task_number`. `tasks.task_key` is a task's
 * current ID; `task_keys` holds every ID it has had, so old links resolve.
 */

/** The Space's prefix if its tasks get IDs right now, else null. */
export async function activePrefix(ws: Scoped, spaceId: string): Promise<string | null> {
  const space = await ws.one(spaces, eq(spaces.id, spaceId));
  if (!space?.taskPrefix) return null;
  return (await spaceDrips(ws, spaceId)).task_ids ? space.taskPrefix : null;
}

/** Sets each task's current ID in one statement. */
async function setTaskKeys(ws: Scoped, rows: { key: string; taskId: string }[]) {
  if (!rows.length) return;
  const cases = sql.join(rows.map((r) => sql`when ${r.taskId}::uuid then ${r.key}`), sql` `);
  await ws.update(tasks, inArray(tasks.id, rows.map((r) => r.taskId)), { taskKey: sql`case ${tasks.id} ${cases} end` as unknown as string });
}

/** Points `keys` at the given tasks, taking them over from any task that had them before. */
async function claimKeys(ws: Scoped, rows: { key: string; taskId: string }[]) {
  if (!rows.length) return;
  await ws.delete(taskKeys, inArray(taskKeys.key, rows.map((r) => r.key)));
  await ws.insertMany(taskKeys, rows);
}

/** Gives the tasks, in order, the next numbers of their Space. Does nothing if the Space has no IDs. */
export async function giveKeys(ws: Scoped, spaceId: string, taskIds: string[]) {
  if (!taskIds.length) return;
  const prefix = await activePrefix(ws, spaceId);
  if (!prefix) return;
  // One row update hands out a block of numbers; the row lock keeps concurrent creates apart.
  const [space] = await ws.update(spaces, eq(spaces.id, spaceId), {
    nextTaskNumber: sql`${spaces.nextTaskNumber} + ${taskIds.length}` as unknown as number,
  });
  const first = space!.nextTaskNumber - taskIds.length;
  const rows = taskIds.map((taskId, i) => ({ taskId, key: `${prefix}-${first + i}` }));
  await setTaskKeys(ws, rows);
  await claimKeys(ws, rows);
}

/** Numbers every task in the Space that has no ID yet, oldest first. */
export async function assignMissingKeys(ws: Scoped, spaceId: string) {
  const listIds = (await ws.select(lists, { where: eq(lists.spaceId, spaceId) })).map((l) => l.id);
  if (!listIds.length) return;
  const missing = await ws.select(tasks, {
    where: and(inArray(tasks.listId, listIds), isNull(tasks.taskKey)),
    orderBy: [asc(tasks.createdAt), asc(tasks.id)],
  });
  await giveKeys(ws, spaceId, missing.map((t) => t.id));
}

/** After a prefix change: MKT-7 becomes SAL-7. The old IDs keep resolving. */
export async function renameKeys(ws: Scoped, spaceId: string, prefix: string) {
  const listIds = (await ws.select(lists, { where: eq(lists.spaceId, spaceId) })).map((l) => l.id);
  if (!listIds.length) return;
  const keyed = await ws.select(tasks, { where: and(inArray(tasks.listId, listIds), isNotNull(tasks.taskKey)) });
  const rows = keyed.map((t) => ({ taskId: t.id, key: `${prefix}-${t.taskKey!.split('-').pop()}` }));
  await setTaskKeys(ws, rows);
  await claimKeys(ws, rows);
}

/** Tasks that moved to another Space get that Space's next IDs (or none). Their old IDs keep resolving. */
export async function rekeyAfterMove(ws: Scoped, toSpaceId: string, taskIds: string[]) {
  if (!taskIds.length) return;
  await ws.update(tasks, inArray(tasks.id, taskIds), { taskKey: null });
  const ordered = await ws.select(tasks, { where: inArray(tasks.id, taskIds), orderBy: [asc(tasks.createdAt), asc(tasks.id)] });
  await giveKeys(ws, toSpaceId, ordered.map((t) => t.id));
}

/** The task a current or old ID points at. */
export async function taskIdForKey(ws: Scoped, key: string): Promise<string | null> {
  const row = await ws.one(taskKeys, eq(taskKeys.key, key));
  return row?.taskId ?? null;
}
