import { beforeAll, describe, expect, it } from 'vitest';
import { signup, seedWorkspace, join, type Client } from './helpers.ts';

let owner: Client;
let editor: Client;
let seed: Awaited<ReturnType<typeof seedWorkspace>>;
let w: string;
const task = (id: string) => w + '/tasks/' + id;
const restore = (id: string) => w + '/trash/' + id + '/restore';
const create = async (fields: Record<string, unknown> = {}): Promise<string> =>
  (await owner.post(w + '/tasks', { listId: seed.list.id, title: 'Draft', ...fields })).task.id;
type Row = { id: string; blocked: boolean };
const ids = async (url: string) => (await owner.get<{ tasks: Row[] }>(url)).tasks.map((t) => t.id);
const trash = () => ids(w + '/trash');

beforeAll(async () => {
  owner = await signup('Recovery owner');
  editor = await signup('Client editor');
  seed = await seedWorkspace(owner);
  w = seed.w;
  await join(owner, w, editor, 'guest', [{ scopeType: 'list', scopeId: seed.list.id, canEdit: true }]);
});

describe('Trash permissions and lifecycle', () => {
  it('prevents even an editing guest from deleting, listing or restoring tasks', async () => {
    const id = await create();
    await editor.patch(task(id), { title: 'Edited by guest' });
    expect((await editor.req('DELETE', task(id))).statusCode).toBe(403);
    await owner.del(task(id));
    expect((await editor.req('GET', w + '/trash')).statusCode).toBe(403);
    expect((await editor.req('POST', restore(id), {})).statusCode).toBe(403);
    expect(await trash()).toContain(id);
    await owner.post(restore(id));
    expect((await editor.get(task(id))).task.title).toBe('Edited by guest');
  });

  it('scopes trash and restore to a single workspace even for a common owner', async () => {
    const other = await seedWorkspace(owner, 'Separate workspace');
    const id = await create();
    await owner.del(task(id));
    expect(await ids(other.w + '/trash')).not.toContain(id);
    expect((await owner.req('POST', other.w + '/trash/' + id + '/restore', {})).statusCode).toBe(404);
    expect(await trash()).toContain(id);
    await owner.post(restore(id));
  });

  it('rejects reads and writes against trashed tasks without altering the restored record', async () => {
    const id = await create();
    await owner.del(task(id));
    for (const [method, suffix, body] of [
      ['GET', '', undefined],
      ['PATCH', '', { title: 'Changed' }],
      ['DELETE', '', undefined],
      ['POST', '/comments', { body: 'new' }],
      ['PATCH', '/personal', { favorite: true }],
      ['POST', '/timer', {}],
      ['GET', '/time', undefined],
    ] as const) {
      expect((await owner.req(method, task(id) + suffix, body)).statusCode, method + suffix).toBe(404);
    }
    await owner.post(restore(id));
    expect(await owner.get(task(id))).toMatchObject({ task: { title: 'Draft' }, comments: [] });
  });

  it('allows only one concurrent restore and records one restoration event', async () => {
    const id = await create();
    await owner.del(task(id));
    const results = await Promise.all([owner.req('POST', restore(id), {}), owner.req('POST', restore(id), {})]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    const { activity } = await owner.get(task(id));
    expect(activity.filter((e: { action: string }) => e.action === 'restored')).toHaveLength(1);
    expect(await trash()).not.toContain(id);
  });
});

describe('Tree recovery', () => {
  it('collapses duplicate and nested bulk selections, reports missing IDs and restores roots separately', async () => {
    const a = await create();
    const child = await create({ parentTaskId: a });
    const leaf = await create({ parentTaskId: child });
    const b = await create();
    const missing = crypto.randomUUID();
    const { roots, results } = await owner.post(w + '/tasks/bulk-delete', { ids: [leaf, a, child, b, a, missing] });
    expect(roots.sort()).toEqual([a, b].sort());
    expect(results).toHaveLength(5);
    expect(results).toContainEqual(expect.objectContaining({ id: missing, ok: false, status: 404 }));
    expect((await owner.req('POST', restore(leaf), {})).statusCode).toBe(404);
    await owner.post(restore(a));
    expect((await owner.get(task(leaf))).task.parentTaskId).toBe(child);
    expect(await trash()).toContain(b);
    await owner.post(restore(b));
  });

  it('does not resurrect a child trashed in an earlier operation', async () => {
    const parent = await create();
    const child = await create({ parentTaskId: parent });
    await owner.del(task(child));
    await owner.del(task(parent));
    await owner.post(restore(parent));
    expect((await owner.get(task(parent))).subtasks).toEqual([]);
    expect(await trash()).toContain(child);
    await owner.post(restore(child));
    expect((await owner.get(task(child))).task.parentTaskId).toBe(parent);
  });

  it.each(['moved', 'trashed'])('restores a child at top level if its parent was %s', async (action) => {
    const parent = await create();
    const child = await create({ parentTaskId: parent });
    await owner.del(task(child));
    if (action === 'moved') await owner.patch(task(parent), { listId: seed.otherList.id });
    else await owner.del(task(parent));
    await owner.post(restore(child));
    expect((await owner.get(task(child))).task).toMatchObject({ parentTaskId: null, listId: seed.list.id });
    if (action === 'trashed') await owner.post(restore(parent));
  });
});

describe('Other views during deletion', () => {
  it('hides tasks from search, linked Lists and My Work, then recovers their links and preferences', async () => {
    await owner.put(w + '/spaces/' + seed.space.id + '/drips', { drips: [{ key: 'multi_list', enabled: true }] });
    const id = await create({ title: 'UniqueSearchNeedle', assigneeIds: [owner.userId] });
    await owner.post(task(id) + '/lists', { listId: seed.otherList.id });
    await owner.patch(task(id) + '/personal', { favorite: true, remindAt: '2032-03-01T12:00:00Z' });
    const views = [w + '/search?q=UniqueSearchNeedle', w + '/my-work', ...[seed.list, seed.otherList].map((l) => w + '/lists/' + l.id + '/tasks')];
    for (const url of views) expect(await ids(url)).toContain(id);
    await owner.del(task(id));
    for (const url of views) expect(await ids(url)).not.toContain(id);
    await owner.post(restore(id));
    for (const url of views) expect(await ids(url)).toContain(id);
    expect((await owner.get(w + '/my-work')).tasks).toContainEqual(
      expect.objectContaining({ id, favorite: true, remindAt: '2032-03-01T12:00:00.000Z' }),
    );
  });

  it('suspends and restores blockers in task details and My Work', async () => {
    const blocker = await create();
    const target = await create({ assigneeIds: [owner.userId] });
    await owner.post(task(target) + '/dependencies', { dependsOnId: blocker });
    const check = async (blocked: boolean) => {
      const rows = (await owner.get<{ tasks: Row[] }>(w + '/my-work')).tasks;
      expect(rows.find((t) => t.id === target)?.blocked).toBe(blocked);
      expect((await owner.get(task(target))).blockedBy).toHaveLength(blocked ? 1 : 0);
    };
    await check(true);
    await owner.del(task(blocker));
    await check(false);
    await owner.post(restore(blocker));
    await check(true);
  });

  it('hides unread assignments while in Trash and restores the original notification once', async () => {
    const member = await signup('Inbox reader');
    await join(owner, w, member, 'member');
    const id = await create({ assigneeIds: [member.userId] });
    const inbox = () => member.get(w + '/notifications');
    const before = await inbox();
    expect(before.unread).toBe(1);
    await owner.del(task(id));
    expect(await inbox()).toMatchObject({ unread: 0, notifications: [] });
    await owner.post(restore(id));
    expect(await inbox()).toEqual(before);
  });

  it('stops all timers in the deleted tree without affecting an unrelated timer or restarting on restore', async () => {
    const member = await signup('Timer worker');
    await join(owner, w, member, 'member');
    const parent = await create();
    const child = await create({ parentTaskId: parent });
    const other = await create();
    await owner.post(task(child) + '/time', { minutes: 12 });
    await owner.post(task(child) + '/timer');
    await member.post(task(other) + '/timer');
    await owner.del(task(parent));
    expect((await owner.get(w + '/timer')).timer).toBeNull();
    expect((await member.get(w + '/timer')).timer.taskId).toBe(other);
    await owner.post(restore(parent));
    const { entries } = await owner.get(task(child) + '/time');
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual(expect.objectContaining({ seconds: 720, running: false }));
    expect(entries.every((e: { running: boolean; seconds: number }) => !e.running && e.seconds > 0)).toBe(true);
    expect((await owner.get(w + '/timer')).timer).toBeNull();
    await member.del(w + '/timer');
  });
});
