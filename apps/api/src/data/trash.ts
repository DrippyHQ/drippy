import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { tasks, timeEntries } from '../db/schema.ts';
import { notFound } from '../lib/errors.ts';
import { remapTaskStatuses } from './meta.ts';
import type { Scoped } from './scoped.ts';

// Keep the entire tree and its related rows. When both a child and ancestor
// are selected, the highest selected ancestor owns the restore operation.
export async function trashTrees(scope: Scoped, ids: string[]) {
  return scope.tx(async (ws) => {
    const rows = await ws.raw.execute<{ id: string; root: string }>(sql`
      with recursive branch(id, root, depth) as (
        select id, id, 0 from tasks where ${ws.inWs(tasks, inArray(tasks.id, ids))}
        union all
        select t.id, b.root, b.depth + 1 from tasks t join branch b on t.parent_task_id = b.id
        where t.workspace_id = ${ws.workspaceId} and t.trash_root is null
      ), roots as (select distinct on (id) id, root from branch order by id, depth desc)
      update tasks set trash_root = roots.root, trashed_at = now()
      from roots where tasks.id = roots.id and ${ws.inWs(tasks)} returning tasks.id, tasks.trash_root as root`);
    if (rows.rows.length) {
      await ws.raw
        .update(timeEntries)
        .set({
          seconds: sql`greatest(1, extract(epoch from now() - ${timeEntries.startedAt})::int)`,
        })
        .where(
          ws.inWs(
            timeEntries,
            and(
              isNull(timeEntries.seconds),
              inArray(
                timeEntries.taskId,
                rows.rows.map((r) => r.id),
              ),
            ),
          ),
        );
    }
    return rows.rows.filter((r) => r.id === r.root).map((r) => r.id);
  });
}

// Only these queries bypass the normal active-task filter.
export function trash(scope: Scoped) {
  return scope.raw
    .select({ id: tasks.id, listId: tasks.listId, title: tasks.title, trashedAt: tasks.trashedAt })
    .from(tasks)
    .where(and(eq(tasks.workspaceId, scope.workspaceId), eq(tasks.trashRoot, tasks.id)))
    .orderBy(sql`${tasks.trashedAt} desc`);
}

export async function restoreTree(scope: Scoped, id: string) {
  await scope.tx(async (ws) => {
    const restored = await ws.raw
      .update(tasks)
      .set({ trashRoot: null, trashedAt: null })
      .where(and(eq(tasks.workspaceId, ws.workspaceId), eq(tasks.trashRoot, id)))
      .returning({ id: tasks.id, listId: tasks.listId, parent: tasks.parentTaskId });
    const root = restored.find((r) => r.id === id);
    if (!root) throw notFound('Task not in trash');
    if (root.parent && !(await ws.one(tasks, and(eq(tasks.id, root.parent), eq(tasks.listId, root.listId))!))) {
      await ws.update(tasks, eq(tasks.id, id), { parentTaskId: null });
    }
    await remapTaskStatuses(ws, [root.listId]);
  });
}
