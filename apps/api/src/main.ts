import { buildServer } from './server.ts';
import { startWorker } from './worker.ts';
import { runMigrations } from './migrate.ts';
import { startListening } from './lib/realtime.ts';
import { pool } from './db/client.ts';
import { config } from './config.ts';
import { adminMain } from './admin.ts';

/**
 * One image, four roles:
 *   api      serve the HTTP API, the WebSocket and (in the image) the web app
 *   worker   run background jobs
 *   migrate  apply database migrations and exit
 *   admin    run one operator command and exit (see src/admin.ts)
 * `api` and `worker` also apply migrations on start unless MIGRATE=false.
 */
const role = process.argv[2] ?? process.env.DRIPPY_ROLE ?? 'api';

async function main() {
  if (role === 'admin') {
    // Never migrates: the operator runs `migrate` on purpose, after a backup.
    const code = await adminMain(process.argv.slice(3));
    await pool.end();
    process.exit(code);
  }

  if (role === 'migrate' || process.env.MIGRATE !== 'false') {
    await runMigrations();
    if (role === 'migrate') {
      console.info('migrations applied');
      await pool.end();
      return;
    }
  }

  const stops: (() => Promise<unknown>)[] = [];
  if (role === 'api') {
    const app = await buildServer();
    stops.push(await startListening(app.log));
    await app.listen({ port: config.port, host: config.host });
    stops.push(() => app.close());
  } else if (role === 'worker') {
    stops.push(await startWorker(console));
  } else {
    throw new Error(`Unknown role "${role}". Use api, worker, migrate or admin.`);
  }

  const shutdown = async () => {
    for (const stop of stops.reverse()) await stop().catch(() => {});
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
