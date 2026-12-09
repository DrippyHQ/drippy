import pg from 'pg';

/** Recreates the test database and applies migrations once per run. */
export default async function setup() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://drippy:drippy@localhost:5432/drippy_test');
  const dbName = url.pathname.slice(1);
  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  process.env.DATABASE_URL = url.toString();
  const { runMigrations } = await import('../src/migrate.ts');
  const { pool } = await import('../src/db/client.ts');
  await runMigrations();
  await pool.end();
}
