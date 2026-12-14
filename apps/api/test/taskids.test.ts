import { describe, it, expect, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Numberer');
  A = await seedWorkspace(owner);
});

let n = 0;
/** A fresh Space with one List, so prefixes and counters don't leak between tests. */
async function space(name = `IDs ${++n}`) {
  const { space } = await owner.post(`${A.w}/spaces`, { name });
  const { list } = await owner.post(`${A.w}/lists`, { name: 'Work', spaceId: space.id });
  const task = async (title: string, extra: Record<string, unknown> = {}) =>
    (await owner.post(`${A.w}/tasks`, { listId: list.id, title, ...extra })).task;
  return { space, list, task };
}
const setIds = (spaceId: string, body: Record<string, unknown>) => owner.put(`${A.w}/spaces/${spaceId}/task-ids`, body);
const keyOf = async (taskId: string) => (await owner.get(`${A.w}/tasks/${taskId}`)).task.taskKey;
const byKey = (key: string, as: Client = owner) => as.req('GET', `${A.w}/tasks/key/${key}`);

describe('task IDs: turning them on', () => {
  it('gives tasks no ID until a prefix is set', async () => {
    const s = await space();
    expect((await s.task('x')).taskKey).toBeNull();
    expect((await owner.get(`${A.w}/lists/${s.list.id}/meta`)).drips.task_ids).toBe(false);
  });

  it('numbers existing tasks oldest first, including subtasks and tasks in every List', async () => {
    const s = await space();
    const first = await s.task('first');
    const sub = await s.task('sub', { parentTaskId: first.id });
    const { list: other } = await owner.post(`${A.w}/lists`, { name: 'Other', spaceId: s.space.id });
    const third = (await owner.post(`${A.w}/tasks`, { listId: other.id, title: 'third' })).task;
    const { space: sp } = await setIds(s.space.id, { prefix: 'mkt' });
    expect(sp.taskPrefix).toBe('MKT');
    expect([await keyOf(first.id), await keyOf(sub.id), await keyOf(third.id)]).toEqual(['MKT-1', 'MKT-2', 'MKT-3']);
    expect(sp.nextTaskNumber).toBe(4);
    expect((await owner.get(`${A.w}/lists/${s.list.id}/meta`)).drips.task_ids).toBe(true);
  });

  it('starts from the number given', async () => {
    const s = await space();
    const t = await s.task('old');
    await setIds(s.space.id, { prefix: 'OPS', startAt: 100 });
    expect(await keyOf(t.id)).toBe('OPS-100');
    expect((await s.task('new')).taskKey).toBe('OPS-101');
  });

  it('numbers new tasks and subtasks in order, without gaps', async () => {
    const s = await space();
    await setIds(s.space.id, { prefix: 'SEQ' });
    const a = await s.task('a');
    const b = await s.task('b', { parentTaskId: a.id });
    const c = await s.task('c');
    expect([a.taskKey, b.taskKey, c.taskKey]).toEqual(['SEQ-1', 'SEQ-2', 'SEQ-3']);
  });

  it('never hands out the same number twice when tasks are created at the same time', async () => {
    const s = await space();
    await setIds(s.space.id, { prefix: 'RACE' });
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => s.task(`t${i}`)));
    const keys = made.map((t) => t.taskKey);
    expect(new Set(keys).size).toBe(12);
    expect(keys.map((k: string) => Number(k.split('-')[1])).sort((x: number, y: number) => x - y)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });
});

