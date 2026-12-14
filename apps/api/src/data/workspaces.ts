import { eq } from 'drizzle-orm';
import { SYSTEM_ROLES } from '@drippy/shared';
import { db } from '../db/client.ts';
import { lists, members, roles, spaces, statuses, views, workspaces } from '../db/schema.ts';
import { scoped, type Scoped } from './scoped.ts';
import { between } from '../lib/position.ts';

/** The workspaces a user belongs to. Crosses workspaces by design: it is keyed by user. */
export async function workspacesForUser(userId: string) {
  return db
    .select({ id: workspaces.id, name: workspaces.name, roleName: roles.name, roleKind: roles.kind })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.userId, userId))
    .orderBy(workspaces.createdAt);
}

export const DEFAULT_STATUSES = [
  { name: 'To do', color: '#8a94a6', category: 'todo' as const },
  { name: 'In progress', color: '#2f80ed', category: 'active' as const },
  { name: 'With client', color: '#e2a03f', category: 'active' as const },
  { name: 'Done', color: '#27ae60', category: 'done' as const },
  { name: 'Closed', color: '#5f6b7a', category: 'closed' as const },
];

export const DEFAULT_VIEW_CONFIG = { filters: [], sort: null, groupBy: null, showSubtasks: false, showClosed: false };

/** Creates a Space with the default statuses. */
export async function createSpace(ws: Scoped, input: { name: string; color?: string; position: string }) {
  const space = await ws.insert(spaces, input);
  let pos: string | null = null;
  await ws.insertMany(
    statuses,
    DEFAULT_STATUSES.map((s) => ({ ...s, scopeType: 'space' as const, scopeId: space.id, position: (pos = between(pos, null)) })),
  );
  return space;
}

/** Creates a List with its two default views. */
export async function createList(
  ws: Scoped,
  input: { name: string; spaceId: string; folderId: string | null; position: string },
  userId: string | null,
) {
  const list = await ws.insert(lists, input);
  const first = between(null, null);
  await ws.insertMany(views, [
    { listId: list.id, name: 'List', type: 'list', config: DEFAULT_VIEW_CONFIG, position: first, createdBy: userId },
    { listId: list.id, name: 'Board', type: 'board', config: { ...DEFAULT_VIEW_CONFIG, groupBy: 'status' }, position: between(first, null), createdBy: userId },
  ]);
  return list;
}

/** Creates a workspace with the system roles, its owner, and a starter Space and List. */
export async function createWorkspace(userId: string, name: string) {
  return (await seedWorkspace(name, userId)).workspace;
}

/**
 * Creates a workspace with the system roles and a starter Space and List.
 * With an owner it also adds them as a member; without one (the admin
 * commands) the caller invites the owner instead. Returns the owner role id.
 */
export async function seedWorkspace(name: string, ownerUserId: string | null, extra: Partial<typeof workspaces.$inferInsert> = {}) {
  return db.transaction(async (tx) => {
    const [workspace] = await tx.insert(workspaces).values({ ...extra, name }).returning();
    const ws = scoped(workspace!.id, tx as never);
    const roleRows = await ws.insertMany(
      roles,
      SYSTEM_ROLES.map((r) => ({ systemKey: r.key, name: r.name, kind: r.kind, permissions: [...r.permissions] })),
    );
    const owner = roleRows.find((r) => r.systemKey === 'owner')!;
    if (ownerUserId) await ws.insert(members, { userId: ownerUserId, roleId: owner.id });
    const space = await createSpace(ws, { name: 'Clients', position: between(null, null) });
    await createList(ws, { name: 'Getting started', spaceId: space.id, folderId: null, position: between(null, null) }, ownerUserId);
    return { workspace: workspace!, ownerRoleId: owner.id };
  });
}

export async function getWorkspace(workspaceId: string) {
  const [w] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  return w!;
}

export async function renameWorkspace(workspaceId: string, name: string) {
  const [w] = await db.update(workspaces).set({ name }).where(eq(workspaces.id, workspaceId)).returning();
  return w!;
}
