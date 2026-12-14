import { beforeAll, describe, expect, it } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let guest: Client;
let seed: Awaited<ReturnType<typeof seedWorkspace>>;
let w: string;
type Row = { id: string; favorite: boolean | null; openedAt: string | null; blocked: boolean };
const work = async (client = owner) => (await client.get<{ tasks: Row[] }>(w + '/my-work')).tasks;
const row = async (id: string, client = owner) => (await work(client)).find((t) => t.id === id);
const personal = (id: string) => `${w}/tasks/${id}/personal`;
const make = async (fields: Record<string, unknown> = {}): Promise<string> =>
  (await owner.post(w + '/tasks', { listId: seed.list.id, title: 'Client brief', ...fields })).task.id;
const remindAt = '2032-02-29T09:30:00.000Z';

beforeAll(async () => {
  owner = await signup('Work owner');
  guest = await signup('Work viewer');
  seed = await seedWorkspace(owner);
  w = seed.w;
  await join(owner, w, guest, 'guest', [{ scopeType: 'list', scopeId: seed.list.id, canEdit: false }]);
});

describe('My Work visibility', () => {
  it('returns assigned subtasks across Lists once each and removes reassigned work', async () => {
    const fields = { assigneeIds: [owner.userId] };
    const child = await make({ ...fields, parentTaskId: seed.task.id });
    const other = await make({ ...fields, listId: seed.otherList.id, priority: 'urgent', timeEstimate: 75, dueDate: '2032-02-29' });
    const rows = await work();
    expect(rows.filter((t) => t.id === child || t.id === other)).toHaveLength(2);
    expect(rows.find((t) => t.id === other)).toMatchObject({
      mine: true,
      list: seed.otherList.name,
      space: seed.space.name,
      priority: 'urgent',
      estimate: 75,
      dueDate: '2032-02-29',
    });
    expect(rows.find((t) => t.id === seed.task.id)).toBeUndefined();
    await owner.patch(w + '/tasks/' + other, { assigneeIds: [] });
    expect(await row(other)).toBeUndefined();
  });

  it.each(['done', 'closed'])('excludes %s assignments but keeps explicit favorites accessible', async (category) => {
    const { statuses } = await owner.get(w + '/lists/' + seed.list.id + '/meta');
    const statusId = statuses.find((s: { category: string }) => s.category === category).id;
    const id = await make({ assigneeIds: [owner.userId], statusId });
    expect(await row(id)).toBeUndefined();
    await owner.patch(personal(id), { favorite: true });
    expect(await row(id)).toMatchObject({ favorite: true, category });
    await owner.patch(personal(id), { favorite: false });
    expect(await row(id)).toBeUndefined();
  });

  it.each(['lists', 'spaces'])('hides work in archived %s and preserves preferences on unarchive', async (kind) => {
    const { space } = await owner.post(w + '/spaces', { name: 'Archive test' });
    const { list } = await owner.post(w + '/lists', { name: 'Brand', spaceId: space.id });
    const id = await make({ listId: list.id, assigneeIds: [owner.userId] });
    const path = w + '/' + kind + '/' + (kind === 'lists' ? list.id : space.id);
    await owner.patch(personal(id), { favorite: true, remindAt });
    await owner.patch(path, { archived: true });
    expect(await row(id)).toBeUndefined();
    await owner.patch(path, { archived: false });
    expect(await row(id)).toMatchObject({ favorite: true, remindAt });
  });

  it('removes shared work, private reminders and unread counts when a share is revoked', async () => {
    const viewer = await signup('Temporary viewer');
    await join(owner, w, viewer, 'guest', [{ scopeType: 'list', scopeId: seed.list.id, canEdit: false }]);
    const id = await make({ assigneeIds: [viewer.userId] });
    await viewer.patch(personal(id), { favorite: true, remindAt });
    expect(await row(id, viewer)).toMatchObject({ remindAt });
    expect((await viewer.get(w + '/notifications')).unread).toBe(1);
    const { me } = await viewer.get(w);
    await owner.put(w + '/members/' + me.memberId + '/shares', { shares: [] });
    expect(await work(viewer)).toEqual([]);
    expect(await viewer.get(w + '/notifications')).toMatchObject({ notifications: [], unread: 0 });
    expect((await viewer.req('PATCH', personal(id), { opened: true })).statusCode).toBe(404);
  });

  it('keeps personal edits independent for two people on the same task', async () => {
    const id = await make();
    await Promise.all([owner.patch(personal(id), { favorite: true }), guest.patch(personal(id), { opened: true, remindAt })]);
    expect(await row(id)).toMatchObject({ favorite: true, remindAt: null, openedAt: null });
    expect(await row(id, guest)).toMatchObject({ favorite: false, openedAt: expect.any(String), remindAt });
    const { task, activity } = await owner.get(w + '/tasks/' + id);
    expect(task).not.toHaveProperty('remindAt');
    expect(activity.map((v: { action: string }) => v.action)).toEqual(['created']);
  });
});

describe('Personal task settings', () => {
  it('merges concurrent first writes without dropping either preference', async () => {
    const id = await make();
    await Promise.all([owner.patch(personal(id), { favorite: true }), owner.patch(personal(id), { remindAt })]);
    expect(await row(id)).toMatchObject({ favorite: true, remindAt });
  });

  it('snoozes an overdue reminder, clears it and preserves an independent favorite', async () => {
    const id = await make();
    await owner.patch(personal(id), { remindAt: '2000-01-01T00:00:00Z', favorite: true, focusDate: '2032-02-29' });
    expect(await row(id)).toMatchObject({ remindAt: '2000-01-01T00:00:00.000Z' });
    await owner.patch(personal(id), { remindAt });
    expect(await row(id)).toMatchObject({ remindAt, focusDate: '2032-02-29' });
    await owner.patch(personal(id), { remindAt: null, focusDate: null });
    expect(await row(id)).toMatchObject({ remindAt: null, focusDate: null, favorite: true });
  });

  it('limits recent-only work to 15 distinct tasks and promotes a reopened task', async () => {
    const reader = await signup('Recent reader');
    await join(owner, w, reader, 'member');
    const ids: string[] = [];
    for (let i = 0; i < 16; i++) {
      const id = await make();
      ids.push(id);
      await reader.patch(personal(id), { opened: true });
    }
    const set = async () => new Set((await work(reader)).map((t) => t.id));
    expect(await set()).toEqual(new Set(ids.slice(1)));
    await reader.patch(personal(ids[0]!), { opened: true });
    expect(await set()).toEqual(new Set([ids[0], ...ids.slice(2)]));
  });

  it.each([
    {},
    { opened: false },
    { openedAt: remindAt },
    { remindAt: '2032-02-29' },
    { remindAt: '2032-02-29T09:30:00' },
    { focusDate: '2031-02-29' },
    { focusDate: remindAt },
    { favorite: 'true' },
    { favorite: true, userId: 'someone-else' },
  ])('rejects invalid settings %j without writing partial fields', async (body) => {
    const id = await make();
    expect((await owner.req('PATCH', personal(id), body)).statusCode).toBe(400);
    expect(await row(id)).toBeUndefined();
  });
});
