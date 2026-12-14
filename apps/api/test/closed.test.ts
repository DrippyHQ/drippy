import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Closer');
  A = await seedWorkspace(owner);
});

const st = (name: string, category: string, id?: string) => ({ ...(id ? { id } : {}), name, color: '#888888', category });
const metaOf = (listId: string) => owner.get(`${A.w}/lists/${listId}/meta`);
const statusName = (meta: any, id: string) => meta.statuses.find((s: any) => s.id === id)?.name;
const newList = async (name: string) => (await owner.post(`${A.w}/lists`, { name, spaceId: A.space.id })).list;
const setListStatuses = (listId: string, statuses: unknown[]) => owner.put(`${A.w}/statuses`, { scopeType: 'list', scopeId: listId, statuses });

describe('Closed status: defaults', () => {
  it('gives a new Space five statuses with Closed last, and its Lists inherit them', async () => {
    const { space } = await owner.post(`${A.w}/spaces`, { name: 'Fresh' });
    const { list } = await owner.post(`${A.w}/lists`, { name: 'Inbox', spaceId: space.id });
    const meta = await metaOf(list.id);
    expect(meta.statusesInherited).toBe(true);
    expect(meta.statuses.map((s: any) => [s.name, s.category])).toEqual([
      ['To do', 'todo'],
      ['In progress', 'active'],
      ['With client', 'active'],
      ['Done', 'done'],
      ['Closed', 'closed'],
    ]);
  });

  it('lets a task be created straight into Closed when asked', async () => {
    const meta = await metaOf(A.list.id);
    const closedId = meta.statuses.find((s: any) => s.category === 'closed').id;
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Logged after the fact', statusId: closedId });
    expect(task.statusId).toBe(closedId);
  });

  it('still lists closed tasks from the API: hiding them is the view’s job', async () => {
    const meta = await metaOf(A.list.id);
    const closedId = meta.statuses.find((s: any) => s.category === 'closed').id;
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Still listed' });
    await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: closedId });
    const { tasks } = await owner.get(`${A.w}/lists/${A.list.id}/tasks`);
    expect(tasks.some((t: any) => t.id === task.id)).toBe(true);
  });

  it('lets a closed task be reopened', async () => {
    const meta = await metaOf(A.list.id);
    const closedId = meta.statuses.find((s: any) => s.category === 'closed').id;
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Back from the dead', statusId: closedId });
    const reopened = await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: meta.statuses[0].id });
    expect(reopened.task.statusId).toBe(meta.statuses[0].id);
  });
});

