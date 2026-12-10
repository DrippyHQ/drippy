import { describe, expect, it, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let member: Client;
let guest: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Owner');
  member = await signup('Mia');
  guest = await signup('Client');
  A = await seedWorkspace(owner);
  await join(owner, A.w, member, 'member');
  await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
});

describe('Space overview', () => {
  it('counts tasks by status, due date and person', async () => {
    const meta = await owner.get(`${A.w}/lists/${A.list.id}/meta`);
    const done = meta.statuses.find((s: any) => s.category === 'done');
    const today = '2026-06-10';
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Late', dueDate: '2026-06-01', assigneeIds: [member.userId], priority: 'urgent' });
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Soon', dueDate: '2026-06-12', assigneeIds: [member.userId, owner.userId] });
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Finished', dueDate: '2026-06-01', statusId: done.id, assigneeIds: [member.userId] });

    const o = await member.get(`${A.w}/spaces/${A.space.id}/overview?today=${today}`);
    // Seed: 2 top-level open tasks (subtask left out) + Late + Soon open, Finished done.
    expect(o.totals).toMatchObject({ total: 5, open: 4, done: 1, overdue: 1, dueThisWeek: 1, noDueDate: 2, unassigned: 2 });
    expect(o.byStatus.reduce((n: number, s: any) => n + s.count, 0)).toBe(5);
    expect(o.byStatus.find((s: any) => s.category === 'done').count).toBe(1);
    expect(o.byAssignee.find((p: any) => p.userId === member.userId)).toMatchObject({ name: 'Mia', open: 2, overdue: 1 });
    expect(o.byAssignee.find((p: any) => p.userId === owner.userId)).toMatchObject({ open: 1, overdue: 0 });
    expect(o.byPriority.find((p: any) => p.priority === 'urgent').count).toBe(1);
  });

  it('is for members only', async () => {
    expect((await guest.req('GET', `${A.w}/spaces/${A.space.id}/overview`)).statusCode).toBe(404);
    expect((await member.req('GET', `${A.w}/spaces/${A.space.id}/overview?today=tomorrow`)).statusCode).toBe(400);
  });
});
