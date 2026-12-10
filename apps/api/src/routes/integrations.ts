import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createApiTokenSchema, createWebhookSchema, updateWebhookSchema } from '@drippy/shared';
import { access, parse } from '../server.ts';
import { apiTokens, webhookDeliveries, webhooks } from '../db/schema.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { createApiToken, listApiTokens } from '../data/apiTokens.ts';
import { checkWebhookUrl, newWebhookSecret, sealSecret } from '../data/webhooks.ts';
import { unseal } from '../auth/crypto.ts';
import type { Access } from '../data/access.ts';

const idParam = z.object({ id: z.uuid() });

/** Guests never get API tokens or webhooks. */
function noGuests(a: Access) {
  if (a.isGuest) throw notFound();
}

/** A token can not make more tokens or webhooks: those need a signed-in person. */
function noToken(req: { tokenWorkspaceId?: string }) {
  if (req.tokenWorkspaceId) throw new HttpError(403, 'Sign in to the app to manage API tokens and webhooks', 'token_not_allowed');
}

const publicHook = ({ secret: _s, ...h }: typeof webhooks.$inferSelect) => h;

export function integrationRoutes(app: FastifyInstance) {
  // ------------------------------------------------------------ API tokens (your own)

  app.get('/w/:ws/api-tokens', async (req) => {
    const a = await access(req);
    noGuests(a);
    return { apiTokens: await listApiTokens(a) };
  });

  /** Returns the token once. It acts as you, in this workspace only. */
  app.post('/w/:ws/api-tokens', async (req) => {
    noToken(req);
    const a = await access(req);
    noGuests(a);
    const body = parse(createApiTokenSchema, req.body);
    return createApiToken(a, body.name, body.expiresInDays);
  });

  app.delete('/w/:ws/api-tokens/:id', async (req) => {
    const a = await access(req);
    noGuests(a);
    const { id } = parse(idParam, req.params);
    const [gone] = await a.ws.delete(apiTokens, and(eq(apiTokens.id, id), eq(apiTokens.userId, a.userId))!);
    if (!gone) throw notFound();
    return { ok: true };
  });

  // ------------------------------------------------------------ webhooks

  app.get('/w/:ws/webhooks', async (req) => {
    const a = await access(req);
    noGuests(a);
    a.require('integrations.manage');
    const rows = await a.ws.select(webhooks, { orderBy: [webhooks.createdAt] });
    return { webhooks: rows.map(publicHook) };
  });

  /** Returns the signing secret once. */
  app.post('/w/:ws/webhooks', async (req) => {
    noToken(req);
    const a = await access(req);
    noGuests(a);
    a.require('integrations.manage');
    const body = parse(createWebhookSchema, req.body);
    await checkWebhookUrl(body.url);
    const secret = newWebhookSecret();
    const hook = await a.ws.insert(webhooks, { url: body.url, events: body.events, secret: sealSecret(secret), createdBy: a.userId });
    return { webhook: publicHook(hook), secret };
  });

  app.patch('/w/:ws/webhooks/:id', async (req) => {
    noToken(req);
    const a = await access(req);
    noGuests(a);
    a.require('integrations.manage');
    const { id } = parse(idParam, req.params);
    const body = parse(updateWebhookSchema, req.body);
    if (body.url) await checkWebhookUrl(body.url);
    const [hook] = await a.ws.update(webhooks, eq(webhooks.id, id), { ...body, ...(body.active ? { failures: 0 } : {}) });
    if (!hook) throw notFound();
    return { webhook: publicHook(hook) };
  });

  /** A new signing secret; the old one stops working at once. */
  app.post('/w/:ws/webhooks/:id/secret', async (req) => {
    noToken(req);
    const a = await access(req);
    noGuests(a);
    a.require('integrations.manage');
    const { id } = parse(idParam, req.params);
    const secret = newWebhookSecret();
    const [hook] = await a.ws.update(webhooks, eq(webhooks.id, id), { secret: sealSecret(secret) });
    if (!hook) throw notFound();
    return { secret };
  });

  app.delete('/w/:ws/webhooks/:id', async (req) => {
    const a = await access(req);
    noGuests(a);
    a.require('integrations.manage');
    const { id } = parse(idParam, req.params);
    const [gone] = await a.ws.delete(webhooks, eq(webhooks.id, id));
    if (!gone) throw notFound();
    return { ok: true };
  });

  /** Queues a "ping" event to this webhook only, to check the receiving end. */
  app.post('/w/:ws/webhooks/:id/ping', async (req) => {
    const a = await access(req);
    noGuests(a);
    a.require('integrations.manage');
    const { id } = parse(idParam, req.params);
    const hook = await a.ws.one(webhooks, eq(webhooks.id, id));
    if (!hook) throw notFound();
    unseal(hook.secret); // fails early if the server's DRIPPY_SECRET_KEY changed
    const delivery = await a.ws.insert(webhookDeliveries, {
      webhookId: id,
      event: 'ping',
      payload: { event: 'ping', occurredAt: new Date().toISOString(), workspaceId: a.workspaceId, actorId: a.userId },
    });
    return { delivery };
  });

  /** The last 50 deliveries, newest first. */
  app.get('/w/:ws/webhooks/:id/deliveries', async (req) => {
    const a = await access(req);
    noGuests(a);
    a.require('integrations.manage');
    const { id } = parse(idParam, req.params);
    if (!(await a.ws.one(webhooks, eq(webhooks.id, id)))) throw notFound();
    const rows = await a.ws.select(webhookDeliveries, {
      where: eq(webhookDeliveries.webhookId, id),
      orderBy: [desc(webhookDeliveries.createdAt)],
      limit: 50,
    });
    return { deliveries: rows };
  });
}
