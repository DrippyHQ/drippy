import { expect, it } from 'vitest';
import { signup, seedWorkspace, join } from './helpers.ts';

it('keeps personal fields private and filters work by current access', async () => {
  const owner = await signup('Planner');
  const { w, list, otherList } = await seedWorkspace(owner);
  const guest = await signup('Reviewer');
  await join(owner, w, guest, 'guest', [{ scopeType: 'list', scopeId: list.id, canEdit: false }]);
  const create = async (listId: string) => (await owner.post(w + '/tasks', { title: 'Plan', listId, assigneeIds: [guest.userId] })).task;
  const shared = await create(list.id);
  const hidden = await create(otherList.id);
  const url = w + '/tasks/' + shared.id + '/personal';
  const remindAt = new Date().toISOString();
  await guest.patch(url, { favorite: true, opened: true, remindAt });
  await guest.patch(url, { focusDate: '2026-12-14' });
  const tasks = (await guest.get(w + '/my-work')).tasks;
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ id: shared.id, favorite: true, mine: true, remindAt, focusDate: '2026-12-14' });
  expect((await owner.get(w + '/my-work')).tasks).toEqual([]);
  expect((await guest.req('PATCH', w + '/tasks/' + hidden.id + '/personal', { favorite: true })).statusCode).toBe(404);
  await guest.patch(url, { remindAt: null });
  expect((await guest.get(w + '/my-work')).tasks[0].remindAt).toBeNull();
});

it('restores overlapping selections together, including comments and checklist progress', async () => {
  const owner = await signup('Recover');
  const { w, list } = await seedWorkspace(owner);
  const create = async (parentTaskId?: string) =>
    (await owner.post(w + '/tasks', { listId: list.id, parentTaskId, title: 'Restore me', assigneeIds: [owner.userId] })).task;
  const parent = await create();
  const child = await create(parent.id);
  const url = w + '/tasks/' + child.id;
  const checklist = [{ text: 'Proofread', done: true }];
  await owner.patch(url, { checklist });
  await owner.post(url + '/comments', { body: 'Keep me' });
  await owner.post(url + '/timer');
  await owner.post(w + '/tasks/bulk-delete', { ids: [child.id, parent.id] });
  expect((await owner.get(w + '/timer')).timer).toBeNull();
  expect((await owner.req('GET', url)).statusCode).toBe(404);
  expect((await owner.get(w + '/my-work')).tasks).toEqual([]);
  expect((await owner.get(w + '/trash')).tasks.map((t: { id: string }) => t.id)).toEqual([parent.id]);
  const other = await seedWorkspace(await signup('Elsewhere'));
  expect((await owner.req('POST', other.w + '/trash/' + parent.id + '/restore', {})).statusCode).toBe(404);
  await owner.post(w + '/trash/' + parent.id + '/restore');
  expect(await owner.get(url)).toMatchObject({ task: { checklist, parentTaskId: parent.id }, comments: [{ body: 'Keep me' }] });
});

it('normalizes, replaces and clears checklists while unrelated changes preserve them', async () => {
  const owner = await signup('Checklist');
  const { w, task } = await seedWorkspace(owner);
  const url = w + '/tasks/' + task.id;
  expect(task.checklist).toEqual([]);
  const first = { text: 'Brand', done: true };
  const second = { text: 'Legal', done: false };
  await owner.patch(url, { checklist: [{ ...first, text: '  Brand ' }, second] });
  expect((await owner.patch(url, { priority: 'high' })).task.checklist).toEqual([first, second]);
  const failed = await owner.req('PATCH', url, { checklist: [first, { text: '  ', done: true }] });
  expect(failed.statusCode).toBe(400);
  expect((await owner.get(url)).task.checklist).toEqual([first, second]);
  expect((await owner.patch(url, { checklist: [second] })).task.checklist).toEqual([second]);
  expect((await owner.patch(url, { checklist: [] })).task.checklist).toEqual([]);
});

it('lets a viewer read a checklist but only editors can change shared progress', async () => {
  const owner = await signup('Checklist owner');
  const { w, list, task } = await seedWorkspace(owner);
  const guest = await signup('Checklist viewer');
  await join(owner, w, guest, 'guest', [{ scopeType: 'list', scopeId: list.id, canEdit: false }]);
  const url = w + '/tasks/' + task.id;
  const checklist = [{ text: 'Check links', done: false }];
  await owner.patch(url, { checklist });
  expect((await guest.get(url)).task.checklist).toEqual(checklist);
  expect((await guest.req('PATCH', url, { checklist: [] })).statusCode).toBe(403);
  const { me } = await guest.get(w);
  await owner.put(w + '/members/' + me.memberId + '/shares', { shares: [{ scopeType: 'list', scopeId: list.id, canEdit: true }] });
  const completed = [{ text: 'Check links', done: true }];
  await guest.patch(url, { checklist: completed });
  expect((await owner.get(url)).task.checklist).toEqual(completed);
});

it('bulk copies checklist content while later edits remain independent', async () => {
  const owner = await signup('Checklist bulk');
  const { w, task, subtask } = await seedWorkspace(owner);
  const checklist = [{ text: 'Review', done: false }];
  await owner.post(w + '/tasks/bulk', { ids: [task.id, subtask.id], set: { checklist } });
  expect((await owner.get(w + '/tasks/' + task.id)).task.checklist).toEqual(checklist);
  await owner.patch(w + '/tasks/' + task.id, { checklist: [] });
  expect((await owner.get(w + '/tasks/' + subtask.id)).task.checklist).toEqual(checklist);
});

it('resets checklists at every depth on repeat and keeps completed work intact', async () => {
  const owner = await signup('Checklist recurrence');
  const { w, list } = await seedWorkspace(owner);
  const { statuses } = await owner.get(w + '/lists/' + list.id + '/meta');
  const statusId = statuses.find((s: { category: string }) => s.category === 'done').id;
  const create = async (title: string, parentTaskId?: string) =>
    (
      await owner.post(w + '/tasks', {
        title,
        listId: list.id,
        parentTaskId,
        checklist: [{ text: title, done: true }],
        recurrence: parentTaskId ? undefined : { freq: 'daily', interval: 1 },
      })
    ).task;
  const original = await create('Publish');
  const child = await create('Proof', original.id);
  const leaf = await create('Read', child.id);
  const { nextTask } = await owner.patch(w + '/tasks/' + original.id, { statusId });
  let copy = nextTask;
  for (const source of [original, child, leaf]) {
    const detail = await owner.get(w + '/tasks/' + copy.id);
    expect(detail.task).toMatchObject({ title: source.title, checklist: [{ text: source.title, done: false }] });
    expect(copy.id).not.toBe(source.id);
    expect((await owner.get(w + '/tasks/' + source.id)).task.checklist).toEqual([{ text: source.title, done: true }]);
    copy = detail.subtasks[0];
  }
});
