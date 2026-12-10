import type { FastifyInstance } from 'fastify';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  createInviteSchema,
  createRoleSchema,
  putGuestSharesSchema,
  updateMemberSchema,
  updateRoleSchema,
} from '@drippy/shared';
import { access, parse, requireUser } from '../server.ts';
import { guestShares, invites, members, roles, users } from '../db/schema.ts';
import { badRequest, forbidden, notFound } from '../lib/errors.ts';
import { acceptInvite, inviteForToken } from '../data/invites.ts';
import { newToken, sha256 } from '../auth/sessions.ts';
import { validateShares, type Access } from '../data/access.ts';
import { publish } from '../lib/realtime.ts';
import { record } from '../data/activity.ts';
import { requireSeat } from '../data/limits.ts';
import { config } from '../config.ts';
import { mailEnabled, sendMailInBackground } from '../lib/mailer.ts';
import { inviteMail } from '../lib/emails.ts';
import { getWorkspace } from '../data/workspaces.ts';

const idParam = z.object({ id: z.uuid() });
const INVITE_DAYS = 14;
const tokenParam = z.object({ token: z.string().min(10).max(100) });

async function roleById(a: Access, roleId: string) {
  const role = await a.ws.one(roles, eq(roles.id, roleId));
  if (!role) throw notFound('Role not found');
  return role;
}

/** Only owners may hand out or take away the owner role. */
async function assertCanAssign(a: Access, roleId: string) {
  const role = await roleById(a, roleId);
  const me = await roleById(a, a.roleId);
  if (role.systemKey === 'owner' && me.systemKey !== 'owner') throw forbidden('Only an owner can make someone an owner');
  return role;
}

async function ownerCount(a: Access) {
  const owner = (await a.ws.select(roles, { where: eq(roles.systemKey, 'owner') }))[0]!;
  return { ownerRoleId: owner.id, count: (await a.ws.select(members, { where: eq(members.roleId, owner.id) })).length };
}

