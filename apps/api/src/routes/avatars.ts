import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parse, requireUser } from '../server.ts';
import { HttpError, badRequest, notFound } from '../lib/errors.ts';
import { TooLarge } from '../lib/storage.ts';
import { AVATAR_MAX_BYTES, avatarUrl, isAvatarType, readAvatar, removeAvatar, setAvatar } from '../data/avatars.ts';

const userParam = z.object({ userId: z.uuid() });

export function avatarRoutes(app: FastifyInstance) {
  /** Upload your profile photo (multipart/form-data, field "file"): PNG, JPEG, WebP or GIF, up to 2 MB. */
  app.post('/me/avatar', async (req) => {
    const user = requireUser(req);
    if (!req.isMultipart()) throw badRequest('Send the photo as multipart/form-data');
    const file = await req.file({ limits: { fileSize: AVATAR_MAX_BYTES, files: 1 } });
    if (!file) throw badRequest('No file in the upload');
    if (!isAvatarType(file.mimetype)) {
      file.file.resume();
      throw badRequest('Use a PNG, JPEG, WebP or GIF image');
    }
    let key: string;
    try {
      key = await setAvatar(user.id, file.file, file.mimetype);
      if (file.file.truncated) {
        await removeAvatar(user.id);
        throw new TooLarge();
      }
    } catch (err) {
      if (err instanceof TooLarge) throw new HttpError(413, 'Photos can be at most 2 MB', 'too_large');
      throw err;
    }
    return { avatarUrl: avatarUrl(user.id, key) };
  });

  app.delete('/me/avatar', async (req) => {
    const user = requireUser(req);
    await removeAvatar(user.id);
    return { avatarUrl: null };
  });

  /** A person's photo: your own, or someone who shares a workspace with you. */
  app.get('/avatars/:userId', async (req, reply) => {
    const viewer = requireUser(req, { allowToken: true });
    const { userId } = parse(userParam, req.params);
    const found = await readAvatar(viewer.id, userId).catch(() => null);
    if (!found) throw notFound();
    return reply
      .header('content-type', found.contentType)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, max-age=86400')
      .send(found.body);
  });
}
