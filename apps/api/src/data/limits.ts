import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { invites, members, roles, workspaces, type WorkspaceLimits } from '../db/schema.ts';
import { HttpError } from '../lib/errors.ts';
import type { Scoped } from './scoped.ts';

type SeatKind = 'member' | 'guest';

export async function workspaceLimits(workspaceId: string): Promise<WorkspaceLimits> {
  const [w] = await db.select({ limits: workspaces.limits }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return w?.limits ?? {};
}

/** Members (or guests) plus pending invites for that kind of role. */
export async function seatsUsed(ws: Scoped, kind: SeatKind): Promise<number> {
  const [m] = await ws.raw
    .select({ n: sql<number>`count(*)::int` })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(ws.inWs(members), eq(roles.kind, kind)));
  const [i] = await ws.raw
    .select({ n: sql<number>`count(*)::int` })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.roleId))
    .where(and(ws.inWs(invites), eq(roles.kind, kind), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())));
  return (m?.n ?? 0) + (i?.n ?? 0);
}

/**
 * Throws 402 when adding one more seat of this kind would go over the
 * workspace's plan limit. No limit set means no check.
 */
export async function requireSeat(ws: Scoped, kind: SeatKind) {
  const limits = await workspaceLimits(ws.workspaceId);
  const max = kind === 'member' ? limits.maxMembers : limits.maxGuests;
  if (max === undefined) return;
  if ((await seatsUsed(ws, kind)) >= max) {
    const what = kind === 'member' ? 'members' : 'guests';
    throw new HttpError(402, `This workspace's plan allows ${max} ${what}. Upgrade the plan to add more.`, 'plan_limit');
  }
}
