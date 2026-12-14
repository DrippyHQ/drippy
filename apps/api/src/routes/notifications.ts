import type { FastifyInstance } from 'fastify';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { access, parse } from '../server.ts';
import { comments, notifications, taskLists, tasks, users } from '../db/schema.ts';
import { notFound } from '../lib/errors.ts';
import { publish } from '../lib/realtime.ts';

const idParam = z.object({ id: z.uuid() });

export function notificationRoutes(app: FastifyInstance) {
  app.get('/w/:ws/notifications', async (req) => {
    const a = await access(req);
    const rows = await a.ws.raw
      .select({ notification: notifications, task: tasks, comment: comments, actor: users })
      .from(notifications)
      .innerJoin(tasks, and(eq(tasks.id, notifications.taskId), a.ws.inWs(tasks)))
      .innerJoin(comments, and(eq(comments.id, notifications.commentId), a.ws.inWs(comments)))
      .leftJoin(users, eq(users.id, notifications.actorId))
      .where(and(a.ws.inWs(notifications), eq(notifications.recipientId, a.userId)))
      .orderBy(desc(notifications.createdAt))
      .limit(100);
    const visible: (typeof rows[number] & { targetListId: string })[] = [];
    for (const row of rows) {
      try {
        if (a.canSeeList(row.task.listId)) visible.push({ ...row, targetListId: row.task.listId });
        else {
          const visibleLink = (await a.ws.select(taskLists, { where: eq(taskLists.taskId, row.task.id) })).find((link) => a.canSeeList(link.listId));
          if (visibleLink) visible.push({ ...row, targetListId: visibleLink.listId });
        }
      } catch { /* hidden items are omitted */ }
    }
    return { notifications: visible.map(({ notification, task, comment, actor, targetListId }) => ({ ...notification, task: { id: task.id, title: task.title, listId: targetListId }, comment: { body: comment.body }, actor: actor ? { id: actor.id, name: actor.name } : null })), unreadCount: visible.filter(({ notification }) => !notification.readAt).length };
  });

  app.patch('/w/:ws/notifications/:id/read', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const notification = await a.ws.one(notifications, and(eq(notifications.id, id), eq(notifications.recipientId, a.userId))!);
    if (!notification) throw notFound('Notification not found');
    const [updated] = await a.ws.update(notifications, eq(notifications.id, id), { readAt: notification.readAt ?? new Date() });
    await publish({ workspaceId: a.workspaceId, topic: 'notification', ids: [], actorId: a.userId });
    return { notification: updated };
  });

  app.post('/w/:ws/notifications/read-all', async (req) => {
    const a = await access(req);
    await a.ws.update(notifications, and(eq(notifications.recipientId, a.userId), isNull(notifications.readAt))!, { readAt: new Date() });
    await publish({ workspaceId: a.workspaceId, topic: 'notification', ids: [], actorId: a.userId });
    return { ok: true };
  });
}
