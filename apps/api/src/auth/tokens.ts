import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { authTokens, type AuthTokenPurpose } from '../db/schema.ts';
import { newToken, sha256 } from './sessions.ts';

const TTL_MINUTES: Record<AuthTokenPurpose, number> = {
  verify_email: 48 * 60,
  reset_password: 60,
  login_2fa: 10,
};

/** Creates a single-use token. Older tokens of the same purpose stop working. */
export async function createAuthToken(userId: string, purpose: AuthTokenPurpose) {
  const token = newToken();
  await db.delete(authTokens).where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, purpose)));
  await db.insert(authTokens).values({
    id: sha256(token),
    userId,
    purpose,
    expiresAt: new Date(Date.now() + TTL_MINUTES[purpose] * 60_000),
  });
  return token;
}

/** The user the token belongs to, without using it up; null when unknown or expired. */
export async function peekAuthToken(token: string, purpose: AuthTokenPurpose) {
  const [row] = await db
    .select({ userId: authTokens.userId })
    .from(authTokens)
    .where(and(eq(authTokens.id, sha256(token)), eq(authTokens.purpose, purpose), gt(authTokens.expiresAt, new Date())));
  return row?.userId ?? null;
}

/** Uses the token up and returns its user; null when unknown or expired. */
export async function consumeAuthToken(token: string, purpose: AuthTokenPurpose) {
  const [row] = await db
    .delete(authTokens)
    .where(and(eq(authTokens.id, sha256(token)), eq(authTokens.purpose, purpose)))
    .returning();
  if (!row || row.expiresAt < new Date()) return null;
  return row.userId;
}

const MAX_ATTEMPTS = 5;

/** Counts a wrong code; the token stops working after MAX_ATTEMPTS. */
export async function countFailedAttempt(token: string) {
  const [row] = await db
    .update(authTokens)
    .set({ attempts: sql`${authTokens.attempts} + 1` })
    .where(eq(authTokens.id, sha256(token)))
    .returning({ attempts: authTokens.attempts });
  if (row && row.attempts >= MAX_ATTEMPTS) await db.delete(authTokens).where(eq(authTokens.id, sha256(token)));
}

export async function deleteExpiredAuthTokens() {
  await db.delete(authTokens).where(lt(authTokens.expiresAt, new Date()));
}
