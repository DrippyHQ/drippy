import { generateKeyBetween } from 'fractional-indexing';

/**
 * Fractional position keys: moving an item writes only that item's row.
 * `before` sorts ahead of `after`; either can be null for an open end.
 */
export function between(before: string | null | undefined, after: string | null | undefined): string {
  // If the neighbours arrive out of order (a stale client), don't fail.
  if (before && after && before >= after) return generateKeyBetween(before, null);
  return generateKeyBetween(before ?? null, after ?? null);
}

export const atEnd = (last: string | null | undefined) => between(last, null);
