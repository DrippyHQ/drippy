import { describe, it, expect, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Linker');
  A = await seedWorkspace(owner);
});

let n = 0;
/** A fresh Space and List, with helpers for its statuses and tasks. */
async function setup() {
  const { space } = await owner.post(`${A.w}/spaces`, { name: `Deps ${++n}` });
  const { list } = await owner.post(`${A.w}/lists`, { name: 'Work', spaceId: space.id });
  const meta = await owner.get(`${A.w}/lists/${list.id}/meta`);
  const status = (category: string) => meta.statuses.find((s: any) => s.category === category).id as string;
  const task = async (title: string, extra: Record<string, unknown> = {}) =>
    (await owner.post(`${A.w}/tasks`, { listId: list.id, title, ...extra })).task;
  return { space, list, status, task };
}
const link = (from: string, kind: string, to: string, as: Client = owner) => as.req('POST', `${A.w}/tasks/${from}/links`, { taskId: to, kind });
const links = async (id: string, as: Client = owner) => (await as.get(`${A.w}/tasks/${id}/links`)).links;
const setStatus = (id: string, statusId: string, as: Client = owner) => as.req('PATCH', `${A.w}/tasks/${id}`, { statusId });

describe('dependencies: linking', () => {
  it('shows a "blocked by" link from both sides', async () => {
    const s = await setup();
    const design = await s.task('Design');
    const build = await s.task('Build');
    expect((await link(build.id, 'blocked_by', design.id)).statusCode).toBe(200);
    expect((await links(build.id)).map((l: any) => [l.kind, l.task.title])).toEqual([['blocked_by', 'Design']]);
    expect((await links(design.id)).map((l: any) => [l.kind, l.task.title])).toEqual([['blocking', 'Build']]);
  });

  it('treats "A blocking B" the same as "B blocked by A", without a duplicate', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    const first = (await link(a.id, 'blocking', b.id)).json().link;
    const second = (await link(b.id, 'blocked_by', a.id)).json().link;
    expect(second.id).toBe(first.id);
    expect(await links(a.id)).toHaveLength(1);
  });

  it('stores "related" once, from either side, and shows it on both', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    const one = (await link(a.id, 'related', b.id)).json().link;
    const two = (await link(b.id, 'related', a.id)).json().link;
    expect(two.id).toBe(one.id);
    expect((await links(a.id)).map((l: any) => l.kind)).toEqual(['related']);
    expect((await links(b.id)).map((l: any) => l.kind)).toEqual(['related']);
  });

  it('allows "related" and "blocking" between the same two tasks', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    await link(a.id, 'related', b.id);
    await link(a.id, 'blocking', b.id);
    expect((await links(a.id)).map((l: any) => l.kind).sort()).toEqual(['blocking', 'related']);
  });

  it('refuses linking a task to itself', async () => {
    const s = await setup();
    const a = await s.task('A');
    expect((await link(a.id, 'related', a.id)).statusCode).toBe(400);
  });

  it('refuses a direct loop', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    await link(a.id, 'blocking', b.id);
    const res = await link(b.id, 'blocking', a.id);
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatch(/loop/);
  });

  it('refuses a loop through several tasks, but allows a diamond', async () => {
    const s = await setup();
    const [a, b, c, d] = [await s.task('A'), await s.task('B'), await s.task('C'), await s.task('D')];
    await link(a.id, 'blocking', b.id);
    await link(b.id, 'blocking', c.id);
    await link(c.id, 'blocking', d.id);
    expect((await link(d.id, 'blocking', a.id)).statusCode).toBe(409);
    // A → C directly as well as through B is fine: no loop.
    expect((await link(a.id, 'blocking', c.id)).statusCode).toBe(200);
  });

  it('links tasks across Lists and Spaces', async () => {
    const s1 = await setup();
    const s2 = await setup();
    const a = await s1.task('Here');
    const b = await s2.task('There');
    expect((await link(a.id, 'blocked_by', b.id)).statusCode).toBe(200);
    expect((await links(a.id))[0].task.listId).toBe(s2.list.id);
  });

  it('404s for a task that does not exist', async () => {
    const s = await setup();
    const a = await s.task('A');
    expect((await link(a.id, 'related', '0190a0b0-0000-7000-8000-000000000000')).statusCode).toBe(404);
  });

  it('refuses links while the Dependencies Drip is off', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: false }] });
    const res = await link(a.id, 'blocking', b.id);
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatch(/Dependencies Drip/);
  });

  it('removes a link, and deleting a task removes its links', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    const c = await s.task('C');
    const l = (await link(a.id, 'blocking', b.id)).json().link;
    await owner.del(`${A.w}/task-links/${l.id}`);
    expect(await links(a.id)).toEqual([]);
    expect((await owner.req('DELETE', `${A.w}/task-links/${l.id}`)).statusCode).toBe(404);
    await link(c.id, 'blocking', b.id);
    await owner.del(`${A.w}/tasks/${c.id}`);
    expect(await links(b.id)).toEqual([]);
  });

  it('includes links in the task detail and records them in both histories', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    await link(a.id, 'blocked_by', b.id);
    const detail = await owner.get(`${A.w}/tasks/${a.id}`);
    expect(detail.links.map((l: any) => l.kind)).toEqual(['blocked_by']);
    expect(detail.activity[0]).toMatchObject({ action: 'linked_task', change: { kind: 'blocked_by', taskId: b.id } });
    const other = await owner.get(`${A.w}/tasks/${b.id}`);
    expect(other.activity[0]).toMatchObject({ action: 'linked_task', change: { kind: 'blocking', taskId: a.id } });
  });
});

