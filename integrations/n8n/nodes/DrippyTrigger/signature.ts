import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Checks a Drippy-Signature header (`t=<unix seconds>,v1=<hex>`): v1 must be the
 * HMAC-SHA256 of `"<t>.<raw body>"` with the webhook's secret, and t no more than
 * five minutes away from now.
 */
export function verifyDrippySignature(secret: string, rawBody: string, header: string | undefined, nowMs = Date.now()): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=') as [string, string]));
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(nowMs / 1000 - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}
