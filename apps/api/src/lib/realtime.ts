import pg from 'pg';
import type { ChangeEvent } from '@drippy/shared';
import { pool } from '../db/client.ts';
import { config } from '../config.ts';

const CHANNEL = 'drippy_changes';

/**
 * Live updates run on Postgres LISTEN/NOTIFY: any API or worker copy
 * publishes, every API copy hears it and passes it to its WebSocket clients.
 * Events say *what* changed; clients refetch through the normal,
 * permission-checked API.
 */
export async function publish(ev: ChangeEvent) {
  await pool.query('select pg_notify($1, $2)', [CHANNEL, JSON.stringify(ev)]);
}

type Listener = (ev: ChangeEvent) => void;
const listeners = new Set<Listener>();

export function onChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function startListening(log: { error: (o: unknown, m?: string) => void }) {
  let stopped = false;
  let client: pg.Client | null = null;

  const connect = async () => {
    client = new pg.Client({ connectionString: config.databaseUrl });
    client.on('notification', (msg) => {
      if (msg.channel !== CHANNEL || !msg.payload) return;
      try {
        const ev = JSON.parse(msg.payload) as ChangeEvent;
        for (const fn of listeners) fn(ev);
      } catch (err) {
        log.error(err, 'bad change payload');
      }
    });
    client.on('error', (err) => {
      log.error(err, 'realtime connection lost; reconnecting');
      client?.end().catch(() => {});
      if (!stopped) setTimeout(() => void connect().catch((e) => log.error(e)), 2000);
    });
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
  };
  await connect();
  return async () => {
    stopped = true;
    await client?.end();
  };
}