describe('dependencies: the hard block', () => {
  it('refuses Done and Closed while a blocker is open, naming it', async () => {
    const s = await setup();
    await owner.put(`${A.w}/spaces/${s.space.id}/task-ids`, { prefix: `DP${n}` });
    const blocker = await s.task('Get sign-off');
    const task = await s.task('Publish');
    await link(task.id, 'blocked_by', blocker.id);
    for (const cat of ['done', 'closed']) {
      const res = await setStatus(task.id, s.status(cat));
      expect(res.statusCode, cat).toBe(409);
      expect(res.body).toMatch(/Blocked by an open task/);
      expect(res.body).toMatch(/"Get sign-off"/);
      expect(res.body).toMatch(new RegExp(`DP${n}-1`));
    }
  });

  it('still allows other status changes and edits while blocked', async () => {
    const s = await setup();
    const blocker = await s.task('B');
    const task = await s.task('T');
    await link(task.id, 'blocked_by', blocker.id);
    expect((await setStatus(task.id, s.status('active'))).statusCode).toBe(200);
    expect((await owner.req('PATCH', `${A.w}/tasks/${task.id}`, { title: 'Renamed' })).statusCode).toBe(200);
  });

  it('allows finishing once every blocker is done or closed', async () => {
    const s = await setup();
    const b1 = await s.task('B1');
    const b2 = await s.task('B2');
    const task = await s.task('T');
    await link(task.id, 'blocked_by', b1.id);
    await link(task.id, 'blocked_by', b2.id);
    await setStatus(b1.id, s.status('done'));
    const res = await setStatus(task.id, s.status('done'));
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatch(/Blocked by an open task/);
    await setStatus(b2.id, s.status('closed'));
    expect((await setStatus(task.id, s.status('done'))).statusCode).toBe(200);
  });

  it('blocks again when a finished blocker is reopened', async () => {
    const s = await setup();
    const blocker = await s.task('B', { statusId: s.status('done') });
    const task = await s.task('T');
    await link(task.id, 'blocked_by', blocker.id);
    await setStatus(blocker.id, s.status('todo'));
    expect((await setStatus(task.id, s.status('done'))).statusCode).toBe(409);
  });

  it('never blocks the blocking task, or "related" tasks', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    const c = await s.task('C');
    await link(a.id, 'blocking', b.id);
    await link(a.id, 'related', c.id);
    expect((await setStatus(a.id, s.status('done'))).statusCode).toBe(200);
    expect((await setStatus(c.id, s.status('done'))).statusCode).toBe(200);
  });

  it('counts open blockers in the List view, for the Blocked badge', async () => {
    const s = await setup();
    const b1 = await s.task('B1');
    const b2 = await s.task('B2', { statusId: s.status('done') });
    const task = await s.task('T');
    await link(task.id, 'blocked_by', b1.id);
    await link(task.id, 'blocked_by', b2.id);
    const { tasks } = await owner.get(`${A.w}/lists/${s.list.id}/tasks`);
    const byTitle = Object.fromEntries(tasks.map((t: any) => [t.title, t.blockedBy]));
    expect(byTitle).toMatchObject({ T: 1, B1: 0, B2: 0 });
  });

  it('is not enforced while the Dependencies Drip is off', async () => {
    const s = await setup();
    const blocker = await s.task('B');
    const task = await s.task('T');
    await link(task.id, 'blocked_by', blocker.id);
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: false }] });
    expect((await setStatus(task.id, s.status('done'))).statusCode).toBe(200);
  });

  it('applies to subtasks, and to editing guests', async () => {
    const s = await setup();
    const parent = await s.task('P');
    const sub = await s.task('Sub', { parentTaskId: parent.id });
    const blocker = await s.task('B');
    await link(sub.id, 'blocked_by', blocker.id);
    expect((await setStatus(sub.id, s.status('done'))).statusCode).toBe(409);
    const guest = await signup('Dep guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: s.list.id, canEdit: true }]);
    expect((await setStatus(sub.id, s.status('done'), guest)).statusCode).toBe(409);
  });
});

