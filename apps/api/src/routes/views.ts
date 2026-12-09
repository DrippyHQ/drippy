import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createViewSchema, updateViewSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { views } from '../db/schema.ts';
import { atEnd } from '../lib/position.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { record } from '../data/activity.ts';

const idParam = z.object({ id: z.uuid() });

export function viewRoutes(app: FastifyInstance) {
  app.get('/w/:ws/lists/:id/views', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    await a.loadList(id, 'read');
    return { views: await a.ws.select(views, { where: eq(views.listId, id), orderBy: [views.position] }) };
  });

  app.post('/w/:ws/views', async (req) => {
    const a = await access(req);
    a.require('views.manage');
    const body = parse(createViewSchema, req.body);
    await a.loadList(body.listId, 'read');
    const [last] = await a.ws.select(views, { where: eq(views.listId, body.listId), orderBy: [desc(views.position)], limit: 1 });
    const view = await a.ws.insert(views, { ...body, position: atEnd(last?.position), createdBy: a.userId });
    await record(a, { objectType: 'view', objectId: view.id, action: 'created' }, 'views');
    return { view };
  });

  app.patch('/w/:ws/views/:id', async (req) => {
    const a = await access(req);
    a.require('views.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateViewSchema, req.body);
    const existing = await a.ws.one(views, eq(views.id, id));
    if (!existing) throw notFound();
    a.requireList(existing.listId, 'read');
    const [view] = await a.ws.update(views, eq(views.id, id), body);
    await record(a, { objectType: 'view', objectId: id, action: 'updated' }, 'views');
    return { view };
  });

  app.delete('/w/:ws/views/:id', async (req) => {
    const a = await access(req);
    a.require('views.manage');
    const { id } = parse(idParam, req.params);
    const existing = await a.ws.one(views, eq(views.id, id));
    if (!existing) throw notFound();
    a.requireList(existing.listId, 'read');
    const all = await a.ws.select(views, { where: eq(views.listId, existing.listId) });
    if (all.length <= 1) throw badRequest('A List needs at least one view');
    await a.ws.delete(views, eq(views.id, id));
    await record(a, { objectType: 'view', objectId: id, action: 'deleted' }, 'views');
    return { ok: true };
  });
}