describe('task IDs: prefixes', () => {
  it('refuses a prefix another Space uses, in any case', async () => {
    const a = await space();
    const b = await space();
    await setIds(a.space.id, { prefix: 'DUP' });
    const res = await owner.req('PUT', `${A.w}/spaces/${b.space.id}/task-ids`, { prefix: 'dup' });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatch(/already used/);
  });

  it('lets two workspaces use the same prefix', async () => {
    const other = await signup('Other ws');
    const B = await seedWorkspace(other);
    const a = await space();
    await setIds(a.space.id, { prefix: 'SAME' });
    const res = await other.put(`${B.w}/spaces/${B.space.id}/task-ids`, { prefix: 'SAME' });
    expect(res.space.taskPrefix).toBe('SAME');
  });

  it('refuses badly formed prefixes', async () => {
    const s = await space();
    for (const prefix of ['X', '1AB', 'AB-C', 'ABCDEFGHIJK']) {
      expect((await owner.req('PUT', `${A.w}/spaces/${s.space.id}/task-ids`, { prefix })).statusCode, prefix).toBe(400);
    }
  });

  it('renames every ID on a new prefix, keeps numbers, and old IDs still find the task', async () => {
    const s = await space();
    const t = await s.task('x');
    await setIds(s.space.id, { prefix: 'OLD' });
    await setIds(s.space.id, { prefix: 'NEW' });
    expect(await keyOf(t.id)).toBe('NEW-1');
    expect((await byKey('OLD-1')).json().task.id).toBe(t.id);
    expect((await byKey('NEW-1')).json().task.id).toBe(t.id);
    expect((await s.task('y')).taskKey).toBe('NEW-2');
  });

  it('can go back to an earlier prefix', async () => {
    const s = await space();
    const t = await s.task('x');
    await setIds(s.space.id, { prefix: 'AAA' });
    await setIds(s.space.id, { prefix: 'BBB' });
    await setIds(s.space.id, { prefix: 'AAA' });
    expect(await keyOf(t.id)).toBe('AAA-1');
  });

  it('frees a prefix when its Space changes prefix, or is deleted', async () => {
    const a = await space();
    const b = await space();
    await setIds(a.space.id, { prefix: 'FREE' });
    await setIds(a.space.id, { prefix: 'GONE' });
    expect((await setIds(b.space.id, { prefix: 'FREE' })).space.taskPrefix).toBe('FREE');
    const c = await space();
    await setIds(c.space.id, { prefix: 'BYE' });
    await owner.del(`${A.w}/spaces/${c.space.id}`);
    const d = await space();
    expect((await setIds(d.space.id, { prefix: 'BYE' })).space.taskPrefix).toBe('BYE');
  });

  it('gives an old ID to the new task when another Space takes over the prefix', async () => {
    const a = await space();
    const ta = await a.task('a');
    await setIds(a.space.id, { prefix: 'TAKE' });
    await setIds(a.space.id, { prefix: 'KEPT' });
    const b = await space();
    await setIds(b.space.id, { prefix: 'TAKE' });
    const tb = await b.task('b');
    expect(tb.taskKey).toBe('TAKE-1');
    expect((await byKey('TAKE-1')).json().task.id).toBe(tb.id);
    expect((await byKey('KEPT-1')).json().task.id).toBe(ta.id);
  });

  it('only lets the next number go up once IDs are in use', async () => {
    const s = await space();
    await s.task('x');
    await setIds(s.space.id, { prefix: 'UP' });
    expect((await owner.req('PUT', `${A.w}/spaces/${s.space.id}/task-ids`, { prefix: 'UP', startAt: 1 })).statusCode).toBe(400);
    await setIds(s.space.id, { prefix: 'UP', startAt: 500 });
    expect((await s.task('y')).taskKey).toBe('UP-500');
  });

  it('only lets settings managers set a prefix', async () => {
    const s = await space();
    const member = await signup('ID member');
    await join(owner, A.w, member, 'member');
    expect((await member.req('PUT', `${A.w}/spaces/${s.space.id}/task-ids`, { prefix: 'NOPE' })).statusCode).toBe(403);
  });

  it('404s for a Space that does not exist', async () => {
    const res = await owner.req('PUT', `${A.w}/spaces/0190a0b0-0000-7000-8000-000000000000/task-ids`, { prefix: 'GHOST' });
    expect(res.statusCode).toBe(404);
  });
});

