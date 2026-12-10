import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { access, parse } from '../server.ts';
import { taskDependencies } from '../db/schema.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { record } from '../data/activity.ts';
import { dependenciesOf, reaches } from '../data/dependencies.ts';
import { loadTask, requireTaskWrite } from './tasks.ts';

const idParam = z.object({ id: z.uuid() });
const removeParams = z.object({ id: z.uuid(), dependsOnId: z.uuid() });
const addSchema = z.object({ dependsOnId: z.uuid() });

export function dependencyRoutes(app: FastifyInstance) {
  /** Marks the task as waiting on another task. Both must be visible; the task must be editable. */
  app.post('/w/:ws/tasks/:id/dependencies', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const { dependsOnId } = parse(addSchema, req.body);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.edit');
    const blocker = await loadTask(a, dependsOnId).catch(() => {
      throw notFound('Task not found');
    });
    if (blocker.id === task.id) throw badRequest('A task cannot wait on itself');
    if (await reaches(a.ws, blocker.id, task.id)) throw badRequest(`"${blocker.title}" already waits on this task, so this would make a loop`);
    const existing = await a.ws.one(taskDependencies, and(eq(taskDependencies.taskId, task.id), eq(taskDependencies.dependsOnId, blocker.id))!);
    if (!existing) {
      await a.ws.insert(taskDependencies, { taskId: task.id, dependsOnId: blocker.id, createdBy: a.userId });
      await record(a, { objectType: 'task', objectId: task.id, action: 'dependency_added', change: { dependsOnId: blocker.id } }, 'task');
    }
    return dependenciesOf(a, task.id);
  });

  app.delete('/w/:ws/tasks/:id/dependencies/:dependsOnId', async (req) => {
    const a = await access(req);
    const { id, dependsOnId } = parse(removeParams, req.params);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.edit');
    const removed = await a.ws.delete(taskDependencies, and(eq(taskDependencies.taskId, task.id), eq(taskDependencies.dependsOnId, dependsOnId))!);
    if (removed.length)
      await record(a, { objectType: 'task', objectId: task.id, action: 'dependency_removed', change: { dependsOnId } }, 'task');
    return dependenciesOf(a, task.id);
  });
}
