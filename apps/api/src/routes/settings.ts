import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { createFieldSchema, DRIP_SETTINGS, tagInputSchema, updateTagSchema, overviewQuerySchema, putDripsSchema, putStatusesSchema, putTaskIdsSchema, scopeSchema, updateFieldSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { drips, fieldDefs, spaces, statuses, tags } from '../db/schema.ts';
import { removeTagFromTasks, spaceTags } from '../data/tags.ts';
import { atEnd, between } from '../lib/position.ts';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { listMeta, listsInScope, remapTaskStatuses, requireScope, spaceDrips, spaceDripSettings } from '../data/meta.ts';
import { spaceOverview } from '../data/overview.ts';
import { record } from '../data/activity.ts';
import { assignMissingKeys, renameKeys } from '../data/taskkeys.ts';

const idParam = z.object({ id: z.uuid() });

export function settingsRoutes(app: FastifyInstance) {
  /** Statuses, fields and Drips that apply to one List. */
  app.get('/w/:ws/lists/:id/meta', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    a.requireList(id, 'read');
    return listMeta(a.ws, id);
  });

  // ------------------------------------------------------------ statuses

  /** The statuses defined directly on a Space or List (not inherited). */
  app.get('/w/:ws/statuses', async (req) => {
    const a = await access(req);
    const scope = parse(scopeSchema, req.query);
    if (scope.scopeType === 'list') a.requireList(scope.scopeId, 'read');
    else if (a.isGuest) throw notFound();
    await requireScope(a.ws, scope.scopeType, scope.scopeId);
    const rows = await a.ws.select(statuses, {
      where: and(eq(statuses.scopeType, scope.scopeType), eq(statuses.scopeId, scope.scopeId), eq(statuses.archived, false)),
      orderBy: [statuses.position],
    });
    return { statuses: rows };
  });

  /** Replaces the ordered status set of a Space or List. */
  app.put('/w/:ws/statuses', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const body = parse(putStatusesSchema, req.body);
    await requireScope(a.ws, body.scopeType, body.scopeId);
    if (new Set(body.statuses.map((s) => s.name.toLowerCase())).size !== body.statuses.length)
      throw badRequest('Status names must be unique');

    const result = await a.ws.tx(async (ws) => {
      const scopeWhere = and(eq(statuses.scopeType, body.scopeType), eq(statuses.scopeId, body.scopeId), eq(statuses.archived, false))!;
      const existing = await ws.select(statuses, { where: scopeWhere });
      const existingIds = new Set(existing.map((s) => s.id));
      let pos: string | null = null;
      const keep = new Set<string>();
      for (const s of body.statuses) {
        pos = between(pos, null);
        const values = { name: s.name, color: s.color, category: s.category, position: pos };
        if (s.id && existingIds.has(s.id)) {
          await ws.update(statuses, eq(statuses.id, s.id), values);
          keep.add(s.id);
        } else {
          await ws.insert(statuses, { ...values, scopeType: body.scopeType, scopeId: body.scopeId });
        }
      }
      const removed = existing.filter((s) => !keep.has(s.id)).map((s) => s.id);
      if (removed.length) await ws.update(statuses, inArray(statuses.id, removed), { archived: true });
      await remapTaskStatuses(ws, await listsInScope(ws, body.scopeType, body.scopeId));
      return ws.select(statuses, { where: scopeWhere, orderBy: [statuses.position] });
    });
    await record(a, { objectType: body.scopeType, objectId: body.scopeId, action: 'statuses_changed' }, 'settings');
    return { statuses: result };
  });

  /** Drops a List's own statuses so it uses its Space's again. */
  app.delete('/w/:ws/lists/:id/statuses', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const { id } = parse(idParam, req.params);
    await requireScope(a.ws, 'list', id);
    await a.ws.tx(async (ws) => {
      await ws.update(statuses, and(eq(statuses.scopeType, 'list'), eq(statuses.scopeId, id))!, { archived: true });
      await remapTaskStatuses(ws, [id]);
    });
    await record(a, { objectType: 'list', objectId: id, action: 'statuses_reset' }, 'settings');
    return { ok: true };
  });

  // ------------------------------------------------------------ custom fields

  app.get('/w/:ws/fields', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw notFound();
    const scope = parse(scopeSchema, req.query);
    await requireScope(a.ws, scope.scopeType, scope.scopeId);
    const rows = await a.ws.select(fieldDefs, {
      where: and(eq(fieldDefs.scopeType, scope.scopeType), eq(fieldDefs.scopeId, scope.scopeId)),
      orderBy: [fieldDefs.position],
    });
    return { fields: rows };
  });

  app.post('/w/:ws/fields', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const body = parse(createFieldSchema, req.body);
    await requireScope(a.ws, body.scopeType, body.scopeId);
    const [last] = await a.ws.select(fieldDefs, {
      where: and(eq(fieldDefs.scopeType, body.scopeType), eq(fieldDefs.scopeId, body.scopeId)),
      orderBy: [desc(fieldDefs.position)],
      limit: 1,
    });
    const field = await a.ws.insert(fieldDefs, { ...body, position: atEnd(last?.position) });
    await record(a, { objectType: 'field', objectId: field.id, action: 'created', change: { name: field.name, type: field.type } }, 'settings');
    return { field };
  });

  app.patch('/w/:ws/fields/:id', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateFieldSchema, req.body);
    const [field] = await a.ws.update(fieldDefs, eq(fieldDefs.id, id), body);
    if (!field) throw notFound();
    await record(a, { objectType: 'field', objectId: id, action: 'updated', change: body }, 'settings');
    return { field };
  });

  app.delete('/w/:ws/fields/:id', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const { id } = parse(idParam, req.params);
    const [field] = await a.ws.delete(fieldDefs, eq(fieldDefs.id, id));
    if (!field) throw notFound();
    // Values stay on tasks (harmless, and recoverable) but are no longer shown.
    await record(a, { objectType: 'field', objectId: id, action: 'deleted', change: { name: field.name } }, 'settings');
    return { ok: true };
  });

  // ------------------------------------------------------------ tags

  app.get('/w/:ws/spaces/:id/tags', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw notFound();
    const { id } = parse(idParam, req.params);
    await requireScope(a.ws, 'space', id);
    return { tags: await spaceTags(a.ws, id) };
  });

  /** Anyone who edits tasks can add a tag while tagging; renaming and deleting is a setting. */
  app.post('/w/:ws/spaces/:id/tags', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw forbidden();
    a.require('tasks.edit');
    const { id } = parse(idParam, req.params);
    await requireScope(a.ws, 'space', id);
    const body = parse(tagInputSchema, req.body);
    const existing = await spaceTags(a.ws, id);
    if (existing.some((t) => t.name.toLowerCase() === body.name.toLowerCase())) throw conflict(`This Space already has a tag "${body.name}"`);
    const tag = await a.ws.insert(tags, { spaceId: id, ...body, position: atEnd(existing.at(-1)?.position) });
    await record(a, { objectType: 'space', objectId: id, action: 'tag_created', change: { name: tag.name } }, 'settings');
    return { tag };
  });

  app.patch('/w/:ws/tags/:id', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateTagSchema, req.body);
    const tag = await a.ws.one(tags, eq(tags.id, id));
    if (!tag) throw notFound();
    if (body.name && body.name.toLowerCase() !== tag.name.toLowerCase()) {
      const clash = (await spaceTags(a.ws, tag.spaceId)).some((t) => t.id !== id && t.name.toLowerCase() === body.name!.toLowerCase());
      if (clash) throw conflict(`This Space already has a tag "${body.name}"`);
    }
    const [updated] = await a.ws.update(tags, eq(tags.id, id), body);
    await record(a, { objectType: 'space', objectId: tag.spaceId, action: 'tag_updated', change: { tagId: id, ...body } }, 'settings');
    return { tag: updated };
  });

  app.delete('/w/:ws/tags/:id', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const { id } = parse(idParam, req.params);
    const tag = await a.ws.tx(async (ws) => {
      const [row] = await ws.delete(tags, eq(tags.id, id));
      if (row) await removeTagFromTasks(ws, id);
      return row;
    });
    if (!tag) throw notFound();
    await record(a, { objectType: 'space', objectId: tag.spaceId, action: 'tag_deleted', change: { name: tag.name } }, 'settings');
    return { ok: true };
  });

  // ------------------------------------------------------------ drips

  app.get('/w/:ws/spaces/:id/drips', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw notFound();
    const { id } = parse(idParam, req.params);
    await requireScope(a.ws, 'space', id);
    return { drips: await spaceDrips(a.ws, id), settings: await spaceDripSettings(a.ws, id) };
  });

  /** Counts for the Space overview page. Members only; guests see Lists, not Spaces. */
  app.get('/w/:ws/spaces/:id/overview', async (req) => {
    const a = await access(req);
    if (a.isGuest) throw notFound();
    const { id } = parse(idParam, req.params);
    await requireScope(a.ws, 'space', id);
    const { today } = parse(overviewQuerySchema, req.query);
    return spaceOverview(a.ws, id, today ?? new Date().toISOString().slice(0, 10));
  });

  app.put('/w/:ws/spaces/:id/drips', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const { id } = parse(idParam, req.params);
    await requireScope(a.ws, 'space', id);
    const body = parse(putDripsSchema, req.body);
    const space = await a.ws.one(spaces, eq(spaces.id, id));
    if (body.drips.some((d) => d.key === 'task_ids' && d.enabled) && !space?.taskPrefix)
      throw badRequest('Set a task ID prefix for this Space first');
    await a.ws.tx(async (ws) => {
      for (const d of body.drips) {
        const existing = await ws.one(drips, and(eq(drips.spaceId, id), eq(drips.key, d.key))!);
        const config = d.config ?? existing?.config ?? {};
        if (d.key === 'dependencies') {
          const parsed = DRIP_SETTINGS.dependencies.safeParse(config);
          if (!parsed.success) throw badRequest('Invalid dependency settings');
        }
        await ws.delete(drips, and(eq(drips.spaceId, id), eq(drips.key, d.key))!);
        await ws.insert(drips, { spaceId: id, key: d.key, enabled: d.enabled, config });
      }
      if (body.drips.some((d) => d.key === 'task_ids' && d.enabled)) await assignMissingKeys(ws, id);
    });
    await record(a, { objectType: 'space', objectId: id, action: 'drips_changed', change: { drips: body.drips } }, 'settings');
    return { drips: await spaceDrips(a.ws, id), settings: await spaceDripSettings(a.ws, id) };
  });

  app.put('/w/:ws/spaces/:id/task-ids', async (req) => {
    const a = await access(req);
    a.require('settings.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(putTaskIdsSchema, req.body);
    const space = await a.ws.one(spaces, eq(spaces.id, id));
    if (!space) throw notFound('Space not found');
    const taken = await a.ws.one(spaces, eq(spaces.taskPrefix, body.prefix));
    if (taken && taken.id !== id) throw conflict(`The prefix ${body.prefix} is already used by the Space "${taken.name}"`);
    const firstTime = !space.taskPrefix;
    if (body.startAt !== undefined && !firstTime && body.startAt < space.nextTaskNumber)
      throw badRequest(`Task numbers in this Space are already up to ${space.nextTaskNumber - 1}; the next number can only go up`);
    const updated = await a.ws.tx(async (ws) => {
      const [row] = await ws.update(spaces, eq(spaces.id, id), { taskPrefix: body.prefix, ...(body.startAt !== undefined ? { nextTaskNumber: body.startAt } : {}) });
      await ws.delete(drips, and(eq(drips.spaceId, id), eq(drips.key, 'task_ids'))!);
      await ws.insert(drips, { spaceId: id, key: 'task_ids', enabled: true, config: {} });
      if (space.taskPrefix && space.taskPrefix !== body.prefix) await renameKeys(ws, id, body.prefix);
      await assignMissingKeys(ws, id);
      return ws.one(spaces, eq(spaces.id, row!.id));
    });
    await record(a, { objectType: 'space', objectId: id, action: 'task_ids_changed', change: { prefix: body.prefix, from: space.taskPrefix, startAt: body.startAt } }, 'settings');
    return { space: updated };
  });
}

