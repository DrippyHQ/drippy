import { describe, it, expect, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let member: Client;
let guest: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Tagger');
  member = await signup('Tagmember');
  guest = await signup('Tagguest');
  A = await seedWorkspace(owner);
  await join(owner, A.w, member, 'member');
  await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: true }]);
});

const addTag = (who: Client, name: string, spaceId = A.space.id) => who.req('POST', `${A.w}/spaces/${spaceId}/tags`, { name, color: '#0e7c7b' });

describe('Space tags', () => {
  it('are created per Space, listed in List meta, and unique by name', async () => {
    const res = await addTag(owner, 'Holiday');
    expect(res.statusCode).toBe(200);
    const tag = res.json().tag;
    const meta = await owner.get(`${A.w}/lists/${A.list.id}/meta`);
    expect(meta.tags.map((t: any) => t.name)).toContain('Holiday');
    expect((await addTag(owner, 'holiday')).statusCode).toBe(409);
    expect(tag.spaceId).toBe(A.space.id);
  });

  it('can be added by members who edit tasks, but not by guests; only settings managers rename or delete', async () => {
    const res = await addTag(member, 'Video');
    expect(res.statusCode).toBe(200);
    const tag = res.json().tag;
    expect((await addTag(guest, 'Sneaky')).statusCode).toBe(403);
    expect((await member.req('PATCH', `${A.w}/tags/${tag.id}`, { name: 'Film' })).statusCode).toBe(403);
    expect((await owner.req('PATCH', `${A.w}/tags/${tag.id}`, { name: 'Film' })).json().tag.name).toBe('Film');
  });

  it('go on tasks, only from the task’s own Space', async () => {
    const { tag } = await owner.post(`${A.w}/spaces/${A.space.id}/tags`, { name: 'Paid', color: '#4a7bd0' });
    const { space: other } = await owner.post(`${A.w}/spaces`, { name: 'Other client' });
    const { tag: foreign } = await owner.post(`${A.w}/spaces/${other.id}/tags`, { name: 'Elsewhere', color: '#4a7bd0' });
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Tagged', tagIds: [tag.id, tag.id] });
    expect(task.tagIds).toEqual([tag.id]);
    expect((await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { tagIds: [foreign.id] })).statusCode).toBe(400);
    const { task: cleared } = await owner.patch(`${A.w}/tasks/${task.id}`, { tagIds: [] });
    expect(cleared.tagIds).toEqual([]);
  });

  it('come off every task when deleted', async () => {
    const { tag } = await owner.post(`${A.w}/spaces/${A.space.id}/tags`, { name: 'Doomed', color: '#c2410c' });
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Has doomed tag', tagIds: [tag.id] });
    await owner.del(`${A.w}/tags/${tag.id}`);
    const { task: after } = await owner.get(`${A.w}/tasks/${task.id}`);
    expect(after.tagIds).toEqual([]);
  });

  it('are dropped when a task moves to a Space that does not have them, with its subtasks', async () => {
    const { tag } = await owner.post(`${A.w}/spaces/${A.space.id}/tags`, { name: 'Travels', color: '#5b8c3a' });
    const { space: other } = await owner.post(`${A.w}/spaces`, { name: 'Moving target' });
    const { list: there } = await owner.post(`${A.w}/lists`, { name: 'There', spaceId: other.id });
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Mover', tagIds: [tag.id] });
    const { task: sub } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Mover child', parentTaskId: task.id, tagIds: [tag.id] });
    const { task: moved } = await owner.patch(`${A.w}/tasks/${task.id}`, { listId: there.id });
    expect(moved.tagIds).toEqual([]);
    const { task: movedSub } = await owner.get(`${A.w}/tasks/${sub.id}`);
    expect(movedSub.listId).toBe(there.id);
    expect(movedSub.tagIds).toEqual([]);
  });

  it('are refused while the Tags Drip is off', async () => {
    const { tag } = await owner.post(`${A.w}/spaces/${A.space.id}/tags`, { name: 'Off', color: '#5f6b7a' });
    await owner.put(`${A.w}/spaces/${A.space.id}/drips`, { drips: [{ key: 'tags', enabled: false }] });
    expect((await owner.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'x', tagIds: [tag.id] })).statusCode).toBe(400);
    await owner.put(`${A.w}/spaces/${A.space.id}/drips`, { drips: [{ key: 'tags', enabled: true }] });
  });

  it("are out of reach from another workspace", async () => {
    const outsider = await signup('Tagoutsider');
    const B = await seedWorkspace(outsider, 'Outsider agency');
    for (const w of [A.w, B.w]) {
      const tries: [string, string, unknown?][] = [
        ['GET', `${w}/spaces/${A.space.id}/tags`],
        ['POST', `${w}/spaces/${A.space.id}/tags`, { name: 'pwned', color: '#000000' }],
        ['PATCH', `${w}/tags/${A.tag.id}`, { name: 'pwned' }],
        ['DELETE', `${w}/tags/${A.tag.id}`],
      ];
      for (const [method, url, body] of tries) expect((await outsider.req(method, url, body)).statusCode, `${method} ${url}`).toBe(404);
    }
    const res = await outsider.req('POST', `${B.w}/tasks`, { listId: B.list.id, title: 'x', tagIds: [A.tag.id] });
    expect(res.statusCode).toBe(400);
  });
});
