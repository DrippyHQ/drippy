import type { ChangeEvent } from '@drippy/shared';
import type { Access } from './access.ts';
import { activity } from '../db/schema.ts';
import { publish } from '../lib/realtime.ts';
import { queueWebhookEvent } from './webhooks.ts';

/** Records a change in the activity log and tells live clients about it. */
export async function record(
  a: Access,
  entry: { objectType: string; objectId: string; action: string; change?: Record<string, unknown> },
  topic: ChangeEvent['topic'],
) {
  await a.ws.insert(activity, { actorId: a.userId, change: {}, ...entry });
  await queueWebhookEvent(a.ws, {
    event: `${entry.objectType}.${entry.action}`,
    actorId: a.userId,
    objectType: entry.objectType,
    objectId: entry.objectId,
    change: entry.change ?? {},
  });
  await publish({ workspaceId: a.workspaceId, topic, ids: [entry.objectId], actorId: a.userId });
}
