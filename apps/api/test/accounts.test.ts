import { describe, expect, it } from 'vitest';
import { join, seedWorkspace, signup } from './helpers.ts';
import { runAdmin } from '../src/admin.ts';
import { outbox } from '../src/lib/mailer.ts';

const PASSWORD = 'correct horse battery';

describe('leaving a workspace', () => {
  it('lets a member leave, but not the last owner', async () => {
    const owner = await signup('Owner');
    const member = await signup('Mia');
    const A = await seedWorkspace(owner);
    await join(owner, A.w, member, 'member');
    const { me } = await member.get(A.w);
    await member.del(`${A.w}/members/${me.memberId}`);
    expect((await member.req('GET', A.w)).statusCode).toBe(404);
    const mine = (await owner.get(A.w)).me;
    expect((await owner.req('DELETE', `${A.w}/members/${mine.memberId}`)).statusCode).toBe(400);
  });
});

describe('deleting your account', () => {
  it('needs the email typed out and the password', async () => {
    const c = await signup('Careful');
    expect((await c.req('DELETE', '/api/me', { confirmEmail: 'nope@example.com', password: PASSWORD })).statusCode).toBe(400);
    expect((await c.req('DELETE', '/api/me', { confirmEmail: c.email, password: 'wrong password!' })).statusCode).toBe(400);
    expect((await c.req('GET', '/api/me')).statusCode).toBe(200);
  });

  it('is refused while you are the last owner of a workspace others use', async () => {
    const owner = await signup('Owner');
    const member = await signup('Mia');
    const A = await seedWorkspace(owner);
    await join(owner, A.w, member, 'member');
    const plan = await owner.get('/api/me/deletion');
    expect(plan.blocking.map((w: any) => w.id)).toEqual([A.workspace.id]);
    const res = await owner.req('DELETE', '/api/me', { confirmEmail: owner.email, password: PASSWORD });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('last_owner');
  });

  it('deletes the person, their solo workspaces, and unassigns them; the team keeps the work', async () => {
    const owner = await signup('Owner');
    const leaver = await signup('Leaver');
    const A = await seedWorkspace(owner);
    await join(owner, A.w, leaver, 'member');
    const solo = await seedWorkspace(leaver, 'Just me');
    const { task } = await leaver.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Theirs', assigneeIds: [leaver.userId, owner.userId] });
    await leaver.post(`${A.w}/tasks/${task.id}/comments`, { body: 'Done soon' });

    const before = outbox.length;
    const res = await leaver.req('DELETE', '/api/me', { confirmEmail: leaver.email.toUpperCase(), password: PASSWORD });
    expect(res.statusCode).toBe(200);
    expect(res.json().deletedWorkspaces).toEqual(['Just me']);
    expect(outbox.slice(before).some((m) => m.to === leaver.email && m.subject.includes('deleted'))).toBe(true);

    expect((await leaver.req('GET', '/api/me')).statusCode).toBe(401);
    expect((await owner.req('GET', solo.w)).statusCode).toBe(404);
    const { task: kept, comments } = await owner.get(`${A.w}/tasks/${task.id}`);
    expect(kept.assigneeIds).toEqual([owner.userId]);
    expect(comments[0]).toMatchObject({ body: 'Done soon', authorId: null });
    const { members } = await owner.get(`${A.w}/members`);
    expect(members.some((m: any) => m.userId === leaver.userId)).toBe(false);
  });

  it('operators can delete an account for a data-deletion request', async () => {
    const c = await signup('Request');
    await expect(runAdmin(['user:delete', '--email', c.email])).rejects.toThrow(/--confirm/);
    const r: any = await runAdmin(['user:delete', '--email', c.email, '--confirm', c.email]);
    expect(r.deleted).toBe(c.email);
    expect((await c.req('GET', '/api/me')).statusCode).toBe(401);
  });
});
