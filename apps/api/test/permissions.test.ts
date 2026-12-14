import { describe, it, expect, beforeAll } from 'vitest';
import { join, roleId, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Owner');
  A = await seedWorkspace(owner);
});

describe('roles and permissions', () => {
  it('lets a member work on tasks but not change structure or settings', async () => {
    const member = await signup('Member');
    await join(owner, A.w, member, 'member');
    const { task } = await member.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Member task' });
    expect(task.title).toBe('Member task');
    expect((await member.req('POST', `${A.w}/spaces`, { name: 'Nope' })).statusCode).toBe(403);
    expect((await member.req('PUT', `${A.w}/spaces/${A.space.id}/drips`, { drips: [] })).statusCode).toBe(403);
    expect((await member.req('POST', `${A.w}/roles`, { name: 'x', kind: 'member', permissions: [] })).statusCode).toBe(404);
  });

  it('has the four built-in roles only, with permissions fixed in code', async () => {
    const { roles } = await owner.get(`${A.w}/roles`);
    expect(roles.map((r: any) => r.systemKey).sort()).toEqual(['admin', 'guest', 'member', 'owner']);
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    // No route creates, edits or deletes a role.
    expect((await owner.req('POST', `${A.w}/roles`, { name: 'x', kind: 'member', permissions: [] })).statusCode).toBe(404);
    expect((await owner.req('PATCH', `${A.w}/roles/${memberRole.id}`, { permissions: [] })).statusCode).toBe(404);
    expect((await owner.req('DELETE', `${A.w}/roles/${memberRole.id}`)).statusCode).toBe(404);

    // A changed row in the database does not change what a built-in role may do.
    const { scoped } = await import('../src/data/scoped.ts');
    const { roles: rolesTable } = await import('../src/db/schema.ts');
    const { eq } = await import('drizzle-orm');
    const ws = scoped(A.workspace.id);
    await ws.update(rolesTable, eq(rolesTable.id, memberRole.id), { permissions: ['structure.manage'] });
    const member = await signup('Fixed');
    await join(owner, A.w, member, 'member');
    expect((await member.req('POST', `${A.w}/spaces`, { name: 'Nope' })).statusCode).toBe(403);
    expect((await member.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'Yes' })).statusCode).toBe(200);
  });

  it('honours the stored permissions of a role row that is not built in', async () => {
    // The core never creates one, but an edition built on it may.
    const { scoped } = await import('../src/data/scoped.ts');
    const { roles: rolesTable, members: membersTable } = await import('../src/db/schema.ts');
    const { eq } = await import('drizzle-orm');
    const ws = scoped(A.workspace.id);
    const custom = await ws.insert(rolesTable, { name: 'Structure only', kind: 'member', systemKey: null, permissions: ['structure.manage'] });
    const planner = await signup('Planner');
    await join(owner, A.w, planner, 'member');
    await ws.update(membersTable, eq(membersTable.userId, planner.userId), { roleId: custom.id });
    expect((await planner.req('POST', `${A.w}/spaces`, { name: 'Planner space' })).statusCode).toBe(200);
    const createTask = () => planner.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'x' });
    expect((await createTask()).statusCode).toBe(403);

    await ws.update(rolesTable, eq(rolesTable.id, custom.id), { permissions: ['comments.create', 'tasks.create'] });
    expect((await createTask()).statusCode).toBe(200);
    const createList = await planner.req('POST', `${A.w}/lists`, { name: 'Another', spaceId: A.space.id });
    expect(createList.statusCode).toBe(403);

    // Revocation applies on the next request in the same session.
    await ws.update(rolesTable, eq(rolesTable.id, custom.id), { permissions: ['comments.create'] });
    expect((await createTask()).statusCode).toBe(403);
  });

  it('keeps the owner role safe', async () => {
    const admin = await signup('Admin');
    await join(owner, A.w, admin, 'admin');
    const ownerRole = await roleId(owner, A.w, 'owner');
    const { members } = await admin.get(`${A.w}/members`);
    const me = members.find((m: any) => m.userId === admin.userId);
    expect((await admin.req('PATCH', `${A.w}/members/${me.id}`, { roleId: ownerRole })).statusCode).toBe(403);
    const ownerMember = members.find((m: any) => m.userId === owner.userId);
    expect((await owner.req('DELETE', `${A.w}/members/${ownerMember.id}`)).statusCode).toBe(400);
  });

  it('only accepts an invite for the invited email', async () => {
    const intended = await signup('Intended');
    const other = await signup('Other');
    const { link } = await owner.post(`${A.w}/invites`, { email: intended.email, roleId: await roleId(owner, A.w, 'member') });
    const token = link.split('/invite/')[1];
    expect((await other.req('POST', `/api/invites/${token}/accept`)).statusCode).toBe(403);
    await intended.post(`/api/invites/${token}/accept`);
    expect((await intended.req('POST', `/api/invites/${token}/accept`)).statusCode).toBe(404);
  });
});

