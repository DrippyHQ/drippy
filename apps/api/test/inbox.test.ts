import { describe, expect, it, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';
import { outbox } from '../src/lib/mailer.ts';
import { localHour, sendDueDigests } from '../src/data/digest.ts';

let owner: Client;
let member: Client;
let guest: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;
let memberName: string;

const mention = (c: Client, name: string) => `@[${name}](${c.userId})`;
const inbox = (c: Client) => c.get(`${A.w}/notifications`);

beforeAll(async () => {
  owner = await signup('Owner');
  member = await signup('Mia');
  guest = await signup('Client');
  A = await seedWorkspace(owner);
  await join(owner, A.w, member, 'member');
  // The guest sees only the "Spring launch" List.
  await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
  memberName = 'Mia';
});

describe('notifications', () => {
  it('tells someone they were assigned, by inbox and email', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Shoot reel', assigneeIds: [member.userId] });
    const { notifications, unread } = await inbox(member);
    expect(unread).toBe(1);
    expect(notifications[0]).toMatchObject({ kind: 'assigned', taskId: task.id, taskTitle: 'Shoot reel', listId: A.list.id });
    expect(outbox.some((m) => m.to === member.email && m.subject.includes('assigned you'))).toBe(true);
    // Not the person who did it.
    expect((await inbox(owner)).unread).toBe(0);
  });

  it('only notifies newly added assignees on edit', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Edit me', assigneeIds: [member.userId] });
    await owner.post(`${A.w}/notifications/read`, {});
    await member.post(`${A.w}/notifications/read`, {});
    await owner.patch(`${A.w}/tasks/${task.id}`, { title: 'Edited', assigneeIds: [member.userId] });
    expect((await inbox(member)).unread).toBe(0);
  });

  it('notifies mentions in comments, and the assignees and creator of the task', async () => {
    const { task } = await member.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Draft brief' });
    await member.post(`${A.w}/notifications/read`, {});
    await owner.post(`${A.w}/tasks/${task.id}/comments`, { body: `${mention(member, memberName)} can you check this?` });
    const { notifications } = await inbox(member);
    // One notification for one comment, even though Mia is both mentioned and the creator.
    expect(notifications.filter((n: any) => n.taskId === task.id)).toHaveLength(1);
    expect(notifications[0].kind).toBe('mentioned');
    expect(notifications[0].actorName).toBe('Owner');
  });

  it('notifies on status changes with the new status name', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Status', assigneeIds: [member.userId] });
    const meta = await owner.get(`${A.w}/lists/${A.list.id}/meta`);
    const done = meta.statuses.find((s: any) => s.category === 'done');
    await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: done.id });
    const { notifications } = await inbox(member);
    expect(notifications[0]).toMatchObject({ kind: 'status_changed', taskId: task.id, data: { statusName: done.name } });
  });

  it("never tells a guest about a task they can't see", async () => {
    await owner.post(`${A.w}/tasks`, { listId: A.otherList.id, title: 'Internal pricing', assigneeIds: [guest.userId] });
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.otherList.id, title: 'Internal notes' });
    await owner.post(`${A.w}/tasks/${task.id}/comments`, { body: `${mention(guest, 'Client')} hello` });
    expect((await inbox(guest)).notifications.some((n: any) => n.taskId === task.id)).toBe(false);
    // In a shared List they do hear about it.
    const { task: shared } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'For the client' });
    await owner.post(`${A.w}/tasks/${shared.id}/comments`, { body: `${mention(guest, 'Client')} please approve` });
    expect((await inbox(guest)).notifications[0]).toMatchObject({ kind: 'mentioned', taskId: shared.id });
  });

  it('ignores mentions of people outside the workspace', async () => {
    const stranger = await signup('Stranger');
    await owner.post(`${A.w}/tasks/${A.task.id}/comments`, { body: `${mention(stranger, 'Stranger')} hi` });
    const res = await stranger.req('GET', `${A.w}/notifications`);
    expect(res.statusCode).toBe(404);
  });

  it('marks some or all read, and respects the email setting', async () => {
    await member.patch('/api/me', { notifyByEmail: false });
    const before = outbox.length;
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Quiet one', assigneeIds: [member.userId] });
    expect(outbox.slice(before).some((m) => m.to === member.email)).toBe(false);
    const { notifications, unread } = await inbox(member);
    expect(unread).toBeGreaterThan(0);
    const after = await member.post(`${A.w}/notifications/read`, { ids: [notifications[0].id] });
    expect(after.unread).toBe(unread - 1);
    expect((await member.post(`${A.w}/notifications/read`, {})).unread).toBe(0);
    expect((await member.get(`${A.w}/notifications?unread=true`)).notifications).toHaveLength(0);
    await member.patch('/api/me', { notifyByEmail: true });
  });

  it('filters by kind for the Mentions and Assigned tabs', async () => {
    const { notifications: mentions } = await member.get(`${A.w}/notifications?kind=mentioned`);
    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions.every((n: any) => n.kind === 'mentioned')).toBe(true);
    const { notifications: assigned } = await member.get(`${A.w}/notifications?kind=assigned`);
    expect(assigned.length).toBeGreaterThan(0);
    expect(assigned.every((n: any) => n.kind === 'assigned')).toBe(true);
    expect((await member.req('GET', `${A.w}/notifications?kind=nope`)).statusCode).toBe(400);
  });
});

