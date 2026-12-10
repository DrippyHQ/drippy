import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../db/client.ts';
import { members, users } from '../db/schema.ts';
import { storage } from '../lib/storage.ts';

/** Profile photos are small; anything bigger is refused. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/** Only raster images: SVG can carry script. */
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const BY_EXT = Object.fromEntries(Object.entries(TYPES).map(([t, e]) => [e, t]));

export const isAvatarType = (contentType: string) => contentType in TYPES;

/** Where the browser loads a person's photo. The version changes with every upload, so it can be cached. */
export function avatarUrl(userId: string, key: string | null): string | null {
  if (!key) return null;
  return `/api/avatars/${userId}?v=${key.split('/').pop()!.split('.')[0]}`;
}

async function dropFile(key: string | null) {
  if (key) await (await storage()).delete(key).catch(() => undefined);
}

/** Stores a new photo and removes the old one. Throws TooLarge past AVATAR_MAX_BYTES (the stream is limited by the caller). */
export async function setAvatar(userId: string, body: Readable, contentType: string): Promise<string> {
  const [u] = await db.select({ avatarKey: users.avatarKey }).from(users).where(eq(users.id, userId));
  const key = `avatars/${userId}/${randomUUID()}.${TYPES[contentType]}`;
  await (await storage()).put(key, body, contentType);
  await db.update(users).set({ avatarKey: key }).where(eq(users.id, userId));
  await dropFile(u?.avatarKey ?? null);
  return key;
}

export async function removeAvatar(userId: string) {
  const [u] = await db.select({ avatarKey: users.avatarKey }).from(users).where(eq(users.id, userId));
  await db.update(users).set({ avatarKey: null }).where(eq(users.id, userId));
  await dropFile(u?.avatarKey ?? null);
}

/**
 * The photo, if the viewer may see it: their own, or someone who shares a workspace with them.
 * Anyone else gets nothing, so a photo never shows who uses Drippy.
 */
export async function readAvatar(viewerId: string, userId: string) {
  const [u] = await db.select({ avatarKey: users.avatarKey }).from(users).where(eq(users.id, userId));
  if (!u?.avatarKey) return null;
  if (viewerId !== userId) {
    const other = alias(members, 'other');
    const [shared] = await db
      .select({ one: sql`1` })
      .from(members)
      .innerJoin(other, and(eq(other.workspaceId, members.workspaceId), eq(other.userId, userId)))
      .where(eq(members.userId, viewerId))
      .limit(1);
    if (!shared) return null;
  }
  const ext = u.avatarKey.split('.').pop()!;
  return { body: await (await storage()).get(u.avatarKey), contentType: BY_EXT[ext] ?? 'application/octet-stream' };
}
