import { describe, it, expect, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Requirer');
  A = await seedWorkspace(owner);
});

/** A fresh Space and List, so required fields here don't affect other tests. */
async function setup() {
  const { space } = await owner.post(`${A.w}/spaces`, { name: `Req ${Math.random()}` });
  const { list } = await owner.post(`${A.w}/lists`, { name: 'Work', spaceId: space.id });
  const meta = await owner.get(`${A.w}/lists/${list.id}/meta`);
  const field = async (name: string, type: string, extra: Record<string, unknown> = {}) =>
    (await owner.post(`${A.w}/fields`, { scopeType: 'space', scopeId: space.id, name, type, required: true, ...extra })).field;
  const status = (category: string) => meta.statuses.find((s: any) => s.category === category).id as string;
  return { space, list, field, status, todo: meta.statuses[0].id as string };
}

describe('required custom fields: on create', () => {
  it('refuses a task without the value, naming the field, and accepts it with one', async () => {
    const { list, field } = await setup();
    const client = await field('Client', 'text');
    const res = await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/"Client"/);
    const { task } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'x', customValues: { [client.id]: 'Acme' } });
    expect(task.customValues[client.id]).toBe('Acme');
  });

  it('names every missing field', async () => {
    const { list, field } = await setup();
    await field('Client', 'text');
    await field('Budget', 'number');
    const res = await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x' });
    expect(res.json().error).toMatch(/"Client", "Budget"/);
  });

  it('does not count empty values: blank text, empty labels, an unticked checkbox', async () => {
    const { list, field } = await setup();
    const text = await field('Brief', 'text');
    const tags = await field('Tags', 'labels', { config: { options: [{ id: 'a', label: 'A' }] } });
    const ok = await field('Signed off', 'checkbox');
    const filled = { [text.id]: 'b', [tags.id]: ['a'], [ok.id]: true };
    for (const [id, empty] of [
      [text.id, ''],
      [tags.id, []],
      [ok.id, false],
    ] as const) {
      const res = await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x', customValues: { ...filled, [id]: empty } });
      expect(res.statusCode, String(id)).toBe(400);
    }
    expect((await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x', customValues: filled })).statusCode).toBe(200);
  });

  it('applies to subtasks too', async () => {
    const { list, field } = await setup();
    const f = await field('Client', 'text');
    const { task: parent } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'p', customValues: { [f.id]: 'Acme' } });
    const res = await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'c', parentTaskId: parent.id });
    expect(res.statusCode).toBe(400);
  });

  it('only applies a List-level required field to that List', async () => {
    const { space, list } = await setup();
    const { list: other } = await owner.post(`${A.w}/lists`, { name: 'Other', spaceId: space.id });
    await owner.post(`${A.w}/fields`, { scopeType: 'list', scopeId: list.id, name: 'Only here', type: 'text', required: true });
    expect((await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x' })).statusCode).toBe(400);
    expect((await owner.req('POST', `${A.w}/tasks`, { listId: other.id, title: 'x' })).statusCode).toBe(200);
  });

  it('is not enforced while the Custom fields Drip is off', async () => {
    const { space, list, field } = await setup();
    await field('Client', 'text');
    await owner.put(`${A.w}/spaces/${space.id}/drips`, { drips: [{ key: 'custom_fields', enabled: false }] });
    expect((await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x' })).statusCode).toBe(200);
  });

  it('stops applying once the field is no longer required', async () => {
    const { list, field } = await setup();
    const f = await field('Client', 'text');
    await owner.patch(`${A.w}/fields/${f.id}`, { required: false });
    expect((await owner.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x' })).statusCode).toBe(200);
  });

  it('refuses an editing guest too', async () => {
    const { list, field } = await setup();
    await field('Client', 'text');
    const guest = await signup('Req guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: list.id, canEdit: true }]);
    expect((await guest.req('POST', `${A.w}/tasks`, { listId: list.id, title: 'x' })).statusCode).toBe(400);
  });
});

describe('required custom fields: on status change', () => {
  /** A task created before the field became required, so it has no value. */
  async function legacyTask() {
    const s = await setup();
    const { task } = await owner.post(`${A.w}/tasks`, { listId: s.list.id, title: 'Old task' });
    const f = await s.field('Client', 'text');
    return { ...s, task, f };
  }

  it('refuses a status change while the value is missing', async () => {
    const { task, status } = await legacyTask();
    const res = await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { statusId: status('active') });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/before changing the status/);
    expect((await owner.get(`${A.w}/tasks/${task.id}`)).task.statusId).toBe(task.statusId);
  });

  it('refuses closing it too', async () => {
    const { task, status } = await legacyTask();
    expect((await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { statusId: status('closed') })).statusCode).toBe(400);
  });

  it('accepts the status change when the value comes in the same request', async () => {
    const { task, status, f } = await legacyTask();
    const { task: t } = await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: status('done'), customValues: { [f.id]: 'Acme' } });
    expect(t.statusId).toBe(status('done'));
  });

  it('refuses a status change that also clears the value', async () => {
    const { list, field, status } = await setup();
    const f = await field('Client', 'text');
    const { task } = await owner.post(`${A.w}/tasks`, { listId: list.id, title: 'x', customValues: { [f.id]: 'Acme' } });
    const res = await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { statusId: status('done'), customValues: { [f.id]: null } });
    expect(res.statusCode).toBe(400);
  });

  it('still allows other edits, including clearing the value, without a status change', async () => {
    const { task, f } = await legacyTask();
    await owner.patch(`${A.w}/tasks/${task.id}`, { title: 'Renamed', priority: 'high' });
    await owner.patch(`${A.w}/tasks/${task.id}`, { customValues: { [f.id]: 'Acme' } });
    const { task: t } = await owner.patch(`${A.w}/tasks/${task.id}`, { customValues: { [f.id]: null } });
    expect(t.customValues[f.id]).toBeUndefined();
  });

  it('ignores a "change" to the status the task already has', async () => {
    const { task } = await legacyTask();
    expect((await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { statusId: task.statusId })).statusCode).toBe(200);
  });

  it('checks the target List’s required fields when a move sets the status', async () => {
    const plain = await setup();
    const strict = await setup();
    await strict.field('Client', 'text');
    const { task } = await owner.post(`${A.w}/tasks`, { listId: plain.list.id, title: 'x' });
    const res = await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { listId: strict.list.id, statusId: strict.status('active') });
    expect(res.statusCode).toBe(400);
    // Moving without naming a status is not a status change by the user, so it goes through.
    expect((await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { listId: strict.list.id })).statusCode).toBe(200);
  });
});

describe('required custom fields: settings', () => {
  it('returns the flag in List meta and defaults it to false', async () => {
    const { space, list } = await setup();
    await owner.post(`${A.w}/fields`, { scopeType: 'space', scopeId: space.id, name: 'Optional', type: 'text' });
    const meta = await owner.get(`${A.w}/lists/${list.id}/meta`);
    expect(meta.fields.map((f: any) => [f.name, f.required])).toEqual([['Optional', false]]);
  });

  it('only lets settings managers mark a field required', async () => {
    const member = await signup('Req member');
    await join(owner, A.w, member, 'member');
    const res = await member.req('PATCH', `${A.w}/fields/${A.field.id}`, { required: true });
    expect(res.statusCode).toBe(403);
  });

  it('refuses a non-boolean flag', async () => {
    const res = await owner.req('PATCH', `${A.w}/fields/${A.field.id}`, { required: 'yes' });
    expect(res.statusCode).toBe(400);
  });
});
