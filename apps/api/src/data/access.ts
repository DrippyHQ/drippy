import { eq, inArray } from 'drizzle-orm';
import { rolePermissions, type Permission } from '@drippy/shared';
import { scoped, type Scoped } from './scoped.ts';
import { db } from '../db/client.ts';
import { folders, guestShares, lists, members, roles, spaces, workspaces, type WorkspaceStatus } from '../db/schema.ts';
import { forbidden, notFound } from '../lib/errors.ts';

/**
 * Everything a request needs to know about who is acting in a workspace:
 * a scoped data handle, the member's role and permissions, and for guests,
 * which Lists they can see and edit.
 */
export interface Access {
  ws: Scoped;
  workspaceId: string;
  userId: string;
  memberId: string;
  roleId: string;
  roleName: string;
  /** Set by the operator; see workspaces.status. */
  workspaceStatus: WorkspaceStatus;
  isGuest: boolean;
  permissions: Set<string>;
  /** null means every List in the workspace. */
  visibleListIds: Set<string> | null;
  editableListIds: Set<string> | null;
  commentableListIds: Set<string> | null;
  can(p: Permission): boolean;
  require(p: Permission): void;
  canSeeList(listId: string): boolean;
  /** Guests may comment only where a share allows it; members wherever they can see. */
  canCommentOnList(listId: string): boolean;
  /** Throws 404 when the List is hidden, 403 when it is visible but not editable. */
  requireList(listId: string, mode: 'read' | 'edit'): void;
  /** requireList, plus a check that the List exists in this workspace. */
  loadList(listId: string, mode: 'read' | 'edit'): Promise<typeof lists.$inferSelect>;
}

export async function loadAccess(userId: string, workspaceId: string): Promise<Access> {
  const ws = scoped(workspaceId);
  const member = await ws.one(members, eq(members.userId, userId));
  // Not a member looks the same as "no such workspace".
  if (!member) throw notFound('Workspace not found');
  const role = await ws.one(roles, eq(roles.id, member.roleId));
  if (!role) throw notFound('Workspace not found');
  const [workspace] = await db.select({ status: workspaces.status }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!workspace) throw notFound('Workspace not found');

  const isGuest = role.kind === 'guest';
  const permissions = new Set<string>(rolePermissions(role));
  let visibleListIds: Set<string> | null = null;
  let editableListIds: Set<string> | null = null;
  let commentableListIds: Set<string> | null = null;

  if (isGuest) {
    const shares = await ws.select(guestShares, { where: eq(guestShares.memberId, member.id) });
    visibleListIds = new Set();
    editableListIds = new Set();
    commentableListIds = new Set();
    const resolved = await resolveShares(ws, shares);
    for (const { listId, canEdit, canComment } of resolved) {
      visibleListIds.add(listId);
      if (canEdit) editableListIds.add(listId);
      if (canEdit || canComment) commentableListIds.add(listId);
    }
  }

  const access: Access = {
    ws,
    workspaceId,
    userId,
    memberId: member.id,
    roleId: role.id,
    roleName: role.name,
    workspaceStatus: workspace.status,
    isGuest,
    permissions,
    visibleListIds,
    editableListIds,
    commentableListIds,
    can: (p) => permissions.has(p),
    require(p) {
      if (!permissions.has(p)) throw forbidden();
    },
    canSeeList: (listId) => visibleListIds === null || visibleListIds.has(listId),
    canCommentOnList: (listId) => commentableListIds === null || commentableListIds.has(listId),
    requireList(listId, mode) {
      if (!access.canSeeList(listId)) throw notFound('List not found');
      if (mode === 'edit' && editableListIds !== null && !editableListIds.has(listId)) throw forbidden();
    },
    async loadList(listId, mode) {
      access.requireList(listId, mode);
      const list = await ws.one(lists, eq(lists.id, listId));
      if (!list) throw notFound('List not found');
      return list;
    },
  };
  return access;
}

/** Expands Space and Folder shares into the Lists they contain. */
async function resolveShares(
  ws: Scoped,
  shares: { scopeType: string; scopeId: string; canEdit: boolean; canComment: boolean }[],
): Promise<{ listId: string; canEdit: boolean; canComment: boolean }[]> {
  if (shares.length === 0) return [];
  const all = await ws.select(lists, { where: eq(lists.archived, false) });
  const allFolders = await ws.select(folders);
  const childrenOf = new Map<string, string[]>();
  for (const f of allFolders) {
    if (!f.parentFolderId) continue;
    const arr = childrenOf.get(f.parentFolderId) ?? [];
    arr.push(f.id);
    childrenOf.set(f.parentFolderId, arr);
  }
  const descendants = (folderId: string) => {
    const out = new Set([folderId]);
    const stack = [folderId];
    while (stack.length) for (const c of childrenOf.get(stack.pop()!) ?? []) if (!out.has(c)) (out.add(c), stack.push(c));
    return out;
  };

  // Several shares can reach the same List; the most generous wins.
  const result = new Map<string, { canEdit: boolean; canComment: boolean }>();
  const grant = (listId: string, s: { canEdit: boolean; canComment: boolean }) => {
    const prev = result.get(listId);
    result.set(listId, { canEdit: !!prev?.canEdit || s.canEdit, canComment: !!prev?.canComment || s.canComment || s.canEdit });
  };
  for (const s of shares) {
    if (s.scopeType === 'list') {
      if (all.some((l) => l.id === s.scopeId)) grant(s.scopeId, s);
    } else if (s.scopeType === 'space') {
      for (const l of all) if (l.spaceId === s.scopeId) grant(l.id, s);
    } else if (s.scopeType === 'folder') {
      const fs = descendants(s.scopeId);
      for (const l of all) if (l.folderId && fs.has(l.folderId)) grant(l.id, s);
    }
  }
  return [...result].map(([listId, r]) => ({ listId, ...r }));
}

/** Checks that every share points at a real object in this workspace. */
export async function validateShares(ws: Scoped, shares: { scopeType: string; scopeId: string }[]) {
  const byType = { space: [] as string[], folder: [] as string[], list: [] as string[] };
  for (const s of shares) byType[s.scopeType as keyof typeof byType].push(s.scopeId);
  const check = async (table: typeof spaces | typeof folders | typeof lists, ids: string[]) => {
    if (!ids.length) return;
    const found = await ws.select(table, { where: inArray(table.id, ids) });
    if (found.length !== new Set(ids).size) throw notFound('Shared item not found');
  };
  await check(spaces, byType.space);
  await check(folders, byType.folder);
  await check(lists, byType.list);
}