export function memberRoutes(app: FastifyInstance) {
  // ------------------------------------------------------------ members

  app.get('/w/:ws/members', async (req) => {
    const a = await access(req);
    const rows = await a.ws.raw
      .select({
        id: members.id,
        userId: users.id,
        name: users.name,
        email: users.email,
        roleId: members.roleId,
        roleName: roles.name,
        kind: roles.kind,
      })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .innerJoin(roles, eq(roles.id, members.roleId))
      .where(a.ws.inWs(members))
      .orderBy(users.name);
    // Guests see who they work with, but not email addresses.
    return { members: a.isGuest ? rows.map((r) => ({ ...r, email: null })) : rows };
  });

  app.patch('/w/:ws/members/:id', async (req) => {
    const a = await access(req);
    a.require('members.manage');
    const { id } = parse(idParam, req.params);
    const { roleId } = parse(updateMemberSchema, req.body);
    const member = await a.ws.one(members, eq(members.id, id));
    if (!member) throw notFound();
    const newRole = await assertCanAssign(a, roleId);
    if (newRole.kind !== (await roleById(a, member.roleId)).kind) await requireSeat(a.ws, newRole.kind);
    const { ownerRoleId, count } = await ownerCount(a);
    if (member.roleId === ownerRoleId) {
      await assertCanAssign(a, ownerRoleId);
      if (roleId !== ownerRoleId && count <= 1) throw badRequest('A workspace needs at least one owner');
    }
    const [updated] = await a.ws.update(members, eq(members.id, id), { roleId });
    await record(a, { objectType: 'member', objectId: id, action: 'role_changed', change: { roleId } }, 'members');
    return { member: updated };
  });

  app.delete('/w/:ws/members/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    // Anyone may leave; removing others needs the permission.
    if (id !== a.memberId) a.require('members.manage');
    const member = await a.ws.one(members, eq(members.id, id));
    if (!member) throw notFound();
    const { ownerRoleId, count } = await ownerCount(a);
    if (member.roleId === ownerRoleId) {
      if (id !== a.memberId) await assertCanAssign(a, ownerRoleId);
      if (count <= 1) throw badRequest('A workspace needs at least one owner');
    }
    await a.ws.delete(members, eq(members.id, id));
    await record(a, { objectType: 'member', objectId: id, action: 'removed' }, 'members');
    return { ok: true };
  });

  app.get('/w/:ws/members/:id/shares', async (req) => {
    const a = await access(req);
    a.require('members.manage');
    const { id } = parse(idParam, req.params);
    if (!(await a.ws.one(members, eq(members.id, id)))) throw notFound();
    return { shares: await a.ws.select(guestShares, { where: eq(guestShares.memberId, id) }) };
  });

  /** Replaces what a guest can see. */
  app.put('/w/:ws/members/:id/shares', async (req) => {
    const a = await access(req);
    a.require('members.manage');
    const { id } = parse(idParam, req.params);
    const { shares } = parse(putGuestSharesSchema, req.body);
    const member = await a.ws.one(members, eq(members.id, id));
    if (!member) throw notFound();
    if ((await roleById(a, member.roleId)).kind !== 'guest') throw badRequest('Only guests have shares; members see everything');
    await validateShares(a.ws, shares);
    await a.ws.tx(async (ws) => {
      await ws.delete(guestShares, eq(guestShares.memberId, id));
      await ws.insertMany(guestShares, shares.map((s) => ({ ...s, memberId: id })));
    });
    await record(a, { objectType: 'member', objectId: id, action: 'shares_changed', change: { shares } }, 'members');
    return { shares: await a.ws.select(guestShares, { where: eq(guestShares.memberId, id) }) };
  });

  // ------------------------------------------------------------ roles

  app.get('/w/:ws/roles', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw notFound();
    return { roles: await a.ws.select(roles, { orderBy: [roles.createdAt] }) };
  });

  app.post('/w/:ws/roles', async (req) => {
    const a = await access(req);
    a.require('roles.manage');
    const body = parse(createRoleSchema, req.body);
    const role = await a.ws.insert(roles, { ...body, systemKey: null });
    await record(a, { objectType: 'role', objectId: role.id, action: 'created', change: body }, 'members');
    return { role };
  });

  app.patch('/w/:ws/roles/:id', async (req) => {
    const a = await access(req);
    a.require('roles.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateRoleSchema, req.body);
    const role = await roleById(a, id);
    if (role.systemKey === 'owner') throw badRequest('The owner role always has every permission');
    const [updated] = await a.ws.update(roles, eq(roles.id, id), body);
    await record(a, { objectType: 'role', objectId: id, action: 'updated', change: body }, 'members');
    return { role: updated };
  });

  app.delete('/w/:ws/roles/:id', async (req) => {
    const a = await access(req);
    a.require('roles.manage');
    const { id } = parse(idParam, req.params);
    const role = await roleById(a, id);
    if (role.systemKey) throw badRequest('Built-in roles cannot be deleted');
    if ((await a.ws.select(members, { where: eq(members.roleId, id), limit: 1 })).length)
      throw badRequest('Move everyone off this role first');
    await a.ws.delete(roles, eq(roles.id, id));
    await record(a, { objectType: 'role', objectId: id, action: 'deleted' }, 'members');
    return { ok: true };
  });

  // ------------------------------------------------------------ invites

  app.get('/w/:ws/invites', async (req) => {
    const a = await access(req);
    a.require('members.manage');
    const rows = await a.ws.select(invites, {
      where: and(isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())),
      orderBy: [invites.createdAt],
    });
    return { invites: rows.map(({ tokenHash: _t, ...r }) => r) };
  });

  /** Returns the invite link once; only its hash is stored. */
  app.post('/w/:ws/invites', async (req) => {
    const a = await access(req);
    a.require('members.manage');
    const body = parse(createInviteSchema, req.body);
    const role = await assertCanAssign(a, body.roleId);
    if (role.kind === 'guest') await validateShares(a.ws, body.shares);
    await requireSeat(a.ws, role.kind);
    const token = newToken();
    const invite = await a.ws.insert(invites, {
      email: body.email.toLowerCase(),
      roleId: body.roleId,
      tokenHash: sha256(token),
      shares: role.kind === 'guest' ? body.shares : [],
      invitedBy: a.userId,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    });
    await publish({ workspaceId: a.workspaceId, topic: 'members' });
    const { tokenHash: _t, ...safe } = invite;
    const link = `${config.appUrl}/invite/${token}`;
    const workspace = await getWorkspace(a.workspaceId);
    sendMailInBackground(inviteMail(invite.email, requireUser(req).name, workspace.name, link), req.log);
    /** emailed: false means no mail server is set up, so the link must be passed on by hand. */
    return { invite: safe, link, emailed: mailEnabled() };
  });

  app.delete('/w/:ws/invites/:id', async (req) => {
    const a = await access(req);
    a.require('members.manage');
    const { id } = parse(idParam, req.params);
    const [gone] = await a.ws.delete(invites, eq(invites.id, id));
    if (!gone) throw notFound();
    return { ok: true };
  });

  // The two routes below are reached by token, before the caller is a member.

  app.get('/invites/:token', async (req) => {
    const { token } = parse(tokenParam, req.params);
    return { invite: await inviteForToken(token) };
  });

  app.post('/invites/:token/accept', async (req) => {
    const user = requireUser(req);
    const { token } = parse(tokenParam, req.params);
    const workspaceId = await acceptInvite(token, user);
    await publish({ workspaceId, topic: 'members' });
    return { workspaceId };
  });
}
