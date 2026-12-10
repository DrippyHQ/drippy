import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { apiTokens, users } from '../db/schema.ts';
import { newToken, sha256 } from '../auth/sessions.ts';
import type { Access } from './access.ts';

/** Tokens look like drp_<random>, so secret scanners and people can spot them. */
export const TOKEN_PREFIX = 'drp_';

export async function createApiToken(a: Access, name: string, expiresInDays?: number) {
  const token = TOKEN_PREFIX + newToken();
  const row = await a.ws.insert(apiTokens, {
    userId: a.userId,
    name,
    tokenHash: sha256(token),
    prefix: token.slice(0, TOKEN_PREFIX.length + 6),
    expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null,
  });
  const { tokenHash: _h, ...safe } = row;
  return { token, apiToken: safe };
}

export async function listApiTokens(a: Access) {
  const rows = await a.ws.select(apiTokens, { where: eq(apiTokens.userId, a.userId), orderBy: [apiTokens.createdAt] });
  return rows.map(({ tokenHash: _h, ...r }) => r);
}

/**
 * The person a bearer token acts for, and the one workspace it works in.
 * Looked up across workspaces by hash, before any workspace is known.
 */
export async function userForApiToken(token: string) {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({
      tokenId: apiTokens.id,
      workspaceId: apiTokens.workspaceId,
      id: users.id,
      email: users.email,
      name: users.name,
      emailVerifiedAt: users.emailVerifiedAt,
      lastUsedAt: apiTokens.lastUsedAt,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, sha256(token)), or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date()))));
  if (!row) return null;
  // Write "last used" at most once a minute per token.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000)
    await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.tokenId));
  return {
    workspaceId: row.workspaceId,
    user: { id: row.id, email: row.email, name: row.name, emailVerified: !!row.emailVerifiedAt, sessionId: '' },
  };
}
