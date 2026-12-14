import { describe, it, expect, beforeAll } from 'vitest';
import { seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Nester');
  A = await seedWorkspace(owner);
});

const make = async (title: string, body: Record<string, unknown> = {}) => (await owner.post(`${A.w}/tasks`, { listId: A.list.id, title, ...body })).task;
const setParent = (id: string, parentTaskId: string | null, extra: Record<string, unknown> = {}) =>
  owner.req('PATCH', `${A.w}/tasks/${id}`, { parentTaskId, ...extra });

describe('subtasks at any depth', () => {
  it('lets a subtask have its own subtasks', async () => {
    const top = await make('Top');
    const mid = await make('Mid', { parentTaskId: top.id });
    const deep = await make('Deep', { parentTaskId: mid.id });
    expect(deep.parentTaskId).toBe(mid.id);
    const { subtasks } = await owner.get(`${A.w}/tasks/${mid.id}`);
    expect(subtasks.map((s: any) => s.id)).toEqual([deep.id]);
  });

  it('nests a top-level task under another, and moves it back out', async () => {
    const parent = await make('Parent');
    const loose = await make('Loose');
    const nested = (await setParent(loose.id, parent.id)).json().task;
    expect(nested.parentTaskId).toBe(parent.id);
    const free = (await setParent(loose.id, null)).json().task;
    expect(free.parentTaskId).toBeNull();
  });

  it('places a re-parented task between the siblings it is dropped between', async () => {
    const parent = await make('Parent with kids');
    const a = await make('Kid A', { parentTaskId: parent.id });
    const b = await make('Kid B', { parentTaskId: parent.id });
    const moving = await make('Joins the kids');
    const res = await setParent(moving.id, parent.id, { afterId: a.id, beforeId: b.id });
    const pos = res.json().task.position;
    expect(pos > a.position && pos < b.position).toBe(true);
  });

  it('refuses loops: a task under itself or under one of its own subtasks', async () => {
    const top = await make('Loop top');
    const child = await make('Loop child', { parentTaskId: top.id });
    const grandchild = await make('Loop grandchild', { parentTaskId: child.id });
    expect((await setParent(top.id, top.id)).statusCode).toBe(400);
    expect((await setParent(top.id, grandchild.id)).statusCode).toBe(400);
  });

  it('refuses a parent in another List, and repeating subtasks', async () => {
    const elsewhere = (await owner.post(`${A.w}/tasks`, { listId: A.otherList.id, title: 'Elsewhere' })).task;
    const task = await make('Wants a far parent');
    expect((await setParent(task.id, elsewhere.id)).statusCode).toBe(400);
    const repeating = await make('Repeats', { recurrence: { freq: 'weekly', interval: 1 } });
    expect((await setParent(repeating.id, task.id)).statusCode).toBe(400);
  });

  it('moves the whole tree, every depth, when the top task moves List', async () => {
    const top = await make('Tree top');
    const mid = await make('Tree mid', { parentTaskId: top.id });
    const deep = await make('Tree deep', { parentTaskId: mid.id });
    await owner.patch(`${A.w}/tasks/${top.id}`, { listId: A.otherList.id });
    for (const id of [mid.id, deep.id]) expect((await owner.get(`${A.w}/tasks/${id}`)).task.listId).toBe(A.otherList.id);
  });

  it('deletes the whole tree with the top task', async () => {
    const top = await make('Delete top');
    const mid = await make('Delete mid', { parentTaskId: top.id });
    const deep = await make('Delete deep', { parentTaskId: mid.id });
    await owner.del(`${A.w}/tasks/${top.id}`);
    expect((await owner.req('GET', `${A.w}/tasks/${deep.id}`)).statusCode).toBe(404);
  });

  it('exports deep subtasks under their parents, and imports them back nested', async () => {
    const { list } = await owner.post(`${A.w}/lists`, { name: 'Round trip', spaceId: A.space.id });
    const top = (await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'RT top' })).task;
    const mid = (await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'RT mid', parentTaskId: top.id })).task;
    await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'RT deep', parentTaskId: mid.id });
    const csv = (await owner.req('GET', `${A.w}/lists/${list.id}/export.csv`)).body;
    const titles = csv.split('\n').slice(1).map((line) => line.split(',')[2]);
    expect(titles.slice(0, 3)).toEqual(['RT top', 'RT mid', 'RT deep']);
    const { list: copy } = await owner.post(`${A.w}/lists`, { name: 'Round trip copy', spaceId: A.space.id });
    await owner.post(`${A.w}/lists/${copy.id}/import`, { format: 'csv', content: csv });
    const { tasks } = await owner.get(`${A.w}/lists/${copy.id}/tasks`);
    const byTitle = new Map(tasks.map((t: any) => [t.title, t]));
    expect((byTitle.get('RT deep') as any).parentTaskId).toBe((byTitle.get('RT mid') as any).id);
    expect((byTitle.get('RT mid') as any).parentTaskId).toBe((byTitle.get('RT top') as any).id);
  });
});
