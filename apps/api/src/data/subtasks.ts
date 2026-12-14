import { inArray, sql } from 'drizzle-orm';
import { tasks } from '../db/schema.ts';
import type { Scoped } from './scoped.ts';

type TaskRow = typeof tasks.$inferSelect;

/*
 * Subtasks nest without a limit, so tree walks are recursive SQL: one round
 * trip whatever the depth. `UNION` (not `UNION ALL`) drops rows already seen,
 * so a loop in bad data ends instead of spinning.
 */

/** Every task under `id` at any depth, parents before their children, siblings in order. */
export async function descendantsOf(ws: Scoped, id: string): Promise<TaskRow[]> {
  const found = await ws.raw.execute<{ id: string }>(sql`
    with recursive tree(id) as (
      select id from tasks where workspace_id = ${ws.workspaceId} and parent_task_id = ${id}
      union
      select t.id from tasks t join tree on t.parent_task_id = tree.id where t.workspace_id = ${ws.workspaceId}
    )
    select id from tree`);
  const ids = found.rows.map((r) => r.id).filter((x) => x !== id);
  if (!ids.length) return [];
  const rows = await ws.select(tasks, { where: inArray(tasks.id, ids), orderBy: [tasks.position] });
  // Order parents first: walk down from `id` over the rows already fetched.
  const kids = new Map<string, TaskRow[]>();
  for (const r of rows) kids.set(r.parentTaskId!, [...(kids.get(r.parentTaskId!) ?? []), r]);
  const out: TaskRow[] = [];
  const seen = new Set([id]);
  let level = [id];
  while (level.length) {
    const next = level.flatMap((p) => kids.get(p) ?? []).filter((r) => !seen.has(r.id));
    for (const r of next) (seen.add(r.id), out.push(r));
    level = next.map((r) => r.id);
  }
  return out;
}

/** The chain of parents above a task, nearest first. */
export async function ancestorIds(ws: Scoped, task: Pick<TaskRow, 'id' | 'parentTaskId'>): Promise<string[]> {
  if (!task.parentTaskId) return [];
  const found = await ws.raw.execute<{ id: string; parent: string | null; depth: number }>(sql`
    with recursive up(id, parent, depth) as (
      select id, parent_task_id, 1 from tasks where workspace_id = ${ws.workspaceId} and id = ${task.parentTaskId}
      union
      select t.id, t.parent_task_id, up.depth + 1 from tasks t join up on t.id = up.parent
      where t.workspace_id = ${ws.workspaceId} and up.depth < 10000
    )
    select id, parent, depth from up order by depth`);
  const out: string[] = [];
  for (const r of found.rows) {
    if (r.id === task.id || out.includes(r.id)) break;
    out.push(r.id);
  }
  return out;
}