describe('dependencies: who sees what', () => {
  it('hides a task the caller cannot see, but still enforces the block', async () => {
    const shared = await setup();
    const secret = await setup();
    const hidden = await secret.task('Secret budget');
    const visible = await shared.task('Client deliverable');
    await link(visible.id, 'blocked_by', hidden.id);
    const guest = await signup('Dep viewer');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: shared.list.id, canEdit: true }]);

    const seen = await links(visible.id, guest);
    expect(seen).toEqual([{ id: expect.any(String), kind: 'blocked_by', task: null }]);
    const res = await setStatus(visible.id, shared.status('done'), guest);
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatch(/1 task you can't see/);
    expect(res.body).not.toMatch(/Secret budget/);
  });

  it('does not let a guest link to a task they cannot see', async () => {
    const shared = await setup();
    const secret = await setup();
    const hidden = await secret.task('Hidden');
    const mine = await shared.task('Mine');
    const guest = await signup('Dep linker');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: shared.list.id, canEdit: true }]);
    expect((await link(mine.id, 'blocked_by', hidden.id, guest)).statusCode).toBe(404);
  });

  it('does not let a view-only guest add or remove links', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    const l = (await link(a.id, 'blocking', b.id)).json().link;
    const guest = await signup('Dep reader');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: s.list.id, canEdit: false }]);
    expect((await link(a.id, 'related', b.id, guest)).statusCode).toBe(403);
    expect((await guest.req('DELETE', `${A.w}/task-links/${l.id}`)).statusCode).toBe(403);
  });

  it('hides a link entirely from someone who can see neither task', async () => {
    const s = await setup();
    const a = await s.task('A');
    const b = await s.task('B');
    const l = (await link(a.id, 'blocking', b.id)).json().link;
    const guest = await signup('Dep outsider');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: true }]);
    expect((await guest.req('DELETE', `${A.w}/task-links/${l.id}`)).statusCode).toBe(404);
    expect((await guest.req('GET', `${A.w}/tasks/${a.id}/links`)).statusCode).toBe(404);
  });
});

