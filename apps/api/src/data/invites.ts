import { eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { guestShares, invites, members, roles, workspaces } from '../db/schema.ts';
import { sha256, type SessionUser } from '../auth/sessions.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { scoped } from './scoped.ts';

/**
 * Invites are found by token before the caller belongs to the workspace,
 * so these two functions look up across workspaces, by token hash only.
 */
export async function inviteForToken(token: string) {
  const [row] = await db
    .select({
      email: invites.email,
      workspaceName: workspaces.name,
      roleName: roles.name,
      expiresAt: invites.expiresAt,
      acceptedAt: invites.acceptedAt,
    })
    .from(invites)
    .innerJoin(workspaces, eq(workspaces.id, invites.workspaceId))
    .innerJoin(roles, eq(roles.id, invites.roleId))
    .where(eq(invites.tokenHash, sha256(token)));
  if (!row || row.acceptedAt || row.expiresAt < new Date()) throw notFound('This invite has expired or was already used');
  return { email: row.email, workspaceName: row.workspaceName, roleName: row.roleName };
}

export async function acceptInvite(token: string, user: SessionUser): Promise<string> {
  const [invite] = await db.select().from(invites).where(eq(invites.tokenHash, sha256(token)));
  if (!invite || invite.acceptedAt || invite.expiresAt < new Date()) throw notFound('This invite has expired or was already used');
  if (invite.email !== user.email.toLowerCase())
    throw new HttpError(403, `This invite is for ${invite.email}. Sign in with that email to accept it.`, 'wrong_email');

  await scoped(invite.workspaceId).tx(async (ws) => {
    const existing = await ws.one(members, eq(members.userId, user.id));
    const member = existing ?? (await ws.insert(members, { userId: user.id, roleId: invite.roleId }));
    if (!existing && invite.shares.length) {
      await ws.insertMany(
        guestShares,
        invite.shares.map((s) => ({
          memberId: member.id,
          scopeType: s.scopeType as 'space' | 'folder' | 'list',
          scopeId: s.scopeId,
          canEdit: s.canEdit,
          canComment: s.canEdit || s.canComment !== false,
        })),
      );
    }
    await ws.update(invites, eq(invites.id, invite.id), { acceptedAt: new Date() });
  });
  return invite.workspaceId;
}
