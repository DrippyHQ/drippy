import type { FastifyInstance } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { createCommentSchema, updateCommentSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { comments, members, notifications, users } from '../db/schema.ts';
import { forbidden, notFound } from '../lib/errors.ts';
import { record } from '../data/activity.ts';
import { publish } from '../lib/realtime.ts';
import { loadTask } from './tasks.ts';

const idParam = z.object({ id: z.uuid() });

export function commentRoutes(app: FastifyInstance) {
  app.post('/w/:ws/tasks/:id/comments', async (req) => {
    const a = await access(req);
    a.require('comments.create');
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    const { body, mentionIds } = parse(createCommentSchema, req.body);
    const uniqueMentionIds = [...new Set(mentionIds)].filter((id) => id !== a.userId);
    if (uniqueMentionIds.length) {
      const mentioned = await a.ws.raw
        .select({ userId: members.userId, name: users.name })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(a.ws.inWs(members), inArray(members.userId, uniqueMentionIds)));
      if (mentioned.length !== uniqueMentionIds.length) throw forbidden('Mentions must be workspace members');
      if (mentioned.some((m) => !body.toLocaleLowerCase().includes(`@${m.name}`.toLocaleLowerCase())))
        throw forbidden('Each mentioned member must appear in the comment');
    }
    const comment = await a.ws.insert(comments, { taskId: task.id, authorId: a.userId, body });
    await a.ws.insertMany(notifications, uniqueMentionIds.map((recipientId) => ({ recipientId, actorId: a.userId, taskId: task.id, commentId: comment.id, readAt: null })));
    await record(a, { objectType: 'task', objectId: task.id, action: 'commented', change: { commentId: comment.id } }, 'comment');
    if (uniqueMentionIds.length)
      await publish({ workspaceId: a.workspaceId, topic: 'notification', ids: [], actorId: a.userId });
    return { comment };
  });

  /** Only the author can edit a comment. */
  app.patch('/w/:ws/comments/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const { body } = parse(updateCommentSchema, req.body);
    const existing = await a.ws.one(comments, eq(comments.id, id));
    if (!existing) throw notFound();
    await loadTask(a, existing.taskId);
    if (existing.authorId !== a.userId) throw forbidden('Only the author can edit a comment');
    const [comment] = await a.ws.update(comments, and(eq(comments.id, id))!, { body, editedAt: new Date() });
    await record(a, { objectType: 'task', objectId: existing.taskId, action: 'comment_edited', change: { commentId: id } }, 'comment');
    return { comment };
  });

  /** The author, or anyone who manages members, can delete a comment. */
  app.delete('/w/:ws/comments/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const existing = await a.ws.one(comments, eq(comments.id, id));
    if (!existing) throw notFound();
    await loadTask(a, existing.taskId);
    if (existing.authorId !== a.userId && !a.can('members.manage')) throw forbidden();
    await a.ws.delete(comments, eq(comments.id, id));
    await record(a, { objectType: 'task', objectId: existing.taskId, action: 'comment_deleted', change: { commentId: id } }, 'comment');
    return { ok: true };
  });
}
