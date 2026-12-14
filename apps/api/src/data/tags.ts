import { eq, sql } from 'drizzle-orm';
import { tags, tasks } from '../db/schema.ts';
import { badRequest } from '../lib/errors.ts';
import type { Scoped } from './scoped.ts';

export async function spaceTags(ws: Scoped, spaceId: string) {
  return ws.select(tags, { where: eq(tags.spaceId, spaceId), orderBy: [tags.position] });
}

/** Checks that every tag belongs to the Space; returns them without repeats. */
export function checkTagIds(spaceTagIds: string[], tagIds: string[]): string[] {
  const known = new Set(spaceTagIds);
  const unique = [...new Set(tagIds)];
  if (unique.some((t) => !known.has(t))) throw badRequest('Tags must belong to the Space of the task’s List');
  return unique;
}

/** Takes a deleted tag off every task that has it. */
export async function removeTagFromTasks(ws: Scoped, tagId: string) {
  await ws.update(tasks, sql`${tagId}::uuid = any(${tasks.tagIds})`, { tagIds: sql`array_remove(${tasks.tagIds}, ${tagId}::uuid)` as never });
}
