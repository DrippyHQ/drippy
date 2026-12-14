import { describe, it, expect, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Estimator');
  A = await seedWorkspace(owner);
});

const create = (body: Record<string, unknown>) => owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Estimate me', ...body });

describe('time estimates', () => {
  it('is empty by default', async () => {
    const { task } = await create({});
    expect(task.timeEstimate).toBeNull();
  });

  it('stores whole minutes on create and update, and clears with null', async () => {
    const { task } = await create({ timeEstimate: 150 });
    expect(task.timeEstimate).toBe(150);
    const { task: longer } = await owner.patch(`${A.w}/tasks/${task.id}`, { timeEstimate: 600 });
    expect(longer.timeEstimate).toBe(600);
    const { task: cleared } = await owner.patch(`${A.w}/tasks/${task.id}`, { timeEstimate: null });
    expect(cleared.timeEstimate).toBeNull();
  });

  it('accepts zero and the 9,999 hour limit', async () => {
    expect((await create({ timeEstimate: 0 })).task.timeEstimate).toBe(0);
    expect((await create({ timeEstimate: 9999 * 60 })).task.timeEstimate).toBe(9999 * 60);
  });

  it('refuses negatives, fractions, text and values over the limit', async () => {
    for (const bad of [-1, 1.5, '2h', 9999 * 60 + 1, true]) {
      const res = await owner.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'x', timeEstimate: bad });
      expect(res.statusCode, String(bad)).toBe(400);
    }
  });

  it('leaves the estimate alone when other fields change', async () => {
    const { task } = await create({ timeEstimate: 45 });
    const { task: renamed } = await owner.patch(`${A.w}/tasks/${task.id}`, { title: 'Renamed' });
    expect(renamed.timeEstimate).toBe(45);
  });

  it('returns estimates for subtasks too, so parents can show a total', async () => {
    const { task: parent } = await create({ title: 'Parent', timeEstimate: 60 });
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'a', parentTaskId: parent.id, timeEstimate: 30 });
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'b', parentTaskId: parent.id, timeEstimate: 90 });
    const { subtasks } = await owner.get(`${A.w}/tasks/${parent.id}`);
    expect(subtasks.map((s: any) => s.timeEstimate)).toEqual([30, 90]);
    const { tasks } = await owner.get(`${A.w}/lists/${A.list.id}/tasks`);
    const under = tasks.filter((t: any) => t.parentTaskId === parent.id);
    expect(under.reduce((n: number, t: any) => n + t.timeEstimate, 0)).toBe(120);
  });

  it('keeps the estimate when the task moves to another List', async () => {
    const { task } = await create({ timeEstimate: 75 });
    const { task: moved } = await owner.patch(`${A.w}/tasks/${task.id}`, { listId: A.otherList.id });
    expect(moved.timeEstimate).toBe(75);
  });

  it('records changes in history', async () => {
    const { task } = await create({});
    await owner.patch(`${A.w}/tasks/${task.id}`, { timeEstimate: 30 });
    const { activity } = await owner.get(`${A.w}/tasks/${task.id}`);
    expect(activity[0].change).toEqual({ timeEstimate: 30 });
  });

  it('lets an editing guest set it, and refuses a view-only guest', async () => {
    const editor = await signup('Est editor');
    const viewer = await signup('Est viewer');
    await join(owner, A.w, editor, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: true }]);
    await join(owner, A.w, viewer, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
    const { task } = await create({});
    expect((await editor.patch(`${A.w}/tasks/${task.id}`, { timeEstimate: 20 })).task.timeEstimate).toBe(20);
    expect((await viewer.req('PATCH', `${A.w}/tasks/${task.id}`, { timeEstimate: 40 })).statusCode).toBe(403);
  });

  it('has a Drip, on by default, that a Space can turn off', async () => {
    const meta = await owner.get(`${A.w}/lists/${A.list.id}/meta`);
    expect(meta.drips.time_estimates).toBe(true);
    const { space } = await owner.post(`${A.w}/spaces`, { name: 'No estimates' });
    const { drips } = await owner.put(`${A.w}/spaces/${space.id}/drips`, { drips: [{ key: 'time_estimates', enabled: false }] });
    expect(drips.time_estimates).toBe(false);
  });
});
