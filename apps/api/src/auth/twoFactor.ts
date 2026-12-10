import { eq } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { users } from '../db/schema.ts';
import { sha256 } from './sessions.ts';
import { seal, unseal } from './crypto.ts';
import { newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUri, verifyTotp } from './totp.ts';
import { HttpError, badRequest } from '../lib/errors.ts';

/**
 * Two-factor authentication with an authenticator app (TOTP), free for every
 * account. Setup is two steps so a typo never locks anyone out: `start`
 * stores a new secret, `enable` turns it on once the person proves their app
 * shows the right code, and hands back ten one-time recovery codes.
 */

async function load(userId: string) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw badRequest('No such account');
  return u;
}

export const twoFactorOn = (u: { totpEnabledAt: Date | null }) => !!u.totpEnabledAt;

export async function startTwoFactor(userId: string) {
  const u = await load(userId);
  if (twoFactorOn(u)) throw new HttpError(409, 'Two-factor authentication is already on', 'conflict');
  const secret = newTotpSecret();
  await db.update(users).set({ totpSecret: seal(secret) }).where(eq(users.id, userId));
  return { secret, otpauthUri: otpauthUri(secret, u.email) };
}

export async function enableTwoFactor(userId: string, code: string) {
  const u = await load(userId);
  if (twoFactorOn(u)) throw new HttpError(409, 'Two-factor authentication is already on', 'conflict');
  if (!u.totpSecret) throw badRequest('Start two-factor setup first');
  if (!verifyTotp(unseal(u.totpSecret), code.trim()))
    throw badRequest('That code is not right. Check the time on your phone and try again.');
  const recoveryCodes = newRecoveryCodes();
  await db
    .update(users)
    .set({ totpEnabledAt: new Date(), recoveryCodes: recoveryCodes.map((c) => sha256(normalizeRecoveryCode(c))) })
    .where(eq(users.id, userId));
  return { recoveryCodes };
}

/**
 * Checks an authenticator code or a recovery code. A recovery code works
 * once. Returns false when neither matches.
 */
export async function checkSecondFactor(userId: string, input: string): Promise<boolean> {
  const u = await load(userId);
  if (!twoFactorOn(u) || !u.totpSecret) return false;
  const code = input.trim();
  if (/^\d{6}$/.test(code)) return verifyTotp(unseal(u.totpSecret), code);
  const hash = sha256(normalizeRecoveryCode(code));
  const left = u.recoveryCodes ?? [];
  if (!left.includes(hash)) return false;
  await db
    .update(users)
    .set({ recoveryCodes: left.filter((h) => h !== hash) })
    .where(eq(users.id, userId));
  return true;
}

export async function requireSecondFactor(userId: string, code: string) {
  if (!(await checkSecondFactor(userId, code))) throw badRequest('That code is not right');
}

export async function newRecoveryCodesFor(userId: string, code: string) {
  await requireSecondFactor(userId, code);
  const recoveryCodes = newRecoveryCodes();
  await db
    .update(users)
    .set({ recoveryCodes: recoveryCodes.map((c) => sha256(normalizeRecoveryCode(c))) })
    .where(eq(users.id, userId));
  return { recoveryCodes };
}

export async function disableTwoFactor(userId: string) {
  await db.update(users).set({ totpSecret: null, totpEnabledAt: null, recoveryCodes: null }).where(eq(users.id, userId));
}

export async function twoFactorStatus(userId: string) {
  const u = await load(userId);
  return { enabled: twoFactorOn(u), recoveryCodesLeft: twoFactorOn(u) ? (u.recoveryCodes ?? []).length : 0 };
}
