import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { config } from '../config.ts';

/**
 * Seals small secrets kept in the database (two-factor secrets). With
 * DRIPPY_SECRET_KEY set they are encrypted with AES-256-GCM; without it they
 * are stored as they are, marked "plain", and sealed on the next change once
 * a key is set.
 */
const key = () => createHash('sha256').update(config.secretKey).digest();

export function seal(plain: string): string {
  if (!config.secretKey) return `plain.${plain}`;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

export function unseal(sealed: string): string {
  if (sealed.startsWith('plain.')) return sealed.slice('plain.'.length);
  const [v, iv, tag, body] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !body) throw new Error('Unknown secret format');
  if (!config.secretKey) throw new Error('DRIPPY_SECRET_KEY is needed to read two-factor secrets');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}
