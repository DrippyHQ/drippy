import { describe, expect, it, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';
import { pool } from '../src/db/client.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;
const make = async (title: string) => (await owner.post(`${A.w}/tasks`, { listId: A.list.id, title })).task;

beforeAll(async () => {
  owner = await signup('Owner');
  A = await seedWorkspace(owner);
});

describe('time tracking', () => {
  it('logs time by hand, totals it, edits and removes it', async () => {
    const task = await make('Edit video');
    const res = await owner.post(`${A.w}/tasks/${task.id}/time`, { minutes: 90, spentOn: '2026-12-01', note: 'First cut' });
    expect(res.totalSeconds).toBe(5400);
    expect(res.entries[0]).toMatchObject({ seconds: 5400, spentOn: '2026-12-01', note: 'First cut', userId: owner.userId, running: false });
    await owner.post(`${A.w}/tasks/${task.id}/time`, { minutes: 30 });
    const row = (await owner.get(`${A.w}/lists/${A.list.id}/tasks`)).tasks.find((t: any) => t.id === task.id);
    expect(row.timeSeconds).toBe(7200);

    const edited = await owner.patch(`${A.w}/time/${res.entries[0].id}`, { minutes: 60 });
    expect(edited.totalSeconds).toBe(5400);
    const left = await owner.del(`${A.w}/time/${res.entries[0].id}`);
    expect(left.totalSeconds).toBe(1800);
    const history = (await owner.get(`${A.w}/tasks/${task.id}`)).activity.map((x: any) => x.action);
    expect(history).toEqual(expect.arrayContaining(['time_logged', 'time_removed']));

    expect((await owner.req('POST', `${A.w}/tasks/${task.id}/time`, { minutes: 0 })).statusCode).toBe(400);
    expect((await owner.req('POST', `${A.w}/tasks/${task.id}/time`, { minutes: 24 * 60 + 1 })).statusCode).toBe(400);
  });

  it('runs one timer per person and logs it when stopped', async () => {
    const first = await make('Write brief');
    const second = await make('Design moodboard');
    expect((await owner.get(`${A.w}/timer`)).timer).toBeNull();
    const { timer } = await owner.post(`${A.w}/tasks/${first.id}/timer`);
    expect(timer).toMatchObject({ taskId: first.id, running: true, task: { title: 'Write brief' } });
    // Pretend it started ten minutes ago.
    await pool.query(`update time_entries set started_at = now() - interval '10 minutes' where id = $1`, [timer.id]);
    expect((await owner.get(`${A.w}/tasks/${first.id}/time`)).totalSeconds).toBeGreaterThanOrEqual(600);

    // Starting another stops the first.
    const next = await owner.post(`${A.w}/tasks/${second.id}/timer`);
    expect(next.timer.taskId).toBe(second.id);
    const firstTime = await owner.get(`${A.w}/tasks/${first.id}/time`);
    expect(firstTime.entries[0].running).toBe(false);
    expect(firstTime.entries[0].seconds).toBeGreaterThanOrEqual(600);

    const { stopped } = await owner.del(`${A.w}/timer`);
    expect(stopped).toMatchObject({ taskId: second.id, running: false });
    expect((await owner.get(`${A.w}/timer`)).timer).toBeNull();
    expect((await owner.del(`${A.w}/timer`)).stopped).toBeNull();
  });

  it("lets members change only their own time, and keeps guests out", async () => {
    const task = await make('Shoot photos');
    const { entries } = await owner.post(`${A.w}/tasks/${task.id}/time`, { minutes: 15 });

    const member = await signup('Member');
    await join(owner, A.w, member, 'member');
    expect((await member.req('DELETE', `${A.w}/time/${entries[0].id}`)).statusCode).toBe(403);
    await member.post(`${A.w}/tasks/${task.id}/time`, { minutes: 5 });
    expect((await member.get(`${A.w}/tasks/${task.id}/time`)).totalSeconds).toBe(1200);

    const guest = await signup('Guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: true }]);
    expect((await guest.req('GET', `${A.w}/tasks/${task.id}/time`)).statusCode).toBe(403);
    expect((await guest.req('POST', `${A.w}/tasks/${task.id}/timer`)).statusCode).toBe(403);
    expect((await guest.get(`${A.w}/timer`)).timer).toBeNull();
    const row = (await guest.get(`${A.w}/lists/${A.list.id}/tasks`)).tasks.find((t: any) => t.id === task.id);
    expect(row.timeSeconds).toBe(0);
  });
});
