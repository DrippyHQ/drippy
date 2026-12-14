import { and, eq, inArray, notInArray, or } from 'drizzle-orm';
import { resolveDripSettings, resolveDrips } from '@drippy/shared';
import type { Scoped } from './scoped.ts';
import { drips, fieldDefs, lists, spaces, statuses, tasks } from '../db/schema.ts';
import { notFound } from '../lib/errors.ts';
import { spaceTags } from './tags.ts';

type StatusRow = typeof statuses.$inferSelect;

/**
 * Settings attach to a Space or a List, and the nearest wins: a List with its
 * own statuses uses those; otherwise it uses its Space's.
 */
export async function effectiveStatuses(ws: Scoped, list: { id: string; spaceId: string }): Promise<StatusRow[]> {
  const rows = await ws.select(statuses, {
    where: and(
      eq(statuses.archived, false),
      or(and(eq(statuses.scopeType, 'list'), eq(statuses.scopeId, list.id)), and(eq(statuses.scopeType, 'space'), eq(statuses.scopeId, list.spaceId))),
    ),
    orderBy: [statuses.position],
  });
  const own = rows.filter((s) => s.scopeType === 'list');
  return own.length ? own : rows.filter((s) => s.scopeType === 'space');
}

/** Everything the List screen needs besides the tasks. */
export async function listMeta(ws: Scoped, listId: string) {
  const list = await ws.one(lists, eq(lists.id, listId));
  if (!list) throw notFound('List not found');
  const space = await ws.one(spaces, eq(spaces.id, list.spaceId));
  const [st, fields, dripRows, tagRows] = await Promise.all([
    effectiveStatuses(ws, list),
    ws.select(fieldDefs, {
      where: or(
        and(eq(fieldDefs.scopeType, 'space'), eq(fieldDefs.scopeId, list.spaceId)),
        and(eq(fieldDefs.scopeType, 'list'), eq(fieldDefs.scopeId, list.id)),
      ),
      orderBy: [fieldDefs.position],
    }),
    ws.select(drips, { where: eq(drips.spaceId, list.spaceId) }),
    spaceTags(ws, list.spaceId),
  ]);
  return {
    list,
    space: space!,
    statuses: st,
    statusesInherited: st[0]?.scopeType !== 'list',
    fields,
    tags: tagRows.map(({ id, name, color }) => ({ id, name, color })),
    drips: resolveDrips(dripRows),
    dripSettings: resolveDripSettings(dripRows),
  };
}

export async function spaceDrips(ws: Scoped, spaceId: string) {
  return resolveDrips(await ws.select(drips, { where: eq(drips.spaceId, spaceId) }));
}

export async function spaceDripSettings(ws: Scoped, spaceId: string) {
  return resolveDripSettings(await ws.select(drips, { where: eq(drips.spaceId, spaceId) }));
}

/**
 * After a status set changes, moves tasks whose status no longer applies to
 * the closest match in their List's set: same name, then same category,
 * then the first status.
 */
/** Where a task in status `old` lands in a set without it: the same name, then the same category, then the first. */
export function matchStatus<T extends { name: string; category: string }>(old: { name: string; category: string } | undefined, valid: T[]): T {
  return (
    valid.find((s) => old && s.name.toLowerCase() === old.name.toLowerCase()) ??
    valid.find((s) => old && s.category === old.category) ??
    valid[0]!
  );
}

export async function remapTaskStatuses(ws: Scoped, listIds: string[]) {
  if (!listIds.length) return;
  const listRows = await ws.select(lists, { where: inArray(lists.id, listIds) });
  for (const list of listRows) {
    const valid = await effectiveStatuses(ws, list);
    if (!valid.length) continue;
    const stray = await ws.select(tasks, {
      where: and(eq(tasks.listId, list.id), notInArray(tasks.statusId, valid.map((s) => s.id))),
    });
    if (!stray.length) continue;
    const oldIds = [...new Set(stray.map((t) => t.statusId))];
    const old = new Map((await ws.select(statuses, { where: inArray(statuses.id, oldIds) })).map((s) => [s.id, s]));
    for (const oldId of oldIds) {
      const o = old.get(oldId);
      const target = matchStatus(o, valid);
      await ws.update(tasks, and(eq(tasks.listId, list.id), eq(tasks.statusId, oldId))!, { statusId: target.id });
    }
  }
}

/** Checks a scope (Space or List) exists in this workspace. */
export async function requireScope(ws: Scoped, scopeType: 'space' | 'list', scopeId: string) {
  const table = scopeType === 'space' ? spaces : lists;
  const row = await ws.one(table, eq(table.id, scopeId));
  if (!row) throw notFound(`${scopeType === 'space' ? 'Space' : 'List'} not found`);
  return row;
}

/** Lists affected by a change at a scope. */
export async function listsInScope(ws: Scoped, scopeType: 'space' | 'list', scopeId: string) {
  if (scopeType === 'list') return [scopeId];
  return (await ws.select(lists, { where: eq(lists.spaceId, scopeId) })).map((l) => l.id);
}

/** Removes metadata rows that pointed at a deleted Space or List. */
export async function deleteScopedMeta(ws: Scoped, scopeIds: string[]) {
  if (!scopeIds.length) return;
  await ws.delete(fieldDefs, inArray(fieldDefs.scopeId, scopeIds));
  await ws.delete(statuses, inArray(statuses.scopeId, scopeIds));
}
