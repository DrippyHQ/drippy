import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createCommentSchema, updateCommentSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { comments, taskLists } from '../db/schema.ts';
import type { Access } from '../data/access.ts';
import { forbidden, notFound } from '../lib/errors.ts';
import { record } from '../data/activity.ts';
import { loadTask } from './tasks.ts';
import { mentionedUserIds, notify } from '../data/notifications.ts';
import { addFollowers, followerIds } from '../data/followers.ts';

const idParam = z.object({ id: z.uuid() });

/** Guests comment only through a share that allows it (on the task's home List or a List it is linked into). */
async function requireCommentAccess(a: Access, task: { id: string; listId: string }) {
  if (!a.isGuest || a.canCommentOnList(task.listId)) return;
  const links = await a.ws.select(taskLists, { where: eq(taskLists.taskId, task.id) });
  if (!links.some((l) => a.canSeeList(l.listId) && a.canCommentOnList(l.listId))) throw forbidden('This is shared with you to view only');
}

export function commentRoutes(app: FastifyInstance) {
  app.post('/w/:ws/tasks/:id/comments', async (req) => {
    const a = await access(req);
    a.require('comments.create');
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    await requireCommentAccess(a, task);
    const { body } = parse(createCommentSchema, req.body);
    const comment = await a.ws.insert(comments, { taskId: task.id, authorId: a.userId, body });
    await record(a, { objectType: 'task', objectId: task.id, action: 'commented', change: { commentId: comment.id } }, 'comment');
    // Mentioned people first; then the task's followers hear about the comment. Commenting follows the task.
    const mentioned = mentionedUserIds(body);
    const followers = await followerIds(a.ws, task.id);
    await addFollowers(a.ws, task.id, [a.userId, ...mentioned]);
    await notify(a, task, [
      { kind: 'mentioned', userIds: mentioned, data: { commentId: comment.id } },
      { kind: 'commented', userIds: followers, data: { commentId: comment.id } },
    ]);
    return { comment };
  });

  /** Only the author can edit a comment. */
  app.patch('/w/:ws/comments/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const { body } = parse(updateCommentSchema, req.body);
    const existing = await a.ws.one(comments, eq(comments.id, id));
    if (!existing) throw notFound();
    await requireCommentAccess(a, await loadTask(a, existing.taskId));
    if (existing.authorId !== a.userId) throw forbidden('Only the author can edit a comment');
    const [comment] = await a.ws.update(comments, and(eq(comments.id, id))!, { body, editedAt: new Date() });
    const task = await loadTask(a, existing.taskId);
    const added = mentionedUserIds(body).filter((u) => !mentionedUserIds(existing.body).includes(u));
    await notify(a, task, [{ kind: 'mentioned', userIds: added, data: { commentId: id } }]);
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
