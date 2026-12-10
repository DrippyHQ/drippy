import { inArray } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { storageGarbage } from '../db/schema.ts';
import { storage } from '../lib/storage.ts';

/**
 * Deletes files whose attachment rows are gone. The rows are queued by a
 * database trigger, so this also catches files of deleted Lists, Spaces and
 * workspaces. Runs in the worker every few minutes.
 */
export async function collectStorageGarbage(batch = 500) {
  const rows = await db.select().from(storageGarbage).limit(batch);
  if (!rows.length) return 0;
  const s = await storage();
  const done: string[] = [];
  for (const r of rows) {
    try {
      await s.delete(r.storageKey);
      done.push(r.storageKey);
    } catch (err) {
      console.error(`could not delete file ${r.storageKey}`, err);
    }
  }
  if (done.length) await db.delete(storageGarbage).where(inArray(storageGarbage.storageKey, done));
  return done.length;
}
