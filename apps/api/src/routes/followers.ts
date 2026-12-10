import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { followTaskSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { followersOf, setFollowing } from '../data/followers.ts';
import { loadTask } from './tasks.ts';

const idParam = z.object({ id: z.uuid() });

export function followerRoutes(app: FastifyInstance) {
  /** Who follows the task, and whether the caller does. Anyone who can see the task. */
  app.get('/w/:ws/tasks/:id/followers', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    const followers = await followersOf(a.ws, task.id);
    return { followers, following: followers.some((f) => f.userId === a.userId) };
  });

  /** Follow or unfollow. Seeing the task is enough, so client guests can follow too. */
  app.put('/w/:ws/tasks/:id/follow', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const { following } = parse(followTaskSchema, req.body);
    const task = await loadTask(a, id);
    await setFollowing(a.ws, task.id, a.userId, following);
    const followers = await followersOf(a.ws, task.id);
    return { followers, following };
  });
}
