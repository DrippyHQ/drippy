import { and, eq, inArray, sql } from 'drizzle-orm';
import { members, taskFollowers, users } from '../db/schema.ts';
import type { Scoped } from './scoped.ts';

/**
 * Makes people follow a task, unless they unfollowed it before. Used for the creator,
 * new assignees and anyone mentioned or commenting.
 */
export async function addFollowers(ws: Scoped, taskId: string, userIds: (string | null | undefined)[]) {
  const wanted = [...new Set(userIds.filter((u): u is string => !!u))];
  if (!wanted.length) return;
  // Only people in the workspace; a mention can name any id.
  const ids = (await ws.select(members, { where: inArray(members.userId, wanted) })).map((m) => m.userId);
  if (!ids.length) return;
  await ws.raw
    .insert(taskFollowers)
    .values(ids.map((userId) => ({ workspaceId: ws.workspaceId, taskId, userId })))
    .onConflictDoNothing();
}

/** Follow or unfollow on purpose; this overrides an earlier choice. */
export async function setFollowing(ws: Scoped, taskId: string, userId: string, following: boolean) {
  await ws.raw
    .insert(taskFollowers)
    .values({ workspaceId: ws.workspaceId, taskId, userId, following })
    .onConflictDoUpdate({ target: [taskFollowers.taskId, taskFollowers.userId], set: { following } });
}

/** The user ids following a task. */
export async function followerIds(ws: Scoped, taskId: string): Promise<string[]> {
  const rows = await ws.select(taskFollowers, { where: and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.following, true)) });
  return rows.map((r) => r.userId);
}

/** Followers with names, for the task panel. */
export async function followersOf(ws: Scoped, taskId: string) {
  return ws.raw
    .select({ userId: users.id, name: users.name })
    .from(taskFollowers)
    .innerJoin(users, eq(users.id, taskFollowers.userId))
    .where(ws.inWs(taskFollowers, and(eq(taskFollowers.taskId, taskId), eq(taskFollowers.following, true))))
    .orderBy(sql`lower(${users.name})`);
}
