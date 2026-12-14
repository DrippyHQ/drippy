import { eq, inArray } from 'drizzle-orm';
import { tasks } from '../db/schema.ts';
import type { Scoped } from './scoped.ts';

type TaskRow = typeof tasks.$inferSelect;

/**
 * Every task under `id` at any depth, parents before their children. Subtasks
 * nest without a limit, so this walks one level at a time (a loop in bad data
 * stops at tasks already seen).
 */
export async function descendantsOf(ws: Scoped, id: string): Promise<TaskRow[]> {
  const out: TaskRow[] = [];
  const seen = new Set([id]);
  let level = [id];
  while (level.length) {
    const rows = await ws.select(tasks, { where: inArray(tasks.parentTaskId, level), orderBy: [tasks.position] });
    const fresh = rows.filter((r) => !seen.has(r.id));
    for (const r of fresh) seen.add(r.id);
    out.push(...fresh);
    level = fresh.map((r) => r.id);
  }
  return out;
}

/** The chain of parents above a task, nearest first. */
export async function ancestorIds(ws: Scoped, task: Pick<TaskRow, 'id' | 'parentTaskId'>): Promise<string[]> {
  const out: string[] = [];
  let parentId = task.parentTaskId;
  while (parentId && !out.includes(parentId) && parentId !== task.id) {
    out.push(parentId);
    const parent = await ws.one(tasks, eq(tasks.id, parentId));
    parentId = parent?.parentTaskId ?? null;
  }
  return out;
}