describe('following tasks', () => {
  it('creator, assignees and commenters follow; followers hear about comments and moves', async () => {
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Followed', assigneeIds: [member.userId] });
    let f = await owner.get(`${A.w}/tasks/${task.id}/followers`);
    expect(f.following).toBe(true);
    expect(f.followers.map((x: any) => x.userId).sort()).toEqual([owner.userId, member.userId].sort());

    // The guest can see this List, follows, and hears about the status change.
    expect((await guest.put(`${A.w}/tasks/${task.id}/follow`, { following: true })).following).toBe(true);
    await guest.post(`${A.w}/notifications/read`, {});
    const meta = await owner.get(`${A.w}/lists/${A.list.id}/meta`);
    await owner.patch(`${A.w}/tasks/${task.id}`, { statusId: meta.statuses[1].id });
    expect((await inbox(guest)).notifications[0]).toMatchObject({ kind: 'status_changed', taskId: task.id });

    // The member unfollows: no more comment notifications, even after being assigned again.
    await member.put(`${A.w}/tasks/${task.id}/follow`, { following: false });
    await member.post(`${A.w}/notifications/read`, {});
    await owner.patch(`${A.w}/tasks/${task.id}`, { assigneeIds: [] });
    await owner.patch(`${A.w}/tasks/${task.id}`, { assigneeIds: [member.userId] });
    await member.post(`${A.w}/notifications/read`, {});
    await owner.post(`${A.w}/tasks/${task.id}/comments`, { body: 'Any news?' });
    expect((await inbox(member)).unread).toBe(0);
    f = await member.get(`${A.w}/tasks/${task.id}/followers`);
    expect(f.following).toBe(false);
  });

  it('a guest cannot follow a task outside their shared Lists', async () => {
    expect((await guest.req('PUT', `${A.w}/tasks/${A.hiddenTask.id}/follow`, { following: true })).statusCode).toBe(404);
  });
});

describe('email choices and the daily digest', () => {
  it('emails only the kinds a person chose', async () => {
    const before = outbox.length;
    await member.patch('/api/me', { emailPrefs: { assigned: false } });
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'No email for this', assigneeIds: [member.userId] });
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Email for this', description: `cc ${mention(member, memberName)}` });
    const mine = outbox.slice(before).filter((m) => m.to === member.email);
    expect(mine.map((m) => m.subject).join()).not.toContain('No email for this');
    expect(mine.map((m) => m.subject).join()).toContain('Email for this');
    const me = await member.get('/api/me');
    expect(me.emailPrefs).toMatchObject({ assigned: false, mentioned: true, digest: false });
    await member.patch('/api/me', { emailPrefs: { assigned: true } });
  });

  it('rejects unknown keys and time zones', async () => {
    expect((await member.req('PATCH', '/api/me', { emailPrefs: { everything: true } })).statusCode).toBe(400);
    expect((await member.req('PATCH', '/api/me', { timeZone: 'Mars/Olympus' })).statusCode).toBe(400);
  });

  it('sends one digest at 8 AM local time instead of one email per event', async () => {
    await member.post(`${A.w}/notifications/read`, {});
    await member.patch('/api/me', { emailPrefs: { digest: true }, timeZone: 'Asia/Kolkata' });
    const before = outbox.length;
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Digest me', assigneeIds: [member.userId] });
    expect(outbox.slice(before).some((m) => m.to === member.email)).toBe(false);

    // 02:30 UTC is 08:00 in India; 03:30 UTC is 09:00.
    // The next 02:31 UTC from now, so the notification is under 24 hours old.
    const now = new Date();
    const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 2, 31));
    if (base <= now) base.setUTCDate(base.getUTCDate() + 1);
    const at = (h: number, m: number) => new Date(base.getTime() + ((h - 2) * 60 + (m - 31)) * 60_000);
    expect(localHour(at(2, 31), 'Asia/Kolkata')).toBe(8);
    await sendDueDigests(at(3, 31));
    expect(outbox.slice(before).some((m) => m.to === member.email)).toBe(false);
    await sendDueDigests(at(2, 31));
    const digests = outbox.slice(before).filter((m) => m.to === member.email);
    expect(digests).toHaveLength(1);
    expect(digests[0]!.subject).toContain('digest');
    expect(digests[0]!.text).toContain('Digest me');
    // Not twice the same morning.
    await sendDueDigests(at(2, 45));
    expect(outbox.slice(before).filter((m) => m.to === member.email)).toHaveLength(1);
    await member.patch('/api/me', { emailPrefs: { digest: false } });
  });
});

describe('search', () => {
  it('finds tasks by title and description, and Lists by name', async () => {
    await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Plan billboard', description: 'Mumbai airport, 50% budget' });
    const r = await owner.get(`${A.w}/search?q=billboard`);
    expect(r.tasks.map((t: any) => t.title)).toContain('Plan billboard');
    expect(r.tasks[0]).toMatchObject({ listName: 'Spring launch' });
    expect((await owner.get(`${A.w}/search?q=${encodeURIComponent('airport 50%')}`)).tasks).toHaveLength(1);
    expect((await owner.get(`${A.w}/search?q=spring`)).lists.map((l: any) => l.name)).toEqual(['Spring launch']);
  });

  it("only shows a guest what's shared with them", async () => {
    const r = await guest.get(`${A.w}/search?q=internal`);
    expect(r.tasks).toHaveLength(0);
    expect(r.lists).toHaveLength(0);
    expect((await guest.get(`${A.w}/search?q=launch`)).tasks.map((t: any) => t.title)).toContain('Write launch post');
  });

  it('needs a query', async () => {
    expect((await owner.req('GET', `${A.w}/search?q=`)).statusCode).toBe(400);
  });
});