describe('client guests', () => {
  let viewer: Client;
  let editor: Client;

  beforeAll(async () => {
    viewer = await signup('Viewer');
    editor = await signup('Editor');
    await join(owner, A.w, viewer, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
    await join(owner, A.w, editor, 'guest', [{ scopeType: 'folder', scopeId: A.folder.id, canEdit: true }]);
  });

  it('shows a guest only what was shared, and the path to it', async () => {
    const tree = await viewer.get(`${A.w}/tree`);
    expect(tree.lists.map((l: any) => l.id)).toEqual([A.list.id]);
    expect(tree.folders.map((f: any) => f.id)).toEqual([A.folder.id]);
    expect(tree.spaces.map((s: any) => s.id)).toEqual([A.space.id]);
  });

  it('hides unshared Lists and their tasks', async () => {
    expect((await viewer.req('GET', `${A.w}/lists/${A.otherList.id}/tasks`)).statusCode).toBe(404);
    expect((await viewer.req('GET', `${A.w}/tasks/${A.hiddenTask.id}`)).statusCode).toBe(404);
    expect((await viewer.req('POST', `${A.w}/tasks/${A.hiddenTask.id}/comments`, { body: 'hi' })).statusCode).toBe(404);
  });

  it('lets a view-only guest read and comment, but not edit', async () => {
    const { tasks } = await viewer.get(`${A.w}/lists/${A.list.id}/tasks`);
    expect(tasks.length).toBeGreaterThan(0);
    await viewer.post(`${A.w}/tasks/${A.task.id}/comments`, { body: 'Approved by client' });
    expect((await viewer.req('PATCH', `${A.w}/tasks/${A.task.id}`, { title: 'x' })).statusCode).toBe(403);
    expect((await viewer.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'x' })).statusCode).toBe(403);
  });

  it('keeps a view-only share to reading: no comments', async () => {
    const reader = await signup('Reader');
    await join(owner, A.w, reader, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false, canComment: false }]);
    const { me } = await reader.get(A.w);
    expect(me.commentableListIds).toEqual([]);
    expect((await reader.get(`${A.w}/tasks/${A.task.id}`)).task.id).toBe(A.task.id);
    const res = await reader.req('POST', `${A.w}/tasks/${A.task.id}/comments`, { body: 'hi' });
    expect(res.statusCode).toBe(403);

    // A second share that allows comments on the same List wins.
    const { members } = await owner.get(`${A.w}/members`);
    const m = members.find((x: any) => x.userId === reader.userId);
    await owner.put(`${A.w}/members/${m.id}/shares`, {
      shares: [
        { scopeType: 'list', scopeId: A.list.id, canComment: false },
        { scopeType: 'folder', scopeId: A.folder.id, canComment: true },
      ],
    });
    await reader.post(`${A.w}/tasks/${A.task.id}/comments`, { body: 'Now I can' });
    // Edit access always includes commenting.
    await owner.put(`${A.w}/members/${m.id}/shares`, { shares: [{ scopeType: 'list', scopeId: A.list.id, canEdit: true, canComment: false }] });
    expect((await reader.get(A.w)).me.commentableListIds).toEqual([A.list.id]);
  });

  it('lets an editing guest change tasks in shared Lists, but never delete', async () => {
    const { task } = await editor.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Client request' });
    await editor.patch(`${A.w}/tasks/${task.id}`, { title: 'Client request (edited)' });
    expect((await editor.req('DELETE', `${A.w}/tasks/${task.id}`)).statusCode).toBe(403);
    expect((await editor.req('POST', `${A.w}/tasks`, { listId: A.otherList.id, title: 'x' })).statusCode).toBe(404);
  });

  it('hides member emails from guests', async () => {
    const { members } = await viewer.get(`${A.w}/members`);
    expect(members.every((m: any) => m.email === null)).toBe(true);
  });

  it('cannot see workspace-level settings', async () => {
    expect((await viewer.req('GET', `${A.w}/fields?scopeType=space&scopeId=${A.space.id}`)).statusCode).toBe(404);
    expect((await viewer.req('GET', `${A.w}/invites`)).statusCode).toBe(403);
    expect((await viewer.req('GET', `${A.w}/spaces/${A.space.id}/drips`)).statusCode).toBe(404);
    expect((await viewer.req('GET', `${A.w}/roles`)).statusCode).toBe(404);
  });
});
