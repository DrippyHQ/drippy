import { and, eq, isNull, sql } from 'drizzle-orm';
import { lists, spaces, statuses, tasks, users } from '../db/schema.ts';
import type { Scoped } from './scoped.ts';

/**
 * Simple counts for a Space's overview page: tasks by status, what is overdue or due
 * soon, and open work per person. Top-level tasks in Lists that aren't archived;
 * subtasks are left out, as in the List view. Dates compare against `today` (the
 * caller's own date, so "overdue" matches what they see).
 */
export async function spaceOverview(ws: Scoped, spaceId: string, today: string) {
  const weekEnd = sql`(${today}::date + 7)`;
  const inSpace = and(
    ws.inWs(tasks),
    isNull(tasks.parentTaskId),
    sql`${tasks.listId} in (select ${lists.id} from ${lists} where ${lists.workspaceId} = ${ws.workspaceId} and ${lists.spaceId} = ${spaceId} and not ${lists.archived})`,
  );
  const open = sql`${statuses.category} <> 'done'`;

  const byStatus = await ws.raw
    .select({
      name: statuses.name,
      color: sql<string>`min(${statuses.color})`,
      category: statuses.category,
      count: sql<number>`count(*)::int`,
    })
    .from(tasks)
    .innerJoin(statuses, and(eq(statuses.workspaceId, tasks.workspaceId), eq(statuses.id, tasks.statusId)))
    .where(inSpace)
    .groupBy(statuses.name, statuses.category)
    .orderBy(sql`case ${statuses.category} when 'todo' then 0 when 'active' then 1 else 2 end`, sql`count(*) desc`);

  const [totals] = await ws.raw
    .select({
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where ${open})::int`,
      done: sql<number>`count(*) filter (where not ${open})::int`,
      overdue: sql<number>`count(*) filter (where ${open} and ${tasks.dueDate} < ${today}::date)::int`,
      dueThisWeek: sql<number>`count(*) filter (where ${open} and ${tasks.dueDate} >= ${today}::date and ${tasks.dueDate} < ${weekEnd})::int`,
      noDueDate: sql<number>`count(*) filter (where ${open} and ${tasks.dueDate} is null)::int`,
      unassigned: sql<number>`count(*) filter (where ${open} and cardinality(${tasks.assigneeIds}) = 0)::int`,
    })
    .from(tasks)
    .innerJoin(statuses, and(eq(statuses.workspaceId, tasks.workspaceId), eq(statuses.id, tasks.statusId)))
    .where(inSpace);

  const byPriority = await ws.raw
    .select({ priority: tasks.priority, count: sql<number>`count(*)::int` })
    .from(tasks)
    .innerJoin(statuses, and(eq(statuses.workspaceId, tasks.workspaceId), eq(statuses.id, tasks.statusId)))
    .where(and(inSpace, open))
    .groupBy(tasks.priority);

  const person = sql<string>`unnest(${tasks.assigneeIds})`;
  const perTask = ws.raw
    .select({
      userId: person.as('user_id'),
      overdue: sql<boolean>`${tasks.dueDate} < ${today}::date`.as('overdue'),
    })
    .from(tasks)
    .innerJoin(statuses, and(eq(statuses.workspaceId, tasks.workspaceId), eq(statuses.id, tasks.statusId)))
    .where(and(inSpace, open))
    .as('per_task');
  const byAssignee = await ws.raw
    .select({
      userId: perTask.userId,
      name: users.name,
      open: sql<number>`count(*)::int`,
      overdue: sql<number>`count(*) filter (where ${perTask.overdue})::int`,
    })
    .from(perTask)
    .innerJoin(users, sql`${users.id} = ${perTask.userId}`)
    .groupBy(perTask.userId, users.name)
    .orderBy(sql`count(*) desc`, users.name);

  const [space] = await ws.select(spaces, { where: eq(spaces.id, spaceId) });
  return { space: { id: space!.id, name: space!.name, color: space!.color }, today, totals: totals!, byStatus, byPriority, byAssignee };
}
