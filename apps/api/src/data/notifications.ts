import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DEFAULT_EMAIL_PREFS, MENTION_PATTERN, type EmailPrefs } from '@drippy/shared';
import { db } from '../db/client.ts';
import { members, notifications, tasks, users, workspaces, type NotificationKind } from '../db/schema.ts';
import type { Access } from './access.ts';
import { loadAccess } from './access.ts';
import { publish } from '../lib/realtime.ts';
import { sendMailInBackground } from '../lib/mailer.ts';
import { notificationMail } from '../lib/emails.ts';
import { config } from '../config.ts';

type TaskRow = typeof tasks.$inferSelect;

/** The user ids mentioned in a text, written as @[Name](user-id). */
export function mentionedUserIds(text: string): string[] {
  const ids = new Set<string>();
  for (const m of text.matchAll(new RegExp(MENTION_PATTERN, 'g'))) ids.add(m[2]!.toLowerCase());
  return [...ids];
}

/** A person's email choices with the defaults filled in. */
export const emailPrefsOf = (u: { emailPrefs: Partial<EmailPrefs> }): EmailPrefs => ({ ...DEFAULT_EMAIL_PREFS, ...u.emailPrefs });

/**
 * Puts a notification in each recipient's inbox. Skips the person who made
 * the change, anyone who is not in the workspace, and guests who cannot see
 * the task. A person gets one notification per change: the first kind wins,
 * so callers pass the most specific (mentioned) first.
 */
export async function notify(
  a: Access,
  task: TaskRow,
  batches: { kind: NotificationKind; userIds: string[]; data?: Record<string, unknown> }[],
) {
  const seen = new Set([a.userId]);
  const plan: { userId: string; kind: NotificationKind; data: Record<string, unknown> }[] = [];
  for (const b of batches)
    for (const userId of b.userIds) {
      if (seen.has(userId)) continue;
      seen.add(userId);
      plan.push({ userId, kind: b.kind, data: b.data ?? {} });
    }
  if (!plan.length) return;

  const inWs = await a.ws.select(members, { where: inArray(members.userId, plan.map((p) => p.userId)) });
  const memberIds = new Set(inWs.map((m) => m.userId));
  const allowed: typeof plan = [];
  for (const p of plan) {
    if (!memberIds.has(p.userId)) continue;
    // Guests only hear about tasks in Lists shared with them.
    const theirs = await loadAccess(p.userId, a.workspaceId).catch(() => null);
    if (!theirs) continue;
    if (theirs.isGuest && !theirs.canSeeList(task.listId)) continue;
    allowed.push(p);
  }
  if (!allowed.length) return;

  await a.ws.insertMany(
    notifications,
    allowed.map((p) => ({ userId: p.userId, actorId: a.userId, taskId: task.id, kind: p.kind, data: p.data })),
  );
  await publish({ workspaceId: a.workspaceId, topic: 'notifications', userIds: allowed.map((p) => p.userId) });

  const people = await db
    .select({ id: users.id, email: users.email, notifyByEmail: users.notifyByEmail, emailPrefs: users.emailPrefs })
    .from(users)
    .where(inArray(users.id, allowed.map((p) => p.userId)));
  // Email now only for the kinds each person chose, and not for people who take the daily digest.
  const toEmail = allowed.filter((p) => {
    const person = people.find((u) => u.id === p.userId);
    if (!person?.notifyByEmail) return false;
    const prefs = emailPrefsOf(person);
    return prefs[p.kind] && !prefs.digest;
  });
  if (!toEmail.length) return;
  const [actor] = await db.select({ name: users.name }).from(users).where(eq(users.id, a.userId));
  const [ws] = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, a.workspaceId));
  const link = `${config.appUrl}/w/${a.workspaceId}/l/${task.listId}?task=${task.id}`;
  for (const p of toEmail) {
    const person = people.find((u) => u.id === p.userId)!;
    sendMailInBackground(notificationMail(person.email, actor?.name ?? 'Someone', p.kind, task.title, ws?.name ?? 'Drippy', link));
  }
}

/** The newest notifications for the caller, with the task's title and List. */
export async function inbox(a: Access, opts: { unreadOnly: boolean; kind?: NotificationKind; before?: Date; limit: number }) {
  const rows = await a.ws.raw
    .select({
      id: notifications.id,
      kind: notifications.kind,
      data: notifications.data,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
      taskId: notifications.taskId,
      taskTitle: tasks.title,
      listId: tasks.listId,
      actorId: notifications.actorId,
      actorName: users.name,
    })
    .from(notifications)
    .innerJoin(tasks, and(eq(tasks.id, notifications.taskId), a.ws.inWs(tasks)))
    .leftJoin(users, eq(users.id, notifications.actorId))
    .where(
      a.ws.inWs(
        notifications,
        and(
          eq(notifications.userId, a.userId),
          opts.unreadOnly ? isNull(notifications.readAt) : undefined,
          opts.kind ? eq(notifications.kind, opts.kind) : undefined,
          opts.before ? lt(notifications.createdAt, opts.before) : undefined,
        ),
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(opts.limit);
  // A guest whose share was taken away no longer sees the task, so not its notification either.
  return rows.filter((r) => !a.isGuest || a.canSeeList(r.listId));
}

export async function unreadCount(a: Access) {
  const [row] = await a.ws.raw
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .innerJoin(tasks, and(eq(tasks.id, notifications.taskId), a.ws.inWs(tasks)))
    .where(a.ws.inWs(notifications, and(eq(notifications.userId, a.userId), isNull(notifications.readAt),
      a.visibleListIds ? inArray(tasks.listId, [...a.visibleListIds]) : undefined)));
  return row?.n ?? 0;
}

/** Marks some (or, without ids, all) of the caller's notifications read. */
export async function markRead(a: Access, ids?: string[]) {
  await a.ws.update(
    notifications,
    and(eq(notifications.userId, a.userId), isNull(notifications.readAt), ids ? inArray(notifications.id, ids) : undefined)!,
    { readAt: new Date() },
  );
}
