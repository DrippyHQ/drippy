import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  createFolderSchema,
  createListSchema,
  createSpaceSchema,
  updateFolderSchema,
  updateListSchema,
  updateSpaceSchema,
} from '@drippy/shared';
import { access, parse } from '../server.ts';
import { folders, lists, spaces } from '../db/schema.ts';
import { atEnd } from '../lib/position.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { createList, createSpace } from '../data/workspaces.ts';
import { deleteScopedMeta } from '../data/meta.ts';
import { record } from '../data/activity.ts';
import type { Scoped } from '../data/scoped.ts';

const idParam = z.object({ id: z.uuid() });

async function lastPosition(ws: Scoped, table: typeof spaces | typeof folders | typeof lists, where?: ReturnType<typeof eq>) {
  const [row] = await ws.select(table, { where, orderBy: [desc(table.position)], limit: 1 });
  return row?.position ?? null;
}

export function structureRoutes(app: FastifyInstance) {
  /** The sidebar: every Space, Folder and List the caller can see. */
  app.get('/w/:ws/tree', async (req) => {
    const a = await access(req);
    const [s, f, l] = await Promise.all([
      a.ws.select(spaces, { orderBy: [spaces.position] }),
      a.ws.select(folders, { orderBy: [folders.position] }),
      a.ws.select(lists, { orderBy: [lists.position] }),
    ]);
    if (!a.isGuest) return { spaces: s, folders: f, lists: l };

    // Guests see shared Lists and just enough of the tree above them.
    const visibleLists = l.filter((x) => a.canSeeList(x.id));
    const folderById = new Map(f.map((x) => [x.id, x]));
    const keepFolders = new Set<string>();
    for (const list of visibleLists) {
      let fid = list.folderId;
      while (fid && !keepFolders.has(fid)) {
        keepFolders.add(fid);
        fid = folderById.get(fid)?.parentFolderId ?? null;
      }
    }
    const keepSpaces = new Set(visibleLists.map((x) => x.spaceId));
    return {
      spaces: s.filter((x) => keepSpaces.has(x.id)),
      folders: f.filter((x) => keepFolders.has(x.id)),
      lists: visibleLists,
    };
  });

  // ------------------------------------------------------------ spaces

  app.post('/w/:ws/spaces', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const body = parse(createSpaceSchema, req.body);
    const space = await a.ws.tx(async (ws) => createSpace(ws, { ...body, position: atEnd(await lastPosition(ws, spaces)) }));
    await record(a, { objectType: 'space', objectId: space.id, action: 'created', change: { name: space.name } }, 'structure');
    return { space };
  });

  app.patch('/w/:ws/spaces/:id', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateSpaceSchema, req.body);
    const [space] = await a.ws.update(spaces, eq(spaces.id, id), body);
    if (!space) throw notFound();
    await record(a, { objectType: 'space', objectId: id, action: 'updated', change: body }, 'structure');
    return { space };
  });

  app.delete('/w/:ws/spaces/:id', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const { id } = parse(idParam, req.params);
    const space = await a.ws.tx(async (ws) => {
      const listIds = (await ws.select(lists, { where: eq(lists.spaceId, id) })).map((l) => l.id);
      const [deleted] = await ws.delete(spaces, eq(spaces.id, id));
      if (deleted) await deleteScopedMeta(ws, [id, ...listIds]);
      return deleted;
    });
    if (!space) throw notFound();
    await record(a, { objectType: 'space', objectId: id, action: 'deleted', change: { name: space.name } }, 'structure');
    return { ok: true };
  });

  // ------------------------------------------------------------ folders

  app.post('/w/:ws/folders', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const body = parse(createFolderSchema, req.body);
    if (!(await a.ws.one(spaces, eq(spaces.id, body.spaceId)))) throw notFound('Space not found');
    const parentFolderId = body.parentFolderId ?? null;
    if (parentFolderId) {
      const parent = await a.ws.one(folders, eq(folders.id, parentFolderId));
      if (!parent || parent.spaceId !== body.spaceId) throw badRequest('Parent folder is not in this Space');
    }
    const siblings = and(
      eq(folders.spaceId, body.spaceId),
      parentFolderId ? eq(folders.parentFolderId, parentFolderId) : isNull(folders.parentFolderId),
    );
    const folder = await a.ws.insert(folders, {
      name: body.name,
      spaceId: body.spaceId,
      parentFolderId,
      position: atEnd(await lastPosition(a.ws, folders, siblings as never)),
    });
    await record(a, { objectType: 'folder', objectId: folder.id, action: 'created', change: { name: folder.name } }, 'structure');
    return { folder };
  });

  app.patch('/w/:ws/folders/:id', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateFolderSchema, req.body);
    const [folder] = await a.ws.update(folders, eq(folders.id, id), body);
    if (!folder) throw notFound();
    await record(a, { objectType: 'folder', objectId: id, action: 'updated', change: body }, 'structure');
    return { folder };
  });

  app.delete('/w/:ws/folders/:id', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const { id } = parse(idParam, req.params);
    const folder = await a.ws.tx(async (ws) => {
      // Lists in nested folders cascade too; collect them first for their metadata.
      const all = await ws.select(folders);
      const ids = new Set([id]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const f of all) if (f.parentFolderId && ids.has(f.parentFolderId) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
      }
      const listIds = (await ws.select(lists, { where: inArray(lists.folderId, [...ids]) })).map((l) => l.id);
      const [deleted] = await ws.delete(folders, eq(folders.id, id));
      if (deleted) await deleteScopedMeta(ws, listIds);
      return deleted;
    });
    if (!folder) throw notFound();
    await record(a, { objectType: 'folder', objectId: id, action: 'deleted', change: { name: folder.name } }, 'structure');
    return { ok: true };
  });

  // ------------------------------------------------------------ lists

  app.post('/w/:ws/lists', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const body = parse(createListSchema, req.body);
    if (!(await a.ws.one(spaces, eq(spaces.id, body.spaceId)))) throw notFound('Space not found');
    const folderId = body.folderId ?? null;
    if (folderId) {
      const folder = await a.ws.one(folders, eq(folders.id, folderId));
      if (!folder || folder.spaceId !== body.spaceId) throw badRequest('Folder is not in this Space');
    }
    const siblings = and(eq(lists.spaceId, body.spaceId), folderId ? eq(lists.folderId, folderId) : isNull(lists.folderId));
    const list = await a.ws.tx(async (ws) =>
      createList(ws, { name: body.name, spaceId: body.spaceId, folderId, position: atEnd(await lastPosition(ws, lists, siblings as never)) }, a.userId),
    );
    await record(a, { objectType: 'list', objectId: list.id, action: 'created', change: { name: list.name } }, 'structure');
    return { list };
  });

  app.patch('/w/:ws/lists/:id', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateListSchema, req.body);
    const [list] = await a.ws.update(lists, eq(lists.id, id), body);
    if (!list) throw notFound();
    await record(a, { objectType: 'list', objectId: id, action: 'updated', change: body }, 'structure');
    return { list };
  });

  app.delete('/w/:ws/lists/:id', async (req) => {
    const a = await access(req);
    a.require('structure.manage');
    const { id } = parse(idParam, req.params);
    const list = await a.ws.tx(async (ws) => {
      const [deleted] = await ws.delete(lists, eq(lists.id, id));
      if (deleted) await deleteScopedMeta(ws, [id]);
      return deleted;
    });
    if (!list) throw notFound();
    await record(a, { objectType: 'list', objectId: id, action: 'deleted', change: { name: list.name } }, 'structure');
    return { ok: true };
  });
}