describe('dependencies: rescheduling', () => {
  async function chain(reschedule: boolean) {
    const s = await setup();
    if (reschedule) await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: true, config: { reschedule: true } }] });
    const a = await s.task('A', { dueDate: '2026-12-10' });
    const b = await s.task('B', { dueDate: '2026-12-12' });
    const c = await s.task('C', { dueDate: '2026-12-31' });
    const noDate = await s.task('No date');
    await link(a.id, 'blocking', b.id);
    await link(b.id, 'blocking', c.id);
    await link(a.id, 'blocking', noDate.id);
    const due = async (id: string) => (await owner.get(`${A.w}/tasks/${id}`)).task.dueDate;
    return { s, a, b, c, noDate, due };
  }

  it('is off by default: moving a blocker leaves waiting tasks alone', async () => {
    const { a, b, due } = await chain(false);
    const res = await owner.patch(`${A.w}/tasks/${a.id}`, { dueDate: '2026-12-13' });
    expect(res.rescheduled).toEqual([]);
    expect(await due(b.id)).toBe('2026-12-12');
  });

  it('moves every waiting task, through the chain, by the same days, across a month end', async () => {
    const { a, b, c, noDate, due } = await chain(true);
    const res = await owner.patch(`${A.w}/tasks/${a.id}`, { dueDate: '2026-12-13' });
    expect(res.rescheduled.sort()).toEqual([b.id, c.id].sort());
    expect(await due(b.id)).toBe('2026-12-15');
    expect(await due(c.id)).toBe('2027-01-03');
    expect(await due(noDate.id)).toBeNull();
  });

  it('moves them earlier too', async () => {
    const { a, b, due } = await chain(true);
    await owner.patch(`${A.w}/tasks/${a.id}`, { dueDate: '2026-12-08' });
    expect(await due(b.id)).toBe('2026-12-10');
  });

  it('skips finished tasks but keeps going past them', async () => {
    const s = await setup();
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: true, config: { reschedule: true } }] });
    const a = await s.task('A', { dueDate: '2026-12-10' });
    const b = await s.task('B (already done)', { dueDate: '2026-12-12', statusId: s.status('done') });
    const c = await s.task('C', { dueDate: '2026-12-31' });
    await link(a.id, 'blocking', b.id);
    await link(b.id, 'blocking', c.id);
    const res = await owner.patch(`${A.w}/tasks/${a.id}`, { dueDate: '2026-12-11' });
    expect(res.rescheduled).toEqual([c.id]);
    expect((await owner.get(`${A.w}/tasks/${b.id}`)).task.dueDate).toBe('2026-12-12');
    expect((await owner.get(`${A.w}/tasks/${c.id}`)).task.dueDate).toBe('2027-01-01');
  });

  it('does nothing when the blocker had no due date, or loses it', async () => {
    const { a, b, due } = await chain(true);
    await owner.patch(`${A.w}/tasks/${a.id}`, { dueDate: null });
    expect(await due(b.id)).toBe('2026-12-12');
    await owner.patch(`${A.w}/tasks/${a.id}`, { dueDate: '2026-12-20' });
    expect(await due(b.id)).toBe('2026-12-12');
  });

  it('records the change in each moved task’s history', async () => {
    const { a, b } = await chain(true);
    await owner.patch(`${A.w}/tasks/${a.id}`, { dueDate: '2026-12-11' });
    const { activity } = await owner.get(`${A.w}/tasks/${b.id}`);
    expect(activity[0]).toMatchObject({ action: 'rescheduled', change: { dueDate: '2026-12-13', days: 1, because: a.id } });
  });

  it('keeps the setting when the Drip is switched off and on, and refuses bad settings', async () => {
    const { s } = await chain(true);
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: false }] });
    await owner.put(`${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: true }] });
    expect((await owner.get(`${A.w}/spaces/${s.space.id}/drips`)).settings.dependencies.reschedule).toBe(true);
    const bad = await owner.req('PUT', `${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: true, config: { reschedule: 'yes' } }] });
    expect(bad.statusCode).toBe(400);
    const unknown = await owner.req('PUT', `${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'dependencies', enabled: true, config: { surprise: true } }] });
    expect(unknown.statusCode).toBe(400);
    const noSettings = await owner.req('PUT', `${A.w}/spaces/${s.space.id}/drips`, { drips: [{ key: 'priority', enabled: true, config: {} }] });
    expect(noSettings.statusCode).toBe(400);
  });
});

describe('task search', () => {
  it('finds tasks by words in the title, case-insensitively', async () => {
    const s = await setup();
    await s.task('Quarterly REPORT draft');
    const { tasks } = await owner.get(`${A.w}/tasks/search?q=${encodeURIComponent('report dr')}`);
    expect(tasks.map((t: any) => t.title)).toContain('Quarterly REPORT draft');
  });

  it('finds a task by its task ID, current or old', async () => {
    const s = await setup();
    await owner.put(`${A.w}/spaces/${s.space.id}/task-ids`, { prefix: `SR${n}` });
    const t = await s.task('Find me');
    const { tasks } = await owner.get(`${A.w}/tasks/search?q=sr${n}-1`);
    expect(tasks[0].id).toBe(t.id);
  });

  it('treats % and _ as plain text', async () => {
    const s = await setup();
    await s.task('100% done_ish');
    const pct = await owner.get(`${A.w}/tasks/search?q=${encodeURIComponent('0% d')}`);
    expect(pct.tasks.map((t: any) => t.title)).toEqual(['100% done_ish']);
    const under = await owner.get(`${A.w}/tasks/search?q=${encodeURIComponent('e_i')}`);
    expect(under.tasks.map((t: any) => t.title)).toEqual(['100% done_ish']);
  });

  it('respects the limit and refuses an empty query', async () => {
    const s = await setup();
    for (let i = 0; i < 4; i++) await s.task(`Limitme ${i}`);
    expect((await owner.get(`${A.w}/tasks/search?q=Limitme&limit=2`)).tasks).toHaveLength(2);
    expect((await owner.req('GET', `${A.w}/tasks/search?q=`)).statusCode).toBe(400);
  });

  it('only shows a guest tasks in Lists shared with them', async () => {
    const shared = await setup();
    const secret = await setup();
    await shared.task('Zebra shared');
    await secret.task('Zebra secret');
    const guest = await signup('Searcher');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: shared.list.id, canEdit: false }]);
    const { tasks } = await guest.get(`${A.w}/tasks/search?q=Zebra`);
    expect(tasks.map((t: any) => t.title)).toEqual(['Zebra shared']);
  });
});