describe('task IDs: the Drip', () => {
  it('refuses turning the Drip on before a prefix is set', async () => {
    const s = await space();
    const res = await owner.req('PUT', `${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'task_ids', enabled: true }] });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatch(/prefix/);
  });

  it('stops numbering while off, and numbers the gap, oldest first, when back on', async () => {
    const s = await space();
    await setIds(s.space.id, { prefix: 'GAP' });
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'task_ids', enabled: false }] });
    const off1 = await s.task('off 1');
    const off2 = await s.task('off 2');
    expect(off1.taskKey).toBeNull();
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'task_ids', enabled: true }] });
    expect([await keyOf(off1.id), await keyOf(off2.id)]).toEqual(['GAP-1', 'GAP-2']);
  });

  it('keeps existing IDs while off', async () => {
    const s = await space();
    const t = await s.task('x');
    await setIds(s.space.id, { prefix: 'KEEP' });
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'task_ids', enabled: false }] });
    expect(await keyOf(t.id)).toBe('KEEP-1');
    expect((await byKey('KEEP-1')).statusCode).toBe(200);
  });
});

describe('task IDs: moving tasks', () => {
  it('keeps the ID when moving within the Space', async () => {
    const s = await space();
    await setIds(s.space.id, { prefix: 'STAY' });
    const t = await s.task('x');
    const { list: other } = await owner.post(`${A.w}/lists`, { name: 'Other', spaceId: s.space.id });
    const { task: moved } = await owner.patch(`${A.w}/tasks/${t.id}`, { listId: other.id });
    expect(moved.taskKey).toBe('STAY-1');
  });

  it('gives a new ID in the new Space, with its subtasks, and the old IDs redirect', async () => {
    const from = await space();
    const to = await space();
    await setIds(from.space.id, { prefix: 'FROM' });
    await setIds(to.space.id, { prefix: 'TO' });
    await to.task('already there');
    const parent = await from.task('parent');
    const child = await from.task('child', { parentTaskId: parent.id });
    const { task: moved } = await owner.patch(`${A.w}/tasks/${parent.id}`, { listId: to.list.id });
    expect(moved.taskKey).toBe('TO-2');
    expect(await keyOf(child.id)).toBe('TO-3');
    expect((await byKey('FROM-1')).json().task.id).toBe(parent.id);
    expect((await byKey('FROM-2')).json().task.id).toBe(child.id);
  });

  it('clears the ID in a Space without IDs, and the old ID still works', async () => {
    const from = await space();
    const to = await space();
    await setIds(from.space.id, { prefix: 'LEAVE' });
    const t = await from.task('x');
    const { task: moved } = await owner.patch(`${A.w}/tasks/${t.id}`, { listId: to.list.id });
    expect(moved.taskKey).toBeNull();
    expect((await byKey('LEAVE-1')).json().task.id).toBe(t.id);
  });

  it('does not reuse numbers when a task moves back', async () => {
    const a = await space();
    const b = await space();
    await setIds(a.space.id, { prefix: 'BACK' });
    const t = await a.task('x');
    await owner.patch(`${A.w}/tasks/${t.id}`, { listId: b.list.id });
    const { task: back } = await owner.patch(`${A.w}/tasks/${t.id}`, { listId: a.list.id });
    expect(back.taskKey).toBe('BACK-2');
    expect((await byKey('BACK-1')).json().task.id).toBe(t.id);
  });
});

describe('task IDs: looking a task up', () => {
  it('finds a task by ID in any case and with leading zeros', async () => {
    const s = await space();
    await setIds(s.space.id, { prefix: 'FIND' });
    const t = await s.task('x');
    for (const key of ['FIND-1', 'find-1', 'FIND-001']) expect((await byKey(key)).json().task.id, key).toBe(t.id);
  });

  it('404s for unknown IDs and text that is not an ID', async () => {
    expect((await byKey('NOPE-999')).statusCode).toBe(404);
    expect((await byKey('not-an-id!')).statusCode).toBe(404);
  });

  it('hides tasks a guest cannot see, as if they did not exist', async () => {
    const s = await space();
    await setIds(s.space.id, { prefix: 'HIDE' });
    await s.task('secret');
    const guest = await signup('ID guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
    expect((await byKey('HIDE-1', guest)).statusCode).toBe(404);
  });

  it('frees the ID when the task is deleted', async () => {
    const s = await space();
    await setIds(s.space.id, { prefix: 'DEL' });
    const t = await s.task('x');
    await owner.del(`${A.w}/tasks/${t.id}`);
    expect((await byKey('DEL-1')).statusCode).toBe(404);
    // The number is not handed out again.
    expect((await s.task('y')).taskKey).toBe('DEL-2');
  });
});
