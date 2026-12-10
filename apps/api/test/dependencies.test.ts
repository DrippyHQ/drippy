import { describe, expect, it, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;
let statuses: any[];
const make = async (title: string, listId = A.list.id) => (await owner.post(`${A.w}/tasks`, { listId, title })).task;

beforeAll(async () => {
  owner = await signup('Owner');
  A = await seedWorkspace(owner);
  statuses = (await owner.get(`${A.w}/lists/${A.list.id}/meta`)).statuses;
});

describe('task dependencies', () => {
  it('links tasks both ways and counts open blockers', async () => {
    const design = await make('Design');
    const build = await make('Build');
    const res = await owner.post(`${A.w}/tasks/${build.id}/dependencies`, { dependsOnId: design.id });
    expect(res.blockedBy).toEqual([expect.objectContaining({ id: design.id, title: 'Design', done: false })]);
    expect((await owner.get(`${A.w}/tasks/${design.id}`)).blocking.map((t: any) => t.id)).toEqual([build.id]);

    const row = async () => (await owner.get(`${A.w}/lists/${A.list.id}/tasks`)).tasks.find((t: any) => t.id === build.id);
    expect((await row()).openBlockers).toBe(1);
    await owner.patch(`${A.w}/tasks/${design.id}`, { statusId: statuses.find((s) => s.category === 'done').id });
    expect((await row()).openBlockers).toBe(0);
    expect((await owner.get(`${A.w}/tasks/${build.id}`)).blockedBy[0].done).toBe(true);

    // Adding twice is harmless; removing works.
    await owner.post(`${A.w}/tasks/${build.id}/dependencies`, { dependsOnId: design.id });
    const after = await owner.del(`${A.w}/tasks/${build.id}/dependencies/${design.id}`);
    expect(after.blockedBy).toEqual([]);
    const history = (await owner.get(`${A.w}/tasks/${build.id}`)).activity.map((x: any) => x.action);
    expect(history).toEqual(expect.arrayContaining(['dependency_added', 'dependency_removed']));
  });

  it('refuses itself and loops', async () => {
    const a = await make('A');
    const b = await make('B');
    const c = await make('C');
    expect((await owner.req('POST', `${A.w}/tasks/${a.id}/dependencies`, { dependsOnId: a.id })).statusCode).toBe(400);
    await owner.post(`${A.w}/tasks/${b.id}/dependencies`, { dependsOnId: a.id });
    await owner.post(`${A.w}/tasks/${c.id}/dependencies`, { dependsOnId: b.id });
    const loop = await owner.req('POST', `${A.w}/tasks/${a.id}/dependencies`, { dependsOnId: c.id });
    expect(loop.statusCode).toBe(400);
    expect(loop.json().error).toMatch(/loop/);
  });

  it('can cross Lists, goes away with deleted tasks, and hides what guests cannot see', async () => {
    const hidden = await make('Budget sign-off', A.otherList.id);
    const visible = await make('Publish post');
    await owner.post(`${A.w}/tasks/${visible.id}/dependencies`, { dependsOnId: hidden.id });

    const guest = await signup('Guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: true }]);
    const seen = await guest.get(`${A.w}/tasks/${visible.id}`);
    expect(seen.blockedBy).toEqual([]);
    // Guests can't point at tasks they can't see.
    expect((await guest.req('POST', `${A.w}/tasks/${visible.id}/dependencies`, { dependsOnId: A.hiddenTask.id })).statusCode).toBe(404);

    await owner.del(`${A.w}/tasks/${hidden.id}`);
    expect((await owner.get(`${A.w}/tasks/${visible.id}`)).blockedBy).toEqual([]);
  });
});
