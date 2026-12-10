import { describe, expect, it, beforeAll } from 'vitest';
import { anchorRecurrence, describeRecurrence, nextDueDate, nextOccurrence } from '@drippy/shared';
import { seedWorkspace, signup, type Client } from './helpers.ts';

describe('next occurrence', () => {
  it('steps by days, weeks, months and years', () => {
    expect(nextOccurrence('2026-12-10', { freq: 'daily', interval: 3 })).toBe('2026-12-13');
    expect(nextOccurrence('2026-12-10', { freq: 'weekly', interval: 1 })).toBe('2026-12-17');
    expect(nextOccurrence('2026-12-10', { freq: 'weekly', interval: 2 })).toBe('2026-12-24');
    expect(nextOccurrence('2026-12-10', { freq: 'monthly', interval: 1 })).toBe('2027-01-10');
    expect(nextOccurrence('2026-12-10', { freq: 'yearly', interval: 1 })).toBe('2027-12-10');
  });

  it('keeps month ends sensible', () => {
    expect(nextOccurrence('2027-01-31', { freq: 'monthly', interval: 1 })).toBe('2027-02-28');
    expect(nextOccurrence('2028-02-29', { freq: 'yearly', interval: 1 })).toBe('2029-02-28');
  });

  it('goes back to the 31st after a short month', () => {
    const rule = anchorRecurrence({ freq: 'monthly', interval: 1 }, '2027-01-31');
    expect(rule.monthDay).toBe(31);
    expect(nextOccurrence('2027-01-31', rule)).toBe('2027-02-28');
    expect(nextOccurrence('2027-02-28', rule)).toBe('2027-03-31');
    expect(nextOccurrence('2027-03-31', rule)).toBe('2027-04-30');
    const leap = anchorRecurrence({ freq: 'yearly', interval: 1 }, '2028-02-29');
    expect(nextOccurrence(nextOccurrence('2028-02-29', leap), { ...leap, interval: 3 })).toBe('2032-02-29');
    // Daily and weekly rules are left alone.
    expect(anchorRecurrence({ freq: 'weekly', interval: 1 }, '2027-01-31')).toEqual({ freq: 'weekly', interval: 1 });
  });

  it('picks the next chosen weekday', () => {
    // 2026-12-10 is a Thursday. Monday (1) and Thursday (4).
    const rule = { freq: 'weekly' as const, interval: 1, weekdays: [1, 4] };
    expect(nextOccurrence('2026-12-10', rule)).toBe('2026-12-14');
    expect(nextOccurrence('2026-12-14', rule)).toBe('2026-12-17');
    expect(nextOccurrence('2026-12-10', { ...rule, interval: 2 })).toBe('2026-12-21');
  });

  it('skips dates already past when a task is finished late', () => {
    expect(nextDueDate('2026-11-02', { freq: 'weekly', interval: 1 }, '2026-12-10')).toBe('2026-12-14');
    expect(nextDueDate(null, { freq: 'daily', interval: 1 }, '2026-12-10')).toBe('2026-12-11');
  });

  it('reads well', () => {
    expect(describeRecurrence({ freq: 'weekly', interval: 2, weekdays: [4, 1] })).toBe('Every 2 weeks on Monday, Thursday');
    expect(describeRecurrence({ freq: 'monthly', interval: 1 })).toBe('Every month');
  });
});

describe('repeating tasks', () => {
  let owner: Client;
  let A: Awaited<ReturnType<typeof seedWorkspace>>;
  let statuses: any[];
  beforeAll(async () => {
    owner = await signup('Owner');
    A = await seedWorkspace(owner);
    statuses = (await owner.get(`${A.w}/lists/${A.list.id}/meta`)).statuses;
  });
  const done = () => statuses.find((s) => s.category === 'done').id;
  const open = () => statuses.find((s) => s.category !== 'done').id;

  it('creates the next task, with its subtasks, when one is finished', async () => {
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const { task } = await owner.post(`${A.w}/tasks`, {
      listId: A.list.id,
      title: 'Weekly report',
      dueDate: future,
      assigneeIds: [owner.userId],
      recurrence: { freq: 'weekly', interval: 1 },
    });
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Collect numbers', parentTaskId: task.id });
    const res = await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: done() });
    expect(res.task.recurrence).toBeNull();
    const next = res.nextTask;
    expect(next).toMatchObject({ title: 'Weekly report', statusId: open(), assigneeIds: [owner.userId], recurrence: { freq: 'weekly', interval: 1 } });
    expect(next.dueDate).toBe(new Date(Date.parse(future) + 7 * 86_400_000).toISOString().slice(0, 10));
    const detail = await owner.get(`${A.w}/tasks/${next.id}`);
    expect(detail.subtasks.map((s: any) => [s.title, s.statusId])).toEqual([['Collect numbers', open()]]);

    // Reopening and finishing the old one again makes no second copy.
    await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: open() });
    const again = await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: done() });
    expect(again.nextTask).toBeUndefined();
    const old = await owner.get(`${A.w}/tasks/${task.id}`);
    expect(old.activity.map((x: any) => x.action)).toContain('recurred');
  });

  it('makes one next task when it is finished twice at once', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Pay rent', dueDate: '2027-01-31', recurrence: { freq: 'monthly' } });
    const results = await Promise.all([1, 2, 3].map(() => owner.patch(`${A.w}/tasks/${task.id}`, { statusId: done() })));
    const made = results.filter((r) => r.nextTask);
    expect(made).toHaveLength(1);
    // The day of the month travels with the rule, so the 31st comes back after February.
    expect(made[0].nextTask.recurrence).toEqual({ freq: 'monthly', interval: 1, monthDay: 31 });
  });

  it('can be switched off, and is for top-level tasks only', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Daily standup', recurrence: { freq: 'daily' } });
    expect(task.recurrence).toEqual({ freq: 'daily', interval: 1 });
    await owner.patch(`${A.w}/tasks/${task.id}`, { recurrence: null });
    expect((await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: done() })).nextTask).toBeUndefined();
    const sub = await owner.req('POST', `${A.w}/tasks`, { listId: A.list.id, title: 'x', parentTaskId: A.task.id, recurrence: { freq: 'daily' } });
    expect(sub.statusCode).toBe(400);
    expect((await owner.req('PATCH', `${A.w}/tasks/${A.subtask.id}`, { recurrence: { freq: 'daily' } })).statusCode).toBe(400);
  });
});
