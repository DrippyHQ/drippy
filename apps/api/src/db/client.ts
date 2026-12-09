import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';
import { config } from '../config.ts';

export type Db = NodePgDatabase<typeof schema>;

/**
 * The raw database handle. Only the data layer (src/data), auth and the
 * migration runner may import this; route code goes through `scoped()`.
 * A test enforces that.
 */
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: config.dbPoolSize });
export const db: Db = drizzle(pool, { schema });
