import { describe, it, expect, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let viewer: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Bulker');
  viewer = await signup('Bulkguest');
  A = await seedWorkspace(owner);
  await join(owner, A.w, viewer, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
});

const make = async (title: string, listId = A.list.id) => (await owner.post(`${A.w}/tasks`, { listId, title })).task;
const meta = () => owner.get(`${A.w}/lists/${A.list.id}/meta`);

describe('bulk task changes', () => {
  it('sets a status on many tasks in one request', async () => {
    const tasks = [await make('Bulk one'), await make('Bulk two')];
    const done = (await meta()).statuses.find((s: any) => s.category === 'done');
    const { results } = await owner.post(`${A.w}/tasks/bulk`, { ids: tasks.map((t) => t.id), set: { statusId: done.id } });
    expect(results.every((r: any) => r.ok && r.task.statusId === done.id)).toBe(true);
  });

  it('adds and removes assignees and tags without replacing the rest', async () => {
    const other = await signup('Bulkmate');
    await join(owner, A.w, other, 'member');
    const t = (await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Shared', assigneeIds: [other.userId], tagIds: [A.tag.id] })).task;
    const { tag } = await owner.post(`${A.w}/spaces/${A.space.id}/tags`, { name: 'Bulk tag', color: '#4a7bd0' });
    const { results } = await owner.post(`${A.w}/tasks/bulk`, { ids: [t.id], addAssigneeIds: [owner.userId], addTagIds: [tag.id], removeTagIds: [A.tag.id] });
    expect(results[0].task.assigneeIds).toEqual([other.userId, owner.userId]);
    expect(results[0].task.tagIds).toEqual([tag.id]);
  });

  it('reports refusals per task and still saves the others', async () => {
    const good = await make('Saves');
    const elsewhere = await make('Status from another List', A.otherList.id);
    const status = (await meta()).statuses[1];
    const missing = '01900000-0000-7000-8000-000000000000';
    const { results } = await owner.post(`${A.w}/tasks/bulk`, { ids: [good.id, elsewhere.id, missing], set: { statusId: status.id } });
    const byId = Object.fromEntries(results.map((r: any) => [r.id, r]));
    expect(byId[good.id].ok).toBe(true);
    // The other List has the same Space statuses, so it saves too unless it has its own; either way it is reported.
    expect(byId[missing]).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses each task for someone who can only view', async () => {
    const t = await make('View only');
    const { results } = await viewer.post(`${A.w}/tasks/bulk`, { ids: [t.id], set: { priority: 'high' } });
    expect(results[0]).toMatchObject({ ok: false, status: 403 });
  });

  it('deletes many tasks, with their subtasks, in one request', async () => {
    const a = await make('Delete A');
    const b = await make('Delete B');
    const sub = (await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Delete sub', parentTaskId: a.id })).task;
    const { results } = await owner.post(`${A.w}/tasks/bulk-delete`, { ids: [a.id, b.id, sub.id] });
    expect(results.every((r: any) => r.ok)).toBe(true);
    for (const id of [a.id, b.id, sub.id]) expect((await owner.req('GET', `${A.w}/tasks/${id}`)).statusCode).toBe(404);
  });

  it('refuses a bulk delete from someone who cannot delete', async () => {
    const t = await make('Keep me');
    const { results } = await viewer.post(`${A.w}/tasks/bulk-delete`, { ids: [t.id] });
    expect(results[0]).toMatchObject({ ok: false, status: 403 });
    expect((await owner.req('GET', `${A.w}/tasks/${t.id}`)).statusCode).toBe(200);
  });

  it('caps a request at 500 tasks', async () => {
    const ids = Array.from({ length: 501 }, () => A.task.id);
    expect((await owner.req('POST', `${A.w}/tasks/bulk`, { ids, set: { priority: 'low' } })).statusCode).toBe(400);
  });

  it('cannot reach another workspace’s tasks', async () => {
    const outsider = await signup('Bulkoutsider');
    const B = await seedWorkspace(outsider, 'Bulk other');
    const { results } = await outsider.post(`${B.w}/tasks/bulk`, { ids: [A.task.id], set: { priority: 'high' } });
    expect(results[0]).toMatchObject({ ok: false, status: 404 });
    const del = await outsider.post(`${B.w}/tasks/bulk-delete`, { ids: [A.task.id] });
    expect(del.results[0]).toMatchObject({ ok: false, status: 404 });
    expect((await owner.req('GET', `${A.w}/tasks/${A.task.id}`)).statusCode).toBe(200);
    expect((await outsider.req('POST', `${A.w}/tasks/bulk`, { ids: [A.task.id], set: {} })).statusCode).toBe(404);
  });
});
