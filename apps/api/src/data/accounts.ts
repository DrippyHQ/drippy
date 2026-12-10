import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { members, roles, tasks, users, workspaces } from '../db/schema.ts';
import { removeAvatar } from './avatars.ts';
import { HttpError } from '../lib/errors.ts';

/**
 * What deleting an account would do: workspaces that would be left without an owner
 * (blocking), and workspaces with nobody else in them (deleted along with the account).
 */
export async function accountDeletionPlan(userId: string) {
  const mine = await db
    .select({ workspaceId: workspaces.id, name: workspaces.name, isOwner: sql<boolean>`${roles.systemKey} = 'owner'` })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .innerJoin(roles, and(eq(roles.workspaceId, members.workspaceId), eq(roles.id, members.roleId)))
    .where(eq(members.userId, userId));
  const blocking: { id: string; name: string }[] = [];
  const alone: { id: string; name: string }[] = [];
  for (const w of mine) {
    const [counts] = await db
      .select({
        others: sql<number>`count(*) filter (where ${members.userId} <> ${userId})::int`,
        otherOwners: sql<number>`count(*) filter (where ${members.userId} <> ${userId} and ${roles.systemKey} = 'owner')::int`,
      })
      .from(members)
      .innerJoin(roles, and(eq(roles.workspaceId, members.workspaceId), eq(roles.id, members.roleId)))
      .where(eq(members.workspaceId, w.workspaceId));
    if (!counts!.others) alone.push({ id: w.workspaceId, name: w.name });
    else if (w.isOwner && !counts!.otherOwners) blocking.push({ id: w.workspaceId, name: w.name });
  }
  return { blocking, alone };
}

/**
 * Deletes a person and everything that is only theirs: their sessions, memberships,
 * notifications, API tokens, profile photo, and workspaces nobody else is in. Their
 * tasks, comments and history stay with the team, shown without a name. Refuses while
 * they are the last owner of a workspace other people still use.
 */
export async function deleteAccount(userId: string) {
  const { blocking, alone } = await accountDeletionPlan(userId);
  if (blocking.length)
    throw new HttpError(
      409,
      `Make someone else an owner of ${blocking.map((w) => w.name).join(', ')} first, or delete ${blocking.length === 1 ? 'it' : 'them'}`,
      'last_owner',
    );
  await removeAvatar(userId);
  await db.transaction(async (tx) => {
    for (const w of alone) await tx.delete(workspaces).where(eq(workspaces.id, w.id));
    // Nobody is left assigned to tasks by a deleted account.
    await tx
      .update(tasks)
      .set({ assigneeIds: sql`array_remove(${tasks.assigneeIds}, ${userId}::uuid)` })
      .where(sql`${userId}::uuid = any(${tasks.assigneeIds})`);
    await tx.delete(users).where(eq(users.id, userId));
  });
  return { deletedWorkspaces: alone.map((w) => w.name) };
}
