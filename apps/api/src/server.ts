import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { z, ZodError } from 'zod';
import { existsSync } from 'node:fs';
import { SESSION_COOKIE, userForToken, type SessionUser } from './auth/sessions.ts';
import { loadAccess, type Access } from './data/access.ts';
import { HttpError, badRequest, unauthorized } from './lib/errors.ts';
import { config } from './config.ts';
import { health } from './data/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { workspaceRoutes } from './routes/workspaces.ts';
import { structureRoutes } from './routes/structure.ts';
import { settingsRoutes } from './routes/settings.ts';
import { taskRoutes } from './routes/tasks.ts';
import { commentRoutes } from './routes/comments.ts';
import { viewRoutes } from './routes/views.ts';
import { memberRoutes } from './routes/members.ts';
import { liveRoutes } from './routes/live.ts';
import { inboxRoutes } from './routes/inbox.ts';
import { attachmentRoutes } from './routes/attachments.ts';
import multipart from '@fastify/multipart';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    accessCache?: Access;
  }
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

const wsParams = z.object({ ws: z.uuid() });
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Loads the caller's access to the workspace in the `:ws` route parameter. */
export async function access(req: FastifyRequest): Promise<Access> {
  if (req.accessCache) return req.accessCache;
  const user = requireUser(req);
  const { ws } = parse(wsParams, req.params);
  const a = await loadAccess(user.id, ws);
  if (a.workspaceStatus === 'suspended')
    throw new HttpError(423, 'This workspace is suspended. Contact the person who manages your Drippy hosting.', 'workspace_suspended');
  if (a.workspaceStatus === 'read_only' && !READ_METHODS.has(req.method))
    throw new HttpError(423, 'This workspace is read-only right now, so changes are not saved.', 'workspace_read_only');
  req.accessCache = a;
  return a;
}

export async function buildServer(opts: { logger?: boolean } = {}) {
  const app = Fastify({
    logger: opts.logger ?? true,
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(websocket);
  await app.register(multipart, { limits: { fileSize: config.storage.maxUploadMb * 1024 * 1024, files: 1 } });

  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    req.user = await userForToken(req.cookies[SESSION_COOKIE]);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err instanceof ZodError) return reply.status(400).send({ error: err.message, code: 'bad_request' });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.status(500).send({ error: 'Something went wrong' });
  });

  app.get('/api/health', async () => health());

  await app.register(
    async (api) => {
      authRoutes(api);
      workspaceRoutes(api);
      structureRoutes(api);
      settingsRoutes(api);
      taskRoutes(api);
      commentRoutes(api);
      viewRoutes(api);
      memberRoutes(api);
      inboxRoutes(api);
      attachmentRoutes(api);
      liveRoutes(api);
    },
    { prefix: '/api' },
  );

  // In the container image the API also serves the built web app.
  if (config.webDist && existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}
