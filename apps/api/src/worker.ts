import { PgBoss } from 'pg-boss';
import { config } from './config.ts';
import { deleteExpiredSessions } from './auth/sessions.ts';
import { deleteExpiredAuthTokens } from './auth/tokens.ts';

/**
 * The worker runs slow and scheduled jobs from a Postgres-backed queue
 * (pg-boss), so there is no extra service to run. In v1 it only cleans up;
 * notifications, webhooks and imports will land here.
 */
export async function startWorker(log: Pick<Console, 'info' | 'error'>) {
  const boss = new PgBoss({ connectionString: config.databaseUrl, schema: 'pgboss' });
  boss.on('error', (err) => log.error(err));
  await boss.start();

  await boss.createQueue('cleanup');
  await boss.work('cleanup', async () => {
    await deleteExpiredSessions();
    await deleteExpiredAuthTokens();
  });
  await boss.schedule('cleanup', '17 * * * *');
  log.info('worker started');
  return () => boss.stop();
}
