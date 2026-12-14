import { describe, it, expect, beforeAll } from 'vitest';
import { seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Owner');
  A = await seedWorkspace(owner);
});

describe('tasks', () => {
  it('orders tasks by fractional position and reorders by writing one row', async () => {
    const { list } = await owner.post(`${A.w}/lists`, { name: 'Order', spaceId: A.space.id });
    const t1 = (await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'one' })).task;
    const t2 = (await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'two' })).task;
    const t3 = (await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'three' })).task;
    // Move "three" between "one" and "two".
    await owner.patch(`${A.w}/tasks/${t3.id}`, { afterId: t1.id, beforeId: t2.id });
    const { tasks } = await owner.get(`${A.w}/lists/${list.id}/tasks`);
    expect(tasks.map((t: any) => t.title)).toEqual(['one', 'three', 'two']);
  });

  it('validates custom field values against the field definition', async () => {
    const bad = await owner.req('PATCH', `${A.w}/tasks/${A.task.id}`, { customValues: { [A.field.id]: 'tiktok' } });
    expect(bad.statusCode).toBe(400);
    const { task } = await owner.patch(`${A.w}/tasks/${A.task.id}`, { customValues: { [A.field.id]: 'li' } });
    expect(task.customValues[A.field.id]).toBe('li');
    const cleared = await owner.patch(`${A.w}/tasks/${A.task.id}`, { customValues: { [A.field.id]: null } });
    expect(cleared.task.customValues).toEqual({});
  });

  it('lets a List override its Space statuses, then falls back', async () => {
    const { list } = await owner.post(`${A.w}/lists`, { name: 'Approvals', spaceId: A.space.id });
    const { task } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'Banner' });
    const before = await owner.get(`${A.w}/lists/${list.id}/meta`);
    expect(before.statusesInherited).toBe(true);

    await owner.put(`${A.w}/statuses`, {
      scopeType: 'list',
      scopeId: list.id,
      statuses: [
        { name: 'Brief', color: '#888888', category: 'todo' },
        { name: 'Client review', color: '#e2a03f', category: 'active' },
        { name: 'Approved', color: '#27ae60', category: 'done' },
        { name: 'Archived', color: '#5f6b7a', category: 'closed' },
      ],
    });
    const after = await owner.get(`${A.w}/lists/${list.id}/meta`);
    expect(after.statusesInherited).toBe(false);
    expect(after.statuses.map((s: any) => s.name)).toEqual(['Brief', 'Client review', 'Approved', 'Archived']);
    // The task was "To do", so it lands on the List's first "todo" status.
    const moved = await owner.get(`${A.w}/tasks/${task.id}`);
    expect(moved.task.statusId).toBe(after.statuses[0].id);

    await owner.del(`${A.w}/lists/${list.id}/statuses`);
    const reset = await owner.get(`${A.w}/lists/${list.id}/meta`);
    expect(reset.statusesInherited).toBe(true);
    const back = await owner.get(`${A.w}/tasks/${task.id}`);
    expect(reset.statuses.map((s: any) => s.id)).toContain(back.task.statusId);
  });

  it('gives every status set exactly one Closed status', async () => {
    const meta = await owner.get(`${A.w}/lists/${A.list.id}/meta`);
    expect(meta.statuses.filter((s: any) => s.category === 'closed').map((s: any) => s.name)).toEqual(['Closed']);
    const put = (statuses: unknown[]) => owner.req('PUT', `${A.w}/statuses`, { scopeType: 'space', scopeId: A.space.id, statuses });
    const todo = { name: 'To do', color: '#888888', category: 'todo' };
    const closed = { name: 'Closed', color: '#5f6b7a', category: 'closed' };
    expect((await put([todo, { ...todo, name: 'Done', category: 'done' }])).statusCode).toBe(400);
    expect((await put([todo, closed, { ...closed, name: 'Gone' }])).statusCode).toBe(400);
    expect((await put([closed, todo])).statusCode).toBe(400);
  });

  it('never gives a new task the Closed status by default, and keeps a closed task closed when it moves', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Old idea' });
    const meta = await owner.get(`${A.w}/lists/${A.list.id}/meta`);
    expect(meta.statuses.find((s: any) => s.id === task.statusId).category).not.toBe('closed');

    const { list } = await owner.post(`${A.w}/lists`, { name: 'Elsewhere', spaceId: A.space.id });
    await owner.put(`${A.w}/statuses`, {
      scopeType: 'list',
      scopeId: list.id,
      statuses: [
        { name: 'Open', color: '#888888', category: 'todo' },
        { name: 'Shelved', color: '#5f6b7a', category: 'closed' },
      ],
    });
    const closedId = meta.statuses.find((s: any) => s.category === 'closed').id;
    await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: closedId });
    const moved = await owner.patch(`${A.w}/tasks/${task.id}`, { listId: list.id });
    const target = await owner.get(`${A.w}/lists/${list.id}/meta`);
    expect(target.statuses.find((s: any) => s.id === moved.task.statusId).name).toBe('Shelved');
  });

  it('respects Drips: subtasks and tasks in several Lists', async () => {
    await owner.put(`${A.w}/spaces/${A.space.id}/drips`, { drips: [{ key: 'subtasks', enabled: false }] });
    const res = await owner.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'x', parentTaskId: A.task.id });
    expect(res.statusCode).toBe(400);
    await owner.put(`${A.w}/spaces/${A.space.id}/drips`, { drips: [{ key: 'subtasks', enabled: true }] });

    expect((await owner.req('POST', `${A.w}/tasks/${A.task.id}/lists`, { listId: A.otherList.id })).statusCode).toBe(400);
    await owner.put(`${A.w}/spaces/${A.space.id}/drips`, { drips: [{ key: 'multi_list', enabled: true }] });
    await owner.post(`${A.w}/tasks/${A.task.id}/lists`, { listId: A.otherList.id });
    const { tasks } = await owner.get(`${A.w}/lists/${A.otherList.id}/tasks`);
    expect(tasks.find((t: any) => t.id === A.task.id)?.linked).toBe(true);
  });

  it('moves a task with its subtasks to another List', async () => {
    const { list } = await owner.post(`${A.w}/lists`, { name: 'Destination', spaceId: A.space.id });
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Parent' });
    const { task: sub } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Child', parentTaskId: task.id });
    await owner.patch(`${A.w}/tasks/${task.id}`, { listId: list.id });
    const { tasks } = await owner.get(`${A.w}/lists/${list.id}/tasks`);
    expect(tasks.map((t: any) => t.id).sort()).toEqual([task.id, sub.id].sort());
  });

  it('records history for every change', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'History' });
    await owner.patch(`${A.w}/tasks/${task.id}`, { priority: 'high' });
    await owner.post(`${A.w}/tasks/${task.id}/comments`, { body: 'Noted' });
    const { activity } = await owner.get(`${A.w}/tasks/${task.id}`);
    expect(activity.map((x: any) => x.action).sort()).toEqual(['commented', 'created', 'updated']);
  });
});

describe('views', () => {
  it('saves list, board and calendar views', async () => {
    const { view } = await owner.post(`${A.w}/views`, { listId: A.list.id, name: 'Calendar', type: 'calendar' });
    expect(view.type).toBe('calendar');
    const { views } = await owner.get(`${A.w}/lists/${A.list.id}/views`);
    expect(views.map((v: any) => v.type)).toEqual(expect.arrayContaining(['list', 'board', 'calendar']));
    expect((await owner.req('POST', `${A.w}/views`, { listId: A.list.id, name: 'Gantt', type: 'gantt' })).statusCode).toBe(400);
  });
});