describe('Closed status: editing status sets', () => {
  it('allows Closed anywhere but first, and keeps the order given', async () => {
    const list = await newList('Middle closed');
    const { statuses } = await setListStatuses(list.id, [st('Open', 'todo'), st('Parked', 'closed'), st('Shipped', 'done')]);
    expect(statuses.map((s: any) => s.name)).toEqual(['Open', 'Parked', 'Shipped']);
  });

  it('refuses sets without exactly one Closed status, with a clear message', async () => {
    const list = await newList('Bad sets');
    const put = (statuses: unknown[]) => owner.req('PUT', `${A.w}/statuses`, { scopeType: 'list', scopeId: list.id, statuses });
    const none = await put([st('Open', 'todo'), st('Done', 'done')]);
    expect(none.statusCode).toBe(400);
    expect(none.body).toMatch(/exactly one Closed/);
    expect((await put([st('Open', 'todo'), st('A', 'closed'), st('B', 'closed')])).statusCode).toBe(400);
    expect((await put([st('Shut', 'closed'), st('Open', 'todo')])).statusCode).toBe(400);
    expect((await put([st('Shut', 'closed')])).statusCode).toBe(400);
    // Nothing was saved: the List still inherits.
    expect((await metaOf(list.id)).statusesInherited).toBe(true);
  });

  it('refuses two statuses with the same name, ignoring case', async () => {
    const list = await newList('Dupes');
    const res = await owner.req('PUT', `${A.w}/statuses`, {
      scopeType: 'list',
      scopeId: list.id,
      statuses: [st('Open', 'todo'), st('closed', 'done'), st('Closed', 'closed')],
    });
    expect(res.statusCode).toBe(400);
  });

  it('keeps closed tasks on a renamed Closed status', async () => {
    const list = await newList('Rename');
    const { statuses } = await setListStatuses(list.id, [st('Open', 'todo'), st('Closed', 'closed')]);
    const closed = statuses[1];
    const { task } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'x', statusId: closed.id });
    await setListStatuses(list.id, [st('Open', 'todo', statuses[0].id), st('Archive', 'closed', closed.id)]);
    expect((await owner.get(`${A.w}/tasks/${task.id}`)).task.statusId).toBe(closed.id);
  });

  it('moves closed tasks to the new Closed status when the old one is replaced', async () => {
    const list = await newList('Replace');
    const { statuses } = await setListStatuses(list.id, [st('Open', 'todo'), st('Binned', 'closed')]);
    const { task } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'x', statusId: statuses[1].id });
    const { statuses: next } = await setListStatuses(list.id, [st('Open', 'todo', statuses[0].id), st('Shelved', 'closed')]);
    const after = (await owner.get(`${A.w}/tasks/${task.id}`)).task;
    expect(after.statusId).toBe(next[1].id);
  });

  it('turns a status into Closed in place: its tasks become closed', async () => {
    const list = await newList('Convert');
    const { statuses } = await setListStatuses(list.id, [st('Open', 'todo'), st('Won’t do', 'done'), st('Closed', 'closed')]);
    const { task } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'x', statusId: statuses[1].id });
    await setListStatuses(list.id, [st('Open', 'todo', statuses[0].id), st('Won’t do', 'closed', statuses[1].id)]);
    const meta = await metaOf(list.id);
    const t = (await owner.get(`${A.w}/tasks/${task.id}`)).task;
    expect(meta.statuses.find((s: any) => s.id === t.statusId).category).toBe('closed');
  });

  it('keeps a closed task closed when a List goes back to its Space statuses', async () => {
    const list = await newList('Reset');
    const { statuses } = await setListStatuses(list.id, [st('Open', 'todo'), st('Shelved', 'closed')]);
    const { task } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'x', statusId: statuses[1].id });
    await owner.del(`${A.w}/lists/${list.id}/statuses`);
    const meta = await metaOf(list.id);
    expect(meta.statusesInherited).toBe(true);
    const t = (await owner.get(`${A.w}/tasks/${task.id}`)).task;
    expect(statusName(meta, t.statusId)).toBe('Closed');
  });

  it('only lets settings managers change status sets', async () => {
    const member = await signup('Plain');
    await join(owner, A.w, member, 'member');
    const res = await member.req('PUT', `${A.w}/statuses`, {
      scopeType: 'space',
      scopeId: A.space.id,
      statuses: [st('Open', 'todo'), st('Closed', 'closed')],
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('Closed status: moving tasks between Lists', () => {
  it('prefers the same name, then the same category', async () => {
    const from = await newList('From');
    const to = await newList('To');
    const { statuses: a } = await setListStatuses(from.id, [st('Open', 'todo'), st('Doing', 'active'), st('Done', 'done'), st('Closed', 'closed')]);
    await setListStatuses(to.id, [st('Backlog', 'todo'), st('Working', 'active'), st('Done', 'done'), st('Gone', 'closed')]);
    const make = async (statusId: string) => (await owner.post(`${A.w}/tasks`, { listId: from.id, title: 'm', statusId })).task;
    const doing = await make(a[1].id);
    const done = await make(a[2].id);
    const closed = await make(a[3].id);
    const meta = await metaOf(to.id);
    for (const [t, expected] of [
      [doing, 'Working'],
      [done, 'Done'],
      [closed, 'Gone'],
    ] as const) {
      const moved = await owner.patch(`${A.w}/tasks/${t.id}`, { listId: to.id });
      expect(statusName(meta, moved.task.statusId)).toBe(expected);
    }
  });

  it('falls back to the first status when no category matches', async () => {
    const from = await newList('Has active');
    const to = await newList('No active');
    const { statuses: a } = await setListStatuses(from.id, [st('Open', 'todo'), st('Doing', 'active'), st('Closed', 'closed')]);
    await setListStatuses(to.id, [st('Queue', 'todo'), st('Closed', 'closed')]);
    const { task } = await owner.post(`${A.w}/tasks`, { listId: from.id, title: 'x', statusId: a[1].id });
    const moved = await owner.patch(`${A.w}/tasks/${task.id}`, { listId: to.id });
    expect(statusName(await metaOf(to.id), moved.task.statusId)).toBe('Queue');
  });

  it('remaps subtasks that travel with a closed parent', async () => {
    const from = await newList('Parent from');
    const to = await newList('Parent to');
    const { statuses: a } = await setListStatuses(from.id, [st('Open', 'todo'), st('Closed', 'closed')]);
    await setListStatuses(to.id, [st('New', 'todo'), st('Finished', 'closed')]);
    const { task: parent } = await owner.post(`${A.w}/tasks`, { listId: from.id, title: 'p', statusId: a[1].id });
    const { task: child } = await owner.post(`${A.w}/tasks`, { listId: from.id, title: 'c', parentTaskId: parent.id });
    await owner.patch(`${A.w}/tasks/${parent.id}`, { listId: to.id });
    const meta = await metaOf(to.id);
    const p = (await owner.get(`${A.w}/tasks/${parent.id}`)).task;
    const c = (await owner.get(`${A.w}/tasks/${child.id}`)).task;
    expect(statusName(meta, p.statusId)).toBe('Finished');
    expect(statusName(meta, c.statusId)).toBe('New');
    expect(c.listId).toBe(to.id);
  });

  it('honours an explicit status sent with the move', async () => {
    const from = await newList('Explicit from');
    const to = await newList('Explicit to');
    const { statuses: b } = await setListStatuses(to.id, [st('Open', 'todo'), st('Closed', 'closed')]);
    const { task } = await owner.post(`${A.w}/tasks`, { listId: from.id, title: 'x' });
    const moved = await owner.patch(`${A.w}/tasks/${task.id}`, { listId: to.id, statusId: b[1].id });
    expect(moved.task.statusId).toBe(b[1].id);
  });

  it('refuses a status from the old List when moving', async () => {
    const from = await newList('Old status from');
    const to = await newList('Old status to');
    const { statuses: a } = await setListStatuses(from.id, [st('Open', 'todo'), st('Closed', 'closed')]);
    await setListStatuses(to.id, [st('Open', 'todo'), st('Closed', 'closed')]);
    const { task } = await owner.post(`${A.w}/tasks`, { listId: from.id, title: 'x' });
    const res = await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { listId: to.id, statusId: a[1].id });
    expect(res.statusCode).toBe(400);
  });
});

describe('Closed status: views and guests', () => {
  it('saves showClosed on a view, and defaults it to false', async () => {
    const { view } = await owner.post(`${A.w}/views`, { listId: A.list.id, name: 'Everything', type: 'list' });
    expect(view.config.showClosed).toBe(false);
    const { view: saved } = await owner.patch(`${A.w}/views/${view.id}`, {
      config: { filters: [], sort: null, groupBy: null, showSubtasks: false, showClosed: true },
    });
    expect(saved.config.showClosed).toBe(true);
    // A config sent without the flag (an older client) is filled with the default.
    const { view: old } = await owner.patch(`${A.w}/views/${view.id}`, { config: { filters: [], sort: null, groupBy: null, showSubtasks: false } });
    expect(old.config.showClosed).toBe(false);
  });

  it('shows a guest the Closed status, and lets an editing guest close a task', async () => {
    const guest = await signup('Closing guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: true }]);
    const meta = await guest.get(`${A.w}/lists/${A.list.id}/meta`);
    const closed = meta.statuses.find((s: any) => s.category === 'closed');
    expect(closed).toBeTruthy();
    const { task } = await guest.post(`${A.w}/tasks`, { listId: A.list.id, title: 'From the client' });
    const res = await guest.patch(`${A.w}/tasks/${task.id}`, { statusId: closed.id });
    expect(res.task.statusId).toBe(closed.id);
  });
});

describe('Closed status: migration 0016', () => {
  it('adds one Closed status at the end of every live set that lacks one, and nothing else', async () => {
    const { db } = await import('../src/db/client.ts');
    const { statuses } = await import('../src/db/schema.ts');
    const { eq } = await import('drizzle-orm');
    const wsId = A.workspace.id;
    const list = await newList('Pre-migration');
    const otherList = await newList('Already closed');
    const clash = await newList('Name clash');
    // Shape the data as it looked before the migration, straight in the database.
    const reset = async (scopeId: string, rows: { name: string; category: string; position: string; archived?: boolean }[]) => {
      await db.delete(statuses).where(eq(statuses.scopeId, scopeId));
      await db.insert(statuses).values(
        rows.map((r) => ({ workspaceId: wsId, scopeType: 'list' as const, scopeId, color: '#888888', archived: false, ...r }) as any),
      );
    };
    await reset(list.id, [
      { name: 'Open', category: 'todo', position: 'a0' },
      { name: 'Done', category: 'done', position: 'a1' },
      { name: 'Old', category: 'todo', position: 'a2', archived: true },
    ]);
    await reset(otherList.id, [
      { name: 'Open', category: 'todo', position: 'a0' },
      { name: 'Over', category: 'closed', position: 'a1' },
    ]);
    await reset(clash.id, [
      { name: 'Open', category: 'todo', position: 'a0' },
      { name: 'Closed', category: 'done', position: 'a1' },
    ]);

    // The Closed backfill is the last statement of migration 0016 (the rest adds columns).
    const migration = readFileSync(new URL('../drizzle/0016_awesome_doctor_faustus.sql', import.meta.url), 'utf8');
    const backfill = migration.slice(migration.indexOf('-- Existing workspaces need a Closed status'));
    await db.execute(sql.raw(backfill));

    const names = async (id: string) => ((await metaOf(id)).statuses as any[]).map((s) => `${s.name}:${s.category}`);
    expect(await names(list.id)).toEqual(['Open:todo', 'Done:done', 'Closed:closed']);
    expect(await names(otherList.id)).toEqual(['Open:todo', 'Over:closed']);
    expect(await names(clash.id)).toEqual(['Open:todo', 'Closed:done', 'Closed (hidden):closed']);

    // Running it twice changes nothing.
    await db.execute(sql.raw(backfill));
    expect(await names(list.id)).toEqual(['Open:todo', 'Done:done', 'Closed:closed']);
  });
});
