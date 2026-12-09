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
    expect((await member.req('POST', `${A.w}/roles`, { name: 'x', kind: 'member', permissions: [] })).statusCode).toBe(403);
  });

  it('reads permissions from data: a custom role can be given structure rights', async () => {
    const planner = await signup('Planner');
    const { role } = await owner.post(`${A.w}/roles`, { name: 'Structure only', kind: 'member', permissions: ['structure.manage'] });
    const { link } = await owner.post(`${A.w}/invites`, { email: planner.email, roleId: role.id });
    await planner.post(`/api/invites/${link.split('/invite/')[1]}/accept`);
    const { space } = await planner.post(`${A.w}/spaces`, { name: 'Planner space' });
    expect(space.name).toBe('Planner space');
    expect((await planner.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'x' })).statusCode).toBe(403);

    // Take the permission away and it stops working at once.
    await owner.patch(`${A.w}/roles/${role.id}`, { permissions: [] });
    expect((await planner.req('POST', `${A.w}/spaces`, { name: 'Again' })).statusCode).toBe(403);
  });

  it('keeps the owner role safe', async () => {
    const admin = await signup('Admin');
    await join(owner, A.w, admin, 'admin');
    const ownerRole = await roleId(owner, A.w, 'owner');
    const { members } = await admin.get(`${A.w}/members`);
    const me = members.find((m: any) => m.userId === admin.userId);
    expect((await admin.req('PATCH', `${A.w}/members/${me.id}`, { roleId: ownerRole })).statusCode).toBe(403);
    expect((await owner.req('PATCH', `${A.w}/roles/${ownerRole}`, { permissions: [] })).statusCode).toBe(400);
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
