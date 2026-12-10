import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { access, parse } from '../server.ts';
import { attachments } from '../db/schema.ts';
import { HttpError, badRequest, forbidden, notFound } from '../lib/errors.ts';
import { storage, TooLarge } from '../lib/storage.ts';
import { record } from '../data/activity.ts';
import { loadTask, requireTaskWrite } from './tasks.ts';
import { config } from '../config.ts';

const idParam = z.object({ id: z.uuid() });

/** Shown in the browser; everything else downloads. SVG can carry script, so it downloads too. */
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain']);

/** A file name that is safe in a header and on any disk. */
const cleanName = (name: string) =>
  name.replace(/[\u0000-\u001f\u007f"\\/]/g, '_').replace(/^\.+/, '').slice(0, 200) || 'file';

export function attachmentRoutes(app: FastifyInstance) {
  /** Upload one file (multipart/form-data, field "file"). Needs edit access to the task. */
  app.post('/w/:ws/tasks/:id/attachments', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const task = await loadTask(a, id);
    requireTaskWrite(a, task.listId, 'tasks.edit');
    if (!req.isMultipart()) throw badRequest('Send the file as multipart/form-data');
    const file = await req.file({ limits: { fileSize: config.storage.maxUploadMb * 1024 * 1024, files: 1 } });
    if (!file) throw badRequest('No file in the upload');

    const row = await a.ws.insert(attachments, {
      taskId: task.id,
      uploadedBy: a.userId,
      name: cleanName(file.filename),
      contentType: (file.mimetype || 'application/octet-stream').slice(0, 120),
      size: 0,
      storageKey: '',
    });
    const key = `${a.workspaceId}/${row.id}`;
    let size: number;
    try {
      size = await (await storage()).put(key, file.file, row.contentType);
      if (file.file.truncated) throw new TooLarge(`Files can be at most ${config.storage.maxUploadMb} MB`);
    } catch (err) {
      await a.ws.delete(attachments, eq(attachments.id, row.id));
      if (err instanceof TooLarge) throw new HttpError(413, err.message, 'too_large');
      throw err;
    }
    const [saved] = await a.ws.update(attachments, eq(attachments.id, row.id), { size, storageKey: key });
    await record(a, { objectType: 'task', objectId: task.id, action: 'attached', change: { attachmentId: row.id, name: row.name } }, 'task');
    const { storageKey: _k, ...out } = saved!;
    return { attachment: out };
  });

  /** The file itself. Anyone who can see the task. Add ?download=1 to always download. */
  app.get('/w/:ws/attachments/:id', async (req, reply) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const row = await a.ws.one(attachments, eq(attachments.id, id));
    if (!row || !row.storageKey) throw notFound();
    await loadTask(a, row.taskId);
    const body = await (await storage()).get(row.storageKey).catch(() => {
      throw notFound('The file is missing from storage');
    });
    const download = (req.query as { download?: string }).download === '1' || !INLINE.has(row.contentType);
    return reply
      .header('content-type', row.contentType)
      .header('content-length', row.size)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox")
      .header('cache-control', 'private, max-age=3600')
      .header('content-disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(row.name)}`)
      .send(body);
  });

  /** The uploader, or a member who can edit tasks. Guests only remove their own uploads. */
  app.delete('/w/:ws/attachments/:id', async (req) => {
    const a = await access(req);
    const { id } = parse(idParam, req.params);
    const row = await a.ws.one(attachments, eq(attachments.id, id));
    if (!row) throw notFound();
    const task = await loadTask(a, row.taskId);
    const own = row.uploadedBy === a.userId;
    if (a.isGuest) {
      if (!own) throw forbidden();
      a.requireList(task.listId, 'edit');
    } else if (!own) a.require('tasks.edit');
    // The database trigger queues the file for deletion.
    await a.ws.delete(attachments, eq(attachments.id, id));
    await record(a, { objectType: 'task', objectId: task.id, action: 'detached', change: { attachmentId: id, name: row.name } }, 'task');
    return { ok: true };
  });
}
