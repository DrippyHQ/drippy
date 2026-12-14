/**
 * Operator commands (`drippy admin …`): creating workspaces for an owner,
 * status, plan limits, and moving a workspace by export and import.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getApp, join, seedWorkspace, signup, type Client } from './helpers.ts';
import { runAdmin } from '../src/admin.ts';
import {
  createWorkspaceFor,
  deleteWorkspace,
  exportWorkspace,
  getWorkspaceInfo,
  importWorkspace,
  setPlan,
  setStatus,
} from '../src/data/admin.ts';

let alice: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  await getApp();
  alice = await signup('Alice');
  A = await seedWorkspace(alice);
});

describe('workspace:create', () => {
  it('makes an existing user the owner straight away', async () => {
    const r = await createWorkspaceFor({ name: 'For Alice', ownerEmail: alice.email.toUpperCase(), plan: 'team' });
    expect(r.ownerUserId).toBe(alice.userId);
    expect(r.inviteLink).toBeNull();
    const { me } = await alice.get(`/api/w/${r.workspace.id}`);
    expect(me.roleName).toBe('Owner');
    const { tree } = { tree: await alice.get(`/api/w/${r.workspace.id}/tree`) };
    expect(tree.lists.map((l: any) => l.name)).toEqual(['Getting started']);
  });

  it('invites an owner who has no account yet', async () => {
    const email = `new-${randomUUID().slice(0, 8)}@example.com`;
    const r = await createWorkspaceFor({ name: 'New agency', ownerEmail: email, limits: { maxMembers: 5 } });
    expect(r.inviteLink).toMatch(/\/invite\//);
    const app = await getApp();
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email, name: 'New', password: 'correct horse battery' } });
    const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const token = r.inviteLink!.split('/invite/')[1];
    const accepted = await app.inject({ method: 'POST', url: `/api/invites/${token}/accept`, headers: { cookie } });
    expect(accepted.statusCode).toBe(200);
    const me = await app.inject({ method: 'GET', url: `/api/w/${r.workspace.id}`, headers: { cookie } });
    expect(me.json().me.roleName).toBe('Owner');
  });
});

describe('workspace status', () => {
  it('read_only allows reading and refuses every change', async () => {
    await setStatus(A.workspace.id, 'read_only');
    expect((await alice.req('GET', `${A.w}/tree`)).statusCode).toBe(200);
    const write = await alice.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'Nope' });
    expect(write.statusCode).toBe(423);
    expect(write.json().code).toBe('workspace_read_only');
    await setStatus(A.workspace.id, 'active');
    expect((await alice.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'Yes' })).statusCode).toBe(200);
  });

  it('suspended refuses reads too', async () => {
    await setStatus(A.workspace.id, 'suspended');
    const res = await alice.req('GET', `${A.w}/tree`);
    expect(res.statusCode).toBe(423);
    expect(res.json().code).toBe('workspace_suspended');
    await setStatus(A.workspace.id, 'active');
  });

  it('rejects an unknown status', async () => {
    await expect(setStatus(A.workspace.id, 'paused')).rejects.toThrow(/Status must be one of/);
  });
});

describe('plan limits', () => {
  it('refuses a member invite over the member limit, and lifts it again', async () => {
    const info = await getWorkspaceInfo(A.workspace.id);
    // The owner plus the seeded pending member invite.
    expect(info.seats.members).toBe(2);
    await setPlan(A.workspace.id, 'free', { maxMembers: 2 });
    const { roles } = await alice.get(`${A.w}/roles`);
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    const res = await alice.req('POST', `${A.w}/invites`, { email: 'over@example.com', roleId: memberRole.id });
    expect(res.statusCode).toBe(402);
    expect(res.json().code).toBe('plan_limit');
    await setPlan(A.workspace.id, 'team', {});
    expect((await alice.req('POST', `${A.w}/invites`, { email: 'over@example.com', roleId: memberRole.id })).statusCode).toBe(200);
  });

  it('counts guests separately', async () => {
    await setPlan(A.workspace.id, 'free', { maxGuests: 0 });
    const { roles } = await alice.get(`${A.w}/roles`);
    const guestRole = roles.find((r: any) => r.systemKey === 'guest');
    const res = await alice.req('POST', `${A.w}/invites`, {
      email: 'client@example.com',
      roleId: guestRole.id,
      shares: [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }],
    });
    expect(res.statusCode).toBe(402);
    await setPlan(A.workspace.id, null, {});
  });

  it('refuses turning a guest into a member over the member limit', async () => {
    const carol = await signup('Carol');
    await join(alice, A.w, carol, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
    const used = (await getWorkspaceInfo(A.workspace.id)).seats.members;
    await setPlan(A.workspace.id, 'free', { maxMembers: used });
    const { members } = await alice.get(`${A.w}/members`);
    const carolMember = members.find((m: any) => m.userId === carol.userId);
    const { roles } = await alice.get(`${A.w}/roles`);
    const memberRole = roles.find((r: any) => r.systemKey === 'member');
    const res = await alice.req('PATCH', `${A.w}/members/${carolMember.id}`, { roleId: memberRole.id });
    expect(res.statusCode).toBe(402);
    await setPlan(A.workspace.id, null, {});
  });
});

describe('export and import', () => {
  it('leaves password hashes out unless asked', async () => {
    const plain = await exportWorkspace(A.workspace.id);
    expect(plain.users.every((u) => !('password_hash' in u))).toBe(true);
    const full = await exportWorkspace(A.workspace.id, { withCredentials: true });
    expect(full.users.find((u) => u.id === alice.userId)?.password_hash).toBeTruthy();
  });

  it('round-trips a workspace: delete it, import it, and everything is back', async () => {
    await alice.patch(`${A.w}/tasks/${A.task.id}/personal`, { favorite: true });
    expect((await exportWorkspace(A.workspace.id)).tables.personal_tasks).toBeUndefined();
    const before = await alice.get(`${A.w}/tree`);
    const task = await alice.get(`${A.w}/tasks/${A.task.id}`);
    const data = JSON.parse(JSON.stringify(await exportWorkspace(A.workspace.id, { withCredentials: true })));
    await deleteWorkspace(A.workspace.id);
    expect((await alice.req('GET', `${A.w}/tree`)).statusCode).toBe(404);

    const result = await importWorkspace(data);
    expect(result.workspaceId).toBe(A.workspace.id);
    expect(result.matchedUsers).toBe(data.users.length);
    expect(await alice.get(`${A.w}/tree`)).toEqual(before);
    expect((await alice.get(`${A.w}/my-work`)).tasks).toContainEqual(expect.objectContaining({ id: A.task.id, favorite: true }));
    expect(await alice.get(`${A.w}/tasks/${A.task.id}`)).toEqual(task);
  });

  it('refuses to import over an existing workspace', async () => {
    const data = await exportWorkspace(A.workspace.id);
    await expect(importWorkspace(JSON.parse(JSON.stringify(data)))).rejects.toThrow(/already exists/);
  });

  it('points rows at the existing account when the same email has a different id here', async () => {
    const dave = await signup('Dave');
    const D = await seedWorkspace(dave, 'Dave Co');
    const data = JSON.parse(JSON.stringify(await exportWorkspace(D.workspace.id)));
    await deleteWorkspace(D.workspace.id);
    // Pretend the export came from another server, where Dave had another id.
    const otherId = randomUUID();
    const moved = JSON.parse(JSON.stringify(data).split(dave.userId).join(otherId));
    const result = await importWorkspace(moved);
    expect(result.createdUsers).toBe(0);
    const { members } = await dave.get(`${D.w}/members`);
    expect(members.map((m: any) => m.userId)).toEqual([dave.userId]);
    const { task } = await dave.get(`${D.w}/tasks/${D.task.id}`);
    expect(task.createdBy).toBe(dave.userId);
  });

  it('refuses a file that is not an export', async () => {
    await expect(importWorkspace({ hello: 'world' } as never)).rejects.toThrow(/not a Drippy workspace export/);
  });
});

describe('the admin command line', () => {
  it('reports health and version', async () => {
    const r: any = await runAdmin(['health']);
    expect(r.ok).toBe(true);
    expect(r.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('lists workspaces with status, plan and seats', async () => {
    const r: any = await runAdmin(['workspace:list']);
    const a = r.workspaces.find((w: any) => w.id === A.workspace.id);
    expect(a).toMatchObject({ status: 'active', seats: { members: expect.any(Number) } });
  });

  it('sets a plan from JSON limits and keeps the plan name when only limits change', async () => {
    await runAdmin(['workspace:plan', '--id', A.workspace.id, '--plan', 'team', '--limits', '{"maxMembers":25}']);
    const r: any = await runAdmin(['workspace:plan', '--id', A.workspace.id, '--limits', '{"maxGuests":100}']);
    expect(r.workspace.plan).toBe('team');
    expect(r.workspace.limits).toEqual({ maxGuests: 100 });
    await expect(runAdmin(['workspace:plan', '--id', A.workspace.id, '--limits', '{"seats":3}'])).rejects.toThrow(/Unknown limit/);
    await runAdmin(['workspace:plan', '--id', A.workspace.id, '--plan', '', '--limits', '{}']);
  });

  it('needs --confirm with the same id to delete', async () => {
    await expect(runAdmin(['workspace:delete', '--id', A.workspace.id])).rejects.toThrow(/--confirm/);
    await expect(runAdmin(['workspace:delete', '--id', A.workspace.id, '--confirm', randomUUID()])).rejects.toThrow(/--confirm/);
  });

  it('explains unknown commands and missing options', async () => {
    await expect(runAdmin(['workspace:explode'])).rejects.toThrow(/Unknown command/);
    await expect(runAdmin(['workspace:get'])).rejects.toThrow(/--id is required/);
  });
});

describe('health endpoint', () => {
  it('reports the version', async () => {
    const app = await getApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toMatchObject({ ok: true, version: expect.any(String) });
  });
});
