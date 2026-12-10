import type { FastifyInstance } from 'fastify';
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { markNotificationsReadSchema, notificationQuerySchema, searchQuerySchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { inbox, markRead, unreadCount } from '../data/notifications.ts';
import { lists, spaces, statuses, tasks } from '../db/schema.ts';

/** Escapes LIKE wildcards so a search for "50%" finds "50%". */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function inboxRoutes(app: FastifyInstance) {
  // ------------------------------------------------------------ notifications

  app.get('/w/:ws/notifications', async (req) => {
    const a = await access(req);
    const q = parse(notificationQuerySchema, req.query);
    const items = await inbox(a, {
      unreadOnly: q.unread === 'true',
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.before ? { before: new Date(q.before) } : {}),
      limit: q.limit,
    });
    return { notifications: items, unread: await unreadCount(a) };
  });

  /** Marks the given notifications read, or all of them when `ids` is left out. */
  app.post('/w/:ws/notifications/read', async (req) => {
    const a = await access(req);
    const { ids } = parse(markNotificationsReadSchema, req.body ?? {});
    await markRead(a, ids);
    return { unread: await unreadCount(a) };
  });

  // ------------------------------------------------------------ search

  /**
   * Tasks (title or description) and Lists whose names contain the words,
   * among what the caller can see. Up to 30 tasks and 10 Lists.
   */
  app.get('/w/:ws/search', async (req) => {
    const a = await access(req);
    const { q } = parse(searchQuerySchema, req.query);
    const words = q.split(/\s+/).filter(Boolean).slice(0, 8);
    const visible = a.visibleListIds ? [...a.visibleListIds] : null;
    if (visible && !visible.length) return { tasks: [], lists: [] };

    const taskMatch = and(...words.map((w) => or(ilike(tasks.title, `%${likeEscape(w)}%`), ilike(tasks.description, `%${likeEscape(w)}%`))));
    const foundTasks = await a.ws.raw
      .select({
        id: tasks.id,
        title: tasks.title,
        listId: tasks.listId,
        listName: lists.name,
        parentTaskId: tasks.parentTaskId,
        statusName: statuses.name,
        statusColor: statuses.color,
      })
      .from(tasks)
      .innerJoin(lists, and(eq(lists.id, tasks.listId), a.ws.inWs(lists)))
      .innerJoin(statuses, and(eq(statuses.id, tasks.statusId), a.ws.inWs(statuses)))
      .where(a.ws.inWs(tasks, and(taskMatch, eq(lists.archived, false), visible ? inArray(tasks.listId, visible) : undefined)))
      .orderBy(sql`case when ${tasks.title} ilike ${'%' + likeEscape(q) + '%'} then 0 else 1 end`, sql`${tasks.updatedAt} desc`)
      .limit(30);

    const listMatch = and(...words.map((w) => ilike(lists.name, `%${likeEscape(w)}%`)));
    const foundLists = await a.ws.raw
      .select({ id: lists.id, name: lists.name, spaceId: lists.spaceId, spaceName: spaces.name })
      .from(lists)
      .innerJoin(spaces, and(eq(spaces.id, lists.spaceId), a.ws.inWs(spaces)))
      .where(a.ws.inWs(lists, and(listMatch, eq(lists.archived, false), visible ? inArray(lists.id, visible) : undefined)))
      .orderBy(asc(lists.name))
      .limit(10);

    // Title matches come first.
    return { tasks: foundTasks, lists: foundLists };
  });
}
