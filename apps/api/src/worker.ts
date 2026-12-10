import { PgBoss } from 'pg-boss';
import { config } from './config.ts';
import { deleteExpiredSessions } from './auth/sessions.ts';
import { deleteExpiredAuthTokens } from './auth/tokens.ts';
import { collectStorageGarbage } from './data/files.ts';
import { deleteOldDeliveries, deliverDueWebhooks } from './data/webhooks.ts';
import { sendDueDigests } from './data/digest.ts';
import { oauthSweep } from './mcp/oauth.ts';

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
    await deleteOldDeliveries();
    // Expired AI-assistant sign-in codes, and registrations nobody signed in through within a week.
    await oauthSweep();
  });
  await boss.schedule('cleanup', '17 * * * *');

  // Files of deleted attachments, tasks, Lists, Spaces and workspaces.
  await boss.createQueue('storage-gc');
  await boss.work('storage-gc', async () => {
    while ((await collectStorageGarbage()) > 0);
  });
  await boss.schedule('storage-gc', '*/10 * * * *');
  // Daily email digests at 8 AM local time; every half hour covers time zones like India's (+5:30).
  await boss.createQueue('digest');
  await boss.work('digest', async () => {
    await sendDueDigests();
  });
  await boss.schedule('digest', '1,31 * * * *');

  // Webhook deliveries are rows in Postgres; poll them every few seconds.
  let stopped = false;
  const pump = async () => {
    while (!stopped) {
      try {
        if ((await deliverDueWebhooks()) === 0) await new Promise((r) => setTimeout(r, 3000));
      } catch (err) {
        log.error(err);
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
  };
  void pump();

  log.info('worker started');
  return async () => {
    stopped = true;
    await boss.stop();
  };
}
