import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../db/client.ts';
import { NOTIFICATION_KINDS, notifications, tasks, users, workspaces } from '../db/schema.ts';
import { loadAccess } from './access.ts';
import { emailPrefsOf } from './notifications.ts';
import { digestMail, type DigestItem } from '../lib/emails.ts';
import { sendMailInBackground } from '../lib/mailer.ts';
import { config } from '../config.ts';

/** The digest goes out at this hour in each person's own time zone. */
export const DIGEST_HOUR = 8;
const HOUR = 3600_000;

/** The hour (0 to 23) at `now` in a time zone. */
export function localHour(now: Date, timeZone: string): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now));
}

/**
 * Sends the daily digest to everyone who chose it and for whom it is now 8 AM. The worker
 * calls this every half hour (some time zones are offset by 30 minutes); `digest_sent_at`
 * stops a second email the same day. Only unread notifications since the last digest go in,
 * and a guest only hears about Lists still shared with them. Returns how many were sent.
 */
export async function sendDueDigests(now = new Date()): Promise<number> {
  const people = await db
    .select()
    .from(users)
    .where(and(eq(users.notifyByEmail, true), sql`${users.emailPrefs}->>'digest' = 'true'`));
  const actor = alias(users, 'actor');
  let sent = 0;
  for (const u of people) {
    if (localHour(now, u.timeZone) !== DIGEST_HOUR) continue;
    if (u.digestSentAt && now.getTime() - u.digestSentAt.getTime() < 20 * HOUR) continue;
    const since = u.digestSentAt ?? new Date(now.getTime() - 24 * HOUR);
    await db.update(users).set({ digestSentAt: now }).where(eq(users.id, u.id));
    const prefs = emailPrefsOf(u);
    const kinds = NOTIFICATION_KINDS.filter((k) => prefs[k]);
    if (!kinds.length) continue;

    const rows = await db
      .select({
        kind: notifications.kind,
        taskId: tasks.id,
        taskTitle: tasks.title,
        listId: tasks.listId,
        workspaceId: notifications.workspaceId,
        workspaceName: workspaces.name,
        actorName: actor.name,
      })
      .from(notifications)
      .innerJoin(tasks, and(isNull(tasks.trashRoot), eq(tasks.workspaceId, notifications.workspaceId), eq(tasks.id, notifications.taskId)))
      .innerJoin(workspaces, eq(workspaces.id, notifications.workspaceId))
      .leftJoin(actor, eq(actor.id, notifications.actorId))
      .where(
        and(
          eq(notifications.userId, u.id),
          isNull(notifications.readAt),
          gt(notifications.createdAt, since),
          inArray(notifications.kind, kinds),
        ),
      )
      .orderBy(asc(notifications.createdAt))
      .limit(200);

    const groups = new Map<string, { workspaceName: string; items: DigestItem[] }>();
    const accessByWs = new Map<string, Awaited<ReturnType<typeof loadAccess>> | null>();
    for (const r of rows) {
      if (!accessByWs.has(r.workspaceId)) accessByWs.set(r.workspaceId, await loadAccess(u.id, r.workspaceId).catch(() => null));
      const a = accessByWs.get(r.workspaceId);
      if (!a || (a.isGuest && !a.canSeeList(r.listId))) continue;
      const g = groups.get(r.workspaceId) ?? { workspaceName: r.workspaceName, items: [] };
      g.items.push({
        actor: r.actorName ?? 'Someone',
        kind: r.kind,
        taskTitle: r.taskTitle,
        link: `${config.appUrl}/w/${r.workspaceId}/l/${r.listId}?task=${r.taskId}`,
      });
      groups.set(r.workspaceId, g);
    }
    if (!groups.size) continue;
    sendMailInBackground(digestMail(u.email, u.name, [...groups.values()]));
    sent++;
  }
  return sent;
}
