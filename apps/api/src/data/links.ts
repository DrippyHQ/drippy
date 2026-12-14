import { and, eq, inArray, or } from 'drizzle-orm';
import type { Scoped } from './scoped.ts';
import type { Access } from './access.ts';
import { statuses, taskLinks, taskLists, tasks } from '../db/schema.ts';

type TaskRow = typeof tasks.$inferSelect;
const FINISHED = new Set(['done', 'closed']);

/** Whether each task is finished (its status is done or closed). */
export async function finishedById(ws: Scoped, rows: Pick<TaskRow, 'id' | 'statusId'>[]): Promise<Map<string, boolean>> {
  const statusIds = [...new Set(rows.map((t) => t.statusId))];
  const cats = statusIds.length ? await ws.select(statuses, { where: inArray(statuses.id, statusIds) }) : [];
  const category = new Map(cats.map((s) => [s.id, s.category]));
  return new Map(rows.map((t) => [t.id, FINISHED.has(category.get(t.statusId) ?? '')]));
}

/** For each task, the tasks blocking it that are still open. */
export async function openBlockers(ws: Scoped, taskIds: string[]): Promise<Map<string, TaskRow[]>> {
  const out = new Map<string, TaskRow[]>();
  if (!taskIds.length) return out;
  const links = await ws.select(taskLinks, { where: and(eq(taskLinks.kind, 'blocks'), inArray(taskLinks.toTaskId, taskIds)) });
  if (!links.length) return out;
  const blockers = await ws.select(tasks, { where: inArray(tasks.id, [...new Set(links.map((l) => l.fromTaskId))]) });
  const finished = await finishedById(ws, blockers);
  const byId = new Map(blockers.map((b) => [b.id, b]));
  for (const l of links) {
    const b = byId.get(l.fromTaskId);
    if (!b || finished.get(b.id)) continue;
    out.set(l.toTaskId, [...(out.get(l.toTaskId) ?? []), b]);
  }
  return out;
}

/** Follows "blocks" links from `start`, one hop at a time. Returns every task reached (not `start`). */
async function reachable(ws: Scoped, start: string): Promise<Set<string>> {
  const seen = new Set<string>();
  let frontier = [start];
  while (frontier.length) {
    const next = await ws.select(taskLinks, { where: and(eq(taskLinks.kind, 'blocks'), inArray(taskLinks.fromTaskId, frontier)) });
    frontier = [];
    for (const l of next) {
      if (l.toTaskId === start || seen.has(l.toTaskId)) continue;
      seen.add(l.toTaskId);
      frontier.push(l.toTaskId);
    }
  }
  return seen;
}

/** True if "from blocks to" would close a loop (to already blocks from, directly or through others). */
export async function wouldLoop(ws: Scoped, fromId: string, toId: string): Promise<boolean> {
  return (await reachable(ws, toId)).has(fromId);
}

/** Every task waiting on `taskId`, directly or through other tasks. */
export const waitingOn = reachable;

/** Which of these tasks the caller can see: their home List, or a List they are linked into. */
export async function visibleTaskIds(a: Access, rows: Pick<TaskRow, 'id' | 'listId'>[]): Promise<Set<string>> {
  const out = new Set(rows.filter((t) => a.canSeeList(t.listId)).map((t) => t.id));
  const rest = rows.filter((t) => !out.has(t.id));
  if (rest.length) {
    const extra = await a.ws.select(taskLists, { where: inArray(taskLists.taskId, rest.map((t) => t.id)) });
    for (const l of extra) if (a.canSeeList(l.listId)) out.add(l.taskId);
  }
  return out;
}

/** Adds whole days to an ISO date. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export interface LinkView {
  id: string;
  kind: 'blocked_by' | 'blocking' | 'related';
  /** null when the caller can't see the other task. */
  task: { id: string; title: string; taskKey: string | null; listId: string; statusId: string; finished: boolean } | null;
}

/** A task's links, from its own point of view, hiding tasks the caller can't see. */
export async function describeLinks(a: Access, taskId: string): Promise<LinkView[]> {
  const rows = await a.ws.select(taskLinks, {
    where: or(eq(taskLinks.fromTaskId, taskId), eq(taskLinks.toTaskId, taskId)),
    orderBy: [taskLinks.createdAt],
  });
  if (!rows.length) return [];
  const otherIds = rows.map((l) => (l.fromTaskId === taskId ? l.toTaskId : l.fromTaskId));
  const others = await a.ws.select(tasks, { where: inArray(tasks.id, [...new Set(otherIds)]) });
  const byId = new Map(others.map((t) => [t.id, t]));
  const [visible, finished] = await Promise.all([visibleTaskIds(a, others), finishedById(a.ws, others)]);
  return rows.map((l) => {
    const otherId = l.fromTaskId === taskId ? l.toTaskId : l.fromTaskId;
    const other = byId.get(otherId)!;
    const kind = l.kind === 'relates' ? 'related' : l.fromTaskId === taskId ? 'blocking' : 'blocked_by';
    return {
      id: l.id,
      kind,
      task: visible.has(otherId)
        ? { id: other.id, title: other.title, taskKey: other.taskKey, listId: other.listId, statusId: other.statusId, finished: !!finished.get(other.id) }
        : null,
    };
  });
}
