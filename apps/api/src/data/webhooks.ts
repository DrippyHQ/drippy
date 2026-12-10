import { createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { db, pool } from '../db/client.ts';
import { tasks, webhookDeliveries, webhooks } from '../db/schema.ts';
import { seal, unseal } from '../auth/crypto.ts';
import { config } from '../config.ts';
import { badRequest } from '../lib/errors.ts';
import type { Scoped } from './scoped.ts';

/**
 * Webhooks: every change recorded in the activity log becomes an event named
 * `<object>.<action>` (task.created, task.updated, task.commented, list.created…).
 * Matching webhooks get a delivery row in the same request; the worker sends
 * it, signed, and retries with backoff.
 */

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;
export const sealSecret = seal;

/** Seconds to wait before attempt n+1 after n failed attempts. */
const BACKOFF = [60, 300, 1800, 7200, 21600, 43200, 86400];
export const MAX_ATTEMPTS = BACKOFF.length + 1;
/** Deliveries that fail for good in a row before a webhook switches itself off. */
export const MAX_FAILURES = 20;

function isPrivateAddress(ip: string) {
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) !== 4) return false;
  const [a, b] = v4.split('.').map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Refuses URLs that are not http(s), and private addresses unless allowed. */
export async function checkWebhookUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest('That is not a valid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw badRequest('Webhook URLs must start with https:// or http://');
  if (url.username || url.password) throw badRequest('Put credentials in the URL path or query, not before the host');
  if (config.webhooks.allowPrivate) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((r) => r.address);
  if (!addresses.length) throw badRequest(`Could not find ${host}`);
  if (addresses.some(isPrivateAddress)) throw badRequest('Webhooks cannot point at private or local addresses on this server');
  return url;
}

/** Queues an event for every active webhook in the workspace that wants it. */
export async function queueWebhookEvent(
  ws: Scoped,
  ev: { event: string; actorId: string | null; objectType: string; objectId: string; change: Record<string, unknown> },
) {
  const hooks = await ws.select(webhooks, { where: eq(webhooks.active, true) });
  const wanted = hooks.filter((h) => h.events.length === 0 || h.events.includes(ev.event));
  if (!wanted.length) return;
  const task = ev.objectType === 'task' ? ((await ws.one(tasks, eq(tasks.id, ev.objectId))) ?? null) : undefined;
  const payload = {
    event: ev.event,
    occurredAt: new Date().toISOString(),
    workspaceId: ws.workspaceId,
    actorId: ev.actorId,
    object: { type: ev.objectType, id: ev.objectId },
    change: ev.change,
    ...(task !== undefined ? { task } : {}),
  };
  await ws.insertMany(
    webhookDeliveries,
    wanted.map((h) => ({ webhookId: h.id, event: ev.event, payload })),
  );
}

/** The signature header: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>"> with the webhook's secret. */
export function signature(secret: string, body: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** Sends one delivery now. Returns the HTTP status, or throws on a network error. */
async function send(hook: { url: string; secret: string }, d: { id: string; event: string; payload: Record<string, unknown> }) {
  await checkWebhookUrl(hook.url);
  const body = JSON.stringify({ id: d.id, ...d.payload });
  const res = await fetch(hook.url, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(config.webhooks.timeoutMs),
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Drippy-Webhooks/1',
      'drippy-event': d.event,
      'drippy-delivery': d.id,
      'drippy-signature': signature(unseal(hook.secret), body),
    },
    body,
  });
  await res.body?.cancel().catch(() => {});
  return res.status;
}

/**
 * Claims due deliveries (safe with several workers: SKIP LOCKED), sends them
 * and records the outcome. Returns how many it tried.
 */
export async function deliverDueWebhooks(batch = 20) {
  const { rows } = await pool.query<{ id: string; workspace_id: string; webhook_id: string; event: string; payload: Record<string, unknown>; attempts: number }>(
    `update webhook_deliveries set attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
     where id in (
       select id from webhook_deliveries where state = 'pending' and next_attempt_at <= now()
       order by next_attempt_at limit $1 for update skip locked)
     returning id, workspace_id, webhook_id, event, payload, attempts`,
    [batch],
  );
  if (!rows.length) return 0;
  const hooks = await db.select().from(webhooks).where(inArray(webhooks.id, [...new Set(rows.map((r) => r.webhook_id))]));
  await Promise.all(
    rows.map(async (d) => {
      const hook = hooks.find((h) => h.id === d.webhook_id);
      let status: number | null = null;
      let error: string | null = null;
      if (!hook?.active) error = 'The webhook is switched off';
      else
        try {
          status = await send(hook, { id: d.id, event: d.event, payload: d.payload });
          if (status < 200 || status >= 300) error = `HTTP ${status}`;
        } catch (err) {
          error = (err as Error).message.slice(0, 300);
        }
      const where = eq(webhookDeliveries.id, d.id);
      if (!error) {
        await db.update(webhookDeliveries).set({ state: 'delivered', lastStatus: status, lastError: null }).where(where);
        if (hook && hook.failures > 0) await db.update(webhooks).set({ failures: 0 }).where(eq(webhooks.id, hook.id));
        return;
      }
      const giveUp = !hook?.active || d.attempts >= MAX_ATTEMPTS;
      await db
        .update(webhookDeliveries)
        .set({
          state: giveUp ? 'failed' : 'pending',
          lastStatus: status,
          lastError: error,
          nextAttemptAt: new Date(Date.now() + (BACKOFF[d.attempts - 1] ?? 0) * 1000),
        })
        .where(where);
      if (giveUp && hook?.active)
        await db
          .update(webhooks)
          .set({ failures: sql`${webhooks.failures} + 1`, active: sql`${webhooks.failures} + 1 < ${MAX_FAILURES}` })
          .where(eq(webhooks.id, hook.id));
    }),
  );
  return rows.length;
}

/** Delivery history is kept for 30 days. */
export async function deleteOldDeliveries() {
  await db.delete(webhookDeliveries).where(and(lt(webhookDeliveries.createdAt, new Date(Date.now() - 30 * 86_400_000))));
}
