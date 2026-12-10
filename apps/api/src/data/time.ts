import { inArray, sql } from 'drizzle-orm';
import { timeEntries } from '../db/schema.ts';
import type { Access } from './access.ts';

/** Time logged per task, in seconds, for List rows. Guests get none. */
export async function timeTotals(a: Access, taskIds: string[]) {
  if (a.isGuest || !taskIds.length) return new Map<string, number>();
  const rows = await a.ws.raw
    .select({
      taskId: timeEntries.taskId,
      seconds: sql<number>`sum(coalesce(${timeEntries.seconds}, extract(epoch from now() - ${timeEntries.startedAt})::int))::int`,
    })
    .from(timeEntries)
    .where(a.ws.inWs(timeEntries, inArray(timeEntries.taskId, taskIds)))
    .groupBy(timeEntries.taskId);
  return new Map(rows.map((r) => [r.taskId, Number(r.seconds)]));
}
