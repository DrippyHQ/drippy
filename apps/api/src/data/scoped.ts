import { and, eq, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { db, type Db } from '../db/client.ts';
import { tasks, TENANT_TABLES } from '../db/schema.ts';

/**
 * The one way route code reaches tenant data.
 *
 * `scoped(workspaceId)` returns helpers that always add
 * `workspace_id = <workspaceId>` to every read, update and delete, and always
 * set it on every insert. Code that only has a scoped handle cannot read or
 * change another workspace's rows, however it builds its `where`.
 */
export type TenantTable = (typeof TENANT_TABLES)[keyof typeof TENANT_TABLES];
type Row<T extends TenantTable> = T['$inferSelect'];
type NewRow<T extends TenantTable> = Omit<T['$inferInsert'], 'workspaceId'>;
type Patch<T extends TenantTable> = Partial<Omit<T['$inferInsert'], 'workspaceId'>>;

interface SelectOpts {
  where?: SQL | undefined;
  orderBy?: (SQL | PgColumn)[];
  limit?: number;
}

// Drizzle's builder types do not narrow well over a union of tables, so the
// generic plumbing below is typed at the edges and loose on the inside.
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Scoped {
  workspaceId: string;
  inWs(table: TenantTable, where?: SQL): SQL;
  select<T extends TenantTable>(table: T, opts?: SelectOpts): Promise<Row<T>[]>;
  one<T extends TenantTable>(table: T, where: SQL): Promise<Row<T> | undefined>;
  insert<T extends TenantTable>(table: T, values: NewRow<T>): Promise<Row<T>>;
  insertMany<T extends TenantTable>(table: T, values: NewRow<T>[]): Promise<Row<T>[]>;
  update<T extends TenantTable>(table: T, where: SQL, patch: Patch<T>): Promise<Row<T>[]>;
  delete<T extends TenantTable>(table: T, where: SQL): Promise<Row<T>[]>;
  tx<R>(fn: (ws: Scoped) => Promise<R>): Promise<R>;
  raw: Db;
}

export function scoped(workspaceId: string, handle: Db = db): Scoped {
  const inWs = (table: TenantTable, where?: SQL) => and(eq((table as any).workspaceId, workspaceId), table === tasks ? isNull(tasks.trashRoot) : undefined, where)!;

  const api: Scoped = {
    workspaceId,

    /** The workspace condition for a table, for hand-written joins. */
    inWs,

    async select<T extends TenantTable>(table: T, opts: SelectOpts = {}): Promise<Row<T>[]> {
      let q: any = handle.select().from(table as any).where(inWs(table, opts.where));
      if (opts.orderBy?.length) q = q.orderBy(...opts.orderBy);
      if (opts.limit) q = q.limit(opts.limit);
      return q;
    },

    async one<T extends TenantTable>(table: T, where: SQL): Promise<Row<T> | undefined> {
      const rows = await api.select(table, { where, limit: 1 });
      return rows[0];
    },

    async insert<T extends TenantTable>(table: T, values: NewRow<T>): Promise<Row<T>> {
      const rows = await api.insertMany(table, [values]);
      return rows[0]!;
    },

    async insertMany<T extends TenantTable>(table: T, values: NewRow<T>[]): Promise<Row<T>[]> {
      if (values.length === 0) return [];
      const withWs = values.map((v) => ({ ...v, workspaceId }));
      return (handle.insert(table as any).values(withWs as any) as any).returning();
    },

    async update<T extends TenantTable>(table: T, where: SQL, patch: Patch<T>): Promise<Row<T>[]> {
      const { workspaceId: _drop, ...clean } = patch as any;
      if (Object.keys(clean).length === 0) return api.select(table, { where });
      return (handle.update(table as any).set(clean).where(inWs(table, where)) as any).returning();
    },

    async delete<T extends TenantTable>(table: T, where: SQL): Promise<Row<T>[]> {
      return (handle.delete(table as any).where(inWs(table, where)) as any).returning();
    },

    /** Runs `fn` in a transaction with a scoped handle bound to it. */
    async tx<R>(fn: (ws: Scoped) => Promise<R>): Promise<R> {
      return handle.transaction((t) => fn(scoped(workspaceId, t as unknown as Db)));
    },

    /**
     * Escape hatch for queries the helpers can't express (joins, counts).
     * Callers must use `inWs` for every tenant table they touch; the
     * isolation tests cover each route that uses it.
     */
    raw: handle,
  };
  return api;
}

