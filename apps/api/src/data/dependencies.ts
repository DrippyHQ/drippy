import { and, eq, inArray } from 'drizzle-orm';
import { statuses, taskDependencies, tasks } from '../db/schema.ts';
import type { Access } from './access.ts';
import type { Scoped } from './scoped.ts';

/** Whether `from` already waits, directly or through others, on `target`. */
export async function reaches(ws: Scoped, from: string, target: string) {
  const seen = new Set<string>([from]);
  let frontier = [from];
  while (frontier.length) {
    const edges = await ws.select(taskDependencies, { where: inArray(taskDependencies.taskId, frontier) });
    frontier = [];
    for (const e of edges) {
      if (e.dependsOnId === target) return true;
      if (!seen.has(e.dependsOnId)) (seen.add(e.dependsOnId), frontier.push(e.dependsOnId));
    }
  }
  return false;
}

/** Tasks with whether each is finished, limited to the ones the caller can see. */
export async function describeTasks(a: Access, ids: string[]) {
  if (!ids.length) return [];
  const rows = await a.ws.select(tasks, { where: inArray(tasks.id, ids) });
  const statusRows = await a.ws.select(statuses, { where: inArray(statuses.id, [...new Set(rows.map((t) => t.statusId))]) });
  const done = new Set(statusRows.filter((s) => s.category === 'done').map((s) => s.id));
  return rows
    .filter((t) => a.canSeeList(t.listId))
    .map((t) => ({ id: t.id, title: t.title, listId: t.listId, statusId: t.statusId, dueDate: t.dueDate, done: done.has(t.statusId) }));
}

/** For a task: what it waits on (`blockedBy`) and what waits on it (`blocking`). */
export async function dependenciesOf(a: Access, taskId: string) {
  const [up, down] = await Promise.all([
    a.ws.select(taskDependencies, { where: eq(taskDependencies.taskId, taskId) }),
    a.ws.select(taskDependencies, { where: eq(taskDependencies.dependsOnId, taskId) }),
  ]);
  return {
    blockedBy: await describeTasks(a, up.map((d) => d.dependsOnId)),
    blocking: await describeTasks(a, down.map((d) => d.taskId)),
  };
}

/** How many unfinished tasks each of these tasks still waits on. */
export async function openBlockerCounts(a: Access, taskIds: string[]) {
  const counts = new Map<string, number>();
  if (!taskIds.length) return counts;
  const rows = await a.ws.raw
    .select({ taskId: taskDependencies.taskId, category: statuses.category })
    .from(taskDependencies)
    .innerJoin(tasks, and(eq(tasks.workspaceId, taskDependencies.workspaceId), eq(tasks.id, taskDependencies.dependsOnId)))
    .innerJoin(statuses, and(eq(statuses.workspaceId, tasks.workspaceId), eq(statuses.id, tasks.statusId)))
    .where(a.ws.inWs(taskDependencies, inArray(taskDependencies.taskId, taskIds)));
  for (const r of rows) if (r.category !== 'done') counts.set(r.taskId, (counts.get(r.taskId) ?? 0) + 1);
  return counts;
}
